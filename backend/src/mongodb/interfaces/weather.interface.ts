export interface IWeatherHistory {
  locationId: string;
  district: string;
  state: string;
  country: string;
  latitude: number;
  longitude: number;
  timestamp: Date;
  temperature: number;
  feelsLike?: number;
  humidity: number;
  rainfall: number;
  windSpeed: number;
  pressure: number;
  weatherCondition: string;
  weatherDescription?: string;
  weatherIcon?: string;
  visibility?: number;
  source: string;
  sourceUrl?: string;
  fetchedAt?: Date;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface IWeatherForecast {
  locationId: string;
  forecastDate: Date;
  temperature: number;
  feelsLike?: number;
  humidity: number;
  rainProbability: number;
  rainfall?: number;
  windSpeed: number;
  weatherCondition: string;
  weatherDescription?: string;
  weatherIcon?: string;
  source: string;
  createdAt?: Date;
  updatedAt?: Date;
}
