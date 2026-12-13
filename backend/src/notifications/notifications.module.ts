import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NotificationPreferences } from './notification-preferences.entity';
import { NotificationConsent } from './notification-consent.entity';
import { NotificationJob } from './notification-job.entity';
import { NotificationAttempt } from './notification-attempt.entity';
import { NotificationsController } from './notifications.controller';
import { NotificationWebhooksController } from './notification-webhooks.controller';
import { NotificationsService } from './notifications.service';
import { DailyDigestSchedulerService } from './daily-digest-scheduler.service';
import { NotificationDispatcherService } from './notification-dispatcher.service';
import { NotificationEventsService } from './notification-events.service';
import { TwilioNotificationService } from './twilio-notification.service';
import { AuthRateLimitGuard } from '../auth/guards/auth-rate-limit.guard';
import { User } from '../users/user.entity';
import { CalendarEvent } from '../calendar/calendar-event.entity';
import { FarmerProfile } from '../farmer-profiles/farmer-profile.entity';

@Module({
  imports: [TypeOrmModule.forFeature([NotificationPreferences, NotificationConsent, NotificationJob, NotificationAttempt, User, CalendarEvent, FarmerProfile])],
  controllers: [NotificationsController, NotificationWebhooksController],
  providers: [NotificationsService, DailyDigestSchedulerService, NotificationDispatcherService, NotificationEventsService, TwilioNotificationService, AuthRateLimitGuard],
  exports: [NotificationsService, NotificationEventsService, TwilioNotificationService],
})
export class NotificationsModule {}
