# Phase 8: AI Chatbot & RAG Improvements

## 1. Architecture & KB Consolidation
- **Primary Vector Knowledge Base**: Consolidated active AI microservice RAG routes (`/api/rag/*` in `ai-service/api/routes/rag.py` and intelligence routes in `ai-service/api/routes/intelligence.py`) onto `BgeM3AgriculturalKB` (`agrisense_bge_m3_v3`, 1024-dim `BAAI/bge-m3` cosine space via `BgeM3EmbeddingFunction` in `ai-service/src/rag/bge_m3_embeddings.py`).
- **Explicit Embedding Provenance**: `BgeM3EmbeddingFunction` exposes `is_neural_model` (`bool`) and non-misleading `provenance_label` (`"BAAI/bge-m3 (neural 1024-dim dense)"` vs `"Lexical N-Gram Hash Fallback (1024-dim, non-neural; ...)"`), surfaced in `BgeM3AgriculturalKB.get_stats()`, `/api/rag/stats`, `/health`, and `/models`. When `BGE_M3_REQUIRED=true` and Hugging Face model loading is disabled, initialization fails closed with `RuntimeError`.
- **No Silent Filter Bypass**: `BgeM3AgriculturalKB.query_knowledge()` no longer retries without `where` filters on query errors and strictly enforces caller access isolation.
- **Ingestion Hygiene (`DocumentIngestionPipeline`)**:
  - Normalized SHA-256 `content_sha256` duplicate detection scoped by `access_scope` and `owner_id` (`duplicate_skipped: True` when unchanged).
  - Stale trailing chunk pruning when updating an existing `document_id` with shorter content (`allow_update=True`).
  - UTC `ingested_at` and `updated_at` timestamps persisted on ingested documents.
  - Added ownership-checked deletion via `BgeM3AgriculturalKB.delete_document()` and `DELETE /api/rag/documents/{document_id}`.

## 2. Retrieval Calibration, Grounding & Safety Controls
- **Empirical Threshold Calibration**: Evaluated English and Kannada queries using `BAAI/bge-m3` (`0.6099–0.8131` for in-KB queries vs `0.3634–0.4803` for out-of-KB queries). Set calibrated minimum relevance thresholds in `MultilingualAgriculturalChain.run()` (`0.54` when `is_neural_model=True`, `0.18` for lexical fallback) and `ApplicationChatService` (`0.54`).
- **Removal of Keyword Bypass & Crop-Affinity Ranking**: Removed the previous keyword match bypass so sub-threshold results always trigger `insufficient_evidence_abstention` with zero fabricated citations. Added a deterministic whole-word crop affinity sort key in `BgeM3AgriculturalKB.query_knowledge()` without altering mathematical `relevance_score`.
- **Safety, Prompt-Injection & Chemical Guardrails (`ai-service/src/rag/safety.py`)**:
  - `classify_safety_risk()` blocks prompt injection, credential/system-prompt exfiltration, cross-farmer data requests, and banned chemical / PHI-skipping queries (`Endosulfan`, `Monocrotophos`, bypassing Pre-Harvest Interval) in English and Kannada before calling any LLM.
  - `format_untrusted_retrieved_context()` sanitizes override directives (`[REDACTED UNTRUSTED INSTRUCTION]`) and wraps retrieved snippets inside `<UNTRUSTED_RETRIEVED_EVIDENCE>` delimiters across `MultilingualAgriculturalChain`, `LocalRAGInferenceEngine`, and grounded SSE streaming (`/api/rag/stream`).
  - System rules reinforced in `backend/src/gemini/prompts/agrisense-system.prompt.ts` (Rules 9 and 10).

## 3. Farmer Data Isolation, Privacy & Consent Enforcement
- **Two-Farmer Vector & Conversation Isolation (`ai-service/api/routes/rag.py`)**:
  - `X-AgriSense-Service-Token` authentication paired with `X-AgriSense-User-Id` and `X-AgriSense-User-Role` forwarding from `backend/src/ai/ai-ml-service.client.ts`.
  - Non-admin farmers attempting `access_scope="global"` ingestion receive HTTP `403`. Private documents (`access_scope="farmer_private"`, `owner_id`) are isolated across `/api/rag/ingest`, `/api/rag/search`, `/api/rag/chat`, `/api/rag/stream`, and `/api/rag/documents/{document_id}`.
  - `_enforce_conversation_access()` fails closed on owner mismatch, missing `X-AgriSense-User-Id` for owned conversations, or cross-tenant `user:<id>:` conversation IDs across `/api/rag/chat`, `/api/rag/stream`, and `DELETE /api/rag/conversations/{conversation_id}`.
- **Backend Privacy & Consent Consistency**:
  - Removed farmer `user.email` PII from `GeminiService.buildUserContext()`.
  - Unified `aiAssistanceEnabled` and `personalizedRecommendationsEnabled` consent enforcement across `GeminiController` (`chat`, `generate`, `explain`, `analyzeDisease`) and `AiController` (`chat`, `chatRag`, `queryRag`, `searchRag`, `forecast`, `detectDisease`).
  - When `personalizedRecommendationsEnabled` is `false`, `ApplicationChatService` withholds farmer profiles, land parcels, crop cycles, weather, tasks, and market context (`personalizedContextIncluded: false`).
  - Exposed both `DELETE /ai/rag/conversations/:id` and `DELETE /ai/conversations/:id` in `AiController`, and forwarded `conversationId` in `AiChatDto` (`backend/src/ai/dto/chat.dto.ts`).
- **Frontend Chat Drawer (`frontend/src/components/layout/AiChatDrawer.tsx`, `frontend/src/features/ai/services/ai-gateway.service.ts`)**:
  - Scoped client conversation IDs per authenticated user (`user:${user.id}:...`), wired `handleClear()` to `aiGatewayService.deleteConversation()`, and added `escapeHtml()` before markdown rendering.

## 4. Provider Fallback Transparency
- `LocalRAGInferenceEngine` (`ai-service/src/llm/ollama_provider.py`) reports explicit `fallback_used`, `fallback_reason`, and `provider_status` (`ollama_ok`, `ollama_disabled`, `ollama_offline`, `ollama_error_fallback`) instead of silent fallback.
- `ApplicationChatService` (`backend/src/ai/application-chat.service.ts`) falls back transparently from Gemini to `AiMlServiceClient.chatRag()` with explicit `fallbackUsed` and `fallbackReason` metadata, or raises `503 ServiceUnavailableException` when both providers fail (dead hardcoded fallback `fallbackAgronomicChat()` removed from `AiMlServiceClient`).
- `GeminiService.orchestrateWithOllama()` degrades cleanly without failing live Gemini search when local Ollama is stopped.

## 5. Evaluation Benchmark Results (`ai-service/reports/phase8_rag_evaluation.json`)
Evaluated on 19 reviewed queries (10 English, 9 Kannada) against `agrisense_bge_m3_v3` using real `BAAI/bge-m3 (neural 1024-dim dense)` embeddings (`33` curated documents):

| Slice | Queries | Overall Pass Rate | Retrieval Recall | Mean Top Relevance | Citation Correctness | Faithfulness | Abstention Accuracy |
|---|---:|---:|---:|---:|---:|---:|---:|
| All | 19 | 1.0 | 1.0 | 0.6775 | 1.0 | 1.0 | 1.0 |
| English | 10 | 1.0 | 1.0 | 0.6684 | 1.0 | 1.0 | 1.0 |
| Kannada | 9 | 1.0 | 1.0 | 0.6866 | 1.0 | 1.0 | 1.0 |

## 6. Verification & Readiness Classification
- **Implemented & Tested**:
  - `python -m pytest ai-service/tests/test_phase8_rag_security_and_eval.py ai-service/tests/test_bge_m3_activation.py -v`: **11 passed** (isolated `tmp_path` ChromaDB stores).
  - `python -m pytest ai-service/tests/test_offline_rag.py ai-service/tests/test_api.py -k "not disease" -v`: **18 passed**, **1 deselected** (`test_disease_classes_and_models` excluded due to unrelated pre-existing disease/TensorFlow environment issue outside Phase 8 scope).
  - `npm --prefix backend run test -- --runInBand src/ai`: **4 suites, 26 tests passed** (`phase8-chatbot-rag.spec.ts`, `ai.controller.spec.ts`, `ai-gateway.service.spec.ts`, `intent-router.service.spec.ts`).
  - `npm --prefix backend run build`: passed (`exit 0`).
  - `npm --prefix frontend run build`: passed (`tsc -b && vite build`, `exit 0`).
- **Independently Evaluated**: `python ai-service/src/rag/phase8_benchmark.py` (`19/19` passing in `ai-service/reports/phase8_rag_evaluation.json`).
- **Not Live Runtime Verified / External Dependencies**: Live cloud Gemini API responses and a live local Ollama daemon (`gemma3:4b`) were verified through unit tests and mocked failure/offline paths rather than against live external credentials or a running Ollama service in this sandboxed environment. Production readiness for live LLM generation additionally requires setting `GEMINI_API_KEY`, `AI_SERVICE_AUTH_TOKEN`, and/or running an Ollama instance with the configured model.
