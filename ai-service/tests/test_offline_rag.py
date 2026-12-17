"""
AgriSense AI Service — Offline Multilingual RAG Test Suite
==========================================================
Comprehensive unit and integration test suite verifying:
1. BGE-M3 1024-dimensional dense embedding generation & normalization
2. ChromaDB collection persistence and versioning (agrisense_bge_m3_v3 vs agricultural_advisories)
3. Script and language identification across Indian languages
4. Kannada agronomic inquiry and citation retrieval
5. Hindi agronomic inquiry and citation retrieval
6. English multi-category retrieval (Schemes, Fertilizers, IPM)
7. Text chunking and document ingestion pipeline
8. FastAPI RAG endpoints (/api/rag/*)
9. Backward compatibility (/chat and /rag/query)
"""

import os
import sys
from pathlib import Path

# Ensure ai-service root is on sys.path
ai_service_dir = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ai_service_dir))
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

import numpy as np
from fastapi.testclient import TestClient

from main import app
from src.rag.bge_m3_embeddings import (
    BGE_M3_DIMENSION,
    BgeM3EmbeddingFunction,
    MultilingualDeterministicDenseEmbedder,
    detect_language,
)
from src.rag.bge_m3_kb import (
    BgeM3AgriculturalKB,
    COLLECTION_NAME,
    FALLBACK_COLLECTION_NAME,
)
from src.rag.agricultural_kb import AgriculturalRAG
from src.rag.ingestion_pipeline import DocumentIngestionPipeline, chunk_text, infer_metadata
from src.langchain_agents.multilingual_chain import MultilingualAgriculturalChain
from src.llm.ollama_provider import LocalRAGInferenceEngine, OfflineAgronomicSynthesizer


def test_embedding_dimensions_and_norm():
    """Verify BGE-M3 produces 1024-dim unit-normalized vectors."""
    print("[TEST 1/9] Testing BGE-M3 1024-dim embeddings & L2 norm...")
    fn = BgeM3EmbeddingFunction()
    docs = [
        "Paddy neck blast chemical control using tricyclazole",
        "ಅಡಿಕೆ ಕೊಳೆರೋಗ ಹತೋಟಿ ವಿಧಾನ",
        "टमाटर में झुलसा रोग नियंत्रण",
    ]
    embeddings = fn(docs)
    assert len(embeddings) == 3, f"Expected 3 embeddings, got {len(embeddings)}"
    for idx, emb in enumerate(embeddings):
        assert len(emb) == BGE_M3_DIMENSION, f"Expected {BGE_M3_DIMENSION} dims, got {len(emb)}"
        norm = np.linalg.norm(np.array(emb, dtype=np.float32))
        assert abs(norm - 1.0) < 1e-3, f"Embedding {idx} not unit-normalized: norm={norm}"
    print("  -> Passed: All embeddings are 1024-dimensional and unit-normalized.")


def test_collection_versioning(tmp_path, monkeypatch):
    """Verify agrisense_bge_m3_v3 and legacy agricultural_advisories coexist without clash."""
    print("[TEST 2/9] Testing ChromaDB collection versioning...")
    monkeypatch.setenv("BGE_M3_REQUIRED", "false")
    legacy_rag = AgriculturalRAG(persist_dir=tmp_path / "legacy_chroma")
    legacy_count = legacy_rag.collection.count()
    assert legacy_count >= 10, f"Legacy collection count ({legacy_count}) < 10"

    bge_kb = BgeM3AgriculturalKB(
        persist_dir=tmp_path / "bge_chroma",
        embedding_fn=BgeM3EmbeddingFunction(use_hf_if_available=False),
    )
    bge_count = bge_kb.count()
    assert bge_count >= 24, f"New BGE-M3 collection count ({bge_count}) < 24"
    assert bge_kb.collection.name in {
        COLLECTION_NAME,
        FALLBACK_COLLECTION_NAME,
    }
    print(f"  -> Passed: Legacy collection has {legacy_count} docs; BGE-M3 collection has {bge_count} docs.")


def test_language_detection():
    """Verify script detection across Indian languages and English."""
    print("[TEST 3/9] Testing Indian language script detection...")
    assert detect_language("ರಾಗಿ ಬೆಳೆಯಲು ಉತ್ತಮ ತಳಿ ಯಾವುದು?") == "kn"
    assert detect_language("धान में भूरा फुदका कीट प्रबंधन") == "hi"
    assert detect_language("Recommended fertilizer for wheat") == "en"
    assert detect_language("நெல் பயிர் மேலாண்மை") == "ta"
    assert detect_language("వరి పంట సాగు విధానం") == "te"
    print("  -> Passed: Accurately identified Kannada, Hindi, English, Tamil, and Telugu.")


def test_greeting_and_conversational_turn(isolated_bge_rag):
    """Verify that 'Hi', 'Hello', 'ನಮಸ್ಕಾರ' return friendly greetings with zero citations."""
    print("[TEST 4/10] Testing 'Hi' greeting...")
    _, _, chain = isolated_bge_rag
    res = chain.run("Hi")
    assert res["intent"] == "greeting"
    assert len(res["citations"]) == 0
    assert "AgriSense" in res["reply"]
    assert "Hello" in res["reply"]

    res_kn = chain.run("ನಮಸ್ಕಾರ")
    assert res_kn["intent"] == "greeting"
    assert len(res_kn["citations"]) == 0
    assert "ನಮಸ್ಕಾರ" in res_kn["reply"]
    print("  -> Passed: Greetings handled accurately with zero irrelevant citations.")


def test_kannada_retrieval_and_answer(isolated_bge_rag):
    """Verify Kannada inquiry correctly retrieves authentic advisory and generates Kannada response."""
    print("[TEST 4/9] Testing Kannada RAG retrieval and synthesis...")
    _, _, chain = isolated_bge_rag
    res = chain.run("ಅಡಿಕೆ ಕೊಳೆರೋಗ ನಿರ್ವಹಣೆ ಹೇಗೆ?")
    assert res["language"] == "kn"
    assert len(res["citations"]) > 0
    assert "Arecanut" in res["reply"] or "ಅಡಿಕೆ" in res["reply"] or "ಕೊಳೆರೋಗ" in res["reply"]
    top_cite = res["citations"][0]
    assert "Arecanut" in top_cite["crop"] or "ಅಡಿಕೆ" in top_cite["title"]
    print(f"  -> Passed: Kannada query answered; top citation: '{top_cite['title']}'.")


def test_english_koleroga_query_ranks_disease_advisory_first(isolated_bge_rag):
    """Specific topic relevance must outrank generic same-crop documents in fallback mode."""
    kb, _, _ = isolated_bge_rag
    results = kb.query_knowledge(
        "How do I manage arecanut koleroga disease?",
        n_results=5,
    )

    assert results[0]["id"] == "cpcri_arecanut_koleroga_kannada"
    assert results[0]["category"] == "Disease Management"
    assert results[0]["relevance_score"] >= 0.54
    assert results[0]["vector_relevance_score"] < results[0]["relevance_score"]


def test_retrieval_fallback_discloses_source_language_instead_of_claiming_translation():
    source_text = "ಅಡಿಕೆ ಕೊಳೆರೋಗಕ್ಕೆ ಸಂಬಂಧಿಸಿದ ಮೂಲ ಕನ್ನಡ ಮಾರ್ಗದರ್ಶಿ."
    reply = OfflineAgronomicSynthesizer().synthesize(
        "How do I manage arecanut koleroga?",
        [{
            "title": "Arecanut Koleroga Advisory",
            "publisher": "CPCRI",
            "crop": "Arecanut",
            "category": "Disease Management",
            "language": "kn",
            "content": source_text,
        }],
        language="en",
    )

    assert "original source text, not a generated translation" in reply
    assert source_text in reply
    assert "Retrieved source excerpt (Kannada)" in reply


def test_hindi_retrieval_and_answer(isolated_bge_rag):
    """Verify Hindi inquiry correctly retrieves authentic advisory and generates Hindi response."""
    print("[TEST 5/9] Testing Hindi RAG retrieval and synthesis...")
    _, _, chain = isolated_bge_rag
    res = chain.run("टमाटर में झुलसा रोग की रोकथाम कैसे करें?")
    assert res["language"] == "hi"
    assert len(res["citations"]) > 0
    assert "झुलसा" in res["reply"] or "टमाटर" in res["reply"] or "रोकथाम" in res["reply"]
    print("  -> Passed: Hindi query answered with authentic citations.")


def test_english_multi_category_retrieval(isolated_bge_rag):
    """Verify English inquiries across Government Schemes, Fertilizers, and Pest control."""
    print("[TEST 6/9] Testing English multi-category retrieval...")
    kb, _, _ = isolated_bge_rag

    # Category 1: Government Schemes
    scheme_docs = kb.query_knowledge("Raitha Siri scheme financial incentive for millets", n_results=3)
    assert len(scheme_docs) >= 1
    assert any("scheme" in d["id"] or d.get("category") == "Government Schemes" for d in scheme_docs)

    # Category 2: Fertilizer & Nutrient
    fert_docs = kb.query_knowledge("Sugarcane NPK fertilizer dosing and drip fertigation", n_results=1)
    assert len(fert_docs) >= 1
    assert "Sugarcane" in fert_docs[0]["crop"]

    # Category 3: Pest Control
    pest_docs = kb.query_knowledge("Brown Plant Hopper ETL threshold and alleyways in paddy", n_results=1)
    assert len(pest_docs) >= 1
    assert "Paddy" in pest_docs[0]["crop"]

    print("  -> Passed: Schemes, Fertilizer, and Pest inquiries matched respective categories.")


def test_ingestion_pipeline(isolated_bge_rag):
    """Verify document chunking, metadata inference, and custom ingestion."""
    print("[TEST 7/9] Testing Ingestion Pipeline...")
    kb, _, _ = isolated_bge_rag
    pipe = DocumentIngestionPipeline(kb=kb)
    sample_text = (
        "Pepper Foot Rot Management Guidelines\n\n"
        "Phytophthora capsici attacks roots and collar regions of black pepper vines during the monsoon. "
        "Apply 1% Bordeaux mixture spray to foliage and drench the base with Copper Oxychloride @ 2.5 g/L.\n\n"
        "Bio-control measures: Apply 50 g of Trichoderma harzianum enriched in farmyard manure per vine in May."
    )
    result = pipe.ingest_text_document(
        title="Black Pepper Foot Rot Bulletin",
        content=sample_text,
        publisher="IISR Calicut",
    )
    assert result["success"] is True
    assert result["chunks_ingested"] >= 1
    assert result["crop"] == "Black Pepper"
    print(f"  -> Passed: Ingestion pipeline processed and indexed {result['chunks_ingested']} chunks.")


from api.routes.rag import (
    RAGChatRequest,
    RAGSearchRequest,
    IngestTextRequest,
    rag_chat,
    rag_stream,
    rag_search,
    rag_ingest_text,
    rag_health,
    rag_models,
    rag_languages,
    rag_delete_conversation,
)
from api.routes.intelligence import agricultural_chat, ChatRequest


def test_fastapi_rag_endpoints(isolated_bge_rag):
    """Verify all 8 FastAPI RAG endpoints respond with valid schemas."""
    print("[TEST 8/9] Testing FastAPI RAG endpoints (/api/rag/*)...")

    # 1. GET /api/rag/health
    health_data = rag_health()
    assert health_data["status"] == "healthy"
    assert health_data["vector_database"]["dimension"] == 1024

    # 2. GET /api/rag/models
    models_data = rag_models()
    assert models_data["embedding_model"]["backend"] in {
        "sentence-transformers",
        "deterministic_fallback",
    }

    # 3. GET /api/rag/languages
    lang_data = rag_languages()
    assert len(lang_data["primary_languages"]) == 3

    # 4. POST /api/rag/search
    search_data = rag_search(RAGSearchRequest(query="Paddy nutrient schedule", n_results=2))
    assert search_data["success"] is True
    assert search_data["matched_count"] > 0
    assert search_data["embedding_backend"] == "deterministic_fallback"
    assert search_data["relevance_threshold"] == 0.18

    # 5. POST /api/rag/chat
    chat_data = rag_chat(RAGChatRequest(message="What is the recommended NPK for wheat?", language="en"))
    assert chat_data["success"] is True
    assert len(chat_data["citations"]) > 0

    # 6. POST /api/rag/stream (StreamingResponse validation)
    stream_resp = rag_stream(RAGChatRequest(message="Tomato blight treatment", language="en"))
    assert stream_resp.media_type == "text/event-stream"
    assert stream_resp.body_iterator is not None

    # 7. POST /api/rag/ingest
    ingest_data = rag_ingest_text(
        IngestTextRequest(
            title="API Ingest Test Document",
            content="Arecanut yellow leaf disease is managed through balanced organic nutrition and drainage.",
            publisher="UAS Bengaluru Extension",
        ),
        x_agrisense_user_id="test-admin",
        x_agrisense_user_role="admin",
    )
    assert ingest_data["success"] is True

    # 8. DELETE /api/rag/conversations/{id} (enforces caller identity)
    del_data = rag_delete_conversation(
        "test_conv_999",
        x_agrisense_user_id="test-user",
        x_agrisense_user_role="farmer",
    )
    assert del_data["success"] is True

    print("  -> Passed: All 8 FastAPI RAG endpoints passed verification.")


def test_backward_compatibility(isolated_bge_rag):
    """Verify legacy /chat endpoint continues functioning properly."""
    print("[TEST 9/9] Testing Backward Compatibility (/chat)...")
    res = agricultural_chat(ChatRequest(prompt="Analyze tomato prices in Bengaluru APMC"))
    assert "reply" in res or "text" in res
    print("  -> Passed: Legacy /chat route operates seamlessly.")


def run_all_tests():
    print("=" * 70)
    print("  AGRISENSE OFFLINE MULTILINGUAL RAG CHATBOT TEST SUITE")
    print("=" * 70)

    tests = [
        test_embedding_dimensions_and_norm,
        test_collection_versioning,
        test_language_detection,
        test_greeting_and_conversational_turn,
        test_kannada_retrieval_and_answer,
        test_hindi_retrieval_and_answer,
        test_english_multi_category_retrieval,
        test_ingestion_pipeline,
        test_fastapi_rag_endpoints,
        test_backward_compatibility,
    ]

    passed = 0
    for t in tests:
        try:
            t()
            passed += 1
        except Exception as e:
            print(f"FAILED: {t.__name__} — {e}")
            import traceback
            traceback.print_exc()

    print("=" * 70)
    print(f"Test Results: {passed}/{len(tests)} Passed.")
    print("=" * 70)
    if passed < len(tests):
        sys.exit(1)


if __name__ == "__main__":
    run_all_tests()
