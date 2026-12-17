# AgriSense

AgriSense is a farm management and agricultural intelligence application with a React dashboard, a NestJS API, and a FastAPI AI service.

## Architecture

- **Frontend:** React 19, TypeScript, Vite; local development server on port `5173`.
- **Backend:** NestJS; PostgreSQL/PostGIS for relational data and MongoDB for market, weather, boundary, and intelligence documents. The API defaults to port `5000`.
- **AI service:** FastAPI for disease inference, market forecasting, and retrieval augmented generation. The documented local port is `8000`.
- **External providers:** OpenWeather, AGMARKNET/data.gov.in, SoilGrids, Gemini, Google OAuth, and optional notification providers. Configure credentials only in local `.env` files.

## Docker deployment

The repository includes Dockerfiles and a Docker Compose deployment. See the [Docker RAG/chatbot configuration guide](docs/DOCKER_RAG_CHATBOT_V4.md) and its [v4 verification report](docs/DOCKER_RAG_CHATBOT_V4_TEST_REPORT.md). The manual setup below is for local development.

## Prerequisites

- Node.js 22 (the verification environment used Node `22.13.1`) and npm.
- Python 3.11 or newer (the requirements file currently allows Python 3.13).
- PostgreSQL with the PostGIS extension available, and MongoDB reachable at the URI in `backend/.env`.
- `psql` for database setup. A Chrome or Edge installation is needed for the frontend browser test.

The Phase 10 GitHub Actions workflow runs component installs, builds, and tests; it does not provision databases, execute migrations, or verify live integrations. The current full AI test run has one order-dependent farmer-isolation failure; 24 pipeline report checks are skipped when their generated inputs are absent. See the verification report for details. The optional Windows `npm run mongo` helper expects MongoDB 8.2 at `C:\Program Files\MongoDB\Server\8.2\bin\mongod.exe` and writes data under the repository's `data/mongo_db` directory.

## Configure and start

Use three terminals after PostgreSQL, PostGIS, and MongoDB are running.

### 1. Configure and initialize PostgreSQL

Create an empty development database named `agrisense_db`. From PowerShell in `backend`, run the checked-in SQL files once, in numeric then filename order:

```powershell
$files = Get-ChildItem .\database\migrations\*.sql | Sort-Object @{ Expression = { [int]($_.BaseName.Split('_')[0]) } }, Name
$psqlArgs = @('-h', 'localhost', '-U', 'postgres', '-d', 'agrisense_db', '-v', 'ON_ERROR_STOP=1')
foreach ($file in $files) { $psqlArgs += @('-f', $file.FullName) }
& psql @psqlArgs
if ($LASTEXITCODE -ne 0) { throw 'Migration execution stopped; inspect the first failing SQL file.' }
```

The 26 SQL files include duplicate sequence numbers and seed data, and there is no migration ledger or automated migration command. This one-time ordering is for a fresh, disposable development database only; do not rerun it against an existing or production database. A failed run may have applied earlier files, so inspect the database before retrying.

### 2. Start the backend

```powershell
cd backend
Copy-Item .env.example .env
```

Set `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, and a unique `JWT_SECRET` of at least 32 characters in `backend/.env`. Set `AI_SERVICE_URL=http://localhost:8000` and the same random `AI_SERVICE_AUTH_TOKEN` in both backend and AI-service environments. Then:

```powershell
npm ci
npm run start:dev
```

The backend serves Swagger at `http://localhost:5000/api` and readiness at `http://localhost:5000/health`.

### 3. Start the AI service

```powershell
cd ai-service
Copy-Item .env.example .env
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn main:app --host 0.0.0.0 --port 8000
```

Set the shared service token, and add provider credentials only for integrations you intend to use. `GET /health` reports process liveness separately from disease model and retrieval readiness. The EfficientNet-B4 checkpoint is tracked and checksum-pinned. A small ChromaDB fixture is tracked, but it is not a production corpus or proof of compatibility across unpinned ChromaDB versions. BGE-M3 weights are not guaranteed to be available in a clean clone. See [the Phase 10 verification report](docs/PHASE_10_END_TO_END_VERIFICATION.md).

### 4. Start the frontend

```powershell
cd frontend
Copy-Item .env.example .env
npm ci
npm run dev
```

Open the Vite URL shown in the terminal. `VITE_API_URL` defaults to `http://localhost:5000`.

## Checks

Run each command from its service directory:

```powershell
npm run build
npm test
```

For the frontend browser test, run `npm run test:e2e`; it builds the static app and uses mocked API responses, and requires Chrome or Edge. For backend database-backed end-to-end tests, use `npm run test:e2e` only after preparing a disposable PostgreSQL/PostGIS database and MongoDB instance. AI-service tests use `python -m pytest -q` from `ai-service` with its virtual environment activated.

Frontend and backend dependencies are pinned by npm lockfiles. The AI service currently has an unpinned `requirements.txt` and no Python lockfile, so repeated installs can resolve different compatible versions.

## Current verification status

See [docs/PHASE_10_END_TO_END_VERIFICATION.md](docs/PHASE_10_END_TO_END_VERIFICATION.md) for the tested commit, build and test results, service blockers, security notes, and features that remain unverified. The repository does not currently establish production readiness.
