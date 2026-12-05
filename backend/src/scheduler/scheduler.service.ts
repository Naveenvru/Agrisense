import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ScheduledJob, JobStatus } from './scheduler.types';

type SchedulerExecutorResult = void | { partialFailure?: string };

/**
 * SchedulerService
 *
 * The job registry and execution coordinator for the AgriSense scheduler.
 *
 * Phase 8.7: Job registration and status tracking only.
 *            NO actual Cron execution — that requires @nestjs/schedule.
 *
 * Phase 8.8 (Scheduler Activation):
 *   1. Install @nestjs/schedule
 *   2. Add ScheduleModule.forRoot() to AppModule
 *   3. Decorate job methods with @Cron(SCHEDULER_CONSTANTS.CRON.EVERY_30_MINUTES)
 *   4. No other changes needed
 *
 * Future jobs
 * ────────────
 * weather_collect      — every 30 min
 * market_collect       — every 6 hours
 * government_collect   — daily
 * data_cleanup         — weekly
 * archive_raw          — daily
 * generate_reports     — daily
 */
@Injectable()
export class SchedulerService implements OnModuleDestroy {
  private readonly logger = new Logger(SchedulerService.name);

  private readonly jobs = new Map<string, ScheduledJob>();
  private readonly jobStats = new Map<string, JobStatus>();
  private readonly executors = new Map<string, () => Promise<SchedulerExecutorResult>>();
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly running = new Set<string>();

  /**
   * Register a job definition.
   * Phase 8.8 will pick these up and wire them to @Cron decorators.
   */
  register(job: ScheduledJob): void {
    this.jobs.set(job.name, job);
    this.jobStats.set(job.name, {
      name: job.name,
      enabled: job.enabled,
      totalRuns: 0,
      successCount: 0,
      failureCount: 0,
      retryCount: 0,
      partialFailureCount: 0,
    });

    this.logger.log(
      `Job registered: "${job.name}" | cron=${job.cronExpression} | enabled=${job.enabled}`,
    );
  }

  registerExecutor(jobName: string, executor: () => Promise<SchedulerExecutorResult>, intervalMs: number): void {
    this.executors.set(jobName, executor);
    if (this.timers.has(jobName)) return;
    const timer = setInterval(() => void this.runWithRetry(jobName), intervalMs);
    this.timers.set(jobName, timer);
    const stat = this.jobStats.get(jobName);
    if (stat) stat.nextRunAt = new Date(Date.now() + intervalMs);
  }

  async runNow(jobName: string): Promise<void> {
    await this.runWithRetry(jobName);
  }

  private async runWithRetry(jobName: string): Promise<void> {
    const job = this.jobs.get(jobName);
    const executor = this.executors.get(jobName);
    if (!job?.enabled || !executor || this.running.has(jobName)) return;
    this.running.add(jobName);
    this.markStarted(jobName);
    try {
      const retries = this.boundedInteger(process.env.SCHEDULER_MAX_RETRIES, 3, 0, 5);
      const backoffMs = this.boundedInteger(process.env.SCHEDULER_RETRY_BACKOFF_MS, 1000, 100, 15000);
      let lastError: unknown;
      let executionResult: SchedulerExecutorResult = undefined;
      let succeeded = false;
      let retryCount = 0;
      for (let attempt = 0; attempt <= retries; attempt++) {
        try {
          executionResult = await executor();
          lastError = undefined;
          succeeded = true;
          retryCount = attempt;
          break;
        } catch (error) {
          lastError = error;
          if (attempt < retries) {
            retryCount = attempt + 1;
            const delay = Math.min(30000, backoffMs * 2 ** attempt);
            await new Promise((resolve) => setTimeout(resolve, delay));
          } else {
            retryCount = attempt;
          }
        }
      }
      const stat = this.jobStats.get(jobName);
      if (stat) stat.retryCount = retryCount;
      if (!succeeded) throw lastError ?? new Error('Scheduled job failed without an error value.');
      this.markSuccess(jobName);
      if (executionResult?.partialFailure) {
        this.markPartialFailure(jobName, executionResult.partialFailure);
      }
    } catch (error: any) {
      this.logger.error(`Scheduled job "${jobName}" failed: ${error?.message || error}`);
      this.markFailure(jobName, error?.message || String(error));
    } finally {
      this.running.delete(jobName);
    }
  }

  private boundedInteger(value: string | undefined, fallback: number, min: number, max: number): number {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.max(min, Math.min(max, Math.floor(parsed)));
  }

  onModuleDestroy(): void {
    for (const timer of this.timers.values()) clearInterval(timer);
    this.timers.clear();
  }

  /**
   * Return status snapshots for all registered jobs.
   */
  getAllStatus(): JobStatus[] {
    return Array.from(this.jobStats.values());
  }

  /**
   * Return status for a specific job.
   */
  getStatus(jobName: string): JobStatus | undefined {
    return this.jobStats.get(jobName);
  }

  /**
   * Mark a job as having just started.
   */
  markStarted(jobName: string): void {
    const stat = this.jobStats.get(jobName);
    if (stat) {
      stat.lastRunAt = new Date();
      stat.totalRuns++;
    }
  }

  /**
   * Mark a job as having succeeded.
   */
  markSuccess(jobName: string): void {
    const stat = this.jobStats.get(jobName);
    if (stat) {
      stat.lastSuccessAt = new Date();
      stat.successCount++;
    }
  }

  /**
   * Mark a job as having failed.
   */
  markFailure(jobName: string, error?: string): void {
    const stat = this.jobStats.get(jobName);
    if (stat) {
      stat.lastFailureAt = new Date();
      stat.failureCount++;
      stat.lastError = error;
    }
  }

  markPartialFailure(jobName: string, error: string): void {
    const stat = this.jobStats.get(jobName);
    if (stat) {
      stat.partialFailureCount = (stat.partialFailureCount ?? 0) + 1;
      stat.lastPartialFailure = error;
    }
  }

  getStatusSnapshot(): JobStatus[] {
    return this.getAllStatus().map((status) => ({
      ...status,
      running: this.running.has(status.name),
    }));
  }

  /**
   * Enable or disable a registered job.
   */
  setEnabled(jobName: string, enabled: boolean): void {
    const job = this.jobs.get(jobName);
    const stat = this.jobStats.get(jobName);

    if (job) job.enabled = enabled;
    if (stat) stat.enabled = enabled;

    this.logger.log(`Job "${jobName}" ${enabled ? 'enabled' : 'disabled'}`);
  }
}
