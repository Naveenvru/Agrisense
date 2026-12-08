"""Phase 2 & 3 Comprehensive Dataset Audit for AgriSense Crop Intelligence."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any, Dict, List

import numpy as np
import pandas as pd

BASE_DIR = Path("ai-service/AgriSense_Crop_Intelligence")
RAW_DRIVE_DIR = BASE_DIR / "datasets" / "raw" / "drive"
EXT_DIR = BASE_DIR / "datasets" / "external"
REPORT_DIR = BASE_DIR / "reports" / "dataset_audit"
REPORT_DIR.mkdir(parents=True, exist_ok=True)


def discover_tabular_files(root: Path) -> List[Path]:
    files: List[Path] = []
    if not root.exists():
        return files
    for p in sorted(root.rglob("*")):
        if p.is_file() and p.suffix.lower() in {".csv", ".xlsx", ".xls", ".parquet"}:
            files.append(p)
    return files


def load_frame(path: Path) -> pd.DataFrame:
    suf = path.suffix.lower()
    if suf == ".csv":
        return pd.read_csv(path, low_memory=False)
    if suf in {".xlsx", ".xls"}:
        return pd.read_excel(path)
    if suf == ".parquet":
        return pd.read_parquet(path)
    raise ValueError(f"Unsupported format: {path}")


def iqr_outlier_count(series: pd.Series) -> int:
    if pd.api.types.is_bool_dtype(series):
        return 0
    s = pd.to_numeric(series, errors="coerce").dropna().astype(float)
    if len(s) < 8:
        return 0
    q1, q3 = s.quantile(0.25), s.quantile(0.75)
    iqr = q3 - q1
    if iqr <= 0:
        return 0
    return int(((s < q1 - 1.5 * iqr) | (s > q3 + 1.5 * iqr)).sum())


def audit_file(path: Path, role: str) -> Dict[str, Any]:
    size_bytes = path.stat().st_size
    df = load_frame(path)
    df.columns = [str(c).strip() for c in df.columns]

    missing = {col: int(df[col].isna().sum()) for col in df.columns if df[col].isna().sum() > 0}
    dtypes = {col: str(df[col].dtype) for col in df.columns}
    dup_count = int(df.duplicated().sum())

    numeric_stats: Dict[str, Any] = {}
    outliers: Dict[str, int] = {}
    for col in df.columns:
        if pd.api.types.is_numeric_dtype(df[col]) and not pd.api.types.is_bool_dtype(df[col]):
            s = pd.to_numeric(df[col], errors="coerce").dropna().astype(float)
            if len(s) > 0:
                numeric_stats[col] = {
                    "min": round(float(s.min()), 4),
                    "mean": round(float(s.mean()), 4),
                    "median": round(float(s.median()), 4),
                    "max": round(float(s.max()), 4),
                    "std": round(float(s.std()), 4) if len(s) > 1 else 0.0,
                }
                oc = iqr_outlier_count(s)
                if oc > 0:
                    outliers[col] = oc

    # Heuristic target, geo, date, and uniformity/synthetic detection
    lower_cols = {c.lower(): c for c in df.columns}
    geo_cols = [c for c in df.columns if any(k in c.lower() for k in ("state", "district", "region", "location", "lat", "lon"))]
    date_cols = [c for c in df.columns if any(k in c.lower() for k in ("date", "year", "month", "season"))]
    candidate_targets = [
        c for c in df.columns
        if any(k in c.lower() for k in ("crop", "label", "yield", "fertilizer", "irrigation", "target"))
    ]

    class_distributions: Dict[str, Dict[str, int]] = {}
    for tc in candidate_targets:
        if df[tc].dtype == "object" or str(df[tc].dtype) == "category" or df[tc].nunique() <= 80:
            vc = df[tc].astype(str).value_counts().head(25)
            class_distributions[tc] = {str(k): int(v) for k, v in vc.items()}

    geo_coverage: Dict[str, Any] = {}
    for gc in geo_cols:
        geo_coverage[gc] = {
            "nunique": int(df[gc].nunique(dropna=True)),
            "sample_values": [str(x) for x in df[gc].dropna().unique()[:10]],
        }

    date_coverage: Dict[str, Any] = {}
    for dc in date_cols:
        if pd.api.types.is_numeric_dtype(df[dc]):
            s = pd.to_numeric(df[dc], errors="coerce").dropna()
            if len(s) > 0:
                date_coverage[dc] = {"min": int(s.min()), "max": int(s.max()), "nunique": int(s.nunique())}
        else:
            date_coverage[dc] = {
                "nunique": int(df[dc].nunique(dropna=True)),
                "sample_values": [str(x) for x in df[dc].dropna().unique()[:8]],
            }

    return {
        "file_path": str(path),
        "file_name": path.name,
        "dataset_group": role,
        "format": path.suffix.lower().lstrip("."),
        "size_bytes": size_bytes,
        "num_records": int(len(df)),
        "num_columns": int(len(df.columns)),
        "columns": list(df.columns),
        "dtypes": dtypes,
        "missing_values": missing,
        "duplicate_rows": dup_count,
        "numeric_summary": numeric_stats,
        "iqr_outlier_counts": outliers,
        "candidate_targets": candidate_targets,
        "class_distributions_top25": class_distributions,
        "geographic_columns": geo_coverage,
        "temporal_season_columns": date_coverage,
    }


def main() -> None:
    report: Dict[str, Any] = {"datasets": []}
    for f in discover_tabular_files(RAW_DRIVE_DIR):
        report["datasets"].append(audit_file(f, "google_drive_supplied"))
    for f in discover_tabular_files(EXT_DIR):
        report["datasets"].append(audit_file(f, "public_external"))

    out_path = REPORT_DIR / "complete_dataset_audit.json"
    out_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"Audited {len(report['datasets'])} dataset files -> {out_path}")
    for d in report["datasets"]:
        print(
            f"- [{d['dataset_group']}] {d['file_name']}: rows={d['num_records']} cols={d['num_columns']} "
            f"dups={d['duplicate_rows']} missing_cols={len(d['missing_values'])} targets={d['candidate_targets']}"
        )


if __name__ == "__main__":
    main()
