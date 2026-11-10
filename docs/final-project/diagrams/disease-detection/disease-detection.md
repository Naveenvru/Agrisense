# Disease-detection diagrams

The disease path is fail-closed. It loads a trained checkpoint only when present and loadable; otherwise the API reports inference unavailable instead of returning a fabricated prediction.

## Figure 6.1: Image upload workflow

```mermaid
sequenceDiagram
  participant B as Frontend
  participant N as NestJS AI endpoint
  participant F as FastAPI / disease route
  participant P as DiseasePredictor
  B->>N: Image upload or encoded image
  N->>F: HTTP inference request
  F->>F: Validate media and payload
  F->>P: predict_image(bytes)
  P-->>F: Prediction or explicit error
  F-->>N: JSON result
  N-->>B: Disease result and confidence
```

## Figure 6.2: Image preprocessing

```mermaid
flowchart LR
  IMG[RGB image] --> RESIZE[Resize 224x224]
  RESIZE --> TENSOR[ToTensor]
  TENSOR --> NORM[ImageNet mean/std normalization]
  NORM --> BATCH[Batch dimension]
  BATCH --> MODEL[MobileNetV3 classifier]
```

## Figure 6.3: Model loading

```mermaid
flowchart TD
  START[DiseasePredictor singleton] --> PATH[models/disease/mobilenetv3_best.pth]
  PATH --> EXISTS{Checkpoint exists?}
  EXISTS -->|yes| LOAD[torch.load and state_dict]
  LOAD --> READY[model_loaded = true]
  EXISTS -->|no| FAIL[model_loaded = false]
  LOAD -->|error| FAIL
  FAIL --> ERR[Inference unavailable]
```

## Figure 6.4: Actual inference workflow

```mermaid
flowchart LR
  INPUT[Validated image] --> PRE[EVAL_TRANSFORMS]
  PRE --> NET[AgriDiseaseClassifier]
  NET --> LOGITS[Class logits]
  LOGITS --> SOFT[Softmax probabilities]
  SOFT --> TOPK[Top-k classes]
  TOPK --> META[PlantVillage class metadata]
  META --> JSON[Crop, condition, health, confidence]
```

## Figure 6.5: Confidence threshold handling

```mermaid
flowchart TD
  P[Top-1 probability] --> H{>= 0.85?}
  H -->|yes| HIGH[HIGH_CONFIDENCE + verification advisory]
  H -->|no| M{>= 0.60?}
  M -->|yes| MOD[MODERATE_CONFIDENCE + monitor]
  M -->|no| LOW[UNCERTAIN_LOW_CONFIDENCE + expert verification]
```

## Figure 6.6: Prediction response

```mermaid
flowchart LR
  P[Prediction] --> C[predicted_crop]
  P --> D[predicted_condition]
  P --> H[is_healthy]
  P --> S[confidence_score and tier]
  P --> K[top_predictions]
  P --> G[optional Grad-CAM base64]
```

## Figure 6.7: Frontend-to-FastAPI status

```mermaid
flowchart LR
  UI[Frontend upload] --> N[NestJS client]
  N --> F[FastAPI disease route]
  F --> CK[Trained checkpoint]
  CK -. missing NumPy/PyTorch runtime in current environment .-> BLOCK[Live inference blocked]
  F -->|when dependencies and checkpoint available| RESULT[Actual model result]
```
