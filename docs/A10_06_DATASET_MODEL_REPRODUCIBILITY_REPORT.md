# A10-06 — Dataset and ML Model Artifact Reproducibility Report

**Audit and implementation date:** 2026-12-08
**Scope:** A10-06 only. No model training or retraining was run.

## 1. Repository audit

The read-only pre-implementation findings are preserved in [A10_06_REPOSITORY_AUDIT.md](A10_06_REPOSITORY_AUDIT.md). Existing Stage 2 cleaning, Stage 3 feature generation, Stage 4 chronological splitting, forecasting architecture, and disease inference architecture were retained. The audit established that most market data and Stage 5 outputs are local and Git-ignored, while the tracked EfficientNet checkpoint has a known SHA-256 but incomplete training provenance.

## 2. Dataset inventory and verified statistics

| Dataset | Version | Files | Rows / images | Verification and notes |
|---|---|---:|---:|---|
| Raw annual market CSVs | `market-raw-v1` | 26 | 75,984,017 | Source hashes match the tracked Stage 1 inventory; date coverage 2001-01-10 to 2026-04-20. |
| Stage 2 clean | `stage2-v1` | 32 | 74,091,286 | Derived from raw; transformation version recorded. |
| Stage 2 quarantine and review | `stage2-v1` | 62 | 1,892,731 | 1,892,666 quarantined plus 65 review rows. |
| Stage 3 features | `stage3-v1` | 5 | 15,370,800 | Five commodities, 96 columns per commodity output. |
| Stage 4 chronological splits | `stage4-v1` | 450 | 192,522,510 | Expanding chronological windows with target-date-aware purging. |
| Tracked PlantVillage smoke subset | `plantvillage-sample-v1` | 304 | 304 images | Manifest verification passed 304/304. The subset covers 38 classes and is not the full training source. |
| Tracked PlantDoc evaluation subset | `plantdoc-subset-v1` | 47 | 47 images | Small evaluation/domain-shift subset; license remains unverified. |
| Private Dataset1 candidate source | `dataset1-grouped-seed-20261205` | 27,294 | 27,294 images | Latest verification passed 27,294/27,294. Original audit saw 35,725 valid images and one corrupt image; grouped split representatives cover 23 classes. License/source URL and independence from upstream PlantVillage are unverified. |

Market reconciliation is 75,984,017 input rows = 74,091,286 clean + 1,892,666 quarantine + 65 review. Stage 4 total is the sum of split-partition records, not a count of unique source observations.

## 3. Git-tracked and ignored artifact inventory

The audit found 938 local files / 11,795,013,739 bytes under `ai-service/data/`, of which 368 files / 37,496,852 bytes were tracked at audit time. Raw market CSVs, most derived data, and Stage 5 models/registry are ignored; a clean checkout therefore cannot recreate those inputs without an external copy. Small provenance manifests and registry metadata are now under `ai-service/provenance/`. A10-06 added no raw dataset or model binary payloads. Existing tracked small samples and legacy artifacts remain as documented in the audit.

## 4. Dataset manifest design

Versioned JSON manifests now cover raw market sources, Stage 2 clean and quarantine/review data, Stage 3 features, Stage 4 splits, PlantVillage smoke images, PlantDoc evaluation images, the Dataset1 candidate split, and the unavailable upstream PlantVillage training source. Each available file entry records a portable relative path, byte size, SHA-256, schema/count metadata where applicable, and date coverage where applicable. Derived manifests reference their parent dataset version and record transform, feature, or split versions. Missing upstream data is represented explicitly as `MISSING`, rather than as an empty successful dataset.

## 5. Source hashing strategy

SHA-256 is computed by streaming file contents. The verifier checks existence, size, hash, schema, and row/image count when recorded, and rejects paths that escape the configured root. Run manifests redact credential-like values and machine-specific absolute paths. Unit tests cover changed/missing files, path traversal, schema drift, and artifact tampering. The market raw hashes were also compared with the existing tracked Stage 1 inventory during the repository audit; the latest private Dataset1 manifest verification checked all 27,294 referenced files with zero failures.

## 6. Preprocessing and feature versioning

The manifests record Stage 2 normalization as `stage2-v1` and market feature generation as `stage3-v1`; the feature manifest records five commodities and 96 output columns per commodity. Stage 2 clean data records raw-market lineage. Disease metadata records the 380×380 RGB nearest-neighbor preprocessing contract, class mapping, and the model’s 0–255 input range. Disease transformation metadata does not establish the full original training run: its upstream training dataset is explicitly marked missing.

## 7. Chronological split configuration

The Stage 4 manifest records `stage4-v1`, parent `stage3-v1`, no random shuffle, expanding chronological windows, and target-date-aware purging. The recorded configuration trains through 2019-12-31; validation windows are 2020–2021, 2022–2023, and 2024–2025; the final holdout is 2026. Existing Stage 4 validation tests passed. This work did not regenerate or alter split partitions.

## 8. Experiment tracking design

Market benchmark runs now record a run ID, seed/configuration, source dataset and feature schema references, code/environment metadata, and artifact/report references. The training checkpoint manager similarly emits a run manifest and hash-backed portable artifact metadata. Disease candidate training writes run/config references and registers a candidate only after its existing evaluation path; it does not approve itself. No run was created by training during A10-06, and no experiment should be inferred from the provenance snapshot alone.

## 9. Model registry implementation

`ai-service/provenance/model_registry.json` is the tracked registry. Records include task, state, portable artifact path, artifact SHA-256, dataset/run references, and evaluation evidence. Candidate approval requires a named human approver and reason. Forecast approval requires a matched evaluation period and evidence that the model beats last-observation and seasonal-naive baselines on MAE and RMSE, with finite WAPE and R². Disease approval requires an independent held-out test. Hash mismatch, missing artifacts, rejected records, or insufficient evidence prevent deployment. The current registry contains one disease `CANDIDATE` and no approved production model.

## 10. Forecasting model status

No market model was approved. The old local registry's `VALIDATED` strings do not establish the new approval criteria and its old records lack the required artifact hashes/evidence. The API reads the tracked registry, checks the selected model hash and evidence, and remains fail-closed; forecast requests return unavailable until an evidence-backed model is registered and approved. The Stage 5 benchmark pipeline was not run and no forecast artifact was changed.

## 11. Disease model artifact status

The tracked EfficientNet-B4 checkpoint hash is `4f34b8da5c996362a6d20582a090f1f9a67926e591922156a780046c66493fed`. Its input preprocessing and 38-class output mapping are recorded, and an isolated real-artifact load/inference smoke check passed. Its original training dataset/run provenance and independent field evaluation are not established, so the registry keeps it `CANDIDATE`; production inference correctly stays unavailable. The 27,294-image Dataset1 audit snapshot is not proof of the upstream training source or independent evaluation.

## 12. Storage and retrieval strategy

Large market datasets and private disease datasets stay in external/local storage; manifests identify roots through `AGRISENSE_MARKET_SOURCE_ROOT`, `AGRISENSE_MARKET_DATA_ROOT`, `AGRISENSE_DISEASE_DATASET_ROOT`, and `AGRISENSE_PLANTVILLAGE_TRAINING_ROOT`. Model and registry locations use `AGRISENSE_FORECAST_MODEL_ROOT`, `AGRISENSE_DISEASE_MODEL_ROOT`, and `AGRISENSE_MODEL_REGISTRY_PATH`. Defaults resolve beneath the service checkout where applicable. No paid storage service was introduced. A clean clone must mount/copy the private source files and set the matching root variables before verification or training.

## 13. Colab workflow

The crop-intelligence notebook builder now accepts `AGRISENSE_CROP_INTELLIGENCE_ROOT` and emits portable root references. Disease documentation describes mounting private data, setting the data/model/report roots, snapshotting and verifying manifests, then running the existing training flow. These instructions and generated references were inspected locally; no Colab runtime, GPU session, external Drive mount, or end-to-end Colab execution was available or run.

## 14. Clean-clone reproduction results

**Not passed as a full clean-clone reproduction.** The tracked 304-image PlantVillage manifest verified locally, and the private Dataset1 manifest verified against the currently mounted local source. This checkout is not a clean clone, and a new clone will not contain the ignored raw/derived market data or private Dataset1 images. No clean clone was provisioned, and full training/inference reproduction cannot be claimed until those sources and an approved model artifact are mounted and verified. The project environment is also not locked; dependency locking is A10-07.

## 15. Tests executed and actual outcomes

- Provenance, market forecast, and disease inference suites: **27 passed, 6 skipped**. Skips are expected because production serving tests require an approved disease model; the current model is intentionally a candidate. The isolated artifact smoke test passed.
- Existing Stage 4 split and Stage 5 validation suites: **18 passed**.
- Python compilation of the touched Python modules: **passed**.
- PlantVillage smoke manifest verification: **304/304 verified, 0 failed**.
- Dataset1 candidate manifest verification: **27,294/27,294 verified, 0 failed**.
- Two pytest runs emitted dependency deprecation warnings; no test failures remained.

## 16. Files changed

Implementation files: `ai-service/src/mlops/reproducibility.py` (new), `ai-service/scripts/reproducibility.py` (new), `ai-service/api/routes/market.py`, `ai-service/src/disease_detection/inference/predict.py`, `ai-service/src/disease_detection/training/efficientnetb4_transfer.py`, `ai-service/scripts/stage5_model_benchmarking.py`, `ai-service/src/training/checkpoint_manager.py`, `ai-service/src/training/config.py`, `ai-service/configs/training_config.yaml`, `ai-service/scripts/audit_supplied_market_data.py`, `ai-service/src/crop_recommendation_audit.py`, `ai-service/AgriSense_Crop_Intelligence/build_colab_notebook.py`, `ai-service/models/disease/EFFICIENTNETB4.md`, `ai-service/.env.example`, and `ai-service/.gitignore`. Tests changed: `ai-service/tests/test_ml_reproducibility.py` (new), `ai-service/tests/test_market_forecast.py`, and `ai-service/tests/test_disease_inference.py`. Generated metadata: nine JSON files in `ai-service/provenance/datasets/`, `ai-service/provenance/disease_class_map_v1.json`, `ai-service/provenance/disease_model_metadata_v1.json`, and `ai-service/provenance/model_registry.json`. Documentation: this report and the pre-implementation `docs/A10_06_REPOSITORY_AUDIT.md`. The repository also contains unrelated and earlier phase changes; this list does not attribute those to A10-06.

## 17. Known limitations

- The full PlantVillage training source and its original version/hash are unknown; its manifest is `MISSING`.
- The external Dataset1 source license and source URL are unknown, and its independence from upstream PlantVillage has not been proven.
- No Stage 5 run or disease retraining was performed, by design.
- No forecast model satisfies the new evidence gate; the current disease checkpoint lacks complete training provenance and independent evaluation.
- Existing ignored market data and external image sources are absent from a fresh clone unless restored separately.
- The repository's Python dependencies are not fully locked. The audit environment's local `.venv` lacked PyArrow; verification/tests ran with the installed system Python 3.13 environment. Full locking remains A10-07.

## 18. Remaining risks

Production model loading will remain unavailable until a human reviews complete provenance and independent evaluation evidence and explicitly approves the candidate. Reproducibility still depends on retaining the private data at the configured external roots. A manifest proves the current file bytes, not dataset licensing, scientific validity, absence of source overlap, or reproducibility of an undocumented historical training run. Colab behavior and a fresh-clone workflow still need execution in an environment where all required data and dependencies are available.

## 19. Manual verification instructions

From the repository root, configure the external roots in `ai-service/.env` or the shell, then run the following from `ai-service` after installing `requirements.txt` in a compatible environment:

```powershell
$env:AGRISENSE_MARKET_SOURCE_ROOT = '<mounted-market-csv-root>'
$env:AGRISENSE_MARKET_DATA_ROOT = '<mounted-market-data-root>'
$env:AGRISENSE_DISEASE_DATASET_ROOT = '<mounted-private-disease-dataset-root>'
python scripts/reproducibility.py verify provenance/datasets/market_raw_v1.json --root $env:AGRISENSE_MARKET_SOURCE_ROOT
python scripts/reproducibility.py verify provenance/datasets/market_stage2_clean_v1.json --root $env:AGRISENSE_MARKET_DATA_ROOT
python scripts/reproducibility.py verify provenance/datasets/disease_dataset1_candidate_v1.json --root $env:AGRISENSE_DISEASE_DATASET_ROOT
python scripts/reproducibility.py verify provenance/datasets/disease_plantvillage_smoke_v1.json --root .
```

Use `snapshot-market` or `snapshot-disease` only after mounting the corresponding data. Candidate registration and approval commands are available through `python scripts/reproducibility.py --help`; approval must follow review of actual evaluation evidence and must not be used to bypass the gates. The final command verifies the tracked 304-image subset; it does not retrieve external data or approve a model.

## 20. Final status

**PARTIALLY COMPLETE.** Dataset manifests, hashing and verification, lineage/version metadata, portable root configuration, experiment/run metadata, candidate registry, approval gates, and fail-closed inference are implemented and covered by the checks above. The full acceptance criteria are not met because a clean-clone data/artifact reproduction was not completed, the full disease training provenance is unavailable, no model has sufficient approval evidence, and Colab execution was not verified. No training was run, and no large dataset/model binary was added by A10-06.
