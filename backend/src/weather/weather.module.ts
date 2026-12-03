import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LandParcel } from '../land-parcels/land-parcel.entity';
import { FarmerProfile } from '../farmer-profiles/farmer-profile.entity';
import { DistrictClimateNormal } from './district-climate-normal.entity';
import { MongodbModule } from '../mongodb/mongodb.module';
import { IntegrationModule } from '../integrations/common/integration.module';
import { CollectorModule } from '../collectors/common/collector.module';
import { WeatherController } from './weather.controller';
import { WeatherService } from './weather.service';
import { WeatherApiService } from './weather-api.service';
import { ClimateNormalsService } from './climate-normals.service';

@Module({
  imports: [
    // PostgreSQL entities for ownership resolution and district climate normals
    TypeOrmModule.forFeature([LandParcel, FarmerProfile, DistrictClimateNormal]),
    // MongoDB — provides WeatherMongoService
    MongodbModule,
    // Integration Layer — provides BaseHttpClient, RetryService, CacheService,
    //                     IntegrationRegistry, IntegrationHealthService,
    //                     OpenWeatherClient, WeatherMapper
    IntegrationModule,
    // Collector Layer — provides WeatherCollector, CollectorLogger
    CollectorModule,
  ],
  controllers: [WeatherController],
  providers: [
    WeatherApiService,
    WeatherService,
    ClimateNormalsService,
  ],
  exports: [WeatherService, WeatherApiService, ClimateNormalsService],
})
export class WeatherModule {}
