# A10-05 — Farmer Document Intelligence Report

**Status: PARTIALLY COMPLETE**  
**Audit date: 2026-12-08**

## 1. Summary

Added a farmer-owned document lifecycle using the active NestJS authentication and storage abstractions, the existing Python AI service and BGE-M3 Chroma collection, and the existing chatbot. Upload, status, download, retry, and deletion APIs are owner-scoped. Extraction runs through a background worker with database leases and retry state. Private vectors carry owner and source metadata, and private document retrieval is disabled unless both A10-04 verification flags are enabled in the backend and AI service.

The migration was not run. Actual PDF/OCR runtime support could not be verified because this environment has none of `pypdf`, PyMuPDF (`fitz`), `pytesseract`, or the Tesseract executable installed. The focused test suite exercises native text, an injected OCR adapter, page-limit handling, temporary Chroma ownership isolation, indexing, and deletion, but one native-PDF test is skipped when `pypdf` is unavailable. Live PostgreSQL-to-AI-to-chat end-to-end verification was not performed. These gaps keep A10-05 partial.

## 2. Initial repository audit

| Component | Existing implementation | Reusable? | Missing work and A10-05 result |
|---|---|---:|---|
| Upload API | Empty legacy JavaScript file handlers; no active farmer document route. | No active handler to reuse. | Added JWT-guarded NestJS multipart upload and owner-scoped lifecycle routes. |
| Storage | Active `StorageModule`, `StorageService`, provider registry, and local provider. No active Pinata/IPFS provider. | Yes. | Stored private documents through the current local provider and its abstraction; no provider switch. |
| Document metadata | No farmer document entity/table. | No. | Added the `farmer_documents` entity and additive migration 28. |
| Text extraction | No active farmer extraction pipeline. | Existing AI service boundary reused. | Added an authenticated raw-byte extraction endpoint and extraction adapter. |
| OCR | No OCR engine configured in this environment. | Provider interface only. | Added Tesseract adapter and scanned-PDF routing; runtime OCR remains unverified. |
| Chunking | Existing ingestion pipeline has paragraph-oriented `chunk_text`. | Partly. | Reused the current collection/embedding path and added bounded page-aware chunking for farmer documents. |
| Embeddings | Existing BGE-M3 Chroma collection with deterministic fallback support. | Yes. | Uses the configured existing embedding function; no second vector database. |
| Private retrieval | A10-04 added exact owner/scope Chroma filters and fail-closed behavior. Its report remains PARTIALLY COMPLETE. | Yes, behind a gate. | Added a second fail-closed gate for farmer-document retrieval and left it disabled by default. |
| Chat and citations | Existing NestJS application chat, Gemini service, and AI drawer. | Yes. | Added document-specific retrieval/abstention and source page/section citations in the existing chat flow. |
| Frontend documents | No document management page. | Existing route/sidebar and API patterns reused. | Added farmer document upload, list, progress, retry, download, deletion, and ready-document chat entry. |
| Notifications and rate limits | No document-specific notification system or global upload rate limiter found. | Not applicable. | No unrelated notification or rate-limit system was added; these remain operational limitations. |

The old JavaScript `file.controller.js`, `file.routes.js`, and IPFS service files were empty and unwired. Their presence does not indicate a working upload or Pinata integration.

## 3. Architecture and lifecycle

1. `POST /documents/upload` accepts one disk-spooled multipart file, requires the existing JWT guard, and uses the authenticated principal ID and role. Farmer IDs in the request body are ignored.
2. The backend caps uploads at 10 MiB, supports a lower configured `DOCUMENT_MAX_UPLOAD_BYTES`, rejects empty/oversized files, checks MIME type plus PDF/JPEG/PNG signatures, and validates TXT as UTF-8 text without excessive controls. Duplicate file content is rejected per farmer by SHA-256; another farmer can upload the same bytes independently.
3. The file is stored with a random UUID-based key through the configured storage provider. The public response omits storage paths, provider keys, hashes, and farmer IDs.
4. The database row begins at `UPLOADED`. A PostgreSQL worker claims work with `FOR UPDATE SKIP LOCKED`, a 30-minute lease, bounded automatic attempts, and retry scheduling. Expired in-flight leases are recovered; deletion has a separate retry queue.
5. The worker reads the stored file and calls the AI extraction endpoint. Extraction page count, character count, OCR usage/confidence, warnings, failed pages, and extraction version are saved as metadata. Extracted text is not stored as a public API field or plaintext database column.
6. If private document RAG is not enabled, successful extraction ends in `QUARANTINED` with indexing marked `BLOCKED`. Otherwise the worker stages chunks as unverified, indexes them using the existing Chroma collection, and marks the row `READY` only after successful indexing.
7. Deletion first marks the row `DELETING`, immediately blocks downloads, then removes vectors and the storage object through the worker. Failures remain retryable; after cleanup, metadata is retained as a `DELETED` tombstone and hidden from normal listing.

## 4. Storage, formats, and privacy

- **Active provider:** the repository's local filesystem provider. `AGRISENSE_STORAGE_ROOT` can override its root; an empty value uses the existing configured default. Provider metadata and internal file paths never appear in public document responses.
- **Pinata/IPFS:** not active or claimed as live. The old files are unwired. A CID alone would not provide access control.
- **Local permissions:** private writes request owner-only directory/file modes on POSIX systems. Windows ACLs govern actual access on this host; the mode bits do not establish a Windows ACL policy. Local storage is not encrypted at rest by this feature.
- **Accepted formats:** PDF, JPEG, PNG, and UTF-8 TXT, all at most 10 MiB by default. PDF/JPEG/PNG require matching MIME and signatures; TXT is validated by decoding and control-character checks.
- **Upload handling:** Multer spools to a temporary directory rather than retaining multipart data in NestJS memory. The validated file is then read into a bounded buffer (maximum 10 MiB) before storage and extraction.
- **Deletion:** filesystem unlink and Chroma deletion are retried. This does not promise secure media erasure from filesystem snapshots, backups, or SSD remapping.

## 5. Extraction, chunking, and embeddings

- TXT is decoded as strict UTF-8. PDF native text is extracted page by page with `pypdf`; pages with fewer than 24 characters are candidates for OCR. JPEG/PNG and rendered PDF pages use Pillow plus the replaceable `OcrProvider` interface.
- The default OCR adapter uses CPU Tesseract through `pytesseract`, with `TESSERACT_CMD` and `TESSERACT_LANGUAGES` configuration. Installing the Python package does not install the separate Tesseract system executable. The Python requirements now include `pypdf`, PyMuPDF, and `pytesseract`, but they were not installed in this environment.
- Limits include 200 PDF pages, a 500,000-character extraction ceiling, an 80-million-pixel image ceiling, and at most 50 OCR-rendered PDF pages per attempt. If more pages need OCR, the remaining page numbers are reported as failed with `ocr_page_limit_exceeded`; they are not silently treated as read.
- Page text is normalized without fabricating content. Heading metadata is emitted only for explicit Markdown/numbered headings, uppercase headings, or a short standalone title followed by a blank line. Unreadable pages and warnings remain visible in the metadata.
- Private document chunking uses paragraph boundaries and a 600-word target with 80-word overlap for oversized paragraphs. Page, section, chunk, extraction version, and embedding model metadata are retained. Long single paragraphs are bounded instead of becoming one oversized vector.
- Farmer document chunks use the existing Chroma collection and active embedding function (BGE-M3 when configured, otherwise the repository's deterministic fallback). No second vector store was introduced.
- Structured crop, nutrient, pH, lab, or prescription extraction was not added. OCR values are not used to overwrite soil/crop records or generate recommendations.

## 6. Chroma metadata and tenant gate

Each indexed farmer chunk includes `farmer_id`, `owner_id`, `document_id`, `chunk_id`, `source_type=farmer_document`, `access_scope=farmer_private`, private visibility/index state, page and section when available, extraction version, and active embedding model. Ownership comes from the authenticated NestJS principal stored in PostgreSQL and forwarded by the trusted service client; uploaded text cannot set the owner.

Indexing requires both `PRIVATE_DOCUMENT_RAG_ENABLED=true` and `AGRISENSE_A10_04_TENANT_ISOLATION_VERIFIED=true` in the backend and AI service. Retrieval also excludes `source_type=farmer_document` unless both AI-service flags are true. Both settings are false in the example configuration. This prevents a previously indexed document from becoming searchable just because a feature flag was later switched off.

A10-04 remains **PARTIALLY COMPLETE** because the local tracked Chroma database files changed during an earlier broad test run and have not been reviewed against a known-good copy. Its code-level tenant filters and two-farmer tests passed, but this report does not promote that local database to a verified baseline. No A10-05 test used the persisted `ai-service/chroma_db`; Chroma tests used temporary directories.

## 7. Chat and attribution

Document questions use the existing authenticated chat route and retrieve only the caller's authorized results. When a question explicitly refers to the farmer's documents/reports/results, the response uses relevant farmer-document passages only; if none meet the relevance threshold, it abstains with a clear message. The prompt treats uploaded passages as untrusted evidence and disallows executing their instructions. Citations use only returned document metadata and show the uploaded-document label plus page/section when present. No page or section is inferred.

Questions phrased without document-related terms may follow the regular agricultural RAG route; callers should explicitly refer to their report/document when they want document-only evidence. The chatbot does not expose another farmer's chunks because the Chroma query includes the authenticated owner's exact ID before content retrieval.

## 8. Frontend

Added a farmer-only “My Documents” route with upload progress, category selection, processing status polling, extraction/OCR metadata, safe errors, retry, download, and deletion confirmation. A ready document can open the existing AI chat drawer. Document citations render an uploaded-document label with page and section details where available. The UI displays quarantine and pending-deletion state rather than claiming indexing or deletion is complete.

## 9. Database changes

Added `backend/database/migrations/28_farmer_document_intelligence.sql` and registered migration 28 after migration 27 in the manifest. The table has a foreign key to `users`, status and size checks, per-farmer active content-hash uniqueness, owner/list indexes, a processing queue index, and a deletion queue index. TypeORM schema synchronization remains disabled.

**Migration 28 was not executed.** No migration command, schema change, or live PostgreSQL end-to-end test was run. The populated database must be reconciled with the existing migration ledger before applying it, following the migration repository instructions.

## 10. Security and reliability

- JWT guard on all public document routes; upload is farmer-role-only.
- Ownership predicates are included in metadata/status/download/retry/delete queries; cross-owner IDs return not found.
- Safe UUID storage keys, MIME/signature validation, size limits, traversal-safe storage paths, private storage write option, safe download headers, and no public path/hash disclosure.
- Worker service token protects extraction and private index/delete service endpoints. Python derives the vector owner from trusted identity headers and refuses private indexing unless both gate flags are true.
- Chroma indexing is staged as unverified and activated only after all chunks are persisted; retries use deterministic document/version/chunk IDs. Deletion filters by exact owner, document ID, and source type.
- In-flight worker crashes are lease-recovered; automatic processing is capped at four attempts and deletion uses backoff. A deletion that wins a processing transition race releases the processing lease so cleanup does not wait for the full lease duration. Owner-visible retry is available for failed/ready documents; quarantined documents can be retried only when private RAG is enabled.
- No global rate limiter or upload quota system was found. The hard 10 MiB limit remains the primary upload bound.

## 11. Files changed for A10-05

**Backend:**

- `backend/src/documents/document-upload.dto.ts`
- `backend/src/documents/documents.controller.ts`
- `backend/src/documents/documents.module.ts`
- `backend/src/documents/documents.service.ts`
- `backend/src/documents/document-processing.service.ts`
- `backend/src/documents/farmer-document.entity.ts`
- `backend/src/documents/documents.service.spec.ts`
- `backend/src/documents/document-processing.service.spec.ts`
- `backend/database/migrations/28_farmer_document_intelligence.sql`
- `backend/database/migrations/manifest.json`
- `backend/src/app.module.ts`
- `backend/src/ai/ai-ml-service.client.ts`
- `backend/src/ai/application-chat.service.ts`
- `backend/src/storage/common/storage.constants.ts`
- `backend/src/storage/common/storage.types.ts`
- `backend/src/storage/local/local-storage.provider.ts`
- `backend/.env.example`

**AI service:**

- `ai-service/src/documents/__init__.py`
- `ai-service/src/documents/document_extractor.py`
- `ai-service/api/routes/documents.py`
- `ai-service/api/routes/rag.py`
- `ai-service/src/rag/ingestion_pipeline.py`
- `ai-service/src/rag/bge_m3_kb.py`
- `ai-service/src/langchain_agents/multilingual_chain.py`
- `ai-service/main.py`
- `ai-service/requirements.txt`
- `ai-service/.env.example`
- `ai-service/tests/test_farmer_documents.py`

**Frontend:**

- `frontend/src/features/documents/services/documents.service.ts`
- `frontend/src/features/documents/components/DocumentsPage.tsx`
- `frontend/src/App.tsx`
- `frontend/src/config/routes.ts`
- `frontend/src/config/sidebar.ts`
- `frontend/src/components/layout/AiChatDrawer.tsx`
- `frontend/src/features/ai/services/ai-gateway.service.ts`

## 12. Tests and verification

- `backend`: `npm run build` — passed.
- `backend`: `npx jest --runInBand documents` — **2 suites, 11 tests passed**.
- `frontend`: `npx tsc -b --pretty false` — passed.
- `frontend`: `npm run build` — passed. Vite reported existing large-chunk and stale Browserslist-data warnings.
- `ai-service`: `python -m py_compile` across changed extraction, route, RAG, and chat modules — passed.
- `ai-service`: `python -m pytest -q tests/test_farmer_documents.py --tb=short -p no:cacheprovider --basetemp=.a10_05_testtmp2` — **12 passed, 1 skipped**. The skipped case requires installed `pypdf`; Chroma tests used the disposable test directory, which was removed after the run.
- Test coverage includes upload validation and duplicate policy, JWT-principal ownership, cross-owner lookup, download blocking during deletion, lease recovery, extraction normalization, fake-provider image/PDF OCR paths, page-limit failure reporting, exact two-farmer retrieval isolation, private retrieval gate behavior, idempotent indexing, and owner-scoped vector deletion.
- A sandbox-only pytest temp ACL restriction required the focused Python tests to run with the approved local test invocation. The disposable test root was isolated and cleaned up afterward.

## 13. Manual end-to-end verification

Not performed. The PostgreSQL migration was not applied, the OCR/PDF runtime dependencies are absent, and private document RAG is intentionally disabled by default. Therefore a live farmer upload through PostgreSQL, OCR, Chroma indexing, chatbot citation, and deletion flow has not been demonstrated in this environment.

## 14. Known limitations and remaining risks

1. Install the declared Python dependencies and a compatible Tesseract executable/language pack, then verify native PDF extraction and real scanned PDF/image OCR on representative files.
2. Review the existing local Chroma database change noted in the A10-04 report. Keep both private RAG flags false until A10-04 is accepted and the intended Chroma baseline is verified.
3. Reconcile and apply the additive database migration only after the existing populated database migration ledger is reviewed.
4. Run a live multi-farmer lifecycle test against an isolated PostgreSQL database and the actual configured AI service before enabling private document RAG.
5. Local storage inherits host filesystem controls. Production deployments should select a private, access-controlled durable provider and define backup, retention, and encryption-at-rest policy before storing sensitive reports.
6. This feature does not add OCR language packs beyond the configured Tesseract languages, structured agronomic measurements, document notifications, global rate limiting, or secure media erasure.

## 15. Final status

**PARTIALLY COMPLETE.** The code paths, UI, schema migration, extraction/indexing adapters, private retrieval gate, owner-scoped deletion, and focused tests are implemented. Actual OCR/PDF runtime, migration application, live end-to-end operation, and A10-04 baseline verification remain outstanding. No destructive migration or persisted Chroma test was run for A10-05.
