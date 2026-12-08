# 06 — Chapter V: Working Model / Results and Discussion

---

## 5.1 Implemented Working System Summary

AgriSense operates as a three-tier full-stack platform whose core services (`frontend`, `backend`, and `ai-service`) have been implemented, built, and verified across modular integration and unit suites. Where subsystems rely on external vendor credentials (Meta WhatsApp Cloud API, Twilio SMS DLT, live Google Earth Engine NDVI, or explicit `APPROVED` model promotion records in `provenance/model_registry.json`), the implemented runtime intentionally fails closed or flags unavailability transparently instead of manufacturing synthetic telemetry.

---

## 5.2 Farmer Onboarding, Authentication, and Profile Management

- **Implemented Capability:** Local JWT authentication (`POST /auth/login`, `/auth/register`) and Google OAuth 2.0 callback routes (`/auth/google`, `/auth/google/callback`, frontend `/oauth-callback`) support both **Farmer** and **Buyer** accounts. On authenticated sign-in, `AuthService` synchronizes localized profile/region settings and updates dashboard market caches (`demo.farmer@agrisense.test` seeded with realistic Karnataka farmer data).
- **Discussion:** Separating `token_version` inside `users` allows immediate cross-device session invalidation upon password updates or account security resets under `/settings`. End-to-end Google OAuth sign-in depends on deployment OAuth console client secrets and callback URI registration (`IMPLEMENTED BUT NOT LIVE-VERIFIED`).

---

## 5.3 Land Parcel Geospatial Mapping and Weather/Soil Profiles

- **Implemented Capability:** Farmers define polygonal boundaries (`geometry(Polygon, 4326)`) and point coordinates (`GEOGRAPHY(POINT, 4326)`) backed by PostGIS GIST spatial indexes (`farmer_land_parcels`). Regional boundary containment (`administrative_boundaries`) maps parcels to district histories, while `SoilIntelligenceService` resolves properties along the **Lab Soil Health Card -> 180-day `parcel_soil_cache` -> Live ISRIC SoilGrids v2.0** cascade. Weather pages display forecast and historical weather envelopes fetched through `OpenWeatherClient` and archived station records.
- **Discussion:** Conflict logging (`conflictingMeasurements[]`) preserves historical laboratory readings when multiple field tests disagree with SoilGrids 2.0 estimates—avoiding silent overwrites. Historical Open-Meteo ERA5 batch acquisition succeeded on 10 of 45 locations (`54,790` daily rows) before encountering HTTP 429 upstream rate-limiting, motivating staggered batch scheduling for future nationwide backfills.

---

## 5.4 Crop Recommendation Model Evaluation and Ranking

All supervised tabular learners in `ai-service/AgriSense_Crop_Intelligence/` were evaluated on strict **chronological holdouts** and **spatial district GroupKFold cross-validation** rather than naive random splits (`evaluation_report.json`, executed `2026-12-08`, CPU 16-core Windows 11, runtime `512.54 s`).

### Crop Recommendation, Yield, Fertilizer, and Irrigation Benchmark Results (Table 5.1)

| Task & Dataset | Evaluation Split | Model | Accuracy / R² | Macro-F1 / RMSE | Additional Metric (Top-K / MAE / Group CV) | Selected? |
|---|---|---|---|---|---|---|
| **Model A-India: Crop Rec.** (`34,270` rows, 32 classes) | Chronological `2012–2015` (`n=5,187`) | `season_mode_baseline` | Acc `0.5458` | Macro-F1 `0.0638` | Weighted-F1 `0.3960` | Baseline |
| — | — | **RandomForest** | **Acc `0.7631`** | **Macro-F1 `0.5813`** | **Top-3 `0.9404`**, Top-5 `0.9668`; Group CV `0.6956 ± 0.0054`; Karnataka `0.5739` | **Selected** |
| — | — | `XGBoost` | Acc `0.7671` | Macro-F1 `0.5898` | Top-3 `0.9318`; Group CV `0.6848 ± 0.0073` | Benchmarked |
| — | — | `LightGBM` | Acc `0.7688` | Macro-F1 `0.5854` | Top-3 `0.9289`; Group CV `0.5438 ± 0.1968` | Benchmarked |
| — | — | `CatBoost` | Acc `0.7419` | Macro-F1 `0.5541` | Top-3 `0.9304`; Group CV `0.6664 ± 0.0076` | Benchmarked |
| — | — | `MLP` | Acc `0.7176` | Macro-F1 `0.4989` | Top-3 `0.9167` | Benchmarked |
| **Model B-India: Yield** (`174,218` rows, 25 crops) | Chronological (`n=27,329`) | `crop_season_median` | R² `0.7729` | RMSE `6.3822` | MAE `1.9138` t/ha, MAPE `52.63%` | Baseline |
| — | — | **RandomForest** | **R² `0.9004`** | **RMSE `4.2275`** | **MAE `1.1908` t/ha**, MAPE `44.39%`; Group CV R² `0.8669` | **Selected** |
| — | — | `XGBoost` | R² `0.8946` | RMSE `4.3492` | MAE `1.2092` t/ha; Group CV R² `0.8737` | Benchmarked |
| — | — | `LightGBM` | R² `0.8919` | RMSE `4.4046` | MAE `1.2689` t/ha; Group CV R² `0.8735` | Benchmarked |
| — | — | `CatBoost` | R² `0.8791` | RMSE `4.6573` | MAE `1.4229` t/ha; Group CV R² `0.8698` | Benchmarked |
| **Auxiliary Global Yield** (`120k` Drive sample) | Holdout (`n=24,000`) | `LightGBM` | R² `0.9114` | RMSE `0.5025` | MAE `0.4016` (quarantined from India training) | Auxiliary only |
| **Model C: Fertilizer** (`100k` Drive, 7 classes) | Holdout split | **LightGBM** | **Acc `0.1477`** | **Macro-F1 `0.1472`** | Top-3 `0.4303` (uniform synthetic ~14.3% prior; skipped without lab NPK) | Selected (guarded) |
| **Model D: Irrigation** (`10k` Drive, 3 classes) | Holdout (balanced) | **CatBoost** | **Acc `0.9995`** | **Macro-F1 `0.9973`** | Recall-macro `0.9996`, Top-3 `1.0` | **Selected** |

### Discussion
- Although `LightGBM` (`0.7688`) and `XGBoost` (`0.7671`) scored marginally higher Top-1 accuracy on chronological holdout than `RandomForest` (`0.7631`), `RandomForest` delivered the **highest spatial district GroupKFold stability (`0.6956 ± 0.0054`)** vs. `LightGBM` (`0.5438 ± 0.1968`) and the highest **Top-3 accuracy (`0.9404`)**, validating its selection for unseen Karnataka taluks/districts.
- **SHAP Explainability Findings:** `TreeExplainer` top global features for crop recommendation were `season_Rabi` (`0.01081`), `rainfall_season_share` (`0.00828`), `season_Whole Year` (`0.00765`), `temp_min_c` (`0.00640`), `temp_mean_c` (`0.00402`), `soil_ph_h2o_0_30cm` (`0.00268`), and `soil_total_n_g_kg_0_30cm` (`0.00260`).
- **Honest Fertilizer Disclosure:** Detecting ~14.3% near-uniform random accuracy across all 4 classifiers on the 100k fertilizer dataset prevented blind overclaiming; runtime `ranking_engine.py` explicitly returns `unavailable_missing_npk` whenever farmer NPK values are absent.

---

## 5.5 Crop Calendar Lifecycle and Transactional Revisions

- **Implemented Capability:** Crop planting schedules (`farmer_crops`) generate actionable task checklists (`calendar_events`) supporting task creation, completion (`PENDING -> COMPLETED`), rescheduling, and cancellation. Adverse weather warnings or agronomic adjustments route through `calendar_update_requests` into transactional `calendar_revisions` (`27_transactional_calendar_revisions.sql`).
- **Discussion:** Immutable revision trails protect farmers against silent overwriting of sowing dates or spray intervals while decoupling schedule mutations cleanly from external messaging channel failures.

---

## 5.6 Plant Disease Detection Performance, Calibration, and Grad-CAM

Vision model evaluation in AgriSense spans three historical and current verification stages documented in `ai-service/reports/`:
1. **Legacy Subset Experiment (`MobileNetV3-Small`, `disease_model_evaluation.json`):** Trained for 3 epochs on a tiny verified subset (`418` train / `76` val / `114` test across 38 classes -> **2.63% test accuracy**, `0.0013` macro-F1), proving lightweight models fail cleanly under few-shot imbalance without pretrained transfer scaling.
2. **Baseline 38-Class Checkpoint (`plant_disease_efficientnetb4.h5`) on Grouped Dataset1:** Source-family and SHA-256 deduplication grouped `35,725` valid images (`256x256`) into `27,294` non-overlapping sample groups (`19,095` train / `4,097` val / `4,102` test across 23 folders of Apple, Corn, Pepper, Potato, Tomato). Evaluating the pinned 38-class checkpoint without retraining established **95.27% test accuracy**.
3. **Isolated Transfer Head Experiment (`efficientnetb4_dataset1_head_only`):** Freezing the 1,792-dim EfficientNet-B4 backbone features (`0.0995 s/img` feature extraction CPU) and training only a `Dense(256, ReLU, L2=1e-4) -> Dropout(0.30) -> Dense(23, Softmax)` head reached **98.07% test accuracy** (`0.9769` macro-F1, `0.2619 s/img` CPU latency).

### Plant Disease Detection Evaluation & Calibration Summary (Table 5.2)

| Model Configuration | Evaluation Set | Accuracy | Macro Precision / Recall / F1 | Uncalibrated ECE (15-bin) / Brier / NLL | Temperature-Scaled ($T$) ECE / NLL |
|---|---|---|---|---|---|
| `MobileNetV3-Small` (legacy 3 epochs) | Tiny subset (`n=114`, 38 cls) | `0.0263` (`2.63%`) | `0.0007` / `0.0263` / `0.0013` | Not computed | Not computed |
| **EfficientNet-B4 (38-cl Upstream Pinned)** | Dataset1 grouped Val (`n=4,097`) | `0.9514` (`95.14%`) | `macro_f1 = 0.9436` *(23-cl scope)* | — | — |
| **EfficientNet-B4 (38-cl Upstream Pinned)** | Dataset1 grouped Test (`n=4,102`) | **`0.9527` (`95.27%`)** | **`0.9556` / `0.9408` / `0.9470`** *(23-cl scope)* | `0.0102` / `0.0696` / `0.1427` | **$T=0.8648$: ECE `0.0035`**, NLL `0.1405` |
| **EfficientNet-B4 Frozen Head (23-cl)** | Dataset1 grouped Val (`n=4,097`) | `0.9761` (`97.61%`) | `macro_f1 = 0.9738` | — | — |
| **EfficientNet-B4 Frozen Head (23-cl)** | Dataset1 grouped Test (`n=4,102`) | **`0.9807` (`98.07%`)** | **`0.9773` / `0.9768` / `0.9769`** | `0.0118` / `0.0295` / `0.0588` | **$T=0.7936$: ECE `0.0054`**, NLL `0.0533` |

### Discussion & Registry Gate
- Temperature scaling drops Expected Calibration Error (ECE) on the 38-class baseline to `0.0035`, validating confidence thresholds (`>= 0.85` high, `0.60–0.85` moderate, `< 0.60` uncertain).
- **Critical Limitation:** Because grouped Dataset1 shares lab backgrounds with PlantVillage (`ood_evaluation.status = "not_evaluated"`), these metrics verify discrimination inside controlled leaf imagery rather than uncontrolled field photography (`PlantDoc` external subset only audited for 47 domain-shift images). Hence runtime registry keeps `plant_disease_efficientnetb4.h5` as `CANDIDATE` requiring opt-in rather than silent autonomous diagnosis.

---

## 5.7 Market Intelligence Ingestion and Forecasting Revalidation

Wholesale market ingestion (`DataGovAgmarknetDataSource` + `MandiApiDataSource` -> `MarketNormalizationService` -> MongoDB `market_prices_v2`) preserves raw payloads, avoids synthetic zero arrivals when vendor records omit quantities, and enforces compound deduplication keys.

### Commodity Price Forecasting Revalidation & Stage 5 Holdout Metrics (Table 5.3)

#### Part A — Revalidated Multi-Horizon Benchmark (`forecasting_metrics_by_horizon.csv`, Volatile APMC/AGMARKNET Series)

| Horizon | `Ridge` (MAE / RMSE / sMAPE) | `CatBoost` (MAE / RMSE / sMAPE) | `LightGBM` (MAE / RMSE / sMAPE) | `XGBoost` (MAE / RMSE / sMAPE) | `RandomForest` (MAE / RMSE / sMAPE) | `LastObs` Baseline (MAE / RMSE) | `SeasonalNaive` Baseline (MAE / RMSE) |
|---|---|---|---|---|---|---|---|
| **1 day** | **`71.77` / `151.93` / `5.58%`** | `284.46` / `516.37` / `17.95%` | `270.26` / `502.00` / `16.89%` | `271.61` / `507.68` / `16.94%` | `280.48` / `534.58` / `17.65%` | `461.44` / `640.34` | `478.96` / `666.80` |
| **3 days** | **`100.87` / `199.59` / `7.65%`** | `297.58` / `526.82` / `19.14%` | `311.16` / `547.27` / `20.41%` | `316.59` / `554.56` / `20.82%` | `332.12` / `593.82` / `22.14%` | `554.98` / `780.57` | `497.85` / `700.84` |
| **7 days** | **`150.72` / `270.65` / `11.18%`** | `332.04` / `556.13` / `22.23%` | `354.42` / `590.42` / `24.39%` | `352.62` / `587.29` / `24.22%` | `335.00` / `567.75` / `22.92%` | `456.43` / `628.15` | `517.16` / `728.05` |
| **14 days** | **`228.46` / `369.02` / `16.70%`** | `364.04` / `582.14` / `25.29%` | `369.88` / `604.12` / `26.04%` | `364.71` / `600.14` / `25.40%` | `356.10` / `589.38` / `24.94%` | `506.90` / `719.18` | `526.67` / `737.51` |
| **30 days** | **`374.02` / `514.97` / `27.02%`** | `399.89` / `614.40` / `28.83%` | `423.12` / `631.30` / `31.55%` | `411.47` / `626.53` / `30.46%` | `411.91` / `644.86` / `31.36%` | `505.19` / `713.59` | `548.20` / `767.43` |

*(Errors reported in INR/quintal; `RandomForest`, `XGBoost`, `LightGBM`, `CatBoost`, and `Ridge` also benchmarked inference latency—`optimization_benchmark.json` confirmed native `CatBoostRegressor` at **`0.6243 ms` mean / `1.1544 ms` P95 latency** and `1,594 inf/sec`.)*

#### Part B — Stage 5 Validation (`stage5_baseline_experiment_results.csv`, `deep_learning_results.csv`, `ensemble_results.csv`, & `2026_final_holdout`)

- **Tomato h=1 (`n=30,000` validation):** `arima_autoregressive` achieved MAE `114.89` (`R²=0.8959`), `last_observation_baseline` `108.94` (`R²=0.8817`), `lightgbm` (`exp_b_price_calendar`) `121.06` (`R²=0.8766`), `stacking_meta_ridge_ensemble` `112.74` (`R²=0.8671`, `n=15,000`), while PyTorch sequence experiments (`temporal_lstm` MAE `1549.46`, `R²=-4.775`; `temporal_gru` MAE `1550.33`, `R²=-4.7804`) collapsed due to non-stationary price level extrapolation and remain non-deployed.
- **2026 Protected Holdout (1-Day `LightGBM`, `stage5_final_holdout_evaluation.csv`):** `Tomato` (`n=4,559`) **R²=`0.7794`**, WAPE `12.74%`, MAE `276.56`; `Paddy` (`n=2,097`) R²=`0.3293`, MAE `461.89`; `Potato` (`n=4,426`) R²=`0.0620`, MAE `777.30`; `Onion` (`n=5,356`) **R²=`-0.2343`**, MAE `752.14`; `Wheat` (`n=4,681`) **R²=`-3.5623`**, MAE `411.51`.
- **Critical Insight:** Because volatile horticultural prices follow random-walk drift closely at $h=1$ and undergo sharp structural shifts across years, tree-based GBDT models frequently lose to linear Ridge or persistence baselines (`RMSE` / `R²` gate). Hence keeping runtime `/forecast` fail-closed (`HTTP 503`) until baseline-beating approval exists represents a vital engineering safeguard.

---

## 5.8 AI Chatbot, Multilingual RAG Evaluation, and Safety Enforcement

### Phase 8 Bilingual RAG Evaluation Results (`phase8_rag_evaluation.json`, Table 5.4)

*(Evaluated `2026-12-08T07:44:30Z` on `agrisense_bge_m3_v3`, `33` curated documents, `BAAI/bge-m3` 1024-dim neural dense embeddings, `mode="offline_synthesizer"`.)*

| Language / Subset | Test Cases | Overall Pass Rate | Retrieval Recall | Mean Top Relevance Score | Citation Correctness | Faithfulness Rate | Abstention Accuracy |
|---|---|---|---|---|---|---|---|
| **English (`en`)** | 10 | **`100.0%` (`1.0`)** | `1.0` | `0.6684` | `1.0` | `1.0` | `1.0` |
| **Kannada (`kn`)** | 9 | **`100.0%` (`1.0`)** | `1.0` | **`0.6866`** | `1.0` | `1.0` | `1.0` |
| **Combined (`all`)** | **19** | **`100.0%` (`1.0`)** | **`1.0`** | **`0.6775`** | **`1.0`** | **`1.0`** | **`1.0`** |

*(By contrast, the legacy 128-dim MD5 hashing collection `agricultural_advisories` over 5 documents scored `60.0%` Top-1 precision across 20 queries in `rag_evaluation.json` — validating the substantial upgrade achieved by `BAAI/bge-m3`.)*

### Safety & Isolation Discussion
Automated pytest security suites (`test_phase8_rag_security_and_eval.py`, `test_rag_ingestion_auth.py`) verify prompt-injection interception, banned chemical blocking (Endosulfan/Monocrotophos/Phorate), indirect injection wrapper sanitization (`<UNTRUSTED_RETRIEVED_EVIDENCE>`), caller-scoped conversation deletion, and strict private-document `owner_id` isolation.

---

## 5.9 Farmer Document Extraction and OCR Boundaries

- **Implemented Capability:** `POST /documents/upload` -> `/api/documents/extract` parses TXT, JPEG/PNG, and native/scanned PDFs (`pypdf` + `PyMuPDF 2x` + `pytesseract`), enforces 10 MB upload / `80M`-pixel / `50`-OCR-page / `500,000`-character caps, and preserves per-page OCR confidence telemetry in `farmer_documents`.
- **Isolation Boundary:** Private vector chunk indexing (`POST /api/rag/private-documents/index`) remains locked behind `HTTP 423` unless both `PRIVATE_DOCUMENT_RAG_ENABLED` and `AGRISENSE_A10_04_TENANT_ISOLATION_VERIFIED` flags are enabled.

---

## 5.10 Marketplace Portal and Buyer Flows

- **Implemented Capability:** Farmers list regional produce quantities across 12 `marketplace_*` PostgreSQL tables; buyers filter listings, review spot market context, and submit purchase inquiries/offers under `@Roles('BUYER')` authorization boundaries. Because payment settlement gateways (UPI/Razorpay escrow) are out of scope, marketplace transactions track order commitment states cleanly without live financial clearing.

---

## 5.11 System Verification, Automated Test Cases, and Latency Benchmarks

### Repository Verification Ledger (Table 5.5)

*(Grounded directly in recorded repository verification runs documented in `docs/A10_INTEGRATION_COMPLETION_REPORT.md`, `ai-service/reports/integration_test_report.json`, and frontend verification scripts.)*

| Subsystem & Command / Artifact | Recorded Result / Coverage | Notes, Skips, or Documented Failures |
|---|---|---|
| **Frontend TypeScript & Vite Production Build** (`npm run build`) | **Passed** | Clean bundle emission (known Vite chunk-size warning ~696 kB noted in audit) |
| **Frontend API Contract Tests** (`frontend/tests/phase9-integration.test.mjs`) | **8 / 8 Passed** *(mocked Axios)* | Covers crop rec ranking, disease uncertainty mapping, RAG provenance, weather/soil fallbacks |
| **Frontend Headless Browser E2E** (`phase9-e2e-browser.mjs`, Puppeteer) | **Passed** *(mocked backend)* | Audited 8 desktop & 5 mobile routes + form interactions without uncaught console exceptions |
| **Backend NestJS Build** (`npm run build`) | **Passed** | Zero TypeScript compilation errors across 30+ active modules |
| **Backend Jest Unit & Integration Suite** (`jest --runInBand`) | **61 Passed, 4 Skipped, 2 Failed** | 4 suites skipped cleanly (`describe.skip` gated on live DB/API envs); 2 pre-existing drift failures (`phase8-chatbot-rag.spec.ts:346` & `migration-runner.spec.ts:16` expecting 27 vs. 28 migrations) |
| **AI Service Offline Workflow Integration** (`integration_test_report.json`, `2026-11-04`) | **All 4 Workflows Passed (`3,198.78 ms` total)** | Market `2,552.18 ms`, Disease+Grad-CAM `435.64 ms`, RAG `203.83 ms`, Weather Risk `6.42 ms` *(executed prior to A10 fail-closed gates)* |
| **AI Service Test Suites** (`ai-service/tests/`) | **19 test modules covering Stages 2–8, OCR, A10 disease/security** | Reproducibility, SHA-256 tamper rejection, tenant isolation, Dataset1 alias mapping, forecasting leakage guards |

### Representative Platform Functional Test Cases (Table 5.6)

| Test ID | Module | Test Scenario & Input | Expected System Behavior | Observed / Verified Evidence | Status |
|---|---|---|---|---|---|
| **TC-01** | Authentication | Login via `demo.farmer@agrisense.test` | Return signed JWT, profile & refreshed market state | Observed in local backend verification (`auth.service.ts`) | **Verified** |
| **TC-02** | Soil Precedence | Parcel having both manual Lab SHC pH and SoilGrids cache | Lab value overrides SoilGrids; conflict preserved in `conflictingMeasurements[]` | Verified in `soil-intelligence.service.ts` + Jest unit tests | **Verified** |
| **TC-03** | Crop Rec NPK Guard | `/crop-intelligence/recommend` called without N/P/K values | Compute crop & yield ranks (`RF`); return `unavailable_missing_npk` for Model C | Verified in `test_crop_intelligence_pipeline.py` | **Verified** |
| **TC-04** | Disease Registry Gate | Default `/disease/predict` call without `APPROVED` status or opt-in flag | Fail closed with `HTTP 503`; verify SHA-256 mismatch aborts load | Verified in `test_disease_inference.py` & `test_ml_reproducibility.py` | **Verified** |
| **TC-05** | Disease Opt-In + Grad-CAM | Leaf JPEG uploaded with candidate opt-in enabled | Classify across 38 classes, emit tier (`<0.60`/`0.60–0.85`/`>=0.85`), return PNG Grad-CAM | Verified in `test_a10_disease_e2e.py` | **Verified** |
| **TC-06** | Price Forecast Gate | `/forecast` invoked while `provenance/model_registry.json` lacks market approval | Reject stale/unapproved predictions with `HTTP 503` (zero synthetic fallback) | Verified in `test_market_forecast.py` | **Verified** |
| **TC-07** | Multilingual Safety RAG | Kannada crop query vs. prompt injection / Endosulfan query | Valid KN query retrieves `agrisense_bge_m3_v3` + citation; unsafe query refused | Verified in `test_phase8_rag_security_and_eval.py` (19/19 eval) | **Verified** |
| **TC-08** | Document Private Index | `/api/rag/private-documents/index` without verified isolation flags | Fail closed with `HTTP 423 Locked` | Verified in `test_farmer_documents.py` | **Verified** |
| **TC-09** | WhatsApp / SMS Alert | Dispatch queued job without Meta/Twilio credentials | Consent checked, job tracked in `notification_jobs/attempts`, zero unconfigured external send | Unit-tested in `notifications/*.spec.ts`; live send **`BLOCKED`** | **Blocked Externally** |

---

## 5.12 Comparative Strengths, Weaknesses, and Limitations

### Key Engineering Strengths
1. **Honest Metrics Over Flattered Benchmarks:** Actively detected and retired synthetic forecasting overfit ($R^2 = 0.9999$), separated noisy fertilizer datasets (~14.3%), and deduplicated PlantVillage leaf clones before transfer evaluation.
2. **Defense-in-Depth Security:** Token-gated FastAPI internal boundary, DTO whitelisting, JWT `token_version` revocation, PostGIS spatial ownership, and RAG prompt-injection sandboxing.
3. **Resilient Degradation:** Offline `OfflineAgronomicSynthesizer` preserves exact ICAR/UAS citations in English and Kannada even when Ollama or Gemini is offline.

### Remaining Weaknesses & Practical Limitations
1. **Live Telecom & Remote Sensing Gaps:** WhatsApp/SMS delivery (`BLOCKED`) and live Sentinel-2 GEE NDVI feeds remain offline until third-party commercial keys and templates are provisioned.
2. **In-Situ Field Disease Generalization:** Uncontrolled Indian farm photography under mud/shadow/multi-leaf overlap lacks a large local labeled test set (`ood_evaluation.status = "not_evaluated"`).
3. **Volatile Commodity Predictability:** 2026 holdout $R^2$ drops to `-0.23` (Onion) and `-3.56` (Wheat) under price regime shocks, proving lagged market prices alone are insufficient for long-horizon forecasting without arrival-volume and macro shock covariates.
4. **Legacy Test Drift & Git LFS Setup:** Two older Jest specs require updating to match the 28-migration schema count and updated RAG mocks; clones require `git lfs pull` to hydrate heavy `.pkl`/`.keras` binaries.

---

## 5.13 Placeholder Register for User Acceptance Screenshots (`REQUIRED DATA`)

> **Formatting Note:** Live browser and mobile UI screenshots were intentionally **not** fabricated or inserted from mocked captures. During final report assembly, capture live screenshots from a running local instance (`frontend` + `backend` + `ai-service`) and insert them here:
- **Figure 5.3 (`REQUIRED DATA`):** AgriSense Authenticated Farmer Dashboard showing Localized Karnataka Mandi Prices, Weather Summary, and Crop Cards.
- **Figure 5.4 (`REQUIRED DATA`):** Geospatial Land Parcel Polygon Editor (`Leaflet`) and Laboratory Soil Health Card vs. SoilGrids Comparison View.
- **Figure 5.5 (`REQUIRED DATA`):** Plant Disease Detection Upload, Confidence Tier Banner, and Grad-CAM Saliency Overlay Visualization.
- **Figure 5.6 (`REQUIRED DATA`):** Bilingual English/Kannada RAG Chatbot Advisory Response with Cited ICAR/UAS Links.
