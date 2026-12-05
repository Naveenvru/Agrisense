import { resolveBackendEnvPaths, validateIntegrationEnvironment } from './integrations.config';

describe('integrations.config', () => {
  it('validates provider URLs and defaults cleanly', () => {
    const cfg = validateIntegrationEnvironment({
      NODE_ENV: 'test',
      MARKET_DATA_SOURCE: 'mandi-api',
      HTTP_TIMEOUT_MS: '8000',
    } as NodeJS.ProcessEnv);

    expect(cfg.http.timeoutMs).toBe(8000);
    expect(cfg.openWeather.baseUrl).toBe('https://api.openweathermap.org/data/2.5');
    expect(cfg.agmarknet.resourceId).toBe('9ef84268-d588-465a-a308-a864a43d0070');
    expect(cfg.market.mandiApiBaseUrl).toBe('https://mandi-api.onrender.com/v1');
    expect(cfg.soilGrids.baseUrl).toBe('https://rest.isric.org/soilgrids/v2.0');
  });

  it('rejects malformed URLs or invalid MARKET_DATA_SOURCE values', () => {
    expect(() =>
      validateIntegrationEnvironment({
        OPENWEATHER_BASE_URL: 'not-a-url',
      } as NodeJS.ProcessEnv),
    ).toThrow('OPENWEATHER_BASE_URL must be a valid HTTP(S) URL');

    expect(() =>
      validateIntegrationEnvironment({
        MARKET_DATA_SOURCE: 'bogus-source',
      } as NodeJS.ProcessEnv),
    ).toThrow('MARKET_DATA_SOURCE="bogus-source" is invalid');
  });

  it('resolves existing backend env paths independently of cwd', () => {
    const paths = resolveBackendEnvPaths();
    expect(Array.isArray(paths)).toBe(true);
    expect(paths.some((p) => p.endsWith('.env'))).toBe(true);
  });
});
