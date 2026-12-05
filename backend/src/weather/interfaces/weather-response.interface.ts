export interface CurrentWeatherResponse {
  locationId: string;
  parcelId: string;
  district: string;
  state: string;
  country: string;
  latitude: number;
  longitude: number;
  timestamp: Date;
  temperature: number;
  feelsLike: number;
  humidity: number;
  rainfall: number;
  windSpeed: number;
  pressure: number;
  weatherCondition: string;
  weatherDescription: string;
  weatherIcon: string;
  visibility: number;
  timezoneOffsetSeconds?: number;
  source: 'cache' | 'openweather';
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
  temperature: number;
  feelsLike: number;
  humidity: number;
  rainProbability: number;
  rainfall: number;
  windSpeed: number;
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
  fetchedAt?: Date;
}

export interface WeatherHistoryResponse {
  locationId: string;
  parcelId: string;
  startDate: Date;
  endDate: Date;
  historySourceType: 'application_collected_observations';
  historicalLimitation: string;
  history: Array<{
    timestamp: Date;
    temperature: number;
    humidity: number;
    rainfall: number;
    windSpeed: number;
    pressure: number;
    weatherCondition: string;
    weatherType?: string;
    fetchedAt?: Date;
  }>;
}
