import { Injectable } from '@nestjs/common';
import { IWeatherHistory, IWeatherForecast } from '../../mongodb/interfaces/weather.interface';
import { OWCurrentWeatherResponse, OWForecastResponse } from './weather.types';
import { INTEGRATION_CONSTANTS } from '../common/integration.constants';
import { ProviderHttpError } from '../common/provider-http.error';

/**
 * WeatherMapper
 *
 * Pure data mapper converting validated OpenWeather payloads into
 * AgriSense's internal IWeatherHistory and IWeatherForecast structures.
 */
@Injectable()
export class WeatherMapper {
  mapCurrentWeather(
    raw: OWCurrentWeatherResponse,
    latitude: number,
    longitude: number,
    sourceUrl?: string,
    fetchedAt: Date = new Date(),
  ): IWeatherHistory {
    if (
      !raw ||
      typeof raw !== 'object' ||
      typeof raw.dt !== 'number' ||
      !Number.isFinite(raw.dt) ||
      !raw.main ||
      typeof raw.main.temp !== 'number' ||
      !Number.isFinite(raw.main.temp) ||
      typeof raw.main.humidity !== 'number' ||
      typeof raw.main.pressure !== 'number' ||
      !raw.wind ||
      typeof raw.wind.speed !== 'number' ||
      !Array.isArray(raw.weather)
    ) {
      throw new ProviderHttpError({
        provider: INTEGRATION_CONSTANTS.PROVIDERS.OPENWEATHER,
        operation: 'current_weather',
        failureCategory: 'invalid_response',
        retryable: false,
        message: 'OpenWeather current weather response is missing required meteorological fields.',
      });
    }

    return {
      locationId: this.buildLocationId(latitude, longitude),
      district: raw.name || 'Unknown',
      state: '',
      country: raw.sys?.country || 'Unknown',
      latitude,
      longitude,
      timestamp: new Date(raw.dt * 1000),
      fetchedAt,
      timezoneOffsetSeconds:
        typeof raw.timezone === 'number' && Number.isFinite(raw.timezone)
          ? raw.timezone
          : undefined,
      temperature: raw.main.temp,
      tempMin:
        typeof raw.main.temp_min === 'number' && Number.isFinite(raw.main.temp_min)
          ? raw.main.temp_min
          : undefined,
      tempMax:
        typeof raw.main.temp_max === 'number' && Number.isFinite(raw.main.temp_max)
          ? raw.main.temp_max
          : undefined,
      feelsLike:
        typeof raw.main.feels_like === 'number' && Number.isFinite(raw.main.feels_like)
          ? raw.main.feels_like
          : raw.main.temp,
      humidity: raw.main.humidity,
      rainfall: Math.max(0, Number(raw.rain?.['1h'] ?? raw.rain?.['3h'] ?? 0) || 0),
      windSpeed: Math.max(0, raw.wind.speed),
      windDirectionDeg:
        typeof raw.wind.deg === 'number' && Number.isFinite(raw.wind.deg)
          ? raw.wind.deg
          : undefined,
      pressure: raw.main.pressure,
      weatherCondition: raw.weather[0]?.main || 'Unknown',
      weatherDescription: raw.weather[0]?.description || 'Unknown',
      weatherIcon: raw.weather[0]?.icon || '',
      visibility: typeof raw.visibility === 'number' ? raw.visibility : 0,
      source: INTEGRATION_CONSTANTS.PROVIDERS.OPENWEATHER,
      sourceUrl,
    };
  }

  mapForecast(
    raw: OWForecastResponse,
    latitude: number,
    longitude: number,
    sourceUrl?: string,
    fetchedAt: Date = new Date(),
  ): IWeatherForecast[] {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.list)) {
      throw new ProviderHttpError({
        provider: INTEGRATION_CONSTANTS.PROVIDERS.OPENWEATHER,
        operation: 'forecast',
        failureCategory: 'invalid_response',
        retryable: false,
        message: 'OpenWeather forecast response did not contain a valid list array.',
      });
    }

    const locationId = this.buildLocationId(latitude, longitude);
    const timezoneOffsetSeconds =
      typeof raw.city?.timezone === 'number' && Number.isFinite(raw.city.timezone)
        ? raw.city.timezone
        : undefined;

    const validItems: IWeatherForecast[] = [];
    for (const item of raw.list) {
      if (
        !item ||
        typeof item.dt !== 'number' ||
        !Number.isFinite(item.dt) ||
        !item.main ||
        typeof item.main.temp !== 'number' ||
        !Number.isFinite(item.main.temp) ||
        typeof item.main.humidity !== 'number' ||
        !item.wind ||
        typeof item.wind.speed !== 'number' ||
        !Array.isArray(item.weather)
      ) {
        continue;
      }

      validItems.push({
        locationId,
        forecastDate: new Date(item.dt * 1000),
        forecastIssuedAt: fetchedAt,
        fetchedAt,
        timezoneOffsetSeconds,
        temperature: item.main.temp,
        tempMin:
          typeof item.main.temp_min === 'number' && Number.isFinite(item.main.temp_min)
            ? item.main.temp_min
            : undefined,
        tempMax:
          typeof item.main.temp_max === 'number' && Number.isFinite(item.main.temp_max)
            ? item.main.temp_max
            : undefined,
        feelsLike:
          typeof item.main.feels_like === 'number' && Number.isFinite(item.main.feels_like)
            ? item.main.feels_like
            : item.main.temp,
        humidity: item.main.humidity,
        rainProbability: Math.round(Math.min(1, Math.max(0, Number(item.pop ?? 0) || 0)) * 100),
        rainfall: Math.max(0, Number(item.rain?.['3h'] ?? 0) || 0),
        windSpeed: Math.max(0, item.wind.speed),
        windDirectionDeg:
          typeof item.wind.deg === 'number' && Number.isFinite(item.wind.deg)
            ? item.wind.deg
            : undefined,
        weatherCondition: item.weather[0]?.main || 'Unknown',
        weatherDescription: item.weather[0]?.description || 'Unknown',
        weatherIcon: item.weather[0]?.icon || '',
        source: INTEGRATION_CONSTANTS.PROVIDERS.OPENWEATHER,
        sourceUrl,
      });
    }

    if (raw.list.length > 0 && validItems.length === 0) {
      throw new ProviderHttpError({
        provider: INTEGRATION_CONSTANTS.PROVIDERS.OPENWEATHER,
        operation: 'forecast',
        failureCategory: 'invalid_response',
        retryable: false,
        message: 'OpenWeather forecast items were malformed and could not be mapped.',
      });
    }

    return validItems;
  }

  private buildLocationId(latitude: number, longitude: number): string {
    return `${latitude.toFixed(4)}_${longitude.toFixed(4)}`;
  }
}
