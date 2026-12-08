import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { CalendarEvent } from './calendar-event.entity';
import { CalendarRevision } from './calendar-revision.entity';
import { CalendarUpdateRequest } from './calendar-update-request.entity';
import { CalendarPersistenceService } from './calendar-persistence.service';
import { FarmerCrop } from '../farmer-crops/farmer-crop.entity';
import { LandParcel } from '../land-parcels/land-parcel.entity';
import { FarmerProfile } from '../farmer-profiles/farmer-profile.entity';
import { Crop } from '../crops/crop.entity';
import { User } from '../users/user.entity';
import { NotificationJob } from '../notifications/notification-job.entity';
import { NotificationPreferences } from '../notifications/notification-preferences.entity';

const enabled = process.env.AGRISENSE_RUN_A10_03_PG_INTEGRATION === '1';
const databaseUrl = process.env.AGRISENSE_A10_03_TEST_DATABASE_URL;
(enabled ? describe : describe.skip)('A10-03 PostgreSQL calendar transaction integration', () => {
  let dataSource: DataSource;
  let persistence: CalendarPersistenceService;
  let triggerSuffix: string;

  beforeAll(async () => {
    if (!databaseUrl) throw new Error('Set AGRISENSE_A10_03_TEST_DATABASE_URL to an isolated test database.');
    const databaseName = decodeURIComponent(new URL(databaseUrl).pathname.slice(1));
    if (!/^agrisense_a10_03_test_[a-z0-9_]+$/i.test(databaseName)) {
      throw new Error('Refusing A10-03 integration tests unless the database name starts with agrisense_a10_03_test_.');
    }
    dataSource = new DataSource({
      type: 'postgres',
      url: databaseUrl,
      synchronize: false,
      entities: [
        CalendarEvent, CalendarRevision, CalendarUpdateRequest, FarmerCrop,
        LandParcel, FarmerProfile, Crop, User, NotificationJob, NotificationPreferences,
      ],
    });
    await dataSource.initialize();
    const schema = await dataSource.query(
      `SELECT to_regclass('public.calendar_revisions') AS revisions,
              to_regclass('public.calendar_update_requests') AS requests,
              to_regclass('public.notification_jobs') AS jobs`,
    );
    if (!schema[0]?.revisions || !schema[0]?.requests || !schema[0]?.jobs) {
      throw new Error('A10-03 migrations must be applied to this disposable test database before running this suite.');
    }
    persistence = new CalendarPersistenceService(dataSource);
    triggerSuffix = randomUUID().replaceAll('-', '').slice(0, 12);
    await installFailureTrigger('calendar_events', `a10_03_event_fail_${triggerSuffix}`, `a10_03_event_fail_fn_${triggerSuffix}`, `NEW.task_name = 'A10_03_FAIL_EVENT_INSERT'`);
    await installFailureTrigger('calendar_revisions', `a10_03_revision_fail_${triggerSuffix}`, `a10_03_revision_fail_fn_${triggerSuffix}`, `NEW.update_reason LIKE 'A10_03_FAIL_REVISION%'`);
  }, 120000);

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  it('commits calendar rows, revision, idempotency record and notification outbox together', async () => {
    const fixture = await createFixture();
    const input = makeInput(fixture, 'success-once', [{ eventDate: '2026-12-20', taskName: 'Check irrigation line' }]);
    const first = await persistence.applyTasks({ ...input, notify: true });
    const replay = await persistence.applyTasks({ ...input, notify: true });
    expect(first).toMatchObject({ added: 1, revisionNumber: 1, duplicate: false });
    expect(replay).toMatchObject({ added: 1, revisionNumber: 1, duplicate: true });
    const counts = await dataSource.query(
      `SELECT (SELECT COUNT(*) FROM calendar_events WHERE farmer_crop_id = $1)::int AS events,
              (SELECT COUNT(*) FROM calendar_revisions WHERE farmer_crop_id = $1)::int AS revisions,
              (SELECT COUNT(*) FROM notification_jobs WHERE idempotency_key = $2)::int AS jobs`,
      [fixture.cropCycleId, `calendar-revision:${first.revisionId}`],
    );
    expect(counts[0]).toEqual({ events: 1, revisions: 1, jobs: 1 });
  });

  it('rolls back inserted tasks and revisions when task insertion fails, then allows a safe retry', async () => {
    const fixture = await createFixture();
    const baselineTask = await seedBaselineTask(fixture);
    const input = {
      ...makeInput(fixture, 'retry-after-insert-failure', [{ eventDate: '2026-12-20', taskName: 'A10_03_FAIL_EVENT_INSERT' }]),
      notify: true,
    };
    input.expectedRevision = 1;
    await expect(persistence.applyTasks(input)).rejects.toThrow();
    let state = await persistence.readState(fixture.cropCycleId, fixture.userId);
    expect(state.revision).toBe(1);
    expect(state.events.map((event) => event.id)).toEqual([baselineTask.id]);
    const revisionCount = await dataSource.query('SELECT COUNT(*)::int AS count FROM calendar_revisions WHERE farmer_crop_id = $1', [fixture.cropCycleId]);
    expect(revisionCount[0].count).toBe(1);
    const outboxCount = await dataSource.query('SELECT COUNT(*)::int AS count FROM notification_jobs WHERE user_id = $1', [fixture.userId]);
    expect(outboxCount[0].count).toBe(0);
    const failed = await dataSource.query(
      `SELECT status FROM calendar_update_requests WHERE farmer_crop_id = $1 AND idempotency_key = $2`,
      [fixture.cropCycleId, input.idempotencyKey],
    );
    expect(failed[0]?.status).toBe('failed');

    const retried = await persistence.applyTasks({
      ...input,
      expectedRevision: 1,
      tasks: [{ eventDate: '2026-12-20', taskName: 'Check irrigation line after retry' }],
    });
    state = await persistence.readState(fixture.cropCycleId, fixture.userId);
    expect(retried.revisionNumber).toBe(2);
    expect(state.events.map((event) => event.taskName)).toEqual(['Existing valid calendar task', 'Check irrigation line after retry']);
  });

  it('rolls back task insertion when revision creation fails', async () => {
    const fixture = await createFixture();
    const baselineTask = await seedBaselineTask(fixture);
    const input = makeInput(fixture, 'revision-failure', [{ eventDate: '2026-12-20', taskName: 'Check irrigation line' }]);
    input.expectedRevision = 1;
    input.reason = 'A10_03_FAIL_REVISION test transaction rollback';
    await expect(persistence.applyTasks(input)).rejects.toThrow();
    const state = await persistence.readState(fixture.cropCycleId, fixture.userId);
    expect(state.revision).toBe(1);
    expect(state.events.map((event) => event.id)).toEqual([baselineTask.id]);
  });

  it('rejects stale concurrent calendar updates without overwriting the winner', async () => {
    const fixture = await createFixture();
    const outcomes = await Promise.allSettled([
      persistence.applyTasks(makeInput(fixture, 'concurrent-a', [{ eventDate: '2026-12-20', taskName: 'Water check A' }])),
      persistence.applyTasks(makeInput(fixture, 'concurrent-b', [{ eventDate: '2026-12-21', taskName: 'Water check B' }])),
    ]);
    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome.status === 'rejected')).toHaveLength(1);
    const state = await persistence.readState(fixture.cropCycleId, fixture.userId);
    expect(state.revision).toBe(1);
    expect(state.events).toHaveLength(1);
  });

  it('collapses concurrent duplicate requests to one revision and one notification', async () => {
    const fixture = await createFixture();
    const input = { ...makeInput(fixture, 'same-key-concurrent', [{ eventDate: '2026-12-20', taskName: 'Check irrigation line' }]), notify: true };
    const outcomes = await Promise.all([
      persistence.applyTasks(input),
      persistence.applyTasks(input),
    ]);
    expect(outcomes.filter((outcome) => !outcome.duplicate)).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome.duplicate)).toHaveLength(1);
    const counts = await dataSource.query(
      `SELECT (SELECT COUNT(*) FROM calendar_revisions WHERE farmer_crop_id = $1)::int AS revisions,
              (SELECT COUNT(*) FROM notification_jobs WHERE idempotency_key = $2)::int AS jobs`,
      [fixture.cropCycleId, `calendar-revision:${outcomes[0].revisionId}`],
    );
    expect(counts[0]).toEqual({ revisions: 1, jobs: 1 });
  });

  it('preserves completed evidence and cancelled history while superseding only pending AI tasks', async () => {
    const fixture = await createFixture();
    const events = dataSource.getRepository(CalendarEvent);
    const completed = await events.save(events.create({
      farmerCropId: fixture.cropCycleId, eventDate: new Date('2026-12-10'), taskName: 'Completed scouting',
      taskDescription: 'Evidence retained', isCompleted: true, completedAt: new Date('2026-12-10T08:00:00Z'),
      completionEvidence: { farmerNote: 'Observed healthy leaves' }, generatedByAi: true,
    }));
    const cancelled = await events.save(events.create({
      farmerCropId: fixture.cropCycleId, eventDate: new Date('2026-12-11'), taskName: 'Cancelled irrigation',
      isCancelled: true, cancelledAt: new Date('2026-12-11T08:00:00Z'), generatedByAi: true,
    }));
    const pendingToUpdate = await events.save(events.create({
      farmerCropId: fixture.cropCycleId, eventDate: new Date('2026-12-21'), taskName: 'Keep matching AI task',
      taskDescription: 'Old wording', generatedByAi: true,
    }));
    const pending = await events.save(events.create({
      farmerCropId: fixture.cropCycleId, eventDate: new Date('2026-12-22'), taskName: 'Old pending AI task', generatedByAi: true,
    }));
    await dataSource.query(
      `INSERT INTO calendar_revisions (
         farmer_id, farmer_crop_id, revision_number, idempotency_key, trigger_source,
         update_reason, generation_method, changed_tasks, calendar_snapshot
       ) VALUES ($1, $2, 1, $3, 'integration-baseline', 'Integration baseline', 'test', '{}'::jsonb, '[]'::jsonb)`,
      [fixture.userId, fixture.cropCycleId, `baseline:${randomUUID()}`],
    );
    await dataSource.query('UPDATE farmer_crops SET calendar_revision = 1 WHERE id = $1', [fixture.cropCycleId]);
    const result = await persistence.applyTasks({
      ...makeInput(fixture, 'replace-ai-pending', [
        { eventDate: '2026-12-21', taskName: 'Keep matching AI task', taskDescription: 'Updated wording', generatedByAi: true },
        { eventDate: '2026-12-23', taskName: 'New pending AI task', generatedByAi: true },
      ]),
      expectedRevision: 1,
      mode: 'replace-ai-pending',
    });
    const loaded = await events.findBy({ farmerCropId: fixture.cropCycleId });
    expect(result).toMatchObject({ added: 1, updatedTasks: 1, superseded: 1 });
    expect(loaded.find((event) => event.id === completed.id)).toMatchObject({
      isCompleted: true,
      completedAt: expect.any(Date),
      completionEvidence: { farmerNote: 'Observed healthy leaves' },
    });
    expect(loaded.find((event) => event.id === cancelled.id)).toMatchObject({ isCancelled: true, cancelledAt: expect.any(Date) });
    expect(loaded.find((event) => event.id === pendingToUpdate.id)).toMatchObject({ taskDescription: 'Updated wording', isSuperseded: false });
    expect(loaded.find((event) => event.id === pending.id)).toMatchObject({ isSuperseded: true, supersededByRevisionId: result.revisionId });
  });

  it('enforces farmer ownership at the database transaction boundary', async () => {
    const owner = await createFixture();
    const otherFarmer = await createFixture();
    await expect(persistence.applyTasks(makeInput(otherFarmer, 'foreign-cycle', [
      { eventDate: '2026-12-20', taskName: 'Unauthorized update' },
    ], owner.cropCycleId))).rejects.toThrow(/access/i);
    const state = await persistence.readState(owner.cropCycleId, owner.userId);
    expect(state.events).toHaveLength(0);
  });

  async function installFailureTrigger(table: string, trigger: string, functionName: string, condition: string) {
    if (!['calendar_events', 'calendar_revisions'].includes(table)) throw new Error('Unexpected test trigger table.');
    await dataSource.query(
      `CREATE FUNCTION public.${functionName}() RETURNS trigger LANGUAGE plpgsql AS $$
       BEGIN IF ${condition} THEN RAISE EXCEPTION 'A10-03 integration failure injection'; END IF; RETURN NEW; END $$`,
    );
    await dataSource.query(`CREATE TRIGGER ${trigger} BEFORE INSERT ON public.${table} FOR EACH ROW EXECUTE FUNCTION public.${functionName}()`);
  }

  async function createFixture() {
    const suffix = randomUUID();
    const users = await dataSource.query(
      `INSERT INTO users (name, email, password_hash, role)
       VALUES ('A10-03 test farmer', $1, 'integration-test', 'farmer') RETURNING id`,
      [`a10-03-${suffix}@example.invalid`],
    );
    const userId = String(users[0].id);
    const profiles = await dataSource.query('INSERT INTO farmer_profiles (user_id) VALUES ($1) RETURNING id', [userId]);
    const parcels = await dataSource.query(
      'INSERT INTO farmer_land_parcels (farmer_profile_id, parcel_name) VALUES ($1, $2) RETURNING id',
      [profiles[0].id, `Test parcel ${suffix}`],
    );
    const crops = await dataSource.query(
      `INSERT INTO crops (crop_name, duration_days) VALUES ($1, 365) RETURNING id`,
      [`A10-03 test crop ${suffix}`],
    );
    const cycles = await dataSource.query(
      `INSERT INTO farmer_crops (parcel_id, crop_id, sowing_date, expected_harvest_date, calendar_revision)
       VALUES ($1, $2, '2026-01-01', '2026-12-31', 0) RETURNING id`,
      [parcels[0].id, crops[0].id],
    );
    await dataSource.query(
      `INSERT INTO notification_preferences (user_id, crop_reminders_enabled)
       VALUES ($1, TRUE) ON CONFLICT (user_id) DO UPDATE SET crop_reminders_enabled = TRUE`,
      [userId],
    );
    return { userId, cropCycleId: String(cycles[0].id) };
  }

  async function seedBaselineTask(fixture: { userId: string; cropCycleId: string }) {
    const event = await dataSource.getRepository(CalendarEvent).save(dataSource.getRepository(CalendarEvent).create({
      farmerCropId: fixture.cropCycleId,
      eventDate: new Date('2026-12-09'),
      taskName: 'Existing valid calendar task',
      taskDescription: 'Must survive a failed calendar adaptation.',
    }));
    await dataSource.query(
      `INSERT INTO calendar_revisions (
         farmer_id, farmer_crop_id, revision_number, idempotency_key, trigger_source,
         update_reason, generation_method, changed_tasks, calendar_snapshot
       ) VALUES ($1, $2, 1, $3, 'integration-baseline', 'Existing valid calendar', 'test', '{}'::jsonb, $4::jsonb)`,
      [fixture.userId, fixture.cropCycleId, `baseline:${randomUUID()}`, JSON.stringify([{
        id: event.id,
        eventDate: '2026-12-09',
        taskName: event.taskName,
        taskDescription: event.taskDescription,
        isCompleted: false,
        isCancelled: false,
        isSuperseded: false,
      }])],
    );
    await dataSource.query('UPDATE farmer_crops SET calendar_revision = 1 WHERE id = $1', [fixture.cropCycleId]);
    return event;
  }

  function makeInput(
    fixture: { userId: string; cropCycleId: string },
    key: string,
    tasks: Array<{ eventDate: string; taskName: string; taskDescription?: string; generatedByAi?: boolean }>,
    targetCropCycleId = fixture.cropCycleId,
  ) {
    return {
      farmerId: fixture.userId,
      farmerCropId: targetCropCycleId,
      expectedRevision: 0,
      idempotencyKey: `${key}:${randomUUID()}`,
      sourceModule: 'a10-03-integration',
      reason: `Integration scenario ${key}`,
      generationMethod: 'test',
      tasks,
    };
  }
});
