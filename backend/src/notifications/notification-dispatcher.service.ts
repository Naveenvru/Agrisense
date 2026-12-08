import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { User } from '../users/user.entity';
import { CalendarEvent } from '../calendar/calendar-event.entity';
import { FarmerProfile } from '../farmer-profiles/farmer-profile.entity';
import { NotificationJob } from './notification-job.entity';
import { NotificationPreferences } from './notification-preferences.entity';
import { NotificationsService } from './notifications.service';

@Injectable()
export class NotificationDispatcherService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationDispatcherService.name);
  private readonly activeJobs = new Set<string>();
  private timer?: ReturnType<typeof setInterval>;

  constructor(
    @InjectRepository(NotificationJob) private readonly jobs: Repository<NotificationJob>,
    @InjectRepository(NotificationPreferences) private readonly preferences: Repository<NotificationPreferences>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(CalendarEvent) private readonly events: Repository<CalendarEvent>,
    @InjectRepository(FarmerProfile) private readonly profiles: Repository<FarmerProfile>,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    if (process.env.NOTIFICATION_DISPATCHER_ENABLED === 'false') return;
    const pollMs = Math.max(15_000, Number(process.env.NOTIFICATION_DISPATCHER_POLL_MS || 60_000));
    void this.processPendingJobs();
    this.timer = setInterval(() => void this.processPendingJobs(), pollMs);
    this.timer.unref?.();
  }

  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  async processPendingJobs(): Promise<number> {
    const pending = await this.jobs.find({ where: [{ executionStatus: 'pending' }, { executionStatus: 'retry_pending' }], order: { scheduledAt: 'ASC' }, take: 50 });
    let processed = 0;
    for (const job of pending) {
      if (this.activeJobs.has(job.id)) continue;
      this.activeJobs.add(job.id);
      try {
        const claim = await this.jobs.manager.query(
          `UPDATE notification_jobs
           SET execution_status = 'processing', updated_at = NOW()
           WHERE id = $1 AND execution_status IN ('pending', 'retry_pending')
           RETURNING id`,
          [job.id],
        );
        if (!claim.length) continue;
        job.executionStatus = 'processing';
        await this.dispatch(job);
        processed++;
      } catch (error) {
        this.logger.error(`Notification job ${job.id} failed`, error instanceof Error ? error.stack : undefined);
        job.retryCount = (job.retryCount || 0) + 1;
        const maxRetries = Number(process.env.NOTIFICATION_MAX_RETRIES || 3);
        job.executionStatus = job.retryCount >= maxRetries ? 'failed' : 'retry_pending';
        await this.jobs.save(job);
      } finally {
        this.activeJobs.delete(job.id);
      }
    }
    return processed;
  }

  private async dispatch(job: NotificationJob) {
    const prefs = await this.preferences.findOne({ where: { userId: job.userId } });
    const user = await this.users.findOne({ where: { id: job.userId }, select: { id: true, name: true, phoneNumber: true } });
    if (!prefs || !user) {
      job.executionStatus = 'cancelled';
      await this.jobs.save(job);
      return;
    }
    const profile = await this.profiles.findOne({ where: { userId: job.userId } });
    if (!profile) {
      job.executionStatus = 'cancelled';
      await this.jobs.save(job);
      return;
    }
    const isCalendarUpdate = job.notificationType === 'calendar_update';
    const changedIds = isCalendarUpdate && Array.isArray(job.payload?.changedEventIds)
      ? (job.payload.changedEventIds as unknown[]).filter((id): id is string => typeof id === 'string')
      : [];
    const events = await this.events.find({
      where: isCalendarUpdate
        ? changedIds.length
          ? { id: In(changedIds), farmerCrop: { parcel: { farmerProfileId: profile.id } } }
          : { id: In([]) }
        : { farmerCrop: { parcel: { farmerProfileId: profile.id } }, isCancelled: false, isSuperseded: false },
      relations: { farmerCrop: { parcel: true, crop: true } },
      order: { eventDate: 'ASC' },
      take: 50,
    });
    const today = new Date();
    const body = isCalendarUpdate
      ? this.buildCalendarUpdate(user.name, events, prefs.preferredLanguage)
      : this.buildDigest(user.name, events.filter((event) => !event.isCompleted && event.eventDate <= new Date(today.getTime() + 7 * 86400000)), prefs.preferredLanguage);
    if (!body) {
      job.executionStatus = 'cancelled';
      await this.jobs.save(job);
      return;
    }

    const plan = await this.notifications.getDeliveryPlan(job.userId);
    if (!plan.length || !user.phoneNumber) {
      job.executionStatus = 'failed';
      await this.jobs.save(job);
      await this.notifications.recordDeliveryAttempt({ jobId: job.id, channel: 'in_app', status: 'failed', failureReason: 'No consented channel or phone number configured' });
      const recordedJob = await this.jobs.findOne({ where: { id: job.id } });
      if (recordedJob) {
        recordedJob.executionStatus = 'failed';
        await this.jobs.save(recordedJob);
      }
      return;
    }
    let delivered = false;
    for (const channel of plan) {
      try {
        const result = await this.send(channel, user.phoneNumber, body, prefs.preferredLanguage);
        await this.notifications.recordDeliveryAttempt({ jobId: job.id, channel, status: 'sent', providerMessageId: result.id, providerResponse: result.response });
        delivered = true;
        break;
      } catch (error) {
        await this.notifications.recordDeliveryAttempt({ jobId: job.id, channel, status: 'failed', failureReason: error instanceof Error ? error.message : String(error) });
      }
    }
    if (delivered) {
      job.executionStatus = 'sent';
    } else {
      const recordedJob = await this.jobs.findOne({ where: { id: job.id } });
      if (!recordedJob) throw new Error('Notification job disappeared after delivery attempts were recorded.');
      const maxRetries = Number(process.env.NOTIFICATION_MAX_RETRIES || 3);
      recordedJob.executionStatus = recordedJob.retryCount >= maxRetries ? 'failed' : 'retry_pending';
      job.retryCount = recordedJob.retryCount;
      job.executionStatus = recordedJob.executionStatus;
      await this.jobs.save(recordedJob);
    }
  }

  private async send(channel: 'whatsapp' | 'sms', phone: string, body: string, _language: string) {
    if (channel === 'whatsapp') {
      const token = process.env.WHATSAPP_ACCESS_TOKEN;
      const numberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
      if (!token || !numberId) throw new Error('WhatsApp provider credentials are not configured');
      const response = await fetch(`https://graph.facebook.com/v20.0/${numberId}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', to: phone, type: 'text', text: { body } }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(`WhatsApp provider rejected message: ${response.status}`);
      return { id: data.messages?.[0]?.id, response: data };
    }
    const sid = process.env.TWILIO_ACCOUNT_SID;
    const auth = process.env.TWILIO_AUTH_TOKEN;
    const from = process.env.TWILIO_FROM_NUMBER;
    if (!sid || !auth || !from) throw new Error('SMS provider credentials are not configured');
    const params = new URLSearchParams({ To: phone, From: from, Body: body });
    const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST',
      headers: { Authorization: `Basic ${Buffer.from(`${sid}:${auth}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params,
    });
    const data = await response.json();
    if (!response.ok) throw new Error(`SMS provider rejected message: ${response.status}`);
    return { id: data.sid, response: data };
  }

  private buildDigest(name: string, events: CalendarEvent[], language: string) {
    if (!events.length) return '';
    const lines = events.map((event) => {
      const state = event.eventDate < new Date() ? 'OVERDUE' : 'UPCOMING';
      return `${state}: ${event.taskName} (${event.eventDate.toISOString().slice(0, 10)})`;
    });
    return language.includes('kn')
      ? `AgriSense ಕಾರ್ಯಗಳ ಸಾರಾಂಶ - ${name}:\n${lines.join('\n')}\nಸಹಾಯ ಬೇಕಿದ್ದರೆ ಈ ಸಂದೇಶಕ್ಕೆ ಉತ್ತರಿಸಿ.`
      : `AgriSense task digest for ${name}:\n${lines.join('\n')}\nOnly reply to this message if you need help.`;
  }

  private buildCalendarUpdate(name: string, events: CalendarEvent[], language: string) {
    if (!events.length) return '';
    const lines = events.map((event) => {
      const state = event.isSuperseded
        ? 'REPLACED'
        : event.isCancelled
          ? 'CANCELLED'
          : event.isCompleted
            ? 'COMPLETED'
            : 'UPDATED';
      const eventDate = event.eventDate instanceof Date
        ? event.eventDate.toISOString().slice(0, 10)
        : String(event.eventDate).slice(0, 10);
      return `${state}: ${event.taskName} (${eventDate})`;
    });
    return language.includes('kn')
      ? `AgriSense ಬೆಳೆ ಕ್ಯಾಲೆಂಡರ್ ನವೀಕರಣ - ${name}:\n${lines.join('\n')}`
      : `AgriSense crop calendar update for ${name}:\n${lines.join('\n')}`;
  }
}
