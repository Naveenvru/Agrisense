import { BadRequestException, Injectable, Logger, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'node:crypto';
import { NotificationPreferences } from './notification-preferences.entity';
import { NotificationConsent } from './notification-consent.entity';
import { NotificationAttempt } from './notification-attempt.entity';
import { NotificationJob } from './notification-job.entity';
import { UpdateNotificationPreferencesDto } from './dto/update-notification-preferences.dto';
import { NotificationConsentDto } from './dto/notification-consent.dto';
import { User } from '../users/user.entity';
import {
  assertValidE164Phone,
  INVALID_PHONE_TWILIO_CODES,
  maskPhoneNumber,
  STOP_OPT_OUT_TWILIO_CODES,
  TwilioNotificationService,
} from './twilio-notification.service';

export const NOTIFICATION_DEFAULTS = {
  whatsappEnabled: false, smsEnabled: false, inAppEnabled: true,
  dailyDigestEnabled: true, marketAlertsEnabled: true, weatherAlertsEnabled: true,
  cropRemindersEnabled: true, diseaseAlertsEnabled: true, systemNotificationsEnabled: true,
  deliveryTime: '08:00', timezone: 'Asia/Kolkata', preferredLanguage: 'en-kn',
  preferredChannel: 'whatsapp' as const,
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
  if (
    notificationType.startsWith('marketplace_') ||
    notificationType === 'market_price_alert' ||
    notificationType === 'market_update'
  ) {
    return prefs.marketAlertsEnabled !== false;
  }
  if (
    notificationType.startsWith('system_') ||
    notificationType === 'farmer_announcement' ||
    notificationType === 'system_announcement'
  ) {
    return prefs.systemNotificationsEnabled !== false;
  }
  return true;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private fallbackTwilio?: TwilioNotificationService;

  constructor(
    @InjectRepository(NotificationPreferences) private readonly preferences: Repository<NotificationPreferences>,
    @InjectRepository(NotificationConsent) private readonly consents: Repository<NotificationConsent>,
    @InjectRepository(NotificationAttempt) private readonly attempts: Repository<NotificationAttempt>,
    @InjectRepository(NotificationJob) private readonly jobs: Repository<NotificationJob>,
    private readonly config: ConfigService,
    @Optional() @InjectRepository(User) private readonly users?: Repository<User>,
    @Optional() private readonly twilioService?: TwilioNotificationService,
  ) {}

  private get twilio(): TwilioNotificationService {
    if (!this.fallbackTwilio) {
      this.fallbackTwilio = new TwilioNotificationService();
    }
    return this.twilioService ?? this.fallbackTwilio;
  }

  private safePreferenceShape(prefs: NotificationPreferences) {
    const {
      phoneVerificationCodeHash: _hash,
      phoneVerificationExpiresAt: _exp,
      phoneVerificationTarget: _target,
      ...rest
    } = prefs as NotificationPreferences & Record<string, unknown>;
    return rest;
  }

  async getPreferences(userId: string) {
    const prefs = await this.ensurePreferences(userId);
    const latest = await this.consents.find({ where: { userId }, order: { createdAt: 'DESC', id: 'DESC' } });
    const current = (channel: 'whatsapp' | 'sms') => latest.find((c) => c.channel === channel)?.consentStatus === 'granted';
    const user = this.users
      ? await this.users.findOne({
          where: { id: userId },
          select: { id: true, phoneNumber: true, isPhoneVerified: true, phoneVerifiedAt: true },
        })
      : null;
    const twilioCfg = this.twilio.getConfig();
    return {
      ...this.safePreferenceShape(prefs),
      preferredChannel: prefs.preferredChannel || 'whatsapp',
      consent: { whatsapp: current('whatsapp'), sms: current('sms') },
      languageDelivery: prefs.preferredLanguage,
      kannadaTemplatesVerified: prefs.preferredLanguage.includes('kn'),
      phoneConfigured: Boolean(user?.phoneNumber),
      phoneNumberMasked: maskPhoneNumber(user?.phoneNumber),
      isPhoneVerified: Boolean(user?.isPhoneVerified),
      phoneVerifiedAt: user?.phoneVerifiedAt ?? null,
      providerStatus: {
        twilioEnabled: twilioCfg.enabled,
        sandboxMode: twilioCfg.sandboxMode,
        whatsappConfigured: twilioCfg.whatsappActive,
        smsConfigured: twilioCfg.smsActive,
        templatesConfigured: new Set(Object.values(twilioCfg.contentSids)).size,
      },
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
    return jobs.map((job) => {
      const jobAttempts = byJob.get(job.id) ?? [];
      const deliveredAttempt = jobAttempts.find((a) => a.status === 'delivered') || jobAttempts.find((a) => a.status === 'sent');
      return {
        id: job.id,
        category: job.notificationType,
        scheduledAt: job.scheduledAt,
        status: job.executionStatus,
        retryCount: job.retryCount,
        deliveredChannel:
          (typeof job.payload?.deliveredChannel === 'string' && job.payload.deliveredChannel) ||
          deliveredAttempt?.channel ||
          null,
        payload: job.payload,
        attempts: jobAttempts.map(({ channel, status, providerMessageId, failureReason, providerResponse, attemptedAt }) => ({
          channel,
          status,
          providerStatus:
            typeof providerResponse?.providerStatus === 'string'
              ? providerResponse.providerStatus
              : status,
          providerMessageId,
          failureReason,
          attemptedAt,
        })),
      };
    });
  }

  async updatePreferences(userId: string, dto: UpdateNotificationPreferencesDto) {
    const prefs = await this.ensurePreferences(userId);
    if (dto.timezone !== undefined && !this.isTimezone(dto.timezone)) throw new BadRequestException('Unknown timezone');
    Object.assign(prefs, dto);
    await this.preferences.save(prefs);
    return this.getPreferences(userId);
  }

  async grantConsent(userId: string, dto: NotificationConsentDto) {
    const prefs = await this.ensurePreferences(userId);
    if (this.users) {
      const user = await this.users.findOne({
        where: { id: userId },
        select: { id: true, phoneNumber: true, isPhoneVerified: true },
      });
      if (user) {
        if (!user.phoneNumber) {
          throw new BadRequestException('Add and verify a mobile phone number before enabling WhatsApp or SMS notifications.');
        }
        assertValidE164Phone(user.phoneNumber);
        if (user.isPhoneVerified === false) {
          throw new BadRequestException('Verify your mobile number before granting WhatsApp or SMS notification consent.');
        }
      }
    }
    await this.consents.save(this.consents.create({ userId, channel: dto.channel, consentStatus: 'granted', consentSource: dto.consentSource }));
    prefs[dto.channel === 'whatsapp' ? 'whatsappEnabled' : 'smsEnabled'] = true;
    await this.preferences.save(prefs);
    return this.getPreferences(userId);
  }

  async revokeConsent(userId: string, channel: 'whatsapp' | 'sms', consentSource = 'user-settings') {
    const prefs = await this.ensurePreferences(userId);
    await this.consents.save(this.consents.create({ userId, channel, consentStatus: 'revoked', consentSource }));
    prefs[channel === 'whatsapp' ? 'whatsappEnabled' : 'smsEnabled'] = false;
    await this.preferences.save(prefs);

    const remainingPlan = await this.getDeliveryPlan(userId);
    if (!remainingPlan.length && prefs.inAppEnabled === false && typeof this.jobs?.find === 'function') {
      const pendingJobs = await this.jobs.find({
        where: { userId, executionStatus: In(['pending', 'retry_pending']) },
      });
      for (const pending of pendingJobs) {
        pending.executionStatus = 'cancelled';
        pending.payload = { ...(pending.payload ?? {}), suppressedReason: `${channel}_consent_revoked` };
        await this.jobs.save(pending);
      }
    }
    return this.getPreferences(userId);
  }

  async requestPhoneVerification(userId: string, rawPhone: string) {
    if (!this.users) {
      throw new BadRequestException('Phone verification is unavailable in the current context.');
    }
    const normalizedPhone = assertValidE164Phone(rawPhone);
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user) throw new BadRequestException('Account not found');

    const prefs = await this.ensurePreferences(userId);
    const code = String(crypto.randomInt(100_000, 1_000_000));
    const codeHash = crypto.createHash('sha256').update(`${userId}:${normalizedPhone}:${code}`).digest('hex');

    if (user.phoneNumber !== normalizedPhone) {
      user.phoneNumber = normalizedPhone;
      user.isPhoneVerified = false;
      user.phoneVerifiedAt = null;
      await this.users.save(user);
    }

    prefs.phoneVerificationCodeHash = codeHash;
    prefs.phoneVerificationTarget = normalizedPhone;
    prefs.phoneVerificationExpiresAt = new Date(Date.now() + 10 * 60_000);
    await this.preferences.save(prefs);

    const masked = maskPhoneNumber(normalizedPhone);
    const cfg = this.twilio.getConfig();
    const messageBody = `AgriSense verification code: ${code}. Expires in 10 minutes.`;

    if (cfg.whatsappActive) {
      try {
        const res = await this.twilio.sendWhatsApp({
          to: normalizedPhone,
          notificationType: 'farmer_announcement',
          farmerName: user.name || 'Farmer',
          body: messageBody,
          language: prefs.preferredLanguage || 'en',
          payload: {
            title: 'Phone Verification',
            customerServiceWindowExpiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
          },
        });
        return {
          delivered: true,
          channel: 'whatsapp',
          providerMessageId: res.id,
          phoneNumberMasked: masked,
          expiresInSeconds: 600,
        };
      } catch (err) {
        this.logger.warn(`WhatsApp OTP dispatch fell back/failed for ${masked}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (cfg.smsActive) {
      const res = await this.twilio.sendSms({
        to: normalizedPhone,
        body: messageBody,
      });
      return {
        delivered: true,
        channel: 'sms',
        providerMessageId: res.id,
        phoneNumberMasked: masked,
        expiresInSeconds: 600,
      };
    }

    return {
      delivered: false,
      channel: 'unconfigured_provider',
      phoneNumberMasked: masked,
      expiresInSeconds: 600,
      message: 'Mobile number saved. Configure Twilio WhatsApp or SMS credentials to deliver a live verification code.',
    };
  }

  async confirmPhoneVerification(userId: string, rawPhone: string, code: string) {
    if (!this.users) {
      throw new BadRequestException('Phone verification is unavailable in the current context.');
    }
    const normalizedPhone = assertValidE164Phone(rawPhone);
    const prefs = await this.ensurePreferences(userId);
    if (
      !prefs.phoneVerificationCodeHash ||
      !prefs.phoneVerificationExpiresAt ||
      prefs.phoneVerificationTarget !== normalizedPhone ||
      prefs.phoneVerificationExpiresAt.getTime() <= Date.now()
    ) {
      throw new BadRequestException('Phone verification request is invalid or expired.');
    }
    const expectedHash = crypto.createHash('sha256').update(`${userId}:${normalizedPhone}:${code.trim()}`).digest('hex');
    const suppliedBuf = Buffer.from(expectedHash, 'hex');
    const storedBuf = Buffer.from(prefs.phoneVerificationCodeHash, 'hex');
    if (suppliedBuf.length !== storedBuf.length || !crypto.timingSafeEqual(suppliedBuf, storedBuf)) {
      throw new BadRequestException('Verification code does not match.');
    }

    await this.users.update(userId, {
      phoneNumber: normalizedPhone,
      isPhoneVerified: true,
      phoneVerifiedAt: new Date(),
    });
    prefs.phoneVerificationCodeHash = null;
    prefs.phoneVerificationExpiresAt = null;
    prefs.phoneVerificationTarget = null;
    await this.preferences.save(prefs);
    return this.getPreferences(userId);
  }

  /** WhatsApp is first; SMS is eligible only under its own active consent and preference. */
  async getDeliveryPlan(userId: string): Promise<Array<'whatsapp' | 'sms'>> {
    const prefs = await this.ensurePreferences(userId);
    if (prefs.preferredChannel === 'in_app') {
      return [];
    }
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
    updates: Array<{ providerMessageId: string; status: string; errorMessage?: string; errorCode?: number; raw?: Record<string, unknown> }>,
  ): Promise<{ processed: number; ignored: number }> {
    let processed = 0;
    let ignored = 0;
    for (const item of updates) {
      if (!item.providerMessageId || !item.status) {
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
            : normalized === 'sent' || normalized === 'queued' || normalized === 'accepted'
              ? 'sent'
              : null;
      const previousProviderStatus =
        typeof existing.providerResponse?.providerStatus === 'string'
          ? existing.providerResponse.providerStatus.toLowerCase()
          : existing.status;

      if (!mappedStatus || (existing.status === mappedStatus && previousProviderStatus === normalized)) {
        ignored++;
        continue;
      }

      existing.status = mappedStatus;
      if (item.errorMessage) existing.failureReason = item.errorMessage;
      existing.providerResponse = {
        ...(existing.providerResponse ?? {}),
        ...(item.raw ?? {}),
        providerStatus: normalized,
      };
      await this.attempts.save(existing);

      const job = await this.jobs.findOne({ where: { id: existing.jobId } });
      if (job) {
        if (mappedStatus === 'delivered') {
          job.executionStatus = 'delivered';
          job.payload = {
            ...(job.payload ?? {}),
            deliveredChannel: existing.channel,
            deliveredProviderStatus: normalized,
          };
          await this.jobs.save(job);
        } else if (mappedStatus === 'failed' && job.executionStatus === 'sent') {
          const code = Number(item.errorCode ?? item.raw?.ErrorCode);
          if (Number.isFinite(code) && STOP_OPT_OUT_TWILIO_CODES.has(code)) {
            if (existing.channel === 'whatsapp' || existing.channel === 'sms') {
              await this.revokeConsent(job.userId, existing.channel, 'twilio-webhook-stop');
            }
            job.executionStatus = 'failed';
            await this.jobs.save(job);
          } else if (Number.isFinite(code) && INVALID_PHONE_TWILIO_CODES.has(code)) {
            job.executionStatus = 'failed';
            await this.jobs.save(job);
          } else if (existing.channel === 'whatsapp') {
            const plan = typeof this.getDeliveryPlan === 'function' ? await this.getDeliveryPlan(job.userId) : [];
            const alreadyTriedSms = Array.isArray(job.attempts) && job.attempts.some((a: any) => a?.channel === 'sms');
            if (plan.includes('sms') && !alreadyTriedSms) {
              job.executionStatus = 'retry_pending';
              job.payload = {
                ...(job.payload ?? {}),
                fallbackChannel: 'sms',
                whatsappTerminalFailure: normalized,
                nextRetryAt: new Date().toISOString(),
              };
              await this.jobs.save(job);
            } else {
              const maxRetries = Number(process.env.NOTIFICATION_MAX_RETRIES || 3);
              job.retryCount += 1;
              job.executionStatus = job.retryCount >= maxRetries ? 'failed' : 'retry_pending';
              await this.jobs.save(job);
            }
          } else {
            const maxRetries = Number(process.env.NOTIFICATION_MAX_RETRIES || 3);
            job.retryCount += 1;
            job.executionStatus = job.retryCount >= maxRetries ? 'failed' : 'retry_pending';
            await this.jobs.save(job);
          }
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
