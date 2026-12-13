# A10-04 — RAG Tenant Isolation and Cross-Farmer Data Leakage Report

**Status: PARTIALLY COMPLETE**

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
