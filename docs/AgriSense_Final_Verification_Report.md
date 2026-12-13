# AgriSense — Final Master Verification Report

**Verification Timestamp:** 2026-12-13 17:00 IST (2026-12-13T11:30:00Z)  
**Live Runtime Tested:** `D:\AgriSense-Offline` (`http://localhost:8080`, preserved without unapproved migrations or data mutations)  
**Reconciled Package & Isolated Build Verified:** `D:\AgriSense-Offline-Final` (`agrisense-*-v2-final` tested on isolated Compose project `agrisense_v2_test`, port `18080`)  
**Repository Workspace:** `c:\Users\Naveen M\Desktop\Agrisense2` (`deployment/gcp-cloud-run`)

---

## 1. Executive Classification

**Overall Verdict:** **READY WITH DOCUMENTED LIMITATIONS**

All core offline capabilities — JWT auth, farmer/parcel/crop management, transactional crop calendars, Market Prices & historical Market Trends (`Green Chilli` / `Kolar APMC`), PlantVillage `EfficientNetB4` leaf screening with crop-mismatch uncertainty calibration, offline English + Kannada RAG retrieval, Marketplace read workflows, and Docker persistence — are verified across source builds, isolated containers, live APIs (`http://localhost:8080`), and headless Google Chrome (`13` live routes + `8` mocked E2E routes).

### Unresolved / Blocked Boundaries (Non-Fabricated)
1. **Second Physical Laptop Cold-Boot Test (`BLOCKED`):** Not executed on separate physical hardware in this session.
2. **Stage 5 Market Price Forecasting (`BLOCKED`):** `GET /api/market/forecast` honestly returns `503` because `market_prices_v2` lacks >=31 contiguous verified official days per series, and `stage5-v1/model_registry.json` (`62` entries, hardcoded Windows paths, status `VALIDATED` / `VALIDATED_TOP_PERFORMER`) is neither merged into `/app/provenance/model_registry.json` nor `APPROVED` with baseline-comparison evidence. (All `60+` LightGBM `.joblib` artifacts load cleanly with `num_feature() == 18`.)
3. **Live Weather Forecast (`BLOCKED` Offline):** `OPENWEATHER_API_KEY` is intentionally blank in offline `.env`; `GET /api/weather/forecast/10` returns honest `503`, while `current/10` returns stale Bārāmati cache (`2026-12-03T21:28:29Z`).
4. **Live `D:\AgriSense-Offline` Runtime vs. `v2-final` Package:** Migration `29_twilio_whatsapp_notifications.sql` and source reconciliation fixes were verified inside an **isolated temporary Compose stack** (`agrisense_v2_test`) and exported to `D:\AgriSense-Offline-Final`, preserving the running `D:\AgriSense-Offline` Postgres database (27 migrations) without running unapproved production migrations.
5. **Approval-Gated / Intentionally Empty Collections:** `harvest_intelligence` (`0` docs; dry-run prepared below) and `market_arrivals` (`0` docs; only annual district aggregates exist locally) remain empty.

---

## 2. Automated Test & Build Results Executed in This Session

| Suite / Command | Scope | Result | Notes |
|---|---|---|---|
| **Backend `npm run build`** | TypeScript 6.0 / NestJS 11 | **PASS (`0` errors)** | Verified after all notification & source edits |
| **Backend `npx jest` (4 targeted specs)** | Weather, Market, Agronomy/Adaptive Calendar, Twilio WhatsApp integration | **PASS (`4/4` suites, `20/20` tests)** | `twilio-whatsapp.integration.spec.ts`, `weather.service.spec.ts`, `market.service.spec.ts`, `crop-cycle-agronomy.service.spec.ts` |
| **Frontend `npm test`** | Phase 9 service + SSR/component tests (`phase9-integration.test.mjs`) | **PASS (`8/8` tests)** | Re-run after `MarketPage.tsx` & `MarketService.ts` edits |
| **Frontend `npm run test:e2e`** | Vite build (`1,141` modules, `2.09s`) + Chrome Puppeteer (`phase9-e2e-browser.mjs`) | **PASS (`8` desktop + `5` mobile routes, `0` console errors)** | Interactive Crop Rec, Disease Upload, and AI Drawer verified |
| **Live Chrome QA on `http://localhost:8080`** | Signed-in `farmer@agrisense.io` across `13` routes + `5` mobile widths | **PASS (`13/13` non-empty, `0` page errors, `0` broken images, `0px` mobile overflow)** | Only console errors were `503` on `/api/weather/forecast/10` (expected offline) and one `404`; MarketPage Green Chilli / Kolar APMC trend card confirmed live |
| **AI Service `pytest` (RAG & Disease)** | `test_phase8_rag_security_and_eval.py`, `test_rag_ingestion_auth.py`, `test_offline_rag.py`, `test_disease_inference.py` | **PASS (`34/34` candidate-on + `2/2` fail-closed candidate-off)** | Includes new regressions for Kannada tomato blight retrieval & crop-mismatch uncertainty calibration |
| **AI Service Phase 8 Benchmark (`use_hf_if_available=False`)** | `19` curated EN (`10`) + KN (`9`) benchmark queries | **Measured:** Overall `68.42%` (`EN 70.0%`, `KN 66.67%`), Recall `100%`, Citation `84.21%`, Abstention `57.14%` | Empirical deterministic-fallback metrics (no BGE-M3 neural weights loaded) |
| **Isolated `v2-final` Compose Stack (`agrisense_v2_test`)** | Fresh Postgres + PostGIS + MongoDB + Migrator + AI + Backend + Frontend (`:18080`) | **PASS (all 5 containers `healthy` in `26s`)** | Migration `29` columns verified (`users.is_phone_verified`, `notification_preferences.preferred_channel`, `phone_verification_code_hash`); Twilio prefs schema (`200`), Kannada Tomato RAG (`iihr_tomato_bacterial_fungal_blights` rank `#1`), Disease `UNCERTAIN_CROP_MISMATCH` (`True`) verified |

---

## 3. Code Corrections Implemented & Verified

1. **Kannada RAG Cross-Lingual Alignment (`ai-service/src/rag/bge_m3_kb.py`, `bge_m3_embeddings.py`, `multilingual_chain.py`):**
   - *Cause:* `str.isalnum()` stripped Kannada combining vowel marks (`Mn`/`Mc`), fragmenting Indic tokens, while `agronomic_synonyms` lacked `tomato` / `ಟೊಮೆಟೊ` / `ಎಲೆ ರೋಗ` anchors and `fetch_k=3` excluded English tomato blight docs before reranking.
   - *Fix:* Implemented Unicode-category-preserving tokenization (`L`/`M`/`N`), expanded deterministic cross-lingual synonym anchors (fixing mixed-script typos), widened candidate fetch (`min(total_docs, max(n_results * 10, 35))`) inside ACL filters for non-neural KBs, and marked `cross_lingual_aligned=True` ONLY on verified cross-script crop concept overlaps without mutating ChromaDB storage. Query `"ಟೊಮೆಟೊ ಎಲೆ ರೋಗ ನಿರ್ವಹಣೆ ಹೇಗೆ?"` now returns **`iihr_tomato_bacterial_fungal_blights`** at rank `#1`.
2. **Disease Crop-Mismatch Calibration (`ai-service/api/routes/disease.py`):**
   - *Cause:* When a farmer supplied a crop (e.g. `Apple`) and PlantVillage classified another crop (e.g. `Blueberry___healthy` at `97.8%`), `_apply_crop_compatibility` kept `confidence_tier: "HIGH_CONFIDENCE"` and `requires_expert_verification: false`.
   - *Fix:* Any `crop_compatibility == "mismatch"` now sets `confidence_tier = "UNCERTAIN_CROP_MISMATCH"` and `requires_expert_verification = True`, ensuring `DiseasePage.tsx` displays uncertainty advisories prominently.
3. **Market Trend Previous Price & Absolute Delta Display (`frontend/src/features/market/components/MarketPage.tsx`, `MarketService.ts`):**
   - Rendered `previousAvgPrice` (`Previous ₹2,300`) and `priceChangeAbs` (`Change +₹1,700`) directly inside the Trend card alongside `Average ₹4,000 / Quintal` and `73.91%`.
4. **Offline Deployment Template & Script Reconciliation (`AgriSense-Offline/*` -> `D:\AgriSense-Offline-Final`):**
   - Synced `TWILIO_*` env vars into offline `docker-compose.yml` & `.env.example`, restored persistent `%LOCALAPPDATA%\AgriSense\offline-credentials.env` handling into repo `START-AGRISENSE.ps1` (with BOM-free UTF-8 writing), and built/exported clean versioned `v2-final` Docker images without exposing `.env` files.

---

## 4. Phase 7 Harvest Intelligence — Dry-Run Assessment (NO DB WRITES)

Because MongoDB `harvest_intelligence` is currently `0` docs and `HarvestIntelligenceController.getSummary()` lazily writes on first call, **no assessment endpoint was triggered**. Based on live read-only inspection of PostgreSQL `farmer_crops`, `crops`, `farmer_land_parcels`, and `calendar_events` (evaluated as of `2026-12-13`):

| Farmer Crop ID | Owner | Crop & Variety | Parcel (Acres) | Sowing -> Expected Harvest | Days Elapsed / Total | Est. Stage & Readiness Basis | Calendar Events |
|---:|---|---|---|---:|---|---|---:|
| `1` | `ravi@agrisense.test` | Tomato (`Pusa Ruby`) | North Field (`5.00`) | `2026-06-24` -> `2026-09-22` | `172` / `90d` | `overdue` (>82d past expected harvest; GDD = `null` without stored OpenWeather temp series) | `5` |
| `7` | `farmer@agrisense.io` | Tomato (`Pusa Ruby`) | Baramati Green Parcel A (`6.50`) | `2026-09-15` -> `2026-12-20` | `89` / `96d` | `ripening` (~93% duration elapsed; 7 days remaining; GDD = `null` as parcel history is empty) | `6` |
| `8` | `farmer@agrisense.io` | Wheat (`Sharbati Gold`) | Baramati River Parcel B (`5.00`) | `2026-10-10` -> `2027-02-15` | `64` / `128d` | `vegetative`/`reproductive` (50% duration elapsed; 64 days remaining) | `4` |
| `9` | `suresh.farmer@agrisense.io` | Onion (`Nashik Red F1`) | Niphad Block (`12.00`) | `2026-08-25` -> `2026-11-30` | `110` / `97d` | `overdue` (`13` days past expected harvest) | `4` |
| `10` | `suresh.farmer@agrisense.io` | Potato (`Kufri Jyoti`) | Godavari Basin (`10.00`) | `2026-10-01` -> `2027-01-10` | `73` / `101d` | `reproductive`/`ripening` (~72% elapsed; `0` calendar events -> risk note for low activity tracking) | `0` |
| `13` | `demo.farmer@agrisense.test` | Tomato (`Arka Rakshak`) | Bangarpet North (`4.50`) | `2026-11-14` -> `2027-02-12` | `29` / `90d` | `vegetative` (~32% elapsed; Kolar, Karnataka) | `4` |
| `14` | `demo.farmer@agrisense.test` | Maize (`NAH-1137 Hybrid`) | Bangarpet East (`2.00`) | `2026-11-21` -> `2027-02-24` | `22` / `95d` | `seedling`/`vegetative` (~23% elapsed; Kolar, Karnataka) | `2` |

*Approval Required:* Generating and storing these `10` active crop documents into MongoDB (`harvest_intelligence` + `harvest_history`) will occur only if you explicitly approve calling `GET /api/harvest-intelligence/summary` per active farmer or approve running the assessment job.
