from fastapi.testclient import TestClient

from api.routes import rag as rag_routes
from main import app
from src.rag.bge_m3_kb import BgeM3AgriculturalKB
from src.rag.ingestion_pipeline import DocumentIngestionPipeline


def test_rag_ingestion_requires_configured_token(monkeypatch, tmp_path):
    monkeypatch.setenv("AI_SERVICE_AUTH_TOKEN", "")
    client = TestClient(app)

    res = client.post(
        "/api/rag/ingest",
        json={"title": "Doc", "content": "Paddy blast IPM advisory."},
    )
    assert res.status_code == 503

    monkeypatch.setenv("AI_SERVICE_AUTH_TOKEN", "test-service-secret")
    res_unauth = client.post(
        "/api/rag/ingest",
        json={"title": "Doc", "content": "Paddy blast IPM advisory."},
    )
    assert res_unauth.status_code == 401

    res_wrong = client.post(
        "/api/rag/ingest",
        headers={"X-AgriSense-Service-Token": "wrong-secret"},
        json={"title": "Doc", "content": "Paddy blast IPM advisory."},
    )
    assert res_wrong.status_code == 401

    kb = BgeM3AgriculturalKB(persist_dir=tmp_path)
    monkeypatch.setattr(
        rag_routes,
        "get_pipeline",
        lambda: DocumentIngestionPipeline(kb=kb),
    )

    res_ok = client.post(
        "/api/rag/ingest",
        headers={
            "X-AgriSense-Service-Token": "test-service-secret",
            "X-AgriSense-User-Id": "admin-1",
            "X-AgriSense-User-Role": "admin",
        },
        json={
            "title": "Ragi IPM Bulletin",
            "content": "Treat seed with Trichoderma viride before sowing.",
            "publisher": "UAS Bengaluru",
        },
    )
    assert res_ok.status_code == 200
    assert res_ok.json()["success"] is True


def test_ai_service_operational_endpoints_require_service_token(monkeypatch):
    monkeypatch.setenv("AI_SERVICE_AUTH_TOKEN", "test-service-secret")
    client = TestClient(app)

    health = client.get("/health")
    assert health.status_code == 200
    assert health.json()["status"] == "online"
    assert health.json()["readiness"] in {"ready", "degraded"}
    assert "disease_model" in health.json()["checks"]
    assert client.post("/api/rag/search", json={"query": "tomato"}).status_code == 401
    assert client.post("/chat", json={"prompt": "hi"}).status_code == 401
    assert client.post("/forecast", json={}).status_code == 401


def test_rag_conversation_deletion_rejects_unauthenticated_and_cross_user(monkeypatch):
    monkeypatch.setenv("AI_SERVICE_AUTH_TOKEN", "test-service-secret")
    client = TestClient(app)
    headers = {"X-AgriSense-Service-Token": "test-service-secret"}

    rag_routes._active_conversations["user:farmer-1:session-1"] = [
        {"role": "user", "content": "hello"}
    ]
    rag_routes._conversation_owners["user:farmer-1:session-1"] = "farmer-1"

    no_user = client.delete(
        "/api/rag/conversations/user:farmer-1:session-1",
        headers=headers,
    )
    assert no_user.status_code == 403

    other_user = client.delete(
        "/api/rag/conversations/user:farmer-1:session-1",
        headers={**headers, "X-AgriSense-User-Id": "farmer-2", "X-AgriSense-User-Role": "farmer"},
    )
    assert other_user.status_code == 403

    owner_delete = client.delete(
        "/api/rag/conversations/user:farmer-1:session-1",
        headers={**headers, "X-AgriSense-User-Id": "farmer-1", "X-AgriSense-User-Role": "farmer"},
    )
    assert owner_delete.status_code == 200
    assert owner_delete.json()["success"] is True
