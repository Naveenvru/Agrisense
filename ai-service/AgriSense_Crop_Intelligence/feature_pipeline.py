"""Phase 5 & 6 Unified Agricultural Feature Engineering Pipeline.

Produces strictly isolated, leak-free processed datasets under
ai-service/AgriSense_Crop_Intelligence/datasets/processed/
and exports feature_schema.json + preprocessing/preprocessing_config.json.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict, List

import numpy as np
import pandas as pd

BASE_DIR = Path("ai-service/AgriSense_Crop_Intelligence")
DRIVE_DIR = BASE_DIR / "datasets" / "raw" / "drive"
EXT_DIR = BASE_DIR / "datasets" / "external"
WEATHER_DIR = BASE_DIR / "datasets" / "weather"
PROC_DIR = BASE_DIR / "datasets" / "processed"
PREP_DIR = BASE_DIR / "preprocessing"
PROC_DIR.mkdir(parents=True, exist_ok=True)
PREP_DIR.mkdir(parents=True, exist_ok=True)
(PREP_DIR / "encoders").mkdir(parents=True, exist_ok=True)
(PREP_DIR / "scalers").mkdir(parents=True, exist_ok=True)


SOIL_FEATURES_INDIA = [
    "soil_ph_h2o_0_30cm",
    "soil_total_n_g_kg_0_30cm",
    "soil_soc_g_kg_0_30cm",
    "soil_cec_cmol_kg_0_30cm",
    "soil_clay_pct_0_30cm",
    "soil_sand_pct_0_30cm",
    "soil_silt_pct_0_30cm",
    "soil_bulk_density_kg_dm3_0_30cm",
    "soil_coarse_frag_pct_0_30cm",
]

CLIMATE_FEATURES_INDIA = [
    "temp_mean_c",
    "temp_max_c",
    "temp_min_c",
    "humidity_pct",
    "rainfall_mm",
    "rain_days_proxy_mm_per_day",
    "solar_mj_m2_day",
    "wind_m_s",
    "annual_rainfall_mm",
    "annual_temp_mean_c",
    "annual_humidity_pct",
]

PRE_SOWING_WEATHER_FEATURES = [
    "pre_sowing_temp_mean_c",
    "pre_sowing_humidity_pct",
    "pre_sowing_rain_mm",
    "pre_sowing_et0_mm",
    "pre_sowing_water_balance_mm",
    "pre_sowing_soil_moisture_m3_m3",
    "pre_sowing_soil_temp_c",
    "historical_season_rain_mean_mm",
    "historical_season_rain_cv_pct",
    "historical_season_et0_mean_mm_day",
]

AGRONOMIC_CROP_METADATA = {
    "rice": {"season": "Kharif", "duration_days": 125, "water_need_mm": 1200, "water_class": "High"},
    "maize": {"season": "Kharif", "duration_days": 105, "water_need_mm": 550, "water_class": "Medium"},
    "ragi": {"season": "Kharif", "duration_days": 110, "water_need_mm": 400, "water_class": "Low"},
    "jowar": {"season": "Rabi", "duration_days": 115, "water_need_mm": 450, "water_class": "Low"},
    "bajra": {"season": "Kharif", "duration_days": 90, "water_need_mm": 350, "water_class": "Low"},
    "wheat": {"season": "Rabi", "duration_days": 120, "water_need_mm": 480, "water_class": "Medium"},
    "gram": {"season": "Rabi", "duration_days": 100, "water_need_mm": 320, "water_class": "Low"},
    "arhar/tur": {"season": "Kharif", "duration_days": 160, "water_need_mm": 600, "water_class": "Medium"},
    "moong(green gram)": {"season": "Kharif", "duration_days": 70, "water_need_mm": 320, "water_class": "Low"},
    "urad": {"season": "Kharif", "duration_days": 80, "water_need_mm": 350, "water_class": "Low"},
    "groundnut": {"season": "Kharif", "duration_days": 110, "water_need_mm": 520, "water_class": "Medium"},
    "soyabean": {"season": "Kharif", "duration_days": 100, "water_need_mm": 500, "water_class": "Medium"},
    "sunflower": {"season": "Rabi", "duration_days": 95, "water_need_mm": 450, "water_class": "Medium"},
    "cotton(lint)": {"season": "Kharif", "duration_days": 165, "water_need_mm": 750, "water_class": "Medium"},
    "sugarcane": {"season": "Whole Year", "duration_days": 330, "water_need_mm": 1800, "water_class": "High"},
    "onion": {"season": "Rabi", "duration_days": 120, "water_need_mm": 600, "water_class": "Medium"},
    "potato": {"season": "Rabi", "duration_days": 100, "water_need_mm": 550, "water_class": "Medium"},
    "rapeseed &mustard": {"season": "Rabi", "duration_days": 110, "water_need_mm": 380, "water_class": "Low"},
    "sesamum": {"season": "Kharif", "duration_days": 85, "water_need_mm": 350, "water_class": "Low"},
}


def engineer_india_features() -> Dict[str, Any]:
    india_df = pd.read_csv(
        EXT_DIR / "india_district_crop_dataset/data/final/india_district_crop_dataset_1997_2015.csv",
        low_memory=False,
    )
    india_df["season"] = india_df["season"].astype(str).str.strip()
    india_df["crop_year"] = india_df["crop_year"].astype(int)

    # Engineer physical soil & climate interaction features without leakage
    india_df["temp_range_c"] = india_df["temp_max_c"] - india_df["temp_min_c"]
    india_df["aridity_index"] = india_df["rainfall_mm"] / np.maximum(india_df["temp_mean_c"] + 10.0, 1.0)
    india_df["rainfall_season_share"] = india_df["rainfall_mm"] / np.maximum(india_df["annual_rainfall_mm"], 1.0)
    india_df["clay_sand_ratio"] = india_df["soil_clay_pct_0_30cm"] / np.maximum(india_df["soil_sand_pct_0_30cm"], 1.0)

    # Merge Open-Meteo ERA5 pre-sowing normals where acquired (district first, else state median fallback)
    normals_path = WEATHER_DIR / "pre_sowing_climate_normals.parquet"
    weather_joined_mode = "nasa_power_only"
    if normals_path.exists():
        wn = pd.read_parquet(normals_path)
        wn_dist = wn.drop(columns=["state", "district", "latitude", "longitude", "years_observed"], errors="ignore")
        merged = india_df.merge(wn_dist, on=["district_key", "season"], how="left")
        # Fill uncovered districts using state-season historical median climate normals, keeping flag explicit
        state_wn = (
            wn.groupby(["state", "season"], as_index=False)[PRE_SOWING_WEATHER_FEATURES]
            .median(numeric_only=True)
        )
        merged["weather_alignment_level"] = np.where(
            merged["pre_sowing_temp_mean_c"].notna(), "district_era5_openmeteo", "state_or_nasapower_fallback"
        )
        merged = merged.merge(state_wn, on=["state", "season"], how="left", suffixes=("", "_state_med"))
        for col in PRE_SOWING_WEATHER_FEATURES:
            s_col = f"{col}_state_med"
            if s_col in merged.columns:
                merged[col] = merged[col].fillna(merged[s_col])
                merged.drop(columns=[s_col], inplace=True)
        weather_joined_mode = "district_and_state_era5_openmeteo_plus_nasapower"
    else:
        merged = india_df
        merged["weather_alignment_level"] = "nasa_power_seasonal"

    # Keep dominant crops with >= 100 historical records (prevents ultra-rare singleton instability)
    vc = merged["dominant_crop"].value_counts()
    valid_crops = sorted(vc[vc >= 100].index.tolist())
    rec_df = merged[merged["dominant_crop"].isin(valid_crops)].copy()
    rec_df.to_parquet(PROC_DIR / "india_crop_recommendation_features.parquet", index=False)

    # Build authentic Model B-India Yield dataset from crop_long_1997_2015.csv
    long_df = pd.read_csv(
        EXT_DIR / "india_district_crop_dataset/data/processed/crop_long_1997_2015.csv",
        low_memory=False,
    )
    long_df["Crop_clean"] = long_df["Crop"].astype(str).str.strip()
    long_df["Season_clean"] = long_df["Season"].astype(str).str.strip()
    # Exclude Coconut (reported in nuts/ha) and clean unit-corrupted extreme outliers per crop (99th percentile + physical guard)
    long_df = long_df[
        (long_df["Crop_clean"].str.lower() != "coconut")
        & (long_df["yield_t_per_ha"].notna())
        & (long_df["yield_t_per_ha"] > 0.01)
    ].copy()
    q99 = long_df.groupby("Crop_clean")["yield_t_per_ha"].transform(lambda s: s.quantile(0.99))
    long_df = long_df[long_df["yield_t_per_ha"] <= np.minimum(q99, 200.0)].copy()

    # Keep top 25 crops by observation count for robust yield modeling
    top_yield_crops = long_df["Crop_clean"].value_counts().head(25).index.tolist()
    long_df = long_df[long_df["Crop_clean"].isin(top_yield_crops)].copy()

    env_lookup = merged[
        ["district_key", "crop_year", "season", "state", "district", "elevation_m",
         *SOIL_FEATURES_INDIA, *CLIMATE_FEATURES_INDIA, "temp_range_c", "aridity_index", "rainfall_season_share", "clay_sand_ratio"]
    ].drop_duplicates(subset=["district_key", "crop_year", "season"])

    yield_india_df = long_df.merge(
        env_lookup,
        left_on=["district_key", "Crop_Year", "Season_clean"],
        right_on=["district_key", "crop_year", "season"],
        how="inner",
    )
    yield_india_df.to_parquet(PROC_DIR / "india_crop_yield_features.parquet", index=False)

    # Save District-Season-Crop Historical Observed Lookup Table for Phase 8 Ranking Engine (pure historical facts)
    hist_stats = (
        yield_india_df.groupby(["district", "state", "Season_clean", "Crop_clean"], as_index=False)
        .agg(
            observed_years=("Crop_Year", "nunique"),
            observed_records=("yield_t_per_ha", "count"),
            historical_median_yield_t_ha=("yield_t_per_ha", "median"),
            historical_mean_yield_t_ha=("yield_t_per_ha", "mean"),
            historical_area_share_mean=("area_share", "mean"),
        )
    )
    hist_stats.to_parquet(PROC_DIR / "district_crop_historical_facts.parquet", index=False)

    # Clean Drive datasets into processed folder independently (NEVER merged!)
    fert_df = pd.read_csv(DRIVE_DIR / "dataset2_crop_yield.csv")
    fert_df.rename(columns={"Temparature": "Temperature_C", "Phosphorous": "Phosphorus"}, inplace=True)
    fert_df.to_parquet(PROC_DIR / "fertilizer_clean.parquet", index=False)

    irrig_df = pd.read_csv(DRIVE_DIR / "dataset1_agriculture_yield.csv")
    irrig_df.to_parquet(PROC_DIR / "irrigation_clean.parquet", index=False)

    # Clean 1M synthetic crop yield (remove physically impossible negative yields) -> sample stratified 120k for fast reproducible training + keep full metadata
    glob_yield = pd.read_csv(DRIVE_DIR / "dataset3_fertilizer_prediction.csv")
    glob_yield_valid = glob_yield[glob_yield["Yield_tons_per_hectare"] > 0].copy()
    glob_sample = glob_yield_valid.groupby("Crop", group_keys=False).apply(
        lambda g: g.sample(n=min(len(g), 20000), random_state=42)
    ).reset_index(drop=True)
    glob_sample.to_parquet(PROC_DIR / "global_synthetic_yield_sample.parquet", index=False)

    kaggle_df = pd.read_csv(EXT_DIR / "Crop_recommendation.csv")
    kaggle_df.to_parquet(PROC_DIR / "kaggle_crop_recommendation_clean.parquet", index=False)

    feature_schema = {
        "model_a_india": {
            "source": "india_district_crop_dataset_1997_2015 + open_meteo_era5_normals",
            "weather_join_mode": weather_joined_mode,
            "soil_measurement_type": "ISRIC SoilGrids 2.0 modelled 1km district zonal mean (0-30cm)",
            "numeric_features": SOIL_FEATURES_INDIA + CLIMATE_FEATURES_INDIA + ["elevation_m", "temp_range_c", "aridity_index", "rainfall_season_share", "clay_sand_ratio"],
            "categorical_features": ["season"],
            "pre_sowing_optional_features": PRE_SOWING_WEATHER_FEATURES if normals_path.exists() else [],
            "target": "dominant_crop",
            "num_classes": len(valid_crops),
            "classes": valid_crops,
        },
        "model_a_kaggle_npk": {
            "source": "Crop_recommendation.csv (auxiliary balanced NPK benchmark)",
            "soil_measurement_type": "Dataset synthetic/lab N-P-K index",
            "features": ["N", "P", "K", "temperature", "humidity", "ph", "rainfall"],
            "target": "label",
            "classes": sorted(kaggle_df["label"].unique().tolist()),
        },
        "model_b_india_yield": {
            "source": "crop_long_1997_2015.csv (data.gov.in DES) + SoilGrids + NASA POWER",
            "target": "yield_t_per_ha",
            "unit": "tonnes_per_hectare",
            "crops": sorted(top_yield_crops),
            "numeric_features": SOIL_FEATURES_INDIA + CLIMATE_FEATURES_INDIA + ["elevation_m", "temp_range_c", "aridity_index", "rainfall_season_share"],
            "categorical_features": ["Crop_clean", "Season_clean"],
        },
        "model_c_fertilizer": {
            "source": "Google Drive File 2 (1mX_TwvfYlz_R-IK9MBmrLOOmBNMEYWKV)",
            "target": "Fertilizer Name",
            "features": ["Temperature_C", "Humidity", "Moisture", "Soil Type", "Crop Type", "Nitrogen", "Potassium", "Phosphorus"],
        },
        "model_d_irrigation": {
            "source": "Google Drive File 1 (1qIqGEduuzm--sSh3BZ8dmb4vbqgA6byf)",
            "target": "Irrigation_Need",
            "features": ["Soil_Type", "Soil_pH", "Soil_Moisture", "Organic_Carbon", "Electrical_Conductivity", "Temperature_C", "Humidity", "Rainfall_mm", "Sunlight_Hours", "Wind_Speed_kmh", "Crop_Type", "Crop_Growth_Stage", "Season", "Irrigation_Type", "Water_Source", "Mulching_Used", "Previous_Irrigation_mm"],
        },
    }
    (PREP_DIR / "feature_schema.json").write_text(json.dumps(feature_schema, indent=2), encoding="utf-8")
    prep_cfg = {
        "random_seed": 42,
        "temporal_cutoff_year": 2011,
        "group_cv_key": "district_key",
        "excluded_drive_file": "dataset4_irrigation_prediction.csv (1SdDhK_WSMzlCXihaWeF5SuNdanT2mnwv) - no crop/geography/date",
        "anti_leakage_dropped_cols": ["dominant_share", "dominant_yield", "top3_crops", "crops_share_ge_10pct", "n_crops", "total_area_ha"],
        "crop_metadata": AGRONOMIC_CROP_METADATA,
    }
    (PREP_DIR / "preprocessing_config.json").write_text(json.dumps(prep_cfg, indent=2), encoding="utf-8")
    summary = {
        "model_a_india_rows": int(len(rec_df)),
        "model_a_kaggle_rows": int(len(kaggle_df)),
        "model_b_india_yield_rows": int(len(yield_india_df)),
        "model_b_global_valid_sample_rows": int(len(glob_sample)),
        "model_c_fertilizer_rows": int(len(fert_df)),
        "model_d_irrigation_rows": int(len(irrig_df)),
        "historical_facts_rows": int(len(hist_stats)),
        "weather_join_mode": weather_joined_mode,
    }
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    engineer_india_features()
