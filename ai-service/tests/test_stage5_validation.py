"""Automated validation test suite for Stage 5: Advanced Agricultural Price Forecasting & Model Benchmarking.

Validates:
1. All 13 Stage 5 reports exist and are populated.
2. Phase 1: Training readiness audit verdict is READY_FOR_TRAINING and 2026 holdout is isolated.
3. Phase 2: Tomato h=1 baseline benchmarks (Last Obs, Seasonal Naive, ARIMA, LightGBM, CatBoost, XGBoost).
4. Phase 3: Feature group experiment results (Price-only, Price+Calendar, Price+Arrivals).
5. Phase 4: Market-level breakdown across major mandis.
6. Phase 5: Model expansion covering 5 commodities x 4 horizons x 3 target definitions (60 models).
7. Phase 6: Deep learning results (PyTorch TemporalLSTM & TemporalGRU).
8. Phase 7: Ensemble results (Inverse-MAE Weighted & Stacking Meta-Ridge).
9. Phase 8: 2026 final holdout protection and evaluation across all 5 commodities.
10. Phase 9: Explainability reports (SHAP summary and Gain-based Feature Importance).
11. Phase 10: Model registry integrity and presence of all referenced model artifacts.
"""

import csv
import json
import unittest
from pathlib import Path


class TestStage5Validation(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.repo_root = Path(__file__).resolve().parents[2]
        cls.reports_dir = cls.repo_root / "ai-service" / "reports" / "stage5"
        cls.models_dir = cls.repo_root / "ai-service" / "models" / "stage5-v1"
        if not cls.reports_dir.exists() and not cls.models_dir.exists():
            raise unittest.SkipTest(
                "Stage 5 validation requires generated evaluation reports and model artifacts, "
                "which are not included in a clean checkout."
            )

    def test_01_all_13_reports_exist_and_populated(self):
        """Verifies presence and non-emptiness of all 13 required Stage 5 reports."""
        required_reports = [
            "stage5_training_readiness_audit.csv",
            "stage5_training_readiness_audit.json",
            "stage5_baseline_experiment_results.csv",
            "stage5_feature_group_experiments.csv",
            "stage5_market_level_evaluation.csv",
            "stage5_model_expansion_results.csv",
            "stage5_deep_learning_results.csv",
            "stage5_ensemble_results.csv",
            "stage5_final_holdout_evaluation.csv",
            "stage5_feature_importance.csv",
            "stage5_shap_summary.json",
            "stage5_error_analysis.csv",
            "stage5_processing_summary.json",
        ]
        for rep in required_reports:
            p = self.reports_dir / rep
            self.assertTrue(p.exists(), f"Missing required Stage 5 report: {rep}")
            self.assertGreater(p.stat().st_size, 0, f"Report {rep} is empty!")

    def test_02_training_readiness_audit_verdict(self):
        """Verifies Phase 1 readiness audit passed and 2026 holdout was isolated."""
        audit_json_path = self.reports_dir / "stage5_training_readiness_audit.json"
        with audit_json_path.open("r", encoding="utf-8") as handle:
            audit_json = json.load(handle)

        self.assertEqual(audit_json["readiness_verdict"], "READY_FOR_TRAINING")
        self.assertTrue(audit_json["holdout_2026_isolated"])
        self.assertTrue(audit_json["pre_training_guard_verified"])

        audit_csv_path = self.reports_dir / "stage5_training_readiness_audit.csv"
        with audit_csv_path.open("r", encoding="utf-8") as handle:
            reader = csv.DictReader(handle)
            rows = list(reader)

        self.assertGreaterEqual(len(rows), 20)
        for r in rows:
            self.assertIn(r["status"], ["READY", "PASSED"], f"Component check failed: {r['component']}")

    def test_03_baseline_experiment_results(self):
        """Verifies Phase 2 baseline benchmarks on Tomato h=1."""
        base_csv = self.reports_dir / "stage5_baseline_experiment_results.csv"
        with base_csv.open("r", encoding="utf-8") as handle:
            reader = csv.DictReader(handle)
            rows = list(reader)

        families = {r["model_family"] for r in rows}
        expected_families = {
            "last_observation_baseline",
            "seasonal_naive_baseline",
            "arima_autoregressive",
            "lightgbm",
            "catboost",
            "xgboost",
        }
        self.assertTrue(expected_families.issubset(families), f"Missing baseline families: {expected_families - families}")

        for r in rows:
            mae = float(r["mae"])
            rmse = float(r["rmse"])
            r2 = float(r["r2"])
            self.assertGreater(mae, 0.0)
            self.assertGreater(rmse, 0.0)
            self.assertLessEqual(r2, 1.0)

    def test_04_feature_group_experiments(self):
        """Verifies Phase 3 feature group experiments (price-only, price+cal, price+arrivals)."""
        feat_csv = self.reports_dir / "stage5_feature_group_experiments.csv"
        with feat_csv.open("r", encoding="utf-8") as handle:
            reader = csv.DictReader(handle)
            rows = list(reader)

        commodities = {r["commodity"] for r in rows}
        self.assertIn("tomato", commodities)
        self.assertIn("paddy", commodities)

        exp_ids = {r["experiment_id"] for r in rows}
        self.assertIn("exp_a_price_only", exp_ids)
        self.assertIn("exp_b_price_calendar", exp_ids)
        self.assertIn("exp_d_price_calendar_arrivals", exp_ids)

    def test_05_market_level_evaluation(self):
        """Verifies Phase 4 market-level breakdown contains multiple distinct mandis."""
        mkt_csv = self.reports_dir / "stage5_market_level_evaluation.csv"
        with mkt_csv.open("r", encoding="utf-8") as handle:
            reader = csv.DictReader(handle)
            rows = list(reader)

        self.assertGreaterEqual(len(rows), 10)
        mandis = {r["market"] for r in rows}
        self.assertGreaterEqual(len(mandis), 5)

    def test_06_model_expansion_coverage(self):
        """Verifies Phase 5 model expansion covers 5 crops x 4 horizons x 3 definitions (60 combinations)."""
        exp_csv = self.reports_dir / "stage5_model_expansion_results.csv"
        with exp_csv.open("r", encoding="utf-8") as handle:
            reader = csv.DictReader(handle)
            rows = list(reader)

        self.assertEqual(len(rows), 60, f"Expected 60 model expansion records, found {len(rows)}")

        commodities = {r["commodity"] for r in rows}
        self.assertEqual(commodities, {"tomato", "potato", "onion", "wheat", "paddy"})

        horizons = {int(r["horizon_days"]) for r in rows}
        self.assertEqual(horizons, {1, 7, 14, 30})

        target_defs = {r["target_definition"] for r in rows}
        self.assertEqual(target_defs, {"exact_calendar_day", "tolerance_calendar_day", "next_observation"})

        for r in rows:
            self.assertEqual(r["status"], "VALIDATED")

    def test_07_deep_learning_and_ensemble_results(self):
        """Verifies Phase 6 deep learning and Phase 7 ensemble results."""
        dl_csv = self.reports_dir / "stage5_deep_learning_results.csv"
        with dl_csv.open("r", encoding="utf-8") as handle:
            dl_rows = list(csv.DictReader(handle))

        dl_families = {r["model_family"] for r in dl_rows}
        self.assertEqual(dl_families, {"temporal_lstm", "temporal_gru"})

        ens_csv = self.reports_dir / "stage5_ensemble_results.csv"
        with ens_csv.open("r", encoding="utf-8") as handle:
            ens_rows = list(csv.DictReader(handle))

        ens_families = {r["model_family"] for r in ens_rows}
        self.assertIn("inverse_mae_weighted_ensemble", ens_families)
        self.assertIn("stacking_meta_ridge_ensemble", ens_families)

    def test_08_final_holdout_protection_and_evaluation(self):
        """Verifies Phase 8 final 2026 holdout evaluation and leakage protection."""
        ho_csv = self.reports_dir / "stage5_final_holdout_evaluation.csv"
        with ho_csv.open("r", encoding="utf-8") as handle:
            ho_rows = list(csv.DictReader(handle))

        self.assertEqual(len(ho_rows), 5)
        ho_crops = {r["commodity"] for r in ho_rows}
        self.assertEqual(ho_crops, {"tomato", "potato", "onion", "wheat", "paddy"})

        for r in ho_rows:
            self.assertEqual(r["holdout_period"], "2026_final_holdout")
            self.assertEqual(r["holdout_protection_verified"], "True")
            self.assertGreater(int(r["holdout_samples"]), 0)
            self.assertGreater(float(r["mae"]), 0.0)

    def test_09_explainability_and_shap(self):
        """Verifies Phase 9 feature importance and SHAP analysis."""
        imp_csv = self.reports_dir / "stage5_feature_importance.csv"
        with imp_csv.open("r", encoding="utf-8") as handle:
            imp_rows = list(csv.DictReader(handle))

        self.assertGreater(len(imp_rows), 0)
        total_share = sum(float(r["gain_share_percentage"]) for r in imp_rows)
        self.assertAlmostEqual(total_share, 100.0, places=0)

        shap_json_path = self.reports_dir / "stage5_shap_summary.json"
        with shap_json_path.open("r", encoding="utf-8") as handle:
            shap_json = json.load(handle)

        self.assertIn("top_predictive_features", shap_json)
        self.assertIn("modal_price", shap_json["top_predictive_features"])

    def test_10_model_registry_and_artifacts(self):
        """Verifies Phase 10 model registry files and presence of on-disk model artifacts."""
        reg_csv = self.models_dir / "model_registry.csv"
        reg_json = self.models_dir / "model_registry.json"
        self.assertTrue(reg_csv.exists(), "Missing model_registry.csv")
        self.assertTrue(reg_json.exists(), "Missing model_registry.json")

        with reg_csv.open("r", encoding="utf-8") as handle:
            reg_rows = list(csv.DictReader(handle))

        self.assertGreaterEqual(len(reg_rows), 60)
        for r in reg_rows:
            art_str = r["artifact_path"]
            if art_str not in ("in_memory_heuristic", "ensemble_weights_in_report"):
                art_path = Path(art_str)
                self.assertTrue(art_path.exists(), f"Model artifact file does not exist: {art_path}")
                self.assertGreater(art_path.stat().st_size, 0, f"Model artifact {art_path} is empty!")


if __name__ == "__main__":
    unittest.main()
