"""
AgriSense AI Service — Market Intelligence Router
=================================================
Endpoints for mandi price observations, historical statistics, and multi-horizon AI forecasting.
"""

import json
import logging
import math
import os
from pathlib import Path
from datetime import date, timedelta
from statistics import fmean, pstdev
from typing import Any, Dict, List, Literal, Optional

import joblib
import numpy as np
import pandas as pd
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field, field_validator

from src.mlops.reproducibility import verify_model_artifact

logger = logging.getLogger(__name__)
router = APIRouter(prefix="", tags=["Market Intelligence"])

# The order is the exp_b_price_calendar schema used by Stage 5 training.
FEATURE_COLUMNS = [
    "modal_price",
    "lag_1",
    "lag_2",
    "lag_3",
    "lag_7",
    "lag_14",
    "lag_30",
    "rolling_mean_7",
    "rolling_mean_14",
    "rolling_mean_30",
    "rolling_std_7",
    "rolling_std_14",
    "rolling_std_30",
    "day_of_week",
    "day_of_year",
    "month",
    "quarter",
    "seasonal_monsoon_indicator",
]
SERVICE_ROOT = Path(__file__).resolve().parents[2]
_forecast_model_root = Path(os.getenv("AGRISENSE_FORECAST_MODEL_ROOT") or str(SERVICE_ROOT / "models" / "stage5-v1")).expanduser()
MODEL_DIRECTORY = _forecast_model_root if _forecast_model_root.is_absolute() else SERVICE_ROOT / _forecast_model_root
_model_registry_path = Path(os.getenv("AGRISENSE_MODEL_REGISTRY_PATH") or str(SERVICE_ROOT / "provenance" / "model_registry.json")).expanduser()
MODEL_REGISTRY_PATH = _model_registry_path if _model_registry_path.is_absolute() else SERVICE_ROOT / _model_registry_path

# In-memory caches for loaded artifacts and the checked-in model registry.
LOADED_MODELS: Dict[str, Any] = {}
MODEL_REGISTRY: Optional[List[Dict[str, Any]]] = None
CANONICAL_DF: Optional[pd.DataFrame] = None


def get_canonical_data() -> pd.DataFrame:
    global CANONICAL_DF
    if CANONICAL_DF is None:
        p_path = Path("data/processed/canonical_market_prices.parquet")
        if not p_path.exists():
            # Try alternate path relative to ROOT
            p_path = Path(__file__).resolve().parent.parent.parent / "data" / "processed" / "canonical_market_prices.parquet"
        if p_path.exists():
            CANONICAL_DF = pd.read_parquet(p_path)
        else:
            CANONICAL_DF = pd.DataFrame()
    return CANONICAL_DF


def model_commodity_name(commodity: str) -> str:
    normalized = commodity.strip().lower()
    return "paddy" if normalized.startswith("paddy") else normalized


def load_forecast_model(commodity: str, horizon_days: int) -> Optional[Dict[str, Any]]:
    normalized_commodity = model_commodity_name(commodity)
    key = f"{normalized_commodity}_h{horizon_days}"
    if key in LOADED_MODELS:
        return LOADED_MODELS[key]

    global MODEL_REGISTRY
    if MODEL_REGISTRY is None:
        if not MODEL_REGISTRY_PATH.is_file():
            logger.error("Market forecast model registry is missing: %s", MODEL_REGISTRY_PATH)
            return None
        with MODEL_REGISTRY_PATH.open("r", encoding="utf-8") as registry_file:
            loaded_registry = json.load(registry_file)
        if not isinstance(loaded_registry, list):
            logger.error("Market forecast model registry must contain a list of model entries.")
            return None
        MODEL_REGISTRY = loaded_registry

    candidates = [
        item
        for item in MODEL_REGISTRY
        if item.get("commodity", "").strip().lower() == normalized_commodity
        and item.get("target_definition") == "exact_calendar_day"
        and item.get("horizon_days") == horizon_days
        and item.get("model_family") == "lightgbm"
        and item.get("feature_group") == "exp_b_price_calendar"
        and item.get("task") == "market_forecast"
        and item.get("status") == "APPROVED"
        and has_baseline_evidence(item)
    ]
    if not candidates:
        return None

    metadata = min(candidates, key=lambda item: item.get("mae", math.inf))
    artifact_check = verify_model_artifact(metadata, MODEL_DIRECTORY)
    if artifact_check.get("status") != "VERIFIED":
        logger.error("Registered market forecast artifact failed integrity check: %s", artifact_check)
        return None
    model_path = (MODEL_DIRECTORY / str(metadata["artifact_path"])).resolve()

    model = joblib.load(model_path)
    if not callable(getattr(model, "predict", None)) or not callable(getattr(model, "num_feature", None)):
        logger.error("Registered market forecast artifact has an incompatible model interface: %s", model_path)
        return None
    if model.num_feature() != len(FEATURE_COLUMNS):
        logger.error(
            "Market forecast artifact feature-count mismatch: expected=%d actual=%d model=%s",
            len(FEATURE_COLUMNS),
            model.num_feature(),
            metadata.get("model_id"),
        )
        return None

    loaded = {"model": model, "metadata": metadata}
    LOADED_MODELS[key] = loaded
    logger.info("Loaded approved market forecast model %s", metadata.get("model_id"))
    return loaded


def has_baseline_evidence(metadata: Dict[str, Any]) -> bool:
    baseline_mae = metadata.get("baseline_mae")
    baseline_rmse = metadata.get("baseline_rmse")
    model_mae = metadata.get("mae")
    model_rmse = metadata.get("rmse")
    model_wape = metadata.get("wape")
    model_r2 = metadata.get("r2")
    baseline_model = metadata.get("baseline_model_family")
    evaluation_period = metadata.get("evaluation_period")
    baseline_evaluation_period = metadata.get("baseline_evaluation_period")
    return (
        metadata.get("status") == "APPROVED"
        and metadata.get("task") == "market_forecast"
        and baseline_model in {"last_observation_baseline", "seasonal_naive_baseline"}
        and isinstance(baseline_mae, (int, float))
        and math.isfinite(baseline_mae)
        and isinstance(baseline_rmse, (int, float))
        and math.isfinite(baseline_rmse)
        and isinstance(model_mae, (int, float))
        and math.isfinite(model_mae)
        and isinstance(model_rmse, (int, float))
        and math.isfinite(model_rmse)
        and isinstance(model_wape, (int, float))
        and math.isfinite(model_wape)
        and isinstance(model_r2, (int, float))
        and math.isfinite(model_r2)
        and model_mae < baseline_mae
        and model_rmse < baseline_rmse
        and bool(metadata.get("training_dataset"))
        and bool(metadata.get("evaluation_method"))
        and bool(metadata.get("dataset_id"))
        and bool(metadata.get("dataset_version"))
        and bool(metadata.get("training_run_id"))
        and bool(metadata.get("training_config_ref"))
        and bool(metadata.get("evaluation_report_ref"))
        and bool(metadata.get("artifact_sha256"))
        and bool(evaluation_period)
        and evaluation_period == baseline_evaluation_period
        and bool(metadata.get("approval"))
    )


# --- Pydantic Schemas ---
class MarketObservation(BaseModel):
    observation_date: date
    modal_price: float = Field(gt=0, allow_inf_nan=False)
    source: str = Field(..., min_length=1)
    is_verified: bool
    provenance_tier: Literal["official"]


class ForecastRequest(BaseModel):
    commodity: str = Field(..., min_length=1, json_schema_extra={"example": "Tomato"})
    market: str = Field(..., min_length=1, json_schema_extra={"example": "Bengaluru"})
    state: str = Field(..., min_length=1, json_schema_extra={"example": "Karnataka"})
    price_unit: str = Field(..., json_schema_extra={"example": "Quintal"})
    history: List[MarketObservation] = Field(..., min_length=31, max_length=400)
    horizon_days: Literal[1, 7, 14, 30] = Field(default=7, json_schema_extra={"example": 7})

    @field_validator("history")
    @classmethod
    def validate_history(cls, history: List[MarketObservation]) -> List[MarketObservation]:
        dates = [item.observation_date for item in history]
        if len(set(dates)) != len(dates):
            raise ValueError("Market forecast history must contain one observation per date.")
        if any(not item.is_verified for item in history):
            raise ValueError("Forecast history must contain verified official market observations.")
        ordered = sorted(history, key=lambda item: item.observation_date)
        if any(
            (current.observation_date - previous.observation_date).days > 7
            for previous, current in zip(ordered, ordered[1:])
        ):
            raise ValueError("Market forecast history cannot contain gaps greater than 7 days.")
        return ordered

    @field_validator("price_unit")
    @classmethod
    def validate_price_unit(cls, value: str) -> str:
        if value.strip().casefold() not in {"quintal", "quintals"}:
            raise ValueError("The registered forecast models require prices in INR per Quintal.")
        return "Quintal"


class ForecastResponse(BaseModel):
    commodity: str
    market: str
    state: str
    price_unit: str
    current_modal_price: float
    forecast_horizon_days: int
    forecast_target_date: date
    forecast_target_definition: Literal["exact_calendar_day"]
    projected_price: float
    price_change_pct: float
    trend_direction: str
    model_name: str
    model_id: str
    prediction_source: Literal["validated_lightgbm"]
    validation_mae: float
    validation_wape: float
    validation_r2: float
    baseline_model_family: str
    baseline_mae: float
    baseline_rmse: float
    source_providers: List[str]
    history_observation_count: int
    history_start_date: date
    history_end_date: date
    validation_metrics_note: str


class BatchForecastRequest(BaseModel):
    requests: List[ForecastRequest]


# --- Endpoints ---
@router.get("/health")
def health_check():
    return {
        "status": "healthy",
        "service": "AgriSense AI Microservice",
        "version": "2.0.0",
        "components": {
            "price_forecasting": "requires_baseline_qualified_model",
            "disease_detection": "operational",
            "chroma_rag": "operational",
        },
    }


@router.get("/markets")
def get_markets(state: Optional[str] = Query(None)):
    df = get_canonical_data()
    if df.empty:
        return []
    if isinstance(state, str) and state:
        df = df[df["state"].str.lower() == state.lower()]
    markets = sorted(df["market"].dropna().unique().tolist())
    return markets


@router.get("/commodities")
def get_commodities():
    df = get_canonical_data()
    if df.empty:
        return []
    commodities = sorted(df["commodity"].dropna().unique().tolist())
    return commodities


@router.get("/prices")
def get_prices(
    commodity: Optional[str] = Query(None),
    market: Optional[str] = Query(None),
    limit: int = Query(50, le=500),
):
    df = get_canonical_data()
    if df.empty:
        return []
    filtered = df.copy()
    if isinstance(commodity, str) and commodity:
        filtered = filtered[filtered["commodity"].str.lower() == commodity.lower()]
    if isinstance(market, str) and market:
        filtered = filtered[filtered["market"].str.lower() == market.lower()]

    limit_val = limit if isinstance(limit, int) else 50
    filtered = filtered.sort_values("observation_date", ascending=False).head(limit_val)
    return filtered.to_dict(orient="records")


@router.post("/forecast", response_model=ForecastResponse)
def forecast_price(req: ForecastRequest):
    model_payload = load_forecast_model(req.commodity, req.horizon_days)
    if model_payload is None or not has_baseline_evidence(model_payload["metadata"]):
        raise HTTPException(
            status_code=503,
            detail="No evidence-approved market forecast model is available for this commodity and horizon.",
        )

    if len(req.history) < 31:
        raise HTTPException(
            status_code=503,
            detail="At least 31 dated market observations are required for the registered feature schema.",
        )

    prices = [item.modal_price for item in req.history]
    latest = req.history[-1]
    today = date.today()
    if latest.observation_date < today - timedelta(days=30) or latest.observation_date > today:
        raise HTTPException(
            status_code=503,
            detail="The latest market observation is stale or future-dated; a current forecast is unavailable.",
        )
    previous_prices = prices[:-1]
    features: Dict[str, float] = {"modal_price": prices[-1]}
    for lag in (1, 2, 3, 7, 14, 30):
        features[f"lag_{lag}"] = previous_prices[-lag]
    for window in (7, 14, 30):
        window_prices = previous_prices[-window:]
        features[f"rolling_mean_{window}"] = fmean(window_prices)
        features[f"rolling_std_{window}"] = pstdev(window_prices)

    weekday = latest.observation_date.weekday()
    features.update({
        "day_of_week": (weekday + 1) % 7,
        "day_of_year": latest.observation_date.timetuple().tm_yday,
        "month": latest.observation_date.month,
        "quarter": (latest.observation_date.month - 1) // 3 + 1,
        "seasonal_monsoon_indicator": int(latest.observation_date.month in (6, 7, 8, 9)),
    })
    model_input = np.asarray([[features[name] for name in FEATURE_COLUMNS]], dtype=float)
    prediction = float(np.asarray(model_payload["model"].predict(model_input)).reshape(-1)[0])
    if not math.isfinite(prediction) or prediction <= 0:
        raise HTTPException(
            status_code=503,
            detail="The registered market model did not produce a valid positive price estimate.",
        )

    current_price = prices[-1]
    final_price = round(prediction, 2)
    pct_change = round(((final_price - current_price) / current_price) * 100, 2)
    trend = "UPWARD" if pct_change > 0.5 else "DOWNWARD" if pct_change < -0.5 else "STABLE"
    metadata = model_payload["metadata"]

    return ForecastResponse(
        commodity=req.commodity,
        market=req.market,
        state=req.state,
        price_unit=req.price_unit,
        current_modal_price=current_price,
        forecast_horizon_days=req.horizon_days,
        forecast_target_date=latest.observation_date + timedelta(days=req.horizon_days),
        forecast_target_definition="exact_calendar_day",
        projected_price=final_price,
        price_change_pct=pct_change,
        trend_direction=trend,
        model_name=metadata["model_family"],
        model_id=metadata["model_id"],
        prediction_source="validated_lightgbm",
        validation_mae=metadata["mae"],
        validation_wape=metadata["wape"],
        validation_r2=metadata["r2"],
        baseline_model_family=metadata["baseline_model_family"],
        baseline_mae=metadata["baseline_mae"],
        baseline_rmse=metadata["baseline_rmse"],
        source_providers=sorted({item.source for item in req.history}),
        history_observation_count=len(req.history),
        history_start_date=req.history[0].observation_date,
        history_end_date=req.history[-1].observation_date,
        validation_metrics_note="Offline validation metrics are aggregate benchmarks, not prediction intervals.",
    )


@router.post("/forecast/batch")
def batch_forecast(req: BatchForecastRequest):
    results = [forecast_price(item) for item in req.requests]
    return {"total": len(results), "forecasts": results}


@router.get("/models/metrics")
def get_model_metrics():
    meta_path = Path("data/metadata/model_evaluation.csv")
    if not meta_path.exists():
        meta_path = Path(__file__).resolve().parent.parent.parent / "data" / "metadata" / "model_evaluation.csv"
    if meta_path.exists():
        df_eval = pd.read_csv(meta_path)
        return df_eval.to_dict(orient="records")
    return []
