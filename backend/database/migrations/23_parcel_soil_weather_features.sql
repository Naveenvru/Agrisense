-- ==============================================================================
-- Migration 23: Phase 5 Persistent Soil Cache, Manual Lab Tests & Parcel Features
-- Non-destructive migration; preserves historical measurements and observations.
-- ==============================================================================

BEGIN;

-- 1. Persistent Farmer / Laboratory Soil Health Card Measurements
-- Append-only history per parcel; newer verified lab measurements take precedence
-- over remote estimates without deleting prior lab records.
CREATE TABLE IF NOT EXISTS farmer_soil_tests (
  id BIGSERIAL PRIMARY KEY,
  parcel_id BIGINT NOT NULL REFERENCES farmer_land_parcels(id) ON DELETE CASCADE,
  user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  lab_name VARCHAR(200),
  source_reference VARCHAR(255) NOT NULL DEFAULT 'Farmer / Soil Testing Laboratory',
  sample_date DATE NOT NULL,
  depth_label VARCHAR(32) NOT NULL DEFAULT '0-15cm',
  original_measurement JSONB NOT NULL DEFAULT '{}'::jsonb,
  ph NUMERIC(4,2) CHECK (ph IS NULL OR (ph BETWEEN 0 AND 14)),
  sand_percent NUMERIC(5,2) CHECK (sand_percent IS NULL OR (sand_percent BETWEEN 0 AND 100)),
  clay_percent NUMERIC(5,2) CHECK (clay_percent IS NULL OR (clay_percent BETWEEN 0 AND 100)),
  silt_percent NUMERIC(5,2) CHECK (silt_percent IS NULL OR (silt_percent BETWEEN 0 AND 100)),
  soc_g_per_kg NUMERIC(7,3) CHECK (soc_g_per_kg IS NULL OR soc_g_per_kg >= 0),
  nitrogen_g_per_kg NUMERIC(7,4) CHECK (nitrogen_g_per_kg IS NULL OR nitrogen_g_per_kg >= 0),
  bulk_density_g_per_cm3 NUMERIC(5,3) CHECK (bulk_density_g_per_cm3 IS NULL OR bulk_density_g_per_cm3 > 0),
  phosphorus_kg_ha NUMERIC(8,2) CHECK (phosphorus_kg_ha IS NULL OR phosphorus_kg_ha >= 0),
  potassium_kg_ha NUMERIC(8,2) CHECK (potassium_kg_ha IS NULL OR potassium_kg_ha >= 0),
  soil_texture_label VARCHAR(80),
  verified BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_farmer_soil_tests_parcel_date
  ON farmer_soil_tests (parcel_id, sample_date DESC, created_at DESC);

-- 2. Persistent Remote Soil Cache (e.g. ISRIC SoilGrids v2.0 250m spatial estimates)
-- Keeps raw provider response and mapped profile across restarts with long cache TTL.
CREATE TABLE IF NOT EXISTS parcel_soil_cache (
  id BIGSERIAL PRIMARY KEY,
  location_key VARCHAR(64) NOT NULL UNIQUE,
  latitude NUMERIC(9,6) NOT NULL,
  longitude NUMERIC(9,6) NOT NULL,
  source_provider VARCHAR(120) NOT NULL DEFAULT 'ISRIC SoilGrids v2.0',
  spatial_resolution_meters INTEGER NOT NULL DEFAULT 250,
  measurement_classification VARCHAR(48) NOT NULL DEFAULT 'modeled_spatial_estimate',
  raw_response JSONB,
  mapped_profile JSONB NOT NULL,
  retrieved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_parcel_soil_cache_expires
  ON parcel_soil_cache (expires_at);

-- 3. Persistent Unified Traceable Feature Record (one current snapshot per parcel)
-- Stores separate per-domain freshness timestamps and preserves source/depth/unit/type.
CREATE TABLE IF NOT EXISTS parcel_feature_records (
  id BIGSERIAL PRIMARY KEY,
  parcel_id BIGINT NOT NULL UNIQUE REFERENCES farmer_land_parcels(id) ON DELETE CASCADE,
  farmer_profile_id BIGINT NOT NULL REFERENCES farmer_profiles(id) ON DELETE CASCADE,
  latitude NUMERIC(9,6) NOT NULL,
  longitude NUMERIC(9,6) NOT NULL,
  district VARCHAR(160),
  state VARCHAR(160),
  feature_records JSONB NOT NULL DEFAULT '[]'::jsonb,
  soil_snapshot JSONB,
  weather_current_snapshot JSONB,
  weather_forecast_snapshot JSONB,
  historical_climate_snapshot JSONB,
  ist_daily_summary JSONB,
  soil_fetched_at TIMESTAMPTZ,
  soil_expires_at TIMESTAMPTZ,
  weather_current_fetched_at TIMESTAMPTZ,
  weather_current_expires_at TIMESTAMPTZ,
  weather_forecast_fetched_at TIMESTAMPTZ,
  weather_forecast_expires_at TIMESTAMPTZ,
  aggregated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_parcel_feature_records_farmer
  ON parcel_feature_records (farmer_profile_id, updated_at DESC);

COMMIT;
