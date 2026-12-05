"""Unit tests for Phase 4 optional ML evaluator & dataset audit gate."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

AI_SERVICE_ROOT = Path(__file__).resolve().parent.parent
if str(AI_SERVICE_ROOT) not in sys.path:
    sys.path.insert(0, str(AI_SERVICE_ROOT))

from src.crop_recommendation_audit import (
    evaluate_ml_ranker_with_temporal_and_district_splits,
    write_verified_candidate_dataset_audit_report,
)


def test_ml_promotion_gate_requires_beating_popularity_baseline_chronologically_and_spatially():
    rng = np.random.default_rng(7)
    rows = []
    districts = ["Kolar", "Mandya", "Belagavi", "Hassan"]
    seasons = ["Kharif", "Rabi"]
    # Purely noise features correlated ONLY with district+season popularity -> ML cannot reliably beat baseline on unseen district!
    for year in (2020, 2021, 2022, 2023, 2024):
        for district in districts:
            for season in seasons:
                dominant_crop = "Ragi" if season == "Kharif" and district in ("Kolar", "Hassan") else (
                    "Paddy" if season == "Kharif" else "Bengal Gram"
                )
                for _ in range(12):
                    rows.append(
                        {
                            "year": year,
                            "district": district,
                            "season": season,
                            "ph": float(rng.uniform(5.8, 7.6)),
                            "rain_mm": float(rng.uniform(400, 900)),
                            "crop": dominant_crop,
                        }
                    )

    df = pd.DataFrame(rows)
    eval_result = evaluate_ml_ranker_with_temporal_and_district_splits(
        df,
        feature_num_cols=["ph", "rain_mm"],
        feature_cat_cols=["season"],
        cutoff_year=2022,
        heldout_districts=["Hassan"],
    )

    assert "per_crop_metrics" in eval_result["temporal_generalization"]["random_forest"]
    assert "confusion_matrix" in eval_result["temporal_generalization"]["random_forest"]
    assert "accuracy_by_district" in eval_result["district_heldout_generalization"]["random_forest"]
    assert "accuracy_by_season" in eval_result["temporal_generalization"]["random_forest"]
    assert eval_result["temporal_generalization"]["district_popularity_baseline"]["accuracy"] == 1.0
    assert eval_result["temporal_generalization"]["beats_baseline_accuracy"] is False
    assert eval_result["promote_model"] is False


def test_candidate_dataset_audit_report_persists_cleanly(tmp_path: Path):
    out_path = write_verified_candidate_dataset_audit_report(tmp_path / "phase4_audit.json")
    payload = json.loads(out_path.read_text(encoding="utf-8"))
    assert payload["promotion_decision"]["ml_crop_recommendation_promoted"] is False
    assert len(payload["datasets"]) == 6
