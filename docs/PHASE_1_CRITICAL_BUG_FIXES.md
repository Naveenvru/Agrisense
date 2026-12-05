# Phase 1 — Critical Bug Fixes & Stabilization Record (`main`)

**Branch:** `main`  
**Scope note:** All Phase 1 P0 security, authorization, data-integrity, and frontend truthfulness fixes are implemented directly on `main` without merging or reintroducing `release/48h-stabilization` / `agents/agrisense-visual-diagrams-implementation`.  
This record strictly separates **Implemented**, **Tested** (builds and automated unit/API tests), and **Not Yet Runtime-Verified** (live PostgreSQL, Google OAuth flow, and running multi-service ports).

---

## 1. Vulnerabilities Discovered on `main`

1. **P0-1 — Unverified Google token endpoint & missing email-verified checks:**
   - `AuthController` exposed `POST /auth/google/token` accepting an unverified `{ email, name }` body and returning a signed JWT.
   - `GoogleStrategy` did not check `email_verified` / `emails[0].verified` on Google OAuth profiles.
   - `GET /auth/google/callback` redirected with the raw JWT in the URL query string (`?token=...`).
2. **P0-2 — Public self-registration allowed `admin`:**
   - `RegisterDto` accepted all `UserRole` enum values (`farmer`, `buyer`, `admin`), and `AuthService.register()` lacked a server-side restriction rejecting `admin`.
   - `RolesGuard` (`backend/src/common/guards/roles.guard.ts`) existed on `main` but was not attached to administrative routes.
3. **P0-3 — Demo-password authentication bypass & autofill:**
   - `AuthService.login()` explicitly re-checked `'Password@123'` and `'password123'`.
   - `LoginPage.tsx` shipped `fillDemoCredentials()` buttons autofilling `'Password@123'`.
4. **P0-4 — Hardcoded fallback JWT secret:**
   - `backend/src/config/auth.config.ts` and `JwtStrategy` fell back to `'your_secret_key'` when `JWT_SECRET` was missing or unset.
   - Public auth endpoints lacked rate limiting.
5. **P0-5 — Decision Center fabricated market prices & location substitution:**
   - `backend/src/decision-center/decision-center.service.ts` contained `generateVerifiedMarketObservations()`, synthesizing 8-day `Math.sin` prices labeled `'Karnataka State Agricultural Marketing Board / AGMARKNET (GODL-India)'`, substituting `[bengaluru, kolar]` when no city was queried, falling back across unrelated districts, and adding dummy `modalPrice: 0` records inside `analyzeAgronomicAdvisory`.
6. **P0-6 — Unauthenticated AI-service routes & unprotected RAG conversation deletion:**
   - FastAPI operational routes (`/api/rag/*`, `/chat`, `/forecast`, `/disease/*`, `/reports/*`) accepted unauthenticated requests directly over HTTP without verifying a backend service secret.
   - `DELETE /api/rag/conversations/{conversation_id}` accepted anonymous requests without ownership checks, and NestJS `AiMlServiceClient.deleteRagConversation()` forwarded no user context.
   - `AiController.ingestRag` lacked `RolesGuard`.
7. **Marketplace & Payment authorization defects:**
   - `MarketplaceService.updateOrderStatus()` automatically set `payment.status = 'PAID'` and `order.paymentStatus = 'PAID'` when sellers transitioned an order to `DELIVERED` or `COMPLETED`.
   - `verifyPayment()` allowed `PAID` without a `providerReference`.
   - `updateListing()` and `moderateListing()` lacked committed-stock / remaining-inventory checks.
   - Admin marketplace endpoints lacked `@UseGuards(RolesGuard)` + `@Roles('admin')`.
8. **Global operational routes lacking role guards:**
   - `MarketController.collect`, `MasterDataController.importData`, `SchedulerController`, and `recalculateAll` endpoints across yield, harvest, supply, and demand intelligence controllers were reachable by any authenticated `farmer` or `buyer`.
9. **Frontend unverified claims & mock fallback:**
   - `HeroCarouselSection.tsx` and `QuickDiseaseScanSection.tsx` displayed unverified static metrics (`12,000+`, `14 Crops`, `115+ mandis`, `3,700+`, `98.2%`, `Verified diagnostic precision against ICAR pathology reference guides`).
   - `AiPage.tsx` did not render an explicit `insufficient_evidence` warning state.
   - `ai.service.ts` `getDecisionIntelligence()` returned `mockExplainableData`.

---

## 2. Role Model (`farmer`, `buyer`, `admin`)

- Defined in `backend/src/users/user.entity.ts` (`UserRole.FARMER = 'farmer'`, `UserRole.BUYER = 'buyer'`, `UserRole.ADMIN = 'admin'`).
- Public registration (`SignupPage.tsx` -> `POST /auth/register`) strictly permits only `farmer` and `buyer`.
- New Google OAuth logins default to `UserRole.FARMER`.
- Frontend post-login routing (`AuthContext.tsx`) directs `buyer` accounts to Marketplace (`/marketplace`) and `farmer` / `admin` accounts to Dashboard (`/dashboard`).
- Administrative and system-wide operations are protected server-side via `RolesGuard` + `@Roles('admin')`.

---

## 3. Fixes Implemented

### Backend (`backend/src`)
- **Authentication & Config:**
  - `backend/src/config/auth.config.ts`: Added `validateJwtSecret()` rejecting empty values, secrets under 32 characters, and weak placeholders (`your_secret_key`, `your_jwt_secret_here`, `secret`, `changeme`, `change_me`, `default_secret`, `dev_secret`, `jwt_secret`), causing fail-closed startup failure when invalid.
  - `backend/src/auth/strategies/jwt.strategy.ts`: Removed `'your_secret_key'` fallback and validated configured secret via `validateJwtSecret()`.
  - `backend/src/auth/strategies/google.strategy.ts`: Rejected Google OAuth profiles lacking verified email (`emailVerified !== true`).
  - `backend/src/auth/dto/register.dto.ts` & `backend/src/auth/auth.service.ts`: Restricted public registration strictly to `farmer` / `buyer`; removed `'Password@123'` / `'password123'` bypass in `login()`; added single-use 60-second `createOAuthExchangeCode()` / `exchangeOAuthCode()`.
  - `backend/src/auth/guards/auth-rate-limit.guard.ts`: Added in-memory per-IP + route rate-limiting guard (`HttpStatus.TOO_MANY_REQUESTS`).
  - `backend/src/auth/auth.controller.ts` & `auth.module.ts`: Removed `POST /auth/google/token`; added `POST /auth/google/exchange`; set `Cache-Control: no-store` and `Referrer-Policy: no-referrer` on `google/callback` redirecting with `?code=...` instead of `?token=...`; rate-limited `/auth/register`, `/auth/login`, `/auth/google`, `/auth/google/exchange`.
- **Decision Center (`backend/src/decision-center/decision-center.service.ts`):**
  - Removed `generateVerifiedMarketObservations()` and `[bengaluru, kolar]` default location substitution.
  - Enforced strict district/market filtering and verified fields (`commodity`, `market`, `source`, finite `0 <= minPrice <= modalPrice <= maxPrice`).
  - Returns explicit `status: 'insufficient_evidence'` when no location is given or zero matching stored records exist.
  - Removed dummy `modalPrice: 0` records from `analyzeAgronomicAdvisory` and corrected `deterministic_analysis.dataSources` to `['Deterministic Price Aggregation Engine']`.
- **AI Integration (`backend/src/ai/`):**
  - `backend/src/ai/ai-ml-service.client.ts`: Added `getServiceHeaders()` requiring `AI_SERVICE_AUTH_TOKEN` (throws `ServiceUnavailableException` if unset) and attaching `X-AgriSense-Service-Token` on all FastAPI requests; updated `deleteRagConversation(id, userId, userRole)` to pass `X-AgriSense-User-Id` and `X-AgriSense-User-Role` and propagate `401`/`403`/`404`.
  - `backend/src/ai/ai.controller.ts`: Protected `ingestRag` with `@UseGuards(RolesGuard)` + `@Roles('admin')` (reusing `backend/src/common/guards/roles.guard.ts`); forwarded `req.user.id` and `req.user.role` to `deleteRagConversation`.
- **Marketplace & Global Ops RBAC:**
  - `backend/src/marketplace/dto/marketplace.dto.ts`: Added `ConfirmCodPaymentDto`.
  - `backend/src/marketplace/marketplace.service.ts`: Removed automatic `PAID` mutation in `updateOrderStatus()`; added `confirmCodPayment()` requiring buyer or admin caller (blocking sellers with `ForbiddenException`), delivered/completed order, `cash_on_delivery` payment method, and `providerReference`; required `providerReference` in `verifyPayment()` for `PAID`; enforced inventory bounds in `updateListing()` and `moderateListing()`.
  - `backend/src/marketplace/marketplace.controller.ts`: Added `POST marketplace/orders/:id/payment/confirm-cod`; added `@UseGuards(RolesGuard)` + `@Roles('admin')` to `verifyPayment`, `adminOrders`, `moderateListing`, and `moderateReview`.
  - Added `@UseGuards(RolesGuard)` + `@Roles('admin')` to `MarketController.collect`, `MasterDataController.importData`, `SchedulerController` (class-level), `YieldIntelligenceController.recalculateAll`, `HarvestIntelligenceController.recalculateAll`, `SupplyIntelligenceController.recalculateAll`, and `DemandIntelligenceController.recalculateAll`.

### AI Service (`ai-service/`)
- `ai-service/main.py`: Added `verify_service_to_service_token` HTTP middleware requiring `X-AgriSense-Service-Token` matching `AI_SERVICE_AUTH_TOKEN` (`503` unconfigured, `401` missing/invalid) on operational endpoints while leaving read-only probes (`/`, `/health`, `/api/rag/health`, `/api/rag/models`, `/api/rag/languages`, `/docs`, `/redoc`, `/openapi.json`) accessible.
- `ai-service/api/routes/rag.py`: Added `require_service_token`, `_conversation_owners` tracking, and caller ownership verification (`X-AgriSense-User-Id` / `X-AgriSense-User-Role`) on `/api/rag/chat` and `DELETE /api/rag/conversations/{conversation_id}` (`403` if identity missing or non-admin deletes another user's conversation).

### Frontend & Env Templates
- `frontend/src/features/auth/components/LoginPage.tsx`: Removed `fillDemoCredentials()` and demo login buttons.
- `frontend/src/features/auth/components/OAuthCallbackPage.tsx`: Exchanges single-use `?code=` via `POST /auth/google/exchange` and clears query params from history before requesting token.
- `frontend/src/features/dashboard/components/sections/HeroCarouselSection.tsx` & `QuickDiseaseScanSection.tsx`: Replaced unverified platform/accuracy numbers (`12,000+`, `14 Crops`, `115+ mandis`, `3,700+`, `98.2%`, ICAR diagnostic claim) with accurate descriptions.
- `frontend/src/features/ai/components/AiPage.tsx` & `ai.service.ts`: Added `insufficient_evidence` banner and guarded comparison table rendering; replaced `mockExplainableData` return in `getDecisionIntelligence()` with an explicit error pointing to `POST /decision-center/query`.
- Updated `backend/.env.example` and `ai-service/.env.example` with `JWT_SECRET` (32+ char requirement), `AI_SERVICE_AUTH_TOKEN`, `GOOGLE_*`, and `FRONTEND_URL`.

---

## 4. Files Modified / Created

### Modified
- `backend/.env.example`, `ai-service/.env.example`
- `backend/src/config/auth.config.ts`
- `backend/src/auth/auth.controller.ts`, `auth.service.ts`, `auth.module.ts`, `dto/register.dto.ts`, `strategies/google.strategy.ts`, `strategies/jwt.strategy.ts`
- `backend/src/decision-center/decision-center.service.ts`, `decision-center.service.spec.ts`
- `backend/src/ai/ai.controller.ts`, `ai-ml-service.client.ts`
- `backend/src/marketplace/dto/marketplace.dto.ts`, `marketplace.controller.ts`, `marketplace.service.ts`, `marketplace.service.spec.ts`
- `backend/src/market/market.controller.ts`, `backend/src/master-data/master-data.controller.ts`, `backend/src/scheduler/scheduler.controller.ts`
- `backend/src/yield-intelligence/yield-intelligence.controller.ts`, `backend/src/harvest-intelligence/harvest-intelligence.controller.ts`, `backend/src/supply-intelligence/supply-intelligence.controller.ts`, `backend/src/demand-intelligence/demand-intelligence.controller.ts`
- `ai-service/main.py`, `ai-service/api/routes/rag.py`, `ai-service/tests/test_offline_rag.py`
- `frontend/src/features/auth/components/LoginPage.tsx`, `OAuthCallbackPage.tsx`
- `frontend/src/features/dashboard/components/sections/HeroCarouselSection.tsx`, `QuickDiseaseScanSection.tsx`
- `frontend/src/features/ai/components/AiPage.tsx`, `ai.service.ts`

### Created
- `backend/src/auth/guards/auth-rate-limit.guard.ts`, `auth-rate-limit.guard.spec.ts`
- `backend/src/auth/auth.service.spec.ts`, `dto/register.dto.spec.ts`, `strategies/google.strategy.spec.ts`, `backend/src/config/auth.config.spec.ts`
- `backend/src/common/guards/roles.guard.spec.ts`
- `backend/src/ai/ai.controller.spec.ts`
- `ai-service/tests/test_rag_ingestion_auth.py`
- `docs/PHASE_1_CRITICAL_BUG_FIXES.md`

*(Note: Tracked files under `ai-service/chroma_db/` were touched transiently during `pytest` execution of `tests/test_api.py` and `tests/test_offline_rag.py`; no Chroma collections were deleted.)*

---

## 5. Required Local Environment Configuration (Important Before Starting Servers)

Local `backend/.env` currently contains a **15-character `JWT_SECRET`** and does **not** yet define **`AI_SERVICE_AUTH_TOKEN`**. With fail-closed validation enabled:
1. Update `backend/.env` so `JWT_SECRET` is a strong random value of **at least 32 characters**.
2. Generate a shared random `AI_SERVICE_AUTH_TOKEN` and add the exact same value to both `backend/.env` and `ai-service/.env`.

Example PowerShell secret generator:
```powershell
[Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(48))
```

---

## 6. Automated Verification Results Observed on `main`

| Check | Result |
| --- | --- |
| `npm --prefix backend run build` | **Passed** (exit 0) |
| `npm --prefix backend run test -- --runInBand` | **Passed** (`40 passed, 40 total` suites; `114 passed, 114 total` tests) |
| `npm --prefix frontend run build` (`tsc -b && vite build`) | **Passed** (exit 0) |
| `npm --prefix frontend run lint` (`oxlint`) | **Passed** (0 errors, 16 pre-existing warnings across 195 files) |
| `python -m pytest tests/test_rag_ingestion_auth.py tests/test_market_forecast.py tests/test_disease_inference.py tests/test_api.py --tb=short -q` (`KERAS_HOME` writable) | **26 passed, 0 failed** |
| `python -m pytest tests/test_rag_ingestion_auth.py tests/test_offline_rag.py tests/test_market_forecast.py tests/test_disease_inference.py tests/test_api.py --tb=short -q` (`KERAS_HOME` writable) | **35 passed, 1 failed** (`test_offline_rag.py::test_english_multi_category_retrieval` asserted `"Sugarcane" in fert_docs[0]["crop"]`, got `'All Crops'` using deterministic hashing embeddings without `sentence_transformers`) |

---

## 7. Remaining Limitations & Live Runtime Verification

- Live execution against PostgreSQL, MongoDB, real Google OAuth client flow, and running ports (`5000`/`5173`/`8000`) has **not** yet been tested after updating `.env`.
- `auth-rate-limit.guard.ts` and `oauthExchangeCodes` use in-process `Map` storage (single-instance deployment only).
- After updating `backend/.env` and `ai-service/.env`, verify live flows: unauthorized direct requests to FastAPI return `401`, non-admin requests to `/ai/rag/ingest` or `recalculate-all` return `403`, COD delivery leaves payment `PENDING` until buyer/admin confirmation, and Decision Center returns `insufficient_evidence` on missing regions/records.
