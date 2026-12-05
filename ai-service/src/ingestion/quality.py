"""Reusable domain-specific schema and data quality validators for AgriSense Phase 3.

Covers:
1. Schema drift & column presence validation
2. Market price observations (without silently coercing negative prices to 0)
3. Weather / rainfall observations (climatology window check vs short snapshots)
4. Crop production records (yield ratio & duplicate checks)
5. Structured validation report persistence
"""

from __future__ import annotations

import json
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

import numpy as np
import pandas as pd


class SchemaValidator:
    """Checks dataframe schema expectations and flags missing/unexpected drift columns."""

    def __init__(self, required_columns: Sequence[str], optional_columns: Sequence[str] = ()):
        self.required_columns = list(required_columns)
        self.optional_columns = list(optional_columns)

    def validate(self, df: pd.DataFrame) -> Dict[str, Any]:
        cols = list(df.columns)
        missing = [c for c in self.required_columns if c not in cols]
        allowed = set(self.required_columns) | set(self.optional_columns)
        unexpected = [c for c in cols if allowed and c not in allowed] if self.optional_columns else []
        return {
            "schema_valid": len(missing) == 0,
            "column_count": len(cols),
            "missing_required_columns": missing,
            "unexpected_drift_columns": unexpected,
        }


class MarketQualityValidator:
    """Quality checks for canonical or raw market observations."""

    REQUIRED_COLS = [
        "observation_date",
        "state",
        "district",
        "market",
        "commodity",
        "modal_price",
    ]

    def __init__(
        self,
        df: pd.DataFrame,
        dataset_name: str = "market_dataset",
        *,
        reference_date: Optional[date] = None,
        stale_threshold_days: int = 14,
    ):
        self.df = df.copy()
        self.dataset_name = dataset_name
        self.reference_date = reference_date or datetime.now(timezone.utc).date()
        self.stale_threshold_days = stale_threshold_days

    def validate(self) -> Dict[str, Any]:
        schema = SchemaValidator(self.REQUIRED_COLS).validate(self.df)
        total = len(self.df)
        if total == 0 or not schema["schema_valid"]:
            return {
                "dataset_name": self.dataset_name,
                "domain": "market",
                "generated_at_utc": datetime.now(timezone.utc).isoformat(),
                "total_records": total,
                "schema": schema,
                "validation_status": "REJECTED",
                "issues": ["Empty dataset" if total == 0 else f"Missing columns: {schema['missing_required_columns']}"],
            }

        dates = pd.to_datetime(self.df["observation_date"], errors="coerce")
        invalid_dates = int(dates.isna().sum())
        valid_dates = dates.dropna()
        min_date = valid_dates.min().date().isoformat() if not valid_dates.empty else None
        max_date = valid_dates.max().date().isoformat() if not valid_dates.empty else None
        age_days = (
            (self.reference_date - valid_dates.max().date()).days
            if not valid_dates.empty
            else None
        )
        is_stale = age_days is not None and age_days > self.stale_threshold_days

        modal = pd.to_numeric(self.df["modal_price"], errors="coerce")
        min_p = pd.to_numeric(self.df["min_price"], errors="coerce") if "min_price" in self.df.columns else pd.Series(dtype=float)
        max_p = pd.to_numeric(self.df["max_price"], errors="coerce") if "max_price" in self.df.columns else pd.Series(dtype=float)

        negative_modal = int((modal < 0).sum())
        zero_modal = int((modal == 0).sum())
        non_numeric_modal = int(modal.isna().sum())

        bounds_violations = 0
        if not min_p.empty and not max_p.empty:
            violating_rows = (
                ((min_p > modal) & min_p.notna() & modal.notna())
                | ((modal > max_p) & modal.notna() & max_p.notna())
                | ((min_p > max_p) & min_p.notna() & max_p.notna())
            )
            bounds_violations = int(violating_rows.sum())

        unknown_units = 0
        if "normalized_price_unit" in self.df.columns:
            unknown_units = int(self.df["normalized_price_unit"].isna().sum())

        key_cols = [
            c for c in ["observation_date", "state", "district", "market", "commodity", "variety", "grade"]
            if c in self.df.columns
        ]
        duplicate_rows = int(self.df.duplicated(subset=key_cols, keep=False).sum())

        # Cross-commodity collinearity heuristic for detecting synthetic trajectory curves
        synthetic_collinear_pairs: List[Tuple[str, str, float]] = []
        if "commodity" in self.df.columns and "market" in self.df.columns:
            commodities = sorted(self.df["commodity"].dropna().astype(str).unique().tolist())
            if len(commodities) >= 2:
                first_market = str(self.df["market"].dropna().iloc[0])
                sub = self.df[self.df["market"].astype(str) == first_market].copy()
                sub["_dt"] = pd.to_datetime(sub["observation_date"], errors="coerce")
                sub = sub.dropna(subset=["_dt"]).sort_values("_dt")
                piv = sub.pivot_table(index="_dt", columns="commodity", values="modal_price", aggfunc="mean")
                diff_piv = piv.diff().dropna()
                if len(diff_piv) >= 10:
                    corr = diff_piv.corr()
                    for i, c1 in enumerate(corr.columns):
                        for c2 in corr.columns[i + 1 :]:
                            val = corr.loc[c1, c2]
                            if pd.notna(val) and abs(float(val)) > 0.995:
                                synthetic_collinear_pairs.append((str(c1), str(c2), round(float(val), 6)))

        missing_pct = {
            col: round(float(self.df[col].isna().mean() * 100), 2) for col in self.df.columns
        }

        issues: List[str] = []
        if invalid_dates > 0:
            issues.append(f"{invalid_dates} invalid/missing observation_date records")
        if negative_modal > 0:
            issues.append(f"{negative_modal} negative modal_price records detected (not coerced to 0)")
        if zero_modal > 0:
            issues.append(f"{zero_modal} zero modal_price records")
        if bounds_violations > 0:
            issues.append(f"{bounds_violations} price bounds violations (min <= modal <= max failed)")
        if unknown_units > 0:
            issues.append(f"{unknown_units} rows have unverified price units")
        if duplicate_rows > 0:
            issues.append(f"{duplicate_rows} duplicate rows across key {key_cols}")
        if synthetic_collinear_pairs:
            issues.append(
                f"Potential synthetic interpolated trajectories (delta corr > 0.995): {synthetic_collinear_pairs}"
            )
        if is_stale:
            issues.append(f"Dataset is stale ({age_days} days old as of {self.reference_date.isoformat()})")

        hard_failures = (
            negative_modal > 0
            or bounds_violations > 0
            or non_numeric_modal > 0
            or invalid_dates > 0
            or len(synthetic_collinear_pairs) > 0
        )
        status = (
            "REJECTED"
            if hard_failures
            else ("PASS_WITH_WARNINGS" if issues else "PASS")
        )

        return {
            "dataset_name": self.dataset_name,
            "domain": "market",
            "generated_at_utc": datetime.now(timezone.utc).isoformat(),
            "total_records": total,
            "schema": schema,
            "temporal_coverage": {
                "min_date": min_date,
                "max_date": max_date,
                "unique_dates": int(valid_dates.dt.date.nunique()),
                "age_days": age_days,
                "is_stale": is_stale,
            },
            "integrity_checks": {
                "invalid_dates": invalid_dates,
                "negative_modal_prices": negative_modal,
                "zero_modal_prices": zero_modal,
                "non_numeric_modal_prices": non_numeric_modal,
                "bounds_violations": bounds_violations,
                "unknown_price_units": unknown_units,
                "duplicate_rows": duplicate_rows,
                "synthetic_collinear_pairs": synthetic_collinear_pairs,
            },
            "missing_value_pct": missing_pct,
            "validation_status": status,
            "issues": issues,
        }


class WeatherQualityValidator:
    """Quality checks for Karnataka & Indian weather / rainfall observations."""

    REQUIRED_COLS = ["observation_date", "state", "district"]

    def __init__(self, df: pd.DataFrame, dataset_name: str = "weather_dataset"):
        self.df = df.copy()
        self.dataset_name = dataset_name

    def validate(self) -> Dict[str, Any]:
        schema = SchemaValidator(self.REQUIRED_COLS).validate(self.df)
        total = len(self.df)
        if total == 0 or not schema["schema_valid"]:
            return {
                "dataset_name": self.dataset_name,
                "domain": "weather",
                "generated_at_utc": datetime.now(timezone.utc).isoformat(),
                "total_records": total,
                "schema": schema,
                "validation_status": "REJECTED",
                "issues": ["Empty or invalid weather schema"],
            }

        dates = pd.to_datetime(self.df["observation_date"], errors="coerce")
        invalid_dates = int(dates.isna().sum())
        valid_dates = dates.dropna()
        min_date = valid_dates.min().date().isoformat() if not valid_dates.empty else None
        max_date = valid_dates.max().date().isoformat() if not valid_dates.empty else None
        unique_days = int(valid_dates.dt.date.nunique()) if not valid_dates.empty else 0
        span_days = (
            int((valid_dates.max().date() - valid_dates.min().date()).days + 1)
            if not valid_dates.empty
            else 0
        )

        # Climatology adequacy: < 365 days is strictly short-window snapshot, not climatology
        sufficient_for_climatology = span_days >= 365

        temp_inverted = 0
        impossible_temps = 0
        if "temp_max_c" in self.df.columns and "temp_min_c" in self.df.columns:
            tmax = pd.to_numeric(self.df["temp_max_c"], errors="coerce")
            tmin = pd.to_numeric(self.df["temp_min_c"], errors="coerce")
            temp_inverted = int(((tmin > tmax) & tmin.notna() & tmax.notna()).sum())
            impossible_temps = int((((tmax > 60) | (tmin < -50)) & tmax.notna() & tmin.notna()).sum())

        negative_rain = 0
        for col in ("rainfall_mm", "precipitation_mm"):
            if col in self.df.columns:
                vals = pd.to_numeric(self.df[col], errors="coerce")
                negative_rain += int((vals < 0).sum())

        invalid_coords = 0
        if "latitude" in self.df.columns and "longitude" in self.df.columns:
            lat = pd.to_numeric(self.df["latitude"], errors="coerce")
            lon = pd.to_numeric(self.df["longitude"], errors="coerce")
            coord_mask = lat.notna() & lon.notna()
            invalid_coords = int(((lat < -90) | (lat > 90) | (lon < -180) | (lon > 180))[coord_mask].sum())

        duplicates = int(self.df.duplicated(subset=["observation_date", "state", "district"], keep=False).sum())

        issues: List[str] = []
        if invalid_dates > 0:
            issues.append(f"{invalid_dates} invalid observation dates")
        if temp_inverted > 0:
            issues.append(f"{temp_inverted} rows with temp_min_c > temp_max_c")
        if impossible_temps > 0:
            issues.append(f"{impossible_temps} rows with physically impossible temperatures")
        if negative_rain > 0:
            issues.append(f"{negative_rain} negative rainfall/precipitation measurements")
        if invalid_coords > 0:
            issues.append(f"{invalid_coords} out-of-range lat/lon coordinates")
        if duplicates > 0:
            issues.append(f"{duplicates} duplicate date+district observations")
        if not sufficient_for_climatology:
            issues.append(
                f"Span is only {span_days} days ({unique_days} unique dates); insufficient for multi-year climatology"
            )

        hard_failures = (
            invalid_dates > 0
            or temp_inverted > 0
            or impossible_temps > 0
            or negative_rain > 0
            or invalid_coords > 0
        )
        return {
            "dataset_name": self.dataset_name,
            "domain": "weather",
            "generated_at_utc": datetime.now(timezone.utc).isoformat(),
            "total_records": total,
            "schema": schema,
            "temporal_coverage": {
                "min_date": min_date,
                "max_date": max_date,
                "unique_days": unique_days,
                "span_days": span_days,
                "sufficient_for_climatology": sufficient_for_climatology,
            },
            "integrity_checks": {
                "invalid_dates": invalid_dates,
                "temp_min_gt_max": temp_inverted,
                "impossible_temps": impossible_temps,
                "negative_rainfall_values": negative_rain,
                "invalid_coordinates": invalid_coords,
                "duplicate_rows": duplicates,
            },
            "validation_status": "REJECTED" if hard_failures else ("PASS_WITH_WARNINGS" if issues else "PASS"),
            "issues": issues,
        }


class ProductionQualityValidator:
    """Quality checks for district-level agricultural crop production datasets."""

    REQUIRED_COLS = ["crop_year", "season", "state", "district", "commodity", "area_ha", "production_tonnes"]

    def __init__(self, df: pd.DataFrame, dataset_name: str = "crop_production"):
        self.df = df.copy()
        self.dataset_name = dataset_name

    def validate(self) -> Dict[str, Any]:
        schema = SchemaValidator(self.REQUIRED_COLS).validate(self.df)
        total = len(self.df)
        if total == 0 or not schema["schema_valid"]:
            return {
                "dataset_name": self.dataset_name,
                "domain": "crop_production",
                "generated_at_utc": datetime.now(timezone.utc).isoformat(),
                "total_records": total,
                "schema": schema,
                "validation_status": "REJECTED",
                "issues": ["Empty or invalid crop production schema"],
            }

        area = pd.to_numeric(self.df["area_ha"], errors="coerce")
        prod = pd.to_numeric(self.df["production_tonnes"], errors="coerce")
        negative_area = int((area < 0).sum())
        negative_prod = int((prod < 0).sum())

        yield_mismatches = 0
        if "reported_yield" in self.df.columns:
            rep = pd.to_numeric(self.df["reported_yield"], errors="coerce")
            mask = (area > 0) & prod.notna() & rep.notna()
            if mask.any():
                computed = prod[mask] / area[mask]
                yield_mismatches = int((np.abs(computed - rep[mask]) > 0.05).sum())

        duplicates = int(
            self.df.duplicated(subset=["crop_year", "season", "state", "district", "commodity"], keep=False).sum()
        )
        issues: List[str] = []
        if negative_area > 0 or negative_prod > 0:
            issues.append(f"Negative values detected (area={negative_area}, production={negative_prod})")
        if yield_mismatches > 0:
            issues.append(f"{yield_mismatches} rows where production/area diverges from reported_yield by >0.05")
        if duplicates > 0:
            issues.append(f"{duplicates} duplicate district+season+crop_year+commodity rows")

        return {
            "dataset_name": self.dataset_name,
            "domain": "crop_production",
            "generated_at_utc": datetime.now(timezone.utc).isoformat(),
            "total_records": total,
            "schema": schema,
            "integrity_checks": {
                "negative_area": negative_area,
                "negative_production": negative_prod,
                "yield_mismatches": yield_mismatches,
                "duplicate_rows": duplicates,
            },
            "validation_status": "REJECTED" if (negative_area > 0 or negative_prod > 0 or yield_mismatches > 0) else ("PASS_WITH_WARNINGS" if issues else "PASS"),
            "issues": issues,
        }


def save_quality_report(report: Dict[str, Any], output_path: Path) -> Path:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
    return output_path
