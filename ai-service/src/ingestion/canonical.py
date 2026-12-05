"""Canonical agricultural dataset schemas and lineage-preserving normalization.

Defines explicit canonical schemas for Market, Weather, Crop Production,
and Soil datasets, preserving raw fields, source file/row lineage,
row-level SHA-256 hashes, explicit units, and observation vs estimate tags.
Also provides DuckDB/Polars large-file streaming helpers.
"""

from __future__ import annotations

import csv
import hashlib
import json
import re
from dataclasses import asdict, dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

import duckdb
import polars as pl

KARNATAKA_DISTRICT_ALIASES: Dict[str, str] = {
    "bangalore": "Bengaluru Urban",
    "bangalore urban": "Bengaluru Urban",
    "bengaluru": "Bengaluru Urban",
    "bengaluru urban": "Bengaluru Urban",
    "bangalore rural": "Bengaluru Rural",
    "bengaluru rural": "Bengaluru Rural",
    "belgaum": "Belagavi",
    "belagavi": "Belagavi",
    "bellary": "Ballari",
    "ballari": "Ballari",
    "bijapur": "Vijayapura",
    "vijayapura": "Vijayapura",
    "chickmagalur": "Chikkamagaluru",
    "chikmagalur": "Chikkamagaluru",
    "chikkamagaluru": "Chikkamagaluru",
    "chikkaballapur": "Chikkaballapura",
    "chikballapur": "Chikkaballapura",
    "chikkaballapura": "Chikkaballapura",
    "chamarajanagar": "Chamarajanagara",
    "chamrajnagar": "Chamarajanagara",
    "chamarajanagara": "Chamarajanagara",
    "davangere": "Davanagere",
    "davanagere": "Davanagere",
    "gulbarga": "Kalaburagi",
    "kalaburagi": "Kalaburagi",
    "mangalore": "Dakshina Kannada",
    "dakshina kannada": "Dakshina Kannada",
    "mysore": "Mysuru",
    "mysuru": "Mysuru",
    "shimoga": "Shivamogga",
    "shivamogga": "Shivamogga",
    "tumkur": "Tumakuru",
    "tumakuru": "Tumakuru",
    "dharwad": "Dharwad",
    "gadag": "Gadag",
    "hassan": "Hassan",
    "haveri": "Haveri",
    "karwar": "Uttara Kannada",
    "uttara kannada": "Uttara Kannada",
    "kodagu": "Kodagu",
    "coorg": "Kodagu",
    "kolar": "Kolar",
    "koppal": "Koppal",
    "mandya": "Mandya",
    "raichur": "Raichur",
    "ramanagara": "Ramanagara",
    "udupi": "Udupi",
    "yadgir": "Yadgir",
    "bidar": "Bidar",
    "bagalkot": "Bagalkote",
    "bagalkote": "Bagalkote",
    "chitradurga": "Chitradurga",
    "kalburgi": "Kalaburagi",
    "vijayanagara": "Vijayanagara",
}

VERIFIED_PRICE_UNITS: Dict[str, str] = {
    "rs/quintal": "INR/Quintal",
    "inr/quintal": "INR/Quintal",
    "quintal": "INR/Quintal",
    "rs./quintal": "INR/Quintal",
}

VERIFIED_QUANTITY_TO_TONNES: Dict[str, float] = {
    "tonnes": 1.0,
    "tonne": 1.0,
    "mt": 1.0,
    "metric tonne": 1.0,
    "quintal": 0.1,
    "quintals": 0.1,
    "qtl": 0.1,
    "kg": 0.001,
}


def compute_record_hash(record: Dict[str, Any]) -> str:
    canonical_json = json.dumps(record, sort_keys=True, ensure_ascii=False, default=str)
    return hashlib.sha256(canonical_json.encode("utf-8")).hexdigest()


def normalize_district_name(raw_district: Optional[str]) -> Tuple[str, str]:
    raw = str(raw_district or "").strip()
    key = re.sub(r"\s+", " ", raw.lower())
    return raw, KARNATAKA_DISTRICT_ALIASES.get(key, raw)


def parse_flexible_date(raw_date: Any) -> Optional[str]:
    if raw_date is None:
        return None
    text = str(raw_date).strip()
    if not text or text.lower() in {"nan", "none", "null", "na"}:
        return None
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%d-%b-%y", "%d-%b-%Y", "%Y/%m/%d"):
        try:
            return datetime.strptime(text[:10] if fmt == "%Y-%m-%d" and len(text) > 10 and text[4] == "-" else text, fmt).date().isoformat()
        except ValueError:
            continue
    return None


def parse_optional_float(value: Any) -> Optional[float]:
    if value is None:
        return None
    if isinstance(value, (int, float)):
        if value != value:  # NaN
            return None
        return float(value)
    text = str(value).strip().replace(",", "")
    if not text or text.lower() in {"na", "n/a", "null", "none", "nan", "-"}:
        return None
    try:
        return float(text)
    except ValueError:
        return None


@dataclass
class CanonicalMarketObservation:
    observation_date: Optional[str]
    state: str
    district: str
    raw_district: str
    market: str
    commodity: str
    variety: str
    grade: str
    min_price: Optional[float]
    max_price: Optional[float]
    modal_price: Optional[float]
    arrival_quantity: Optional[float]
    original_price_unit: str
    normalized_price_unit: Optional[str]
    original_arrival_unit: Optional[str]
    normalized_arrival_unit: Optional[str]
    observation_type: str  # observed | estimate | forecast
    source_provider: str
    source_file: str
    source_row: int
    raw_record_hash: str
    quality_flags: List[str] = field(default_factory=list)
    is_quarantined: bool = False

    def to_dict(self) -> Dict[str, Any]:
        d = asdict(self)
        d["quality_flags"] = ",".join(self.quality_flags) if self.quality_flags else "CLEAN"
        return d


@dataclass
class CanonicalWeatherObservation:
    observation_date: Optional[str]
    state: str
    district: str
    raw_district: str
    latitude: Optional[float]
    longitude: Optional[float]
    temp_max_c: Optional[float]
    temp_min_c: Optional[float]
    precipitation_mm: Optional[float]
    rainfall_mm: Optional[float]
    humidity_pct: Optional[float]
    solar_radiation_mj_m2: Optional[float]
    et0_fao_mm: Optional[float]
    observation_type: str  # observed | reanalysis | forecast
    source_provider: str
    source_file: str
    source_row: int
    raw_record_hash: str
    quality_flags: List[str] = field(default_factory=list)

    def to_dict(self) -> Dict[str, Any]:
        d = asdict(self)
        d["quality_flags"] = ",".join(self.quality_flags) if self.quality_flags else "CLEAN"
        return d


@dataclass
class CanonicalProductionRecord:
    crop_year: Optional[int]
    season: str
    state: str
    district: str
    raw_district: str
    commodity: str
    area_ha: Optional[float]
    production_tonnes: Optional[float]
    reported_yield: Optional[float]
    computed_yield_t_per_ha: Optional[float]
    original_area_unit: str
    original_production_unit: str
    source_provider: str
    source_file: str
    source_row: int
    raw_record_hash: str
    quality_flags: List[str] = field(default_factory=list)

    def to_dict(self) -> Dict[str, Any]:
        d = asdict(self)
        d["quality_flags"] = ",".join(self.quality_flags) if self.quality_flags else "CLEAN"
        return d


@dataclass
class CanonicalSoilObservation:
    sample_date: Optional[str]
    state: str
    district: str
    raw_district: str
    latitude: Optional[float]
    longitude: Optional[float]
    ph: Optional[float]
    organic_carbon_pct: Optional[float]
    nitrogen_kg_ha: Optional[float]
    phosphorus_kg_ha: Optional[float]
    potassium_kg_ha: Optional[float]
    clay_pct: Optional[float]
    sand_pct: Optional[float]
    silt_pct: Optional[float]
    observation_type: str  # measured | gridded_estimate
    source_provider: str
    source_file: str
    source_row: int
    raw_record_hash: str
    quality_flags: List[str] = field(default_factory=list)

    def to_dict(self) -> Dict[str, Any]:
        d = asdict(self)
        d["quality_flags"] = ",".join(self.quality_flags) if self.quality_flags else "CLEAN"
        return d


def normalize_market_record(
    raw: Dict[str, Any],
    *,
    source_provider: str,
    source_file: str,
    source_row: int,
    observation_type: str = "observed",
) -> CanonicalMarketObservation:
    """Normalize a single AGMARKNET / APMC dict without destructive coercions."""
    flags: List[str] = []

    date_val = (
        raw.get("arrival_date")
        or raw.get("Arrival_Date")
        or raw.get("Price Date")
        or raw.get("observation_date")
        or raw.get("date")
    )
    obs_date = parse_flexible_date(date_val)
    if obs_date is None:
        flags.append("INVALID_OR_MISSING_DATE")

    state = str(raw.get("state") or raw.get("State") or "").strip()
    raw_dist, norm_dist = normalize_district_name(
        raw.get("district") or raw.get("District") or raw.get("District Name")
    )
    market = str(raw.get("market") or raw.get("Market") or raw.get("Market Name") or "").strip()
    commodity = str(raw.get("commodity") or raw.get("Commodity") or "").strip()
    variety = str(raw.get("variety") or raw.get("Variety") or "Unknown").strip() or "Unknown"
    grade = str(raw.get("grade") or raw.get("Grade") or "Unknown").strip() or "Unknown"

    min_p = parse_optional_float(
        raw.get("min_price") if "min_price" in raw else raw.get("Min_Price", raw.get("Min Price (Rs./Quintal)"))
    )
    max_p = parse_optional_float(
        raw.get("max_price") if "max_price" in raw else raw.get("Max_Price", raw.get("Max Price (Rs./Quintal)"))
    )
    modal_p = parse_optional_float(
        raw.get("modal_price") if "modal_price" in raw else raw.get("Modal_Price", raw.get("Modal Price (Rs./Quintal)"))
    )
    arr_qty = parse_optional_float(
        raw.get("arrival_quantity") or raw.get("arrivals_in_qtl") or raw.get("Arrivals")
    )

    for label, p_val in (("MIN", min_p), ("MAX", max_p), ("MODAL", modal_p)):
        if p_val is not None and p_val < 0:
            flags.append(f"NEGATIVE_{label}_PRICE")
        elif p_val == 0:
            flags.append(f"ZERO_{label}_PRICE")

    if modal_p is None:
        flags.append("MISSING_MODAL_PRICE")
    if (
        min_p is not None
        and modal_p is not None
        and max_p is not None
        and (min_p > modal_p or modal_p > max_p or min_p > max_p)
    ):
        flags.append("PRICE_BOUNDS_VIOLATION")

    raw_price_unit = str(raw.get("price_unit") or raw.get("unit") or "INR/Quintal").strip()
    norm_price_unit = VERIFIED_PRICE_UNITS.get(raw_price_unit.lower())
    if norm_price_unit is None:
        flags.append("UNKNOWN_PRICE_UNIT")

    raw_arr_unit = (
        str(raw.get("arrival_unit")).strip() if raw.get("arrival_unit") is not None else None
    )
    norm_arr_unit: Optional[str] = None
    if arr_qty is not None:
        if raw_arr_unit:
            factor = VERIFIED_QUANTITY_TO_TONNES.get(raw_arr_unit.lower())
            if factor is not None:
                arr_qty = round(arr_qty * factor, 6)
                norm_arr_unit = "Tonnes"
            else:
                flags.append("UNKNOWN_ARRIVAL_UNIT")
        else:
            flags.append("UNSPECIFIED_ARRIVAL_UNIT")

    is_quarantined = any(
        f.startswith("NEGATIVE_")
        or f in {"PRICE_BOUNDS_VIOLATION", "INVALID_OR_MISSING_DATE", "MISSING_MODAL_PRICE"}
        for f in flags
    )

    return CanonicalMarketObservation(
        observation_date=obs_date,
        state=state,
        district=norm_dist,
        raw_district=raw_dist,
        market=market,
        commodity=commodity,
        variety=variety,
        grade=grade,
        min_price=min_p,
        max_price=max_p,
        modal_price=modal_p,
        arrival_quantity=arr_qty,
        original_price_unit=raw_price_unit,
        normalized_price_unit=norm_price_unit,
        original_arrival_unit=raw_arr_unit,
        normalized_arrival_unit=norm_arr_unit,
        observation_type=observation_type,
        source_provider=source_provider,
        source_file=source_file,
        source_row=source_row,
        raw_record_hash=compute_record_hash(raw),
        quality_flags=flags,
        is_quarantined=is_quarantined,
    )


def normalize_imd_rainfall_csv(
    csv_path: Path,
    *,
    state_filter: Optional[str] = "KARNATAKA",
    source_provider: str = "IMD_Community_Mirror",
) -> Tuple[List[CanonicalWeatherObservation], int]:
    """Parse IMD CSV safely, handling UTF-8 BOM and corrupt leading blank lines."""
    raw_lines = csv_path.read_text(encoding="utf-8-sig", errors="replace").splitlines()
    # Skip leading blank lines before header (observed in imd_state_district_rainfall_historical.csv)
    header_idx = next((i for i, line in enumerate(raw_lines) if line.strip()), None)
    if header_idx is None:
        return [], 0

    reader = csv.DictReader(raw_lines[header_idx:])
    results: List[CanonicalWeatherObservation] = []
    skipped_other_states = 0

    for row_num, row in enumerate(reader, start=header_idx + 2):
        state = str(row.get("State") or "").strip()
        if state_filter and state.upper() != state_filter.upper():
            skipped_other_states += 1
            continue
        raw_dist, norm_dist = normalize_district_name(row.get("District"))
        obs_date = parse_flexible_date(row.get("Date"))
        rain = parse_optional_float(row.get("Avg_rainfall"))
        flags: List[str] = []
        if obs_date is None:
            flags.append("INVALID_DATE")
        if rain is not None and rain < 0:
            flags.append("NEGATIVE_RAINFALL")

        results.append(
            CanonicalWeatherObservation(
                observation_date=obs_date,
                state=state or "Karnataka",
                district=norm_dist,
                raw_district=raw_dist,
                latitude=None,
                longitude=None,
                temp_max_c=None,
                temp_min_c=None,
                precipitation_mm=rain,
                rainfall_mm=rain,
                humidity_pct=None,
                solar_radiation_mj_m2=None,
                et0_fao_mm=None,
                observation_type="observed",
                source_provider=source_provider,
                source_file=csv_path.name,
                source_row=row_num,
                raw_record_hash=compute_record_hash(dict(row)),
                quality_flags=flags,
            )
        )

    return results, skipped_other_states


def normalize_openmeteo_weather_json(
    json_path: Path, *, district: str, state: str = "Karnataka"
) -> List[CanonicalWeatherObservation]:
    """Normalize an Open-Meteo archive JSON file into canonical weather observations."""
    payload = json.loads(json_path.read_text(encoding="utf-8"))
    daily = payload.get("daily", {})
    dates = daily.get("time", []) or []
    lat = parse_optional_float(payload.get("latitude"))
    lon = parse_optional_float(payload.get("longitude"))
    t_max_list = daily.get("temperature_2m_max", []) or []
    t_min_list = daily.get("temperature_2m_min", []) or []
    precip_list = daily.get("precipitation_sum", []) or []
    rain_list = daily.get("rain_sum", []) or []
    solar_list = daily.get("shortwave_radiation_sum", []) or []
    et0_list = daily.get("et0_fao_evapotranspiration", []) or []

    raw_dist, norm_dist = normalize_district_name(district)
    observations: List[CanonicalWeatherObservation] = []
    for idx, d_str in enumerate(dates):
        raw_row = {
            "time": d_str,
            "temperature_2m_max": t_max_list[idx] if idx < len(t_max_list) else None,
            "temperature_2m_min": t_min_list[idx] if idx < len(t_min_list) else None,
            "precipitation_sum": precip_list[idx] if idx < len(precip_list) else None,
            "rain_sum": rain_list[idx] if idx < len(rain_list) else None,
            "shortwave_radiation_sum": solar_list[idx] if idx < len(solar_list) else None,
            "et0_fao_evapotranspiration": et0_list[idx] if idx < len(et0_list) else None,
        }
        t_max = parse_optional_float(raw_row["temperature_2m_max"])
        t_min = parse_optional_float(raw_row["temperature_2m_min"])
        flags: List[str] = []
        if t_max is not None and t_min is not None and t_min > t_max:
            flags.append("TEMP_MIN_GT_MAX")

        observations.append(
            CanonicalWeatherObservation(
                observation_date=parse_flexible_date(d_str),
                state=state,
                district=norm_dist,
                raw_district=raw_dist,
                latitude=lat,
                longitude=lon,
                temp_max_c=t_max,
                temp_min_c=t_min,
                precipitation_mm=parse_optional_float(raw_row["precipitation_sum"]),
                rainfall_mm=parse_optional_float(raw_row["rain_sum"]),
                humidity_pct=None,
                solar_radiation_mj_m2=parse_optional_float(raw_row["shortwave_radiation_sum"]),
                et0_fao_mm=parse_optional_float(raw_row["et0_fao_evapotranspiration"]),
                observation_type="reanalysis",
                source_provider="Open-Meteo ERA5 Reanalysis",
                source_file=json_path.name,
                source_row=idx + 1,
                raw_record_hash=compute_record_hash(raw_row),
                quality_flags=flags,
            )
        )
    return observations


def stream_csv_to_parquet_duckdb(
    csv_path: Path,
    parquet_path: Path,
    *,
    where_sql: Optional[str] = None,
    memory_limit: str = "1GB",
) -> Dict[str, Any]:
    """Stream large CSV into Parquet using DuckDB without full Pandas RAM materialization."""
    parquet_path.parent.mkdir(parents=True, exist_ok=True)
    src_posix = csv_path.resolve().as_posix().replace("'", "''")
    dst_posix = parquet_path.resolve().as_posix().replace("'", "''")
    conn = duckdb.connect()
    try:
        conn.execute(f"PRAGMA memory_limit='{memory_limit}'")
        conn.execute("PRAGMA threads=1")
        filter_clause = f"WHERE {where_sql}" if where_sql else ""
        conn.execute(
            f"""
            COPY (
                SELECT *, '{csv_path.name}' AS source_file
                FROM read_csv_auto('{src_posix}', header=true)
                {filter_clause}
            ) TO '{dst_posix}' (FORMAT PARQUET, COMPRESSION ZSTD)
            """
        )
        row_count = conn.execute(
            f"SELECT COUNT(*) FROM read_parquet('{dst_posix}')"
        ).fetchone()[0]
    finally:
        conn.close()
    return {
        "source_csv": str(csv_path),
        "parquet_path": str(parquet_path),
        "row_count": int(row_count),
    }


def write_canonical_parquet_polars(
    records: Iterable[Dict[str, Any]], parquet_path: Path
) -> int:
    """Write canonical dictionary records to ZSTD Parquet via Polars."""
    rows = list(records)
    parquet_path.parent.mkdir(parents=True, exist_ok=True)
    if not rows:
        pl.DataFrame().write_parquet(parquet_path)
        return 0
    df = pl.DataFrame(rows)
    df.write_parquet(parquet_path, compression="zstd")
    return len(rows)
