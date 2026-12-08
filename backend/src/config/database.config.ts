import { registerAs } from '@nestjs/config';

export interface DatabaseConfiguration {
  host: string;
  port: number;
  username: string;
  password: string;
  database: string;
  connectionTimeoutMillis: number;
}

export function getDatabaseConfiguration(env: NodeJS.ProcessEnv = process.env): DatabaseConfiguration {
  const host = (env.DB_HOST || 'localhost').trim();
  const username = (env.DB_USER || 'postgres').trim();
  const database = (env.DB_NAME || 'agrisense_db').trim();
  const port = Number(env.DB_PORT || 5432);
  const connectionTimeoutMillis = Number(env.DB_CONNECTION_TIMEOUT_MS || 5000);

  if (!host) throw new Error('DB_HOST must be a non-empty PostgreSQL hostname.');
  if (!username) throw new Error('DB_USER must be a non-empty PostgreSQL role name.');
  if (!database) throw new Error('DB_NAME must be a non-empty PostgreSQL database name.');
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('DB_PORT must be an integer between 1 and 65535.');
  }
  if (!Number.isInteger(connectionTimeoutMillis) || connectionTimeoutMillis < 100 || connectionTimeoutMillis > 120000) {
    throw new Error('DB_CONNECTION_TIMEOUT_MS must be an integer between 100 and 120000.');
  }

  return {
    host,
    port,
    username,
    password: env.DB_PASSWORD ?? '',
    database,
    connectionTimeoutMillis,
  };
}

export default registerAs('database', () => getDatabaseConfiguration());
