import { UnauthorizedException } from '@nestjs/common';
import { DailyDigestSchedulerService } from './daily-digest-scheduler.service';
import { NotificationDispatcherService, normalizeE164Phone } from './notification-dispatcher.service';
import { NotificationEventsService } from './notification-events.service';
import { NotificationWebhooksController } from './notification-webhooks.controller';
import { NotificationsService } from './notifications.service';

describe('A10-12 Notification Triggers, Fallbacks, Consent, Idempotency & Webhooks', () => {
  afterEach(() => {
    delete process.env.NOTIFICATION_WEBHOOK_SECRET;
    jest.restoreAllMocks();
  });

  it('normalizes E.164 Indian and international phone numbers', () => {
    expect(normalizeE164Phone('9876543210')).toBe('+919876543210');
    expect(normalizeE164Phone('09876543210')).toBe('+919876543210');
    expect(normalizeE164Phone('+1 (415) 555-2671')).toBe('+14155552671');
  });

  it('falls back from WhatsApp to SMS cleanly and increments retryCount only once when both fail', async () => {
    const jobs: any = { save: jest.fn(async (j) => j), findOne: jest.fn() };
    const preferences: any = { findOne: jest.fn().mockResolvedValue({ preferredLanguage: 'en', weatherAlertsEnabled: true }) };
    const users: any = { findOne: jest.fn().mockResolvedValue({ id: 'u1', name: 'Asha', phoneNumber: '9876543210', isActive: true }) };
    const events: any = { find: jest.fn() };
    const profiles: any = { findOne: jest.fn() };
    const notifications: any = {
      getDeliveryPlan: jest.fn().mockResolvedValue(['whatsapp', 'sms']),
      recordDeliveryAttempt: jest.fn(async (input) => {
        if (input.status === 'failed' && !input.suppressRetryIncrement) {
          job.retryCount += 1;
          job.executionStatus = 'retry_pending';
        } else if (input.status !== 'failed') {
          job.executionStatus = input.status;
        }
      }),
    };

    const dispatcher = new NotificationDispatcherService(jobs, preferences, users, events, profiles, notifications);

    // Case 1: WhatsApp fails, SMS succeeds -> retryCount stays 0, executionStatus = sent
    let job: any = {
      id: 'job-wa-sms',
      userId: 'u1',
      notificationType: 'weather_alert',
      retryCount: 0,
      payload: { title: 'Heavy Rain', message: 'Rain forecast 45mm' },
    };
    jobs.findOne.mockResolvedValue(job);
    const sendMock = jest
      .fn()
      .mockRejectedValueOnce(new Error('WhatsApp 24h window closed'))
      .mockResolvedValueOnce({ id: 'SM123', response: { sid: 'SM123' } });
    (dispatcher as any).send = sendMock;

    await (dispatcher as any).dispatch(job);

    expect(sendMock).toHaveBeenCalledTimes(2);
    expect(sendMock.mock.calls[0][0]).toBe('whatsapp');
    expect(sendMock.mock.calls[1][0]).toBe('sms');
    expect(sendMock.mock.calls[1][2]).toContain('Heavy Rain');
    expect(job.executionStatus).toBe('sent');
    expect(job.retryCount).toBe(0);

    // Case 2: Both WhatsApp and SMS fail -> retryCount increments ONCE (not +2), nextRetryAt stamped
    const job2: any = {
      id: 'job-both-fail',
      userId: 'u1',
      notificationType: 'disease_alert',
      retryCount: 0,
      payload: { predictedCrop: 'Tomato', predictedCondition: 'Late Blight', confidenceTier: 'UNCERTAIN_LOW_CONFIDENCE' },
    };
    job = Object.assign(job, job2);
    notifications.recordDeliveryAttempt.mockImplementation(async (input: any) => {
      if (input.status === 'failed' && !input.suppressRetryIncrement) {
        job2.retryCount += 1;
      }
    });
    jobs.findOne.mockResolvedValue(job2);
    (dispatcher as any).send = jest.fn().mockRejectedValue(new Error('Network down'));

    await (dispatcher as any).dispatch(job2);

    expect(job2.retryCount).toBe(1);
    expect(job2.executionStatus).toBe('retry_pending');
    expect(typeof job2.payload.nextRetryAt).toBe('string');
  });

  it('delivers event notifications via in_app cleanly when external consent is absent (no bogus retry failure)', async () => {
    const jobs: any = { save: jest.fn(async (j) => j), findOne: jest.fn() };
    const preferences: any = {
      findOne: jest.fn().mockResolvedValue({ preferredLanguage: 'en', marketAlertsEnabled: true, inAppEnabled: true }),
    };
    const users: any = { findOne: jest.fn().mockResolvedValue({ id: 'u2', name: 'Ravi', phoneNumber: null, isActive: true }) };
    const notifications: any = {
      getDeliveryPlan: jest.fn().mockResolvedValue([]),
      recordDeliveryAttempt: jest.fn().mockResolvedValue(undefined),
    };
    const dispatcher = new NotificationDispatcherService(jobs, preferences, users, {} as any, {} as any, notifications);

    let job: any = {
      id: 'job-inapp',
      userId: 'u2',
      notificationType: 'marketplace_new_order',
      retryCount: 0,
      payload: { message: 'New order ORD-101' },
    };
    await (dispatcher as any).dispatch(job);

    expect(notifications.recordDeliveryAttempt).toHaveBeenCalledWith(
      expect.objectContaining({ channel: 'in_app', status: 'delivered', suppressRetryIncrement: true }),
    );
    expect(job.executionStatus).toBe('delivered');
    expect(job.retryCount).toBe(0);
  });

  it('skips unconsented daily digests and enqueues due/overdue crop activity reminders with idempotency', async () => {
    const prefsRepo: any = {
      find: jest.fn().mockResolvedValue([
        { userId: 'u-no-consent', dailyDigestEnabled: true, cropRemindersEnabled: true, whatsappEnabled: false, smsEnabled: false, inAppEnabled: true, deliveryTime: '08:00', timezone: 'Asia/Kolkata' },
        { userId: 'u-sms', dailyDigestEnabled: true, cropRemindersEnabled: true, whatsappEnabled: false, smsEnabled: true, inAppEnabled: true, deliveryTime: '08:00', timezone: 'Asia/Kolkata' },
      ]),
    };
    const inserted: any[] = [];
    const jobsRepo: any = {
      insert: jest.fn(async (row) => {
        if (inserted.some((r) => r.idempotencyKey === row.idempotencyKey)) {
          throw Object.assign(new Error('duplicate'), { code: '23505' });
        }
        inserted.push(row);
      }),
    };
    const usersRepo: any = {
      find: jest.fn().mockResolvedValue([
        { id: 'u-no-consent', phoneNumber: '9999999999', isActive: true },
        { id: 'u-sms', phoneNumber: '9876543210', isActive: true },
      ]),
    };
    const profilesRepo: any = { findOne: jest.fn().mockResolvedValue({ id: 'prof-sms' }) };
    const eventsRepo: any = {
      find: jest.fn().mockResolvedValue([
        { id: 'e1', taskName: 'Apply Irrigation', eventDate: '2026-12-07', isCompleted: false },
        { id: 'e2', taskName: 'Scout Aphids', eventDate: '2026-12-09', isCompleted: false },
      ]),
    };

    const scheduler = new DailyDigestSchedulerService(prefsRepo, jobsRepo, usersRepo, eventsRepo, profilesRepo);
    const nowIstMorning = new Date('2026-12-09T03:00:00Z'); // 08:30 IST on 2026-12-09

    const digestCount1 = await scheduler.enqueueDueDigests(nowIstMorning);
    const digestCount2 = await scheduler.enqueueDueDigests(nowIstMorning);
    expect(digestCount1).toBe(1);
    expect(digestCount2).toBe(0);

    const reminderCount = await scheduler.enqueueDueCropReminders(nowIstMorning);
    expect(reminderCount).toBe(1);
    expect(inserted.find((r) => r.notificationType === 'crop_reminder')?.payload).toMatchObject({
      overdueCount: 1,
      dueTodayCount: 1,
    });
  });

  it('subscribes to weather.alert.triggered and disease.detected events respecting category preferences and uncertainty', async () => {
    const handlers = new Map<string, any>();
    const eventBus: any = {
      subscribe: jest.fn((type, handler) => handlers.set(type, handler)),
    };
    const notifications: any = {
      enqueueEventNotification: jest.fn().mockResolvedValue({ enqueued: true }),
    };

    const eventsService = new NotificationEventsService(notifications, eventBus);
    eventsService.onModuleInit();

    await handlers.get('weather.alert.triggered')({
      payload: {
        userId: 'u1',
        parcelId: 'p1',
        alertType: 'heavy_rain',
        title: 'Heavy Rainfall Forecast',
        message: '42 mm expected',
        observedDateIst: '2026-12-09',
      },
    });
    expect(notifications.enqueueEventNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'u1',
        notificationType: 'weather_alert',
        idempotencyKey: 'weather-alert:u1:p1:heavy_rain:2026-12-09',
      }),
    );

    // Uncertain low-confidence healthy prediction still emits cautious screening notice
    await handlers.get('disease.detected')({
      payload: {
        userId: 'u1',
        farmerCropId: 'c1',
        cropName: 'Tomato',
        prediction: {
          predicted_crop: 'Tomato',
          predicted_condition: 'Healthy',
          is_healthy: true,
          confidence_score: 0.45,
          confidence_tier: 'UNCERTAIN_LOW_CONFIDENCE',
        },
      },
    });
    expect(notifications.enqueueEventNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        notificationType: 'disease_alert',
        payload: expect.objectContaining({
          isConfirmedDiagnosis: false,
          message: expect.stringContaining('Do NOT treat as confirmed diagnosis'),
        }),
      }),
    );
  });

  it('verifies webhook secret and updates attempt/job delivery status on Meta & Twilio callbacks', async () => {
    process.env.NOTIFICATION_WEBHOOK_SECRET = 'super-webhook-secret';
    const attempt: any = { id: 'a1', jobId: 'j1', status: 'sent', providerMessageId: 'wamid.123' };
    let job: any = { id: 'j1', executionStatus: 'sent', retryCount: 0 };
    const attemptsRepo: any = { findOne: jest.fn().mockResolvedValue(attempt), save: jest.fn(async (x) => x) };
    const jobsRepo: any = { findOne: jest.fn().mockResolvedValue(job), save: jest.fn(async (x) => x) };

    const service = new NotificationsService({} as any, {} as any, attemptsRepo, jobsRepo, { get: jest.fn() } as any);
    const controller = new NotificationWebhooksController(service);

    await expect(controller.whatsappWebhook('wrong-secret', {})).rejects.toThrow(UnauthorizedException);

    const res = await controller.whatsappWebhook('super-webhook-secret', {
      entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.123', status: 'delivered' }] } }] }],
    });
    expect(res).toEqual({ processed: 1, ignored: 0 });
    expect(attempt.status).toBe('delivered');
    expect(job.executionStatus).toBe('delivered');
  });
});
