# AgriSense V4 installation

## First installation

1. Install Docker Desktop for Windows with WSL 2 and start it.
2. Open PowerShell in this package folder.
3. Run `scripts\SETUP-AGRISENSE.ps1` once. If it creates `Configuration\.env`, open that file in Notepad, set unique database passwords and long random JWT/AI-service secrets, then run setup again. Add a Gemini key only if you want Gemini enabled.
4. Wait for the installer to pull the public V4 images, initialize the model volumes, run migrations, and pass all health checks.
5. Open `http://localhost:8080`.

The package is not ready for installation from Docker Hub yet: backend and frontend `v4` tags are public, but the AI-service and BGE-M3 model `v4` tags are not available. Do not run setup until all four tags are published and the remote clean-room test passes. The package Compose file already references all four intended public names. A Docker Hub login will not be required once those repositories are public. The first Ollama model download needs an internet connection and is saved in a persistent Docker volume.

## Daily use

- Start: `scripts\START-AGRISENSE.ps1`
- Stop safely: `scripts\STOP-AGRISENSE.ps1`
- Check containers and model: `scripts\STATUS-AGRISENSE.ps1`
- Check service health: `scripts\CHECK-HEALTH.ps1`
- Back up databases and application data: `scripts\BACKUP-AGRISENSE.ps1`

Stopping the stack keeps all V4 volumes. Do not remove the Compose volumes when updating or troubleshooting; they contain the databases, ChromaDB, BGE-M3, Ollama model, and application files.

## Updating

Download and unpack the new package beside the old one, then preserve the existing `Configuration\.env`. Run `START-AGRISENSE.ps1` from the updated package. Back up first. Do not run `docker compose down -v` or Docker prune commands.

## Recovery

Restore the PostgreSQL custom dump with `pg_restore`, the MongoDB archive with `mongorestore --archive --gzip`, and the ChromaDB archive into the V4 Chroma volume while the V4 services are stopped. Keep a copy of the current backup before restoring. Re-run `CHECK-HEALTH.ps1` afterward.
