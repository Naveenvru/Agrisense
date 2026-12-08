"""Portable dataset, training-run, and model-artifact provenance utilities.

The module intentionally uses local JSON metadata rather than a tracking service.
Dataset and artifact bytes stay in their configured storage roots; manifests store
relative paths and content hashes so the same workflow works in a fresh clone or
after mounting private storage in Colab.
"""

from __future__ import annotations

import csv
import hashlib
import importlib.metadata
import json
import math
import os
import platform
import re
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable, Mapping

MANIFEST_SCHEMA_VERSION = "agrisense-dataset-manifest-v1"
RUN_SCHEMA_VERSION = "agrisense-training-run-v1"
MODEL_REGISTRY_SCHEMA_VERSION = "agrisense-model-registry-v1"
HASH_CHUNK_BYTES = 1024 * 1024


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def sha256_file(path: Path, chunk_size: int = HASH_CHUNK_BYTES) -> str:
    digest = hashlib.sha256()
    with Path(path).open("rb") as handle:
        for chunk in iter(lambda: handle.read(chunk_size), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _schema_digest(columns: list[dict[str, str]]) -> str:
    payload = json.dumps(columns, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def _inspect_file(path: Path) -> dict[str, Any]:
    suffix = path.suffix.lower()
    details: dict[str, Any] = {"format": suffix.lstrip(".") or "unknown"}
    if suffix == ".csv":
        with path.open("r", encoding="utf-8-sig", errors="replace", newline="") as handle:
            reader = csv.reader(handle)
            header = next(reader, [])
            normalized_headers = [value.strip().lower() for value in header]
            date_indices = [index for index, name in enumerate(normalized_headers)
                            if name in {"date", "arrival_date", "observation_date", "feature_date", "target_date"}]
            date_values: dict[int, list[str | None]] = {index: [None, None] for index in date_indices}
            rows = 0
            for row in reader:
                rows += 1
                for index in date_indices:
                    if index >= len(row) or not row[index].strip():
                        continue
                    value = row[index].strip()
                    bounds = date_values[index]
                    bounds[0] = value if bounds[0] is None or value < bounds[0] else bounds[0]
                    bounds[1] = value if bounds[1] is None or value > bounds[1] else bounds[1]
        columns = [{"name": name, "type": "string"} for name in header]
        details.update({"row_count": rows, "column_count": len(header), "schema": columns})
        if date_values:
            details["date_coverage"] = {
                header[index]: {"min": bounds[0], "max": bounds[1]}
                for index, bounds in date_values.items()
            }
    elif suffix in {".parquet", ".pq"}:
        try:
            import pyarrow.parquet as parquet
        except ImportError as error:
            raise RuntimeError("pyarrow is required to inspect Parquet manifests") from error
        parquet_file = parquet.ParquetFile(path)
        schema = parquet_file.schema_arrow
        columns = [{"name": field.name, "type": str(field.type)} for field in schema]
        details.update({
            "row_count": parquet_file.metadata.num_rows,
            "column_count": len(columns),
            "schema": columns,
        })
        date_coverage: dict[str, dict[str, str]] = {}
        for column_index, field in enumerate(schema):
            if field.name.lower() not in {"date", "arrival_date", "observation_date", "feature_date", "target_date"}:
                continue
            lower: str | None = None
            upper: str | None = None
            parquet_column_index = parquet_file.schema_arrow.get_field_index(field.name)
            for group_index in range(parquet_file.metadata.num_row_groups):
                statistics = parquet_file.metadata.row_group(group_index).column(parquet_column_index).statistics
                if statistics is None or not statistics.has_min_max:
                    continue
                current_min = statistics.min.isoformat() if hasattr(statistics.min, "isoformat") else str(statistics.min)
                current_max = statistics.max.isoformat() if hasattr(statistics.max, "isoformat") else str(statistics.max)
                lower = current_min if lower is None or current_min < lower else lower
                upper = current_max if upper is None or current_max > upper else upper
            if lower is not None:
                date_coverage[field.name] = {"min": lower, "max": upper or lower}
        if date_coverage:
            details["date_coverage"] = date_coverage
    elif suffix in {".jsonl", ".ndjson"}:
        count = 0
        columns: list[dict[str, str]] = []
        with path.open("r", encoding="utf-8") as handle:
            for line in handle:
                if not line.strip():
                    continue
                record = json.loads(line)
                count += 1
                if not columns and isinstance(record, dict):
                    columns = [{"name": key, "type": type(value).__name__} for key, value in record.items()]
        details.update({"row_count": count, "column_count": len(columns), "schema": columns})
    elif suffix == ".json":
        with path.open("r", encoding="utf-8") as handle:
            value = json.load(handle)
        if isinstance(value, list):
            count = len(value)
            first = value[0] if value else {}
        else:
            count = None
            first = value
        columns = (
            [{"name": key, "type": type(item).__name__} for key, item in first.items()]
            if isinstance(first, dict) else []
        )
        details.update({"row_count": count, "column_count": len(columns), "schema": columns})
    elif suffix in {".jpg", ".jpeg", ".png", ".webp", ".bmp"}:
        details.update({"row_count": 1, "column_count": 0, "schema": []})
    else:
        details.update({"row_count": None, "column_count": None, "schema": []})
    details["schema_sha256"] = _schema_digest(details["schema"])
    return details


def build_dataset_manifest(
    *,
    dataset_id: str,
    version: str,
    name: str,
    root: Path,
    file_paths: Iterable[str | Path],
    root_env: str,
    default_root: str,
    output_path: Path,
    parents: list[dict[str, str]] | None = None,
    preprocessing_version: str | None = None,
    feature_engineering_version: str | None = None,
    split_version: str | None = None,
    storage_reference: str | None = None,
    file_metadata: Mapping[str, Mapping[str, Any]] | None = None,
    metadata: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """Write a manifest with relative file references, schemas, counts, and SHA-256."""
    root = Path(root).expanduser().resolve()
    files: list[dict[str, Any]] = []
    for supplied in sorted((Path(item) for item in file_paths), key=lambda item: item.as_posix()):
        absolute = supplied if supplied.is_absolute() else root / supplied
        absolute = absolute.resolve()
        try:
            relative = absolute.relative_to(root).as_posix()
        except ValueError as error:
            raise ValueError(f"Dataset file escapes its configured root: {supplied}") from error
        item: dict[str, Any] = {"path": relative, "status": "AVAILABLE" if absolute.is_file() else "MISSING"}
        if file_metadata and relative in file_metadata:
            item["source_metadata"] = dict(file_metadata[relative])
        if absolute.is_file():
            file_details = _inspect_file(absolute)
            item.update({
                **file_details,
                "size_bytes": absolute.stat().st_size,
                "sha256": sha256_file(absolute),
            })
        else:
            item.update({"format": absolute.suffix.lower().lstrip("."), "sha256": None, "size_bytes": None})
        files.append(item)

    existing = [item for item in files if item["status"] == "AVAILABLE"]
    statuses = {item["status"] for item in files}
    status = "AVAILABLE" if statuses == {"AVAILABLE"} else "MISSING" if not existing else "PARTIAL"
    row_data_formats = {"csv", "parquet", "pq", "json", "jsonl", "ndjson", "jpg", "jpeg", "png", "webp", "bmp"}
    row_counts = [item.get("row_count") for item in existing if item.get("format") in row_data_formats and item.get("row_count") is not None]
    manifest = {
        "manifest_schema_version": MANIFEST_SCHEMA_VERSION,
        "dataset_id": dataset_id,
        "dataset_version": version,
        "name": name,
        "status": status,
        "created_at": utc_now(),
        "storage": {
            "root_env": root_env,
            "default_root_relative_to_manifest": default_root,
            "reference": storage_reference or f"${{{root_env}}}",
        },
        "parents": parents or [],
        "preprocessing_version": preprocessing_version,
        "feature_engineering_version": feature_engineering_version,
        "split_version": split_version,
        "file_count": len(files),
        "available_file_count": len(existing),
        "total_size_bytes": sum(int(item.get("size_bytes") or 0) for item in existing),
        "total_rows": sum(int(count) for count in row_counts if count is not None)
        if row_counts else None,
        "metadata": dict(metadata or {}),
        "files": files,
    }
    output_path = Path(output_path)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(manifest, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    return manifest


def _resolve_manifest_root(manifest_path: Path, manifest: Mapping[str, Any], root_override: Path | None) -> Path:
    if root_override is not None:
        return Path(root_override).expanduser().resolve()
    storage = manifest.get("storage") or {}
    env_name = storage.get("root_env")
    configured = os.getenv(str(env_name)) if env_name else None
    if configured:
        return Path(configured).expanduser().resolve()
    default_relative = storage.get("default_root_relative_to_manifest")
    if not default_relative:
        raise ValueError("Manifest is missing both a configured root and a default relative root")
    return (manifest_path.parent / str(default_relative)).resolve()


def verify_dataset_manifest(manifest_path: Path, root_override: Path | None = None) -> dict[str, Any]:
    """Verify presence, bytes, and schema for each file recorded by a manifest."""
    manifest_path = Path(manifest_path).resolve()
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    root = _resolve_manifest_root(manifest_path, manifest, root_override)
    checks: list[dict[str, Any]] = []
    for item in manifest.get("files", []):
        relative = Path(str(item.get("path", "")))
        target = (root / relative).resolve()
        try:
            target.relative_to(root)
        except ValueError:
            checks.append({"path": relative.as_posix(), "status": "INVALID_PATH"})
            continue
        if not target.is_file():
            checks.append({"path": relative.as_posix(), "status": "MISSING"})
            continue
        actual_hash = sha256_file(target)
        actual_size = target.stat().st_size
        details = _inspect_file(target)
        mismatch = []
        if item.get("sha256") and actual_hash != item["sha256"]:
            mismatch.append("sha256")
        if item.get("size_bytes") is not None and actual_size != item["size_bytes"]:
            mismatch.append("size_bytes")
        if item.get("schema_sha256") and details.get("schema_sha256") != item["schema_sha256"]:
            mismatch.append("schema_sha256")
        if item.get("row_count") is not None and details.get("row_count") != item["row_count"]:
            mismatch.append("row_count")
        checks.append({
            "path": relative.as_posix(),
            "status": "MISMATCH" if mismatch else "VERIFIED",
            "mismatches": mismatch,
            "actual_sha256": actual_hash,
            "actual_size_bytes": actual_size,
        })
    passed = bool(checks) and all(item["status"] == "VERIFIED" for item in checks)
    return {
        "dataset_id": manifest.get("dataset_id"),
        "dataset_version": manifest.get("dataset_version"),
        "root": str(root),
        "status": "VERIFIED" if passed else "FAILED",
        "checked_file_count": len(checks),
        "verified_file_count": sum(item["status"] == "VERIFIED" for item in checks),
        "checks": checks,
    }


def _safe_config(value: Any, key: str = "") -> Any:
    if re.search(r"secret|password|token|api.?key|credential", key, re.IGNORECASE):
        return "<redacted>"
    if isinstance(value, Mapping):
        return {str(k): _safe_config(v, str(k)) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_safe_config(item) for item in value]
    if isinstance(value, Path):
        text = value.as_posix()
        return "<configured-path>" if value.is_absolute() else text
    if isinstance(value, (str, int, float, bool)) or value is None:
        if isinstance(value, str) and re.match(r"^(?:[A-Za-z]:[\\/]|/|\\\\)", value):
            return "<configured-path>"
        return value
    if hasattr(value, "value"):
        return _safe_config(value.value, key)
    return str(value)


def _git_context(repository_root: Path) -> dict[str, Any]:
    def git(*args: str) -> str | None:
        try:
            return subprocess.check_output(
                ["git", "-C", str(repository_root), *args],
                text=True,
                stderr=subprocess.DEVNULL,
            ).strip()
        except (OSError, subprocess.CalledProcessError):
            return None

    dirty = git("status", "--porcelain")
    return {"commit": git("rev-parse", "HEAD"), "working_tree_dirty": bool(dirty)}


def build_run_manifest(
    *,
    run_id: str,
    model_name: str,
    dataset_id: str,
    dataset_version: str,
    repository_root: Path,
    training_config: Mapping[str, Any],
    status: str,
    started_at: str | None = None,
    completed_at: str | None = None,
    elapsed_seconds: float | None = None,
    seed_values: Mapping[str, Any] | None = None,
    hardware: Mapping[str, Any] | None = None,
    feature_schema_version: str | None = None,
    transformation_versions: Mapping[str, str] | None = None,
    evaluation_report_ref: str | None = None,
) -> dict[str, Any]:
    """Build a secret-free, machine-independent training run record."""
    package_versions: dict[str, str] = {}
    for package in ("numpy", "pandas", "polars", "pyarrow", "scikit-learn", "lightgbm", "tensorflow", "torch"):
        try:
            package_versions[package] = importlib.metadata.version(package)
        except importlib.metadata.PackageNotFoundError:
            continue
    return {
        "run_schema_version": RUN_SCHEMA_VERSION,
        "run_id": run_id,
        "model_name": model_name,
        "dataset_id": dataset_id,
        "dataset_version": dataset_version,
        "status": status,
        "started_at": started_at or utc_now(),
        "completed_at": completed_at,
        "elapsed_seconds": elapsed_seconds,
        "repository": _git_context(Path(repository_root).resolve()),
        "environment": {
            "python": sys.version.split()[0],
            "implementation": platform.python_implementation(),
            "platform": platform.system().lower(),
            "machine_architecture": platform.machine(),
            "processor": platform.processor() or None,
            "cpu_count": os.cpu_count(),
            "framework_versions": package_versions,
            "cuda_visible_devices_configured": bool(os.getenv("CUDA_VISIBLE_DEVICES")),
        },
        "hardware": _safe_config(dict(hardware or {})),
        "random_seeds": _safe_config(dict(seed_values or {})),
        "feature_schema_version": feature_schema_version,
        "transformation_versions": dict(transformation_versions or {}),
        "training_config": _safe_config(dict(training_config)),
        "evaluation_report_ref": evaluation_report_ref,
    }


def write_json(path: Path, payload: Mapping[str, Any]) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=2, sort_keys=True, default=str) + "\n", encoding="utf-8")


def create_model_candidate(
    *,
    model_id: str,
    model_name: str,
    model_version: str,
    task: str,
    artifact_path: Path,
    artifact_root: Path,
    dataset_id: str,
    dataset_version: str,
    training_run_id: str,
    feature_schema_version: str | None,
    training_config_ref: str,
    evaluation_report_ref: str | None,
    framework: str,
    runtime_version: str | None,
    metadata: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    artifact_root = Path(artifact_root).expanduser().resolve()
    artifact = Path(artifact_path).expanduser().resolve()
    try:
        artifact_relative = artifact.relative_to(artifact_root).as_posix()
    except ValueError as error:
        raise ValueError("Model artifact must be inside the explicitly configured artifact root") from error
    if not artifact.is_file():
        raise FileNotFoundError(f"Model artifact is missing: {artifact}")
    return {
        "registry_schema_version": MODEL_REGISTRY_SCHEMA_VERSION,
        "model_id": model_id,
        "model_name": model_name,
        "model_version": model_version,
        "task": task,
        "artifact_path": artifact_relative,
        "artifact_sha256": sha256_file(artifact),
        "artifact_size_bytes": artifact.stat().st_size,
        "artifact_root_env": (metadata or {}).get("artifact_root_env"),
        "dataset_id": dataset_id,
        "dataset_version": dataset_version,
        "training_run_id": training_run_id,
        "feature_schema_version": feature_schema_version,
        "training_config_ref": training_config_ref,
        "evaluation_report_ref": evaluation_report_ref,
        "framework": framework,
        "runtime_version": runtime_version,
        "status": "CANDIDATE",
        "created_at": utc_now(),
        "metadata": dict(metadata or {}),
    }


def verify_model_artifact(record: Mapping[str, Any], artifact_root: Path) -> dict[str, Any]:
    relative = Path(str(record.get("artifact_path", "")))
    root = Path(artifact_root).expanduser().resolve()
    artifact = (root / relative).resolve()
    try:
        artifact.relative_to(root)
    except ValueError:
        return {"status": "INVALID_PATH", "path": str(relative)}
    if not artifact.is_file():
        return {"status": "MISSING", "path": str(relative)}
    actual_hash = sha256_file(artifact)
    expected_hash = record.get("artifact_sha256")
    return {
        "status": "VERIFIED" if expected_hash and actual_hash == expected_hash else "MISMATCH",
        "path": str(relative),
        "expected_sha256": expected_hash,
        "actual_sha256": actual_hash,
    }


def approval_evidence_error(
    record: Mapping[str, Any],
    *,
    artifact_root: Path,
    dataset_manifest_path: Path,
    run_manifest_path: Path,
    evaluation_report_path: Path,
) -> str | None:
    artifact_check = verify_model_artifact(record, artifact_root)
    if artifact_check["status"] != "VERIFIED":
        return f"artifact integrity check failed: {artifact_check['status']}"
    dataset_verification = verify_dataset_manifest(dataset_manifest_path)
    if dataset_verification["status"] != "VERIFIED":
        return "dataset manifest is not fully available and verified"
    dataset = json.loads(Path(dataset_manifest_path).read_text(encoding="utf-8"))
    if (dataset.get("dataset_id"), dataset.get("dataset_version")) != (
        record.get("dataset_id"), record.get("dataset_version")
    ):
        return "model record and dataset manifest identify different dataset versions"
    run = json.loads(Path(run_manifest_path).read_text(encoding="utf-8"))
    if run.get("status") != "COMPLETED" or run.get("run_id") != record.get("training_run_id"):
        return "completed training run evidence does not match the model record"
    if (run.get("dataset_id"), run.get("dataset_version")) != (
        record.get("dataset_id"), record.get("dataset_version")
    ):
        return "training run and model record identify different dataset versions"
    if not run.get("training_config") or not run.get("repository", {}).get("commit"):
        return "training run lacks configuration or source revision evidence"
    evaluation = json.loads(Path(evaluation_report_path).read_text(encoding="utf-8"))
    if evaluation.get("status") != "PASS" or evaluation.get("model_id") != record.get("model_id"):
        return "evaluation report is not a passing report for this model"
    if evaluation.get("run_id") != record.get("training_run_id"):
        return "evaluation report references a different training run"
    if (evaluation.get("dataset_id"), evaluation.get("dataset_version")) != (
        record.get("dataset_id"), record.get("dataset_version")
    ):
        return "evaluation report references a different dataset version"
    if int(evaluation.get("sample_count") or 0) < 1 or not evaluation.get("evaluation_method"):
        return "evaluation report lacks a method or evaluated sample count"
    if record.get("task") == "market_forecast":
        model_metrics = evaluation.get("model_metrics") or {}
        baseline = evaluation.get("baseline") or {}
        if not evaluation.get("evaluation_period") or not baseline.get("evaluation_period"):
            return "forecast evidence is missing a matched evaluation period"
        if evaluation["evaluation_period"] != baseline["evaluation_period"]:
            return "forecast and baseline were not evaluated over the same period"
        if not baseline.get("model_family"):
            return "forecast evaluation is missing a named naive baseline"
        for metric in ("mae", "rmse"):
            if not isinstance(model_metrics.get(metric), (int, float)) or not isinstance(baseline.get(metric), (int, float)):
                return f"forecast evaluation is missing {metric} values for model or baseline"
            if model_metrics[metric] >= baseline[metric]:
                return f"model does not beat the matched baseline on {metric}"
        for metric in ("wape", "r2"):
            if not isinstance(model_metrics.get(metric), (int, float)) or not math.isfinite(model_metrics[metric]):
                return f"forecast evaluation is missing finite {metric} output required by the inference API"
    elif record.get("task") == "disease_detection":
        if not evaluation.get("independent_test") or evaluation.get("split") != "test":
            return "disease approval requires an independent held-out test evaluation"
    return None


def approve_model_record(
    record: dict[str, Any],
    *,
    artifact_root: Path,
    dataset_manifest_path: Path,
    run_manifest_path: Path,
    evaluation_report_path: Path,
    approver: str,
    reason: str,
) -> dict[str, Any]:
    if record.get("status") != "CANDIDATE":
        raise ValueError("Only CANDIDATE models can be approved")
    if not approver.strip() or not reason.strip():
        raise ValueError("Approval requires a named approver and a reason")
    error = approval_evidence_error(
        record,
        artifact_root=artifact_root,
        dataset_manifest_path=dataset_manifest_path,
        run_manifest_path=run_manifest_path,
        evaluation_report_path=evaluation_report_path,
    )
    if error:
        raise ValueError(f"Model approval denied: {error}")
    record["status"] = "APPROVED"
    evaluation = json.loads(Path(evaluation_report_path).read_text(encoding="utf-8"))
    record["evaluation_summary"] = {
        "evaluation_method": evaluation.get("evaluation_method"),
        "evaluation_period": evaluation.get("evaluation_period"),
        "sample_count": evaluation.get("sample_count"),
        "metrics": evaluation.get("model_metrics", evaluation.get("metrics", {})),
    }
    if record.get("task") == "market_forecast":
        baseline = evaluation["baseline"]
        model_metrics = evaluation["model_metrics"]
        record.update({
            "mae": model_metrics["mae"],
            "rmse": model_metrics["rmse"],
            "wape": model_metrics["wape"],
            "r2": model_metrics["r2"],
            "training_dataset": f"{record['dataset_id']}@{record['dataset_version']}",
            "baseline_model_family": baseline["model_family"],
            "baseline_mae": baseline["mae"],
            "baseline_rmse": baseline["rmse"],
            "evaluation_period": evaluation["evaluation_period"],
            "baseline_evaluation_period": baseline["evaluation_period"],
            "evaluation_method": evaluation["evaluation_method"],
        })
    record["approval"] = {
        "approved_at": utc_now(),
        "approved_by": approver.strip(),
        "reason": reason.strip(),
        "dataset_manifest_ref": Path(dataset_manifest_path).as_posix(),
        "training_run_ref": Path(run_manifest_path).as_posix(),
        "evaluation_report_ref": Path(evaluation_report_path).as_posix(),
    }
    return record


def approved_model_is_deployable(record: Mapping[str, Any], artifact_root: Path) -> bool:
    required = (
        record.get("dataset_id"),
        record.get("dataset_version"),
        record.get("training_run_id"),
        record.get("training_config_ref"),
        record.get("evaluation_report_ref"),
        record.get("approval"),
    )
    return (
        record.get("status") == "APPROVED"
        and all(required)
        and verify_model_artifact(record, artifact_root).get("status") == "VERIFIED"
    )


def list_files(root: Path, patterns: Iterable[str]) -> list[Path]:
    """Expand one or more recursive glob patterns and return unique files."""
    root = Path(root)
    found: set[Path] = set()
    for pattern in patterns:
        found.update(path for path in root.glob(pattern) if path.is_file())
    return sorted(found, key=lambda path: path.as_posix())

