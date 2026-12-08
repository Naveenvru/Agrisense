import * as crypto from 'node:crypto';
import * as dotenv from 'dotenv';
import * as path from 'node:path';
import { Pool, PoolClient } from 'pg';
import { getDatabaseConfiguration } from '../../config/database.config';
import {
  loadMigrationManifest,
  loadMigrationSources,
  MigrationRunner,
  MigrationSource,
  verifyDatabaseSchema,
} from './migration-runner';

const enabled = process.env.AGRISENSE_RUN_DB_INTEGRATION === '1';
(enabled ? describe : describe.skip)('PostgreSQL database reliability integration', () => {
  const configuration = (() => {
    dotenv.config({ path: path.resolve(__dirname, '../../../.env'), quiet: true });
    return getDatabaseConfiguration();
  })();
  const createdDatabaseNames: string[] = [];
  let migrationDatabase: string;
  let migrationPool: Pool;
  let migrationClient: PoolClient;

  beforeAll(async () => {
    const adminPool = new Pool({
      host: configuration.host,
      port: configuration.port,
      user: configuration.username,
      password: configuration.password,
      database: 'postgres',
      connectionTimeoutMillis: configuration.connectionTimeoutMillis,
      max: 1,
    });
    try {
      const permission = await adminPool.query<{ can_create_database: boolean }>(
        `SELECT rolcreatedb AS can_create_database FROM pg_roles WHERE rolname = current_user`,
      );
      if (!permission.rows[0]?.can_create_database) {
        throw new Error('The configured PostgreSQL role cannot create isolated integration-test databases.');
      }
      migrationDatabase = await createIsolatedDatabase(adminPool, createdDatabaseNames);
    } finally {
      await adminPool.end();
    }

    migrationPool = makePool(migrationDatabase);
    migrationClient = await migrationPool.connect();
  }, 120000);

  afterAll(async () => {
    migrationClient?.release();
    await migrationPool?.end();
    if (createdDatabaseNames.length) {
      console.log(`A10-01 isolated PostgreSQL test databases retained: ${createdDatabaseNames.join(', ')}`);
    }
  });

  it('initializes a fresh database, records checksums, verifies PostGIS and skips all applied SQL on repeat', async () => {
    const sources = loadMigrationSources(loadMigrationManifest());
    const runner = new MigrationRunner(migrationClient, sources);
    const first = await runner.migrate();

    expect(first.applied).toHaveLength(sources.length - 1);
    expect(first.optional).toEqual(['06_seed_data.sql']);
    const firstStatus = await runner.status();
    expect(firstStatus.entries.filter((entry) => entry.status === 'applied')).toHaveLength(sources.length - 1);
    expect(firstStatus.entries.find((entry) => entry.id === '06_seed_data')?.status).toBe('optional');

    const ledger = await migrationClient.query<{
      migration_id: string;
      checksum: string;
      status: string;
      duration_ms: string;
      attempts: number;
    }>(`SELECT migration_id, checksum, status, duration_ms, attempts FROM public.agrisense_schema_migrations`);
    expect(ledger.rows).toHaveLength(sources.length - 1);
    expect(ledger.rows.every((row) => row.status === 'applied' && row.checksum.length === 64 && row.attempts === 1)).toBe(true);
    expect(ledger.rows.every((row) => Number(row.duration_ms) >= 0)).toBe(true);

    const verification = await verifyDatabaseSchema(migrationClient);
    expect(verification.errors).toEqual([]);
    expect(verification.postgisVersion).toMatch(/POSTGIS=/i);

    const second = await runner.migrate();
    expect(second.applied).toEqual([]);
    expect(second.skipped).toHaveLength(sources.length - 1);
    expect(second.optional).toEqual(['06_seed_data.sql']);
  }, 600000);

  it('records a failed migration only after rolling back its partial DDL', async () => {
    const adminPool = new Pool({
      host: configuration.host,
      port: configuration.port,
      user: configuration.username,
      password: configuration.password,
      database: 'postgres',
      connectionTimeoutMillis: configuration.connectionTimeoutMillis,
      max: 1,
    });
    let failurePool: Pool | undefined;
    let failureClient: PoolClient | undefined;
    try {
      const databaseName = await createIsolatedDatabase(adminPool, createdDatabaseNames);
      failurePool = makePool(databaseName);
      failureClient = await failurePool.connect();
      const fixtureSql = 'CREATE TABLE public.a10_01_rollback_probe (id integer); SELECT 1 / 0;';
      const fixture: MigrationSource = {
        id: 'a10_01_failure_probe',
        filename: 'a10_01_failure_probe.sql',
        checksum: crypto.createHash('sha256').update(fixtureSql).digest('hex'),
        sql: fixtureSql,
        dependsOn: [],
      };
      const runner = new MigrationRunner(failureClient, [fixture]);
      await expect(runner.migrate()).rejects.toThrow(/a10_01_failure_probe\.sql.*rolled back/);

      const rolledBack = await failureClient.query<{ absent: boolean }>(
        `SELECT to_regclass('public.a10_01_rollback_probe') IS NULL AS absent`,
      );
      const failedRecord = await failureClient.query<{ status: string; finished_at: Date | null; duration_ms: string }>(
        `SELECT status, finished_at, duration_ms FROM public.agrisense_schema_migrations WHERE migration_id = $1`,
        [fixture.id],
      );
      expect(rolledBack.rows[0].absent).toBe(true);
      expect(failedRecord.rows[0]).toMatchObject({ status: 'failed' });
      expect(failedRecord.rows[0].finished_at).toBeTruthy();
      expect(Number(failedRecord.rows[0].duration_ms)).toBeGreaterThanOrEqual(0);
      expect((await runner.status()).entries[0].status).toBe('failed');
    } finally {
      failureClient?.release();
      await failurePool?.end();
      await adminPool.end();
    }
  }, 120000);

  function makePool(database: string): Pool {
    return new Pool({
      host: configuration.host,
      port: configuration.port,
      user: configuration.username,
      password: configuration.password,
      database,
      connectionTimeoutMillis: configuration.connectionTimeoutMillis,
      max: 1,
    });
  }
});

async function createIsolatedDatabase(adminPool: Pool, createdNames: string[]): Promise<string> {
  const name = `agrisense_a10_01_test_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  if (!/^agrisense_a10_01_test_[a-z0-9_]+$/.test(name)) throw new Error('Unsafe integration database name.');
  await adminPool.query(`CREATE DATABASE "${name}" TEMPLATE template0`);
  createdNames.push(name);
  return name;
}
