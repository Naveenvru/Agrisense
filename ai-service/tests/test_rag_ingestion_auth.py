import os
import sys
from pathlib import Path

from fastapi.testclient import TestClient

ai_service_dir = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ai_service_dir))

from main import app


def test_rag_ingestion_rejects_invalid_internal_service_token(monkeypatch):
    monkeypatch.setenv("AI_SERVICE_AUTH_TOKEN", "expected-test-service-token")
    client = TestClient(app)

    response = client.post(
        "/api/rag/ingest",
        headers={"X-AgriSense-Service-Token": "invalid-token"},
        json={
            "title": "Unauthorized test document",
            "content": "This content must not be ingested.",
            "publisher": "Security test",
        },
    )

    assert response.status_code == 401
    assert response.json()["detail"] == "Unauthorized RAG ingestion request."


def test_rag_ingestion_fails_closed_when_service_token_is_unconfigured(monkeypatch):
    monkeypatch.delenv("AI_SERVICE_AUTH_TOKEN", raising=False)
    client = TestClient(app)

    response = client.post(
        "/api/rag/ingest",
        json={
            "title": "Unconfigured test document",
            "content": "This content must not be ingested.",
            "publisher": "Security test",
        },
    )

    assert response.status_code == 503
