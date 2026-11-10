# Architecture diagrams

These editable Mermaid flowcharts, sequence diagrams, and architecture views are embedded directly in this document. They are derived from the current React, NestJS, Python AI, PostgreSQL/PostGIS, MongoDB, and ChromaDB source tree. Green nodes are agricultural/domain concerns, blue nodes are application services, gray nodes are data stores, and purple nodes are AI/ML components. A dashed edge means the source integration exists but live operation or provider credentials are not currently verified.

```mermaid
%%{init: {"theme": "base", "themeVariables": {"primaryColor": "#dbeafe", "primaryTextColor": "#172033", "primaryBorderColor": "#2563eb", "lineColor": "#64748b", "secondaryColor": "#dcfce7", "tertiaryColor": "#f3f4f6", "fontFamily": "Arial"}}}%%
flowchart LR
  LEGEND_DOMAIN[Green: agricultural/domain]
  LEGEND_APP[Blue: application service]
  LEGEND_DATA[Gray: database/storage]
  LEGEND_AI[Purple: AI/ML]
  LEGEND_DOMAIN --- LEGEND_APP --- LEGEND_DATA --- LEGEND_AI
  style LEGEND_DOMAIN fill:#dcfce7,stroke:#15803d
  style LEGEND_APP fill:#dbeafe,stroke:#2563eb
  style LEGEND_DATA fill:#f3f4f6,stroke:#6b7280
  style LEGEND_AI fill:#ede9fe,stroke:#7c3aed
```

The legend above applies to the flowcharts in this document. Each figure is an editable Mermaid diagram and is intentionally kept in the same Markdown document as its title, caption, and explanation.

## Figure 1.1: Complete AgriSense system architecture

```mermaid
%%{init: {"theme": "base", "themeVariables": {"primaryColor": "#dbeafe", "primaryTextColor": "#172033", "primaryBorderColor": "#2563eb", "lineColor": "#64748b", "secondaryColor": "#dcfce7", "tertiaryColor": "#f3f4f6", "fontFamily": "Arial"}}}%%
flowchart LR
  F[Farmer] --> FE[React + TypeScript + Vite frontend]
  FE -->|JWT REST calls| API[NestJS backend]
  API --> AUTH[Auth and farmer profile modules]
  API --> CAL[Calendar and notification modules]
  API --> AI[AI and Gemini modules]
  API --> MARKET[Market, weather and intelligence modules]
  AUTH --> PG[(PostgreSQL)]
  CAL --> PG
  MARKET --> PG
  MARKET --> MONGO[(MongoDB)]
  AI --> PG
  AI --> MONGO
  AI -->|AiMlServiceClient HTTP| PY[FastAPI AI service]
  PY --> CHROMA[(ChromaDB persistent RAG)]
  AI -->|backend-only provider call| GEM[Google Gemini]
  PY --> MODEL[(Disease checkpoint)]
  PY -->|RAG endpoints| CHROMA
  MARKET -. external provider .-> WEATHER[OpenWeather]
  MARKET -. external provider .-> MANDI[Mandi API]
  CAL -. consented delivery adapter .-> WA[WhatsApp provider boundary]
  CAL -. consented fallback adapter .-> SMS[SMS provider boundary]
```

The browser is limited to authenticated backend APIs. Farmer-owned relational data is read from PostgreSQL, semi-structured market/weather data from MongoDB, knowledge retrieval from ChromaDB, and disease/forecast/RAG inference through the Python service. Dashed integrations require provider credentials or runtime services; the notification module currently provides consent, job, and attempt persistence plus provider boundaries rather than a verified outbound delivery.

## Figure 1.2: Frontend, backend and AI-service communication

```mermaid
%%{init: {"theme": "base", "themeVariables": {"primaryColor": "#dbeafe", "primaryTextColor": "#172033", "primaryBorderColor": "#2563eb", "lineColor": "#64748b", "secondaryColor": "#dcfce7", "tertiaryColor": "#f3f4f6", "fontFamily": "Arial"}}}%%
sequenceDiagram
  participant B as Browser
  participant N as NestJS API
  participant P as PostgreSQL
  participant M as MongoDB
  participant C as ChromaDB
  participant G as Gemini
  participant F as FastAPI AI service
  B->>N: Authenticated REST request
  N->>P: User-scoped relational query
  N->>M: Market/weather query when relevant
  N->>F: Semantic top-K RAG query
  F->>C: Query ChromaDB
  C-->>F: Ranked knowledge results
  N->>G: Grounded prompt (backend only)
  N->>F: Disease/RAG HTTP request when selected
  F-->>N: Inference or retrieval result
  N-->>B: Structured response
```

## Figure 1.3: Three-tier application architecture

```mermaid
%%{init: {"theme": "base", "themeVariables": {"primaryColor": "#dbeafe", "primaryTextColor": "#172033", "primaryBorderColor": "#2563eb", "lineColor": "#64748b", "secondaryColor": "#dcfce7", "tertiaryColor": "#f3f4f6", "fontFamily": "Arial"}}}%%
flowchart TB
  subgraph Presentation
    UI[React pages and feature services]
  end
  subgraph Application
    REST[NestJS controllers]
    DOMAIN[NestJS services and guards]
    WORKER[Notification dispatcher]
  end
  subgraph Data
    SQL[(PostgreSQL + PostGIS)]
    DOC[(MongoDB)]
    VEC[(ChromaDB)]
    FILES[(Model and report artifacts)]
  end
  UI --> REST --> DOMAIN
  DOMAIN --> SQL
  DOMAIN --> DOC
  DOMAIN --> VEC
  WORKER --> SQL
  DOMAIN --> FILES
```

## Figure 1.4: Supported service communication

```mermaid
%%{init: {"theme": "base", "themeVariables": {"primaryColor": "#dbeafe", "primaryTextColor": "#172033", "primaryBorderColor": "#2563eb", "lineColor": "#64748b", "secondaryColor": "#dcfce7", "tertiaryColor": "#f3f4f6", "fontFamily": "Arial"}}}%%
flowchart LR
  FE[Frontend] -->|HTTP/JWT| N[NestJS monolith]
  N -->|TypeORM| PG[(PostgreSQL)]
  N -->|Mongoose services| MG[(MongoDB)]
  N -->|HTTP| AI[FastAPI AI service]
  AI -->|local persistent client| CH[(ChromaDB)]
  AI -->|local checkpoint| CK[PyTorch checkpoint]
  N -->|provider SDK/HTTP| GM[Gemini]
  N -. optional .-> WH[OpenWeather / Mandi]
```

The repository supports a service boundary for the Python AI service, but the backend remains a modular NestJS application rather than a fleet of independently deployed microservices.

## Figure 1.5: Technology stack

```mermaid
%%{init: {"theme": "base", "themeVariables": {"primaryColor": "#dbeafe", "primaryTextColor": "#172033", "primaryBorderColor": "#2563eb", "lineColor": "#64748b", "secondaryColor": "#dcfce7", "tertiaryColor": "#f3f4f6", "fontFamily": "Arial"}}}%%
flowchart TB
  UI[React 19 / TypeScript / Vite / Tailwind / React Query]
  API[NestJS / TypeScript / TypeORM / JWT]
  REL[PostgreSQL / PostGIS]
  DOC[MongoDB / Mongoose]
  PY[Python / FastAPI / PyTorch / Pillow]
  ML[scikit-learn / XGBoost / LightGBM / CatBoost]
  RAG[ChromaDB / BAAI-bge-m3-compatible embeddings]
  EXT[Gemini / OpenWeather / Mandi / notification provider boundaries]
  UI --> API --> REL
  API --> DOC
  API --> PY
  PY --> RAG
  PY --> ML
  API --> EXT
```

## Figure 1.6: Deployment architecture

```mermaid
%%{init: {"theme": "base", "themeVariables": {"primaryColor": "#dbeafe", "primaryTextColor": "#172033", "primaryBorderColor": "#2563eb", "lineColor": "#64748b", "secondaryColor": "#dcfce7", "tertiaryColor": "#f3f4f6", "fontFamily": "Arial"}}}%%
flowchart TB
  subgraph Browser
    B[Farmer browser]
  end
  subgraph ApplicationHost
    V[Vite-built static frontend]
    N[NestJS process]
    P[FastAPI process]
  end
  subgraph DataHost
    PG[(PostgreSQL/PostGIS)]
    MO[(MongoDB)]
    CH[(ChromaDB directory)]
    CK[(Disease/model artifacts)]
  end
  B --> V
  B --> N
  N --> PG
  N --> MO
  N --> P
  P --> CH
  P --> CK
  N -. configured providers .-> EXT[External APIs and notification adapters]
```

This is a deployment view of the implemented boundaries, not a claim that a production deployment currently exists.

## Figure 1.7: External API integration

```mermaid
%%{init: {"theme": "base", "themeVariables": {"primaryColor": "#dbeafe", "primaryTextColor": "#172033", "primaryBorderColor": "#2563eb", "lineColor": "#64748b", "secondaryColor": "#dcfce7", "tertiaryColor": "#f3f4f6", "fontFamily": "Arial"}}}%%
flowchart LR
  N[NestJS backend] -->|Gemini SDK| G[Google Gemini]
  N -->|HTTP collector| O[OpenWeather]
  N -->|HTTP adapter| MP[Mandi API]
  N -. consented adapter boundary .-> W[WhatsApp provider]
  N -. consented adapter boundary .-> T[SMS provider]
  N -->|Sentinel Hub client credentials| S[Sentinel Hub Statistical API]
  N -->|Nominatim only on explicit search| GEO[Nominatim]
  style G fill:#ddd6fe
  style O fill:#d1fae5
  style MP fill:#d1fae5
  style W fill:#d1fae5
  style T fill:#d1fae5
  style S fill:#d1fae5
  style GEO fill:#d1fae5
```

OpenWeather, Gemini, Mandi, Sentinel Hub/CDSE, and Nominatim have source/configuration paths. WhatsApp and SMS are represented as consent-aware provider boundaries because this repository does not contain a verified concrete delivery client, sender registration, or live delivery evidence. Credentials, quotas, provider health, and delivery registration remain deployment responsibilities.
