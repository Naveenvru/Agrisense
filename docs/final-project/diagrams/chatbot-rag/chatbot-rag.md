# Chatbot, NLP, and RAG diagrams

The application-aware chatbot is implemented in `ApplicationChatService`. It classifies intent, scopes all private data by authenticated user ID, conditionally retrieves tasks/market/weather context, queries ChromaDB through `AiMlServiceClient` and the FastAPI RAG routes, and sends a grounded prompt to Gemini on the backend.

## Figure 5.1: Complete chatbot architecture

```mermaid
flowchart LR
  F[Farmer message] --> C[POST /ai/chat or /ai/rag/chat]
  C --> I[IntentRouterService]
  I --> CTX[ApplicationChatService]
  CTX --> PG[(PostgreSQL farmer data)]
  CTX --> GIS[(PostGIS parcel location)]
  CTX --> MO[(MongoDB market/weather)]
  CTX -->|AiMlServiceClient HTTP| PY[FastAPI RAG routes]
  PY --> CH[(ChromaDB agricultural knowledge)]
  CTX --> PROMPT[Structured grounded prompt]
  PROMPT --> G[Gemini backend call]
  G --> RESP[Grounded response]
  RESP --> F
```

## Figure 5.2: Farmer query processing

```mermaid
sequenceDiagram
  participant F as Farmer
  participant API as NestJS controller
  participant S as ApplicationChatService
  participant R as IntentRouter
  participant DB as PostgreSQL/PostGIS/MongoDB
  participant AI as FastAPI RAG service
  participant CH as ChromaDB
  participant L as Gemini
  F->>API: Message + authenticated JWT
  API->>S: answer(req.user.id, prompt, history)
  S->>R: classify(prompt)
  R-->>S: intent
  S->>DB: Retrieve only intent-relevant context
  S->>AI: Search RAG with crop filter and top-K
  AI->>CH: Semantic vector query
  CH-->>AI: Ranked documents
  AI-->>S: Relevance-filtered knowledge
  S->>L: Structured context + grounding rules
  L-->>S: Response
  S-->>API: Answer and context metadata
  API-->>F: Response
```

## Figure 5.3: Intent classification and retrieval gates

```mermaid
flowchart TD
  Q[Prompt] --> R[IntentRouterService]
  R --> TASK[Task / calendar intent]
  R --> PRICE[Commodity price / trend intent]
  R --> GENERAL[General agriculture intent]
  TASK --> T[Retrieve farmer tasks]
  PRICE --> P[Retrieve registered-crop market records]
  GENERAL --> T
  GENERAL --> K[Search FastAPI RAG route]
  PRICE --> K
  TASK --> K
  Q --> K
```

## Figure 5.4: PostgreSQL, MongoDB and PostGIS context collection

```mermaid
flowchart LR
  UID[Authenticated req.user.id] --> PF[farmer_profiles]
  PF --> CR[farmer_crops / parcels]
  PF --> EV[calendar_events]
  CR --> MP[Mongo market query]
  PF --> LOC[PostGIS location query]
  LOC --> WX[Mongo weather cache]
  PF --> CTX[Context object]
  CR --> CTX
  EV --> CTX
  MP --> CTX
  WX --> CTX
```

## Figure 5.5: PostGIS location retrieval

```mermaid
flowchart LR
  PID[farmer_profile_id] --> SQL["SELECT ST_Y(location), ST_X(location)"]
  SQL --> COORD[Latitude / longitude]
  COORD --> KEY[Location cache key]
  KEY --> WEATHER[Latest Mongo weather observation]
```

## Figure 5.6: ChromaDB document ingestion

```mermaid
flowchart TD
  DOC[Verified agricultural text] --> CHUNK[chunk_text: 600 words, 80 overlap]
  CHUNK --> META[title, crop, topic, publisher, source date]
  META --> EMB[EmbeddingFunction]
  EMB --> ADD[add_custom_document]
  ADD --> C[(agricultural_advisories)]
```

## Figure 5.7: Semantic search and top-K retrieval

```mermaid
flowchart LR
  Q[Farmer prompt] --> API[FastAPI /api/rag/search]
  API --> E[BAAI-bge-m3-compatible embedding]
  E --> C[(ChromaDB)]
  C --> K[Top-K = 5]
  K --> SCORE[relevance_score >= 0.35]
  SCORE --> KNOW[Knowledge context with source/date]
```

## Figure 5.8: Context construction

```mermaid
flowchart TB
  META[retrievedAt and intent] --> C[Structured context]
  FARMER[Profile and language] --> C
  LAND[Land and parcel fields] --> C
  CROPS[Registered active crops] --> C
  TASKS[Tasks, status and updatedAt] --> C
  MARKET[Prices, source and observedAt] --> C
  WEATHER[Weather and timestamp] --> C
  KNOW[Knowledge and relevance] --> C
  C --> PROMPT[Grounded Gemini prompt]
```

## Figure 5.9: Gemini prompt and response generation

```mermaid
sequenceDiagram
  participant S as ApplicationChatService
  participant G as GeminiService
  participant API as Google Gemini
  S->>G: groundedPrompt(context, question, history)
  G->>API: Backend-only generateContent
  API-->>G: Generated text
  G-->>S: Response or explicit unavailable error
  S-->>S: Preserve source timestamps and no-invention rule
```

## Figure 5.10: Complete RAG workflow

```mermaid
flowchart LR
  Q[Question] --> INT[Intent]
  INT --> APP[Application context]
  Q --> RET[FastAPI semantic retrieval]
  RET --> FILTER[Metadata and relevance filter]
  APP --> JOIN[Context construction]
  FILTER --> JOIN
  JOIN --> LLM[Gemini]
  LLM --> A[Grounded answer]
```

## Figure 5.11: Multilingual chatbot processing

```mermaid
flowchart LR
  Q[English / Kannada / supported language] --> DETECT[Intent and embedding language handling]
  DETECT --> RET[Same scoped data retrieval]
  RET --> PROMPT[Preferred farmer language in prompt]
  PROMPT --> G[Gemini multilingual response]
  G --> A[Localized answer]
```

## Figure 5.12: Data isolation boundary

```mermaid
flowchart TB
  JWT[Authenticated JWT] --> UID[Server-side user ID]
  UID --> WHERE[Repository ownership predicates]
  WHERE --> OWN[Only farmer's profile, crops, parcels, tasks]
  BODY[Client farmerId] -. ignored for ownership .-> BLOCK[No cross-farmer access]
```

## Figure 5.13: RAG implementation status

```mermaid
flowchart LR
  ING[FastAPI ingestion route and persistent Chroma collection] --> READY[Implemented]
  TOPK[Top-K and relevance threshold] --> READY
  GEM[Gemini synthesis] --> CONFIG[Implemented; provider availability/configuration required]
  LIVE[Live multi-store request] --> VERIFY[Not runtime-verified]
```
