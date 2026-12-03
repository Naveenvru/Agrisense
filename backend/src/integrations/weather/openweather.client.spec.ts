import { ServiceUnavailableException } from '@nestjs/common';
import { OpenWeatherClient } from './openweather.client';

describe('OpenWeatherClient configuration', () => {
  it('fails clearly without calling OpenWeather when the API key is missing', async () => {
    const httpClient = { get: jest.fn() };
    const client = new OpenWeatherClient(
      { get: jest.fn().mockReturnValue('') } as any,
      httpClient as any,
      {} as any,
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
      {} as any,
    );

    await expect(client.health()).resolves.toMatchObject({
      provider: 'openweather',
      healthy: false,
      message: 'OpenWeather API key is not configured.',
    });
    expect(httpClient.get).not.toHaveBeenCalled();
  });
});
