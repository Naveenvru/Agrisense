# AgriSense V4 release manifest

**Release:** V4 candidate — partial Docker Hub publication  
**Docker Hub owner:** `naveenvru`  
**Compose project:** `agrisense-release-v4`  
**Verification date:** 2026-12-14

## Images

| Image | Tag | Local size | Local config SHA-256 | Remote status |
|---|---|---:|---|---|
| `naveenvru/agrisense-backend` | `v4` | 0.57 GB | `1a7618a2ee1722df34e42f02e50612c82a6edd1731efb2da0b0fa79d32c4f3f0` | Published; remote OCI index digest `sha256:1a7618a2ee1722df34e42f02e50612c82a6edd1731efb2da0b0fa79d32c4f3f0` verified |
| `naveenvru/agrisense-frontend` | `v4` | 0.09 GB | `0b6afcb1c2db95878f30351cca8328728ee150e89cf48d0825323df99d28dcf6` | Published; remote OCI index digest `sha256:0b6afcb1c2db95878f30351cca8328728ee150e89cf48d0825323df99d28dcf6` verified |
| `naveenvru/agrisense-ai-service` | `v4` | 8.38 GB | `a7303e3526b0e2974e75583cd68c5a92c6637d3f559a5702210e61340a745dfb` | Not published; two uploads ended with proxy `use of closed network connection`; remote tag check returned not found |
| `naveenvru/agrisense-bge-m3-model` | `v4` | 3.91 GB | `6358b464266c9f0695cca9238ae42918d87e8d35521abc6c6457cd9fdc431f76` | Built and locally verified; push not started per stop-on-uncertainty instruction |
| `ollama/ollama` | `0.40.22` | 8.56 GB | `d7edb5650ebf7affccf385e66c64dd65c73bb4d49b8d56f9d1250f5873ffcc06` | Official runtime; not pushed to custom repos |
| `postgis/postgis` | `16-3.4` | 0.85 GB | `44126d872ac91993766c341e369c539e8196614321765d36a6f1bab0419a5fa5` | Official image; not pushed to custom repos |
| `mongo` | `7` | 1.19 GB | `3210401160ca092340cc794e2c26a428032b9b7b17cefc96a7e347d894bb1e02` | Official image; not pushed to custom repos |

The four custom repositories were confirmed public and their `v4` tags were absent before publishing. Backend and frontend tags are public and pullable by tag. AI and BGE-M3 tags remain unavailable; the full Compose stack cannot yet be pulled from Docker Hub. No third-party runtime or database image was pushed into a custom repository.

## Pull commands for confirmed tags

```powershell
docker pull naveenvru/agrisense-backend:v4
docker pull naveenvru/agrisense-frontend:v4
```

The Compose file uses the intended names `naveenvru/agrisense-backend:v4`, `naveenvru/agrisense-frontend:v4`, `naveenvru/agrisense-ai-service:v4`, and `naveenvru/agrisense-bge-m3-model:v4`. `docker compose pull` will fail until the latter two are published and verified.

## Model details

- Generation: Ollama `qwen3:1.7b`, Q4_K_M, about 1.4 GB download, Apache-2.0 license. The official runtime plus persistent `ollama_data` volume and first-start model pull are used; no custom Ollama model image is included.
- Embedding: `BAAI/bge-m3`, pinned revision `5617a9f61b028005a4858fdac845db406aefb181`, neural 1,024-dimensional embeddings, MIT license. The custom BGE image contains the actual weights.
- Local Ollama-backed RAG generation and citations passed. Gemini was not tested. Broad mandi-price retrieval remains a known limitation; see `TEST-REPORT.md`.

## TAR backup

The original seven-image archive remains unchanged. Its manifest has exactly the intended V4 and official image tags and no V3 aliases; `docker load` succeeded.

- Archive: `images/agrisense-v4-images.tar` (6.97 GB)
- SHA-256: `5646d8e10431a7d1a05b031fb51565d8ffa475684caf155e2aac8e9cca51751a`
- Sidecar: `images/agrisense-v4-images.tar.sha256`
- Export date: 2026-12-14
