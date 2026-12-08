"""Audit the supplied yearly market-price CSV files without loading them into RAM.

The audit is intentionally read-only with respect to the source directory. DuckDB
performs the scans and Polars is used for compact report serialization.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import logging
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import duckdb
import polars as pl

LOGGER = logging.getLogger("supplied_market_data_audit")
EXPECTED_COLUMNS = [
    "State",
    "District",
    "Market",
    "Commodity",
    "Variety",
    "Grade",
    "Arrival_Date",
    "Min_Price",
    "Max_Price",
    "Modal_Price",
    "Commodity_Code",
]
KEY_COLUMNS = ["State", "District", "Market", "Commodity", "Variety", "Grade", "Arrival_Date"]
PRICE_COLUMNS = ["Min_Price", "Max_Price", "Modal_Price"]


def _json_value(value: Any) -> Any:
    if value is None:
        return None
    if hasattr(value, "isoformat"):
        return value.isoformat()
    if hasattr(value, "item"):
        return value.item()
    return value


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _rows(connection: duckdb.DuckDBPyConnection, query: str) -> list[dict[str, Any]]:
    result = connection.sql(query)
    names = [item[0] for item in result.description]
    return [
        {key: _json_value(value) for key, value in zip(names, row)}
        for row in result.fetchall()
    ]


def audit(source_dir: Path, output_dir: Path) -> dict[str, Any]:
    files = sorted(source_dir.glob("*.csv"))
    if not files:
        raise FileNotFoundError(f"No CSV files found in {source_dir}")
    output_dir.mkdir(parents=True, exist_ok=True)

    connection = duckdb.connect()
    connection.execute("PRAGMA threads=1")
    connection.execute("PRAGMA memory_limit='6GB'")
    connection.execute("PRAGMA preserve_insertion_order=false")
    file_glob = str(source_dir / "*.csv").replace("\\", "/")
    read_sql = (
        f"read_csv_auto('{file_glob}', header=true, union_by_name=true, "
        "ignore_errors=false, filename=true)"
    )
    LOGGER.info("Creating a streaming DuckDB view over the source CSV files")
    connection.execute(f"CREATE OR REPLACE VIEW supplied AS SELECT * FROM {read_sql}")
    columns = [row[0] for row in connection.execute("DESCRIBE supplied").fetchall()]
    source_files = [path.name for path in files]
    missing_columns = [column for column in EXPECTED_COLUMNS if column not in columns]
    unexpected_columns = [column for column in columns if column not in EXPECTED_COLUMNS + ["filename"]]
    if missing_columns:
        raise ValueError(f"Missing required columns: {missing_columns}")
    LOGGER.info("Loaded %s source files; computing quality and coverage summaries", len(files))

    file_inventory = []
    for path in files:
        file_name = path.name
        single_file = str(path).replace("\\", "/").replace("'", "''")
        row = connection.execute(
            "SELECT count(*) AS rows, min(try_cast(Arrival_Date AS DATE)) AS min_date, "
            "max(try_cast(Arrival_Date AS DATE)) AS max_date, "
            "count(DISTINCT Commodity) AS commodities, count(DISTINCT Market) AS markets "
            f"FROM read_csv_auto('{single_file}', header=true)"
        ).fetchall()[0]
        file_inventory.append(
            {
                "file": file_name,
                "path": f"${{AGRISENSE_MARKET_SOURCE_ROOT}}/{file_name}",
                "size_bytes": path.stat().st_size,
                "sha256": _sha256(path),
                "rows": row[0],
                "min_date": _json_value(row[1]),
                "max_date": _json_value(row[2]),
                "commodities": row[3],
                "markets": row[4],
                "declared_year": int(path.stem) if path.stem.isdigit() else None,
                "date_year_mismatch_rows": connection.execute(
                    "SELECT count(*) FROM read_csv_auto(?, header=true) "
                    "WHERE try_cast(Arrival_Date AS DATE) IS NOT NULL "
                    "AND year(try_cast(Arrival_Date AS DATE)) <> ?",
                    [str(path).replace("\\", "/"), int(path.stem) if path.stem.isdigit() else -1],
                ).fetchall()[0][0],
            }
        )

    null_counts = connection.execute(
        "SELECT " + ", ".join(f"count(*) FILTER (WHERE {column} IS NULL) AS \"{column}\"" for column in columns)
        + " FROM supplied"
    ).fetchall()[0]
    null_report = dict(zip(columns, null_counts))
    global_stats = connection.execute(
        """
        SELECT count(*) AS rows,
               count(DISTINCT State) AS states,
               count(DISTINCT District) AS districts,
               count(DISTINCT Market) AS markets,
               count(DISTINCT Commodity) AS commodities,
               count(DISTINCT Variety) AS varieties,
               count(DISTINCT Grade) AS grades,
               count(DISTINCT Commodity_Code) AS commodity_codes,
               min(try_cast(Arrival_Date AS DATE)) AS min_date,
               max(try_cast(Arrival_Date AS DATE)) AS max_date,
               count(*) FILTER (WHERE try_cast(Arrival_Date AS DATE) IS NULL) AS invalid_dates
        FROM supplied
        """
    ).fetchall()[0]

    quality = connection.execute(
        """
        SELECT
          count(*) FILTER (WHERE try_cast(Min_Price AS DOUBLE) IS NULL) AS invalid_min_price,
          count(*) FILTER (WHERE try_cast(Max_Price AS DOUBLE) IS NULL) AS invalid_max_price,
          count(*) FILTER (WHERE try_cast(Modal_Price AS DOUBLE) IS NULL) AS invalid_modal_price,
          count(*) FILTER (WHERE try_cast(Min_Price AS DOUBLE) <= 0
                            OR try_cast(Max_Price AS DOUBLE) <= 0
                            OR try_cast(Modal_Price AS DOUBLE) <= 0) AS non_positive_prices,
          count(*) FILTER (WHERE try_cast(Min_Price AS DOUBLE) > try_cast(Modal_Price AS DOUBLE)) AS min_gt_modal,
          count(*) FILTER (WHERE try_cast(Modal_Price AS DOUBLE) > try_cast(Max_Price AS DOUBLE)) AS modal_gt_max,
          count(*) FILTER (WHERE try_cast(Min_Price AS DOUBLE) > try_cast(Max_Price AS DOUBLE)) AS min_gt_max,
          count(*) FILTER (WHERE try_cast(Commodity_Code AS BIGINT) IS NULL) AS invalid_commodity_codes
        FROM supplied
        """
    ).fetchall()[0]

    exact_duplicates = None
    key_duplicates = None
    conflicting_keys = None

    price_distribution = _rows(
        connection,
        """
        SELECT Commodity AS commodity, count(*) AS rows,
               min(try_cast(Modal_Price AS DOUBLE)) AS min_modal_price,
               quantile_cont(try_cast(Modal_Price AS DOUBLE), 0.25) AS p25_modal_price,
               median(try_cast(Modal_Price AS DOUBLE)) AS median_modal_price,
               quantile_cont(try_cast(Modal_Price AS DOUBLE), 0.75) AS p75_modal_price,
               max(try_cast(Modal_Price AS DOUBLE)) AS max_modal_price,
               stddev_pop(try_cast(Modal_Price AS DOUBLE)) AS stddev_modal_price
        FROM supplied GROUP BY Commodity ORDER BY rows DESC LIMIT 500
        """,
    )
    coverage = []
    frequency = _rows(
        connection,
        """
        WITH dates AS (
          SELECT DISTINCT try_cast(Arrival_Date AS DATE) AS date
          FROM supplied WHERE try_cast(Arrival_Date AS DATE) IS NOT NULL
        ), diffs AS (
          SELECT date - lag(date) OVER (ORDER BY date) AS delta FROM dates
        )
        SELECT cast(delta AS VARCHAR) AS interval, count(*) AS occurrences
        FROM diffs WHERE delta IS NOT NULL GROUP BY delta ORDER BY occurrences DESC
        """,
    )
    relationships = {"status": "Deferred with duplicate scans"}

    report = {
        "report_name": "AgriSense supplied agricultural market-price dataset audit",
        "audit_version": "stage-1-v1",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "source_directory": "${AGRISENSE_MARKET_SOURCE_ROOT}",
        "source_files": source_files,
        "source_file_count": len(files),
        "source_total_bytes": sum(path.stat().st_size for path in files),
        "schema": {
            "columns": columns,
            "expected_columns": EXPECTED_COLUMNS,
            "missing_expected_columns": missing_columns,
            "unexpected_columns": unexpected_columns,
            "price_columns": PRICE_COLUMNS,
            "date_column": "Arrival_Date",
            "arrival_quantity_column_present": False,
            "explicit_unit_column_present": False,
        },
        "global": dict(zip(
            ["rows", "states", "districts", "markets", "commodities", "varieties",
             "grades", "commodity_codes", "min_date", "max_date", "invalid_dates"],
            (_json_value(value) for value in global_stats),
        )),
        "file_inventory": file_inventory,
        "missing_values": null_report,
        "quality": dict(zip(
            ["invalid_min_price", "invalid_max_price", "invalid_modal_price",
             "non_positive_prices", "min_gt_modal", "modal_gt_max", "min_gt_max",
             "invalid_commodity_codes"],
            quality,
        )),
        "duplicates": {
            "exact_duplicate_rows": exact_duplicates,
            "duplicate_series_key_rows": key_duplicates,
            "conflicting_duplicate_keys": conflicting_keys,
            "series_key": KEY_COLUMNS,
            "scope": "Deferred: full-key duplicate scans exceed available disk spill space for the 7 GB source.",
        },
        "date_frequency": frequency,
        "price_distributions_by_commodity": price_distribution,
        "coverage_by_commodity_market": coverage,
        "relationships": relationships,
        "deferred_scans": [
            "Cross-file duplicate keys and conflicting duplicate keys",
            "Series-level missing dates and gaps by commodity/market/variety/grade",
        ],
        "unit_assessment": {
            "status": "UNVERIFIED",
            "finding": "The files contain no unit field or source metadata. Price columns are numeric and appear to be market prices, but INR/quintal cannot be proven from these files alone.",
        },
        "limitations": [
            "Arrival quantity and weather are not present in the supplied files.",
            "A daily date range does not imply a daily observation for every series; coverage and gaps must be evaluated per series.",
            "No causal or predictive conclusion is made in Stage 1.",
        ],
    }
    (output_dir / "supplied_market_data_audit.json").write_text(
        json.dumps(report, indent=2, default=_json_value), encoding="utf-8"
    )
    pl.DataFrame(file_inventory).write_csv(output_dir / "supplied_file_inventory.csv")
    pl.DataFrame(price_distribution).write_csv(output_dir / "price_distribution_by_commodity.csv")
    pl.DataFrame(coverage).write_csv(output_dir / "coverage_by_commodity_market.csv")
    connection.close()
    LOGGER.info("Audit written to %s", output_dir)
    return report


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-dir", type=Path, required=True)
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=Path(__file__).resolve().parents[1] / "data" / "metadata",
    )
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
    audit(args.source_dir, args.output_dir)


if __name__ == "__main__":
    main()
