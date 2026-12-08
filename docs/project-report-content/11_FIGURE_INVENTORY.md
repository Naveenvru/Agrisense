# 11 — Figure Inventory

This inventory lists all planned technical figures, flowcharts, architectural block diagrams, ER/DFD schemas, evaluation visuals, and UI screenshot slots referenced across Chapters III, IV, and V. Editable Mermaid sources for domain sub-diagrams are cross-referenced to `docs/final-project/DIAGRAM_INDEX.md`.

| Figure No. | Figure Title | Report Section | Diagram Type / Source Asset | Availability Status |
|---|---|---|---|---|
| **Figure 3.1** | Overall AgriSense End-to-End Platform Operational Flowchart | Chapter III (Sec. 3.15) | Process Flowchart (`04_CHAPTER_3_METHODOLOGY.md` + `diagram-index 1.1–1.2`) | **Specification & Mermaid Ready** |
| **Figure 3.2** | JWT and Google OAuth Authentication Sequence Diagram | Chapter III (Sec. 3.15) | UML Sequence Diagram (`04_CHAPTER_3_METHODOLOGY.md` + `diagram-index 8.3`) | **Specification Ready** |
| **Figure 3.3** | Geospatial Land Parcel Registration and Soil/Weather Enrichment Workflow | Chapter III (Sec. 3.15) | Spatial Data Flow (`04_CHAPTER_3_METHODOLOGY.md`) | **Specification Ready** |
| **Figure 3.4** | Hybrid Agronomic and ML Crop Recommendation Pipeline | Chapter III (Sec. 3.15) | ML Decision Flowchart (`04_CHAPTER_3_METHODOLOGY.md`) | **Specification Ready** |
| **Figure 3.5** | Leaf Disease Detection, Confidence Tiering, and Grad-CAM Inference Flow | Chapter III (Sec. 3.15) | Inference Flowchart (`04_CHAPTER_3_METHODOLOGY.md` + `diagram-index 6.1–6.6`) | **Specification Ready** |
| **Figure 3.6** | AGMARKNET / Mandi Ingestion and Price Forecasting Governance Pipeline | Chapter III (Sec. 3.15) | ETL & ML Pipeline (`04_CHAPTER_3_METHODOLOGY.md` + `diagram-index 3.1–4.10`) | **Specification Ready** |
| **Figure 3.7** | Bilingual English/Kannada RAG Chatbot and Safety Guardrail Flowchart | Chapter III (Sec. 3.15) | RAG & Guardrail Flow (`04_CHAPTER_3_METHODOLOGY.md` + `diagram-index 5.1–5.12`) | **Specification Ready** |
| **Figure 3.8** | Farmer Document Extraction, OCR, and Private Indexing State Flow | Chapter III (Sec. 3.15) | OCR & Access-Control Flow (`04_CHAPTER_3_METHODOLOGY.md`) | **Specification Ready** |
| **Figure 3.9** | Calendar Event Lifecycle and Consent-Enforced Notification Dispatch Workflow | Chapter III (Sec. 3.15) | Lifecycle Flowchart (`04_CHAPTER_3_METHODOLOGY.md` + `diagram-index 7.1–7.11`) | **Specification Ready** |
| **Figure 4.1** | AgriSense Three-Tier Polyglot System Block Diagram | Chapter IV (Sec. 4.1) | Block Diagram (`05_CHAPTER_4_SYSTEM_DESIGN_IMPLEMENTATION.md` + Mermaid) | **Specification & Mermaid Ready** |
| **Figure 4.2** | Entity-Relationship Diagram (PostgreSQL + PostGIS Spatial Entities) | Chapter IV (Sec. 4.4) | ER Diagram (`05_CHAPTER_4_SYSTEM_DESIGN_IMPLEMENTATION.md` + `diagram-index 2.1–2.5`) | **Specification Ready** |
| **Figure 4.3** | Hybrid Multi-Database Architecture (`PostgreSQL/PostGIS`, `MongoDB`, `ChromaDB`) | Chapter IV (Sec. 4.4) | Storage Topology (`05_CHAPTER_4_SYSTEM_DESIGN_IMPLEMENTATION.md` + `diagram-index 2.8`) | **Specification Ready** |
| **Figure 4.4** | Level 0 Context and Level 1 Functional Data Flow Diagram (DFD) | Chapter IV (Sec. 4.1) | DFD Diagrams (`05_CHAPTER_4_SYSTEM_DESIGN_IMPLEMENTATION.md` + `diagram-index 9.1–9.7`) | **Specification Ready** |
| **Figure 4.5** | Notification State Machine, Retry Backoff, and Channel Fallback Architecture | Chapter IV (Sec. 4.7) | State Machine (`05_CHAPTER_4_SYSTEM_DESIGN_IMPLEMENTATION.md` + `diagram-index 7.8–7.10`) | **Specification Ready** |
| **Figure 5.1** | Feature Importance & Yield/Confusion Evaluation Plots (`Crop Intelligence` & `Disease`) | Chapter V (Sec. 5.4, 5.6) | Existing PNGs: `ai-service/AgriSense_Crop_Intelligence/reports/evaluation/{confusion_matrix.png, feature_importance.png, yield_evaluation.png}` | **Verified Repo PNGs Available** *(Note: legacy `disease_confusion_matrix.png` is tiny-subset only—do not confuse with EfficientNet-B4)* |
| **Figure 5.2** | Multi-Horizon Price Trends & Volatility Charts (`EDA` & Revalidated Forecast Table Plots) | Chapter V (Sec. 5.7) | Existing PNGs: `ai-service/reports/eda/{price_trends.png, price_distribution.png}` | **Verified Repo PNGs Available** |
| **Figure 5.3** | Authenticated Farmer Dashboard UI (Localized Mandi Prices & Weather Summary) | Chapter V (Sec. 5.13) | Live Web Screenshot | **`REQUIRED DATA`** *(Must be captured live during Word assembly)* |
| **Figure 5.4** | Land Parcel Polygon Editor (`Leaflet`) and Soil Health Card vs. SoilGrids View | Chapter V (Sec. 5.13) | Live Web Screenshot | **`REQUIRED DATA`** |
| **Figure 5.5** | Plant Disease Detection Upload, Confidence Warning Banner, and Grad-CAM Overlay | Chapter V (Sec. 5.13) | Live Web Screenshot | **`REQUIRED DATA`** |
| **Figure 5.6** | Bilingual English/Kannada RAG Chatbot Advisory Response with Cited Sources | Chapter V (Sec. 5.13) | Live Web Screenshot | **`REQUIRED DATA`** |
