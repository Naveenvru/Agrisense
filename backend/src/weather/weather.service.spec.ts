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
      { searchLiveData: jest.fn() } as any,
    );

    const [farmerA, farmerB] = await Promise.all([
      service.getRegionalCurrent('region-x'),
      service.getRegionalCurrent('region-x'),
    ]);

    expect(farmerA.temperature).toBe(25);
    expect(farmerB.temperature).toBe(25);
    expect(api.fetchCurrentWeather).toHaveBeenCalledTimes(1);
    expect(mongo.saveWeather).toHaveBeenCalledTimes(1);
  });
});
