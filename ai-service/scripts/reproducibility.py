"""Generate and verify AgriSense dataset and model provenance records."""

from __future__ import annotations

import argparse
import csv
import json
import os
import sys
from pathlib import Path
from typing import Any

AI_SERVICE_ROOT = Path(__file__).resolve().parents[1]
REPOSITORY_ROOT = AI_SERVICE_ROOT.parent
if str(AI_SERVICE_ROOT) not in sys.path:
    sys.path.insert(0, str(AI_SERVICE_ROOT))

from src.mlops.reproducibility import (  # noqa: E402
    approve_model_record,
    build_dataset_manifest,
    create_model_candidate,
    list_files,
    sha256_file,
    utc_now,
    verify_dataset_manifest,
    write_json,
)

DATASET_MANIFEST_ROOT = AI_SERVICE_ROOT / "provenance" / "datasets"
MODEL_REGISTRY_PATH = AI_SERVICE_ROOT / "provenance" / "model_registry.json"


def _service_path(variable: str, default: Path) -> Path:
    value = os.getenv(variable)
    configured = Path(value if value else str(default)).expanduser()
    return configured if configured.is_absolute() else AI_SERVICE_ROOT / configured


def _snapshot_market() -> list[dict[str, Any]]:
    service_data = AI_SERVICE_ROOT / "data"
    source_root = _service_path("AGRISENSE_MARKET_SOURCE_ROOT", AI_SERVICE_ROOT / "csv")
    data_root = _service_path("AGRISENSE_MARKET_DATA_ROOT", service_data)
    items = [
        {
            "dataset_id": "market_raw",
            "version": "market-raw-v1",
            "name": "AgriSense annual raw Agmarknet source CSVs",
            "root": source_root,
            "root_env": "AGRISENSE_MARKET_SOURCE_ROOT",
            "default_root": "../../csv",
            "patterns": ["*.csv"],
            "output": "market_raw_v1.json",
            "parents": [],
            "metadata": {"source_family": "Agmarknet annual CSV export", "date_coverage": "2001-01-10 to 2026-04-20"},
        },
        {
            "dataset_id": "market_clean",
            "version": "stage2-v1",
            "name": "Normalized and validated market price records",
            "root": data_root,
            "root_env": "AGRISENSE_MARKET_DATA_ROOT",
            "default_root": "../../data",
            "patterns": ["stage2-v1/clean/**/*.parquet"],
            "output": "market_stage2_clean_v1.json",
            "parents": [{"dataset_id": "market_raw", "dataset_version": "market-raw-v1"}],
            "preprocessing_version": "stage2-v1",
            "metadata": {"transform_script": "scripts/stage2_data_engineering.py", "invalid_rows": "quarantined or review-classified"},
        },
        {
            "dataset_id": "market_quarantine",
            "version": "stage2-v1",
            "name": "Quarantined market records",
            "root": data_root,
            "root_env": "AGRISENSE_MARKET_DATA_ROOT",
            "default_root": "../../data",
            "patterns": ["stage2-v1/quarantine/**/*.parquet", "stage2-v1/review/**/*.parquet"],
            "output": "market_stage2_quarantine_review_v1.json",
            "parents": [{"dataset_id": "market_raw", "dataset_version": "market-raw-v1"}],
            "preprocessing_version": "stage2-v1",
            "metadata": {"purpose": "retained invalid/conflicting records; not model input"},
        },
        {
            "dataset_id": "market_features",
            "version": "stage3-v1",
            "name": "Per-commodity engineered market feature tables",
            "root": data_root,
            "root_env": "AGRISENSE_MARKET_DATA_ROOT",
            "default_root": "../../data",
            "patterns": ["features/stage3-v1/**/*.parquet"],
            "output": "market_stage3_features_v1.json",
            "parents": [{"dataset_id": "market_clean", "dataset_version": "stage2-v1"}],
            "preprocessing_version": "stage2-v1",
            "feature_engineering_version": "stage3-v1",
            "metadata": {"commodities": ["paddy", "wheat", "potato", "onion", "tomato"], "feature_columns_per_commodity": 96},
        },
        {
            "dataset_id": "market_chronological_splits",
            "version": "stage4-v1",
            "name": "Purged chronological forecasting split partitions and metadata",
            "root": data_root,
            "root_env": "AGRISENSE_MARKET_DATA_ROOT",
            "default_root": "../../data",
            "patterns": ["splits/stage4-v1/**/*.parquet", "splits/stage4-v1/**/manifest_metadata.json"],
            "output": "market_stage4_splits_v1.json",
            "parents": [{"dataset_id": "market_features", "dataset_version": "stage3-v1"}],
            "preprocessing_version": "stage2-v1",
            "feature_engineering_version": "stage3-v1",
            "split_version": "stage4-v1",
            "metadata": {
                "strategy": "expanding chronological windows with target-date-aware purging",
                "train_end": "2019-12-31",
                "validation_periods": ["2020-01-01/2021-12-31", "2022-01-01/2023-12-31", "2024-01-01/2025-12-31"],
                "final_holdout_period": "2026-01-01/2026-12-31",
                "random_shuffle": False,
            },
        },
    ]
    outputs = []
    for config in items:
        paths = list_files(config["root"], config["patterns"])
        file_metadata: dict[str, dict[str, Any]] = {}
        if config["dataset_id"] == "market_raw":
            inventory_path = data_root / "metadata" / "stage1_supplied" / "supplied_file_inventory.csv"
            if inventory_path.is_file():
                with inventory_path.open("r", encoding="utf-8-sig", newline="") as handle:
                    for row in csv.DictReader(handle):
                        file_metadata[row["file"]] = {
                            "commodity_count": int(row["commodities"]),
                            "market_count": int(row["markets"]),
                            "declared_year": int(row["declared_year"]),
                            "date_year_mismatch_rows": int(row["date_year_mismatch_rows"]),
                        }
        output_path = DATASET_MANIFEST_ROOT / config["output"]
        config.pop("patterns")
        output_name = config.pop("output")
        manifest = build_dataset_manifest(
            dataset_id=config.pop("dataset_id"),
            version=config.pop("version"),
            name=config.pop("name"),
            root=config.pop("root"),
            file_paths=paths,
            root_env=config.pop("root_env"),
            default_root=config.pop("default_root"),
            output_path=output_path,
            parents=config.pop("parents", []),
            preprocessing_version=config.pop("preprocessing_version", None),
            feature_engineering_version=config.pop("feature_engineering_version", None),
            split_version=config.pop("split_version", None),
            file_metadata=file_metadata,
            metadata=config.pop("metadata", {}),
        )
        outputs.append({
            "manifest": output_path.relative_to(AI_SERVICE_ROOT).as_posix(),
            "dataset_version": manifest["dataset_version"],
            "status": manifest["status"],
            "file_count": manifest["file_count"],
            "available_file_count": manifest["available_file_count"],
            "total_rows": manifest["total_rows"],
        })
    return outputs


def _snapshot_disease(dataset1_root: Path | None = None) -> list[dict[str, Any]]:
    data_root = _service_path("AGRISENSE_MARKET_DATA_ROOT", AI_SERVICE_ROOT / "data")
    sample_root = AI_SERVICE_ROOT
    outputs = []
    samples = [
        {
            "dataset_id": "plantvillage_smoke_subset",
            "version": "plantvillage-sample-v1",
            "name": "Tracked PlantVillage image subset for preprocessing and loading smoke checks",
            "root": sample_root,
            "root_env": "AGRISENSE_AI_SERVICE_ROOT",
            "default_root": "../..",
            "patterns": ["data/raw/plantvillage/**/*"],
            "output": "disease_plantvillage_smoke_v1.json",
            "metadata": {"role": "smoke-test subset only", "production_training_source": False},
        },
        {
            "dataset_id": "plantdoc_evaluation_subset",
            "version": "plantdoc-subset-v1",
            "name": "PlantDoc image subset retained for domain-shift evaluation only",
            "root": sample_root,
            "root_env": "AGRISENSE_AI_SERVICE_ROOT",
            "default_root": "../..",
            "patterns": ["data/raw/plantdoc/**/*"],
            "output": "disease_plantdoc_evaluation_v1.json",
            "metadata": {"role": "evaluation-only", "license_status": "unverified locally; verify before redistribution"},
        },
    ]
    for config in samples:
        files = list_files(config["root"], config.pop("patterns"))
        output_path = DATASET_MANIFEST_ROOT / config.pop("output")
        manifest = build_dataset_manifest(
            dataset_id=config.pop("dataset_id"),
            version=config.pop("version"),
            name=config.pop("name"),
            root=config.pop("root"),
            file_paths=files,
            root_env=config.pop("root_env"),
            default_root=config.pop("default_root"),
            output_path=output_path,
            metadata=config.pop("metadata"),
        )
        outputs.append({
            "manifest": output_path.relative_to(AI_SERVICE_ROOT).as_posix(),
            "dataset_version": manifest["dataset_version"],
            "status": manifest["status"],
            "file_count": manifest["file_count"],
            "total_rows": manifest["total_rows"],
        })

    # The upstream model card names PlantVillage but does not pin a precise
    # training data snapshot or preserve its original training run configuration.
    upstream_manifest_path = DATASET_MANIFEST_ROOT / "disease_model_upstream_training_source_v1.json"
    upstream_manifest = build_dataset_manifest(
        dataset_id="plantvillage_upstream_training_source",
        version="unspecified-at-upstream-training-time",
        name="PlantVillage source named by the pinned upstream EfficientNet model card",
        root=AI_SERVICE_ROOT / "data" / "external" / "plantvillage_training",
        file_paths=[],
        root_env="AGRISENSE_PLANTVILLAGE_TRAINING_ROOT",
        default_root="../../data/external/plantvillage_training",
        output_path=upstream_manifest_path,
        metadata={
            "source_reference": "https://github.com/spMohanty/PlantVillage-Dataset",
            "exact_training_snapshot": None,
            "available_local_subset_manifest": "disease_plantvillage_smoke_v1.json",
            "reproducible_training_source": False,
        },
    )
    outputs.append({
        "manifest": upstream_manifest_path.relative_to(AI_SERVICE_ROOT).as_posix(),
        "dataset_version": upstream_manifest["dataset_version"],
        "status": upstream_manifest["status"],
        "file_count": 0,
        "total_rows": None,
    })

    from src.disease_detection.datasets.plantvillage_loader import CLASS_NAMES_LIST, PLANTVILLAGE_CLASSES

    class_map_path = AI_SERVICE_ROOT / "provenance" / "disease_class_map_v1.json"
    class_map = {
        "schema_version": "plantvillage-class-map-v1",
        "class_count": len(CLASS_NAMES_LIST),
        "classes": [
            {"index": index, "label": label, **PLANTVILLAGE_CLASSES[label]}
            for index, label in enumerate(CLASS_NAMES_LIST)
        ],
    }
    write_json(class_map_path, class_map)

    disease_artifact = AI_SERVICE_ROOT / "models" / "disease" / "plant_disease_efficientnetb4.h5"
    disease_metadata = {
        "schema_version": "agrisense-disease-artifact-metadata-v1",
        "model_id": "plantvillage-efficientnetb4-upstream-v1",
        "task": "disease_detection",
        "model_name": "PlantVillage EfficientNet-B4",
        "model_version": "liriope/PlantDiseaseDetection@1f17a46cdcb990f46d63b4874b953ade84e2c726",
        "architecture": "EfficientNetB4",
        "framework": "TensorFlow / tf-keras; exact training runtime not preserved",
        "artifact_path": "disease/plant_disease_efficientnetb4.h5",
        "artifact_size_bytes": disease_artifact.stat().st_size if disease_artifact.is_file() else None,
        "artifact_sha256": sha256_file(disease_artifact) if disease_artifact.is_file() else None,
        "artifact_root_env": "AGRISENSE_DISEASE_MODEL_ROOT",
        "license": "MIT (upstream model repository metadata)",
        "dataset_id": "plantvillage_upstream_training_source",
        "dataset_version": "unspecified-at-upstream-training-time",
        "dataset_manifest_ref": "provenance/datasets/disease_model_upstream_training_source_v1.json",
        "class_map_ref": "provenance/disease_class_map_v1.json",
        "class_map_sha256": sha256_file(class_map_path),
        "input": {
            "shape": [380, 380, 3],
            "color_space": "RGB",
            "resize": "PIL nearest-neighbor",
            "pixel_range": [0, 255],
            "normalization": "EfficientNet model's embedded rescaling layer",
            "preprocessing_version": "plantvillage-efficientnetb4-rgb-nearest-380-v1",
        },
        "evaluation": {
            "reported_metric": "97.66% model-card accuracy claim",
            "verified": False,
            "limitation": "The pinned source evaluates a validation generator; no independent test evidence was established.",
        },
        "status": "CANDIDATE",
    }
    write_json(AI_SERVICE_ROOT / "provenance" / "disease_model_metadata_v1.json", disease_metadata)

    registry = _load_registry()
    disease_record = {
            "registry_schema_version": "agrisense-model-registry-v1",
            "model_id": disease_metadata["model_id"],
            "model_name": disease_metadata["model_name"],
            "model_version": disease_metadata["model_version"],
            "task": "disease_detection",
            "artifact_path": disease_metadata["artifact_path"],
            "artifact_sha256": disease_metadata["artifact_sha256"],
            "artifact_size_bytes": disease_metadata["artifact_size_bytes"],
            "artifact_root_env": disease_metadata["artifact_root_env"],
            "dataset_id": disease_metadata["dataset_id"],
            "dataset_version": disease_metadata["dataset_version"],
            "dataset_manifest_ref": disease_metadata["dataset_manifest_ref"],
            "training_run_id": None,
            "feature_schema_version": "plantvillage-class-map-v1",
            "training_config_ref": None,
            "evaluation_report_ref": "models/disease/EFFICIENTNETB4.md",
            "framework": disease_metadata["framework"],
            "runtime_version": None,
            "status": "CANDIDATE",
            "metadata_ref": "provenance/disease_model_metadata_v1.json",
            "class_map_ref": disease_metadata["class_map_ref"],
            "preprocessing_version": disease_metadata["input"]["preprocessing_version"],
        }
    existing_record = next((item for item in registry if item.get("model_id") == disease_metadata["model_id"]), None)
    if existing_record is None:
        registry.append(disease_record)
    else:
        was_approved = existing_record.get("status") == "APPROVED"
        artifact_changed = existing_record.get("artifact_sha256") != disease_record["artifact_sha256"]
        if was_approved and not artifact_changed:
            existing_record["registry_schema_version"] = disease_record["registry_schema_version"]
        else:
            existing_record.update(disease_record)
        if artifact_changed:
            existing_record["status"] = "CANDIDATE"
            existing_record.pop("approval", None)
    _save_registry(registry)

    split_manifest_path = AI_SERVICE_ROOT / "reports" / "disease_efficientnetb4_transfer" / "split_manifest.jsonl"
    dataset_audit_path = AI_SERVICE_ROOT / "reports" / "disease_efficientnetb4_transfer" / "dataset_audit.json"
    configured_dataset_root = dataset1_root or _service_path(
        "AGRISENSE_DISEASE_DATASET_ROOT",
        AI_SERVICE_ROOT / "data" / "external" / "disease_dataset1",
    )
    if split_manifest_path.is_file() and dataset_audit_path.is_file():
        audit = json.loads(dataset_audit_path.read_text(encoding="utf-8"))
        source_rows = [
            json.loads(line)
            for line in split_manifest_path.read_text(encoding="utf-8").splitlines()
            if line.strip()
        ]
        dataset_files = []
        verified = 0
        for item in source_rows:
            relative = Path(item["path"])
            source_file = (configured_dataset_root / relative).resolve()
            status = "MISSING"
            size_bytes = None
            if source_file.is_file():
                size_bytes = source_file.stat().st_size
                status = "VERIFIED" if sha256_file(source_file) == item["sha256"] else "MISMATCH"
                verified += status == "VERIFIED"
            dataset_files.append({
                "path": relative.as_posix(),
                "format": source_file.suffix.lower().lstrip("."),
                "sha256": item["sha256"],
                "size_bytes": size_bytes,
                "status": status,
                "class_name": item.get("canonical_class", item.get("class_name")),
                "source_group": item.get("source_group"),
                "split": item.get("split"),
            })
        missing_count = sum(item["status"] == "MISSING" for item in dataset_files)
        mismatch_count = sum(item["status"] == "MISMATCH" for item in dataset_files)
        status = "AVAILABLE" if not missing_count and not mismatch_count else "MISSING" if not verified else "PARTIAL"
        split_counts = {
            split: sum(item.get("split") == split for item in source_rows)
            for split in ("train", "validation", "test")
        }
        dataset1_manifest = {
            "manifest_schema_version": "agrisense-dataset-manifest-v1",
            "dataset_id": "disease_dataset1_candidate",
            "dataset_version": f"dataset1-grouped-seed-{audit.get('split', {}).get('seed', 'unknown')}",
            "name": "Grouped source-family Dataset1 image split used by the separate EfficientNet head-only research run",
            "status": status,
            "created_at": utc_now(),
            "storage": {
                "root_env": "AGRISENSE_DISEASE_DATASET_ROOT",
                "default_root_relative_to_manifest": "../../data/external/disease_dataset1",
                "reference": "${AGRISENSE_DISEASE_DATASET_ROOT}",
            },
            "parents": [],
            "preprocessing_version": "plantvillage-efficientnetb4-rgb-nearest-380-v1",
            "feature_engineering_version": None,
            "split_version": "grouped-source-family-stratified-v1",
            "file_count": len(dataset_files),
            "available_file_count": verified,
            "total_size_bytes": sum(item["size_bytes"] or 0 for item in dataset_files),
            "total_rows": len(dataset_files),
            "metadata": {
                "source": "private Dataset1 root; exact source URL/license not recorded in the audit",
                "source_audit_report_sha256": sha256_file(dataset_audit_path),
                "split_manifest_sha256": sha256_file(split_manifest_path),
                "split_manifest_ref": "reports/disease_efficientnetb4_transfer/split_manifest.jsonl",
                "original_valid_image_count": audit.get("valid_images"),
                "excluded_corrupt_file_count": audit.get("corrupt_or_unreadable"),
                "grouped_representative_count": len(source_rows),
                "class_count": audit.get("class_count"),
                "split_counts": split_counts,
                "grouping": audit.get("split", {}).get("split_method"),
                "license_status": "not provided; verify before training or redistribution",
                "missing_file_count": missing_count,
                "hash_mismatch_count": mismatch_count,
                "approval_eligible": False,
            },
            "files": dataset_files,
        }
        dataset1_path = DATASET_MANIFEST_ROOT / "disease_dataset1_candidate_v1.json"
        write_json(dataset1_path, dataset1_manifest)
        outputs.append({
            "manifest": dataset1_path.relative_to(AI_SERVICE_ROOT).as_posix(),
            "dataset_version": dataset1_manifest["dataset_version"],
            "status": status,
            "file_count": len(dataset_files),
            "available_file_count": verified,
            "total_rows": len(dataset_files),
        })
    return outputs


def _load_registry() -> list[dict[str, Any]]:
    if not MODEL_REGISTRY_PATH.exists():
        return []
    value = json.loads(MODEL_REGISTRY_PATH.read_text(encoding="utf-8"))
    if not isinstance(value, list):
        raise ValueError("The AgriSense model registry must be a JSON list")
    return value


def _save_registry(records: list[dict[str, Any]]) -> None:
    write_json(MODEL_REGISTRY_PATH, records)


def _verify_command(args: argparse.Namespace) -> dict[str, Any]:
    result = verify_dataset_manifest(args.manifest, args.root)
    checks = result.pop("checks", [])
    failures = [item for item in checks if item.get("status") != "VERIFIED"]
    result["failed_file_count"] = len(failures)
    if failures:
        result["failed_examples"] = failures[:20]
    if args.details:
        result["checks"] = checks
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    subparsers = parser.add_subparsers(dest="command", required=True)

    snapshot = subparsers.add_parser("snapshot-market", help="Hash local raw, cleaned, feature, and split files into tracked manifests")
    snapshot.set_defaults(handler=lambda _args: _snapshot_market())

    disease_snapshot = subparsers.add_parser("snapshot-disease", help="Hash tracked disease smoke/evaluation subsets and record upstream dataset gaps")
    disease_snapshot.add_argument("--dataset1-root", type=Path, help="Mounted private Dataset1 root for its existing grouped split manifest")
    disease_snapshot.set_defaults(handler=lambda args: _snapshot_disease(args.dataset1_root))

    verify = subparsers.add_parser("verify", help="Verify a dataset manifest's files, hashes, and schemas")
    verify.add_argument("manifest", type=Path)
    verify.add_argument("--root", type=Path, help="Override the manifest's configured storage root")
    verify.add_argument("--details", action="store_true", help="Print every file-level check (large output for image datasets)")
    verify.set_defaults(handler=_verify_command)

    candidate = subparsers.add_parser("register-candidate", help="Record an artifact as CANDIDATE; this never approves it")
    candidate.add_argument("--model-id", required=True)
    candidate.add_argument("--model-name", required=True)
    candidate.add_argument("--model-version", required=True)
    candidate.add_argument("--task", choices=("market_forecast", "disease_detection"), required=True)
    candidate.add_argument("--artifact", type=Path, required=True)
    candidate.add_argument("--artifact-root", type=Path, required=True)
    candidate.add_argument("--dataset-id", required=True)
    candidate.add_argument("--dataset-version", required=True)
    candidate.add_argument("--run-id", required=True)
    candidate.add_argument("--feature-schema-version")
    candidate.add_argument("--training-config-ref", required=True)
    candidate.add_argument("--evaluation-report-ref")
    candidate.add_argument("--framework", required=True)
    candidate.add_argument("--runtime-version")
    candidate.add_argument("--metadata-json", type=Path)
    candidate.set_defaults(handler=_register_candidate)

    approve = subparsers.add_parser("approve", help="Approve a candidate only when artifact, dataset, run, and evaluation evidence pass")
    approve.add_argument("--model-id", required=True)
    approve.add_argument("--artifact-root", type=Path, required=True)
    approve.add_argument("--dataset-manifest", type=Path, required=True)
    approve.add_argument("--run-manifest", type=Path, required=True)
    approve.add_argument("--evaluation-report", type=Path, required=True)
    approve.add_argument("--approver", required=True)
    approve.add_argument("--reason", required=True)
    approve.set_defaults(handler=_approve)

    args = parser.parse_args()
    try:
        result = args.handler(args)
    except (OSError, ValueError, RuntimeError, KeyError) as error:
        print(json.dumps({"status": "FAILED", "error": str(error)}, indent=2), file=sys.stderr)
        return 1
    print(json.dumps(result, indent=2, sort_keys=True, default=str))
    if args.command == "verify" and result.get("status") != "VERIFIED":
        return 1
    return 0


def _register_candidate(args: argparse.Namespace) -> dict[str, Any]:
    metadata = json.loads(args.metadata_json.read_text(encoding="utf-8")) if args.metadata_json else {}
    record = create_model_candidate(
        model_id=args.model_id,
        model_name=args.model_name,
        model_version=args.model_version,
        task=args.task,
        artifact_path=args.artifact,
        artifact_root=args.artifact_root,
        dataset_id=args.dataset_id,
        dataset_version=args.dataset_version,
        training_run_id=args.run_id,
        feature_schema_version=args.feature_schema_version,
        training_config_ref=args.training_config_ref,
        evaluation_report_ref=args.evaluation_report_ref,
        framework=args.framework,
        runtime_version=args.runtime_version,
        metadata=metadata,
    )
    registry = [item for item in _load_registry() if item.get("model_id") != args.model_id]
    registry.append(record)
    _save_registry(registry)
    return {"registry": str(MODEL_REGISTRY_PATH), "record": record}


def _approve(args: argparse.Namespace) -> dict[str, Any]:
    registry = _load_registry()
    record = next((item for item in registry if item.get("model_id") == args.model_id), None)
    if record is None:
        raise ValueError(f"Unknown model ID: {args.model_id}")
    approve_model_record(
        record,
        artifact_root=args.artifact_root,
        dataset_manifest_path=args.dataset_manifest,
        run_manifest_path=args.run_manifest,
        evaluation_report_path=args.evaluation_report,
        approver=args.approver,
        reason=args.reason,
    )
    _save_registry(registry)
    return {"registry": str(MODEL_REGISTRY_PATH), "record": record}


if __name__ == "__main__":
    raise SystemExit(main())

