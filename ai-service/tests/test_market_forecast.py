from datetime import date, timedelta

import numpy as np
import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from api.routes import market


class StubModel:
    def __init__(self, prediction: float):
        self.prediction = prediction
        self.input = None

    def predict(self, features):
        self.input = features
        return np.asarray([self.prediction])


def make_request(**overrides):
    latest = date.today() - timedelta(days=1)
    payload = {
        "commodity": "Tomato",
        "market": "Bengaluru",
        "state": "Karnataka",
        "price_unit": "Quintal",
        "history": [
            {
                "observation_date": (latest - timedelta(days=30 - index)).isoformat(),
                "modal_price": 1400 + index,
            }
            for index in range(31)
        ],
        "horizon_days": 7,
    }
    payload.update(overrides)
    return market.ForecastRequest(**payload)


def test_forecast_uses_registered_model_output_and_actual_history(monkeypatch):
    model = StubModel(1512.345)
    metadata = {
        "model_id": "tomato_exact_calendar_day_h7_lightgbm_v1",
        "model_family": "lightgbm",
        "mae": 208.2666,
        "wape": 15.2698,
        "r2": 0.7706,
    }
    monkeypatch.setattr(market, "load_forecast_model", lambda commodity, horizon: {
        "model": model,
        "metadata": metadata,
    })

    response = market.forecast_price(make_request())

    assert response.projected_price == 1512.35
    assert response.current_modal_price == 1430
    assert response.forecast_target_date == date.today() + timedelta(days=6)
    assert response.model_id == metadata["model_id"]
    assert response.validation_mae == metadata["mae"]
    assert response.prediction_source == "validated_lightgbm"
    assert model.input.shape == (1, len(market.FEATURE_COLUMNS))
    assert not hasattr(response, "daily_trajectory")
    assert not hasattr(response, "confidence_interval_95")


def test_forecast_does_not_fallback_when_model_is_unavailable(monkeypatch):
    monkeypatch.setattr(market, "load_forecast_model", lambda commodity, horizon: None)

    with pytest.raises(HTTPException) as error:
        market.forecast_price(make_request())

    assert error.value.status_code == 503


def test_model_loader_declines_registry_entries_with_nonpositive_r2(monkeypatch):
    monkeypatch.setattr(market, "MODEL_REGISTRY", [{
        "commodity": "onion",
        "target_definition": "exact_calendar_day",
        "horizon_days": 7,
        "model_family": "lightgbm",
        "feature_group": "exp_b_price_calendar",
        "status": "VALIDATED",
        "r2": -1.75,
        "mae": 2049,
    }])
    monkeypatch.setattr(market, "LOADED_MODELS", {})

    assert market.load_forecast_model("Onion", 7) is None


def test_forecast_rejects_stale_observations(monkeypatch):
    model = StubModel(1500)
    monkeypatch.setattr(market, "load_forecast_model", lambda commodity, horizon: {
        "model": model,
        "metadata": {
            "model_id": "tomato_exact_calendar_day_h7_lightgbm_v1",
            "model_family": "lightgbm",
            "mae": 208.2666,
            "wape": 15.2698,
            "r2": 0.7706,
        },
    })
    stale_latest = date.today() - timedelta(days=31)
    request = make_request(history=[
        {
            "observation_date": (stale_latest - timedelta(days=30 - index)).isoformat(),
            "modal_price": 1400 + index,
        }
        for index in range(31)
    ])

    with pytest.raises(HTTPException) as error:
        market.forecast_price(request)

    assert error.value.status_code == 503


def test_forecast_rejects_missing_or_incompatible_history():
    with pytest.raises(ValidationError):
        make_request(history=make_request().history[:30])

    with pytest.raises(ValidationError):
        make_request(price_unit="Kilogram")

    with pytest.raises(ValidationError):
        make_request(history=[*make_request().history[:-1], make_request().history[-2]])


def test_forecast_rejects_non_positive_model_output(monkeypatch):
    monkeypatch.setattr(market, "load_forecast_model", lambda commodity, horizon: {
        "model": StubModel(-1),
        "metadata": {
            "model_id": "tomato_exact_calendar_day_h7_lightgbm_v1",
            "model_family": "lightgbm",
            "mae": 208.2666,
            "wape": 15.2698,
            "r2": 0.7706,
        },
    })

    with pytest.raises(HTTPException) as error:
        market.forecast_price(make_request())

    assert error.value.status_code == 503
