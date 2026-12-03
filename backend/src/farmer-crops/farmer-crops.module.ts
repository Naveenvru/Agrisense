import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MongooseModule } from '@nestjs/mongoose';
import { FarmerCrop } from './farmer-crop.entity';
import { FarmerCropsService } from './farmer-crops.service';
import { FarmerCropsController } from './farmer-crops.controller';
import { LandParcel } from '../land-parcels/land-parcel.entity';
import { Crop } from '../crops/crop.entity';
import { FarmerProfile } from '../farmer-profiles/farmer-profile.entity';
import { CropCondition, CropConditionSchema } from './crop-condition.schema';
import { CalendarEvent } from '../calendar/calendar-event.entity';
import { CropCalendarTemplate } from '../calendar/crop-calendar-template.entity';
import { UserSettings } from '../settings/user-settings.entity';
import { CropCycleOutcome } from '../crop-recommendations/entities/crop-cycle-outcome.entity';
import { WeatherModule } from '../weather/weather.module';
import { CropLifecycleEngine } from '../harvest-intelligence/engines/crop-lifecycle.engine';
import { Fao56IrrigationEngine } from './engines/fao56-irrigation.engine';
import { AdaptiveCalendarEngine } from './engines/adaptive-calendar.engine';
import { CropCycleAgronomyService } from './crop-cycle-agronomy.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([FarmerCrop, CalendarEvent, CropCalendarTemplate, LandParcel, Crop, FarmerProfile, UserSettings, CropCycleOutcome]),
    MongooseModule.forFeature([{ name: CropCondition.name, schema: CropConditionSchema }]),
    WeatherModule,
  ],
  controllers: [FarmerCropsController],
  providers: [
    FarmerCropsService,
    CropLifecycleEngine,
    Fao56IrrigationEngine,
    AdaptiveCalendarEngine,
    CropCycleAgronomyService,
  ],
  exports: [FarmerCropsService],
})
export class FarmerCropsModule {}
