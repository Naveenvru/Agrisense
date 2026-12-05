"""Comprehensive Phase 3 unit and integration tests for AgriSense data engineering.

Isolated cleanly with pytest tmp_path fixtures (zero mutation of live repository data).
"""

from __future__ import annotations

import json
import sys
from datetime import date
from pathlib import Path
from types import SimpleNamespace

import pandas as pd

AI_SERVICE_ROOT = Path(__file__).resolve().parent.parent
REPO_ROOT = AI_SERVICE_ROOT.parent
if str(AI_SERVICE_ROOT) not in sys.path:
    sys.path.insert(0, str(AI_SERVICE_ROOT))

from src.ingestion.canonical import (
    normalize_imd_rainfall_csv,
    normalize_market_record,
    stream_csv_to_parquet_duckdb,
    write_canonical_parquet_polars,
)
from src.ingestion.incremental import (
    CheckpointStore,
    DataGovKarnatakaAcquirer,
    merge_market_observations_idempotently,
)
from src.ingestion.manifests import (
    ChecksumStatus,
    LicenseStatus,
    QuarantineStatus,
    build_manifest_entry_for_file,
    evaluate_production_gate,
    verify_manifest_file,
    write_manifest_json,
)
from src.ingestion.quality import (
    MarketQualityValidator,
    ProductionQualityValidator,
    WeatherQualityValidator,
)
from src.ingestion.quarantine import QuarantineRegistry


def test_manifest_generation_checksum_mismatch_and_unknown_license_gate(tmp_path: Path):
    data_file = tmp_path / "karnataka_sample.csv"
    data_file.write_text("commodity,modal_price\nTomato,2400\n", encoding="utf-8")

    # Verified license + valid checksum passes gate
    valid_entry = build_manifest_entry_for_file(
        dataset_id="ka_sample",
        domain="market",
        name="Karnataka Sample",
        file_path=data_file,
        repo_root=tmp_path,
        source_provider="data.gov.in",
        license_name="GODL-India",
        license_status=LicenseStatus.VERIFIED,
        production_eligible=True,
    )
    assert valid_entry.checksum_status == ChecksumStatus.VERIFIED.value
    assert evaluate_production_gate(valid_entry)["allowed"] is True

    # Unknown license must be rejected by production gate
    unknown_lic = build_manifest_entry_for_file(
        dataset_id="ka_unknown_lic",
        domain="market",
        name="Unknown License Sample",
        file_path=data_file,
        repo_root=tmp_path,
        source_provider="Unknown",
        license_name="UNKNOWN",
        license_status=LicenseStatus.UNKNOWN,
        production_eligible=True,
    )
    gate_unknown = evaluate_production_gate(unknown_lic)
    assert gate_unknown["allowed"] is False
    assert any("license" in r.lower() for r in gate_unknown["reasons"])

    # Corrupting disk file triggers SHA-256 mismatch
    manifest_path = write_manifest_json(tmp_path / "manifest.json", [valid_entry])
    data_file.write_text("commodity,modal_price\nTomato,99999\n", encoding="utf-8")
    verification = verify_manifest_file(manifest_path, tmp_path)
    assert verification["all_checksums_valid"] is False
    assert verification["checksum_mismatches"] == 1
    assert verification["results"][0]["production_gate"]["allowed"] is False


def test_quarantine_registry_isolates_synthetic_and_misnamed_legacy_datasets():
    registry = QuarantineRegistry.default(REPO_ROOT)

    assert registry.is_hard_blocked("ai-service/data/processed/canonical_market_prices.csv") is True
    assert registry.is_hard_blocked("agrisense_outputs/agrisense_cleaned_dataset.csv") is True
    assert registry.is_hard_blocked("agrisense_outputs/pricedataset.csv") is True
    # Stale authentic snapshot is domain_restricted, not synthetic hard_block
    assert registry.is_hard_blocked("ai-service/data/raw/prices/karnataka_mandi_live.json") is False

    sample_paths = [
        REPO_ROOT / "ai-service/data/processed/canonical_market_prices.csv",
        REPO_ROOT / "ai-service/data/raw/prices/karnataka_mandi_live.json",
    ]
    strict_filtered = registry.filter_eligible(sample_paths, allow_domain_restricted=False)
    assert strict_filtered == []

    hist_filtered = registry.filter_eligible(sample_paths, allow_domain_restricted=True)
    assert hist_filtered == [REPO_ROOT / "ai-service/data/raw/prices/karnataka_mandi_live.json"]


def test_market_normalization_and_quality_never_coerce_negative_or_unknown_units():
    raw_bad_neg = {
        "state": "Karnataka",
        "district": "Bangalore",
        "market": "Binny Mill",
        "commodity": "Tomato",
        "arrival_date": "01/12/2026",
        "min_price": 1000,
        "modal_price": -500,
        "max_price": 2000,
        "price_unit": "WeirdLocalBasket",
    }
    obs_neg = normalize_market_record(
        raw_bad_neg,
        source_provider="test",
        source_file="fixture.json",
        source_row=1,
    )
    assert obs_neg.district == "Bengaluru Urban"
    assert obs_neg.raw_district == "Bangalore"
    assert obs_neg.modal_price == -500.0  # Never silently coerced to 0
    assert obs_neg.original_price_unit == "WeirdLocalBasket"
    assert obs_neg.normalized_price_unit is None  # Unknown unit preserved, not faked
    assert "NEGATIVE_MODAL_PRICE" in obs_neg.quality_flags
    assert "UNKNOWN_PRICE_UNIT" in obs_neg.quality_flags
    assert obs_neg.is_quarantined is True

    raw_bounds_bad = {
        "state": "Karnataka",
        "district": "Mysore",
        "market": "Mysuru APMC",
        "commodity": "Onion",
        "arrival_date": "01/12/2026",
        "min_price": 3500,
        "modal_price": 2200,
        "max_price": 2800,
    }
    obs_bounds = normalize_market_record(
        raw_bounds_bad,
        source_provider="test",
        source_file="fixture.json",
        source_row=2,
    )
    assert obs_bounds.district == "Mysuru"
    assert "PRICE_BOUNDS_VIOLATION" in obs_bounds.quality_flags
    assert obs_bounds.is_quarantined is True

    df = pd.DataFrame([obs_neg.to_dict(), obs_bounds.to_dict()])
    report = MarketQualityValidator(df, reference_date=date(2026, 12, 5)).validate()
    assert report["validation_status"] == "REJECTED"
    assert report["integrity_checks"]["negative_modal_prices"] == 1
    assert report["integrity_checks"]["bounds_violations"] == 2
    assert report["integrity_checks"]["unknown_price_units"] == 1


def test_imd_bom_blank_line_repair_and_short_climatology_warning(tmp_path: Path):
    imd_sample = tmp_path / "imd_sample.csv"
    # BOM + empty line + mixed states matching real broken IMD file structure
    content = (
        "\ufeff\n"
        "_id,State,District,Date,Avg_rainfall\n"
        "1,KARNATAKA,Belgaum,2026-09-01,12.5\n"
        "2,KARNATAKA,Belgaum,2026-09-02,0.0\n"
        "3,MAHARASHTRA,Pune,2026-09-01,5.1\n"
    )
    imd_sample.write_text(content, encoding="utf-8")

    kar_rows, excluded = normalize_imd_rainfall_csv(imd_sample, state_filter="KARNATAKA")
    assert excluded == 1
    assert len(kar_rows) == 2
    assert kar_rows[0].district == "Belagavi"
    assert kar_rows[0].source_file == "imd_sample.csv"
    assert kar_rows[0].source_row == 3

    df = pd.DataFrame([r.to_dict() for r in kar_rows])
    w_report = WeatherQualityValidator(df, dataset_name="imd_test").validate()
    assert w_report["temporal_coverage"]["sufficient_for_climatology"] is False
    assert w_report["validation_status"] == "PASS_WITH_WARNINGS"


def test_crop_production_validator_detects_yield_mismatch():
    df_bad = pd.DataFrame(
        [
            {
                "crop_year": 2024,
                "season": "Kharif",
                "state": "Karnataka",
                "district": "Haveri",
                "commodity": "Maize",
                "area_ha": 100.0,
                "production_tonnes": 450.0,
                "reported_yield": 9.5,  # Should be 4.5
            }
        ]
    )
    res = ProductionQualityValidator(df_bad).validate()
    assert res["validation_status"] == "REJECTED"
    assert res["integrity_checks"]["yield_mismatches"] == 1


def test_incremental_acquisition_resume_error_handling_and_safe_backfill(tmp_path: Path):
    ckpt_path = tmp_path / "checkpoints.json"
    store = CheckpointStore(ckpt_path)

    # 1. Missing credentials
    no_key_acquirer = DataGovKarnatakaAcquirer(api_key="", checkpoint_store=store)
    out_no_key = no_key_acquirer.acquire_karnataka_prices()
    assert out_no_key.status == "missing_credentials"

    # 2. Interrupted paginated fetch then resumable completion
    calls = []

    def flaky_http_get(url, params=None, timeout=None):
        offset = params["offset"]
        calls.append(offset)
        if offset == 0:
            return SimpleNamespace(
                status_code=200,
                json=lambda: {
                    "total": 2,
                    "records": [
                        {
                            "state": "Karnataka",
                            "district": "Kolar",
                            "market": "Kolar APMC",
                            "commodity": "Tomato",
                            "arrival_date": "05/12/2026",
                            "min_price": 1800,
                            "modal_price": 2200,
                            "max_price": 2600,
                        }
                    ],
                },
            )
        if offset == 1 and len(calls) == 2:
            return SimpleNamespace(status_code=503, json=lambda: {})
        return SimpleNamespace(
            status_code=200,
            json=lambda: {
                "total": 2,
                "records": [
                    {
                        "state": "Karnataka",
                        "district": "Hassan",
                        "market": "Hassan APMC",
                        "commodity": "Potato",
                        "arrival_date": "05/12/2026",
                        "min_price": 1500,
                        "modal_price": 1900,
                        "max_price": 2100,
                    }
                ],
            },
        )

    acquirer = DataGovKarnatakaAcquirer(
        api_key="test-key", checkpoint_store=store, http_get=flaky_http_get
    )
    first_try = acquirer.acquire_karnataka_prices(page_size=1, max_pages=5)
    assert first_try.status == "partial_interrupted"
    assert len(first_try.observations) == 1
    assert store.get("data_gov_karnataka_agmarknet").next_offset == 1

    resumed_try = acquirer.acquire_karnataka_prices(page_size=1, max_pages=5, resume=True)
    assert resumed_try.status == "completed"
    assert resumed_try.resumed_from_offset == 1
    assert resumed_try.observations[0].district == "Hassan"

    # 3. Idempotent merge & safe historical backfill (old record cannot overwrite newer existing key)
    fresh_obs = first_try.observations[0]
    stale_duplicate = normalize_market_record(
        {
            "state": "Karnataka",
            "district": "Kolar",
            "market": "Kolar APMC",
            "commodity": "Tomato",
            "arrival_date": "05/12/2026",
            "min_price": 100,
            "modal_price": 100,
            "max_price": 100,
        },
        source_provider="older-backfill",
        source_file="old.json",
        source_row=99,
    )
    merged_backfill, stats = merge_market_observations_idempotently(
        [fresh_obs], [stale_duplicate, resumed_try.observations[0]], is_backfill=True
    )
    assert stats["inserted"] == 1
    assert stats["skipped_existing"] == 1
    kolar = [r for r in merged_backfill if r.district == "Kolar"][0]
    assert kolar.modal_price == 2200.0  # Existing fresh price preserved during backfill

    # 4. Invalid JSON / unexpected structure handled explicitly
    bad_json_acquirer = DataGovKarnatakaAcquirer(
        api_key="test-key",
        http_get=lambda *a, **kw: SimpleNamespace(
            status_code=200, json=lambda: {"unexpected": True}
        ),
    )
    out_bad = bad_json_acquirer.acquire_karnataka_prices()
    assert out_bad.status == "failed"
    assert "records" in (out_bad.error_message or "")


def test_duckdb_and_polars_parquet_pipeline(tmp_path: Path):
    src_csv = tmp_path / "large_sample.csv"
    src_csv.write_text(
        "State,District,Market,Commodity,Arrival_Date,Modal_Price\n"
        "Karnataka,Kolar,Kolar,Tomato,2026-12-01,2400\n"
        "Uttar Pradesh,Agra,Achnera,Potato,2026-12-01,1100\n",
        encoding="utf-8",
    )
    out_parquet = tmp_path / "karnataka_only.parquet"
    res = stream_csv_to_parquet_duckdb(
        src_csv, out_parquet, where_sql="State = 'Karnataka'"
    )
    assert res["row_count"] == 1
    assert out_parquet.exists()

    polars_out = tmp_path / "polars_canonical.parquet"
    n = write_canonical_parquet_polars(
        [{"state": "Karnataka", "district": "Kolar", "modal_price": 2400.0}],
        polars_out,
    )
    assert n == 1
    assert polars_out.exists()
