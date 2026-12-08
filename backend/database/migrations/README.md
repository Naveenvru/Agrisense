# PostgreSQL migration runner

Run these commands from `backend/` after configuring the existing PostgreSQL variables in `.env`:

```powershell
npm run db:status
npm run db:migrate
npm run db:verify
```

`manifest.json` is the authoritative execution order. Filenames retain their historical prefixes; the unique migration IDs and explicit dependencies resolve the duplicate `06`, `07`, and `09` prefixes. SQL files are checksummed as stored, and applied files must not be edited. Add a new migration for later schema changes.

The repository also contains the older full-schema snapshots `src/database/init_schema.sql` and `database/schema/agrisense_schema_v1.sql`, plus `seed-templates.sql`. They overlap with the versioned migrations but are not referenced by the runner; the two schema snapshots differ, and `init_schema.sql` already includes the farmer crop condition objects later introduced by migration 14. Do not apply a snapshot or the standalone template seed alongside this migration history.

Every migration runs in its own transaction. The runner removes only the outer `BEGIN;` / `COMMIT;` lines declared in the manifest so those files participate in the ledger transaction. A failed transaction is rolled back and recorded as `failed`; `--retry-failed` retries that rolled-back migration after review. A process interruption can leave a `running` row, which requires database and ledger inspection before work resumes.

The runner refuses to initialize a database that already contains application tables but has no ledger. This repository's existing development database is in that state, so it must be reconciled and baselined through a separately reviewed process before the runner can manage it. The status and verify commands are read-only and do not create the ledger.

`06_seed_data.sql` contains fixed IDs and demo account records. It is excluded from normal schema setup; apply it only to a new disposable database with `npm run db:migrate:seed` after reviewing the SQL. Other seed/backfill migrations remain part of the declared history and are transactionally recorded.

The runner does not reset, drop, rename, or delete schema objects or data. Migration integration tests create uniquely named `agrisense_a10_01_test_*` databases and leave them in place so tests never issue a destructive cleanup command. Remove a test database manually only after a human confirms its name and contents.
