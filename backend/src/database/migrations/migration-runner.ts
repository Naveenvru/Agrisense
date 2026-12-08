import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

export type MigrationStatus = 'applied' | 'pending' | 'optional' | 'failed' | 'interrupted' | 'checksum-mismatch' | 'unknown';

export interface MigrationDefinition {
  id: string;
  filename: string;
  dependsOn: string[];
  optionalSeed?: boolean;
  transactionEnvelope?: boolean;
  description?: string;
}

export interface MigrationManifest {
  version: number;
  migrations: MigrationDefinition[];
}

export interface MigrationSource extends MigrationDefinition {
  checksum: string;
  sql: string;
}

export interface QueryResult<Row = Record<string, unknown>> {
  rows: Row[];
  rowCount?: number | null;
}

export interface Queryable {
  query<Row = Record<string, unknown>>(text: string, values?: unknown[]): Promise<QueryResult<Row>>;
}

export interface LedgerRow {
  migration_id: string;
  filename: string;
  checksum: string;
  status: string;
  started_at?: string | Date;
  finished_at?: string | Date | null;
  duration_ms?: number | null;
  attempts?: number;
  error_message?: string | null;
}

export interface MigrationStatusRow {
  id: string;
  filename: string;
  checksum: string;
  status: MigrationStatus;
  optionalSeed: boolean;
  description?: string;
  ledger?: LedgerRow;
}

export interface MigrationStatusResult {
  ledgerExists: boolean;
  untrackedSchema: boolean;
  entries: MigrationStatusRow[];
  unexpectedLedgerEntries: LedgerRow[];
}

export interface MigrateOptions {
  includeDemoSeed?: boolean;
  retryFailed?: boolean;
}

export interface MigrationRunSummary {
  applied: string[];
  skipped: string[];
  optional: string[];
}

const LEDGER_TABLE = 'public.agrisense_schema_migrations';
const ADVISORY_LOCK_KEY = 1095971666;
const POSTGIS_SYSTEM_TABLES = new Set(['spatial_ref_sys', 'raster_columns', 'raster_overviews', 'topology']);
const DEFAULT_MIGRATIONS_DIRECTORY = path.resolve(__dirname, '../../../database/migrations');

export function sha256(value: string | Buffer): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function loadMigrationManifest(directory = DEFAULT_MIGRATIONS_DIRECTORY): MigrationManifest {
  const manifestPath = path.join(directory, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as MigrationManifest;
  if (manifest.version !== 1 || !Array.isArray(manifest.migrations)) {
    throw new Error(`Unsupported or malformed migration manifest: ${manifestPath}`);
  }

  const ids = new Set<string>();
  const filenames = new Set<string>();
  const seen = new Set<string>();
  for (const migration of manifest.migrations) {
    if (!migration.id || !/^[a-z0-9_]+$/.test(migration.id)) {
      throw new Error(`Invalid migration identifier in ${manifestPath}.`);
    }
    if (!migration.filename || path.basename(migration.filename) !== migration.filename || !migration.filename.endsWith('.sql')) {
      throw new Error(`Invalid migration filename for ${migration.id}.`);
    }
    if (migration.id !== migration.filename.slice(0, -4)) {
      throw new Error(`Migration ID must match the filename without its extension: ${migration.filename}.`);
    }
    if (ids.has(migration.id) || filenames.has(migration.filename)) {
      throw new Error(`Duplicate migration identifier or filename in ${manifestPath}: ${migration.id}.`);
    }
    for (const dependency of migration.dependsOn ?? []) {
      if (!seen.has(dependency)) {
        throw new Error(`Migration ${migration.id} depends on ${dependency}, which is not earlier in the manifest.`);
      }
    }
    if (!fs.existsSync(path.join(directory, migration.filename))) {
      throw new Error(`Migration SQL file is missing: ${migration.filename}`);
    }
    ids.add(migration.id);
    filenames.add(migration.filename);
    seen.add(migration.id);
  }

  const actualFiles = fs.readdirSync(directory).filter((name) => name.endsWith('.sql')).sort();
  const expectedFiles = [...filenames].sort();
  if (JSON.stringify(actualFiles) !== JSON.stringify(expectedFiles)) {
    const missing = expectedFiles.filter((name) => !actualFiles.includes(name));
    const unlisted = actualFiles.filter((name) => !filenames.has(name));
    throw new Error(`Migration manifest inventory mismatch. Missing: ${missing.join(', ') || 'none'}; unlisted: ${unlisted.join(', ') || 'none'}.`);
  }
  return manifest;
}

export function loadMigrationSources(
  manifest: MigrationManifest,
  directory = DEFAULT_MIGRATIONS_DIRECTORY,
): MigrationSource[] {
  return manifest.migrations.map((migration) => {
    const buffer = fs.readFileSync(path.join(directory, migration.filename));
    const source = buffer.toString('utf8');
    return {
      ...migration,
      checksum: sha256(buffer),
      sql: migration.transactionEnvelope ? stripTransactionEnvelope(source, migration.filename) : source,
    };
  });
}

export function stripTransactionEnvelope(sql: string, filename: string): string {
  const lines = sql.split(/\r?\n/);
  const beginIndex = lines.findIndex((line) => /^\s*BEGIN\s*;\s*$/i.test(line));
  let commitIndex = -1;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (/^\s*COMMIT\s*;\s*$/i.test(lines[index])) {
      commitIndex = index;
      break;
    }
  }
  if (beginIndex < 0 || commitIndex <= beginIndex) {
    throw new Error(`Expected one outer BEGIN/COMMIT envelope in ${filename}; refusing non-atomic execution.`);
  }
  lines.splice(commitIndex, 1);
  lines.splice(beginIndex, 1);
  return lines.join('\n');
}

export function buildMigrationStatuses(
  sources: MigrationSource[],
  ledgerRows: LedgerRow[],
  options: { ledgerExists: boolean; untrackedSchema: boolean; includeDemoSeed?: boolean },
): MigrationStatusResult {
  const ledgerById = new Map(ledgerRows.map((row) => [row.migration_id, row]));
  const knownIds = new Set(sources.map((source) => source.id));
  const entries = sources.map((source): MigrationStatusRow => {
    const row = ledgerById.get(source.id);
    let status: MigrationStatus;
    if (options.untrackedSchema && !options.ledgerExists) {
      status = 'unknown';
    } else if (!row) {
      status = source.optionalSeed && !options.includeDemoSeed ? 'optional' : 'pending';
    } else if (row.filename !== source.filename || row.checksum !== source.checksum) {
      status = 'checksum-mismatch';
    } else if (row.status === 'applied') {
      status = 'applied';
    } else if (row.status === 'failed') {
      status = 'failed';
    } else if (row.status === 'running') {
      status = 'interrupted';
    } else {
      status = 'unknown';
    }
    return {
      id: source.id,
      filename: source.filename,
      checksum: source.checksum,
      status,
      optionalSeed: Boolean(source.optionalSeed),
      description: source.description,
      ledger: row,
    };
  });
  return {
    ledgerExists: options.ledgerExists,
    untrackedSchema: options.untrackedSchema,
    entries,
    unexpectedLedgerEntries: ledgerRows.filter((row) => !knownIds.has(row.migration_id)),
  };
}

export function assertLedgerIsConsistent(result: MigrationStatusResult, retryFailed = false): void {
  if (!result.ledgerExists) return;
  if (result.unexpectedLedgerEntries.length > 0) {
    throw new Error(`Migration ledger contains unknown entries: ${result.unexpectedLedgerEntries.map((row) => row.migration_id).join(', ')}. Inspect the ledger before proceeding.`);
  }
  const mismatch = result.entries.find((entry) => entry.status === 'checksum-mismatch');
  if (mismatch) {
    throw new Error(`Migration checksum or filename mismatch for ${mismatch.filename}; do not edit an applied migration. Restore the recorded file or add a new migration.`);
  }
  const interrupted = result.entries.find((entry) => entry.status === 'interrupted');
  if (interrupted) {
    throw new Error(`Migration ${interrupted.filename} is recorded as running without a completed transaction. Inspect the database and ledger before retrying.`);
  }
  const failed = result.entries.find((entry) => entry.status === 'failed');
  if (failed && !retryFailed) {
    throw new Error(`Migration ${failed.filename} previously failed and was rolled back. Review the failure, then use --retry-failed to retry it.`);
  }
  if (result.entries.some((entry) => entry.status === 'unknown')) {
    throw new Error('Migration status is unknown; inspect the ledger and schema before proceeding.');
  }
}

export class MigrationRunner {
  constructor(
    private readonly client: Queryable,
    private readonly sources: MigrationSource[],
  ) {}

  async status(options: { includeDemoSeed?: boolean } = {}): Promise<MigrationStatusResult> {
    const ledgerExists = await this.ledgerExists();
    const untrackedSchema = !ledgerExists && (await this.hasApplicationSchema());
    const rows = ledgerExists ? await this.readLedger() : [];
    return buildMigrationStatuses(this.sources, rows, {
      ledgerExists,
      untrackedSchema,
      includeDemoSeed: options.includeDemoSeed,
    });
  }

  async migrate(options: MigrateOptions = {}): Promise<MigrationRunSummary> {
    await this.client.query('SELECT pg_advisory_lock($1, 1)', [ADVISORY_LOCK_KEY]);
    try {
      const exists = await this.ledgerExists();
      if (!exists && (await this.hasApplicationSchema())) {
        throw new Error('This database has application tables but no migration ledger. No changes were made. Reconcile and baseline the existing schema through a reviewed procedure before using migrate.');
      }
      await this.ensureLedger();

      const initialStatus = await this.status({ includeDemoSeed: options.includeDemoSeed });
      assertLedgerIsConsistent(initialStatus, options.retryFailed);

      const summary: MigrationRunSummary = { applied: [], skipped: [], optional: [] };
      for (const source of this.sources) {
        const state = initialStatus.entries.find((entry) => entry.id === source.id)!;
        if (state.status === 'applied') {
          summary.skipped.push(source.filename);
          continue;
        }
        if (source.optionalSeed && !options.includeDemoSeed) {
          summary.optional.push(source.filename);
          continue;
        }
        await this.beginLedgerAttempt(source, state.status === 'failed');
        const started = process.hrtime.bigint();
        try {
          await this.client.query('BEGIN');
          await this.client.query("SET LOCAL lock_timeout = '30s'");
          await this.client.query(source.sql);
          const durationMs = elapsedMilliseconds(started);
          await this.client.query(
            `UPDATE ${LEDGER_TABLE}
             SET status = 'applied', finished_at = clock_timestamp(), duration_ms = $2, error_message = NULL
             WHERE migration_id = $1`,
            [source.id, durationMs],
          );
          await this.client.query('COMMIT');
          summary.applied.push(source.filename);
        } catch (error) {
          await this.rollbackQuietly();
          const durationMs = elapsedMilliseconds(started);
          const safeError = formatDatabaseError(error);
          await this.client.query(
            `UPDATE ${LEDGER_TABLE}
             SET status = 'failed', finished_at = clock_timestamp(), duration_ms = $2, error_message = $3
             WHERE migration_id = $1`,
            [source.id, durationMs, safeError.slice(0, 2000)],
          );
          throw new Error(`Migration ${source.filename} failed and its transaction was rolled back: ${safeError}`);
        }
      }
      return summary;
    } finally {
      await this.client.query('SELECT pg_advisory_unlock($1, 1)', [ADVISORY_LOCK_KEY]).catch(() => undefined);
    }
  }

  private async beginLedgerAttempt(source: MigrationSource, retry: boolean): Promise<void> {
    const now = new Date();
    if (retry) {
      await this.client.query(
        `UPDATE ${LEDGER_TABLE}
         SET status = 'running', checksum = $2, filename = $3, started_at = $4,
             finished_at = NULL, duration_ms = NULL, error_message = NULL, attempts = attempts + 1
         WHERE migration_id = $1 AND status = 'failed'`,
        [source.id, source.checksum, source.filename, now],
      );
      return;
    }
    await this.client.query(
      `INSERT INTO ${LEDGER_TABLE} (migration_id, filename, checksum, status, started_at, attempts)
       VALUES ($1, $2, $3, 'running', $4, 1)`,
      [source.id, source.filename, source.checksum, now],
    );
  }

  private async ensureLedger(): Promise<void> {
    await this.client.query(`
      CREATE TABLE IF NOT EXISTS ${LEDGER_TABLE} (
        migration_id TEXT PRIMARY KEY,
        filename TEXT NOT NULL UNIQUE,
        checksum CHAR(64) NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('running', 'applied', 'failed')),
        started_at TIMESTAMPTZ NOT NULL,
        finished_at TIMESTAMPTZ,
        duration_ms BIGINT,
        attempts INTEGER NOT NULL DEFAULT 1 CHECK (attempts > 0),
        error_message TEXT,
        CONSTRAINT agrisense_schema_migrations_completion_check
          CHECK ((status = 'applied' AND finished_at IS NOT NULL)
              OR status IN ('running', 'failed'))
      )
    `);
  }

  private async ledgerExists(): Promise<boolean> {
    const result = await this.client.query<{ exists: boolean }>(
      `SELECT to_regclass('${LEDGER_TABLE}') IS NOT NULL AS exists`,
    );
    return result.rows[0]?.exists ?? false;
  }

  private async hasApplicationSchema(): Promise<boolean> {
    const result = await this.client.query<{ tablename: string }>(
      `SELECT tablename
       FROM pg_tables
       WHERE schemaname = 'public'
         AND tablename <> ALL($1::text[])
       LIMIT 1`,
      [[...POSTGIS_SYSTEM_TABLES]],
    );
    return result.rows.length > 0;
  }

  private async readLedger(): Promise<LedgerRow[]> {
    const result = await this.client.query<LedgerRow>(
      `SELECT migration_id, filename, checksum, status, started_at, finished_at, duration_ms, attempts, error_message
       FROM ${LEDGER_TABLE}
       ORDER BY started_at, migration_id`,
    );
    return result.rows;
  }

  private async rollbackQuietly(): Promise<void> {
    try {
      await this.client.query('ROLLBACK');
    } catch {
      // The ledger update below is deliberately outside the rolled-back migration transaction.
    }
  }
}

export async function verifyDatabaseSchema(client: Queryable): Promise<{ postgisVersion?: string; errors: string[] }> {
  const errors: string[] = [];
  const installed = await client.query<{ exists: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'postgis') AS exists`,
  );
  if (!installed.rows[0]?.exists) {
    return { errors: ['PostGIS extension is not installed in this database. Install PostGIS for the PostgreSQL server, then run the migrations.'] };
  }
  const extension = await client.query<{ version: string }>(
    `SELECT postgis_full_version() AS version`,
  );

  const spatial = await client.query<{
    table_name: string;
    column_name: string;
    udt_name: string;
    geometry_type: string;
    srid: number;
  }>(`
    SELECT c.table_name, c.column_name, c.udt_name,
           postgis_typmod_type(a.atttypmod) AS geometry_type,
           postgis_typmod_srid(a.atttypmod) AS srid
    FROM information_schema.columns c
    JOIN pg_attribute a
      ON a.attrelid = to_regclass(format('%I.%I', c.table_schema, c.table_name))
     AND a.attname = c.column_name
    WHERE c.table_schema = 'public'
      AND (c.table_name, c.column_name) IN (
        ('farmer_land_parcels', 'location'),
        ('farmer_land_parcels', 'boundary_geom'),
        ('farmer_land_parcels', 'centroid'),
        ('weather_locations', 'location'),
        ('administrative_boundaries', 'boundary_geom')
      )
  `);
  const expectedSpatial = [
    ['farmer_land_parcels', 'location', 'geography', 'Point', 4326],
    ['farmer_land_parcels', 'boundary_geom', 'geometry', 'Polygon', 4326],
    ['farmer_land_parcels', 'centroid', 'geography', 'Point', 4326],
    ['weather_locations', 'location', 'geography', 'Point', 4326],
    ['administrative_boundaries', 'boundary_geom', 'geometry', 'MultiPolygon', 4326],
  ] as const;
  for (const [table, column, dataType, geometryType, srid] of expectedSpatial) {
    const found = spatial.rows.find((row) => row.table_name === table && row.column_name === column);
    if (!found || found.udt_name !== dataType || found.geometry_type !== geometryType || Number(found.srid) !== srid) {
      errors.push(`Missing or incompatible spatial column ${table}.${column}; expected ${dataType}(${geometryType}, ${srid}).`);
    }
  }

  const indexes = await client.query<{ indexname: string; indexdef: string }>(
    `SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public'`,
  );
  const expectedIndexes: Array<[string, string]> = [
    ['idx_farmer_parcels_location_gist', 'using gist'],
    ['idx_weather_locations_gist', 'using gist'],
    ['idx_farmer_parcels_metadata_gin', 'using gin'],
    ['farmer_land_parcels_boundary_gix', 'using gist'],
    ['farmer_land_parcels_centroid_gix', 'using gist'],
    ['administrative_boundaries_geom_gix', 'using gist'],
  ];
  for (const [name, method] of expectedIndexes) {
    const found = indexes.rows.find((row) => row.indexname === name);
    if (!found || !found.indexdef.toLowerCase().includes(method)) {
      errors.push(`Required ${method.slice(6).toUpperCase()} spatial/data index is missing or invalid: ${name}.`);
    }
  }

  const jsonb = await client.query<{ exists: boolean }>(`
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'farmer_land_parcels'
        AND column_name = 'additional_metadata' AND udt_name = 'jsonb'
    ) AS exists
  `);
  if (!jsonb.rows[0]?.exists) errors.push('farmer_land_parcels.additional_metadata must remain JSONB.');

  const constraints = await client.query<{ conname: string }>(
    `SELECT conname FROM pg_constraint WHERE connamespace = 'public'::regnamespace`,
  );
  const constraintNames = new Set(constraints.rows.map((row) => row.conname));
  for (const name of [
    'fk_farmer_user',
    'fk_parcel_farmer',
    'fk_farmer_crops_parcel',
    'fk_farmer_crops_crop',
    'fk_event_farmer_crop',
    'fk_listing_farmer',
    'fk_listing_crop',
    'fk_files_user',
  ]) {
    if (!constraintNames.has(name)) errors.push(`Required foreign key is missing: ${name}.`);
  }

  const types = await client.query<{ typname: string }>(
    `SELECT typname FROM pg_type WHERE typnamespace = 'public'::regnamespace AND typtype = 'e'`,
  );
  const enumNames = new Set(types.rows.map((row) => row.typname));
  for (const name of ['user_role', 'listing_status', 'crop_status']) {
    if (!enumNames.has(name)) errors.push(`Required PostgreSQL enum is missing: ${name}.`);
  }

  const uniqueIndexes = new Set(indexes.rows.filter((row) => /^CREATE UNIQUE INDEX/i.test(row.indexdef)).map((row) => row.indexname));
  for (const name of ['idx_users_email_unique', 'idx_crops_name_unique', 'idx_farmer_profiles_user_unique']) {
    if (!uniqueIndexes.has(name)) errors.push(`Required unique index is missing: ${name}.`);
  }

  const latestTables = await client.query<{ tablename: string }>(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename = ANY($1::text[])`,
    [['farmer_soil_tests', 'parcel_soil_cache', 'parcel_feature_records', 'crop_recommendation_runs', 'administrative_boundaries']],
  );
  const presentTables = new Set(latestTables.rows.map((row) => row.tablename));
  for (const name of ['farmer_soil_tests', 'parcel_soil_cache', 'parcel_feature_records', 'crop_recommendation_runs', 'administrative_boundaries']) {
    if (!presentTables.has(name)) errors.push(`Required migrated table is missing: ${name}.`);
  }

  return { postgisVersion: extension.rows[0].version, errors };
}

function elapsedMilliseconds(started: bigint): number {
  return Number((process.hrtime.bigint() - started) / 1_000_000n);
}

function formatDatabaseError(error: unknown): string {
  if (error && typeof error === 'object') {
    const candidate = error as { code?: string; message?: string };
    const code = candidate.code ? `SQLSTATE ${candidate.code}: ` : '';
    return `${code}${candidate.message || 'unknown database error'}`;
  }
  return String(error);
}
