"""
AgriSense AI Service — Offline Multilingual RAG API Router (Phase 6)
====================================================================
Production FastAPI endpoints providing:
1. POST /api/rag/chat : Conversational question answering grounded in the configured ChromaDB embedding backend
2. POST /api/rag/stream : Server-Sent Events (SSE) streaming token output
3. POST /api/rag/ingest : Ingest text or file chunks into `agrisense_bge_m3_v1`
4. POST /api/rag/search : Raw vector search with distance and relevance scores
5. GET  /api/rag/health : ChromaDB status, memory profile, LLM availability
6. GET  /api/rag/models : Details of loaded embedding function and local LLM
7. GET  /api/rag/languages : List of supported Indian languages
8. DELETE /api/rag/conversations/{id} : Clear conversation state
"""

import json
import logging
import os
import secrets
import time
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, UploadFile, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from src.langchain_agents.multilingual_chain import MultilingualAgriculturalChain
from src.llm.ollama_provider import LocalRAGInferenceEngine, OllamaClient
from src.rag.bge_m3_embeddings import INDIAN_LANGUAGES, detect_language
from src.rag.bge_m3_kb import BgeM3AgriculturalKB
from src.rag.ingestion_pipeline import DocumentIngestionPipeline

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/rag", tags=["Offline Multilingual RAG"])

# Singletons for performance and memory optimization
_kb_instance: Optional[BgeM3AgriculturalKB] = None
_chain_instance: Optional[MultilingualAgriculturalChain] = None
_ingest_pipeline: Optional[DocumentIngestionPipeline] = None
_inference_engine: Optional[LocalRAGInferenceEngine] = None

# In-memory conversation state for session resets
_active_conversations: Dict[str, List[Dict[str, Any]]] = {}


def get_kb() -> BgeM3AgriculturalKB:
    global _kb_instance
    if _kb_instance is None:
        try:
            _kb_instance = BgeM3AgriculturalKB()
        except Exception as error:
            logger.exception("RAG vector store initialization failed.")
            raise HTTPException(
                status_code=503,
                detail="RAG vector store is unavailable. Check /api/rag/health and rebuild legacy collections with a consistent embedding backend if required.",
            ) from error
    return _kb_instance


def get_engine() -> LocalRAGInferenceEngine:
    global _inference_engine
    if _inference_engine is None:
        _inference_engine = LocalRAGInferenceEngine()
    return _inference_engine


def get_chain() -> MultilingualAgriculturalChain:
    global _chain_instance
    if _chain_instance is None:
        _chain_instance = MultilingualAgriculturalChain(kb=get_kb(), engine=get_engine())
    return _chain_instance


def get_pipeline() -> DocumentIngestionPipeline:
    global _ingest_pipeline
    if _ingest_pipeline is None:
        _ingest_pipeline = DocumentIngestionPipeline(kb=get_kb())
    return _ingest_pipeline


# --- Pydantic Schemas ---
class ChatMessage(BaseModel):
    role: str = Field(..., example="user")
    content: str = Field(..., example="How do I control paddy blast?")


class RAGChatRequest(BaseModel):
    message: str = Field(..., example="How do I treat arecanut koleroga?")
    conversation_id: Optional[str] = Field(default=None, example="conv_user_123")
    history: Optional[List[ChatMessage]] = Field(default=None)
    crop_filter: Optional[str] = Field(default=None, example="Arecanut")
    category_filter: Optional[str] = Field(default=None, example="Disease Management")
    language: Optional[str] = Field(default=None, example="kn")


class RAGSearchRequest(BaseModel):
    query: str = Field(..., example="Raitha siri millet assistance")
    n_results: int = Field(default=3, ge=1, le=10)
    crop_filter: Optional[str] = Field(default=None)
    category_filter: Optional[str] = Field(default=None)
    language_filter: Optional[str] = Field(default=None)


def require_ingestion_service_token(x_agrisense_service_token: str = Header(default='')) -> None:
    expected = os.getenv('AI_SERVICE_AUTH_TOKEN', '')
    if not expected:
        raise HTTPException(status_code=503, detail='RAG ingestion service authentication is not configured.')
    if not secrets.compare_digest(x_agrisense_service_token, expected):
        raise HTTPException(status_code=401, detail='Unauthorized RAG ingestion request.')


class IngestTextRequest(BaseModel):
    title: str = Field(..., example="Coconut Root Wilt Advisory")
    content: str = Field(..., example="Detailed advisory content...")
    publisher: Optional[str] = Field(default="AgriSense Ingested Knowledge")
    source_url: Optional[str] = Field(default="")
    crop: Optional[str] = Field(default=None)
    category: Optional[str] = Field(default=None)
    language: Optional[str] = Field(default=None)


# --- Endpoints ---

@router.post("/chat")
def rag_chat(req: RAGChatRequest):
    """
    Primary offline multilingual conversational RAG endpoint.
    Retrieves verified knowledge from `agrisense_bge_m3_v1` and synthesizes an actionable response.
    """
    chain = get_chain()

    # Format history
    history_dicts = None
    if req.history:
        history_dicts = [{"role": m.role, "content": m.content} for m in req.history]
    elif req.conversation_id and req.conversation_id in _active_conversations:
        history_dicts = _active_conversations[req.conversation_id]

    result = chain.run(
        question=req.message,
        history=history_dicts,
        crop_filter=req.crop_filter,
        category_filter=req.category_filter,
        language_override=req.language,
    )

    # Store in memory session if conversation_id provided
    if req.conversation_id:
        if req.conversation_id not in _active_conversations:
            _active_conversations[req.conversation_id] = []
        _active_conversations[req.conversation_id].append({"role": "user", "content": req.message})
        _active_conversations[req.conversation_id].append({"role": "assistant", "content": result["reply"]})

    return {
        "success": True,
        "reply": result["reply"],
        "text": result["reply"],
        "model": result["model"],
        "mode": result["mode"],
        "language": result["language"],
        "citations": result["citations"],
        "matched_documents_count": result["matched_documents_count"],
        "conversation_id": req.conversation_id,
        "timestamp": time.time(),
    }


@router.post("/stream")
def rag_stream(req: RAGChatRequest):
    """
    Streams the grounded response token-by-token using Server-Sent Events (SSE).
    """
    chain = get_chain()

    # Use the exact grounded response produced by the unified chain. Do not call
    # Ollama a second time with an ungrounded prompt while streaming.
    result = chain.run(
        question=req.message,
        crop_filter=req.crop_filter,
        category_filter=req.category_filter,
        language_override=req.language,
    )

    lang = result["language"]
    citations = result.get("citations", [])
    full_text = result["reply"]

    def event_stream():
        # Yield metadata event first
        meta_payload = {
            "type": "meta",
            "language": lang,
            "intent": result.get("intent", "agricultural_intelligence"),
            "citations": citations,
        }
        yield f"data: {json.dumps(meta_payload, ensure_ascii=False)}\n\n"

        # Stream the already-grounded response. A second unconstrained Ollama
        # generation here could diverge from the cited answer above.
        for word in full_text.split(" "):
            token_payload = {"type": "token", "token": word + " "}
            yield f"data: {json.dumps(token_payload, ensure_ascii=False)}\n\n"

        done_payload = {"type": "done"}
        yield f"data: {json.dumps(done_payload)}\n\n"

    return StreamingResponse(event_stream(), media_type="text/event-stream")


@router.post("/search")
def rag_search(req: RAGSearchRequest):
    """
    Performs vector search on `agrisense_bge_m3_v1` using the active, reported embedding backend.
    """
    kb = get_kb()
    results = kb.query_knowledge(
        query_text=req.query,
        n_results=req.n_results,
        crop_filter=req.crop_filter,
        category_filter=req.category_filter,
        language_filter=req.language_filter,
    )
    return {
        "success": True,
        "query": req.query,
        "matched_count": len(results),
        "results": results,
    }


@router.post("/ingest")
def rag_ingest_text(req: IngestTextRequest, _auth: None = Depends(require_ingestion_service_token)):
    """
    Ingests text documents directly into ChromaDB.
    """
    pipeline = get_pipeline()
    result = pipeline.ingest_text_document(
        title=req.title,
        content=req.content,
        publisher=req.publisher or "AgriSense Ingested Knowledge",
        source_url=req.source_url or "",
        crop=req.crop,
        category=req.category,
        language=req.language,
    )
    return result


@router.get("/health")
def rag_health():
    """Return runtime-derived vector-store, embedder, and local-LLM health."""
    try:
        kb = get_kb()
        kb_stats = kb.get_stats()
        document_count = kb_stats["document_count"]
        vector_status = "ready" if document_count > 0 else "empty"
        embedding_status = {
            "backend": kb_stats["embedding_backend"],
            "model": kb_stats["embedding_model"],
            "is_bge_m3": kb_stats["is_bge_m3"],
            "dimensions": kb_stats["dimension"],
            "limitations": kb_stats["embedding_limitations"],
        }
    except Exception as error:
        logger.exception("RAG knowledge base health check failed")
        vector_status = "unavailable"
        document_count = 0
        embedding_status = {"status": "unavailable", "reason": type(error).__name__}

    engine = get_engine()
    ollama_health = engine.client.check_health()
    ollama_ready = bool(ollama_health.get("online") and ollama_health.get("target_model_available"))
    import psutil  # type: ignore
    vm = psutil.virtual_memory()
    overall = "healthy" if vector_status == "ready" and embedding_status.get("is_bge_m3") is True else "degraded"

    return {
        "status": overall,
        "offline_mode": os.getenv("OFFLINE_MODE", "true").lower() == "true",
        "vector_database": {
            "type": "ChromaDB",
            "collection": "agrisense_bge_m3_v1",
            "status": vector_status,
            "document_count": document_count,
            "dimension": 1024,
            "embedding": embedding_status,
        },
        "llm_engine": {
            "active_mode": "ollama" if ollama_ready else "deterministic_retrieval_synthesizer",
            "engine_type": "local_llm" if ollama_ready else "rule_based_synthesizer",
            "ollama_daemon_online": bool(ollama_health.get("online")),
            "ollama_model_available": bool(ollama_health.get("target_model_available")),
            "target_model": ollama_health.get("target_model", engine.model_name),
        },
        "system_resources": {
            "total_ram_gb": round(vm.total / (1024**3), 2),
            "available_ram_gb": round(vm.available / (1024**3), 2),
            "ram_used_percent": vm.percent,
            "device": engine.client.base_url,
        },
    }


@router.get("/models")
def rag_models():
    """Describe configured models separately from models actually loaded."""
    try:
        kb = get_kb()
        embedding_status = {
            **kb.embedding_fn.get_status(),
            "dimensions": kb.embedding_fn.dimension,
            "status": "ready",
        }
    except Exception as error:
        logger.exception("RAG model metadata could not be loaded")
        embedding_status = {
            "status": "unavailable",
            "reason": type(error).__name__,
        }

    engine = get_engine()
    ollama_health = engine.client.check_health()
    ollama_ready = bool(ollama_health.get("online") and ollama_health.get("target_model_available"))

    return {
        "embedding_model": embedding_status,
        "llm_model": {
            "configured": engine.model_name,
            "engine": "Ollama" if ollama_ready else "deterministic local rule-based synthesizer",
            "daemon_online": bool(ollama_health.get("online")),
            "model_loaded": bool(ollama_health.get("target_model_available")),
            "status": "ready" if ollama_ready else "fallback_active",
        },
    }


@router.get("/languages")
def rag_languages():
    """List language codes configured in the current text-processing pipeline."""
    return {
        "languages": [
            {
                "code": code,
                "name": name,
                "status": "configured_not_independently_evaluated",
            }
            for code, name in INDIAN_LANGUAGES.items()
        ],
        "language_count": len(INDIAN_LANGUAGES),
        "evaluation_note": "Configured language detection is not evidence of translation quality or retrieval accuracy.",
    }


@router.delete("/conversations/{conversation_id}")
def rag_delete_conversation(conversation_id: str):
    """
    Clears in-memory session history for a conversation.
    """
    if conversation_id in _active_conversations:
        del _active_conversations[conversation_id]
        return {"success": True, "message": f"Conversation {conversation_id} cleared."}
    return {"success": True, "message": f"Conversation {conversation_id} not found or already clean."}
