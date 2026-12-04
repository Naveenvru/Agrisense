import json
from datetime import date, timedelta

import numpy as np
import pandas as pd

from api.routes import market
from src.llm import provider
from src.llm.provider import DeterministicAgronomicEngine, get_llm_provider
from src.rag.bge_m3_embeddings import BgeM3EmbeddingFunction
from src.langchain_agents.multilingual_chain import MultilingualAgriculturalChain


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
    assert "Data freshness: stored observation within the last 7 days" in answer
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


def test_market_catalogs_ignore_processed_training_data_when_raw_feed_is_missing(monkeypatch):
    monkeypatch.setattr(market, "get_market_feed_records", lambda: [])
    monkeypatch.setattr(
        market,
        "get_canonical_data",
        lambda: pd.DataFrame([{"market": "Synthetic Market", "commodity": "Tomato"}]),
    )

    assert market.get_markets() == []
    assert market.get_commodities() == []
    assert market.get_prices() == []


def test_raw_market_feed_marks_old_observations_as_stale(monkeypatch, tmp_path):
    feed_path = tmp_path / "karnataka_mandi_live.json"
    old_date = (date.today() - timedelta(days=30)).strftime("%d/%m/%Y")
    recent_date = (date.today() - timedelta(days=1)).strftime("%d/%m/%Y")
    feed_path.write_text(json.dumps({"records": [
        {"state": "Karnataka", "market": "Kolar APMC", "commodity": "Tomato", "arrival_date": old_date, "modal_price": 1200},
        {"state": "Karnataka", "market": "Bengaluru APMC", "commodity": "Tomato", "arrival_date": recent_date, "modal_price": 1400},
    ]}), encoding="utf-8")
    monkeypatch.setattr(market, "MARKET_FEED_PATH", feed_path)

    records = market.get_market_feed_records()

    assert len(records) == 2
    assert records[0]["is_stale"] is False
    assert records[1]["is_stale"] is True
    assert records[1]["source_provider"] == market.MARKET_DATA_SOURCE_NAME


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



def test_forecast_metrics_endpoint_uses_revalidated_benchmarks(tmp_path, monkeypatch):
    reports = tmp_path / "reports"
    reports.mkdir()
    (reports / "forecasting_metrics_by_horizon.csv").write_text(
        "horizon_days,model,mae,rmse,smape\n7,Ridge,150.0,270.0,11.0\n",
        encoding="utf-8",
    )
    legacy = tmp_path / "data" / "metadata"
    legacy.mkdir(parents=True)
    (legacy / "model_evaluation.csv").write_text(
        "model,val_r2\nRidge,0.9999\n",
        encoding="utf-8",
    )
    monkeypatch.setattr(market, "SERVICE_ROOT", tmp_path)

    rows = market.get_model_metrics()

    assert len(rows) == 1
    assert rows[0]["model"] == "Ridge"
    assert rows[0]["evaluation_scope"] == "offline_aggregate_benchmark"
    assert rows[0]["not_a_live_prediction"] is True
    assert "val_r2" not in rows[0]


def test_cloud_gemini_provider_is_disabled_by_default(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "test-key-not-used")
    monkeypatch.setenv("ENABLE_EXTERNAL_LLMS", "false")
    monkeypatch.setattr(provider, "is_gemini_reachable", lambda: True)

    selected = get_llm_provider(prefer_gemini=True)

    assert isinstance(selected, DeterministicAgronomicEngine)



def test_market_answer_labels_old_records_stale():
    engine = DeterministicAgronomicEngine()
    engine.live_prices = {
        "tomato": [{
            "commodity": "Tomato",
            "market": "Kolar APMC",
            "district": "Kolar",
            "observation_date": "2026-10-16",
            "modal_price": 1725,
            "source_provider": "AGMARKNET",
        }]
    }

    answer = engine._answer_market_query("tomato price in Kolar", "tomato price in kolar", False)

    assert "STALE stored observation" in answer
    assert "2026-10-16" in answer



def test_rag_does_not_treat_keyword_overlap_as_retrieval_relevance():
    class LowRelevanceKB:
        def query_knowledge(self, **kwargs):
            return [{
                "id": "unrelated-document",
                "title": "Unrelated crop advisory",
                "publisher": "Test",
                "source_url": "",
                "crop": "Onion",
                "category": "Storage",
                "content": "Unrelated storage guidance.",
                "relevance_score": 0.05,
            }]

    chain = MultilingualAgriculturalChain(kb=LowRelevanceKB())
    result = chain.run("How do I treat tomato blight?")

    assert result["mode"] == "unmatched_query_clarification"
    assert result["citations"] == []
    assert result["matched_documents_count"] == 0
