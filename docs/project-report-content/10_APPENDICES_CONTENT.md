# 10 — Appendices Content

---

## Appendix I: Software Artifacts, Code Organization, and Repository Reference

### A1.1 Authoritative Repository Metadata
- **Project Name:** AgriSense — AI-Powered Smart Agriculture Platform
- **Official Source Repository:** [https://github.com/Naveenvru/Agrisense](https://github.com/Naveenvru/Agrisense) (`main` branch)
- **Large File Storage (Git LFS):** Heavy binary checkpoints (`crop_recommendation_model.pkl`, `crop_yield_model.pkl`, `efficientnetb4_dataset1_head_only.keras`, `plant_disease_efficientnetb4.h5` where applicable) are versioned via `.gitattributes` / Git LFS alongside verified SHA-256 manifests under `ai-service/provenance/`.

### A1.2 Technology Stack Summary
- **Programming Languages:** TypeScript (`~6.0.2` frontend, `^5.x` backend NestJS), Python (`3.11+` / `3.13.2`), SQL (PostgreSQL/PostGIS DDL), HTML5/CSS3 (Tailwind CSS).
- **Frameworks & Core Libraries:**
  - *Frontend:* React `19.2.7`, Vite `8.1.0`, React Router `7.18.0`, TanStack Query `5.101.1`, Axios `1.18.1`, React Hook Form `7.80.0`, Zod `4.4.3`, `i18next 26.5.12`, Leaflet `1.9.4`, Recharts `3.9.0`.
  - *Backend:* NestJS `11.0.1`, TypeORM `1.0.0`, `pg 8.22.0`, Mongoose `9.7.2`, Passport JWT & Google OAuth20, `class-validator 0.15.1`, Swagger OpenAPI.
  - *AI/ML Microservice:* FastAPI (`>=0.109.0`), Uvicorn, TensorFlow / `tf-keras` (`2.20.x`), `scikit-learn`, `lightgbm`, `xgboost`, `catboost`, `shap`, `chromadb`, `sentence-transformers` (`BAAI/bge-m3`), `langchain-*`, `pypdf`, `PyMuPDF`, `pytesseract`, `pytest`.

### A1.3 Verified Repository Directory Tree (Top-Level & Core Modules)

```text
Agrisense2/
├── .github/workflows/ci.yml                 # Offline CI (frontend, backend, ai-service)
├── frontend/
│   ├── src/
│   │   ├── app/ / components/ / lib/axios.ts
│   │   └── features/                        # 16 domain UI feature folders (120 files)
│   └── tests/                               # phase9-integration.test.mjs, phase9-e2e-browser.mjs
├── backend/
│   ├── database/migrations/                 # 28 manual SQL migrations (01_extensions.sql .. 28_*)
│   ├── src/
│   │   ├── ai/, auth/, calendar/, common/, crop-recommendations/, crops/,
│   │   ├── decision-center/, demand-intelligence/, documents/, farmer-crops/,
│   │   ├── farmer-profiles/, gemini/, geoboundary/, harvest-intelligence/,
│   │   ├── health/, land-parcels/, market/, marketplace/, master-data/,
│   │   ├── notifications/, parcel-features/, reports/, scheduler/, settings/,
│   │   ├── soil-intelligence/, supply-intelligence/, users/, vegetation/, weather/,
│   │   ├── yield-intelligence/              # 30+ active domain modules (36 TypeORM entities)
│   │   ├── collectors/ & integrations/      # OpenWeather, AGMARKNET, Mandi API, Retry/Cache
│   │   └── mongodb/                         # Mongoose analytical schemas (market, weather, yield, etc.)
│   └── test/                                # 67 Jest specs + app.e2e-spec.ts
├── ai-service/
│   ├── main.py                              # FastAPI v2.0.0 entry & service-token middleware
│   ├── api/routes/                          # market.py, disease.py, intelligence.py, rag.py, documents.py, crop_intelligence.py
│   ├── src/
│   │   ├── disease_detection/               # EfficientNet-B4 inference, Grad-CAM, transfer pipeline
│   │   ├── crop_intelligence/               # Ranking engine tying DES priors + RF/XGB/CatBoost
│   │   ├── forecasting/                     # Statistical baselines, ML suites, Stage 2-5 audits
│   │   ├── rag/ & llm/                      # bge_m3_kb.py, safety.py, ingestion_pipeline.py, ollama_provider.py
│   │   ├── documents/                       # pypdf + PyMuPDF + Tesseract OCR extractor
│   │   └── mlops/                           # SHA-256 dataset/model provenance & CheckpointManager
│   ├── AgriSense_Crop_Intelligence/         # Offline India/Kaggle/Drive feature & benchmark scripts
│   ├── provenance/                          # model_registry.json, disease_model_metadata_v1.json, datasets/
│   ├── reports/                             # Evaluation JSONs/CSVs (crop, disease, forecasting, phase8 RAG)
│   └── tests/                               # 19 pytest suites + conftest.py
└── docs/                                    # Architecture audits, Phase 1-10 & A10 reports, final-project diagrams
```

### A1.4 Concise Architectural Excerpts (Service Boundaries)
1. **Fail-Closed Service Authentication (`ai-service/main.py` -> `verify_service_to_service_token`):** Rejects all mutating and inference endpoints with `HTTP 503` (missing token config) or `HTTP 401` (token mismatch) unless the caller supplies a constant-time-matched `X-AgriSense-Service-Token`, isolating FastAPI strictly behind NestJS.
2. **Soil Precedence Policy (`backend/src/soil-intelligence/soil-intelligence.service.ts` -> `getDetailedParcelSoil`):** Evaluates verified manual `farmer_soil_tests` entries first, falls back to 180-day `parcel_soil_cache` or live ISRIC `SoilGridsClient` estimates only for missing parameters, and records discrepancies cleanly inside `conflictingMeasurements[]`.
3. **Disease Registry Verification (`ai-service/src/disease_detection/inference/predict.py` -> `DiseasePredictor`):** Compares on-disk checkpoint SHA-256 (`4f34b8da5c996362a6d20582a090f1f9a67926e591922156a780046c66493fed`) against `provenance/model_registry.json` and prevents live predictions unless status is `APPROVED` (or `AGRISENSE_ALLOW_CANDIDATE_DISEASE_MODEL` is explicitly opted in).

---

## Appendix II: Plagiarism and AI-Content Verification Report (`PLACEHOLDER`)

> **REQUIRED DATA / INSTITUTIONAL SUBMISSION ARTIFACT:**
> - **Tool Required:** Drillbit Plagiarism & AI Content Detection Report *(as mandated by Cambridge Institute of Technology Phase-II guidelines)*
> - **Target Threshold:** `< [INSTITUTIONAL SIMILARITY LIMIT PLACEHOLDER — e.g., 15% / 20%]`
> - **Drillbit Submission Receipt ID:** `[DRILLBIT RECEIPT ID PLACEHOLDER]`
> - **Verified Similarity Index (%):** `[PLAGIARISM PERCENTAGE PLACEHOLDER]`
> - **Verified AI-Generation Index (%):** `[AI CONTENT PERCENTAGE PLACEHOLDER]`
> - **Verification Date & Guide Sign-Off:** `[DATE & SIGNATURE PLACEHOLDER]`
>
> *(Insert scanned Drillbit summary certificate page / PDF export directly here prior to final binding.)*

---

## Appendix III: Research Paper / Patent Documentation (`PLACEHOLDER`)

> **REQUIRED DATA / ACADEMIC OUTPUT ARTIFACT:**
> - **Publication / Patent Status:** `[PLACEHOLDER — Select: Published / Accepted / Communicated / Filed / Not Applicable]`
> - **Manuscript Title:** `[PAPER OR PATENT TITLE PLACEHOLDER]`
> - **Authors:** `[STUDENT NAMES & GUIDE NAME PLACEHOLDER]`
> - **Journal / Conference / Patent Office Details:** `[VENUE / APPLICATION NO. / DOI PLACEHOLDER]`
> - **Acceptance Certificate / Filing Receipt:** `[INSERT SCANNED ACCEPTANCE EMAIL OR FILING RECEIPT HERE]`
