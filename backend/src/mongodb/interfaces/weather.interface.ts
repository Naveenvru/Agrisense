export interface IWeatherHistory {
  locationId: string;
  district: string;
  state: string;
  country: string;
  latitude: number;
  longitude: number;
  timestamp: Date;
  temperature: number;
  tempMin?: number;
  tempMax?: number;
  feelsLike?: number;
  humidity: number;
  rainfall: number;
  windSpeed: number;
  windDirectionDeg?: number;
  pressure: number;
  weatherCondition: string;
  weatherDescription?: string;
  weatherIcon?: string;
  visibility?: number;
  timezoneOffsetSeconds?: number;
  source: string;
  sourceUrl?: string;
  fetchedAt?: Date;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface IWeatherForecast {
  locationId: string;
  forecastDate: Date;
  forecastIssuedAt?: Date;
  fetchedAt?: Date;
  timezoneOffsetSeconds?: number;
  temperature: number;
  tempMin?: number;
  tempMax?: number;
  feelsLike?: number;
  humidity: number;
  rainProbability: number;
  rainfall?: number;
  windSpeed: number;
  windDirectionDeg?: number;
  weatherCondition: string;
  weatherDescription?: string;
  weatherIcon?: string;
  source: string;
  sourceUrl?: string;
  createdAt?: Date;
  updatedAt?: Date;
}
