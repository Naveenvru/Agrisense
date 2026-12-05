import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { IWeatherForecast } from '../interfaces/weather.interface';

export type WeatherForecastDocument = WeatherForecast & Document;

@Schema({ timestamps: true, collection: 'weather_forecast' })
export class WeatherForecast implements IWeatherForecast {
  @Prop({ required: true, index: true })
  locationId: string;

  @Prop({ index: true })
  regionId?: string;

  @Prop()
  forecastIssuedAt?: Date;

  @Prop()
  fetchedAt?: Date;

  @Prop()
  timezoneOffsetSeconds?: number;

  @Prop({ required: true, index: true })
  forecastDate: Date;

  @Prop({ required: true })
  temperature: number;

  @Prop()
  tempMin?: number;

  @Prop()
  tempMax?: number;

  @Prop()
  feelsLike?: number;

  @Prop({ required: true })
  humidity: number;

  @Prop({ required: true })
  rainProbability: number;

  @Prop()
  rainfall?: number;

  @Prop({ required: true })
  windSpeed: number;

  @Prop()
  windDirectionDeg?: number;

  @Prop({ required: true })
  weatherCondition: string;

  @Prop()
  weatherDescription?: string;

  @Prop()
  weatherIcon?: string;

  @Prop({ required: true })
  source: string;

  @Prop()
  sourceUrl?: string;
}

export const WeatherForecastSchema = SchemaFactory.createForClass(WeatherForecast);
WeatherForecastSchema.index({ locationId: 1, source: 1, forecastDate: 1 });
