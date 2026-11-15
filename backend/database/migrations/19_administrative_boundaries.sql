BEGIN;

CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE IF NOT EXISTS administrative_boundaries (
  geographic_id VARCHAR(128) PRIMARY KEY,
  level VARCHAR(24) NOT NULL CHECK (level IN ('country', 'state', 'district', 'taluk', 'village')),
  parent_geographic_id VARCHAR(128) REFERENCES administrative_boundaries(geographic_id),
  country_id VARCHAR(128),
  country_name VARCHAR(160),
  state_id VARCHAR(128),
  state_name VARCHAR(160),
  district_id VARCHAR(128),
  district_name VARCHAR(160),
  taluk_id VARCHAR(128),
  taluk_name VARCHAR(160),
  village_id VARCHAR(128),
  village_name VARCHAR(160),
  boundary_geom geometry(MultiPolygon, 4326) NOT NULL,
  data_available BOOLEAN NOT NULL DEFAULT TRUE,
  source VARCHAR(255) NOT NULL,
  source_version VARCHAR(128),
  observed_at DATE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS administrative_boundaries_geom_gix
  ON administrative_boundaries USING GIST (boundary_geom);
CREATE INDEX IF NOT EXISTS administrative_boundaries_level_idx
  ON administrative_boundaries (level);
CREATE INDEX IF NOT EXISTS administrative_boundaries_hierarchy_idx
  ON administrative_boundaries (state_id, district_id, taluk_id, village_id);

COMMIT;
