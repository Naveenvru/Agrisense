ALTER TABLE calendar_events
  ADD COLUMN IF NOT EXISTS is_cancelled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMP NULL,
  ADD COLUMN IF NOT EXISTS rescheduled_from DATE NULL;

CREATE INDEX IF NOT EXISTS idx_calendar_events_active_date
  ON calendar_events (farmer_crop_id, event_date)
  WHERE is_cancelled = FALSE;
