import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CalendarEvent } from './calendar-event.entity';
import { CropCalendarTemplate } from './crop-calendar-template.entity';
import { FarmerCrop } from '../farmer-crops/farmer-crop.entity';
import { FarmerProfile } from '../farmer-profiles/farmer-profile.entity';
import { CalendarService } from './calendar.service';
import { CalendarController } from './calendar.controller';
import { CalendarRevision } from './calendar-revision.entity';
import { CalendarUpdateRequest } from './calendar-update-request.entity';
import { CalendarPersistenceService } from './calendar-persistence.service';
import { NotificationJob } from '../notifications/notification-job.entity';
import { NotificationPreferences } from '../notifications/notification-preferences.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      CalendarEvent,
      CropCalendarTemplate,
      FarmerCrop,
      FarmerProfile,
      CalendarRevision,
      CalendarUpdateRequest,
      NotificationJob,
      NotificationPreferences,
    ]),
  ],
  controllers: [CalendarController],
  providers: [CalendarService, CalendarPersistenceService],
  exports: [CalendarService, CalendarPersistenceService],
})
export class CalendarModule {}
