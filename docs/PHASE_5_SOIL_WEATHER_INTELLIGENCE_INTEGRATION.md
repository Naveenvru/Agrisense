# AgriSense — Phase 5: Soil and Weather Intelligence Integration

> **Branch:** `main`  
> **Reference:** AgriSense Independent Technical Audit (December 4, 2026 — Section H, Phase 5)

---

## 1. Existing Architecture Inspection

Inspection on `main` confirmed existing modules under `backend/src/soil-intelligence/`, `backend/src/weather/`, `backend/src/land-parcels/`, `backend/src/farmer-crops/`, `backend/src/mongodb/weather/`, `backend/src/integrations/weather/`, and `backend/src/crop-recommendations/`. All existing tables, REST routes, and MongoDB collections (`weather_history`, `weather_forecast`) were preserved without duplicating modules.

---

## 2. Soil & Weather Provider Status and Limitations

| Provider | Role | Operational Status & Limitations |
| :--- | :--- | :--- |
| **ISRIC SoilGrids v2.0** | 250 m spatial soil estimates (`0-5cm` & `15-30cm`) | Subject to ISRIC fair-use throttling (`SOILGRIDS_MIN_INTERVAL_MS=12000`, `429` cooldown) and periodic beta availability limits; modeled estimates only, never lab measurements |
| **Manual Lab / Soil Health Card** | Parcel laboratory test (`farmer_soil_tests`) | Requires farmer/KVK lab entry; highest source priority when available; append-only history preserved |
| **OpenWeather API (`/weather`, `/forecast`)** | Current observations & 5-day / 3-hour forecasts | Requires valid `OPENWEATHER_API_KEY`; 5-day forecast is short-term operational guidance, NOT multi-year climatology |
| **Historical District Climate Normals** | `district_climate_normals` table | Returns verified census/normals only; explicitly reports `unavailable` rather than substituting 5-day OpenWeather forecasts |

---

## 3. Parcel Feature Architecture & Schema

Implemented in [`backend/src/parcel-features/`](file:///c:/Users/Naveen%20M/Desktop/Agrisense2/backend/src/parcel-features/parcel-features.service.ts):
- Pipeline: `Owned Parcel Check -> Coordinate Validation -> Lab-First Soil / Persistent Soil Cache / SoilGrids -> Current Weather & 5-Day Forecast -> Historical Observations & Climate Normals -> IST Daily Aggregation -> Persistent parcel_feature_records Upsert`.
- Each `ParcelFeatureEntry` records: `parcelId`, `featureId`, `category`, `value`, `unit`, `sourceProvider`, `observationDate`, `observationDateIst`, `retrievedAt`, `soilDepth`, `measurementClassification`, `isEstimated`, `qualityStatus`, `freshnessStatus`, and `metadata`.

---

## 4. Data Provenance, Measurement vs Estimate & Lab Precedence

Implemented across [`SoilIntelligenceService`](file:///c:/Users/Naveen%20M/Desktop/Agrisense2/backend/src/soil-intelligence/soil-intelligence.service.ts) and [`SoilHealthCardFallbackProvider`](file:///c:/Users/Naveen%20M/Desktop/Agrisense2/backend/src/soil-intelligence/soil-provider.abstraction.ts):
- **Strict Source Priority Policy:** Verified manual lab records (`farmer_soil_tests`, ordered newest `sample_date` first) ALWAYS take precedence over modeled SoilGrids values on matching properties.
- **Conflict & History Preservation:** Historical lab records are never overwritten. Disagreements between lab vs SoilGrids (`|ΔpH| >= 0.3`, `|ΔOC| >= 2 g/kg`, `|Δtexture| >= 10%`) or multiple lab tests are recorded in `conflictingMeasurements[]`.
- **Topsoil vs Root-Zone Integrity:** `rootZoneCovered` is set `true` only when `15-30cm`+ subsoil measurements exist; `0-5cm` estimates never claim full root-zone coverage.
- **Unit Normalization:** `SoilGridsClient` converts `d_factor` and explicit `target_units`/`mapped_units` (`g/kg`, `%`, `kg/dm3`/`cg/cm3`, `pH`); manual lab submissions convert `%` OC -> `g/kg` (`* 10`) while preserving verbatim `original_measurement` JSONB.

---

## 5. Persistent Cache Freshness Policy & Database Migrations

Added idempotent migration [`23_parcel_soil_weather_features.sql`](file:///c:/Users/Naveen%20M/Desktop/Agrisense2/backend/database/migrations/23_parcel_soil_weather_features.sql):
- **`farmer_soil_tests`**: Non-destructive append-only parcel soil lab history.
- **`parcel_soil_cache`**: Persistent SoilGrids estimate cache keyed by rounded coordinates (`180-day` static soil TTL vs in-memory `24h` CacheService).
- **`parcel_feature_records`**: One up-to-date traceable feature snapshot per parcel (`UNIQUE (parcel_id)`), tracking separate per-domain timestamps (`soil`: `180 days`, `weather_current`: `30 minutes`, `weather_forecast`: `3 hours`). Never uses `TypeORM synchronize: true`.

---

## 6. Weather Classification, Idempotency & IST Handling

- **Weather Mapping & Classification** ([`WeatherMapper`](file:///c:/Users/Naveen%20M/Desktop/Agrisense2/backend/src/integrations/weather/weather.mapper.ts), [`WeatherService`](file:///c:/Users/Naveen%20M/Desktop/Agrisense2/backend/src/weather/weather.service.ts)):
  - Mapped genuine OpenWeather fields `tempMin`, `tempMax`, and `windDirectionDeg` (`wind.deg`).
  - Explicitly classifies responses via `dataClassification`: `'current_observation'`, `'short_term_forecast'` (with `climatologyDisclaimer`), and `'historical_observations'` (application-collected MongoDB archive).
  - Preserves idempotent MongoDB upserts (`locationId + source + forecastDate` in `weather_forecast`; `locationId + weatherType + timestamp` in `weather_history`).
- **Indian Standard Time (`Asia/Kolkata`)** ([`ist-time.util.ts`](file:///c:/Users/Naveen%20M/Desktop/Agrisense2/backend/src/common/utils/ist-time.util.ts)):
  - Converts UTC DB timestamps to `Asia/Kolkata` (`+05:30`) via `toIstDateString()`, `toIstTimestampString()`, `getIstDayBoundsUtc()`, and `aggregateWeatherByIstDay()` without midnight overlap bugs.
  - Integrated into `WeatherService.getWeatherHistory()` (`dailyAggregatesIst`) and `CropCycleAgronomyService` GDD phenology computation.
- **Shared Coordinate Guard** ([`coordinate-validator.util.ts`](file:///c:/Users/Naveen%20M/Desktop/Agrisense2/backend/src/common/utils/coordinate-validator.util.ts)): Validates WGS84 bounds and explicitly rejects `null`, `NaN`, and `(0, 0)` across Soil, Weather, and Parcel Features.

---

## 7. Security, API Contracts & Crop Recommendation Integration

- **Authenticated Parcel-Scoped Endpoints:**
  - `GET /parcel-features/:parcelId` (`JwtAuthGuard`, owner-scoped)
  - `POST /parcel-features/:parcelId/refresh` (`JwtAuthGuard` + `RolesGuard` `@Roles(FARMER, ADMIN)`, owner-scoped)
  - `GET /soil/parcels/:parcelId/profile` & `POST /soil/parcels/:parcelId/lab-tests` (`JwtAuthGuard`, owner-scoped)
- **Crop Recommendation Integration:** `SoilEvidenceAdapter` forwards `parcelId` to `SoilIntelligenceService.getDetailedParcelSoil(lat, lon, parcelId)`, so manual lab precedence, conflict tracking, and persistent soil cache flow directly into Phase 4 recommendations without duplicating retrieval logic.

---

## 8. Example Parcel Feature Record (Abbreviated)

```json
{
  "parcelId": "10",
  "coordinates": { "latitude": 12.52, "longitude": 76.89, "locationAccuracy": "gps" },
  "cachePolicy": { "soilEstimateTtlDays": 180, "weatherCurrentTtlMinutes": 30, "weatherForecastTtlHours": 3 },
  "missingFeatures": ["weather_current_observation", "historical_district_climate_normals"],
  "featureRecords": [
    {
      "featureId": "soil_ph",
      "value": 6.5,
      "unit": "pH",
      "sourceProvider": "ISRIC SoilGrids v2.0",
      "soilDepth": "0-5cm",
      "measurementClassification": "modeled_spatial_estimate",
      "isEstimated": true,
      "qualityStatus": "valid",
      "freshnessStatus": "fresh"
    },
    {
      "featureId": "weather_current_observation",
      "value": null,
      "unit": "degC",
      "measurementClassification": "unavailable",
      "qualityStatus": "missing",
      "freshnessStatus": "missing"
    }
  ]
}
```

---

## 9. Verification Results & Limitations

| Check / Capability | Status | Observed Output / Scope |
| :--- | :--- | :--- |
| TypeScript build (`npm --prefix backend run build`) | **Compiled** | Exit `0` |
| Backend unit/integration suite (`npm --prefix backend run test -- --runInBand`) | **Tested (Mocked Providers)** | **`45/46` suites passed (`152/156` tests)** including `phase5-soil-weather-features.spec.ts`, `soilgrids.client.spec.ts`, `weather.service.spec.ts`, `crop-cycle-agronomy.service.spec.ts`, and `phase4-recommendation.spec.ts`; `1` opt-in suite skipped (`live-api-smoke.spec.ts`, `4` tests skipped without `RUN_LIVE_API_SMOKE_TESTS`) |
| Live external ISRIC SoilGrids / OpenWeather / PostgreSQL runtime checks | **Not Runtime-Verified Here** | Live API smoke tests require `OPENWEATHER_API_KEY` + network access (`RUN_LIVE_API_SMOKE_TESTS=1`), and migration `23` must be applied to PostgreSQL at deployment |
