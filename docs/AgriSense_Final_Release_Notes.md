# AgriSense — Final Release Notes (`v2-final` Reconciled Offline Release)

**Release Date:** 2026-12-13  
**Git Branch:** `deployment/gcp-cloud-run`  
**Versioned Distribution:** `D:\AgriSense-Offline-Final`  
**Preserved Baseline Deployment:** `D:\AgriSense-Offline` (`:local`, untouched)

---

## Highlights & Improvements in `v2-final`

1. **Docker Image & Repository Reconciliation (`Phase 2`):**
   - Built updated container images (`agrisense-frontend:v2-final`, `agrisense-backend:v2-final`, `agrisense-ai-service:v2-final`) incorporating uncommitted Twilio WhatsApp notification services, phone-verification DTOs, Settings/Notifications UI updates, and `29_twilio_whatsapp_notifications.sql`.
   - Verified cleanly in isolated Compose stack `agrisense_v2_test` (`28` SQL migrations applied, `migrator` exit `0`, all 5 services healthy).
2. **Kannada Cross-Lingual RAG Fix (`Phase 6`):**
   - Fixed Indic combining-vowel stripping in `ai-service/src/rag/bge_m3_kb.py` and expanded deterministic cross-lingual concept aliases (`ಟೊಮೆಟೊ`, `ರೋಗ`, etc.) across `bge_m3_embeddings.py`, `bge_m3_kb.py`, and `multilingual_chain.py` without modifying stored ChromaDB vectors.
   - Kannada query `"ಟೊಮೆಟೊ ಎಲೆ ರೋಗ ನಿರ್ವಹಣೆ ಹೇಗೆ?"` now ranks `iihr_tomato_bacterial_fungal_blights` `#1` (verified via pytest & isolated `/api/ai/rag/query`).
3. **Disease Screening Uncertainty Calibration (`Phase 3`):**
   - Updated `_apply_crop_compatibility` in `ai-service/api/routes/disease.py` so crop mismatches downgrade `confidence_tier` to `UNCERTAIN_CROP_MISMATCH` and force `requires_expert_verification = True`.
4. **Market Trends Card Completeness (`Phase 9`):**
   - Updated `MarketPage.tsx` and `MarketService.ts` to display `previousAvgPrice` and `priceChangeAbs` alongside `avgPrice`, `priceChangePct`, `trend`, and `source`.
5. **Security & Offline Launcher Hardening (`Phases 14–16`):**
   - Synced `%LOCALAPPDATA%\AgriSense\offline-credentials.env` persistence and volume-guard checks into `START-AGRISENSE.ps1`.
   - Packaged `D:\AgriSense-Offline-Final` strictly without `.env` or `.env.bak*`, with complete SHA-256 checksums and `image-manifest.json`.

---

## Known Limitations Carried Honestly
- **Stage 5 Commodity Forecasting:** Remains `BLOCKED` by registry alignment (`APPROVED` baseline-comparison gate) and insufficient contiguous verified daily history (<31 days).
- **Internet-Dependent Providers (Disabled Offline):** Gemini AI chat, Google OAuth, OpenWeather live forecasts, `data.gov.in` mandi collection, and Twilio WhatsApp/SMS delivery require online keys in `.env`.
- **Second Physical Laptop Boot Test:** Pending physical hardware test (`BLOCKED` in current workspace).
- **Approval-Gated Live Actions:** Live `D:\AgriSense-Offline` Migration `29`, `harvest_intelligence` initial persistence (`0` docs), `market_prices_v2` `Unknown`-unit backfill, and `market_arrivals` (`0` docs) were intentionally not executed without approval.
