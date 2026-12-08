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
import { CropEvent, CropEventSchema } from './crop-event.schema';
import { CropEventProcessorService } from './crop-event-processor.service';
import { CalendarCandidateProviderService } from './calendar-candidate-provider.service';
import { OpenAiService } from '../ai/openai.service';
import { CalendarModule } from '../calendar/calendar.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([FarmerCrop, CalendarEvent, CropCalendarTemplate, LandParcel, Crop, FarmerProfile, UserSettings, CropCycleOutcome]),
    MongooseModule.forFeature([
      { name: CropCondition.name, schema: CropConditionSchema },
      { name: CropEvent.name, schema: CropEventSchema },
    ]),
    WeatherModule,
    CalendarModule,
  ],
  controllers: [FarmerCropsController],
  providers: [
    FarmerCropsService,
    CropLifecycleEngine,
    Fao56IrrigationEngine,
    AdaptiveCalendarEngine,
    CropCycleAgronomyService,
    CropEventProcessorService,
    CalendarCandidateProviderService,
    // Locally provide the existing OpenAI client to avoid importing AiModule,
    // which depends on FarmerCropsModule and would create a circular module edge.
    OpenAiService,
  ],
  exports: [FarmerCropsService],
})
export class FarmerCropsModule {}
