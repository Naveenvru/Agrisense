# 12 — Table Inventory

This inventory indexes all analytical, architectural, evaluation, and verification tables generated across the Phase-II report deliverables.

| Table No. | Table Title | Location File | Section | Content Summary |
|---|---|---|---|---|
| **Table 0.1** | AgriSense Repository Module Implementation & Verification Matrix | `00_REPOSITORY_IMPLEMENTATION_AUDIT.md` | Sec. 1 | End-to-end audit of 15 modules across Frontend, Backend, DB, AI/ML, Integrations, and verified statuses |
| **Table 2.1** | Comparative Survey of Related Agricultural AI, CV, Forecasting, and Advisory Literature | `03_CHAPTER_2_LITERATURE_SURVEY.md` | Sec. 2.5 | 28 peer-reviewed works (`[1]`–`[40]`) compared by authors, year, model, dataset, results, limitations, relevance |
| **Table 4.1** | Layered Architecture Component Mapping | `05_CHAPTER_4_SYSTEM_DESIGN_IMPLEMENTATION.md` | Sec. 4.1 | Five architectural tiers mapped to tech stacks, responsibilities, and repository paths |
| **Table 4.2** | Frontend Feature Module Inventory (`frontend/src/features/`) | `05_CHAPTER_4_SYSTEM_DESIGN_IMPLEMENTATION.md` | Sec. 4.2 | All 16 React feature directories (120 files), workflows, and consumed NestJS routes |
| **Table 4.3** | Backend NestJS Modules, Controllers, Services, and Persistent Stores | `05_CHAPTER_4_SYSTEM_DESIGN_IMPLEMENTATION.md` | Sec. 4.3 | Active 30+ NestJS modules, controllers, domain services, and PostgreSQL/Mongo/File destinations |
| **Table 4.4** | Database Selection & Workload Partitioning Comparison | `05_CHAPTER_4_SYSTEM_DESIGN_IMPLEMENTATION.md` | Sec. 4.4 | Architectural trade-offs across PostgreSQL+PostGIS, MongoDB, and ChromaDB |
| **Table 4.5** | Core PostgreSQL Tables and Spatial Columns (`migrations 01–28`) | `05_CHAPTER_4_SYSTEM_DESIGN_IMPLEMENTATION.md` | Sec. 4.4 | Domain-grouped relational tables, keys, and PostGIS `SRID 4326` spatial constraints |
| **Table 4.6** | MongoDB Analytical Collections Inventory | `05_CHAPTER_4_SYSTEM_DESIGN_IMPLEMENTATION.md` | Sec. 4.4 | Collections for market prices/arrivals, weather, intelligence analytics, and master data |
| **Table 4.7** | Entity Relationship Cardinality Matrix | `05_CHAPTER_4_SYSTEM_DESIGN_IMPLEMENTATION.md` | Sec. 4.4 | Core `1:0..1` and `1:N` foreign-key cardinalities and cascade/audit rules |
| **Table 4.8** | Comparison of Implemented AI/ML Models Across AgriSense Domains | `05_CHAPTER_4_SYSTEM_DESIGN_IMPLEMENTATION.md` | Sec. 4.5 | Candidate vs. selected models across Crop Rec, Yield, Fertilizer, Irrigation, Disease, Price, RAG |
| **Table 4.9** | External Provider and API Integration Matrix | `05_CHAPTER_4_SYSTEM_DESIGN_IMPLEMENTATION.md` | Sec. 4.6 | Non-secret integration specifications and live verification statuses across 11 external providers |
| **Table 4.10** | Hardware and Software Environment Specifications | `05_CHAPTER_4_SYSTEM_DESIGN_IMPLEMENTATION.md` | Sec. 4.8 | Observed development specs (`evaluation_report.json`) vs. production recommendations |
| **Table 5.1** | Crop Recommendation, Yield, Fertilizer, and Irrigation Benchmark Results | `06_CHAPTER_5_RESULTS_DISCUSSION.md` | Sec. 5.4 | Chronological holdout and 5-fold GroupKFold CV metrics vs. baselines |
| **Table 5.2** | Plant Disease Detection Evaluation & Calibration Summary | `06_CHAPTER_5_RESULTS_DISCUSSION.md` | Sec. 5.6 | Legacy MobileNetV3 vs. EfficientNet-B4 (38-cl & 23-cl transfer) accuracy, F1, ECE, Brier, NLL |
| **Table 5.3** | Commodity Price Forecasting Revalidation Metrics (Horizons 1–30 Days) & Stage 5 Holdout | `06_CHAPTER_5_RESULTS_DISCUSSION.md` | Sec. 5.7 | MAE, RMSE, sMAPE for Ridge/CatBoost/LightGBM/XGBoost/RF/baselines + 2026 holdouts |
| **Table 5.4** | Phase 8 Multilingual RAG Evaluation Summary (English & Kannada) | `06_CHAPTER_5_RESULTS_DISCUSSION.md` | Sec. 5.8 | Pass rate, retrieval recall, relevance, citation correctness, faithfulness, and abstention metrics |
| **Table 5.5** | Automated Software Test Execution & Integration Verification Ledger | `06_CHAPTER_5_RESULTS_DISCUSSION.md` | Sec. 5.11 | Recorded pass/skip/fail ledger across Vite, Puppeteer, Jest, and AI Pytest pipelines |
| **Table 5.6** | End-to-End Platform Functional Test Cases and Observed Outcomes | `06_CHAPTER_5_RESULTS_DISCUSSION.md` | Sec. 5.11 | Nine system verification cases (`TC-01` to `TC-09`) covering happy paths and fail-closed blocks |
| **Table 6.1** | UN Sustainable Development Goals (SDG 2, 9, 12, 13) Mapping Matrix | `09_SDG_MAPPING.md` | Sec. 2 | Target-by-target mapping separating realized capabilities from pending longitudinal field studies |
