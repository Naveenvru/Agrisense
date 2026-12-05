# AgriSense — Phase 4: Crop Recommendation Intelligence

> **Branch:** `main` (continuing unified stabilization work from Phases 1–3 on `main`)  
> **Reference:** AgriSense Independent Technical Audit (December 4, 2026 — Sections C, D, and H Phase 4)

---

## 1. Existing Architecture Inspection

Inspection confirmed that an initial 4-layer deterministic module already existed under `backend/src/crop-recommendations/`, `backend/src/crops/`, `backend/src/soil-intelligence/`, `backend/src/weather/`, `backend/src/land-parcels/`, `backend/src/farmer-crops/`, `backend/src/market/`, `backend/database/migrations/20_crop_recommendation_system.sql` & `21_seed_crop_agronomic_profiles.sql`, and `frontend/src/features/recommendations/`:
- Existing reusable services & entities preserved intact without duplicating modules: `Crop`, `CropAgronomicProfile`, `DistrictClimateNormal`, `CropRecommendationRun`, `CropRecommendationItem`, `CropRecommendationFeedback`, `CropCycleOutcome`, `SoilSuitabilityEngine`, `ClimateNormalsService`, `LandParcelsService`, `FarmerCropsService`, and `CropRecommendationOrchestrator`.
- **Gaps Remediated in Phase 4:**
  - Exposed `POST /crop-recommendations` directly alongside `POST /crop-recommendations/analyze`.
  - Eliminated silent defaulting when `season` was omitted (`dto.season ?? 'Kharif'`) and added mandatory abstention when coordinates, soil, irrigation, or season are missing/invalid or zero candidates pass hard filters.
  - Added versioned per-parameter rule ledger (`AgronomicRuleEvaluator`), missing/unverified provenance guards, optional genuine lab SHC N/P/K/OC evaluation, district-season crop history prior (`DistrictCropHistoryPrior`), and expanded feedback fields (`actualCropPlanted`, `sowingDate`, `harvestOutcomeSummary`, `isGroundTruthVerified = false`).

---

## 2. Candidate Dataset Audit Results

All seven candidate external datasets on `D:\mpmc notes\` were inspected directly via Python and persisted in [`ai-service/reports/phase4_candidate_dataset_audit.json`](file:///c:/Users/Naveen%20M/Desktop/Agrisense2/ai-service/reports/phase4_candidate_dataset_audit.json):

| Candidate Dataset | Observed Schema & Volume | Audit Verdict | Rejection / Restriction Basis |
| :--- | :--- | :--- | :--- |
| `D:\mpmc notes\dataset1\Dataset` | Directory of `35,749` PlantVillage leaf disease image files | **Unsuitable** | Image classification data only; zero parcel, soil, weather, season, or yield columns |
| `D:\mpmc notes\dataset2\crop_yield.csv` | `1,000,000` rows, `10` cols (`93.4 MB`), `0` nulls | **Rejected (Synthetic)** | Uniform Monte Carlo generation (~`250k` per cardinal Region North/South/East/West; `166.7k` per Crop; uniform rainfall/temp), zero India/Karnataka geography, no dates, and negative yields (`min = -1.1476 t/ha`) |
| `D:\mpmc notes\dataset3\irrigation_prediction.csv` | `10,000` rows, `20` cols (`1.20 MB`), `0` nulls | **Rejected (Simulated / Wrong Target)** | Target is `Irrigation_Need` (Low=`5864`, Medium=`3800`, High=`336`), uniform simulated distributions (~`2500` per Soil/Irrigation/Water_Source), cardinal regions only |
| `D:\mpmc notes\dataset4\Fertilizer Prediction.csv` | `100,000` rows, `9` cols (`3.87 MB`), `0` nulls | **Rejected (Synthetic / Wrong Target)** | Uniform synthetic fertilizer classes (~`14.2k` each across `7` fertilizers); `Temparature` typo; N/P/K without units, dates, season, or region |
| `D:\mpmc notes\dataset5\Crop_recommendation.csv` | `2,200` rows, `10` cols (`149 KB`), 2 all-null unnamed cols | **Rejected (Synthetic / Unaligned)** | Classic `100` rows × `22` crops synthetic benchmark; zero Karnataka districts, zero season, zero sowing month, zero irrigation/texture/dates |
| `D:\mpmc notes\dataset7\agricultural_yield_train.csv` & `test.csv` | `16,000` train + `4,000` test, `7` numeric cols | **Rejected (Synthetic / No Crop Target)** | Synthetic yield regression (`Soil_Quality` uniform `[50,100]`, `Seed_Variety` `0/1`); zero crop identity, geography, season, or dates |

---

## 3. Dataset Source & Licence Status

- Approved baseline crop profiles: `crops` + `crop_agronomic_profiles` (seeded from Migration 21 as `uasb-fao56-v1-draft` under **`draft-pending-agronomist-signoff`** citing FAO-56 / ICAR / UAS Bengaluru & Dharwad PoP baselines).
- Historical climate normals: `district_climate_normals` table (empty unless verified IMD/reanalysis census normals are loaded; 5-day OpenWeather forecasts are NEVER substituted).
- District-season crop priors: `district_crop_history_priors` table (empty unless verified ICRISAT / Directorate of Economics & Statistics census records are loaded; never fabricated).
- External `D:\mpmc notes\*` datasets: No license files bundled locally; all 6 CSV sets rejected as synthetic/unaligned.

---

## 4. Agronomic Rule Sources & Versioning

Implemented in [`backend/src/crop-recommendations/engines/agronomic-rule-evaluator.ts`](file:///c:/Users/Naveen%20M/Desktop/Agrisense2/backend/src/crop-recommendations/engines/agronomic-rule-evaluator.ts):
- Engine version: `2.1.0-deterministic`. Profile versions tracked on `CropAgronomicProfile` (`profileVersion`, `sourceReviewDate`, `validationStatus`, `provenanceSource`, `geographicApplicability`).
- Every evaluated parameter emits a structured rule object containing: `ruleId`, `cropId`, `parameter`, `requirement` (`min`/`max`/`categorical`), `unit`, `applicableSeason`, `geographicApplicability`, `sourceReference`, `sourceVersionOrReviewDate`, `evaluationOutcome` (`matched` | `partially_suitable` | `unsuitable` | `not_evaluated`), `observedValue`, `explanation`, `confidenceOrLimitations`, and `requiresAgronomistReview`.
- Parameters evaluated: `growing_season`, `sowing_window`, `temperature_suitability`, `rainfall_requirement`, `soil_ph`, `soil_texture`, `organic_carbon`, `nitrogen`, `phosphorus_and_potassium` (ONLY when genuine lab SHC measurements exist), `water_and_irrigation`, `crop_duration`, `crop_rotation`, `geographic_applicability`, and `district_history_prior`.
- Unverified/missing `provenanceSource` (`""`, `"unknown"`, `"unverified"`) blocks authoritative eligibility (`insufficient-evidence`) and flags `requiresAgronomistReview: true`.

---

## 5. Recommendation Pipeline, Scoring & Hard Filters

Pipeline executed by [`CropRecommendationOrchestrator`](file:///c:/Users/Naveen%20M/Desktop/Agrisense2/backend/src/crop-recommendations/crop-recommendation.orchestrator.ts):
1. Parcel Ownership & Context Verification (`LandParcelsService.findOneByUser`).
2. Coordinate, Season & Irrigation Pre-Checks (no silent season substitution).
3. Parallel Multi-Domain Evidence Retrieval (`SoilGrids` + optional farmer `SoilHealthCardDto`, `ClimateNormalsService`, `WeatherService` short-term forecast, `FarmerCropsService` rotation history, `DistrictCropHistoryAdapter` prior, `MarketService` read-only market summary).
4. Layer 1 Evidence Quality Validation (`EvidenceQualityValidator`) distinguishing `lab-measured`, `official-census`, `modeled-gridded`, and `short-term-forecast` reliability tiers and soil depth gaps (`0-5cm` topsoil vs `15-30cm` subsoil).
5. Hard Agronomic Filters (`AgronomicEligibilityEngine`): rejects incompatible seasons, far-outside sowing windows, failed same-family rotation conflicts, out-of-survival soil pH, incompatible irrigation / dry rainfed high-water paddy, lethal seasonal normal temperatures, and unverified rule provenance.
6. Deterministic Suitability Scoring (`AgronomicScoringEngine`): weighted `0-100` score over available factor weights (`soil=0.30`, `agroClimate=0.25`, `seasonAndRotation=0.25`, `water=0.20`). Completeness `< 50%` yields `insufficient-evidence`; `< 75%` caps eligibility at `conditional`. `scoreType` is explicitly `'deterministic_rule_suitability_score'` — never an ML probability.
7. District-History Prior & Ranking: historical district area share breaks exact ties strictly among already eligible/conditional crops and is never allowed to override hard filters.
8. Read-only explanation (`RecommendationExplanationService`) + immutable snapshot persistence (`crop_recommendation_runs` & `crop_recommendation_items`).

---

## 6. Mandatory Abstention Behavior

`abstained: true` and `recommendationStatus: 'abstained'` (with `recommendations: []`, explicit `missingInputs`, `reason`, and `requiredFarmerActions`) is enforced whenever:
- Target `season` cannot be determined (`missingInputs: ['season']`).
- Parcel GPS coordinates are missing or outside WGS84 bounds (`missingInputs: ['parcel_coordinates']`).
- Soil profile is unavailable (`missingInputs: ['soil_profile']`).
- Parcel irrigation status is missing (`missingInputs: ['irrigation_type']`).
- No candidate crop satisfies hard agronomic constraints (`status: 'no-eligible-crops'`).

### Example Recommendation Response (Abbreviated)
```json
{
  "runId": "3d2b...",
  "parcelId": "p-ka-1",
  "district": "Kolar",
  "state": "Karnataka",
  "season": "Kharif",
  "sowingMonth": 7,
  "status": "partial-evidence",
  "recommendationStatus": "partial_available",
  "abstained": false,
  "missingInputs": [],
  "reason": null,
  "requiredFarmerActions": [
    "Upload a regional Soil Health Card lab report to confirm topsoil + subsoil nutrients (pH, OC, N, P, K)."
  ],
  "topRankExplanation": "Ranked #1 (92.5/100, eligible) with 100% evidence completeness; matched [growing_season, sowing_window, temperature_suitability, rainfall_requirement, soil_ph, soil_texture, water_and_irrigation].",
  "scoringDisclaimer": "Suitability scores are deterministic rule-based agronomic evaluations (0-100), not trained ML probabilities.",
  "recommendations": [
    {
      "cropName": "Finger Millet (Ragi)",
      "agronomicRank": 1,
      "agronomicSuitabilityScore": 92.5,
      "scoreType": "deterministic_rule_suitability_score",
      "matchedFactors": ["growing_season", "sowing_window", "soil_ph", "water_and_irrigation"],
      "notEvaluatedFactors": ["phosphorus_and_potassium"],
      "recommendedSowingWindow": "Kharif: Jun, Jul, Aug",
      "waterAndIrrigationRequirements": "300–450 mm/season (Low); compatible methods: Rainfed, Sprinkler, Borewell"
    }
  ]
}
```

### Example Abstention Response
```json
{
  "runId": "9a1c...",
  "parcelId": "p-ka-missing-coords",
  "status": "insufficient-evidence",
  "recommendationStatus": "abstained",
  "abstained": true,
  "missingInputs": ["parcel_coordinates", "soil_profile"],
  "reason": "Recommendation abstained due to missing mandatory inputs: parcel_coordinates, soil_profile.",
  "requiredFarmerActions": [
    "Add valid parcel GPS coordinates (latitude/longitude) before running recommendations.",
    "Provide Soil Health Card lab measurements or ensure parcel coordinates can query SoilGrids."
  ],
  "recommendations": []
}
```

---

## 7. API Contracts, Database Changes & Security

- **Endpoints ([`CropRecommendationsController`](file:///c:/Users/Naveen%20M/Desktop/Agrisense2/backend/src/crop-recommendations/crop-recommendations.controller.ts))**:
  - `POST /crop-recommendations` and `POST /crop-recommendations/analyze` — authenticated (`JwtAuthGuard`), validated via `AnalyzeCropRecommendationDto`, owner-scoped via `LandParcelsService.findOneByUser()`.
  - `GET /crop-recommendations/history`, `GET /crop-recommendations/:runId`, `POST /crop-recommendations/:runId/feedback` (records `decisionStatus`, `actualCropPlanted`, `sowingDate`, `harvestOutcomeSummary` with `isGroundTruthVerified = false`).
- **Migration**: [`backend/database/migrations/22_crop_recommendation_phase4_enhancements.sql`](file:///c:/Users/Naveen%20M/Desktop/Agrisense2/backend/database/migrations/22_crop_recommendation_phase4_enhancements.sql) extends `crop_agronomic_profiles`, `crop_recommendation_feedback`, `crop_recommendation_runs`, and creates `district_crop_history_priors` without modifying or removing existing `crops` or `farmer_land_parcels`.

---

## 8. Optional ML Ranker Evaluation

Implemented [`ai-service/src/crop_recommendation_audit.py`](file:///c:/Users/Naveen%20M/Desktop/Agrisense2/ai-service/src/crop_recommendation_audit.py) evaluating RandomForest classifiers against a District-Season Popularity Baseline using chronological future-year and district-held-out splits (reporting macro F1, accuracy, per-crop precision/recall/F1, confusion matrix, by-district, and by-season breakdown).
- **Decision:** **ML model NOT promoted for production**. All local candidate datasets failed suitability checks; no verified Karnataka labeled plot-outcome dataset exists locally yet. The deterministic agronomic rules engine remains authoritative.

---

## 9. Verification Summary (Implemented vs Tested vs Runtime-Verified)

| Capability | Verification Classification | Evidence |
| :--- | :--- | :--- |
| Candidate dataset audit (`D:\mpmc notes\*`) | **Executed & Verified** | Inspected all 7 paths directly; persisted `phase4_candidate_dataset_audit.json` |
| Deterministic rules, hard filters, abstention & ownership (`phase4-recommendation.spec.ts` + 4 existing specs) | **Implemented, Compiled & Unit-Tested** | `npm --prefix backend run test -- --runInBand` (`44/45` suites passed = `145/149` tests; `5/5` suites = `19/19` tests in `src/crop-recommendations/`) |
| Python ML baseline promotion gate (`test_phase4_crop_recommendation_ml_eval.py`) | **Implemented & Unit-Tested** | `python -m pytest ai-service/tests/test_phase4_crop_recommendation_ml_eval.py ai-service/tests/test_phase3_data_engineering.py ...` (`34/34` passed) |
| Backend TypeScript compilation (`nest build`) | **Compiled** | Exit `0` |
| PostgreSQL migration execution (`20..22_*.sql`) & live agronomist profile sign-off | **Pending Runtime DB & Expert Sign-off** | Migrations written; requires live PostgreSQL migration run and UAS/KVK agronomist review before removing `draft-pending-agronomist-signoff` status |

- **Skipped Tests Note:** `backend/src/integrations/common/live-api-smoke.spec.ts` (`1` suite, `4` tests) skipped because `RUN_LIVE_API_SMOKE_TESTS` was unset.
