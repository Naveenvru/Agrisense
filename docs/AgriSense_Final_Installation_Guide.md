# AgriSense — Final Windows Offline Installation Guide

This guide explains how to deploy **AgriSense (`D:\AgriSense-Offline-Final`, `v2-final`)** on any Windows 10/11 laptop without installing Node.js, Python, PostgreSQL, MongoDB, or Nginx, and without needing pre-existing database installations.

---

## 1. System Prerequisites

- **OS:** Windows 10 (22H2+) or Windows 11 (64-bit)
- **RAM:** 16 GB recommended (minimum 8 GB allocated to Docker Desktop / WSL2)
- **Free Disk Space:** At least **15 GB** free on the target drive (recommended NTFS drive such as `D:`)
- **Required Software:** **Docker Desktop for Windows** with **WSL2** backend enabled (`Linux containers` mode).

### Installing & Verifying Docker Desktop + WSL2
1. Open an elevated PowerShell prompt if WSL2 is not installed and run:
   ```powershell
   wsl --install
   ```
   Reboot Windows if prompted.
2. Install **Docker Desktop for Windows**, open it, accept the license, and wait until the bottom status bar shows **Engine running** (`desktop-linux` context).
3. Verify Docker Engine from PowerShell:
   ```powershell
   docker --version
   docker compose version
   docker info
   ```
   *(If `C:` has limited free space, move Docker Desktop's disk image location in Settings -> Resources -> Advanced to `D:\Docker\DockerDesktopWSL`.)*

---

## 2. Placing the Deployment Package

1. Copy the entire `AgriSense-Offline-Final` folder to a local NTFS directory on the target Windows PC (for example, `D:\AgriSense-Offline-Final`).
2. Verify the folder contains:
   - `docker-compose.yml`
   - `.env.example` *(Notice: there is NO `.env` file initially — this is intentional so each laptop gets unique credentials.)*
   - `START-AGRISENSE.ps1` and `START-AGRISENSE.bat`
   - `STOP-AGRISENSE.ps1`, `BACKUP-AGRISENSE.ps1`, `RESTORE-AGRISENSE.ps1`, `EXPORT-IMAGES.ps1`
   - `images\agrisense-images.tar` (~2.47 GB), `images\image-manifest.json`, `checksums.sha256`

*(Optional integrity check before starting:)*
```powershell
cd D:\AgriSense-Offline-Final
certutil -hashfile images\agrisense-images.tar SHA256
```

---

## 3. Starting AgriSense (First Boot & Daily Launches)

### Option A: One-Click / Scripted Launch (Recommended)
Double-click **`START-AGRISENSE.bat`** or run in PowerShell:
```powershell
cd D:\AgriSense-Offline-Final
.\START-AGRISENSE.ps1
```
What `START-AGRISENSE.ps1` automatically does:
1. Checks that Docker Desktop Engine is running.
2. On first launch, generates strong unique `POSTGRES_PASSWORD`, `MONGO_ROOT_PASSWORD`, `JWT_SECRET`, and `AI_SERVICE_AUTH_TOKEN`, saves them to `.env`, AND backs them up in `%LOCALAPPDATA%\AgriSense\offline-credentials.env` so credentials survive `.env` deletion cleanly.
3. Loads all 5 offline container images from `images\agrisense-images.tar` via `docker load -i images\agrisense-images.tar` (`pull_policy: never` ensures zero internet pulls).
4. Runs `docker compose up -d`: starts PostgreSQL + PostGIS, MongoDB, runs `agrisense-migrator` (28 schema migrations + verification), warms the FastAPI AI service, starts NestJS backend, and starts Nginx frontend on **`http://localhost:8080`**.

### Option B: Manual Commands
```powershell
cd D:\AgriSense-Offline-Final
docker load -i images\agrisense-images.tar
# First generate .env via START-AGRISENSE.ps1 (or copy .env.example to .env and fill strong passwords)
docker compose up -d
```

---

## 4. Health & Persistence Verification

Check container states (all 5 runtime containers must report `healthy`; `agrisense-migrator` must show `Exited (0)`):
```powershell
docker compose ps
```
Verify HTTP endpoints:
```powershell
Invoke-WebRequest http://localhost:8080/healthz -UseBasicParsing
Invoke-WebRequest http://localhost:8080/api/health -UseBasicParsing
```
Open **`http://localhost:8080`** in Chrome or Edge.

### Confirming Persistence Across Restarts
```powershell
.\STOP-AGRISENSE.ps1
.\START-AGRISENSE.ps1 -NoPause
```
Your data persists inside named Docker volumes (`agrisense_postgres_data`, `agrisense_mongo_data`, `agrisense_backend_storage`, `agrisense_chroma_data`, `agrisense_ai_artifacts`).
> [!CAUTION]
> **NEVER** run `docker compose down -v` or `docker volume prune` — `-v` permanently deletes your database volumes!

---

## 5. Offline vs. Internet-Dependent Limitations
- **Works Offline:** Account signup/login, farmer profiles, land parcels, crops, calendar schedules, PlantVillage leaf disease screening + Grad-CAM, offline EN/KN ChromaDB RAG advisories, crop recommendation models, document OCR, marketplace listings/orders, and any restored historical market/weather data.
- **Requires Internet & Optional API Keys in `.env`:** Gemini LLM chat (`GEMINI_API_KEY`), Google OAuth (`GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`), live OpenWeather forecasts (`OPENWEATHER_API_KEY`), live `data.gov.in` mandi sync (`DATA_GOV_IN_API_KEY`), Twilio WhatsApp/SMS notifications (`TWILIO_ENABLED=true` + SID/Token).

---

## 6. Troubleshooting
- **Port `8080` already in use:** Edit `FRONTEND_PORT=8080` inside `.env` (for example `8088`), update `FRONTEND_URL=http://localhost:8088`, and run `docker compose up -d`.
- **PostgreSQL/MongoDB Authentication Failed after deleting `.env`:** `START-AGRISENSE.ps1` automatically restores the saved passwords from `%LOCALAPPDATA%\AgriSense\offline-credentials.env`. If launching on a volume whose credentials came from an earlier `.env`, restore that original `.env` rather than generating random passwords.
- **`ai-service` still starting:** Allow up to 45–90 seconds on first cold boot for TensorFlow & ChromaDB initialization (`docker compose logs -f ai-service`).
