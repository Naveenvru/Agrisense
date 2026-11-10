"""Stage 3.5 Weather Feature Engineering.

Creates a separate versioned weather-enhanced feature dataset:
ai-service/data/features/stage3_5-weather-v1/commodity={commodity}.parquet

Preserves ALL existing 96 Stage 3 columns and augments with approved, leak-free lagged weather features:
- weather_temp_mean_lag1, weather_temp_max_lag1, weather_temp_min_lag1, weather_temp_range_lag1
- weather_rain_lag1, weather_rain_lag3, weather_rain_lag7, weather_rain_lag14
- weather_cumulative_rain_7d, weather_cumulative_rain_14d, weather_cumulative_rain_30d
- weather_wind_max_lag1
- weather_rain_days_14d, weather_dry_days_14d
- weather_station_assigned, weather_station_distance_km, weather_geographic_precision

STRICT RESTRICTION: Does NOT overwrite Stage 3 features. Does NOT train models.
"""

from __future__ import annotations

import argparse
import csv
import logging
import os
import shutil
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import duckdb

LOGGER = logging.getLogger("stage3_5_weather_feature_engineering")
COMMODITIES = ["paddy", "wheat", "potato", "onion", "tomato"]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--weather-file",
        type=Path,
        default=Path(__file__).resolve().parents[2] / "datasets" / "weather" / "india_2000_2024_daily_weather.csv",
    )
    parser.add_argument(
        "--features-dir",
        type=Path,
        default=Path(__file__).resolve().parents[1] / "data" / "features" / "stage3-v1",
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=Path(__file__).resolve().parents[1] / "data" / "features" / "stage3_5-weather-v1",
    )
    parser.add_argument(
        "--reports-dir",
        type=Path,
        default=Path(__file__).resolve().parents[1] / "reports" / "stage3_5",
    )
    parser.add_argument(
        "--commodities",
        nargs="+",
        default=COMMODITIES,
    )
    parser.add_argument(
        "--force",
        action="store_true",
    )
    args = parser.parse_args()

    args.output_dir.mkdir(parents=True, exist_ok=True)
    temp_dir = args.output_dir.parent / "tmp" / "stage3_5_features"
    temp_dir.mkdir(parents=True, exist_ok=True)

    mapping_file = args.reports_dir / "stage3_5_weather_market_mapping.csv"
    if not mapping_file.exists():
        raise FileNotFoundError(f"Geographic mapping report missing: {mapping_file}. Run analysis script first.")

    con = duckdb.connect()
    con.execute("PRAGMA threads=4")
    con.execute("PRAGMA memory_limit='3GB'")
    con.execute(f"SET temp_directory='{str(temp_dir).replace(chr(92), '/')}'")

    path_w_sql = str(args.weather_file).replace("\\", "/")
    path_map_sql = str(mapping_file).replace("\\", "/")

    # Load pre-aggregated daily weather table with rolling cumulative windows
    con.execute(f"""
    CREATE OR REPLACE TEMP TABLE weather_features_base AS
    WITH raw_w AS (
      SELECT
        city,
        date AS w_date,
        temperature_2m_max,
        temperature_2m_min,
        (temperature_2m_max + temperature_2m_min) / 2.0 AS temp_mean,
        temperature_2m_max - temperature_2m_min AS temp_range,
        precipitation_sum AS rain_mm,
        wind_speed_10m_max AS wind_max
      FROM read_csv_auto('{path_w_sql}')
    )
    SELECT
      city,
      w_date,
      -- Strictly lagged features (lag >= 1 day: ZERO future leakage)
      lag(temp_mean, 1) OVER (PARTITION BY city ORDER BY w_date) AS weather_temp_mean_lag1,
      lag(temperature_2m_max, 1) OVER (PARTITION BY city ORDER BY w_date) AS weather_temp_max_lag1,
      lag(temperature_2m_min, 1) OVER (PARTITION BY city ORDER BY w_date) AS weather_temp_min_lag1,
      lag(temp_range, 1) OVER (PARTITION BY city ORDER BY w_date) AS weather_temp_range_lag1,
      lag(rain_mm, 1) OVER (PARTITION BY city ORDER BY w_date) AS weather_rain_lag1,
      lag(rain_mm, 3) OVER (PARTITION BY city ORDER BY w_date) AS weather_rain_lag3,
      lag(rain_mm, 7) OVER (PARTITION BY city ORDER BY w_date) AS weather_rain_lag7,
      lag(rain_mm, 14) OVER (PARTITION BY city ORDER BY w_date) AS weather_rain_lag14,
      sum(rain_mm) OVER (PARTITION BY city ORDER BY w_date ROWS BETWEEN 7 PRECEDING AND 1 PRECEDING) AS weather_cumulative_rain_7d,
      sum(rain_mm) OVER (PARTITION BY city ORDER BY w_date ROWS BETWEEN 14 PRECEDING AND 1 PRECEDING) AS weather_cumulative_rain_14d,
      sum(rain_mm) OVER (PARTITION BY city ORDER BY w_date ROWS BETWEEN 30 PRECEDING AND 1 PRECEDING) AS weather_cumulative_rain_30d,
      lag(wind_max, 1) OVER (PARTITION BY city ORDER BY w_date) AS weather_wind_max_lag1,
      count(CASE WHEN rain_mm > 1.0 THEN 1 END) OVER (PARTITION BY city ORDER BY w_date ROWS BETWEEN 14 PRECEDING AND 1 PRECEDING) AS weather_rain_days_14d,
      count(CASE WHEN rain_mm <= 1.0 THEN 1 END) OVER (PARTITION BY city ORDER BY w_date ROWS BETWEEN 14 PRECEDING AND 1 PRECEDING) AS weather_dry_days_14d
    FROM raw_w
    """)

    # Load mapping
    con.execute(f"""
    CREATE OR REPLACE TEMP TABLE market_geo_lookup AS
    SELECT DISTINCT
      state,
      district,
      market,
      assigned_weather_station AS weather_station_assigned,
      distance_km AS weather_station_distance_km,
      geographic_precision AS weather_geographic_precision
    FROM read_csv_auto('{path_map_sql}')
    """)

    for commodity in args.commodities:
        in_file = args.features_dir / f"commodity={commodity}.parquet"
        out_file = args.output_dir / f"commodity={commodity}.parquet"

        if out_file.exists() and not args.force:
            LOGGER.info("Weather feature file already exists: %s (use --force to overwrite)", out_file)
            continue

        LOGGER.info("Engineering weather-enhanced features for %s...", commodity)
        t0 = time.perf_counter()
        in_sql = str(in_file).replace("\\", "/")
        out_sql = str(out_file).replace("\\", "/")

        con.execute(f"""
        COPY (
          SELECT
            f.*,
            g.weather_station_assigned,
            g.weather_station_distance_km,
            g.weather_geographic_precision,
            w.weather_temp_mean_lag1,
            w.weather_temp_max_lag1,
            w.weather_temp_min_lag1,
            w.weather_temp_range_lag1,
            w.weather_rain_lag1,
            w.weather_rain_lag3,
            w.weather_rain_lag7,
            w.weather_rain_lag14,
            w.weather_cumulative_rain_7d,
            w.weather_cumulative_rain_14d,
            w.weather_cumulative_rain_30d,
            w.weather_wind_max_lag1,
            w.weather_rain_days_14d,
            w.weather_dry_days_14d
          FROM read_parquet('{in_sql}') f
          LEFT JOIN market_geo_lookup g
            ON f.state = g.state AND f.district = g.district AND f.market = g.market
          LEFT JOIN weather_features_base w
            ON g.weather_station_assigned = w.city AND f.observation_date = w.w_date
        ) TO '{out_sql}' (FORMAT PARQUET, COMPRESSION ZSTD)
        """)

        out_rows = con.execute(f"SELECT count(*) FROM read_parquet('{out_sql}')").fetchone()[0]
        out_cols = len(con.execute(f"DESCRIBE SELECT * FROM read_parquet('{out_sql}')").fetchall())
        LOGGER.info(
            "Created %s: %d rows, %d columns (16 new weather features) in %.2fs",
            out_file.name,
            out_rows,
            out_cols,
            time.perf_counter() - t0,
        )

    con.close()
    shutil.rmtree(temp_dir, ignore_errors=True)
    LOGGER.info("Stage 3.5 Weather Feature Engineering completed.")


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
    main()

