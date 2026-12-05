import {
  BadRequestException,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IWeatherHistory, IWeatherForecast } from '../../mongodb/interfaces/weather.interface';
import { IIntegrationProvider } from '../common/provider.interface';
import { ProviderHealthResult } from '../common/integration.types';
import { INTEGRATION_CONSTANTS } from '../common/integration.constants';
import { BaseHttpClient } from '../common/base-http.client';
import { ProviderHttpError } from '../common/provider-http.error';
import { WeatherMapper } from './weather.mapper';
import { OWCurrentWeatherResponse, OWForecastResponse } from './weather.types';

const DEFAULT_OPENWEATHER_BASE_URL = 'https://api.openweathermap.org/data/2.5';
const PLACEHOLDER_API_KEYS = new Set([
  'your_api_key_here',
  'your_openweather_api_key_here',
  'openweather_api_key',
  'changeme',
]);

@Injectable()
export class OpenWeatherClient implements IIntegrationProvider {
  private readonly logger = new Logger(OpenWeatherClient.name);
  private readonly apiKey: string;
  private readonly apiKeySource: string;
  private readonly baseUrl: string;
  private readonly baseUrlSource: string;

  constructor(
    @Optional() private readonly configService: ConfigService,
    private readonly httpClient: BaseHttpClient,
    private readonly mapper: WeatherMapper,
  ) {
    const resolvedKey = this.resolveConfig('OPENWEATHER_API_KEY');
    this.apiKey = resolvedKey.value;
    this.apiKeySource = resolvedKey.source;

    const resolvedUrl = this.resolveConfig('OPENWEATHER_BASE_URL');
    const candidateBase = (resolvedUrl.value || DEFAULT_OPENWEATHER_BASE_URL).replace(/\/+$/, '');
    this.baseUrl = this.validateBaseUrl(candidateBase);
    this.baseUrlSource = resolvedUrl.value ? resolvedUrl.source : 'default';

    this.logger.log(
      `OpenWeather configuration initialized | apiKeySource=${this.apiKeySource} baseUrl=${this.baseUrl} (${this.baseUrlSource})`,
    );
  }

  async fetch<T = unknown>(params: Record<string, unknown>): Promise<T> {
    const endpoint = params['endpoint'] as string;
    const latitude = params['latitude'] as number;
    const longitude = params['longitude'] as number;

    if (endpoint === 'current') {
      return this.fetchCurrentWeather(latitude, longitude) as Promise<T>;
    }
    if (endpoint === 'forecast') {
      return this.fetchForecast(latitude, longitude) as Promise<T>;
    }

    throw new BadRequestException(`OpenWeatherClient.fetch: unknown endpoint "${endpoint}"`);
  }

  async authenticate(): Promise<void> {
    this.logger.debug('OpenWeather uses API key authentication — no token refresh required.');
  }

  async health(): Promise<ProviderHealthResult> {
    const start = Date.now();
    try {
      this.requireApiKey();
      const url = `${this.baseUrl}/weather`;
      await this.httpClient.get<OWCurrentWeatherResponse>(url, {
        params: { lat: 51.5074, lon: -0.1278, appid: this.apiKey, units: 'metric' },
        timeoutMs: 5_000,
        provider: INTEGRATION_CONSTANTS.PROVIDERS.OPENWEATHER,
        operation: 'health_check',
      });

      return {
        provider: INTEGRATION_CONSTANTS.PROVIDERS.OPENWEATHER,
        healthy: true,
        latencyMs: Date.now() - start,
        checkedAt: new Date(),
      };
    } catch (error: any) {
      return {
        provider: INTEGRATION_CONSTANTS.PROVIDERS.OPENWEATHER,
        healthy: false,
        latencyMs: Date.now() - start,
        message: error?.message,
        checkedAt: new Date(),
      };
    }
  }

  async fetchCurrentWeather(
    latitude: number,
    longitude: number,
  ): Promise<IWeatherHistory> {
    this.validateCoordinates(latitude, longitude);
    this.requireApiKey();
    this.logger.log(`Fetching current weather | lat=${latitude} lon=${longitude}`);

    const url = `${this.baseUrl}/weather`;
    try {
      const response = await this.httpClient.get<OWCurrentWeatherResponse>(url, {
        params: { lat: latitude, lon: longitude, appid: this.apiKey, units: 'metric' },
        provider: INTEGRATION_CONSTANTS.PROVIDERS.OPENWEATHER,
        operation: 'current_weather',
      });

      return this.mapper.mapCurrentWeather(response.data, latitude, longitude, url, new Date());
    } catch (error: unknown) {
      throw this.classifyProviderError(error, 'current_weather');
    }
  }

  async fetchForecast(
    latitude: number,
    longitude: number,
  ): Promise<IWeatherForecast[]> {
    this.validateCoordinates(latitude, longitude);
    this.requireApiKey();
    this.logger.log(`Fetching forecast | lat=${latitude} lon=${longitude}`);

    const url = `${this.baseUrl}/forecast`;
    try {
      const response = await this.httpClient.get<OWForecastResponse>(url, {
        params: { lat: latitude, lon: longitude, appid: this.apiKey, units: 'metric' },
        provider: INTEGRATION_CONSTANTS.PROVIDERS.OPENWEATHER,
        operation: 'forecast',
      });

      return this.mapper.mapForecast(response.data, latitude, longitude, url, new Date());
    } catch (error: unknown) {
      throw this.classifyProviderError(error, 'forecast');
    }
  }

  private validateCoordinates(latitude: number, longitude: number): void {
    if (
      typeof latitude !== 'number' ||
      typeof longitude !== 'number' ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180
    ) {
      throw new BadRequestException(
        `Invalid geographic coordinates for OpenWeather query (lat=${latitude}, lon=${longitude}).`,
      );
    }
  }

  private requireApiKey(): void {
    if (!this.apiKey || PLACEHOLDER_API_KEYS.has(this.apiKey.toLowerCase())) {
      throw new ServiceUnavailableException('OpenWeather API key is not configured.');
    }
  }

  private classifyProviderError(error: unknown, operation: string): Error {
    if (!(error instanceof ProviderHttpError)) {
      return error instanceof Error
        ? error
        : new ServiceUnavailableException(`OpenWeather ${operation} request failed.`);
    }

    const detail = error.providerMessage ? ` (${error.providerMessage})` : '';
    if (error.statusCode === 401) {
      return new ProviderHttpError({
        provider: error.provider,
        operation,
        failureCategory: 'auth_error',
        statusCode: 401,
        durationMs: error.durationMs,
        retryable: false,
        providerMessage: error.providerMessage,
        message: `OpenWeather authentication failed (HTTP 401): key missing, invalid, or not activated yet${detail}`,
      });
    }
    if (error.statusCode === 403) {
      return new ProviderHttpError({
        provider: error.provider,
        operation,
        failureCategory: 'auth_error',
        statusCode: 403,
        durationMs: error.durationMs,
        retryable: false,
        providerMessage: error.providerMessage,
        message: `OpenWeather endpoint access rejected (HTTP 403): subscription plan does not authorize this endpoint${detail}`,
      });
    }
    return error;
  }

  private validateBaseUrl(url: string): string {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new Error('Invalid protocol');
      }
      return url;
    } catch {
      throw new ServiceUnavailableException(
        `OPENWEATHER_BASE_URL is invalid: "${url}".`,
      );
    }
  }

  private resolveConfig(key: string): { value: string; source: string } {
    const fromConfig = this.configService?.get<string>(key)?.trim();
    if (fromConfig) return { value: fromConfig, source: 'ConfigService' };
    const fromEnv = process.env[key]?.trim();
    if (fromEnv) return { value: fromEnv, source: 'process.env' };
    return { value: '', source: 'unset' };
  }
}
