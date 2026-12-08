# 01 — Preliminary Pages & Abstract (Part A)

> **Usage Note:** This file provides the academic front-matter content matching the **Cambridge Institute of Technology B.Tech Phase-II Project Report** Part A sequence. Institutional details, student names, University Seat Numbers (USNs), guide/HOD/principal names, and signature blocks use explicit `[PLACEHOLDER]` tags so they can be populated directly during final Word layout formatting without guessing or fabricating identities.

---

## 1. Cover Page / Title Page Template

```text
VISVESVARAYA TECHNOLOGICAL UNIVERSITY
JNANA SANGAMA, BELAGAVI – 590018, KARNATAKA

[INSTITUTION EMBLEM PLACEHOLDER]

A PHASE-II PROJECT REPORT ON
“AGRISENSE: AI-POWERED SMART AGRICULTURE PLATFORM FOR CROP INTELLIGENCE, DISEASE DIAGNOSIS, MARKET ANALYTICS, AND MULTILINGUAL FARMER ADVISORY”

Submitted in partial fulfillment of the requirements for the award of the degree of
BACHELOR OF ENGINEERING / BACHELOR OF TECHNOLOGY
IN
[DEPARTMENT NAME PLACEHOLDER — e.g., COMPUTER SCIENCE AND ENGINEERING / ARTIFICIAL INTELLIGENCE AND MACHINE LEARNING]

Submitted by
[STUDENT NAME 1]          [USN 1]
[STUDENT NAME 2]          [USN 2]
[STUDENT NAME 3]          [USN 3]
[STUDENT NAME 4]          [USN 4]

Under the Guidance of
[PROJECT GUIDE NAME & DESIGNATION PLACEHOLDER]
Department of [DEPARTMENT NAME PLACEHOLDER]
Cambridge Institute of Technology

[COLLEGE LOGO PLACEHOLDER]

DEPARTMENT OF [DEPARTMENT NAME PLACEHOLDER]
CAMBRIDGE INSTITUTE OF TECHNOLOGY
K.R. PURAM, BENGALURU – 560036
[ACADEMIC YEAR PLACEHOLDER — e.g., 2026–2027]
```

---

## 2. Certificate Template

```text
CAMBRIDGE INSTITUTE OF TECHNOLOGY
K.R. PURAM, BENGALURU – 560036
Department of [DEPARTMENT NAME PLACEHOLDER]

CERTIFICATE

Certified that the Phase-II Project work entitled “AGRISENSE: AI-POWERED SMART AGRICULTURE PLATFORM FOR CROP INTELLIGENCE, DISEASE DIAGNOSIS, MARKET ANALYTICS, AND MULTILINGUAL FARMER ADVISORY” is a bonafide work carried out by [STUDENT NAME 1] ([USN 1]), [STUDENT NAME 2] ([USN 2]), [STUDENT NAME 3] ([USN 3]), and [STUDENT NAME 4] ([USN 4]), in partial fulfillment for the award of the degree of Bachelor of Engineering / Bachelor of Technology in [DEPARTMENT NAME PLACEHOLDER] of Visvesvaraya Technological University, Belagavi, during the academic year [ACADEMIC YEAR PLACEHOLDER]. It is certified that all corrections/suggestions indicated for Internal Assessment have been incorporated in the report deposited in the departmental library. The project report has been approved as it satisfies the academic requirements in respect of Project Work prescribed for the said degree.


___________________________          ___________________________          ___________________________
Signature of the Guide                Signature of the HOD                  Signature of the Principal
[PROJECT GUIDE NAME]                  [HOD NAME]                            [PRINCIPAL NAME]
[DESIGNATION PLACEHOLDER]             Professor & Head                      Principal
Dept. of [DEPARTMENT]                 Dept. of [DEPARTMENT]                 Cambridge Institute of Technology
CIT, Bengaluru                        CIT, Bengaluru                        Bengaluru – 560036

External Viva

Name of the Examiners                                                     Signature with Date

1. [EXAMINER 1 NAME PLACEHOLDER]                                          ___________________________

2. [EXAMINER 2 NAME PLACEHOLDER]                                          ___________________________
```

---

## 3. Declaration Template

```text
DECLARATION

We, [STUDENT NAME 1] ([USN 1]), [STUDENT NAME 2] ([USN 2]), [STUDENT NAME 3] ([USN 3]), and [STUDENT NAME 4] ([USN 4]), students of Final Year B.E./B.Tech in the Department of [DEPARTMENT NAME PLACEHOLDER], Cambridge Institute of Technology, Bengaluru, hereby declare that the Phase-II project work entitled “AGRISENSE: AI-POWERED SMART AGRICULTURE PLATFORM FOR CROP INTELLIGENCE, DISEASE DIAGNOSIS, MARKET ANALYTICS, AND MULTILINGUAL FARMER ADVISORY” has been independently carried out by us under the supervision of [PROJECT GUIDE NAME & DESIGNATION PLACEHOLDER].

We further declare that the technical matter embodied in this report is grounded in actual software architecture, source implementation, database schemas, and verified model/service evaluations from our project repository, and has not been submitted earlier for the award of any other degree or diploma to this or any other University or Institution.


Place: Bengaluru
Date: [DATE PLACEHOLDER]

[SIGNATURE PLACEHOLDER 1] — [STUDENT NAME 1] ([USN 1])
[SIGNATURE PLACEHOLDER 2] — [STUDENT NAME 2] ([USN 2])
[SIGNATURE PLACEHOLDER 3] — [STUDENT NAME 3] ([USN 3])
[SIGNATURE PLACEHOLDER 4] — [STUDENT NAME 4] ([USN 4])
```

---

## 4. Acknowledgement Template

```text
ACKNOWLEDGEMENT

We express our sincere gratitude to [PRINCIPAL NAME PLACEHOLDER], Principal, Cambridge Institute of Technology, Bengaluru, for providing the academic infrastructure and research environment necessary for completing this Phase-II engineering project.

We extend our heartfelt thanks to [HOD NAME PLACEHOLDER], Head of the Department of [DEPARTMENT NAME PLACEHOLDER], for continuous encouragement, technical reviews, and institutional support throughout the project lifecycle.

We are deeply indebted to our project guide, [PROJECT GUIDE NAME & DESIGNATION PLACEHOLDER], for insightful technical guidance on multi-service architecture, data engineering hygiene, reproducibility controls, and honest empirical evaluation across all project phases.

We also acknowledge the open agricultural datasets, public research repositories, and institutional advisories from the Directorate of Economics and Statistics (DES), AGMARKNET (data.gov.in), ISRIC SoilGrids 2.0, NASA POWER, Open-Meteo ERA5, PlantVillage, ICAR institutes, and the University of Agricultural Sciences (UAS) Bengaluru and Dharwad, whose domain resources informed the design and validation of AgriSense.

Finally, we thank our parents, faculty evaluators, and peers for their steady motivation and constructive criticism.

[STUDENT NAMES PLACEHOLDER]
```

---

## 5. Abstract

Smallholder farmers across India, particularly in heterogeneous agro-climatic regions such as Karnataka, face interconnected challenges spanning unpredictable weather variability, soil nutrient uncertainty, late visual detection of foliar diseases, opaque Agricultural Produce Market Committee (APMC) spot pricing, fragmented agricultural extension advisories, and weak direct access to buyers. Existing digital agriculture solutions frequently operate as disconnected single-purpose utilities—offering isolated leaf image classifiers, ungrounded generative chatbots, or synthetic price predictors without spatial context, provenance tracking, or linguistic accessibility.

**AgriSense** is designed and engineered as a modular, three-tier, polyglot smart-agriculture platform uniting an interactive web application (**React 19, TypeScript, Vite, Tailwind CSS, Leaflet, Recharts**), a domain-driven backend orchestration server (**NestJS 11, TypeORM, Mongoose**), a heterogeneous persistence fabric (**PostgreSQL with PostGIS** for spatial farmer/parcel/transactional data, **MongoDB** for high-volume mandi arrivals, time-series pricing, weather history, and demand/supply/harvest analytics, and **ChromaDB** for vector semantic search), and a dedicated **Python FastAPI AI Microservice**. The platform serves both **Farmer** and **Buyer** roles through role-scoped JWT and Google OAuth authentication, bilingual English/Kannada/Hindi UI localization (`i18next`), geospatial land-parcel boundaries (`SRID 4326` GIST indexes), transactional crop-calendar revisions, farmer document OCR extraction (`pypdf`, PyMuPDF, Tesseract), marketplace trading workflows, and PDF farm analytics reporting.

Core artificial intelligence and machine learning pipelines within AgriSense incorporate strict provenance, fail-closed promotion gates, and uncertainty communication:
1. **Disease Detection:** An **EfficientNet-B4** convolutional classifier (`380x380` RGB, 38 PlantVillage classes, 18.14 million parameters) augmented with **Gradient-weighted Class Activation Mapping (Grad-CAM)** visual explanations and confidence tiers (`>= 0.85` high, `0.60–0.85` moderate, `< 0.60` uncertain). Re-evaluation on a grouped 23-class subset (27,294 representative images after source-family deduplication) achieved **95.27%** baseline test accuracy (calibrated ECE `0.0035`) and **98.07%** with an isolated frozen-backbone transfer head, while runtime serving remains explicitly governed by a checksum-verified model registry (`CANDIDATE` status requiring explicit opt-in or formal approval).
2. **Crop & Input Recommendation:** A multi-criteria agronomic ranking engine fusing **Directorate of Economics and Statistics (DES)** historical district crop priors (652 Indian districts, 1997–2015), **ISRIC SoilGrids 2.0** properties, **NASA POWER / Open-Meteo** climate signals, and supervised ML models. Chronological holdout evaluation (`2012–2015`, `n = 5,187`) established `RandomForest` at **76.31%** Top-1 accuracy and **94.04%** Top-3 accuracy across 32 crops (outperforming the 54.58% seasonal-mode baseline) and **R² = 0.9004** (`MAE = 1.1908 t/ha`) for crop yield regression, alongside explicit guardrails that disable fertilizer prediction when farmer NPK lab measurements are absent.
3. **Market Intelligence & Price Forecasting:** Integration with **data.gov.in AGMARKNET** and **Mandi API** adapters alongside an automated forecasting pipeline evaluated across 60 LightGBM models (`stage5-v1`), linear Ridge, CatBoost, XGBoost, LSTM/GRU experiments, and ensembles. Following a forensic audit that rejected an earlier synthetic `R² = 0.9999` artifact, honest revalidation on volatile APMC series established 1-day-ahead `Ridge` MAE at **71.77 INR/quintal** vs. `LightGBM` **270.26 INR/quintal**, while runtime `/forecast` routes remain fail-closed (`HTTP 503`) until formal baseline-beating approval records exist in the active registry.
4. **Multilingual RAG Advisory Chatbot:** A dual-language English and Kannada Retrieval-Augmented Generation pipeline powered by **`BAAI/bge-m3`** 1024-dimensional dense embeddings (`agrisense_bge_m3_v3`, 33 curated ICAR/UAS advisory documents), prompt-injection and banned-chemical safety filtering, tenant-isolated metadata checks, **Ollama (`gemma3:4b`)** local inference, backend **Google Gemini** integration, and a grounded offline synthesizer fallback achieving **100%** retrieval recall and citation correctness across 19 benchmark bilingual evaluation cases (`mean_top_relevance = 0.6775`).

Automated verification confirms clean production builds for frontend and backend, 8/8 frontend integration checks and headless Puppeteer route audits, 61 passing backend Jest suites (with 4 environment-gated skips and 2 documented legacy drift failures), and comprehensive AI-service `pytest` coverage across stages 2–8. Production WhatsApp/SMS notifications remain `BLOCKED` pending external Meta/Twilio/DLT credentials, and Docker containerization is marked as future scope. Overall, AgriSense demonstrates a transparent, verification-first blueprint for scalable digital agriculture systems.

---

## 6. Table of Contents

> *Page numbers marked `[AUTO]` are populated automatically by Microsoft Word's dynamic Field TOC during final formatting.*

| Section | Title | Est. Page |
|---|---|---|
| — | Cover Page / Certificate / Declaration / Acknowledgement | i–iv |
| — | Abstract | v |
| — | Table of Contents | vi |
| — | List of Figures | vii |
| — | List of Tables | viii |
| — | List of Abbreviations | ix |
| **Chapter I** | **Introduction** | **1** |
| 1.1 | Problem Statement | `[AUTO]` |
| 1.2 | Motivation | `[AUTO]` |
| 1.3 | Background of the Agricultural Domain | `[AUTO]` |
| 1.4 | Objectives of AgriSense | `[AUTO]` |
| 1.5 | Scope of the System | `[AUTO]` |
| 1.6 | Contributions of the Project | `[AUTO]` |
| 1.7 | Organization of the Report | `[AUTO]` |
| **Chapter II** | **Literature Survey** | `[AUTO]` |
| 2.1 | Survey of Plant Disease Detection Using Deep Learning | `[AUTO]` |
| 2.2 | Survey of Crop Recommendation, Yield Prediction, Soil, and Climate Modeling | `[AUTO]` |
| 2.3 | Survey of Agricultural Commodity Price Forecasting | `[AUTO]` |
| 2.4 | Survey of Agricultural Decision Support Systems, Multilingual LLMs, and RAG | `[AUTO]` |
| 2.5 | Consolidated Literature Comparison Table (26 Reviewed Studies) | `[AUTO]` |
| 2.6 | Identified Research Gaps | `[AUTO]` |
| 2.7 | How AgriSense Addresses Identified Gaps and Remaining Limitations | `[AUTO]` |
| **Chapter III** | **Methodology / Flowchart** | `[AUTO]` |
| 3.1 | Research and System Development Methodology | `[AUTO]` |
| 3.2 | Overall Platform Workflow | `[AUTO]` |
| 3.3 | User Authentication and Role-Based Authorization Flow | `[AUTO]` |
| 3.4 | Geospatial Farm Management and Crop Registration Flow | `[AUTO]` |
| 3.5 | Weather and Soil Intelligence Data Collection Flow | `[AUTO]` |
| 3.6 | Crop Recommendation Pipeline | `[AUTO]` |
| 3.7 | Disease Detection and Grad-CAM Inference Workflow | `[AUTO]` |
| 3.8 | Market Data Ingestion and Price Prediction Workflow | `[AUTO]` |
| 3.9 | Multilingual Chatbot and RAG Retrieval Workflow | `[AUTO]` |
| 3.10 | Document Extraction and OCR Pipeline | `[AUTO]` |
| 3.11 | Crop Calendar Generation and Revision Workflow | `[AUTO]` |
| 3.12 | Notification Consent, Scheduling, and Retry Policy | `[AUTO]` |
| 3.13 | Marketplace and Buyer Interaction Workflow | `[AUTO]` |
| 3.14 | Error Handling, Abstention, Uncertainty, and Data Isolation | `[AUTO]` |
| 3.15 | Process Diagram and Flowchart Specifications (Diagrams 3.1–3.9) | `[AUTO]` |
| **Chapter IV** | **System Design & Implementation** | `[AUTO]` |
| 4.1 | System Architecture Overview (Layers & Service Boundaries) | `[AUTO]` |
| 4.2 | Frontend Web Application Implementation (`React 19` + `TypeScript`) | `[AUTO]` |
| 4.3 | Backend Microservice / API Implementation (`NestJS 11`) | `[AUTO]` |
| 4.4 | Hybrid Database & Persistence Architecture (`PostgreSQL/PostGIS`, `MongoDB`, `ChromaDB`) | `[AUTO]` |
| 4.5 | AI and Machine Learning Modules (Components A–E & Model Comparison) | `[AUTO]` |
| 4.6 | External API and Provider Integrations | `[AUTO]` |
| 4.7 | Notification Architecture & Channel Governance | `[AUTO]` |
| 4.8 | Hardware and Software Requirements | `[AUTO]` |
| 4.9 | Consolidated Repository Implementation Summary | `[AUTO]` |
| **Chapter V** | **Working Model / Results and Discussion** | `[AUTO]` |
| 5.1 | Implemented Working System Summary | `[AUTO]` |
| 5.2 | Farmer Onboarding, Authentication, and Profile Management | `[AUTO]` |
| 5.3 | Land Parcel Geospatial Mapping and Weather/Soil Profiles | `[AUTO]` |
| 5.4 | Crop Recommendation Model Evaluation and Ranking | `[AUTO]` |
| 5.5 | Crop Calendar Lifecycle and Transactional Revisions | `[AUTO]` |
| 5.6 | Plant Disease Detection Performance, Calibration, and Grad-CAM | `[AUTO]` |
| 5.7 | Market Intelligence Ingestion and Forecasting Revalidation | `[AUTO]` |
| 5.8 | AI Chatbot, Multilingual RAG Evaluation, and Safety Enforcement | `[AUTO]` |
| 5.9 | Farmer Document Extraction and OCR Boundaries | `[AUTO]` |
| 5.10 | Marketplace Portal and Buyer Flows | `[AUTO]` |
| 5.11 | System Verification, Automated Test Cases, and Latency Benchmarks | `[AUTO]` |
| 5.12 | Comparative Strengths, Weaknesses, and Limitations | `[AUTO]` |
| 5.13 | Placeholder Register for User Acceptance Screenshots (`REQUIRED DATA`) | `[AUTO]` |
| **Chapter VI** | **Conclusion and Future Scope** | `[AUTO]` |
| 6.1 | Summary of Engineering Achievements | `[AUTO]` |
| 6.2 | Practical Impact on Smallholder Agriculture | `[AUTO]` |
| 6.3 | Current Operational Boundaries | `[AUTO]` |
| 6.4 | Future Enhancements and Deployment Roadmap | `[AUTO]` |
| — | **References (IEEE Format)** | `[AUTO]` |
| — | **SDG Mapping (UN Sustainable Development Goals)** | `[AUTO]` |
| — | **Appendix I: Software Artifacts, Code Organization, and Repository Structure** | `[AUTO]` |
| — | **Appendix II: Plagiarism and AI-Content Verification Report (`PLACEHOLDER`)** | `[AUTO]` |
| — | **Appendix III: Research Paper / Patent Documentation (`PLACEHOLDER`)** | `[AUTO]` |

---

## 7. List of Figures (Summary Preview)

*(Full specifications and captions in `11_FIGURE_INVENTORY.md`)*

- **Figure 3.1:** Overall AgriSense End-to-End Platform Operational Flowchart
- **Figure 3.2:** JWT and Google OAuth Authentication Sequence Diagram
- **Figure 3.3:** Geospatial Land Parcel Registration and Soil/Weather Enrichment Workflow
- **Figure 3.4:** Hybrid Agronomic and ML Crop Recommendation Pipeline
- **Figure 3.5:** Leaf Disease Detection, Confidence Tiering, and Grad-CAM Inference Flow
- **Figure 3.6:** AGMARKNET / Mandi Ingestion and Price Forecasting Governance Pipeline
- **Figure 3.7:** Bilingual English/Kannada RAG Chatbot and Safety Guardrail Flowchart
- **Figure 3.8:** Farmer Document Extraction, OCR, and Private Indexing State Flow
- **Figure 3.9:** Calendar Event Lifecycle and Consent-Enforced Notification Dispatch Workflow
- **Figure 4.1:** AgriSense Three-Tier Polyglot System Block Diagram
- **Figure 4.2:** Entity-Relationship Diagram (PostgreSQL + PostGIS Spatial Entities)
- **Figure 4.3:** Hybrid Multi-Database Architecture (`PostgreSQL/PostGIS`, `MongoDB`, `ChromaDB`)
- **Figure 4.4:** Level 0 Context and Level 1 Functional Data Flow Diagram
- **Figure 4.5:** Notification State Machine, Retry Backoff, and Channel Fallback Architecture
- **Figure 5.1:** Disease Classifier Evaluation Matrix (38-Class Baseline vs. 23-Class Head-Only Transfer) — *source report asset / render note*
- **Figure 5.2:** Multi-Horizon Forecasting Error Comparison (`Ridge` vs. Tree Ensembles across Horizons 1–30 Days)
- **Figure 5.3–5.6:** Working Application UI Screenshots — *`REQUIRED DATA` (pending live user capture)*

---

## 8. List of Tables (Summary Preview)

*(Full specifications and cross-references in `12_TABLE_INVENTORY.md`)*

- **Table 0.1:** AgriSense Repository Module Implementation & Verification Matrix
- **Table 2.1:** Comparative Survey of Related Agricultural AI, CV, Forecasting, and Advisory Literature (26 Studies)
- **Table 4.1:** Layered Architecture Component Mapping
- **Table 4.2:** Frontend Feature Module Inventory (`frontend/src/features/`)
- **Table 4.3:** Backend NestJS Modules, Controllers, Services, and Persistent Stores
- **Table 4.4:** Database Selection & Workload Partitioning Comparison (`PostgreSQL/PostGIS`, `MongoDB`, `ChromaDB`)
- **Table 4.5:** Core PostgreSQL Tables and Spatial Columns (`migrations 01–28`)
- **Table 4.6:** MongoDB Analytical Collections and Indexes
- **Table 4.7:** Entity Relationship Cardinality Matrix
- **Table 4.8:** Comparison of AI/ML Models Implemented Across AgriSense Domains
- **Table 4.9:** External Provider and API Integration Matrix (Non-Secret Configuration Boundaries)
- **Table 4.10:** Hardware and Software Environment Specifications
- **Table 5.1:** Crop Recommendation & Yield Model Benchmark Results (Chronological Holdout & GroupKFold CV)
- **Table 5.2:** Plant Disease Detection Baseline and Transfer Learning Metrics + Calibration Scores
- **Table 5.3:** Commodity Price Forecasting Revalidation Metrics by Horizon (1, 3, 7, 14, 30 Days) and Stage 5 Holdout
- **Table 5.4:** Phase 8 Multilingual RAG Evaluation Summary (English & Kannada)
- **Table 5.5:** Automated Software Test Execution & Integration Verification Ledger
- **Table 5.6:** End-to-End Platform Functional Test Cases and Observed Outcomes
- **Table 6.1:** UN Sustainable Development Goals (SDG 2, 9, 12, 13) Mapping Matrix

---

## 9. List of Abbreviations

| Abbreviation | Full Expansion |
|---|---|
| **AI** | Artificial Intelligence |
| **API** | Application Programming Interface |
| **APMC** | Agricultural Produce Market Committee |
| **AUC** | Area Under the Receiver Operating Characteristic Curve |
| **BGE-M3** | Beijing Academy of Artificial Intelligence General Embedding – Multi-Linguality, Multi-Functionality, Multi-Granularity |
| **BoW** | Bag of Words |
| **CI/CD** | Continuous Integration / Continuous Deployment |
| **CNN** | Convolutional Neural Network |
| **CSV** | Comma-Separated Values |
| **CV** | Computer Vision / Cross-Validation |
| **DES** | Directorate of Economics and Statistics |
| **DFD** | Data Flow Diagram |
| **DLT** | Distributed Ledger Technology (Indian Telecom SMS Sender/Template Regulation) |
| **DTO** | Data Transfer Object |
| **ECE** | Expected Calibration Error |
| **EIE** | Evidence-grounded Intelligence Engine (Decision Center) |
| **EN / HI / KN** | English / Hindi / Kannada |
| **ER** | Entity-Relationship |
| **ERA5** | Fifth Generation ECMWF Atmospheric Reanalysis |
| **ET₀** | Reference Crop Evapotranspiration |
| **FAO** | Food and Agriculture Organization |
| **F1** | Harmonic Mean of Precision and Recall |
| **GBDT** | Gradient Boosted Decision Trees |
| **GEE** | Google Earth Engine |
| **GIS** | Geographic Information System |
| **GIST** | Generalized Search Tree (Spatial Index in PostgreSQL/PostGIS) |
| **Grad-CAM** | Gradient-weighted Class Activation Mapping |
| **GRU** | Gated Recurrent Unit |
| **HTTP / HTTPS** | Hypertext Transfer Protocol / Secure HTTP |
| **ICAR** | Indian Council of Agricultural Research |
| **IEEE** | Institute of Electrical and Electronics Engineers |
| **IIHR** | Indian Institute of Horticultural Research |
| **IMD** | India Meteorological Department |
| **INR** | Indian Rupee |
| **ISRIC** | International Soil Reference and Information Centre |
| **JSON** | JavaScript Object Notation |
| **JWT** | JSON Web Token |
| **KB** | Knowledge Base |
| **LFS** | Large File Storage (Git LFS) |
| **LightGBM** | Light Gradient Boosting Machine |
| **LLM** | Large Language Model |
| **LSTM** | Long Short-Term Memory |
| **MAE** | Mean Absolute Error |
| **MAPE** | Mean Absolute Percentage Error |
| **ML** | Machine Learning |
| **MLP** | Multi-Layer Perceptron |
| **NASA POWER** | Prediction of Worldwide Energy Resources (NASA) |
| **NDVI** | Normalized Difference Vegetation Index |
| **NLL** | Negative Log-Likelihood |
| **NPK** | Nitrogen (N), Phosphorus (P), Potassium (K) |
| **OAuth** | Open Authorization |
| **OCR** | Optical Character Recognition |
| **OGD** | Open Government Data (`data.gov.in`) |
| **OOD** | Out-of-Distribution |
| **ORM** | Object-Relational Mapping |
| **PDF** | Portable Document Format |
| **PHI** | Pre-Harvest Interval |
| **PostGIS** | Spatial Database Extender for PostgreSQL |
| **R²** | Coefficient of Determination |
| **RAG** | Retrieval-Augmented Generation |
| **RBAC** | Role-Based Access Control |
| **ReLU** | Rectified Linear Unit |
| **REST** | Representational State Transfer |
| **RF** | Random Forest |
| **RGB** | Red, Green, Blue Color Channels |
| **RMSE** | Root Mean Squared Error |
| **SARIMA** | Seasonal Autoregressive Integrated Moving Average |
| **SDG** | Sustainable Development Goal |
| **SHA-256** | Secure Hash Algorithm 256-bit |
| **SHAP** | SHapley Additive exPlanations |
| **sMAPE** | Symmetric Mean Absolute Percentage Error |
| **SMS** | Short Message Service |
| **SQL** | Structured Query Language |
| **SRID** | Spatial Reference System Identifier (`4326` = WGS 84) |
| **SSE** | Server-Sent Events |
| **UAS** | University of Agricultural Sciences |
| **UI** | User Interface |
| **UML** | Unified Modeling Language |
| **UUID** | Universally Unique Identifier |
| **WAPE** | Weighted Absolute Percentage Error |
| **WGS 84** | World Geodetic System 1984 |
| **XGBoost** | Extreme Gradient Boosting |
