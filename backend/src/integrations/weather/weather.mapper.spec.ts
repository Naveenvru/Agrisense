import { WeatherMapper } from './weather.mapper';
import { OWCurrentWeatherResponse, OWForecastResponse } from './weather.types';

describe('WeatherMapper', () => {
  const mapper = new WeatherMapper();

  it('maps current OpenWeather observations with source details', () => {
    const raw: OWCurrentWeatherResponse = {
      coord: { lon: 77, lat: 12 },
      weather: [{ id: 500, main: 'Rain', description: 'light rain', icon: '10d' }],
      main: {
        temp: 24,
        feels_like: 25,
        temp_min: 23,
        temp_max: 26,
        pressure: 1008,
        humidity: 72,
      },
      visibility: 9000,
      wind: { speed: 2.5, deg: 180 },
      rain: { '1h': 1.2 },
      clouds: { all: 70 },
      dt: 1_700_000_000,
      sys: { country: 'IN', sunrise: 0, sunset: 0 },
      name: 'Bengaluru',
    };

    expect(mapper.mapCurrentWeather(raw, 12, 77)).toMatchObject({
      temperature: 24,
      feelsLike: 25,
      rainfall: 1.2,
      weatherCondition: 'Rain',
      weatherDescription: 'light rain',
      weatherIcon: '10d',
      visibility: 9000,
      source: 'openweather',
    });
  });

  it('maps forecast precipitation amount and descriptive fields', () => {
    const raw: OWForecastResponse = {
      list: [{
        dt: 1_700_000_000,
        main: {
          temp: 22,
          feels_like: 23,
          temp_min: 20,
          temp_max: 24,
          pressure: 1009,
          humidity: 80,
        },
        weather: [{ id: 501, main: 'Rain', description: 'moderate rain', icon: '10n' }],
        wind: { speed: 3, deg: 200 },
        rain: { '3h': 4.5 },
        clouds: { all: 90 },
        pop: 0.8,
        dt_txt: '2023-11-14 22:13:20',
      }],
      city: { name: 'Bengaluru', country: 'IN', coord: { lat: 12, lon: 77 } },
    };

    expect(mapper.mapForecast(raw, 12, 77)[0]).toMatchObject({
      temperature: 22,
      feelsLike: 23,
      rainProbability: 80,
      rainfall: 4.5,
      weatherDescription: 'moderate rain',
      weatherIcon: '10n',
      source: 'openweather',
    });
  });
});
