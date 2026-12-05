import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { IWeatherHistory } from '../interfaces/weather.interface';

export type WeatherHistoryDocument = WeatherHistory & Document;

@Schema({ timestamps: true, collection: 'weather_history' })
export class WeatherHistory implements IWeatherHistory {
  @Prop({ required: true, index: true })
  locationId: string;

  @Prop({ index: true })
  regionId?: string;

  @Prop()
  geographicResolutionLevel?: string;

  @Prop({ default: 'current' })
  weatherType?: string;

  @Prop()
  dataQuality?: string;

  @Prop()
  fetchedAt?: Date;

  @Prop({ default: '', index: true })
  district: string;

  @Prop({ default: '' })
  state: string;

  @Prop({ required: true })
  country: string;

  @Prop({ required: true })
  latitude: number;

  @Prop({ required: true })
  longitude: number;

  @Prop({ required: true, index: true })
  timestamp: Date;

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
  rainfall: number;

  @Prop({ required: true })
  windSpeed: number;

  @Prop()
  windDirectionDeg?: number;

  @Prop({ required: true })
  pressure: number;

  @Prop({ required: true })
  weatherCondition: string;

  @Prop()
  weatherDescription?: string;

  @Prop()
  weatherIcon?: string;

  @Prop()
  visibility?: number;

  @Prop()
  timezoneOffsetSeconds?: number;

  @Prop({ required: true })
  source: string;

  @Prop()
  sourceUrl?: string;
}

export const WeatherHistorySchema = SchemaFactory.createForClass(WeatherHistory);
