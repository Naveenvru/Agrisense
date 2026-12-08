import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { CalendarEvent } from './calendar-event.entity';
import { CalendarRevision } from './calendar-revision.entity';
import { CalendarUpdateRequest } from './calendar-update-request.entity';
import { FarmerCrop } from '../farmer-crops/farmer-crop.entity';
import { NotificationJob } from '../notifications/notification-job.entity';
import { NotificationPreferences } from '../notifications/notification-preferences.entity';

export type CalendarUpdateMode = 'append' | 'replace-ai-pending';

export interface CalendarTaskCandidate {
  eventDate: Date | string;
  taskName: string;
  taskDescription?: string | null;
  generatedByAi?: boolean;
  generatedByWeather?: boolean;
  sourceConditionId?: string | null;
}

export interface CalendarTaskUpdateInput {
  farmerId: string;
  farmerCropId: string;
  expectedRevision?: number;
  idempotencyKey: string;
  sourceModule: string;
  sourceEventId?: string | null;
  reason: string;
  generationMethod: string;
  evidence?: Record<string, unknown>;
  tasks: CalendarTaskCandidate[];
  mode?: CalendarUpdateMode;
  notify?: boolean;
}

export interface CalendarTaskUpdateResult {
  added: number;
  updatedTasks: number;
  superseded: number;
  revisionNumber: number;
  revisionId: string | null;
  duplicate: boolean;
  unchanged: boolean;
}

interface CropRow {
  id: string;
  farmerId: string;
  parcelId: string;
  cropId: string;
  calendarRevision: number;
  sowingDate: string | null;
  expectedHarvestDate: string | null;
  durationDays: number | null;
}

@Injectable()
export class CalendarPersistenceService {
  private readonly logger = new Logger(CalendarPersistenceService.name);

  constructor(private readonly dataSource: DataSource) {}

  async readState(farmerCropId: string, farmerId: string): Promise<{
    revision: number;
    events: CalendarEvent[];
  }> {
    const runner = this.dataSource.createQueryRunner();
    await runner.connect();
    try {
      await runner.startTransaction('REPEATABLE READ');
      const crop = await this.getOwnedCrop(runner.manager, farmerCropId, farmerId, false);
      const events = await runner.manager.getRepository(CalendarEvent).find({
        where: { farmerCropId },
        order: { eventDate: 'ASC', id: 'ASC' },
      });
      await runner.commitTransaction();
      return { revision: crop.calendarRevision, events };
    } catch (error) {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      throw error;
    } finally {
      await runner.release();
    }
  }

  async findCompletedRequest(
    farmerCropId: string,
    farmerId: string,
    idempotencyKey: string,
  ): Promise<CalendarTaskUpdateResult | null> {
    const crop = await this.getOwnedCrop(this.dataSource.manager, farmerCropId, farmerId, false);
    const request = await this.dataSource.getRepository(CalendarUpdateRequest).findOne({
      where: { farmerCropId, idempotencyKey },
    });
    if (!request || (request.status !== 'committed' && request.status !== 'unchanged')) return null;
    const revision = request.revisionId
      ? await this.dataSource.getRepository(CalendarRevision).findOne({ where: { id: request.revisionId } })
      : null;
    const changes = revision?.changedTasks ?? {};
    return {
      added: request.status === 'committed' && Array.isArray((changes as any).added) ? (changes as any).added.length : 0,
      updatedTasks: request.status === 'committed' && Array.isArray((changes as any).updated) ? (changes as any).updated.length : 0,
      superseded: request.status === 'committed' && Array.isArray((changes as any).superseded) ? (changes as any).superseded.length : 0,
      revisionNumber: revision?.revisionNumber ?? crop.calendarRevision,
      revisionId: request.revisionId,
      duplicate: true,
      unchanged: request.status === 'unchanged',
    };
  }

  async applyTasks(input: CalendarTaskUpdateInput): Promise<CalendarTaskUpdateResult> {
    validateRequest(input);
    const normalizedTasks = normalizeCandidates(input.tasks);
    const runner = this.dataSource.createQueryRunner();
    let ownedCycleValidated = false;
    await runner.connect();
    try {
      await runner.startTransaction('READ COMMITTED');
      const crop = await this.getOwnedCrop(runner.manager, input.farmerCropId, input.farmerId, true);
      ownedCycleValidated = true;

      const requests = runner.manager.getRepository(CalendarUpdateRequest);
      let request = await requests.findOne({
        where: { farmerCropId: input.farmerCropId, idempotencyKey: input.idempotencyKey },
        lock: { mode: 'pessimistic_write' },
      });
      if (request?.status === 'committed') {
        const priorRevision = request.revisionId
          ? await runner.manager.getRepository(CalendarRevision).findOne({ where: { id: request.revisionId } })
          : null;
        const changes = priorRevision?.changedTasks ?? {};
        await runner.commitTransaction();
        return {
          added: Array.isArray((changes as any).added) ? (changes as any).added.length : 0,
          updatedTasks: Array.isArray((changes as any).updated) ? (changes as any).updated.length : 0,
          superseded: Array.isArray((changes as any).superseded) ? (changes as any).superseded.length : 0,
          revisionNumber: priorRevision?.revisionNumber ?? crop.calendarRevision,
          revisionId: request.revisionId,
          duplicate: true,
          unchanged: false,
        };
      }
      if (request?.status === 'unchanged') {
        const priorRevision = request.revisionId
          ? await runner.manager.getRepository(CalendarRevision).findOne({ where: { id: request.revisionId } })
          : null;
        await runner.commitTransaction();
        return {
          added: 0,
          updatedTasks: 0,
          superseded: 0,
          revisionNumber: priorRevision?.revisionNumber ?? crop.calendarRevision,
          revisionId: request.revisionId,
          duplicate: true,
          unchanged: true,
        };
      }

      if (input.expectedRevision !== undefined && crop.calendarRevision !== input.expectedRevision) {
        throw new ConflictException('Calendar changed while this update was being prepared. Reload and retry against the latest revision.');
      }
      this.validateTaskBoundaries(crop, normalizedTasks);
      if (request?.status === 'processing') {
        throw new ConflictException('An update with this idempotency key is already processing.');
      }
      if (request) {
        request.status = 'processing';
        request.attemptCount += 1;
        request.lastError = null;
        request.revisionId = null;
      } else {
        request = requests.create({
          farmerId: input.farmerId,
          farmerCropId: input.farmerCropId,
          idempotencyKey: input.idempotencyKey,
          sourceModule: input.sourceModule,
          sourceEventId: input.sourceEventId ?? null,
          status: 'processing',
          attemptCount: 1,
          revisionId: null,
          lastError: null,
        });
      }
      request = await requests.save(request);

      const eventsRepository = runner.manager.getRepository(CalendarEvent);
      const currentEvents = await eventsRepository.find({
        where: { farmerCropId: input.farmerCropId },
        order: { eventDate: 'ASC', id: 'ASC' },
        lock: { mode: 'pessimistic_write' },
      });
      const currentKeys = new Set(currentEvents.filter((event) => !event.isSuperseded).map(taskKey));
      const tasksToAdd = normalizedTasks.filter((task) => !currentKeys.has(taskKey(task)));
      const candidateKeys = new Set(normalizedTasks.map(taskKey));
      const candidatesByKey = new Map(normalizedTasks.map((task) => [taskKey(task), task]));
      const tasksToUpdate = input.mode === 'replace-ai-pending'
        ? currentEvents.flatMap((event) => {
          if (!event.generatedByAi || event.isCompleted || event.isCancelled || event.isSuperseded) return [];
          const candidate = candidatesByKey.get(taskKey(event));
          if (!candidate || (event.taskDescription ?? null) === (candidate.taskDescription ?? null)) return [];
          return [{ event, candidate, before: toSnapshot(event) }];
        })
        : [];
      const tasksToSupersede = input.mode === 'replace-ai-pending'
        ? currentEvents.filter((event) =>
          event.generatedByAi &&
          !event.isCompleted &&
          !event.isCancelled &&
          !event.isSuperseded &&
          dateString(event.eventDate) >= todayDateString() &&
          !candidateKeys.has(taskKey(event)),
        )
        : [];

      if (tasksToAdd.length === 0 && tasksToUpdate.length === 0 && tasksToSupersede.length === 0) {
        request.status = 'unchanged';
        request.revisionId = await this.latestRevisionId(runner.manager, input.farmerCropId);
        await requests.save(request);
        await runner.commitTransaction();
        return {
          added: 0,
          updatedTasks: 0,
          superseded: 0,
          revisionNumber: crop.calendarRevision,
          revisionId: request.revisionId,
          duplicate: false,
          unchanged: true,
        };
      }

      const revision = await this.createRevision(runner.manager, crop, input, {
        added: tasksToAdd.map(toTaskAudit),
        updated: tasksToUpdate.map(({ before, candidate }) => ({
          before,
          after: { ...before, taskDescription: candidate.taskDescription ?? null },
        })),
        superseded: tasksToSupersede.map(toTaskAudit),
      });
      const now = new Date();
      if (tasksToSupersede.length) {
        await runner.manager.query(
          `UPDATE calendar_events
           SET is_superseded = TRUE, superseded_at = $2, superseded_by_revision_id = $3, updated_at = NOW()
           WHERE id = ANY($1::bigint[])`,
          [tasksToSupersede.map((event) => event.id), now, revision.id],
        );
      }
      if (tasksToUpdate.length) {
        for (const item of tasksToUpdate) item.event.taskDescription = item.candidate.taskDescription ?? null;
        await eventsRepository.save(tasksToUpdate.map((item) => item.event));
      }
      let addedEventIds: string[] = [];
      let insertedEvents: CalendarEvent[] = [];
      if (tasksToAdd.length) {
        insertedEvents = await eventsRepository.save(tasksToAdd.map((task) => eventsRepository.create({
          farmerCropId: input.farmerCropId,
          eventDate: task.eventDate,
          taskName: task.taskName,
          taskDescription: task.taskDescription ?? null,
          generatedByWeather: task.generatedByWeather ?? false,
          generatedByAi: task.generatedByAi ?? false,
          sourceConditionId: task.sourceConditionId ?? null,
          isCompleted: false,
          completedAt: null,
          isCancelled: false,
          cancelledAt: null,
          isSuperseded: false,
          supersededAt: null,
          supersededByRevisionId: null,
        })));
        addedEventIds = insertedEvents.map((event) => event.id);
      }

      await runner.manager.update(FarmerCrop, input.farmerCropId, { calendarRevision: revision.revisionNumber });
      const snapshot = await this.loadSnapshot(runner.manager, input.farmerCropId);
      await runner.manager.getRepository(CalendarRevision).save({
        ...revision,
        changedTasks: {
          added: insertedEvents.map(toTaskAudit),
          updated: tasksToUpdate.map(({ before, event }) => ({ before, after: toSnapshot(event) })),
          superseded: tasksToSupersede.map(toTaskAudit),
        },
        calendarSnapshot: snapshot,
      });
      request.status = 'committed';
      request.revisionId = revision.id;
      request.lastError = null;
      await requests.save(request);
      if (input.notify && (tasksToAdd.length > 0 || tasksToUpdate.length > 0 || tasksToSupersede.length > 0)) {
        await this.enqueuePostCommitDigest(
          runner.manager,
          input.farmerId,
          revision.id,
          [...addedEventIds, ...tasksToUpdate.map(({ event }) => event.id), ...tasksToSupersede.map((event) => event.id)],
        );
      }

      await runner.commitTransaction();
      return {
        added: tasksToAdd.length,
        updatedTasks: tasksToUpdate.length,
        superseded: tasksToSupersede.length,
        revisionNumber: revision.revisionNumber,
        revisionId: revision.id,
        duplicate: false,
        unchanged: false,
      };
    } catch (error) {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      if (ownedCycleValidated) await this.recordFailure(input, error, runner.manager);
      throw error;
    } finally {
      await runner.release();
    }
  }

  async recordFailure(input: Pick<CalendarTaskUpdateInput,
    'farmerId' | 'farmerCropId' | 'idempotencyKey' | 'sourceModule' | 'sourceEventId'>,
    error: unknown,
    transactionManager?: EntityManager,
  ): Promise<void> {
    const errorCode = error instanceof ConflictException
      ? 'STALE_OR_CONCURRENT_REVISION'
      : error instanceof BadRequestException
        ? 'CANDIDATE_VALIDATION_FAILED'
        : 'CALENDAR_UPDATE_FAILED';
    try {
      const query = transactionManager?.query.bind(transactionManager) ?? this.dataSource.query.bind(this.dataSource);
      await query(
        `INSERT INTO calendar_update_requests (
           farmer_id, farmer_crop_id, idempotency_key, source_module, source_event_id,
           status, attempt_count, last_error
         ) VALUES ($1, $2, $3, $4, $5, 'failed', 1, $6)
         ON CONFLICT (farmer_crop_id, idempotency_key) DO UPDATE SET
           status = 'failed',
           attempt_count = calendar_update_requests.attempt_count + 1,
           last_error = EXCLUDED.last_error,
           updated_at = NOW()
         WHERE calendar_update_requests.status NOT IN ('committed', 'unchanged')`,
        [input.farmerId, input.farmerCropId, input.idempotencyKey, input.sourceModule, input.sourceEventId ?? null, errorCode],
      );
    } catch (recordError: any) {
      this.logger.error(`Could not record failed calendar update | cropCycleId=${input.farmerCropId} code=${recordError?.code || 'database_error'}`);
    }
  }

  async completeEvent(eventId: string, farmerId: string, evidenceNote?: string): Promise<CalendarEvent> {
    if (evidenceNote !== undefined && (typeof evidenceNote !== 'string' || evidenceNote.length > 1000)) {
      throw new BadRequestException('Completion evidence note must be 1000 characters or fewer.');
    }
    return this.mutateEvent(eventId, farmerId, 'complete', undefined, evidenceNote);
  }

  async rescheduleEvent(eventId: string, eventDate: string, farmerId: string): Promise<CalendarEvent> {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate) || Number.isNaN(new Date(`${eventDate}T00:00:00.000Z`).getTime())) {
      throw new BadRequestException('eventDate must be an ISO date (YYYY-MM-DD)');
    }
    return this.mutateEvent(eventId, farmerId, 'reschedule', eventDate);
  }

  async cancelEvent(eventId: string, farmerId: string): Promise<CalendarEvent> {
    return this.mutateEvent(eventId, farmerId, 'cancel');
  }

  async archiveAndDeleteCropCycle(farmerCropId: string, farmerId: string): Promise<void> {
    const runner = this.dataSource.createQueryRunner();
    await runner.connect();
    try {
      await runner.startTransaction('READ COMMITTED');
      const crop = await this.getOwnedCrop(runner.manager, farmerCropId, farmerId, true);
      const events = await runner.manager.getRepository(CalendarEvent).find({
        where: { farmerCropId },
        order: { eventDate: 'ASC', id: 'ASC' },
        lock: { mode: 'pessimistic_write' },
      });
      if (events.length) {
        const archiveInput: CalendarTaskUpdateInput = {
          farmerId,
          farmerCropId,
          idempotencyKey: `crop-cycle-archive:${farmerCropId}`,
          sourceModule: 'farmer-crops',
          reason: 'Farmer removed the crop cycle; the final calendar state is retained in revision history.',
          generationMethod: 'farmer_action',
          evidence: { action: 'crop_cycle_removed', preservedTaskCount: events.length },
          tasks: [],
        };
        const revision = await this.createRevision(runner.manager, crop, archiveInput, {
          archived: true,
          preservedTaskCount: events.length,
          completedTaskCount: events.filter((event) => event.isCompleted).length,
        }, 'archived');
        await runner.manager.getRepository(CalendarRevision).save({
          ...revision,
          calendarSnapshot: events.map(toSnapshot),
        });
      }
      await runner.manager.delete(FarmerCrop, farmerCropId);
      await runner.commitTransaction();
    } catch (error) {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      throw error;
    } finally {
      await runner.release();
    }
  }

  async findRevisions(farmerCropId: string, farmerId: string): Promise<CalendarRevision[]> {
    const revisions = this.dataSource.getRepository(CalendarRevision);
    // Crop-cycle deletion leaves snapshots; filtering by farmer ID protects both live and archived cycles.
    return revisions.find({ where: { farmerCropId, farmerId }, order: { revisionNumber: 'DESC' }, take: 100 });
  }

  private async mutateEvent(
    eventId: string,
    farmerId: string,
    operation: 'complete' | 'reschedule' | 'cancel',
    targetDate?: string,
    evidenceNote?: string,
  ): Promise<CalendarEvent> {
    const eventRows = await this.dataSource.query(
      'SELECT farmer_crop_id FROM calendar_events WHERE id = $1',
      [eventId],
    );
    if (!eventRows.length) throw new NotFoundException('Calendar event not found');
    const farmerCropId = String(eventRows[0].farmer_crop_id);
    const idempotencyKey = operation === 'reschedule'
      ? `calendar-reschedule:${eventId}:${targetDate}`
      : `calendar-${operation}:${eventId}`;
    const runner = this.dataSource.createQueryRunner();
    let ownedCycleValidated = false;
    await runner.connect();
    try {
      await runner.startTransaction('READ COMMITTED');
      const crop = await this.getOwnedCrop(runner.manager, farmerCropId, farmerId, true);
      ownedCycleValidated = true;
      const event = await runner.manager.getRepository(CalendarEvent).findOne({
        where: { id: eventId, farmerCropId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!event) throw new NotFoundException('Calendar event not found');
      if (event.isSuperseded) throw new BadRequestException('Superseded calendar events are historical and cannot be changed.');

      const requests = runner.manager.getRepository(CalendarUpdateRequest);
      let request = await requests.findOne({
        where: { farmerCropId, idempotencyKey },
        lock: { mode: 'pessimistic_write' },
      });
      if (request?.status === 'committed' || request?.status === 'unchanged') {
        await runner.commitTransaction();
        return event;
      }
      if (request?.status === 'processing') throw new ConflictException('This calendar action is already processing.');
      if (request) {
        request.status = 'processing';
        request.attemptCount += 1;
        request.lastError = null;
      } else {
        request = requests.create({
          farmerId,
          farmerCropId,
          idempotencyKey,
          sourceModule: 'calendar-api',
          sourceEventId: null,
          status: 'processing',
          attemptCount: 1,
          revisionId: null,
          lastError: null,
        });
      }
      request = await requests.save(request);

      const before = toSnapshot(event);
      if (operation === 'complete') {
        if (event.isCancelled) throw new BadRequestException('Cancelled calendar events cannot be completed');
        if (!event.isCompleted) {
          event.isCompleted = true;
          event.completedAt = new Date();
          const trimmedEvidenceNote = evidenceNote?.trim();
          event.completionEvidence = trimmedEvidenceNote ? { farmerNote: trimmedEvidenceNote } : null;
        }
      } else if (operation === 'reschedule') {
        if (event.isCompleted || event.isCancelled) throw new BadRequestException('Completed or cancelled calendar events cannot be rescheduled');
        if (event.eventDate instanceof Date ? dateString(event.eventDate) !== targetDate : String(event.eventDate).slice(0, 10) !== targetDate) {
          const cropStart = crop.sowingDate;
          const cropEnd = this.cropEndDate(crop);
          if (cropStart && targetDate! < cropStart) throw new BadRequestException('Rescheduled task must not precede the crop sowing date.');
          if (cropEnd && targetDate! > cropEnd) throw new BadRequestException('Rescheduled task must not exceed the crop-cycle boundary.');
          event.rescheduledFrom = event.rescheduledFrom ?? event.eventDate;
          event.eventDate = `${targetDate}` as any;
        }
      } else {
        if (event.isCompleted) throw new BadRequestException('Completed calendar events cannot be cancelled.');
        if (!event.isCancelled) {
          event.isCancelled = true;
          event.cancelledAt = new Date();
        }
      }

      const after = toSnapshot(event);
      const changed = JSON.stringify(before) !== JSON.stringify(after);
      if (!changed) {
        request.status = 'unchanged';
        request.revisionId = await this.latestRevisionId(runner.manager, farmerCropId);
        await requests.save(request);
        await runner.commitTransaction();
        return event;
      }
      const revisionInput: CalendarTaskUpdateInput = {
        farmerId,
        farmerCropId,
        idempotencyKey,
        sourceModule: 'calendar-api',
        reason: operation === 'complete'
          ? 'Farmer marked a calendar task complete.'
          : operation === 'reschedule'
            ? 'Farmer rescheduled a pending calendar task.'
            : 'Farmer cancelled a pending calendar task.',
        generationMethod: 'farmer_action',
        evidence: { action: operation, calendarEventId: eventId },
        tasks: [],
      };
      const revision = await this.createRevision(runner.manager, crop, revisionInput, {
        updated: [{ before, after }],
      });
      await runner.manager.getRepository(CalendarEvent).save(event);
      await runner.manager.update(FarmerCrop, farmerCropId, { calendarRevision: revision.revisionNumber });
      const snapshot = await this.loadSnapshot(runner.manager, farmerCropId);
      await runner.manager.getRepository(CalendarRevision).save({ ...revision, calendarSnapshot: snapshot });
      request.status = 'committed';
      request.revisionId = revision.id;
      await requests.save(request);
      if (operation !== 'complete' && isUpcoming(event.eventDate)) {
        await this.enqueuePostCommitDigest(runner.manager, farmerId, revision.id, [event.id]);
      }
      await runner.commitTransaction();
      return event;
    } catch (error) {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      if (ownedCycleValidated) {
        await this.recordFailure({
          farmerId,
          farmerCropId,
          idempotencyKey,
          sourceModule: 'calendar-api',
          sourceEventId: null,
        }, error, runner.manager);
      }
      throw error;
    } finally {
      await runner.release();
    }
  }

  private async getOwnedCrop(
    manager: EntityManager,
    farmerCropId: string,
    farmerId: string,
    forUpdate: boolean,
  ): Promise<CropRow> {
    const rows = await manager.query(
      `SELECT cycle.id, cycle.parcel_id AS "parcelId", cycle.crop_id AS "cropId",
              cycle.calendar_revision AS "calendarRevision", cycle.sowing_date AS "sowingDate",
              cycle.expected_harvest_date AS "expectedHarvestDate", crop.duration_days AS "durationDays",
              profile.user_id AS "farmerId"
       FROM farmer_crops cycle
       JOIN farmer_land_parcels parcel ON parcel.id = cycle.parcel_id
       JOIN farmer_profiles profile ON profile.id = parcel.farmer_profile_id
       JOIN crops crop ON crop.id = cycle.crop_id
       WHERE cycle.id = $1
       ${forUpdate ? 'FOR UPDATE OF cycle' : ''}`,
      [farmerCropId],
    );
    if (!rows.length) throw new NotFoundException('Farmer crop record not found');
    const row = rows[0];
    if (String(row.farmerId) !== String(farmerId)) {
      throw new ForbiddenException('You do not have access to this farmer crop');
    }
    return {
      id: String(row.id),
      parcelId: String(row.parcelId),
      cropId: String(row.cropId),
      farmerId: String(row.farmerId),
      calendarRevision: Number(row.calendarRevision || 0),
      sowingDate: row.sowingDate ? String(row.sowingDate).slice(0, 10) : null,
      expectedHarvestDate: row.expectedHarvestDate ? String(row.expectedHarvestDate).slice(0, 10) : null,
      durationDays: row.durationDays == null ? null : Number(row.durationDays),
    };
  }

  private validateTaskBoundaries(crop: CropRow, tasks: CalendarTaskCandidate[]): void {
    const start = crop.sowingDate;
    const end = this.cropEndDate(crop);
    for (const task of tasks) {
      const date = dateString(task.eventDate);
      if (start && date < start) throw new BadRequestException('Calendar task must not precede the crop sowing date.');
      if (end && date > end) throw new BadRequestException('Calendar task must not exceed the crop-cycle boundary.');
    }
  }

  private cropEndDate(crop: CropRow): string | null {
    if (crop.expectedHarvestDate) return crop.expectedHarvestDate;
    if (!crop.sowingDate || !crop.durationDays) return null;
    const date = new Date(`${crop.sowingDate}T00:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + crop.durationDays);
    return date.toISOString().slice(0, 10);
  }

  private async createRevision(
    manager: EntityManager,
    crop: CropRow,
    input: Pick<CalendarTaskUpdateInput,
      'farmerId' | 'farmerCropId' | 'idempotencyKey' | 'sourceEventId' | 'sourceModule' | 'reason' | 'generationMethod' | 'evidence'>,
    changedTasks: Record<string, unknown>,
    status: 'committed' | 'archived' = 'committed',
  ): Promise<CalendarRevision> {
    const repository = manager.getRepository(CalendarRevision);
    const previous = await repository.findOne({
      where: { farmerCropId: input.farmerCropId },
      order: { revisionNumber: 'DESC' },
    });
    if ((previous?.revisionNumber ?? 0) !== crop.calendarRevision) {
      throw new ConflictException('Calendar revision history is out of sync with the crop cycle. No update was applied.');
    }
    return repository.save(repository.create({
      farmerId: input.farmerId,
      farmerCropId: input.farmerCropId,
      revisionNumber: crop.calendarRevision + 1,
      previousRevisionId: previous?.id ?? null,
      idempotencyKey: input.idempotencyKey,
      triggeringEventId: input.sourceEventId ?? null,
      triggerSource: input.sourceModule,
      updateReason: input.reason,
      generationMethod: input.generationMethod,
      processingStatus: status,
      changedTasks,
      evidence: input.evidence ?? {},
      calendarSnapshot: [],
    }));
  }

  private async latestRevisionId(manager: EntityManager, farmerCropId: string): Promise<string | null> {
    const row = await manager.getRepository(CalendarRevision).findOne({
      where: { farmerCropId },
      order: { revisionNumber: 'DESC' },
      select: { id: true },
    });
    return row?.id ?? null;
  }

  private async loadSnapshot(manager: EntityManager, farmerCropId: string): Promise<Array<Record<string, unknown>>> {
    const events = await manager.getRepository(CalendarEvent).find({
      where: { farmerCropId },
      order: { eventDate: 'ASC', id: 'ASC' },
    });
    return events.map(toSnapshot);
  }

  private async enqueuePostCommitDigest(
    manager: EntityManager,
    farmerId: string,
    revisionId: string,
    changedEventIds: string[],
  ): Promise<void> {
    const preferences = await manager.getRepository(NotificationPreferences).findOne({ where: { userId: farmerId } });
    if (!preferences?.cropRemindersEnabled) return;
    await manager.query(
      `INSERT INTO notification_jobs (
         user_id, notification_type, scheduled_at, execution_status, retry_count, idempotency_key, attempts, payload
       ) VALUES ($1, 'calendar_update', NOW(), 'pending', 0, $2, '[]'::jsonb, $3::jsonb)
       ON CONFLICT (idempotency_key) DO NOTHING`,
      [farmerId, `calendar-revision:${revisionId}`, JSON.stringify({ revisionId, changedEventIds })],
    );
  }

}

function validateRequest(input: CalendarTaskUpdateInput): void {
  for (const [name, value] of Object.entries({
    farmerId: input.farmerId,
    farmerCropId: input.farmerCropId,
    idempotencyKey: input.idempotencyKey,
    sourceModule: input.sourceModule,
    reason: input.reason,
    generationMethod: input.generationMethod,
  })) {
    if (typeof value !== 'string' || !value.trim()) throw new BadRequestException(`${name} is required for a calendar update.`);
  }
  if (input.idempotencyKey.length > 200) throw new BadRequestException('Calendar idempotency key exceeds 200 characters.');
  if (input.sourceModule.length > 80 || input.sourceEventId && input.sourceEventId.length > 128) {
    throw new BadRequestException('Calendar source metadata exceeds supported length.');
  }
  if (!Array.isArray(input.tasks) || input.tasks.length > 64) throw new BadRequestException('Calendar update must contain at most 64 tasks.');
}

function normalizeCandidates(tasks: CalendarTaskCandidate[]): CalendarTaskCandidate[] {
  const normalized = new Map<string, CalendarTaskCandidate>();
  for (const task of tasks) {
    if (!task || typeof task.taskName !== 'string' || !task.taskName.trim() || task.taskName.trim().length > 255) {
      throw new BadRequestException('Calendar task must have a valid title of at most 255 characters.');
    }
    if (task.taskDescription != null && typeof task.taskDescription !== 'string') {
      throw new BadRequestException('Calendar task description must be a string.');
    }
    if (task.sourceConditionId && !/^[a-f\d]{24}$/i.test(task.sourceConditionId)) {
      throw new BadRequestException('Calendar condition source ID is invalid.');
    }
    const candidate = {
      ...task,
      eventDate: dateString(task.eventDate),
      taskName: task.taskName.trim(),
      taskDescription: task.taskDescription?.trim() || null,
    };
    const key = taskKey(candidate);
    if (!normalized.has(key)) normalized.set(key, candidate);
  }
  return [...normalized.values()];
}

function taskKey(task: { eventDate: Date | string; taskName: string }): string {
  return `${dateString(task.eventDate)}:${task.taskName.trim().toLocaleLowerCase()}`;
}

function dateString(value: Date | string): string {
  const result = value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result) || Number.isNaN(new Date(`${result}T00:00:00.000Z`).getTime())) {
    throw new BadRequestException('Calendar task date must be a valid ISO date.');
  }
  return result;
}

function todayDateString(): string {
  return new Date().toISOString().slice(0, 10);
}

function isUpcoming(value: Date | string): boolean {
  return dateString(value) >= todayDateString();
}

function toTaskAudit(event: CalendarTaskCandidate | CalendarEvent): Record<string, unknown> {
  if ('id' in event) return toSnapshot(event);
  return {
    eventDate: dateString(event.eventDate),
    taskName: event.taskName,
    taskDescription: event.taskDescription ?? null,
    generatedByAi: event.generatedByAi ?? false,
    generatedByWeather: event.generatedByWeather ?? false,
    sourceConditionId: event.sourceConditionId ?? null,
  };
}

function toSnapshot(event: CalendarEvent): Record<string, unknown> {
  return {
    id: event.id,
    farmerCropId: event.farmerCropId,
    eventDate: dateString(event.eventDate),
    taskName: event.taskName,
    taskDescription: event.taskDescription,
    isCompleted: event.isCompleted,
    completedAt: event.completedAt,
    completionEvidence: event.completionEvidence,
    isCancelled: event.isCancelled,
    cancelledAt: event.cancelledAt,
    isSuperseded: event.isSuperseded,
    supersededAt: event.supersededAt,
    supersededByRevisionId: event.supersededByRevisionId,
    rescheduledFrom: event.rescheduledFrom,
    generatedByWeather: event.generatedByWeather,
    generatedByAi: event.generatedByAi,
    sourceConditionId: event.sourceConditionId,
    createdAt: event.createdAt,
    updatedAt: event.updatedAt,
  };
}
