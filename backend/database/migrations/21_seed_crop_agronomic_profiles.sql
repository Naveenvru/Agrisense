-- ==============================================================================
-- Migration 21: Baseline Catalog Extension & Agronomic Profiles (Draft)
-- IMPORTANT: validation_status = 'draft-pending-agronomist-signoff' until
-- reviewed against regional UAS Bengaluru / KVK / ICAR trials.
-- ==============================================================================

BEGIN;

-- Ensure core Karnataka & Indian catalog crops exist alongside the existing 10 crops
INSERT INTO crops (crop_name, scientific_name, crop_category, season, duration_days, water_requirement, ideal_temperature_min, ideal_temperature_max)
VALUES
  ('Finger Millet (Ragi)', 'Eleusine coracana', 'Cereal', 'Kharif', 115, 'Low', 18.00, 32.00),
  ('Red Gram (Tur)', 'Cajanus cajan', 'Pulse', 'Kharif', 165, 'Low', 18.00, 35.00),
  ('Groundnut', 'Arachis hypogaea', 'Oilseed', 'Kharif/Summer', 110, 'Medium', 20.00, 33.00),
  ('Bengal Gram (Chana)', 'Cicer arietinum', 'Pulse', 'Rabi', 105, 'Low', 10.00, 28.00),
  ('Sugarcane', 'Saccharum officinarum', 'Cash Crop', 'Year-round', 330, 'High', 20.00, 38.00)
ON CONFLICT (crop_name) DO NOTHING;

-- Seed draft agronomic profiles linked to crops by crop_name
INSERT INTO crop_agronomic_profiles (
  crop_id, variety_name, agro_climatic_zone, rotation_family,
  incompatible_prev_families, beneficial_prev_families, min_rotation_gap_seasons,
  root_depth_class, recommended_soil_depths_cm, seasons,
  sowing_months_kharif, sowing_months_rabi, sowing_months_summer,
  ph_min, ph_max, ph_absolute_min, ph_absolute_max,
  sand_min_pct, sand_max_pct, clay_min_pct, clay_max_pct,
  opt_temp_min_c, opt_temp_max_c, lethal_temp_min_c, lethal_temp_max_c,
  season_rain_min_mm, season_rain_max_mm, seasonal_water_mm_min, seasonal_water_mm_max,
  compatible_irrigation, waterlogging_sensitive,
  provenance_source, profile_version, validation_status
)
SELECT
  c.id, v.variety_name, v.agro_climatic_zone, v.rotation_family,
  v.incompatible_prev_families, v.beneficial_prev_families, v.min_rotation_gap_seasons,
  v.root_depth_class, v.recommended_soil_depths_cm, v.seasons,
  v.sowing_months_kharif, v.sowing_months_rabi, v.sowing_months_summer,
  v.ph_min, v.ph_max, v.ph_abs_min, v.ph_abs_max,
  v.sand_min, v.sand_max, v.clay_min, v.clay_max,
  v.opt_t_min, v.opt_t_max, v.leth_t_min, v.leth_t_max,
  v.rain_min, v.rain_max, v.water_min, v.water_max,
  v.compatible_irrigation, v.waterlogging_sensitive,
  v.provenance_source, 'uasb-fao56-v1-draft', 'draft-pending-agronomist-signoff'
FROM crops c
JOIN (VALUES
  ('Tomato', 'Determinate/Semi-determinate Hybrids', 'Karnataka-General', 'Solanaceae',
    ARRAY['Solanaceae']::text[], ARRAY['Fabaceae','Poaceae']::text[], 2, 'medium', ARRAY['0-5cm','15-30cm']::text[],
    ARRAY['Kharif','Rabi','Summer']::text[], ARRAY[6,7,8]::smallint[], ARRAY[10,11]::smallint[], ARRAY[1,2]::smallint[],
    5.5, 7.5, 4.8, 8.2, 20.0, 70.0, 10.0, 40.0, 18.0, 30.0, 10.0, 38.0, 400.0, 1000.0, 400.0, 600.0,
    ARRAY['Drip','Sprinkler','Borewell','Canal']::text[], true,
    'FAO-56 & ICAR-IIHR / UAS Bengaluru PoP baseline (draft)'),
  ('Wheat', 'DWR / Lokwan / Sharbati', 'Northern-Dry & Deccan-Rabi', 'Poaceae',
    ARRAY[]::text[], ARRAY['Fabaceae','Malvaceae']::text[], 0, 'medium', ARRAY['0-5cm','15-30cm']::text[],
    ARRAY['Rabi']::text[], ARRAY[]::smallint[], ARRAY[10,11,12]::smallint[], ARRAY[]::smallint[],
    6.0, 7.5, 5.2, 8.5, 10.0, 60.0, 15.0, 45.0, 12.0, 25.0, 4.0, 34.0, 150.0, 500.0, 350.0, 500.0,
    ARRAY['Canal','Borewell','Sprinkler','Drip']::text[], true,
    'FAO-56 & ICAR-IIWBR / UAS Dharwad Rabi PoP baseline (draft)'),
  ('Onion', 'Bellary Red / Bhima Super / Nashik Red', 'Karnataka-Dry-Zones', 'Amaryllidaceae',
    ARRAY['Amaryllidaceae']::text[], ARRAY['Fabaceae','Poaceae']::text[], 2, 'shallow', ARRAY['0-5cm','5-15cm']::text[],
    ARRAY['Kharif','Rabi']::text[], ARRAY[6,7,8]::smallint[], ARRAY[10,11,12]::smallint[], ARRAY[]::smallint[],
    6.0, 7.5, 5.2, 8.2, 20.0, 70.0, 10.0, 35.0, 15.0, 30.0, 8.0, 38.0, 350.0, 750.0, 350.0, 550.0,
    ARRAY['Drip','Sprinkler','Borewell','Canal']::text[], true,
    'FAO-56 & ICAR-DOGR / UAS PoP baseline (draft)'),
  ('Potato', 'Kufri Jyoti / Kufri Pukhraj', 'Southern-Transition & Eastern-Dry', 'Solanaceae',
    ARRAY['Solanaceae']::text[], ARRAY['Fabaceae','Poaceae']::text[], 2, 'shallow', ARRAY['0-5cm','5-15cm']::text[],
    ARRAY['Kharif','Rabi']::text[], ARRAY[6,7]::smallint[], ARRAY[10,11]::smallint[], ARRAY[]::smallint[],
    5.0, 6.5, 4.5, 7.5, 30.0, 80.0, 5.0, 30.0, 14.0, 24.0, 5.0, 32.0, 350.0, 700.0, 450.0, 650.0,
    ARRAY['Drip','Sprinkler','Borewell','Rainfed']::text[], true,
    'FAO-56 & ICAR-CPRI / UAS Hassan Potato PoP baseline (draft)'),
  ('Paddy (Rice)', 'IR-64 / Sona Masuri / Jaya', 'Karnataka-Irrigated & Coastal', 'Poaceae',
    ARRAY[]::text[], ARRAY['Fabaceae']::text[], 0, 'shallow', ARRAY['0-5cm','15-30cm']::text[],
    ARRAY['Kharif','Summer']::text[], ARRAY[6,7,8]::smallint[], ARRAY[]::smallint[], ARRAY[1,2]::smallint[],
    5.0, 6.8, 4.5, 8.0, 0.0, 45.0, 20.0, 65.0, 20.0, 34.0, 12.0, 40.0, 800.0, 2500.0, 1000.0, 1400.0,
    ARRAY['Canal','Borewell','Rainfed']::text[], false,
    'FAO-56 & UAS Bengaluru Paddy PoP baseline (draft)'),
  ('Maize', 'NAH-1137 / Hema / Hybrid Maize', 'Karnataka-General', 'Poaceae',
    ARRAY[]::text[], ARRAY['Fabaceae']::text[], 0, 'medium', ARRAY['0-5cm','15-30cm']::text[],
    ARRAY['Kharif','Rabi','Summer']::text[], ARRAY[6,7,8]::smallint[], ARRAY[10,11]::smallint[], ARRAY[1,2]::smallint[],
    5.5, 7.5, 5.0, 8.2, 20.0, 70.0, 15.0, 40.0, 18.0, 32.0, 10.0, 39.0, 450.0, 900.0, 450.0, 700.0,
    ARRAY['Rainfed','Borewell','Canal','Sprinkler','Drip']::text[], true,
    'FAO-56 & UAS Bengaluru Maize PoP baseline (draft)'),
  ('Mango (Alphonso)', 'Alphonso / Badami / Mallika', 'Karnataka-Horticulture-Zones', 'Anacardiaceae',
    ARRAY[]::text[], ARRAY['Fabaceae']::text[], 0, 'deep', ARRAY['0-5cm','15-30cm','30-60cm']::text[],
    ARRAY['Year-round','Summer']::text[], ARRAY[6,7,8]::smallint[], ARRAY[10,11]::smallint[], ARRAY[1,2]::smallint[],
    5.5, 7.5, 5.0, 8.2, 25.0, 80.0, 5.0, 35.0, 22.0, 36.0, 10.0, 43.0, 500.0, 1500.0, 500.0, 900.0,
    ARRAY['Drip','Rainfed','Borewell']::text[], true,
    'ICAR-IIHR / UAS Bengaluru Orchard Baseline (draft)'),
  ('Chilli', 'Byadgi / G4 / Hybrid Chilli', 'Karnataka-Transition & Dry-Zones', 'Solanaceae',
    ARRAY['Solanaceae']::text[], ARRAY['Fabaceae','Poaceae']::text[], 2, 'medium', ARRAY['0-5cm','15-30cm']::text[],
    ARRAY['Kharif','Rabi']::text[], ARRAY[6,7,8]::smallint[], ARRAY[10,11]::smallint[], ARRAY[]::smallint[],
    5.5, 7.5, 5.0, 8.2, 20.0, 70.0, 10.0, 40.0, 18.0, 33.0, 11.0, 40.0, 450.0, 1000.0, 500.0, 700.0,
    ARRAY['Drip','Sprinkler','Borewell','Canal','Rainfed']::text[], true,
    'FAO-56 & UAS Dharwad/Bengaluru Chilli PoP baseline (draft)'),
  ('Soybean', 'JS-335 / DSb-21', 'Northern-Transition & Dry-Zones', 'Fabaceae',
    ARRAY['Fabaceae']::text[], ARRAY['Poaceae','Malvaceae']::text[], 1, 'medium', ARRAY['0-5cm','15-30cm']::text[],
    ARRAY['Kharif']::text[], ARRAY[6,7]::smallint[], ARRAY[]::smallint[], ARRAY[]::smallint[],
    6.0, 7.5, 5.2, 8.2, 15.0, 65.0, 15.0, 45.0, 18.0, 30.0, 10.0, 38.0, 450.0, 900.0, 450.0, 650.0,
    ARRAY['Rainfed','Sprinkler','Borewell','Canal']::text[], true,
    'FAO-56 & UAS Dharwad Soybean PoP baseline (draft)'),
  ('Cotton', 'Bt Cotton Hybrids / Sahana', 'Northern-Dry & Black-Cotton', 'Malvaceae',
    ARRAY['Malvaceae']::text[], ARRAY['Fabaceae','Poaceae']::text[], 1, 'deep', ARRAY['0-5cm','15-30cm','30-60cm']::text[],
    ARRAY['Kharif']::text[], ARRAY[6,7]::smallint[], ARRAY[]::smallint[], ARRAY[]::smallint[],
    5.5, 8.2, 5.0, 8.7, 10.0, 60.0, 20.0, 60.0, 21.0, 35.0, 13.0, 42.0, 500.0, 1000.0, 650.0, 1050.0,
    ARRAY['Rainfed','Drip','Canal','Borewell']::text[], true,
    'FAO-56 & UAS Dharwad/Raichur Cotton PoP baseline (draft)'),
  ('Finger Millet (Ragi)', 'GPU-28 / ML-365 / KMR-301', 'Southern-Eastern-Central-Dry', 'Poaceae',
    ARRAY[]::text[], ARRAY['Fabaceae']::text[], 0, 'shallow', ARRAY['0-5cm','15-30cm']::text[],
    ARRAY['Kharif','Summer']::text[], ARRAY[6,7,8]::smallint[], ARRAY[]::smallint[], ARRAY[1,2]::smallint[],
    5.0, 7.8, 4.5, 8.4, 25.0, 80.0, 10.0, 35.0, 18.0, 32.0, 10.0, 39.0, 350.0, 800.0, 300.0, 450.0,
    ARRAY['Rainfed','Sprinkler','Borewell']::text[], true,
    'UAS Bengaluru AICRP Small Millets PoP baseline (draft)'),
  ('Red Gram (Tur)', 'BRG-1 / BRG-2 / TS-3R', 'Dry-Zones-Karnataka', 'Fabaceae',
    ARRAY['Fabaceae']::text[], ARRAY['Poaceae','Malvaceae']::text[], 1, 'deep', ARRAY['0-5cm','15-30cm','30-60cm']::text[],
    ARRAY['Kharif']::text[], ARRAY[6,7]::smallint[], ARRAY[]::smallint[], ARRAY[]::smallint[],
    5.5, 8.0, 5.0, 8.5, 15.0, 70.0, 15.0, 45.0, 20.0, 35.0, 12.0, 42.0, 450.0, 850.0, 350.0, 550.0,
    ARRAY['Rainfed','Drip','Sprinkler','Borewell']::text[], true,
    'UAS Bengaluru & UAS Raichur Pigeonpea PoP baseline (draft)'),
  ('Groundnut', 'TMV-2 / GPBD-4 / KCG-6', 'Central-Eastern-Dry-Zones', 'Fabaceae',
    ARRAY['Fabaceae']::text[], ARRAY['Poaceae']::text[], 1, 'shallow', ARRAY['0-5cm','15-30cm']::text[],
    ARRAY['Kharif','Summer']::text[], ARRAY[6,7]::smallint[], ARRAY[]::smallint[], ARRAY[1,2]::smallint[],
    5.5, 7.5, 5.0, 8.0, 35.0, 85.0, 5.0, 30.0, 20.0, 33.0, 14.0, 40.0, 400.0, 800.0, 400.0, 600.0,
    ARRAY['Rainfed','Sprinkler','Drip','Borewell']::text[], true,
    'UAS Bengaluru/Dharwad Groundnut PoP baseline (draft)'),
  ('Bengal Gram (Chana)', 'JG-11 / Annigeri-1', 'Northern-Dry-Rabi', 'Fabaceae',
    ARRAY['Fabaceae']::text[], ARRAY['Poaceae','Malvaceae']::text[], 1, 'medium', ARRAY['0-5cm','15-30cm']::text[],
    ARRAY['Rabi']::text[], ARRAY[]::smallint[], ARRAY[10,11]::smallint[], ARRAY[]::smallint[],
    6.0, 8.2, 5.5, 8.6, 10.0, 55.0, 20.0, 55.0, 14.0, 28.0, 6.0, 35.0, 150.0, 450.0, 250.0, 400.0,
    ARRAY['Rainfed','Sprinkler','Borewell']::text[], true,
    'UAS Dharwad/Raichur Chickpea PoP baseline (draft)'),
  ('Sugarcane', 'Co-86032 / Co-62175', 'Cauvery-Krishna-Irrigated-Belts', 'Poaceae',
    ARRAY[]::text[], ARRAY['Fabaceae']::text[], 0, 'deep', ARRAY['0-5cm','15-30cm','30-60cm']::text[],
    ARRAY['Year-round','Kharif']::text[], ARRAY[6,7,8]::smallint[], ARRAY[10,11]::smallint[], ARRAY[1,2,3]::smallint[],
    5.5, 8.0, 5.0, 8.5, 10.0, 60.0, 20.0, 55.0, 20.0, 36.0, 12.0, 43.0, 750.0, 2000.0, 1500.0, 2400.0,
    ARRAY['Drip','Canal','Borewell']::text[], false,
    'ICAR-SBI Coimbatore & UAS Mandya Sugarcane PoP baseline (draft)')
) AS v(
  crop_name, variety_name, agro_climatic_zone, rotation_family,
  incompatible_prev_families, beneficial_prev_families, min_rotation_gap_seasons,
  root_depth_class, recommended_soil_depths_cm, seasons,
  sowing_months_kharif, sowing_months_rabi, sowing_months_summer,
  ph_min, ph_max, ph_abs_min, ph_abs_max,
  sand_min, sand_max, clay_min, clay_max,
  opt_t_min, opt_t_max, leth_t_min, leth_t_max,
  rain_min, rain_max, water_min, water_max,
  compatible_irrigation, waterlogging_sensitive, provenance_source
) ON LOWER(c.crop_name) = LOWER(v.crop_name)
ON CONFLICT DO NOTHING;

COMMIT;
