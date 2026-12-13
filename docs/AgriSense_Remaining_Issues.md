# AgriSense — Remaining Issues, Resolved Items & Honest Gaps

**Updated:** 2026-12-13 17:00 IST (2026-12-13T11:30:00Z)

---

## 1. Issues Resolved in This Master Execution

1. **RESOLVED (In Reconciled `v2-final` Build & `D:\AgriSense-Offline-Final`) — Host Repo vs. Docker Image Drift:** Rebuilt `agrisense-frontend:v2-final`, `agrisense-backend:v2-final`, and `agrisense-ai-service:v2-final`, synced `TWILIO_*` env vars & persistent credentials launcher, and verified Migration `29_twilio_whatsapp_notifications.sql` + new `/api/notifications/preferences` schema in isolated `agrisense_v2_test`. *(Live `D:\AgriSense-Offline` left untouched pending migration approval.)*
2. **RESOLVED — Kannada Tomato RAG Retrieval Failure:** Fixed Unicode combining-mark tokenization in `bge_m3_kb.py`, expanded cross-lingual synonym clusters in `bge_m3_embeddings.py`, and added bounded cross-script concept alignment for offline mode. Kannada query `"ಟೊಮೆಟೊ ಎಲೆ ರೋಗ ನಿರ್ವಹಣೆ ಹೇಗೆ?"` now retrieves `iihr_tomato_bacterial_fungal_blights` at rank `#1`.
3. **RESOLVED — Disease Crop-Mismatch High-Confidence Label:** `_apply_crop_compatibility` in `ai-service/api/routes/disease.py` now sets `confidence_tier = "UNCERTAIN_CROP_MISMATCH"` and `requires_expert_verification = True` whenever supplied crop disagrees with predicted crop.
4. **RESOLVED — Headless Browser UI Verification:** Ran real Chrome Puppeteer across all `13` live routes (`http://localhost:8080`), verified `0` broken images, `0` uncaught page errors, `0px` mobile overflow, and confirmed MarketPage Green Chilli / Kolar APMC trend rendering (`Average ₹4,000 / Quintal`, `73.91%`, `Rising`). Enhanced `MarketPage.tsx` (`v2-final`) to also render `Previous ₹2,300 · Change +₹1,700` explicitly.
5. **RESOLVED — Offline Package Hygiene (`D:\AgriSense-Offline-Final`):** Created clean `D:\AgriSense-Offline-Final` with ZERO `.env` / `.env.bak*` files and verified `checksums.sha256` + `images/image-manifest.json`.

---

## 2. Unresolved / Blocked Issues (Verified Remaining)

1. **Stage 5 Market Forecasting (`BLOCKED`):**
   - `stage5-v1/model_registry.json` (`62` entries, containing Windows paths `C:\Users\Naveen M\...` and status `VALIDATED`/`VALIDATED_TOP_PERFORMER`) is separate from `/app/provenance/model_registry.json` and lacks `APPROVED` baseline-qualification metadata (`baseline_mae`, `baseline_rmse`, `artifact_sha256`). Meanwhile MongoDB `market_prices_v2` lacks `>=31` contiguous recent verified `official` observations per series.
2. **Live Weather Forecast & Stale Cache (`BLOCKED` Offline):**
   - `OPENWEATHER_API_KEY` is blank in offline mode, so `GET /api/weather/forecast/10` returns honest `503` (producing expected `503` browser console errors on weather/market pages), and cached Bārāmati current observation (`2026-12-03`) shows `freshnessStatus: "stale"`.
3. **PlantVillage Disease Model Field Scope (`LIMITATION`):**
   - `plant_disease_efficientnetb4.h5` remains `CANDIDATE_OPT_IN` trained on 38 PlantVillage lab classes; `candidates/efficientnetb4_dataset1_head_only.keras` is an un-fetched `133`-byte Git LFS pointer. Real-world field images outside PlantVillage remain screening signals only.
4. **Live `D:\AgriSense-Offline` Pending Migration 29 (`APPROVAL GATED`):**
   - Running `D:\AgriSense-Offline` stays on `v1` (`27` migrations) until user approves switching/migrating live data or deploying `D:\AgriSense-Offline-Final`.
5. **Market `Unknown` Units (`246` `data_gov_in_agmarknet` rows):**
   - Upstream `data.gov.in` API omitted `unit`/`price_unit`; records remain `'Unknown'` per strict provenance policy until an explicit correction rule is approved.
6. **Market Arrivals (`0` docs) & Harvest Intelligence (`0` docs):**
   - `market_arrivals` awaits genuine daily market-level datasets; `harvest_intelligence` awaits explicit user approval before triggering writes.
7. **PostGIS Parcel Boundaries & Empty Soil/Satellite Tables:**
   - `0/14` `farmer_land_parcels` have `boundary_geom` polygons populated; `parcel_soil_cache`, `satellite_vegetation_observations`, and `farmer_documents` are empty.
8. **Offline Deterministic RAG Abstention Precision & Second-PC Field Test (`BLOCKED`):**
   - Deterministic 1024-d hash fallback (`BGE_M3_REQUIRED=false`) scored `57.14%` abstention accuracy on `phase8_benchmark` (out-of-KB English/Kannada queries containing generic tokens exceeded `0.18`); BAAI/bge-m3 neural weights are not bundled offline (`strict_offline_no_hf`). Physical cold-boot test on a second Windows laptop has not yet been executed.
