"""Memory-bounded Stage 2 engineering for the supplied market-price CSV files.

The pipeline is source-preserving and resumable:
1. Normalize each yearly CSV into Parquet, adding lineage and a stable bucket.
2. Process one bucket at a time to classify rows and resolve natural-key duplicates.
3. Emit clean, quarantine, and review Parquet datasets plus audit reports.

No price unit or inflation adjustment is inferred. Source CSV files are never
modified.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import logging
import os
import shutil
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import duckdb

LOGGER = logging.getLogger("stage2_data_engineering")
PIPELINE_VERSION = "stage2-v1"
BUCKETS = 32
REQUIRED_COLUMNS = [
    "State", "District", "Market", "Commodity", "Variety", "Grade",
    "Arrival_Date", "Min_Price", "Max_Price", "Modal_Price", "Commodity_Code",
]
KEY_COLUMNS = ["state", "district", "market", "commodity", "variety", "grade", "observation_date"]
CANONICAL_COLUMNS = [
    "state", "district", "market", "commodity", "variety", "grade",
    "observation_date", "min_price", "max_price", "modal_price",
    "commodity_code", "source_file", "source_row", "source_record_hash",
    "record_content_hash", "source_year", "bucket", "pipeline_version", "processed_at",
]


def _path_sql(path: Path) -> str:
    return str(path).replace("\\", "/").replace("'", "''")


def _jsonable(value: Any) -> Any:
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    if hasattr(value, "isoformat"):
        return value.isoformat()
    if hasattr(value, "item"):
        return value.item()
    return str(value)


def _fetch_rows(con: duckdb.DuckDBPyConnection, query: str) -> list[dict[str, Any]]:
    result = con.execute(query)
    names = [item[0] for item in result.description]
    return [{name: _jsonable(value) for name, value in zip(names, row)} for row in result.fetchall()]


def _write_rows(path: Path, rows: list[dict[str, Any]], fieldnames: list[str]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    write_header = not path.exists()
    with path.open("a", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=fieldnames)
        if write_header:
            writer.writeheader()
        writer.writerows(rows)


def _configure(con: duckdb.DuckDBPyConnection, temp_dir: Path) -> None:
    con.execute("PRAGMA threads=1")
    con.execute("PRAGMA memory_limit='6GB'")
    con.execute("PRAGMA preserve_insertion_order=false")
    temp_dir.mkdir(parents=True, exist_ok=True)
    con.execute(f"SET temp_directory='{_path_sql(temp_dir)}'")
    con.execute("PRAGMA max_temp_directory_size='12GiB'")


def _schema_for_file(con: duckdb.DuckDBPyConnection, path: Path) -> list[str]:
    relation = f"read_csv_auto('{_path_sql(path)}', header=true, sample_size=20000)"
    return [row[0] for row in con.execute(f"DESCRIBE SELECT * FROM {relation}").fetchall()]


def build_staging(
    con: duckdb.DuckDBPyConnection,
    source_dir: Path,
    staging_dir: Path,
    files: list[Path],
    force: bool,
) -> dict[str, Any]:
    staging_dir.mkdir(parents=True, exist_ok=True)
    inventory: list[dict[str, Any]] = []
    for path in files:
        year = int(path.stem) if path.stem.isdigit() else 0
        target = staging_dir / f"source_year={year}" / "data.parquet"
        if target.exists() and not force:
            LOGGER.info("Staging exists, skipping %s", path.name)
            inventory.append({"file": path.name, "status": "reused", "path": str(target)})
            continue
        LOGGER.info("Normalizing %s", path.name)
        schema = _schema_for_file(con, path)
        missing = [column for column in REQUIRED_COLUMNS if column not in schema]
        if missing:
            raise ValueError(f"{path.name} missing required columns: {missing}")
        relation = f"read_csv_auto('{_path_sql(path)}', header=true, sample_size=20000)"
        target.parent.mkdir(parents=True, exist_ok=True)
        if target.exists():
            target.unlink()
        select = f"""
            WITH raw AS (
              SELECT *, row_number() OVER () AS source_row
              FROM {relation}
            )
            SELECT
              trim(CAST(State AS VARCHAR)) AS state,
              trim(CAST(District AS VARCHAR)) AS district,
              trim(CAST(Market AS VARCHAR)) AS market,
              trim(CAST(Commodity AS VARCHAR)) AS commodity,
              trim(CAST(Variety AS VARCHAR)) AS variety,
              trim(CAST(Grade AS VARCHAR)) AS grade,
              try_cast(Arrival_Date AS DATE) AS observation_date,
              try_cast(Min_Price AS DOUBLE) AS min_price,
              try_cast(Max_Price AS DOUBLE) AS max_price,
              try_cast(Modal_Price AS DOUBLE) AS modal_price,
              try_cast(Commodity_Code AS BIGINT) AS commodity_code,
              '{_path_sql(path)}' AS source_file,
              source_row,
              md5(concat_ws('|', State, District, Market, Commodity, Variety, Grade,
                  Arrival_Date, Min_Price, Max_Price, Modal_Price, Commodity_Code,
                  '{_path_sql(path)}', source_row::VARCHAR)) AS source_record_hash,
              md5(concat_ws('|', State, District, Market, Commodity, Variety, Grade,
                  Arrival_Date, Min_Price, Max_Price, Modal_Price, Commodity_Code)) AS record_content_hash,
              {year}::INTEGER AS source_year,
              abs(hash(State, District, Market, Commodity, Variety, Grade, Arrival_Date)) % {BUCKETS} AS bucket,
              '{PIPELINE_VERSION}' AS pipeline_version,
              current_timestamp AS processed_at
            FROM raw
        """
        con.execute(f"COPY ({select}) TO '{_path_sql(target)}' (FORMAT PARQUET, COMPRESSION ZSTD)")
        inventory.append({"file": path.name, "status": "processed", "path": str(target)})
    return {"files": inventory, "file_count": len(files)}


def process_buckets(
    con: duckdb.DuckDBPyConnection,
    staging_dir: Path,
    output_dir: Path,
    reports_dir: Path,
    force: bool,
) -> dict[str, Any]:
    clean_dir = output_dir / "clean"
    quarantine_dir = output_dir / "quarantine"
    review_dir = output_dir / "review"
    for directory in (clean_dir, quarantine_dir, review_dir, reports_dir):
        directory.mkdir(parents=True, exist_ok=True)
    duplicate_report = reports_dir / "stage2_duplicate_report.csv"
    gap_report = reports_dir / "stage2_gap_report.csv"
    for report in (duplicate_report, gap_report):
        if force and report.exists():
            report.unlink()

    counts = {"source": 0, "clean": 0, "quarantine": 0, "review": 0, "exact_duplicate_rows": 0,
              "duplicate_key_rows": 0, "conflicting_duplicate_keys": 0}
    report_fields = [
        "bucket", "duplicate_key", "duplicate_count", "exact_duplicate",
        "conflicting_values", "source_files", "example_hashes",
    ]
    gap_fields = [
        "bucket", "state", "district", "market", "commodity", "variety", "grade",
        "first_observation", "last_observation", "observations", "distinct_dates",
        "median_interval_days", "expected_observations", "missing_observations",
        "longest_reporting_gap_days", "reporting_pattern",
    ]
    for bucket in range(BUCKETS):
        clean_target = clean_dir / f"bucket={bucket:02d}.parquet"
        quarantine_target = quarantine_dir / f"bucket={bucket:02d}.parquet"
        review_target = review_dir / f"bucket={bucket:02d}.parquet"
        if force:
            for target in (clean_target, quarantine_target, review_target):
                if target.exists():
                    target.unlink()
        bucket_glob = _path_sql(staging_dir / "source_year=*/data.parquet")
        source = f"read_parquet('{bucket_glob}', union_by_name=true)"
        duplicate_query = f"""
          WITH rows AS (
            SELECT *, concat_ws('|', {', '.join(KEY_COLUMNS)}) AS duplicate_key,
                   row_number() OVER (
                     PARTITION BY {', '.join(KEY_COLUMNS)}
                     ORDER BY source_year, source_row
                   ) AS duplicate_rank,
                   count(*) OVER (PARTITION BY {', '.join(KEY_COLUMNS)}) AS duplicate_count,
                   count(DISTINCT record_content_hash) OVER (
                     PARTITION BY {', '.join(KEY_COLUMNS)}
                   ) AS distinct_row_hashes
            FROM {source} WHERE bucket = {bucket}
          )
          SELECT * FROM rows
        """
        con.execute(f"CREATE OR REPLACE TEMP TABLE bucket_rows AS {duplicate_query}")
        bucket_count = con.execute("SELECT count(*) FROM bucket_rows").fetchall()[0][0]
        counts["source"] += bucket_count
        duplicate_rows = _fetch_rows(
            con,
            "SELECT bucket, duplicate_key, duplicate_count, "
            "(distinct_row_hashes = 1) AS exact_duplicate, "
            "(distinct_row_hashes > 1) AS conflicting_values, "
            "list(DISTINCT source_file) AS source_files, "
            "list(source_record_hash ORDER BY duplicate_rank) AS example_hashes "
            "FROM bucket_rows WHERE duplicate_count > 1 "
            "GROUP BY bucket, duplicate_key, duplicate_count, distinct_row_hashes",
        )
        if duplicate_rows:
            _write_rows(duplicate_report, duplicate_rows, report_fields)
        duplicate_summary = con.execute(
            "SELECT coalesce(sum(duplicate_count - 1), 0), "
            "coalesce(sum(CASE WHEN duplicate_count > 1 AND distinct_row_hashes = 1 "
            "THEN duplicate_count - 1 ELSE 0 END), 0), "
            "count(*) FILTER (WHERE duplicate_count > 1 AND distinct_row_hashes > 1) "
            "FROM bucket_rows"
        ).fetchall()[0]
        counts["duplicate_key_rows"] += duplicate_summary[0]
        counts["exact_duplicate_rows"] += duplicate_summary[1]
        counts["conflicting_duplicate_keys"] += duplicate_summary[2]

        classification = """
          CASE
            WHEN observation_date IS NULL OR state = '' OR district = '' OR market = ''
              OR commodity = '' OR variety = '' OR grade = ''
              OR min_price IS NULL OR max_price IS NULL OR modal_price IS NULL
              OR commodity_code IS NULL
              THEN 'review'
            WHEN min_price <= 0 OR max_price <= 0 OR modal_price <= 0
              OR min_price > modal_price OR modal_price > max_price OR min_price > max_price
              THEN 'quarantine'
            WHEN duplicate_count > 1 AND distinct_row_hashes > 1
              THEN 'review'
            WHEN duplicate_count > 1 AND duplicate_rank > 1
              THEN 'quarantine'
            ELSE 'clean'
          END
        """
        con.execute(f"""
          CREATE OR REPLACE TEMP TABLE classified AS
          SELECT *,
            {classification} AS classification,
            array_to_string(array_filter([
              CASE WHEN observation_date IS NULL THEN 'INVALID_DATE' END,
              CASE WHEN state = '' OR district = '' OR market = '' OR commodity = ''
                    OR variety = '' OR grade = '' THEN 'MISSING_NATURAL_KEY' END,
              CASE WHEN min_price IS NULL OR max_price IS NULL OR modal_price IS NULL
                    THEN 'NON_NUMERIC_PRICE' END,
              CASE WHEN commodity_code IS NULL THEN 'NON_NUMERIC_COMMODITY_CODE' END,
              CASE WHEN min_price <= 0 OR max_price <= 0 OR modal_price <= 0
                    THEN 'NON_POSITIVE_PRICE' END,
              CASE WHEN min_price > modal_price THEN 'MIN_GT_MODAL' END,
              CASE WHEN modal_price > max_price THEN 'MODAL_GT_MAX' END,
              CASE WHEN min_price > max_price THEN 'MIN_GT_MAX' END,
              CASE WHEN duplicate_count > 1 AND distinct_row_hashes > 1
                    THEN 'CONFLICTING_DUPLICATE_KEY' END,
              CASE WHEN duplicate_count > 1 AND duplicate_rank > 1
                    THEN 'DUPLICATE_RECORD' END
            ], lambda value: value IS NOT NULL), '|') AS validation_reason
          FROM bucket_rows
        """)
        for classification_name, target in (
            ("clean", clean_target), ("quarantine", quarantine_target), ("review", review_target)
        ):
            class_count = con.execute(
                f"SELECT count(*) FROM classified WHERE classification = '{classification_name}'"
            ).fetchall()[0][0]
            if class_count:
                select = (
                    f"SELECT * EXCLUDE (duplicate_key, duplicate_rank, duplicate_count, distinct_row_hashes) "
                    f"FROM classified WHERE classification = '{classification_name}'"
                )
                con.execute(f"COPY ({select}) TO '{_path_sql(target)}' (FORMAT PARQUET, COMPRESSION ZSTD)")
            counts[classification_name] += class_count

        gap_rows = _fetch_rows(con, f"""
          WITH dates AS (
            SELECT state, district, market, commodity, variety, grade,
                   observation_date
            FROM bucket_rows
            WHERE observation_date IS NOT NULL
            GROUP BY ALL
          ), ordered AS (
            SELECT *, observation_date - lag(observation_date) OVER (
              PARTITION BY state, district, market, commodity, variety, grade
              ORDER BY observation_date
            ) AS interval_days
            FROM dates
          ), summary AS (
            SELECT state, district, market, commodity, variety, grade,
                   min(observation_date) AS first_observation,
                   max(observation_date) AS last_observation,
                   count(*) AS observations, count(DISTINCT observation_date) AS distinct_dates,
                   median(interval_days) AS median_interval_days,
                   max(interval_days) AS max_interval_days
            FROM ordered GROUP BY ALL
          )
          SELECT
            {bucket} AS bucket, state, district, market, commodity, variety, grade,
            first_observation, last_observation, observations, distinct_dates,
            median_interval_days,
            floor(date_diff('day', first_observation, last_observation)
                  / greatest(median_interval_days, 1)) + 1 AS expected_observations,
            greatest(
              floor(date_diff('day', first_observation, last_observation)
                    / greatest(median_interval_days, 1)) + 1 - observations, 0
            ) AS missing_observations,
            greatest(max_interval_days - 1, 0) AS longest_reporting_gap_days,
            CASE WHEN median_interval_days > 1 THEN 'intermittent_or_market_calendar'
                 ELSE 'near_daily' END AS reporting_pattern
          FROM summary
        """)
        if gap_rows:
            _write_rows(gap_report, gap_rows, gap_fields)
        LOGGER.info("Bucket %02d/%02d complete: %d rows", bucket + 1, BUCKETS, bucket_count)

    return counts


def write_reports(
    reports_dir: Path,
    inventory: dict[str, Any],
    counts: dict[str, Any],
    elapsed_seconds: float,
) -> None:
    reports_dir.mkdir(parents=True, exist_ok=True)
    schema_rows = [{
        "source_column": source,
        "canonical_column": canonical,
        "data_type": dtype,
        "meaning": meaning,
        "unit_status": unit_status,
    } for source, canonical, dtype, meaning, unit_status in [
        ("State", "state", "VARCHAR", "Original state label; trimmed canonical copy", "not_applicable"),
        ("District", "district", "VARCHAR", "Original district label; trimmed canonical copy", "not_applicable"),
        ("Market", "market", "VARCHAR", "Original market label; trimmed canonical copy", "not_applicable"),
        ("Commodity", "commodity", "VARCHAR", "Original commodity label; no semantic merging", "not_applicable"),
        ("Variety", "variety", "VARCHAR", "Original variety label", "not_applicable"),
        ("Grade", "grade", "VARCHAR", "Original grade label", "not_applicable"),
        ("Arrival_Date", "observation_date", "DATE", "Parsed observation date", "not_applicable"),
        ("Min_Price", "min_price", "DOUBLE", "Source minimum price", "unverified"),
        ("Max_Price", "max_price", "DOUBLE", "Source maximum price", "unverified"),
        ("Modal_Price", "modal_price", "DOUBLE", "Source modal price", "unverified"),
        ("Commodity_Code", "commodity_code", "BIGINT", "Source commodity identifier", "not_applicable"),
    ]]
    _write_rows(reports_dir / "stage2_schema_report.csv", schema_rows, list(schema_rows[0]))
    summary = {
        "pipeline_version": PIPELINE_VERSION,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "source_files": inventory["files"],
        "source_file_count": inventory["file_count"],
        "counts": counts,
        "reconciliation": {
            "source_records": counts["source"],
            "classified_records": counts["clean"] + counts["quarantine"] + counts["review"],
            "reconciles": counts["source"] == counts["clean"] + counts["quarantine"] + counts["review"],
        },
        "elapsed_seconds": round(elapsed_seconds, 2),
        "cpu_threads": 1,
        "price_unit": "UNVERIFIED; nominal values preserved",
        "inflation_adjustment": "NOT_APPLIED",
        "weather_and_arrivals": "NOT_AVAILABLE_IN_SOURCE",
        "notes": [
            "Conflicting duplicate records are retained in review and never silently removed.",
            "A series expected count uses its observed median reporting interval; gaps may reflect market closures or non-trading schedules.",
            "Extreme movement detection requiring a trusted unit and series scale is deferred to analytical feature engineering.",
        ],
    }
    (reports_dir / "stage2_processing_summary.json").write_text(
        json.dumps(summary, indent=2, default=_jsonable), encoding="utf-8"
    )
    clean_summary = reports_dir / "stage2_clean_data_summary.csv"
    _write_rows(reports_dir / "stage2_price_validation_report.csv", [{
        "validation_rule": "confirmed_row_level_rules",
        "description": "Non-positive or non-monotonic min/modal/max prices are quarantined; parse/key failures and conflicting duplicates are reviewed.",
        "pipeline_version": PIPELINE_VERSION,
    }], ["validation_rule", "description", "pipeline_version"])
    _write_rows(reports_dir / "stage2_quarantine_report.csv", [{
        "classification": "quarantine",
        "records": counts["quarantine"],
        "reason": "Confirmed price-rule failures or duplicate rows after natural-key analysis",
    }, {
        "classification": "review",
        "records": counts["review"],
        "reason": "Parse/key failures or conflicting duplicate records",
    }], ["classification", "records", "reason"])
    _write_rows(clean_summary, [{
        "classification": "clean",
        "records": counts["clean"],
        "definition": "All parsed fields valid, positive monotonic prices, unique natural key",
    }], ["classification", "records", "definition"])


def run(source_dir: Path, data_dir: Path, reports_dir: Path, sample_files: int | None, force: bool) -> dict[str, Any]:
    files = sorted(source_dir.glob("*.csv"))
    if sample_files:
        files = files[:sample_files]
    if not files:
        raise FileNotFoundError(f"No CSV files found in {source_dir}")
    staging_dir = data_dir / "staging" / PIPELINE_VERSION
    output_dir = data_dir / PIPELINE_VERSION
    temp_dir = data_dir / "tmp" / PIPELINE_VERSION
    started = time.perf_counter()
    con = duckdb.connect()
    _configure(con, temp_dir)
    inventory = build_staging(con, source_dir, staging_dir, files, force)
    counts = process_buckets(con, staging_dir, output_dir, reports_dir, force)
    write_reports(reports_dir, inventory, counts, time.perf_counter() - started)
    con.close()
    return counts


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-dir", type=Path, default=Path(__file__).resolve().parents[1] / "csv")
    parser.add_argument("--data-dir", type=Path, default=Path(__file__).resolve().parents[1] / "data")
    parser.add_argument("--reports-dir", type=Path, default=Path(__file__).resolve().parents[1] / "reports" / "stage2")
    parser.add_argument("--sample-files", type=int, default=None, help="Process only the first N yearly files")
    parser.add_argument("--force", action="store_true", help="Rebuild existing Parquet outputs")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
    counts = run(args.source_dir, args.data_dir, args.reports_dir, args.sample_files, args.force)
    LOGGER.info("Stage 2 complete: %s", counts)


if __name__ == "__main__":
    main()
