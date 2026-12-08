# 04 — Chapter III: Methodology / Flowchart

---

## 3.1 Research and System Development Methodology

AgriSense was engineered using a **Domain-Driven, Iterative Data-Centric Engineering Methodology** organized across sequential verification phases (Phases 1–10 and Integration Hardening milestones A10-01 through A10-12). Unlike monolithic software workflows where models are trained once and wrapped blindly in REST endpoints, every subsystem inside AgriSense follows a four-stage verification contract:

1. **Contract-First Schema & Boundary Definition:** PostgreSQL relational/spatial schemas (`migrations 01–28` with `synchronize: false`), MongoDB upsert indexes, and FastAPI Pydantic request/response contracts are codified before cross-service integration.
2. **Dataset Provenance & Leakage Prevention:** External datasets undergo automated SHA-256 snapshotting, license verification, unit normalization, duplicate/source-family grouping, and temporal chronological isolation prior to training (`Stage 2–4` pipelines and `reproducibility.py`). Suspected synthetic correlations or shifted Drive schemas are quarantined explicitly.
3. **Baseline-First Comparative Evaluation:** Every predictive model (Crop Recommendation, Yield, Irrigation, Disease Vision, Price Forecasting, Bilingual RAG) is evaluated against trivial statistical or deterministic baselines (seasonal mode, persistence `LastObservation`, chronological median, legacy 128-dim retrieval) on chronological and grouped validation splits.
4. **Fail-Closed Runtime Governance:** Endpoints refuse silent fallbacks on missing prerequisites—returning explicit structured unavailability (`HTTP 503`, `HTTP 423`, or typed `unavailable_missing_npk` statuses) whenever SHA-256 checksums, `APPROVED` registry records, farmer ownership scopes, or required lab inputs are absent.

---

## 3.2 Overall Platform Workflow

At runtime, user requests flow through a decoupled three-tier execution loop:

1. **Presentation Tier (`React 19` + `Vite`):** Authenticated users access role-appropriate views through `ProtectedRoute`, `RegionProvider`, and `ApplicationShell`. Outbound HTTP requests inject `Authorization: Bearer <JWT>` via centralized Axios interceptors (`frontend/src/lib/axios.ts`) and handle `401` expiry via `agrisense:session-expired`.
2. **Orchestration Tier (`NestJS 11`):** Incoming REST calls pass global `ValidationPipe` DTO sanitization (`whitelist: true`, `forbidNonWhitelisted: true`), JWT/RBAC (`RolesGuard`), and domain business rules. The backend merges transactional state (PostgreSQL/PostGIS), cached analytical feeds (MongoDB), and third-party provider clients (OpenWeather, AGMARKNET, SoilGrids, Gemini), while delegating ML/RAG/OCR workloads over an authenticated internal HTTP boundary (`X-AgriSense-Service-Token`) to FastAPI.
3. **Intelligence Tier (`FastAPI v2.0.0`):** Preloads verified ML/RAG runtime state inside `lifespan`, verifies service-to-service shared tokens via middleware (`verify_service_to_service_token`), runs isolated CPU inference or dense ChromaDB similarity search, and returns structured JSON payloads carrying explicit provenance, confidence tiers, citations, and fallback disclosures.

---

## 3.3 User Authentication and Role-Based Authorization Flow

AgriSense supports two distinct domain personas: **`FARMER`** and **`BUYER`** (plus administrative roles constrained at backend guards).

1. **Local Registration & Password Sign-In:** On `/signup` or `/login`, credentials are submitted to `POST /auth/register` or `POST /auth/login`. `AuthService` normalizes email, hashes passwords, issues a signed JWT carrying `user_id`, `role`, and `token_version`, and synchronizes initial dashboard/market context.
2. **Google OAuth 2.0 Flow:** Selecting *Continue with Google* navigates to `GET /auth/google` (Passport Google OAuth20 Strategy). Upon Google callback (`/auth/google/callback`), the backend resolves or links the user account via `oauth_provider` + `oauth_id`, mints a session JWT, and redirects to the frontend `/oauth-callback` handler, which persists token state and hydrates `/auth/profile` and `/settings`.
3. **Session Isolation & Revocation:** Every protected endpoint validates the JWT signature and checks token currency against `token_version` so password resets or explicit session revocations under `/settings` invalidate active sessions deterministically.

---

## 3.4 Geospatial Farm Management and Crop Registration Flow

1. **Farmer Profile & Region Binding:** Upon onboarding, farmers populate regional profile metadata (`farmer_profiles`: state, district, taluk/village, phone, preferred language) resolved via `/geoboundary/current`.
2. **Spatial Land Parcel Creation:** Farmers trace field polygons or point coordinates on an interactive **Leaflet** map (`features/farm/`). Backend `LandParcelsController` validates geometry integrity (`validateParcelCoordinates`), converts coordinates into PostGIS `GEOGRAPHY(POINT, 4326)` (`location`) and `geometry(Polygon, 4326)` (`boundary_geom` + computed `centroid`), and indexes rows using **GIST** spatial indexes.
3. **Point-in-Polygon Administrative Matching:** PostGIS `ST_Contains` / `ST_DWithin` queries match parcel centroids against `administrative_boundaries` and `weather_locations` to bind nearby IMD/OpenWeather reference stations and district-level historical priors.
4. **Crop Cycle Registration:** Farmers register active crop plantings (`farmer_crops`: linked crop catalog ID, parcel ID, sowing date, acreage, irrigation type) and field condition observations (`farmer_crop_conditions`), triggering automatic initialization hooks for crop calendars and advisory context.

---

## 3.5 Weather and Soil Intelligence Data Collection Flow

### Weather Telemetry Workflow
1. Frontend `features/weather/` requests current weather, multi-day forecasts, and historical anomalies for an active parcel coordinate.
2. `WeatherService` checks cached/persisted MongoDB telemetry (`weather_forecast`, `weather_history`) and queries `OpenWeatherClient` (`/data/2.5/weather`, `/data/2.5/forecast`) protected by `BaseHttpClient` retry and failure tracking.
3. Regional baselines from PostgreSQL `district_climate_normals` contextualize rainfall deviations and heat alerts for calendar adjustment rules. For ML offline pipelines, `acquire_historical_weather.py` collects daily ERA5/NASA POWER records.

### Soil Source-Priority Policy Workflow
`SoilIntelligenceService.getDetailedParcelSoil` enforces a strict three-tier precedence order:
1. **Tier 1 (Highest Priority): Verified Laboratory Soil Health Card (`farmer_soil_tests`):** Newest manual wet-chemistry records always override modeled estimates for matched parameters (pH, EC, organic carbon, N, P, K). Multiple conflicting lab tests are logged transparently in `conflictingMeasurements[]` without overwriting historical rows.
2. **Tier 2: Persistent Spatial Cache (`parcel_soil_cache`):** Checks PostgreSQL spatial cache within a **180-day TTL** for previously fetched ISRIC SoilGrids 2.0 coordinates.
3. **Tier 3: Live ISRIC SoilGrids v2.0 REST API (`SoilGridsClient`):** Fetches depth-profiled pH (`0–30 cm`), soil organic carbon, total nitrogen, bulk density, sand/silt/clay, and coarse fragments, writes to cache, and merges provenance tags (`LAB_VERIFIED` vs. `REMOTE_MODELED`) prior to crop suitability rule checks (`SoilSuitabilityEngine`).

---

## 3.6 Crop Recommendation Pipeline

The crop recommendation workflow (`CropRecommendationsController` -> FastAPI `POST /crop-intelligence/recommend` + `ranking_engine.py`) separates observed empirical priors from ML predictions:

1. **Input Assembly:** Gathers parcel latitude/longitude, target sowing season (`Kharif`, `Rabi`, `Summer`, `Whole Year`), regional climate normals, SoilGrids/lab soil attributes, and optional farmer NPK readings.
2. **Observed Historical District Priors:** Queries DES (`district_crop_history_priors`, 1997–2015 across 652 Indian districts) for empirical crop prevalence and historical district yields (`fact`, not ML inference).
3. **Supervised Model Execution (`Model A-India` & `Model B-India`):**
   - `Model A-India` (`RandomForest`, 25 numeric soil/weather features + season) outputs calibrated probability distributions across 32 crops.
   - `Model B-India` (`RandomForest`) estimates expected crop yield (`t/ha`) per candidate crop.
   - Auxiliary `Model D` (`CatBoost`) scores irrigation need when applicable; `Model C` (Fertilizer) runs **only** if actual farmer N, P, and K inputs are supplied—otherwise returning explicit `unavailable_missing_npk` disclosure rather than inventing nutrient defaults.
4. **Weighted Multi-Criteria Composite Ranking:** Evaluates candidates via:
   $$\text{Score} = 0.35\,P_{\text{suitability}} + 0.25\,S_{\text{yield}} + 0.20\,H_{\text{district}} + 0.12\,C_{\text{water}} + 0.08\,N_{\text{soil}}$$
5. **Persistence & Traceability:** Stores ranked runs (`crop_recommendation_runs`, `crop_recommendation_items`) and subsequent farmer acceptance/harvest feedback (`crop_recommendation_feedback`, `crop_cycle_outcomes`) in PostgreSQL for closed-loop evaluation.

---

## 3.7 Disease Detection and Grad-CAM Inference Workflow

1. **Image Acquisition & Validation:** Farmers upload JPG/PNG/WebP leaf images (`<= 10 MB`) via `features/disease/`. NestJS `AiController` forwards the payload with `X-AgriSense-Service-Token` to FastAPI `POST /disease/predict` or `/disease/predict/base64`.
2. **Fail-Closed Registry Check:** At startup and request validation, `DiseasePredictor` reads `provenance/model_registry.json`, verifies file existence and exact SHA-256 hash (`4f34b8da5c996362a6d20582a090f1f9a67926e591922156a780046c66493fed`), and checks whether `status == "APPROVED"` (or explicit `AGRISENSE_ALLOW_CANDIDATE_DISEASE_MODEL=true` opt-in). Otherwise requests fail closed with `HTTP 503`.
3. **Deterministic Preprocessing:** Rejects images exceeding `40,000,000` pixels (decompression bomb guard), converts to RGB, resizes with **PIL nearest-neighbor** to `380x380`, and passes float `[0, 255]` tensors to the EfficientNet-B4 model's embedded normalization layer on `/CPU:0`.
4. **Softmax Classification & Confidence Tiering:** Computes probabilities over 38 sorted PlantVillage classes (`CLASS_NAMES_LIST`) and assigns honest operational tiers:
   - `>= 0.85`: `HIGH_CONFIDENCE` (`requires_expert_verification = false`)
   - `0.60 – < 0.85`: `MODERATE_CONFIDENCE` (`requires_expert_verification = true`)
   - `< 0.60`: `UNCERTAIN_LOW_CONFIDENCE` (`requires_expert_verification = true`)
   If optional `crop_name` metadata conflicts with the top class crop, a mismatch warning is attached.
5. **Grad-CAM Visual Attribution:** Gradients from the winning class logit backpropagate to the `efficientnetb4` top feature map (`Dropout(..., training=False)`), generating a jet colormap blended (`0.6 * original + 0.4 * heatmap`) as a base64 PNG overlay returned alongside the screening disclaimer.

---

## 3.8 Market Data Ingestion and Price Prediction Workflow

### Ingestion & Normalization Pipeline
1. Backend collectors (`MarketCollector`) invoke configured providers (`DataGovAgmarknetDataSource` or `MandiApiDataSource`). Raw vendor envelopes are archived untouched in local provenance storage (`backend/storage/raw/market/`) with `fetched_at` timestamps.
2. `MarketNormalizationService` standardizes commodity names, states/districts, and price units (INR/quintal), excludes unprovided arrival fields instead of fabricating zero arrivals, computes batch deduplication keys `(state, district, market, commodity, variety, grade, arrival_date)`, and executes idempotent upserts into MongoDB `market_prices_v2`, `market_arrivals`, `market_trends`, and `market_raw`.

### Offline Stage 2–5 Forecasting Research & Runtime Governance
1. **Stage 2 Cleaning & Quarantine:** Validates date continuity, outliers, and unit conversions (`stage2_processing_summary.json`), writing partitioned Parquet artifacts (`source_year=YYYY/data.parquet`).
2. **Stage 3–4 Feature & Split Integrity:** Builds lagged price (`lag_1..lag_30`), rolling volatility, calendar/seasonality, arrival, and spatially matched weather features with strict temporal purge windows (`2026` protected holdout untouched until Stage 5 final sign-off).
3. **Stage 5 Multi-Model Benchmark & Fail-Closed Gate:** Trains 60 LightGBM `exp_b_price_calendar` models (`stage5-v1`) alongside ARIMA, Ridge, RandomForest, XGBoost, CatBoost, LSTM/GRU experiments, and meta-ensembles. At runtime, FastAPI `POST /forecast` validates >= 31 fresh (`<= 30 days`) official observations **and** checks `provenance/model_registry.json` for an `APPROVED` baseline-superior market entry; absent such approval, runtime forecasting safely fails closed (`HTTP 503`).

---

## 3.9 Multilingual Chatbot and RAG Retrieval Workflow

1. **Authenticated Query Entry:** Farmer chat queries reach `/api/rag/chat` (or `/api/rag/stream` for SSE tokens, or NestJS Gemini `/gemini/` endpoints). Server-side session tracking claims `conversation_id` ownership atomically (`_active_conversations`) and ignores untrusted client-supplied conversation histories.
2. **Input Safety & Intent Gate (`safety.py` & `multilingual_chain.py`):**
   - `classify_safety_risk` intercepts jailbreaks, prompt injections, secret/cross-tenant probes (`INJECTION_PATTERNS`), and unsafe chemical requests (e.g., banned pesticides Endosulfan, Monocrotophos, Phorate, Methyl Parathion), issuing bilingual EN/KN refusals immediately.
   - `MultilingualAgriculturalChain` detects script/language (`en`, `kn`, `hi`) and classifies intent (`greeting`, `gratitude`, `ambiguous`, `agronomic`), prompting clarification on ambiguous single-word inputs.
3. **Dense Multilingual Retrieval (`bge_m3_kb.py`):**
   - Encodes queries into 1024-dim L2-normalized vectors via `BAAI/bge-m3` (`agrisense_bge_m3_v3`, cosine HNSW) or deterministic multilingual hashing (`MultilingualDeterministicDenseEmbedder` in offline mode).
   - Enforces fail-closed Chroma metadata filter (`access_scope == "global"`, or `farmer_private` strictly paired with `owner_id == caller_id` when dual feature flags pass), applies calibrated relevance thresholds (`0.54` neural / `0.18` fallback) and `+0.12` crop-token tie-breaking.
4. **Sanitized Grounded Synthesis:** Wraps passages inside `<UNTRUSTED_RETRIEVED_EVIDENCE>` delimiters after stripping indirect injection directives, routes to `OllamaClient` (`gemma3:4b`, `temperature=0.2`, `num_ctx=2048`) or transparent `OfflineAgronomicSynthesizer`, and returns grounded advice with exact publisher URLs/citations—or abstains cleanly if retrieval falls below threshold.

---

## 3.10 Document Extraction and OCR Pipeline

1. **Secure Upload & Validation:** Farmers upload text, PNG/JPEG scans, or PDFs (`<= 10 MB`) via `features/documents/` -> NestJS `DocumentsController` -> FastAPI `POST /api/documents/extract`.
2. **Dual Extraction Branch (`document_extractor.py`):**
   - **Plain Text (`text/plain`):** Strict UTF-8 validation and structural section splitting.
   - **Raster Images (`image/jpeg`, `image/png`):** PIL decompression check (`<= 80M` pixels), EXIF rotation normalization, and **Tesseract OCR** (`--psm 6`) recording mean OCR confidence metrics.
   - **PDF Documents (`application/pdf`):** Strict `pypdf` parsing (`<= 200` pages). Pages yielding fewer than `24` text characters automatically invoke **PyMuPDF (`fitz`)** 2x raster rendering followed by Tesseract OCR (capped at `50` OCR pages per document and `500,000` extracted characters total).
3. **Tenant-Isolated Private Indexing Gate:** `POST /api/rag/private-documents/index` chunks verified output (`<= 600` words, `80`-word overlap), deduplicates via SHA-256, and indexes under `owner_id` **only** when both `PRIVATE_DOCUMENT_RAG_ENABLED="true"` and `AGRISENSE_A10_04_TENANT_ISOLATION_VERIFIED="true"` are enabled; otherwise the endpoint fails safely with `HTTP 423 Locked`.

---

## 3.11 Crop Calendar Generation and Revision Workflow

1. **Template Instantiation:** Selecting a crop and sowing date hydrates phenological activity templates (`crop_calendar_templates`: land preparation, basal fertilization, thinning, irrigation checkpoints, pest scouting, harvest) into PostgreSQL `calendar_events` scoped to farmer and parcel.
2. **Stateful Task Execution:** Farmers create, complete (`PENDING -> COMPLETED`), reschedule (`RESCHEDULED`), or cancel (`CANCELLED`) activities via `CalendarController` (`features/calendar/`).
3. **Transactional Revisions & Weather Shifts (`27_transactional_calendar_revisions.sql`):** Advisory updates or adverse forecast events (heavy rainfall warnings, heat stress) create `calendar_update_requests` audited inside database transactions, producing immutable `calendar_revisions` records so schedule provenance is never silently overwritten.

---

## 3.12 Notification Consent, Scheduling, and Retry Policy

AgriSense implements a strict privacy-first, consent-verified asynchronous notification pipeline (`notifications/`):

1. **Explicit Consent & Preferences:** Farmers opt in separately for WhatsApp and SMS channels (`notification_consents` with timestamped consent/revoke audit history) alongside preferred digest time, timezone (`Asia/Kolkata`), quiet hours, and category toggles (`notification_preferences`). Kannada outbound dispatch remains disabled in templates pending verified provider registration.
2. **Idempotent Job Scheduling:** `DailyDigestSchedulerService` and domain event listeners (`NotificationEventsService`) enqueue timezone-aware `notification_jobs` keyed cleanly to avoid duplicate digests per calendar day.
3. **Atomic Worker Claim & Recovery (`NotificationDispatcherService`):** Polls due `pending` and `retry_pending` jobs, recovers stale `processing` jobs older than 5 minutes, claims jobs transactionally, builds localized summaries (`buildDigestMessage`, `buildAlertMessage`, `buildCalendarUpdateMessage`), and applies **WhatsApp-first, SMS-fallback** policy.
4. **Attempt Logging & Exponential Backoff:** Records every dispatch outcome in `notification_attempts` and enforces max-retry exhaustion (`failed` dead-letter state). Because Meta WhatsApp Cloud API credentials and Indian DLT SMS approvals are **not configured**, live provider adapters return structured non-delivery blocks without sending external messages.

---

## 3.13 Marketplace and Buyer Interaction Workflow

1. **Producer Listing:** Farmers publish surplus harvest lots (`marketplace` PostgreSQL tables: crop, variety, quantity, base asking price, district/parcel provenance, quality notes) linked via `MarketplaceController`.
2. **Buyer Discovery & Order Lifecycle:** Authenticated `BUYER` users filter active regional listings, inspect observed mandi price comparisons, submit purchase inquiries/offers, and track order state transitions cleanly isolated from farmer-private farm management routes via `@Roles('BUYER' | 'FARMER')` guards.

---

## 3.14 Error Handling, Abstention, Uncertainty, and Data Isolation

Four cross-cutting defensive invariants govern every workflow:
- **Structured Transport Error Handling:** Global NestJS `HttpExceptionFilter` normalizes validation errors and upstream `503 Service Unavailable` provider failures cleanly to typed frontend banners (loading, empty, degraded, error states—zero silent synthetic data substitution).
- **Honest Abstention:** Both `MultilingualAgriculturalChain` (low cosine similarity `< 0.54` neural / `< 0.18` fallback, or unsupported questions) and Decision Center (`decision-center/` restricted strictly to observed market analytics) explicitly abstain rather than guessing answers.
- **Explicit Uncertainty & Provenance:** Disease responses include calibrated confidence buckets and verification prompts; Soil profiles differentiate `LAB_VERIFIED` from `REMOTE_MODELED`; Crop Intelligence separates DES `observed_history` from ML `predictions` and disables missing NPK rules.
- **Strict Tenant Isolation:** PostgreSQL queries enforce authenticated `user_id` ownership; ChromaDB enforces server-side metadata filters; private documents and conversation IDs block cross-farmer reads (`403`/`404`).

---

## 3.15 Process Diagram and Flowchart Specifications (Diagrams 3.1–3.9)

> **Figure Source Note:** Editable architectural Mermaid diagrams corresponding to these workflows are also maintained in the repository visual index (`docs/final-project/DIAGRAM_INDEX.md`, Figures 1.1–9.7).

### Figure 3.1 — Overall AgriSense End-to-End Platform Operational Flowchart
- **Components:** `Farmer/Buyer Browser (React 19)`, `Axios JWT Interceptor`, `NestJS API Gateway & ValidationPipe`, `PostgreSQL/PostGIS Store`, `MongoDB Store`, `ChromaDB Vector Store`, `External APIs (OpenWeather, AGMARKNET, SoilGrids, Gemini)`, `FastAPI AI Service (X-AgriSense-Service-Token)`.
- **Connections & Data Flow Direction:** Bidirectional HTTPS JSON/FormData between Client <-> NestJS; SQL/Geo queries NestJS <-> PostgreSQL/PostGIS; analytical upserts NestJS <-> MongoDB; internal token-authenticated HTTP REST (`X-AgriSense-Service-Token`) NestJS -> FastAPI <-> ChromaDB & Joblib/Keras artifacts.
- **Stage Explanation:** (1) Client attaches JWT; (2) NestJS validates DTOs and RBAC role; (3) transactional/spatial or external provider routes execute in NestJS; (4) ML, CV, OCR, and RAG requests proxy to FastAPI; (5) FastAPI checks provenance gates and returns structured predictions/citations; (6) React renders verified state vs. warnings cleanly.

### Figure 3.2 — JWT and Google OAuth Authentication Sequence Diagram
- **Components:** `User`, `LoginPage/OAuthCallbackPage`, `AuthController`, `AuthService`, `GoogleOAuth20Strategy`, `PostgreSQL users table`.
- **Connections & Data Flow Direction:** `User -> Frontend -> AuthController -> AuthService -> DB` (local password login) OR `User -> AuthController -> Google Accounts -> Callback -> AuthService -> Frontend /oauth-callback` (OAuth flow).
- **Stage Explanation:** (1) Local credentials verified via hashed comparison or Google token verified against `oauth_id`; (2) `token_version`-stamped JWT issued; (3) Frontend stores token, fetches `/auth/profile` & `/settings`, and updates `AuthProvider`.

### Figure 3.3 — Geospatial Land Parcel Registration and Soil/Weather Enrichment Workflow
- **Components:** `Leaflet Map UI`, `LandParcelsController`, `PostGIS farmer_land_parcels & administrative_boundaries`, `SoilIntelligenceService`, `farmer_soil_tests`, `parcel_soil_cache`, `SoilGridsClient`, `OpenWeatherClient`.
- **Connections & Data Flow Direction:** `Leaflet GeoJSON -> NestJS -> PostGIS GIST storage -> ST_Contains district lookup -> Tiered Soil Cascade (Lab -> 180d Cache -> SoilGrids API) & OpenWeather fetch -> Unified UI Parcel Card`.
- **Stage Explanation:** Validates spatial WGS 84 geometry (`SRID 4326`), enforces wet-chemistry Soil Health Card dominance over modeled SoilGrids values, records conflicts without data loss, and fetches local meteorology.

### Figure 3.4 — Hybrid Agronomic and ML Crop Recommendation Pipeline
- **Components:** `CropRecommendationsController`, `SoilSuitabilityEngine`, `district_crop_history_priors (DES)`, `FastAPI /crop-intelligence/recommend`, `Model A-India (RandomForest)`, `Model B-India (Yield RF)`, `Model C Guard (NPK Check)`, `ranking_engine.py`.
- **Connections & Data Flow Direction:** `Parcel Context + Season -> DES Priors & Soil/Climate checks -> Model A Probabilities + Model B Yield + Model D Irrigation -> Multi-criteria Weighted Scorer -> PostgreSQL crop_recommendation_runs`.
- **Stage Explanation:** Computes 0.35 suitability + 0.25 yield + 0.20 DES prevalence + 0.12 water + 0.08 soil composite score while checking NPK presence before enabling Model C and tagging facts vs. ML predictions.

### Figure 3.5 — Leaf Disease Detection, Confidence Tiering, and Grad-CAM Inference Flow
- **Components:** `Disease Upload UI`, `NestJS AiController`, `FastAPI /disease/predict`, `provenance/model_registry.json`, `DiseasePredictor (EfficientNet-B4)`, `Grad-CAM Explainer`.
- **Connections & Data Flow Direction:** `Multipart Image (<=10MB) -> NestJS Proxy -> FastAPI -> SHA-256 & Status Check (CANDIDATE/APPROVED) -> PIL 380x380 Nearest Resize -> Softmax (38 classes) + Grad-CAM Heatmap -> JSON + PNG Overlay`.
- **Stage Explanation:** Fails closed (`503`) unless approved/opted-in and hash-verified; computes softmax confidence tiers (`>=0.85`, `0.60–0.85`, `<0.60`); flags expert verification below 0.85; renders Grad-CAM PNG heatmap.

### Figure 3.6 — AGMARKNET / Mandi Ingestion and Price Forecasting Governance Pipeline
- **Components:** `DataGovAgmarknetDataSource`, `MandiApiDataSource`, `MarketNormalizationService`, `MongoDB (market_prices_v2, market_arrivals)`, `Stage 2–5 Offline Training & Parquet Staging`, `FastAPI /forecast`, `model_registry.json Gate`.
- **Connections & Data Flow Direction:** `OGD/Mandi API -> Raw Disk Archive -> Dedup/Unit Normalization -> MongoDB Upsert` (Ingestion); `Mongo/CSV -> Stage 2 Clean -> Stage 4 Chronological Split -> Stage 5 LightGBM/Ridge Benchmark -> Registry Gate (503 until APPROVED)` (Forecasting).
- **Stage Explanation:** Preserves raw feeds, never fabricates zero arrivals on price-only sources, protects 2026 forecasting holdouts, and gates live inference on strict baseline-beating approval metadata.

### Figure 3.7 — Bilingual English/Kannada RAG Chatbot and Safety Guardrail Flowchart
- **Components:** `Chat UI`, `FastAPI /api/rag/chat`, `safety.py Classifier`, `Intent Router`, `BgeM3AgriculturalKB (agrisense_bge_m3_v3)`, `Context Sanitizer`, `Ollama (gemma3:4b) / OfflineAgronomicSynthesizer`.
- **Connections & Data Flow Direction:** `User Query -> Safety Filter (Injection/Banned Chemical) -> Intent & Lang Detect -> ChromaDB Dense Search (1024-dim + Tenant Filter) -> Threshold Check (0.54/0.18) -> Sanitized XML Wrap -> Ollama or Offline Synthesizer -> Cited Answer / Abstention`.
- **Stage Explanation:** Blocks unsafe inputs immediately, isolates global vs. farmer-owned chunks, mitigates indirect injection via untrusted tags, and preserves verified ICAR/UAS URLs across offline fallbacks.

### Figure 3.8 — Farmer Document Extraction, OCR, and Private Indexing State Flow
- **Components:** `Document Upload UI`, `NestJS DocumentsController`, `FastAPI /api/documents/extract`, `pypdf Reader`, `PyMuPDF + Tesseract OCR`, `PostgreSQL farmer_documents`, `Dual-Flag Gate (HTTP 423)`, `DocumentIngestionPipeline`.
- **Connections & Data Flow Direction:** `PDF/Image/Text -> Size & Pixel Guard -> Native Text Extract -> (<24 chars/page?) -> Yes: PyMuPDF 2x + Tesseract (<=50 pages) -> PostgreSQL Metadata -> Private RAG Flag Check -> Owner-Scoped Chroma Chunks`.
- **Stage Explanation:** Combines fast digital text extraction with selective page-level OCR, tracks confidence/truncation warnings, and keeps private indexing locked behind tenant verification flags.

### Figure 3.9 — Calendar Event Lifecycle and Consent-Enforced Notification Dispatch Workflow
- **Components:** `CalendarController`, `calendar_events & calendar_revisions`, `DailyDigestSchedulerService`, `NotificationDispatcherService`, `notification_consents & preferences`, `notification_jobs`, `notification_attempts`, `Channel Gateway (Blocked WhatsApp/SMS)`.
- **Connections & Data Flow Direction:** `Sowing Template / Weather Alert -> Event Create/Revise Transaction -> Enqueue Idempotent Job -> Stale Recovery & Atomic Claim -> Consent/Quiet-Hour Gate -> WhatsApp-first -> SMS Fallback -> Attempt Log / Backoff`.
- **Stage Explanation:** Protects user calendar edits via transactional revision audit logs while guaranteeing zero unconsented dispatches and graceful retry handling for unconfigured external telecom channels.

```mermaid
flowchart LR
    U["Farmer / Buyer (React 19 UI)"] -->|"JWT / HTTPS"| API["NestJS 11 API Gateway"]
    API -->|"ACID & PostGIS (SRID 4326)"| PG[("PostgreSQL + PostGIS")]
    API -->|"Time-Series & Analytics"| MG[("MongoDB")]
    API -->|"External Providers"| EXT["OpenWeather / AGMARKNET / SoilGrids / Gemini"]
    API -->|"X-AgriSense-Service-Token"| AI["FastAPI AI Microservice v2.0"]
    AI -->|"Dense Embeddings (1024-dim)"| CH[("ChromaDB: agrisense_bge_m3_v3")]
    AI -->|"Registry & SHA-256 Gate"| REG["Models: EfficientNet-B4, RF, LightGBM, Ollama/Tesseract"]
```
*(Representative Mermaid block diagram excerpt for Figure 3.1; complete diagrams across chapters reside in `docs/final-project/` and Chapter IV specifications.)*
