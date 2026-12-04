# Phase 2 — AI/ML Reliability

Branch: `release/48h-stabilization`  
Scope: AI/ML source reliability and truthful runtime status. No model retraining or architecture replacement was performed.

## Executive result

Phase 2 hardens the AI/ML paths so the service does not present fabricated market prices, synthetic forecasts, a deterministic hashing fallback as BGE-M3, or an unavailable Ollama model as an active LLM.

**Source changes are committed. Runtime acceptance is still pending.** The GitHub repository connection can edit and inspect source, but it has not executed the Python test suite, loaded model checkpoints, connected to Ollama/Gemini, or opened the local ChromaDB database.

## 2.1 Market-price fallback integrity

- Removed the bundled hard-coded APMC price benchmark table from the deterministic AI provider.
- Market answers now use only records loaded from the local mandi observation data.
- If no verified observation exists for a commodity, the response explicitly says the price is unavailable.
- If a requested market has no matching record, the engine no longer substitutes another market.
- Removed generated 1-day/7-day percentage-based projections and invented trend labels from deterministic market answers.
- Returned market answers identify the observation date and source when those fields exist.
- The market catalog and price endpoints now read only the raw Karnataka mandi feed; the processed canonical training dataset is no longer exposed as user-facing market observations.
- Raw records carry source, observation date, age, and a stale/recent flag. The freshness threshold is seven days.
- The checked-in feed contains observations dated 16 October 2026 in its visible records; as of 4 December 2026, these are stale and are explicitly flagged rather than described as live prices.
- Missing raw feed data produces empty catalogs/prices. No example markets or commodities are injected.
- Market service health no longer labels forecasting, disease detection, and RAG as universally operational.

## 2.2 Forecast artifact integrity

- Forecast model loading remains registry-gated and fails closed when no validated model registry exists.
- Malformed registries and model-load errors now return an unavailable model state instead of an unhandled server error.
- Forecast health reports how many validated registry entries point to artifacts that are actually present.
- The model-metrics endpoint now serves the revalidated horizon benchmark report and labels rows as offline aggregate benchmarks, rather than exposing the legacy synthetic-score CSV as current model metrics.
- The repository contains older artifacts under `models/forecasting/`, but the serving route expects a validated Stage 5 registry and compatible model interface under `models/stage5-v1/`. No matching registry is currently present on this branch.
- Existing aggregate evaluation files include suspicious near-perfect historical Ridge metrics; the forensic revalidation report itself warns that the old high score arose from synthetic/interpolated regularity. Those legacy artifacts were not silently promoted into production inference.

**Current expected behavior:** `POST /forecast` returns HTTP 503 until a compatible validated registry and artifact are supplied. This is intentional and safer than returning an unsupported prediction.

## 2.3 BGE-M3 / ChromaDB integrity

- The embedding adapter now reports the effective backend and model name.
- If local BAAI/bge-m3 transformer weights are unavailable, the service identifies the deterministic lexical hashing implementation as `agrisense-deterministic-hash-v1`; it does not label that fallback BGE-M3.
- If a transformer loads but fails during inference, the service raises an error instead of switching to hashing and mixing incompatible vector spaces.
- ChromaDB metadata records the actual backend for newly created collections.
- A persisted collection without explicit matching model and backend metadata, or with incompatible metadata, now fails closed and requires a consistent re-index before retrieval.
- Crop/category/language filters are no longer silently dropped if a filtered ChromaDB query fails.
- The multilingual RAG chain now requires a minimum retrieval relevance score before it generates an agronomic answer; matching a keyword in the question alone no longer makes an unrelated document count as relevant.
- RAG health and model endpoints report the actual embedder. RAG health is degraded when the transformer model is not active.
- Language endpoints list the 11 configured language codes and explicitly state that configuration is not independent quality evaluation.

**Important local migration note:** If an existing `ai-service/chroma_db` collection was created before the backend metadata was added, back it up and rebuild the collection with one consistent embedder. Legacy collections are intentionally treated as unverified, even if their model-name field looks plausible. Do not delete the existing database without making a backup.

## 2.4 Disease model integrity

- The existing EfficientNet-B4 inference path already pins a model revision and SHA-256 digest and validates the checkpoint before loading.
- Inference fails closed when the checkpoint is absent or its digest/model shape is invalid; it does not silently substitute the unrelated MobileNetV3 artifact.
- The API returns HTTP 503 when the verified disease model is unavailable.
- Model documentation states the PlantVillage class limitations and that confidence scores are not calibrated field accuracy.

The checkpoint is present in the repository, but its hash check and a real inference run have not been executed in this environment.

## 2.5 Gemini / Ollama behavior

- Gemini integration in the AI service now uses the `google-genai` SDK.
- Cloud LLM use is explicitly opt-in through `ENABLE_EXTERNAL_LLMS=true`; it remains disabled by default in the example environment.
- Gemini model selection uses `GEMINI_MODEL` or `LLM_MODEL_GEMINI`.
- Ollama health checks honor the configured host/port and require the exact configured model tag to be present.
- Ollama configuration now reads `OLLAMA_MODEL` as well as the legacy `LLM_MODEL`.
- If Ollama or the configured model is unavailable, the RAG engine reports and uses the deterministic retrieval synthesizer instead of claiming Gemma is running.
- RAG streaming now streams the already-grounded answer from the chain. It no longer makes a second unconstrained Ollama call that could produce text different from the cited answer.

## Environment configuration

For the AI service, copy `.env.example` to `.env` and set only the integrations you intend to run:

- `OLLAMA_BASE_URL` and `OLLAMA_MODEL` for local Ollama.
- `GEMINI_API_KEY`, `GEMINI_MODEL`, and `ENABLE_EXTERNAL_LLMS=true` only when cloud Gemini calls are intended.
- `ALLOW_HF_DOWNLOAD=false` keeps BGE-M3 loading local-only. The current requirements do not install `sentence-transformers`; the real BGE-M3 backend therefore remains unavailable unless that package and the model weights are separately provisioned. Without them, the service truthfully reports the deterministic fallback.

Never commit real API keys or credentials.

## Regression tests added or updated

- `tests/test_phase2_reliability.py`: no fabricated market prices/forecasts, no market substitution, no fake market catalog defaults, missing forecast registry status, honest embedding backend reporting, and no mixed-vector fallback.
- `tests/test_api.py`: accepts explicit degraded health and unavailable forecast states.
- `tests/test_offline_rag.py`: asserts the runtime-reported embedding backend and configured language list rather than assuming BGE-M3 is loaded.

## Remaining acceptance checks

These require the user's local environment and are not marked passed:

1. Run AI service pytest suite.
2. Confirm EfficientNet checkpoint SHA-256 and run a sample image inference.
3. Confirm the actual ChromaDB collection's embedding metadata; back up/re-index if incompatible.
4. Verify Ollama daemon and exact configured model tag on the user's machine.
5. Verify Gemini with a real API key only if external LLM use is enabled.
6. Supply a validated Stage 5 model registry and compatible artifact before enabling forecasts.
7. Run backend-to-AI service integration tests.

## Scope boundary

- No retraining or fine-tuning was performed.
- No unsupported forecast model was activated.
- No model checkpoint was replaced.
- No production credentials were added.
- All changes are confined to `release/48h-stabilization`; `main` was not modified.
