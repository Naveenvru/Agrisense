import type { IstDailyWeatherBucket } from '../../common/utils/ist-time.util';

export interface CurrentWeatherResponse {
  locationId: string;
  parcelId: string;
  district: string;
  state: string;
  country: string;
  latitude: number;
  longitude: number;
  timestamp: Date;
  localDateIst?: string;
  timestampIst?: string;
  temperature: number;
  tempMin?: number;
  tempMax?: number;
  feelsLike: number;
  humidity: number;
  rainfall: number;
  windSpeed: number;
  windDirectionDeg?: number;
  pressure: number;
  weatherCondition: string;
  weatherDescription: string;
  weatherIcon: string;
  visibility: number;
  timezoneOffsetSeconds?: number;
  source: 'cache' | 'openweather';
  dataClassification?: 'current_observation';
  freshnessStatus?: 'fresh' | 'stale';
  sourceUrl?: string;
  cachedAt?: Date;
  fetchedAt?: Date;
}

export interface RegionalWeatherResponse extends Omit<CurrentWeatherResponse, 'parcelId' | 'latitude' | 'longitude'> {
  regionId: string;
  geographicResolutionLevel: string;
  stale: boolean;
}

export interface ForecastItem {
  forecastDate: Date;
  forecastDateIst?: string;
  temperature: number;
  tempMin?: number;
  tempMax?: number;
  feelsLike: number;
  humidity: number;
  rainProbability: number;
  rainfall: number;
  windSpeed: number;
  windDirectionDeg?: number;
  weatherCondition: string;
  weatherDescription: string;
  weatherIcon: string;
}

export interface ForecastResponse {
  locationId: string;
  parcelId: string;
  latitude: number;
  longitude: number;
  forecasts: ForecastItem[];
  source: 'cache' | 'openweather';
  dataClassification?: 'short_term_forecast';
  climatologyDisclaimer?: string;
  freshnessStatus?: 'fresh' | 'stale';
  fetchedAt?: Date;
}

export interface WeatherHistoryResponse {
  locationId: string;
  parcelId: string;
  startDate: Date;
  endDate: Date;
  historySourceType: 'application_collected_observations';
  dataClassification?: 'historical_observations';
  historicalLimitation: string;
  timezone?: 'Asia/Kolkata';
  dailyAggregatesIst?: IstDailyWeatherBucket[];
  history: Array<{
    timestamp: Date;
    localDateIst?: string;
    temperature: number;
    humidity: number;
    rainfall: number;
    windSpeed: number;
    windDirectionDeg?: number;
    pressure: number;
    weatherCondition: string;
    weatherType?: string;
    fetchedAt?: Date;
  }>;
}
