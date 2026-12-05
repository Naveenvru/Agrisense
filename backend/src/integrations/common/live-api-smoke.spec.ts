import { RetryService } from './retry.service';
import { BaseHttpClient } from './base-http.client';
import { CacheService } from './cache.service';
import { OpenWeatherClient } from '../weather/openweather.client';
import { WeatherMapper } from '../weather/weather.mapper';
import { DataGovAgmarknetDataSource } from '../../collectors/market/data-gov-agmarknet.data-source';
import { MandiApiDataSource } from '../../collectors/market/mandi-api.data-source';
import { SoilGridsClient } from '../../soil-intelligence/soilgrids.client';
import { resolveBackendEnvPaths } from '../../config/integrations.config';
import * as dotenv from 'dotenv';

for (const envPath of resolveBackendEnvPaths()) {
  dotenv.config({ path: envPath });
}

const LIVE_ENABLED = process.env.AGRISENSE_RUN_LIVE_API_SMOKE === 'true';

export interface LiveSmokeOutcome {
  timestamp: string;
  provider: string;
  endpointCategory: string;
  status: 'passed' | 'skipped' | 'failed';
  httpStatus?: number;
  durationMs: number;
  sanitizedResult: string;
}

const describeLive = LIVE_ENABLED ? describe : describe.skip;

describeLive('Opt-in Live External API Smoke Tests (AGRISENSE_RUN_LIVE_API_SMOKE=true)', () => {
  const outcomes: LiveSmokeOutcome[] = [];
  const http = new BaseHttpClient(new RetryService());

  afterAll(() => {
    // Emit structured JSON report without credentials
    // eslint-disable-next-line no-console
    console.log('[LIVE_SMOKE_SUMMARY]', JSON.stringify(outcomes, null, 2));
  });

  it('probes OpenWeather current weather if OPENWEATHER_API_KEY is configured', async () => {
    const started = Date.now();
    const key = (process.env.OPENWEATHER_API_KEY || '').trim();
    if (!key || key === 'your_api_key_here') {
      outcomes.push({
        timestamp: new Date().toISOString(),
        provider: 'openweather',
        endpointCategory: 'current_weather',
        status: 'skipped',
        durationMs: Date.now() - started,
        sanitizedResult: 'OPENWEATHER_API_KEY missing or placeholder',
      });
      return;
    }

    const client = new OpenWeatherClient(undefined as any, http, new WeatherMapper());
    try {
      const weather = await client.fetchCurrentWeather(12.9716, 77.5946);
      outcomes.push({
        timestamp: new Date().toISOString(),
        provider: 'openweather',
        endpointCategory: 'current_weather',
        status: 'passed',
        httpStatus: 200,
        durationMs: Date.now() - started,
        sanitizedResult: `temp=${weather.temperature}C district=${weather.district}`,
      });
    } catch (err: any) {
      outcomes.push({
        timestamp: new Date().toISOString(),
        provider: 'openweather',
        endpointCategory: 'current_weather',
        status: 'failed',
        httpStatus: err?.statusCode,
        durationMs: Date.now() - started,
        sanitizedResult: err?.message || 'failed',
      });
    }
  }, 30_000);

  it('probes data.gov.in AGMARKNET minimal contract + filter diagnostics if DATA_GOV_IN_API_KEY is configured', async () => {
    const started = Date.now();
    const key = (process.env.DATA_GOV_IN_API_KEY || '').trim();
    if (!key || key === 'your_data_gov_in_api_key_here') {
      outcomes.push({
        timestamp: new Date().toISOString(),
        provider: 'data_gov_in_agmarknet',
        endpointCategory: 'market_prices',
        status: 'skipped',
        durationMs: Date.now() - started,
        sanitizedResult: 'DATA_GOV_IN_API_KEY missing or placeholder',
      });
      return;
    }

    const ds = new DataGovAgmarknetDataSource(http, new CacheService());
    try {
      const report = await ds.diagnoseRequest({ state: 'Karnataka', commodity: 'Tomato' });
      outcomes.push({
        timestamp: new Date().toISOString(),
        provider: 'data_gov_in_agmarknet',
        endpointCategory: 'market_prices',
        status: report.baselineOk ? 'passed' : 'failed',
        httpStatus: report.steps[0]?.statusCode,
        durationMs: Date.now() - started,
        sanitizedResult: `baselineOk=${report.baselineOk} failingFilters=${report.failingFilters.join(',') || 'none'}`,
      });
    } catch (err: any) {
      outcomes.push({
        timestamp: new Date().toISOString(),
        provider: 'data_gov_in_agmarknet',
        endpointCategory: 'market_prices',
        status: 'failed',
        httpStatus: err?.statusCode,
        durationMs: Date.now() - started,
        sanitizedResult: err?.message || 'failed',
      });
    }
  }, 30_000);

  it('probes Mandi API states/prices availability', async () => {
    const started = Date.now();
    const mandi = new MandiApiDataSource(http, new CacheService());
    try {
      const records = await mandi.fetchPrices({ state: 'Karnataka', limit: 3 });
      outcomes.push({
        timestamp: new Date().toISOString(),
        provider: 'mandi_api',
        endpointCategory: 'market_prices',
        status: 'passed',
        httpStatus: 200,
        durationMs: Date.now() - started,
        sanitizedResult: `records=${records.length}`,
      });
    } catch (err: any) {
      outcomes.push({
        timestamp: new Date().toISOString(),
        provider: 'mandi_api',
        endpointCategory: 'market_prices',
        status: 'failed',
        httpStatus: err?.statusCode,
        durationMs: Date.now() - started,
        sanitizedResult: err?.message || 'failed',
      });
    }
  }, 30_000);

  it('probes ISRIC SoilGrids v2.0 availability', async () => {
    const started = Date.now();
    const soil = new SoilGridsClient(http, new CacheService());
    try {
      const profile = await soil.getProfile(12.9716, 77.5946);
      outcomes.push({
        timestamp: new Date().toISOString(),
        provider: 'soilgrids',
        endpointCategory: 'soil_properties',
        status: 'passed',
        httpStatus: 200,
        durationMs: Date.now() - started,
        sanitizedResult: `pH=${profile.pH} clayPercent=${profile.clayPercent}`,
      });
    } catch (err: any) {
      outcomes.push({
        timestamp: new Date().toISOString(),
        provider: 'soilgrids',
        endpointCategory: 'soil_properties',
        status: 'failed',
        httpStatus: err?.statusCode,
        durationMs: Date.now() - started,
        sanitizedResult: err?.message || 'failed',
      });
    }
  }, 30_000);
});
