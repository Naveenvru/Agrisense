# Twilio WhatsApp & SMS Notifications Integration Guide

AgriSense uses the official `twilio` Node.js SDK inside the NestJS notifications module (`backend/src/notifications/`) with a **WhatsApp-first, SMS-fallback** delivery pipeline gated by verified E.164 phone numbers and explicit per-channel farmer consent.

---

## 1. Architecture Overview

- **Configuration & Startup Validation:** `backend/src/config/notifications.config.ts` (`validateTwilioEnvironment`) & `integrations.config.ts`.
  - Twilio stays **disabled cleanly** (`TWILIO_ENABLED=false`, or bare placeholder `TWILIO_WHATSAPP_FROM=whatsapp:`, or missing SID/token) until real credentials and a valid sender are configured.
  - Malformed non-empty `TWILIO_ACCOUNT_SID`, `TWILIO_WHATSAPP_FROM`, `TWILIO_FROM_NUMBER`, `TWILIO_STATUS_CALLBACK_URL`, or `TWILIO_CONTENT_SID_*` throw explicit validation errors at startup.
- **Transport & Templates:** `TwilioNotificationService` (`twilio-notification.service.ts`) + `twilio-templates.ts`.
  - Uses Content API (`contentSid` + `contentVariables`) for business-initiated templates across:
    1. `weather_alert` -> `TWILIO_CONTENT_SID_WEATHER_ALERT`
    2. `crop_reminder` / `calendar_update` -> `TWILIO_CONTENT_SID_CROP_REMINDER` / `TWILIO_CONTENT_SID_CALENDAR_UPDATE`
    3. `market_price_alert` / `marketplace_*` -> `TWILIO_CONTENT_SID_MARKET_UPDATE`
    4. `disease_alert` -> `TWILIO_CONTENT_SID_DISEASE_ALERT`
    5. `farmer_announcement` / `system_*` -> `TWILIO_CONTENT_SID_ANNOUNCEMENT`
    6. `daily_digest` -> `TWILIO_CONTENT_SID_DAILY_DIGEST`
  - **24-hour Customer-Service Window Policy:** In production (`TWILIO_SANDBOX_MODE=false`), free-form messages are blocked (`WHATSAPP_TEMPLATE_REQUIRED`, non-retryable) unless an approved `contentSid` exists or an active `customerServiceWindowExpiresAt` timestamp is present.
- **Consent, Verification & Reliability:** `NotificationsService`, `NotificationsController`, `NotificationDispatcherService`.
  - Phone numbers must pass strict E.164 normalization/validation and 6-digit OTP confirmation (`POST /notifications/preferences/phone/request-verification` & `/confirm-verification`) before WhatsApp or SMS consent can be granted.
  - Idempotency enforced via PostgreSQL unique constraint on `notification_jobs.idempotency_key`.
  - Transient errors back off exponentially (`retry_pending` -> up to `NOTIFICATION_MAX_RETRIES`). Permanent rejections (`21211`, `21614`, `WHATSAPP_TEMPLATE_REQUIRED`) never loop retries; `21610` (`STOP`) automatically revokes consent.
- **Delivery Status Callbacks & SMS Fallback:** `NotificationWebhooksController` (`POST /notifications/webhooks/twilio`).
  - Verifies `X-Twilio-Signature` using `twilio.validateRequest(authToken, signature, url, params)`.
  - Tracks granular Twilio states (`accepted`, `queued`, `sent`, `delivered`, `read`, `failed`, `undelivered`) without marking `accepted`/`queued` as `delivered`.
  - Only transitions to SMS fallback after permanent/async WhatsApp failure **and** confirmed SMS preference + separate SMS consent, preventing duplicate alerts.

---

## 2. Twilio Account & WhatsApp Sandbox Setup

1. Create or log into your **Twilio Console** (`https://console.twilio.com/`).
2. Copy your **Account SID** (`AC...`) and **Auth Token** from the Console Dashboard.
3. For **Sandbox testing**:
   - Navigate to **Messaging -> Try it out -> Send a WhatsApp message**.
   - Note the Sandbox sender number (typically `+14155238886` -> set `TWILIO_WHATSAPP_FROM=whatsapp:+14155238886`).
   - From the test farmer's WhatsApp app, send the sandbox join code (e.g. `join <two-word-code>`) to that Sandbox number.
   - Keep `TWILIO_SANDBOX_MODE=true` and `TWILIO_WHATSAPP_ALLOW_FREEFORM_SANDBOX=true` for Sandbox testing, or create Content Templates in Twilio Console for structured Sandbox templates.
4. For **SMS fallback**:
   - Provision a Twilio SMS-capable phone number and set `TWILIO_FROM_NUMBER=+1...` (or regional sender).

---

## 3. Production WhatsApp Sender & Meta Template Approval

1. In Twilio Console -> **Messaging -> Senders -> WhatsApp Senders**, connect your **Meta Business Account** and register/verify your production WhatsApp Business number.
2. In **Content Template Builder** (`Messaging -> Content Template Builder`):
   - Create approved **Utility** templates matching the numbered variables expected by `buildContentTemplateVariables()` (`{{1}}` = Farmer Name, etc.) for:
     - Weather alert (`4` variables: name, alert title, detail, date)
     - Crop reminder (`3` variables: name, task summary, date)
     - Market update (`4` variables: name, commodity, mandi/district, price summary)
     - Disease alert (`4` variables: name, crop, condition, advisory)
     - Farmer announcement (`3` variables: name, title, message)
     - Daily digest (`3` variables: name, date, summary)
   - Submit each template for WhatsApp/Meta approval.
   - Copy each `HX...` Content SID into the corresponding `TWILIO_CONTENT_SID_*` environment variable and set `TWILIO_SANDBOX_MODE=false`.

---

## 4. Environment Variables Reference

Add values in your **backend `.env` only** (never commit secrets or expose them in `frontend/.env*`):

```env
TWILIO_ENABLED=false
TWILIO_SANDBOX_MODE=true
TWILIO_ACCOUNT_SID=
TWILIO_AUTH_TOKEN=
TWILIO_WHATSAPP_FROM=whatsapp:
TWILIO_FROM_NUMBER=
TWILIO_STATUS_CALLBACK_URL=
TWILIO_WHATSAPP_ALLOW_FREEFORM_SANDBOX=true
TWILIO_CONTENT_SID_WEATHER_ALERT=
TWILIO_CONTENT_SID_CROP_REMINDER=
TWILIO_CONTENT_SID_MARKET_UPDATE=
TWILIO_CONTENT_SID_DISEASE_ALERT=
TWILIO_CONTENT_SID_ANNOUNCEMENT=
TWILIO_CONTENT_SID_DAILY_DIGEST=
```

---

## 5. Local Testing & Webhook Tunneling

1. **Automated Unit/Integration Tests (Mocked SDK — zero real messages sent):**
   ```powershell
   cd backend
   npm test -- src/notifications/ src/config/integrations.config.spec.ts
   ```
2. **Local Webhook Callbacks (`StatusCallback`):**
   - Expose your local backend or Docker Nginx endpoint (`http://localhost:8080/api/notifications/webhooks/twilio` -> NestJS `/notifications/webhooks/twilio`) using an HTTPS tunnel such as `ngrok http 8080`.
   - Set `TWILIO_STATUS_CALLBACK_URL=https://<your-tunnel-domain>/api/notifications/webhooks/twilio` so `twilio.validateRequest` validates the exact public callback URL signed by Twilio.

---

## 6. Production Deployment & Security Checklist

- [ ] PostgreSQL migration `29_twilio_whatsapp_notifications.sql` applied (`users.is_phone_verified`, `notification_preferences.preferred_channel`, OTP verification columns).
- [ ] HTTPS public endpoint configured in `TWILIO_STATUS_CALLBACK_URL`.
- [ ] `TWILIO_SANDBOX_MODE=false` with approved `HX...` Content SIDs for all active categories.
- [ ] Real `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_FROM`, and `TWILIO_FROM_NUMBER` injected via secret manager / host `.env` (never committed to Git).
- [ ] Webhook signature verification tested (`401 Unauthorized` on invalid/missing `X-Twilio-Signature`).

---

## 7. Troubleshooting

| Symptom | Likely Cause | Resolution |
|---|---|---|
| `Twilio WhatsApp provider is disabled` | `TWILIO_ENABLED=false` or `TWILIO_WHATSAPP_FROM=whatsapp:` placeholder | Set `TWILIO_ENABLED=true`, valid `AC...` SID, Auth Token, and `whatsapp:+<E.164>` sender |
| `WHATSAPP_TEMPLATE_REQUIRED` (`failed`) | `TWILIO_SANDBOX_MODE=false` without `TWILIO_CONTENT_SID_*` or active 24h session | Configure approved `HX...` Content SID for that category |
| Twilio Error `63015` / `63007` in Sandbox | Test recipient has not joined the Sandbox | Have farmer send `join <code>` to Sandbox number from WhatsApp |
| Twilio Error `21211` (non-retryable) | Invalid recipient E.164 number | Farmer must update and re-verify mobile number in Settings -> Notifications |
| `401 Invalid Twilio webhook signature` | Callback URL mismatch (proxy/protocol/prefix difference) | Set explicit `TWILIO_STATUS_CALLBACK_URL` matching the exact URL sent to Twilio |
