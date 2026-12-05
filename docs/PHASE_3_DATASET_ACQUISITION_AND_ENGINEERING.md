# AgriSense — Phase 3: Dataset Acquisition and Data Engineering

> **Branch:** `main`  
> **Reference Audit:** AgriSense Independent Technical Audit (December 4, 2026 — Sections D, E, G, and H Phase 3)  
> **Priority Region:** Karnataka, India

---

## 1. Executive Summary

Phase 3 audited all existing agricultural datasets, ingestion scripts, manifests, and Data Lake storage paths across AgriSense; isolated synthetic, interpolated, misnamed, and stale artifacts without destructive deletion; standardized provenance manifests, SHA-256 checksum verification, canonical schemas, and domain quality validators; and hardened NestJS Data Lake persistence so storage failures and source lineage remain visible.

---

## 2. Inventory & Audit of Pre-Existing Datasets

Every artifact previously present in `ai-service/data/`, `agrisense_outputs/`, `ai-service/csv/`, `ai-service/src/`, and `ai-service/scripts/` was audited against disk state and checksums:

| Legacy Artifact | Audited Reality on Disk | Classification / Defect Found |
| :--- | :--- | :--- |
| `ai-service/data/processed/canonical_market_prices.csv` & `.parquet` | 520 rows (`2025-01-01`..`2025-05-10`), Haryana (`Jind`, `Narwana`), Tomato & Potato only, 100% missing `arrival_quantity`, smooth interpolated floats | **QUARANTINED (`hard_block`)**: Synthetic/interpolated Haryana demo series (collinear commodity deltas `r = 1.0`), zero Karnataka rows |
| `agrisense_outputs/agrisense_cleaned_dataset.csv` | 520 rows feeding `canonical_market_prices.*`, `flag_invalid_arrival_qty=True` on all 520 rows | **QUARANTINED (`hard_block`)**: Synthetic source artifact |
| `ai-service/data/metadata/dataset_quality_report.json` | Labels `"Haryana_Mandi_Observations_Canonical"` as `"VALIDATED"` / `CLEAN` | **QUARANTINED (`hard_block`)**: Misleading quality verdict on synthetic series |
| `agrisense_outputs/pricedataset.csv` | 6,354,245 bytes (`c9d03460c07ff75f...`), UTF-8 BOM + blank line + rainfall columns (`Avg_rainfall`) | **QUARANTINED (`hard_block`)**: Misnamed — byte-for-byte duplicate of `imd_state_district_rainfall_historical.csv` |
| `ai-service/data/raw/prices/agmarknet_historical_prices.csv` | 8,807 rows (`2017-01-31`..`2021-04-30`), Agra (UP) Potato only, contains `Min=0, Max=0` rows | **Domain Restricted**: Out-of-scope Uttar Pradesh sample; excluded from Karnataka feeds |
| `ai-service/data/raw/prices/karnataka_mandi_live.json` | 531 records, single arrival date `16/10/2026` (GODL-India mirror) | **Domain Restricted (`stale_snapshot`)**: Authentic Karnataka APMC records, stale relative to Dec 2026 |
| `ai-service/data/raw/prices/karnataka_mandi_history.json` | 3,488 records across 7 dates (`2026-09-20`..`2026-09-25` & `2026-10-16`) | **Domain Restricted (`stale_snapshot`)**: Authentic Karnataka APMC snapshot; legacy `market_dataset_manifest.csv` falsely listed `records=0` |
| `ai-service/data/raw/weather/imd_state_district_rainfall_historical.csv` | 37,826 data rows (`1,612` Karnataka rows) from `2026-08-19` to `2026-10-09`, BOM + blank line before header | **Domain Restricted**: Short 52-day seasonal snapshot (`sufficient_for_climatology: false`), NOT multi-year climatology |
| `ai-service/data/raw/weather/weather_{bengaluru,hassan,kolar,mysuru}_historical.json` | 4 Open-Meteo ERA5 reanalysis files, `861` days each (`2024-01-01`..`2026-05-10`, `3,444` rows total) | **Valid Historical Reanalysis**: Clean (`PASS`), restricted to 4 Karnataka districts and labeled `reanalysis` |
| `ai-service/csv/` & `ai-service/data/stage2-v1/` | 26 yearly CSVs (`2001.csv`..`2026.csv`, ~6.93 GB, ~75.98M rows audited in Stage 1–5) | **Domain Restricted**: Retained for offline DuckDB/Polars Stage 2–5 research; lacks arrival quantity |
| `ai-service/data/manifests/plantvillage_manifest.csv` | 304 images across 38 leaf classes (`CC BY-SA 4.0`, lab backgrounds) | **Valid Lab Subset**: Restricted caveat — lab background domain shift vs real field imagery |
| `ai-service/data/raw/plantdoc/` | 47 images across 12 classes (had no manifest previously) | **Valid Eval Sample**: Now indexed in `plantdoc_manifest.csv` with unverified local license status |
| `ai-service/data/metadata/dataset_manifest.json` | 6 discovery-only Kaggle entries | **Metadata Defect Flagged**: Maps `daily_veg_fruit_prices` to `sudalairajkumar/daily-temperature-of-major-cities`; excluded |

---

## 3. Quarantine & Data Hygiene Policy

Implemented non-destructive quarantine in [`ai-service/src/ingestion/quarantine.py`](file:///c:/Users/Naveen%20M/Desktop/Agrisense2/ai-service/src/ingestion/quarantine.py) and generated [`ai-service/data/quarantine/registry.json`](file:///c:/Users/Naveen%20M/Desktop/Agrisense2/ai-service/data/quarantine/registry.json) (`9` classified entries):
- Existing files remain intact on disk for auditability and forensic regression tests.
- `hard_block` datasets (`canonical_market_prices.csv`, `canonical_market_prices.parquet`, `agrisense_cleaned_dataset.csv`, `dataset_quality_report.json`, `pricedataset.csv`) are rejected by `QuarantineRegistry.filter_eligible()` and by `MarketService.initFallbackDataset()`.
- `domain_restricted` datasets (`stale_snapshot`, 52-day rainfall, Agra Potato, 4-district Open-Meteo reanalysis) carry explicit usage boundaries and never masquerade as live feeds or climatology.

---

## 4. Karnataka Prioritization & Target External Sources

Synchronized cleaned Karnataka datasets written via Polars ZSTD Parquet in `ai-service/data/processed/`:
- **`karnataka_market_observations_clean.parquet` & `.csv`**: `3,441` valid canonical observations (`47` raw rows quarantined automatically out of `3,488` merged records; covers `2026-09-20`..`2026-10-16` with `is_stale: true`).
- **`karnataka_weather_clean.parquet`**: `3,444` daily ERA5 reanalysis observations (`2024-01-01`..`2026-05-10`, `861` days across Bengaluru Urban, Hassan, Kolar, and Mysuru).
- **`karnataka_rainfall_snapshot_clean.parquet`**: `1,612` Karnataka rows (`36,214` non-Karnataka rows excluded) parsed cleanly after stripping UTF-8 BOM and corrupt leading blank line (`sufficient_for_climatology: false`, 52 days).

Documented Karnataka external targets requiring runtime API key or portal registration (recorded honestly as **not acquired locally** in [`ai-service/data/metadata/dataset_catalog.json`](file:///c:/Users/Naveen%20M/Desktop/Agrisense2/ai-service/data/metadata/dataset_catalog.json)):
1. **`data.gov.in` AGMARKNET Daily Prices** (Resource `9ef84268-d588-465a-a308-a864a43d0070`, **GODL-India**): Resumable connector implemented in `incremental.py`; live pull requires `DATA_GOV_IN_API_KEY`.
2. **ICRISAT / Tata-Cornell Institute District-Level Database (Karnataka crop area/production/yield)**: Documented (`CC BY 4.0` derivatives on Dataverse/Figshare); requires portal retrieval.
3. **Soil Health Card (`soilhealth.dac.gov.in` / `data.gov.in`)**: Documented (`GODL / NDSAP`); district nutrient dataset requires OGD/portal retrieval.

---

## 5. Provenance & Manifest Architecture

Implemented in [`ai-service/src/ingestion/manifests.py`](file:///c:/Users/Naveen%20M/Desktop/Agrisense2/ai-service/src/ingestion/manifests.py):
- `DatasetManifestEntry`: captures `dataset_id`, `domain`, `source_provider`, `source_url`/`source_resource_id`, `license_name`, `license_status` (`verified`, `unverified`, `unknown`), `retrieval_date_utc`, `checksum_sha256`, `checksum_status`, `contains_synthetic_or_interpolated`, `quarantine_status`, `production_eligible`, `temporal_coverage`, and `intended_consumers`.
- `verify_manifest_file()` recomputes streaming SHA-256 checksums against disk artifacts and flags `mismatch` or `missing_file`.
- `evaluate_production_gate()` rejects unknown licenses, checksum mismatches, missing files, quarantined artifacts, and synthetic/interpolated datasets.
- Updated manifests synchronized on disk:
  - [`ai-service/data/manifests/dataset_manifest_verified.json`](file:///c:/Users/Naveen%20M/Desktop/Agrisense2/ai-service/data/manifests/dataset_manifest_verified.json) (`9` entries verified: `0` mismatches, `0` missing files)
  - [`ai-service/data/manifests/market_dataset_manifest.csv`](file:///c:/Users/Naveen%20M/Desktop/Agrisense2/ai-service/data/manifests/market_dataset_manifest.csv) (fixed `karnataka_apmc_history_snapshot` record count from `0` to `3,488`)
  - [`ai-service/data/manifests/plantdoc_manifest.csv`](file:///c:/Users/Naveen%20M/Desktop/Agrisense2/ai-service/data/manifests/plantdoc_manifest.csv) (`47` image checksums across 12 folders)

---

## 6. Incremental Ingestion, Checkpointing & Large-File Processing

Implemented in [`ai-service/src/ingestion/incremental.py`](file:///c:/Users/Naveen%20M/Desktop/Agrisense2/ai-service/src/ingestion/incremental.py) and [`ai-service/scripts/run_phase3_data_engineering.py`](file:///c:/Users/Naveen%20M/Desktop/Agrisense2/ai-service/scripts/run_phase3_data_engineering.py):
- **`CheckpointStore`**: JSON-persisted page offset, record counts, and last successful observation date so interrupted paginated pulls resume cleanly from `next_offset`.
- **`merge_market_observations_idempotently()`**: Natural composite key deduplication (`observation_date + state + district + market + commodity + variety + grade`). During `is_backfill=True`, existing newer records are preserved and never overwritten by stale backfills.
- **Large-file & memory-bounded processing**: `stream_csv_to_parquet_duckdb()` and `write_canonical_parquet_polars()` in `canonical.py` convert CSV partitions to ZSTD Parquet via DuckDB (`threads=1`, explicit `memory_limit`) and Polars without full Pandas RAM buffering.

---

## 7. Data Quality Framework & Validation Reports

Implemented in [`ai-service/src/ingestion/quality.py`](file:///c:/Users/Naveen%20M/Desktop/Agrisense2/ai-service/src/ingestion/quality.py):
- **`SchemaValidator`**: Required columns + unexpected schema drift checks.
- **`MarketQualityValidator`**: Checks invalid dates, negative/zero modal prices (without silently coercing negative values to `0`), row-level `min <= modal <= max` violations, unverified units, key duplicates, missingness percentages, reference-date staleness, and synthetic cross-commodity delta collinearity (`abs(r) > 0.995`).
- **`WeatherQualityValidator`**: Checks temperature ordering/physical bounds, negative rainfall, lat/lon bounds, duplicates, and **climatology window adequacy** (`span_days >= 365`).
- **`ProductionQualityValidator`**: Checks negative area/production, duplicates, and `production / area` vs `reported_yield` consistency.
- Generated local quality reports:
  - [`ai-service/reports/karnataka_market_quality_report.json`](file:///c:/Users/Naveen%20M/Desktop/Agrisense2/ai-service/reports/karnataka_market_quality_report.json) (`PASS_WITH_WARNINGS`: `3,441` valid, `47` raw quarantined, `50` days stale)
  - [`ai-service/reports/karnataka_openmeteo_weather_quality_report.json`](file:///c:/Users/Naveen%20M/Desktop/Agrisense2/ai-service/reports/karnataka_openmeteo_weather_quality_report.json) (`PASS`: `3,444` rows, `861` days)
  - [`ai-service/reports/karnataka_imd_rainfall_quality_report.json`](file:///c:/Users/Naveen%20M/Desktop/Agrisense2/ai-service/reports/karnataka_imd_rainfall_quality_report.json) (`PASS_WITH_WARNINGS`: `1,612` Karnataka rows, `sufficient_for_climatology: false`)

---

## 8. Canonical Schemas & Lineage Preservation

Implemented in [`ai-service/src/ingestion/canonical.py`](file:///c:/Users/Naveen%20M/Desktop/Agrisense2/ai-service/src/ingestion/canonical.py):
- `CanonicalMarketObservation`, `CanonicalWeatherObservation`, `CanonicalProductionRecord`, and `CanonicalSoilObservation` preserve:
  - `source_provider`, `source_file`, `source_row`, and per-row `raw_record_hash` (SHA-256 of raw record).
  - Both `raw_district` and normalized Karnataka district aliases (`Bangalore` -> `Bengaluru Urban`, `Mysore` -> `Mysuru`, `Belgaum` -> `Belagavi`, `Bellary` -> `Ballari`, `Shimoga` -> `Shivamogga`, `Gulbarga` -> `Kalaburagi`, `Bijapur` -> `Vijayapura`, etc.).
  - Explicit `original_*_unit` alongside `normalized_*_unit` (leaving unknown units `None` instead of guessing).
  - Explicit `observation_type` (`observed`, `reanalysis`, `gridded_estimate`, `estimate`, `forecast`).

---

## 9. Storage & Data Lake Integration (`backend/src/storage/` & Collectors)

Updated NestJS storage and collector integration:
- [`backend/src/storage/datalake/datalake.service.ts`](file:///c:/Users/Naveen%20M/Desktop/Agrisense2/backend/src/storage/datalake/datalake.service.ts) & [`datalake.types.ts`](file:///c:/Users/Naveen%20M/Desktop/Agrisense2/backend/src/storage/datalake/datalake.types.ts):
  - `writeRaw()` now partitions objects by `<provider>/<YYYY-MM-DD>` via `StorageLocation.subPath` and writes a companion `<filename>.manifest.json` containing SHA-256 checksum, size, source, and timestamps (failing loudly if manifest write fails).
  - Added `verifyChecksum()` to validate stored content against sidecar manifest or metadata SHA-256.
- [`backend/src/collectors/market/market.collector.ts`](file:///c:/Users/Naveen%20M/Desktop/Agrisense2/backend/src/collectors/market/market.collector.ts) & [`backend/src/collectors/weather/weather.collector.ts`](file:///c:/Users/Naveen%20M/Desktop/Agrisense2/backend/src/collectors/weather/weather.collector.ts):
  - Activated `DataLakeService.writeRaw()` in `WeatherCollector.store()` and made both collectors throw explicitly when Data Lake storage fails rather than swallowing errors.
- [`backend/src/market/market.service.ts`](file:///c:/Users/Naveen%20M/Desktop/Agrisense2/backend/src/market/market.service.ts):
  - `collect()` now wraps `collector.store()` cleanly and reports actual `dataLake: { stored, filename, checksum, errorMessage }` status.
  - `initFallbackDataset()` checks `ai-service/data/quarantine/registry.json` (`hard_block` exclusion), skips synthetic/quarantined filenames, and rejects invalid/missing dates and non-positive/inconsistent prices instead of defaulting dates to `new Date()` with `qualityScore: 100`.

---

## 10. Downstream Consumer Boundaries (`dataset_catalog.json`)

- **Market Intelligence & Decision Center**: Serves verified runtime provider records or explicit unavailable state; `hard_block` synthetic datasets excluded; offline Karnataka Oct-2026 JSON snapshot flagged stale.
- **Forecasting (Offline R&D)**: Uses Stage 2–5 `supplied_market_stage2_clean` partitions with strict temporal purging and `PreTrainingGuard`; never consumes the 520-row Haryana series.
- **Weather / Soil / Crop Recommendations**: Weather archive limited to 4-district ERA5 reanalysis + 52-day seasonal rainfall snapshot; Soil relies on runtime SoilGrids gridded estimates (not local lab samples); district-level Karnataka ICRISAT yield & Soil Health Card ingestion remain explicit future acquisition targets.

---

## 11. Status Classification Matrix

| Capability / Asset | Status Classification | Scope & Evidence |
| :--- | :--- | :--- |
| Provenance & SHA-256 manifest engine (`manifests.py`) | **Implemented & Unit-Tested** | Verified on 9 local datasets (`0` mismatches) + fixture tampering tests |
| Non-destructive Quarantine Registry (`quarantine.py`, `registry.json`) | **Implemented, Validated & Unit-Tested** | Isolates 5 synthetic/misnamed `hard_block` + 4 `domain_restricted` files |
| Canonical schemas & DuckDB/Polars converters (`canonical.py`) | **Implemented, Validated & Unit-Tested** | Preserves raw units, district aliases, and row lineage hashes |
| Domain quality validators (`quality.py`) | **Implemented, Validated & Unit-Tested** | Generates Market, Weather, and Production JSON quality reports |
| Karnataka APMC clean snapshot (`3,441` valid / `47` quarantined) | **Acquired (Historical Snapshot) & Validated** | `2026-09-20`..`2026-10-16` stale snapshot (`PASS_WITH_WARNINGS`) |
| Open-Meteo Karnataka 4-district weather (`3,444` rows) | **Acquired (Archive) & Validated** | `2024-01-01`..`2026-05-10` reanalysis (`PASS`) |
| IMD Karnataka rainfall snapshot (`1,612` rows) | **Acquired (52-Day Snapshot), Cleaned & Validated** | Fixed BOM + blank header (`PASS_WITH_WARNINGS`: `sufficient_for_climatology: false`) |
| Resumable `data.gov.in` Karnataka acquirer (`incremental.py`) | **Implemented & Unit-Tested** | Live unmocked pull requires `DATA_GOV_IN_API_KEY` (not executed in offline test run) |
| ICRISAT DLD & Soil Health Card Karnataka datasets | **Documented Target Only (Not Acquired)** | Listed in `dataset_catalog.json`; awaiting portal retrieval |
| Backend Data Lake manifests, `subPath` & error propagation | **Implemented, Compiled & Unit-Tested** | Verified via `nest build` and `datalake.service.spec.ts` |

---

## 12. Deferred Items & Verification Results

- **Deferred Backlog**: Scheduled unattended live Karnataka `data.gov.in` ETL cron sync, bulk ICRISAT DLD + Soil Health Card ingestion once portal credentials/archives are supplied, and cloud S3/MinIO object store adapter implementation.
- **Verification Results (Post-Final-Edit)**:
  - `python ai-service/scripts/run_phase3_data_engineering.py`: **Exit 0** (`3,441` valid Karnataka market rows, `47` quarantined, `3,444` weather rows, `1,612` IMD Karnataka rainfall rows, `9/9` manifest checksums valid).
  - `python -m pytest ai-service/tests/test_phase3_data_engineering.py ai-service/tests/test_stage3_6_validation.py ai-service/tests/test_stage4_phase2_validation.py ai-service/tests/test_stage5_validation.py -v`: **32 passed, 0 failed** (`7` new Phase 3 tests + `25` existing Stage 3.6 / Stage 4 / Stage 5 tests).
  - `npm --prefix backend run build`: **Exit 0**.
  - `npm --prefix backend run test -- --runInBand`: **43 of 44 suites passed (139/143 tests passed)**; `1` opt-in suite skipped (`src/integrations/common/live-api-smoke.spec.ts`, `4` tests skipped because `RUN_LIVE_API_SMOKE_TESTS` was unset).
