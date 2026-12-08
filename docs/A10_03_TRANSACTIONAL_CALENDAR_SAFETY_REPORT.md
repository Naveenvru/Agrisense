# A10-03 — Transactional Calendar Safety Report

**Status: PARTIALLY COMPLETE**  
**Audit date: 2026-12-08**

## 1. Problems found

| Risk | Existing behavior found | Correction made |
|---|---|---|
| Delete before replacement | Adaptive regeneration had a path that could remove future tasks before replacement persisted. | AI replacement now runs through one PostgreSQL transaction and only supersedes eligible future, pending AI tasks after validating its candidate set. |
| Completed task loss | Completion, reschedule, cancel, and adaptation paths wrote calendar events separately. | Completion, timestamp, optional farmer note, cancellation, and superseded history are kept in events and revision snapshots. Replacement excludes completed, cancelled, superseded, and historical tasks. |
| Duplicate execution | Template, weather, condition, and AI paths relied on application-level checks or direct saves. | A unique cycle/idempotency key constraint and transactional request record prevent duplicate revisions; retries return the original result. |
| Concurrent updates | Two requests could prepare from the same calendar state and write independently. | Each mutation locks its crop-cycle row and checks the expected revision before writing. Stale requests conflict. |
| AI failure | A failed provider response could leave replacement work incomplete. | Candidate generation and validation finish before persistence. Provider failure records a retryable failure and leaves prior tasks unchanged. |
| Partial database writes | Task, revision, crop-cycle version, and notification writes were separate. | Task changes, revision snapshot, request status, crop revision, and notification outbox row commit or roll back together. |
| Crop-cycle removal | Mongo conditions, PostgreSQL events, and the crop row were deleted in separate calls. | PostgreSQL stores a final calendar snapshot revision and deletes the cycle in one transaction. Mongo condition and crop-event history is retained. |

## 2. Root causes

Calendar updates were spread across `CalendarService`, `FarmerCropsService`, and `CropCycleAgronomyService`. Several paths wrote `calendar_events` directly, with no shared revision check, database idempotency record, or transaction boundary. Crop removal deleted calendar data with the cycle, and notification jobs did not carry the specific changed tasks.

## 3. Files inspected

- `backend/src/calendar/`
- `backend/src/farmer-crops/`
- `backend/src/notifications/`
- `backend/src/database/migrations/`
- `backend/database/migrations/`
- A10-01 migration runner and A10-02 crop-event/provider services

## 4. Files changed for A10-03

- `backend/src/calendar/calendar-persistence.service.ts`
- `backend/src/calendar/calendar-revision.entity.ts`
- `backend/src/calendar/calendar-update-request.entity.ts`
- `backend/src/calendar/calendar-event.entity.ts`
- `backend/src/calendar/calendar.service.ts`
- `backend/src/calendar/calendar.controller.ts`
- `backend/src/calendar/calendar.module.ts`
- `backend/src/farmer-crops/farmer-crop.entity.ts`
- `backend/src/farmer-crops/farmer-crops.service.ts`
- `backend/src/farmer-crops/farmer-crops.module.ts`
- `backend/src/farmer-crops/crop-cycle-agronomy.service.ts`
- `backend/src/farmer-crops/crop-cycle-agronomy.service.spec.ts`
- `backend/src/notifications/notification-job.entity.ts`
- `backend/src/notifications/notification-dispatcher.service.ts`
- `backend/src/notifications/notification-dispatcher.service.spec.ts`
- `backend/src/calendar/calendar-persistence.integration.spec.ts`
- `backend/src/farmer-crops/farmer-crops.service.spec.ts`
- `backend/src/database/migrations/migration-runner.spec.ts`
- `backend/database/migrations/27_transactional_calendar_revisions.sql`
- `backend/database/migrations/manifest.json`

Existing A10-01/A10-02 work was retained and used by the implementation.

## 5. Schema changes

Migration `27_transactional_calendar_revisions.sql` adds:

- `calendar_revisions` with revision number, parent revision, trigger/source, reason, generation method, changed-task audit, evidence, processing status, and full calendar snapshot.
- `calendar_update_requests` with a unique `(farmer_crop_id, idempotency_key)` constraint and retry/failure tracking.
- `farmer_crops.calendar_revision`.
- `calendar_events.is_superseded`, `superseded_at`, `superseded_by_revision_id`, and `completion_evidence`.
- A partial active-calendar index that excludes cancelled and superseded rows.
- `notification_jobs.payload` for changed event IDs and revision identity.
- Baseline revision 1 for existing crop cycles that already have calendar events.

The migration is additive. It does not drop calendar data or tables. **It was not run against any database in this task.** The migration foundation has no down-migration command, so down behavior could not be verified.

## 6. Transaction and concurrency strategy

`CalendarPersistenceService` is the single PostgreSQL write boundary for task additions, AI replacement, completion, reschedule, cancellation, and crop-cycle archival. It locks the owning crop-cycle row with `FOR UPDATE`, verifies farmer ownership, compares the expected revision, locks the event rows, applies changes, records a full snapshot, and increments `calendar_revision` in one transaction.

AI proposals are validated before insertion for required task fields, valid ISO dates, duplicate date/title pairs, source condition IDs, and crop-cycle date boundaries. Same-identity AI tasks retain their event IDs when only descriptions change. New or superseded tasks and edits are captured in the revision audit. Completed, cancelled, superseded, and historical records are excluded from replacement.

## 7. Idempotency and retries

The database unique constraint on `(farmer_crop_id, idempotency_key)` serializes repeated requests across processes. Committed and unchanged requests return their prior result. A rolled-back update is recorded as failed after rollback and may be retried. Different concurrent requests using a stale revision receive a conflict instead of overwriting the winner.

## 8. Completion and history preservation

The complete endpoint accepts an optional `evidenceNote` (up to 1,000 characters). Completion time and note are stored with the calendar event and included in revision snapshots. Cancellation and superseded state remain queryable through the crop-cycle event history endpoint. Crop-cycle removal copies the final event snapshot into an archived revision before PostgreSQL cascades event rows.

## 9. Notification behavior

Calendar changes enqueue a unique notification outbox row in the same transaction. The dispatcher cannot see that row until commit. Its payload identifies only changed task IDs; it filters superseded tasks from general reminders and sends update messages only for changed tasks. The worker claims jobs with a conditional database update, checks current consent/delivery preferences, and records failed delivery attempts without affecting calendar commits.

External provider delivery remains at-least-once: a provider may accept a message immediately before the worker loses its acknowledgement. The database claim prevents concurrent workers from normally sending the same job, but cannot make an external provider call and PostgreSQL commit one atomic action.

## 10. Tests and verification

- `npm run build` — passed.
- `npx jest --runInBand --no-cache` — **58 suites passed; 208 tests passed; 4 suites and 15 tests skipped**.
- The skipped A10-03 PostgreSQL integration suite is gated by `AGRISENSE_RUN_A10_03_PG_INTEGRATION=1` and `AGRISENSE_A10_03_TEST_DATABASE_URL`. No isolated database URL was configured, so transaction rollback, concurrency, migration application, and database ownership scenarios were not executed against PostgreSQL.
- `git diff --check` — passed.
- Final source search found no calendar event save/delete/update path outside `CalendarPersistenceService`.
- No migration or destructive database operation was run against the populated local database.

## 11. Remaining risks and limits

1. A10-03 cannot be marked complete until the gated PostgreSQL suite passes on a dedicated database whose name begins `agrisense_a10_03_test_` and already has the versioned migrations applied.
2. The migration foundation has no down-migration mechanism. The new migration is additive, but reversal has not been tested.
3. Existing AI candidate data does not include crop-stage or dependency constraints, and the repository supplies no evidence-freshness window. Those rules are not invented here; candidate validation currently enforces fields, dates, duplicates, source IDs, and cycle boundaries.
4. External notification providers do not support an atomic send-and-ack with PostgreSQL. Delivery is retried and tracked, but an ambiguous network failure can result in a duplicate external message.

## 12. Manual PostgreSQL verification

1. Create a dedicated, disposable PostgreSQL database named with the prefix `agrisense_a10_03_test_` and apply the repository migration manifest to it.
2. Set `AGRISENSE_RUN_A10_03_PG_INTEGRATION=1` and `AGRISENSE_A10_03_TEST_DATABASE_URL` to that database only.
3. From `backend/`, run `npx jest --runInBand --no-cache calendar/calendar-persistence.integration.spec.ts`.
4. The suite creates uniquely named fixtures and failure-injection triggers and leaves them in the test database. Do not point it at a development or production database.

## 13. Final status

**PARTIALLY COMPLETE.** The shared transactional implementation and unit/build verification are in place. The A10-03 PostgreSQL integration suite and migration execution remain unverified because no isolated disposable test database was configured. Production readiness is not claimed.
