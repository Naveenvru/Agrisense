CREATE TABLE calendar_revisions (
  revision_id BIGSERIAL PRIMARY KEY,
  farmer_id BIGINT NOT NULL,
  farmer_crop_id BIGINT NOT NULL,
  revision_number INTEGER NOT NULL CHECK (revision_number > 0),
  previous_revision_id BIGINT REFERENCES calendar_revisions(revision_id) ON DELETE RESTRICT,
  idempotency_key VARCHAR(200) NOT NULL,
  triggering_event_id VARCHAR(128),
  trigger_source VARCHAR(80) NOT NULL,
  update_reason TEXT NOT NULL,
  generation_method VARCHAR(32) NOT NULL,
  processing_status VARCHAR(20) NOT NULL DEFAULT 'committed'
    CHECK (processing_status IN ('committed', 'archived')),
  changed_tasks JSONB NOT NULL DEFAULT '{}'::jsonb,
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  calendar_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
  committed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_calendar_revisions_cycle_number UNIQUE (farmer_crop_id, revision_number),
  CONSTRAINT uq_calendar_revisions_cycle_idempotency UNIQUE (farmer_crop_id, idempotency_key)
);

CREATE INDEX ix_calendar_revisions_farmer_cycle
  ON calendar_revisions (farmer_id, farmer_crop_id, revision_number DESC);

CREATE TABLE calendar_update_requests (
  request_id BIGSERIAL PRIMARY KEY,
  farmer_id BIGINT NOT NULL,
  farmer_crop_id BIGINT NOT NULL,
  idempotency_key VARCHAR(200) NOT NULL,
  source_module VARCHAR(80) NOT NULL,
  source_event_id VARCHAR(128),
  status VARCHAR(20) NOT NULL CHECK (status IN ('processing', 'committed', 'unchanged', 'failed')),
  attempt_count INTEGER NOT NULL DEFAULT 1 CHECK (attempt_count > 0),
  revision_id BIGINT REFERENCES calendar_revisions(revision_id) ON DELETE RESTRICT,
  last_error VARCHAR(160),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_calendar_update_requests_cycle_key UNIQUE (farmer_crop_id, idempotency_key)
);

CREATE INDEX ix_calendar_update_requests_status_updated
  ON calendar_update_requests (status, updated_at);

ALTER TABLE farmer_crops
  ADD COLUMN calendar_revision INTEGER NOT NULL DEFAULT 0
  CHECK (calendar_revision >= 0);

ALTER TABLE calendar_events
  ADD COLUMN is_superseded BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN superseded_at TIMESTAMPTZ,
  ADD COLUMN superseded_by_revision_id BIGINT REFERENCES calendar_revisions(revision_id) ON DELETE RESTRICT;

ALTER TABLE notification_jobs
  ADD COLUMN payload JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE calendar_events
  ADD COLUMN completion_evidence JSONB;

CREATE INDEX idx_calendar_events_active_date_a10_03
  ON calendar_events (farmer_crop_id, event_date)
  WHERE is_cancelled = FALSE AND is_superseded = FALSE;

INSERT INTO calendar_revisions (
  farmer_id,
  farmer_crop_id,
  revision_number,
  idempotency_key,
  trigger_source,
  update_reason,
  generation_method,
  processing_status,
  changed_tasks,
  calendar_snapshot
)
SELECT
  profile.user_id,
  cycle.id,
  1,
  'a10_03_baseline',
  'migration_baseline',
  'Immutable snapshot of the calendar before transactional revision tracking.',
  'migration_baseline',
  'committed',
  jsonb_build_object('baselineTaskCount', COUNT(event.id)),
  jsonb_agg(
    jsonb_build_object(
      'id', event.id,
      'eventDate', event.event_date,
      'taskName', event.task_name,
      'taskDescription', event.task_description,
      'isCompleted', event.is_completed,
      'completedAt', event.completed_at,
      'completionEvidence', event.completion_evidence,
      'isCancelled', event.is_cancelled,
      'cancelledAt', event.cancelled_at,
      'rescheduledFrom', event.rescheduled_from,
      'isSuperseded', FALSE,
      'supersededAt', NULL,
      'supersededByRevisionId', NULL,
      'generatedByWeather', event.generated_by_weather,
      'generatedByAi', event.generated_by_ai,
      'sourceConditionId', event.source_condition_id,
      'createdAt', event.created_at,
      'updatedAt', event.updated_at
    ) ORDER BY event.event_date, event.id
  )
FROM farmer_crops cycle
JOIN farmer_land_parcels parcel ON parcel.id = cycle.parcel_id
JOIN farmer_profiles profile ON profile.id = parcel.farmer_profile_id
JOIN calendar_events event ON event.farmer_crop_id = cycle.id
GROUP BY profile.user_id, cycle.id;

UPDATE farmer_crops cycle
SET calendar_revision = 1
WHERE EXISTS (
  SELECT 1 FROM calendar_events event WHERE event.farmer_crop_id = cycle.id
);
