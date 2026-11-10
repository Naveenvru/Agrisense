"""High-efficiency disk-backed manifest and feature loader using DuckDB and Polars.

Enforces:
- Memory safety: Never loads the full 15.37M dataset into RAM.
- Column projection: Loads only specified feature columns.
- Expanding window assembly: Automatically loads and purges the appropriate chronological shards.
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any, Iterator

import duckdb
import polars as pl

from .config import TargetDefinition, TrainingExperimentConfig, ValidationFold

LOGGER = logging.getLogger("manifest_loader")


class SplitManifestLoader:
    def __init__(self, data_root: Path, splits_version: str = "stage4-v1") -> None:
        self.data_root = Path(data_root)
        self.splits_root = self.data_root / "splits" / splits_version
        self.features_root = self.data_root / "features" / "stage3-v1"

    def get_manifest_dir(self, definition: TargetDefinition, commodity: str, horizon: int) -> Path:
        return (
            self.splits_root
            / f"target_definition={definition.value}"
            / f"commodity={commodity}"
            / f"horizon_days={horizon}"
        )

    def get_partition_files(
        self,
        definition: TargetDefinition,
        commodity: str,
        horizon: int,
        fold: ValidationFold,
        is_training: bool = True,
    ) -> tuple[list[Path], str | None]:
        """Returns the list of canonical partition parquet files and the purge date boundary."""
        manifest_dir = self.get_manifest_dir(definition, commodity, horizon)
        if not manifest_dir.exists():
            raise FileNotFoundError(f"Manifest directory not found: {manifest_dir}")

        if is_training:
            if fold == ValidationFold.FOLD_1:
                return [manifest_dir / "train_fold_1.parquet"], "2020-01-01"
            elif fold == ValidationFold.FOLD_2:
                return [
                    manifest_dir / "train_fold_1.parquet",
                    manifest_dir / "validation_fold_1.parquet",
                ], "2022-01-01"
            elif fold == ValidationFold.FOLD_3:
                return [
                    manifest_dir / "train_fold_1.parquet",
                    manifest_dir / "validation_fold_1.parquet",
                    manifest_dir / "validation_fold_2.parquet",
                ], "2024-01-01"
            elif fold == ValidationFold.FINAL_DEVELOPMENT or fold == ValidationFold.FINAL_HOLDOUT:
                return [
                    manifest_dir / "train_fold_1.parquet",
                    manifest_dir / "validation_fold_1.parquet",
                    manifest_dir / "validation_fold_2.parquet",
                    manifest_dir / "validation_fold_3.parquet",
                ], "2026-01-01"
        else:
            if fold == ValidationFold.FOLD_1:
                return [manifest_dir / "validation_fold_1.parquet"], None
            elif fold == ValidationFold.FOLD_2:
                return [manifest_dir / "validation_fold_2.parquet"], None
            elif fold == ValidationFold.FOLD_3:
                return [manifest_dir / "validation_fold_3.parquet"], None
            elif fold == ValidationFold.FINAL_HOLDOUT:
                return [manifest_dir / "final_holdout_2026.parquet"], None
            elif fold == ValidationFold.FINAL_DEVELOPMENT:
                return [manifest_dir / "validation_fold_3.parquet"], None

        raise ValueError(f"Invalid fold combination: {fold}, is_training={is_training}")

    def load_split_dataframe(
        self,
        config: TrainingExperimentConfig,
        is_training: bool = True,
        limit: int | None = None,
    ) -> pl.DataFrame:
        """Loads a bounded Polars DataFrame with projected columns and expanding window assembly."""
        files, purge_boundary = self.get_partition_files(
            definition=config.target_definition,
            commodity=config.commodity,
            horizon=config.horizon_days,
            fold=config.validation_fold,
            is_training=is_training,
        )

        for f in files:
            if not f.exists():
                raise FileNotFoundError(f"Required split file missing: {f}")

        con = duckdb.connect()
        try:
            con.execute("PRAGMA threads=2")
            con.execute("PRAGMA memory_limit='2GB'")

            file_list_sql = ", ".join(f"'{str(f).replace(chr(92), '/')}'" for f in files)
            feature_file = str(
                self.features_root / f"commodity={config.commodity}.parquet"
            ).replace("\\", "/")

            purge_filter = f"AND m.target_date < DATE '{purge_boundary}'" if purge_boundary else ""
            limit_clause = f"LIMIT {limit}" if limit else ""

            # Selected feature projection
            feature_cols = [f"f.{c}" for c in config.feature_columns if c not in ["source_file", "source_row"]]
            feature_projection = ", ".join(feature_cols)

            query = f"""
            SELECT
              m.feature_date,
              m.target_date,
              m.target_value,
              m.target_offset_days,
              m.source_record_hash,
              {feature_projection}
            FROM read_parquet([{file_list_sql}]) m
            JOIN read_parquet('{feature_file}') f
              ON m.source_file = f.source_file AND m.source_row = f.source_row
            WHERE 1=1 {purge_filter}
            ORDER BY m.feature_date
            {limit_clause}
            """

            arrow_table = con.sql(query).to_arrow_table()
            return pl.from_arrow(arrow_table)
        finally:
            con.close()

    def get_manifest_row_count(
        self,
        definition: TargetDefinition,
        commodity: str,
        horizon: int,
        fold: ValidationFold,
        is_training: bool = True,
    ) -> int:
        files, purge_boundary = self.get_partition_files(
            definition=definition, commodity=commodity, horizon=horizon, fold=fold, is_training=is_training
        )
        con = duckdb.connect()
        try:
            file_list_sql = ", ".join(f"'{str(f).replace(chr(92), '/')}'" for f in files)
            purge_filter = f"WHERE target_date < DATE '{purge_boundary}'" if purge_boundary else ""
            count = con.execute(f"SELECT count(*) FROM read_parquet([{file_list_sql}]) {purge_filter}").fetchone()[0]
            return count
        finally:
            con.close()

