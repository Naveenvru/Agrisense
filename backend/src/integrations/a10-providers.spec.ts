import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { GoogleLoginGuard, verifyAndConsumeOAuthLoginState } from '../auth/guards/google-login.guard';
import { GeminiService } from '../gemini/gemini.service';
import { CacheService } from './common/cache.service';
import { RetryService } from './common/retry.service';
import { BaseHttpClient } from './common/base-http.client';
import { ProviderHttpError } from './common/provider-http.error';
import { SoilGridsClient } from '../soil-intelligence/soilgrids.client';
import { AcquisitionLockService } from './common/acquisition-lock.service';
import { WeatherService } from '../weather/weather.service';

describe('A10-11 External Provider Resilience & Security', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.WEATHER_CURRENT_CACHE_TTL_MINUTES;
    delete process.env.WEATHER_FORECAST_CACHE_TTL_HOURS;
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
  });

  it('WeatherService honors env TTL config and falls back to stale OpenWeather cache on API outage', async () => {
    process.env.WEATHER_CURRENT_CACHE_TTL_MINUTES = '5';
    const staleObs = {
      locationId: '12.9716_77.5946',
      district: 'Bengaluru',
      state: 'Karnataka',
      country: 'IN',
      latitude: 12.9716,
      longitude: 77.5946,
      timestamp: new Date(Date.now() - 20 * 60_000),
      temperature: 27,
      humidity: 60,
      rainfall: 0,
      windSpeed: 3,
      pressure: 1012,
      weatherCondition: 'Clouds',
      source: 'openweather',
    };
    const dataSource: any = {
      query: jest
        .fn()
        .mockResolvedValueOnce([{ id: 'fp-1' }])
        .mockResolvedValueOnce([{ id: 'p-1', farmerProfileId: 'fp-1', latitude: 12.9716, longitude: 77.5946 }]),
    };
    const mongo: any = {
      getLatestWeather: jest.fn().mockResolvedValue(staleObs),
    };
    const api: any = {
      fetchCurrentWeather: jest.fn().mockRejectedValue(new Error('OpenWeather 503')),
    };

    const service = new WeatherService(dataSource, mongo, api, new AcquisitionLockService());
    const result = await service.getCurrentWeather('p-1', 'user-1');

    expect(api.fetchCurrentWeather).toHaveBeenCalledTimes(1);
    expect(result.freshnessStatus).toBe('stale');
    expect(result.source).toBe('cache');
    expect(result.temperature).toBe(27);
  });

  it('SoilGridsClient triggers cooldown immediately on HTTP 429 without wasteful retries', async () => {
    const httpClient: any = {
      get: jest.fn().mockRejectedValue(
        new ProviderHttpError({
          provider: 'soilgrids',
          operation: 'get_profile',
          failureCategory: 'rate_limited',
          statusCode: 429,
          retryable: true,
          retryAfterMs: 30_000,
          message: 'Too Many Requests',
        }),
      ),
    };
    const client = new SoilGridsClient(httpClient, new CacheService(), {
      get: jest.fn((k: string) => (k === 'SOILGRIDS_MIN_INTERVAL_MS' ? '0' : undefined)),
    } as any);

    await expect(client.getProfile(12.97, 77.59)).rejects.toThrow(/Too Many Requests/);
    expect(httpClient.get).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ provider: 'soilgrids' }),
      { maxRetries: 0 },
    );

    // Second call while cooldown is active blocks before hitting HTTP client
    await expect(client.getProfile(13.0, 77.6)).rejects.toThrow(/rate-limit cooldown/);
    expect(httpClient.get).toHaveBeenCalledTimes(1);
  });

  it('GeminiService falls back to distinct fallback model and preserves multi-turn history', async () => {
    const generateContent = jest
      .fn()
      .mockRejectedValueOnce(new Error('503 model overloaded'))
      .mockResolvedValueOnce({ text: 'Use neem oil spray in evening.' });
    const service = new GeminiService(
      {
        get: jest.fn((k: string) => {
          if (k === 'GEMINI_API_KEY') return 'fake-valid-key';
          if (k === 'GEMINI_MODEL') return 'gemini-3.8-flash';
          if (k === 'GEMINI_FALLBACK_MODEL') return 'gemini-3.8-flash'; // identical config must resolve distinct fallback
          return undefined;
        }),
      } as any,
      { findOne: jest.fn().mockResolvedValue(null) } as any,
      { findOne: jest.fn().mockResolvedValue(null) } as any,
      { findAllByUser: jest.fn().mockResolvedValue([]) } as any,
      { findAll: jest.fn().mockResolvedValue([]), findConditionsForCycles: jest.fn().mockResolvedValue([]) } as any,
      { findAll: jest.fn().mockResolvedValue([]) } as any,
    );
    (service as any).aiClient = { models: { generateContent } };

    const res = await service.generateResponse({
      prompt: 'How do I control aphids?',
      history: [{ role: 'user', content: 'My crop is Okra' }],
    });

    expect(generateContent).toHaveBeenCalledTimes(2);
    expect(generateContent.mock.calls[0][0].model).toBe('gemini-3.8-flash');
    expect(generateContent.mock.calls[1][0].model).toBe('gemini-flash-latest');
    expect(Array.isArray(generateContent.mock.calls[0][0].contents)).toBe(true);
    expect(res.model).toBe('gemini-flash-latest');
    expect(res.text).toContain('neem oil');
  });

  it('GoogleLoginGuard fails cleanly when OAuth is unconfigured and enforces single-use CSRF state', () => {
    const unconfiguredConfig: any = {
      get: jest.fn((key: string) => (key === 'auth.googleClientId' ? 'placeholder' : '')),
    };
    const guardUnconf = new GoogleLoginGuard(unconfiguredConfig);
    expect(() =>
      guardUnconf.getAuthenticateOptions({
        switchToHttp: () => ({ getResponse: () => ({}) }),
      } as any),
    ).toThrow(ServiceUnavailableException);

    const configuredConfig: any = {
      get: jest.fn((key: string) => {
        if (key === 'auth.googleClientId') return 'real-client-id';
        if (key === 'auth.googleClientSecret') return 'real-client-secret';
        if (key === 'auth.jwtSecret') return 'jwt-secret-123';
        return undefined;
      }),
    };
    const guard = new GoogleLoginGuard(configuredConfig);
    const cookieMock = jest.fn();
    const { state } = guard.getAuthenticateOptions({
      switchToHttp: () => ({ getResponse: () => ({ cookie: cookieMock }) }),
    } as any);

    expect(state.startsWith('login.')).toBe(true);
    expect(cookieMock).toHaveBeenCalledWith('agrisense_oauth_state', state, expect.any(Object));
    expect(verifyAndConsumeOAuthLoginState(state, configuredConfig)).toBe(true);
    // Replay rejected!
    expect(verifyAndConsumeOAuthLoginState(state, configuredConfig)).toBe(false);
    expect(verifyAndConsumeOAuthLoginState('tampered.abc.def', configuredConfig)).toBe(false);
  });
});
