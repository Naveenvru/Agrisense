"""Configuration models and settings for the AgriSense ML Training Orchestrator."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from enum import Enum
import os
from pathlib import Path
from typing import Any


def _configured_storage_path(variable: str, default: str) -> Path:
    configured = Path(os.getenv(variable) or default).expanduser()
    if configured.is_absolute():
        return configured
    service_root = Path(__file__).resolve().parents[2]
    return service_root / configured


class TargetDefinition(str, Enum):
    EXACT_CALENDAR_DAY = "exact_calendar_day"
    TOLERANCE_CALENDAR_DAY = "tolerance_calendar_day"
    NEXT_OBSERVATION = "next_observation"


class ModelFamily(str, Enum):
    LAST_OBSERVATION = "last_observation"
    SEASONAL_NAIVE = "seasonal_naive"
    LIGHTGBM = "lightgbm"
    CATBOOST = "catboost"
    XGBOOST = "xgboost"
    LSTM = "lstm"
    GRU = "gru"


class ValidationFold(str, Enum):
    FOLD_1 = "fold_1"  # Train: 2001-2019, Val: 2020-2021
    FOLD_2 = "fold_2"  # Train: 2001-2021, Val: 2022-2023
    FOLD_3 = "fold_3"  # Train: 2001-2023, Val: 2024-2025
    FINAL_DEVELOPMENT = "final_development"  # Train: 2001-2025
    FINAL_HOLDOUT = "final_holdout"  # 2026 Holdout evaluation


@dataclass
class HardwareConfig:
    device: str = "cuda"  # "cuda" or "cpu"
    gpu_name: str | None = None
    vram_total_gb: float = 16.0
    vram_reserve_limit_gb: float = 12.0  # Conservative T4 limit
    pin_memory: bool = True
    num_workers: int = 2
    batch_size: int = 256
    mixed_precision: bool = True


@dataclass
class StorageConfig:
    # Mount private Drive in Colab, then set AGRISENSE_ARTIFACT_ROOT. Local defaults
    # are portable and do not assume a username, drive letter, or Colab layout.
    drive_root: Path = field(default_factory=lambda: _configured_storage_path(
        "AGRISENSE_ARTIFACT_ROOT", "artifacts/agrisense"
    ))
    local_staging_root: Path = field(default_factory=lambda: _configured_storage_path(
        "AGRISENSE_LOCAL_STAGING_ROOT", ".agrisense-runtime"
    ))
    use_local_staging: bool = True  # Copies current shard to local fast SSD if space permits

    datasets_features: Path = field(default_factory=lambda: Path("datasets/stage3_features"))
    datasets_splits: Path = field(default_factory=lambda: Path("datasets/stage4_splits"))
    checkpoints: Path = field(default_factory=lambda: Path("checkpoints"))
    trained_models: Path = field(default_factory=lambda: Path("trained_models"))
    evaluation: Path = field(default_factory=lambda: Path("evaluation"))
    logs: Path = field(default_factory=lambda: Path("logs"))
    configuration: Path = field(default_factory=lambda: Path("configuration"))

    def resolve_drive_path(self, relative: Path) -> Path:
        return self.drive_root / relative

    def resolve_staging_path(self, relative: Path) -> Path:
        return self.local_staging_root / relative

    def ensure_directories(self) -> None:
        subdirs = [
            self.datasets_features,
            self.datasets_splits,
            self.checkpoints,
            self.trained_models,
            self.evaluation,
            self.logs,
            self.configuration,
            Path("experiments/baselines"),
            Path("experiments/lightgbm"),
            Path("experiments/catboost"),
            Path("experiments/xgboost"),
            Path("experiments/lstm"),
            Path("experiments/gru"),
        ]
        for sub in subdirs:
            (self.drive_root / sub).mkdir(parents=True, exist_ok=True)
            if self.use_local_staging:
                (self.local_staging_root / sub).mkdir(parents=True, exist_ok=True)


@dataclass
class TrainingExperimentConfig:
    # Target & Domain
    commodity: str = "potato"  # paddy, wheat, potato, onion, tomato
    horizon_days: int = 1  # 1, 7, 14, 30, 60
    target_definition: TargetDefinition = TargetDefinition.EXACT_CALENDAR_DAY
    validation_fold: ValidationFold = ValidationFold.FOLD_1

    # Model Configuration
    model_family: ModelFamily = ModelFamily.LIGHTGBM
    random_seed: int = 42

    # Selected Features (Default core temporal feature subset)
    feature_columns: list[str] = field(default_factory=lambda: [
        "modal_price", "lag_1", "lag_2", "lag_3", "lag_7", "lag_14", "lag_30",
        "rolling_mean_7", "rolling_mean_14", "rolling_mean_30",
        "rolling_std_7", "rolling_std_14", "rolling_std_30",
        "rolling_min_7", "rolling_min_14", "rolling_max_7", "rolling_max_14",
        "day_of_week", "day_of_year", "month", "quarter", "year",
        "seasonal_monsoon_indicator", "market_day_mean", "daily_price_change"
    ])

    # Model Hyperparameters (Conservative defaults for T4 memory management)
    hyperparameters: dict[str, Any] = field(default_factory=lambda: {
        "n_estimators": 500,
        "learning_rate": 0.03,
        "max_depth": 6,
        "num_leaves": 31,
        "subsample": 0.8,
        "colsample_bytree": 0.8,
        "early_stopping_rounds": 50,
    })

    # Deep learning specific
    sequence_length: int = 30
    hidden_dim: int = 64
    num_layers: int = 2
    dropout: float = 0.2
    epochs: int = 20
    learning_rate: float = 1e-3

    # Storage and Hardware
    hardware: HardwareConfig = field(default_factory=HardwareConfig)
    storage: StorageConfig = field(default_factory=StorageConfig)

    # Manifest metadata
    manifest_version: str = "stage4-v1"

    def experiment_id(self) -> str:
        return (
            f"{self.commodity}_h{self.horizon_days}_{self.target_definition.value}_"
            f"{self.model_family.value}_{self.validation_fold.value}_seed{self.random_seed}"
        )

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

