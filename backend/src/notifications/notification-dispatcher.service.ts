import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, LessThanOrEqual, Repository } from 'typeorm';
import { User } from '../users/user.entity';
import { CalendarEvent } from '../calendar/calendar-event.entity';
import { FarmerProfile } from '../farmer-profiles/farmer-profile.entity';
import { NotificationJob } from './notification-job.entity';
import { NotificationPreferences } from './notification-preferences.entity';
import { isCategoryEnabled, NotificationsService } from './notifications.service';
import {
  buildAlertMessage,
  buildCalendarUpdateMessage,
  buildDigestMessage,
  formatEventDate,
} from './notification-templates';

const DEFAULT_STALE_PROCESSING_MINUTES = 5;

export function normalizeE164Phone(rawPhone: string): string {
  const trimmed = String(rawPhone || '').trim();
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return trimmed;
  if (trimmed.startsWith('+')) return `+${digits}`;
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `+91${digits.slice(1)}`;
  return `+${digits}`;
}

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
    void this.safeProcessPendingJobs();
    this.timer = setInterval(() => void this.safeProcessPendingJobs(), pollMs);
    this.timer.unref?.();
  }

  private async safeProcessPendingJobs() {
    try {
      await this.processPendingJobs();
    } catch (error) {
      this.logger.error('Notification dispatcher pass failed', error instanceof Error ? error.stack : undefined);
    }
  }

  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  async recoverStaleProcessingJobs(staleMinutes = DEFAULT_STALE_PROCESSING_MINUTES): Promise<number> {
    if (!this.jobs?.manager?.query) return 0;
    const recovered = await this.jobs.manager.query(
      `UPDATE notification_jobs
       SET execution_status = 'retry_pending', updated_at = NOW()
       WHERE execution_status = 'processing'
         AND updated_at < NOW() - ($1::int * INTERVAL '1 minute')
       RETURNING id`,
      [staleMinutes],
    );
    return Array.isArray(recovered) ? recovered.length : 0;
  }

  async processPendingJobs(): Promise<number> {
    await this.recoverStaleProcessingJobs();
    const now = new Date();
    const pending = await this.jobs.find({
      where: [
        { executionStatus: 'pending', scheduledAt: LessThanOrEqual(now) },
        { executionStatus: 'retry_pending', scheduledAt: LessThanOrEqual(now) },
      ],
      order: { scheduledAt: 'ASC' },
      take: 50,
    });

    let processed = 0;
    for (const job of pending) {
      const nextRetryAt = typeof job.payload?.nextRetryAt === 'string'
        ? Date.parse(job.payload.nextRetryAt)
        : NaN;
      if (Number.isFinite(nextRetryAt) && nextRetryAt > now.getTime()) {
        continue;
      }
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
        job.payload = { ...(job.payload ?? {}), nextRetryAt: this.computeNextRetryIso(job.retryCount) };
        await this.jobs.save(job);
      } finally {
        this.activeJobs.delete(job.id);
      }
    }
    return processed;
  }

  private async dispatch(job: NotificationJob) {
    const prefs = await this.preferences.findOne({ where: { userId: job.userId } });
    const user = await this.users.findOne({
      where: { id: job.userId },
      select: { id: true, name: true, phoneNumber: true, isActive: true },
    });
    if (!prefs || !user || user.isActive === false) {
      job.executionStatus = 'cancelled';
      await this.jobs.save(job);
      return;
    }

    if (!isCategoryEnabled(prefs, job.notificationType)) {
      job.executionStatus = 'cancelled';
      await this.jobs.save(job);
      return;
    }

    const body = await this.resolveMessageBody(job, user.name, prefs.preferredLanguage);
    if (!body) {
      job.executionStatus = 'cancelled';
      await this.jobs.save(job);
      return;
    }

    const plan = await this.notifications.getDeliveryPlan(job.userId);
    if (!plan.length || !user.phoneNumber) {
      if (prefs.inAppEnabled !== false) {
        await this.notifications.recordDeliveryAttempt({
          jobId: job.id,
          channel: 'in_app',
          status: 'delivered',
          providerResponse: { mode: 'in_app_inbox', externalSkippedReason: !plan.length ? 'no_consented_external_channel' : 'missing_phone_number' },
          suppressRetryIncrement: true,
        });
        job.executionStatus = 'delivered';
      } else {
        job.executionStatus = 'cancelled';
        await this.jobs.save(job);
      }
      return;
    }

    let delivered = false;
    const initialRetryCount = job.retryCount || 0;
    const maxRetries = Number(process.env.NOTIFICATION_MAX_RETRIES || 3);
    for (let i = 0; i < plan.length; i++) {
      const channel = plan[i];
      const hasFallbackRemaining = i < plan.length - 1;
      try {
        const result = await this.send(channel, user.phoneNumber, body, prefs.preferredLanguage);
        await this.notifications.recordDeliveryAttempt({
          jobId: job.id,
          channel,
          status: 'sent',
          providerMessageId: result.id,
          providerResponse: result.response,
        });
        delivered = true;
        break;
      } catch (error) {
        await this.notifications.recordDeliveryAttempt({
          jobId: job.id,
          channel,
          status: 'failed',
          failureReason: error instanceof Error ? error.message : String(error),
          // Only increment retryCount once on the terminal attempt of this dispatch pass.
          suppressRetryIncrement: hasFallbackRemaining,
        });
      }
    }

    if (delivered) {
      job.executionStatus = 'sent';
    } else {
      const recordedJob = await this.jobs.findOne({ where: { id: job.id } });
      if (!recordedJob) throw new Error('Notification job disappeared after delivery attempts were recorded.');
      if (recordedJob.retryCount === initialRetryCount) {
        recordedJob.retryCount += 1;
      }
      recordedJob.executionStatus = recordedJob.retryCount >= maxRetries ? 'failed' : 'retry_pending';
      recordedJob.payload = {
        ...(recordedJob.payload ?? {}),
        nextRetryAt: this.computeNextRetryIso(recordedJob.retryCount),
      };
      job.retryCount = recordedJob.retryCount;
      job.executionStatus = recordedJob.executionStatus;
      await this.jobs.save(recordedJob);
    }
  }

  private async resolveMessageBody(job: NotificationJob, userName: string, language: string): Promise<string> {
    const isCalendarUpdate = job.notificationType === 'calendar_update';
    const isDailyDigest = job.notificationType === 'daily_digest';

    if (isCalendarUpdate || isDailyDigest) {
      const profile = await this.profiles.findOne({ where: { userId: job.userId } });
      if (!profile) return '';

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

      const horizonIso = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
      return isCalendarUpdate
        ? this.buildCalendarUpdate(userName, events, language)
        : this.buildDigest(
            userName,
            events.filter((event) => !event.isCompleted && formatEventDate(event.eventDate) <= horizonIso),
            language,
          );
    }

    const legacyAttemptMsg = Array.isArray(job.attempts)
      ? (job.attempts.find((a: any) => typeof a?.message === 'string') as { message?: string } | undefined)?.message
      : undefined;
    return buildAlertMessage({
      notificationType: job.notificationType,
      name: userName,
      payload: job.payload,
      fallbackMessage: legacyAttemptMsg,
      language,
    });
  }

  private computeNextRetryIso(retryCount: number): string {
    const baseMs = Math.max(1000, Number(process.env.NOTIFICATION_RETRY_BASE_MS || 60_000));
    const delayMs = Math.min(60 * 60_000, baseMs * Math.pow(2, Math.max(0, retryCount - 1)));
    return new Date(Date.now() + delayMs).toISOString();
  }

  private async send(
    channel: 'whatsapp' | 'sms',
    phone: string,
    body: string,
    language: string,
  ) {
    const normalizedPhone = normalizeE164Phone(phone);
    const timeoutMs = Number(process.env.NOTIFICATION_HTTP_TIMEOUT_MS || 15_000);

    if (channel === 'whatsapp') {
      const token = process.env.WHATSAPP_ACCESS_TOKEN;
      const numberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
      if (!token || !numberId) throw new Error('WhatsApp provider credentials are not configured');

      const useTemplates = process.env.WHATSAPP_USE_TEMPLATES === 'true';
      const templateName = process.env.WHATSAPP_DEFAULT_TEMPLATE_NAME?.trim();
      const payload =
        useTemplates && templateName
          ? {
              messaging_product: 'whatsapp',
              to: normalizedPhone.replace(/^\+/, ''),
              type: 'template',
              template: {
                name: templateName,
                language: { code: language === 'kn' ? 'kn' : 'en' },
                components: [
                  {
                    type: 'body',
                    parameters: [{ type: 'text', text: body.slice(0, 1024) }],
                  },
                ],
              },
            }
          : {
              messaging_product: 'whatsapp',
              to: normalizedPhone.replace(/^\+/, ''),
              type: 'text',
              text: { body },
            };

      const response = await fetch(`https://graph.facebook.com/v20.0/${numberId}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const rawText = await response.text();
      let data: any = {};
      try { data = rawText ? JSON.parse(rawText) : {}; } catch { data = { rawText }; }
      if (!response.ok) {
        const providerMsg = data?.error?.message || `HTTP ${response.status}`;
        throw new Error(`WhatsApp provider rejected message: ${providerMsg}`);
      }
      return { id: data.messages?.[0]?.id, response: data };
    }

    const sid = process.env.TWILIO_ACCOUNT_SID;
    const auth = process.env.TWILIO_AUTH_TOKEN;
    const from = process.env.TWILIO_FROM_NUMBER;
    if (!sid || !auth || !from) throw new Error('SMS provider credentials are not configured');
    const params = new URLSearchParams({ To: normalizedPhone, From: from, Body: body });
    const webhookBase = process.env.NOTIFICATION_WEBHOOK_BASE_URL?.trim();
    if (webhookBase) {
      params.set('StatusCallback', `${webhookBase.replace(/\/+$/, '')}/notifications/webhooks/twilio`);
    }
    const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${sid}:${auth}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const rawText = await response.text();
    let data: any = {};
    try { data = rawText ? JSON.parse(rawText) : {}; } catch { data = { rawText }; }
    if (!response.ok) {
      const providerMsg = data?.message || `HTTP ${response.status}`;
      throw new Error(`SMS provider rejected message: ${providerMsg}`);
    }
    return { id: data.sid, response: data };
  }

  private buildDigest(name: string, events: CalendarEvent[], language: string) {
    return buildDigestMessage(name, events, language);
  }

  private buildCalendarUpdate(name: string, events: CalendarEvent[], language: string) {
    return buildCalendarUpdateMessage(name, events, language);
  }
}
