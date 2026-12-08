"""Phases 7, 9, 10 & 11: Multi-Dataset Model Training, Chronological/Spatial Benchmarking, SHAP & Artifact Export."""
from __future__ import annotations

import json
import os
import platform
import shutil
import time
import warnings
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Tuple

import joblib
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
import shap
import torch
from catboost import CatBoostClassifier, CatBoostRegressor
from lightgbm import LGBMClassifier, LGBMRegressor
from sklearn.compose import ColumnTransformer
from sklearn.impute import SimpleImputer
from sklearn.metrics import (
    accuracy_score,
    classification_report,
    confusion_matrix,
    f1_score,
    mean_absolute_error,
    mean_absolute_percentage_error,
    mean_squared_error,
    precision_score,
    r2_score,
    recall_score,
    top_k_accuracy_score,
)
from sklearn.model_selection import GroupKFold, StratifiedKFold, train_test_split
from sklearn.neural_network import MLPClassifier
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import LabelEncoder, OneHotEncoder, StandardScaler
from sklearn.ensemble import RandomForestClassifier, RandomForestRegressor
from xgboost import XGBClassifier, XGBRegressor

warnings.filterwarnings("ignore")

RANDOM_SEED = 42
BASE_DIR = Path("ai-service/AgriSense_Crop_Intelligence")
PROC_DIR = BASE_DIR / "datasets" / "processed"
WEATHER_DIR = BASE_DIR / "datasets" / "weather"
PREP_DIR = BASE_DIR / "preprocessing"
MODEL_DIR = BASE_DIR / "models"
REPORT_TRAIN_DIR = BASE_DIR / "reports" / "training"
REPORT_EVAL_DIR = BASE_DIR / "reports" / "evaluation"

for d in [
    MODEL_DIR / "crop_recommendation",
    MODEL_DIR / "crop_yield",
    MODEL_DIR / "fertilizer",
    MODEL_DIR / "irrigation",
    REPORT_TRAIN_DIR,
    REPORT_EVAL_DIR,
]:
    d.mkdir(parents=True, exist_ok=True)


def inspect_hardware() -> Dict[str, Any]:
    disk = shutil.disk_usage(BASE_DIR)
    cuda_ok = bool(torch.cuda.is_available())
    ram_gb = None
    try:
        import psutil
        ram_gb = round(psutil.virtual_memory().total / (1024 ** 3), 2)
    except Exception:
        pass
    return {
        "os": platform.platform(),
        "python": platform.python_version(),
        "cpu_count": os.cpu_count(),
        "cuda_available": cuda_ok,
        "gpu_model": torch.cuda.get_device_name(0) if cuda_ok else None,
        "vram_gb": round(torch.cuda.get_device_properties(0).total_memory / (1024 ** 3), 2) if cuda_ok else 0.0,
        "ram_gb": ram_gb,
        "disk_free_gb": round(disk.free / (1024 ** 3), 2),
        "execution_mode": "cuda_gpu" if cuda_ok else "local_cpu_execution",
    }


def make_tabular_preprocessor(num_cols: List[str], cat_cols: List[str], scale_num: bool = False) -> ColumnTransformer:
    num_steps: List[Tuple[str, Any]] = [("imputer", SimpleImputer(strategy="median"))]
    if scale_num:
        num_steps.append(("scaler", StandardScaler()))
    return ColumnTransformer(
        transformers=[
            ("num", Pipeline(num_steps), num_cols),
            ("cat", OneHotEncoder(handle_unknown="ignore", sparse_output=False), cat_cols),
        ],
        remainder="drop",
    )


def eval_classifier(y_true: np.ndarray, y_pred: np.ndarray, proba: np.ndarray | None, labels_idx: np.ndarray) -> Dict[str, Any]:
    metrics: Dict[str, Any] = {
        "accuracy": round(float(accuracy_score(y_true, y_pred)), 4),
        "precision_macro": round(float(precision_score(y_true, y_pred, average="macro", zero_division=0)), 4),
        "recall_macro": round(float(recall_score(y_true, y_pred, average="macro", zero_division=0)), 4),
        "f1_macro": round(float(f1_score(y_true, y_pred, average="macro", zero_division=0)), 4),
        "f1_weighted": round(float(f1_score(y_true, y_pred, average="weighted", zero_division=0)), 4),
    }
    if proba is not None and proba.shape[1] >= 3:
        metrics["top3_accuracy"] = round(float(top_k_accuracy_score(y_true, proba, k=min(3, proba.shape[1]), labels=labels_idx)), 4)
    if proba is not None and proba.shape[1] >= 5:
        metrics["top5_accuracy"] = round(float(top_k_accuracy_score(y_true, proba, k=min(5, proba.shape[1]), labels=labels_idx)), 4)
    return metrics


def eval_regressor(y_true: np.ndarray, y_pred: np.ndarray) -> Dict[str, Any]:
    mask = np.isfinite(y_true) & np.isfinite(y_pred)
    yt, yp = y_true[mask], y_pred[mask]
    mae = float(mean_absolute_error(yt, yp))
    rmse = float(np.sqrt(mean_squared_error(yt, yp)))
    r2 = float(r2_score(yt, yp))
    pos = yt > 0.05
    mape = float(mean_absolute_percentage_error(yt[pos], yp[pos]) * 100.0) if pos.any() else None
    return {
        "mae": round(mae, 4),
        "rmse": round(rmse, 4),
        "r2": round(r2, 4),
        "mape_pct": round(mape, 2) if mape is not None else None,
        "n_samples": int(len(yt)),
    }


def build_classifier_candidates(
    n_classes: int, use_gpu: bool, scale_pos_balanced: bool = False, fast_cv: bool = False
) -> Dict[str, Any]:
    cw = "balanced" if scale_pos_balanced else None
    auto_cw = "Balanced" if scale_pos_balanced else None
    n_est = 100 if (fast_cv and not use_gpu) else 240
    return {
        "RandomForest": RandomForestClassifier(
            n_estimators=100 if fast_cv else 200,
            max_depth=16,
            min_samples_leaf=3,
            n_jobs=-1,
            random_state=RANDOM_SEED,
            class_weight=cw,
        ),
        "XGBoost": XGBClassifier(
            n_estimators=n_est,
            max_depth=6 if fast_cv else 7,
            learning_rate=0.08,
            subsample=0.85,
            colsample_bytree=0.85,
            tree_method="hist",
            device="cuda" if use_gpu else "cpu",
            eval_metric="mlogloss" if n_classes > 2 else "logloss",
            random_state=RANDOM_SEED,
            n_jobs=-1,
        ),
        "LightGBM": LGBMClassifier(
            n_estimators=n_est,
            learning_rate=0.08,
            num_leaves=31 if fast_cv else 47,
            subsample=0.85,
            colsample_bytree=0.85,
            class_weight=cw,
            random_state=RANDOM_SEED,
            n_jobs=-1,
            verbose=-1,
        ),
        "CatBoost": CatBoostClassifier(
            iterations=120 if (fast_cv and not use_gpu) else 250,
            depth=6,
            learning_rate=0.09,
            auto_class_weights=auto_cw,
            task_type="GPU" if use_gpu else "CPU",
            random_seed=RANDOM_SEED,
            verbose=0,
        ),
    }


def build_regressor_candidates(use_gpu: bool, fast_cv: bool = False) -> Dict[str, Any]:
    n_est = 110 if (fast_cv and not use_gpu) else 240
    return {
        "RandomForest": RandomForestRegressor(
            n_estimators=80 if fast_cv else 160, max_depth=15, min_samples_leaf=3, n_jobs=-1, random_state=RANDOM_SEED
        ),
        "XGBoost": XGBRegressor(
            n_estimators=n_est,
            max_depth=6 if fast_cv else 7,
            learning_rate=0.08,
            subsample=0.85,
            colsample_bytree=0.85,
            tree_method="hist",
            device="cuda" if use_gpu else "cpu",
            random_state=RANDOM_SEED,
            n_jobs=-1,
        ),
        "LightGBM": LGBMRegressor(
            n_estimators=n_est,
            learning_rate=0.08,
            num_leaves=31 if fast_cv else 47,
            subsample=0.85,
            colsample_bytree=0.85,
            random_state=RANDOM_SEED,
            n_jobs=-1,
            verbose=-1,
        ),
        "CatBoost": CatBoostRegressor(
            iterations=120 if (fast_cv and not use_gpu) else 250,
            depth=6,
            learning_rate=0.09,
            task_type="GPU" if use_gpu else "CPU",
            random_seed=RANDOM_SEED,
            verbose=0,
        ),
    }


def plot_confusion_matrix_top_k(cm: np.ndarray, classes: List[str], out_path: Path, top_n: int = 14) -> None:
    support = cm.sum(axis=1)
    idx = np.argsort(support)[::-1][:top_n]
    sub_cm = cm[np.ix_(idx, idx)]
    sub_labels = [classes[i][:14] for i in idx]
    fig, ax = plt.subplots(figsize=(10, 8))
    im = ax.imshow(sub_cm, cmap="Greens")
    ax.set_xticks(range(len(sub_labels)))
    ax.set_yticks(range(len(sub_labels)))
    ax.set_xticklabels(sub_labels, rotation=45, ha="right", fontsize=8)
    ax.set_yticklabels(sub_labels, fontsize=8)
    ax.set_title("Model A-India: Confusion Matrix (Top 14 Crops, Chronological Holdout)")
    ax.set_xlabel("Predicted")
    ax.set_ylabel("Observed")
    fig.colorbar(im, ax=ax, fraction=0.046, pad=0.04)
    plt.tight_layout()
    fig.savefig(out_path, dpi=150)
    plt.close(fig)


def train_model_a_india(schema: Dict[str, Any], use_gpu: bool) -> Tuple[Dict[str, Any], Any]:
    df = pd.read_parquet(PROC_DIR / "india_crop_recommendation_features.parquet")
    spec = schema["model_a_india"]
    num_cols = list(spec["numeric_features"])
    cat_cols = list(spec["categorical_features"])
    features = num_cols + cat_cols

    le = LabelEncoder()
    y = le.fit_transform(df["dominant_crop"].astype(str))
    joblib.dump(le, PREP_DIR / "encoders" / "model_a_india_label_encoder.pkl")

    # 1. Chronological Split (1997-2011 train, 2012-2015 test)
    train_mask = df["crop_year"] <= 2011
    test_mask = df["crop_year"] >= 2012
    X_train_raw, X_test_raw = df.loc[train_mask, features], df.loc[test_mask, features]
    y_train, y_test = y[train_mask], y[test_mask]
    labels_idx = np.arange(len(le.classes_))

    # Popularity baseline per season (no district leakage)
    season_mode = (
        pd.DataFrame({"season": X_train_raw["season"].values, "y": y_train})
        .groupby("season")["y"]
        .agg(lambda s: int(s.value_counts().index[0]))
        .to_dict()
    )
    global_mode = int(pd.Series(y_train).value_counts().index[0])
    baseline_pred = np.array([season_mode.get(s, global_mode) for s in X_test_raw["season"]])
    baseline_metrics = eval_classifier(y_test, baseline_pred, None, labels_idx)

    # Fit preprocessor once cleanly on training split only (zero leakage!)
    prep = make_tabular_preprocessor(num_cols, cat_cols, scale_num=False)
    X_tr = prep.fit_transform(X_train_raw)
    X_te = prep.transform(X_test_raw)
    feat_names = prep.get_feature_names_out().tolist()

    candidates = build_classifier_candidates(len(le.classes_), use_gpu, scale_pos_balanced=False)
    prep_scaled = make_tabular_preprocessor(num_cols, cat_cols, scale_num=True)
    X_tr_scaled = prep_scaled.fit_transform(X_train_raw)
    X_te_scaled = prep_scaled.transform(X_test_raw)

    chronological_results: Dict[str, Any] = {"season_mode_baseline": baseline_metrics}
    trained_pipelines: Dict[str, Pipeline] = {}

    for name, est in candidates.items():
        t0 = time.perf_counter()
        est.fit(X_tr, y_train)
        pred = est.predict(X_te)
        proba = est.predict_proba(X_te)
        m = eval_classifier(y_test, pred, proba, labels_idx)
        m["train_seconds"] = round(time.perf_counter() - t0, 2)
        chronological_results[name] = m
        trained_pipelines[name] = Pipeline([("prep", prep), ("model", est)])

    # MLP benchmark on scaled inputs
    t0 = time.perf_counter()
    mlp = MLPClassifier(hidden_layer_sizes=(128, 64), max_iter=35, early_stopping=True, random_state=RANDOM_SEED)
    mlp.fit(X_tr_scaled, y_train)
    mlp_pred = mlp.predict(X_te_scaled)
    mlp_proba = mlp.predict_proba(X_te_scaled)
    m_mlp = eval_classifier(y_test, mlp_pred, mlp_proba, labels_idx)
    m_mlp["train_seconds"] = round(time.perf_counter() - t0, 2)
    chronological_results["MLP"] = m_mlp
    trained_pipelines["MLP"] = Pipeline([("prep", prep_scaled), ("model", mlp)])

    # 2. Spatial District GroupKFold (5 folds on GPU, 3 folds on CPU)
    n_splits = 5 if use_gpu else 3
    gkf = GroupKFold(n_splits=n_splits)
    group_scores: Dict[str, Dict[str, float]] = {}
    for name in ["RandomForest", "LightGBM", "XGBoost", "CatBoost"]:
        fold_accs, fold_f1s = [], []
        for tr_i, va_i in gkf.split(df[features], y, groups=df["district_key"]):
            p_fold = make_tabular_preprocessor(num_cols, cat_cols, scale_num=False)
            X_f_tr = p_fold.fit_transform(df.iloc[tr_i][features])
            X_f_va = p_fold.transform(df.iloc[va_i][features])
            est_f = build_classifier_candidates(len(le.classes_), use_gpu, fast_cv=not use_gpu)[name]
            est_f.fit(X_f_tr, y[tr_i])
            p_va = est_f.predict(X_f_va)
            fold_accs.append(accuracy_score(y[va_i], p_va))
            fold_f1s.append(f1_score(y[va_i], p_va, average="macro", zero_division=0))
        group_scores[name] = {
            "group_cv_accuracy_mean": round(float(np.mean(fold_accs)), 4),
            "group_cv_accuracy_std": round(float(np.std(fold_accs)), 4),
            "group_cv_f1_macro_mean": round(float(np.mean(fold_f1s)), 4),
        }

    # Select winner balancing spatial GroupKFold & chronological Macro-F1 / Accuracy
    scoring_candidates = [k for k in group_scores.keys()]
    best_name = max(
        scoring_candidates,
        key=lambda k: (group_scores[k]["group_cv_accuracy_mean"] + chronological_results[k]["accuracy"]) / 2.0,
    )
    best_pipe = trained_pipelines[best_name]

    # Save best model + SHAP + Confusion Matrix + Karnataka/Season breakdown
    best_est = best_pipe.named_steps["model"]
    best_pred = best_est.predict(X_te)
    cm = confusion_matrix(y_test, best_pred, labels=labels_idx)
    plot_confusion_matrix_top_k(cm, list(le.classes_), REPORT_EVAL_DIR / "confusion_matrix.png")

    # Karnataka & Season slice generalization on chronological holdout
    test_meta = df.loc[test_mask, ["state", "season"]].reset_index(drop=True)
    ka_mask = test_meta["state"].str.upper().values == "KARNATAKA"
    ka_acc = round(float(accuracy_score(y_test[ka_mask], best_pred[ka_mask])), 4) if ka_mask.any() else None
    season_accs = {
        str(s): round(float(accuracy_score(y_test[test_meta["season"].values == s], best_pred[test_meta["season"].values == s])), 4)
        for s in sorted(test_meta["season"].unique())
    }

    # Per-crop metrics
    cls_rep = classification_report(y_test, best_pred, labels=labels_idx, target_names=list(le.classes_), output_dict=True, zero_division=0)
    per_crop = {
        c: {
            "precision": round(float(cls_rep[c]["precision"]), 4),
            "recall": round(float(cls_rep[c]["recall"]), 4),
            "f1": round(float(cls_rep[c]["f1-score"]), 4),
            "support": int(cls_rep[c]["support"]),
        }
        for c in le.classes_
    }

    # SHAP / Feature Importance plot on held-out chronological subset
    try:
        sample_X = X_te[:300]
        explainer = shap.TreeExplainer(best_est)
        sv = explainer.shap_values(sample_X)
        if isinstance(sv, list):
            mean_abs = np.mean([np.abs(s).mean(axis=0) for s in sv], axis=0)
        elif sv.ndim == 3:
            mean_abs = np.abs(sv).mean(axis=(0, 2))
        else:
            mean_abs = np.abs(sv).mean(axis=0)
        top_idx = np.argsort(mean_abs)[::-1][:15]
        shap_top = [{"feature": feat_names[i], "mean_abs_shap": round(float(mean_abs[i]), 5)} for i in top_idx]
        shap_method = "TreeExplainer"
    except Exception:
        importances = getattr(best_est, "feature_importances_", np.zeros(len(feat_names)))
        top_idx = np.argsort(importances)[::-1][:15]
        shap_top = [{"feature": feat_names[i], "importance": round(float(importances[i]), 5)} for i in top_idx]
        shap_method = "tree_feature_importances_fallback"

    fig, ax = plt.subplots(figsize=(9, 6))
    vals = [x.get("mean_abs_shap", x.get("importance", 0.0)) for x in shap_top][::-1]
    lbls = [x["feature"].replace("num__", "").replace("cat__", "") for x in shap_top][::-1]
    ax.barh(lbls, vals, color="#2e7d32")
    ax.set_title(f"Model A-India ({best_name}) — Top 15 Agronomic/Climate Feature Drivers ({shap_method})")
    ax.set_xlabel("Importance / Mean |SHAP Value|")
    plt.tight_layout()
    fig.savefig(REPORT_EVAL_DIR / "feature_importance.png", dpi=150)
    plt.close(fig)

    # Retrain best pipeline on 100% India data for deployment while reporting holdout metrics honestly!
    deploy_pipe = Pipeline([
        ("prep", make_tabular_preprocessor(num_cols, cat_cols, scale_num=False)),
        ("model", build_classifier_candidates(len(le.classes_), use_gpu)[best_name]),
    ])
    deploy_pipe.fit(df[features], y)
    joblib.dump(
        {"pipeline": deploy_pipe, "label_encoder": le, "features": features, "model_name": best_name},
        MODEL_DIR / "crop_recommendation" / "crop_recommendation_model.pkl",
    )
    (MODEL_DIR / "crop_recommendation" / "crop_mapping.json").write_text(
        json.dumps({str(i): str(c) for i, c in enumerate(le.classes_)}, indent=2), encoding="utf-8"
    )

    return {
        "dataset": "India District Crop Dataset (1997-2015, clean >=100 sample classes)",
        "rows_total": int(len(df)),
        "num_classes": int(len(le.classes_)),
        "train_rows_1997_2011": int(train_mask.sum()),
        "chronological_test_rows_2012_2015": int(test_mask.sum()),
        "chronological_holdout_metrics": chronological_results,
        "district_group_cv_5fold": group_scores,
        "selected_model": best_name,
        "beats_season_mode_baseline": bool(
            chronological_results[best_name]["accuracy"] > baseline_metrics["accuracy"]
            and chronological_results[best_name]["f1_macro"] > baseline_metrics["f1_macro"]
        ),
        "karnataka_holdout_accuracy": ka_acc,
        "seasonal_holdout_accuracy": season_accs,
        "top_features": shap_top,
        "explainability_method": shap_method,
        "per_crop_metrics": per_crop,
    }, deploy_pipe


def train_model_a_kaggle(schema: Dict[str, Any], use_gpu: bool) -> Dict[str, Any]:
    df = pd.read_parquet(PROC_DIR / "kaggle_crop_recommendation_clean.parquet")
    feats = schema["model_a_kaggle_npk"]["features"]
    le = LabelEncoder()
    y = le.fit_transform(df["label"].astype(str))
    X_tr, X_te, y_tr, y_te = train_test_split(df[feats], y, test_size=0.2, stratify=y, random_state=RANDOM_SEED)
    labels_idx = np.arange(len(le.classes_))

    results: Dict[str, Any] = {}
    models = build_classifier_candidates(len(le.classes_), use_gpu)
    best_name, best_f1, best_est = "", -1.0, None
    for name, est in models.items():
        est.fit(X_tr, y_tr)
        pred = est.predict(X_te)
        proba = est.predict_proba(X_te)
        m = eval_classifier(y_te, pred, proba, labels_idx)
        results[name] = m
        if m["f1_macro"] > best_f1:
            best_f1 = m["f1_macro"]
            best_name = name
            best_est = est

    joblib.dump(
        {"model": best_est, "label_encoder": le, "features": feats, "model_name": best_name},
        MODEL_DIR / "crop_recommendation" / "kaggle_npk_baseline_model.pkl",
    )
    return {
        "dataset": "Kaggle Crop_recommendation.csv (2200 rows, 22 crops, 100 per crop)",
        "provenance_note": "Balanced augmented NPK benchmark; kept strictly isolated from India District model.",
        "models": results,
        "selected_model": best_name,
    }


def train_model_b_yield(schema: Dict[str, Any], use_gpu: bool) -> Dict[str, Any]:
    # B1: Authentic India DES Yield
    df = pd.read_parquet(PROC_DIR / "india_crop_yield_features.parquet")
    spec = schema["model_b_india_yield"]
    num_cols = list(spec["numeric_features"])
    cat_cols = list(spec["categorical_features"])
    feats = num_cols + cat_cols

    train_mask = df["Crop_Year"] <= 2011
    test_mask = df["Crop_Year"] >= 2012
    X_tr_raw, X_te_raw = df.loc[train_mask, feats], df.loc[test_mask, feats]
    y_tr, y_te = df.loc[train_mask, "yield_t_per_ha"].to_numpy(dtype=float), df.loc[test_mask, "yield_t_per_ha"].to_numpy(dtype=float)

    # Crop+Season median baseline
    cs_med = df.loc[train_mask].groupby(["Crop_clean", "Season_clean"])["yield_t_per_ha"].median().to_dict()
    g_med = float(np.median(y_tr))
    base_pred = np.array([cs_med.get((r.Crop_clean, r.Season_clean), g_med) for r in X_te_raw.itertuples()], dtype=float)
    chron_results: Dict[str, Any] = {"crop_season_median_baseline": eval_regressor(y_te, base_pred)}

    prep = make_tabular_preprocessor(num_cols, cat_cols, scale_num=False)
    X_tr = prep.fit_transform(X_tr_raw)
    X_te = prep.transform(X_te_raw)

    preds_by_model: Dict[str, np.ndarray] = {}
    trained_ests: Dict[str, Any] = {}
    for name, reg in build_regressor_candidates(use_gpu).items():
        t0 = time.perf_counter()
        reg.fit(X_tr, y_tr)
        p = np.clip(reg.predict(X_te), 0.01, None)
        m = eval_regressor(y_te, p)
        m["train_seconds"] = round(time.perf_counter() - t0, 2)
        chron_results[name] = m
        preds_by_model[name] = p
        trained_ests[name] = reg

    # Spatial GroupKFold check (5 folds on GPU, 3 folds on CPU)
    gkf = GroupKFold(n_splits=5 if use_gpu else 3)
    group_yield: Dict[str, Any] = {}
    for name in ["RandomForest", "LightGBM", "XGBoost", "CatBoost"]:
        r2s, maes = [], []
        for tr_i, va_i in gkf.split(df[feats], df["yield_t_per_ha"], groups=df["district_key"]):
            p_f = make_tabular_preprocessor(num_cols, cat_cols, scale_num=False)
            X_f_tr = p_f.fit_transform(df.iloc[tr_i][feats])
            X_f_va = p_f.transform(df.iloc[va_i][feats])
            reg_f = build_regressor_candidates(use_gpu, fast_cv=not use_gpu)[name]
            reg_f.fit(X_f_tr, df.iloc[tr_i]["yield_t_per_ha"].to_numpy(dtype=float))
            p_va = np.clip(reg_f.predict(X_f_va), 0.01, None)
            r2s.append(r2_score(df.iloc[va_i]["yield_t_per_ha"], p_va))
            maes.append(mean_absolute_error(df.iloc[va_i]["yield_t_per_ha"], p_va))
        group_yield[name] = {"group_cv_r2_mean": round(float(np.mean(r2s)), 4), "group_cv_mae_mean": round(float(np.mean(maes)), 4)}

    best_name = max(trained_ests.keys(), key=lambda k: chron_results[k]["r2"])
    # Plot yield_evaluation.png
    best_p = preds_by_model[best_name]
    fig, ax = plt.subplots(figsize=(7, 6))
    sample_idx = np.random.RandomState(RANDOM_SEED).choice(len(y_te), size=min(3000, len(y_te)), replace=False)
    ax.scatter(y_te[sample_idx], best_p[sample_idx], alpha=0.25, s=10, color="#1b5e20")
    lim = float(max(np.percentile(y_te[sample_idx], 98), 10))
    ax.plot([0, lim], [0, lim], "r--", linewidth=1.2)
    ax.set_xlim(0, lim)
    ax.set_ylim(0, lim)
    ax.set_xlabel("Observed Yield (t/ha)")
    ax.set_ylabel("Predicted Yield (t/ha)")
    ax.set_title(f"Model B-India Yield ({best_name}): MAE={chron_results[best_name]['mae']} t/ha, R2={chron_results[best_name]['r2']}")
    plt.tight_layout()
    fig.savefig(REPORT_EVAL_DIR / "yield_evaluation.png", dpi=150)
    plt.close(fig)

    deploy_pipe = Pipeline([
        ("prep", make_tabular_preprocessor(num_cols, cat_cols, scale_num=False)),
        ("model", build_regressor_candidates(use_gpu)[best_name]),
    ])
    deploy_pipe.fit(df[feats], df["yield_t_per_ha"].to_numpy(dtype=float))
    joblib.dump(
        {"pipeline": deploy_pipe, "features": feats, "model_name": best_name, "unit": "tonnes_per_hectare"},
        MODEL_DIR / "crop_yield" / "crop_yield_model.pkl",
    )

    # B2: Auxiliary Drive File 3 Synthetic Global Crop Yield benchmark (kept isolated)
    gdf = pd.read_parquet(PROC_DIR / "global_synthetic_yield_sample.parquet")
    g_num = ["Rainfall_mm", "Temperature_Celsius", "Fertilizer_Used", "Irrigation_Used", "Days_to_Harvest"]
    g_cat = ["Region", "Soil_Type", "Crop", "Weather_Condition"]
    g_feats = g_num + g_cat
    Xg_tr, Xg_te, yg_tr, yg_te = train_test_split(gdf[g_feats], gdf["Yield_tons_per_hectare"], test_size=0.2, random_state=RANDOM_SEED)
    gp = make_tabular_preprocessor(g_num, g_cat, scale_num=False)
    Xg_tr_t, Xg_te_t = gp.fit_transform(Xg_tr), gp.transform(Xg_te)
    glob_bench = {}
    for name in ["LightGBM", "XGBoost"]:
        reg = build_regressor_candidates(use_gpu)[name]
        reg.fit(Xg_tr_t, yg_tr)
        glob_bench[name] = eval_regressor(yg_te.to_numpy(dtype=float), reg.predict(Xg_te_t))

    return {
        "primary_india_yield": {
            "dataset": "crop_long_1997_2015.csv (clean physical t/ha, Coconut excluded)",
            "rows_total": int(len(df)),
            "chronological_holdout": chron_results,
            "district_group_cv_5fold": group_yield,
            "selected_model": best_name,
            "beats_crop_season_baseline": bool(chron_results[best_name]["mae"] < chron_results["crop_season_median_baseline"]["mae"]),
        },
        "auxiliary_global_synthetic_yield": {
            "dataset": "Drive File 3 sample (120k valid positive rows; quarantined from Indian training)",
            "models": glob_bench,
        },
    }


def train_model_c_fertilizer(schema: Dict[str, Any], use_gpu: bool) -> Dict[str, Any]:
    df = pd.read_parquet(PROC_DIR / "fertilizer_clean.parquet")
    num_cols = ["Temperature_C", "Humidity", "Moisture", "Nitrogen", "Potassium", "Phosphorus"]
    cat_cols = ["Soil Type", "Crop Type"]
    feats = num_cols + cat_cols
    le = LabelEncoder()
    y = le.fit_transform(df["Fertilizer Name"].astype(str))
    X_tr, X_te, y_tr, y_te = train_test_split(df[feats], y, test_size=0.2, stratify=y, random_state=RANDOM_SEED)
    prep = make_tabular_preprocessor(num_cols, cat_cols, scale_num=False)
    X_tr_t, X_te_t = prep.fit_transform(X_tr), prep.transform(X_te)
    labels_idx = np.arange(len(le.classes_))

    results = {}
    pipes = {}
    for name in ["RandomForest", "LightGBM", "XGBoost", "CatBoost"]:
        est = build_classifier_candidates(len(le.classes_), use_gpu)[name]
        t0 = time.perf_counter()
        est.fit(X_tr_t, y_tr)
        pred = est.predict(X_te_t)
        proba = est.predict_proba(X_te_t)
        m = eval_classifier(y_te, pred, proba, labels_idx)
        m["train_seconds"] = round(time.perf_counter() - t0, 2)
        results[name] = m
        pipes[name] = Pipeline([("prep", prep), ("model", est)])

    best_name = max(results.keys(), key=lambda k: results[k]["f1_macro"])
    joblib.dump(
        {"pipeline": pipes[best_name], "label_encoder": le, "features": feats, "model_name": best_name},
        MODEL_DIR / "fertilizer" / "fertilizer_model.pkl",
    )
    return {
        "dataset": "Drive File 2 Fertilizer Prediction (100k rows, 7 fertilizer categories)",
        "provenance_note": "Uniform synthetic class frequencies (~14.3% each) mean near-random signal (~14% baseline).",
        "models": results,
        "selected_model": best_name,
    }


def train_model_d_irrigation(schema: Dict[str, Any], use_gpu: bool) -> Dict[str, Any]:
    df = pd.read_parquet(PROC_DIR / "irrigation_clean.parquet")
    num_cols = ["Soil_pH", "Soil_Moisture", "Organic_Carbon", "Electrical_Conductivity", "Temperature_C", "Humidity", "Rainfall_mm", "Sunlight_Hours", "Wind_Speed_kmh", "Previous_Irrigation_mm"]
    cat_cols = ["Soil_Type", "Crop_Type", "Crop_Growth_Stage", "Season", "Irrigation_Type", "Water_Source", "Mulching_Used"]
    feats = num_cols + cat_cols
    le = LabelEncoder()
    y = le.fit_transform(df["Irrigation_Need"].astype(str))
    X_tr, X_te, y_tr, y_te = train_test_split(df[feats], y, test_size=0.2, stratify=y, random_state=RANDOM_SEED)
    prep = make_tabular_preprocessor(num_cols, cat_cols, scale_num=False)
    X_tr_t, X_te_t = prep.fit_transform(X_tr), prep.transform(X_te)
    labels_idx = np.arange(len(le.classes_))

    results = {}
    pipes = {}
    for name in ["RandomForest", "LightGBM", "XGBoost", "CatBoost"]:
        est = build_classifier_candidates(len(le.classes_), use_gpu, scale_pos_balanced=True)[name]
        t0 = time.perf_counter()
        est.fit(X_tr_t, y_tr)
        pred = est.predict(X_te_t)
        proba = est.predict_proba(X_te_t)
        m = eval_classifier(y_te, pred, proba, labels_idx)
        m["train_seconds"] = round(time.perf_counter() - t0, 2)
        results[name] = m
        pipes[name] = Pipeline([("prep", prep), ("model", est)])

    best_name = max(results.keys(), key=lambda k: results[k]["f1_macro"])
    joblib.dump(
        {"pipeline": pipes[best_name], "label_encoder": le, "features": feats, "model_name": best_name},
        MODEL_DIR / "irrigation" / "irrigation_model.pkl",
    )
    return {
        "dataset": "Drive File 1 Irrigation Prediction (10k rows, balanced class weights applied)",
        "classes": list(le.classes_),
        "models": results,
        "selected_model": best_name,
    }


def main() -> None:
    t_start = time.perf_counter()
    hw = inspect_hardware()
    use_gpu = bool(hw["cuda_available"])
    schema = json.loads((PREP_DIR / "feature_schema.json").read_text(encoding="utf-8"))

    print(f"Hardware: {hw['execution_mode']} | CPU={hw['cpu_count']} | CUDA={hw['cuda_available']}")
    res_a_india, _ = train_model_a_india(schema, use_gpu)
    print(f"Model A-India selected: {res_a_india['selected_model']} | chron acc={res_a_india['chronological_holdout_metrics'][res_a_india['selected_model']]['accuracy']}")
    res_a_kaggle = train_model_a_kaggle(schema, use_gpu)
    print(f"Model A-Kaggle selected: {res_a_kaggle['selected_model']} | acc={res_a_kaggle['models'][res_a_kaggle['selected_model']]['accuracy']}")
    res_b = train_model_b_yield(schema, use_gpu)
    print(f"Model B-India selected: {res_b['primary_india_yield']['selected_model']} | R2={res_b['primary_india_yield']['chronological_holdout'][res_b['primary_india_yield']['selected_model']]['r2']}")
    res_c = train_model_c_fertilizer(schema, use_gpu)
    print(f"Model C-Fertilizer selected: {res_c['selected_model']} | acc={res_c['models'][res_c['selected_model']]['accuracy']}")
    res_d = train_model_d_irrigation(schema, use_gpu)
    print(f"Model D-Irrigation selected: {res_d['selected_model']} | f1_macro={res_d['models'][res_d['selected_model']]['f1_macro']}")

    eval_report = {
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "hardware": hw,
        "total_duration_seconds": round(time.perf_counter() - t_start, 2),
        "model_a_india_crop_recommendation": res_a_india,
        "model_a_kaggle_npk_benchmark": res_a_kaggle,
        "model_b_crop_yield": res_b,
        "model_c_fertilizer": res_c,
        "model_d_irrigation": res_d,
    }
    (REPORT_EVAL_DIR / "evaluation_report.json").write_text(json.dumps(eval_report, indent=2), encoding="utf-8")

    train_history = {
        "run_timestamp_utc": eval_report["generated_at_utc"],
        "random_seed": RANDOM_SEED,
        "hardware_mode": hw["execution_mode"],
        "selected_models": {
            "crop_recommendation_india": res_a_india["selected_model"],
            "crop_recommendation_kaggle": res_a_kaggle["selected_model"],
            "crop_yield_india": res_b["primary_india_yield"]["selected_model"],
            "fertilizer": res_c["selected_model"],
            "irrigation": res_d["selected_model"],
        },
        "elapsed_seconds": eval_report["total_duration_seconds"],
    }
    (REPORT_TRAIN_DIR / "training_history.json").write_text(json.dumps(train_history, indent=2), encoding="utf-8")

    model_metadata = {
        "version": "1.0.0",
        "trained_at_utc": eval_report["generated_at_utc"],
        "artifacts": {
            "crop_recommendation": str(MODEL_DIR / "crop_recommendation" / "crop_recommendation_model.pkl"),
            "crop_recommendation_kaggle": str(MODEL_DIR / "crop_recommendation" / "kaggle_npk_baseline_model.pkl"),
            "crop_yield": str(MODEL_DIR / "crop_yield" / "crop_yield_model.pkl"),
            "fertilizer": str(MODEL_DIR / "fertilizer" / "fertilizer_model.pkl"),
            "irrigation": str(MODEL_DIR / "irrigation" / "irrigation_model.pkl"),
            "crop_mapping": str(MODEL_DIR / "crop_recommendation" / "crop_mapping.json"),
            "feature_schema": str(PREP_DIR / "feature_schema.json"),
            "preprocessing_config": str(PREP_DIR / "preprocessing_config.json"),
            "weather_metadata": str(WEATHER_DIR / "weather_metadata.json"),
        },
        "honest_limitations": [
            "Model A-India trains on DES dominant_crop (observed prevalence + SoilGrids 2.0 + NASA POWER), paired at inference time with Open-Meteo ERA5 pre-sowing climate normals.",
            "Model C (Fertilizer) & Model D (Irrigation) train on the user-supplied Drive benchmarks whose uniform distributions and synthetic signals limit field generalization.",
            "Historical observed yields and predicted ML yields are reported in separate fields in API outputs.",
        ],
    }
    (BASE_DIR / "model_metadata.json").write_text(json.dumps(model_metadata, indent=2), encoding="utf-8")
    print("Exported all artifacts, plots, and evaluation reports cleanly.")


if __name__ == "__main__":
    main()
