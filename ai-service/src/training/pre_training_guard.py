"""Pre-training guard for AgriSense ML pipeline.

Enforces 7 strict pre-conditions before authorizing any model training:
1. Stage 4 Phase 2 reports exist.
2. Required split manifest files exist.
3. Split manifest schema is valid.
4. Leakage checks passed (zero temporal leakage).
5. Final holdout (2026) is strictly isolated.
6. Target definitions are explicitly selected (never mixed).
7. Training and validation data are available.

If ANY check fails, halts execution immediately to prevent data leakage and invalid models.
"""

from __future__ import annotations

import csv
import json
import logging
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import duckdb

from .config import TargetDefinition, TrainingExperimentConfig, ValidationFold

LOGGER = logging.getLogger("pre_training_guard")

REQUIRED_PHASE2_REPORTS = [
    "stage4_split_summary.csv",
    "stage4_split_summary.json",
    "stage4_purge_report.csv",
    "stage4_series_eligibility.csv",
    "stage4_target_coverage_by_year.csv",
    "stage4_target_date_integrity.csv",
    "stage4_temporal_leakage_audit.csv",
    "stage4_lineage_integrity.csv",
    "stage4_phase2_processing_summary.json",
]

REQUIRED_MANIFEST_COLUMNS = [
    "target_definition",
    "requested_commodity",
    "horizon_days",
    "state",
    "district",
    "market",
    "commodity",
    "variety",
    "grade",
    "feature_date",
    "target_date",
    "target_value",
    "target_offset_days",
    "source_file",
    "source_row",
    "source_record_hash",
    "source_year",
]


class PreTrainingGuardViolation(Exception):
    """Raised when pre-training guard conditions are not met."""


@dataclass
class GuardCheckResult:
    passed: bool
    details: dict[str, Any]
    violations: list[str]


class PreTrainingGuard:
    def __init__(self, data_root: Path, reports_root: Path, splits_version: str = "stage4-v1") -> None:
        self.data_root = Path(data_root)
        self.reports_root = Path(reports_root)
        self.splits_version = splits_version
        self.splits_root = self.data_root / "splits" / splits_version

    def check_all(self, config: TrainingExperimentConfig) -> GuardCheckResult:
        violations: list[str] = []
        details: dict[str, Any] = {}

        # 1. Stage 4 Phase 2 reports exist
        missing_reports = [
            rep for rep in REQUIRED_PHASE2_REPORTS if not (self.reports_root / rep).exists()
        ]
        if missing_reports:
            violations.append(f"Missing required Phase 2 reports: {missing_reports}")
        details["phase2_reports_present"] = len(missing_reports) == 0

        # 2. Required split manifest directory & files exist
        manifest_dir = (
            self.splits_root
            / f"target_definition={config.target_definition.value}"
            / f"commodity={config.commodity}"
            / f"horizon_days={config.horizon_days}"
        )
        if not manifest_dir.exists():
            violations.append(f"Manifest directory not found: {manifest_dir}")
            details["manifest_directory_exists"] = False
        else:
            details["manifest_directory_exists"] = True
            canonical_files = [
                "train_fold_1.parquet",
                "validation_fold_1.parquet",
                "validation_fold_2.parquet",
                "validation_fold_3.parquet",
                "final_holdout_2026.parquet",
            ]
            missing_files = [f for f in canonical_files if not (manifest_dir / f).exists()]
            if missing_files:
                violations.append(f"Missing canonical split files in {manifest_dir}: {missing_files}")
            details["split_files_present"] = len(missing_files) == 0

        # 3. Split manifest schema valid
        if details.get("split_files_present", False):
            sample_file = manifest_dir / "train_fold_1.parquet"
            con = duckdb.connect()
            try:
                schema_cols = [
                    row[0]
                    for row in con.execute(
                        f"DESCRIBE SELECT * FROM read_parquet('{str(sample_file).replace(chr(92), '/')}')"
                    ).fetchall()
                ]
                missing_cols = [c for c in REQUIRED_MANIFEST_COLUMNS if c not in schema_cols]
                if missing_cols:
                    violations.append(f"Split manifest schema missing required columns: {missing_cols}")
                details["manifest_schema_valid"] = len(missing_cols) == 0
            except Exception as e:
                violations.append(f"Failed to inspect manifest schema: {e}")
                details["manifest_schema_valid"] = False
            finally:
                con.close()
        else:
            details["manifest_schema_valid"] = False

        # 4. Leakage checks passed
        leakage_csv = self.reports_root / "stage4_temporal_leakage_audit.csv"
        if leakage_csv.exists():
            with leakage_csv.open("r", encoding="utf-8") as handle:
                reader = csv.DictReader(handle)
                failed_leakage_rows = [
                    row for row in reader if row.get("verdict") != "PASSED" or row.get("leakage_detected") == "True"
                ]
                if failed_leakage_rows:
                    violations.append(f"Temporal leakage detected in {len(failed_leakage_rows)} audit rows!")
                details["leakage_audit_passed"] = len(failed_leakage_rows) == 0
        else:
            violations.append("Cannot verify leakage: stage4_temporal_leakage_audit.csv missing")
            details["leakage_audit_passed"] = False

        # 5. Final holdout isolated (2026)
        if config.validation_fold != ValidationFold.FINAL_HOLDOUT:
            # Verify training fold contains no 2026 dates
            if details.get("split_files_present", False):
                con = duckdb.connect()
                try:
                    p1 = str(manifest_dir / "train_fold_1.parquet").replace("\\", "/")
                    max_date = con.execute(
                        f"SELECT max(feature_date), max(target_date) FROM read_parquet('{p1}')"
                    ).fetchone()
                    if max_date[0] and str(max_date[0]) >= "2026-01-01":
                        violations.append(f"Holdout 2026 feature dates leaked into training: {max_date[0]}")
                    if max_date[1] and str(max_date[1]) >= "2020-01-01":
                        violations.append(f"Target date entered Fold 1 validation period: {max_date[1]}")
                    details["holdout_2026_isolated"] = True
                except Exception as e:
                    violations.append(f"Holdout check failed: {e}")
                    details["holdout_2026_isolated"] = False
                finally:
                    con.close()
            else:
                details["holdout_2026_isolated"] = False
        else:
            details["holdout_2026_isolated"] = True

        # 6. Target definition explicitly selected and unmixed
        valid_defs = [td.value for td in TargetDefinition]
        if config.target_definition.value not in valid_defs:
            violations.append(f"Invalid or unselected target definition: {config.target_definition}")
            details["target_definition_explicit"] = False
        else:
            details["target_definition_explicit"] = True

        # 7. Training and validation data availability
        if details.get("split_files_present", False):
            con = duckdb.connect()
            try:
                p_train = str(manifest_dir / "train_fold_1.parquet").replace("\\", "/")
                p_val = str(manifest_dir / "validation_fold_1.parquet").replace("\\", "/")
                c_train = con.execute(f"SELECT count(*) FROM read_parquet('{p_train}')").fetchone()[0]
                c_val = con.execute(f"SELECT count(*) FROM read_parquet('{p_val}')").fetchone()[0]
                if c_train == 0 or c_val == 0:
                    violations.append(f"Empty dataset partition: train={c_train}, val={c_val}")
                details["data_available"] = c_train > 0 and c_val > 0
            except Exception as e:
                violations.append(f"Failed to check data counts: {e}")
                details["data_available"] = False
            finally:
                con.close()
        else:
            details["data_available"] = False

        passed = len(violations) == 0
        return GuardCheckResult(passed=passed, details=details, violations=violations)

    def verify_or_raise(self, config: TrainingExperimentConfig) -> None:
        result = self.check_all(config)
        if not result.passed:
            err_msg = "PRE-TRAINING GUARD BLOCKED TRAINING:\n" + "\n".join(f" - {v}" for v in result.violations)
            LOGGER.error(err_msg)
            raise PreTrainingGuardViolation(err_msg)
        LOGGER.info("Pre-training guard verified all 7 conditions successfully for experiment %s.", config.experiment_id())

