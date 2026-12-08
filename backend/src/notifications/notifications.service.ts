import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { NotificationPreferences } from './notification-preferences.entity';
import { NotificationConsent } from './notification-consent.entity';
import { NotificationAttempt } from './notification-attempt.entity';
import { NotificationJob } from './notification-job.entity';
import { UpdateNotificationPreferencesDto } from './dto/update-notification-preferences.dto';
import { NotificationConsentDto } from './dto/notification-consent.dto';

export const NOTIFICATION_DEFAULTS = {
  whatsappEnabled: false, smsEnabled: false, inAppEnabled: true,
  dailyDigestEnabled: true, marketAlertsEnabled: true, weatherAlertsEnabled: true,
  cropRemindersEnabled: true, diseaseAlertsEnabled: true, systemNotificationsEnabled: true,
  deliveryTime: '08:00', timezone: 'Asia/Kolkata', preferredLanguage: 'en-kn',
} as const;

export function isCategoryEnabled(
  prefs: Partial<NotificationPreferences> | null | undefined,
  notificationType: string,
): boolean {
  if (!prefs) return false;
  if (notificationType === 'daily_digest') return prefs.dailyDigestEnabled !== false;
  if (notificationType === 'calendar_update' || notificationType === 'crop_reminder') {
    return prefs.cropRemindersEnabled !== false;
  }
  if (notificationType === 'weather_alert') return prefs.weatherAlertsEnabled !== false;
  if (notificationType === 'disease_alert') return prefs.diseaseAlertsEnabled !== false;
  if (notificationType.startsWith('marketplace_')) return prefs.marketAlertsEnabled !== false;
  if (notificationType.startsWith('system_')) return prefs.systemNotificationsEnabled !== false;
  return true;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    @InjectRepository(NotificationPreferences) private readonly preferences: Repository<NotificationPreferences>,
    @InjectRepository(NotificationConsent) private readonly consents: Repository<NotificationConsent>,
    @InjectRepository(NotificationAttempt) private readonly attempts: Repository<NotificationAttempt>,
    @InjectRepository(NotificationJob) private readonly jobs: Repository<NotificationJob>,
    private readonly config: ConfigService,
  ) {}

  async getPreferences(userId: string) {
    const prefs = await this.ensurePreferences(userId);
    const latest = await this.consents.find({ where: { userId }, order: { createdAt: 'DESC', id: 'DESC' } });
    const current = (channel: 'whatsapp' | 'sms') => latest.find((c) => c.channel === channel)?.consentStatus === 'granted';
    return {
      ...prefs,
      consent: { whatsapp: current('whatsapp'), sms: current('sms') },
      languageDelivery: prefs.preferredLanguage,
      kannadaTemplatesVerified: prefs.preferredLanguage.includes('kn'),
    };
  }

  async getHistory(userId: string) {
    const jobs = await this.jobs.find({ where: { userId }, order: { scheduledAt: 'DESC' }, take: 100 });
    if (!jobs.length) return [];
    const attempts = await this.attempts.find({
      where: { jobId: In(jobs.map((job) => job.id)) },
      order: { attemptedAt: 'DESC' },
    });
    const byJob = new Map<string, NotificationAttempt[]>();
    for (const attempt of attempts) byJob.set(attempt.jobId, [...(byJob.get(attempt.jobId) ?? []), attempt]);
    return jobs.map((job) => ({
      id: job.id,
      category: job.notificationType,
      scheduledAt: job.scheduledAt,
      status: job.executionStatus,
      retryCount: job.retryCount,
      payload: job.payload,
      attempts: (byJob.get(job.id) ?? []).map(({ channel, status, providerMessageId, failureReason, attemptedAt }) => ({
        channel, status, providerMessageId, failureReason, attemptedAt,
      })),
    }));
  }

  async updatePreferences(userId: string, dto: UpdateNotificationPreferencesDto) {
    const prefs = await this.ensurePreferences(userId);
    if (dto.timezone !== undefined && !this.isTimezone(dto.timezone)) throw new BadRequestException('Unknown timezone');
    Object.assign(prefs, dto);
    return this.preferences.save(prefs);
  }

  async grantConsent(userId: string, dto: NotificationConsentDto) {
    const prefs = await this.ensurePreferences(userId);
    await this.consents.save(this.consents.create({ userId, channel: dto.channel, consentStatus: 'granted', consentSource: dto.consentSource }));
    prefs[dto.channel === 'whatsapp' ? 'whatsappEnabled' : 'smsEnabled'] = true;
    await this.preferences.save(prefs);
    return this.getPreferences(userId);
  }

  async revokeConsent(userId: string, channel: 'whatsapp' | 'sms') {
    const prefs = await this.ensurePreferences(userId);
    await this.consents.save(this.consents.create({ userId, channel, consentStatus: 'revoked', consentSource: 'user-settings' }));
    prefs[channel === 'whatsapp' ? 'whatsappEnabled' : 'smsEnabled'] = false;
    await this.preferences.save(prefs);
    return this.getPreferences(userId);
  }

  /** WhatsApp is first; SMS is eligible only under its own active consent and preference. */
  async getDeliveryPlan(userId: string): Promise<Array<'whatsapp' | 'sms'>> {
    const prefs = await this.ensurePreferences(userId);
    const latest = await this.consents.find({ where: { userId }, order: { createdAt: 'DESC', id: 'DESC' } });
    const granted = (channel: 'whatsapp' | 'sms') => latest.find((entry) => entry.channel === channel)?.consentStatus === 'granted';
    const plan: Array<'whatsapp' | 'sms'> = [];
    if (prefs.whatsappEnabled && granted('whatsapp')) plan.push('whatsapp');
    if (prefs.smsEnabled && granted('sms')) plan.push('sms');
    return plan;
  }

  async getNextDeliveryChannel(
    userId: string,
    previousChannel?: 'whatsapp' | 'sms',
    previousAttemptFailed = false,
  ): Promise<'whatsapp' | 'sms' | null> {
    const plan = await this.getDeliveryPlan(userId);
    if (!previousChannel) return plan[0] ?? null;
    if (previousChannel === 'whatsapp' && previousAttemptFailed && plan.includes('sms')) return 'sms';
    return null;
  }

  async enqueueEventNotification(input: {
    userId: string;
    notificationType: string;
    idempotencyKey: string;
    payload: Record<string, unknown>;
    scheduledAt?: Date;
  }): Promise<{ enqueued: boolean; reason?: string }> {
    const prefs = await this.ensurePreferences(input.userId);
    if (!isCategoryEnabled(prefs, input.notificationType)) {
      return { enqueued: false, reason: 'category_disabled' };
    }
    const plan = await this.getDeliveryPlan(input.userId);
    if (!plan.length && prefs.inAppEnabled === false) {
      return { enqueued: false, reason: 'no_enabled_channels' };
    }
    try {
      await this.jobs.insert({
        userId: input.userId,
        notificationType: input.notificationType,
        scheduledAt: input.scheduledAt ?? new Date(),
        executionStatus: 'pending',
        retryCount: 0,
        idempotencyKey: input.idempotencyKey,
        payload: input.payload as any,
        attempts: [],
      });
      return { enqueued: true };
    } catch (error) {
      if ((error as { code?: string })?.code === '23505') {
        return { enqueued: false, reason: 'duplicate_idempotency_key' };
      }
      throw error;
    }
  }

  async recordDeliveryAttempt(input: {
    jobId: string;
    channel: 'whatsapp' | 'sms' | 'in_app';
    status: 'sent' | 'delivered' | 'failed';
    providerMessageId?: string;
    failureReason?: string;
    providerResponse?: Record<string, unknown>;
    suppressRetryIncrement?: boolean;
  }) {
    const job = await this.jobs.findOne({ where: { id: input.jobId } });
    if (!job) throw new BadRequestException('Notification job not found');
    const attempt = await this.attempts.save(this.attempts.create({
      jobId: input.jobId,
      channel: input.channel,
      status: input.status,
      providerMessageId: input.providerMessageId ?? null,
      failureReason: input.failureReason ?? null,
      providerResponse: input.providerResponse ?? null,
    }));
    job.attempts = [...(job.attempts ?? []), { channel: input.channel, status: input.status, attemptedAt: attempt.attemptedAt }];
    if (input.status === 'failed' && !input.suppressRetryIncrement) {
      job.retryCount += 1;
      job.executionStatus = 'retry_pending';
    } else if (input.status !== 'failed') {
      job.executionStatus = input.status;
    }
    await this.jobs.save(job);
    return attempt;
  }

  async processProviderStatusWebhook(
    provider: 'whatsapp' | 'twilio',
    updates: Array<{ providerMessageId: string; status: string; errorMessage?: string; raw?: Record<string, unknown> }>,
  ): Promise<{ processed: number; ignored: number }> {
    let processed = 0;
    let ignored = 0;
    for (const item of updates) {
      if (!item.providerMessageId) {
        ignored++;
        continue;
      }
      const existing = await this.attempts.findOne({
        where: { providerMessageId: item.providerMessageId },
        order: { attemptedAt: 'DESC' },
      });
      if (!existing) {
        ignored++;
        continue;
      }
      const normalized = item.status.toLowerCase();
      const mappedStatus: 'sent' | 'delivered' | 'failed' | null =
        normalized === 'delivered' || normalized === 'read'
          ? 'delivered'
          : normalized === 'failed' || normalized === 'undelivered'
            ? 'failed'
            : normalized === 'sent' || normalized === 'queued'
              ? 'sent'
              : null;
      if (!mappedStatus || existing.status === mappedStatus) {
        ignored++;
        continue;
      }
      existing.status = mappedStatus;
      if (item.errorMessage) existing.failureReason = item.errorMessage;
      if (item.raw) existing.providerResponse = item.raw;
      await this.attempts.save(existing);

      const job = await this.jobs.findOne({ where: { id: existing.jobId } });
      if (job) {
        if (mappedStatus === 'delivered' && job.executionStatus !== 'delivered') {
          job.executionStatus = 'delivered';
          await this.jobs.save(job);
        } else if (mappedStatus === 'failed' && job.executionStatus === 'sent') {
          const maxRetries = Number(process.env.NOTIFICATION_MAX_RETRIES || 3);
          job.retryCount += 1;
          job.executionStatus = job.retryCount >= maxRetries ? 'failed' : 'retry_pending';
          await this.jobs.save(job);
        }
      }
      processed++;
    }
    if (processed > 0) {
      this.logger.log(`Processed ${processed} ${provider} status webhook transition(s) (${ignored} ignored)`);
    }
    return { processed, ignored };
  }

  private async ensurePreferences(userId: string) {
    let prefs = await this.preferences.findOne({ where: { userId } });
    if (!prefs) prefs = await this.preferences.save(this.preferences.create({
      userId,
      ...NOTIFICATION_DEFAULTS,
      deliveryTime: this.config.get<string>('notifications.dailyDeliveryTime', NOTIFICATION_DEFAULTS.deliveryTime),
      timezone: this.config.get<string>('notifications.defaultTimezone', NOTIFICATION_DEFAULTS.timezone),
      preferredLanguage: this.config.get<string>('notifications.defaultLanguage', NOTIFICATION_DEFAULTS.preferredLanguage),
    }));
    return prefs;
  }

  private isTimezone(value: string) {
    try { new Intl.DateTimeFormat('en', { timeZone: value }); return true; } catch { return false; }
  }
}
