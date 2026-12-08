# AgriSense A10-01 — Database Remediation Report

**Date:** 2026-12-08  
**Scope:** PostgreSQL/PostGIS migration reliability, MongoDB connection/index setup, and database verification only.

## 1. Executive summary

Implemented a deterministic PostgreSQL migration runner for the 26 existing SQL files, a checksum-backed execution ledger, read-only status/schema checks, centralized database settings, and explicit MongoDB index initialization. All original migration files and collection names were preserved.

Fresh PostgreSQL/PostGIS and MongoDB integration checks passed against isolated test databases. The configured development PostgreSQL database already contains application tables but has no migration ledger; the runner correctly refused to mutate it. Its read-only schema check found the three tables from migration 23 missing. That existing database therefore still needs a reviewed baseline/upgrade plan before the new runner can manage it.

## 2. Initial repository and Git status

- Branch: `main`.
- Initial `HEAD`: `8c0e0dc9` (`docs(phase10): record verification commit hash`), 8 local commits ahead of the locally recorded `origin/main` (`c8b9dbd5`). No remote update was fetched.
- Recent history included `1dbde596` (`audit(phase10): verify service readiness and reproducibility`) and `d6720b9a` (`feat(phase9): harden frontend integration and verification`).
- Before implementation, the worktree had no modified tracked files and contained one pre-existing untracked file: `AGRISENSE_ARCHITECTURE_AND_PHASE10_GAP_AUDIT.md`. That file was preserved unchanged.
- No branch switch, commit, push, reset, rebase, merge, or pull was performed.

## 3. Original migration inventory

There are 26 SQL files in `backend/database/migrations/`. Duplicate prefixes are present: `06` (marketplace transactions / demo seed), `07` (Google auth / marketplace fulfilment), and `09` (calendar lifecycle / decision traces). The files were reviewed before edits; none was renamed or rewritten.

## 4. Final migration ordering and rationale

`backend/database/migrations/manifest.json` is the execution authority. Its deterministic dependency order is:

1. `01_extensions.sql`
2. `02_enums.sql`
3. `03_tables.sql`
4. `04_constraints.sql`
5. `05_indexes.sql`
6. `06_marketplace_transactions.sql`
7. `06_seed_data.sql` — optional demo fixture, excluded by default
8. `07_add_google_auth_to_users.sql`
9. `07_marketplace_fulfilment.sql`
10. `08_notifications.sql`
11. `09_calendar_event_lifecycle.sql`
12. `09_decision_traces.sql`
13. `10_reports.sql`
14. `11_account_settings.sql`
15. `12_gis_farm_parcels.sql`
16. `13_satellite_vegetation.sql`
17. `14_crop_condition_observations.sql`
18. `15_calendar_condition_reviews.sql`
19. `16_ai_crop_calendar.sql`
20. `17_seed_calendar_templates.sql`
21. `18_backfill_crop_calendars.sql`
22. `19_administrative_boundaries.sql`
23. `20_crop_recommendation_system.sql`
24. `21_seed_crop_agronomic_profiles.sql`
25. `22_crop_recommendation_phase4_enhancements.sql`
26. `23_parcel_soil_weather_features.sql`

The order keeps extensions and enums before tables, base tables before constraints and indexes, marketplace fulfilment after marketplace orders, condition review after observations, calendar backfill after templates, administrative boundaries before crop climate/recommendation references, and recommendation enhancements after their base schema. The stable ID is the complete filename without `.sql`, so repeated numeric prefixes are unambiguous.

The migration runner keeps the source SQL untouched and hashes its original bytes. For the seven files with an outer `BEGIN`/`COMMIT` wrapper (`12`, `13`, `19`, `20`, `21`, `22`, `23`), it removes only those standalone wrapper lines so the complete migration and its ledger update share one transaction. No non-transactional operation such as `CREATE INDEX CONCURRENTLY` was found.

Other overlapping schema sources remain in the repository: `backend/src/database/init_schema.sql`, `backend/database/schema/agrisense_schema_v1.sql`, and `backend/seed-templates.sql`. They are not referenced by the new runner. The two full-schema snapshots differ; `init_schema.sql` already includes `farmer_crop_conditions`, which is introduced later in migration 14. Do not apply either full snapshot or the standalone fixed-ID template seed alongside the versioned migration history.

## 5. Migration ledger design

The runner creates `public.agrisense_schema_migrations` only on a fresh schema. It records migration ID, filename, SHA-256 checksum, status (`running`, `applied`, or `failed`), attempt start/finish timestamps, duration, attempt count, and a bounded error message.

- A session advisory lock serializes migration runners.
- Each SQL file and its `applied` ledger update commit together.
- A failed transaction rolls back before a separate ledger update records `failed`.
- Successful migrations are skipped on repeat, after validating the stored checksum and filename.
- A changed migration, unknown ledger row, failed attempt, or stale `running` row stops execution with an actionable message. `--retry-failed` is explicit; interrupted rows require inspection.
- `status` is read-only. It reports an untracked populated schema as `unknown` because the applied migration history cannot be inferred safely.
- A populated database without a ledger is refused before the ledger table is created.

`06_seed_data.sql` contains fixed user IDs and demo account fixtures. It is tracked in the manifest but requires the explicit `db:migrate:seed` command on a new disposable database.

## 6. PostgreSQL/PostGIS changes

The existing central PostgreSQL config now validates host, role, database, port, and connection timeout values. The Nest TypeORM connection retains `synchronize: false`, adds bounded connection retries/timeouts, and identifies itself as `agrisense-backend`. The CLI closes its pool on exit and emits connection guidance without printing the password.

The `db:verify` read-only checks cover PostGIS availability; geometry/geography column type and SRID; spatial GiST and JSONB GIN indexes; key relational foreign keys; unique indexes; required enums; and the principal tables through migrations 20–23.

The configured development database reported PostgreSQL **17.10** and PostGIS **3.6.2**. The verifier confirmed the expected existing spatial types and integrity/index checks, including:

- `farmer_land_parcels.location`: `geography(Point,4326)`.
- `farmer_land_parcels.boundary_geom`: `geometry(Polygon,4326)`.
- `farmer_land_parcels.centroid`: `geography(Point,4326)`.
- `weather_locations.location`: `geography(Point,4326)`.
- `administrative_boundaries.boundary_geom`: `geometry(MultiPolygon,4326)`.
- GiST indexes on parcel location/boundary/centroid, weather location, and administrative boundaries; GIN on parcel `additional_metadata` JSONB.
- Foreign keys across users/profiles/parcels/crops/calendar/files and marketplace relations, plus the required unique indexes and enums.

The configured database had no ledger and its schema could not be safely baselined from structure alone. `farmer_soil_tests`, `parcel_soil_cache`, and `parcel_feature_records`—the three principal tables from migration 23—were absent. No migration was run against this database.

## 7. MongoDB collections and index changes

Mongo URI, database name, and connection timeouts now come from one validated config factory. Mongoose automatic index creation is disabled; a root lifecycle service calls `createIndexes()` in sorted collection order after the app modules register their models. It never calls `syncIndexes()` or drops indexes. Mongo index option conflicts (codes 85/86) are warned and preserved for manual review; other index initialization errors fail startup with a collection-specific message. Nest shutdown hooks and driver lifecycle handle graceful close.

The configured local `agrisense_mongo` database was inventoried read-only. Its 34 existing collections are:

- Market: `market_raw`, `market_prices_v2`, `market_arrivals`, `market_trends`, `market_cache`, `market_prices`.
- Weather/geospatial/conditions: `weather_history`, `weather_forecast`, `geoboundary_cache`, `farmer_crop_conditions`.
- Master data: `master_states`, `master_districts`, `master_taluks`, `master_villages`, `master_mandis`, `master_commodities`, `master_crop_varieties`, `master_seasons`, `master_soil_types`, `master_irrigation_types`, `master_fertilizers`, `master_pesticides`.
- Harvest: `harvest_intelligence`, `harvest_history`, `harvest_analytics`.
- Yield: `yield_intelligence`, `yield_history`, `yield_analytics`.
- Supply: `supply_intelligence`, `supply_history`, `supply_analytics`.
- Demand: `demand_intelligence`, `demand_history`, `demand_analytics`.

The active market repository writes normalized prices to `market_prices_v2`, arrivals to `market_arrivals`, and trends to `market_trends`; raw and cache records use `market_raw` and `market_cache`. The older `market_prices` collection is legacy. The Phase 6 report lists `market_arrivals_v2` and `market_trends_v2` as absent; those names have no application schema/runtime references and do not exist in the inspected database. Therefore the current operational arrival/trend names are unsuffixed while the versioned names remain documented as absent/target names. This phase did not rename, copy, create, or delete any of these collections. A later explicit data-migration decision is required before changing those names.

Existing data was present, including 3,761 `market_prices_v2` records, 17 `market_raw` records, 120 weather forecasts, and 28 weather-history records. Existing indexes included the `market_cache.expiresAt` TTL index (`expireAfterSeconds: 0`). No existing collection or record was modified. The isolated Mongo integration test used the actual market price/arrival/trend schemas, verified their declared indexes, and repeated initialization without adding duplicate index definitions.

## 8. Environment/configuration changes

`backend/.env.example` adds safe placeholders/defaults for `DB_CONNECTION_TIMEOUT_MS`, `MONGODB_SERVER_SELECTION_TIMEOUT_MS`, `MONGODB_CONNECT_TIMEOUT_MS`, and `MONGODB_SOCKET_TIMEOUT_MS`. No credential was hardcoded or included in command output/report. Validation errors identify variable names without echoing URI credentials.

New backend commands:

- `npm run db:status`
- `npm run db:migrate`
- `npm run db:migrate:seed` (explicit demo seed opt-in)
- `npm run db:verify`

## 9. Files created, modified, and removed

**Created:**

- `AGRISENSE_A10_01_DATABASE_REMEDIATION_REPORT.md`
- `backend/database/migrations/manifest.json`
- `backend/database/migrations/README.md`
- `backend/scripts/db-migrate.ts`
- `backend/src/database/migrations/migration-runner.ts`
- `backend/src/database/migrations/migration-runner.spec.ts`
- `backend/src/database/migrations/database-reliability.integration.spec.ts`
- `backend/src/mongodb/mongodb-index-initializer.service.ts`
- `backend/src/mongodb/mongodb-index-initializer.service.spec.ts`
- `backend/src/mongodb/mongodb-index-initializer.integration.spec.ts`
- `backend/src/config/database.config.spec.ts`
- `backend/src/mongodb/config/mongodb.config.spec.ts`

**Modified:** `backend/.env.example`, `backend/package.json`, `backend/src/app.module.ts`, `backend/src/config/database.config.ts`, `backend/src/main.ts`, and `backend/src/mongodb/config/mongodb.config.ts`.

**Removed:** none. The pre-existing architecture audit file remains untouched.

## 10. Commands executed

- Read-only Git inspection: branch/status/history and local `main` versus the recorded `origin/main` ref.
- Read all 26 existing migrations; inspected TypeORM/Mongoose modules, schema snapshots, model indexes, and collection references.
- Read-only PostgreSQL probes of version, extension, tables, spatial columns, ledger presence, and database-creation permission.
- Read-only MongoDB ping, collection/index listing, and selected collection document counts.
- `npm run db:status` and `npm run db:verify` against configured `agrisense_db` (read-only).
- `npm run db:migrate` against the configured database to verify the populated-schema safety refusal; a follow-up query confirmed no ledger was created.
- `npm run build` (final run succeeded).
- Focused Jest unit/config tests and both opt-in database integration suites.
- `npx jest --runInBand` (full backend suite completed; details below).
- `git diff --check` (no whitespace errors).

## 11. Tests executed and exact results

| Validation | Result |
|---|---|
| Final backend build (`npm run build`) | Passed, exit 0 |
| Focused migration/config/Mongo index unit tests | 4 suites passed; 14 tests passed |
| PostgreSQL migration integration | 1 suite passed; 2 tests passed |
| MongoDB initialization integration | 1 suite passed; 2 tests passed |
| Full backend Jest run | 51 suites passed, 3 skipped; 185 tests passed, 8 skipped; exit 0 |
| `git diff --check` | Passed |

The first focused Jest invocation hit Windows `spawn EPERM`; using `npx jest --runInBand` resolved it. The full run completed before the interrupt request took effect. `AGRISENSE_RUN_LIVE_API_SMOKE` was enabled in the inherited environment, so that full Jest run also made live external weather/market/soil provider probes. Their logs included provider responses such as 401/400/429/503; no credentials appeared in output. Treat that broad run as regression evidence, not a pure offline-only test. The database-focused tests were run separately and in-band.

## 12. Fresh database migration results

The PostgreSQL integration test created a fresh database from `template0`, installed PostGIS through migration 01, applied the 25 default migrations transactionally, and verified the extension, geometry/geography types and SRIDs, GiST/GIN indexes, foreign keys, unique indexes, enums, and required tables. The demo seed was intentionally skipped.

The ledger contained 25 applied rows with 64-character checksums, timestamps, durations, and one attempt each. The second run applied zero migrations and skipped all 25 already-applied SQL files. No SQL was executed against the configured `agrisense_db`.

## 13. Repeat migration execution results

Verified in the real isolated PostgreSQL integration test: the second runner invocation reported no new application and skipped each successful migration. No duplicate schema/data writes occurred on repeat.

## 14. Failure/rollback test results

A second isolated PostgreSQL test database ran a deliberately failing fixture that created a marker table and then divided by zero. The marker table was absent after rollback; the migration ledger contained a completed `failed` row and did not mark it `applied`. This validates transaction rollback and failure recording. The checksum-mismatch path was validated with unit tests using a changed ledger checksum; no applied migration file or existing ledger was altered for that test.

## 15. MongoDB runtime verification results

The local MongoDB service accepted a real connection. In a fresh isolated test database, the application’s market price/arrival/trend Mongoose schemas created their expected collections and indexes; repeating initialization left index definitions unchanged. A connection attempt to an unavailable local port rejected as expected. Existing `agrisense_mongo` collections were inspected read-only; the full Nest app was not started against that populated database.

The integration test databases intentionally remain in place because this task prohibited destructive database cleanup:

- PostgreSQL migration test: `agrisense_a10_01_test_1796732181323_716b23c5`
- PostgreSQL rollback fixture: `agrisense_a10_01_test_1796732186254_8c6fb072`
- MongoDB index test: `agrisense_a10_01_test_1796732182653_2f58b03c`

They contain only disposable verification schema/indexes and fixture ledger state. Review their names and contents before any later manual removal.

## 16. Current configured database verification

`npm run db:status` reported an untracked schema: application tables exist but `agrisense_schema_migrations` does not. It did not create a ledger. `npm run db:migrate` refused to run and stated that no changes were made; a follow-up read confirmed the ledger remained absent.

`npm run db:verify` found PostGIS and all checks it performs for the existing spatial columns, indexes, relationships, enums, and crop recommendation/admin-boundary tables. It reported exactly these migration 23 tables missing: `farmer_soil_tests`, `parcel_soil_cache`, and `parcel_feature_records`. The full historical migration state cannot be proven from the current schema, so no automatic baseline or upgrade was attempted.

## 17. Remaining blockers

1. The populated development PostgreSQL database needs a separately reviewed schema baseline and a safe plan for migration 23. The new runner deliberately refuses to guess what was previously applied.
2. The repository’s market documentation and active arrival/trend model names disagree. A future data migration must decide whether to retain `market_arrivals`/`market_trends` or migrate to `_v2` names, then validate/copy records without overwriting either side.
3. Existing full-schema snapshots and the standalone seed file remain as historical alternatives. They should not be combined with the versioned migration runner.

## 18. Known limitations

- A process interruption can leave a `running` ledger row; the runner requires human inspection rather than assuming rollback.
- The legacy `06_seed_data.sql` is opt-in because it uses fixed IDs and demo account records. The fresh schema test intentionally did not apply it.
- Mongo index-option conflicts are preserved and warned; this implementation does not automatically repair or drop them.
- Mongo integration exercised representative market schemas, not a full Nest startup with every registered model.
- Integration databases were left in place to honor the no-destructive-cleanup instruction.

## 19. Security and data-preservation considerations

- No existing SQL migration, Mongo collection, existing record, or existing database ledger was changed.
- No secret, password, token, or database URI credential was printed or written into this report.
- The migration runner uses the existing `DB_*` settings and no destructive reset/drop path.
- Mongo index initialization uses additive `createIndexes()`; it does not call `syncIndexes()` and never renames or deletes collections/records.
- Calendar regeneration and automatic calendar triggers were not changed.

## 20. Recommended next backlog item

Plan a reviewed existing-database baseline and migration 23 rollout for `agrisense_db`, followed by a separate decision on the market arrival/trend collection names. This report stops at A10-01; no subsequent phase was started.
