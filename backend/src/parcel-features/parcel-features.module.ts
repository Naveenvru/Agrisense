import { Module } from '@nestjs/common';
import { LandParcelsModule } from '../land-parcels/land-parcels.module';
import { SoilIntelligenceModule } from '../soil-intelligence/soil-intelligence.module';
import { WeatherModule } from '../weather/weather.module';
import { ParcelFeaturesController } from './parcel-features.controller';
import { ParcelFeaturesService } from './parcel-features.service';

@Module({
  imports: [LandParcelsModule, SoilIntelligenceModule, WeatherModule],
  controllers: [ParcelFeaturesController],
  providers: [ParcelFeaturesService],
  exports: [ParcelFeaturesService],
})
export class ParcelFeaturesModule {}
