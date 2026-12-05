"""Centralized Phase 3 dataset normalization, catalog synchronization, and audit runner.

Executes end-to-end offline engineering over authentic local assets:
1. Cleans and normalizes Karnataka authentic APMC observations (live + history JSONs),
   Open-Meteo Karnataka weather archives, and IMD 52-day Karnataka rainfall snapshot.
2. Generates domain quality validation JSON reports (never fabricating clean status).
3. Repairs stale/inaccurate manifests (market_dataset_manifest.csv, adds plantdoc_manifest.csv).
4. Emits Quarantine Registry (non-destructive separation of synthetic/misnamed datasets).
5. Writes machine-readable ai-service/data/metadata/dataset_catalog.json documenting all
   internal assets + researched Karnataka external targets & access gaps.
"""

from __future__ import annotations

import csv
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List

import pandas as pd

from .canonical import (
    normalize_imd_rainfall_csv,
    normalize_market_record,
    normalize_openmeteo_weather_json,
    write_canonical_parquet_polars,
)
from .incremental import merge_market_observations_idempotently
from .manifests import (
    ChecksumStatus,
    DatasetManifestEntry,
    LicenseStatus,
    QuarantineStatus,
    build_manifest_entry_for_file,
    compute_file_sha256,
    write_manifest_json,
)
from .quality import (
    MarketQualityValidator,
    WeatherQualityValidator,
    save_quality_report,
)
from .quarantine import QuarantineRegistry


def sync_plantdoc_manifest(repo_root: Path) -> Path:
    """Create plantdoc_manifest.csv indexing actual files inside data/raw/plantdoc/."""
    plantdoc_dir = repo_root / "ai-service" / "data" / "raw" / "plantdoc"
    manifest_path = repo_root / "ai-service" / "data" / "manifests" / "plantdoc_manifest.csv"
    manifest_path.parent.mkdir(parents=True, exist_ok=True)

    rows: List[Dict[str, Any]] = []
    if plantdoc_dir.exists():
        for img in sorted(plantdoc_dir.rglob("*")):
            if img.is_file() and img.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp"}:
                rows.append(
                    {
                        "class_label": img.parent.name,
                        "filename": img.name,
                        "relative_path": img.resolve().relative_to(repo_root.resolve()).as_posix(),
                        "size_bytes": img.stat().st_size,
                        "sha256": compute_file_sha256(img),
                        "source_dataset": "PlantDoc (Indian Institute of Technology / Singh et al.)",
                        "license_status": LicenseStatus.UNVERIFIED.value,
                        "license_note": "Research field-leaf dataset (CC BY 4.0 upstream; subset downloaded without local LICENSE file)",
                        "retrieval_date": "2026-11-04",
                    }
                )

    fieldnames = [
        "class_label",
        "filename",
        "relative_path",
        "size_bytes",
        "sha256",
        "source_dataset",
        "license_status",
        "license_note",
        "retrieval_date",
    ]
    with manifest_path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(rows)
    return manifest_path


def _load_karnataka_raw_market_observations(repo_root: Path):
    prices_dir = repo_root / "ai-service" / "data" / "raw" / "prices"
    hist_path = prices_dir / "karnataka_mandi_history.json"
    live_path = prices_dir / "karnataka_mandi_live.json"

    hist_obs = []
    if hist_path.exists():
        hist_raw = json.loads(hist_path.read_text(encoding="utf-8"))
        row_counter = 0
        for date_key, entries in sorted(hist_raw.items()):
            if not isinstance(entries, list):
                continue
            for item in entries:
                row_counter += 1
                raw_copy = dict(item)
                if "arrival_date" not in raw_copy:
                    raw_copy["arrival_date"] = date_key
                hist_obs.append(
                    normalize_market_record(
                        raw_copy,
                        source_provider="data.gov.in / Karnataka APMC History Mirror",
                        source_file=hist_path.name,
                        source_row=row_counter,
                        observation_type="observed",
                    )
                )

    live_obs = []
    if live_path.exists():
        live_raw = json.loads(live_path.read_text(encoding="utf-8"))
        rows = live_raw.get("records", []) if isinstance(live_raw, dict) else live_raw
        for idx, item in enumerate(rows, start=1):
            live_obs.append(
                normalize_market_record(
                    dict(item),
                    source_provider="data.gov.in / Karnataka APMC Live Snapshot",
                    source_file=live_path.name,
                    source_row=idx,
                    observation_type="observed",
                )
            )

    merged, merge_stats = merge_market_observations_idempotently(hist_obs, live_obs, is_backfill=False)
    return merged, merge_stats, len(hist_obs), len(live_obs)


def run_phase3_synchronization(repo_root: Path) -> Dict[str, Any]:
    """Execute full Phase 3 normalization, validation, quarantine, and catalog sync."""
    ai_root = repo_root / "ai-service"
    data_root = ai_root / "data"
    processed_dir = data_root / "processed"
    reports_dir = ai_root / "reports"
    manifests_dir = data_root / "manifests"
    metadata_dir = data_root / "metadata"
    quarantine_dir = data_root / "quarantine"
    processed_dir.mkdir(parents=True, exist_ok=True)
    reports_dir.mkdir(parents=True, exist_ok=True)

    # 1. Quarantine Registry (non-destructive)
    quarantine_registry = QuarantineRegistry.default(repo_root)
    quarantine_registry_path = quarantine_registry.save(quarantine_dir / "registry.json")

    # 2. PlantDoc Manifest
    plantdoc_manifest_path = sync_plantdoc_manifest(repo_root)

    # 3. Clean & Validate Karnataka Market Snapshot (Sep-Oct 2026)
    merged_market, market_merge_stats, hist_raw_n, live_raw_n = _load_karnataka_raw_market_observations(repo_root)
    valid_market_dicts = [o.to_dict() for o in merged_market if not o.is_quarantined]
    quarantined_market_rows = [o.to_dict() for o in merged_market if o.is_quarantined]

    kar_market_parquet = processed_dir / "karnataka_market_observations_clean.parquet"
    kar_market_csv = processed_dir / "karnataka_market_observations_clean.csv"
    write_canonical_parquet_polars(valid_market_dicts, kar_market_parquet)
    pd.DataFrame(valid_market_dicts).to_csv(kar_market_csv, index=False, encoding="utf-8")

    market_quality = MarketQualityValidator(
        pd.DataFrame(valid_market_dicts),
        dataset_name="karnataka_market_observations_clean",
    ).validate()
    market_quality["raw_input_counts"] = {
        "karnataka_mandi_history_rows": hist_raw_n,
        "karnataka_mandi_live_rows": live_raw_n,
        "merged_unique_rows": market_merge_stats["total_after_merge"],
        "quarantined_row_count": len(quarantined_market_rows),
    }
    market_quality_path = save_quality_report(
        market_quality, reports_dir / "karnataka_market_quality_report.json"
    )

    # 4. Clean & Validate Open-Meteo Karnataka Weather (2024-01-01..2026-05-10)
    weather_dir = data_root / "raw" / "weather"
    weather_obs = []
    for district_name, filename in (
        ("Bengaluru Urban", "weather_bengaluru_historical.json"),
        ("Hassan", "weather_hassan_historical.json"),
        ("Kolar", "weather_kolar_historical.json"),
        ("Mysuru", "weather_mysuru_historical.json"),
    ):
        jf = weather_dir / filename
        if jf.exists():
            weather_obs.extend(normalize_openmeteo_weather_json(jf, district=district_name))

    weather_dicts = [w.to_dict() for w in weather_obs]
    kar_weather_parquet = processed_dir / "karnataka_weather_clean.parquet"
    write_canonical_parquet_polars(weather_dicts, kar_weather_parquet)
    weather_quality = WeatherQualityValidator(
        pd.DataFrame(weather_dicts), dataset_name="karnataka_weather_clean"
    ).validate()
    weather_quality_path = save_quality_report(
        weather_quality, reports_dir / "karnataka_openmeteo_weather_quality_report.json"
    )

    # 5. Clean & Validate IMD 52-day Rainfall Snapshot (Karnataka subset, fixed BOM + blank header)
    imd_csv = weather_dir / "imd_state_district_rainfall_historical.csv"
    imd_obs, imd_other_states = normalize_imd_rainfall_csv(imd_csv, state_filter="KARNATAKA") if imd_csv.exists() else ([], 0)
    imd_dicts = [w.to_dict() for w in imd_obs]
    kar_imd_parquet = processed_dir / "karnataka_rainfall_snapshot_clean.parquet"
    write_canonical_parquet_polars(imd_dicts, kar_imd_parquet)
    imd_quality = WeatherQualityValidator(
        pd.DataFrame(imd_dicts), dataset_name="karnataka_rainfall_snapshot_clean"
    ).validate()
    imd_quality["other_state_rows_excluded"] = imd_other_states
    imd_quality_path = save_quality_report(
        imd_quality, reports_dir / "karnataka_imd_rainfall_quality_report.json"
    )

    # 6. Update market_dataset_manifest.csv accurately (fix the 0-record discrepancy!)
    live_json = data_root / "raw" / "prices" / "karnataka_mandi_live.json"
    hist_json = data_root / "raw" / "prices" / "karnataka_mandi_history.json"
    agra_csv = data_root / "raw" / "prices" / "agmarknet_historical_prices.csv"
    agra_rows = max(0, sum(1 for _ in agra_csv.open("r", encoding="utf-8", errors="ignore")) - 1) if agra_csv.exists() else 0

    market_manifest_rows = [
        {
            "dataset_id": "karnataka_apmc_live_snapshot",
            "name": "Karnataka APMC Daily Mandi Prices (2026-10-16 Snapshot)",
            "source": "data.gov.in / Karnataka State Agricultural Marketing Board mirror",
            "license": "Government Open Data License - India (GODL)",
            "license_status": LicenseStatus.VERIFIED.value,
            "path": "ai-service/data/raw/prices/karnataka_mandi_live.json",
            "records": live_raw_n,
            "sha256": compute_file_sha256(live_json) if live_json.exists() else "",
            "geographic_coverage": "Karnataka (All APMC Mandis)",
            "temporal_coverage": "2026-10-16 (stale snapshot relative to Dec 2026)",
            "quarantine_status": QuarantineStatus.RESTRICTED_DOMAIN.value,
        },
        {
            "dataset_id": "karnataka_apmc_history_snapshot",
            "name": "Karnataka APMC Historical Mandi Observations (7 dates Sep-Oct 2026)",
            "source": "data.gov.in / Karnataka APMCs",
            "license": "Government Open Data License - India (GODL)",
            "license_status": LicenseStatus.VERIFIED.value,
            "path": "ai-service/data/raw/prices/karnataka_mandi_history.json",
            "records": hist_raw_n,
            "sha256": compute_file_sha256(hist_json) if hist_json.exists() else "",
            "geographic_coverage": "Karnataka",
            "temporal_coverage": "2026-09-20 to 2026-10-16 (7 discrete dates)",
            "quarantine_status": QuarantineStatus.RESTRICTED_DOMAIN.value,
        },
        {
            "dataset_id": "karnataka_market_observations_clean",
            "name": "Karnataka Clean Canonical Market Observations (Deduplicated Snapshot)",
            "source": "Derived from karnataka_mandi_history.json + karnataka_mandi_live.json",
            "license": "Government Open Data License - India (GODL)",
            "license_status": LicenseStatus.VERIFIED.value,
            "path": "ai-service/data/processed/karnataka_market_observations_clean.parquet",
            "records": len(valid_market_dicts),
            "sha256": compute_file_sha256(kar_market_parquet),
            "geographic_coverage": "Karnataka",
            "temporal_coverage": "2026-09-20 to 2026-10-16 (7 discrete dates; stale for live API)",
            "quarantine_status": QuarantineStatus.RESTRICTED_DOMAIN.value,
        },
        {
            "dataset_id": "agmarknet_wholesale_agra_sample",
            "name": "AGMARKNET Agra Potato Historical Sample (2017-2021)",
            "source": "Directorate of Marketing & Inspection (DMI) / AGMARKNET mirror",
            "license": "Government Open Data License - India (GODL)",
            "license_status": LicenseStatus.VERIFIED.value,
            "path": "ai-service/data/raw/prices/agmarknet_historical_prices.csv",
            "records": agra_rows,
            "sha256": compute_file_sha256(agra_csv) if agra_csv.exists() else "",
            "geographic_coverage": "Agra, Uttar Pradesh (Outside Karnataka)",
            "temporal_coverage": "2017-01-31 to 2021-04-30",
            "quarantine_status": QuarantineStatus.RESTRICTED_DOMAIN.value,
        },
    ]
    mkt_manifest_csv = manifests_dir / "market_dataset_manifest.csv"
    with mkt_manifest_csv.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(market_manifest_rows[0].keys()))
        writer.writeheader()
        writer.writerows(market_manifest_rows)

    # 7. Machine-readable JSON Manifest & Centralized Dataset Catalog
    manifest_entries: List[DatasetManifestEntry] = [
        build_manifest_entry_for_file(
            dataset_id="karnataka_market_observations_clean",
            domain="market",
            name="Karnataka Clean Canonical Market Observations (Parquet)",
            file_path=kar_market_parquet,
            repo_root=repo_root,
            source_provider="data.gov.in / Karnataka APMC (GODL-India)",
            license_name="Government Open Data License - India (GODL)",
            license_status=LicenseStatus.VERIFIED,
            source_resource_id="9ef84268-d588-465a-a308-a864a43d0070",
            record_count=len(valid_market_dicts),
            geographic_coverage="Karnataka (Districts & APMCs)",
            temporal_coverage={"start_date": "2026-09-20", "end_date": "2026-10-16", "days_covered": 7},
            quarantine_status=QuarantineStatus.RESTRICTED_DOMAIN,
            quarantine_reason="Historical Sep-Oct 2026 snapshot only; live backfill requires DATA_GOV_IN_API_KEY.",
            production_eligible=False,
            eligibility_notes="Valid historical backfill / offline testing only; stale relative to December 2026.",
            intended_consumers=["market_historical_reference", "price_forecasting_backtest"],
            validation_report_path="ai-service/reports/karnataka_market_quality_report.json",
        ),
        build_manifest_entry_for_file(
            dataset_id="karnataka_weather_clean",
            domain="weather",
            name="Karnataka Open-Meteo ERA5 Reanalysis Daily Weather (4 Districts)",
            file_path=kar_weather_parquet,
            repo_root=repo_root,
            source_provider="Open-Meteo ERA5 Historical Archive",
            license_name="CC BY 4.0",
            license_status=LicenseStatus.VERIFIED,
            source_url="https://archive-api.open-meteo.com/v1/archive",
            record_count=len(weather_dicts),
            geographic_coverage="Karnataka (Bengaluru Urban, Hassan, Kolar, Mysuru)",
            temporal_coverage={"start_date": "2024-01-01", "end_date": "2026-05-10", "days_covered": 861},
            quarantine_status=QuarantineStatus.RESTRICTED_DOMAIN,
            quarantine_reason="4-district reanalysis subset (not direct IMD rain-gauge observation; label as reanalysis).",
            production_eligible=True,
            eligibility_notes="Valid for historical weather context across Bengaluru, Hassan, Kolar, and Mysuru.",
            intended_consumers=["weather_history", "feature_engineering"],
            validation_report_path="ai-service/reports/karnataka_openmeteo_weather_quality_report.json",
        ),
        build_manifest_entry_for_file(
            dataset_id="karnataka_rainfall_snapshot_clean",
            domain="weather",
            name="IMD District Rainfall Snapshot (Karnataka Cleaned Subset)",
            file_path=kar_imd_parquet,
            repo_root=repo_root,
            source_provider="India Meteorological Department / Community CSV Mirror",
            license_name="IMD / OGD India (unverified mirror attribution)",
            license_status=LicenseStatus.UNVERIFIED,
            record_count=len(imd_dicts),
            geographic_coverage="Karnataka Districts",
            temporal_coverage={"start_date": "2026-08-19", "end_date": "2026-10-09", "days_covered": 52},
            quarantine_status=QuarantineStatus.RESTRICTED_DOMAIN,
            quarantine_reason="52-day seasonal snapshot only; insufficient for multi-year climatology.",
            production_eligible=False,
            eligibility_notes="Restricted to Aug-Oct 2026 rainfall snapshot after BOM/header repair.",
            intended_consumers=["seasonal_rainfall_reference"],
            validation_report_path="ai-service/reports/karnataka_imd_rainfall_quality_report.json",
        ),
        build_manifest_entry_for_file(
            dataset_id="supplied_market_stage2_clean",
            domain="market",
            name="Supplied Multi-Year Market Prices (2001-2026 DuckDB Stage 2 Clean Partitions)",
            file_path=data_root / "stage2-v1" / "clean",
            repo_root=repo_root,
            source_provider="Local supplied AGMARKNET 2001-2026 CSV archive",
            license_name="Supplied Local Archive (GODL origin / internal training use)",
            license_status=LicenseStatus.UNVERIFIED,
            record_count=None,
            geographic_coverage="34 Indian States including Karnataka (2001-01-10 to 2026-04-21)",
            temporal_coverage={"start_date": "2001-01-10", "end_date": "2026-04-21"},
            quarantine_status=QuarantineStatus.RESTRICTED_DOMAIN,
            quarantine_reason="Retained for offline Stage 3-5 model R&D only; lacks arrival_quantity and explicit runtime API license artifact.",
            production_eligible=False,
            eligibility_notes="Offline ML training/backtesting pipeline only; excluded from live Decision Center claims.",
            intended_consumers=["forecasting_training_offline"],
            validation_report_path="ai-service/data/metadata/stage1_supplied/supplied_market_data_audit.json",
        ),
        build_manifest_entry_for_file(
            dataset_id="plantvillage_raw_subset",
            domain="disease_imagery",
            name="PlantVillage Leaf Disease Subset (38 Classes, Lab Background)",
            file_path=data_root / "manifests" / "plantvillage_manifest.csv",
            repo_root=repo_root,
            source_provider="Penn State / EPFL PlantVillage (spMohanty mirror)",
            license_name="CC BY-SA 4.0",
            license_status=LicenseStatus.VERIFIED,
            record_count=304,
            geographic_coverage="Controlled lab leaf photography (Non-region-specific)",
            quarantine_status=QuarantineStatus.RESTRICTED_DOMAIN,
            quarantine_reason="Lab-controlled backgrounds introduce field domain shift; small 304-image subset.",
            production_eligible=True,
            eligibility_notes="Baseline 38-class classifier training only; requires explicit field-condition confidence caveats.",
            intended_consumers=["disease_detection_training"],
            validation_report_path="ai-service/data/manifests/plantvillage_manifest.csv",
        ),
        build_manifest_entry_for_file(
            dataset_id="plantdoc_raw_subset",
            domain="disease_imagery",
            name="PlantDoc Wild/Field Leaf Sample (12 Classes)",
            file_path=plantdoc_manifest_path,
            repo_root=repo_root,
            source_provider="IIT Delhi PlantDoc Repository",
            license_name="CC BY 4.0 (upstream repo; unverified local file subset)",
            license_status=LicenseStatus.UNVERIFIED,
            record_count=sum(1 for _ in plantdoc_manifest_path.open("r", encoding="utf-8")) - 1,
            geographic_coverage="Unconstrained field/web leaf images",
            quarantine_status=QuarantineStatus.RESTRICTED_DOMAIN,
            quarantine_reason="Tiny 47-image subset without verified upstream LICENSE copy.",
            production_eligible=False,
            eligibility_notes="Evaluation / domain-shift robustness check only.",
            intended_consumers=["disease_detection_eval"],
            validation_report_path="ai-service/data/manifests/plantdoc_manifest.csv",
        ),
    ]

    # Add explicit quarantined synthetic/misnamed entries to manifest so catalog is 100% complete
    for q_id, q_path, q_domain, q_name, q_reason in (
        (
            "canonical_market_prices_csv",
            repo_root / "ai-service" / "data" / "processed" / "canonical_market_prices.csv",
            "market",
            "QUARANTINED Legacy Synthetic Haryana Market CSV",
            "520 interpolated Haryana/Jind rows (collinear deltas r=1.0, 100% missing arrival_quantity)",
        ),
        (
            "agrisense_outputs_cleaned_csv",
            repo_root / "agrisense_outputs" / "agrisense_cleaned_dataset.csv",
            "market",
            "QUARANTINED Source Synthetic Haryana CSV",
            "Source of 520 interpolated Haryana rows with flag_invalid_arrival_qty=True",
        ),
        (
            "agrisense_outputs_pricedataset_csv",
            repo_root / "agrisense_outputs" / "pricedataset.csv",
            "weather",
            "QUARANTINED Misnamed IMD Rainfall CSV (pricedataset.csv)",
            "Byte-for-byte duplicate of 52-day IMD rainfall CSV misnamed as price dataset",
        ),
    ):
        if q_path.exists():
            manifest_entries.append(
                build_manifest_entry_for_file(
                    dataset_id=q_id,
                    domain=q_domain,
                    name=q_name,
                    file_path=q_path,
                    repo_root=repo_root,
                    source_provider="Legacy AgriSense Workspace Artifact (Quarantined)",
                    license_name="UNKNOWN",
                    license_status=LicenseStatus.UNKNOWN,
                    contains_synthetic_or_interpolated=(q_id != "agrisense_outputs_pricedataset_csv"),
                    synthetic_reason=q_reason,
                    quarantine_status=QuarantineStatus.QUARANTINED,
                    quarantine_reason=q_reason,
                    production_eligible=False,
                    eligibility_notes="HARD BLOCKED: must never enter production APIs or ML training.",
                    intended_consumers=["quarantined_do_not_consume"],
                )
            )

    manifest_json_path = write_manifest_json(
        manifests_dir / "dataset_manifest_verified.json", manifest_entries
    )

    # Centralized catalog including researched Karnataka targets not yet acquired locally
    catalog = {
        "schema_version": "1.0.0",
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "priority_region": "Karnataka, India",
        "quarantine_registry_path": "ai-service/data/quarantine/registry.json",
        "verified_manifest_path": "ai-service/data/manifests/dataset_manifest_verified.json",
        "local_datasets": [e.to_dict() for e in manifest_entries],
        "external_karnataka_targets_not_yet_acquired": [
            {
                "target_id": "data_gov_karnataka_agmarknet_live",
                "domain": "market",
                "provider": "data.gov.in / Directorate of Marketing & Inspection (DMI)",
                "resource_id": "9ef84268-d588-465a-a308-a864a43d0070",
                "license": "Government Open Data License - India (GODL)",
                "access_requirement": "DATA_GOV_IN_API_KEY env var",
                "status": "connector_ready_requires_api_key_or_live_run",
            },
            {
                "target_id": "icrisat_district_karnataka_crop_production",
                "domain": "crop_production",
                "provider": "ICRISAT / Tata-Cornell Institute District-Level Database",
                "license": "CC BY 4.0 (research derivatives / attribution required)",
                "access_requirement": "Portal registration / curated download from TCI/ICRISAT Dataverse",
                "status": "documented_not_acquired",
            },
            {
                "target_id": "soil_health_card_karnataka",
                "domain": "soil",
                "provider": "Ministry of Agriculture & Farmers Welfare (soilhealth.dac.gov.in) / data.gov.in",
                "license": "GODL / NDSAP (Government Open Data)",
                "access_requirement": "OGD catalog dataset download or authenticated portal query",
                "status": "documented_not_acquired",
            },
            {
                "target_id": "kaggle_daily_veg_fruit_prices_slug_defect",
                "domain": "market",
                "provider": "ai-service/data/metadata/dataset_manifest.json",
                "note": "Existing discovery manifest links wrong Kaggle slug 'sudalairajkumar/daily-temperature-of-major-cities' under 'daily_veg_fruit_prices'; marked discovery_only and excluded until corrected.",
                "status": "flagged_metadata_defect",
            },
        ],
        "downstream_consumer_matrix": {
            "market": {
                "status": "live_provider_or_unavailable_plus_historical_snapshot_caveat",
                "allowed": ["data_gov_karnataka_agmarknet_live (runtime)", "karnataka_market_observations_clean (stale Sep-Oct 2026 snapshot)"],
                "blocked": ["canonical_market_prices.csv", "agrisense_cleaned_dataset.csv", "agmarknet_historical_prices.csv"],
            },
            "forecasting": {
                "status": "offline_stage2_to_stage5_only",
                "allowed": ["supplied_market_stage2_clean"],
                "blocked": ["canonical_market_prices.csv", "agrisense_cleaned_dataset.csv"],
            },
            "weather": {
                "status": "live_openweather_plus_4district_reanalysis_archive",
                "allowed": ["karnataka_weather_clean (4 districts ERA5)", "karnataka_rainfall_snapshot_clean (52-day seasonal snapshot only)"],
                "blocked": ["agrisense_outputs/pricedataset.csv"],
            },
            "soil": {
                "status": "live_soilgrids_gridded_estimates_only",
                "note": "No local Karnataka Soil Health Card or lab soil dataset present; SoilGrids gridded estimates must remain labeled as model estimates.",
            },
            "crop_production_and_recommendations": {
                "status": "missing_authentic_karnataka_yield_and_agronomy_ground_truth",
                "note": "District-level Karnataka ICRISAT / Directorate of Economics & Statistics yield dataset not yet acquired.",
            },
            "disease_detection": {
                "status": "plantvillage_baseline_with_field_domain_caveat",
                "allowed": ["plantvillage_raw_subset", "plantdoc_raw_subset"],
            },
        },
    }

    catalog_path = metadata_dir / "dataset_catalog.json"
    catalog_path.write_text(json.dumps(catalog, indent=2), encoding="utf-8")

    return {
        "quarantine_registry_path": str(quarantine_registry_path),
        "plantdoc_manifest_path": str(plantdoc_manifest_path),
        "market_quality_report_path": str(market_quality_path),
        "weather_quality_report_path": str(weather_quality_path),
        "imd_quality_report_path": str(imd_quality_path),
        "manifest_json_path": str(manifest_json_path),
        "dataset_catalog_path": str(catalog_path),
        "counts": {
            "karnataka_market_valid_rows": len(valid_market_dicts),
            "karnataka_market_quarantined_rows": len(quarantined_market_rows),
            "karnataka_openmeteo_rows": len(weather_dicts),
            "karnataka_imd_rows": len(imd_dicts),
            "quarantine_records": len(quarantine_registry.records),
        },
    }
