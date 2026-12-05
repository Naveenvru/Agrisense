import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { OpenWeatherClient } from './openweather.client';
import { WeatherMapper } from './weather.mapper';
import { ProviderHttpError } from '../common/provider-http.error';

describe('OpenWeatherClient & WeatherMapper', () => {
  it('fails clearly without calling OpenWeather when the API key is missing', async () => {
    const httpClient = { get: jest.fn() };
    const client = new OpenWeatherClient(
      { get: jest.fn().mockReturnValue('') } as any,
      httpClient as any,
      new WeatherMapper(),
    );

    await expect(client.fetchCurrentWeather(12, 77))
      .rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(httpClient.get).not.toHaveBeenCalled();
  });

  it('reports the provider unhealthy without exposing or sending an empty key', async () => {
    const httpClient = { get: jest.fn() };
    const client = new OpenWeatherClient(
      { get: jest.fn().mockReturnValue('') } as any,
      httpClient as any,
      new WeatherMapper(),
    );

    await expect(client.health()).resolves.toMatchObject({
      provider: 'openweather',
      healthy: false,
      message: 'OpenWeather API key is not configured.',
    });
    expect(httpClient.get).not.toHaveBeenCalled();
  });

  it('rejects invalid coordinates before issuing HTTP requests', async () => {
    const httpClient = { get: jest.fn() };
    const client = new OpenWeatherClient(
      { get: jest.fn((k: string) => k === 'OPENWEATHER_API_KEY' ? 'valid-key-123456' : undefined) } as any,
      httpClient as any,
      new WeatherMapper(),
    );

    await expect(client.fetchCurrentWeather(120, 77)).rejects.toBeInstanceOf(BadRequestException);
    await expect(client.fetchForecast(Number.NaN, 77)).rejects.toBeInstanceOf(BadRequestException);
    expect(httpClient.get).not.toHaveBeenCalled();
  });

  it('normalizes valid current weather and preserves timezone and timestamps', async () => {
    const httpClient = {
      get: jest.fn().mockResolvedValue({
        data: {
          dt: 1762000000,
          timezone: 19800,
          name: 'Bengaluru',
          sys: { country: 'IN', sunrise: 1, sunset: 2 },
          main: { temp: 27.5, feels_like: 28.2, humidity: 62, pressure: 1011, temp_min: 25, temp_max: 29 },
          wind: { speed: 3.8, deg: 90 },
          rain: { '1h': 1.2 },
          weather: [{ id: 500, main: 'Rain', description: 'light rain', icon: '10d' }],
          visibility: 9000,
        },
      }),
    };
    const client = new OpenWeatherClient(
      { get: jest.fn((k: string) => k === 'OPENWEATHER_API_KEY' ? 'valid-key-123456' : undefined) } as any,
      httpClient as any,
      new WeatherMapper(),
    );

    const res = await client.fetchCurrentWeather(12.97, 77.59);
    expect(res).toMatchObject({
      district: 'Bengaluru',
      country: 'IN',
      temperature: 27.5,
      humidity: 62,
      pressure: 1011,
      windSpeed: 3.8,
      rainfall: 1.2,
      timezoneOffsetSeconds: 19800,
      source: 'openweather',
    });
    expect(res.timestamp.getTime()).toBe(1762000000 * 1000);
    expect(res.sourceUrl).toBe('https://api.openweathermap.org/data/2.5/weather');
  });

  it('distinguishes HTTP 401 API key errors and validates malformed responses', async () => {
    const err401 = new ProviderHttpError({
      provider: 'openweather',
      operation: 'current_weather',
      failureCategory: 'auth_error',
      statusCode: 401,
      retryable: false,
      providerMessage: 'Invalid API key',
      message: 'openweather returned HTTP 401',
    });
    const client401 = new OpenWeatherClient(
      { get: jest.fn((k: string) => k === 'OPENWEATHER_API_KEY' ? 'valid-key-123456' : undefined) } as any,
      { get: jest.fn().mockRejectedValue(err401) } as any,
      new WeatherMapper(),
    );

    await expect(client401.fetchCurrentWeather(12.97, 77.59)).rejects.toMatchObject({
      statusCode: 401,
      failureCategory: 'auth_error',
    });

    const malformedClient = new OpenWeatherClient(
      { get: jest.fn((k: string) => k === 'OPENWEATHER_API_KEY' ? 'valid-key-123456' : undefined) } as any,
      { get: jest.fn().mockResolvedValue({ data: { invalid: true } }) } as any,
      new WeatherMapper(),
    );
    await expect(malformedClient.fetchCurrentWeather(12.97, 77.59)).rejects.toMatchObject({
      failureCategory: 'invalid_response',
    });
  });
});
