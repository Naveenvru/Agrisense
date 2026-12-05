# AgriSense Phase 6 — Market Intelligence

## Status

The Phase 6 implementation changes are in place, but the capability is **not production-ready**: the inspected local database has no records with verified official provenance, no arrival or trend records, and the forecast registry has no baseline-qualified LightGBM model. Provider connectivity and live market data were not verified in this completion pass. The implementation therefore reports unavailable results instead of generating substitute data.

## Data sources and provenance

The backend market adapters are:

- **AGMARKNET via data.gov.in** (`data_gov_in_agmarknet`): the intended official source. Its adapter handles bounded pagination, request caching, retrieval timestamps, source record identifiers, raw units, and source URLs.
- **Mandi API** (`mandi_api`): a secondary provider. Its records remain unverified and cannot qualify a market forecast.
- **Development mock**: explicitly marked as mock and unverified; it is not an implicit fallback.

The Mandi API's documented upstream terms include CC BY-NC-SA; confirm that usage and redistribution are permitted for the intended deployment.

The collector does not switch to mock data when a provider fails. A collection response reports provider, persistence, and trend-calculation outcomes. Raw provider payloads continue to use the Data Lake; API query results are read from MongoDB, not seeded from local files.

Every normalized price can carry source, source URL/record ID, provenance tier, verification status, retrieval time, raw unit, quality score, and outlier review metadata. Suspicious quintal prices are retained with a review flag, but excluded from trend calculations and forecast history.

## Query and presentation behavior

- Price, arrival, and trend filters use escaped, case-insensitive exact matching; requested dates and location filters are not silently widened.
- Price-statistics queries accept one verified official series only and return `null` when the selected commodity/market/date window contains multiple location, unit, variety, or grade series.
- Price responses include verification and freshness metadata (`fresh` through 2 days, `aging` through 7 days, `stale` after 7 days, otherwise `unknown`).
- Market pages show provenance, freshness, quality/outlier status, provider-supplied arrivals, and calculated trend availability. Missing arrivals are not represented as zero; the dashboard does not display outlier observations or imply a rising trend from a price alone.
- Trend calculations use verified official, non-outlier observations only. Daily, weekly, and monthly calculations preserve unit, state, district, variety, and grade as separate series. Arrival totals are never fabricated from price observations.
- Dashboard market queries no longer fall back to a global or unrelated region.

Example unavailable responses (no market values are invented):

```json
{
  "marketPrices": [],
  "marketArrivals": [],
  "marketTrends": [],
  "forecast": {
    "status": 503,
    "message": "A forecast requires at least 31 recent, verified observations from one market series."
  }
}
```

## Forecast eligibility

A request must contain at least 31 unique, recent observations from one exact state/district/market/commodity/unit/variety/grade series. The backend additionally requires official provenance, verified records, no flagged outliers, a 30-day observation span, no gap greater than 7 days, freshness within 30 days, and INR per Quintal. The AI service independently validates unique dates, verified official provenance, and gaps no greater than 7 days.

The model registry gate requires a validated exact-calendar-day LightGBM artifact, registered baseline family and metrics, training dataset, and evaluation method; both MAE and RMSE must beat the recorded naive baseline. Inspection found 60 LightGBM entries marked `VALIDATED` but **zero baseline-qualified entries**. The Tomato 1-day LightGBM MAE is 130.6306, worse than the reported last-observation baseline MAE of 108.9411. Consequently, the current registry cannot produce an eligible forecast. Do not remove the gate to make a forecast appear available; register and evaluate a qualifying model first.

## Collections, indexes, and migration notes

No collections were renamed, copied, or migrated. Read-only inspection of the local MongoDB found:

| Collection | Present records |
| --- | ---: |
| `market_prices_v2` | 3,761 |
| `market_arrivals` | 0 |
| `market_trends` | 0 |
| `market_arrivals_v2` | absent |
| `market_trends_v2` | absent |

None of the 3,761 existing price records had both `provenanceTier: "official"` and `isVerified: true`; they are returned as unverified, not retroactively trusted. Existing collections and their historical records remain intact.

Trend identity now includes state, district, unit, variety, and grade. Before deploying to a database with an older unique trend index, review and replace that index with the expanded identity. Back up the collection and verify duplicate-key compatibility before applying the index change; no live index migration or historical-record rewrite was performed here. The code continues to use `market_arrivals` and `market_trends` rather than creating duplicate `_v2` collections.

Provider adapters use the shared in-memory cache (AGMARKNET: 30 minutes; Mandi API: 10 minutes). The registered `market_cache` collection is not used as a market-query cache. Scheduler timers and execution locks are process-local, not distributed; deployments with multiple backend replicas need a shared scheduler/lock mechanism to prevent duplicate work.

Scheduled executions use bounded retries (default 3, configurable maximum 5) and capped exponential backoff; regional ingestion returns partial-failure status when one provider fails while other work completes. The in-process lock prevents overlap only within one backend instance.

## Verification and outstanding runtime checks

| Check | Result |
| --- | --- |
| Backend Nest build | Passed |
| Targeted backend market, adapter, scheduler, and data-lake tests | 7 suites / 28 tests passed |
| Frontend TypeScript and production build | Passed; existing stale Browserslist and large-bundle warnings remain |
| AI market/API/integration tests | 19 passed |
| Live authenticated AGMARKNET/Mandi provider verification | Not performed |
| Verified official prices in inspected local database | 0 |
| Baseline-qualified registered forecast models | 0 |
| Production MongoDB index migration | Not performed |

Deployment readiness depends on obtaining and verifying authorized provider access, ingesting records with end-to-end provenance, reviewing the trend index migration for the target database, and registering a model that beats an appropriate baseline. Until then, empty market-intelligence results and forecast-unavailable responses are expected.
