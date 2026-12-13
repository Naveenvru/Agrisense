import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { NotificationPreferences } from './notification-preferences.entity';
import { NotificationJob } from './notification-job.entity';
import { User } from '../users/user.entity';
import { CalendarEvent } from '../calendar/calendar-event.entity';
import { FarmerProfile } from '../farmer-profiles/farmer-profile.entity';
import { formatEventDate } from './notification-templates';

@Injectable()
export class DailyDigestSchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DailyDigestSchedulerService.name);
  private timer?: ReturnType<typeof setInterval>;

  constructor(
    @InjectRepository(NotificationPreferences) private readonly preferences: Repository<NotificationPreferences>,
    @InjectRepository(NotificationJob) private readonly jobs: Repository<NotificationJob>,
    @Optional() @InjectRepository(User) private readonly users?: Repository<User>,
    @Optional() @InjectRepository(CalendarEvent) private readonly events?: Repository<CalendarEvent>,
    @Optional() @InjectRepository(FarmerProfile) private readonly profiles?: Repository<FarmerProfile>,
  ) {}

  onModuleInit() {
    if (process.env.NOTIFICATION_SCHEDULER_ENABLED === 'false') return;
    const pollMs = Math.max(15_000, Number(process.env.NOTIFICATION_SCHEDULER_POLL_MS || 60_000));
    void this.safeRunScheduledPass();
    this.timer = setInterval(() => void this.safeRunScheduledPass(), pollMs);
    this.timer.unref?.();
  }

  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  async enqueueDueDigests(now = new Date()): Promise<number> {
    const eligible = await this.preferences.find({ where: { dailyDigestEnabled: true } });
    if (!eligible.length) return 0;

    const usersById = new Map<string, User>();
    if (this.users && typeof this.users.find === 'function') {
      const userRows = await this.users.find({
        where: { id: In(eligible.map((p) => p.userId)) },
        select: { id: true, phoneNumber: true, isPhoneVerified: true, isActive: true },
      });
      for (const u of userRows) usersById.set(u.id, u);
    }

    let enqueued = 0;
    for (const pref of eligible) {
      const hasExternalPref = Boolean(pref.whatsappEnabled || pref.smsEnabled);
      if (!hasExternalPref && !pref.inAppEnabled) continue;

      if (usersById.size > 0) {
        const user = usersById.get(pref.userId);
        if (!user || user.isActive === false) continue;
        // Daily external digest only applies when external delivery is consented & reachable;
        // do not generate recurring failed jobs for unconsented users without verified phone numbers.
        if (!hasExternalPref || !user.phoneNumber || user.isPhoneVerified === false) continue;
      }

      const local = this.getLocalClock(now, pref.timezone);
      if (!local || `${local.hour}:${local.minute}` < pref.deliveryTime) continue;
      const key = `${pref.userId}:daily-digest:${local.date}`;
      try {
        await this.jobs.insert({
          userId: pref.userId,
          notificationType: 'daily_digest',
          scheduledAt: now,
          executionStatus: 'pending',
          retryCount: 0,
          idempotencyKey: key,
          attempts: [],
        });
        enqueued++;
      } catch (error) {
        // PostgreSQL unique violation means another poll/instance already queued this local day.
        if ((error as { code?: string })?.code !== '23505') this.logger.error(`Could not enqueue digest for user ${pref.userId}`);
      }
    }
    return enqueued;
  }

  async enqueueDueCropReminders(now = new Date()): Promise<number> {
    if (!this.events || !this.profiles) return 0;
    const eligible = await this.preferences.find({ where: { cropRemindersEnabled: true } });
    if (!eligible.length) return 0;

    const usersById = new Map<string, User>();
    if (this.users && typeof this.users.find === 'function') {
      const userRows = await this.users.find({
        where: { id: In(eligible.map((p) => p.userId)) },
        select: { id: true, phoneNumber: true, isPhoneVerified: true, isActive: true },
      });
      for (const u of userRows) usersById.set(u.id, u);
    }

    let enqueued = 0;
    for (const pref of eligible) {
      const hasExternal = Boolean(pref.whatsappEnabled || pref.smsEnabled);
      if (!hasExternal && !pref.inAppEnabled) continue;
      if (usersById.size > 0) {
        const user = usersById.get(pref.userId);
        if (!user || user.isActive === false) continue;
        if (!hasExternal || !user.phoneNumber || user.isPhoneVerified === false) continue;
      }

      const local = this.getLocalClock(now, pref.timezone);
      if (!local || `${local.hour}:${local.minute}` < pref.deliveryTime) continue;

      const profile = await this.profiles.findOne({ where: { userId: pref.userId } });
      if (!profile) continue;

      const pendingEvents = await this.events.find({
        where: {
          farmerCrop: { parcel: { farmerProfileId: profile.id } },
          isCompleted: false,
          isCancelled: false,
          isSuperseded: false,
        },
        order: { eventDate: 'ASC' },
        take: 25,
      });

      const dueOrOverdue = pendingEvents.filter((event) => formatEventDate(event.eventDate) <= local.date);
      if (!dueOrOverdue.length) continue;

      const overdueCount = dueOrOverdue.filter((e) => formatEventDate(e.eventDate) < local.date).length;
      const dueTodayCount = dueOrOverdue.length - overdueCount;
      const previewTasks = dueOrOverdue
        .slice(0, 3)
        .map((e) => `${e.taskName} (${formatEventDate(e.eventDate)})`)
        .join(', ');
      const message = `${overdueCount} overdue and ${dueTodayCount} due-today farm task(s): ${previewTasks}`;

      try {
        await this.jobs.insert({
          userId: pref.userId,
          notificationType: 'crop_reminder',
          scheduledAt: now,
          executionStatus: 'pending',
          retryCount: 0,
          idempotencyKey: `${pref.userId}:crop-reminder:${local.date}`,
          payload: {
            message,
            overdueCount,
            dueTodayCount,
            date: local.date,
          },
          attempts: [],
        });
        enqueued++;
      } catch (error) {
        if ((error as { code?: string })?.code !== '23505') {
          this.logger.error(`Could not enqueue crop reminder for user ${pref.userId}`);
        }
      }
    }
    return enqueued;
  }

  private async safeRunScheduledPass() {
    try {
      await this.enqueueDueDigests();
      await this.enqueueDueCropReminders();
    } catch (error) {
      this.logger.error('Daily digest scheduling pass failed', error instanceof Error ? error.stack : undefined);
    }
  }

  private getLocalClock(date: Date, timezone: string) {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
      const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
      return { date: `${values.year}-${values.month}-${values.day}`, hour: values.hour, minute: values.minute };
    } catch { return null; }
  }
}
