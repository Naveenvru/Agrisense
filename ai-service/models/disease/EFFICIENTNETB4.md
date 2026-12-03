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

The model card claims 97.66% test accuracy, but the pinned training source
creates a 5% validation split and evaluates `val_generator`; it does not
establish an independent test set. That claim has not been independently
reproduced and is not an estimate of field accuracy. The service does not
report it as a verified metric. This classifier is limited to PlantVillage
imagery and its known classes; field backgrounds, unseen conditions, and
non-leaf images may produce misleading scores. Predictions are screening
signals, not confirmed diagnoses.

No training or fine-tuning is performed by this project when loading or using
this checkpoint.
