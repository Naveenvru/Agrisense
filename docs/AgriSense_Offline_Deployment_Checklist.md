# AgriSense — Offline Deployment & Transfer Checklist

**Recommended Transfer Package:** `D:\AgriSense-Offline-Final` (`v2-final`)  
**Original Preserved Staging Package:** `D:\AgriSense-Offline` (`local`, untouched; contains active `.env` & `.env.bak-*` — do NOT distribute that copy)  
**Verified Timestamp:** 2026-12-13 17:00 IST (2026-12-13T11:30:00Z)

---

## 1. Clean `D:\AgriSense-Offline-Final` Inventory & SHA-256 Checksums

Notice: **`D:\AgriSense-Offline-Final` contains ZERO `.env` or `.env.bak*` files.** Only `.env.example` is shipped; the recipient's `START-AGRISENSE.ps1` generates unique local secrets on first launch.

| Relative Path | Size (Bytes) | SHA-256 Digest |
|---|---:|---|
| `.env.example` | 2,307 | `c933ab8a81af7f2f62b5757a430f2eb518256c87144772db5db355a5fdda62f9` |
| `BACKUP-AGRISENSE.ps1` | 3,216 | `c5bc9672958e22a79122356e32254db1887aac060819780594998e71e6798346` |
| `EXPORT-IMAGES.ps1` | 1,600 | `a3a1d7d7962d8d031eabe995a26cee38b6739b2d8d1e66f3699dbf1f50bf3e93` |
| `README.md` | 4,041 | `18e5e2f27e1d4b1ac5dd418093127f0d31a1010f3efa0bdc1999f6f73dfde637` |
| `RESTORE-AGRISENSE.ps1` | 4,373 | `2130e27a8a772e38763f1938eea891c8d6575b739e56e07523a12d5eb25bc0e9` |
| `START-AGRISENSE.bat` | 93 | `4cdbf0d801088c0f16b2be62a34522b7b8983fdf762fbdb4044daf98715bcd9d` |
| `START-AGRISENSE.ps1` | 8,629 | `c43a49b7b4807fc73e6653aec9294f7c87325af4271b182c9fd4370b0b547450` |
| `STOP-AGRISENSE.ps1` | 743 | `d8062c45955ac4b1a65e33699cc26a598c2c1182656eaee46af88bf73e8b6b18` |
| `docker-compose.yml` | 9,148 | `a30d835065148665835a3d42814ff6d90bd97fd0919bbfbd401495854f835922` |
| `images/agrisense-images.tar` | 2,656,441,856 | `53b2c5a91d60ba72afffbf0a86c1b4fb4ca00a9026c54a298ec210da629e740b` |
| `images/image-manifest.json` | 1,117 | `eb27979b8bbea494e4fcf6560af2359a24f937e587df0320c543ab26f069cf53` |

---

## 2. Offline Capabilities vs. Internet-Only Features

| Capability | Offline Status (`v2-final`) | Behaviour Without Internet |
|---|---|---|
| JWT Auth, Login & Registration | **READY** | Local PostgreSQL authentication & RBAC (`401`/`403`) |
| Farmer Profile, Parcels, Crops, Calendar | **READY** | PostgreSQL + PostGIS schemas initialized cleanly (`28` migrations) |
| Market Prices & Historical Trends | **READY** | Historical prices & daily trends load from local MongoDB (once restored/populated) |
| Disease Screening (`EfficientNetB4` + Grad-CAM) | **READY** | Runs locally inside `agrisense-ai-service:v2-final` with crop-mismatch guard |
| Multilingual RAG (`agrisense_bge_fallback_v1`) | **READY (OFFLINE FALLBACK)** | Deterministic 1024-d embedder + cross-lingual EN/KN concept alignment |
| Crop Intelligence Recommendation | **READY** | Bundled `.pkl` models run offline (`crop_recommendation_model.pkl`, `crop_yield_model.pkl`) |
| Document OCR & Extraction | **READY** | Tesseract OCR + PyMuPDF bundled inside AI container |
| Marketplace Listings & Orders | **READY** | Uses local PostgreSQL |
| Google OAuth Sign-In | **INTERNET ONLY** | Disabled when `GOOGLE_CLIENT_ID` is empty |
| Gemini Live AI Chat & Web Search | **INTERNET ONLY** | Falls back cleanly to offline grounded templates |
| OpenWeather Live Forecast | **INTERNET ONLY** | Returns honest `503` offline when `OPENWEATHER_API_KEY` is blank |
| `data.gov.in` Live Market Sync | **INTERNET ONLY** | Disabled while `REGIONAL_INGESTION_ENABLED=false` |
| Twilio WhatsApp / SMS Notifications | **INTERNET ONLY** | Code & DB schema reconciled (`migration 29`), disabled (`TWILIO_ENABLED=false`) cleanly until credentials are set |
| Stage 5 LightGBM Price Forecast | **BLOCKED** | Requires `APPROVED` registry alignment & >=31 contiguous verified recent observations |

---

## 3. Pre-Transfer Verification Checklist

- [x] `D:\AgriSense-Offline-Final` contains NO `.env`, `.env.bak*`, private keys, or backup credentials.
- [x] `docker compose -f D:\AgriSense-Offline-Final\docker-compose.yml --env-file D:\AgriSense-Offline-Final\.env.example config --quiet` passed (`RC=0`).
- [x] `images\agrisense-images.tar` contains all 5 images with `pull_policy: never`.
- [x] `START-AGRISENSE.ps1` persists secrets to `%LOCALAPPDATA%\AgriSense\offline-credentials.env` and refuses to overwrite DB passwords if volumes exist.
- [x] `images\image-manifest.json` and `checksums.sha256` generated and verified.
- [ ] **Transferring Demo Data (Optional):** Run `D:\AgriSense-Offline\BACKUP-AGRISENSE.ps1` only if you intentionally want to give the recipient your demo PostgreSQL/MongoDB dataset (`RESTORE-AGRISENSE.ps1`); otherwise `START-AGRISENSE.ps1` initializes a fresh clean local database for the recipient.
- [ ] **Blocked Field Test:** Cold boot `START-AGRISENSE.bat` on a clean second Windows laptop with Wi-Fi disabled.
