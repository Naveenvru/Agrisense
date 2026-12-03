-- ==============================================================================
-- Migration 20: Hybrid Crop Recommendation System Schema
-- Reconciles legacy flat crop_recommendations and introduces versioned
-- agronomic profiles, district seasonal climate normals, reproducible runs,
-- separated agronomic ranking items, decision feedback, and crop outcomes.
-- ==============================================================================

BEGIN;

-- Archive the unused legacy flat crop_recommendations table only if it is empty
DO $$
BEGIN
  IF to_regclass('public.crop_recommendations') IS NOT NULL
     AND to_regclass('public.legacy_crop_recommendations_archive') IS NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.crop_recommendations LIMIT 1) THEN
      ALTER TABLE public.crop_recommendations RENAME TO legacy_crop_recommendations_archive;
    END IF;
  END IF;
END $$;

-- 1. Versioned Crop Agronomic Profiles (Variety, Agro-Climatic Zone, Rotation)
CREATE TABLE IF NOT EXISTS crop_agronomic_profiles (
  id BIGSERIAL PRIMARY KEY,
  crop_id BIGINT NOT NULL REFERENCES crops(id) ON DELETE CASCADE,
  variety_name VARCHAR(160),
  agro_climatic_zone VARCHAR(160) NOT NULL DEFAULT 'Karnataka-Baseline',
  rotation_family VARCHAR(100) NOT NULL,
  incompatible_prev_families TEXT[] NOT NULL DEFAULT '{}'::text[],
  beneficial_prev_families TEXT[] NOT NULL DEFAULT '{}'::text[],
  min_rotation_gap_seasons SMALLINT NOT NULL DEFAULT 1 CHECK (min_rotation_gap_seasons >= 0),
  root_depth_class VARCHAR(24) NOT NULL DEFAULT 'medium' CHECK (root_depth_class IN ('shallow', 'medium', 'deep')),
  recommended_soil_depths_cm TEXT[] NOT NULL DEFAULT ARRAY['0-5cm', '15-30cm']::text[],
  seasons TEXT[] NOT NULL DEFAULT '{}'::text[],
  sowing_months_kharif SMALLINT[] NOT NULL DEFAULT '{}'::smallint[],
  sowing_months_rabi SMALLINT[] NOT NULL DEFAULT '{}'::smallint[],
  sowing_months_summer SMALLINT[] NOT NULL DEFAULT '{}'::smallint[],
  ph_min NUMERIC(4,2) NOT NULL CHECK (ph_min BETWEEN 3.0 AND 10.0),
  ph_max NUMERIC(4,2) NOT NULL CHECK (ph_max BETWEEN 3.0 AND 10.0 AND ph_min <= ph_max),
  ph_absolute_min NUMERIC(4,2) NOT NULL CHECK (ph_absolute_min <= ph_min),
  ph_absolute_max NUMERIC(4,2) NOT NULL CHECK (ph_absolute_max >= ph_max),
  sand_min_pct NUMERIC(5,2) NOT NULL CHECK (sand_min_pct BETWEEN 0 AND 100),
  sand_max_pct NUMERIC(5,2) NOT NULL CHECK (sand_max_pct BETWEEN 0 AND 100 AND sand_min_pct <= sand_max_pct),
  clay_min_pct NUMERIC(5,2) NOT NULL CHECK (clay_min_pct BETWEEN 0 AND 100),
  clay_max_pct NUMERIC(5,2) NOT NULL CHECK (clay_max_pct BETWEEN 0 AND 100 AND clay_min_pct <= clay_max_pct),
  opt_temp_min_c NUMERIC(5,2) NOT NULL,
  opt_temp_max_c NUMERIC(5,2) NOT NULL CHECK (opt_temp_min_c <= opt_temp_max_c),
  lethal_temp_min_c NUMERIC(5,2) NOT NULL CHECK (lethal_temp_min_c <= opt_temp_min_c),
  lethal_temp_max_c NUMERIC(5,2) NOT NULL CHECK (lethal_temp_max_c >= opt_temp_max_c),
  season_rain_min_mm NUMERIC(7,2) CHECK (season_rain_min_mm IS NULL OR season_rain_min_mm >= 0),
  season_rain_max_mm NUMERIC(7,2) CHECK (season_rain_max_mm IS NULL OR season_rain_max_mm >= season_rain_min_mm),
  seasonal_water_mm_min NUMERIC(7,2) CHECK (seasonal_water_mm_min IS NULL OR seasonal_water_mm_min >= 0),
  seasonal_water_mm_max NUMERIC(7,2) CHECK (seasonal_water_mm_max IS NULL OR seasonal_water_mm_max >= seasonal_water_mm_min),
  compatible_irrigation TEXT[] NOT NULL DEFAULT ARRAY['Drip', 'Sprinkler', 'Canal', 'Borewell', 'Rainfed']::text[],
  waterlogging_sensitive BOOLEAN NOT NULL DEFAULT FALSE,
  provenance_source VARCHAR(255) NOT NULL,
  profile_version VARCHAR(64) NOT NULL DEFAULT 'v1.0-draft',
  validation_status VARCHAR(48) NOT NULL DEFAULT 'draft-pending-agronomist-signoff'
    CHECK (validation_status IN ('draft-pending-agronomist-signoff', 'agronomist-validated', 'deprecated')),
  effective_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_crop_agronomic_profile_version
  ON crop_agronomic_profiles (crop_id, COALESCE(variety_name, ''), agro_climatic_zone, profile_version);
CREATE INDEX IF NOT EXISTS idx_crop_agronomic_profiles_crop
  ON crop_agronomic_profiles (crop_id, validation_status);

-- 2. Historical District / Agro-Climatic Zone Seasonal Climate Normals
-- Populated strictly from verified meteorological datasets (IMD / NASA POWER).
CREATE TABLE IF NOT EXISTS district_climate_normals (
  id BIGSERIAL PRIMARY KEY,
  geographic_id VARCHAR(128) REFERENCES administrative_boundaries(geographic_id) ON DELETE SET NULL,
  state_name VARCHAR(160) NOT NULL,
  district_name VARCHAR(160) NOT NULL,
  agro_climatic_zone VARCHAR(160),
  season VARCHAR(32) NOT NULL CHECK (season IN ('Kharif', 'Rabi', 'Summer', 'Annual')),
  month SMALLINT CHECK (month IS NULL OR (month BETWEEN 1 AND 12)),
  mean_temp_min_c NUMERIC(5,2) NOT NULL,
  mean_temp_max_c NUMERIC(5,2) NOT NULL CHECK (mean_temp_min_c <= mean_temp_max_c),
  mean_rainfall_mm NUMERIC(8,2) NOT NULL CHECK (mean_rainfall_mm >= 0),
  rainy_days_mean SMALLINT CHECK (rainy_days_mean IS NULL OR rainy_days_mean >= 0),
  baseline_period VARCHAR(32) NOT NULL,
  source_dataset VARCHAR(160) NOT NULL,
  dataset_version VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_district_climate_normals_lookup
  ON district_climate_normals (LOWER(state_name), LOWER(district_name), season);

-- 3. Reproducible Recommendation Runs (Immutable Input, Weight & Evidence Snapshots)
CREATE TABLE IF NOT EXISTS crop_recommendation_runs (
  id UUID PRIMARY KEY,
  farmer_profile_id BIGINT NOT NULL REFERENCES farmer_profiles(id) ON DELETE CASCADE,
  parcel_id BIGINT NOT NULL REFERENCES farmer_land_parcels(id) ON DELETE CASCADE,
  season VARCHAR(32) NOT NULL CHECK (season IN ('Kharif', 'Rabi', 'Summer', 'Year-round')),
  sowing_month SMALLINT CHECK (sowing_month IS NULL OR (sowing_month BETWEEN 1 AND 12)),
  status VARCHAR(32) NOT NULL CHECK (status IN ('available', 'partial-evidence', 'insufficient-evidence', 'no-eligible-crops')),
  engine_version VARCHAR(32) NOT NULL,
  scoring_weights_snapshot JSONB NOT NULL,
  input_parameters_snapshot JSONB NOT NULL,
  evidence_quality_snapshot JSONB NOT NULL,
  evidence_bundle_snapshot JSONB NOT NULL,
  limitations JSONB NOT NULL DEFAULT '[]'::jsonb,
  explanation_payload JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_crop_rec_runs_farmer_created
  ON crop_recommendation_runs (farmer_profile_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_crop_rec_runs_parcel_created
  ON crop_recommendation_runs (parcel_id, created_at DESC);

-- 4. Per-Candidate Deterministic Ranking & Separate Market Assessment
CREATE TABLE IF NOT EXISTS crop_recommendation_items (
  id BIGSERIAL PRIMARY KEY,
  run_id UUID NOT NULL REFERENCES crop_recommendation_runs(id) ON DELETE CASCADE,
  crop_id BIGINT NOT NULL REFERENCES crops(id) ON DELETE RESTRICT,
  agronomic_profile_id BIGINT REFERENCES crop_agronomic_profiles(id) ON DELETE SET NULL,
  profile_version VARCHAR(64),
  agronomic_rank INTEGER CHECK (agronomic_rank IS NULL OR agronomic_rank >= 1),
  eligibility VARCHAR(32) NOT NULL CHECK (eligibility IN ('eligible', 'conditional', 'ineligible', 'insufficient-evidence')),
  agronomic_suitability_score NUMERIC(5,2),
  agronomic_completeness_pct NUMERIC(5,2) NOT NULL DEFAULT 0,
  agronomic_factor_scores JSONB NOT NULL,
  rotation_assessment JSONB NOT NULL,
  market_assessment JSONB NOT NULL,
  reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
  risks JSONB NOT NULL DEFAULT '[]'::jsonb,
  missing_evidence JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_crop_rec_items_run_rank
  ON crop_recommendation_items (run_id, agronomic_rank NULLS LAST);

-- 5. Farmer Decision Acceptance Feedback (Strictly Separated from Harvest Outcomes)
CREATE TABLE IF NOT EXISTS crop_recommendation_feedback (
  id BIGSERIAL PRIMARY KEY,
  run_id UUID NOT NULL REFERENCES crop_recommendation_runs(id) ON DELETE CASCADE,
  item_id BIGINT REFERENCES crop_recommendation_items(id) ON DELETE SET NULL,
  crop_id BIGINT NOT NULL REFERENCES crops(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  decision_status VARCHAR(24) NOT NULL CHECK (decision_status IN ('accepted', 'rejected', 'modified', 'deferred')),
  reason_code VARCHAR(64),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_crop_rec_feedback_run
  ON crop_recommendation_feedback (run_id, created_at DESC);

-- 6. Post-Season Verified Agricultural Outcomes (Strictly Post-Harvest / Failure)
CREATE TABLE IF NOT EXISTS crop_cycle_outcomes (
  id BIGSERIAL PRIMARY KEY,
  farmer_crop_id BIGINT NOT NULL UNIQUE REFERENCES farmer_crops(id) ON DELETE CASCADE,
  recommendation_run_id UUID REFERENCES crop_recommendation_runs(id) ON DELETE SET NULL,
  recommendation_item_id BIGINT REFERENCES crop_recommendation_items(id) ON DELETE SET NULL,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  crop_outcome_status VARCHAR(24) NOT NULL CHECK (crop_outcome_status IN ('harvested', 'failed', 'abandoned')),
  actual_yield_kg NUMERIC(12,2) CHECK (actual_yield_kg IS NULL OR actual_yield_kg >= 0),
  failure_reason VARCHAR(160),
  input_cost_inr NUMERIC(12,2) CHECK (input_cost_inr IS NULL OR input_cost_inr >= 0),
  gross_revenue_inr NUMERIC(12,2) CHECK (gross_revenue_inr IS NULL OR gross_revenue_inr >= 0),
  soil_health_card_verified BOOLEAN NOT NULL DEFAULT FALSE,
  farmer_notes TEXT,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_crop_cycle_outcomes_run
  ON crop_cycle_outcomes (recommendation_run_id);

COMMIT;
