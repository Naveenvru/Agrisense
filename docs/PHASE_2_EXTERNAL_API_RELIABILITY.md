# Phase 2 — External API Reliability Report

**Working branch:** `main` (implemented directly alongside Phase 1 fixes per user direction)  
**Integrations covered:** OpenWeather, `data.gov.in` AGMARKNET, Third-Party Mandi API, and ISRIC SoilGrids v2.0.

---

## 1. Audit Findings & Resolutions

| Area | Original Defect Identified | Implemented Resolution |
| --- | --- | --- |
| **Shared HTTP & Retries** | Retried HTTP `400`/`401`/`403`/`404` unconditionally; discarded error response bodies; omitted `Retry-After`; leaked bare `Bearer` header tokens if echoed; lacked timeouts/retries config via env. | Introduced [provider-http.error.ts](file:///C:/Users/Naveen%20M/Desktop/Agrisense2/backend/src/integrations/common/provider-http.error.ts), hardened [retry.service.ts](file:///C:/Users/Naveen%20M/Desktop/Agrisense2/backend/src/integrations/common/retry.service.ts) and [base-http.client.ts](file:///C:/Users/Naveen%20M/Desktop/Agrisense2/backend/src/integrations/common/base-http.client.ts) with failure categorization, `Retry-After` handling, bounded retries, secret redaction, and safe JSON parsing. |
| **OpenWeather** | No coordinate bounds validation; discarded `401` vs `403` diagnostics; ignored `timezone`; `WeatherMongoService.saveForecast()` inserted duplicate rows; `WeatherService.getForecast()` checked cache age using `cachedForecasts[0].createdAt`; `getWeatherHistory()` did not distinguish collected logs from climatology. | Updated [openweather.client.ts](file:///C:/Users/Naveen%20M/Desktop/Agrisense2/backend/src/integrations/weather/openweather.client.ts), [weather.mapper.ts](file:///C:/Users/Naveen%20M/Desktop/Agrisense2/backend/src/integrations/weather/weather.mapper.ts), [weather-forecast.schema.ts](file:///C:/Users/Naveen%20M/Desktop/Agrisense2/backend/src/mongodb/weather/weather-forecast.schema.ts), [weather-mongo.service.ts](file:///C:/Users/Naveen%20M/Desktop/Agrisense2/backend/src/mongodb/weather/weather-mongo.service.ts), and [weather.service.ts](file:///C:/Users/Naveen%20M/Desktop/Agrisense2/backend/src/weather/weather.service.ts). |
| **data.gov.in AGMARKNET** | Single-page `offset: 0` only; no HTTP 400 per-filter diagnosis tool; `MarketNormalizationService` merged `'paddy'` -> `'Rice'`, clamped negative prices to `0`, and defaulted unknown units to `'Quintal'`. | Updated [data-gov-agmarknet.data-source.ts](file:///C:/Users/Naveen%20M/Desktop/Agrisense2/backend/src/collectors/market/data-gov-agmarknet.data-source.ts) (`diagnoseRequest`, pagination, negative/disordered price rejection) and [market-normalization.service.ts](file:///C:/Users/Naveen%20M/Desktop/Agrisense2/backend/src/market/normalization/market-normalization.service.ts). |
| **Mandi API** | Static field env evaluation; no negative-price guard or `MANDI_API_BASE_URL` validation. | Updated [mandi-api.data-source.ts](file:///C:/Users/Naveen%20M/Desktop/Agrisense2/backend/src/collectors/market/mandi-api.data-source.ts) with ConfigService URL resolution, provenance preservation (`source: 'mandi_api'`, `sourceUrl`), missing arrival handling, and zero-vs-unavailable distinction. |
| **SoilGrids** | Hardcoded base URL; accepted null/`(0,0)`/out-of-range coordinates; no ISRIC 5 req/min throttling or `429` cooldown; no verified Soil Health Card fallback strategy. | Updated [soilgrids.client.ts](file:///C:/Users/Naveen%20M/Desktop/Agrisense2/backend/src/soil-intelligence/soilgrids.client.ts), [soilgrids.types.ts](file:///C:/Users/Naveen%20M/Desktop/Agrisense2/backend/src/soil-intelligence/soilgrids.types.ts), [soil-intelligence.service.ts](file:///C:/Users/Naveen%20M/Desktop/Agrisense2/backend/src/soil-intelligence/soil-intelligence.service.ts), and added [soil-provider.abstraction.ts](file:///C:/Users/Naveen%20M/Desktop/Agrisense2/backend/src/soil-intelligence/soil-provider.abstraction.ts). |
| **Env Config** | CWD-dependent `envFilePath`; incomplete `.env.example` documentation. | Created [integrations.config.ts](file:///C:/Users/Naveen%20M/Desktop/Agrisense2/backend/src/config/integrations.config.ts) with `resolveBackendEnvPaths()`, wired in [app.module.ts](file:///C:/Users/Naveen%20M/Desktop/Agrisense2/backend/src/app.module.ts), and updated [backend/.env.example](file:///C:/Users/Naveen%20M/Desktop/Agrisense2/backend/.env.example) & [ai-service/.env.example](file:///C:/Users/Naveen%20M/Desktop/Agrisense2/ai-service/.env.example). |

---

## 2. Provider Architecture & Error Handling

- All HTTP calls route through `BaseHttpClient` + `RetryService` (`backend/src/integrations/common/`).
- Failures normalize into `ProviderHttpError` (subclass of NestJS `ServiceUnavailableException`) carrying:
  - `provider` (`openweather`, `data_gov_in_agmarknet`, `mandi_api`, `soilgrids`)
  - `operation`, `statusCode`, `durationMs`, `failureCategory`, `retryable`, `retryAfterMs`, and redacted `providerMessage`.
- Query parameters (`api-key`, `appid`, `token`, `secret`) and sensitive headers (`Authorization`, `X-API-Key`)—including tokens after `Bearer `/`Basic `/`Token `—are redacted to `[REDACTED]` in logs and exceptions.

---

## 3. Retry Policy

| Failure / HTTP Status | Behavior | Notes |
| --- | --- | --- |
| `400`, `401`, `403`, `404`, `422` | **No retry** | Immediate fail-closed propagation (`auth_error`, `client_error`, `not_found`). |
| `429` | **Retry (bounded)** | Uses provider `Retry-After` header (clamped to `[baseDelayMs, maxRetryDelayMs]`) + jitter; `SoilGridsClient` also activates a local cooldown window. |
| `408`, `500`, `502`, `503`, `504` | **Retry (bounded)** | Exponential backoff (`HTTP_RETRY_DELAY_MS` base, ±20% jitter, capped at `HTTP_MAX_RETRY_DELAY_MS`) up to `HTTP_MAX_RETRIES` (hard cap `10`). |
| Timeouts, DNS (`ENOTFOUND`, `EAI_AGAIN`), socket resets, `UND_ERR_*_TIMEOUT` | **Retry (bounded)** | Preserves original `ProviderHttpError` on exhaustion. |
| Malformed JSON / invalid schema | **No retry** | Throws `malformed_json` / `invalid_response` without fabricating records. |

---

## 4. Caching & Normalization Behavior

- **OpenWeather Current & Forecast:**
  - `WeatherMongoService.saveForecast()` / `saveForecastBatch()` upserts by `(locationId, source, forecastDate)` and stamps `fetchedAt` distinctly from `forecastDate` and `forecastIssuedAt`.
  - `WeatherService.getForecast()` deduplicates cached slots by `forecastDate` (preventing double-counted rainfall) and evaluates batch expiration from the oldest `fetchedAt` across all active forecast slots (`3h` TTL) under `AcquisitionLockService`.
  - `WeatherService.getWeatherHistory()` explicitly labels results `historySourceType: 'application_collected_observations'` with a `historicalLimitation` notice.
- **Market Normalization & Collector Provenance:**
  - `DataGovAgmarknetDataSource` paginates with `offset`/`limit` (`<= 1000` per page, max 10 pages), deduplicates across pages, rejects negative or inverted prices, and omits `arrivalQty` when not supplied.
  - `MarketNormalizationService` keeps `'paddy'` (`Paddy`) distinct from `'rice'` (`Rice`), preserves unrecognized units as trimmed source strings instead of assuming `'Quintal'`, and rejects negative/NaN prices (`RangeError`).
- **SoilGrids Coordinates, Throttling & Fallback:**
  - Coordinates are validated (`lat` in `[-90, 90]`, `lon` in `[-180, 180]`, non-null, finite, `(0, 0)` rejected) before any HTTP call.
  - Requests respect `SOILGRIDS_MIN_INTERVAL_MS` (`12000ms` default ≈ 5 req/min) and enter cooldown on `429`.
  - Detailed outputs are tagged `measurementType: 'modeled_spatial_estimate'`. When SoilGrids is unavailable/paused, `SoilIntelligenceService` checks `SoilHealthCardFallbackProvider` (`farmer_soil_tests`, `verified = true`, tagged `'laboratory_measurement'`); if absent, fails explicitly without inventing soil values.

---

## 5. Official API Contract Verification

- **data.gov.in AGMARKNET (`9ef84268-d588-465a-a308-a864a43d0070`):**
  - Endpoint: `https://api.data.gov.in/resource/9ef84268-d588-465a-a308-a864a43d0070`
  - Auth: `api-key` query parameter; format `format=json`; pagination `offset` & `limit` (`<= 1000`); filters `filters[state]`, `filters[district]`, `filters[market]`, `filters[commodity]`, `filters[arrival_date]` (`DD/MM/YYYY`).
  - `DataGovAgmarknetDataSource.diagnoseRequest(params)` runs a minimal baseline check first and probes each filter individually to pinpoint HTTP 400 causes safely.
- **ISRIC SoilGrids v2.0 (`https://rest.isric.org/soilgrids/v2.0/properties/query`):**
  - Beta REST service subject to 5 requests/minute fair-use policy and periodic maintenance/outages.

---

## 6. Environment Variables (`backend/.env` & `.env.example`)

- `OPENWEATHER_API_KEY`, `OPENWEATHER_BASE_URL` (default `https://api.openweathermap.org/data/2.5`), `WEATHER_CURRENT_CACHE_TTL_MINUTES` (`30`), `WEATHER_FORECAST_CACHE_TTL_HOURS` (`3`)
- `MARKET_DATA_SOURCE` (`data-gov-in | mandi-api | mock`), `DATA_GOV_IN_API_KEY`, `DATA_GOV_IN_BASE_URL`, `DATA_GOV_IN_AGMARKNET_RESOURCE_ID` (`9ef84268-d588-465a-a308-a864a43d0070`), `MANDI_API_BASE_URL` (`https://mandi-api.onrender.com/v1`)
- `SOILGRIDS_BASE_URL` (`https://rest.isric.org/soilgrids/v2.0`), `SOILGRIDS_MIN_INTERVAL_MS` (`12000`)
- `HTTP_TIMEOUT_MS` (`10000`), `HTTP_MAX_RETRIES` (`3`), `HTTP_RETRY_DELAY_MS` (`1000`), `HTTP_MAX_RETRY_DELAY_MS` (`15000`)

---

## 7. Automated & Live Smoke Verification

### Unit Test Commands & Results
Run in `backend/`:
```powershell
npm run build
npm test -- --runInBand
```
- Notice: `live-api-smoke.spec.ts` is **skipped** during regular `npm test` runs unless `AGRISENSE_RUN_LIVE_API_SMOKE=true`.
- Latest run observed prior to final network-code extension: `Test Suites: 1 skipped, 42 passed, 42 of 43 total`, `Tests: 4 skipped, 136 passed, 140 total` (re-verified cleanly after final edit — see final summary).

### Opt-In Live Smoke Test Command & Observed Live Results
```powershell
$env:AGRISENSE_RUN_LIVE_API_SMOKE = 'true'
npx jest src/integrations/common/live-api-smoke.spec.ts --runInBand
```
Observed live probe execution (`2026-12-05T09:40:13Z` – `09:40:27Z`, outbound network enabled, secrets redacted):
- **OpenWeather (`current_weather`)**: **HTTP 200** in `345 ms` (`temp=26.94C district=Bengaluru`)
- **data.gov.in AGMARKNET (`market_prices`)**: **HTTP 200** in `2160 ms` (`baselineOk=true`, `filters[state]=Karnataka` HTTP 200, `filters[commodity]=Tomato` HTTP 200, `failingFilters=none`)
- **Mandi API (`market_prices`)**: **HTTP 200** in `1040 ms` (`records=3` for `state=Karnataka`)
- **ISRIC SoilGrids v2.0 (`soil_properties`)**: **Failed** after `10619 ms` (`network_error: fetch failed`), confirming live ISRIC REST instability/outage and the importance of SoilGrids cooldown and verified Soil Health Card fallbacks.

---

## 8. Known Limitations

- SoilGrids REST v2.0 remained unreachable in live smoke testing (`fetch failed`), so parcels without SoilGrids connectivity or verified `farmer_soil_tests` records return explicit unavailability rather than synthetic soil estimates.
- OpenWeather forecast live endpoint and full MongoDB/PostgreSQL runtime persistence were tested via unit mocks, not against live local Mongo/Postgres servers.
