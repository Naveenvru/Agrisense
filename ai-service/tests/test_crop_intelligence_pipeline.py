"""Tests for AgriSense Multi-Dataset Crop Intelligence & Ranking Engine."""
from __future__ import annotations

import json
import sys
from pathlib import Path

from fastapi.testclient import TestClient

AI_ROOT = Path(__file__).resolve().parents[1]
if str(AI_ROOT) not in sys.path:
    sys.path.insert(0, str(AI_ROOT))

import main
from src.crop_intelligence.ranking_engine import generate_ranked_recommendations


def test_colab_notebook_valid_nbformat():
    nb_path = AI_ROOT / "notebooks" / "AgriSense_Crop_Intelligence_Colab.ipynb"
    assert nb_path.exists()
    nb = json.loads(nb_path.read_text(encoding="utf-8"))
    assert nb["nbformat"] == 4
    assert len(nb["cells"]) >= 10


def test_crop_intelligence_ranking_respects_missing_npk_and_distinguishes_facts():
    meta_path = AI_ROOT / "AgriSense_Crop_Intelligence" / "model_metadata.json"
    if not meta_path.exists():
        # Verify FastAPI fails cleanly with 503 before artifacts exist rather than fabricating results
        client = TestClient(main.app)
        main.os.environ["AI_SERVICE_AUTH_TOKEN"] = "test-token"
        resp = client.post(
            "/crop-intelligence/recommend",
            headers={"X-AgriSense-Service-Token": "test-token"},
            json={"state": "Karnataka", "district": "Kolar", "season": "Kharif", "top_k": 3},
        )
        assert resp.status_code == 503
        return

    res = generate_ranked_recommendations(
        {"state": "Karnataka", "district": "Kolar", "season": "Kharif", "top_k": 5}
    )
    assert res["location"]["district"]
    assert res["recommended_crop"] is not None
    assert 1 <= len(res["recommendations"]) <= 5
    top = res["recommendations"][0]
    assert top["predictions"]["fertilizer"]["status"] == "unavailable_missing_npk"
    assert top["predictions"]["fertilizer"]["recommended_fertilizer_category"] is None
    assert "observed_historical_facts" in top
    assert "predictions" in top


def test_crop_intelligence_api_route_with_and_without_npk(monkeypatch):
    meta_path = AI_ROOT / "AgriSense_Crop_Intelligence" / "model_metadata.json"
    if not meta_path.exists():
        return
    monkeypatch.setenv("AI_SERVICE_AUTH_TOKEN", "phase12-secret")
    client = TestClient(main.app)

    h = client.get("/crop-intelligence/health", headers={"X-AgriSense-Service-Token": "phase12-secret"})
    assert h.status_code == 200
    assert h.json()["artifacts_ready"] is True

    r = client.post(
        "/crop-intelligence/recommend",
        headers={"X-AgriSense-Service-Token": "phase12-secret"},
        json={
            "state": "Karnataka",
            "district": "Belagavi",
            "season": "Kharif",
            "soil_ph": 6.4,
            "nitrogen": 45,
            "phosphorus": 28,
            "potassium": 32,
            "top_k": 3,
        },
    )
    assert r.status_code == 200
    data = r.json()
    assert len(data["recommendations"]) == 3
    assert data["recommendations"][0]["predictions"]["fertilizer"]["status"] == "predicted_auxiliary"
