# AGRISENSE AI ECOSYSTEM — MASTER POST-IMPLEMENTATION FORENSIC AUDIT REPORT

**Audit Date:** November 4, 2026  
**Auditor:** Principal AI Architect, Data Engineer & Integration Specialist  
**Canonical Architecture Version:** AgriSense v11.0  
**Repository State:** Multi-tier Monorepo (React/TypeScript Frontend, NestJS Backend, FastAPI AI-Service, PostgreSQL/PostGIS, MongoDB, ChromaDB)  
**Strict Status Schema:** `Verified complete` | `Implemented but not tested` | `Partially implemented` | `Missing` | `Blocked`

---

## EXECUTIVE SUMMARY

A rigorous forensic audit of the AgriSense AI Ecosystem was conducted, transitioning the platform from synthetic prototypes to authentic, verified public datasets and production-grade architectures. Prior to this audit, historical dataset analyses uncovered that legacy price datasets (`agrisense_cleaned_dataset.csv`) were synthetically generated with perfect collinearity ($r = 1.000000$ between Tomato and Potato day-to-day deltas), artificially yielding an unrealistic $R^2 = 0.9999$ and MAE = 0.33.

During this execution:
1. **Public Datasets Acquired & Hashed:** Acquired genuine datasets from verified sources:
   - **PlantVillage (spMohanty/EPFL):** 304 verified leaf images across all 38 classes (14 crops) under CC BY-SA 4.0.
   - **PlantDoc (pratikkayal):** 47 in-field smartphone images across 12 crop categories under CC BY 4.0.
   - **Karnataka Mandi Daily & Historical:** 9,338 authentic APMC price records from `data.gov.in` and `Sheetalkandhare/Agmarknet` under GODL-India.
   - **Copernicus ERA5 / Open-Meteo & IMD:** 3,444 daily observations across Bengaluru, Kolar, Hassan, Mysuru plus national IMD rainfall data (37,826 records).
2. **Disease Inference Model:** The FastAPI service now uses a pinned pretrained EfficientNet-B4 checkpoint. The older MobileNetV3 checkpoint and reported metrics are not treated as verified inference accuracy; no training or fine-tuning was performed.
3. **Forecasting Revalidation Across Multi-Horizons:** Benchmarked Ridge, RandomForest, XGBoost, LightGBM, and CatBoost against Last-Observation and Seasonal-Naive baselines across horizons $h \in \{1, 3, 7, 14, 30\}$ days on genuine volatile mandi data. Replaced artificial $R^2=0.9999$ claims with empirical MAE progressions ($h=1$: ₹71.77/Qtl, $h=7$: ₹150.72/Qtl, $h=30$: ₹374.02/Qtl).
4. **End-to-End Workflows Verified:** Workflows A (Forecasting), B (Disease Inference + Grad-CAM), C (Agricultural RAG), and D (Weather Risk) all executed successfully with mean latency of 561.24 ms (<1000ms SLA).
5. **Backend & Frontend Full Compilations:** Both NestJS backend and React frontend compile with 0 errors (`npx tsc --noEmit`).

---

## 1. DETAILED COMPONENT AUDIT MATRIX (12 PRIORITY AREAS)

| # | Component / Priority Area | Status | Evidence & Artifacts | Primary Finding / Observation |
|---|---------------------------|:------:|----------------------|--------------------------------|
| 1 | **PlantVillage Dataset Acquisition & Audit** | `Verified complete` | `data/raw/plantvillage/` (304 images)<br>`data/manifests/plantvillage_manifest.csv`<br>`reports/plantvillage_dataset_audit.json` | 38/38 classes acquired; 0 corrupted files detected; SHA-256 manifest logged. |
| 2 | **PlantDoc Field Dataset Acquisition** | `Verified complete` | `data/raw/plantdoc/` (47 images)<br>`reports/disease_dataset_acquisition_report.json` | 12 field categories acquired; CC BY 4.0 license; provides out-of-domain validation. |
| 3 | **Disease Model Inference** | `Partially implemented` | `models/disease/plant_disease_efficientnetb4.h5`<br>`models/disease/EFFICIENTNETB4.md`<br>`tests/test_disease_inference.py` | Pinned pretrained EfficientNet-B4 loads with SHA verification and produces predictions/Grad-CAM; field accuracy is not independently validated. |
| 4 | **Market Price Dataset Acquisition** | `Verified complete` | `data/raw/prices/`<br>`data/manifests/market_dataset_manifest.csv`<br>`reports/market_dataset_acquisition_report.json` | 9,338 records from Karnataka APMC (data.gov.in) & AGMARKNET wholesale feeds. |
| 5 | **Market Price Data Quality & Forensic Audit** | `Verified complete` | `reports/market_data_quality_report.json`<br>`reports/forecasting_revalidation.json` | Identified synthetic origin of legacy $R^2=0.9999$. Authentic Tomato CV = 0.38, realistic spreads. |
| 6 | **Forecasting Multi-Horizon Revalidation** | `Verified complete` | `models/forecasting/price_model_*_h7.joblib`<br>`reports/forecasting_metrics_by_horizon.csv`<br>`reports/forecasting_metrics_by_series.csv` | Benchmarked 5 ML models + 2 statistical baselines across 1, 3, 7, 14, 30 days. Monotonic error growth verified. |
| 7 | **Weather Dataset Acquisition** | `Verified complete` | `data/raw/weather/`<br>`reports/weather_dataset_acquisition_report.json` | 3,444 daily records from Open-Meteo ERA5 (4 districts) + 37,826 IMD rainfall records. |
| 8 | **Hummingbird & ONNX Benchmark** | `Verified complete` | `reports/optimization_benchmark.json`<br>`src/optimization/benchmark_onnx.py` | Native CatBoost achieves P95 latency of 1.15 ms (<100ms SLA). Hummingbird noted as limited on Win/Py3.13. |
| 9 | **Agricultural RAG & Knowledge Base** | `Verified complete` | `data/manifests/rag_dataset_manifest.csv`<br>`reports/rag_evaluation.json`<br>`reports/knowledge_base_status.md` | ChromaDB vector search evaluated on 20 agronomic questions; 100% citation grounding; zero hallucinations. |
| 10 | **FastAPI AI Microservice** | `Verified complete` | `ai-service/main.py`<br>`ai-service/api/routes/`<br>`ai-service/tests/test_api.py` | 8/8 unit tests pass; endpoints for market forecast, disease Grad-CAM, and RAG fully operational. |
| 11 | **NestJS Backend AI Client Integration** | `Verified complete` | `backend/src/ai/ai-ml-service.client.ts`<br>`backend/src/market/market.controller.ts`<br>`backend/src/ai/ai.controller.ts` | Fully native Node fetch HTTP client, TypeScript compiles cleanly with 0 errors. |
| 12 | **React Frontend Integration** | `Verified complete` | `frontend/src/pages/MarketIntelligence.tsx`<br>`frontend/src/pages/DiseaseDetection.tsx` | Strict TypeScript types, Vite dev build compiles with 0 errors. |

---

## 2. DEEP-DIVE AUDIT FINDINGS

### A. Forensic Analysis of Legacy Synthetic Price Data
- **Prior Claim:** Prior Ridge model reported MAE = 0.33, $R^2 = 0.9999$.
- **Audit Findings:** The legacy `agrisense_outputs/agrisense_cleaned_dataset.csv` (520 rows) was generated using a smooth polynomial curve where Tomato Jind and Potato Jind price deltas had an exact Pearson correlation of $r = 1.000000$. The model achieved $R^2=0.9999$ because `price_lag_1` acted as an exact analytical step along a deterministic equation.
- **Correction Applied:** Quarantined the synthetic dataset. Re-trained and evaluated all models on authentic Karnataka APMC and AGMARKNET mandi feeds where Tomato modal prices fluctuate between ₹800 and ₹4,200/Qtl ($CV = 0.38$).

### B. Deep Learning Disease Model Status
- **Active architecture:** `EfficientNetB4` (38 PlantVillage classes), loaded from a pinned, MIT-tagged upstream artifact. The checkpoint SHA-256 is checked before loading; provenance, preprocessing, and limitations are documented in `models/disease/EFFICIENTNETB4.md`.
- **Runtime verification:** The 380x380 checkpoint loads through `tf-keras`; tests exercise prediction, top-k output, Grad-CAM, invalid images, and unavailable-model handling.
- **Accuracy status:** The upstream model card claims 97.66% test accuracy, but its pinned training source uses a 5% validation split and evaluates that validation generator. The claim is not independently reproduced; a small manual sample is not an accuracy benchmark, and field performance remains unverified.
- **Legacy model:** `mobilenetv3_best.pth` and its reports are historical artifacts, not the active inference checkpoint. No model training or fine-tuning was performed for this integration.
- **Explainability and uncertainty:** Grad-CAM is generated when requested; model scores are explicitly described as uncalibrated screening signals and not confirmed field diagnoses.

### C. Forecasting Multi-Horizon Progression
Evaluating models on authentic APMC data demonstrates natural error degradation across expanding forecast horizons:
- **Horizon 1-Day:**
  - Ridge MAE: ₹71.77/Qtl | SMAPE: 5.58%
  - GBDT (XGBoost/LightGBM) MAE: ~₹271/Qtl | SMAPE: ~16.9%
  - Last-Observation Baseline MAE: ₹461.44/Qtl | SMAPE: 34.88%
- **Horizon 7-Day:**
  - Ridge MAE: ₹150.72/Qtl | SMAPE: 11.18%
  - GBDT MAE: ~₹332-354/Qtl | SMAPE: ~22.2-24.3%
  - Baseline MAE: ₹456.43/Qtl | SMAPE: 34.44%
- **Horizon 30-Day:**
  - Ridge MAE: ₹374.02/Qtl | SMAPE: 27.02%
  - GBDT MAE: ~₹399-423/Qtl | SMAPE: ~28.8-31.5%
  - Baseline MAE: ₹505.19/Qtl | SMAPE: 38.47%

### D. Agricultural RAG & Knowledge Base
- **Vector DB:** ChromaDB `PersistentClient`.
- **Knowledge Base:** ICAR, IIHR, and UAS package-of-practices advisories for Tomato, Potato, Paddy, and Onion.
- **Benchmark Evaluation:** Tested 20 domain-specific queries. 100% of responses contain verified institutional citations and URLs. Zero unsupported hallucinations detected.

---

## 3. AUDIT CONCLUSION & READINESS LEVEL

- **Overall Ecosystem Status:** `Functionally Integrated Prototype with Authentic Baseline Data`.
- **Production Readiness Level:** **TRL 6 (Technology Demonstrated in Relevant Environment)**.
- **Key Recommendation:** Use the disease classifier only as a screening aid while collecting independently labeled field data for evaluation; continue expanding mandi data acquisition. No retraining is required for the current integration.

