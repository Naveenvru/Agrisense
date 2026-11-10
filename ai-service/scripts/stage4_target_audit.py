"""Phase 1 audit for Stage 4 forecasting targets.

This script does not train models. It distinguishes:
* exact calendar-day targets: target date == feature date + horizon;
* tolerance calendar-day targets: Stage 3 target date offset is horizon..horizon+7;
* next-observation targets: the h-th later observed row in the same series.
"""

from __future__ import annotations

import argparse
import csv
import json
import logging
import os
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import duckdb

LOGGER = logging.getLogger("stage4_target_audit")
COMMODITIES = ["paddy", "wheat", "potato", "onion", "tomato"]
HORIZONS = [1, 7, 14, 30, 60]
REQUIRED_IDENTIFIERS = [
    "state", "district", "market", "commodity", "variety", "grade",
    "observation_date", "source_file", "source_row", "source_record_hash",
]


def sql_path(path: Path) -> str:
    return str(path).replace("\\", "/").replace("'", "''")


def write_csv(path: Path, records: list[dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if not records:
        path.write_text("", encoding="utf-8")
        return
    fieldnames = list(dict.fromkeys(field for record in records for field in record))
    with path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=fieldnames, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(records)


def configure(con: duckdb.DuckDBPyConnection, temp_dir: Path) -> None:
    con.execute("PRAGMA threads=1")
    con.execute("PRAGMA memory_limit='4GB'")
    con.execute("PRAGMA preserve_insertion_order=false")
    temp_dir.mkdir(parents=True, exist_ok=True)
    con.execute(f"SET temp_directory='{sql_path(temp_dir)}'")
    con.execute("PRAGMA max_temp_directory_size='2GiB'")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=Path(__file__).resolve().parents[1] / "data")
    parser.add_argument("--reports-dir", type=Path, default=Path(__file__).resolve().parents[1] / "reports" / "stage4")
    args = parser.parse_args()
    args.reports_dir.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect()
    configure(con, args.data_dir / "tmp" / "stage4-target-audit")
    started = time.perf_counter()
    target_rows: list[dict[str, Any]] = []
    schema_rows: list[dict[str, Any]] = []
    lineage_rows: list[dict[str, Any]] = []
    missingness_rows: list[dict[str, Any]] = []

    for commodity in COMMODITIES:
        feature_path = args.data_dir / "features" / "stage3-v1" / f"commodity={commodity}.parquet"
        if not feature_path.exists():
            raise FileNotFoundError(feature_path)
        path = sql_path(feature_path)
        schema = [row[0] for row in con.execute(f"DESCRIBE SELECT * FROM read_parquet('{path}')").fetchall()]
        missing_identifiers = [column for column in REQUIRED_IDENTIFIERS if column not in schema]
        schema_rows.append({
            "commodity": commodity,
            "feature_file": str(feature_path),
            "column_count": len(schema),
            "missing_required_identifiers": "|".join(missing_identifiers),
            "has_modal_price": "modal_price" in schema,
            "has_target_date_offsets": all(f"calendar_target_{h}_offset_days" in schema for h in HORIZONS),
            "has_next_observation_targets": all(f"next_observation_target_{h}" in schema for h in HORIZONS),
        })
        for horizon in HORIZONS:
            result = con.execute(
                f"""
                SELECT
                  count(*) AS rows,
                  count(calendar_target_{horizon}) AS tolerance_available,
                  count(*) FILTER (
                    WHERE calendar_target_{horizon} IS NOT NULL
                      AND calendar_target_{horizon}_date =
                          observation_date + INTERVAL {horizon} DAY
                  ) AS exact_available,
                  count(*) FILTER (
                    WHERE calendar_target_{horizon} IS NOT NULL
                      AND calendar_target_{horizon}_offset_days BETWEEN {horizon} AND {horizon + 7}
                  ) AS documented_tolerance_available,
                  count(next_observation_target_{horizon}) AS next_observation_available,
                  min(calendar_target_{horizon}_offset_days) AS min_offset,
                  max(calendar_target_{horizon}_offset_days) AS max_offset,
                  avg(calendar_target_{horizon}_offset_days) AS mean_offset,
                  count(*) FILTER (
                    WHERE calendar_target_{horizon} IS NOT NULL
                      AND calendar_target_{horizon}_offset_days < {horizon}
                  ) AS offset_before_horizon,
                  count(*) FILTER (
                    WHERE calendar_target_{horizon} IS NOT NULL
                      AND calendar_target_{horizon}_offset_days > {horizon + 7}
                  ) AS offset_after_tolerance
                FROM read_parquet('{path}')
                """
            ).fetchall()[0]
            rows, tolerance, exact, documented, next_available = result[:5]
            target_rows.append({
                "commodity": commodity,
                "horizon_days": horizon,
                "feature_rows": rows,
                "exact_calendar_available": exact,
                "exact_calendar_percentage": round(100 * exact / rows, 4) if rows else 0,
                "tolerance_calendar_available": tolerance,
                "tolerance_calendar_percentage": round(100 * tolerance / rows, 4) if rows else 0,
                "documented_tolerance_valid_rows": documented,
                "next_observation_available": next_available,
                "next_observation_percentage": round(100 * next_available / rows, 4) if rows else 0,
                "min_actual_offset_days": result[5],
                "max_actual_offset_days": result[6],
                "mean_actual_offset_days": round(result[7], 4) if result[7] is not None else None,
                "offset_before_nominal_horizon": result[8],
                "offset_after_documented_tolerance": result[9],
                "primary_benchmark_recommendation": (
                    "exact_calendar_day"
                    if exact / rows >= 0.5
                    else "report_exact_sparsity_and_use_tolerance_only_as_secondary"
                ) if rows else "unavailable",
            })
        lineage = con.execute(
            f"""
            SELECT count(*) AS rows,
                   count(source_file) AS source_file_present,
                   count(source_row) AS source_row_present,
                   count(source_record_hash) AS source_hash_present,
                   count(DISTINCT source_file) AS source_files,
                   count(DISTINCT source_record_hash) AS distinct_source_hashes,
                   min(observation_date) AS first_date,
                   max(observation_date) AS last_date
            FROM read_parquet('{path}')
            """
        ).fetchall()[0]
        lineage_rows.append({
            "commodity": commodity,
            "feature_rows": lineage[0],
            "source_file_present": lineage[1],
            "source_row_present": lineage[2],
            "source_record_hash_present": lineage[3],
            "distinct_source_files": lineage[4],
            "distinct_source_hashes": lineage[5],
            "first_date": lineage[6],
            "last_date": lineage[7],
            "lineage_complete": lineage[0] == lineage[1] == lineage[2] == lineage[3],
        })
        for column in ["modal_price", "calendar_target_1", "calendar_target_1_date",
                       "calendar_target_1_offset_days", "next_observation_target_1"]:
            missing = con.execute(
                f"SELECT count(*) - count({column}) FROM read_parquet('{path}')"
            ).fetchall()[0][0]
            missingness_rows.append({
                "commodity": commodity,
                "column": column,
                "missing_rows": missing,
                "feature_rows": lineage[0],
                "missing_percentage": round(100 * missing / lineage[0], 4) if lineage[0] else 0,
            })

    tolerance_definition = (
        "Stage 3 stores the first observed target date in [feature_date+horizon, "
        "feature_date+horizon+7]. This is a tolerance-based calendar target, not an exact "
        "calendar-day target. Exact availability is counted only when target_date equals "
        "feature_date+horizon."
    )
    summary = {
        "report_name": "AgriSense Stage 4 Phase 1 target audit",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "pipeline_version": "stage4-phase1-v1",
        "commodities": COMMODITIES,
        "horizons_days": HORIZONS,
        "training_started": False,
        "target_definitions": {
            "exact_calendar_day": "Observed target date equals feature date plus horizon exactly.",
            "tolerance_calendar_day": "Observed target date is horizon through horizon+7 days after feature date.",
            "next_observation": "The h-th later observation in the same verified series.",
        },
        "tolerance_definition": tolerance_definition,
        "primary_benchmark_policy": (
            "Use exact calendar-day targets where available; do not relabel tolerance targets "
            "as exact. If exact coverage is inadequate, report the limitation and retain tolerance "
            "results as a separate secondary task."
        ),
        "elapsed_seconds": round(time.perf_counter() - started, 2),
        "status": "AUDITED_NO_TRAINING",
    }
    write_csv(args.reports_dir / "stage4_target_audit.csv", target_rows)
    write_csv(args.reports_dir / "stage4_schema_lineage_audit.csv", schema_rows + lineage_rows)
    write_csv(args.reports_dir / "stage4_target_missingness.csv", missingness_rows)
    (args.reports_dir / "stage4_target_audit_summary.json").write_text(
        json.dumps(summary, indent=2, default=str), encoding="utf-8"
    )
    LOGGER.info("Stage 4 Phase 1 audit written to %s", args.reports_dir)
    con.close()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
    main()
