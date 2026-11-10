# Database diagrams

The diagrams use entity/table names from TypeORM entities and migration names. Fields shown are the important keys and domain fields, not an exhaustive schema dump.

## Figure 2.1: Complete PostgreSQL ER diagram

```mermaid
erDiagram
  users ||--o| farmer_profiles : owns
  users ||--o| notification_preferences : configures
  users ||--o{ notification_consents : grants
  users ||--o{ decision_traces : requests
  users ||--o{ generated_reports : generates
  users ||--o| user_settings : stores
  farmer_profiles ||--o{ farmer_land_parcels : contains
  farmer_land_parcels ||--o{ farmer_crops : hosts
  crops ||--o{ farmer_crops : catalogues
  crops ||--o{ crop_calendar_templates : defines
  farmer_crops ||--o{ calendar_events : schedules
  files ||--o{ disease_logs : stores
  diseases ||--o{ disease_treatments : treats
  users ||--o{ disease_logs : submits
  weather_locations ||--o{ weather_history : records
  crops ||--o{ market_price_history : prices
  files ||--o{ knowledge_documents : stores
  crops ||--o{ knowledge_documents : scopes
  users ||--o{ chat_history : owns
  crops ||--o{ ai_predictions : forecasts
  ai_predictions ||--o{ prediction_explanations : explains
  farmer_profiles ||--o{ crop_recommendations : receives
  crops ||--o{ crop_recommendations : recommends
  notification_jobs ||--o{ notification_attempts : records
  users {
    bigint id PK
    varchar name
    varchar phone_number
    varchar preferred_language
  }
  farmer_profiles {
    bigint id PK
    bigint user_id FK
    varchar district
    varchar state
    numeric total_land_area
  }
  farmer_land_parcels {
    bigint id PK
    bigint farmer_profile_id FK
    geography location
    geometry boundary_geom
    varchar soil_type
  }
  crops {
    bigint id PK
    varchar crop_name
    varchar scientific_name
    int duration_days
  }
  farmer_crops {
    bigint id PK
    bigint parcel_id FK
    bigint crop_id FK
    date sowing_date
    varchar status
  }
  calendar_events {
    bigint id PK
    bigint farmer_crop_id FK
    date event_date
    boolean is_completed
    boolean is_cancelled
    date rescheduled_from
  }
  notification_preferences {
    bigint user_id PK, FK
    boolean whatsapp_enabled
    boolean sms_enabled
    varchar timezone
  }
  notification_consents {
    bigint id PK
    bigint user_id FK
    varchar channel
    varchar consent_status
  }
  notification_jobs {
    bigint id PK
    bigint user_id FK
    varchar execution_status
    varchar idempotency_key
  }
  notification_attempts {
    bigint id PK
    bigint job_id FK
    varchar channel
    varchar status
  }
  user_settings {
    bigint user_id PK, FK
    boolean ai_assistance_enabled
    boolean personalized_recommendations_enabled
  }
  files {
    bigint id PK
    bigint uploaded_by FK
    varchar file_category
  }
  diseases {
    bigint id PK
    bigint crop_id FK
    varchar disease_name
  }
  disease_treatments {
    bigint id PK
    bigint disease_id FK
    varchar treatment_type
  }
  disease_logs {
    bigint id PK
    bigint user_id FK
    bigint file_id FK
    bigint disease_id FK
  }
  weather_locations {
    bigint id PK
    geography location
  }
  weather_history {
    bigint id PK
    bigint location_id FK
    timestamp recorded_at
  }
  market_price_history {
    bigint id PK
    bigint crop_id FK
    date recorded_date
  }
  knowledge_documents {
    bigint id PK
    bigint file_id FK
    bigint crop_id FK
  }
  chat_history {
    bigint id PK
    bigint user_id FK
    varchar session_id
  }
  ai_predictions {
    bigint id PK
    bigint crop_id FK
    varchar prediction_type
  }
  prediction_explanations {
    bigint prediction_id PK, FK
    varchar factor_name PK
  }
  crop_recommendations {
    bigint id PK
    bigint farmer_profile_id FK
    bigint recommended_crop_id FK
  }
  decision_traces {
    bigint id PK
    bigint user_id FK
    varchar trace_id
  }
  generated_reports {
    bigint id PK
    bigint user_id FK
    varchar report_type
  }
```

This is the complete logical relationship view of the unified PostgreSQL schema. The source schema also contains satellite processing and vegetation observation tables; those operational GIS tables are shown in Figure 2.3 because their one-to-one job/result relationship is easier to read there.

## Figure 2.2: Farmer management relationships

```mermaid
erDiagram
  users ||--o| farmer_profiles : "1 to 0..1"
  farmer_profiles ||--o{ farmer_land_parcels : "1 to many"
  users ||--o| settings : "1 to 0..1"
  users {
    id PK
    email
    name
    preferred_language
  }
  farmer_profiles {
    id PK
    user_id FK
    village
    district
    state
  }
  farmer_land_parcels {
    id PK
    farmer_profile_id FK
    parcel_name
    area_acres
  }
  settings {
    user_id PK
    ai_assistance_enabled
    personalized_recommendations_enabled
  }
```

## Figure 2.3: Land parcel and geospatial relationships

```mermaid
flowchart LR
  FP[farmer_profiles.id] -->|farmer_profile_id| LP[farmer_land_parcels]
  LP --> LOC[location geography POINT SRID 4326]
  LP --> BND[boundary_geom geometry POLYGON SRID 4326]
  BND --> VAL[ST_IsValid validation]
  BND --> AREA[ST_Area geography calculation]
  LP --> IDX[GiST spatial indexes]
  style LOC fill:#e5e7eb
  style BND fill:#e5e7eb
```

## Figure 2.4: Crop and crop calendar relationships

```mermaid
erDiagram
  crops ||--o{ crop_calendar_templates : has
  crops ||--o{ farmer_crops : selected_as
  farmer_land_parcels ||--o{ farmer_crops : planted_on
  farmer_crops ||--o{ calendar_events : instantiates
  crops {
    id PK
    crop_name
    duration_days
    water_requirement
  }
  crop_calendar_templates {
    id PK
    crop_id FK
    task_name
    task_description
    offset_days
  }
  farmer_crops {
    id PK
    parcel_id FK
    crop_id FK
    sowing_date
    expected_harvest_date
    status
  }
  calendar_events {
    id PK
    farmer_crop_id FK
    event_date
    task_name
  }
```

## Figure 2.5: Calendar event lifecycle persistence

```mermaid
erDiagram
  farmer_crops ||--o{ calendar_events : owns
  calendar_events ||--o{ notification_jobs : triggers
  notification_jobs ||--o{ notification_attempts : has
  calendar_events {
    bigint id PK
    bigint farmer_crop_id FK
    date event_date
    boolean is_completed
    boolean is_cancelled
    timestamp completed_at
    timestamp cancelled_at
    date rescheduled_from
    varchar source_condition_id
  }
  notification_jobs {
    bigint id PK
    bigint user_id FK
    varchar execution_status
    timestamp scheduled_at
    int retry_count
  }
  notification_attempts {
    bigint id PK
    bigint job_id FK
    varchar channel
    varchar status
    varchar provider_message_id
  }
```

## Figure 2.6: MongoDB collection structure

```mermaid
flowchart TB
  M[(MongoDB)]
  M --> WP[weather collections / cached observations]
  M --> PR[market_prices_v2]
  M --> AR[market_arrivals]
  M --> TR[market_trends]
  M --> RAW[market_raw]
  M --> INT[intelligence and collector records]
  PR --> F1[commodity, market, district, state, date, min/modal/max]
  AR --> F2[commodity, market, arrival quantity, date]
  TR --> F3[trend aggregates and timestamps]
  WP --> F4[location key, temperature, humidity, rainfall, timestamp]
```

## Figure 2.7: ChromaDB collection and embedding architecture

```mermaid
flowchart LR
  DOC[Verified agricultural documents] --> ING[IngestionPipeline]
  ING --> CHUNK[600-word chunks with 80-word overlap]
  CHUNK --> META[Crop/topic/source/date metadata]
  META --> EMB[BAAI-bge-m3-compatible embedding function]
  EMB --> COL[(Chroma collection: agricultural_advisories)]
  COL --> Q[Top-K semantic query]
  Q --> R[Relevance score threshold]
```

## Figure 2.8: Multi-database architecture

```mermaid
flowchart LR
  APP[NestJS + FastAPI] --> PG[(PostgreSQL)]
  PG --> GIS[(PostGIS columns and indexes)]
  APP --> MO[(MongoDB)]
  APP --> CH[(ChromaDB)]
  APP --> FILE[(Model/checkpoint files)]
  PG ---|farmer-owned relational source| APP
  MO ---|market/weather source| APP
  CH ---|agricultural knowledge source| APP
  FILE ---|local inference artifact| APP
```
