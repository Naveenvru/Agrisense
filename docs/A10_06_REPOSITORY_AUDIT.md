# A10-06 — Repository and Artifact Audit

**Audit date:** 2026-12-08  
**Scope:** Read-only inventory before implementation. No training was run and no dataset/model artifact was modified.

## Executive findings

The reference market counts are verified in this checkout. The supplied-file inventory records 26 yearly source CSVs (2001–2026), 75,984,017 rows, and 6,931,592,001 bytes. All 26 source files exist in the current local `ai-service/csv/` directory, and their SHA-256 hashes match the tracked Stage 1 inventory. The Stage 2 report reconciles all 75,984,017 inputs into 74,091,286 clean, 1,892,666 quarantined, and 65 review rows. The five Stage 3 Parquet footers report 15,370,800 total rows and 96 columns per commodity output.

These files are ignored by Git. The current local `ai-service/data/` tree has 938 files and 11,795,013,739 bytes, but only 368 files / 37,496,852 bytes are tracked. A fresh clone will not contain the raw 26 CSVs, generated market features, most split partitions, or the Stage 5 trained artifacts. Existing tracked discovery manifests do not replace the missing source data or describe the derived pipeline outputs adequately.

The forecast registry currently present at `ai-service/models/stage5-v1/model_registry.json` has 62 entries (61 `VALIDATED`, one `VALIDATED_TOP_PERFORMER`). It has no artifact SHA-256 fields, no entries pass the API's baseline-evidence predicate, and it lives under an ignored path. The inference route currently fails closed when this registry or a baseline-qualified model is missing. Do not infer production approval from its `VALIDATED` strings.

## 1. Dataset inventory and verified statistics

| Dataset family | Current local evidence | Fresh-clone status | Finding |
|---|---|---|---|
| Raw historical market CSVs | 26 annual files, 2001–2026; 75,984,017 rows; 6,931,592,001 bytes; min/max source dates 2001-01-10 to 2026-04-20; 26/26 source hashes verified. | Missing: `ai-service/csv/` is ignored by `ai-service/.gitignore`. | Source hashes and per-file row/date counts are tracked in `ai-service/data/metadata/stage1_supplied/supplied_file_inventory.csv`, but the CSV bytes are local-only. |
| Stage 2 normalized/clean data | Summary: 75,984,017 classified; clean 74,091,286; quarantine 1,892,666; review 65; reconciliation passes. Local Stage 2 clean partitions total about 3.87 GB; quarantine partitions about 92.8 MB. | Missing: `ai-service/data/` is ignored. | Pipeline version `stage2-v1`; preserves invalid/conflicting records in quarantine/review. The audit summary contains source hashes but generated files have no tracked content hashes. |
| Stage 3 engineered market features | Five commodity Parquets: Paddy 3,363,157; Wheat 3,124,529; Potato 3,114,273; Onion 3,038,407; Tomato 2,730,434 rows; 96 columns each. Total 15,370,800 rows. | Missing: ignored. | Pipeline report says `stage3-v1`; weather and arrivals unavailable, prices nominal with units unverified. |
| Stage 4 chronological splits | Reported 192,522,510 manifest rows across target definitions, horizons, folds, and repeated expanding windows. Split boundaries are train through 2019, validation 2020–21 / 2022–23 / 2024–25, and isolated final holdout 2026. Target-date-aware purging is reported; random split is false. | Missing: ignored split Parquets and reports. | Existing split generation is chronological and preserves exact-calendar, tolerance-calendar, and next-observation targets separately. Split reports and metadata embed this machine's absolute paths. |
| Weather inputs | Five local source files, roughly 6.5 MB, plus generated weather/price feature work. | Missing where under ignored `ai-service/data/`. | Do not treat local weather features as portable without source manifests and hashes. |
| PlantVillage subset | 304 images / 38 classes; tracked manifest checksum `e1c401e784c7c73718602654c8bd4991e2f5063923b16048e0668565157fe616`; tracked image sample is small. | The tracked 304-image subset is available. | Adequate for a small smoke test, not a replacement for the much larger training dataset referenced by the EfficientNet transfer audit. |
| PlantDoc subset | 47 images; manifest checksum `8b38c33a01f840a00dacd2c30a0152daad7a618a605a41c7421d8da695e34e5f`; license marked unverified and production eligibility false. | Tracked small subset is available. | Evaluation-only/domain-shift sample according to the manifest. |
| Legacy root `datasets/` | Four local files (about 5.96 MB) exist, but the directory is ignored and no files are tracked. | Missing. | Includes unrelated weather/agricultural tables; not used as the verified Stage 2 source by evidence inspected here. |
| Legacy `agrisense_outputs/` | Eight tracked files, 7.72 MB. Existing manifest flags the smoothed Haryana/Jind CSV/model output as quarantined/synthetic; `pricedataset.csv` is misnamed rainfall data. | Present in Git. | Not suitable as market training provenance. Preserve but do not enroll as approved source data. |

## 2. Git, ignored data, and artifact inventory

- Git LFS is installed, but `git lfs ls-files` reports no LFS-managed files.
- `.gitignore` excludes root `datasets/`, `ai-service/data/`, `ai-service/csv/`, generated reports, `.parquet`, and `ai-service/models/stage*/` outputs. This avoids ordinary Git history growth but leaves important artifacts missing from a clean checkout.
- Current local `ai-service/data/`: 938 files / 11,795,013,739 bytes. Tracked subset: 368 files / 37,496,852 bytes. The remaining derived data and source files are ignored.
- Current local `ai-service/models/`: 77 files / about 202.8 MB. Ten files are tracked; most Stage 5 model files and registry are ignored. Current local `ai-service/artifacts/` contains three tracked files / about 6.37 MB. Root `artifacts/` contains a second tracked MobileNet artifact with a different SHA-256 than the AI-service copy.
- There are five tracked legacy forecast joblib files under `ai-service/models/forecasting/`, 60 current Stage 5 LightGBM artifacts in the ignored Stage 5 directory, and two additional Stage 5 registry entries without standalone model files (baseline/ensemble entries). Current Stage 5 model files are not available to clean clones.
- The original EfficientNet-B4 checkpoint is tracked at 98,030,480 bytes and its SHA-256 matches the pinned value `4f34b8da5c996362a6d20582a090f1f9a67926e591922156a780046c66493fed`. A 74 MB head-only `.keras` candidate is tracked separately; it is not the production inference checkpoint.
- The local 6.36 MB MobileNet checkpoint copies at `ai-service/artifacts/` and root `artifacts/` have different hashes, so they are not interchangeable duplicates. The older MobileNet training report records 2.63% test accuracy across 38 classes; it is not suitable for production approval.

## 3. Forecasting pipeline, split, and inference audit

- Stage 2 (`stage2-v1`) uses DuckDB, records source file/row hashes and content hashes, normalizes dates/numbers, validates monotonic price ranges, deduplicates natural keys, and quarantines/reviews invalid/conflicting rows. Raw CSVs are not modified.
- Stage 3 (`stage3-v1`) generates lag, rolling, calendar, and target features per commodity. The 96-column artifacts are generated and ignored. Existing reports describe historical-only features and leakage checks.
- Stage 4 uses chronological expanding folds and target-date-aware purging. Split report metadata includes date boundaries and lineage keys, but generated split data and reports are ignored and contain absolute `C:\Users\Naveen M\...` paths.
- Stage 5 code compares learned models with last-observation and seasonal-naive baselines. Its current writer produces `VALIDATED` strings but does not provide artifact hashes or all baseline metrics required by the inference API. Its registry is local-only.
- The market inference route loads from `ai-service/models/stage5-v1`, reads that ignored registry, and currently requires a model with explicit baseline metrics and improvement on both MAE and RMSE. The local 62-entry registry has zero qualifying records, so the route returns no model. This is the correct fail-closed outcome. It does not currently verify an artifact hash or require a provenance-backed `APPROVED` state.
- Stage 5 evaluation files report five commodity final-holdout results for horizon 1, but do not by themselves prove baseline improvement for each artifact. The older single-model reports are not evidence for the current 62 registry entries.
- The feature pipeline and split generator accept data-root arguments; several generated reports and registry entries nevertheless store absolute paths. Training orchestration defaults to `/content/drive/MyDrive/AgriSense_ML` and `/content/runtime_data`, rather than resolving user-specific paths from environment configuration.

## 4. Disease model and dataset audit

- Production inference in `ai-service/src/disease_detection/inference/predict.py` loads only the pinned EfficientNet-B4 `.h5` checkpoint, verifies its SHA-256, validates a 380×380 RGB input and 38 output classes, and uses RGB resize with nearest-neighbor interpolation. The model contains its own input rescaling, so inference keeps pixels in `[0,255]`.
- The tracked checkpoint hash matches `EFFICIENTNETB4.md`. A model file hash is documented, but the training dataset/configuration and complete training run provenance are not stored in a tracked machine-readable model record.
- The tracked 74 MB candidate model and its test report refer to an external training root `D:\mpmc notes\dataset1\Dataset`, with grouped source-family split and a 23-class evaluation list. The candidate is not loaded by production inference. Its report cautions that the test data may overlap upstream PlantVillage and is not independent field evidence.
- An older MobileNetV3 training report records test accuracy 0.0263 (2.63%) on a tiny 114-sample 38-class test set; this model is not an acceptable fallback. Do not mark it approved.
- The current EfficientNet serving path has fixed class mapping and preprocessing constants in code. The 304-image tracked PlantVillage subset is not the 35,725-image dataset used in the head-only candidate audit. A fresh clone can reproduce only the small subset unless the larger source is separately provided.

## 5. Dependency and reproducibility infrastructure

- `ai-service/requirements.txt` contains the AI service dependencies; the repository also has separate `requirements*.txt` files, notebooks with installation cells, and a root virtual environment. There is no lockfile or unified environment lock. Full dependency locking belongs to A10-07 per scope.
- `ai-service/src/training/config.py` and `configs/training_config.yaml` already define seeds, model hyperparameters, features, folds, hardware hints, and checkpoint/storage directories. These are templates; prior Stage 5 artifacts are not consistently linked to a frozen config, Python/framework environment, hardware record, git commit, and source dataset version.
- `ai-service/src/training/checkpoint_manager.py`, pre-training guard, and synthetic smoke-test code exist. The synthetic test is not a substitute for a fresh-clone dataset/artifact verification, and its report must remain distinct from full retraining.
- The market `dataset_manifest.json` is a prior discovery manifest with several `discovery_only` entries and no files. `dataset_manifest_verified.json` covers selected raw/derived snapshots and quarantine decisions, but does not cover all five Stage 3 outputs, Stage 4 split partitions, feature schema lineage, model run configurations, or current Stage 5 artifact hashes.

## 6. Audit verdict before implementation

The current Stage 2/3/4 data-processing and chronological split logic is substantially present and should be preserved. Source data are available and hash-verified in this working machine, but essential files are ignored, so full dataset/training reproducibility from a fresh clone is not currently established. Forecast inference is fail-closed today, but its ignored registry and missing artifact hashes prevent strong portable approval. EfficientNet inference has a verified tracked checkpoint and fixed preprocessing, but the production model's full dataset/training provenance is incomplete; the newer trained candidate is not wired to inference and its large external source is not in Git.

No training was run during this audit. No input dataset, split, report, model, or registry was changed to produce these findings.
