# UML and interaction diagrams

These UML-style diagrams describe implemented actors, modules, and endpoint sequences. They are intentionally limited to source-supported operations.

## Figure 8.1: Use-case diagram

```mermaid
flowchart LR
  FARMER((Farmer)) --> AUTH[Register / login]
  FARMER --> PROFILE[Manage profile and parcels]
  FARMER --> CROP[Register crops]
  FARMER --> CAL[Manage calendar tasks]
  FARMER --> MARKET[View market prices]
  FARMER --> CHAT[Ask grounded chatbot]
  FARMER --> DISEASE[Upload disease image]
  FARMER --> PREF[Manage notification consent]
  OP((Operator)) --> CONFIG[Configure providers and migrations]
```

## Figure 8.2: Class diagram

```mermaid
classDiagram
  class User
  class FarmerProfile
  class LandParcel
  class Crop
  class FarmerCrop
  class CalendarEvent
  class ApplicationChatService
  class NotificationDispatcherService
  User "1" --> "0..1" FarmerProfile
  FarmerProfile "1" --> "*" LandParcel
  LandParcel "1" --> "*" FarmerCrop
  Crop "1" --> "*" FarmerCrop
  FarmerCrop "1" --> "*" CalendarEvent
  ApplicationChatService --> User
  ApplicationChatService --> FarmerProfile
  ApplicationChatService --> FarmerCrop
  ApplicationChatService --> CalendarEvent
  NotificationDispatcherService --> CalendarEvent
```

## Figure 8.3: Registration and login sequence

```mermaid
sequenceDiagram
  actor F as Farmer
  participant UI as Frontend
  participant A as AuthController
  participant S as AuthService
  participant DB as PostgreSQL
  F->>UI: Register or login
  UI->>A: POST auth endpoint
  A->>S: Validate credentials / DTO
  S->>DB: Read or create user
  DB-->>S: User record
  S-->>UI: JWT/session response
```

## Figure 8.4: Farmer profile retrieval sequence

```mermaid
sequenceDiagram
  participant UI as Frontend
  participant C as FarmerProfilesController
  participant S as FarmerProfilesService
  participant DB as PostgreSQL
  UI->>C: GET profile with JWT
  C->>S: req.user.id
  S->>DB: User-scoped profile query
  DB-->>S: Profile and parcel data
  S-->>UI: Profile DTO
```

## Figure 8.5: Crop registration sequence

```mermaid
sequenceDiagram
  actor F as Farmer
  participant UI as Frontend
  participant C as FarmerCropsController
  participant S as FarmerCropsService
  participant DB as PostgreSQL
  F->>UI: Submit crop and parcel
  UI->>C: Authenticated create request
  C->>S: Validate ownership
  S->>DB: Insert farmer_crops
  DB-->>S: Crop record
  S-->>UI: Crop response
```

## Figure 8.6: Chatbot question sequence

```mermaid
sequenceDiagram
  actor F as Farmer
  participant UI as Chat UI
  participant C as AiController
  participant S as ApplicationChatService
  participant D as PostgreSQL / MongoDB / ChromaDB
  participant G as Gemini
  F->>UI: Ask question
  UI->>C: POST /ai/chat
  C->>S: Authenticated user ID + prompt
  S->>D: Intent-gated context retrieval
  S->>G: Grounded prompt
  G-->>S: Response
  S-->>UI: Answer
```

## Figure 8.7: Task completion sequence

```mermaid
sequenceDiagram
  actor F as Farmer
  participant UI as Calendar UI
  participant C as CalendarController
  participant S as CalendarService
  participant DB as PostgreSQL
  F->>UI: Mark task complete
  UI->>C: PATCH /calendar/events/:id/complete
  C->>S: Validate authenticated ownership
  S->>DB: Update is_completed and completed_at
  DB-->>S: Updated calendar_events row
  S-->>UI: Completed event DTO
```

## Figure 8.8: Task rescheduling sequence

```mermaid
sequenceDiagram
  actor F as Farmer
  participant UI as Calendar UI
  participant C as CalendarController
  participant S as CalendarService
  participant DB as PostgreSQL
  F->>UI: Choose a new date
  UI->>C: PATCH /calendar/events/:id/reschedule
  C->>S: Validate ownership and ISO date
  S->>DB: Update event_date and rescheduled_from
  DB-->>S: Updated event
  S-->>UI: Rescheduled event DTO
```

## Figure 8.9: Disease detection sequence

```mermaid
sequenceDiagram
  actor F as Farmer
  participant UI as Frontend
  participant N as NestJS
  participant AI as FastAPI
  participant DP as DiseasePredictor
  participant JOB as NotificationDispatcher
  F->>UI: Upload leaf image
  UI->>N: Authenticated image request
  N->>AI: Inference request
  AI->>DP: Preprocess and predict
  DP-->>AI: Confidence-tiered result
  AI-->>N: JSON prediction
  N-->>UI: Confidence-tiered result
```

## Figure 8.10: Notification delivery sequence

```mermaid
sequenceDiagram
  participant S as NotificationDispatcherService
  participant DB as PostgreSQL
  participant WA as WhatsApp provider boundary
  participant SMS as SMS provider boundary
  S->>DB: Select due pending notification_jobs
  S->>DB: Read preferences and latest consent
  alt WhatsApp permitted
    S->>WA: Dispatch consented message
  else SMS permitted
    S->>SMS: Dispatch consented fallback
  else No permitted channel
    S->>DB: Record failed/blocked attempt
  end
  S->>DB: Persist notification_attempts and job status
```

## Figure 8.11: Market price retrieval sequence

```mermaid
sequenceDiagram
  actor F as Farmer
  participant UI as MarketPage
  participant C as MarketController
  participant S as MarketService
  participant M as MongoDB market_prices_v2
  F->>UI: Select commodity, market, date filters
  UI->>C: GET /market/prices
  C->>S: Validate query and user context
  S->>M: Query normalized market records
  M-->>S: Price observations
  S-->>UI: Price DTOs and source metadata
  UI-->>F: Market table/chart
```

## Figure 8.12: Activity diagram for a farm task

```mermaid
flowchart TD
  START((Start)) --> CREATE[Create event]
  CREATE --> PENDING[Pending]
  PENDING --> DEC{Farmer action?}
  DEC -->|complete| DONE[Completed]
  DEC -->|reschedule| MOVE[New event date]
  DEC -->|cancel| CANCEL[Cancelled]
  MOVE --> PENDING
  DONE --> END((End))
  CANCEL --> END
```
