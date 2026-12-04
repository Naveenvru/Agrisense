from pathlib import Path

import numpy as np
import pandas as pd

from api.routes import market
from src.llm.provider import DeterministicAgronomicEngine
from src.rag.bge_m3_embeddings import BgeM3EmbeddingFunction


def test_market_answer_does_not_invent_price_without_observation():
    engine = DeterministicAgronomicEngine()
    engine.live_prices = {}

    answer = engine._answer_market_query("tomato price in Bengaluru", "tomato price in bengaluru", False)

    assert "No verified mandi observations" in answer
    assert "₹" not in answer
    assert "forecast" not in answer.lower()


def test_market_answer_uses_observation_and_does_not_invent_forecast():
    engine = DeterministicAgronomicEngine()
    engine.live_prices = {
        "tomato": [{
            "commodity": "Tomato",
            "market": "Kolar APMC",
            "district": "Kolar",
            "observation_date": "2026-12-01",
            "modal_price": 1725,
            "min_price": 1600,
            "max_price": 1800,
            "source_provider": "AGMARKNET",
        }]
    }

    answer = engine._answer_market_query("tomato price in Kolar", "tomato price in kolar", False)

    assert "₹1,725.00" in answer
    assert "2026-12-01" in answer
    assert "AGMARKNET" in answer
    assert "forecast" in answer.lower()
    assert "7-Day Projected" not in answer
    assert "₹1,580" not in answer


def test_market_answer_does_not_substitute_another_market():
    engine = DeterministicAgronomicEngine()
    engine.live_prices = {
        "tomato": [{
            "commodity": "Tomato",
            "market": "Kolar APMC",
            "district": "Kolar",
            "observation_date": "2026-12-01",
            "modal_price": 1725,
            "source_provider": "AGMARKNET",
        }]
    }

    answer = engine._answer_market_query("tomato price in Bengaluru", "tomato price in bengaluru", False)

    assert "No verified tomato observation is available for bengaluru" in answer
    assert "₹1,725" not in answer


def test_market_catalogs_return_empty_when_canonical_data_is_missing(monkeypatch):
    monkeypatch.setattr(market, "get_canonical_data", lambda: pd.DataFrame())

    assert market.get_markets() == []
    assert market.get_commodities() == []


def test_forecasting_health_does_not_claim_models_without_registry(monkeypatch, tmp_path):
    monkeypatch.setattr(market, "MODEL_REGISTRY_PATH", tmp_path / "missing_registry.json")

    status = market.get_forecasting_status()

    assert status["status"] == "unavailable"
    assert status["available_models"] == 0


def test_embedding_fallback_is_reported_as_hashing_not_bge_m3():
    embedder = BgeM3EmbeddingFunction(use_hf_if_available=False)
    status = embedder.get_status()

    assert status["backend"] == "deterministic_hashing_fallback"
    assert status["effective_model"] == "agrisense-deterministic-hash-v1"
    assert status["is_bge_m3"] is False
    vector = embedder(["ಕೃಷಿ market price"])[0]
    assert len(vector) == 1024
    assert np.isfinite(vector).all()


def test_transformer_embedding_failure_does_not_mix_hashing_vectors():
    class BrokenTransformer:
        def encode(self, *args, **kwargs):
            raise ValueError("simulated transformer failure")

    embedder = BgeM3EmbeddingFunction(use_hf_if_available=False)
    embedder._hf_model = BrokenTransformer()

    try:
        embedder(["paddy"])
    except RuntimeError as error:
        assert "refusing to mix embedding spaces" in str(error)
    else:
        raise AssertionError("Expected transformer failure to stop rather than switch vector spaces")
