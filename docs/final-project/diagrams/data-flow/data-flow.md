# Data-flow diagrams

The DFDs show actual stores and service boundaries. External providers are marked as external and are not represented as locally verified data sources.

## Figure 9.1: DFD Level 0 context diagram

```mermaid
flowchart LR
  F[Farmer] --> A((AgriSense))
  A --> F
  A <--> PG[(PostgreSQL/PostGIS)]
  A <--> MO[(MongoDB)]
  A <--> CH[(ChromaDB)]
  A --> AI[Python AI service]
  A -.-> EXT[External providers]
```

## Figure 9.2: DFD Level 1 major processes

```mermaid
flowchart TB
  F[Farmer] --> P1[1 Authentication and profile]
  F --> P2[2 Farm, crop and calendar]
  F --> P3[3 Market and weather intelligence]
  F --> P4[4 Chatbot and RAG]
  F --> P5[5 Disease inference]
  P1 --> PG[(PostgreSQL)]
  P2 --> PG
  P3 --> PG
  P3 --> MO[(MongoDB)]
  P4 --> PG
  P4 --> MO
  P4 --> CH[(ChromaDB)]
  P5 --> AI[FastAPI + model]
```

## Figure 9.3: DFD Level 2 chatbot

```mermaid
flowchart LR
  Q[Farmer query] --> I[Intent classification]
  I --> R[Scoped application retrieval]
  R --> PG[(PostgreSQL/PostGIS)]
  R --> MO[(MongoDB)]
  Q --> S[Semantic search]
  S --> CH[(ChromaDB)]
  PG --> C[Context object]
  MO --> C
  CH --> C
  C --> G[Gemini]
  G --> A[Grounded answer]
```

## Figure 9.4: DFD Level 2 market intelligence

```mermaid
flowchart LR
  EXT[Market provider] --> COL[Collector and normalizer]
  COL --> RAW[Raw market data lake]
  COL --> MO[(market_prices_v2 / arrivals / trends)]
  MO --> API[Authenticated NestJS market API]
  API --> UI[Market dashboard]
```

## Figure 9.5: DFD Level 2 price prediction

```mermaid
flowchart LR
  MO[(Historical prices)] --> FE[Feature engineering]
  WEATHER[(Weather)] --> FE
  ARR[(Arrivals)] --> FE
  FE --> SPLIT[Chronological split]
  SPLIT --> TRAIN[Model suite]
  TRAIN --> REG[Joblib artifact]
  REG --> INF[Forecast inference]
```

## Figure 9.6: DFD Level 2 disease detection

```mermaid
flowchart LR
  IMG[Uploaded image] --> N[NestJS client]
  N --> F[FastAPI route]
  F --> V[Validation and preprocessing]
  V --> M[Trained PyTorch checkpoint]
  M --> P[Confidence and top-k prediction]
  P --> F --> N --> UI[Frontend result]
```

## Figure 9.7: DFD Level 2 calendar and notifications

```mermaid
flowchart LR
  FARMER[Farmer action] --> CAL[CalendarController / Service]
  CAL --> DB[(calendar_events)]
  DB --> SEL[Active incomplete event selector]
  SEL --> JOB[(notification_jobs)]
  JOB --> DSP[NotificationDispatcherService]
  DSP --> WA[WhatsApp]
  DSP --> SMS[SMS fallback]
  DSP --> ATT[(delivery attempts)]
  DB --> UI[Calendar UI]
```
