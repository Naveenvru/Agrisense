# Machine-learning diagrams

The forecasting suite actually instantiates Ridge, Random Forest, Extra Trees, Gradient Boosting, XGBoost, LightGBM, and CatBoost. The FastAPI route loads a serialized joblib payload when available; it also contains a deterministic fallback projection, so this documentation does not claim that a particular algorithm is always the live winner.

## Figure 4.1: Price prediction architecture

```mermaid
flowchart TB
  DATA[Canonical market observations] --> FE[Price, calendar, arrivals, weather features]
  FE --> SPLIT[Chronological train / validation / test]
  SPLIT --> SUITE[PriceForecastingModelSuite]
  SUITE --> CAND[Candidate regressors]
  CAND --> BOARD[Validation leaderboard]
  BOARD --> WIN[Best model by validation MAE]
  WIN --> TEST[Untouched test evaluation]
  TEST --> ART[Joblib model + metadata]
```

## Figure 4.2: Time-series forecasting workflow

```mermaid
sequenceDiagram
  participant D as Historical observations
  participant P as Preprocessor
  participant S as Chronological splitter
  participant M as Model suite
  participant R as Registry artifact
  D->>P: Clean and align numeric features
  P->>S: Date-ordered matrix
  S->>M: Train, validation, test slices
  M->>M: Fit and rank candidates
  M->>R: Save winning model and metadata
```

## Figure 4.3: Lag and rolling-window features

```mermaid
flowchart LR
  P[t modal price] --> L1[t-1, t-7, t-30 lags]
  P --> R7[7-observation rolling statistics]
  P --> R30[30-observation rolling statistics]
  L1 --> X[Feature row at t]
  R7 --> X
  R30 --> X
  style X fill:#ede9fe
```

## Figure 4.4: Weather and arrival feature integration

```mermaid
flowchart TB
  PRICE[Price history] --> X[Feature row]
  ARR[Arrival records] --> AL[Lagged arrival quantities]
  WEATHER[Weather records] --> WL[Matched lagged weather]
  CAL[Month / season / calendar] --> X
  AL --> X
  WL --> X
  PRICE --> X
  X --> Y[Modal-price prediction]
```

## Figure 4.5: Candidate model roles

```mermaid
flowchart LR
  X[Same cleaned feature matrix] --> RIDGE[Ridge baseline]
  X --> TREE[Random Forest / Extra Trees]
  X --> BOOST[Gradient Boosting]
  X --> XGB[XGBoost]
  X --> LGBM[LightGBM]
  X --> CAT[CatBoost]
  RIDGE --> B[Validation leaderboard]
  TREE --> B
  BOOST --> B
  XGB --> B
  LGBM --> B
  CAT --> B
```

## Figure 4.6: LightGBM, XGBoost and CatBoost prediction flow

```mermaid
flowchart TB
  X[Numeric feature matrix] --> L[LightGBM gradient boosting trees]
  X --> XG[XGBoost boosted trees]
  X --> C[CatBoost boosted trees]
  L --> P1[Validation predictions]
  XG --> P2[Validation predictions]
  C --> P3[Validation predictions]
  P1 --> R[MAE / RMSE / sMAPE / WAPE / R2]
  P2 --> R
  P3 --> R
  R --> SELECT[Select lowest validation MAE]
```

## Figure 4.7: Model training, evaluation and selection

```mermaid
flowchart TD
  T[Train split] --> FIT[Fit each candidate]
  FIT --> VP[Validation predictions]
  VP --> MET[Validation metrics]
  MET --> RANK[Sort by val_mae ascending]
  RANK --> BEST[Winning model]
  BEST --> TP[Test predictions]
  TP --> TM[Final test metrics]
```

## Figure 4.8: Model registry and inference

```mermaid
flowchart LR
  BEST[Best fitted model] --> JOBLIB[joblib payload]
  META[Feature columns + metrics + model name] --> JOBLIB
  JOBLIB --> LOAD[Inference loader]
  REQUEST[New market feature row] --> LOAD
  LOAD --> PRED[Forecast prediction]
```

## Figure 4.9: LSTM, GRU and ensemble implementation status

```mermaid
flowchart TB
  REPORT[Stage-5 validation/report artifacts] --> LSTM[LSTM experiment evidence]
  REPORT --> GRU[GRU experiment evidence]
  REPORT --> ENS[Inverse-MAE / stacking ensemble evidence]
  LSTM -. not asserted as deployed service .-> STATUS[Requires artifact/runtime verification]
  GRU -. not asserted as deployed service .-> STATUS
  ENS -. not asserted as deployed service .-> STATUS
```

The source contains experiment references, but the production forecasting class shown above is the verified multi-regressor suite; no claim is made that an LSTM, GRU, or ensemble is currently exposed through the live API.

## Figure 4.10: Forecast inference route

```mermaid
sequenceDiagram
  participant C as NestJS market controller
  participant A as FastAPI /forecast
  participant D as Canonical parquet data
  participant R as Joblib artifact loader
  participant M as Selected fitted regressor
  C->>A: commodity, market, horizon_days
  A->>R: Load series-specific artifact
  alt Artifact exists
    R->>M: Predict feature rows
    M-->>A: Projected trajectory
  else Artifact unavailable
    A->>D: Resolve latest modal price if present
    A-->>A: Deterministic fallback trajectory
  end
  A-->>C: Price, interval, trend, model_name, validation_mae
```

The route is implemented in `ai-service/api/routes/market.py`. Its response exposes model name and validation error metadata, allowing consumers to distinguish a loaded artifact from the route fallback.
