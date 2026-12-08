# 05 — Chapter IV: System Design and Implementation

---

## 4.1 System Architecture Overview

AgriSense is engineered as a **three-tier, polyglot, service-oriented architecture** designed to balance interactive usability for farmers and buyers, strong transactional integrity for farm/marketplace state, scalable analytical ingestion for wholesale market and meteorological streams, and isolated Python execution for machine learning (ML), computer vision (CV), optical character recognition (OCR), and Retrieval-Augmented Generation (RAG).

### Architectural Design Rationale
1. **Strict Separation of Concerns:** The **NestJS 11 (TypeScript)** backend acts as the authoritative system of record for identity, geospatial parcels, soil precedence, transactional crop calendars, buyer marketplace orders, and notification queues, while delegating compute-heavy tensor/vector workloads to the **Python FastAPI (`v2.0.0`)** microservice over a token-authenticated HTTP interface (`X-AgriSense-Service-Token`).
2. **Polyglot Persistence Without Data Duplication:** Transactional and PostGIS polygon/point geometries reside in **PostgreSQL**; high-volume normalized APMC prices, arrivals, weather histories, and demand/supply/yield time series reside in **MongoDB**; and 1024-dimensional multilingual embeddings reside in **ChromaDB**.
3. **Defense-in-Depth & Fail-Closed Gates:** Global DTO validation in NestJS (`ValidationPipe` with `whitelist: true` and `forbidNonWhitelisted: true`), role-based access guards (`RolesGuard`), mandatory FastAPI inter-service tokens, and model-registry provenance checks prevent unvalidated inputs or unapproved models from silently influencing farm decisions.

### Layered System Architecture Table (Table 4.1)

| Architectural Layer | Primary Technology | Responsibilities | Key Repository Entry Points |
|---|---|---|---|
| **Layer 1: Presentation Tier** | React `19.2.7`, TypeScript `~6.0.2`, Vite `8.1.0`, Tailwind CSS `3.4.0` | Role-scoped dashboards (`Farmer` / `Buyer`), Leaflet polygon mapping, Recharts visualizations, EN/HI/KN localization (`i18next`), offline/error banners | `frontend/src/App.tsx`, `frontend/src/features/` (16 modules), `frontend/src/lib/axios.ts` |
| **Layer 2: API Gateway & Business Orchestration Tier** | Node.js, NestJS `11.0.1`, Passport JWT + Google OAuth20, `class-validator`, Swagger `/api` | Authentication, RBAC guards, Soil Health Card precedence, DES + ML ranking coordination, calendar transactional revisions, notification scheduling, PDF report assembly | `backend/src/main.ts`, `backend/src/app.module.ts`, 30+ NestJS modules |
| **Layer 3: AI/ML & RAG Inference Tier** | Python `3.11+` (`3.13.2` verified), FastAPI `v2.0.0`, TensorFlow/`tf-keras`, Scikit-learn, LightGBM, XGBoost, CatBoost, PyMuPDF, Tesseract, Sentence-Transformers | Disease detection + Grad-CAM (`EfficientNet-B4`), Crop Intelligence (`RandomForest`, `CatBoost`), Stage 5 price forecasting pipelines, `BAAI/bge-m3` RAG + Ollama (`gemma3:4b`) / offline synthesis, document OCR | `ai-service/main.py`, `ai-service/api/routes/`, `ai-service/src/` |
| **Layer 4: Hybrid Persistence Tier** | PostgreSQL + PostGIS (`SRID 4326`), MongoDB (`Mongoose 9.7.2`), ChromaDB (`agrisense_bge_m3_v3`), Local Raw Data Lake | 36 TypeORM relational/spatial entities, 28 SQL migrations, Mongo market/weather/intelligence collections, persistent HNSW vector indexes | `backend/database/migrations/01–28`, `backend/src/mongodb/`, `ai-service/chroma_db/` |
| **Layer 5: External Providers & Telemetry** | OpenWeatherMap, data.gov.in OGD AGMARKNET, Mandi API, ISRIC SoilGrids v2.0, NASA POWER / Open-Meteo ERA5, Google OAuth & Gemini, WhatsApp/SMS *(blocked)* | Regional weather, regulated wholesale spot prices, gridded baseline soil estimates, multimodal LLM fallback, consent-gated channel delivery | `backend/src/integrations/`, `backend/src/collectors/`, `backend/src/notifications/` |

### Figure 4.1 — AgriSense Three-Tier Polyglot System Block Diagram Specification
- **Blocks:**
  - *Client Block:* Browser (`React 19 SPA` with `AuthProvider`, `RegionProvider`, `TanStack Query`, `Leaflet`, `Recharts`).
  - *Orchestration Block:* `NestJS API Gateway` (`JwtAuthGuard`, `RolesGuard`, `ValidationPipe`, Domain Controllers/Services, `BaseHttpClient` w/ retry & cache).
  - *AI Inference Block:* `FastAPI Microservice` (`verify_service_to_service_token`, `DiseasePredictor`, `CropIntelligence`, `MarketForecastRouter`, `BgeM3AgriculturalKB`, `OllamaClient`, `DocumentExtractor`).
  - *Persistence Block:* `PostgreSQL + PostGIS` (`GIST`, `36 entities`), `MongoDB` (`market_*`, `weather_*`, `demand/supply/yield/harvest_*`), `ChromaDB` (`1024-dim cosine`).
- **Connections & Data Flow Direction:** HTTPS REST (`Client <-> NestJS`), SQL/TCP (`NestJS <-> PostgreSQL`), Wire Protocol (`NestJS <-> MongoDB`), Authenticated Internal HTTP (`NestJS -> FastAPI` with `X-AgriSense-Service-Token`), Local Disk / Vector I/O (`FastAPI <-> ChromaDB & Model Checkpoints`), External HTTPS (`NestJS -> OpenWeather / AGMARKNET / SoilGrids / Gemini`).

```mermaid
flowchart TB
    subgraph L1["Presentation Tier (React 19 + TypeScript + Vite)"]
        UI["16 Feature Modules: Dashboard, Farm Map, Disease, Market, AI Chat, Calendar, Marketplace"]
    end
    subgraph L2["Application & Orchestration Tier (NestJS 11)"]
        GW["Global ValidationPipe + HttpExceptionFilter + JWT/Google OAuth + RolesGuard"]
        SVC["Domain Services: SoilIntelligence, CropRec, MarketCollector, Calendar, Notifications, Reports"]
    end
    subgraph L3["AI & ML Microservice Tier (FastAPI v2.0.0)"]
        AUTH["Service Token Middleware (X-AgriSense-Service-Token)"]
        ML["Disease EfficientNet-B4 + Grad-CAM | Crop Rec RF | Stage 5 LightGBM/Ridge | BGE-M3 RAG | OCR"]
    end
    subgraph L4["Hybrid Data & Storage Tier"]
        PG[("PostgreSQL + PostGIS\n(36 Entities, SRID 4326)")]
        MG[("MongoDB\n(Market, Weather, Yield/Demand/Supply)")]
        CH[("ChromaDB\n(agrisense_bge_m3_v3 1024-d)")]
    end
    UI -->|"Bearer JWT / HTTPS"| GW --> SVC
    SVC --> PG
    SVC --> MG
    SVC -->|"Internal Service Token"| AUTH --> ML --> CH
```

### Figure 4.4 — Data Flow Diagram (DFD Level 0 Context and Level 1 Functional Processes) Specification
- **DFD Level 0 (Context):** External entities `Farmer`, `Buyer`, `External Weather/Mandi/Soil APIs`, and `Messaging Providers (WhatsApp/SMS Blocked)` exchange credentials, parcel coordinates, leaf photos, market queries, orders, and notifications with the central `0.0 AgriSense Platform` process.
- **DFD Level 1 (Major Sub-Processes):** `1.0 Identity & Session Management` -> `users`; `2.0 Farm, Soil & Weather Enrichment` -> `farmer_land_parcels`, `farmer_soil_tests`, `weather_history`; `3.0 Crop & Disease Intelligence` -> `crop_recommendation_runs`, EfficientNet-B4 inference; `4.0 Market Analytics & Price Forecasting` -> `market_prices_v2`, Stage 5 models; `5.0 Multilingual Advisory & Private OCR` -> `farmer_documents`, `agrisense_bge_m3_v3`; `6.0 Calendar, Notifications & Marketplace` -> `calendar_events`, `notification_jobs`, `marketplace_*`. (Matches repository visual index Figures `9.1`–`9.7`.)

---

## 4.2 Frontend Web Application Implementation (`React 19` + `TypeScript`)

The web client (`frontend/`) is built on **React 19.2.7**, **TypeScript ~6.0.2**, and **Vite 8.1.0**, styled with **Tailwind CSS 3.4.0** and animated selectively with **Framer Motion 12.42.0**.

### Core Cross-Cutting Infrastructure
- **Routing (`React Router 7.18.0`):** Separates unauthenticated routes (`/login`, `/signup`, `/oauth-callback`) from authenticated views wrapped inside `ProtectedRoute -> RegionProvider -> ApplicationShell`: `/dashboard` (index redirect from `/`), `/farm`, `/weather`, `/market`, `/marketplace`, `/calendar`, `/recommendations`, `/ai`, `/disease`, `/reports`, `/documents`, `/settings`, `/profile`, `/notifications`, `/help`.
- **State & Networking (`TanStack Query 5.101.1` & `Axios 1.18.1`):** Centralized `apiClient` (`frontend/src/lib/axios.ts`) injects Bearer tokens from `localStorage`, normalizes API error envelopes, and emits custom `agrisense:session-expired` events upon `HTTP 401` so `AuthProvider` cleanly resets stale sessions. `RegionProvider` synchronizes district/state selection via `/geoboundary/current` (`agrisense.selectedRegion`).
- **Form Validation & Localization:** Forms leverage **React Hook Form 7.80.0** with **Zod 4.4.3** schemas; multilingual copy across core views is served via **i18next 26.5.12** supporting English (`en`), Hindi (`hi`), and Kannada (`kn`).
- **Geospatial & Chart Rendering:** Field parcel polygons are plotted and edited via **Leaflet 1.9.4** and **react-leaflet 5.0.0**, while weather trends, market trajectories, and analytics charts render through **Recharts 3.9.0**.

### Frontend Feature Module Inventory (Table 4.2)

| Feature Directory (`frontend/src/features/`) | File Count | Primary User Workflows | Backend Endpoints Consumed |
|---|---|---|---|
| `auth/` | 3 | Email/password login, farmer/buyer signup, Google OAuth callback handling | `/auth/login`, `/auth/register`, `/auth/google`, `/auth/profile` |
| `dashboard/` | 11 | Role-aware Farmer & Buyer home metrics, live localized mandi tickers, weather cards, honest unavailability badges | `/market/*`, `/weather/*`, `/farmer-crops`, `/calendar`, `/marketplace/*` |
| `farm/` | 27 | Farmer profile, polygon/point land parcel mapping (`Leaflet`), soil Health Card input & SoilGrids comparison | `/farmer-profiles`, `/land-parcels`, `/parcel-features`, `/soil-intelligence`, `/farmer-crops` |
| `weather/` | 18 | Parcel current conditions, multi-day forecasts, historical rainfall/temp anomalies (`Recharts`) | `/weather/current`, `/weather/forecast`, `/weather/history`, `/weather/normals` |
| `market/` | 19 | Commodity/mandi price boards, arrival trends, Demand/Supply/Harvest views, Decision Center trace UI | `/market/*`, `/demand-intelligence/*`, `/supply-intelligence/*`, `/decision-center/*` |
| `marketplace/` | 1 | Farmer harvest listing management & Buyer discovery/order placement | `/marketplace/*` |
| `calendar/` | 13 | Phenology crop schedule, task create/complete/reschedule/cancel, revision requests | `/calendar/*` |
| `recommendations/` | 3 | Season-aware ranked crop cards, DES history vs. ML badge separation, missing-NPK alerts | `/crop-recommendations/*`, `/crops` |
| `ai/` | 15 | Bilingual EN/KN RAG chat, SSE token streaming, cited institutional links, safety notices | `/ai/chat`, `/ai/rag/*`, `/gemini/*` |
| `disease/` | 2 | Leaf image upload, EfficientNet-B4 classification, Grad-CAM heatmap toggle, confidence warnings | `/ai/disease/predict`, `/ai/disease/status` |
| `documents/` | 2 | Farmer PDF/image upload, Tesseract OCR extraction preview & confidence metrics | `/documents/*` |
| `reports/` | 1 | Downloadable PDF farm/market/weather/calendar reports and history list | `/reports`, `/reports/:id/download` |
| `settings/` | 2 | Theme/accent, Indian locale/metric prefs, AI consent, password change, Google account link/unlink | `/settings`, `/settings/password`, `/settings/export`, `/settings/connections` |
| `profile/` | 1 | Account identity summary and agricultural region preferences | `/auth/profile`, `/farmer-profiles` |
| `notifications/` | 1 | WhatsApp/SMS consent toggles, quiet hours, digest schedule, delivery attempt log | `/notifications/preferences`, `/notifications/consent`, `/notifications/history` |
| `help/` | 1 | Guided documentation and platform advisory disclaimers | Static localized UI content |

*(Total observed across 16 directories under `frontend/src/features/`: 120 modular files.)*

---

## 4.3 Backend Microservice / API Implementation (`NestJS 11`)

The backend application (`backend/`) runs on **NestJS 11.0.1** (`@nestjs/typeorm 1.0.0`, `pg 8.22.0`, `mongoose 9.7.2`) with TypeORM `synchronize: false` (schema strictly managed via SQL migration files). `backend/src/main.ts` registers global `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })`, global `HttpExceptionFilter`, CORS controls, and Swagger API documentation at `/api`. Note that legacy unused JavaScript files under `backend/src/{controllers,routes,services,middleware}/` exist from pre-NestJS iterations and are decoupled from runtime compilation (`src/app.module.ts`).

### Active NestJS Module Inventory (Table 4.3)

| NestJS Module (`backend/src/`) | Controllers / Gateways | Key Services & Responsibilities | Primary Persistence |
|---|---|---|---|
| `auth/` & `users/` | `AuthController` (`/auth/*`) | `AuthService`, JWT Strategy, Google OAuth20 Strategy, `RolesGuard`, `token_version` session invalidation | PostgreSQL `users` |
| `farmer-profiles/` | `FarmerProfilesController` | Farmer identity, state/district, contact metadata, onboarding profile | PostgreSQL `farmer_profiles` |
| `land-parcels/` & `parcel-features/` | `LandParcelsController`, `ParcelFeaturesController` | Coordinate validation, WGS 84 polygons/centroids, feature extraction per parcel | PostgreSQL/PostGIS `farmer_land_parcels` |
| `geoboundary/` | `GeoBoundaryController` | Administrative boundary lookups, point-in-polygon matching, user region selection | PostGIS `administrative_boundaries` + Mongo `geoboundary_cache` |
| `crops/` & `farmer-crops/` | `CropsController`, `FarmerCropsController` | Master crop catalog, agronomic profiles, farmer active sowings & condition logs | PostgreSQL `crops`, `crop_agronomic_profiles`, `farmer_crops`, `farmer_crop_conditions` |
| `soil-intelligence/` | `SoilIntelligenceController` | `SoilIntelligenceService`, `SoilGridsClient`, `SoilSuitabilityEngine`, `SoilHealthCardFallbackProvider` | PostgreSQL `farmer_soil_tests`, `parcel_soil_cache` |
| `weather/` | `WeatherController` | `WeatherService`, `WeatherApiService`, `ClimateNormalsService`, live/forecast/history orchestration | PostgreSQL `weather_locations`, `district_climate_normals`; Mongo `weather_*` |
| `crop-recommendations/` | `CropRecommendationsController` | Hybrid DES prior lookup, FastAPI `/crop-intelligence/recommend` orchestration, feedback loop | PostgreSQL `crop_recommendation_*`, `crop_cycle_outcomes`, `district_crop_history_priors` |
| `market/`, `demand-`, `supply-`, `harvest-`, `yield-intelligence/` | `MarketController`, `Demand-`, `Supply-`, `Harvest-`, `YieldIntelligenceController` | `MarketService`, `MarketRepository`, `MarketNormalizationService`, analytical market trend & volume APIs | MongoDB `market_prices_v2`, `market_arrivals`, `market_trends`, `market_raw`, `{demand,supply,harvest,yield}_*` |
| `collectors/` & `integrations/` | Internal providers & health checks (`CollectorModule`, `IntegrationModule`) | `MarketCollector`, `DataGovAgmarknetDataSource`, `MandiApiDataSource`, `OpenWeatherClient`, `BaseHttpClient`, `RetryService`, `AcquisitionLockService` | Raw File Data Lake + Mongo upserts |
| `ai/` & `gemini/` | `AiController`, `GeminiController` | Authenticated HTTP bridge (`X-AgriSense-Service-Token`) to FastAPI vision/RAG/chat; direct Gemini API service (`AgrisenseSystemPrompt`) | Stateless proxy + FastAPI ChromaDB |
| `documents/` | `DocumentsController` | Multipart upload validation, forwarding to FastAPI OCR `/api/documents/extract`, document metadata store | PostgreSQL `farmer_documents` |
| `calendar/` & `scheduler/` | `CalendarController`, `SchedulerController` | `CalendarService`, transactional event revisions (`calendar_revisions`, `calendar_update_requests`), `RegionalIngestionService` | PostgreSQL `calendar_events`, `crop_calendar_templates`, `calendar_*` |
| `notifications/` | `NotificationsController`, `NotificationWebhooksController` | `NotificationsService`, `NotificationDispatcherService`, `DailyDigestSchedulerService`, `NotificationEventsService`, E.164 phone helper | PostgreSQL `notification_preferences`, `notification_consents`, `notification_jobs`, `notification_attempts` |
| `decision-center/` & `reports/` | `DecisionCenterController`, `ReportsController` | Observed-price evidence trace engine (EIE) & authenticated PDF report builder/downloader | PostgreSQL `decision_traces`, `generated_reports` |
| `marketplace/` | `MarketplaceController` | Producer harvest listings, buyer offers, orders, transaction status lifecycle | PostgreSQL 12 `marketplace_*` tables |
| `settings/`, `master-data/`, `vegetation/`, `health/`, `common/`, `storage/` | `SettingsController`, `MasterDataController`, `VegetationController`, `HealthController` | User locale/UI/consent settings, data export, master dictionaries, vegetation stub, `EventsModule` event bus | PostgreSQL `user_settings`; Mongo `master_*` |

---

## 4.4 Hybrid Database & Persistence Architecture

AgriSense deliberately combines three storage paradigms aligned with data volatility, transactionality, and query access patterns.

### Database Workload Partitioning Comparison (Table 4.4)

| Dimension | PostgreSQL 16 + PostGIS | MongoDB (via Mongoose 9.7.2) | ChromaDB (`agrisense_bge_m3_v3`) |
|---|---|---|---|
| **Data Model** | Relational tables + OGC spatial geometry/geography (`SRID 4326`) | Schema-validated flexible BSON documents | Persistent HNSW vector collection (`cosine` metric) |
| **Workload Fit** | ACID identity, foreign-key integrity, transactional calendar revisions, spatial parcel containment, consent ledgers | High-frequency APMC market ticks, arrival logs, raw provider archival, multi-day weather timeseries, master dictionaries | 1024-dimensional dense multilingual embeddings + chunk metadata (`access_scope`, `owner_id`, `crop`) |
| **Spatial / Indexing Capabilities** | **GIST** spatial indexes (`ST_DWithin`, `ST_Contains`), composite B-trees, partial unique constraints | Compound unique indexes `(state, district, market, commodity, variety, grade, arrival_date)` + TTL indexes | Cosine similarity HNSW index + mandatory metadata `where` pre-filtering |
| **Schema Governance** | Strict `migrations 01–28` (`synchronize: false`); zero automatic runtime DDL | Mongoose schemas under `backend/src/mongodb/*/` | Explicit schema versioning (`v3` primary, `v1` fallback, legacy `agricultural_advisories`) |

### Core PostgreSQL & PostGIS Entity Summary (Table 4.5)

*(36 verified TypeORM entities plus PostGIS spatial support tables across 28 SQL migrations in `backend/database/migrations/`.)*

| Domain Group | Key Tables (`Entity Class`) | Critical Columns & Spatial / Relational Constraints |
|---|---|---|
| **Identity & Settings** | `users`, `user_settings`, `farmer_profiles` | `user_id` UUID PK, `role` (`FARMER`/`BUYER`), `oauth_provider`, `token_version`, locale/theme/AI-consent flags |
| **Geospatial Farm** | `farmer_land_parcels`, `administrative_boundaries`, `weather_locations` | `location` `GEOGRAPHY(POINT, 4326)` + GIST; `boundary_geom` `geometry(Polygon/MultiPolygon, 4326)`; `centroid` `geography(Point, 4326)` |
| **Agronomy & Soil** | `crops`, `crop_agronomic_profiles`, `farmer_crops`, `farmer_crop_conditions`, `farmer_soil_tests`, `parcel_soil_cache`, `district_climate_normals` | Crop taxonomy, wet-chemistry NPK/pH logs (`farmer_soil_tests`), 180-day SoilGrids spatial cache, IMD/district monthly climate normals |
| **Recommendations** | `crop_recommendation_runs`, `crop_recommendation_items`, `crop_recommendation_feedback`, `crop_cycle_outcomes`, `district_crop_history_priors` | Foreign key from items/feedback -> `run_id`; DES empirical priors (`district`, `season`, `crop`) isolated from predicted probabilities |
| **Calendar & Tasks** | `crop_calendar_templates`, `calendar_events`, `calendar_update_requests`, `calendar_revisions` | Transactional event revisions (`27_transactional_calendar_revisions.sql`) preserving audit diffs & reschedule provenance |
| **Notifications** | `notification_preferences`, `notification_consents`, `notification_jobs`, `notification_attempts` | Separate WhatsApp/SMS consent ledgers, idempotent daily digest constraint, `execution_status` (`pending`/`processing`/`retry_pending`/`sent`/`failed`) |
| **Documents, Traces & Reports** | `farmer_documents`, `decision_traces`, `generated_reports` | Document extraction status/checksum (`28_farmer_document_intelligence.sql`), EIE market traces (`09`), PDF paths (`10`) |
| **Marketplace** | `marketplace_listings`, `marketplace_offers`, `marketplace_orders`, `marketplace_reviews` *(12 tables total)* | Farmer seller FK, Buyer FK, quantity/price constraints, order settlement audit state |

### MongoDB Analytical Collections Inventory (Table 4.6)

| MongoDB Module (`backend/src/mongodb/`) | Collection Names | Primary Purpose |
|---|---|---|
| **Market (`market/`)** | `market_prices_v2`, `market_arrivals`, `market_trends`, `market_raw`, legacy `market_prices` | Source-aware upserted APMC min/max/modal spot prices (INR/qtl), optional arrivals without zero fabrication, raw vendor envelopes |
| **Weather (`weather/`)** | `weather_forecast`, `weather_history` | Short-horizon API forecast snapshots & archived station daily history |
| **Commodity Intelligence** | `demand_{analytics,history,intelligence}`, `supply_{analytics,history,intelligence}`, `harvest_{analytics,history,intelligence}`, `yield_{analytics,history,intelligence}` | Pre-aggregated commodity demand/supply pressures, harvest seasonality, and regional yield series |
| **Spatial & Master Data** | `geoboundary_cache`, 12 `master_*` collections, `farmer_crop_conditions`, `crop_events` | Cached boundary lookups and standardized agronomic reference dictionaries |

### Entity Relationship Cardinality Matrix (Table 4.7)

| Parent Entity | Relationship | Child Entity | Cardinality | Referential Integrity Rule |
|---|---|---|---|---|
| `users` | owns profile | `farmer_profiles` / `user_settings` | `1 : 0..1` | FK `user_id` cascade delete |
| `farmer_profiles` | cultivates | `farmer_land_parcels` | `1 : N` | FK `farmer_id`; enforces parcel ownership |
| `farmer_land_parcels` | hosts | `farmer_crops`, `farmer_soil_tests` | `1 : N` | FK `parcel_id`; spatial centroid checks |
| `farmer_crops` | schedules | `calendar_events` | `1 : N` | FK `farmer_crop_id`; triggers revision entries |
| `calendar_events` | audits | `calendar_revisions` | `1 : N` | Transactional insert on status/date shift |
| `users` | grants / queues | `notification_consents` / `notification_jobs` | `1 : N` | FK `user_id`; immutable consent trail |
| `notification_jobs` | records | `notification_attempts` | `1 : N` | FK `job_id`; tracks channel fallback & retries |
| `crop_recommendation_runs` | ranks | `crop_recommendation_items` & `feedback` | `1 : N` | FK `run_id`; links acceptance to outcomes |
| `users` | uploads | `farmer_documents` | `1 : N` | FK `user_id`; mirrors `owner_id` in ChromaDB |

### Figure 4.2 & Figure 4.3 — Entity-Relationship & Multi-Database Architecture Specifications
- **Figure 4.2 (ER Diagram):** Centers `users` (`user_id` UUID PK) branching north to `farmer_profiles -> farmer_land_parcels (PostGIS) -> farmer_soil_tests & farmer_crops -> calendar_events -> calendar_revisions`, east to `crop_recommendation_runs -> crop_recommendation_items`, south to `notification_preferences / consents / jobs -> attempts`, and west to `marketplace_listings -> marketplace_orders` plus `farmer_documents / generated_reports`. *(Corresponding detailed ER Mermaid diagrams: `docs/final-project/DIAGRAM_INDEX.md` Figures `2.1`–`2.5`.)*
- **Figure 4.3 (Multi-Database Topology):** Shows NestJS Services routing ACID writes to PostgreSQL (`migrations 01–28`), time-series market/weather documents to MongoDB (`market_prices_v2`), and FastAPI routing 1024-dim semantic vectors + metadata filters to ChromaDB (`agrisense_bge_m3_v3`). *(Figure `2.8` in `DIAGRAM_INDEX.md`.)*

---

## 4.5 AI and Machine Learning Modules (Components A–E)

All AI/ML pipelines reside in `ai-service/` (`FastAPI v2.0.0`) with reproducible dataset audits, provenance manifests, and explicit evaluation outputs under `ai-service/reports/` and `ai-service/AgriSense_Crop_Intelligence/`.

### Component A — Crop, Yield, Fertilizer, and Irrigation Intelligence
Located in `ai-service/AgriSense_Crop_Intelligence/` and exposed via `POST /crop-intelligence/recommend` (`ranking_engine.py`):
- **Datasets Audited & Partitioned:**
  1. *India District Crop Dataset (1997–2015)* (`34,903` dominant crop rows across `652` districts & `34` states; `crop_long_1997_2015.csv` with `246,091` rows enriched via GODL, ISRIC SoilGrids 2.0, and NASA POWER).
  2. *Kaggle `Crop_recommendation.csv`* (`2,200` rows, 22 crops, 7 NPK/climate features) preserved strictly as an isolated secondary benchmark (`kaggle_npk_baseline_model.pkl`) rather than mixed with district data.
  3. *Google Drive Auxiliary CSVs:* Systematic compatibility auditing (`dataset_compatibility_report.json`) uncovered misaligned Drive filenames (`dataset1` contained Irrigation Need `10k` rows; `dataset2` contained synthetic Fertilizer `100k` rows with ~14.3% uniform class priors; `dataset3` contained `1M` synthetic global yield rows with 231 negative yields—sampled to 120k positive rows and strictly quarantined from Indian training; `dataset4` lacked crop/geography/date keys and was **excluded**).
- **Models & Composite Ranking:** Benchmarked `RandomForest` [23], `XGBoost` [24], `LightGBM` [25], `CatBoost` [26], and `MLP` on **chronological split (`1997–2011` train, `2012–2015` test)** and **GroupKFold district CV**, explained via SHAP (`TreeExplainer`). `RandomForest` was selected for `Model A-India` (Crop Recommendation, 32 classes) and `Model B-India` (Yield), `CatBoost` for `Model D` (Irrigation), and `LightGBM` for `Model C` (Fertilizer—disabled cleanly as `unavailable_missing_npk` whenever user N/P/K is absent). `ranking_engine.py` blends `0.35` suitability probability, `0.25` expected yield, `0.20` DES historical prevalence, `0.12` climate/water compatibility, and `0.08` soil alignment while rendering observed DES history and ML predictions in distinct JSON blocks.

### Component B — Commodity Price Forecasting Pipeline & Forensic Audit
Located under `ai-service/src/forecasting/` (`stage2–5` pipelines) and `api/routes/market.py`:
- **Forensic Reject of Prior Overfit:** An automated forensic audit (`forecasting_revalidation.json`, 2026-11-04) proved that an earlier Ridge score (`R² = 0.9999`, `MAE = 0.33`) on `agrisense_cleaned_dataset.csv` (520 rows) stemmed from synthetic curve interpolation where Tomato and Potato daily price changes exhibited exact collinearity (`cross_commodity_delta_correlation = 1.0`, `lag-1 autocorr = 0.9362`). That metric was formally rejected.
- **Revalidated Multi-Horizon & Stage 5 Pipeline:** Re-evaluated on authentic **AGMARKNET + Karnataka APMC** time series across horizons **1, 3, 7, 14, and 30 days** (`Ridge`, `RandomForest`, `XGBoost`, `LightGBM`, `CatBoost`, `LastObservationBaseline`, `SeasonalNaiveBaseline`). Stage 5 further trained `stage5-v1` (60 LightGBM `exp_b_price_calendar` models across Tomato, Potato, Onion, Wheat, and Paddy × 4 horizons × 3 calendar target definitions), ARIMA autoregressive baselines, PyTorch `temporal_lstm` / `temporal_gru` [28] experiments, and Ridge/Inverse-MAE meta-ensembles with strict **2026 holdout protection**.
- **Runtime Governance Gate:** `POST /forecast` enforces >= 31 fresh (`<= 30 days`) official quintal observations **and** looks up an `APPROVED` baseline-superior registry record (`model_mae < baseline_mae`, `model_rmse < baseline_rmse`, valid SHA-256) in `provenance/model_registry.json`. Because `provenance/model_registry.json` holds zero approved market forecasting records yet, `/forecast` deterministically returns `HTTP 503`.

### Component C — Plant Disease Detection & Visual Explainability (Grad-CAM)
Implemented in `ai-service/src/disease_detection/inference/predict.py` (`DiseasePredictor`):
- **Model & Preprocessing Contract:** Uses **`plant_disease_efficientnetb4.h5`** (`98,030,480` bytes, SHA-256 `4f34b8da5c996362a6d20582a090f1f9a67926e591922156a780046c66493fed`, MIT license, upstream `liriope/PlantDiseaseDetection`), comprising an **EfficientNet-B4** [7], [11] backbone + GlobalAveragePooling + Dense(256, ReLU) + Dropout + 38-class Softmax (**18,142,597 parameters**). Inputs undergo a `40M`-pixel bomb check, RGB conversion, **PIL nearest-neighbor resize to `380x380`**, and `0–255` float feed into EfficientNet's built-in rescaling layer on CPU (`/CPU:0`).
- **Fail-Closed Registry & Legacy Contrast:** `provenance/model_registry.json` marks this artifact `CANDIDATE` (blocking default inference with `HTTP 503` unless `AGRISENSE_ALLOW_CANDIDATE_DISEASE_MODEL=true` is opted in), noting that upstream 97.66% claims used a 5% validation generator without an independent field test set. Earlier tiny-subset experiments with `MobileNetV3-Small` [8] (`418` train images, 3 epochs -> `2.63%` test accuracy) are retained in reports solely as historical baseline documentation.
- **Deduplicated Transfer Verification:** `src/disease_detection/training/efficientnetb4_transfer.py` inspected **Dataset1** (`35,725` valid images across 23 classes of Apple, Corn, Pepper, Potato, Tomato), deduplicated augmented/duplicate families by filename pattern + SHA-256 into **27,294 representative images** (`19,095` train / `4,097` val / `4,102` test), benchmarked the 38-class checkpoint (`95.27%`), and evaluated an isolated frozen-backbone head optimized with Adam [14] (`98.07%` test accuracy, temperature-scaled ECE `0.0054`).
- **Confidence Calibration & Grad-CAM:** Computes target-class gradients wrt final `efficientnetb4` conv activations (`Dropout(..., training=False)`), blends (`0.6` original + `0.4` jet heatmap) into PNG base64 [13], and enforces confidence verification flags below `0.85`.

### Component D — Multilingual RAG Chatbot & Safety Guardrails
Implemented across `ai-service/src/rag/` and `ai-service/src/llm/`:
- **Embeddings & Collections:** Primary collection **`agrisense_bge_m3_v3`** (`hnsw:space: cosine`) uses **`BAAI/bge-m3`** (`SentenceTransformer`, 1024-dim L2-normalized vectors, `max_seq_length <= 512`) [37] indexing 33 curated ICAR/UAS advisory documents (`agrisense_bge_fallback_v1` mirrors offline dense vectors). A legacy 128-dim MD5 hashing collection (`agricultural_advisories`, 5 docs) exists separately for backward compatibility; **no BM25 sparse index is active** (dense cosine retrieval + `+0.12` crop-token boost).
- **Security & Chemical Safety (`safety.py`):** Intercepts direct jailbreaks/cross-tenant probes via `INJECTION_PATTERNS`, blocks banned/hazardous chemical queries (Endosulfan, Monocrotophos, Phorate, Methyl Parathion) with bilingual EN/KN refusals, and wraps retrieved evidence inside `<UNTRUSTED_RETRIEVED_EVIDENCE>` delimiters after stripping indirect directive overrides (`INDIRECT_DOC_OVERRIDE_PATTERN`).
- **Generation Backends:** `LocalRAGInferenceEngine` prioritizes **Ollama (`gemma3:4b`)** at `127.0.0.1:11434` (`temperature=0.2`, `num_ctx=2048`), falling back explicitly (`fallback_used=True`) to `OfflineAgronomicSynthesizer` (structured citation synthesis in EN/KN/HI); NestJS `GeminiService` offers alternate cloud synthesis when configured.

### Component E — Farmer Document Intelligence & OCR
Implemented in `ai-service/src/documents/document_extractor.py` and `api/routes/documents.py`:
- Accepts `text/plain` (UTF-8), `image/jpeg`/`image/png` (`<= 80M` pixels, EXIF transpose -> Tesseract OCR `--psm 6`), and `application/pdf` (`pypdf`, `<= 200` pages; triggers **PyMuPDF `fitz`** `2x` rendering + Tesseract OCR on scanned pages yielding `< 24` native chars, capped at `50` OCR pages and `500,000` characters under `<= 10 MB` payload).
- Private document vector indexing (`POST /api/rag/private-documents/index`) chunks text (`<= 600` words, `80`-word overlap), deduplicates via SHA-256, binds `owner_id`, and stays fail-closed (`HTTP 423 Locked`) unless both `PRIVATE_DOCUMENT_RAG_ENABLED=true` and `AGRISENSE_A10_04_TENANT_ISOLATION_VERIFIED=true`.

### Comparison of Implemented AI/ML Models Across AgriSense (Table 4.8)

| Domain Task | Candidate Models Evaluated | Selected / Active Architecture | Input Representation | Target / Output | Validation Strategy | Runtime Status & Registry State |
|---|---|---|---|---|---|---|
| **Crop Recommendation (`Model A-India`)** | `RandomForest`, `XGBoost`, `LightGBM`, `CatBoost`, `MLP`, Season-Mode Baseline | **RandomForest** | 25 SoilGrids/NASA POWER features + season (`34,270` rows) | 32 Indian crop classes + Top-K probs | Chronological `2012–2015` holdout + 5-fold District `GroupKFold` | Implemented (`.pkl` stored via Git LFS) |
| **Crop Yield Estimation (`Model B-India`)** | `RandomForest`, `XGBoost`, `LightGBM`, `CatBoost`, Crop-Season Median | **RandomForest** | District crop-season soil & climate features (`174,218` rows) | Yield (`t/ha`) | Chronological holdout (`n=27,329`) + District `GroupKFold` | Implemented (`.pkl` stored via Git LFS) |
| **Fertilizer (`Model C`) & Irrigation (`Model D`)** | `RandomForest`, `LightGBM`, `XGBoost`, `CatBoost` | **LightGBM** (`Model C`), **CatBoost** (`Model D`) | Drive synthetic tabular NPK/humidity/moisture (`100k` / `10k` rows) | 7 Fertilizers / 3 Irrigation classes (`High/Med/Low`) | Stratified holdout (`Model D` balanced weights) | Active binaries (`Model C` skipped if NPK missing) |
| **Plant Disease Detection** | `MobileNetV3-Small` (legacy 3-epoch), `EfficientNet-B4` (38-cl upstream), `EfficientNet-B4` frozen head (23-cl) | **EfficientNet-B4** (38 classes, 18.14M params) + Grad-CAM | `380x380` RGB nearest-neighbor `[0, 255]` leaf photo | 38 PlantVillage classes + confidence tier + heatmap PNG | Source-family/SHA-256 grouped split on Dataset1 (`27,294` groups) | **`CANDIDATE`** in `model_registry.json` (requires opt-in flag; else `503`) |
| **Commodity Price Forecasting** | `Ridge`, `RandomForest`, `XGBoost`, `LightGBM`, `CatBoost`, `ARIMA`, `LSTM`/`GRU`, Ensembles | **Ridge** (best revalidated MAE) & 60 **LightGBM** (`stage5-v1`) | Lag/rolling prices, calendar, arrivals, spatial weather | Modal spot price (INR/qtl) horizons `1, 3, 7, 14, 30` d | Temporal splits + protected 2026 final holdout | Offline Stage 5 `VALIDATED`; runtime `/forecast` fails closed (`503`) awaiting `APPROVED` registry |
| **Multilingual Advisory RAG** | Legacy 128-dim MD5 (`agricultural_advisories`) vs. `BAAI/bge-m3` (`agrisense_bge_m3_v3`) + Ollama/Offline | **`BAAI/bge-m3`** (`1024-d` cosine) + **Ollama `gemma3:4b`** / Offline Synth | EN/KN farmer query + tenant-filtered Chroma context | Cited ICAR/UAS advisory or honest abstention | Phase 8 19-case EN/KN benchmark (`retrieval`, `faithfulness`, `abstention`) | **ACTIVE & VERIFIED** (`100%` pass offline synthesis) |

---

## 4.6 External API and Provider Integrations

Every external provider wrapper (`backend/src/integrations/`) inherits resilient retry/backoff policies and timeout guards (`BaseHttpClient`, `RetryService`) without bundling secret credentials into source control.

### External Provider & Integration Matrix (Table 4.9)

| Provider / Service | Protocol & Adapter (`backend/` or `ai-service/`) | Data / Function Exchanged | Security & Config Dependency | Current Operational Status |
|---|---|---|---|---|
| **OpenWeatherMap** | REST HTTPS (`OpenWeatherClient`) | Current meteorology & multi-day parcel forecasts | `OPENWEATHER_API_KEY` env config | **Implemented; Not Live-Verified** (requires live API key & egress) |
| **data.gov.in OGD AGMARKNET** | REST HTTPS (`DataGovAgmarknetDataSource`) | Daily commodity prices, mandi yard arrivals (`INR/qtl`) | `AGMARKNET_API_KEY` env config | **Implemented; Verified with Configured Key** (stores raw provenance) |
| **Mandi API (Secondary)** | REST HTTPS (`MandiApiDataSource`, `10-min` cache) | Commodity modal/min/max prices across Karnataka & peers | `MARKET_DATA_SOURCE=mandi-api` | **Implemented; Not Live-Verified** (rate-limited `100 req/15 min`) |
| **ISRIC SoilGrids v2.0** | REST HTTPS (`SoilGridsClient`) | 250 m soil pH, SOC, nitrogen, clay/sand/silt, bulk density | Public REST + `180-day` PG cache | **Implemented; Not Live-Verified** (overridden by manual Lab SHC) |
| **NASA POWER / Open-Meteo ERA5** | Python batch scripts (`acquire_historical_weather.py`) | Gridded historical daily precipitation, $T_{\min}/T_{\max}$, solar radiation | Public endpoints (HTTP 429 throttled on >10 chunks) | **Offline Batch Completed Partially** (10/45 locations fetched, 54,790 rows) |
| **Google OAuth 2.0** | OAuth Authorization Code (`GoogleStrategy`) | User authentication & account linking (`/settings/connections`) | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, callback URI | **Implemented; Not Live-Verified** (requires Google Console client setup) |
| **Google Gemini API** | HTTPS REST (`GeminiService`) | Multimodal disease explanation & farm context chat | `GEMINI_API_KEY` | **Implemented; Not Live-Verified** |
| **Ollama Local LLM** | Local HTTP `127.0.0.1:11434` (`OllamaClient`) | Local LLM (`gemma3:4b`) generation & SSE streaming | Local Ollama daemon + pulled weights | **Optional; Auto-Fallback to `OfflineAgronomicSynthesizer`** |
| **Meta WhatsApp Cloud API** | `NotificationProvider` interface (`notifications/`) | Primary conversational alerts & daily farm digests | Meta Business token, WABA ID, approved EN/KN templates | **BLOCKED** (Credentials & templates not provisioned) |
| **Twilio SMS (DLT India)** | `NotificationProvider` interface (`notifications/`) | Fallback SMS notifications on WhatsApp failure/no-opt-in | Twilio SID/Token + Indian DLT Entity/Template IDs | **BLOCKED** (Credentials & DLT headers not provisioned) |
| **Google Earth Engine / Sentinel-2** | `VegetationService` stubs | Field NDVI vegetation health time series | GEE Service Account | **Partially Implemented / Planned** (stubs only) |

---

## 4.7 Notification Architecture & Channel Governance

The notification engine (`backend/src/notifications/`) separates scheduling, consent verification, and channel dispatch cleanly to uphold compliance:

1. **Consent & Preference Ledger (`08_notifications.sql`):** Farmers configure quiet hours, digest schedules, preferred categories (weather alerts, calendar reminders, market alerts, disease alerts), and explicit opt-in flags separately for WhatsApp and SMS inside `notification_preferences` and immutable timestamped `notification_consents` audit rows.
2. **Idempotent Job Scheduling (`DailyDigestSchedulerService` & `NotificationEventsService`):** Generates `pending` `notification_jobs` keyed cleanly to avoid duplicate daily digests per timezone (`Asia/Kolkata`) alongside immediate event triggers from calendar updates.
3. **Atomic Worker Dispatch & Channel Fallback (`NotificationDispatcherService`):** Polls `pending` and `retry_pending` jobs every configurable interval (`60,000 ms` default), recovers crashed `processing` locks older than `5 minutes` (`recoverStaleProcessingJobs`), claims jobs atomically in SQL (`UPDATE ... WHERE execution_status IN ('pending','retry_pending')`), normalizes Indian mobile digits via `normalizeE164Phone` (`+91`), builds EN messages (`buildDigestMessage`, `buildAlertMessage`, `buildCalendarUpdateMessage`—Kannada disabled pending verified templates), attempts **WhatsApp-first** delivery, falls back to **SMS** when policy allows, logs every attempt in `notification_attempts`, and schedules exponential retries before terminal failure.

### Figure 4.5 — Notification State Machine, Retry Backoff, and Channel Fallback Architecture Specification
- **States:** `PENDING` -> `PROCESSING` *(atomic claim)* -> `SENT` *(provider 2xx ACK)* OR `RETRY_PENDING` *(provider error/timeout, exponential `nextRetryAt`)* OR `FAILED` *(max retries / revoked consent / missing provider)*; crashed workers transition `PROCESSING (>5 min)` -> `RETRY_PENDING`.
- **Policy Branch:** `Check Consent & Quiet Hours -> WhatsApp Consented? -> Try WhatsApp -> Failed/Unconsented? -> Try SMS -> Log notification_attempts`.

---

## 4.8 Hardware and Software Requirements

### Hardware & Software Stack Specification (Table 4.10)

| Environment Tier | Observed Development / Benchmark Spec (`evaluation_report.json` & Repo) | Minimum Recommended Production Spec |
|---|---|---|
| **Processor / Compute** | 16-Core x86_64 CPU (local CPU execution mode; `cuda_available: false`, `vram_gb: 0.0`) | 4+ vCPU (Web/Backend), 8+ vCPU or GPU (AI Microservice w/ `BAAI/bge-m3` & `EfficientNet-B4`) |
| **Memory (RAM)** | `15.7 GB` System RAM (`BGE-M3` + `EfficientNet-B4` preload footprint ~3–4 GB RSS) | `8 GB` min (`16 GB` recommended for preloaded neural embeddings + vision TF runtime) |
| **Storage** | Windows NTFS (~10.3 GB observed free space; Git LFS models + Parquet + ChromaDB + raw market lake) | `50+ GB` SSD (for raw APMC archives, Chroma vector store, PostgreSQL WAL, uploaded PDFs) |
| **Operating System** | Windows 11 (`10.0.26300`), GitHub Actions Ubuntu Runners (CI) | Linux (Ubuntu 22.04/24.04 LTS) or Windows Server 2022 |
| **Frontend Runtime** | Node.js LTS, React `19.2.7`, TypeScript `~6.0.2`, Vite `8.1.0`, Tailwind CSS `3.4.0`, Leaflet `1.9.4`, Recharts `3.9.0` | Static bundle served behind Nginx / CDN over TLS |
| **Backend Runtime** | NestJS `11.0.1`, TypeORM `1.0.0` (`pg 8.22.0`), Mongoose `9.7.2`, Passport JWT & OAuth20 | Node.js `20/22 LTS`, PM2 / systemd process supervision |
| **AI Microservice Runtime** | Python `3.13.2` (`3.11+`), FastAPI, Uvicorn, `tensorflow 2.20`, `tf-keras 2.20`, `scikit-learn >=1.3`, `lightgbm >=4.1`, `xgboost >=2.0`, `catboost >=1.2`, `chromadb >=0.4.22`, `sentence-transformers 3–5.x`, `pypdf`, `PyMuPDF`, `pytesseract`, `shap` | Isolated Python virtualenv + Tesseract OCR binary (`eng` language pack) |
| **Databases** | PostgreSQL + PostGIS extension (`SRID 4326`), MongoDB, ChromaDB persistent directory | Managed PostgreSQL/PostGIS + MongoDB replica set + persistent NVMe volume for ChromaDB |

---

## 4.9 Consolidated Repository Implementation Summary

As established in detail in `00_REPOSITORY_IMPLEMENTATION_AUDIT.md` (Table `0.1`), AgriSense exhibits genuine end-to-end engineering across core domain modules while transparently gating unverified or credential-blocked subsystems:
- **Continuous Integration (`.github/workflows/ci.yml`):** Automated offline GitHub Actions workflows verify frontend TypeScript/Vite compilation, backend NestJS compilation + unit/integration Jest specs, and AI-service `pytest` pipelines on push/PR.
- **Deployment Packaging Gap:** Neither `Dockerfile`s nor `docker-compose.yml` exist in the checked-in repository (`NOT IMPLEMENTED`). All three tiers run as standalone local/host services (`Vite`/`dist`, `NestJS dist/main.js`, `uvicorn main:app`), identifying containerization and managed secret injection as the top infrastructure milestone for Phase III/production rollout.
