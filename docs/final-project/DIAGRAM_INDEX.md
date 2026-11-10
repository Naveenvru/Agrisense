# AgriSense diagram index

All diagrams below are editable Mermaid source. The status describes what the source supports, not whether external providers were live-verified.

| Figure | Diagram title | File path | Report section | Status |
|---|---|---|---|---|
| 1.1 | Complete AgriSense system architecture | [architecture/system-architecture.md](./diagrams/architecture/system-architecture.md) | System architecture | Implemented boundaries |
| 1.2 | Frontend, backend and AI-service communication | [architecture/system-architecture.md](./diagrams/architecture/system-architecture.md) | System architecture | Implemented path |
| 1.3 | Three-tier application architecture | [architecture/system-architecture.md](./diagrams/architecture/system-architecture.md) | System architecture | Implemented layers |
| 1.4 | Supported service communication | [architecture/system-architecture.md](./diagrams/architecture/system-architecture.md) | System architecture | Modular NestJS + AI boundary |
| 1.5 | Technology stack | [architecture/system-architecture.md](./diagrams/architecture/system-architecture.md) | System architecture | Source-supported |
| 1.6 | Deployment architecture | [architecture/system-architecture.md](./diagrams/architecture/system-architecture.md) | Deployment | Target topology |
| 1.7 | External API integration | [architecture/system-architecture.md](./diagrams/architecture/system-architecture.md) | Integrations | Credentials/live health required |
| 2.1 | Complete PostgreSQL ER diagram | [database/database-architecture.md](./diagrams/database/database-architecture.md) | Database design | Unified schema relationships |
| 2.2 | Farmer management relationships | [database/database-architecture.md](./diagrams/database/database-architecture.md) | Database design | Source entities |
| 2.3 | Land parcel and geospatial relationships | [database/database-architecture.md](./diagrams/database/database-architecture.md) | Database design | PostGIS source |
| 2.4 | Crop and crop calendar relationships | [database/database-architecture.md](./diagrams/database/database-architecture.md) | Database design | Source entities |
| 2.5 | Calendar event lifecycle persistence | [database/database-architecture.md](./diagrams/database/database-architecture.md) | Calendar design | Source entities |
| 2.6 | MongoDB collection structure | [database/database-architecture.md](./diagrams/database/database-architecture.md) | Database design | Collection names from source |
| 2.7 | ChromaDB collection and embedding architecture | [database/database-architecture.md](./diagrams/database/database-architecture.md) | RAG design | Persistent collection |
| 2.8 | Multi-database architecture | [database/database-architecture.md](./diagrams/database/database-architecture.md) | Database design | Source boundaries |
| 3.1 | Raw agricultural dataset ingestion | [data-engineering/data-engineering.md](./diagrams/data-engineering/data-engineering.md) | Data engineering | Implemented scripts |
| 3.2 | Data cleaning and validation | [data-engineering/data-engineering.md](./diagrams/data-engineering/data-engineering.md) | Data engineering | Implemented checks |
| 3.3 | Duplicate detection and resolution | [data-engineering/data-engineering.md](./diagrams/data-engineering/data-engineering.md) | Data engineering | Hash/audit path |
| 3.4 | Data quarantine workflow | [data-engineering/data-engineering.md](./diagrams/data-engineering/data-engineering.md) | Data engineering | Quarantine artifacts |
| 3.5 | Standardization pipeline | [data-engineering/data-engineering.md](./diagrams/data-engineering/data-engineering.md) | Data engineering | Canonical records |
| 3.6 | Feature engineering | [data-engineering/data-engineering.md](./diagrams/data-engineering/data-engineering.md) | Data engineering | Price/weather/arrival features |
| 3.7 | Historical weather integration | [data-engineering/data-engineering.md](./diagrams/data-engineering/data-engineering.md) | Data engineering | Acquisition and validation |
| 3.8 | Market arrivals integration | [data-engineering/data-engineering.md](./diagrams/data-engineering/data-engineering.md) | Data engineering | Lagged features |
| 3.9 | Market-to-weather geographic matching | [data-engineering/data-engineering.md](./diagrams/data-engineering/data-engineering.md) | Data engineering | Matching workflow |
| 3.10 | Chronological split and data-to-model lifecycle | [data-engineering/data-engineering.md](./diagrams/data-engineering/data-engineering.md) | Data engineering | Train/validation/test |
| 4.1 | Price prediction architecture | [machine-learning/machine-learning.md](./diagrams/machine-learning/machine-learning.md) | Machine learning | Implemented suite |
| 4.2 | Time-series forecasting workflow | [machine-learning/machine-learning.md](./diagrams/machine-learning/machine-learning.md) | Machine learning | Implemented workflow |
| 4.3 | Lag and rolling-window features | [machine-learning/machine-learning.md](./diagrams/machine-learning/machine-learning.md) | Machine learning | Feature path |
| 4.4 | Weather and arrival feature integration | [machine-learning/machine-learning.md](./diagrams/machine-learning/machine-learning.md) | Machine learning | Feature path |
| 4.5 | Candidate model roles | [machine-learning/machine-learning.md](./diagrams/machine-learning/machine-learning.md) | Machine learning | Ridge/tree/boosting candidates |
| 4.6 | LightGBM, XGBoost and CatBoost prediction flow | [machine-learning/machine-learning.md](./diagrams/machine-learning/machine-learning.md) | Machine learning | Implemented candidates |
| 4.7 | Model training, evaluation and selection | [machine-learning/machine-learning.md](./diagrams/machine-learning/machine-learning.md) | Machine learning | Validation-led selection |
| 4.8 | Model registry and inference | [machine-learning/machine-learning.md](./diagrams/machine-learning/machine-learning.md) | Machine learning | Joblib artifact path |
| 4.9 | LSTM, GRU and ensemble implementation status | [machine-learning/machine-learning.md](./diagrams/machine-learning/machine-learning.md) | Machine learning | Experiments, not asserted deployed |
| 4.10 | Forecast inference route | [machine-learning/machine-learning.md](./diagrams/machine-learning/machine-learning.md) | Machine learning | FastAPI route and fallback explicitly shown |
| 5.1 | Complete chatbot architecture | [chatbot-rag/chatbot-rag.md](./diagrams/chatbot-rag/chatbot-rag.md) | Chatbot/RAG | Implemented orchestration |
| 5.2 | Farmer query processing | [chatbot-rag/chatbot-rag.md](./diagrams/chatbot-rag/chatbot-rag.md) | Chatbot/RAG | Implemented path |
| 5.3 | Intent classification and retrieval gates | [chatbot-rag/chatbot-rag.md](./diagrams/chatbot-rag/chatbot-rag.md) | Chatbot/RAG | Intent router |
| 5.4 | PostgreSQL, MongoDB and PostGIS context collection | [chatbot-rag/chatbot-rag.md](./diagrams/chatbot-rag/chatbot-rag.md) | Chatbot/RAG | Authenticated scope |
| 5.5 | PostGIS location retrieval | [chatbot-rag/chatbot-rag.md](./diagrams/chatbot-rag/chatbot-rag.md) | Chatbot/RAG | Source query |
| 5.6 | ChromaDB document ingestion | [chatbot-rag/chatbot-rag.md](./diagrams/chatbot-rag/chatbot-rag.md) | Chatbot/RAG | Chunk and metadata path |
| 5.7 | Semantic search and top-K retrieval | [chatbot-rag/chatbot-rag.md](./diagrams/chatbot-rag/chatbot-rag.md) | Chatbot/RAG | Top-K and threshold |
| 5.8 | Context construction | [chatbot-rag/chatbot-rag.md](./diagrams/chatbot-rag/chatbot-rag.md) | Chatbot/RAG | Structured context |
| 5.9 | Gemini prompt and response generation | [chatbot-rag/chatbot-rag.md](./diagrams/chatbot-rag/chatbot-rag.md) | Chatbot/RAG | Backend-only provider |
| 5.10 | Complete RAG workflow | [chatbot-rag/chatbot-rag.md](./diagrams/chatbot-rag/chatbot-rag.md) | Chatbot/RAG | Implemented path |
| 5.11 | Multilingual chatbot processing | [chatbot-rag/chatbot-rag.md](./diagrams/chatbot-rag/chatbot-rag.md) | Chatbot/RAG | Language-aware path |
| 5.12 | Data isolation boundary | [chatbot-rag/chatbot-rag.md](./diagrams/chatbot-rag/chatbot-rag.md) | Security | Server-side user scope |
| 5.13 | RAG implementation status | [chatbot-rag/chatbot-rag.md](./diagrams/chatbot-rag/chatbot-rag.md) | Chatbot/RAG | Runtime limitations shown |
| 6.1 | Image upload workflow | [disease-detection/disease-detection.md](./diagrams/disease-detection/disease-detection.md) | Disease detection | Source path |
| 6.2 | Image preprocessing | [disease-detection/disease-detection.md](./diagrams/disease-detection/disease-detection.md) | Disease detection | Source transforms |
| 6.3 | Model loading | [disease-detection/disease-detection.md](./diagrams/disease-detection/disease-detection.md) | Disease detection | Fail-closed |
| 6.4 | Actual inference workflow | [disease-detection/disease-detection.md](./diagrams/disease-detection/disease-detection.md) | Disease detection | Checkpoint-dependent |
| 6.5 | Confidence threshold handling | [disease-detection/disease-detection.md](./diagrams/disease-detection/disease-detection.md) | Disease detection | 0.60 / 0.85 tiers |
| 6.6 | Prediction response | [disease-detection/disease-detection.md](./diagrams/disease-detection/disease-detection.md) | Disease detection | JSON response |
| 6.7 | Frontend-to-FastAPI status | [disease-detection/disease-detection.md](./diagrams/disease-detection/disease-detection.md) | Disease detection | Current dependency blocker |
| 7.1 | Crop-calendar generation | [calendar-notifications/calendar-notifications.md](./diagrams/calendar-notifications/calendar-notifications.md) | Calendar | Source path |
| 7.2 | Task lifecycle state machine | [calendar-notifications/calendar-notifications.md](./diagrams/calendar-notifications/calendar-notifications.md) | Calendar | Persistent states |
| 7.3 | Task creation and persistence | [calendar-notifications/calendar-notifications.md](./diagrams/calendar-notifications/calendar-notifications.md) | Calendar | Endpoint flow |
| 7.4 | Pending-to-completed transition | [calendar-notifications/calendar-notifications.md](./diagrams/calendar-notifications/calendar-notifications.md) | Calendar | Endpoint flow |
| 7.5 | Rescheduling workflow | [calendar-notifications/calendar-notifications.md](./diagrams/calendar-notifications/calendar-notifications.md) | Calendar | Endpoint flow |
| 7.6 | Cancellation workflow | [calendar-notifications/calendar-notifications.md](./diagrams/calendar-notifications/calendar-notifications.md) | Calendar | Endpoint flow |
| 7.7 | Weather-triggered rescheduling boundary | [calendar-notifications/calendar-notifications.md](./diagrams/calendar-notifications/calendar-notifications.md) | Calendar | Persistence boundary |
| 7.8 | Notification scheduling | [calendar-notifications/calendar-notifications.md](./diagrams/calendar-notifications/calendar-notifications.md) | Notifications | Job creation |
| 7.9 | WhatsApp-first dispatch | [calendar-notifications/calendar-notifications.md](./diagrams/calendar-notifications/calendar-notifications.md) | Notifications | Consent policy |
| 7.10 | Retry and delivery tracking | [calendar-notifications/calendar-notifications.md](./diagrams/calendar-notifications/calendar-notifications.md) | Notifications | Job states |
| 7.11 | Calendar-to-notification relationship | [calendar-notifications/calendar-notifications.md](./diagrams/calendar-notifications/calendar-notifications.md) | Notifications | Source relationship |
| 8.1 | Use-case diagram | [uml/uml.md](./diagrams/uml/uml.md) | UML | Source actors |
| 8.2 | Class diagram | [uml/uml.md](./diagrams/uml/uml.md) | UML | Source classes |
| 8.3 | Registration and login sequence | [uml/uml.md](./diagrams/uml/uml.md) | UML | Auth endpoints |
| 8.4 | Farmer profile retrieval sequence | [uml/uml.md](./diagrams/uml/uml.md) | UML | Profile API |
| 8.5 | Crop registration sequence | [uml/uml.md](./diagrams/uml/uml.md) | UML | Crop API |
| 8.6 | Chatbot question sequence | [uml/uml.md](./diagrams/uml/uml.md) | UML | AI API |
| 8.7 | Task completion sequence | [uml/uml.md](./diagrams/uml/uml.md) | UML | Calendar endpoint |
| 8.8 | Task rescheduling sequence | [uml/uml.md](./diagrams/uml/uml.md) | UML | Calendar endpoint |
| 8.9 | Disease detection sequence | [uml/uml.md](./diagrams/uml/uml.md) | UML | NestJS to FastAPI |
| 8.10 | Notification delivery sequence | [uml/uml.md](./diagrams/uml/uml.md) | UML | Consent and attempts |
| 8.11 | Market price retrieval sequence | [uml/uml.md](./diagrams/uml/uml.md) | UML | MongoDB market path |
| 8.12 | Activity diagram for a farm task | [uml/uml.md](./diagrams/uml/uml.md) | UML | Task lifecycle |
| 9.1 | DFD Level 0 context diagram | [data-flow/data-flow.md](./diagrams/data-flow/data-flow.md) | Data flow | System context |
| 9.2 | DFD Level 1 major processes | [data-flow/data-flow.md](./diagrams/data-flow/data-flow.md) | Data flow | Major processes |
| 9.3 | DFD Level 2 chatbot | [data-flow/data-flow.md](./diagrams/data-flow/data-flow.md) | Data flow | Chatbot |
| 9.4 | DFD Level 2 market intelligence | [data-flow/data-flow.md](./diagrams/data-flow/data-flow.md) | Data flow | Market pipeline |
| 9.5 | DFD Level 2 price prediction | [data-flow/data-flow.md](./diagrams/data-flow/data-flow.md) | Data flow | Forecasting |
| 9.6 | DFD Level 2 disease detection | [data-flow/data-flow.md](./diagrams/data-flow/data-flow.md) | Data flow | Disease inference |
| 9.7 | DFD Level 2 calendar and notifications | [data-flow/data-flow.md](./diagrams/data-flow/data-flow.md) | Data flow | Calendar/jobs |

## Audit notes

- The diagrams are source-level representations, not evidence of live provider availability.
- No diagram depicts a fabricated fallback response, arbitrary SQL execution, or unconsented notification.
- LSTM, GRU, and ensemble experiments are explicitly marked as not asserted deployed components.
- SVG/PNG renderings are not committed because no renderer is installed and the current machine has critically low free disk space.
