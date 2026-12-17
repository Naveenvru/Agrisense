# Docker RAG and Chatbot Deployment (v4)

This guide describes the repository's Docker Compose deployment and the locally verified v4 image set. The test results and known limitations are in the [v4 test report](DOCKER_RAG_CHATBOT_V4_TEST_REPORT.md).

## Services and networking

`docker-compose.yml` runs PostgreSQL/PostGIS, MongoDB, a one-shot database migrator, the FastAPI AI service, Ollama, the NestJS backend, and the Nginx frontend. Compose DNS names (`postgres`, `mongodb`, `ai-service`, and `ollama`) are used for container-to-container requests; only the frontend port is published to the host. The default frontend port is `8080`.

The V4 image references are `naveenvru/agrisense-ai-service:v4`, `naveenvru/agrisense-backend:v4`, `naveenvru/agrisense-frontend:v4`, and `naveenvru/agrisense-bge-m3-model:v4`. Backend and frontend tags are public and their remote manifests match the verified local images. AI-service push failed during blob upload, and BGE-M3 was not pushed; the complete remote deployment cannot yet be pulled. Ollama uses the official `ollama/ollama:0.40.22` runtime and downloads `qwen3:1.7b` into persistent `ollama_data`. The backend image also serves the one-shot migrator. The Compose project name `agrisense-release-v4` prefixes its volumes. See the test report for exact remote status.

## Configuration and startup

1. Copy `.env.example` to `.env`; replace the example PostgreSQL/MongoDB passwords, `JWT_SECRET`, and `AI_SERVICE_AUTH_TOKEN` with unique values. `JWT_SECRET` must be at least 32 characters. Keep `.env` private and do not commit it.
2. From the repository root, validate configuration and start the services:

   ```powershell
   docker compose config
   docker compose up -d --build
   docker compose ps
   ```

3. Open `http://localhost:8080` (or the configured `FRONTEND_PORT`). The AI service and databases are internal-only; do not publish their ports to the host.

Startup waits for healthy databases, successful schema migration/verification, healthy AI/RAG readiness, then the backend health endpoint before starting the frontend. The migrator is a one-shot job, so its inherited API healthcheck is disabled; its exit code and `db:verify` result determine startup success.

## RAG, model, and persistence settings

- `OFFLINE_MODE=strict_offline` and `ALLOW_HF_DOWNLOAD=false` are the defaults. The service loads local BGE-M3 weights when present and does not download weights implicitly.
- `BGE_M3_REQUIRED=true` requires packaged neural weights; health fails if the neural backend is unavailable.
- `AI_RAG_TIMEOUT_MS` controls the backend-to-AI request timeout; the Compose default is 165000 ms to allow local inference.
- `GEMINI_API_KEY` is optional. Gemini is tried first when configured; Ollama is the local generation fallback. If both are unavailable, the offline path returns retrieval-grounded text and reports provider status.
- ChromaDB, AI artifacts, Hugging Face model cache, backend storage, PostgreSQL, and MongoDB use named volumes. Do not remove these volumes to rebuild or update the images.

The AI healthcheck requires a ready service, healthy RAG endpoint, a nonempty collection, 1024-dimensional neural vectors, and the configured Ollama model. `/api/rag/health` reports provider and embedding status. A clean-room RAG request verified real Qwen3 generation with citations; broader mandi-price retrieval remains a known limitation.

## Update and recovery

Rebuild the application images and apply the Compose configuration with:

```powershell
docker compose build ai-service backend frontend
docker compose up -d
docker compose ps
```

For a restart/recovery check, use `docker compose restart`, then wait for the AI, backend, frontend, PostgreSQL, and MongoDB healthchecks to return healthy. Confirm the migrator exits successfully and inspect `docker compose logs migrator` for schema verification. Never use `docker compose down -v`, `docker volume prune`, or database recreation as a routine update/recovery step.

The v4 images were built locally and were not uploaded to Docker Hub. The v3 application image tags remain available as rollback images.
