# AgriSense — Docker Deployment & Persistence Verification

**Audit Timestamp:** 2026-12-13 17:00 IST (2026-12-13T11:30:00Z)  
**Live Deployment:** `D:\AgriSense-Offline` (`agrisense-*:local`, untouched during reconciliation)  
**Reconciled Offline Package:** `D:\AgriSense-Offline-Final` (`agrisense-*:v2-final`)

---

## 1. Live `agrisense` Stack Status (`D:\AgriSense-Offline`)

| Container Name | Image | Observed Status | Ports |
|---|---|---|---|
| `agrisense-backend` | `agrisense-backend:local` | `Up 2 minutes (healthy)` | `5000/tcp` |
| `agrisense-migrator` | `agrisense-backend:local` | `Exited (0) 15 hours ago` | `-` |
| `agrisense-mongodb` | `mongo:7` | `Up 2 minutes (healthy)` | `27017/tcp` |
| `agrisense-ai-service` | `agrisense-ai-service:local` | `Up 2 minutes (healthy)` | `8000/tcp` |
| `agrisense-postgres` | `postgis/postgis:16-3.4` | `Up 2 minutes (healthy)` | `5432/tcp` |
| `agrisense-frontend` | `agrisense-frontend:local` | `Up 2 minutes (healthy)` | `0.0.0.0:8080->8080/tcp, [::]:8080->8080/tcp` |
| `gallant_napier` | `hello-world` | `Exited (0) 25 hours ago` | `-` |

- Live volume persistence verified across full restart (`docker compose restart`): `21` PG users, `16` profiles, `50` events, `11` listings, `5,283` MongoDB docs, `150` ChromaDB vectors.

---

## 2. Isolated `v2-final` Compose Stack Verification (`agrisense_v2_test`, Port `18080`)

| Check | Result |
|---|---|
| `docker compose up -d` (`v2-final` images) | **PASS (`26s`)** — all 5 services (`postgres`, `mongodb`, `ai-service`, `backend`, `frontend`) `healthy`, `migrator` exited `0` |
| Migration `29_twilio_whatsapp_notifications.sql` | **PASS** — `users.is_phone_verified`, `users.phone_verified_at`, `notification_preferences.preferred_channel`, `phone_verification_code_hash` confirmed via `information_schema.columns` |
| `/healthz`, `/api/health`, `/api/ai/health` | **PASS (`200`, `readiness: "ready"`)** |
| `/api/notifications/preferences` (GET + PATCH) | **PASS (`200`)** — `preferredChannel: "sms"` persisted, `phoneNumberMasked` / `providerStatus` exposed cleanly |
| Kannada RAG Tomato Retrieval (`/api/ai/rag/query`) | **PASS (`200`)** — `iihr_tomato_bacterial_fungal_blights` rank `#1` (`cross_lingual_aligned: true`) |
| Disease Crop Mismatch (`/api/ai/disease/detect`) | **PASS (`200`)** — `confidence_tier: "UNCERTAIN_CROP_MISMATCH"`, `requires_expert_verification: true` |
| Frontend Bundle Security Check (`agrisense-frontend:v2-final`) | **PASS (`0` `localhost:5000` hits)** |
| Cleanup (`docker compose -p agrisense_v2_test down -v`) | **PASS (`RC=0`)** — live stack & volumes 100% preserved |

---

## 3. Exported `D:\AgriSense-Offline-Final\images\agrisense-images.tar` Manifest

- **Archive Size:** `2,656,441,856` bytes (~2.47 GB, `90` tar members)
- **Original `D:\AgriSense-Offline\images\agrisense-images.tar` Preserved:** `2,653,855,232` bytes (untouched)

| RepoTag | Config Digest | Layers |
|---|---|---:|
| `agrisense-backend:v2-final` | `blobs/sha256/408ac12b03da74f6bd8b6bdf3498727f96ded551cb657499feab3ab7fe276311` | 15 |
| `agrisense-ai-service:v2-final` | `blobs/sha256/b8748a2184a9a56cdad07671ac166af6c7a372540d465e777db5e8e6dfb27841` | 10 |
| `postgis/postgis:16-3.4` | `blobs/sha256/06287eb8e12c43f425773085c48d6ad02d73f8b442ac209810c1b211eb0a643b` | 18 |
| `mongo:7` | `blobs/sha256/84cc29f7d44bb4e181c0f537eb2c8bc5672b93a066318deac780406d865ca0af` | 8 |
| `agrisense-frontend:v2-final` | `blobs/sha256/9bd0be13e44477884bac71f207de57956b952cf480972fa0adb789bf3f2a4bd9` | 10 |
