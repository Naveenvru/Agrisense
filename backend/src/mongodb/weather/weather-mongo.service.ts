import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { WeatherHistory, WeatherHistoryDocument } from './weather-history.schema';
import { WeatherForecast, WeatherForecastDocument } from './weather-forecast.schema';
import { IWeatherHistory, IWeatherForecast } from '../interfaces/weather.interface';

@Injectable()
export class WeatherMongoService {
  private readonly logger = new Logger(WeatherMongoService.name);

  constructor(
    @InjectModel(WeatherHistory.name)
    private readonly weatherHistoryModel: Model<WeatherHistoryDocument>,
    @InjectModel(WeatherForecast.name)
    private readonly weatherForecastModel: Model<WeatherForecastDocument>,
  ) {}

  async saveWeather(weatherData: IWeatherHistory): Promise<WeatherHistory> {
    return this.weatherHistoryModel.findOneAndUpdate(
      {
        locationId: weatherData.locationId,
        weatherType: (weatherData as any).weatherType ?? 'current',
        timestamp: weatherData.timestamp,
      },
      { $set: weatherData },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    ).exec();
  }

  async getLatestWeather(locationId: string): Promise<WeatherHistory | null> {
    return this.weatherHistoryModel
      .findOne({
        locationId,
        source: 'openweather',
        $or: [{ weatherType: 'current' }, { weatherType: { $exists: false } }],
      })
      .sort({ timestamp: -1 })
      .exec();
  }

  async getWeatherHistory(locationId: string, startDate: Date, endDate: Date): Promise<WeatherHistory[]> {
    return this.weatherHistoryModel
      .find({
        locationId,
        source: 'openweather',
        timestamp: { $gte: startDate, $lte: endDate },
      })
      .sort({ timestamp: 1 })
      .exec();
  }

  async deleteOldWeather(olderThanDate: Date): Promise<any> {
    return this.weatherHistoryModel.deleteMany({
      timestamp: { $lt: olderThanDate },
    }).exec();
  }

  async saveForecast(forecastData: IWeatherForecast): Promise<WeatherForecast> {
    return this.weatherForecastModel.findOneAndUpdate(
      {
        locationId: forecastData.locationId,
        source: forecastData.source || 'openweather',
        forecastDate: forecastData.forecastDate,
      },
      {
        $set: {
          ...forecastData,
          fetchedAt: forecastData.fetchedAt ?? new Date(),
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    ).exec();
  }

  async saveForecastBatch(forecasts: IWeatherForecast[]): Promise<void> {
    if (!forecasts.length) return;
    await this.weatherForecastModel.bulkWrite(
      forecasts.map((forecastData) => ({
        updateOne: {
          filter: {
            locationId: forecastData.locationId,
            source: forecastData.source || 'openweather',
            forecastDate: forecastData.forecastDate,
          },
          update: {
            $set: {
              ...forecastData,
              fetchedAt: forecastData.fetchedAt ?? new Date(),
            },
          },
          upsert: true,
        },
      })),
    );
  }

  async getForecast(locationId: string, startDate: Date): Promise<WeatherForecast[]> {
    return this.weatherForecastModel
      .find({
        locationId,
        source: 'openweather',
        forecastDate: { $gte: startDate },
      })
      .sort({ forecastDate: 1, fetchedAt: -1, updatedAt: -1 })
      .exec();
  }
}
