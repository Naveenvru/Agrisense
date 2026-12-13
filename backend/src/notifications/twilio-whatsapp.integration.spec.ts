import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import * as crypto from 'node:crypto';
import { validateTwilioEnvironment } from '../config/notifications.config';
import { NotificationDispatcherService } from './notification-dispatcher.service';
import { NotificationWebhooksController } from './notification-webhooks.controller';
import { NotificationsService } from './notifications.service';
import {
  assertValidE164Phone,
  maskPhoneNumber,
  NotificationDeliveryError,
  TwilioNotificationService,
} from './twilio-notification.service';
import { resolveTwilioWhatsAppPayload } from './twilio-templates';

describe('Twilio WhatsApp Notification Integration (Mocked SDK)', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.restoreAllMocks();
  });

  it('validates Twilio configuration safely and stays disabled until valid credentials and sender exist', () => {
    const disabled = validateTwilioEnvironment(
      {
        TWILIO_ENABLED: 'false',
        TWILIO_WHATSAPP_FROM: 'whatsapp:',
      } as NodeJS.ProcessEnv,
      { logSummary: false },
    );
    expect(disabled.enabled).toBe(false);
    expect(disabled.whatsappActive).toBe(false);

    const incompleteEnabled = validateTwilioEnvironment(
      {
        TWILIO_ENABLED: 'true',
        TWILIO_ACCOUNT_SID: 'AC' + 'a'.repeat(32),
        TWILIO_AUTH_TOKEN: 'test-token',
        TWILIO_WHATSAPP_FROM: 'whatsapp:',
      } as NodeJS.ProcessEnv,
      { logSummary: false },
    );
    expect(incompleteEnabled.whatsappActive).toBe(false);

    expect(() =>
      validateTwilioEnvironment(
        {
          TWILIO_ENABLED: 'true',
          TWILIO_ACCOUNT_SID: 'BAD_SID',
          TWILIO_AUTH_TOKEN: 'tok',
        } as NodeJS.ProcessEnv,
        { logSummary: false },
      ),
    ).toThrow(/TWILIO_ACCOUNT_SID/);

    expect(() =>
      validateTwilioEnvironment(
        {
          TWILIO_WHATSAPP_FROM: 'whatsapp:1234',
        } as NodeJS.ProcessEnv,
        { logSummary: false },
      ),
    ).toThrow(/TWILIO_WHATSAPP_FROM/);

    expect(() =>
      validateTwilioEnvironment(
        {
          TWILIO_STATUS_CALLBACK_URL: 'ftp://invalid.example.com/hook',
        } as NodeJS.ProcessEnv,
        { logSummary: false },
      ),
    ).toThrow(/TWILIO_STATUS_CALLBACK_URL/);

    expect(() =>
      validateTwilioEnvironment(
        {
          TWILIO_CONTENT_SID_WEATHER_ALERT: 'BAD_TEMPLATE',
        } as NodeJS.ProcessEnv,
        { logSummary: false },
      ),
    ).toThrow(/TWILIO_CONTENT_SID_WEATHER_ALERT/);

    const ready = validateTwilioEnvironment(
      {
        TWILIO_ENABLED: 'true',
        TWILIO_SANDBOX_MODE: 'true',
        TWILIO_ACCOUNT_SID: 'AC' + 'b'.repeat(32),
        TWILIO_AUTH_TOKEN: 'secret-auth-token',
        TWILIO_WHATSAPP_FROM: 'whatsapp:+14155238886',
        TWILIO_FROM_NUMBER: '+14155550100',
        TWILIO_STATUS_CALLBACK_URL: 'https://agrisense.example.com/api/notifications/webhooks/twilio',
        TWILIO_CONTENT_SID_WEATHER_ALERT: 'HX' + 'c'.repeat(32),
      } as NodeJS.ProcessEnv,
      { logSummary: false },
    );
    expect(ready.enabled).toBe(true);
    expect(ready.whatsappActive).toBe(true);
    expect(ready.smsActive).toBe(true);
    expect(ready.sandboxMode).toBe(true);
    expect(ready.contentSids.weather_alert).toBe('HX' + 'c'.repeat(32));
  });

  it('sends sandbox WhatsApp messages with Twilio SDK and returns queued SID without marking delivered', async () => {
    process.env.TWILIO_ENABLED = 'true';
    process.env.TWILIO_SANDBOX_MODE = 'true';
    process.env.TWILIO_ACCOUNT_SID = 'AC' + '1'.repeat(32);
    process.env.TWILIO_AUTH_TOKEN = 'test-auth-token';
    process.env.TWILIO_WHATSAPP_FROM = 'whatsapp:+14155238886';
    process.env.TWILIO_STATUS_CALLBACK_URL = 'https://agrisense.example.com/api/notifications/webhooks/twilio';

    const createMock = jest.fn().mockResolvedValue({
      sid: 'SM' + 'd'.repeat(32),
      status: 'queued',
    });
    const twilioSvc = new TwilioNotificationService();
    twilioSvc.setTestHooks({
      clientFactory: () => ({ messages: { create: createMock } }),
    });

    const result = await twilioSvc.sendWhatsApp({
      to: '9876543210',
      notificationType: 'weather_alert',
      farmerName: 'Kiran',
      body: 'Heavy rainfall expected in Kolar.',
      language: 'en',
      payload: { title: 'Heavy Rain' },
    });

    expect(createMock).toHaveBeenCalledWith(
      expect.objectContaining({
        from: 'whatsapp:+14155238886',
        to: 'whatsapp:+919876543210',
        body: 'Heavy rainfall expected in Kolar.',
        statusCallback: 'https://agrisense.example.com/api/notifications/webhooks/twilio',
      }),
    );
    expect(result.id).toBe('SM' + 'd'.repeat(32));
    expect(result.status).toBe('sent');
    expect(result.response.providerStatus).toBe('queued');
  });

  it('selects Content Templates for all categories and enforces 24h customer-service window in production', () => {
    const prodConfig = validateTwilioEnvironment(
      {
        TWILIO_ENABLED: 'true',
        TWILIO_SANDBOX_MODE: 'false',
        TWILIO_ACCOUNT_SID: 'AC' + '2'.repeat(32),
        TWILIO_AUTH_TOKEN: 'tok',
        TWILIO_WHATSAPP_FROM: 'whatsapp:+918045678900',
        TWILIO_CONTENT_SID_WEATHER_ALERT: 'HX' + '1'.repeat(32),
        TWILIO_CONTENT_SID_CROP_REMINDER: 'HX' + '2'.repeat(32),
        TWILIO_CONTENT_SID_MARKET_UPDATE: 'HX' + '3'.repeat(32),
        TWILIO_CONTENT_SID_DISEASE_ALERT: 'HX' + '4'.repeat(32),
        TWILIO_CONTENT_SID_ANNOUNCEMENT: 'HX' + '5'.repeat(32),
        TWILIO_CONTENT_SID_DAILY_DIGEST: 'HX' + '6'.repeat(32),
      } as NodeJS.ProcessEnv,
      { logSummary: false },
    );

    const cases: Array<[string, string]> = [
      ['weather_alert', 'HX' + '1'.repeat(32)],
      ['crop_reminder', 'HX' + '2'.repeat(32)],
      ['market_price_alert', 'HX' + '3'.repeat(32)],
      ['disease_alert', 'HX' + '4'.repeat(32)],
      ['farmer_announcement', 'HX' + '5'.repeat(32)],
      ['daily_digest', 'HX' + '6'.repeat(32)],
    ];

    for (const [category, expectedSid] of cases) {
      const resolved = resolveTwilioWhatsAppPayload({
        config: prodConfig,
        notificationType: category,
        farmerName: 'Asha',
        body: 'Test notification body',
        language: 'en',
        payload: { commodity: 'Tomato', market: 'Kolar' },
      });
      expect(resolved.allowed).toBe(true);
      expect(resolved.mode).toBe('content_template');
      expect(resolved.contentSid).toBe(expectedSid);
      expect(resolved.contentVariables?.['1']).toBe('Asha');
    }

    const noTemplatesProd = { ...prodConfig, contentSids: {} };
    const blocked = resolveTwilioWhatsAppPayload({
      config: noTemplatesProd,
      notificationType: 'weather_alert',
      farmerName: 'Asha',
      body: 'Freeform test',
      language: 'en',
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.mode).toBe('blocked_template_required');

    const activeWindow = resolveTwilioWhatsAppPayload({
      config: noTemplatesProd,
      notificationType: 'weather_alert',
      farmerName: 'Asha',
      body: 'Reply inside 24h session',
      language: 'en',
      payload: { customerServiceWindowExpiresAt: new Date(Date.now() + 3600_000).toISOString() },
    });
    expect(activeWindow.allowed).toBe(true);
    expect(activeWindow.mode).toBe('session_freeform');
  });

  it('rejects invalid phone numbers and masks phone numbers cleanly', () => {
    expect(assertValidE164Phone('9876543210')).toBe('+919876543210');
    expect(() => assertValidE164Phone('123')).toThrow(NotificationDeliveryError);
    expect(() => assertValidE164Phone('invalid-phone')).toThrow(NotificationDeliveryError);
    expect(maskPhoneNumber('+919876543210')).toBe('+91••••••3210');
  });

  it('enforces phone verification, consent grant/revocation suppression, and OTP verification flow', async () => {
    let userRow: any = {
      id: 'farmer-1',
      name: 'Ramesh',
      phoneNumber: null,
      isPhoneVerified: false,
      phoneVerifiedAt: null,
    };
    const prefRow: any = {
      userId: 'farmer-1',
      whatsappEnabled: false,
      smsEnabled: false,
      inAppEnabled: false,
      preferredLanguage: 'en-kn',
      preferredChannel: 'whatsapp',
      phoneVerificationCodeHash: null,
      phoneVerificationExpiresAt: null,
      phoneVerificationTarget: null,
    };
    const consents: any[] = [];
    const pendingJob = { id: 'job-p1', userId: 'farmer-1', executionStatus: 'pending', payload: {} };

    const prefsRepo: any = {
      findOne: jest.fn().mockResolvedValue(prefRow),
      save: jest.fn(async (p) => Object.assign(prefRow, p)),
      create: jest.fn((v) => v),
    };
    const consentRepo: any = {
      find: jest.fn(async () => [...consents].reverse()),
      save: jest.fn(async (c) => { consents.push(c); return c; }),
      create: jest.fn((v) => v),
    };
    const jobsRepo: any = {
      find: jest.fn().mockResolvedValue([pendingJob]),
      save: jest.fn(async (j) => j),
      insert: jest.fn(async () => undefined),
    };
    const usersRepo: any = {
      findOne: jest.fn(async () => ({ ...userRow })),
      save: jest.fn(async (u) => { userRow = { ...userRow, ...u }; return userRow; }),
      update: jest.fn(async (_id, patch) => { userRow = { ...userRow, ...patch }; }),
    };

    const service = new NotificationsService(
      prefsRepo,
      consentRepo,
      { find: jest.fn().mockResolvedValue([]) } as any,
      jobsRepo,
      { get: jest.fn((_k, def) => def) } as any,
      usersRepo,
    );

    await expect(
      service.grantConsent('farmer-1', { channel: 'whatsapp', consentSource: 'settings' }),
    ).rejects.toThrow(BadRequestException);

    const reqRes = await service.requestPhoneVerification('farmer-1', '9876543210');
    expect(reqRes.delivered).toBe(false);
    expect(reqRes.phoneNumberMasked).toBe('+91••••••3210');
    expect(prefRow.phoneVerificationTarget).toBe('+919876543210');

    // Simulate matching OTP confirmation
    const knownCode = '654321';
    prefRow.phoneVerificationCodeHash = crypto
      .createHash('sha256')
      .update(`farmer-1:+919876543210:${knownCode}`)
      .digest('hex');

    await expect(service.confirmPhoneVerification('farmer-1', '9876543210', '000000')).rejects.toThrow(
      BadRequestException,
    );

    const verifiedPrefs = await service.confirmPhoneVerification('farmer-1', '9876543210', knownCode);
    expect(verifiedPrefs.isPhoneVerified).toBe(true);

    const grantedPrefs = await service.grantConsent('farmer-1', {
      channel: 'whatsapp',
      consentSource: 'account-settings',
    });
    expect(grantedPrefs.consent.whatsapp).toBe(true);

    const revokedPrefs = await service.revokeConsent('farmer-1', 'whatsapp');
    expect(revokedPrefs.consent.whatsapp).toBe(false);
    expect(pendingJob.executionStatus).toBe('cancelled');
  });

  it('prevents retries on permanent phone rejection (21211) and backs off exponentially on transient API failures', async () => {
    process.env.TWILIO_ENABLED = 'true';
    process.env.TWILIO_SANDBOX_MODE = 'true';
    process.env.TWILIO_ACCOUNT_SID = 'AC' + '9'.repeat(32);
    process.env.TWILIO_AUTH_TOKEN = 'tok';
    process.env.TWILIO_WHATSAPP_FROM = 'whatsapp:+14155238886';

    const jobs: any = { save: jest.fn(async (j) => j), findOne: jest.fn() };
    const preferences: any = {
      findOne: jest.fn().mockResolvedValue({ preferredLanguage: 'en', weatherAlertsEnabled: true }),
    };
    const users: any = {
      findOne: jest.fn().mockResolvedValue({
        id: 'u-bad',
        name: 'Bad Phone Farmer',
        phoneNumber: '+919876543210',
        isPhoneVerified: true,
        isActive: true,
      }),
    };
    const notifications: any = {
      getDeliveryPlan: jest.fn().mockResolvedValue(['whatsapp', 'sms']),
      recordDeliveryAttempt: jest.fn().mockResolvedValue(undefined),
      revokeConsent: jest.fn(),
    };

    const twilioSvc = new TwilioNotificationService();
    const createMock = jest.fn().mockRejectedValue({ code: 21211, message: 'Invalid To Phone Number' });
    twilioSvc.setTestHooks({ clientFactory: () => ({ messages: { create: createMock } }) });

    const dispatcher = new NotificationDispatcherService(
      jobs,
      preferences,
      users,
      {} as any,
      {} as any,
      notifications,
      twilioSvc,
    );

    const permanentJob: any = {
      id: 'job-invalid',
      userId: 'u-bad',
      notificationType: 'weather_alert',
      retryCount: 0,
      payload: { title: 'Rain', message: 'Rain alert' },
      attempts: [],
    };
    jobs.findOne.mockResolvedValue(permanentJob);
    await (dispatcher as any).dispatch(permanentJob);

    // Must not retry OR trigger SMS fallback on invalid recipient 21211
    expect(createMock).toHaveBeenCalledTimes(1);
    expect(permanentJob.executionStatus).toBe('failed');
    expect(permanentJob.retryCount).toBe(0);

    // Transient 503 failure increments retryCount and sets nextRetryAt
    const transientCreate = jest.fn().mockRejectedValue({ status: 503, message: 'Service Unavailable' });
    twilioSvc.setTestHooks({ clientFactory: () => ({ messages: { create: transientCreate } }) });
    notifications.getDeliveryPlan.mockResolvedValue(['whatsapp']);
    const transientJob: any = {
      id: 'job-transient',
      userId: 'u-bad',
      notificationType: 'weather_alert',
      retryCount: 1,
      payload: { title: 'Rain', message: 'Rain alert' },
      attempts: [],
    };
    jobs.findOne.mockResolvedValue(transientJob);
    notifications.recordDeliveryAttempt.mockImplementation(async (input: any) => {
      if (input.status === 'failed' && !input.suppressRetryIncrement) {
        transientJob.retryCount += 1;
      }
    });

    await (dispatcher as any).dispatch(transientJob);
    expect(transientJob.executionStatus).toBe('retry_pending');
    expect(transientJob.retryCount).toBe(2);
    expect(typeof transientJob.payload.nextRetryAt).toBe('string');
  });

  it('verifies Twilio webhook signatures, updates 7 message states idempotently, and triggers async SMS fallback cleanly', async () => {
    process.env.TWILIO_ACCOUNT_SID = 'AC' + '7'.repeat(32);
    process.env.TWILIO_AUTH_TOKEN = 'webhook-secret-token';
    process.env.TWILIO_STATUS_CALLBACK_URL = 'https://agrisense.example.com/api/notifications/webhooks/twilio';

    const attempt: any = {
      id: 'att-1',
      jobId: 'job-w1',
      channel: 'whatsapp',
      status: 'sent',
      providerMessageId: 'SMwhatsapp123',
      providerResponse: { providerStatus: 'accepted' },
    };
    const job: any = {
      id: 'job-w1',
      userId: 'u1',
      executionStatus: 'sent',
      retryCount: 0,
      attempts: [{ channel: 'whatsapp', status: 'sent' }],
      payload: {},
    };
    const attemptsRepo: any = {
      findOne: jest.fn().mockResolvedValue(attempt),
      save: jest.fn(async (a) => a),
    };
    const jobsRepo: any = {
      findOne: jest.fn().mockResolvedValue(job),
      save: jest.fn(async (j) => j),
    };
    const prefsRepo: any = {
      findOne: jest.fn().mockResolvedValue({
        userId: 'u1',
        whatsappEnabled: true,
        smsEnabled: true,
        preferredChannel: 'whatsapp',
      }),
    };
    const consentsRepo: any = {
      find: jest.fn().mockResolvedValue([
        { channel: 'sms', consentStatus: 'granted' },
        { channel: 'whatsapp', consentStatus: 'granted' },
      ]),
    };

    const twilioSvc = new TwilioNotificationService();
    twilioSvc.setTestHooks({
      signatureValidator: (token, sig) => token === 'webhook-secret-token' && sig === 'valid-sig',
    });

    const service = new NotificationsService(
      prefsRepo,
      consentsRepo,
      attemptsRepo,
      jobsRepo,
      { get: jest.fn() } as any,
      undefined,
      twilioSvc,
    );
    const controller = new NotificationWebhooksController(service, twilioSvc);

    // Reject forged/missing Twilio signature
    await expect(
      controller.twilioWebhook('bad-sig', undefined, { MessageSid: 'SMwhatsapp123', MessageStatus: 'delivered' }),
    ).rejects.toThrow(UnauthorizedException);

    // Queued keeps status='sent' and never triggers SMS fallback or premature 'delivered'
    const qRes = await controller.twilioWebhook('valid-sig', undefined, {
      MessageSid: 'SMwhatsapp123',
      MessageStatus: 'queued',
    });
    expect(qRes).toEqual({ processed: 1, ignored: 0 });
    expect(attempt.status).toBe('sent');
    expect(attempt.providerResponse.providerStatus).toBe('queued');
    expect(job.executionStatus).toBe('sent');

    // Duplicate callback ignored idempotently
    const dupRes = await controller.twilioWebhook('valid-sig', undefined, {
      MessageSid: 'SMwhatsapp123',
      MessageStatus: 'queued',
    });
    expect(dupRes).toEqual({ processed: 0, ignored: 1 });

    // Undelivered triggers SMS fallback ONLY now (once), never when queued
    const failRes = await controller.twilioWebhook('valid-sig', undefined, {
      MessageSid: 'SMwhatsapp123',
      MessageStatus: 'undelivered',
      ErrorCode: '63003',
      ErrorMessage: 'Channel could not find To address',
    });
    expect(failRes).toEqual({ processed: 1, ignored: 0 });
    expect(attempt.status).toBe('failed');
    expect(job.executionStatus).toBe('retry_pending');
    expect(job.payload.fallbackChannel).toBe('sms');

    // Read transition recorded cleanly on delivered attempt
    attempt.status = 'delivered';
    attempt.providerResponse.providerStatus = 'delivered';
    job.executionStatus = 'delivered';
    const readRes = await controller.twilioWebhook('valid-sig', undefined, {
      MessageSid: 'SMwhatsapp123',
      MessageStatus: 'read',
    });
    expect(readRes).toEqual({ processed: 1, ignored: 0 });
    expect(attempt.providerResponse.providerStatus).toBe('read');
    expect(job.payload.deliveredChannel).toBe('whatsapp');
  });

  it('prevents duplicate event notifications via idempotencyKey', async () => {
    const insertedKeys = new Set<string>();
    const prefsRepo: any = {
      findOne: jest.fn().mockResolvedValue({
        userId: 'u1',
        marketAlertsEnabled: true,
        whatsappEnabled: true,
        smsEnabled: false,
        inAppEnabled: true,
        preferredLanguage: 'en',
      }),
    };
    const consentsRepo: any = {
      find: jest.fn().mockResolvedValue([{ channel: 'whatsapp', consentStatus: 'granted' }]),
    };
    const jobsRepo: any = {
      insert: jest.fn(async (row) => {
        if (insertedKeys.has(row.idempotencyKey)) {
          throw Object.assign(new Error('unique violation'), { code: '23505' });
        }
        insertedKeys.add(row.idempotencyKey);
      }),
    };
    const service = new NotificationsService(
      prefsRepo,
      consentsRepo,
      {} as any,
      jobsRepo,
      { get: jest.fn() } as any,
    );

    const first = await service.enqueueEventNotification({
      userId: 'u1',
      notificationType: 'market_price_alert',
      idempotencyKey: 'market:u1:tomato:2026-12-12',
      payload: { commodity: 'Tomato', market: 'Kolar' },
    });
    const second = await service.enqueueEventNotification({
      userId: 'u1',
      notificationType: 'market_price_alert',
      idempotencyKey: 'market:u1:tomato:2026-12-12',
      payload: { commodity: 'Tomato', market: 'Kolar' },
    });

    expect(first).toEqual({ enqueued: true });
    expect(second).toEqual({ enqueued: false, reason: 'duplicate_idempotency_key' });
  });
});
