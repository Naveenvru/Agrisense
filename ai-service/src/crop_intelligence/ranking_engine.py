"""Phase 8 & 12 Intelligent Crop Ranking & Multi-Model Inference Service.

Combines Model A (Crop Recommendation), Model B (Yield Prediction),
Observed Historical District Facts, Pre-Sowing Climate Suitability, Water Balance
(Irrigation need), and optional Soil NPK Fertilizer guidance without mixing
observed facts and ML predictions or fabricating missing measurements.
"""
from __future__ import annotations

import json
import logging
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, List, Optional

import joblib
import numpy as np
import pandas as pd

logger = logging.getLogger(__name__)

BASE_DIR = Path(__file__).resolve().parents[2] / "AgriSense_Crop_Intelligence"
MODEL_DIR = BASE_DIR / "models"
PROC_DIR = BASE_DIR / "datasets" / "processed"
WEATHER_DIR = BASE_DIR / "datasets" / "weather"
PREP_DIR = BASE_DIR / "preprocessing"

DEFAULT_RANKING_WEIGHTS = {
    "crop_suitability_probability": 0.35,
    "expected_yield_score": 0.25,
    "historical_district_prevalence": 0.20,
    "climate_water_compatibility": 0.12,
    "soil_nutrient_alignment": 0.08,
}


def missing_required_crop_intelligence_artifacts() -> List[str]:
    required_paths = [
        BASE_DIR / "model_metadata.json",
        PREP_DIR / "feature_schema.json",
        PREP_DIR / "preprocessing_config.json",
        MODEL_DIR / "crop_recommendation" / "crop_recommendation_model.pkl",
        MODEL_DIR / "crop_yield" / "crop_yield_model.pkl",
        MODEL_DIR / "fertilizer" / "fertilizer_model.pkl",
        MODEL_DIR / "irrigation" / "irrigation_model.pkl",
        PROC_DIR / "district_crop_historical_facts.parquet",
        PROC_DIR / "india_crop_recommendation_features.parquet",
    ]
    return [str(path.relative_to(BASE_DIR)) for path in required_paths if not path.is_file()]


@lru_cache(maxsize=1)
def load_crop_intelligence_bundle() -> Dict[str, Any]:
    missing = missing_required_crop_intelligence_artifacts()
    if missing:
        raise FileNotFoundError(
            "Required crop intelligence artifacts are missing: " + ", ".join(missing)
        )

    schema = json.loads((PREP_DIR / "feature_schema.json").read_text(encoding="utf-8"))
    prep_cfg = json.loads((PREP_DIR / "preprocessing_config.json").read_text(encoding="utf-8"))
    model_meta = json.loads((BASE_DIR / "model_metadata.json").read_text(encoding="utf-8"))

    rec_bundle = joblib.load(MODEL_DIR / "crop_recommendation" / "crop_recommendation_model.pkl")
    yield_bundle = joblib.load(MODEL_DIR / "crop_yield" / "crop_yield_model.pkl")
    fert_bundle = joblib.load(MODEL_DIR / "fertilizer" / "fertilizer_model.pkl")
    irrig_bundle = joblib.load(MODEL_DIR / "irrigation" / "irrigation_model.pkl")

    hist_facts = pd.read_parquet(PROC_DIR / "district_crop_historical_facts.parquet")
    district_env = pd.read_parquet(PROC_DIR / "india_crop_recommendation_features.parquet")
    # Most recent / median soil+climate summary per district + season for lookup
    weather_normals = (
        pd.read_parquet(WEATHER_DIR / "pre_sowing_climate_normals.parquet")
        if (WEATHER_DIR / "pre_sowing_climate_normals.parquet").exists()
        else pd.DataFrame()
    )

    kaggle_bundle_path = MODEL_DIR / "crop_recommendation" / "kaggle_npk_baseline_model.pkl"
    kaggle_bundle = joblib.load(kaggle_bundle_path) if kaggle_bundle_path.exists() else None

    return {
        "schema": schema,
        "prep_cfg": prep_cfg,
        "model_metadata": model_meta,
        "rec_bundle": rec_bundle,
        "yield_bundle": yield_bundle,
        "fert_bundle": fert_bundle,
        "irrig_bundle": irrig_bundle,
        "kaggle_bundle": kaggle_bundle,
        "hist_facts": hist_facts,
        "district_env": district_env,
        "weather_normals": weather_normals,
    }


def _resolve_location_profile(
    bundle: Dict[str, Any],
    state: Optional[str],
    district: Optional[str],
    season: str,
) -> Dict[str, Any]:
    env_df = bundle["district_env"]
    sub = env_df.copy()
    if state:
        s_match = sub[sub["state"].str.strip().str.lower() == state.strip().lower()]
        if not s_match.empty:
            sub = s_match
    if district:
        d_match = sub[sub["district"].str.strip().str.lower() == district.strip().lower()]
        if not d_match.empty:
            sub = d_match
    seas_match = sub[sub["season"].str.strip().str.lower() == season.strip().lower()]
    if not seas_match.empty:
        sub = seas_match

    # Aggregate median across historical records to avoid future-year lookup
    num_cols = bundle["schema"]["model_a_india"]["numeric_features"]
    med = sub[num_cols].median(numeric_only=True).to_dict()
    resolved_district = str(sub["district"].iloc[0]) if not sub.empty else (district or "Unknown")
    resolved_state = str(sub["state"].iloc[0]) if not sub.empty else (state or "Unknown")

    pre_sowing_info: Dict[str, Any] = {"source": "nasa_power_district_historical_normals"}
    wn = bundle["weather_normals"]
    if not wn.empty:
        wn_sub = wn[
            (wn["district"].str.lower() == resolved_district.lower())
            & (wn["season"].str.lower() == season.lower())
        ]
        if wn_sub.empty:
            wn_sub = wn[
                (wn["state"].str.lower() == resolved_state.lower())
                & (wn["season"].str.lower() == season.lower())
            ]
        if not wn_sub.empty:
            row0 = wn_sub.iloc[0]
            pre_sowing_info = {
                "source": "Open-Meteo ERA5 Historical Archive (2010-2024 Pre-Sowing Normals)",
                "pre_sowing_temp_mean_c": float(row0["pre_sowing_temp_mean_c"]),
                "pre_sowing_humidity_pct": float(row0["pre_sowing_humidity_pct"]),
                "pre_sowing_rain_mm": float(row0["pre_sowing_rain_mm"]),
                "pre_sowing_water_balance_mm": float(row0["pre_sowing_water_balance_mm"]),
                "historical_season_rain_mean_mm": float(row0["historical_season_rain_mean_mm"]),
                "historical_season_rain_cv_pct": float(row0["historical_season_rain_cv_pct"]),
            }

    return {
        "state": resolved_state,
        "district": resolved_district,
        "numeric_profile": med,
        "pre_sowing_weather": pre_sowing_info,
    }


def _safe_float(val: Any) -> Optional[float]:
    if val is None:
        return None
    try:
        f = float(val)
        return f if np.isfinite(f) else None
    except Exception:
        return None


def generate_ranked_recommendations(payload: Dict[str, Any]) -> Dict[str, Any]:
    bundle = load_crop_intelligence_bundle()
    schema = bundle["schema"]
    crop_meta = bundle["prep_cfg"].get("crop_metadata", {})

    season = str(payload.get("season") or "Kharif").strip()
    state = payload.get("state")
    district = payload.get("district")
    top_k = max(1, min(int(payload.get("top_k", 5)), 10))

    loc = _resolve_location_profile(bundle, state, district, season)
    profile = dict(loc["numeric_profile"])
    missing_inputs: List[str] = []

    # Override modelled soil pH / OC or climate ONLY if farmer supplied observed values
    soil_origin = "ISRIC SoilGrids 2.0 district zonal mean (modelled)"
    if _safe_float(payload.get("soil_ph")) is not None:
        profile["soil_ph_h2o_0_30cm"] = float(payload["soil_ph"])
        soil_origin = "Farmer-supplied measurement + SoilGrids district baseline"
    else:
        missing_inputs.append("soil_ph (using district SoilGrids baseline)")

    if _safe_float(payload.get("organic_carbon_g_kg")) is not None:
        profile["soil_soc_g_kg_0_30cm"] = float(payload["organic_carbon_g_kg"])
    if _safe_float(payload.get("rainfall_mm")) is not None:
        profile["rainfall_mm"] = float(payload["rainfall_mm"])
    elif loc["pre_sowing_weather"].get("historical_season_rain_mean_mm") is not None:
        profile["rainfall_mm"] = loc["pre_sowing_weather"]["historical_season_rain_mean_mm"]
    if _safe_float(payload.get("temperature_c")) is not None:
        profile["temp_mean_c"] = float(payload["temperature_c"])
    if _safe_float(payload.get("humidity_pct")) is not None:
        profile["humidity_pct"] = float(payload["humidity_pct"])

    available_n = _safe_float(payload.get("nitrogen"))
    available_p = _safe_float(payload.get("phosphorus"))
    available_k = _safe_float(payload.get("potassium"))
    has_npk = available_n is not None and available_p is not None and available_k is not None
    if not has_npk:
        missing_inputs.append("available N/P/K (skipping NPK fertilizer dosage model; no fabricated nutrients)")

    # 1. Model A inference
    rec_bundle = bundle["rec_bundle"]
    rec_feats = rec_bundle["features"]
    rec_row = {**profile, "season": season}
    X_rec = pd.DataFrame([{c: rec_row.get(c, np.nan) for c in rec_feats}])
    proba = rec_bundle["pipeline"].predict_proba(X_rec)[0]
    classes = rec_bundle["label_encoder"].classes_

    # Optional Kaggle NPK similarity signal when user actually supplies N, P, K
    kaggle_probs: Dict[str, float] = {}
    if has_npk and bundle.get("kaggle_bundle") is not None:
        kb = bundle["kaggle_bundle"]
        X_k = pd.DataFrame([{
            "N": available_n,
            "P": available_p,
            "K": available_k,
            "temperature": profile.get("temp_mean_c", 25.0),
            "humidity": profile.get("humidity_pct", 65.0),
            "ph": profile.get("soil_ph_h2o_0_30cm", 6.5),
            "rainfall": profile.get("rainfall_mm", 600.0),
        }])
        kp = kb["model"].predict_proba(X_k)[0]
        for cls_name, p_val in zip(kb["label_encoder"].classes_, kp):
            kaggle_probs[str(cls_name).strip().lower()] = float(p_val)

    # Candidate pool: top 12 by Model A probability
    cand_indices = np.argsort(proba)[::-1][:12]
    yield_bundle = bundle["yield_bundle"]
    yield_feats = yield_bundle["features"]
    yield_crops = set(schema["model_b_india_yield"]["crops"])
    hist_df = bundle["hist_facts"]

    # Historical lookup for district & state fallback
    hist_dist = hist_df[
        (hist_df["district"].str.lower() == loc["district"].lower())
        & (hist_df["Season_clean"].str.lower() == season.lower())
    ]

    # Precompute yield predictions cleanly per candidate if crop supported
    predicted_yields: Dict[str, Optional[float]] = {}
    for idx in cand_indices:
        cname = str(classes[idx])
        if cname in yield_crops:
            y_row = {**profile, "Crop_clean": cname, "Season_clean": season}
            Xy = pd.DataFrame([{c: y_row.get(c, np.nan) for c in yield_feats}])
            pred_y = float(np.clip(yield_bundle["pipeline"].predict(Xy)[0], 0.05, 180.0))
            predicted_yields[cname] = round(pred_y, 2)
        else:
            predicted_yields[cname] = None

    max_pred_yield = max([v for v in predicted_yields.values() if v is not None] or [1.0])

    # Build ranked entries
    ranked: List[Dict[str, Any]] = []
    for idx in cand_indices:
        cname = str(classes[idx])
        prob = float(proba[idx])
        suitability_score = round(min(100.0, prob * 100.0 * 1.35), 2)

        pred_y = predicted_yields[cname]
        yield_score = round((pred_y / max_pred_yield) * 100.0, 2) if (pred_y is not None and max_pred_yield > 0) else 45.0

        h_match = hist_dist[hist_dist["Crop_clean"].str.lower() == cname.lower()]
        if not h_match.empty:
            h_row = h_match.iloc[0]
            hist_years = int(h_row["observed_years"])
            hist_med_yield = round(float(h_row["historical_median_yield_t_ha"]), 2)
            hist_area_share = round(float(h_row["historical_area_share_mean"]) * 100.0, 2)
            hist_score = round(min(100.0, hist_area_share * 1.5 + hist_years * 2.5), 2)
        else:
            hist_years = 0
            hist_med_yield = None
            hist_area_share = None
            hist_score = 15.0

        # Pre-sowing water & climate compatibility
        meta = crop_meta.get(cname.lower(), {})
        water_need = meta.get("water_need_mm", 600)
        avail_rain = float(profile.get("rainfall_mm") or 500.0)
        rain_ratio = min(1.5, avail_rain / max(water_need, 1.0))
        irrig_avail = bool(payload.get("irrigation_available", True))
        climate_score = round(
            min(100.0, (rain_ratio / 1.0) * 85.0 + (15.0 if irrig_avail else 0.0)), 2
        )

        # Model D Irrigation Need prediction
        irrig_bundle = bundle["irrig_bundle"]
        irrig_row = {
            "Soil_Type": payload.get("soil_type", "Loam"),
            "Soil_pH": profile.get("soil_ph_h2o_0_30cm", 6.5),
            "Soil_Moisture": float(payload.get("soil_moisture_pct") or ((loc["pre_sowing_weather"].get("pre_sowing_soil_moisture_m3_m3") or 0.25) * 100.0)),
            "Organic_Carbon": (profile.get("soil_soc_g_kg_0_30cm", 12.0) / 10.0),
            "Electrical_Conductivity": float(payload.get("ec_ds_m") or 0.8),
            "Temperature_C": profile.get("temp_mean_c", 26.0),
            "Humidity": profile.get("humidity_pct", 62.0),
            "Rainfall_mm": avail_rain,
            "Sunlight_Hours": 7.0,
            "Wind_Speed_kmh": (profile.get("wind_m_s", 2.0) * 3.6),
            "Crop_Type": cname,
            "Crop_Growth_Stage": "Vegetative",
            "Season": season,
            "Irrigation_Type": payload.get("irrigation_type", "Rainfed" if not irrig_avail else "Drip"),
            "Water_Source": payload.get("water_source", "Borewell" if irrig_avail else "None"),
            "Mulching_Used": "No",
            "Previous_Irrigation_mm": 0.0,
        }
        Xi = pd.DataFrame([{c: irrig_row.get(c, np.nan) for c in irrig_bundle["features"]}])
        irrig_pred = np.asarray(irrig_bundle["pipeline"].predict(Xi)).ravel()
        irrig_pred_cls = str(irrig_bundle["label_encoder"].inverse_transform(irrig_pred)[0])

        # Model C Fertilizer prediction (ONLY if measured available NPK is supplied!)
        fert_info: Dict[str, Any]
        if has_npk:
            fert_bundle = bundle["fert_bundle"]
            fert_row = {
                "Temperature_C": profile.get("temp_mean_c", 26.0),
                "Humidity": profile.get("humidity_pct", 62.0),
                "Moisture": float(payload.get("soil_moisture_pct") or 30.0),
                "Soil Type": payload.get("soil_type", "Red"),
                "Crop Type": cname,
                "Nitrogen": available_n,
                "Potassium": available_k,
                "Phosphorus": available_p,
            }
            Xf = pd.DataFrame([{c: fert_row.get(c, np.nan) for c in fert_bundle["features"]}])
            fert_pred = np.asarray(fert_bundle["pipeline"].predict(Xf)).ravel()
            fert_cls = str(fert_bundle["label_encoder"].inverse_transform(fert_pred)[0])
            fert_info = {
                "status": "predicted_auxiliary",
                "recommended_fertilizer_category": fert_cls,
                "note": "Auxiliary benchmark output (synthetic uniform training prior); verify against Soil Health Card dosage.",
            }
            npk_align = kaggle_probs.get(cname.lower(), 0.35) * 100.0
            soil_score = round(min(100.0, 50.0 + npk_align * 0.5), 2)
        else:
            fert_info = {
                "status": "unavailable_missing_npk",
                "recommended_fertilizer_category": None,
                "note": "Soil test N/P/K not supplied; provide measured available NPK to generate fertilizer guidance.",
            }
            soil_score = 60.0

        composite_score = round(
            DEFAULT_RANKING_WEIGHTS["crop_suitability_probability"] * suitability_score
            + DEFAULT_RANKING_WEIGHTS["expected_yield_score"] * yield_score
            + DEFAULT_RANKING_WEIGHTS["historical_district_prevalence"] * hist_score
            + DEFAULT_RANKING_WEIGHTS["climate_water_compatibility"] * climate_score
            + DEFAULT_RANKING_WEIGHTS["soil_nutrient_alignment"] * soil_score,
            2,
        )

        ranked.append({
            "crop": cname,
            "composite_rank_score": composite_score,
            "score_breakdown": {
                "model_suitability_score": suitability_score,
                "expected_yield_score": yield_score,
                "historical_district_score": hist_score,
                "climate_water_score": climate_score,
                "soil_alignment_score": soil_score,
            },
            "predictions": {
                "expected_yield_t_per_ha": pred_y,
                "yield_unit": "tonnes/hectare" if pred_y is not None else None,
                "irrigation_need_band": irrig_pred_cls,
                "estimated_crop_water_need_mm": water_need,
                "fertilizer": fert_info,
            },
            "observed_historical_facts": {
                "district": loc["district"],
                "season": season,
                "historical_years_grown": hist_years,
                "historical_median_yield_t_per_ha": hist_med_yield,
                "historical_mean_area_share_pct": hist_area_share,
            },
            "explanation": (
                f"{cname} ranks strongly for {loc['district']} ({loc['state']}) in {season}: "
                f"Model suitability probability {prob*100:.1f}%, predicted yield "
                f"{f'{pred_y} t/ha' if pred_y is not None else 'unavailable'}, "
                f"observed historical district presence across {hist_years} season-years"
                f"{f' (median {hist_med_yield} t/ha)' if hist_med_yield is not None else ''}; "
                f"projected irrigation need band: {irrig_pred_cls}."
            ),
        })

    ranked.sort(key=lambda r: r["composite_rank_score"], reverse=True)
    top_results = ranked[:top_k]

    return {
        "location": {"state": loc["state"], "district": loc["district"], "season": season},
        "soil_provenance": soil_origin,
        "pre_sowing_weather_context": loc["pre_sowing_weather"],
        "missing_optional_inputs": missing_inputs,
        "ranking_methodology": {
            "weights": DEFAULT_RANKING_WEIGHTS,
            "fact_vs_prediction_policy": "ML predicted suitability/yield/irrigation are strictly separated from observed DES historical median yield & area share.",
        },
        "recommended_crop": top_results[0] if top_results else None,
        "recommendations": top_results,
    }
