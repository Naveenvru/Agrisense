import { getDatabaseConfiguration } from './database.config';

describe('PostgreSQL configuration', () => {
  it('provides documented local defaults and preserves an explicitly empty password', () => {
    expect(getDatabaseConfiguration({} as NodeJS.ProcessEnv)).toEqual({
      host: 'localhost',
      port: 5432,
      username: 'postgres',
      password: '',
      database: 'agrisense_db',
      connectionTimeoutMillis: 5000,
    });
  });

  it('rejects invalid ports and connection timeouts with actionable variable names', () => {
    expect(() => getDatabaseConfiguration({ DB_PORT: 'not-a-port' } as NodeJS.ProcessEnv)).toThrow(/DB_PORT/);
    expect(() => getDatabaseConfiguration({ DB_CONNECTION_TIMEOUT_MS: '5' } as NodeJS.ProcessEnv)).toThrow(
      /DB_CONNECTION_TIMEOUT_MS/,
    );
  });

  it('does not reveal a supplied password in validation errors', () => {
    expect(() =>
      getDatabaseConfiguration({ DB_PASSWORD: 'do-not-print-this', DB_PORT: 'invalid' } as NodeJS.ProcessEnv),
    ).toThrow(/DB_PORT/);
    expect(() =>
      getDatabaseConfiguration({ DB_PASSWORD: 'do-not-print-this', DB_PORT: 'invalid' } as NodeJS.ProcessEnv),
    ).not.toThrow('do-not-print-this');
  });
});
