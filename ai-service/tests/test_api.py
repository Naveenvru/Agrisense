"""
AgriSense AI Service — Test Suite (Stage 16)
============================================
Comprehensive test suite verifying endpoints, schemas, and inference pipelines.
"""

import asyncio
import sys
from pathlib import Path
from datetime import date, timedelta
from types import SimpleNamespace

# Add ai-service to path
ROOT_DIR = Path(__file__).resolve().parent.parent
sys.path.append(str(ROOT_DIR))

import main
from main import root
from api.routes.market import (
    health_check,
    get_markets,
    get_commodities,
    forecast_price,
    ForecastRequest,
    get_model_metrics,
)
from api.routes.disease import get_supported_classes, get_model_info
from api.routes.intelligence import (
    query_agricultural_rag,
    RagQueryRequest,
    generate_market_report,
    MarketReportRequest,
    agricultural_chat,
    ChatRequest,
)


def test_root():
    data = root()
    assert data["service"] == "AgriSense AI Microservice"
    assert data["status"] == "online"


def test_app_lifespan_preloads_models_and_knowledge_bases(monkeypatch):
    calls = []
    model = SimpleNamespace(model_loaded=True)
    rag = SimpleNamespace(collection=SimpleNamespace(count=lambda: 1))
    bge_kb = SimpleNamespace(count=lambda: 1)

    monkeypatch.setattr(
        main.DiseasePredictor,
        "get_instance",
        classmethod(lambda cls: calls.append("disease") or model),
    )
    monkeypatch.setattr(main, "AgriculturalRAG", lambda: calls.append("rag") or rag)
    monkeypatch.setattr(main, "BgeM3AgriculturalKB", lambda: calls.append("bge") or bge_kb)

    async def run_lifespan():
        async with main.app.router.lifespan_context(main.app):
            pass

    asyncio.run(run_lifespan())

    assert calls == ["disease", "rag", "bge"]


def test_health_reports_runtime_component_status():
    data = health_check()
    assert data["status"] in {"ready", "degraded"}
    assert "price_forecasting" in data["components"]
    assert data["components"]["price_forecasting"] in {"available", "unavailable"}
    assert data["components"]["chroma_rag"] == "not_probed"


def test_markets_and_commodities():
    markets = get_markets()
    assert isinstance(markets, list)
    commodities = get_commodities()
    assert isinstance(commodities, list)

    if market_data := __import__("api.routes.market", fromlist=["get_canonical_data"]).get_canonical_data():
        if not market_data.empty:
            assert markets
            assert commodities
            assert "Tomato" in commodities


def test_price_forecast():
    latest = date.today() - timedelta(days=1)
    req = ForecastRequest(
        commodity="Tomato",
        market="Bengaluru",
        state="Karnataka",
        price_unit="Quintal",
        history=[
            {
                "observation_date": (latest - timedelta(days=30 - index)).isoformat(),
                "modal_price": 1400.0 + index,
            }
            for index in range(31)
        ],
        horizon_days=7,
    )
    if market.get_forecasting_status()["status"] != "available":
        from fastapi import HTTPException
        import pytest
        with pytest.raises(HTTPException) as error:
            forecast_price(req)
        assert error.value.status_code == 503
        return

    res = forecast_price(req)
    assert res.commodity == "Tomato"
    assert res.market == "Bengaluru"
    assert res.projected_price > 0
    assert res.forecast_target_date == latest + timedelta(days=7)
    assert res.forecast_target_definition == "exact_calendar_day"
    assert res.model_id


def test_disease_classes_and_models():
    classes_res = get_supported_classes()
    assert classes_res["total_classes"] == 38

    model_res = get_model_info()
    assert model_res["architecture"] == "EfficientNetB4"
    assert model_res["num_classes"] == classes_res["total_classes"]
    assert model_res["class_mapping"] == sorted(classes_res["classes"])
    assert model_res["checkpoint_sha256"] == (
        "4f34b8da5c996362a6d20582a090f1f9a67926e591922156a780046c66493fed"
    )
    assert isinstance(model_res["available"], bool)
    assert "PlantVillage" in model_res["limitations"]


def test_rag_semantic_search():
    req = RagQueryRequest(
        query="Early blight tomato spraying",
        crop_filter="Tomato",
        n_results=2,
    )
    res = query_agricultural_rag(req)
    assert res["matched_documents_count"] > 0
    assert any("Tomato" in doc["crop"] for doc in res["results"])


def test_bilingual_market_report():
    # English
    req_en = MarketReportRequest(
        commodity="Tomato",
        market="Bengaluru",
        state="Karnataka",
        district="Bengaluru Urban",
        current_price=1500.0,
        forecast_1d=1510.0,
        forecast_3d=1525.0,
        forecast_7d=1550.0,
        language="en",
    )
    res_en = generate_market_report(req_en)
    assert "AgriSense Market Intelligence Report" in res_en["report_markdown"]

    # Kannada
    req_kn = req_en.model_copy(update={"language": "kn"})
    res_kn = generate_market_report(req_kn)
    assert "ಕೃಷಿಸೆನ್ಸ್ ಮಾರುಕಟ್ಟೆ ವರದಿ" in res_kn["report_markdown"]


def test_chat_intelligence():
    req_chat = ChatRequest(
        message="How to control late blight in potato?",
        crop="Potato",
        language="en",
    )
    res = agricultural_chat(req_chat)
    assert len(res["reply"]) > 50
    assert len(res["citations"]) > 0


def run_all_tests():
    print("============================================================")
    print("AGRISENSE AI — MICROSERVICE VERIFICATION SUITE")
    print("============================================================")

    test_root()
    print("  [PASS] 1. Root Endpoint (GET /)")

    test_health()
    print("  [PASS] 2. Health Check (GET /health)")

    test_markets_and_commodities()
    print("  [PASS] 3. Mandi & Commodity Enumeration (GET /markets, /commodities)")

    test_price_forecast()
    print("  [PASS] 4. Multi-Horizon AI Price Forecast (POST /forecast)")

    test_disease_classes_and_models()
    print("  [PASS] 5. Disease Classifier Metadata (GET /disease/classes, /models)")

    test_rag_semantic_search()
    print("  [PASS] 6. ChromaDB Vector RAG Retrieval (POST /rag/query)")

    test_bilingual_market_report()
    print("  [PASS] 7. Bilingual Report Generation (POST /reports/market EN & KN)")

    test_chat_intelligence()
    print("  [PASS] 8. Conversational Agronomic Assistant (POST /chat)")

    print("\n============================================================")
    print("ALL 8 ENDPOINT TESTS PASSED WITH 100% SUCCESS!")
    print("============================================================")


if __name__ == "__main__":
    run_all_tests()
