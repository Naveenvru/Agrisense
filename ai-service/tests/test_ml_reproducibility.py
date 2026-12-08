import json
import shutil
from pathlib import Path
from uuid import uuid4

import pytest
from PIL import Image

from src.mlops.reproducibility import (
    approve_model_record,
    approved_model_is_deployable,
    build_dataset_manifest,
    build_run_manifest,
    create_model_candidate,
    verify_dataset_manifest,
    verify_model_artifact,
)
from src.disease_detection.datasets.plantvillage_loader import CLASS_NAMES_LIST
from src.disease_detection.inference.predict import DiseasePredictor, MODEL_CHECKPOINT_SHA256
from src.training.checkpoint_manager import CheckpointManager
from src.training.config import StorageConfig, TrainingExperimentConfig


@pytest.fixture
def tmp_path():
    workspace_fixture_root = Path(__file__).resolve().parent / ".a10_06_fixtures"
    workspace_fixture_root.mkdir(exist_ok=True)
    fixture_path = workspace_fixture_root / uuid4().hex
    fixture_path.mkdir()
    try:
        yield fixture_path
    finally:
        resolved_root = workspace_fixture_root.resolve()
        resolved_target = fixture_path.resolve()
        if not resolved_target.is_relative_to(resolved_root):
            raise RuntimeError("Refusing to clean a test fixture outside its workspace fixture root")
        shutil.rmtree(resolved_target)


def _write_dataset(tmp_path: Path):
    root = tmp_path / "market-data"
    root.mkdir()
    source = root / "prices.csv"
    source.write_text("date,price\n2020-01-01,10\n2020-01-02,11\n", encoding="utf-8")
    manifest_path = tmp_path / "manifests" / "market.json"
    manifest = build_dataset_manifest(
        dataset_id="market-test",
        version="v1",
        name="Tiny market fixture",
        root=root,
        file_paths=[source],
        root_env="AGRISENSE_TEST_DATA_ROOT",
        default_root="../market-data",
        output_path=manifest_path,
        metadata={"feature_engineering_version": "test-v1"},
    )
    return root, source, manifest_path, manifest


def test_manifest_records_relative_path_hash_schema_and_parent_lineage(tmp_path):
    root = tmp_path / "data"
    root.mkdir()
    file_path = root / "source.csv"
    file_path.write_text("market,price\nA,10\n", encoding="utf-8")
    manifest = build_dataset_manifest(
        dataset_id="derived",
        version="v2",
        name="Derived table",
        root=root,
        file_paths=[file_path],
        root_env="DATA_ROOT",
        default_root="../data",
        output_path=tmp_path / "manifests" / "derived.json",
        parents=[{"dataset_id": "raw", "dataset_version": "v1"}],
        feature_engineering_version="features-v3",
    )

    entry = manifest["files"][0]
    assert entry["path"] == "source.csv"
    assert len(entry["sha256"]) == 64
    assert entry["column_count"] == 2
    assert manifest["parents"] == [{"dataset_id": "raw", "dataset_version": "v1"}]
    assert manifest["feature_engineering_version"] == "features-v3"
    assert "C:\\" not in json.dumps(manifest)


def test_manifest_verifies_source_hash_and_schema(tmp_path):
    _root, _source, manifest_path, manifest = _write_dataset(tmp_path)

    result = verify_dataset_manifest(manifest_path)

    assert result["status"] == "VERIFIED"
    assert result["verified_file_count"] == 1
    assert result["checks"][0]["actual_sha256"] == manifest["files"][0]["sha256"]


def test_manifest_detects_changed_source_hash_and_schema(tmp_path):
    _root, source, manifest_path, _manifest = _write_dataset(tmp_path)
    source.write_text("date,price,market\n2020-01-01,10,A\n", encoding="utf-8")

    result = verify_dataset_manifest(manifest_path)

    assert result["status"] == "FAILED"
    assert {"sha256", "schema_sha256"}.issubset(result["checks"][0]["mismatches"])


def test_manifest_reports_missing_file_without_claiming_reproducibility(tmp_path):
    root = tmp_path / "data"
    root.mkdir()
    manifest_path = build_dataset_manifest(
        dataset_id="missing-source",
        version="v1",
        name="Missing source",
        root=root,
        file_paths=["not-present.csv"],
        root_env="DATA_ROOT",
        default_root="../data",
        output_path=tmp_path / "manifests" / "missing.json",
    )

    result = verify_dataset_manifest(tmp_path / "manifests" / "missing.json")

    assert manifest_path["status"] == "MISSING"
    assert result["status"] == "FAILED"
    assert result["checks"][0]["status"] == "MISSING"


def test_manifest_rejects_files_outside_configured_root(tmp_path):
    root = tmp_path / "data"
    root.mkdir()
    outside = tmp_path / "outside.csv"
    outside.write_text("x\n1\n", encoding="utf-8")

    with pytest.raises(ValueError, match="escapes"):
        build_dataset_manifest(
            dataset_id="unsafe",
            version="v1",
            name="Unsafe path",
            root=root,
            file_paths=[outside],
            root_env="DATA_ROOT",
            default_root="../data",
            output_path=tmp_path / "manifests" / "unsafe.json",
        )


def test_run_manifest_records_reproducibility_and_redacts_secrets_and_local_paths(tmp_path):
    run = build_run_manifest(
        run_id="run-1",
        model_name="fixture-model",
        dataset_id="fixture",
        dataset_version="v1",
        repository_root=Path(__file__).resolve().parents[2],
        training_config={"seed": 12, "api_key": "do-not-record", "data_root": "C:\\private\\dataset"},
        status="COMPLETED",
        seed_values={"python": 12},
        feature_schema_version="features-v1",
        transformation_versions={"features": "v1"},
    )

    assert run["run_id"] == "run-1"
    assert run["environment"]["python"]
    assert run["random_seeds"] == {"python": 12}
    assert run["training_config"]["api_key"] == "<redacted>"
    assert run["training_config"]["data_root"] == "<configured-path>"
    assert run["repository"]["commit"]


def test_candidate_artifact_hash_is_verified_and_tampering_is_detected(tmp_path):
    artifact_root = tmp_path / "models"
    artifact_root.mkdir()
    artifact = artifact_root / "candidate.bin"
    artifact.write_bytes(b"verified artifact bytes")
    record = create_model_candidate(
        model_id="candidate-1",
        model_name="fixture model",
        model_version="v1",
        task="market_forecast",
        artifact_path=artifact,
        artifact_root=artifact_root,
        dataset_id="market-test",
        dataset_version="v1",
        training_run_id="run-1",
        feature_schema_version="features-v1",
        training_config_ref="runs/run-1/config.json",
        evaluation_report_ref="runs/run-1/evaluation.json",
        framework="fixture",
        runtime_version="1",
    )

    assert record["status"] == "CANDIDATE"
    assert verify_model_artifact(record, artifact_root)["status"] == "VERIFIED"
    assert not approved_model_is_deployable(record, artifact_root)
    artifact.write_bytes(b"changed artifact bytes")
    assert verify_model_artifact(record, artifact_root)["status"] == "MISMATCH"


def test_candidate_path_cannot_escape_artifact_root(tmp_path):
    artifact_root = tmp_path / "models"
    artifact_root.mkdir()
    artifact = tmp_path / "outside.bin"
    artifact.write_bytes(b"not registered")

    with pytest.raises(ValueError, match="inside"):
        create_model_candidate(
            model_id="escape",
            model_name="fixture",
            model_version="v1",
            task="disease_detection",
            artifact_path=artifact,
            artifact_root=artifact_root,
            dataset_id="dataset",
            dataset_version="v1",
            training_run_id="run",
            feature_schema_version=None,
            training_config_ref="config.json",
            evaluation_report_ref=None,
            framework="fixture",
            runtime_version="1",
        )


def _approval_fixture(tmp_path: Path):
    data_root, _source, dataset_manifest_path, dataset_manifest = _write_dataset(tmp_path)
    artifact_root = tmp_path / "models"
    artifact_root.mkdir()
    artifact = artifact_root / "model.bin"
    artifact.write_bytes(b"model bytes")
    record = create_model_candidate(
        model_id="tomato-h1",
        model_name="Tomato forecast",
        model_version="v1",
        task="market_forecast",
        artifact_path=artifact,
        artifact_root=artifact_root,
        dataset_id=dataset_manifest["dataset_id"],
        dataset_version=dataset_manifest["dataset_version"],
        training_run_id="run-2026-01",
        feature_schema_version="features-v1",
        training_config_ref="runs/run-2026-01/config.json",
        evaluation_report_ref="runs/run-2026-01/evaluation.json",
        framework="fixture",
        runtime_version="1",
    )
    run_path = tmp_path / "run.json"
    run = build_run_manifest(
        run_id="run-2026-01",
        model_name="Tomato forecast",
        dataset_id=dataset_manifest["dataset_id"],
        dataset_version=dataset_manifest["dataset_version"],
        repository_root=Path(__file__).resolve().parents[2],
        training_config={"seed": 42, "feature_schema_version": "features-v1"},
        status="COMPLETED",
        feature_schema_version="features-v1",
    )
    run_path.write_text(json.dumps(run), encoding="utf-8")
    evaluation_path = tmp_path / "evaluation.json"
    evaluation_path.write_text(json.dumps({
        "status": "PASS",
        "model_id": "tomato-h1",
        "run_id": "run-2026-01",
        "dataset_id": dataset_manifest["dataset_id"],
        "dataset_version": dataset_manifest["dataset_version"],
        "evaluation_method": "chronological held-out fixture",
        "evaluation_period": {"start": "2021-01-01", "end": "2021-12-31"},
        "sample_count": 2,
        "model_metrics": {"mae": 8.0, "rmse": 9.0, "wape": 7.5, "r2": 0.8},
        "baseline": {
            "model_family": "last_observation_baseline",
            "mae": 10.0,
            "rmse": 12.0,
            "evaluation_period": {"start": "2021-01-01", "end": "2021-12-31"},
        },
    }), encoding="utf-8")
    return artifact_root, dataset_manifest_path, run_path, evaluation_path, record


def test_approval_requires_and_accepts_matched_baseline_evidence(tmp_path):
    artifact_root, dataset_path, run_path, evaluation_path, record = _approval_fixture(tmp_path)

    approved = approve_model_record(
        record,
        artifact_root=artifact_root,
        dataset_manifest_path=dataset_path,
        run_manifest_path=run_path,
        evaluation_report_path=evaluation_path,
        approver="reviewer",
        reason="Matched chronological baseline evidence passed.",
    )

    assert approved["status"] == "APPROVED"
    assert approved["baseline_evaluation_period"] == approved["evaluation_period"]
    assert approved_model_is_deployable(approved, artifact_root)


def test_approval_rejects_missing_run_or_evaluation_evidence(tmp_path):
    artifact_root, dataset_path, run_path, evaluation_path, record = _approval_fixture(tmp_path)
    report = json.loads(evaluation_path.read_text(encoding="utf-8"))
    report["baseline"]["evaluation_period"] = {"start": "2020-01-01", "end": "2020-12-31"}
    evaluation_path.write_text(json.dumps(report), encoding="utf-8")

    with pytest.raises(ValueError, match="same period"):
        approve_model_record(
            record,
            artifact_root=artifact_root,
            dataset_manifest_path=dataset_path,
            run_manifest_path=run_path,
            evaluation_report_path=evaluation_path,
            approver="reviewer",
            reason="Mismatched period must fail.",
        )


def test_rejected_models_are_never_deployable(tmp_path):
    artifact_root = tmp_path / "models"
    artifact_root.mkdir()
    artifact = artifact_root / "rejected.bin"
    artifact.write_bytes(b"artifact")
    record = create_model_candidate(
        model_id="rejected-1",
        model_name="rejected model",
        model_version="v1",
        task="disease_detection",
        artifact_path=artifact,
        artifact_root=artifact_root,
        dataset_id="dataset",
        dataset_version="v1",
        training_run_id="run",
        feature_schema_version=None,
        training_config_ref="config.json",
        evaluation_report_ref="evaluation.json",
        framework="fixture",
        runtime_version="1",
    )
    record["status"] = "REJECTED"
    record["approval"] = {"reason": "failed evaluation"}

    assert not approved_model_is_deployable(record, artifact_root)


def test_missing_model_artifact_fails_with_clear_status(tmp_path):
    record = {
        "artifact_path": "missing.bin",
        "artifact_sha256": "0" * 64,
    }

    result = verify_model_artifact(record, tmp_path)

    assert result["status"] == "MISSING"
    assert result["path"] == "missing.bin"


def test_disease_class_map_matches_pinned_model_output_and_preprocessing():
    service_root = Path(__file__).resolve().parents[1]
    class_map = json.loads((service_root / "provenance" / "disease_class_map_v1.json").read_text(encoding="utf-8"))
    image = Image.new("RGB", (12, 20), color=(32, 64, 96))
    tensor = DiseasePredictor.preprocess_image(image)

    assert class_map["class_count"] == len(CLASS_NAMES_LIST) == 38
    assert [item["label"] for item in class_map["classes"]] == CLASS_NAMES_LIST
    assert tensor.shape == (1, 380, 380, 3)
    assert tensor.min() >= 0 and tensor.max() <= 255
    assert MODEL_CHECKPOINT_SHA256 == "4f34b8da5c996362a6d20582a090f1f9a67926e591922156a780046c66493fed"


def test_disease_artifact_matches_candidate_registry_hash():
    service_root = Path(__file__).resolve().parents[1]
    records = json.loads((service_root / "provenance" / "model_registry.json").read_text(encoding="utf-8"))
    record = next(item for item in records if item.get("task") == "disease_detection")
    verification = verify_model_artifact(record, service_root / "models")

    assert record["status"] == "CANDIDATE"
    assert verification["status"] == "VERIFIED"
    assert verification["actual_sha256"] == MODEL_CHECKPOINT_SHA256


def test_disease_approval_rejects_validation_only_evidence(tmp_path):
    data_root, _source, dataset_path, dataset = _write_dataset(tmp_path)
    artifact_root = tmp_path / "models"
    artifact_root.mkdir()
    artifact = artifact_root / "disease.bin"
    artifact.write_bytes(b"disease model")
    record = create_model_candidate(
        model_id="disease-candidate",
        model_name="Disease fixture",
        model_version="v1",
        task="disease_detection",
        artifact_path=artifact,
        artifact_root=artifact_root,
        dataset_id=dataset["dataset_id"],
        dataset_version=dataset["dataset_version"],
        training_run_id="disease-run",
        feature_schema_version="class-map-v1",
        training_config_ref="run/config.json",
        evaluation_report_ref="run/evaluation.json",
        framework="fixture",
        runtime_version="1",
    )
    run_path = tmp_path / "disease-run.json"
    run = build_run_manifest(
        run_id="disease-run",
        model_name="Disease fixture",
        dataset_id=dataset["dataset_id"],
        dataset_version=dataset["dataset_version"],
        repository_root=Path(__file__).resolve().parents[2],
        training_config={"seed": 7},
        status="COMPLETED",
    )
    run_path.write_text(json.dumps(run), encoding="utf-8")
    evaluation_path = tmp_path / "disease-evaluation.json"
    evaluation_path.write_text(json.dumps({
        "status": "PASS",
        "model_id": "disease-candidate",
        "run_id": "disease-run",
        "dataset_id": dataset["dataset_id"],
        "dataset_version": dataset["dataset_version"],
        "evaluation_method": "validation split",
        "sample_count": 10,
        "split": "validation",
        "independent_test": False,
        "metrics": {"accuracy": 0.99},
    }), encoding="utf-8")

    with pytest.raises(ValueError, match="independent held-out test"):
        approve_model_record(
            record,
            artifact_root=artifact_root,
            dataset_manifest_path=dataset_path,
            run_manifest_path=run_path,
            evaluation_report_path=evaluation_path,
            approver="reviewer",
            reason="Validation evidence alone is insufficient.",
        )


def test_checkpoint_finalize_writes_portable_run_and_artifact_metadata(tmp_path):
    drive_root = tmp_path / "private-artifacts"
    storage = StorageConfig(
        drive_root=drive_root,
        local_staging_root=tmp_path / "local-staging",
        use_local_staging=False,
    )
    config = TrainingExperimentConfig(storage=storage, random_seed=123)
    manager = CheckpointManager(config)
    artifact = drive_root / "trained_models" / "model.bin"
    artifact.parent.mkdir(parents=True)
    artifact.write_bytes(b"checkpoint fixture")

    metadata_path = manager.finalize_experiment(
        final_metrics={"validation_mae": 2.5},
        duration_seconds=12.0,
        model_artifact_path=artifact,
        library_versions={"fixture": "1.0"},
        gpu_info={"device": "CPU"},
    )
    metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
    run_path = manager.drive_dir / "run_manifest.json"
    run = json.loads(run_path.read_text(encoding="utf-8"))

    assert metadata["artifact_location"].endswith("trained_models/model.bin")
    assert metadata["artifact_sha256"]
    assert run["status"] == "COMPLETED"
    assert run["random_seeds"]["configured"] == 123
    assert str(tmp_path) not in metadata_path.read_text(encoding="utf-8")
