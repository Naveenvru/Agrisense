"""
AgriSense AI Service — Market Intelligence Router
=================================================
Endpoints for mandi price observations, historical statistics, and multi-horizon AI forecasting.
"""

import json
import logging
import math
from pathlib import Path
from datetime import date, timedelta
from statistics import fmean, pstdev
from typing import Any, Dict, List, Literal, Optional

import joblib
import numpy as np
import pandas as pd
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field, field_validator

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
MODEL_DIRECTORY = SERVICE_ROOT / "models" / "stage5-v1"
MODEL_REGISTRY_PATH = MODEL_DIRECTORY / "model_registry.json"

# In-memory caches for loaded artifacts and the checked-in model registry.
LOADED_MODELS: Dict[str, Any] = {}
MODEL_REGISTRY: Optional[List[Dict[str, Any]]] = None
CANONICAL_DF: Optional[pd.DataFrame] = None


def get_canonical_data() -> pd.DataFrame:
    """Load offline training data only; this processed dataset is not served as live mandi data."""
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


MARKET_FEED_PATH = SERVICE_ROOT / "data" / "raw" / "prices" / "karnataka_mandi_live.json"
MARKET_DATA_STALE_AFTER_DAYS = 7
MARKET_DATA_SOURCE_NAME = "data.gov.in / Karnataka State Agricultural Marketing Board"


def get_market_feed_records() -> List[Dict[str, Any]]:
    """Load only raw Karnataka mandi-feed observations and attach explicit freshness metadata."""
    if not MARKET_FEED_PATH.is_file():
        return []
    try:
        payload = json.loads(MARKET_FEED_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        logger.exception("Karnataka mandi feed could not be read.")
        return []
    rows = payload.get("records", []) if isinstance(payload, dict) else payload
    if not isinstance(rows, list):
        return []

    today = date.today()
    normalized: List[Dict[str, Any]] = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        raw_date = row.get("observation_date") or row.get("arrival_date") or row.get("date")
        parsed_date = pd.to_datetime(raw_date, dayfirst=True, errors="coerce")
        if pd.isna(parsed_date):
            continue
        observed_date = parsed_date.date()
        if observed_date > today:
            continue
        try:
            modal_price = float(row.get("modal_price"))
        except (TypeError, ValueError):
            continue
        if not math.isfinite(modal_price) or modal_price <= 0:
            continue

        age_days = (today - observed_date).days
        record = dict(row)
        record["observation_date"] = observed_date.isoformat()
        record["modal_price"] = modal_price
        record["source_provider"] = row.get("source_provider") or MARKET_DATA_SOURCE_NAME
        record["price_unit"] = row.get("price_unit") or "INR per Quintal"
        record["age_days"] = age_days
        record["is_stale"] = age_days > MARKET_DATA_STALE_AFTER_DAYS
        record["data_freshness"] = "stale" if record["is_stale"] else "recent_stored_observation"
        normalized.append(record)

    return sorted(normalized, key=lambda item: item["observation_date"], reverse=True)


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
        try:
            with MODEL_REGISTRY_PATH.open("r", encoding="utf-8") as registry_file:
                loaded_registry = json.load(registry_file)
        except (OSError, json.JSONDecodeError) as error:
            logger.error("Market forecast model registry could not be read: %s", error)
            MODEL_REGISTRY = []
            return None
        if not isinstance(loaded_registry, list):
            logger.error("Market forecast model registry must contain a list of model entries.")
            MODEL_REGISTRY = []
            return None
        MODEL_REGISTRY = loaded_registry

    candidates = [
        item
        for item in MODEL_REGISTRY
        if isinstance(item, dict)
        and str(item.get("commodity", "")).strip().lower() == normalized_commodity
        and item.get("target_definition") == "exact_calendar_day"
        and item.get("horizon_days") == horizon_days
        and item.get("model_family") == "lightgbm"
        and item.get("feature_group") == "exp_b_price_calendar"
        and item.get("status") == "VALIDATED"
        and isinstance(item.get("r2"), (int, float))
        and math.isfinite(item["r2"])
        and item["r2"] > 0
    ]
    if not candidates:
        return None

    metadata = min(candidates, key=lambda item: item.get("mae", math.inf))
    artifact_name = str(metadata.get("artifact_path", "")).replace("\\", "/").rsplit("/", 1)[-1]
    model_path = MODEL_DIRECTORY / artifact_name
    if not artifact_name or not model_path.is_file():
        logger.error("Registered market forecast artifact is missing: %s", model_path)
        return None

    try:
        model = joblib.load(model_path)
    except Exception:
        logger.exception("Validated market forecast artifact could not be loaded: %s", model_path)
        return None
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
    logger.info("Loaded validated market forecast model %s", metadata.get("model_id"))
    return loaded


# --- Pydantic Schemas ---
class MarketObservation(BaseModel):
    observation_date: date
    modal_price: float = Field(gt=0, allow_inf_nan=False)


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
        return sorted(history, key=lambda item: item.observation_date)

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
    validation_metrics_note: str


class BatchForecastRequest(BaseModel):
    requests: List[ForecastRequest]


# --- Endpoints ---
def get_forecasting_status() -> Dict[str, Any]:
    """Report only model artifacts that are present in the configured validated registry."""
    if not MODEL_REGISTRY_PATH.is_file():
        return {
            "status": "unavailable",
            "available_models": 0,
            "reason": "Validated model registry is missing; unregistered artifacts are not loaded.",
        }
    try:
        registry = json.loads(MODEL_REGISTRY_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        return {
            "status": "unavailable",
            "available_models": 0,
            "reason": f"Model registry could not be read: {type(error).__name__}",
        }
    if not isinstance(registry, list):
        return {"status": "unavailable", "available_models": 0, "reason": "Model registry must be a JSON list."}
    available = 0
    for item in registry:
        if not isinstance(item, dict) or item.get("status") != "VALIDATED":
            continue
        artifact = str(item.get("artifact_path") or "").replace("\\", "/").rsplit("/", 1)[-1]
        if artifact and (MODEL_DIRECTORY / artifact).is_file():
            available += 1
    return {
        "status": "available" if available else "unavailable",
        "available_models": available,
        "reason": None if available else "No validated registry entry points to an artifact present on disk.",
    }


@router.get("/health")
def health_check():
    forecast_status = get_forecasting_status()
    disease_checkpoint = SERVICE_ROOT / "models" / "disease" / "plant_disease_efficientnetb4.h5"
    disease_status = "checkpoint_present" if disease_checkpoint.is_file() else "unavailable"
    components = {
        "price_forecasting": forecast_status["status"],
        "disease_detection": disease_status,
        "chroma_rag": "not_probed",
    }
    degraded = forecast_status["status"] != "available" or disease_status == "unavailable"
    return {
        "status": "degraded" if degraded else "ready",
        "service": "AgriSense AI Microservice",
        "version": "2.0.0",
        "components": components,
        "details": {
            "price_forecasting": forecast_status,
            "disease_detection": {
                "status": disease_status,
                "checkpoint_path": str(disease_checkpoint.relative_to(SERVICE_ROOT)),
                "runtime_loaded": "not_probed",
            },
            "chroma_rag": "Use /api/rag/health for runtime diagnostics.",
        },
    }


@router.get("/markets")
def get_markets(state: Optional[str] = Query(None)):
    records = get_market_feed_records()
    if state:
        records = [row for row in records if str(row.get("state", "")).casefold() == state.casefold()]
    return sorted({str(row.get("market")).strip() for row in records if row.get("market")})


@router.get("/commodities")
def get_commodities():
    records = get_market_feed_records()
    return sorted({str(row.get("commodity")).strip() for row in records if row.get("commodity")})


@router.get("/prices")
def get_prices(
    commodity: Optional[str] = Query(None),
    market: Optional[str] = Query(None),
    state: Optional[str] = Query(None),
    limit: int = Query(50, ge=1, le=500),
):
    records = get_market_feed_records()
    if commodity:
        records = [row for row in records if str(row.get("commodity", "")).casefold() == commodity.casefold()]
    if market:
        records = [row for row in records if str(row.get("market", "")).casefold() == market.casefold()]
    if state:
        records = [row for row in records if str(row.get("state", "")).casefold() == state.casefold()]
    return records[:limit]


@router.post("/forecast", response_model=ForecastResponse)
def forecast_price(req: ForecastRequest):
    model_payload = load_forecast_model(req.commodity, req.horizon_days)
    if model_payload is None:
        raise HTTPException(
            status_code=503,
            detail="No validated market forecast model is available for this commodity and horizon.",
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
        validation_metrics_note="Offline validation metrics are aggregate benchmarks, not prediction intervals.",
    )


@router.post("/forecast/batch")
def batch_forecast(req: BatchForecastRequest):
    results = [forecast_price(item) for item in req.requests]
    return {"total": len(results), "forecasts": results}


@router.get("/models/metrics")
def get_model_metrics():
    """Return revalidated offline benchmark metrics, never the legacy synthetic-score report."""
    metrics_path = SERVICE_ROOT / "reports" / "forecasting_metrics_by_horizon.csv"
    if not metrics_path.is_file():
        return []
    try:
        df_eval = pd.read_csv(metrics_path)
    except Exception:
        logger.exception("Could not read revalidated forecasting benchmark metrics.")
        return []
    records = df_eval.to_dict(orient="records")
    for record in records:
        record["evaluation_scope"] = "offline_aggregate_benchmark"
        record["not_a_live_prediction"] = True
    return records
