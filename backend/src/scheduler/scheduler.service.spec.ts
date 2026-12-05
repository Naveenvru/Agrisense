import { SchedulerService } from './scheduler.service';

describe('SchedulerService', () => {
  afterEach(() => {
    delete process.env.SCHEDULER_MAX_RETRIES;
    delete process.env.SCHEDULER_RETRY_BACKOFF_MS;
  });

  it('retries a failed job and exposes safe status', async () => {
    process.env.SCHEDULER_MAX_RETRIES = '2';
    process.env.SCHEDULER_RETRY_BACKOFF_MS = '1';
    const service = new SchedulerService();
    let attempts = 0;
    service.register({
      name: 'test-job',
      description: 'test',
      cronExpression: 'daily',
      priority: 1,
      enabled: true,
      timeoutMs: 1000,
      maxConcurrency: 1,
    });
    service.registerExecutor('test-job', async () => {
      attempts++;
      if (attempts < 2) throw new Error('temporary failure');
    }, 60_000);

    await service.runNow('test-job');

    expect(attempts).toBe(2);
    expect(service.getStatusSnapshot()[0]).toMatchObject({
      totalRuns: 1,
      successCount: 1,
      failureCount: 0,
      retryCount: 1,
      running: false,
    });
    service.onModuleDestroy();
  });

  it('records partial provider failures without retrying unrelated work', async () => {
    const service = new SchedulerService();
    service.register({
      name: 'partial-job',
      description: 'test',
      cronExpression: 'daily',
      priority: 1,
      enabled: true,
      timeoutMs: 1000,
      maxConcurrency: 1,
    });
    service.registerExecutor('partial-job', async () => ({
      partialFailure: 'weather failures=0; market failures=2',
    }), 60_000);

    await service.runNow('partial-job');

    expect(service.getStatusSnapshot()[0]).toMatchObject({
      successCount: 1,
      failureCount: 0,
      partialFailureCount: 1,
      lastPartialFailure: 'weather failures=0; market failures=2',
    });
    service.onModuleDestroy();
  });

  it('prevents overlapping executions', async () => {
    const service = new SchedulerService();
    let resolve!: () => void;
    const pending = new Promise<void>((done) => { resolve = done; });
    let executions = 0;
    service.register({
      name: 'locked-job',
      description: 'test',
      cronExpression: 'daily',
      priority: 1,
      enabled: true,
      timeoutMs: 1000,
      maxConcurrency: 1,
    });
    service.registerExecutor('locked-job', async () => {
      executions++;
      await pending;
    }, 60_000);

    const first = service.runNow('locked-job');
    await new Promise((done) => setTimeout(done, 5));
    await service.runNow('locked-job');
    resolve();
    await first;

    expect(executions).toBe(1);
    service.onModuleDestroy();
  });
});
