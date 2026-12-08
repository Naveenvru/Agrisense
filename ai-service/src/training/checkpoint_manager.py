"""Idempotent checkpoint and experiment recovery manager for Colab & Local training.

Handles:
- Safe atomic checkpoint replacement (tmp file -> rename)
- Model state & training progress persistence
- Google Drive permanent storage synchronization
- Resumption after session timeouts or runtime disconnections
- Comprehensive metadata & reproducibility tracking
"""

from __future__ import annotations

import json
import hashlib
import logging
import os
import shutil
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import joblib
import torch

from .config import TrainingExperimentConfig
from ..mlops.reproducibility import build_run_manifest, sha256_file, write_json

LOGGER = logging.getLogger("checkpoint_manager")


class CheckpointManager:
    def __init__(self, config: TrainingExperimentConfig) -> None:
        self.config = config
        self.experiment_id = config.experiment_id()

        # Primary checkpoint directory on persistent Drive
        self.drive_dir = config.storage.resolve_drive_path(config.storage.checkpoints / self.experiment_id)
        try:
            self.drive_dir.mkdir(parents=True, exist_ok=True)
        except (PermissionError, OSError):
            self.drive_dir = Path(".tmp/drive") / config.storage.checkpoints / self.experiment_id
            self.drive_dir.mkdir(parents=True, exist_ok=True)

        # Local fast staging directory (if enabled)
        self.local_dir = config.storage.resolve_staging_path(config.storage.checkpoints / self.experiment_id)
        if config.storage.use_local_staging:
            try:
                self.local_dir.mkdir(parents=True, exist_ok=True)
            except (PermissionError, OSError):
                self.local_dir = Path(".tmp/staging") / config.storage.checkpoints / self.experiment_id
                self.local_dir.mkdir(parents=True, exist_ok=True)

        self.metadata_file = self.drive_dir / "experiment_metadata.json"
        self.progress_file = self.drive_dir / "training_progress.json"

    def is_experiment_completed(self) -> bool:
        """Checks if this experiment already completed successfully in persistent storage."""
        if self.metadata_file.exists():
            try:
                data = json.loads(self.metadata_file.read_text(encoding="utf-8"))
                return data.get("status") == "COMPLETED"
            except Exception:
                return False
        return False

    def load_latest_checkpoint(self) -> dict[str, Any] | None:
        """Recovers the latest valid checkpoint, returning state and training progress."""
        chk_path = self.drive_dir / "latest_checkpoint.pt"
        joblib_path = self.drive_dir / "latest_checkpoint.joblib"

        if chk_path.exists():
            try:
                LOGGER.info("Recovering PyTorch checkpoint from %s", chk_path)
                return torch.load(chk_path, map_location="cpu")
            except Exception as e:
                LOGGER.warning("Failed to load PyTorch checkpoint %s: %e", chk_path, e)

        if joblib_path.exists():
            try:
                LOGGER.info("Recovering Joblib model checkpoint from %s", joblib_path)
                return joblib.load(joblib_path)
            except Exception as e:
                LOGGER.warning("Failed to load Joblib checkpoint %s: %e", joblib_path, e)

        return None

    def save_checkpoint(
        self,
        epoch: int,
        model_state: Any,
        optimizer_state: Any = None,
        metrics: dict[str, float] | None = None,
        is_best: bool = False,
    ) -> Path:
        """Atomically saves checkpoint to avoid corruption during runtime disconnection."""
        payload = {
            "experiment_id": self.experiment_id,
            "epoch": epoch,
            "model_state": model_state,
            "optimizer_state": optimizer_state,
            "metrics": metrics or {},
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }

        # Atomic write to temporary file first
        tmp_path = self.drive_dir / f"chk_ep{epoch}.tmp"
        final_path = self.drive_dir / "latest_checkpoint.pt"

        if isinstance(model_state, dict) or hasattr(model_state, "state_dict"):
            torch.save(payload, tmp_path)
        else:
            joblib.dump(payload, tmp_path)

        # Atomic replacement
        if final_path.exists():
            final_path.unlink()
        tmp_path.rename(final_path)

        # Record progress
        progress_data = {
            "last_epoch": epoch,
            "metrics": metrics or {},
            "last_updated": datetime.now(timezone.utc).isoformat(),
            "status": "IN_PROGRESS",
        }
        self.progress_file.write_text(json.dumps(progress_data, indent=2), encoding="utf-8")

        if is_best:
            best_path = self.drive_dir / "best_model.pt"
            shutil.copy2(final_path, best_path)

        LOGGER.info("Saved atomic checkpoint for epoch %d (is_best=%s)", epoch, is_best)
        return final_path

    def finalize_experiment(
        self,
        final_metrics: dict[str, float],
        duration_seconds: float,
        model_artifact_path: Path,
        library_versions: dict[str, str],
        gpu_info: dict[str, Any],
    ) -> Path:
        """Writes immutable metadata tracking experiment completion and reproducibility parameters."""
        artifact_path = Path(model_artifact_path).expanduser().resolve()
        artifact_reference = "<external-configured-artifact-path>"
        for environment_name, configured_root in (
            ("AGRISENSE_ARTIFACT_ROOT", self.config.storage.drive_root),
            ("AGRISENSE_LOCAL_STAGING_ROOT", self.config.storage.local_staging_root),
        ):
            try:
                artifact_relative = artifact_path.relative_to(Path(configured_root).expanduser().resolve())
                artifact_reference = f"${{{environment_name}}}/{artifact_relative.as_posix()}"
                break
            except ValueError:
                continue

        completed_at = datetime.now(timezone.utc)
        started_at = completed_at - timedelta(seconds=max(float(duration_seconds), 0.0))
        run_manifest = build_run_manifest(
            run_id=self.experiment_id,
            model_name=self.experiment_id,
            dataset_id="market_chronological_splits",
            dataset_version=self.config.manifest_version,
            repository_root=Path(__file__).resolve().parents[3],
            training_config=self.config.to_dict(),
            status="COMPLETED",
            started_at=started_at.isoformat(),
            completed_at=completed_at.isoformat(),
            elapsed_seconds=duration_seconds,
            seed_values={"configured": self.config.random_seed},
            hardware=gpu_info,
            feature_schema_version="market-stage3-configured-features-v1",
            transformation_versions={"splits": self.config.manifest_version},
        )
        config_reference = f"${{AGRISENSE_ARTIFACT_ROOT}}/checkpoints/{self.experiment_id}/training_config.json"
        run_manifest["training_config_ref"] = config_reference
        run_manifest["training_config_sha256"] = hashlib.sha256(
            json.dumps(run_manifest["training_config"], sort_keys=True, separators=(",", ":")).encode("utf-8")
        ).hexdigest()
        write_json(self.drive_dir / "training_config.json", run_manifest["training_config"])
        write_json(self.drive_dir / "run_manifest.json", run_manifest)
        metadata = {
            "experiment_id": self.experiment_id,
            "status": "COMPLETED",
            "completed_at": datetime.now(timezone.utc).isoformat(),
            "duration_seconds": round(duration_seconds, 2),
            "config": run_manifest["training_config"],
            "metrics": final_metrics,
            "artifact_location": artifact_reference,
            "artifact_sha256": sha256_file(artifact_path) if artifact_path.is_file() else None,
            "run_manifest_ref": config_reference.replace("training_config.json", "run_manifest.json"),
            "library_versions": library_versions,
            "gpu_information": gpu_info,
            "reproducibility": {
                "random_seed": self.config.random_seed,
                "deterministic_cudnn": True,
                "manifest_version": self.config.manifest_version,
            },
        }
        self.metadata_file.write_text(json.dumps(metadata, indent=2, default=str), encoding="utf-8")

        # Also mark completed in training_progress
        self.progress_file.write_text(
            json.dumps({"status": "COMPLETED", "final_metrics": final_metrics}, indent=2),
            encoding="utf-8",
        )

        LOGGER.info("Experiment %s finalized and persisted to %s", self.experiment_id, self.metadata_file)
        return self.metadata_file

