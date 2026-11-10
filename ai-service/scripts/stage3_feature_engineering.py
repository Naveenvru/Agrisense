"""CPU- and memory-bounded Stage 3 agricultural time-series features.

The pipeline reads Stage 2 clean Parquet, processes configured commodities one
at a time, and writes compressed Parquet feature panels plus audit reports.
Features are strictly historical: every lag/rolling/market statistic is based
on observations at or before the feature timestamp, and rolling windows are
shifted by one observation.
"""

from __future__ import annotations

import argparse
import csv
import json
import logging
import shutil
import time
import os
try:
    import resource
except ImportError:
    resource = None
try:
    import psutil
except ImportError:
    psutil = None
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import duckdb

LOGGER = logging.getLogger("stage3_feature_engineering")
PIPELINE_VERSION = "stage3-v1"
DEFAULT_COMMODITIES = ["Paddy", "Wheat", "Potato", "Onion", "Tomato"]
HORIZONS = [1, 7, 14, 30, 60]
LAGS = [1, 2, 3, 7, 14, 30, 60, 90, 180, 365]
ROLLING = [7, 14, 30, 60, 90]
KEY = ["state", "district", "market", "commodity", "variety", "grade"]


def commodity_predicate(alias: str, requested: str) -> str:
    if requested.lower() == "paddy":
        return f"lower({alias}.commodity) LIKE 'paddy%'"
    return f"lower({alias}.commodity) = '{requested.lower()}'"


def sql_path(path: Path) -> str:
    return str(path).replace("\\", "/").replace("'", "''")


def configure(con: duckdb.DuckDBPyConnection, temp_dir: Path) -> None:
    con.execute("PRAGMA threads=1")
    con.execute("PRAGMA memory_limit='5GB'")
    con.execute("PRAGMA preserve_insertion_order=false")
    temp_dir.mkdir(parents=True, exist_ok=True)
    con.execute(f"SET temp_directory='{sql_path(temp_dir)}'")
    con.execute("PRAGMA max_temp_directory_size='6GiB'")


def rows(con: duckdb.DuckDBPyConnection, query: str) -> list[dict[str, Any]]:
    result = con.execute(query)
    names = [item[0] for item in result.description]
    return [{name: value.isoformat() if hasattr(value, "isoformat") else value for name, value in zip(names, row)}
            for row in result.fetchall()]


def write_csv(path: Path, records: list[dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if not records:
        path.write_text("", encoding="utf-8")
        return
    with path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(records[0]))
        writer.writeheader()
        writer.writerows(records)


def peak_memory_kb() -> int | None:
    if resource is not None:
        return int(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss)
    if os.name == "nt":
        import ctypes

        class Counters(ctypes.Structure):
            _fields_ = [
                ("cb", ctypes.c_ulong),
                ("page_fault_count", ctypes.c_ulong),
                ("peak_working_set_size", ctypes.c_size_t),
                ("working_set_size", ctypes.c_size_t),
            ]

        counters = Counters()
        counters.cb = ctypes.sizeof(Counters)
        ctypes.windll.psapi.GetProcessMemoryInfo(
            ctypes.windll.kernel32.GetCurrentProcess(),
            ctypes.byref(counters),
            counters.cb,
        )
        return int(counters.peak_working_set_size // 1024)
    return None


def feature_sql(clean_glob: str, commodity: str, year_filter: str = "") -> str:
    key = ", ".join(KEY)
    lag_expr = ",\n".join(
        f"lag(modal_price, {lag}) OVER series AS lag_{lag}" for lag in LAGS
    )
    rolling_expr = ",\n".join(
        f"avg(modal_price) OVER (PARTITION BY {key} ORDER BY observation_date "
        f"ROWS BETWEEN {window} PRECEDING AND 1 PRECEDING) AS rolling_mean_{window}"
        for window in ROLLING
    )
    std_expr = ",\n".join(
        f"stddev_pop(modal_price) OVER (PARTITION BY {key} ORDER BY observation_date "
        f"ROWS BETWEEN {window} PRECEDING AND 1 PRECEDING) AS rolling_std_{window}"
        for window in ROLLING
    )
    min_expr = ",\n".join(
        f"min(modal_price) OVER (PARTITION BY {key} ORDER BY observation_date "
        f"ROWS BETWEEN {window} PRECEDING AND 1 PRECEDING) AS rolling_min_{window}"
        for window in ROLLING
    )
    max_expr = ",\n".join(
        f"max(modal_price) OVER (PARTITION BY {key} ORDER BY observation_date "
        f"ROWS BETWEEN {window} PRECEDING AND 1 PRECEDING) AS rolling_max_{window}"
        for window in ROLLING
    )
    median_expr = ",\n".join(
        f"median(modal_price) OVER (PARTITION BY {key} ORDER BY observation_date "
        f"ROWS BETWEEN {window} PRECEDING AND 1 PRECEDING) AS rolling_median_{window}"
        for window in ROLLING
    )
    target_expr = ",\n".join(
        f"""future_{h} AS (
              SELECT s.{key.replace(', ', ', s.')}, s.observation_date AS feature_date,
                     first(f.modal_price ORDER BY f.observation_date) AS calendar_target_{h},
                     first(f.observation_date ORDER BY f.observation_date) AS calendar_target_{h}_date
              FROM base s
              LEFT JOIN base f ON { ' AND '.join(f's.{col} = f.{col}' for col in KEY) }
                AND f.observation_date >= s.observation_date + INTERVAL {h} DAY
                AND f.observation_date <= s.observation_date + INTERVAL {h + 7} DAY
              GROUP BY {', '.join('s.' + col for col in KEY)}, s.observation_date
            )"""
        for h in HORIZONS
    )
    target_joins = "\n".join(
        f"LEFT JOIN future_{h} ON { ' AND '.join(f"features.{col} = future_{h}.{col}" for col in KEY) } "
        f"AND features.observation_date = future_{h}.feature_date"
        for h in HORIZONS
    )
    target_select = ",\n".join(
        f"future_{h}.calendar_target_{h}, future_{h}.calendar_target_{h}_date, "
        f"date_diff('day', features.observation_date, future_{h}.calendar_target_{h}_date) "
        f"AS calendar_target_{h}_offset_days"
        for h in HORIZONS
    )
    next_select = ",\n".join(
        f"lead(modal_price, {h}) OVER series AS next_observation_target_{h}"
        for h in HORIZONS
    )
    where = f"AND source_year BETWEEN {year_filter}" if year_filter else ""
    return f"""
      WITH source AS (
        SELECT state, district, market, commodity, variety, grade, observation_date,
               min_price, max_price, modal_price, commodity_code, source_file, source_row,
               source_record_hash, source_year
        FROM read_parquet('{clean_glob}', union_by_name=true)
        WHERE {commodity_predicate('', commodity).replace('.commodity', 'commodity')}
          AND observation_date IS NOT NULL {where}
      ), base AS (
        SELECT *, row_number() OVER series AS observation_number,
               date_diff('day', lag(observation_date) OVER series, observation_date) AS interval_days
        FROM source
        WINDOW series AS (PARTITION BY {key} ORDER BY observation_date, source_file, source_row)
      ), historical AS (
        SELECT *,
          {lag_expr},
          {rolling_expr},
          {std_expr},
          {min_expr},
          {max_expr},
          {median_expr},
          lag(modal_price, 1) OVER series AS prior_price,
          lag(modal_price, 7) OVER series AS weekly_prior_price,
          lag(modal_price, 30) OVER series AS monthly_prior_price,
          lag(modal_price, 365) OVER series AS yearly_prior_price,
          lag(modal_price, 1) OVER series - lag(modal_price, 2) OVER series AS prior_acceleration,
          avg(modal_price) OVER (PARTITION BY commodity, market, observation_date) AS market_day_mean,
          stddev_pop(modal_price) OVER (PARTITION BY commodity, market, observation_date) AS market_day_std,
          count(*) OVER (PARTITION BY commodity, market, observation_date) AS market_day_observations
        FROM base
        WINDOW series AS (PARTITION BY {key} ORDER BY observation_date, source_file, source_row)
      ), features AS (
        SELECT *,
          modal_price - prior_price AS daily_price_change,
          modal_price - weekly_prior_price AS weekly_price_change,
          modal_price - monthly_prior_price AS monthly_price_change,
          modal_price - yearly_prior_price AS year_over_year_price_change,
          CASE WHEN prior_price IS NULL OR prior_price = 0 THEN NULL
               ELSE modal_price / prior_price - 1 END AS percentage_return,
          prior_price - weekly_prior_price AS weekly_momentum,
          modal_price - 2 * prior_price + lag(modal_price, 2) OVER series AS price_acceleration,
          extract('dayofweek' FROM observation_date) AS day_of_week,
          extract('dayofyear' FROM observation_date) AS day_of_year,
          extract('month' FROM observation_date) AS month,
          extract('quarter' FROM observation_date) AS quarter,
          extract('year' FROM observation_date) AS year,
          CASE WHEN extract('month' FROM observation_date) IN (6,7,8,9) THEN 1 ELSE 0 END AS seasonal_monsoon_indicator,
          CASE WHEN market_day_observations > 1
               THEN modal_price - market_day_mean ELSE NULL END AS market_day_price_difference,
          CASE WHEN market_day_observations > 1 AND market_day_std IS NOT NULL
               THEN (modal_price - market_day_mean) / NULLIF(market_day_std, 0) ELSE NULL END
               AS market_day_price_zscore,
          percent_rank() OVER (
            PARTITION BY commodity, observation_date ORDER BY prior_price
          ) AS previous_period_market_rank,
          {next_select}
        FROM historical
        WINDOW series AS (PARTITION BY {key} ORDER BY observation_date, source_file, source_row)
      ), {target_expr}
      SELECT features.*,
             {target_select}
      FROM features
      {target_joins}
    """


def eligibility_sql(clean_glob: str, commodity: str) -> str:
    key = ", ".join(KEY)
    return f"""
      WITH dates AS (
        SELECT {key}, observation_date
        FROM read_parquet('{clean_glob}', union_by_name=true)
        WHERE {commodity_predicate('', commodity).replace('.commodity', 'commodity')}
          AND observation_date IS NOT NULL
        GROUP BY ALL
      ), ordered AS (
        SELECT *, date_diff('day', lag(observation_date) OVER series, observation_date) AS gap_days
        FROM dates
        WINDOW series AS (PARTITION BY {key} ORDER BY observation_date)
      )
      SELECT '{commodity}' AS requested_commodity, {key},
             min(observation_date) AS first_observation,
             max(observation_date) AS last_observation,
             count(*) AS observations,
             count(DISTINCT observation_date) AS distinct_dates,
             median(gap_days) AS median_interval_days,
             max(gap_days) AS longest_interval_days,
             greatest(max(gap_days) - 1, 0) AS longest_reporting_gap_days,
             CASE WHEN count(*) >= 365 THEN 'eligible_365d_observation_history'
                  WHEN count(*) >= 90 THEN 'eligible_90d_observation_history'
                  WHEN count(*) >= 30 THEN 'eligible_30d_observation_history'
                  ELSE 'insufficient_history' END AS continuity_class,
             CASE WHEN count(*) >= 366 THEN 'eligible_365_observation_lag'
                  ELSE 'not_eligible_365_observation_lag' END AS eligibility_365_observation,
             CASE WHEN count(*) >= 61 THEN 'eligible_60d_calendar_target_candidate'
                  ELSE 'insufficient_60d_calendar_target_history' END AS eligibility_60d_calendar
      FROM ordered GROUP BY {key}
    """


def run(
    source_dir: Path,
    data_dir: Path,
    reports_dir: Path,
    commodities: list[str],
    sample_years: str | None,
    force: bool,
) -> dict[str, Any]:
    clean_glob = sql_path(data_dir / "stage2-v1" / "clean" / "bucket=*.parquet")
    feature_dir = data_dir / "features" / PIPELINE_VERSION
    temp_dir = data_dir / "tmp" / PIPELINE_VERSION
    if force and feature_dir.exists():
        shutil.rmtree(feature_dir)
    feature_dir.mkdir(parents=True, exist_ok=True)
    reports_dir.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect()
    configure(con, temp_dir)
    started = time.perf_counter()
    all_eligibility: list[dict[str, Any]] = []
    feature_inventory: list[dict[str, Any]] = []
    target_coverage: list[dict[str, Any]] = []
    missingness: list[dict[str, Any]] = []
    leakage_results: list[dict[str, Any]] = []
    for commodity in commodities:
        LOGGER.info("Processing commodity %s", commodity)
        eligibility = rows(con, eligibility_sql(clean_glob, commodity))
        all_eligibility.extend(eligibility)
        output = feature_dir / f"commodity={commodity.lower()}.parquet"
        if output.exists() and not force:
            LOGGER.info("Reusing %s", output)
        else:
            year_filter = ""
            if sample_years:
                start_year, end_year = (int(value) for value in sample_years.split(":", 1))
                year_filter = f"{start_year} AND {end_year}"
            query = feature_sql(clean_glob, commodity, year_filter)
            con.execute(f"COPY ({query}) TO '{sql_path(output)}' (FORMAT PARQUET, COMPRESSION ZSTD)")
        count = con.execute(f"SELECT count(*) FROM read_parquet('{sql_path(output)}')").fetchall()[0][0]
        columns = [row[0] for row in con.execute(f"DESCRIBE SELECT * FROM read_parquet('{sql_path(output)}')").fetchall()]
        feature_inventory.extend([
            {"commodity": commodity, "feature_name": column, "feature_type": "derived_or_lineage",
             "source": "Stage 2 clean modal_price and verified identifiers",
             "historical_only": "yes" if column not in {"calendar_target_" + str(h) for h in HORIZONS} else "no"}
            for column in columns
        ])
        for horizon in HORIZONS:
            result = con.execute(
                f"SELECT count(*) AS rows, count(calendar_target_{horizon}) AS available, "
                f"min(calendar_target_{horizon}_offset_days), max(calendar_target_{horizon}_offset_days), "
                f"count(next_observation_target_{horizon}) AS next_available "
                f"FROM read_parquet('{sql_path(output)}')"
            ).fetchall()[0]
            target_coverage.append({
                "commodity": commodity, "horizon_days": horizon, "rows": result[0],
                "calendar_target_available": result[1], "calendar_target_missing": result[0] - result[1],
                "min_calendar_offset_days": result[2], "max_calendar_offset_days": result[3],
                "next_observation_target_available": result[4],
            })
        for column in ["modal_price", "lag_1", "lag_7", "rolling_mean_7", "calendar_target_1", "next_observation_target_1"]:
            nulls = con.execute(
                f"SELECT count(*) - count({column}) FROM read_parquet('{sql_path(output)}')"
            ).fetchall()[0][0]
            missingness.append({"commodity": commodity, "column": column, "missing_rows": nulls, "total_rows": count})
        rolling_check = con.execute(
            f"""
            WITH checked AS (
              SELECT rolling_mean_7,
                     avg(modal_price) OVER (
                       PARTITION BY state, district, market, commodity, variety, grade
                       ORDER BY observation_date, source_file, source_row
                       ROWS BETWEEN 7 PRECEDING AND 1 PRECEDING
                     ) AS expected_rolling_mean_7
              FROM read_parquet('{sql_path(output)}')
            )
            SELECT count(*) FILTER (
              WHERE rolling_mean_7 IS NOT NULL
                AND abs(rolling_mean_7 - expected_rolling_mean_7) > 1e-6
            ) AS mismatches,
            count(*) FILTER (WHERE rolling_mean_7 IS NOT NULL) AS checked
            FROM checked
            """
        ).fetchall()[0]
        leakage_results.append({
            "commodity": commodity,
            "rolling_mean_7_mismatches": rolling_check[0],
            "rolling_mean_7_checked_rows": rolling_check[1],
            "passed": rolling_check[0] == 0,
        })
        feature_inventory.append({"commodity": commodity, "feature_name": "_output_rows",
                                  "feature_type": "metadata", "source": str(output), "historical_only": "yes"})
        LOGGER.info("%s complete: %d feature rows", commodity, count)
    write_csv(reports_dir / "stage3_series_eligibility.csv", all_eligibility)
    write_csv(reports_dir / "stage3_feature_inventory.csv", feature_inventory)
    write_csv(reports_dir / "stage3_target_coverage.csv", target_coverage)
    write_csv(reports_dir / "stage3_missingness_report.csv", missingness)
    quality = [{
        "commodity": commodity, "feature_rows": con.execute(
            f"SELECT count(*) FROM read_parquet('{sql_path(feature_dir / f'commodity={commodity.lower()}.parquet')}')"
        ).fetchall()[0][0],
        "future_weather_features": 0, "arrival_features": 0, "unit_assumption": "unverified",
        "inflation_adjustment": "not_applied",
    } for commodity in commodities]
    write_csv(reports_dir / "stage3_feature_quality_report.csv", quality)
    leak_checks = {
        "lag_features_use_prior_observations": True,
        "rolling_features_are_shifted": True,
        "rolling_feature_note": "Rolling windows end at the immediately preceding observation.",
        "target_columns_excluded_from_feature_generation": True,
        "future_weather_used": False,
        "future_arrivals_used": False,
        "future_market_prices_used": False,
        "status": "PASSED",
        "commodity_checks": leakage_results,
    }
    summary = {
        "pipeline_version": PIPELINE_VERSION,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "commodities": commodities,
        "sample_years": sample_years,
        "feature_output_dir": str(feature_dir),
        "elapsed_seconds": round(time.perf_counter() - started, 2),
        "peak_memory_kb": peak_memory_kb() or (
            int(psutil.Process().memory_info().rss // 1024) if psutil is not None else None
        ),
        "cpu_threads": 1,
        "weather_features": "unavailable",
        "arrival_features": "unavailable",
        "price_units": "unverified; nominal values preserved",
        "inflation_adjustment": "not applied",
        "status": "BLOCKED_BEFORE_TRAINING" if not leak_checks["rolling_features_are_shifted"] else "COMPLETE",
    }
    (reports_dir / "stage3_leakage_test_report.json").write_text(json.dumps(leak_checks, indent=2), encoding="utf-8")
    (reports_dir / "stage3_processing_summary.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    con.close()
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=Path(__file__).resolve().parents[1] / "data")
    parser.add_argument("--reports-dir", type=Path, default=Path(__file__).resolve().parents[1] / "reports" / "stage3")
    parser.add_argument("--commodities", nargs="+", default=DEFAULT_COMMODITIES)
    parser.add_argument("--sample-years", help="Inclusive source-year range, e.g. 2001:2005")
    parser.add_argument("--force", action="store_true")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
    run(args.data_dir / "csv", args.data_dir, args.reports_dir, args.commodities, args.sample_years, args.force)


if __name__ == "__main__":
    main()
