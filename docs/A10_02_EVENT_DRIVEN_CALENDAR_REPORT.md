# A10-02 Event-Driven Adaptive Crop Calendar Report

**Status: PARTIALLY COMPLETE — A10-03 safe persistence remains a blocker.**

## 1. Initial repository findings

- `FarmerCropsService` owns crop-condition submission, farmer/crop ownership checks, AI calendar generation, and manual calendar regeneration.
- `CropCycleAgronomyService` calculates weather-based previews. Its apply route appends suggestions, but it has no revision record or event-level idempotency.
- Condition observations are stored in MongoDB. The `growthStage` field is free-form, so it is retained as farmer-reported text and is not treated as a validated stage transition.
- The disease analysis endpoint accepts an image, optional crop name, and notes. It has no crop-cycle identifier or persisted disease source record suitable for safe calendar association.
- Soil lab results have an authenticated parcel endpoint, but persistence depends on `farmer_soil_tests`; the A10-01 database audit found that table missing from the current populated PostgreSQL schema. The result also is parcel-scoped rather than tied to a specific crop cycle.
- Weather records are stored by location coordinates. The current persisted source does not identify which farmer crop cycle should receive an event.
- The harvest intelligence publisher emits in-process readiness and prediction events, which are not confirmed harvest records. A separate authenticated post-harvest outcome workflow records a farmer-reported `harvested` result and is a supported source.
- Notification consent, job, and delivery-attempt infrastructure exists. It currently handles digest delivery; A10-02 does not queue notifications for review-only crop events.

## 2. A10-03 prerequisite status

A10-03 was **incomplete at the start of this phase and remains incomplete**. The inspected `refreshAiCalendarForCondition` path deleted future pending AI tasks and then saved replacements in separate calls, outside a transaction. This phase removed that replacement path and paused the manual regeneration endpoint instead of wiring the new AI fallback into it. That is a safety gate, not an A10-03 persistence implementation. No calendar revision history or transactional rollback mechanism is available. Weather suggestion application appends tasks but is not revisioned or idempotent.

To keep this phase from routing events into unsafe replacement, condition submission stores the condition event and existing review task, reports `calendarUpdated: false`, and returns a warning that adaptive changes are paused until A10-03 safe persistence is available. The manual regeneration endpoint now returns the same pause warning after ownership validation. Weather suggestion application remains append-only but needs idempotency, transactions, and revision history before it can serve as the event adaptation persistence layer.

## 3. Architecture implemented

- Added a versioned crop-event envelope with supported event types, identity, source record, timestamps, payload, provenance, status, reason, and idempotency key.
- Added a MongoDB `crop_events` schema with unique event-ID and farmer/crop-cycle/idempotency indexes. The existing Mongo index initializer provisions declared indexes. No SQL migration was added; no live database was connected or changed during this work.
- Added an internal processor that validates crop ownership, validates source-record ownership, records events atomically with an idempotent upsert, and resolves duplicate-key races by returning the stored outcome.
- The processor stops at `AWAITING_REVIEW` or `IGNORED`. It does not call AI for each event and does not write generated tasks to the calendar.
- Source identities and event IDs are created server-side. No event endpoint accepts client-supplied farmer, crop-cycle, source, or event identities.

## 4. Supported event types and source integration status

| Source | Existing producer | Integration | Tests | Live verification |
|---|---|---|---|---|
| Crop condition | Authenticated `POST /farmer-crops/:id/conditions` | Implemented. Stores farmer-reported evidence; free-form stage is not interpreted; status is reviewable only when additional evidence exists. | Contract and ownership/idempotency unit tests passed. | Not run. |
| Harvest outcome | Authenticated `POST /farmer-crops/:id/outcome` | Implemented for farmer-entered `harvested` outcomes only. Predictions and market signals are excluded. | Processor unit tests passed. | Not run. |
| Disease detection | Authenticated Gemini analysis endpoint | Not integrated. Request has no crop-cycle ID or persisted inference record to validate. | Not written. | Not run. |
| Soil lab result | Authenticated parcel lab-test endpoint | Not integrated. Current DB lacks its required persistence table, and records are parcel-scoped. | Not written. | Not run. |
| Weather | Current weather/forecast ingestion | Not integrated. Stored weather is location-scoped and has no reliable farmer crop-cycle producer/deduplication key. | Existing agronomy preview regression tests passed; no event-source test. | Not run. |
| Farmer activity | Calendar task completion exists | No separate activity-event producer integrated. Completion state is not used to remove or alter unrelated tasks. | Not written. | Not run. |
| Harvest readiness/market | In-process readiness predictions and market information | Not integrated as harvest confirmation. A prediction or market change is not an actual harvest record. | Not written. | Not run. |

## 5. AI provider setup and candidate handling

Initial crop-calendar generation now tries configured Gemini models first and then calls the existing OpenAI service when Gemini is missing, fails, returns no text, or its candidate fails the structural calendar checks. The manual replacement path is paused until safe persistence is available. `OPENAI_API_KEY` and `OPENAI_MODEL` were already present in `backend/.env.example`; comments now identify OpenAI as the calendar fallback. Add the actual keys to `backend/.env` later; no secret value was read or written.

Both providers feed the same JSON parsing and deterministic task checks: crop-day bounds, duplicate candidate titles, completed-task title filtering, title/description length caps, and a 16-task maximum. This does not provide the full agronomic validation required by A10-02. Since event-driven persistence is gated, no candidate from an event is currently accepted into the calendar.

## 6. Idempotency, concurrency, privacy, and notifications

- Condition idempotency is scoped by authenticated farmer, crop cycle, and Mongo condition source ID.
- Harvest idempotency is scoped by authenticated farmer, crop cycle, and persisted outcome source ID.
- Mongo unique indexes enforce those keys; a duplicate-key race is re-read and returned rather than inserted twice.
- Ownership is checked against the PostgreSQL crop-cycle parcel/profile and each source record before event persistence.
- Event payloads are internal and contain farmer-entered evidence. Logs include source/crop-cycle identifiers and status only; they exclude API keys and event payloads.
- Notifications are not emitted for `AWAITING_REVIEW` events. Any future approved adaptation must use the existing notification job flow and separate WhatsApp/SMS consent checks.

These safeguards have unit coverage but have not been verified against a running MongoDB/PostgreSQL deployment. Calendar-write concurrency and rollback safeguards are still part of A10-03.

## 7. Files changed or added

- Added `backend/src/farmer-crops/crop-event.contract.ts` and contract tests.
- Added `backend/src/farmer-crops/crop-event.schema.ts`.
- Added `backend/src/farmer-crops/crop-event-processor.service.ts` and processor tests.
- Added `backend/src/farmer-crops/calendar-candidate-provider.service.ts` and fallback tests.
- Updated `backend/src/farmer-crops/farmer-crops.module.ts`, `farmer-crops.service.ts`, and `farmer-crops.controller.ts` for event producers, safe review status, and Gemini-to-OpenAI fallback.
- Updated `backend/.env.example` comments only; the actual `.env` was not read or edited.

No SQL migrations were added. The new Mongo collection and indexes are declared in the schema and use the existing index-initialization mechanism. Live index creation was not verified.

## 8. Verification

- `npm run build` — passed.
- Focused Jest run for the new crop-event contract, processor, provider fallback, and existing crop-cycle agronomy/adaptive-calendar suites — 6 suites passed, 20 tests passed.
- The default npm Jest invocation initially hit a sandbox `spawn EPERM`; running Jest directly with `--runInBand --no-cache` completed successfully.
- No database integration or end-to-end test was run. No disposable database was configured, and the populated local databases were intentionally left untouched.

## 9. Remaining work

1. Complete A10-03 transactional calendar replacement, revision history, rollback, and concurrency handling.
2. Add a central adaptation workflow that can run only after the safe persistence service is available.
3. Add trusted producer integrations for disease, lab soil, and weather after their crop-cycle association and persistence sources are verified.
4. Add real database/module-boundary integration tests using disposable PostgreSQL and MongoDB instances.
5. Expose review status and farmer-facing event/change explanations, then add approved-change notification delivery with existing consent and idempotency controls.
6. Verify Mongo index provisioning and provider calls in a controlled non-production environment after keys and disposable service configuration are available.

**Final status: PARTIALLY COMPLETE.** The event contract, two supported source adapters, ownership/idempotency checks, and Gemini/OpenAI fallback are implemented and unit/build verified. Event-driven calendar adaptation is intentionally not active until A10-03 is complete, so A10-02 is not complete or production-ready.
