from __future__ import annotations

import pytest
import sys
from pathlib import Path

AI_ROOT = Path(__file__).resolve().parents[1]
if str(AI_ROOT) not in sys.path:
    sys.path.insert(0, str(AI_ROOT))

import api.routes.rag as rag_route
from src.langchain_agents.multilingual_chain import MultilingualAgriculturalChain
from src.llm.ollama_provider import LocalRAGInferenceEngine
from src.rag.bge_m3_embeddings import BgeM3EmbeddingFunction
from src.rag.bge_m3_kb import BgeM3AgriculturalKB
from src.rag.ingestion_pipeline import DocumentIngestionPipeline


@pytest.fixture
def isolated_bge_rag(tmp_path, monkeypatch):
    """Give each route/chain test a disposable Chroma store, never the local store."""
    monkeypatch.setenv("BGE_M3_REQUIRED", "false")
    monkeypatch.setenv("OLLAMA_ENABLED", "false")
    monkeypatch.setenv("AI_SERVICE_AUTH_TOKEN", "test-service-token")
    embedding = BgeM3EmbeddingFunction(use_hf_if_available=False)
    kb = BgeM3AgriculturalKB(
        persist_dir=tmp_path / "chroma_bge_test",
        embedding_fn=embedding,
    )
    engine = LocalRAGInferenceEngine(ollama_url="http://127.0.0.1:19999")
    chain = MultilingualAgriculturalChain(kb=kb, engine=engine)

    monkeypatch.setattr(rag_route, "_kb_instance", kb)
    monkeypatch.setattr(rag_route, "_inference_engine", engine)
    monkeypatch.setattr(rag_route, "_chain_instance", chain)
    monkeypatch.setattr(rag_route, "_ingest_pipeline", DocumentIngestionPipeline(kb=kb))
    monkeypatch.setattr(rag_route, "_active_conversations", {})
    monkeypatch.setattr(rag_route, "_conversation_owners", {})
    return kb, engine, chain
