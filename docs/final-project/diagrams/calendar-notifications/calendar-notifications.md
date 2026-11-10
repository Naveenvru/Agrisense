# Crop-calendar and notification diagrams

Calendar events are date-based TypeORM records linked to farmer crops. The dispatcher reads active events, builds a digest, enforces channel consent, records attempts, and never treats missing provider credentials as successful delivery.

## Figure 7.1: Crop-calendar generation

```mermaid
flowchart LR
  CROP[Registered farmer crop] --> TEMPLATE[crop_calendar_templates]
  TEMPLATE --> OFFSET[Task offsets from sowing/lifecycle]
  OFFSET --> EVENT[calendar_events]
  EVENT --> DB[(PostgreSQL)]
  DB --> UI[Calendar UI]
```

## Figure 7.2: Task lifecycle state machine

```mermaid
stateDiagram-v2
  [*] --> PENDING
  PENDING --> COMPLETED: complete endpoint
  PENDING --> RESCHEDULED: reschedule endpoint
  PENDING --> CANCELLED: cancel endpoint
  RESCHEDULED --> COMPLETED
  RESCHEDULED --> CANCELLED
  COMPLETED --> [*]
  CANCELLED --> [*]
```

## Figure 7.3: Task creation and persistence

```mermaid
sequenceDiagram
  participant U as Farmer
  participant UI as CalendarService
  participant API as CalendarController
  participant S as CalendarService
  participant DB as PostgreSQL
  U->>UI: Create or generate crop task
  UI->>API: Authenticated request
  API->>S: Validate ownership and crop
  S->>DB: Insert calendar_events
  DB-->>S: Persisted event
  S-->>UI: Event DTO
  UI-->>U: Calendar refresh
```

## Figure 7.4: Pending-to-completed transition

```mermaid
flowchart LR
  P[Pending active event] --> PUT[POST /calendar/events/:id/complete]
  PUT --> OWN[Ownership check]
  OWN --> SAVE[is_completed = true, completed_at]
  SAVE --> REFRESH[Frontend refresh]
  SAVE --> REM[Reminder eligibility removed]
```

## Figure 7.5: Rescheduling workflow

```mermaid
flowchart LR
  E[Active calendar event] --> R[POST /reschedule with ISO date]
  R --> CHECK[Ownership and date validation]
  CHECK --> SAVE[event_date updated; rescheduled_from retained]
  SAVE --> UI[Calendar state refresh]
  SAVE --> JOB[Future reminder uses new date]
```

## Figure 7.6: Cancellation workflow

```mermaid
flowchart LR
  E[Active event] --> C[POST /cancel]
  C --> SAVE[is_cancelled = true; cancelled_at]
  SAVE --> LIST[findAll excludes cancelled]
  SAVE --> NOTIFY[No future reminder digest entry]
```

## Figure 7.7: Weather-triggered rescheduling boundary

```mermaid
flowchart LR
  W[Weather/condition observation] --> DEC[Relevant condition decision]
  DEC -->|source_condition_id present| RES[Reschedule only related event]
  DEC -->|not relevant or unavailable| NO[No calendar mutation]
  RES --> DB[(calendar_events)]
```

The source model supports a `source_condition_id` link; this diagram does not claim a live weather-trigger worker beyond that persistence boundary.

## Figure 7.8: Notification scheduling

```mermaid
flowchart TD
  ACTIVE[Active incomplete calendar events] --> DUE[Upcoming / pending / overdue selection]
  DUE --> TZ[Farmer timezone and delivery time]
  TZ --> IDEM[Idempotent notification_job]
  IDEM --> QUEUE[pending or retry_pending]
  QUEUE --> DISPATCH[NotificationDispatcherService]
```

## Figure 7.9: WhatsApp-first dispatch

```mermaid
flowchart LR
  JOB[Notification job] --> PLAN[Consent-aware delivery plan]
  PLAN --> WA{WhatsApp consent + enabled?}
  WA -->|yes| SENDWA[WhatsApp provider boundary]
  WA -->|no| SMS{Separate SMS consent + enabled?}
  SENDWA -->|success| SENT[sent + provider message id]
  SENDWA -->|failure| SMS
  SMS --> SENDSMS[SMS provider boundary]
  SENDSMS --> SENT
  SMS -->|not allowed| FAIL[failed; no false delivery]
```

## Figure 7.10: Retry and delivery tracking

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> processing
  processing --> sent: provider success
  processing --> retry_pending: provider failure
  retry_pending --> processing: next poll
  retry_pending --> failed: retry limit reached
  processing --> cancelled: no active events
  sent --> [*]
  failed --> [*]
  cancelled --> [*]
```

## Figure 7.11: Calendar-to-notification relationship

```mermaid
flowchart TB
  C[calendar_events] -->|active, incomplete, date eligible| J[notification_jobs]
  J --> A[notification_attempts]
  C -->|completed or cancelled| X[Excluded from reminder body]
  J --> H[Notification history API]
```
