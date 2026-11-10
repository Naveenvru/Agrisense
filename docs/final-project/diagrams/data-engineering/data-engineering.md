# Data engineering diagrams

These diagrams represent the implemented ingestion, validation, feature, and split stages. Where the source audit reports unavailable input fields or unverified live collectors, the diagram labels the limitation.

## Figure 3.1: Raw agricultural dataset ingestion

```mermaid
flowchart LR
  SRC[CSV / JSON / XML sources] --> ACQ[acquire_all_datasets.py]
  ACQ --> PV[PlantVillage manifest and images]
  ACQ --> MKT[Market records]
  ACQ --> WTH[Historical weather files]
  ACQ --> MAN[Source manifests and hashes]
  MKT --> LAKE[Raw market data lake]
```

## Figure 3.2: Data cleaning and validation

```mermaid
flowchart TD
  RAW[Raw records] --> SCHEMA[Schema and type checks]
  SCHEMA --> DATE[Date and chronology validation]
  DATE --> RANGE[Range and unit checks]
  RANGE --> DUP[Duplicate detection]
  DUP -->|valid| CLEAN[Clean standardized records]
  DUP -->|invalid| QUAR[Quarantine records]
  CLEAN --> AUDIT[Quality audit reports]
```

## Figure 3.3: Duplicate detection and resolution

```mermaid
flowchart LR
  R[Incoming record] --> KEY[Canonical identity / raw_record_hash]
  KEY --> EXIST{Existing key?}
  EXIST -->|no| INSERT[Accept record]
  EXIST -->|yes| RESOLVE[Compare source and timestamps]
  RESOLVE --> KEEP[Keep canonical observation]
  RESOLVE --> QUAR[Quarantine conflicting duplicate]
```

## Figure 3.4: Data quarantine workflow

```mermaid
flowchart TD
  X[Record] --> V{Validation passes?}
  V -->|yes| STD[Standardize]
  V -->|no| Q[quarantined_arrivals.parquet / audit report]
  Q --> REVIEW[Review reason and source row]
  REVIEW --> FIX[Correct upstream or retain excluded]
```

## Figure 3.5: Standardization pipeline

```mermaid
flowchart LR
  RAW[Provider fields] --> NAMES[Normalize commodity, market, variety]
  NAMES --> UNITS[Normalize price and arrival units]
  UNITS --> DATES[Normalize observation_date]
  DATES --> META[Attach provider, source row, ingestion time]
  META --> OUT[Canonical market observation]
```

## Figure 3.6: Feature engineering

```mermaid
flowchart TB
  PRICE[Historical price] --> LAG[Strictly lagged price features]
  PRICE --> ROLL[Rolling mean/volatility windows]
  CAL[Calendar fields] --> FEAT[Feature matrix]
  ARR[Market arrivals] --> ALAG[Arrival lag features]
  WEATHER[Weather observations] --> WFEAT[Weather features]
  LAG --> FEAT
  ROLL --> FEAT
  ALAG --> FEAT
  WFEAT --> FEAT
  FEAT --> TARGET[modal_price target]
```

## Figure 3.7: Historical weather integration

```mermaid
flowchart LR
  LOC[District / coordinate] --> PROVIDER[Historical weather source]
  PROVIDER --> JSON[weather_*_historical.json]
  JSON --> VALID[Schema and timestamp validation]
  VALID --> JOIN[Geographic and chronological join]
  JOIN --> FEATURES[Weather feature columns]
```

The repository contains acquisition and validation paths; live provider freshness and credentials are not asserted by this diagram.

## Figure 3.8: Market arrivals integration

```mermaid
flowchart LR
  ARRIVAL[Arrival source] --> CLEAN[Clean arrival records]
  CLEAN --> MATCH[Commodity / market / date matching]
  MATCH --> LAG[Strictly lag arrival features]
  LAG --> MODEL[Forecast feature matrix]
  MATCH --> AUDIT[arrival_price_matching_summary.json]
```

## Figure 3.9: Market-to-weather geographic matching

```mermaid
flowchart LR
  MARKET[Market and district] --> GEO[District / coordinate normalization]
  WEATHER[Weather station or coordinate] --> GEO
  GEO --> WINDOW[Chronological tolerance window]
  WINDOW --> JOIN[Matched market-weather features]
  JOIN -->|missing or ambiguous| QUAR[Excluded / quality flag]
```

## Figure 3.10: Chronological split and data-to-model lifecycle

```mermaid
flowchart LR
  DATA[Canonical observations] --> TIME[Sort by observation date]
  TIME --> TRAIN[Train partition]
  TIME --> VAL[Validation partition]
  TIME --> TEST[Untouched test partition]
  TRAIN --> FIT[Fit candidate models]
  VAL --> SELECT[Rank by validation MAE]
  FIT --> SELECT
  SELECT --> FINAL[Evaluate winner on test]
  FINAL --> REG[Save model artifact and metadata]
  REG --> INF[Inference endpoint / service]
```
