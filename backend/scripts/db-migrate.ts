import * as dotenv from 'dotenv';
import * as path from 'node:path';
import { Pool } from 'pg';
import { getDatabaseConfiguration } from '../src/config/database.config';
import {
  loadMigrationManifest,
  loadMigrationSources,
  MigrationRunner,
  verifyDatabaseSchema,
} from '../src/database/migrations/migration-runner';

dotenv.config({ path: path.resolve(__dirname, '../.env'), quiet: true });

interface Arguments {
  command: 'migrate' | 'status' | 'verify';
  includeDemoSeed: boolean;
  retryFailed: boolean;
}

async function main(): Promise<void> {
  const args = parseArguments(process.argv.slice(2));
  const database = getDatabaseConfiguration();
  const pool = new Pool({
    host: database.host,
    port: database.port,
    user: database.username,
    password: database.password,
    database: database.database,
    connectionTimeoutMillis: database.connectionTimeoutMillis,
    application_name: 'agrisense-db-migrator',
    max: 1,
  });

  let client;
  try {
    client = await pool.connect();
  } catch (error) {
    const code = getErrorCode(error);
    await pool.end();
    throw new Error(
      `Could not connect to PostgreSQL at ${database.host}:${database.port}/${database.database} as ${database.username} (password omitted). Check DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD, and that PostgreSQL is accepting connections${code ? ` (${code})` : ''}.`,
    );
  }

  try {
    const manifest = loadMigrationManifest();
    const sources = loadMigrationSources(manifest);
    const runner = new MigrationRunner(client, sources);

    if (args.command === 'status') {
      const status = await runner.status({ includeDemoSeed: args.includeDemoSeed });
      if (status.untrackedSchema) {
        console.error('UNTRACKED SCHEMA: application tables exist but no migration ledger is present. No migration state can be inferred safely.');
      } else if (!status.ledgerExists) {
        console.log('No migration ledger exists; the database has no application tables and is ready for fresh initialization.');
      }
      for (const entry of status.entries) {
        console.log(`${entry.status.padEnd(18)} ${entry.filename}${entry.optionalSeed ? ' (demo seed)' : ''}`);
      }
      if (status.unexpectedLedgerEntries.length) {
        console.error(`Unknown ledger entries: ${status.unexpectedLedgerEntries.map((entry) => entry.migration_id).join(', ')}`);
      }
      if (status.entries.some((entry) => ['failed', 'interrupted', 'checksum-mismatch', 'unknown'].includes(entry.status)) || status.unexpectedLedgerEntries.length) {
        process.exitCode = 2;
      }
      return;
    }

    if (args.command === 'verify') {
      const result = await verifyDatabaseSchema(client);
      if (result.postgisVersion) console.log(`PostGIS: ${result.postgisVersion}`);
      if (result.errors.length) {
        for (const error of result.errors) console.error(`FAIL ${error}`);
        process.exitCode = 1;
      } else {
        console.log('PostgreSQL/PostGIS schema checks passed.');
      }
      return;
    }

    const summary = await runner.migrate({ includeDemoSeed: args.includeDemoSeed, retryFailed: args.retryFailed });
    console.log(`Applied ${summary.applied.length} migration(s).`);
    for (const filename of summary.applied) console.log(`APPLIED  ${filename}`);
    for (const filename of summary.skipped) console.log(`SKIPPED  ${filename} (already applied)`);
    for (const filename of summary.optional) console.log(`OPTIONAL ${filename} (use --with-demo-seed to apply)`);
  } finally {
    client.release();
    await pool.end();
  }
}

function parseArguments(values: string[]): Arguments {
  const command = values[0] || 'status';
  if (!['migrate', 'status', 'verify'].includes(command)) {
    throw new Error('Usage: npm run db:migrate -- [migrate|status|verify] [--with-demo-seed] [--retry-failed]');
  }
  const flags = new Set(values.slice(1));
  for (const flag of flags) {
    if (!['--with-demo-seed', '--retry-failed'].includes(flag)) throw new Error(`Unknown option: ${flag}`);
  }
  if (flags.has('--retry-failed') && command !== 'migrate') {
    throw new Error('--retry-failed is valid only with the migrate command.');
  }
  return {
    command: command as Arguments['command'],
    includeDemoSeed: flags.has('--with-demo-seed'),
    retryFailed: flags.has('--retry-failed'),
  };
}

function getErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object' || !('code' in error)) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Unexpected database command failure.';
  console.error(`Database command failed: ${message}`);
  process.exitCode = 1;
});
