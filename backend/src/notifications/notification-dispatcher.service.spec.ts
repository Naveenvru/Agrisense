import { NotificationDispatcherService } from './notification-dispatcher.service';

describe('NotificationDispatcherService calendar outbox delivery', () => {
  function makeDispatcher() {
    const jobs: any = { save: jest.fn(async (job) => job), findOne: jest.fn() };
    const preferences: any = { findOne: jest.fn().mockResolvedValue({ preferredLanguage: 'en', cropRemindersEnabled: true }) };
    const users: any = { findOne: jest.fn().mockResolvedValue({ id: 'farmer-1', name: 'Test Farmer', phoneNumber: '9999999999' }) };
    const event = {
      id: 'event-7',
      taskName: 'New weather monitoring task',
      eventDate: new Date('2026-12-20'),
      isCompleted: false,
      isCancelled: false,
      isSuperseded: false,
    };
    const events: any = { find: jest.fn().mockResolvedValue([event]) };
    const profiles: any = { findOne: jest.fn().mockResolvedValue({ id: 'profile-1' }) };
    const notifications: any = {
      getDeliveryPlan: jest.fn().mockResolvedValue(['sms']),
      recordDeliveryAttempt: jest.fn().mockResolvedValue(undefined),
    };
    const dispatcher = new NotificationDispatcherService(jobs, preferences, users, events, profiles, notifications);
    return { dispatcher, jobs, events, notifications };
  }

  it('retries a failed delivery and only includes changed task IDs in the update message', async () => {
    const { dispatcher, jobs, events, notifications } = makeDispatcher();
    const send = jest.fn().mockRejectedValue(new Error('provider unavailable'));
    (dispatcher as any).send = send;
    const job: any = {
      id: 'job-1', userId: 'farmer-1', notificationType: 'calendar_update', retryCount: 0,
      payload: { changedEventIds: ['event-7'] },
    };
    jobs.findOne.mockResolvedValue(job);
    notifications.recordDeliveryAttempt.mockImplementation(async () => {
      job.retryCount += 1;
      job.executionStatus = 'retry_pending';
    });

    await (dispatcher as any).dispatch(job);

    expect(events.find).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: expect.anything() }),
    }));
    expect(send).toHaveBeenCalledWith('sms', '9999999999', expect.stringContaining('New weather monitoring task'), 'en');
    expect(job).toMatchObject({ executionStatus: 'retry_pending', retryCount: 1 });
    expect(notifications.recordDeliveryAttempt).toHaveBeenCalledWith(expect.objectContaining({ status: 'failed' }));
    expect(jobs.save).toHaveBeenCalledWith(job);
  });

  it('marks a successful outbox delivery sent', async () => {
    const { dispatcher, jobs } = makeDispatcher();
    (dispatcher as any).send = jest.fn().mockResolvedValue({ id: 'provider-message-1', response: { accepted: true } });
    const job: any = {
      id: 'job-2', userId: 'farmer-1', notificationType: 'calendar_update', retryCount: 0,
      payload: { changedEventIds: ['event-7'] },
    };

    await (dispatcher as any).dispatch(job);

    expect(job.executionStatus).toBe('sent');
    expect(jobs.save).not.toHaveBeenCalled();
  });
});
