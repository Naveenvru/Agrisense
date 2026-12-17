import chromadb
import numpy as np
import pytest

from src.rag.bge_m3_embeddings import BgeM3EmbeddingFunction
from src.rag.bge_m3_kb import (
    AUTHENTIC_AGRONOMIC_DOCUMENTS,
    COLLECTION_NAME,
    FALLBACK_COLLECTION_NAME,
    LEGACY_COLLECTION_NAMES,
    BgeM3AgriculturalKB,
)
from src.llm.ollama_provider import LocalRAGInferenceEngine


def test_required_bge_model_fails_closed_when_loading_is_disabled(monkeypatch):
    monkeypatch.setenv("BGE_M3_REQUIRED", "true")
    monkeypatch.setenv("OFFLINE_MODE", "strict_offline_no_hf")

    with pytest.raises(RuntimeError, match="loading is disabled"):
        BgeM3EmbeddingFunction()


def test_fallback_is_identified_when_model_loading_is_not_requested(monkeypatch):
    monkeypatch.setenv("BGE_M3_REQUIRED", "false")

    embedding = BgeM3EmbeddingFunction(use_hf_if_available=False)

    assert embedding.active_backend == "deterministic_fallback"
    assert embedding.required is False


def test_disabled_ollama_uses_offline_synthesizer_without_health_probe(monkeypatch):
    monkeypatch.setenv("OLLAMA_ENABLED", "false")
    engine = LocalRAGInferenceEngine()
    monkeypatch.setattr(
        engine.client,
        "check_health",
        lambda: pytest.fail("Disabled Ollama must not be probed."),
    )

    result = engine.answer_query("How should I manage paddy?", [])

    assert engine.is_ollama_ready() is False
    assert result["mode"] == "offline_synthesizer"


def test_real_model_collection_migration_preserves_legacy_documents(tmp_path, monkeypatch):
    monkeypatch.setenv("BGE_M3_REQUIRED", "false")
    embedding = BgeM3EmbeddingFunction(use_hf_if_available=False)
    client = chromadb.PersistentClient(path=str(tmp_path))
    legacy = client.get_or_create_collection(
        name=LEGACY_COLLECTION_NAMES[-1],
        embedding_function=embedding,
    )
    legacy.add(
        ids=["custom_advisory_1", "custom_advisory_2"],
        documents=["Custom paddy advisory.", "Custom arecanut advisory."],
        metadatas=[
            {"title": "Custom paddy", "crop": "Paddy"},
            {"title": "Custom arecanut", "crop": "Arecanut"},
        ],
    )

    active = BgeM3AgriculturalKB(persist_dir=tmp_path, embedding_fn=embedding)
    migrated = active.collection.get(
        ids=["custom_advisory_1", "custom_advisory_2"],
        include=["documents", "metadatas"],
    )

    assert active.collection.name == FALLBACK_COLLECTION_NAME
    assert active.count() == len(AUTHENTIC_AGRONOMIC_DOCUMENTS) + 2
    assert migrated["documents"] == [
        "Custom paddy advisory.",
        "Custom arecanut advisory.",
    ]
    assert migrated["metadatas"][0]["title"] == "Custom paddy"
    assert client.get_collection(name=LEGACY_COLLECTION_NAMES[-1]).count() == 2


def test_fallback_reembeds_v3_documents_without_mutating_the_bge_collection(tmp_path, monkeypatch):
    monkeypatch.setenv("BGE_M3_REQUIRED", "false")
    embedding = BgeM3EmbeddingFunction(use_hf_if_available=False)
    client = chromadb.PersistentClient(path=str(tmp_path))
    bge_collection = client.get_or_create_collection(
        name=COLLECTION_NAME,
        embedding_function=embedding,
    )
    bge_collection.add(
        ids=["existing_bge_advisory"],
        documents=["A verified arecanut koleroga disease advisory."],
        metadatas=[{
            "title": "Koleroga advisory",
            "crop": "Arecanut",
            "category": "Disease Management",
            "access_scope": "global",
            "owner_id": "",
        }],
    )
    original = bge_collection.get(
        ids=["existing_bge_advisory"],
        include=["documents", "embeddings", "metadatas"],
    )

    fallback_kb = BgeM3AgriculturalKB(persist_dir=tmp_path, embedding_fn=embedding)
    migrated = fallback_kb.collection.get(
        ids=["existing_bge_advisory"],
        include=["documents", "metadatas"],
    )
    unchanged = client.get_collection(
        name=COLLECTION_NAME,
        embedding_function=embedding,
    ).get(
        ids=["existing_bge_advisory"],
        include=["documents", "embeddings", "metadatas"],
    )

    assert migrated["documents"] == original["documents"]
    assert migrated["metadatas"][0]["title"] == "Koleroga advisory"
    assert unchanged["documents"] == original["documents"]
    assert unchanged["metadatas"] == original["metadatas"]
    assert np.array_equal(unchanged["embeddings"], original["embeddings"])
