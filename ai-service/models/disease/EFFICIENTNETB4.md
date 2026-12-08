# EfficientNet-B4 disease checkpoint

The inference service uses the pretrained `plant_disease_efficientnetb4.h5`
artifact from [`liriope/PlantDiseaseDetection`](https://huggingface.co/liriope/PlantDiseaseDetection),
revision `1f17a46cdcb990f46d63b4874b953ade84e2c726`. The checkpoint's SHA-256 is
`4f34b8da5c996362a6d20582a090f1f9a67926e591922156a780046c66493fed`; startup
verifies this digest before loading it. The model repository identifies the
artifact as MIT-licensed.

The checkpoint accepts 380x380 RGB images and returns 38 classes. The pinned
training source uses `flow_from_directory` without a custom `classes` argument,
so Keras assigns labels in sorted directory-name order. The service's 38-label
`CLASS_NAMES_LIST` is also sorted and its length/output width is validated at
startup. The saved model includes EfficientNet's input rescaling; inference
resizes with nearest-neighbor and passes RGB float pixels in the original
0-255 range. It is loaded using `tf-keras` for compatibility with the
checkpoint's legacy Keras serialization.

The functional classifier is EfficientNet-B4 followed by global average
pooling, a 256-unit Dense/ReLU layer, dropout, and a 38-unit softmax output
(18,142,597 total parameters). The exact class-index mapping is the sorted
`CLASS_NAMES_LIST`; all 38 supported crop/condition labels and their
crop/health metadata are defined in
[`src/disease_detection/datasets/plantvillage_loader.py`](../../src/disease_detection/datasets/plantvillage_loader.py).

The model card claims 97.66% test accuracy, but the pinned training source
creates a 5% validation split and evaluates `val_generator`; it does not
establish an independent test set. That claim has not been independently
reproduced and is not an estimate of field accuracy. The service does not
report it as a verified metric. This classifier is limited to PlantVillage
imagery and its known classes; field backgrounds, unseen conditions, and
non-leaf images may produce misleading scores. Predictions are screening
signals, not confirmed diagnoses.

The inference path pins this original checkpoint, but the A10-06 model registry
currently records it as `CANDIDATE`: its training run and exact source dataset
snapshot are not preserved, and its source evaluation is validation-only. The
service therefore fails closed until an evidence-backed `APPROVED` registry
record exists. The artifact hash and 38-class preprocessing contract remain
available for verification. The separate research pipeline at
`src/disease_detection/training/efficientnetb4_transfer.py` audits the local
Dataset1 folders, creates source-family/exact-duplicate grouped splits, evaluates
this checkpoint first, then optionally trains only a replacement classifier
head over cached frozen-backbone features. It never writes to this checkpoint.

The inspected Dataset1 contains 23 actual folders across five crops, with
35,725 readable images, one unreadable file, and 27,294 grouped representative
images. Folder labels are reconciled only through explicit aliases to the
verified class catalog; no additional classes are inferred. Dataset audit,
split manifest, baseline metrics, and candidate evaluation are written under
`reports/disease_efficientnetb4_transfer/`. The isolated head-only candidate,
when training is run, is saved separately under
`models/disease/candidates/efficientnetb4_dataset1_head_only.keras` with a
metadata sidecar containing its class mapping and preprocessing contract.

Reproduce the Dataset1 audit and verification from the repository root in PowerShell.
Mount or provide the private dataset, set the environment variable, generate the
grouped split manifest, and snapshot its file hashes before baseline evaluation
or training. Do not make a private dataset public to use Colab:

```powershell
$env:AGRISENSE_DISEASE_DATASET_ROOT = (Resolve-Path '<mounted-private-dataset>').Path
$env:PYTHONPATH = (Resolve-Path ai-service).Path
python ai-service\src\disease_detection\training\efficientnetb4_transfer.py --mode inspect
python ai-service\scripts\reproducibility.py snapshot-disease --dataset1-root $env:AGRISENSE_DISEASE_DATASET_ROOT
python ai-service\scripts\reproducibility.py verify ai-service\provenance\datasets\disease_dataset1_candidate_v1.json --root $env:AGRISENSE_DISEASE_DATASET_ROOT
python ai-service\src\disease_detection\training\efficientnetb4_transfer.py --mode baseline
python ai-service\src\disease_detection\training\efficientnetb4_transfer.py --mode train-head
```

The candidate is not selected by the inference service. The grouped test set
may overlap the upstream PlantVillage training images, and no independent
field/OOD image set was provided; therefore those metrics cannot establish
field accuracy or justify automatic deployment. Selective backbone fine-tuning
is not run automatically.
