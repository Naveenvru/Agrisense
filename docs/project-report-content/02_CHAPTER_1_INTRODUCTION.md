# 02 — Chapter I: Introduction

---

## 1.1 Problem Statement

Smallholder farmers across India operate inside a volatile decision environment where agronomic, environmental, biological, and commercial risks converge simultaneously. Yet the software tools typically built for agriculture address these concerns in fragmented silos. A farmer diagnosing an unfamiliar leaf lesion often turns to an isolated image classifier that returns an overconfident label with no soil context, no regional outbreak awareness, and no actionable extension guidance. Similarly, market price lookup portals display raw historical numbers without normalizing units, accounting for mandi arrivals, or warning against unreliable extrapolations. Conversational assistants powered by general-purpose Large Language Models (LLMs) frequently hallucinate chemical dosages, ignore pre-harvest intervals (PHI), or fail to respond reliably in regional languages such as Kannada. Meanwhile, smallholder producers still struggle to record polygon land parcels, maintain evidence-based crop calendars synced with rainfall shifts, extract structured insights from paper Soil Health Cards, or discover downstream buyers without layers of intermediaries.

The core engineering problem addressed by **AgriSense** is therefore twofold:
1. **Fragmentation & Context Blindness:** Bridging geospatial farm state, soil laboratory history, localized weather forecasts, APMC spot market feeds, foliar disease screening, crop scheduling, and buyer commerce inside one unified, role-scoped platform.
2. **Epistemic Honesty & Production Safety:** Ensuring that predictive machine learning (ML) outputs, Retrieval-Augmented Generation (RAG) advisories, and external API integrations are strictly bounded by provenance checks, confidence calibration, fail-closed model promotion gates, tenant data isolation, and transparent uncertainty reporting rather than silent heuristic fallbacks or unverified marketing claims.

---

## 1.2 Motivation

Indian agriculture contributes significantly to rural employment and national food security, with a vast proportion of holdings classified as small or marginal (below 2 hectares) [31]. In states such as Karnataka, cropping patterns vary markedly across ten distinct agro-climatic zones—from coastal rice belts and humid Malnad plantation corridors (arecanut, coffee, black pepper) to semi-arid northern and eastern dry zones cultivating rainfed ragi, maize, tur, onion, and tomato.

Four practical observations motivated the architectural design of AgriSense:
- **Cost of Delayed Intervention:** Foliar pathogens such as *Alternaria solani* (Early Blight) and *Phytophthora infestans* (Late Blight) in Solanaceous crops can destroy standing biomass within days if misidentified or left untreated [1], [12]. Visual interpretability techniques such as Grad-CAM allow agronomists and progressive farmers to inspect *why* a deep neural network flagged a leaf region instead of blindly accepting a softmax probability [13].
- **Price Volatility & Information Asymmetry:** Horticultural commodities like tomato, onion, and potato undergo steep seasonal price swings across wholesale mandi yards such as Kolar, Bengaluru, and Hubballi [29]. Prior empirical work confirms that structured market price dissemination reduces spatial price dispersion and strengthens farmer bargaining power [30], [31]. However, forecasting pipelines must undergo rigorous chronological validation rather than trusting overly smooth synthetic time series.
- **Linguistic & Literacy Barriers:** Digital advisories published exclusively in English technical bulletins exclude millions of Kannada- and Hindi-speaking cultivators. Combining dense multilingual neural embeddings (`BAAI/bge-m3`) [37] with curated citations from Indian Council of Agricultural Research (ICAR) and University of Agricultural Sciences (UAS) packages of practices enables vernacular, verifiable guidance [38], [39], [40].
- **Accountability in Automated Advisory:** When a system recommends crops without soil nitrogen-phosphorus-potassium (NPK) tests, serves an unapproved model checkpoint, or leaks another farmer's private land document during RAG retrieval, it erodes trust and risks financial loss. AgriSense is motivated by engineering verifiable safety boundaries directly into software interfaces, databases, and inference endpoints.

---

## 1.3 Background of the Agricultural Domain

Modern digital agriculture integrates multi-source data streams across heterogeneous spatial and temporal granularities:

1. **Spatial Farm & Soil Characteristics:** Crop suitability depends fundamentally on soil pH, organic carbon, texture (sand/silt/clay proportions), coarse fragments, and macronutrient reserves (N, P, K) evaluated against crop growth thresholds [19], [20]. While satellite-interpolated products like ISRIC SoilGrids 2.0 provide global 250 m soil predictions with quantified uncertainty [19], field-level wet-chemistry laboratory reports (such as India's Soil Health Card scheme) remain the authoritative ground truth whenever available. Spatial databases supporting WGS 84 (`SRID 4326`) geometries (PostgreSQL/PostGIS) enable point-in-polygon district matching and nearest meteorological station queries.
2. **Meteorology & Crop Phenology:** Crop water requirements and pest pressure shift dynamically across sowing, vegetative development, flowering, and grain-filling/maturity stages [21]. Linking dynamic crop calendar operations (fertilizer top-dressing, irrigation scheduling, preventive spraying) to daily weather anomalies enables proactive task rescheduling rather than rigid static schedules.
3. **Wholesale Spot Markets (AGMARKNET / APMC):** Regulated agricultural market yards report minimum, maximum, and modal prices (typically in INR per quintal) alongside arrival volumes through platforms such as Open Government Data (`data.gov.in`) and state mandi aggregators. Raw feeds frequently exhibit unit inconsistencies, missing arrival volumes, duplicate reporting rows, and irregular trading holidays—necessitating dedicated data cleaning, quarantine pipelines, and unit standardization prior to analytical modeling [29], [33].
4. **Domain Knowledge Repositories:** Institutional guidelines published by ICAR institutes (e.g., IIHR Bengaluru, CPRI Shimla, DOGR Pune) and State Agricultural Universities (UAS Bengaluru, UAS Dharwad) codify regionally validated sowing windows, cultivar spacing, integrated pest management (IPM), and post-harvest storage protocols. Structuring these documents into semantic vector indexes allows factual attribution alongside natural-language dialogue [36].

---

## 1.4 Objectives of AgriSense

The specific technical and functional objectives established for the AgriSense Phase-II system are:

1. **Multi-Role Full-Stack Platform:** Design and implement a responsive three-tier web platform supporting **Farmer** and **Buyer** personas with secure local JWT authentication, Google OAuth20 linking, role-based access control (RBAC), and English/Hindi/Kannada localization (`i18next`).
2. **Geospatial Land & Crop Lifecycle Management:** Persist farmer profiles, polygonal land parcels (`PostGIS`), soil test precedence (laboratory Soil Health Card over remote ISRIC SoilGrids 2.0 cache), localized weather telemetry, and transactional crop calendars capable of safe event rescheduling and revision history tracking.
3. **Honest Multi-Model Crop & Yield Intelligence:** Develop a hybrid crop recommendation workflow combining observed historical district crop statistics (DES, 652 Indian districts) with benchmarked tree-ensemble ML models (`RandomForest`, `XGBoost`, `LightGBM`, `CatBoost`), while explicitly communicating missing soil NPK data and separating observed facts from predicted yields.
4. **Explainable Plant Disease Screening:** Integrate an EfficientNet-B4 [7], [11] vision microservice (`380x380` RGB, 38 PlantVillage classes) with Grad-CAM spatial attribution [13], calibrated three-tier confidence messaging, checksum verification, and fail-closed governance gates against unapproved checkpoints.
5. **Reproducible Market Intelligence & Forecasting Audit:** Build normalized market collectors (`data.gov.in` AGMARKNET and Mandi API adapters) writing into MongoDB analytical collections, alongside a rigorously validated commodity price forecasting research suite (Stage 2–5 pipelines) enforcing holdout protection and baseline-superiority promotion rules.
6. **Secure Multilingual RAG Chatbot & Document OCR:** Implement a ChromaDB vector pipeline using `BAAI/bge-m3` embeddings [37] across English and Kannada advisories, defense-in-depth prompt-injection and banned-pesticide filters, owner-scoped private farmer document extraction (`pypdf`, PyMuPDF, Tesseract OCR), Ollama local LLM synthesis (`gemma3:4b`), backend Gemini orchestration, and deterministic offline fallback.
7. **Consent-Driven Notification Architecture & Marketplace:** Implement direct Farmer–Buyer marketplace listings/orders, structured farm PDF reporting, and a persistent notification queue enforcing explicit opt-in consent, quiet hours, retry backoff, and WhatsApp-first / SMS-fallback policy (cleanly isolating external credential dependencies).

---

## 1.5 Scope of the System

To maintain realistic engineering boundaries and avoid overclaiming unverified capabilities, the implemented scope of AgriSense is partitioned clearly:

- **In-Scope & Implemented in Repository:**
  - Interactive React 19 + TypeScript frontend spanning 16 feature modules (`auth`, `dashboard`, `farm`, `weather`, `market`, `marketplace`, `calendar`, `recommendations`, `ai`, `disease`, `reports`, `documents`, `settings`, `profile`, `notifications`, `help`).
  - NestJS 11 API server encompassing 30+ functional modules, validation pipes (`class-validator`), Swagger documentation, and manual versioned SQL migrations (`01`–`28`).
  - Hybrid persistence across PostgreSQL 16/PostGIS (36 TypeORM entities + raw spatial tables), MongoDB (analytical market, demand, supply, harvest, yield, weather, and master-data collections), and ChromaDB (`agrisense_bge_m3_v3`).
  - FastAPI AI Microservice (`v2.0.0`) secured by mandatory inter-service token authentication (`X-AgriSense-Service-Token`).
  - Offline Continuous Integration (`.github/workflows/ci.yml`) testing TypeScript builds, NestJS Jest suites, Vite bundling, and Python `pytest` validation suites.

- **Explicitly Bounded / Pending External Enablement:**
  - Live outbound WhatsApp Business messages (Meta Cloud API) and Indian DLT-compliant SMS dispatches (Twilio) remain `BLOCKED` pending external vendor credentials, sender IDs, and pre-approved template registration; queue persistence and consent rules are implemented and unit-tested locally.
  - Satellite NDVI vegetation indexing (`vegetation/`) contains service/route scaffolding without a live credentialed Google Earth Engine pipeline.
  - Dockerfiles, `docker-compose.yml`, and Kubernetes manifests are **not** present in the current repository and are scoped for future deployment work.
  - Runtime price forecasting (`POST /forecast`) and default EfficientNet-B4 serving fail closed (`HTTP 503`) unless formal `APPROVED` model registry entries (or explicit candidate opt-in flags) are active.

---

## 1.6 Contributions of the Project

The primary technical contributions of this project relative to conventional student or single-module agricultural prototypes are:

1. **Unified Polyglot Architecture:** Rather than forcing unstructured time-series market telemetry, geospatial vector polygons, and dense 1024-dimensional embeddings into a single database engine, AgriSense cleanly separates ACID transactional + spatial entities (PostgreSQL/PostGIS), append/upsert analytical feeds (MongoDB), and semantic vector indexes (ChromaDB).
2. **Forensic ML Revalidation & Anti-Leakage Discipline:** When early price-forecasting benchmarks yielded suspiciously high accuracy (`R² = 0.9999`), the team performed a forensic dataset audit that identified synthetic cross-commodity collinearity, replaced the dataset with authentic AGMARKNET/Karnataka APMC time series, implemented purge/holdout isolation (protecting 2026 splits), and reported realistic errors across 1–30 day horizons. Similarly, PlantVillage disease training incorporated duplicate/source-family grouping (reducing 35,725 images to 27,294 unique representative groups) to eliminate near-duplicate train-test leakage.
3. **Fail-Closed Provenance & Calibration:** Model loading enforces SHA-256 artifact digest validation and explicit `APPROVED` vs. `CANDIDATE` status metadata (`provenance/model_registry.json`), paired with temperature-scaled Expected Calibration Error (`ECE`) measurement and human-in-the-loop verification warnings for disease confidence `< 0.85`.
4. **Cross-Tenant RAG Isolation & Agronomic Safety:** The chatbot stack defends against both direct prompt injection and indirect document-embedded prompt overrides (`<UNTRUSTED_RETRIEVED_EVIDENCE>` wrappers), blocks advisories requesting hazardous banned pesticides (e.g., Endosulfan, Monocrotophos), and binds private farmer documents to verified caller ownership.
5. **Bilingual Practicality with Honest Offline Resilience:** Full English and Kannada advisory retrieval was benchmarked (`19/19` evaluated cases passing in `phase8_rag_evaluation.json`), backed by deterministic multilingual fallbacks so advisories remain inspectable and citation-backed even when external LLM APIs or local Ollama weights are offline.

---

## 1.7 Organization of the Report

The remainder of this report is organized systematically across five additional chapters and supporting appendices:

- **Chapter II (Literature Survey):** Reviews 26+ peer-reviewed publications spanning CNN/EfficientNet plant disease diagnosis, tabular ML crop recommendation and yield estimation, agricultural commodity price forecasting, and RAG/LLM advisory architectures, culminating in a structured comparative matrix and gap analysis.
- **Chapter III (Methodology / Flowchart):** Details the Agile iterative and data-centric development methodology alongside step-by-step operational workflows across authentication, geospatial farm registration, recommendation ranking, disease inference, market ingestion, RAG safety, OCR extraction, transactional calendars, notifications, and 9 detailed flowchart specifications.
- **Chapter IV (System Design & Implementation):** Presents the complete software architecture, frontend module breakdown, NestJS backend services, hybrid PostgreSQL/PostGIS, MongoDB, and ChromaDB schemas, AI/ML modeling internals (Components A–E), external integrations, notification state machines, hardware/software requirements, and consolidated repository status.
- **Chapter V (Working Model / Results and Discussion):** Reports observed empirical benchmarks across Crop Recommendation (`76.31%` accuracy / `94.04%` Top-3), Yield (`R² = 0.9004`), Disease Detection (`95.27%` baseline / `98.07%` transfer head), Revalidated Forecasting (`71.77 INR/qtl` Ridge 1-day MAE vs. `270.26` LightGBM), Bilingual RAG (`100%` pass across 19 EN/KN cases), and automated software test ledgers (`Vite`, `Jest`, `Pytest`, `Puppeteer`), while flagging missing visual captures transparently as `REQUIRED DATA`.
- **Chapter VI (Conclusion and Future Scope):** Summarizes verified engineering outcomes, practical impacts for Indian smallholder ecosystems, operational boundaries, and concrete engineering roadmap items.
- **References, SDG Mapping & Appendices:** Provides verified IEEE citations `[1]`–`[42]`, grounded alignment with UN Sustainable Development Goals (SDG 2, 9, 12, 13), repository module structures (Appendix I), and formal placeholders for plagiarism verification (Appendix II) and research dissemination (Appendix III).
