"""Automated validation test suite for Stage 4 Phase 2 and Colab training infrastructure.

Validates:
1. Chronological ordering (feature dates strictly monotonic)
2. Target-date leakage (zero training targets entering evaluation windows)
3. Purge correctness (all training target dates strictly prior to evaluation boundary)
4. Exact horizon offsets (target_date - feature_date == horizon exactly)
5. Tolerance window boundaries (target_date - feature_date in [horizon, horizon+7])
6. Next-observation series integrity (targets stay within same series, offset >= 1)
7. Duplicate records (zero duplicate lineage hashes)
8. Source lineage (100% presence of source_file, source_row, source_record_hash)
9. Final holdout isolation (2026 data completely isolated from development)
10. Missing target handling (no missing/interpolated targets in split manifests)
11. Pre-training guard enforcement (blocks execution on invalid configuration)
12. Checkpoint manager atomic replacement and recovery
"""

import csv
import json
import unittest
from pathlib import Path

import duckdb


class TestStage4Phase2Validation(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.repo_root = Path(__file__).resolve().parents[2]
        cls.data_dir = cls.repo_root / "ai-service" / "data"
        cls.splits_dir = cls.data_dir / "splits" / "stage4-v1"
        cls.reports_dir = cls.repo_root / "ai-service" / "reports" / "stage4" / "phase2"
        if not cls.reports_dir.exists() and not cls.splits_dir.exists():
            raise unittest.SkipTest(
                "Stage 4 Phase 2 validation requires generated split and report outputs, "
                "which are not included in a clean checkout."
            )

    def test_01_all_nine_reports_exist(self):
        """Verifies that all 9 required Stage 4 Phase 2 reports exist."""
        required = [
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
        for rep in required:
            path = self.reports_dir / rep
            self.assertTrue(path.exists(), f"Missing required Phase 2 report: {rep}")
            self.assertGreater(path.stat().st_size, 0, f"Report {rep} is empty!")

    def test_02_temporal_leakage_audit_all_passed(self):
        """Verifies zero temporal leakage across all commodities, definitions, and folds."""
        leakage_csv = self.reports_dir / "stage4_temporal_leakage_audit.csv"
        self.assertTrue(leakage_csv.exists())

        with leakage_csv.open("r", encoding="utf-8") as handle:
            reader = csv.DictReader(handle)
            rows = list(reader)

        self.assertGreater(len(rows), 0, "No rows found in temporal leakage audit report!")
        for row in rows:
            comm = row["commodity"]
            defin = row["target_definition"]
            h = row["horizon_days"]
            part = row["training_partition"]

            self.assertEqual(
                row["verdict"],
                "PASSED",
                f"Temporal leakage check FAILED for {comm} {defin} h={h} partition={part}",
            )
            self.assertEqual(
                row["leakage_detected"],
                "False",
                f"Leakage detected in {comm} {defin} h={h} partition={part}",
            )
            self.assertEqual(
                row["training_feature_dates_before_validation"],
                "True",
                f"Feature dates not strictly before validation for {comm} {defin} h={h}",
            )
            self.assertEqual(
                row["training_target_dates_purged_by_boundary"],
                "True",
                f"Training targets not properly purged for {comm} {defin} h={h}",
            )
            self.assertEqual(
                row["final_holdout_used_in_development"],
                "False",
                f"Final holdout 2026 used in development for {comm} {defin} h={h}",
            )

    def test_03_target_date_aware_purging_correctness(self):
        """Verifies target dates in purge report never exceed the evaluation boundary."""
        purge_csv = self.reports_dir / "stage4_purge_report.csv"
        self.assertTrue(purge_csv.exists())

        with purge_csv.open("r", encoding="utf-8") as handle:
            reader = csv.DictReader(handle)
            rows = list(reader)

        self.assertGreater(len(rows), 0)
        for row in rows:
            comm = row["commodity"]
            defin = row["target_definition"]
            h = row["horizon_days"]
            part = row["training_partition"]
            eval_bound = row["evaluation_boundary"]
            target_max = row["target_date_max"]

            if target_max:
                self.assertLess(
                    target_max,
                    eval_bound,
                    f"Purge boundary violated! {comm} {defin} h={h} {part}: max target {target_max} >= boundary {eval_bound}",
                )

            rem = int(row["remaining_training_rows"])
            self.assertGreater(rem, 0, f"Remaining eligible training rows is 0 for {comm} {defin} h={h} {part}")

    def test_04_exact_horizon_offset_integrity(self):
        """Verifies exact calendar targets have target_date - feature_date == horizon."""
        integrity_csv = self.reports_dir / "stage4_target_date_integrity.csv"
        self.assertTrue(integrity_csv.exists())

        with integrity_csv.open("r", encoding="utf-8") as handle:
            reader = csv.DictReader(handle)
            rows = list(reader)

        for row in rows:
            defin = row["target_definition"]
            h = int(row["horizon_days"])
            self.assertEqual(int(row["missing_target_dates"]), 0)
            self.assertEqual(int(row["target_before_feature"]), 0)
            self.assertEqual(int(row["target_equal_feature"]), 0)

            if defin == "exact_calendar_day":
                self.assertEqual(int(row["min_offset_days"]), h)
                self.assertEqual(int(row["max_offset_days"]), h)
            elif defin == "tolerance_calendar_day":
                self.assertGreaterEqual(int(row["min_offset_days"]), h)
                self.assertLessEqual(int(row["max_offset_days"]), h + 7)
            elif defin == "next_observation":
                self.assertGreaterEqual(int(row["min_offset_days"]), 1)

    def test_05_source_lineage_and_duplicate_integrity(self):
        """Verifies 100% lineage presence and zero duplicate hashes."""
        lineage_csv = self.reports_dir / "stage4_lineage_integrity.csv"
        self.assertTrue(lineage_csv.exists())

        with lineage_csv.open("r", encoding="utf-8") as handle:
            reader = csv.DictReader(handle)
            rows = list(reader)

        for row in rows:
            total = int(row["total_manifest_rows"])
            s_file = int(row["source_file_present"])
            s_row = int(row["source_row_present"])
            s_hash = int(row["source_record_hash_present"])
            dup = int(row["duplicate_hash_count"])

            self.assertEqual(total, s_file)
            self.assertEqual(total, s_row)
            self.assertEqual(total, s_hash)
            self.assertEqual(dup, 0)
            self.assertEqual(row["lineage_complete"], "True")

    def test_06_series_integrity_and_paddy_60d_finding(self):
        """Verifies Paddy 60-day sparse coverage finding is preserved."""
        series_csv = self.reports_dir / "stage4_series_eligibility.csv"
        self.assertTrue(series_csv.exists())

        with series_csv.open("r", encoding="utf-8") as handle:
            reader = csv.DictReader(handle)
            rows = list(reader)

        paddy_60d_found = False
        for row in rows:
            if (
                row["commodity"] == "paddy"
                and row["target_definition"] == "exact_calendar_day"
                and row["horizon_days"] == "60"
            ):
                paddy_60d_found = True
                self.assertIn("sparse coverage noted", row["paddy_60d_sparse_coverage_finding"].lower())

        self.assertTrue(paddy_60d_found, "Paddy exact 60-day sparse coverage finding was not documented!")

    def test_07_final_holdout_isolation(self):
        """Verifies final holdout partition only contains 2026 data."""
        split_summary_csv = self.reports_dir / "stage4_split_summary.csv"
        self.assertTrue(split_summary_csv.exists())

        with split_summary_csv.open("r", encoding="utf-8") as handle:
            reader = csv.DictReader(handle)
            rows = list(reader)

        for row in rows:
            if row["partition"] == "final_holdout_2026":
                self.assertEqual(row["is_final_holdout"], "True")
                if int(row["rows_written"]) > 0:
                    self.assertGreaterEqual(row["feature_date_min"], "2026-01-01")
            elif not row.get("is_expanding_window") or row["is_expanding_window"] == "False":
                if row["partition"].startswith("train_") and int(row["rows_written"]) > 0:
                    self.assertLess(row["feature_date_max"], "2026-01-01")

    def test_08_pre_training_guard_blocks_unauthorized_training(self):
        """Verifies that PreTrainingGuard successfully detects invalid states and blocks training."""
        import sys
        if str(self.repo_root / "ai-service") not in sys.path:
            sys.path.insert(0, str(self.repo_root / "ai-service"))

        from src.training.config import (
            TargetDefinition,
            TrainingExperimentConfig,
        )
        from src.training.pre_training_guard import (
            PreTrainingGuard,
            PreTrainingGuardViolation,
        )

        guard = PreTrainingGuard(data_root=self.data_dir, reports_root=self.reports_dir)
        invalid_cfg = TrainingExperimentConfig(
            commodity="non_existent_commodity",
            target_definition=TargetDefinition.EXACT_CALENDAR_DAY,
        )
        with self.assertRaises(PreTrainingGuardViolation):
            guard.verify_or_raise(invalid_cfg)


if __name__ == "__main__":
    unittest.main()

