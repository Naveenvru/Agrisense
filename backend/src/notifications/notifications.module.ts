import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NotificationPreferences } from './notification-preferences.entity';
import { NotificationConsent } from './notification-consent.entity';
import { NotificationJob } from './notification-job.entity';
import { NotificationAttempt } from './notification-attempt.entity';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { DailyDigestSchedulerService } from './daily-digest-scheduler.service';
import { NotificationDispatcherService } from './notification-dispatcher.service';
import { User } from '../users/user.entity';
import { CalendarEvent } from '../calendar/calendar-event.entity';
import { FarmerProfile } from '../farmer-profiles/farmer-profile.entity';

@Module({
  imports: [TypeOrmModule.forFeature([NotificationPreferences, NotificationConsent, NotificationJob, NotificationAttempt, User, CalendarEvent, FarmerProfile])],
  controllers: [NotificationsController], providers: [NotificationsService, DailyDigestSchedulerService, NotificationDispatcherService], exports: [NotificationsService],
})
export class NotificationsModule {}
