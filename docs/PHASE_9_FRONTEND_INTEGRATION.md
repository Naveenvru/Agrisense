# Phase 9: Frontend Integration

## Audit baseline

The audit resumed on `main` at `1dd13b56`. At that point the working tree was clean. GitHub `origin/main` was at `c8b9dbd`, so the local branch was five commits ahead. Those five commits contained the recent Phase 4–8 backend work and a large frontend integration pass; they were treated as the preserved baseline and were not rewritten.

The Phase 9 pass already present in that baseline had removed several mock services, connected the recommendation, soil/weather, market, disease, and chatbot screens to the backend, and added service and browser test files. This continuation kept those APIs and response contracts intact.

## Components and API paths inspected

- Application routing, `ApplicationShell`, authentication context, shared Axios client, account preferences, and region context.
- Crop recommendation page, service, and response types (`/land-parcels`, `/crop-recommendations/analyze`, history, saved runs, and feedback).
- Weather and soil page and service (`/weather/current`, forecast and history, regional current, `/soil/parcels/:id/profile`, and lab-test submission).
- Market page, service, record types, filter behavior, price history, statistics, trend, arrival, and forecast endpoints.
- Disease page and service, image selection and compression, model output mapping, and consent setting.
- AI drawer and gateway service, request history, citation rendering, abstentions, fallback routing, and conversation deletion.
- Dashboard, farm summary, calendar, and activity services/components; existing `phase9-integration.test.mjs` and `phase9-e2e-browser.mjs`.
- Frontend environment example, Vite production build, and backend controller contracts for the connected routes.

The production route tree uses the connected pages above. `MarketDrawer` and `FutureMarketplacePlaceholders` remain as unreferenced legacy components; the active `MarketPage` does not import them. The former still contains hard-coded prototype prices and recommendations, so it must not be reconnected without replacing those values with API data.

## Integration status

| Area | Frontend integration | Test evidence | Live backend evidence | Production readiness |
| --- | --- | --- | --- | --- |
| Crop recommendation | Connected to the deterministic rules-first analysis and history APIs. The page shows ranked crops, factor scores, evidence quality, missing evidence, limitations, and a rules-based scoring disclaimer. | Mocked service suite and browser flow passed. | Not verified; backend was not running. | Not established. |
| Soil and weather | Connected to parcel current weather, 5-day forecast/history, regional weather, soil profile, and lab-test APIs. Values show units and source/measurement type; missing freshness and source metadata are no longer described as fresh/OpenWeather by default. | Mocked service suite and browser route checks passed. | Not verified; backend was not running. | Not established. |
| Market intelligence | Connected to exact price filters, trends, arrivals, price statistics, and forecast eligibility. Historical prices retain source, verification, unit, and freshness; unavailable forecast states remain explicit. Authorization errors are allowed through shared session handling. | Mocked service suite and browser route checks passed. | Not verified; backend was not running. | Not established. |
| Disease detection | Connected to the authenticated `/ai/disease/detect` route. JPEG/PNG/WebP and 10 MB limits are enforced; upload progress is shown; supported PlantVillage crops and out-of-domain limitations are explicit. Scores are identified as uncalibrated softmax output. | Mocked service suite checked upload progress and response mapping. Browser test uploaded an image and rendered a mocked prediction. | Not verified; backend and model service were not running. | Not established. |
| AI chat and RAG | Connected to `/ai/rag/chat`, with `/ai/chat` fallback, local conversation history, citations, abstention and session error states. Local chat history resets when the signed-in user changes. UI labels returned sources without claiming independent verification and does not display raw provider/model fallback details. | Mocked gateway suite and browser chat/citation flow passed. | Not verified; backend and RAG service were not running. | Not established. |
| Authentication | The shared Axios client attaches the existing bearer token. A 401 clears stored credentials and notifies `AuthContext` to clear the user and navigate to sign-in. | Mocked interceptor test passed. | Not verified against a live session. | Not established. |

No feature in this report is marked `Integration verified` or `Runtime verified`: the local API ports 5000 and 8000 had no listening services, and tests used mock transports. Dashboard and calendar request mappings are covered by the mocked suite; their records are not claimed as live data by the summary cards.

## Mock and static data audit

The baseline commit removed the dashboard, farm, calendar, market, weather, and shared profile/help/search/notification mock service modules. The active recommendation, soil/weather, market, disease, and chat flows call the shared API client. No hard-coded market price or disease result is used in those production routes.

Remaining mock payloads are confined to test fixtures. The unreferenced `MarketDrawer` prototype still contains static sample prices and a generic recommendation; it is not routed or imported by the application. Other unreferenced marketplace placeholders describe future functionality. These are recorded as legacy cleanup items, not live integrations.

## Changes completed in this continuation

- Production API configuration now uses the local `localhost:5000` default only in development. A production build ignores configured loopback URLs and uses same-origin requests when no public API URL is supplied.
- A 401 now clears the authenticated React context and returns the user to sign-in; market forecast handling no longer converts 401/403 into an ordinary unavailable-model result.
- Weather source and freshness metadata are not fabricated when absent. The page distinguishes fresh, stale, and unknown freshness and displays forecast retrieval time when supplied.
- Disease uploads report browser upload progress. The page lists the backend model's supported crops and explains that non-leaf/out-of-distribution inputs are not rejected. Every score is labeled as uncalibrated softmax output, not field accuracy.
- Chat history resets across account changes. The drawer labels citations as returned sources, warns when an answer has no citations, and uses a generic fallback notice without provider internals.
- The browser test harness now intercepts same-origin API XHR/fetch calls without intercepting client-side route navigation, loads lazy local images before checking them, exercises image upload, and tolerates CSS uppercase source headings.

## Verification results

- `npx tsc -b`: passed.
- `npm run build`: passed. Vite emitted a stale Browserslist database notice and a bundle-size warning (main JavaScript chunk approximately 1.67 MB before gzip); neither prevented the build.
- `npm test`: passed, 8/8 tests. This suite uses mocked API transport; it does not prove backend connectivity or farmer isolation at runtime.
- `npm run test:e2e`: passed. It builds the production frontend and verifies eight desktop routes, five mobile routes, crop recommendation interaction, disease image upload/prediction rendering, and AI source/fallback rendering. The browser suite mocks every API response and reported zero browser console errors.
- English and Kannada translation strings were checked in the mocked suite. The browser route flow itself was run in English; a complete Kannada browser pass and tablet-specific layout pass were not run.
- Live backend and AI-service integration: not run. Ports 5000 and 8000 were not listening during this audit.

## Remaining limitations

- Run authenticated end-to-end checks against a deployed or locally running backend and AI/RAG services. Confirm ownership isolation and consent behavior with separate farmer accounts.
- Verify production reverse-proxy routing, public `VITE_API_URL`, CORS, and deployed assets in the target hosting environment.
- Complete full Kannada screen checks and tablet viewport checks.
- Decide whether to remove or replace the unreferenced market prototype components after product owners confirm they are no longer needed.
- Review the large initial JavaScript bundle and refresh the Browserslist database as separate build-maintenance work.

## Status classification

| Feature | Implemented | Tested (mocked) | Integration verified | Runtime verified | Production ready |
| --- | --- | --- | --- | --- | --- |
| Crop recommendations | Yes | Yes | No | No | No |
| Soil and weather | Yes | Yes | No | No | No |
| Market intelligence | Yes | Yes | No | No | No |
| Disease detection | Yes | Yes | No | No | No |
| AI chatbot/RAG | Yes | Yes | No | No | No |
| Authentication and session handling | Yes | Yes | No | No | No |
| Dashboard, farms, and calendar mappings | Yes | Yes | No | No | No |

Frontend wiring is implemented and the available mocked tests pass. Mocked tests are not live integration verification. Runtime verification and production readiness remain unconfirmed until the real backend, AI service, deployment configuration, and account-isolation flows are exercised.
