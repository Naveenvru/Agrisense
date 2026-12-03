import { AcquisitionLockService } from '../integrations/common/acquisition-lock.service';
import { WeatherService } from './weather.service';

describe('WeatherService regional cache', () => {
  it('refreshes stale regional weather once and shares it with concurrent farmers', async () => {
    const stale = {
      locationId: 'region:region-x',
      timestamp: new Date(Date.now() - 60 * 60 * 1000),
      source: 'openweather',
      temperature: 20,
      humidity: 60,
      rainfall: 0,
      windSpeed: 2,
      pressure: 1000,
      weatherCondition: 'Clouds',
    };
    const fresh = { ...stale, timestamp: new Date(), temperature: 25 };
    let saved = false;
    const mongo: any = {
      getLatestWeather: jest.fn(async () => saved ? fresh : stale),
      saveWeather: jest.fn(async () => {
        saved = true;
        return fresh;
      }),
    };
    const api: any = {
      fetchCurrentWeather: jest.fn(async () => fresh),
    };
    const dataSource: any = {
      query: jest.fn(async () => [{
        regionId: 'region-x',
        level: 'district',
        latitude: 12,
        longitude: 77,
        district: 'District X',
        state: 'State X',
        country: 'Country X',
      }]),
    };
    const service = new WeatherService(
      dataSource,
      mongo,
      api,
      new AcquisitionLockService(),
    );

    const [farmerA, farmerB] = await Promise.all([
      service.getRegionalCurrent('region-x'),
      service.getRegionalCurrent('region-x'),
    ]);

    expect(farmerA.temperature).toBe(25);
    expect(farmerB.temperature).toBe(25);
    expect(api.fetchCurrentWeather).toHaveBeenCalledTimes(1);
    expect(mongo.saveWeather).toHaveBeenCalledTimes(1);
    expect(farmerA.source).toBe('openweather');
  });

  it('does not trust fresh legacy Gemini weather cache entries', async () => {
    const legacy = {
      locationId: 'region:region-x',
      timestamp: new Date(),
      source: 'gemini-grounded',
      temperature: 20,
      humidity: 60,
      rainfall: 0,
      windSpeed: 2,
      pressure: 1000,
      weatherCondition: 'Clouds',
    };
    const fresh = { ...legacy, source: 'openweather', temperature: 25 };
    const mongo: any = {
      getLatestWeather: jest.fn()
        .mockResolvedValueOnce(legacy)
        .mockResolvedValueOnce(legacy),
      saveWeather: jest.fn().mockResolvedValue(fresh),
    };
    const api: any = {
      fetchCurrentWeather: jest.fn().mockResolvedValue(fresh),
    };
    const dataSource: any = {
      query: jest.fn().mockResolvedValue([{
        regionId: 'region-x',
        level: 'district',
        latitude: 12,
        longitude: 77,
        district: 'District X',
        state: 'State X',
        country: 'Country X',
      }]),
    };
    const service = new WeatherService(
      dataSource,
      mongo,
      api,
      new AcquisitionLockService(),
    );

    const result = await service.getRegionalCurrent('region-x');

    expect(api.fetchCurrentWeather).toHaveBeenCalledWith(12, 77);
    expect(mongo.saveWeather).toHaveBeenCalledTimes(1);
    expect(result.temperature).toBe(25);
    expect(result.source).toBe('openweather');
  });

  it('does not return a legacy Gemini cache entry when OpenWeather refresh fails', async () => {
    const legacy = {
      locationId: 'region:region-x',
      timestamp: new Date(),
      source: 'gemini-grounded',
      temperature: 20,
      humidity: 60,
      rainfall: 0,
      windSpeed: 2,
      pressure: 1000,
      weatherCondition: 'Clouds',
    };
    const mongo: any = {
      getLatestWeather: jest.fn().mockResolvedValue(legacy),
    };
    const api: any = {
      fetchCurrentWeather: jest.fn().mockRejectedValue(new Error('provider unavailable')),
    };
    const dataSource: any = {
      query: jest.fn().mockResolvedValue([{
        regionId: 'region-x',
        level: 'district',
        latitude: 12,
        longitude: 77,
        district: 'District X',
        state: 'State X',
        country: 'Country X',
      }]),
    };
    const service = new WeatherService(
      dataSource,
      mongo,
      api,
      new AcquisitionLockService(),
    );

    await expect(service.getRegionalCurrent('region-x')).rejects.toThrow('provider unavailable');
  });
});
