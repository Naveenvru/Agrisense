"""Model definitions and trainer wrappers for the AgriSense forecasting framework.

Includes:
1. Baselines:
   - LastObservationBaseline
   - SeasonalNaiveBaseline
2. Tree GBDTs:
   - LightGBMTrainer
   - CatBoostTrainer
   - XGBoostTrainer
3. Deep Learning (PyTorch):
   - TemporalLSTM
   - TemporalGRU
"""

from __future__ import annotations

import logging
from typing import Any

import catboost as cb
import lightgbm as lgb
import numpy as np
import torch
import torch.nn as nn
import xgboost as xgb
from sklearn.linear_model import Ridge
from sklearn.metrics import mean_absolute_error, root_mean_squared_error

from .config import TrainingExperimentConfig

LOGGER = logging.getLogger("models")


def calculate_metrics(y_true: np.ndarray, y_pred: np.ndarray) -> dict[str, float]:
    y_true = np.asarray(y_true, dtype=np.float64)
    y_pred = np.asarray(y_pred, dtype=np.float64)
    n = len(y_true)
    if n == 0:
        return {"mae": 0.0, "rmse": 0.0, "wape": 0.0, "smape": 0.0, "r2": 0.0, "bias": 0.0, "n_samples": 0}

    errors = y_pred - y_true
    abs_errors = np.abs(errors)
    sum_true = np.sum(np.abs(y_true))

    mae = float(np.mean(abs_errors))
    rmse = float(np.sqrt(np.mean(errors ** 2)))
    wape = float((np.sum(abs_errors) / sum_true * 100.0) if sum_true > 0 else 0.0)

    denom = np.abs(y_true) + np.abs(y_pred)
    smape_vals = np.where(denom > 0, 2.0 * abs_errors / denom, 0.0)
    smape = float(np.mean(smape_vals) * 100.0)

    ss_res = np.sum(errors ** 2)
    ss_tot = np.sum((y_true - np.mean(y_true)) ** 2)
    r2 = float((1.0 - (ss_res / ss_tot)) if ss_tot > 0 else 0.0)
    bias = float(np.mean(errors))

    return {
        "mae": round(mae, 4),
        "rmse": round(rmse, 4),
        "wape": round(wape, 4),
        "smape": round(smape, 4),
        "r2": round(r2, 4),
        "bias": round(bias, 4),
        "n_samples": n,
    }


# ==========================================
# 1. BASELINE MODELS
# ==========================================
class LastObservationBaseline:
    def fit(self, X: np.ndarray, y: np.ndarray) -> LastObservationBaseline:
        return self

    def predict(self, X: np.ndarray) -> np.ndarray:
        # Assumes first column of X is the current modal_price (lag 0 / current)
        return X[:, 0]


class SeasonalNaiveBaseline:
    def __init__(self, seasonal_lag_col_idx: int = 1) -> None:
        # Default to lag_7 or seasonal lag
        self.lag_idx = seasonal_lag_col_idx

    def fit(self, X: np.ndarray, y: np.ndarray) -> SeasonalNaiveBaseline:
        return self

    def predict(self, X: np.ndarray) -> np.ndarray:
        # If matrix has enough columns, use seasonal lag, fallback to lag 0 on NaN
        if X.shape[1] > self.lag_idx:
            pred = X[:, self.lag_idx].copy()
            nan_mask = np.isnan(pred)
            if nan_mask.any():
                pred[nan_mask] = X[nan_mask, 0]
            return pred
        return X[:, 0]


class ARIMABaseline:
    """Autoregressive pooled benchmark fitting AR(p) on historical price lags."""
    def __init__(self, lag_indices: list[int] | None = None) -> None:
        self.lag_indices = lag_indices or [0, 1, 2, 3]
        self.model = Ridge(alpha=1.0)

    def _prepare_X(self, X: np.ndarray) -> np.ndarray:
        sub_X = X[:, [i for i in self.lag_indices if i < X.shape[1]]].copy()
        col0 = sub_X[:, 0:1]
        for c in range(sub_X.shape[1]):
            nan_mask = np.isnan(sub_X[:, c])
            if nan_mask.any():
                sub_X[nan_mask, c] = col0[nan_mask, 0]
        return np.nan_to_num(sub_X, nan=0.0)

    def fit(self, X: np.ndarray, y: np.ndarray) -> ARIMABaseline:
        sub_X = self._prepare_X(X)
        valid_y = ~np.isnan(y)
        self.model.fit(sub_X[valid_y], y[valid_y])
        return self

    def predict(self, X: np.ndarray) -> np.ndarray:
        sub_X = self._prepare_X(X)
        return self.model.predict(sub_X)


# ==========================================
# ENSEMBLE REGRESSORS
# ==========================================
class WeightedEnsembleRegressor:
    """Ensemble combining model predictions with inverse-MAE weights."""
    def __init__(self, weights: list[float] | None = None) -> None:
        self.weights = np.array(weights, dtype=np.float64) if weights is not None else None

    def fit_weights_from_maes(self, maes: list[float]) -> WeightedEnsembleRegressor:
        inv_maes = np.array([1.0 / max(m, 1e-4) for m in maes], dtype=np.float64)
        self.weights = inv_maes / np.sum(inv_maes)
        return self

    def predict(self, predictions_matrix: np.ndarray) -> np.ndarray:
        if self.weights is None:
            return np.mean(predictions_matrix, axis=1)
        return np.dot(predictions_matrix, self.weights)


class StackingEnsembleRegressor:
    """Stacking meta-learner using Ridge regression on validation predictions."""
    def __init__(self, alpha: float = 1.0) -> None:
        self.meta_learner = Ridge(alpha=alpha, positive=True)

    def fit(self, meta_X: np.ndarray, y_val: np.ndarray) -> StackingEnsembleRegressor:
        self.meta_learner.fit(meta_X, y_val)
        return self

    def predict(self, meta_X: np.ndarray) -> np.ndarray:
        return self.meta_learner.predict(meta_X)


# ==========================================
# 2. GRADIENT BOOSTING TRAINERS
# ==========================================
class LightGBMTrainer:
    def __init__(self, config: TrainingExperimentConfig) -> None:
        self.config = config
        self.params = {
            "objective": "regression",
            "metric": "mae",
            "boosting_type": "gbdt",
            "learning_rate": config.hyperparameters.get("learning_rate", 0.03),
            "num_leaves": config.hyperparameters.get("num_leaves", 31),
            "max_depth": config.hyperparameters.get("max_depth", 6),
            "subsample": config.hyperparameters.get("subsample", 0.8),
            "colsample_bytree": config.hyperparameters.get("colsample_bytree", 0.8),
            "random_state": config.random_seed,
            "verbose": -1,
            "n_jobs": 2,
        }
        self.n_estimators = config.hyperparameters.get("n_estimators", 500)
        self.early_stopping = config.hyperparameters.get("early_stopping_rounds", 50)
        self.model: lgb.Booster | None = None

    def train(
        self,
        X_train: np.ndarray,
        y_train: np.ndarray,
        X_val: np.ndarray,
        y_val: np.ndarray,
    ) -> dict[str, float]:
        train_data = lgb.Dataset(X_train, label=y_train)
        val_data = lgb.Dataset(X_val, label=y_val, reference=train_data)

        callbacks = [lgb.early_stopping(self.early_stopping, verbose=False)]
        self.model = lgb.train(
            self.params,
            train_data,
            num_boost_round=self.n_estimators,
            valid_sets=[val_data],
            callbacks=callbacks,
        )

        val_preds = self.predict(X_val)
        return {
            "mae": float(mean_absolute_error(y_val, val_preds)),
            "rmse": float(root_mean_squared_error(y_val, val_preds)),
        }

    def predict(self, X: np.ndarray) -> np.ndarray:
        if self.model is None:
            raise RuntimeError("Model has not been trained yet.")
        return self.model.predict(X)


class CatBoostTrainer:
    def __init__(self, config: TrainingExperimentConfig) -> None:
        self.config = config
        self.model = cb.CatBoostRegressor(
            iterations=config.hyperparameters.get("n_estimators", 500),
            learning_rate=config.hyperparameters.get("learning_rate", 0.03),
            depth=config.hyperparameters.get("max_depth", 6),
            loss_function="MAE",
            eval_metric="MAE",
            random_seed=config.random_seed,
            early_stopping_rounds=config.hyperparameters.get("early_stopping_rounds", 50),
            verbose=False,
            thread_count=2,
        )

    def train(
        self,
        X_train: np.ndarray,
        y_train: np.ndarray,
        X_val: np.ndarray,
        y_val: np.ndarray,
    ) -> dict[str, float]:
        self.model.fit(
            X_train,
            y_train,
            eval_set=(X_val, y_val),
            use_best_model=True,
            verbose=False,
        )
        val_preds = self.predict(X_val)
        return {
            "mae": float(mean_absolute_error(y_val, val_preds)),
            "rmse": float(root_mean_squared_error(y_val, val_preds)),
        }

    def predict(self, X: np.ndarray) -> np.ndarray:
        return self.model.predict(X)


class XGBoostTrainer:
    def __init__(self, config: TrainingExperimentConfig) -> None:
        self.config = config
        self.model = xgb.XGBRegressor(
            n_estimators=config.hyperparameters.get("n_estimators", 500),
            learning_rate=config.hyperparameters.get("learning_rate", 0.03),
            max_depth=config.hyperparameters.get("max_depth", 6),
            subsample=config.hyperparameters.get("subsample", 0.8),
            colsample_bytree=config.hyperparameters.get("colsample_bytree", 0.8),
            random_state=config.random_seed,
            early_stopping_rounds=config.hyperparameters.get("early_stopping_rounds", 50),
            eval_metric="mae",
            n_jobs=2,
        )

    def train(
        self,
        X_train: np.ndarray,
        y_train: np.ndarray,
        X_val: np.ndarray,
        y_val: np.ndarray,
    ) -> dict[str, float]:
        self.model.fit(
            X_train,
            y_train,
            eval_set=[(X_val, y_val)],
            verbose=False,
        )
        val_preds = self.predict(X_val)
        return {
            "mae": float(mean_absolute_error(y_val, val_preds)),
            "rmse": float(root_mean_squared_error(y_val, val_preds)),
        }

    def predict(self, X: np.ndarray) -> np.ndarray:
        return self.model.predict(X)


# ==========================================
# 3. DEEP LEARNING (PYTORCH)
# ==========================================
class TemporalLSTM(nn.Module):
    def __init__(self, input_dim: int, hidden_dim: int = 64, num_layers: int = 2, dropout: float = 0.2) -> None:
        super().__init__()
        self.lstm = nn.LSTM(
            input_size=input_dim,
            hidden_size=hidden_dim,
            num_layers=num_layers,
            dropout=dropout if num_layers > 1 else 0.0,
            batch_first=True,
        )
        self.fc = nn.Linear(hidden_dim, 1)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        out, _ = self.lstm(x)
        last_step = out[:, -1, :]
        return self.fc(last_step).squeeze(-1)


class TemporalGRU(nn.Module):
    def __init__(self, input_dim: int, hidden_dim: int = 64, num_layers: int = 2, dropout: float = 0.2) -> None:
        super().__init__()
        self.gru = nn.GRU(
            input_size=input_dim,
            hidden_size=hidden_dim,
            num_layers=num_layers,
            dropout=dropout if num_layers > 1 else 0.0,
            batch_first=True,
        )
        self.fc = nn.Linear(hidden_dim, 1)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        out, _ = self.gru(x)
        last_step = out[:, -1, :]
        return self.fc(last_step).squeeze(-1)

