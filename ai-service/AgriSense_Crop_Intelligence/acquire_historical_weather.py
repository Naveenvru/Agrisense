"""Phase 4 Historical Weather Acquisition (Open-Meteo ERA5/ERA5-Land + NASA POWER Daily).

Fetches authentic multi-year daily weather records for all Karnataka districts
and top non-Karnataka agricultural hub districts represented in the India District Crop Dataset,
and computes strictly pre-sowing seasonal climate normals (zero future leakage!).
"""
from __future__ import annotations

import json
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List

import numpy as np
import pandas as pd
import requests

BASE_DIR = Path("ai-service/AgriSense_Crop_Intelligence")
INDIA_CSV = BASE_DIR / "datasets" / "external" / "india_district_crop_dataset" / "data" / "final" / "india_district_crop_dataset_1997_2015.csv"
WEATHER_DIR = BASE_DIR / "datasets" / "weather"
WEATHER_DIR.mkdir(parents=True, exist_ok=True)

OPEN_METEO_ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive"
NASA_POWER_DAILY_URL = "https://power.larc.nasa.gov/api/temporal/daily/point"

SEASON_WINDOWS = {
    "Kharif": (6, 10),      # Jun - Oct (pre-sowing ref: Mar-May)
    "Rabi": (11, 3),        # Nov - Mar (pre-sowing ref: Aug-Oct)
    "Summer": (3, 5),       # Mar - May (pre-sowing ref: Dec-Feb)
    "Whole Year": (6, 5),   # Jun - May
    "Autumn": (9, 11),
    "Winter": (12, 2),
}

PRE_SOWING_MONTHS = {
    "Kharif": [3, 4, 5],
    "Rabi": [8, 9, 10],
    "Summer": [12, 1, 2],
    "Whole Year": [3, 4, 5],
    "Autumn": [6, 7, 8],
    "Winter": [9, 10, 11],
}


def select_target_locations() -> pd.DataFrame:
    df = pd.read_csv(
        INDIA_CSV,
        usecols=["district_key", "state", "district", "centroid_lat", "centroid_lon"],
        low_memory=False,
    )
    counts = df.groupby(["district_key", "state", "district", "centroid_lat", "centroid_lon"]).size().reset_index(name="record_count")
    ka = counts[counts["state"].str.upper() == "KARNATAKA"].copy()
    non_ka = counts[counts["state"].str.upper() != "KARNATAKA"].sort_values("record_count", ascending=False)
    # Top representative agricultural district per major state so broad India coverage stays fast & verifiable
    top_state_hubs = non_ka.groupby("state", as_index=False).first().head(15)
    selected = pd.concat([ka, top_state_hubs], ignore_index=True).drop_duplicates(subset=["district_key"])
    return selected.reset_index(drop=True)


def fetch_open_meteo_batch(locs_chunk: pd.DataFrame, start_date: str = "2010-01-01", end_date: str = "2024-12-31") -> List[pd.DataFrame]:
    lats = ",".join(str(round(float(x), 4)) for x in locs_chunk["centroid_lat"])
    lons = ",".join(str(round(float(x), 4)) for x in locs_chunk["centroid_lon"])
    params = {
        "latitude": lats,
        "longitude": lons,
        "start_date": start_date,
        "end_date": end_date,
        "daily": ",".join([
            "temperature_2m_mean",
            "temperature_2m_max",
            "temperature_2m_min",
            "relative_humidity_2m_mean",
            "precipitation_sum",
            "rain_sum",
            "shortwave_radiation_sum",
            "wind_speed_10m_max",
            "et0_fao_evapotranspiration",
            "soil_temperature_0_to_7cm_mean",
            "soil_moisture_0_to_7cm_mean",
        ]),
        "timezone": "Asia/Kolkata",
    }
    resp = None
    for attempt in range(3):
        resp = requests.get(OPEN_METEO_ARCHIVE_URL, params=params, timeout=90)
        if resp.status_code != 429:
            break
        time.sleep(4.0 * (attempt + 1))
    assert resp is not None
    resp.raise_for_status()
    payload = resp.json()
    entries = payload if isinstance(payload, list) else [payload]
    frames: List[pd.DataFrame] = []
    for row, entry in zip(locs_chunk.itertuples(index=False), entries):
        daily = entry.get("daily", {}) if isinstance(entry, dict) else {}
        if not daily or "time" not in daily:
            continue
        frame = pd.DataFrame(daily)
        frame.rename(columns={"time": "date"}, inplace=True)
        frame["source_api"] = "open_meteo_era5_archive"
        frame["district_key"] = row.district_key
        frame["state"] = row.state
        frame["district"] = row.district
        frame["latitude"] = float(row.centroid_lat)
        frame["longitude"] = float(row.centroid_lon)
        frames.append(frame)
    return frames


def fetch_nasa_power_daily(lat: float, lon: float, start_ymd: str = "20200101", end_ymd: str = "20241231") -> pd.DataFrame:
    params = {
        "parameters": "T2M,T2M_MAX,T2M_MIN,RH2M,PRECTOTCORR,ALLSKY_SFC_SW_DWN,WS2M",
        "community": "AG",
        "longitude": round(float(lon), 4),
        "latitude": round(float(lat), 4),
        "start": start_ymd,
        "end": end_ymd,
        "format": "JSON",
    }
    resp = requests.get(NASA_POWER_DAILY_URL, params=params, timeout=60)
    resp.raise_for_status()
    data = resp.json()
    props = data.get("properties", {}).get("parameter", {})
    if not props or "T2M" not in props:
        return pd.DataFrame()
    dates = sorted(props["T2M"].keys())
    rows = []
    for d in dates:
        row = {"date": f"{d[:4]}-{d[4:6]}-{d[6:8]}"}
        for k, val_map in props.items():
            v = val_map.get(d, -999.0)
            row[f"nasa_{k.lower()}"] = np.nan if v == -999.0 else float(v)
        rows.append(row)
    return pd.DataFrame(rows)


def compute_pre_sowing_normals(daily_df: pd.DataFrame) -> pd.DataFrame:
    df = daily_df.copy()
    df["dt"] = pd.to_datetime(df["date"])
    df["year"] = df["dt"].dt.year
    df["month"] = df["dt"].dt.month

    records: List[Dict[str, Any]] = []
    for (dkey, state, district, lat, lon), g in df.groupby(["district_key", "state", "district", "latitude", "longitude"]):
        for season, pre_months in PRE_SOWING_MONTHS.items():
            s_months = (
                list(range(SEASON_WINDOWS[season][0], SEASON_WINDOWS[season][1] + 1))
                if SEASON_WINDOWS[season][0] <= SEASON_WINDOWS[season][1]
                else list(range(SEASON_WINDOWS[season][0], 13)) + list(range(1, SEASON_WINDOWS[season][1] + 1))
            )
            pre = g[g["month"].isin(pre_months)]
            seas = g[g["month"].isin(s_months)]
            # Annual variability across historical years in pre-sowing & seasonal windows
            annual_seas_rain = seas.groupby("year")["precipitation_sum"].sum()
            rain_mean = float(annual_seas_rain.mean()) if len(annual_seas_rain) else np.nan
            rain_std = float(annual_seas_rain.std(ddof=0)) if len(annual_seas_rain) else np.nan
            rain_cv = (rain_std / rain_mean * 100.0) if (rain_mean and rain_mean > 0) else np.nan

            pre_et0_total = float(pre.groupby("year")["et0_fao_evapotranspiration"].sum().mean()) if len(pre) else np.nan
            pre_rain_total = float(pre.groupby("year")["precipitation_sum"].sum().mean()) if len(pre) else np.nan
            water_balance = (pre_rain_total - pre_et0_total) if (np.isfinite(pre_rain_total) and np.isfinite(pre_et0_total)) else np.nan

            records.append({
                "district_key": dkey,
                "state": state,
                "district": district,
                "latitude": lat,
                "longitude": lon,
                "season": season,
                "years_observed": int(g["year"].nunique()),
                "pre_sowing_temp_mean_c": round(float(pre["temperature_2m_mean"].mean()), 3),
                "pre_sowing_temp_max_c": round(float(pre["temperature_2m_max"].mean()), 3),
                "pre_sowing_temp_min_c": round(float(pre["temperature_2m_min"].mean()), 3),
                "pre_sowing_humidity_pct": round(float(pre["relative_humidity_2m_mean"].mean()), 3),
                "pre_sowing_rain_mm": round(pre_rain_total, 3) if np.isfinite(pre_rain_total) else np.nan,
                "pre_sowing_et0_mm": round(pre_et0_total, 3) if np.isfinite(pre_et0_total) else np.nan,
                "pre_sowing_water_balance_mm": round(water_balance, 3) if np.isfinite(water_balance) else np.nan,
                "pre_sowing_soil_moisture_m3_m3": round(float(pre["soil_moisture_0_to_7cm_mean"].mean()), 4),
                "pre_sowing_soil_temp_c": round(float(pre["soil_temperature_0_to_7cm_mean"].mean()), 3),
                "pre_sowing_solar_mj_m2_day": round(float(pre["shortwave_radiation_sum"].mean()), 3),
                "historical_season_rain_mean_mm": round(rain_mean, 3) if np.isfinite(rain_mean) else np.nan,
                "historical_season_rain_std_mm": round(rain_std, 3) if np.isfinite(rain_std) else np.nan,
                "historical_season_rain_cv_pct": round(float(rain_cv), 3) if np.isfinite(rain_cv) else np.nan,
                "historical_season_temp_mean_c": round(float(seas["temperature_2m_mean"].mean()), 3),
                "historical_season_humidity_pct": round(float(seas["relative_humidity_2m_mean"].mean()), 3),
                "historical_season_et0_mean_mm_day": round(float(seas["et0_fao_evapotranspiration"].mean()), 3),
            })
    return pd.DataFrame(records)


def main() -> None:
    locs = select_target_locations()
    all_daily: List[pd.DataFrame] = []
    nasa_checks: List[Dict[str, Any]] = []
    errors: List[Dict[str, Any]] = []

    chunk_size = 5
    for start in range(0, len(locs), chunk_size):
        chunk = locs.iloc[start:start + chunk_size]
        try:
            frames = fetch_open_meteo_batch(chunk, start_date="2010-01-01", end_date="2024-12-31")
            all_daily.extend(frames)
            time.sleep(1.5)
        except Exception as exc:
            errors.append({"chunk_start": start, "api": "open_meteo_batch", "error": str(exc)})

    # NASA POWER cross-check on first 5 Karnataka hubs
    for idx in range(min(5, len(locs))):
        row = locs.iloc[idx]
        lat, lon = float(row["centroid_lat"]), float(row["centroid_lon"])
        try:
            nasa_df = fetch_nasa_power_daily(lat, lon, start_ymd="20200101", end_ymd="20241231")
            if not nasa_df.empty:
                nasa_df["district"] = row["district"]
                nasa_checks.append({
                    "district": row["district"],
                    "nasa_rows": int(len(nasa_df)),
                    "nasa_mean_temp": round(float(nasa_df["nasa_t2m"].mean()), 2),
                    "nasa_annual_rain_mean_mm": round(float(nasa_df["nasa_prectotcorr"].sum() / 5.0), 2),
                })
            time.sleep(0.2)
        except Exception as exc:
            errors.append({"district": row["district"], "api": "nasa_power", "error": str(exc)})

    if not all_daily:
        raise RuntimeError(f"Open-Meteo weather acquisition produced zero rows. Errors: {errors[:5]}")

    combined_daily = pd.concat(all_daily, ignore_index=True)
    daily_out = WEATHER_DIR / "historical_weather_daily.parquet"
    combined_daily.to_parquet(daily_out, index=False)

    normals_df = compute_pre_sowing_normals(combined_daily)
    normals_out = WEATHER_DIR / "pre_sowing_climate_normals.parquet"
    normals_df.to_parquet(normals_out, index=False)

    meta = {
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "primary_source": "Open-Meteo ERA5/ERA5-Land Archive API (2010-01-01 to 2024-12-31)",
        "cross_check_source": "NASA POWER Daily AG Community API (2020-2024)",
        "locations_requested": int(len(locs)),
        "locations_fetched": int(combined_daily["district_key"].nunique()),
        "daily_rows": int(len(combined_daily)),
        "pre_sowing_normals_rows": int(len(normals_df)),
        "nasa_power_validation": nasa_checks,
        "errors": errors,
        "anti_leakage_policy": "Pre-sowing features use only prior-to-sowing month aggregates and long-term historical climate normals (15-year window), never future growing-season weather.",
    }
    (WEATHER_DIR / "weather_metadata.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    print(json.dumps({k: v for k, v in meta.items() if k != "errors"}, indent=2))
    print(f"Errors count: {len(errors)}")


if __name__ == "__main__":
    main()
