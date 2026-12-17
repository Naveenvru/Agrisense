# Troubleshooting

## Docker Engine is unavailable

Start Docker Desktop, wait until the engine is ready, then run `scripts\STATUS-AGRISENSE.ps1`.

## A required credential is missing

Edit `Configuration\.env`. Setup reports placeholder variable names only; it never prints secret values. Do not paste keys or passwords into chat or terminal commands.

## Model initialization or AI health fails

Run `scripts\STATUS-AGRISENSE.ps1` and `scripts\CHECK-HEALTH.ps1`. The first start needs internet access to download Qwen3. The AI health check also requires the BGE model files, a seeded Chroma collection, and Ollama model availability. Retry safely with `scripts\START-AGRISENSE.ps1`; the persistent volumes retain completed downloads.

## Frontend is unavailable

Check that port 8080 is free and inspect `docker compose -p agrisense-release-v4 --env-file Configuration\.env logs --tail 100 frontend backend`.

## Data recovery

Run `scripts\BACKUP-AGRISENSE.ps1` before restoring. Restore only into the V4 volumes. Do not delete, prune, or recreate database or ChromaDB volumes as a troubleshooting step.

## Memory pressure

Close other heavy applications, keep the Ollama context at 2048 tokens, and use the configured Qwen3 1.7B model. Do not raise the parallel request count or context length without increasing Docker memory.
