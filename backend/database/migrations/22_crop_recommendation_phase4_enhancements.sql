-- ==============================================================================
-- Migration 22: Phase 4 Crop Recommendation Rule Traceability, Feedback & Priors
-- Non-destructive incremental migration preserving existing crops & profiles.
-- ==============================================================================

BEGIN;

-- 1. Extend crop_agronomic_profiles with explicit source review date & rule soil organic/N targets
ALTER TABLE crop_agronomic_profiles
  ADD COLUMN IF NOT EXISTS source_review_date DATE,
  ADD COLUMN IF NOT EXISTS organic_carbon_min_g_kg NUMERIC(5,2),
  ADD COLUMN IF NOT EXISTS organic_carbon_opt_g_kg NUMERIC(5,2),
  ADD COLUMN IF NOT EXISTS nitrogen_min_kg_ha NUMERIC(6,2),
  ADD COLUMN IF NOT EXISTS geographic_applicability VARCHAR(255);

-- 2. Extend farmer feedback with optional planted-crop/sowing capture while keeping
-- explicit separation from verified agronomic ground-truth outcomes.
ALTER TABLE crop_recommendation_feedback
  ADD COLUMN IF NOT EXISTS actual_crop_planted VARCHAR(160),
  ADD COLUMN IF NOT EXISTS sowing_date DATE,
  ADD COLUMN IF NOT EXISTS harvest_outcome_summary VARCHAR(255),
  ADD COLUMN IF NOT EXISTS is_ground_truth_verified BOOLEAN NOT NULL DEFAULT FALSE;

-- 3. Optional verified district-season agricultural crop history priors
-- Must ONLY be populated from verified government/ICRISAT census datasets.
CREATE TABLE IF NOT EXISTS district_crop_history_priors (
  id BIGSERIAL PRIMARY KEY,
  state_name VARCHAR(160) NOT NULL,
  district_name VARCHAR(160) NOT NULL,
  season VARCHAR(32) NOT NULL CHECK (season IN ('Kharif', 'Rabi', 'Summer', 'Year-round')),
  crop_name VARCHAR(160) NOT NULL,
  area_share_pct NUMERIC(6,2) CHECK (area_share_pct IS NULL OR (area_share_pct BETWEEN 0 AND 100)),
  mean_yield_t_ha NUMERIC(8,3) CHECK (mean_yield_t_ha IS NULL OR mean_yield_t_ha >= 0),
  yield_cv NUMERIC(6,4) CHECK (yield_cv IS NULL OR yield_cv >= 0),
  years_observed SMALLINT NOT NULL DEFAULT 0 CHECK (years_observed >= 0),
  baseline_period VARCHAR(64) NOT NULL,
  source_dataset VARCHAR(255) NOT NULL,
  license_name VARCHAR(128) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_district_crop_priors_lookup
  ON district_crop_history_priors (LOWER(state_name), LOWER(district_name), season, LOWER(crop_name));

-- 4. Store top-level abstention & recommendation_status explicitly on runs
ALTER TABLE crop_recommendation_runs
  ADD COLUMN IF NOT EXISTS abstained BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS missing_inputs JSONB NOT NULL DEFAULT '[]'::jsonb;

COMMIT;
