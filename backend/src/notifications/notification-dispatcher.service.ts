import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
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
import {
  normalizeE164Phone as normalizeTwilioPhone,
  NotificationDeliveryError,
  TwilioNotificationService,
} from './twilio-notification.service';

const DEFAULT_STALE_PROCESSING_MINUTES = 5;

export function normalizeE164Phone(rawPhone: string): string {
  return normalizeTwilioPhone(rawPhone);
}

@Injectable()
export class NotificationDispatcherService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationDispatcherService.name);
  private readonly activeJobs = new Set<string>();
  private readonly activeSendContext = new Map<
    string,
    { notificationType?: string; farmerName?: string; payload?: Record<string, unknown> | null }
  >();
  private timer?: ReturnType<typeof setInterval>;
  private fallbackTwilio?: TwilioNotificationService;

  constructor(
    @InjectRepository(NotificationJob) private readonly jobs: Repository<NotificationJob>,
    @InjectRepository(NotificationPreferences) private readonly preferences: Repository<NotificationPreferences>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(CalendarEvent) private readonly events: Repository<CalendarEvent>,
    @InjectRepository(FarmerProfile) private readonly profiles: Repository<FarmerProfile>,
    private readonly notifications: NotificationsService,
    @Optional() private readonly twilioService?: TwilioNotificationService,
  ) {}

  private get twilio(): TwilioNotificationService {
    if (!this.fallbackTwilio) {
      this.fallbackTwilio = new TwilioNotificationService();
    }
    return this.twilioService ?? this.fallbackTwilio;
  }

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
      select: { id: true, name: true, phoneNumber: true, isPhoneVerified: true, isActive: true },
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

    const fullPlan = await this.notifications.getDeliveryPlan(job.userId);
    const requestedFallback =
      job.payload?.fallbackChannel === 'sms' ? 'sms' : null;
    const plan = requestedFallback
      ? fullPlan.filter((ch) => ch === 'sms')
      : fullPlan;
    const alreadyAttemptedSms =
      Array.isArray(job.attempts) &&
      job.attempts.some((a: any) => a?.channel === 'sms' && a?.status !== 'failed');

    if (!plan.length || !user.phoneNumber || user.isPhoneVerified === false) {
      if (prefs.inAppEnabled !== false) {
        const skippedReason = !plan.length
          ? 'no_consented_external_channel'
          : !user.phoneNumber
            ? 'missing_phone_number'
            : 'phone_not_verified';
        await this.notifications.recordDeliveryAttempt({
          jobId: job.id,
          channel: 'in_app',
          status: 'delivered',
          providerResponse: { mode: 'in_app_inbox', externalSkippedReason: skippedReason },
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
    let nonRetryableFailure = false;
    const initialRetryCount = job.retryCount || 0;
    const maxRetries = Number(process.env.NOTIFICATION_MAX_RETRIES || 3);

    for (let i = 0; i < plan.length; i++) {
      const channel = plan[i];
      if (channel === 'sms' && alreadyAttemptedSms) {
        continue;
      }
      const hasFallbackRemaining = i < plan.length - 1;
      try {
        const ctxKey = `${channel}:${user.phoneNumber}:${body.slice(0, 64)}`;
        this.activeSendContext.set(ctxKey, {
          notificationType: job.notificationType,
          farmerName: user.name,
          payload: job.payload,
        });
        let result: { id?: string; response: any };
        try {
          result = await this.send(channel, user.phoneNumber, body, prefs.preferredLanguage);
        } finally {
          this.activeSendContext.delete(ctxKey);
        }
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
        const deliveryErr = error instanceof NotificationDeliveryError ? error : null;
        if (deliveryErr?.revokeConsent && typeof this.notifications.revokeConsent === 'function') {
          await this.notifications.revokeConsent(job.userId, channel, 'twilio-stop-optout');
        }
        const canTryFallback =
          hasFallbackRemaining && (deliveryErr ? deliveryErr.allowChannelFallback : true);
        if (deliveryErr && !deliveryErr.retryable && !canTryFallback) {
          nonRetryableFailure = true;
        }
        await this.notifications.recordDeliveryAttempt({
          jobId: job.id,
          channel,
          status: 'failed',
          failureReason: error instanceof Error ? error.message : String(error),
          providerResponse: deliveryErr
            ? {
                code: deliveryErr.code,
                providerErrorCode: deliveryErr.providerErrorCode ?? null,
                retryable: deliveryErr.retryable,
              }
            : undefined,
          // Only increment retryCount once on the terminal attempt of this dispatch pass.
          suppressRetryIncrement: canTryFallback || nonRetryableFailure,
        });
        if (!canTryFallback) {
          break;
        }
      }
    }

    if (delivered) {
      job.executionStatus = 'sent';
    } else {
      const recordedJob = await this.jobs.findOne({ where: { id: job.id } });
      if (!recordedJob) throw new Error('Notification job disappeared after delivery attempts were recorded.');
      if (!nonRetryableFailure && recordedJob.retryCount === initialRetryCount) {
        recordedJob.retryCount += 1;
      }
      recordedJob.executionStatus =
        nonRetryableFailure || recordedJob.retryCount >= maxRetries ? 'failed' : 'retry_pending';
      if (recordedJob.executionStatus === 'retry_pending') {
        recordedJob.payload = {
          ...(recordedJob.payload ?? {}),
          nextRetryAt: this.computeNextRetryIso(recordedJob.retryCount),
        };
      }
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
    const context = this.activeSendContext.get(`${channel}:${phone}:${body.slice(0, 64)}`);
    const normalizedPhone = normalizeE164Phone(phone);
    const timeoutMs = Number(process.env.NOTIFICATION_HTTP_TIMEOUT_MS || 15_000);

    if (channel === 'whatsapp') {
      const twilioConfig = this.twilio.getConfig();
      const metaToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
      const metaNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
      const preferMeta =
        !twilioConfig.enabled && Boolean(metaToken && metaNumberId);

      if (!preferMeta) {
        return this.twilio.sendWhatsApp({
          to: normalizedPhone,
          notificationType: context?.notificationType || 'farmer_announcement',
          farmerName: context?.farmerName || 'Farmer',
          body,
          language,
          payload: context?.payload,
        });
      }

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

      const response = await fetch(`https://graph.facebook.com/v20.0/${metaNumberId}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${metaToken}`, 'Content-Type': 'application/json' },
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

    return this.twilio.sendSms({
      to: normalizedPhone,
      body,
    });
  }

  private buildDigest(name: string, events: CalendarEvent[], language: string) {
    return buildDigestMessage(name, events, language);
  }

  private buildCalendarUpdate(name: string, events: CalendarEvent[], language: string) {
    return buildCalendarUpdateMessage(name, events, language);
  }
}
