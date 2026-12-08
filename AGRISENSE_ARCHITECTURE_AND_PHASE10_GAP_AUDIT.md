# AgriSense Architecture Gap Audit and Phase 10 Remediation Assessment

**Repository audited:** branch main, commit 8c0e0dc9 (docs(phase10): record verification commit hash).  
**Working-tree status at audit start:** clean; no tracked or untracked changes reported by git status.  
**GitHub comparison:** local main is 8 commits ahead of origin/main at c8b9dbd (crop advisory updated, 2026-12-04). The local main tree is the audit baseline.  
**Audit mode:** read-only source and artifact inspection. No source/configuration/data/model changes, dependency installs, tests, service starts, database migrations, or provider requests were performed for this audit. Previously recorded Phase 10 execution is identified separately below.

## 1. Executive summary

AgriSense has the intended major building blocks: a React/TypeScript client, a NestJS application API, a FastAPI AI service, PostgreSQL/PostGIS entities and migrations, MongoDB schemas, ChromaDB-backed retrieval code, disease inference, crop recommendation, weather/market providers, and a persistent calendar. The frontend calls actual NestJS endpoints for its major workflows. This is a real multi-service codebase, but source presence and unit tests do not establish a working end-to-end deployment.

The highest-priority gap is the Adaptive Crop Calendar. Farmer-entered crop-condition observations can trigger a Gemini calendar regeneration, and a weather-based suggestion path can be previewed and explicitly applied. Disease results and soil lab/provider updates do not trigger the calendar. Weather updates do not trigger recalculation automatically. Crop-stage observations are free-form farmer inputs rather than an authoritative stage-transition event. The condition-triggered refresh deletes pending future calendar rows before saving replacements, without a transaction or retained revision record. That makes the current calendar only partially adaptive and creates a data-loss risk if replacement persistence fails.

The document/RAG code supports text ingestion, chunking, ChromaDB indexing, citations, and farmer-private metadata filtering. It does not provide an active farmer file-upload-to-RAG workflow: no frontend document-upload feature or Nest file endpoint was found; the active FastAPI ingest route accepts JSON text. A parser helper can read TXT, Markdown, CSV, JSON, PDF text, and DOCX, but scanned-PDF OCR is absent and the helper is not connected to an upload route. The existing IPFS/Pinata JavaScript files are legacy code not wired into the active Nest application; the active StorageModule registers local disk storage only.

The prior Phase 10 verification remains the runtime evidence boundary. It recorded a passing frontend build and mocked browser checks, 176 passing backend tests, and an AI suite with 65 passed, 1 failed, and 25 skipped. The full-suite tenant-isolation test failure remains unresolved; the same test passed alone and in the Phase 8 module. Databases and service orchestration were unavailable, no migrations were applied, and provider calls were not performed. No end-to-end or production-readiness claim is supported.

The current workspace has some ignored generated artifacts that are absent from a clean clone. The two crop-intelligence Parquet outputs exist locally under the ignored datasets tree, and a local ignored market registry exists. The market API’s current readiness gate also rejects every one of the 62 registry entries because none contains the required baseline-evidence fields. These local files do not solve clean-clone reproducibility.

## 2. Repository baseline and commit details

- Audited branch and commit: main at 8c0e0dc9.
- Recent local history: Phase 9 frontend integration at d6720b9a; Phase 10 implementation/verification at 1dbde596; followed by the documentation hash record at 8c0e0dc9.
- origin/main is c8b9dbd, eight commits behind local main.
- git status was clean at the beginning of the audit. Ignored artifacts are not represented by a clean git status; the current workspace contains ignored generated crop Parquet files and a Stage 5 forecast registry.
- The Phase 10 report at docs/PHASE_10_END_TO_END_VERIFICATION.md is a historical execution record. This audit checked the current local source and artifact inventory as well; ignored workspace artifacts were distinguished from tracked/reproducible repository content.
- No tests were rerun in this audit. Runtime and test statements below are drawn from the Phase 10 report unless explicitly described as static inspection or local file-existence inspection.

## 3. Original three-layer architecture audit

| Layer / major feature | Status | Evidence and current gap |
|---|---|---|
| Presentation: React and TypeScript routes, dashboard, farm, calendar, disease, recommendations, weather, market, AI chat, notifications | IMPLEMENTED BUT NOT INTEGRATION-VERIFIED | frontend/src/App.tsx routes these pages. Feature services call Nest endpoints. Phase 10’s browser checks used mocked APIs, so production API wiring and data behavior remain unverified. |
| Presentation: farmer document/image uploads | PARTIALLY IMPLEMENTED | Disease image selection/camera and base64 classification exist. No farmer document upload UI or active document-processing route was found. |
| Application: NestJS API, auth, ownership, orchestration and persistence | IMPLEMENTED BUT NOT INTEGRATION-VERIFIED | backend/src/app.module.ts composes application modules and PostgreSQL/MongoDB connections. Phase 10 backend unit tests passed, but no live database-backed workflow was run. |
| Application: FastAPI AI service and Nest-to-AI calls | IMPLEMENTED BUT NOT INTEGRATION-VERIFIED | backend/src/ai/ai-ml-service.client.ts calls FastAPI endpoints with a service token. Phase 10 did not start the full stack or verify live cross-service calls. |
| Application: AI orchestration and farmer context | PARTIALLY IMPLEMENTED | backend/src/ai/application-chat.service.ts retrieves farmer context and RAG results and calls Gemini, with local RAG fallback. The local fallback does not receive the assembled profile/weather/market/calendar context passed to the Gemini call. |
| Application: adaptive crop calendar | PARTIALLY IMPLEMENTED | A condition refresh and manual weather-based preview/apply path exist, but disease, soil, and provider events do not automatically trigger the same calendar update workflow; revisions and transactional safety are absent. |
| Data: PostgreSQL and PostGIS | BLOCKED BY ENVIRONMENT | Entities and SQL migrations exist; TypeORM uses synchronize:false. Phase 10 had no PostgreSQL/PostGIS service and applied no migrations. |
| Data: MongoDB | BLOCKED BY ENVIRONMENT | Weather, market, crop-condition and other schemas exist. Phase 10 had no MongoDB server for live collection/index or persistence checks. |
| Data: ChromaDB | IMPLEMENTED BUT NOT INTEGRATION-VERIFIED | PersistentClient, collections, tenant metadata filtering, tests and a tracked small fixture exist. Full AI tests still have the recorded order-sensitive isolation failure; clean-clone model/persistence behavior is unverified. |
| Data: IPFS/Pinata document storage | NOT IMPLEMENTED | The active StorageModule registers LocalStorageProvider. Legacy IPFS/Pinata services and old Express file routes are not imported by the active Nest bootstrap. |
| Data: datasets and model artifacts | PARTIALLY IMPLEMENTED | Pipeline scripts, manifests and models exist. Current crop Parquet files and the Stage 5 registry are ignored local artifacts; the clean clone tested in Phase 10 lacked required crop Parquet files. |

The main service boundary is clear in code: the browser calls NestJS, and NestJS calls the AI service. PostgreSQL is configured as the structured application store, MongoDB holds weather/market and other documents, and ChromaDB serves RAG. These responsibilities are not yet proven together in one reproducible deployment.

## 4. Document intelligence and RAG pipeline audit

### Workflow coverage

| Stage | Status | Evidence and gap |
|---|---|---|
| Farmer upload and validation | NOT IMPLEMENTED | No frontend document-upload service or active NestJS file-upload controller was found. backend/src/controllers/file.controller.js, backend/src/routes/file.routes.js and backend/src/middleware/upload.middleware.js are not imported by backend/src/main.ts or AppModule. The active AI gateway’s rag/ingest endpoint accepts JSON title/content and is admin-only. |
| Document type detection | PARTIALLY IMPLEMENTED | ai-service/src/rag/ingestion_pipeline.py has extension-based loading, not a classifier that validates the true file content/type. The active API does not accept files. |
| Text extraction | PARTIALLY IMPLEMENTED | The helper reads TXT/Markdown, CSV, JSON, text-bearing PDF via pypdf, and DOCX paragraphs. PDF extraction falls back to printable byte strings if pypdf is unavailable. The helper is not called by the active /api/rag/ingest endpoint. |
| OCR | NOT IMPLEMENTED | No OCR engine or OCR service was found. Image-only/scanned PDF pages will not produce reliable extracted text. |
| Cleaning and chunking | PARTIALLY IMPLEMENTED | ingest_text_document strips outer whitespace, computes a SHA-256 content hash and delegates chunking. chunk_text groups paragraph words into roughly 600-word chunks with overlap. There is no upload-time OCR cleanup or document-layout-aware segmentation. |
| Embeddings | IMPLEMENTED BUT NOT INTEGRATION-VERIFIED | ai-service/src/rag/bge_m3_embeddings.py can use a neural sentence-transformers model or deterministic multilingual fallback. The fallback identifies itself as non-neural in its provenance. A clean clone is not guaranteed to have the model weights. |
| ChromaDB storage | IMPLEMENTED BUT NOT INTEGRATION-VERIFIED | ai-service/src/rag/bge_m3_kb.py uses a PersistentClient and selects a BGE collection or a deterministic-fallback collection. It migrates legacy collections and stores title, publisher, URL, crop, category, language, timestamps, access scope, owner and content hash metadata. Persistence across restarts/OS and the committed fixture’s compatibility with unpinned ChromaDB remain unverified. |
| Farmer-private access | PARTIALLY IMPLEMENTED | FastAPI ingestion and retrieval support farmer_private scope and owner_id, and query_knowledge filters private results by caller identity. The Nest ingestion endpoint is admin-only and does not expose the private-document scope/owner fields, so the farmer document path is not integrated. A full-suite tenant retrieval test is still failing. |
| Retrieval and context construction | IMPLEMENTED BUT NOT INTEGRATION-VERIFIED | backend/src/ai/application-chat.service.ts calls searchRag with user ID/role, filters results below 0.54 relevance, and builds knowledge context and citation metadata. The caller-to-Chroma path was not verified against a running AI service. |
| Gemini/fallback reasoning | PARTIALLY IMPLEMENTED | Gemini receives the constructed farmer and retrieved context. On Gemini failure the service calls local RAG again, but does not pass the previously assembled weather, calendar, market and profile context into that local service. Gemini and Ollama were not live-tested. |
| Grounding, citations, provenance | IMPLEMENTED BUT NOT INTEGRATION-VERIFIED | RAG responses preserve title/publisher/source URL and IDs; the code includes abstention and untrusted-context handling. Phase 8 security tests passed independently, but live grounding quality and end-to-end citation fidelity were not tested. |
| Structured result consumption | PARTIALLY IMPLEMENTED | The text chatbot returns cited text. There is no connected document-to-structured soil/profile/scheme result pipeline that persists extracted fields or emits calendar/recommendation events. |

Relevant references:
- FastAPI JSON-only ingestion schema and route: ai-service/api/routes/rag.py lines 147–157 and 305–339.
- Active Nest admin route: backend/src/ai/ai.controller.ts lines 122–129; its body includes text metadata, not an uploaded file.
- Parser/chunker/ingestion helper: ai-service/src/rag/ingestion_pipeline.py lines 87–128 and 131–211.
- Chroma tenant query and post-filter: ai-service/src/rag/bge_m3_kb.py lines 787–900.
- Farmer context, retrieval threshold, Gemini call and fallback: backend/src/ai/application-chat.service.ts lines 137–239 and 240–290.
- UI chat client calls /ai/rag/chat: frontend/src/features/ai/services/ai-gateway.service.ts lines 64–131.
- Older RAG and active BGE-RAG both appear in FastAPI startup checks. Configuration names in ai-service/configs/settings.py differ from the active BGE collection names, so the active collection configuration should be made explicit in the deployment contract.

## 5. Adaptive Crop Calendar audit

**Feature status: PARTIALLY IMPLEMENTED.** Calendar events are persisted in PostgreSQL and the frontend reads and updates them. The current adaptation is limited to two paths: Gemini regeneration after a farmer condition observation, and manually applied weather-based suggestions. It is not yet a full event-driven calendar.

### Event-source matrix

| Expected source | Current code path | Automatic calendar action? | Finding |
|---|---|---:|---|
| Disease image upload | frontend/src/features/disease/components/DiseasePage.tsx → /ai/disease/detect → FastAPI disease predictor | No | Prediction is returned to the browser. It is not saved as a disease event, sent to the crop cycle, or connected to calendar recalculation. |
| Disease diagnosis result | backend/src/ai/ai.controller.ts and ai-ml-service.client.ts | No | No persisted diagnosis entity or event publisher is called by the inference path. |
| Soil profile / SoilGrids | backend/src/soil-intelligence/soil-intelligence.service.ts and soilgrids.client.ts | No | Profile retrieval and lab-test entry are available, but no calendar event or recalculation call was found. |
| Weather change / alert | backend/src/weather and farmer-crops/crop-cycle-agronomy.service.ts | No automatic trigger | Agronomy assessment reads stored weather history and forecast. A farmer must load the assessment and choose to apply suggestions. |
| Crop-stage observation | POST /farmer-crops/:id/conditions | Yes, through manual observation submission | The observation can include a free-form growthStage and causes a Gemini refresh. There is no separate verified lifecycle transition event. |
| Farmer-entered activity / irrigation observation | POST /farmer-crops/:id/conditions | Partially | It saves a field-condition document and adds a review event. Irrigation status is text in context; there is no dedicated irrigation activity completion/event path feeding the weather engine. |
| Market/harvest information | Harvest/market modules | No | No event-to-calendar trigger was found. |

### Existing behavior and safety gaps

1. Initial crop creation attempts Gemini-generated activities. It falls back to crop templates if AI generation fails or AI assistance is disabled. The separate calendar generate endpoint also inserts static template events.
2. The weather agronomy assessment computes observed phenology from stored weather and returns FAO-56 Hargreaves-Samani irrigation screening plus weather-based suggestions. It is a preview. POST /farmer-crops/:id/calendar/adaptive recomputes and appends suggestions after a user action.
3. The adaptive engine proposes a drainage check at forecast rainfall of at least 10 mm and a root-zone moisture check for a defined irrigation action. It deduplicates by date and task-name pattern against existing non-cancelled events. No unique database key prevents concurrent duplicate weather suggestions.
4. Farmer condition submission saves MongoDB observation data, attempts a linked review event, then calls Gemini to regenerate the calendar. The prompt includes crop/parcel/condition context and completed task names. JSON parsing and field/date/uniqueness limits exist in farmer-crops.service.ts around lines 220–266, but there is no deterministic agricultural rule engine validating all AI task consequences, dependencies, local sowing constraints, or agronomic safety.
5. On successful condition refresh, farmer-crops.service.ts lines 287–314 deletes all future, not-completed calendar events with sourceConditionId null, then inserts generated AI events. This can erase prior pending weather/template tasks. Delete and replacement saves are not enclosed in one database transaction. If insertion fails after deletion, the future schedule is lost.
6. Completed tasks are queried and excluded from replacement; this is a useful safeguard. However, there is no calendar revision table/event log or “why changed” record beyond an individual condition-linked review task and the generated_by flags. rescheduledFrom stores a previous date on the same event; it is not a full historical revision.
7. Farmer crop ownership checks exist. Calendar complete/reschedule/cancel endpoints preserve completed/cancelled restrictions, and the frontend can show the persisted event list. Rollback/correction of a generated calendar revision is not available.
8. Calendar changes do not enqueue an immediate farmer notification. The dispatcher can include upcoming/overdue events in a daily digest, but the daily digest job is not an event-specific change notification.

Relevant references:
- Crop agronomy and preview-only behavior: backend/src/farmer-crops/crop-cycle-agronomy.service.ts lines 32–124.
- Manual apply appends suggestions: same file lines 127–155.
- Small deterministic suggestion rules: backend/src/farmer-crops/engines/adaptive-calendar.engine.ts lines 13–62.
- Condition-triggered generation and delete-before-save behavior: backend/src/farmer-crops/farmer-crops.service.ts lines 287–314 and 348–397.
- API routes: backend/src/farmer-crops/farmer-crops.controller.ts lines 54–98.
- Persisted fields: backend/src/calendar/calendar-event.entity.ts lines 12–60; SQL condition-source unique index is in backend/src/database/init_schema.sql around lines 121–154.
- Frontend manual apply and refresh controls: frontend/src/features/farm/services/FarmService.ts lines 154–201 and frontend/src/features/farm/components/CropCycleManager.tsx lines 187–200 and 248–329.
- Event operations: backend/src/calendar/calendar.controller.ts lines 17–87 and calendar.service.ts lines 244–280.

## 6. Disease detection integration audit

**Status: IMPLEMENTED BUT NOT INTEGRATION-VERIFIED.**

The source-level path is connected: DiseasePage validates JPEG/PNG/WebP and a 10 MB input, compresses to a base64 JPEG, and calls diseaseService. The frontend calls authenticated Nest POST /ai/disease/detect. Nest checks AI consent and forwards through AiMlServiceClient to FastAPI /disease/predict/base64. The route decodes and size-checks the payload and returns structured predictions.

The active predictor loads a pinned EfficientNet-B4 H5 checkpoint, checks SHA-256, expects 380×380 RGB inputs, uses 38 PlantVillage classes, returns top predictions and confidence advisories, and can create Grad-CAM. It explicitly states the softmax scores are not calibrated field accuracy and the model is restricted to its training classes. The Phase 10 report recorded a checkpoint checksum match and passing model tests, but not an actual UI-to-live-service scan, inference latency, or uncertainty measurement.

Disease scan results and the last five scan-history items are held in React state only. No persisted diagnosis, image storage, history endpoint, calendar event, or notification is wired to the disease result. Therefore the classifier is not yet an event source for the calendar.

References:
- UI request and session-only history: frontend/src/features/disease/components/DiseasePage.tsx lines 188–224 and 596–610.
- Nest endpoint: backend/src/ai/ai.controller.ts lines 83–89.
- Backend client URL and token forwarding: backend/src/ai/ai-ml-service.client.ts lines 78–97 and 186–220.
- FastAPI base64 endpoint: ai-service/api/routes/disease.py lines 25–34 and 84–116.
- Checkpoint loading, preprocessing and uncertainty: ai-service/src/disease_detection/inference/predict.py lines 24–80 and 153–250.
- Frontend service contract: frontend/src/features/disease/services/disease.service.ts lines 1–43.

## 7. Crop recommendation and soil intelligence audit

### NestJS rules-first crop recommendations

**Status: IMPLEMENTED BUT NOT INTEGRATION-VERIFIED.** The active frontend recommendation service calls Nest /crop-recommendations/analyze and can retrieve history, a saved run, and submit feedback. The backend orchestrator is explicitly rules-first: it combines owned parcel information, soil evidence, crop agronomic profiles, seasonal climate evidence and documented constraints; missing essential inputs cause abstention. Scores are deterministic agronomic suitability scores, not calibrated ML probabilities. Recommendation snapshots and feedback entities are present. Unit coverage includes missing coordinates, soil, irrigation and season, plus ownership checks. Phase 10 did not run this against live PostgreSQL, SoilGrids or a browser connected to the backend.

References: frontend/src/features/recommendations/services/recommendation.service.ts lines 25–79; backend/src/crop-recommendations/crop-recommendations.controller.ts lines 20–58; backend/src/crop-recommendations/crop-recommendation.orchestrator.ts lines 93–155, 330–350 and 660–730; backend/src/crop-recommendations/phase4-recommendation.spec.ts around lines 461–604.

### Soil profile, lab measurements and suitability

**Status: IMPLEMENTED BUT NOT INTEGRATION-VERIFIED.** The Nest soil API has parcel profile, lab-test and suitability paths. The soil engine records source/reliability/freshness, supports lab overrides, and has SoilGrids client and suitability unit tests. SoilGrids uses bounded requests, throttling and caching in source. Phase 10 did not make a live SoilGrids request or verify real parcel geometry, source freshness, lab precedence or Mongo/PostgreSQL persistence.

References: backend/src/soil-intelligence/soil-intelligence.controller.ts lines 106–145; backend/src/soil-intelligence/soil-intelligence.service.ts; backend/src/soil-intelligence/soilgrids.client.ts lines 37–220; frontend/src/features/weather/services/WeatherService.ts lines 210–218.

### Separate Python crop-intelligence model

**Status: IMPLEMENTED BUT NOT INTEGRATION-VERIFIED.** FastAPI exposes /crop-intelligence/health, /evaluation and /recommend. The ranking engine checks metadata/schema, recommendation/yield/fertilizer/irrigation model files and two Parquet outputs before serving. In the audited workspace, both required Parquet files exist under ai-service/AgriSense_Crop_Intelligence/datasets/processed; the project-wide ignore rule excludes datasets, so these generated files are not reproducible from the tracked clone. Phase 10’s disposable clean clone lacked them, and its recorded health/recommend path returned missing-artifact status/503.

The feature pipeline writes those expected names under datasets/processed, and the ranking engine points at that same path. The remaining gap is provenance and clean-clone reproducibility: source datasets are downloaded from external/Drive sources, large inputs/outputs are ignored, and CI has no deterministic acquisition/verification step. This Python ranking service is a separate path from the active Nest recommendation frontend, which calls Nest /crop-recommendations/analyze. No Nest adapter to /crop-intelligence/recommend was found.

References: ai-service/api/routes/crop_intelligence.py lines 18–75; ai-service/src/crop_intelligence/ranking_engine.py lines 21–70; ai-service/AgriSense_Crop_Intelligence/feature_pipeline.py lines 11–25 and 130–199; ai-service/AgriSense_Crop_Intelligence/download_datasets.py lines 1–120; frontend/src/features/recommendations/services/recommendation.service.ts lines 25–79.

## 8. Weather and market intelligence audit

### Weather

**Status: IMPLEMENTED BUT NOT INTEGRATION-VERIFIED.** The frontend calls Nest current, forecast, history and regional weather endpoints. Backend WeatherService, OpenWeatherClient, mapper/collector, Mongo history/forecast schemas and a regional ingestion scheduler exist. The shared HTTP client provides request timeouts, bounded retries and sanitized provider errors; OpenWeather has a short provider timeout. Phase 10 reported provider configuration/code only and no live OpenWeather request. No data freshness, rate-limit response, provider outage, or persisted history behavior was checked against live services.

Weather history informs crop phenology and the forecast informs an optional adaptive-calendar preview. Neither newly ingested observations nor alerts automatically recalculate the calendar. The crop recommendation engine’s longer climate normals are separate from short-term weather; missing verified normals are reported and not silently replaced with a five-day forecast.

References: frontend/src/features/weather/services/WeatherService.ts lines 159–218; backend/src/weather/weather.controller.ts lines 26–165; backend/src/integrations/common/base-http.client.ts lines 64–100; backend/src/integrations/weather/openweather.client.ts lines 27–90; backend/src/farmer-crops/crop-cycle-agronomy.service.ts lines 43–119; backend/src/weather/climate-normals.service.ts lines 60–80.

### Market records and forecasts

Market record collection, normalization and provenance handling are implemented in NestJS. The official data.gov.in/AGMARKNET source marks records official/verified; the secondary Mandi API is marked unverified; a development mock source exists and is explicitly marked development_mock. Cache and provenance fields are present. No live official source was verified.

**Market data/UI status: IMPLEMENTED BUT NOT INTEGRATION-VERIFIED.** The React service calls /market/prices, /trends, /arrivals and forecast endpoints. Mongo schemas are inconsistent with the earlier canonical naming: prices include market_prices and market_prices_v2, while arrivals/trends use market_arrivals and market_trends; no corresponding market_arrivals_v2 or market_trends_v2 schema was found.

**Forecast-model status: PARTIALLY IMPLEMENTED.** The forecast route rejects incomplete/unverified market histories and its loader requires a VALIDATED LightGBM exact-calendar-day model with complete baseline evidence and a present artifact. The audited workspace has an ignored Stage 5 registry with 62 entries, but static inspection found zero entries satisfying the loader’s required baseline-evidence fields and performance comparisons. Thus the API has a fail-closed eligibility gate, but no registry candidate qualifies for live forecast serving. The prior Phase 10 report also states no baseline-qualified model and that tomato performance was worse than the naive baseline. Historical report files claiming revalidation are not substitutes for the serving gate’s required evidence fields.

References: frontend/src/features/market/services/MarketService.ts; backend/src/collectors/market/data-gov-agmarknet.data-source.ts lines 61–155 and 271–327; backend/src/collectors/market/mandi-api.data-source.ts lines 46–108; backend/src/mongodb/market/market-price.schema.ts line 12; market-arrival.schema.ts line 10; market-trend.schema.ts line 10; ai-service/api/routes/market.py lines 27–130 and 160 onward; ai-service/.gitignore line 41.

## 9. Backend, database and storage audit

- NestJS modules use TypeORM PostgreSQL and Mongoose. TypeORM synchronize is false in backend/src/app.module.ts around lines 86–130. This is appropriate for a frozen schema but makes a reproducible migration process essential.
- Land parcels have PostGIS geometry columns and migrations add geometry validation and GiST indexes. PostgreSQL/PostGIS was not available during Phase 10; no migration or geospatial query was run.
- There are 26 SQL migrations. Prefixes 06, 07 and 09 are duplicated. README gives a one-time fresh-disposable-database PowerShell/psql ordering, but package scripts have no migration runner/ledger and SQL files are not made safely repeatable by that command.
- Mongo schemas define weather_history, weather_forecast, market_raw, market_prices_v2, market_arrivals, market_trends and related collections. TypeORM config has autoIndex enabled for Mongo, but the collections and indexes were not runtime-verified.
- AI service ChromaDB uses a persistent local directory. A small Chroma fixture is tracked, but the local runtime also seeds or migrates collections. No backup, restore, restart, multi-process or supported-version persistence test was recorded.
- backend/src/storage/common/storage.module.ts registers LocalStorageProvider and DataLakeService. Storage constants/types mention IPFS/S3 options, but there is no active IPFS provider registration. Legacy IPFS/Pinata JS services are not reachable through the Nest bootstrap. LocalStorageProvider is not the configured document-intelligence ingestion workflow.
- The active storage subsystem and the older Express file/IPFS subsystem are separate code paths. They should not be described as one working upload-and-IPFS feature.

References: backend/src/app.module.ts lines 85–155; backend/src/land-parcels/land-parcel.entity.ts lines 35–45; backend/database/migrations/01_extensions.sql, 12_gis_farm_parcels.sql and 19_administrative_boundaries.sql; backend/database/migrations (26 files); backend/package.json scripts; README.md lines 15–37; backend/src/storage/common/storage.module.ts lines 1–46; backend/src/storage/local/local-storage.provider.ts lines 1–130.

## 10. Frontend integration audit

**Status: IMPLEMENTED BUT NOT INTEGRATION-VERIFIED.** React/TypeScript page routes exist for dashboard, farm, calendar, recommendations, disease, weather, market, AI and notifications. Services use the shared Axios client and real Nest API paths for calendar, disease, soil/weather, market and recommendation operations. Calendar supports listing and task completion/rescheduling/cancellation; Farm includes condition entry and explicit adaptive-calendar actions. There is no document-upload UI and no persistent disease scan history.

Phase 10 reported frontend component tests, build and browser walkthrough success, but the browser walkthrough stubbed backend API responses. Those results verify rendering and UI flows against mocks; they do not verify auth, backend payload compatibility, real persistence, provider data, notifications or cross-service calls.

Performance observations from Phase 10: main JS 1,674.86 kB (477.06 kB gzip), CSS 103.13 kB (20.64 kB gzip); Vite warned that a JS chunk exceeded 500 kB and Browserslist data was outdated. No runtime performance measurements were taken.

References: frontend/src/App.tsx lines 18–64; frontend/src/lib/axios.ts; frontend feature services listed in sections 5–8; docs/PHASE_10_END_TO_END_VERIFICATION.md lines 33–49.

## 11. AI model and orchestration audit

- The Nest application’s chat path is ApplicationChatService. It classifies intent, retrieves farmer/crop/parcel context when consent permits, retrieves Chroma knowledge with user identity, retains citation metadata, and sends a grounded prompt to Gemini.
- On Gemini error, it calls the AI service’s local RAG route. That fallback reruns retrieval and returns its own citations, but it omits the richer application context already assembled for the Gemini call. Keep the behavior conservative and explicitly identify this context loss in fallback responses or pass validated context through the fallback contract.
- The FastAPI RAG route uses MultilingualAgriculturalChain and LocalRAGInferenceEngine, which selects optional Ollama or a deterministic offline synthesizer. The separate legacy provider.py has Gemini/OpenAI provider classes but is not the active /api/rag/chat call. In the Nest chatbot, Gemini is the primary provider; Ollama/offline RAG is fallback.
- The active chat path is consent-gated through the Nest controller and authentication guard. The FastAPI middleware requires X-AgriSense-Service-Token on operational endpoints; health/model/language probes are public. RAG identity and role headers are asserted by the trusted Nest service.
- The offline synthesizer and retrieval safety have unit tests, but the AI full-suite failure remains. Provider outage handling, Gemini/Ollama calls, embedding model availability and service restart behavior were not live tested.
- The disease EfficientNet checkpoint and Python crop models are distinct from the RAG model. Market forecasting has its own separate model registry. The presence of multiple model families does not imply one integrated AI pipeline.

References: backend/src/ai/application-chat.service.ts lines 46–62, 137–239 and 240–290; backend/src/ai/ai.controller.ts lines 49–150; backend/src/ai/ai-ml-service.client.ts lines 78–97 and 250–425; ai-service/main.py lines 101–177; ai-service/api/routes/rag.py lines 161–215, 279–339; ai-service/src/langchain_agents/multilingual_chain.py lines 300–390; ai-service/src/llm/ollama_provider.py lines 170–240.

## 12. Phase 10 limitation reassessment

The current source is based on the Phase 10 implementation commit; HEAD after it is a documentation commit. Test and environment findings below remain the latest recorded execution evidence. This audit did not rerun tests or service probes.

| Phase 10 finding | Current assessment and status | Evidence / exact next action |
|---|---|---|
| A. AI suite: 65 pass, 1 fail, 25 skipped; full-suite two-farmer test fails but passes alone and in security module | PARTIALLY IMPLEMENTED | docs/PHASE_10_END_TO_END_VERIFICATION.md lines 47–49. The test fixture creates a temporary Chroma directory and patches route singletons, but the full-suite order failure’s root cause is not established. Preserve the regression test, isolate collection/test state and shared FastAPI module state, then run the complete suite until it is green. |
| A. 24 pipeline validation skips plus one pre-existing skip | PARTIALLY IMPLEMENTED | The tests explicitly skip when generated reports/artifacts are absent in the clean clone. Generate verified artifacts through a documented pipeline or keep those checks in a separate artifact job that supplies the exact outputs; do not convert skips to passes without inputs. |
| B. Missing crop outputs in clean clone | PARTIALLY IMPLEMENTED | In this audited workspace both files exist under ai-service/AgriSense_Crop_Intelligence/datasets/processed, but .gitignore excludes datasets. The Phase 10 clean clone did not have them. Provide pinned acquisition manifests/checksums and a repeatable generate/validate pipeline or publish them via a versioned artifact release; ensure CI can fetch the same artifacts. |
| C. 26 migrations, duplicate 06/07/09, no runner/ledger, no execution | BLOCKED BY ENVIRONMENT | Migration inventory still has 26 SQL files and duplicate prefixes; TypeORM synchronize is false. No PostgreSQL/PostGIS service was available in Phase 10. Add ordered migration identifiers/checksums and a ledger/runner, then validate all SQL on a disposable PostGIS database and preserve a failed-run recovery procedure. |
| C. Mongo unavailable | BLOCKED BY ENVIRONMENT | Schemas exist but no MongoDB server was available. Provide an ephemeral integration fixture and verify connection, collection/index creation, persistence and restart behavior. |
| D. No Dockerfile/Compose or full service stack | NOT IMPLEMENTED | README still says no tracked Dockerfile/Compose; no files were found. Add minimum reproducible orchestration for React, Nest, FastAPI, Postgres/PostGIS and Mongo, with optional Chroma persistence and documented optional Ollama. Add readiness/dependency health checks and non-secret env templates. |
| E. OpenWeather | BLOCKED BY ENVIRONMENT | Client, mapper, timeout/retry and cache code exist; no live authentication/request or freshness check. Probe with a disposable key, assert units/coordinates/timezone/source/freshness and failure behavior, without logging the key. |
| E. data.gov.in/AGMARKNET | BLOCKED BY ENVIRONMENT | Official source and provenance code exist; no live fetch verified. Verify API key/resource/query parsing, pagination, source URL, timestamps, rate limits and whether rows satisfy the serving contract. |
| E. Secondary market source | BLOCKED BY ENVIRONMENT | Mandi API source/cache code exists and marks results secondary/unverified. Probe response shape and outage behavior; do not promote its rows to official verification. |
| E. SoilGrids | BLOCKED BY ENVIRONMENT | Client/cache/throttle code exists; no live response. Verify units, depths, coordinate, freshness, rate limit and lab override precedence with a known parcel. |
| E. Gemini | BLOCKED BY ENVIRONMENT | Code/config exists; no live model request. Verify model names, authorization, bounded timeout, quota handling, JSON validation and fallback under a controlled account. |
| E. Google OAuth | BLOCKED BY ENVIRONMENT | Strategy and callback config exist; no live OAuth/callback/link flow. Run consent, state/ticket expiry, account-link collision and error-path verification with a test OAuth client. |
| E. Ollama | BLOCKED BY ENVIRONMENT | Optional provider code exists; Phase 10 found port 11434 unavailable. Verify configured model availability, timeout, fallback metadata and memory/startup profile on the target runtime. |
| E/J. WhatsApp and Twilio | BLOCKED BY ENVIRONMENT | Consent and provider send code exist; no credentials or real delivery. Use test credentials/numbers to verify WhatsApp-first, separately consented SMS fallback, provider response parsing, retry and duplicate prevention. |
| F. Disease model and end-to-end upload | IMPLEMENTED BUT NOT INTEGRATION-VERIFIED | Checkpoint path/hash and inference contract exist. Phase 10 recorded model tests but no live frontend-to-model run, latency or uncertainty measurement. Run a controlled image matrix through UI → Nest → FastAPI and verify output, size/type limits, history persistence decision, latency and safety text. |
| G. Crop recommendation and soil | PARTIALLY IMPLEMENTED | Active Nest rules-first recommendation and separate Python ranking path exist. Python artifacts are local/ignored; clean clone lacks Parquet outputs. SoilGrids is not live-tested. Reproduce the clean environment, generate from pinned inputs, verify health and endpoint outputs; separately run Nest recommendation with real parcel/soil/climate fixture. |
| H. Market collection naming/provenance | PARTIALLY IMPLEMENTED | Current schemas use market_prices_v2 alongside market_prices, but arrivals/trends remain market_arrivals/market_trends. Document one canonical contract and provide explicit migration/backfill compatibility before renaming any persisted collection. |
| H. Forecast registry and tomato baseline result | PARTIALLY IMPLEMENTED | Current serving loader requires baseline fields and comparative improvement. Static inspection of 62 local ignored registry entries found zero eligible candidates; prior report says tomato was worse than naive baseline. Re-evaluate on official held-out time periods; expose forecasts only when exact model, series, horizon and baseline evidence pass. |
| I. Chatbot/RAG isolation, grounding, model calls | PARTIALLY IMPLEMENTED | Isolated security module was 7/7; full suite still has the failing tenant retrieval test; no Gemini/Ollama/backend-to-AI live call. Resolve A’s isolation test, then verify two users end to end with private docs and citations through Nest and FastAPI. |
| J. Notifications | PARTIALLY IMPLEMENTED | Persistent job/attempt, consent, digest scheduling, WhatsApp-first and separately consented SMS fallback exist. No external delivery was attempted; calendar updates do not enqueue immediate event notifications. Verify provider delivery and connect supported event types to idempotent jobs. |
| K. CORS, rate limits, upload, payment and authorization | PARTIALLY IMPLEMENTED | Backend reflects origins with credentials; AI allows wildcard origins with credentials. Auth routes have a dedicated limiter, but no global limiter was found. AI operational calls require a service token and Nest enforces JWT/consent, but payment transitions and full upload/cross-service paths were not comprehensively exercised. Configure explicit origins and API-wide abuse controls, then test auth/ownership/payment/upload boundaries. |
| K. Python dependency lock and Chroma persistence | PARTIALLY IMPLEMENTED | ai-service/requirements.txt uses open-ended lower bounds, including chromadb>=0.4.22; no Python lockfile was found. Phase 10 installed ChromaDB 1.5.9 in its disposable clone. Pin/lock a supported set and verify persistent indexes, schema compatibility, backup, restore and restart on supported operating systems. |
| L. API/database/model performance, memory, retry and restart | BLOCKED BY ENVIRONMENT | Phase 10 recorded no runtime latency, query plan, startup/inference, memory, provider-retry or restart measurements. Define workload/thresholds and capture p50/p95/p99, DB explain/index evidence, cold/warm model latency, RSS and failure/recovery results in the composed stack. |
| CI and e2e coverage | PARTIALLY IMPLEMENTED | .github/workflows/ci.yml exists and was inspected locally, but was not run by GitHub; it does not provision DBs, apply migrations or perform live integrations. Add reproducible component/integration jobs after the migration and orchestration tasks, and keep secrets-backed smoke probes separate. |

## 13. Security and reliability audit

- Backend CORS in backend/src/main.ts uses origin:true and credentials:true. AI CORS in ai-service/main.py allows all origins with credentials. Replace these with explicit deployment origins and test browser preflight behavior.
- Authentication routes have a local AuthRateLimitGuard. No global API rate limiter was found in the inspected backend bootstrap. Add bounded limits for expensive inference, RAG, upload and provider-triggering endpoints.
- Nest JWT guards and farmer ownership checks are present on the principal routes. AI operational endpoints require a shared service-to-service token in FastAPI middleware; public health/model/language probes are an intentional exception. Verify identity headers cannot be spoofed around the trusted Nest boundary in deployment.
- User consent gates AI calls in the Nest AI controller. Data exposure and consent transitions were not exercised against a real DB.
- Image type/size checks exist in the disease path. The document upload path is absent, so extension validation, magic-byte checks, decompression limits, malware scanning, quarantine, retention and access-control behavior are not implemented as an end-user flow.
- Calendar condition refresh is non-transactional and deletes future pending rows before replacement, described in section 5. This is the most concrete application-data reliability risk found.
- Notification jobs have a unique idempotency key and attempt rows. Provider HTTP calls in the dispatcher do not use the shared bounded-timeout client; delivery/retry/restart behavior has not been exercised.
- LocalStorageProvider computes checksums and size limits. Storage path authorization and the lack of a configured durable/shared document store remain operational concerns for a multi-instance deployment.
- Payment transitions, database constraints, multi-service authorization, sensitive log handling and restore procedures were not comprehensively tested. This is a focused architecture/reliability review, not a complete penetration test.

## 14. Performance and operational readiness gaps

Phase 10 verified builds and component tests, not operational performance. Required measurements before production readiness:

1. API p50/p95/p99 and error rate for auth, calendar, disease, RAG, crop recommendation, weather and market routes under realistic concurrency.
2. PostgreSQL query plans, index use, lock behavior, migration duration and calendar-update transaction duration against representative data.
3. Mongo query/index behavior for weather history, market lookups and crop conditions.
4. AI cold-start/warm-start time, model download/load path, peak RSS, CPU/GPU behavior, disease inference with/without Grad-CAM, and RAG retrieval latency.
5. Chroma persistence correctness after process/container restart, backup/restore, multi-process and concurrent-reader/writer behavior.
6. Provider timeout/retry/circuit behavior and recovery for 429, 5xx, DNS, malformed response and credential expiry.
7. Notification dispatch throughput, duplicate delivery behavior, retry window, worker restart and consent revocation during a queued job.
8. Frontend route-level bundle splits, image payload size and mobile latency. Phase 10 measured a 1.67 MB main JS bundle and warned about a chunk above 500 kB.
9. Readiness/startup sequencing and graceful shutdown across the composed services.

No numerical target should be declared passed until measured on the intended deployment hardware and network.

## 15. Consolidated remediation backlog

| ID | Priority | Problem | Current status | Required implementation | Dependencies | Acceptance criteria |
|---|---|---|---|---|---|---|
| A10-01 | P0 | No safe reproducible DB foundation; 26 migrations have duplicate prefixes and no ledger | BLOCKED BY ENVIRONMENT | Add deterministic migration IDs/checksums and a ledger/runner; provision disposable PostGIS and Mongo for integration validation; audit ordering and recovery | DB engines; migration inventory | Empty disposable DB initializes in one documented command; second run is a no-op; failed migration is recorded/recoverable; all entities, FKs, PostGIS extensions/indexes and Mongo indexes are verified |
| A10-02 | P0 | Calendar is only partially event-driven; disease, soil, weather and market events do not reach one update workflow | PARTIALLY IMPLEMENTED | Extend the existing calendar workflow and event contract; connect relevant event sources; keep AI as candidate generation and validate all proposed changes with application rules | A10-01; persisted disease/soil/observation identifiers | Each supported event is scoped to owned farmer/crop cycle; deterministic validation gates writes; completed events remain unchanged; update reason/evidence is visible |
| A10-03 | P0 | Condition-triggered calendar refresh deletes future tasks before replacement and lacks revision/audit rollback | PARTIALLY IMPLEMENTED | Replace delete-first behavior with transactionally persisted revision/supersession or safe upsert; keep previous revisions/reasons; idempotently protect source events and concurrent requests | A10-01; A10-02 | Injected failure leaves old calendar intact; repeated/replayed event yields no duplicate; completed tasks are preserved; each changed/cancelled task has revision, reason and source |
| A10-04 | P0 | Full-suite two-farmer RAG isolation regression remains | PARTIALLY IMPLEMENTED | Isolate Chroma collection/route singleton state and identify order-dependent fixture interaction; retain tenant regression in full CI suite | AI test environment | Full AI suite passes repeatedly in randomized and normal order; farmer A private evidence never appears for farmer B across search/chat/stream/delete |
| A10-05 | P1 | Active farmer document upload, OCR and document-to-module consumption are absent | PARTIALLY IMPLEMENTED | Add the upload path through existing Nest storage abstractions; validate file signatures/size; quarantine; extract supported formats/OCR scanned pages; chunk/embed with provenance; persist document record; enforce owner scope; expose citation/result consumers | A10-04; storage/retention policy; OCR runtime | Supported format matrix passes; scanned PDF OCR confidence/abstention is visible; duplicate/retry/delete works; cross-farmer access denied; citations retain file/page/source IDs |
| A10-06 | P1 | Crop-intelligence outputs and external source inputs are ignored/unavailable in clean clones | PARTIALLY IMPLEMENTED | Pin and document source datasets/manifests/checksums; define artifact version/release; reproduce feature_pipeline outputs; validate schema and model metadata in CI without committing unnecessary large data | Dataset source access; artifact storage | Clean clone can fetch or build identical versioned outputs; checksums/schema match; health returns ready only when the exact release is present; recommendation endpoint has reproducible fixture test |
| A10-07 | P1 | Python requirements drift and Chroma persistence portability are unverified | PARTIALLY IMPLEMENTED | Add a lock or constraints file and supported Python/OS matrix; define Chroma backup/persistence lifecycle | A10-04; artifact/storage decision | Fresh install resolves pinned versions; tests pass; persisted knowledge survives restart/restore and is isolated from test collections |
| A10-08 | P1 | No full-service orchestration; databases and cross-service e2e were unavailable | NOT IMPLEMENTED | Add minimum service orchestration for frontend, Nest, FastAPI, PostGIS and Mongo; configure persistent Chroma volume and health dependencies; document optional Ollama | A10-01; non-secret environment templates | One disposable environment starts from documented command; readiness becomes healthy only after dependencies; one authenticated frontend workflow traverses real services |
| A10-09 | P1 | Forecast registry has no baseline-qualified candidate; tomato previously underperformed naive baseline | PARTIALLY IMPLEMENTED | Re-run evaluation on verified official held-out series; populate exact registry fields and artifact checksums only for qualified models; make UI/API show unavailable otherwise | Official data and stable artifact release | Every served series/horizon beats named baseline on MAE and RMSE with adequate sample size; registry artifact/metrics reproduce; unqualified cases return explicit unavailable reason |
| A10-10 | P1 | Disease path has not been exercised from browser through live inference or measured | IMPLEMENTED BUT NOT INTEGRATION-VERIFIED | Run a controlled end-to-end image matrix and decide/persist scan history; verify response schema, uncertainty wording, size limits and latency; connect confirmed/uncertain outcomes to calendar only through validated event handling | A10-08; disease model present | Live UI→Nest→FastAPI request passes for supported inputs; bad/oversized/OOD cases fail safely; latency distribution and uncertainty limits are recorded; no claim of field diagnosis |
| A10-11 | P1 | External providers remain unverified; errors, freshness and provenance can differ by provider | BLOCKED BY ENVIRONMENT | Run credentialed provider smoke tests for OpenWeather, data.gov.in/AGMARKNET, secondary market, SoilGrids, Gemini, Google OAuth, Ollama and WhatsApp/Twilio | Test credentials/accounts; A10-08 | Each provider has recorded request/response contract, timeout/rate-limit/fallback result, provenance/freshness and safe credential handling; failed providers never become verified data |
| A10-12 | P1 | Notification delivery is not verified and calendar changes lack immediate event notifications | PARTIALLY IMPLEMENTED | Verify WhatsApp-first and separately consented SMS fallback; add event-to-job generation only for approved event types; use bounded provider timeout and idempotency | A10-01; A10-08; A10-02 | Test channel consent matrix; duplicate event/job is suppressed; retry/restart and consent revocation behave correctly; delivery attempt and final state are visible |
| A10-13 | P1 | Market schema naming is mixed and official-source data has not been live verified | PARTIALLY IMPLEMENTED | Select a canonical arrivals/trends/prices contract; provide an explicit migration/backfill compatibility plan; exercise source and freshness labels in the UI | A10-01; A10-11 | One canonical collection contract is used or compatibility is documented; verified and mock/secondary records remain visibly distinct; no mock is presented as official |
| A10-14 | P1 | CI only covers component installs/builds/tests and is not remote-run; DB and service e2e are missing | PARTIALLY IMPLEMENTED | Run current workflow in GitHub and add disposable database, migration, service contract and e2e jobs; keep live-secret smoke checks separate | A10-01, A10-04, A10-08 | Required CI is green from a clean clone; integration jobs provision and tear down disposable resources; skipped artifact tests have declared artifact inputs |
| A10-15 | P2 | CORS, global rate limits, upload/payment authorization and sensitive-data protections need hardening | PARTIALLY IMPLEMENTED | Set explicit allowed origins, add global/route-specific limits, audit payment state transitions and logging, and test all trust boundaries | A10-08; identity/session contract | Automated security tests cover unauthorized, cross-owner, replay, oversized upload, payment transition and rate-limit cases; secrets and private content are absent from logs |
| A10-16 | P2 | No operational performance or recovery baseline | BLOCKED BY ENVIRONMENT | Define workload and SLO thresholds; capture API/DB/model/RAG/notification metrics, memory, retry and restart recovery | A10-08; representative test data | Repeatable benchmark report meets explicitly approved latency/error/memory targets; outage/restart exercises recover without duplicate or lost calendar/notification state |

## 16. Recommended implementation sequence

1. **First task: build the disposable database and migration validation foundation (A10-01).** It is the prerequisite for safe calendar persistence, audit history, notifications, auth and marketplace verification. Establish the exact migration order, duplicate-prefix handling, ledger/checksum behavior and a disposable PostGIS/Mongo test environment before making schema-dependent changes.
2. Resolve the full-suite RAG isolation regression (A10-04) and lock Python/Chroma dependencies (A10-07). Keep the test suite as a hard gate.
3. Make the existing calendar update path safe before adding more events: transactionally preserve old state, add revision/reason/source evidence and idempotency (A10-03).
4. Extend that same existing calendar workflow to disease results, soil/lab changes, weather alerts, crop-stage observations and approved harvest signals (A10-02). Add farmer-visible explanation and controlled confirmation for consequential actions.
5. Complete document upload/extraction and farmer-private RAG integration (A10-05), using the existing storage/RAG architecture rather than creating another calendar or retrieval subsystem.
6. Make datasets/artifacts reproducible and qualify market forecasts (A10-06, A10-09, A10-13). Keep outputs unavailable until provenance and baseline gates pass.
7. Add full service orchestration and CI integration jobs (A10-08, A10-14). Then exercise disease, soil, weather, market and notification workflows against real disposable dependencies.
8. Verify external providers one at a time with test credentials (A10-11, A10-12), then complete CORS/rate-limit/payment review and performance/recovery testing (A10-15, A10-16).

## 17. Acceptance criteria

The remediation should not be considered complete until all of these are true:

- A clean clone can start a documented disposable stack with pinned dependencies and reproducible data/model artifacts.
- Migrations run in a deterministic order with a ledger, safe repeat behavior and a tested failure/recovery path on PostGIS; Mongo collection/index readiness is verified.
- The full AI suite passes repeatedly, including the two-farmer isolation test; no test depends on ambient Chroma state or order.
- Farmer document upload validates and quarantines files, performs supported text/OCR extraction, persists ownership/provenance, and returns citations to the same farmer only.
- Disease result, soil/lab update, weather event, crop-stage observation and farmer-entered activity can each reach one existing calendar workflow with explicit source evidence.
- Calendar updates are deterministic after model proposal validation, farmer/crop-cycle scoped, idempotent and transactional; completed/history records are retained; rollback/revision and user-facing change reasons work.
- Notifications are consent-gated, WhatsApp-first, use SMS only with separate consent, record attempts, tolerate retries/restarts, and do not duplicate deliveries.
- Forecasts are served only when a model’s exact series/horizon artifact and official-data baseline evidence qualify. Otherwise the UI receives a clear unavailable reason.
- Provider smoke tests record request parsing, provenance, freshness, timeout/rate-limit handling and fallback without exposing credentials.
- CI runs from a clean clone and includes deterministic unit, API contract, disposable DB migration and end-to-end service checks. Live-secret checks remain explicitly separate.
- Operational targets are measured and meet approved latency, error rate, memory and recovery thresholds.

## 18. Final readiness assessment

**Overall status: PARTIALLY IMPLEMENTED.** The three-layer architecture and many individual workflows are present, but the end-to-end system is not integration-verified or production-ready.

The Adaptive Crop Calendar has working persistence, farmer-condition refresh and manually applied weather suggestions, but it is not driven by the expected full set of events and currently has a delete-before-save, no-revision risk. Document intelligence has RAG ingestion/retrieval code but no active farmer file-upload/OCR path. Disease and recommendation paths are connected in source but not verified across running services. Market forecasts fail closed because the current registry has no baseline-qualified model. Database migrations, provider authentication, notification delivery, performance and composed-service recovery remain unverified.

The first remediation task should be A10-01: establish deterministic migration execution and disposable PostGIS/Mongo validation. The first product workflow after that foundation should be A10-03/A10-02: make the existing calendar update path transactional and auditable, then connect each approved event source through it.

This report is the only requested output from this audit. No implementation work should begin until approval is given.
