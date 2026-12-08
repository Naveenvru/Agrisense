"""
AgriSense AI Service — Offline Multilingual RAG API Router (Phase 6)
====================================================================
Production FastAPI endpoints providing:
1. POST /api/rag/chat : Conversational question answering grounded in BGE-M3 ChromaDB
2. POST /api/rag/stream : Server-Sent Events (SSE) streaming token output
3. POST /api/rag/ingest : Ingest text or file chunks into `agrisense_bge_m3_v3`
4. POST /api/rag/search : Raw semantic search with distance and relevance scores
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

# In-memory conversation state and owner mapping for session resets
_active_conversations: Dict[str, List[Dict[str, Any]]] = {}
_conversation_owners: Dict[str, str] = {}


def require_service_token(
    x_agrisense_service_token: Optional[str] = Header(
        default=None, alias="X-AgriSense-Service-Token"
    ),
) -> str:
    expected = os.getenv("AI_SERVICE_AUTH_TOKEN", "").strip()
    if not expected:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="AI service authentication token is not configured.",
        )
    provided = (x_agrisense_service_token or "").strip()
    if not provided or not secrets.compare_digest(provided, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Unauthorized AI service request.",
        )
    return provided


def get_kb() -> BgeM3AgriculturalKB:
    global _kb_instance
    if _kb_instance is None:
        _kb_instance = BgeM3AgriculturalKB()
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
def _enforce_conversation_access(
    conversation_id: Optional[str],
    caller_id: str,
    caller_role: str,
) -> None:
    """Enforces conversation ownership fail-closed even if caller_id header is omitted."""
    if not conversation_id:
        return
    owner = _conversation_owners.get(conversation_id)
    if not owner and conversation_id.startswith("user:"):
        parts = conversation_id.split(":", 2)
        if len(parts) >= 2 and parts[1]:
            owner = parts[1]
    if owner and owner != caller_id and caller_role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not authorized to access or mutate this conversation.",
        )


def _caller_identity(
    x_agrisense_user_id: Optional[str],
    x_agrisense_user_role: Optional[str],
) -> tuple[str, str]:
    caller_id = (x_agrisense_user_id if isinstance(x_agrisense_user_id, str) else "").strip()
    caller_role = (x_agrisense_user_role if isinstance(x_agrisense_user_role, str) else "").strip().lower()
    return caller_id, caller_role


class ChatMessage(BaseModel):
    role: str = Field(..., json_schema_extra={"example": "user"})
    content: str = Field(..., json_schema_extra={"example": "How do I control paddy blast?"})


class RAGChatRequest(BaseModel):
    message: str = Field(..., json_schema_extra={"example": "How do I treat arecanut koleroga?"})
    conversation_id: Optional[str] = Field(default=None, json_schema_extra={"example": "user:1:conv_123"})
    history: Optional[List[ChatMessage]] = Field(default=None)
    crop_filter: Optional[str] = Field(default=None, json_schema_extra={"example": "Arecanut"})
    category_filter: Optional[str] = Field(default=None, json_schema_extra={"example": "Disease Management"})
    language: Optional[str] = Field(default=None, json_schema_extra={"example": "kn"})


class RAGSearchRequest(BaseModel):
    query: str = Field(..., json_schema_extra={"example": "Raitha siri millet assistance"})
    n_results: int = Field(default=3, ge=1, le=10)
    crop_filter: Optional[str] = Field(default=None)
    category_filter: Optional[str] = Field(default=None)
    language_filter: Optional[str] = Field(default=None)


class IngestTextRequest(BaseModel):
    title: str = Field(..., json_schema_extra={"example": "Coconut Root Wilt Advisory"})
    content: str = Field(..., json_schema_extra={"example": "Detailed advisory content..."})
    publisher: Optional[str] = Field(default="AgriSense Ingested Knowledge")
    source_url: Optional[str] = Field(default="")
    crop: Optional[str] = Field(default=None)
    category: Optional[str] = Field(default=None)
    language: Optional[str] = Field(default=None)
    access_scope: Optional[str] = Field(default="global")
    owner_id: Optional[str] = Field(default=None)


# --- Endpoints ---

@router.post("/chat")
def rag_chat(
    req: RAGChatRequest,
    x_agrisense_user_id: Optional[str] = Header(default=None, alias="X-AgriSense-User-Id"),
    x_agrisense_user_role: Optional[str] = Header(default=None, alias="X-AgriSense-User-Role"),
):
    """
    Primary offline multilingual conversational RAG endpoint.
    Retrieves verified knowledge from unified ChromaDB KB and enforces farmer conversation isolation.
    """
    caller_id, caller_role = _caller_identity(x_agrisense_user_id, x_agrisense_user_role)
    _enforce_conversation_access(req.conversation_id, caller_id, caller_role)

    chain = get_chain()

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
        caller_id=caller_id or None,
        caller_role=caller_role or None,
    )

    if req.conversation_id:
        if caller_id and req.conversation_id not in _conversation_owners:
            _conversation_owners[req.conversation_id] = caller_id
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
        "abstained": result.get("abstained", False),
        "fallback_used": result.get("fallback_used", False),
        "fallback_reason": result.get("fallback_reason"),
        "provider_status": result.get("provider_status"),
        "conversation_id": req.conversation_id,
        "timestamp": time.time(),
    }


@router.post("/stream")
def rag_stream(
    req: RAGChatRequest,
    x_agrisense_user_id: Optional[str] = Header(default=None, alias="X-AgriSense-User-Id"),
    x_agrisense_user_role: Optional[str] = Header(default=None, alias="X-AgriSense-User-Role"),
):
    """Streams grounded RAG responses via SSE while enforcing ownership, safety, and context citations."""
    caller_id, caller_role = _caller_identity(x_agrisense_user_id, x_agrisense_user_role)
    _enforce_conversation_access(req.conversation_id, caller_id, caller_role)

    chain = get_chain()
    engine = get_engine()

    result = chain.run(
        question=req.message,
        crop_filter=req.crop_filter,
        category_filter=req.category_filter,
        language_override=req.language,
        caller_id=caller_id or None,
        caller_role=caller_role or None,
    )

    lang = result["language"]
    citations = result.get("citations", [])
    full_text = result["reply"]
    grounded_prompt = result.get("grounded_prompt")

    def event_stream():
        meta_payload = {
            "type": "meta",
            "language": lang,
            "intent": result.get("intent", "agricultural_intelligence"),
            "citations": citations,
            "abstained": result.get("abstained", False),
        }
        yield f"data: {json.dumps(meta_payload, ensure_ascii=False)}\n\n"

        # Never invoke LLM or bypass abstention/safety on blocked, ambiguous, or ungrounded queries
        if (
            not result.get("abstained", False)
            and result.get("intent") == "agricultural_intelligence"
            and grounded_prompt
            and engine.is_ollama_ready()
        ):
            try:
                for token in engine.client.stream_generate(prompt=grounded_prompt):
                    token_payload = {"type": "token", "token": token}
                    yield f"data: {json.dumps(token_payload, ensure_ascii=False)}\n\n"
            except Exception as stream_err:
                logger.warning("Ollama SSE stream failed cleanly (%s); emitting offline grounded fallback.", stream_err)
                for w in full_text.split(" "):
                    yield f"data: {json.dumps({'type': 'token', 'token': w + ' '}, ensure_ascii=False)}\n\n"
        else:
            for w in full_text.split(" "):
                yield f"data: {json.dumps({'type': 'token', 'token': w + ' '}, ensure_ascii=False)}\n\n"

        yield f"data: {json.dumps({'type': 'done'})}\n\n"

    return StreamingResponse(event_stream(), media_type="text/event-stream")


@router.post("/search")
def rag_search(
    req: RAGSearchRequest,
    x_agrisense_user_id: Optional[str] = Header(default=None, alias="X-AgriSense-User-Id"),
    x_agrisense_user_role: Optional[str] = Header(default=None, alias="X-AgriSense-User-Role"),
):
    """Performs semantic search on the unified KB enforcing caller access control."""
    caller_id, caller_role = _caller_identity(x_agrisense_user_id, x_agrisense_user_role)
    kb = get_kb()
    results = kb.query_knowledge(
        query_text=req.query,
        n_results=req.n_results,
        crop_filter=req.crop_filter,
        category_filter=req.category_filter,
        language_filter=req.language_filter,
        caller_id=caller_id or None,
        caller_role=caller_role or None,
    )
    return {
        "success": True,
        "query": req.query,
        "matched_count": len(results),
        "results": results,
    }


@router.post("/ingest", dependencies=[Depends(require_service_token)])
def rag_ingest_text(
    req: IngestTextRequest,
    x_agrisense_user_id: Optional[str] = Header(default=None, alias="X-AgriSense-User-Id"),
    x_agrisense_user_role: Optional[str] = Header(default=None, alias="X-AgriSense-User-Role"),
):
    """Ingests text documents into ChromaDB with duplicate prevention & role/owner isolation."""
    caller_id, caller_role = _caller_identity(x_agrisense_user_id, x_agrisense_user_role)
    requested_scope = (req.access_scope or "global").strip().lower()
    if requested_scope == "global" and caller_role and caller_role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only administrators can publish global knowledge-base documents.",
        )

    effective_owner = req.owner_id or caller_id or None
    effective_scope = "farmer_private" if requested_scope == "farmer_private" else "global"
    if effective_scope == "farmer_private" and not effective_owner:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="owner_id or caller identity is required for farmer_private document ingestion.",
        )

    pipeline = get_pipeline()
    return pipeline.ingest_text_document(
        title=req.title,
        content=req.content,
        publisher=req.publisher or "AgriSense Ingested Knowledge",
        source_url=req.source_url or "",
        crop=req.crop,
        category=req.category,
        language=req.language,
        owner_id=effective_owner,
        access_scope=effective_scope,
    )


@router.delete("/documents/{document_id}", dependencies=[Depends(require_service_token)])
def rag_delete_document(
    document_id: str,
    x_agrisense_user_id: Optional[str] = Header(default=None, alias="X-AgriSense-User-Id"),
    x_agrisense_user_role: Optional[str] = Header(default=None, alias="X-AgriSense-User-Role"),
):
    """Deletes an ingested document and its chunks with strict owner/admin enforcement."""
    caller_id, caller_role = _caller_identity(x_agrisense_user_id, x_agrisense_user_role)
    kb = get_kb()
    result = kb.delete_document(
        doc_id=document_id,
        caller_id=caller_id or None,
        is_admin=(caller_role == "admin"),
    )
    if not result.get("success"):
        err = result.get("error", "")
        code = status.HTTP_403_FORBIDDEN if "Forbidden" in err or "identity" in err else status.HTTP_404_NOT_FOUND
        raise HTTPException(status_code=code, detail=err)
    return result


@router.get("/health")
def rag_health():
    """
    Returns the comprehensive health and hardware status of the offline RAG system.
    """
    kb = get_kb()
    engine = get_engine()
    ollama_health = engine.get_ollama_status()
    embedding = kb.embedding_fn

    import psutil  # type: ignore
    vm = psutil.virtual_memory()

    return {
        "status": "healthy",
        "offline_mode": os.getenv("OFFLINE_MODE", "true").lower() == "true",
        "vector_database": {
            "type": "ChromaDB",
            "collection": kb.collection.name,
            "document_count": kb.count(),
            "dimension": 1024,
            "embedding_model": embedding.model_name
            if embedding.active_backend == "sentence-transformers"
            else "deterministic_multilingual_fallback",
            "embedding_backend": embedding.active_backend,
            "is_neural_model": embedding.is_neural_model,
            "provenance_label": embedding.provenance_label,
            "embedding_required": embedding.required,
        },
        "llm_engine": {
            "active_mode": "ollama" if engine.is_ollama_ready() else "offline_synthesizer",
            "ollama_connected": ollama_health.get("online", False),
            "target_model": ollama_health.get("target_model", "gemma3:4b"),
            "target_model_available": ollama_health.get("target_model_available", False),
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
    """
    Returns information regarding the embedding model and LLM inference engine.
    """
    kb = get_kb()
    engine = get_engine()
    ollama_health = engine.get_ollama_status()
    embedding = kb.embedding_fn

    return {
        "embedding_model": {
            "name": embedding.model_name
            if embedding.active_backend == "sentence-transformers"
            else "deterministic_multilingual_fallback",
            "dimensions": 1024,
            "type": "Multilingual Dense Embedding",
            "backend": embedding.active_backend,
            "is_neural_model": embedding.is_neural_model,
            "provenance_label": embedding.provenance_label,
            "required": embedding.required,
            "precision": embedding.precision,
            "supported_scripts": "Devanagari, Kannada, Tamil, Telugu, Malayalam, Bengali, Latin",
        },
        "llm_model": {
            "primary": engine.model_name,
            "architecture": "Gemma 3 4B Instruct Quantized Q4",
            "engine": "Ollama / Offline Agronomic Synthesizer",
            "status": "connected"
            if engine.is_ollama_ready()
            else "disabled" if not engine.ollama_enabled
            else "offline_fallback_active",
        },
    }


@router.get("/languages")
def rag_languages():
    """
    Lists the 22 scheduled Indian languages with evaluation priority flags.
    """
    return {
        "primary_languages": [
            {"code": "en", "name": "English", "status": "fully_verified"},
            {"code": "kn", "name": "Kannada (ಕನ್ನಡ)", "status": "fully_verified"},
            {"code": "hi", "name": "Hindi (हिन्दी)", "status": "fully_verified"},
        ],
        "extended_indian_languages": [
            {"code": code, "name": name, "status": "supported"}
            for code, name in INDIAN_LANGUAGES.items()
            if code not in ["en", "kn", "hi"]
        ],
    }


@router.delete("/conversations/{conversation_id}")
def rag_delete_conversation(
    conversation_id: str,
    x_agrisense_user_id: Optional[str] = Header(default=None, alias="X-AgriSense-User-Id"),
    x_agrisense_user_role: Optional[str] = Header(default=None, alias="X-AgriSense-User-Role"),
):
    """
    Clears in-memory session history for a conversation owned by the caller (or admin).
    """
    caller_id = (x_agrisense_user_id if isinstance(x_agrisense_user_id, str) else "").strip()
    caller_role = (x_agrisense_user_role if isinstance(x_agrisense_user_role, str) else "").strip().lower()
    if not caller_id and caller_role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Caller user identity is required to delete a conversation.",
        )

    owner = _conversation_owners.get(conversation_id)
    if not owner and conversation_id.startswith("user:"):
        parts = conversation_id.split(":", 2)
        if len(parts) >= 2 and parts[1]:
            owner = parts[1]

    if owner and owner != caller_id and caller_role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not authorized to delete another user's conversation.",
        )

    _conversation_owners.pop(conversation_id, None)
    if conversation_id in _active_conversations:
        del _active_conversations[conversation_id]
        return {"success": True, "message": f"Conversation {conversation_id} cleared."}
    return {"success": True, "message": f"Conversation {conversation_id} not found or already clean."}
