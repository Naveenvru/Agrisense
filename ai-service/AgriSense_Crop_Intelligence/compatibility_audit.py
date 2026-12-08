"""Phase 2 & 3 Dataset Compatibility & Quality Audit Report Generator."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict

import numpy as np
import pandas as pd

BASE_DIR = Path("ai-service/AgriSense_Crop_Intelligence")
DRIVE_DIR = BASE_DIR / "datasets" / "raw" / "drive"
EXT_DIR = BASE_DIR / "datasets" / "external"
OUT_DIR = BASE_DIR / "reports" / "dataset_audit"
OUT_DIR.mkdir(parents=True, exist_ok=True)


def check_synthetic_signature(df: pd.DataFrame, col: str) -> Dict[str, Any]:
    if col not in df.columns:
        return {}
    vc = df[col].value_counts(normalize=True)
    if len(vc) < 2:
        return {"nunique": int(len(vc))}
    max_share = float(vc.iloc[0])
    min_share = float(vc.iloc[-1])
    return {
        "nunique": int(len(vc)),
        "top_share": round(max_share, 4),
        "bottom_share": round(min_share, 4),
        "near_uniform": bool((max_share - min_share) < 0.05 and len(vc) >= 3),
    }


def main() -> None:
    d1 = pd.read_csv(DRIVE_DIR / "dataset1_agriculture_yield.csv")
    d2 = pd.read_csv(DRIVE_DIR / "dataset2_crop_yield.csv")
    d3 = pd.read_csv(DRIVE_DIR / "dataset3_fertilizer_prediction.csv")
    d4 = pd.read_csv(DRIVE_DIR / "dataset4_irrigation_prediction.csv")

    india_df = pd.read_csv(
        EXT_DIR / "india_district_crop_dataset/data/final/india_district_crop_dataset_1997_2015.csv",
        low_memory=False,
    )
    india_long_df = pd.read_csv(
        EXT_DIR / "india_district_crop_dataset/data/processed/crop_long_1997_2015.csv",
        low_memory=False,
    )
    kaggle_df = pd.read_csv(EXT_DIR / "Crop_recommendation.csv")

    report: Dict[str, Any] = {
        "audit_summary": {
            "critical_finding": (
                "Google Drive file IDs 1..4 are shifted relative to their prompt names: "
                "dataset1 is actually Irrigation Prediction (10k rows), "
                "dataset2 is Fertilizer Prediction (100k rows), "
                "dataset3 is Synthetic Crop Yield (1M rows), and "
                "dataset4 is Crop-less Agricultural Yield (16k rows). "
                "Each file is routed according to its verified actual schema and target, never blindly merged."
            ),
        },
        "drive_datasets": {
            "drive_file_1": {
                "file_id": "1qIqGEduuzm--sSh3BZ8dmb4vbqgA6byf",
                "prompt_label": "DATASET 1 - AGRICULTURE YIELD",
                "actual_content": "Irrigation Need Classification Dataset",
                "rows": int(len(d1)),
                "cols": int(len(d1.columns)),
                "target": "Irrigation_Need (Low/Medium/High)",
                "target_distribution": d1["Irrigation_Need"].value_counts().to_dict(),
                "region_uniformity": check_synthetic_signature(d1, "Region"),
                "season_values": d1["Season"].value_counts().to_dict(),
                "crop_values": sorted(d1["Crop_Type"].unique().tolist()),
                "assigned_role": "Model D (Irrigation Prediction - simulated auxiliary predictor; lacks verified Indian district provenance)",
                "compatible_features": ["Soil_Type", "Soil_pH", "Soil_Moisture", "Organic_Carbon", "Temperature_C", "Humidity", "Rainfall_mm", "Season", "Crop_Type"],
            },
            "drive_file_2": {
                "file_id": "1mX_TwvfYlz_R-IK9MBmrLOOmBNMEYWKV",
                "prompt_label": "DATASET 2 - CROP YIELD",
                "actual_content": "Fertilizer Prediction Dataset (with 'Temparature' typo column)",
                "rows": int(len(d2)),
                "cols": int(len(d2.columns)),
                "target": "Fertilizer Name",
                "target_distribution": d2["Fertilizer Name"].value_counts().to_dict(),
                "class_uniformity": check_synthetic_signature(d2, "Fertilizer Name"),
                "npk_ranges": {
                    "Nitrogen": [int(d2["Nitrogen"].min()), int(d2["Nitrogen"].max())],
                    "Phosphorous": [int(d2["Phosphorous"].min()), int(d2["Phosphorous"].max())],
                    "Potassium": [int(d2["Potassium"].min()), int(d2["Potassium"].max())],
                },
                "assigned_role": "Model C (Fertilizer Category Classification - synthetic uniform distribution noted transparently)",
                "compatible_features": ["Temperature (from Temparature)", "Humidity", "Soil_Moisture", "Soil_Type", "Crop_Type", "Nitrogen", "Phosphorous", "Potassium"],
            },
            "drive_file_3": {
                "file_id": "1sNJde7l-VyObBRFle2sQD9zfZeVLtyjq",
                "prompt_label": "DATASET 3 - FERTILIZER PREDICTION",
                "actual_content": "Global Synthetic Crop Yield Dataset (1M rows)",
                "rows": int(len(d3)),
                "cols": int(len(d3.columns)),
                "target": "Yield_tons_per_hectare",
                "negative_yield_rows": int((d3["Yield_tons_per_hectare"] < 0).sum()),
                "yield_range": [round(float(d3["Yield_tons_per_hectare"].min()), 4), round(float(d3["Yield_tons_per_hectare"].max()), 4)],
                "region_uniformity": check_synthetic_signature(d3, "Region"),
                "crops": sorted(d3["Crop"].unique().tolist()),
                "assigned_role": "Model B Auxiliary Benchmark ONLY after removing negative yields; quarantined from Indian authentic yield training",
                "compatible_features": ["Soil_Type", "Crop", "Rainfall_mm", "Temperature_Celsius", "Fertilizer_Used", "Irrigation_Used", "Days_to_Harvest"],
            },
            "drive_file_4": {
                "file_id": "1SdDhK_WSMzlCXihaWeF5SuNdanT2mnwv",
                "prompt_label": "DATASET 4 - IRRIGATION PREDICTION",
                "actual_content": "Agricultural Yield Regression without Crop Identity (16k rows)",
                "rows": int(len(d4)),
                "cols": int(len(d4.columns)),
                "target": "Yield_kg_per_hectare",
                "yield_range": [round(float(d4["Yield_kg_per_hectare"].min()), 4), round(float(d4["Yield_kg_per_hectare"].max()), 4)],
                "missing_critical_keys": ["Crop", "State", "District", "Season", "Year"],
                "assigned_role": "EXCLUDED from crop-specific recommendation & Indian yield prediction (lacks crop identity and geographic/temporal keys)",
            },
        },
        "public_datasets": {
            "india_district_crop_dataset_1997_2015": {
                "source": "github.com/priyanshupriyank04/india-district-crop-dataset (GODL + ISRIC SoilGrids 2.0 + NASA POWER)",
                "license": "CC BY 4.0",
                "rows_dominant": int(len(india_df)),
                "rows_long_yield": int(len(india_long_df)),
                "districts": int(india_df["district_key"].nunique()),
                "states": int(india_df["state"].nunique()),
                "karnataka_rows": int(india_df["state"].str.contains("Karnataka", case=False, na=False).sum()),
                "year_range": [int(india_df["crop_year"].min()), int(india_df["crop_year"].max())],
                "dominant_crop_classes": int(india_df["dominant_crop"].nunique()),
                "long_yield_crops": int(india_long_df["Crop"].nunique()),
                "limitations": [
                    "dominant_crop reflects economic & market area dominance, not strictly agronomic optimum",
                    "SoilGrids total_n_g_kg is total soil nitrogen (0-30cm), NOT plant-available NPK (kg/ha) from Kaggle",
                    "Soil features are district-level static zonal means (GroupKFold by district_key required)",
                    "Yield source mixes occasional extreme unit outliers (>100 t/ha outside sugarcane/coconut/banana must be cleaned)",
                ],
                "assigned_role": "Primary Model A-India (Geographic Crop Suitability) & Primary Model B-India (Authentic Crop Yield Prediction)",
            },
            "kaggle_crop_recommendation": {
                "source": "atharvaingle/crop-recommendation-dataset (reputable mirror validated schema)",
                "rows": int(len(kaggle_df)),
                "cols": int(len(kaggle_df.columns)),
                "crops": int(kaggle_df["label"].nunique()),
                "rows_per_class": int(kaggle_df["label"].value_counts().min()),
                "limitations": [
                    "Exactly 100 rows per class across all 22 crops (augmented benchmark, no dates or geography)",
                    "N/P/K in ratio/index units (~0-140) are incompatible with SoilGrids total_n (g/kg)",
                ],
                "assigned_role": "Baseline Model A-SoilNPK (evaluated independently from India District dataset; never blindly concatenated)",
            },
        },
    }

    (OUT_DIR / "dataset_compatibility_report.json").write_text(
        json.dumps(report, indent=2), encoding="utf-8"
    )

    md_lines = [
        "# AgriSense Phase 2 & 3 — Dataset Audit & Compatibility Report\n",
        "## Critical Schema Finding (Google Drive File IDs vs Prompt Labels)\n",
        report["audit_summary"]["critical_finding"] + "\n",
        "## Dataset Routing & Provenance Matrix\n",
        "| Dataset | File ID / Source | Verified Rows | Target Variable | Provenance / Authenticity | Assigned Role |",
        "|---|---|---:|---|---|---|",
        f"| Drive File 1 | `1qIqGEduuzm--sSh3BZ8dmb4vbqgA6byf` | {len(d1):,} | `Irrigation_Need` (3 classes) | Simulated synthetic (`Region` balanced) | Model D (Irrigation Prediction) |",
        f"| Drive File 2 | `1mX_TwvfYlz_R-IK9MBmrLOOmBNMEYWKV` | {len(d2):,} | `Fertilizer Name` (7 classes) | Synthetic balanced (`Temparature` typo fixed in pipeline) | Model C (Fertilizer Prediction) |",
        f"| Drive File 3 | `1sNJde7l-VyObBRFle2sQD9zfZeVLtyjq` | {len(d3):,} | `Yield_tons_per_hectare` | Synthetic Monte Carlo ({int((d3['Yield_tons_per_hectare']<0).sum())} negative yields!) | Auxiliary Yield Benchmark Only (not mixed with Indian yields) |",
        f"| Drive File 4 | `1SdDhK_WSMzlCXihaWeF5SuNdanT2mnwv` | {len(d4):,} | `Yield_kg_per_hectare` | Synthetic, NO crop/state/date | EXCLUDED from crop-specific pipelines |",
        f"| Public Dataset 1 | `india-district-crop-dataset` | {len(india_df):,} / {len(india_long_df):,} long | `dominant_crop` (63), `yield_t_per_ha` | Authentic DES/SoilGrids/NASA POWER (CC BY 4.0) | Primary Model A-India & Model B-India |",
        f"| Public Dataset 2 | `Crop_recommendation.csv` | {len(kaggle_df):,} | `label` (22 crops x 100) | Augmented NPK benchmark | Independent Baseline Model A-NPK |\n",
        "## Cross-Dataset Unit & Schema Compatibility Guardrails\n",
        "- `SoilGrids total_n_g_kg` (0.4–10.6 g/kg total N) != Kaggle `N` (0–140 kg/ha available/index N): **Never merged directly**.\n",
        "- `India District dominant_crop` is observed planted area dominance; Model A reports both empirical dominance probability and agronomic/weather/yield composite score in Phase 8.\n",
        "- `Yield_tons_per_hectare` synthetic negative rows are stripped and kept separate from `crop_long_1997_2015.csv` authentic `yield_t_per_ha`.\n",
    ]
    (OUT_DIR / "dataset_compatibility_report.md").write_text("\n".join(md_lines), encoding="utf-8")
    print("Wrote dataset_compatibility_report.json and .md")


if __name__ == "__main__":
    main()
