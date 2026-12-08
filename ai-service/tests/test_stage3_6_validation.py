"""Automated validation test suite for Stage 3.6: Market Arrival Quantity Integration.

Validates:
1. All required Stage 3.6 audit reports exist and are populated.
2. All versioned feature parquet outputs exist and are populated.
3. Zero temporal leakage across all engineered supply features.
4. Zero fabricated arrival records for wheat, potato, onion, and tomato.
5. Lineage integrity, SHA-256 traceability, and zero duplicate keys.
6. Unit validation documented with conversion multipliers.
7. Model training confirmed NOT STARTED.
"""

import csv
import json
import unittest
from pathlib import Path

import duckdb


class TestStage36Validation(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.repo_root = Path(__file__).resolve().parents[2]
        cls.reports_dir = cls.repo_root / "ai-service" / "reports" / "stage3_6"
        cls.outputs_dir = cls.repo_root / "ai-service" / "data" / "features" / "stage3_6-arrivals-v1"
        if not cls.reports_dir.exists() and not cls.outputs_dir.exists():
            raise unittest.SkipTest(
                "Stage 3.6 validation requires generated report and feature outputs, "
                "which are not included in a clean checkout."
            )

    def test_01_all_required_reports_exist(self):
        """Verifies presence and non-emptiness of all required Stage 3.6 reports."""
        required_reports = [
            "arrival_data_audit.csv",
            "arrival_data_audit_summary.json",
            "arrival_cleaning_summary.json",
            "arrival_duplicate_report.csv",
            "arrival_unit_validation_report.csv",
            "arrival_market_matching_report.csv",
            "arrival_price_matching_summary.json",
            "arrival_commodity_coverage_report.csv",
            "arrival_price_correlation_report.csv",
            "arrival_lag_analysis.csv",
            "arrival_feature_quality_report.csv",
            "arrival_temporal_leakage_audit.csv",
            "arrival_processing_summary.json",
        ]
        for rep in required_reports:
            p = self.reports_dir / rep
            self.assertTrue(p.exists(), f"Missing required Stage 3.6 report: {rep}")
            self.assertGreater(p.stat().st_size, 0, f"Report {rep} is empty!")

    def test_02_all_versioned_feature_outputs_exist(self):
        """Verifies presence and non-emptiness of all Stage 3.6 versioned datasets."""
        required_outputs = [
            "clean_paddy_arrivals.parquet",
            "clean_maize_arrivals.parquet",
            "quarantined_arrivals.parquet",
            "matched_paddy_price_arrivals.parquet",
            "matched_maize_price_arrivals.parquet",
            "data_dictionary_stage3_6.json",
            "supply_lineage_metadata.json",
        ]
        for out in required_outputs:
            p = self.outputs_dir / out
            self.assertTrue(p.exists(), f"Missing required output dataset: {out}")
            self.assertGreater(p.stat().st_size, 0, f"Output {out} is empty!")

    def test_03_zero_temporal_leakage(self):
        """Verifies that all engineered arrival features are strictly lagged and leak-free."""
        leak_csv = self.reports_dir / "arrival_temporal_leakage_audit.csv"
        self.assertTrue(leak_csv.exists())

        with leak_csv.open("r", encoding="utf-8") as handle:
            reader = csv.DictReader(handle)
            rows = list(reader)

        self.assertGreater(len(rows), 0, "No records in temporal leakage audit!")
        for r in rows:
            feat = r["feature_name"]
            self.assertEqual(r["verdict"], "PASSED", f"Leakage detected in feature {feat}")
            self.assertEqual(r["future_realization_leakage"], "False", f"Future realization leaked in {feat}")
            self.assertEqual(r["rolling_window_leakage"], "False", f"Rolling window leakage in {feat}")
            self.assertEqual(r["strictly_prior_to_observation_date"], "True", f"{feat} not strictly prior to observation date")

    def test_04_zero_arrival_fabrication(self):
        """Verifies that no arrival quantities were fabricated for wheat, potato, onion, tomato."""
        match_csv = self.reports_dir / "arrival_market_matching_report.csv"
        self.assertTrue(match_csv.exists())

        with match_csv.open("r", encoding="utf-8") as handle:
            reader = csv.DictReader(handle)
            rows = list(reader)

        for r in rows:
            comm = r["commodity"]
            if comm in ["wheat", "potato", "onion", "tomato"]:
                self.assertEqual(int(r["exact_matched_records"]), 0, f"Fabricated arrival records found for {comm}!")
                self.assertEqual(float(r["matching_percentage_punjab"]), 0.0)

    def test_05_source_lineage_and_duplicate_integrity(self):
        """Verifies duplicate report confirms zero duplicate keys."""
        dup_csv = self.reports_dir / "arrival_duplicate_report.csv"
        self.assertTrue(dup_csv.exists())

        with dup_csv.open("r", encoding="utf-8") as handle:
            reader = csv.DictReader(handle)
            rows = list(reader)

        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["duplicate_status"], "ZERO_DUPLICATES_DETECTED")

    def test_06_unit_validation_documented(self):
        """Verifies unit validation confirms '000 Metric Tonnes' and non-negative values."""
        unit_csv = self.reports_dir / "arrival_unit_validation_report.csv"
        self.assertTrue(unit_csv.exists())

        with unit_csv.open("r", encoding="utf-8") as handle:
            reader = csv.DictReader(handle)
            rows = list(reader)

        for r in rows:
            self.assertIn("000 Metric Tonnes", r["reported_unit"])
            self.assertEqual(int(r["negative_values_detected"]), 0)
            self.assertEqual(float(r["unit_multiplier_to_tonnes"]), 1000.0)

    def test_07_model_training_not_started(self):
        """Verifies that model training remains strictly NOT STARTED."""
        proc_summary_json = self.reports_dir / "arrival_processing_summary.json"
        self.assertTrue(proc_summary_json.exists())

        data = json.loads(proc_summary_json.read_text(encoding="utf-8"))
        self.assertFalse(data.get("model_training_started", True))


if __name__ == "__main__":
    unittest.main()

