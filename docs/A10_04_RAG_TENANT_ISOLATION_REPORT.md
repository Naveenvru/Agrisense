# A10-04 — RAG Tenant Isolation and Cross-Farmer Data Leakage Report

**Initial audit status (2026-12-08): PARTIALLY COMPLETE**

**Audit date: 2026-12-08**

## 1. Executive summary

The AI request paths were audited from the authenticated NestJS principal through the Python AI service and into PostgreSQL, MongoDB, Chroma, conversation memory, and model prompts. The main tenant-isolation gap was in Chroma retrieval: vectors were queried before access filtering, and missing access metadata could be treated as public. Those behaviors are corrected. Private retrieval now requires both an explicit private scope and an exact owner match in Chroma's query filter; global ingestion requires an administrator; legacy rows with unknown ownership are excluded. Client-supplied chat history is no longer trusted by either RAG chat route.

The maintained Python suite passes (**95 passed**), and the backend AI Jest suite passes (**28 passed**). The task remains partially complete because an earlier broad test run initialized the repository's persistent Chroma store and changed two tracked database files. No vectors were deleted, and the ingestion sample inserted zero chunks, but the local store needs review before any further maintenance or deployment activity. No broad re-index or migration was run.

## 2. Scope and request paths audited

- NestJS AI routes protected by the JWT guard and their forwarding to the Python AI service.
- Python service-to-service authentication middleware and operational RAG routes.
- PostgreSQL farmer profiles, parcels, crops, and calendar-task context assembled for AI prompts.
- MongoDB market and weather context used by AI responses.
- BGE-M3 Chroma collection, legacy agricultural advisory collection, document ingestion/deletion, and all active query paths.
- Server-side conversation memory and client-supplied conversation history.
- Gemini, fallback RAG, and deterministic/local model prompt construction.

## 3. Identity and data-flow audit

| Data source | Identity or access boundary | Audit result |
|---|---|---|
| PostgreSQL farmer profile | Farmer profile is resolved from the authenticated JWT principal's user ID. | Farmer-specific reads use the resolved profile ID, not an ID supplied in the request body. |
| PostgreSQL crops and tasks | Crop queries scope through the parcel's `farmerProfileId`; calendar tasks scope through their crop and parcel ownership. | The chat context builder filters to the authenticated farmer's active crops and associated tasks. |
| PostgreSQL parcel coordinates | Bound query uses `farmer_profile_id = $1` with the resolved profile ID. | No body-provided parcel or farmer ID is used to choose coordinates. |
| MongoDB market data | Prices are shared market observations; a user's region is derived from authenticated profile context and used to select district/state rows. | Shared public/regional data; no farmer-specific market record is returned. |
| MongoDB weather data | Location is derived from the authenticated farmer's PostgreSQL parcel; weather observations are keyed by location. | Shared regional observations for farmers at the same location; the chat path does not read another farmer's private records. |
| Chroma vectors | Public data requires `access_scope=global`; private data requires `access_scope=farmer_private` and exact `owner_id` match. | Retrieval filters are applied by Chroma before document content is returned. Unknown or incomplete legacy metadata is excluded. |
| Conversation history | Python conversation IDs are claimed for one owner under a lock; Nest prefixes fallback IDs with the authenticated user ID. | Client-provided history is ignored; only owner-checked server-side history is used. |
| Model prompts | Authenticated farmer context and filtered RAG results are composed server-side. | The caller's unverified history is not sent to Gemini or fallback RAG. |

NestJS AI controllers use the JWT guard and derive user ID/role from `req.user`. The internal AI client forwards those values with the service token. Python middleware fails closed for operational routes when the service token is absent or invalid. Public health/model/language probes do not expose farmer data.

## 4. Findings and corrections

| Finding | Risk | Correction |
|---|---|---|
| BGE retrieval queried the shared collection and relied on post-filtering. | A private document could be materialized before ownership checks. | Chroma now receives the global/private scope and owner predicates as part of the query itself. A failed filtered query returns no documents; it never retries without filters. |
| Missing `access_scope` metadata could be interpreted as global. | Legacy private or unclassified content could enter public results. | Missing, invalid, and incomplete ownership metadata is quarantined from RAG results. Only known curated content with an exact text match can receive safe public metadata. |
| Ingestion could accept caller-selected ownership/scope. | A farmer could publish global data or label another farmer's data as their own. | Global ingestion is administrator-only. Farmers can ingest private data only for their own authenticated ID; owner spoofing is rejected. |
| Private document names used a shortened owner-derived prefix. | Distinct owners could collide on a shared document key. | Private document IDs now use a hash of the full owner ID. Duplicate detection and stale-chunk cleanup also include scope and owner. |
| Legacy `/chat` and primary RAG chat accepted request history. | A caller could inject another person's copied history into a model prompt. | Both routes ignore client-supplied history. The primary route reads only its owner-checked server-side conversation. |
| Conversation IDs could be first-used concurrently by two callers. | Concurrent claims could mix one conversation's context between farmers. | Ownership is claimed under a lock before retrieval/model work; conflicting owners are rejected. |
| Legacy static agricultural collection did not enforce explicit public scope. | Older or unknown rows could be returned by a shared collection. | It now queries explicit `access_scope=global` and performs exact-content-only backfill for curated public material. |

## 5. Legacy vector handling and database changes

- No PostgreSQL or MongoDB schema migration was added or executed for A10-04.
- No Chroma collection was deleted, renamed, or bulk re-embedded.
- Missing/unknown legacy Chroma metadata remains stored but excluded from retrieval. This preserves data while failing closed.
- Existing curated vectors are eligible for metadata backfill only when their document content matches the built-in curated content byte-for-byte. The backfill adds scope/owner/source/schema metadata; it does not delete or re-embed vectors.
- **Local store incident:** the first broad Python run used older tests that opened the default `ai-service/chroma_db`. After that run, Git showed local modifications to `ai-service/chroma_db/chroma.sqlite3` and `ai-service/chroma_db/5e62f803-1f91-406a-9356-10351224e2cf/data_level0.bin`. The code's safe metadata-backfill/startup path may have written to these files. The ingestion sample was reported as a duplicate with `chunks_ingested=0`. No vector deletion was observed or performed. The files were preserved rather than reverted because restoring binary database files could discard stored vectors or metadata. Their record-level changes were not inspected against a backup, so the local Chroma store should be reviewed before it is treated as a clean baseline.
- Tests now construct Chroma stores under disposable per-test temporary directories. The successful full rerun did not target the persistent `ai-service/chroma_db` directory.

## 6. Files changed for A10-04

- `ai-service/api/routes/intelligence.py`
- `ai-service/api/routes/rag.py`
- `ai-service/src/rag/agricultural_kb.py`
- `ai-service/src/rag/bge_m3_kb.py`
- `ai-service/src/rag/ingestion_pipeline.py`
- `ai-service/tests/conftest.py`
- `ai-service/tests/test_api.py`
- `ai-service/tests/test_integration_workflows.py`
- `ai-service/tests/test_offline_rag.py`
- `ai-service/tests/test_phase8_rag_security_and_eval.py`
- `ai-service/tests/test_rag_ingestion_auth.py`
- `backend/src/ai/ai-ml-service.client.ts`
- `backend/src/ai/ai.controller.ts`
- `backend/src/ai/application-chat.service.ts`
- `backend/src/ai/phase8-chatbot-rag.spec.ts`

Earlier A10-01, A10-02, and A10-03 files were preserved.

## 7. Regression tests and verification

- `python -m pytest -q tests --tb=short` from `ai-service/` — **95 passed**, 48 warnings, 141.91 seconds. The successful run used isolated temporary stores and OS temporary fixture access.
- `pytest -q tests/test_phase8_rag_security_and_eval.py` — **11 passed**.
- Backend AI Jest suite (`npx jest --runInBand ai`) — **4 suites, 28 tests passed**.
- Focused Python RAG/API integration subset — **23 passed**.
- `python -m py_compile` across all changed Python modules and tests — passed.
- `git diff --check` — passed before report creation.
- Regression coverage includes two farmers issuing the same query, private owner mismatch, public document access, unknown metadata exclusion, cross-owner ingestion rejection, fail-closed Chroma errors, client history rejection, and atomic conversation ownership claims.

The unrestricted repository-level `pytest -q` also discovers `ai-service/scratch/` scripts that are not maintained tests; their collection depends on missing local data/import paths. The maintained test directory is `ai-service/tests/` and is the result reported above.

## 8. Remaining risks and manual verification

1. Review the two modified tracked Chroma files against a known-good copy or application-level inventory before using the local persisted store as a trusted baseline. Do not restore or replace the files without confirming that stored vectors and metadata are preserved.
2. Unknown legacy vectors remain unavailable to RAG until their ownership/public status is verified and metadata is corrected through a controlled process. Do not classify arbitrary legacy rows as global.
3. The audit used code paths and automated tests; no live multi-farmer PostgreSQL/Mongo deployment or production AI service was exercised. The Python in-memory conversation map is process-local and is not a distributed conversation store.
4. Deployments must configure the same non-empty `AI_SERVICE_AUTH_TOKEN` in NestJS and the Python AI service. The service token is the trust boundary for the identity headers forwarded to Python.

## 9. Final status

**PARTIALLY COMPLETE.** The code-level tenant isolation fixes, targeted security regressions, and maintained Python/backend AI tests are complete and passing. The local persistent Chroma files changed during an earlier broad test run and need review before treating this workspace's vector database as verified. No destructive data operation was performed.

---

## 10. Current re-audit and final verification (2026-12-13)

**Current A10-04 status: COMPLETE.** The earlier PARTIALLY COMPLETE status above records the December 8 audit and remains in the historical copy. This follow-up re-audited the current source and runtime paths, closed the direct-Gemini history gap, and reran the tenant-specific plus full test suites.

### 10.1 Current request lifecycle and tenant boundaries

| Path/data source | Enforced boundary | Verification |
|---|---|---|
| Public AI routes | NestJS AI and Gemini controllers use JwtAuthGuard. Passport resolves the principal by token subject and verifies active user/token version. Controllers derive identity from req.user, not request body IDs. AI consent is checked before personalized context is enabled. | Backend controller tests and full Jest suite pass. |
| PostgreSQL profile/parcel context | ApplicationChatService loads the profile by authenticated userId, crops by that profile's parcel ownership, active status, and events by active farmer crop/parcel ownership. GeminiService uses the same authenticated userId in profile, parcel, crop, crop-condition, and calendar service calls. | Two-farmer prompt regression uses distinct profile/parcel/crop/task sentinels; context stayed disjoint. |
| MongoDB market data | Market prices, arrivals, and trends are shared public/regional observations. The authenticated profile selects the region and the response remains state-scoped. No farmer-owned Mongo market documents are returned. | Two authenticated release accounts returned their own regions/crops; zero state-scope violations. |
| MongoDB weather and crop conditions | Weather is queried by coordinates derived from the authenticated farmer parcel and is shared regional observation data. Farmer crop condition documents are queried using both authenticated userId and the user-scoped farmerCropIds. | Source query filters and targeted tests inspected; no unscoped farmer-condition query found in the audited AI path. |
| ChromaDB public/private vectors | Public results require access_scope=global. Private results require access_scope=farmer_private plus exact owner_id. Filters are applied in Chroma before documents are materialized, then ownership is rechecked. Missing/unknown scope is excluded. | Two-farmer same-query test, public shared-result test, owner-spoof rejection, unknown-metadata exclusion, and failed-filter/no-global-retry tests pass. |
| Private farmer documents | Internal document indexing/deletion requires the service token, caller identity, farmer role, exact document owner, and both explicit private-RAG verification flags. Extraction is stateless; the backend stores the owner-bound document record and performs indexing after ownership validation. | test_farmer_documents.py and RAG ingestion/authorization tests pass. Both private-document flags ship false by default. |
| Conversation history | Request-supplied history is ignored by ApplicationChatService and both Python RAG chat routes. The Python service keeps only server-side owner-checked history; opaque conversation IDs are atomically claimed under a lock, while user-prefixed IDs are checked against the caller. Direct Gemini chat aliases now discard caller-supplied history. | Simultaneous-farmer, cross-owner ID, history-spoof, atomic claim, and Gemini-alias sentinel tests pass. |
| Gemini and fallback | Prompts are assembled server-side from the authorized caller context and filtered retrieval results. Retrieved documents are explicitly treated as untrusted data. The local RAG fallback forwards the same caller identity and user-prefixed conversation ID. Legacy AI chat receives no client history and can retrieve only explicitly global knowledge when no caller identity is supplied. | Backend prompt sentinels and Python fallback/security tests pass. |
| Cache | The audited AI retrieval/prompt path has no farmer-specific response cache. Shared market/weather cache entries contain public regional observations, not private prompts or farmer records. | Code search and service-path review. |

### 10.2 Findings corrected in this follow-up

1. The original two-farmer backend test asked “What are my tomato farm tasks?”; the document-intent regular expression treated any occurrence of “my” as a farmer-document request and returned early before Gemini received the authorized context. The matcher now requires document/file/report/soil-test language. The regression verifies both farmers' parcel, crop-variety, and task sentinels remain separated.
2. The direct GeminiController chat/generate aliases accepted a DTO history array and forwarded it to Gemini without a server-owned conversation record. Both routes now pass only the prompt plus context derived from the authenticated principal. A sentinel test proves the other-farmer history never reaches Gemini.
3. The migration test’s expected count was stale at 27 while the source manifest contains 29 migrations. Its expectation now reflects the actual manifest and explicitly checks migration 29. No database was migrated destructively.
4. Two AI test assertions were stale/ambient-environment-sensitive: the forecast test now checks the current evidence-approved 503 detail; the pinned-model path test checks the specific registry-path rejection, and the unapproved-model fail-closed test explicitly disables candidate opt-in. The production model registry was not changed or upgraded to APPROVED.

### 10.3 Legacy vector and migration policy

- No PostgreSQL or MongoDB schema migration was added for A10-04.
- No Chroma collection was deleted, renamed, or bulk re-embedded.
- Unknown legacy vectors remain stored and excluded from retrieval; only exact-content matches for built-in curated references may receive global metadata.
- Private-document retrieval remains disabled unless both PRIVATE_DOCUMENT_RAG_ENABLED and AGRISENSE_A10_04_TENANT_ISOLATION_VERIFIED are explicitly enabled.
- The source checkout's Chroma files were already modified before this task and were included in the pre-implementation checkpoint. AI pytest runs for this re-audit used disposable Docker containers with no source Chroma mount. No source Chroma file was changed by these verification runs.

### 10.4 Verification results (actual command outcomes)

- Backend build: PASS.
- Focused market/personalization/data-source Jest: 16 passed.
- Full backend Jest: 65 suites passed, 4 skipped; 248 tests passed, 15 skipped.
- Focused A10-04 Python tests (farmer documents, RAG security, service-token ingestion): 28 passed.
- Full AI Python suite: 106 passed, 25 skipped, 0 failed. It ran in a disposable Linux/AMD64 test image with the repository Git metadata and read-only PlantVillage test assets mounted; no Docker volume or source Chroma database was mounted.
- AI model artifacts: model registry/artifact checksums verified. The shipped Compose configuration opts into the SHA-256-pinned CANDIDATE disease checkpoint for screening; the checkpoint is not marked production-approved and its predictions require expert verification. No model status was changed.
- Release-container runtime checks: AI service health healthy; frontend and API health returned HTTP 200.

### 10.5 Remaining operational risks and manual verification

- Conversation memory is process-local and owner-scoped, not a distributed durable conversation store. Multi-replica deployments should use a shared store with equivalent ownership checks before scaling the AI service.
- The AI service identity headers are trusted only behind the internal network and the shared AI_SERVICE_AUTH_TOKEN. Do not publish the AI service port or expose the service token to clients.
- Candidate disease-model use is for screening only; it is not represented as an APPROVED clinical/agronomic diagnosis.
- The initial December 8 source-store incident is preserved in the historical report; the modified local Chroma files were not replaced or reset.

To verify the principal boundaries manually, authenticate as each farmer separately, issue the same farm-task/chat question, and confirm the returned context contains only that farmer's profile/crop/task data. For private-vector testing, use disposable Chroma fixtures with two distinct owner IDs; verify each farmer sees only their own private document plus explicitly global references, and verify an unknown-scope vector is absent.

## 11. Current final status

**COMPLETE for A10-04 tenant isolation and its full verification criteria.** Full-suite failures from the first packaged-image run were traced to missing repository/test-only context and stale assertions; with the complete source test context, all AI tests pass without weakening tenant-isolation assertions. The December 8 partial status above is retained as historical context.