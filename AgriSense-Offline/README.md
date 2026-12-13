# AgriSense — Portable Offline Windows Installation Guide

This folder (`AgriSense-Offline`) packages **AgriSense** as a self-contained, local-first desktop deployment powered by Docker Desktop. Your farmer data, uploaded documents, land parcels, and AI queries stay **exclusively on your laptop**.

---

## 1. Prerequisites
- **Windows 10/11 (64-bit)** with virtualization enabled (16 GB RAM recommended; minimum 8 GB RAM assigned to Docker Desktop).
- **Docker Desktop for Windows** installed and running.
- **No Node.js, Python, PostgreSQL, MongoDB, or Nginx installation required.**

---

## 2. Quick Start (4 Steps)
1. Install and start **Docker Desktop** (wait until it reports *Engine running*).
2. Extract or copy the `AgriSense-Offline` folder to your laptop (e.g., `Desktop\AgriSense-Offline`).
3. Right-click **`START-AGRISENSE.ps1`** -> **Run with PowerShell** *(or run `.\START-AGRISENSE.ps1` from PowerShell)*.
   - First launch automatically generates strong local secrets in `.env`, loads the offline Docker images from `images\agrisense-images.tar`, initializes PostgreSQL + PostGIS (28 schema migrations) & MongoDB, and starts the app.
4. Open **`http://localhost:8080`** in your browser.

---

## 3. Daily Management Commands
| Action | Script / Command | Notes |
|---|---|---|
| **Start AgriSense** | `.\START-AGRISENSE.ps1` *(or `docker compose up -d`)* | Safe; never overwrites database data |
| **Stop Safely** | `.\STOP-AGRISENSE.ps1` *(or `docker compose down`)* | Preserves all persistent Docker volumes (**never use `down -v`**) |
| **Check Status** | `docker compose ps` | Shows container health states |
| **View Logs** | `docker compose logs -f backend` | Stream logs for troubleshooting |
| **Create Backup** | `.\BACKUP-AGRISENSE.ps1` | Saves PostgreSQL, MongoDB, uploads & ChromaDB under `.\backups\` |
| **Restore Backup** | `.\RESTORE-AGRISENSE.ps1` | Interactive restore from latest (or `-BackupPath`) backup |

---

## 4. Offline vs. Internet-Dependent Features
### Works 100% Offline (Zero Internet Required)
- User signup/login (JWT authentication) & local RBAC
- Farmer profile, land parcels (PostGIS), crop tracking, and transactional crop calendars
- Disease Detection image screening + Grad-CAM explainability (`EfficientNet-B4` bundled inside image)
- Offline multilingual agricultural advisory RAG chatbot (`agrisense_bge_fallback_v1` deterministic 1024-d embeddings over bundled ICAR/UAS advisories)
- Document extraction & OCR (Tesseract OCR & PyMuPDF bundled inside AI container)
- Marketplace listings/orders and local PDF farm reports
- Local historical agricultural analytics already present inside MongoDB / AI service

### Requires Internet & Optional Keys (Fails Gracefully Offline)
- Google Gemini AI (`GEMINI_API_KEY`) & Google OAuth (`GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`)
- Live OpenWeatherMap forecasts (`OPENWEATHER_API_KEY`)
- Live `data.gov.in` AGMARKNET mandi sync (`DATA_GOV_IN_API_KEY`)
- ISRIC SoilGrids live queries (offline queries safely use cached/local soil values if present)
- External WhatsApp / SMS providers (disabled gracefully when credentials are absent)

---

## 5. Persistent Local Volumes
Your personal data survives container restarts (`docker compose restart`) and container removals (`docker compose down`):
- `agrisense_postgres_data` — User accounts, farm parcels (PostGIS), crops, calendars, marketplace
- `agrisense_mongo_data` — Market prices, weather history, and analytics collections
- `agrisense_backend_storage` — Uploaded farmer files, market raw archives, PDF reports
- `agrisense_chroma_data` — Persistent ChromaDB vector knowledge store
- `agrisense_ai_artifacts` — Local runtime AI artifacts
