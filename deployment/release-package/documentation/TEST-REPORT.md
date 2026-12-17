# AgriSense V4 test report

**Status:** Local application tests passed, but Docker Hub publication is partial and the remote clean-room test is blocked.  
**Local test project:** `agrisense-v4-cleanroom`; its separate test volumes were retained after stopping its containers.

| Check | Result | Evidence |
|---|---|---|
| V3 preservation | PASS | V3 containers remained healthy. `D:\AgriSense-Final-Release` and its volumes were not modified. |
| TAR checksum and load | PASS | The seven-image TAR checksum matches `5646d8e10431a7d1a05b031fb51565d8ffa475684caf155e2aac8e9cca51751a`; manifest has no V3 aliases; `docker load` succeeded. |
| Local image mapping | PASS | Four custom image IDs match the release manifest and requested Docker Hub repository names. |
| Local DB/migration | PASS | Isolated PostGIS and MongoDB healthy; migrator and DB verification exited successfully. |
| Neural BGE-M3 | PASS (local) | Actual model weights loaded; health reported `sentence-transformers`, 1,024 dimensions, and 36 documents. |
| Retrieval and citations | PASS / KNOWN LIMITATION | Kannada koleroga, paddy, tomato, and arecanut searches returned relevant sources. Broad mandi-price search did not rank a dedicated market source in the top three. |
| Ollama and RAG generation | PASS (local) | `qwen3:1.7b` generated a grounded answer with three citations; direct AI response used `ollama_ok`, no fallback, in 26.6 seconds. Model persisted after Ollama restart. |
| Backend/frontend/land parcels | PASS (local) | Frontend/API health, registration/login, authenticated land-parcels GET, and backend-to-Ollama chat with three citations passed. |
| Docker Hub auth/visibility | PASS | Existing login maps to `naveenvru`; all four custom repos were confirmed public before push. No credential was printed. |
| Backend remote image | PASS | `naveenvru/agrisense-backend:v4` push completed; remote OCI index digest matches local ID `sha256:1a7618a2ee1722df34e42f02e50612c82a6edd1731efb2da0b0fa79d32c4f3f0`. |
| Frontend remote image | PASS | `naveenvru/agrisense-frontend:v4` push completed; remote OCI index digest matches local ID `sha256:0b6afcb1c2db95878f30351cca8328728ee150e89cf48d0825323df99d28dcf6`. |
| AI service remote image | FAIL / BLOCKED | Two `docker push` attempts failed during blob upload with `use of closed network connection`; remote `v4` tag check returned not found. Partial content-addressed blobs may exist, but no manifest/tag was committed. |
| BGE-M3 remote image | NOT STARTED | Push was not started after the AI upload uncertainty, following the stop-on-uncertainty instruction. |
| Remote clean-room deployment | BLOCKED | The AI and BGE-M3 remote tags are unavailable, so a complete pull-based Compose test could not be run. No remote clean-room success is claimed. |
| Gemini | NOT TESTED | No Gemini key was available. |

The initial local RAG test found duplicate BGE model loading; sharing the startup knowledge-base instance fixed the memory issue and local direct/backend RAG tests passed. The published backend and frontend are independently verified. Resume only after the network path allows the AI layer upload to complete; then verify its manifest, push BGE-M3, and run the remote clean-room test using only pulled images.
