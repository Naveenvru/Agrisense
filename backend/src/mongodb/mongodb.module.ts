import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { WeatherHistory, WeatherHistorySchema } from './weather/weather-history.schema';
import { WeatherForecast, WeatherForecastSchema } from './weather/weather-forecast.schema';
import { WeatherMongoService } from './weather/weather-mongo.service';
import { MongodbService } from './mongodb.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: WeatherHistory.name, schema: WeatherHistorySchema },
      { name: WeatherForecast.name, schema: WeatherForecastSchema },
    ]),
  ],
  providers: [MongodbService, WeatherMongoService],
  exports: [MongodbService, WeatherMongoService, MongooseModule],
})
export class MongodbModule {}
