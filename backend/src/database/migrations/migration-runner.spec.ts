import {
  assertLedgerIsConsistent,
  buildMigrationStatuses,
  loadMigrationManifest,
  loadMigrationSources,
  MigrationSource,
  sha256,
  stripTransactionEnvelope,
} from './migration-runner';

describe('database migration manifest and status planning', () => {
  const manifest = loadMigrationManifest();
  const sources = loadMigrationSources(manifest);

  it('lists every SQL migration exactly once in an explicit dependency order', () => {
    expect(sources).toHaveLength(29);
    expect(new Set(sources.map((source) => source.id)).size).toBe(29);
    const prefixes = sources.map((source) => source.filename.match(/^\d+/)?.[0]);
    expect(prefixes.filter((prefix) => prefix === '06')).toHaveLength(2);
    expect(prefixes.filter((prefix) => prefix === '07')).toHaveLength(2);
    expect(prefixes.filter((prefix) => prefix === '09')).toHaveLength(2);
    expect(sources.map((source) => source.filename)).toContain('06_seed_data.sql');
    expect(sources.find((source) => source.id === '27_transactional_calendar_revisions')?.filename).toBe(
      '27_transactional_calendar_revisions.sql',
    );
    expect(sources.find((source) => source.id === '29_twilio_whatsapp_notifications')?.filename).toBe(
      '29_twilio_whatsapp_notifications.sql',
    );
    expect(sources.find((source) => source.id === '19_administrative_boundaries')?.filename).toBe(
      '19_administrative_boundaries.sql',
    );
    expect(sources.findIndex((source) => source.id === '19_administrative_boundaries')).toBeLessThan(
      sources.findIndex((source) => source.id === '20_crop_recommendation_system'),
    );
    expect(sources.findIndex((source) => source.id === '20_crop_recommendation_system')).toBeLessThan(
      sources.findIndex((source) => source.id === '21_seed_crop_agronomic_profiles'),
    );
  });

  it('checks source bytes and unwraps only manifest-declared outer transactions', () => {
    const rawSource = sources.find((migration) => migration.id === '01_extensions')!;
    const wrappedSource = sources.find((migration) => migration.id === '12_gis_farm_parcels')!;
    expect(rawSource.checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(rawSource.checksum).toBe(sha256(Buffer.from(rawSource.sql)));
    expect(wrappedSource.sql).not.toMatch(/^\s*BEGIN\s*;/i);
    expect(wrappedSource.sql).not.toMatch(/^\s*COMMIT\s*;/im);
    expect(() => stripTransactionEnvelope('CREATE TABLE broken (id int);', 'broken.sql')).toThrow(
      /outer BEGIN\/COMMIT envelope/,
    );
  });

  it('reports pending, applied and opt-in demo seed states without reordering', () => {
    const first = sources[0];
    const result = buildMigrationStatuses(
      sources,
      [{
        migration_id: first.id,
        filename: first.filename,
        checksum: first.checksum,
        status: 'applied',
      }],
      { ledgerExists: true, untrackedSchema: false },
    );

    expect(result.entries[0].status).toBe('applied');
    expect(result.entries[1].status).toBe('pending');
    expect(result.entries.find((entry) => entry.id === '06_seed_data')?.status).toBe('optional');
  });

  it('flags checksum changes and unknown ledger entries and stops migration', () => {
    const source = sources[0];
    const changed = buildMigrationStatuses(
      sources,
      [{
        migration_id: source.id,
        filename: source.filename,
        checksum: '0'.repeat(64),
        status: 'applied',
      }],
      { ledgerExists: true, untrackedSchema: false },
    );
    expect(changed.entries[0].status).toBe('checksum-mismatch');
    expect(() => assertLedgerIsConsistent(changed)).toThrow(/checksum or filename mismatch/);

    const unexpected = buildMigrationStatuses(
      sources,
      [{
        migration_id: 'unknown_old_migration',
        filename: 'unknown.sql',
        checksum: 'f'.repeat(64),
        status: 'applied',
      }],
      { ledgerExists: true, untrackedSchema: false },
    );
    expect(() => assertLedgerIsConsistent(unexpected)).toThrow(/unknown entries/);
  });

  it('reports an existing schema without a ledger as unknown rather than pending', () => {
    const result = buildMigrationStatuses(sources, [], {
      ledgerExists: false,
      untrackedSchema: true,
    });
    expect(result.entries.every((entry) => entry.status === 'unknown')).toBe(true);
  });

  it('requires explicit retry for rolled-back migration failures', () => {
    const source: MigrationSource = sources[0];
    const result = buildMigrationStatuses(
      sources,
      [{
        migration_id: source.id,
        filename: source.filename,
        checksum: source.checksum,
        status: 'failed',
      }],
      { ledgerExists: true, untrackedSchema: false },
    );
    expect(() => assertLedgerIsConsistent(result)).toThrow(/--retry-failed/);
    expect(() => assertLedgerIsConsistent(result, true)).not.toThrow();
  });
});
