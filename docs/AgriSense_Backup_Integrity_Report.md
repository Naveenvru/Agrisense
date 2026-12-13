# AgriSense — Backup & Artifact Integrity Report

**Audit Timestamp:** 2026-12-13 17:00 IST (2026-12-13T11:30:00Z)  
**Backup Root:** `D:\AgriSense-BackupTest` (preserved completely untouched)

---

## 1. Verified Backup Checksums

| File (`D:\AgriSense-BackupTest`) | Size (Bytes) | SHA-256 Digest | Notes |
|---|---:|---|---|
| `local-agrisense_mongo-20261213.archive.gz` | 163,292 | `a1c9c0661b435f39ca3fef411e83837796347c47d365bfc8deceb647e6f700f0` | Restored 4,467 MongoDB documents (Option A) |
| `pre-merge-docker-postgres-20261213.dump` | 247,244 | `14434089ded195108e92f478018718bef2cb618a9fa7df521ba6b0a41645b31d` | Pre-merge Docker PostgreSQL safety dump |
| `pre-restore-docker-mongodb-20261213.archive.gz` | 3,530 | `5bd158ffd2ac50dcd22cbf643ac5b04d153fa8f074960c83d44466550319ff91` | Pre-restore Docker MongoDB safety backup |
| `agrisense-backup-20261212-175307\.env.backup` | 2,967 | `REDACTED_SECRET_FILE` | 2026-12-12 backup snapshot item |
| `agrisense-backup-20261212-175307\backend_storage.tar.gz` | 279 | `b2034234f994d900eaaed500ba45eb5d252ef5f68cecc9df7715159e50481a8c` | 2026-12-12 backup snapshot item |
| `agrisense-backup-20261212-175307\chroma_data.tar.gz` | 685,307 | `d6f3cd7fabb9ac615d759dc904121580817ae513ed555d42e6d28943332b3d21` | 2026-12-12 backup snapshot item |
| `agrisense-backup-20261212-175307\mongodb.archive.gz` | 4,102 | `0f0fb5a33a21f0b2fa4f119c93f426f98f53e9f3810c9bef27a47d2825a0e974` | 2026-12-12 backup snapshot item |
| `agrisense-backup-20261212-175307\postgres.dump` | 246,890 | `7d759bf80d0fd430d739fc2bd2d93d1b8833da632650e7c535292c23008ff1dc` | 2026-12-12 backup snapshot item |

---

## 2. Notes
- `.env.backup` inside `agrisense-backup-20261212-175307` contains environment secrets (`REDACTED_SECRET_FILE`) and must stay private on host storage.
- `local-agrisense_mongo-20261213.archive.gz` (`163,292` bytes) holds the `4,467` recovered MongoDB docs (live MongoDB now has `5,283` docs after deriving `816` daily `market_trends`).
- Running `D:\AgriSense-Offline\BACKUP-AGRISENSE.ps1` when convenient creates a fresh consolidated backup containing all `21` PG users, `5,283` MongoDB docs, and `150` ChromaDB vectors.
