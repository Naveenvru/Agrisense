import { Logger } from '@nestjs/common';
import { registerAs } from '@nestjs/config';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { validateTwilioEnvironment } from './notifications.config';

const logger = new Logger('IntegrationsConfig');

const PLACEHOLDER_VALUES = new Set([
  'your_api_key_here',
  'your_openweather_api_key_here',
  'your_data_gov_in_api_key_here',
  'your_gemini_api_key_here',
  'your_secret_key',
  'your_jwt_secret_here',
  'replace_with_shared_random_service_token',
]);

export function resolveBackendEnvPaths(): string[] {
  const candidates = [
    path.resolve(__dirname, '../../.env'),
    path.resolve(__dirname, '../../../backend/.env'),
    path.resolve(process.cwd(), 'backend/.env'),
    path.resolve(process.cwd(), '.env'),
  ];
  return [...new Set(candidates)].filter((candidate) => fs.existsSync(candidate));
}

function assertValidHttpUrl(name: string, value: string): string {
  const trimmed = value.trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('Must be HTTP or HTTPS');
    }
    return trimmed.replace(/\/+$/, '');
  } catch {
    throw new Error(`${name} must be a valid HTTP(S) URL; received "${trimmed}".`);
  }
}

function isConfiguredSecret(value?: string): boolean {
  const trimmed = (value ?? '').trim();
  return Boolean(trimmed) && !PLACEHOLDER_VALUES.has(trimmed.toLowerCase());
}

export function validateIntegrationEnvironment(env: NodeJS.ProcessEnv = process.env) {
  const openWeatherBaseUrl = assertValidHttpUrl(
    'OPENWEATHER_BASE_URL',
    env.OPENWEATHER_BASE_URL || 'https://api.openweathermap.org/data/2.5',
  );
  const dataGovBaseUrl = assertValidHttpUrl(
    'DATA_GOV_IN_BASE_URL',
    env.DATA_GOV_IN_BASE_URL || 'https://api.data.gov.in/resource',
  );
  const mandiApiBaseUrl = assertValidHttpUrl(
    'MANDI_API_BASE_URL',
    env.MANDI_API_BASE_URL || 'https://mandi-api.onrender.com/v1',
  );
  const soilGridsBaseUrl = assertValidHttpUrl(
    'SOILGRIDS_BASE_URL',
    env.SOILGRIDS_BASE_URL || 'https://rest.isric.org/soilgrids/v2.0',
  );

  const marketSource = (env.MARKET_DATA_SOURCE || '').trim();
  if (marketSource && !['data-gov-in', 'mandi-api', 'mock'].includes(marketSource)) {
    throw new Error(
      `MARKET_DATA_SOURCE="${marketSource}" is invalid. Allowed values: data-gov-in | mandi-api | mock`,
    );
  }

  const openWeatherConfigured = isConfiguredSecret(env.OPENWEATHER_API_KEY);
  const dataGovConfigured = isConfiguredSecret(env.DATA_GOV_IN_API_KEY);

  const twilioValidated = validateTwilioEnvironment(env, { logSummary: false });

  logger.log(
    `External API config validated | marketSource=${marketSource || 'unconfigured (optional)'} openweatherKey=${openWeatherConfigured ? 'configured' : 'missing/placeholder'} dataGovKey=${dataGovConfigured ? 'configured' : 'missing/placeholder'} twilioEnabled=${twilioValidated.enabled}`,
  );

  if (marketSource === 'data-gov-in' && !dataGovConfigured) {
    logger.warn(
      'MARKET_DATA_SOURCE=data-gov-in is selected, but DATA_GOV_IN_API_KEY is missing or a placeholder; market collection will fail closed until set.',
    );
  }

  return {
    http: {
      timeoutMs: Number(env.HTTP_TIMEOUT_MS) || 10_000,
      maxRetries: Number(env.HTTP_MAX_RETRIES) || 3,
      retryDelayMs: Number(env.HTTP_RETRY_DELAY_MS) || 1_000,
      maxRetryDelayMs: Number(env.HTTP_MAX_RETRY_DELAY_MS) || 15_000,
    },
    openWeather: {
      apiKey: (env.OPENWEATHER_API_KEY ?? '').trim(),
      baseUrl: openWeatherBaseUrl,
      currentCacheTtlMinutes: Number(env.WEATHER_CURRENT_CACHE_TTL_MINUTES) || 30,
      forecastCacheTtlHours: Number(env.WEATHER_FORECAST_CACHE_TTL_HOURS) || 3,
      configured: openWeatherConfigured,
    },
    agmarknet: {
      apiKey: (env.DATA_GOV_IN_API_KEY ?? '').trim(),
      baseUrl: dataGovBaseUrl,
      resourceId: (env.DATA_GOV_IN_AGMARKNET_RESOURCE_ID || '9ef84268-d588-465a-a308-a864a43d0070').trim(),
      configured: dataGovConfigured,
    },
    market: {
      source: marketSource,
      mandiApiBaseUrl,
    },
    soilGrids: {
      baseUrl: soilGridsBaseUrl,
      minIntervalMs: Number(env.SOILGRIDS_MIN_INTERVAL_MS) || 12_000,
    },
  };
}

export default registerAs('integrations', () => validateIntegrationEnvironment());
