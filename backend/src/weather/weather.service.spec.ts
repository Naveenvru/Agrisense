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

  describe('forecast caching & history transparency', () => {
    const setupParcelService = (mongoOverrides: Record<string, any>, apiOverrides: Record<string, any> = {}) => {
      const dataSource: any = {
        query: jest.fn()
          .mockResolvedValueOnce([{ id: 'fp-1' }])
          .mockResolvedValueOnce([{ id: '1', farmerProfileId: 'fp-1', latitude: '12.9700', longitude: '77.5900' }]),
      };
      return new WeatherService(
        dataSource,
        mongoOverrides as any,
        apiOverrides as any,
        new AcquisitionLockService(),
      );
    };

    it('uses idempotent batch upsert and refreshes when any slot in cached batch is expired', async () => {
      const future = new Date(Date.now() + 6 * 60 * 60 * 1000);
      const staleFetched = new Date(Date.now() - 4 * 60 * 60 * 1000);
      const freshFetched = new Date();

      const freshFromApi = [
        {
          locationId: '12.9700_77.5900',
          forecastDate: future,
          temperature: 29,
          humidity: 55,
          rainProbability: 40,
          rainfall: 2.5,
          windSpeed: 3.1,
          weatherCondition: 'Rain',
          source: 'openweather',
        },
      ];

      const mongo: any = {
        getForecast: jest.fn().mockResolvedValue([
          { ...freshFromApi[0], fetchedAt: freshFetched, createdAt: freshFetched },
          { ...freshFromApi[0], forecastDate: new Date(future.getTime() + 10800000), fetchedAt: staleFetched, createdAt: staleFetched },
        ]),
        saveForecastBatch: jest.fn().mockResolvedValue(undefined),
      };
      const api: any = { fetchForecast: jest.fn().mockResolvedValue(freshFromApi) };

      const service = setupParcelService(mongo, api);
      const res = await service.getForecast('1', 'user-1');

      expect(api.fetchForecast).toHaveBeenCalledTimes(1);
      expect(mongo.saveForecastBatch).toHaveBeenCalledTimes(1);
      expect(res.source).toBe('openweather');
      expect(res.forecasts).toHaveLength(1);
    });

    it('deduplicates repeated cached forecast slots so rainfall is never double-counted', async () => {
      const future = new Date(Date.now() + 6 * 60 * 60 * 1000);
      const recent = new Date(Date.now() - 15 * 60 * 1000);
      const mongo: any = {
        getForecast: jest.fn().mockResolvedValue([
          { locationId: '12.9700_77.5900', forecastDate: future, temperature: 25, humidity: 60, rainProbability: 80, rainfall: 5, windSpeed: 2, weatherCondition: 'Rain', source: 'openweather', fetchedAt: recent },
          { locationId: '12.9700_77.5900', forecastDate: future, temperature: 26, humidity: 60, rainProbability: 80, rainfall: 5, windSpeed: 2, weatherCondition: 'Rain', source: 'openweather', fetchedAt: new Date(recent.getTime() + 1000) },
        ]),
      };
      const service = setupParcelService(mongo, { fetchForecast: jest.fn() });
      const res = await service.getForecast('1', 'user-1');

      expect(res.source).toBe('cache');
      expect(res.forecasts).toHaveLength(1);
      expect(res.forecasts[0].temperature).toBe(26);
    });

    it('marks weather history explicitly as application-collected observations rather than official climatology', async () => {
      const mongo: any = {
        getWeatherHistory: jest.fn().mockResolvedValue([]),
      };
      const service = setupParcelService(mongo);
      const history = await service.getWeatherHistory('1', 'user-1');

      expect(history.historySourceType).toBe('application_collected_observations');
      expect(history.historicalLimitation).toContain('collected and stored by AgriSense');
      expect(history.history).toEqual([]);
    });
  });
});
