"""EfficientNet-B4 inference and Grad-CAM for PlantVillage disease classes."""

from __future__ import annotations

import base64
import hashlib
import io
import json
import logging
import os
from pathlib import Path
from typing import TYPE_CHECKING, Any, Dict, Optional, Union

import numpy as np
from PIL import Image

if TYPE_CHECKING:
    import tensorflow as tf
    import tf_keras as keras

from src.disease_detection.datasets.plantvillage_loader import (
    CLASS_NAMES_LIST,
    PLANTVILLAGE_CLASSES,
)
from src.mlops.reproducibility import approved_model_is_deployable

logger = logging.getLogger(__name__)

MODEL_REPOSITORY = "liriope/PlantDiseaseDetection"
MODEL_REVISION = "1f17a46cdcb990f46d63b4874b953ade84e2c726"
MODEL_LICENSE = "MIT"
MODEL_ARCHITECTURE = "EfficientNetB4"
MODEL_INPUT_SIZE = 380
MODEL_CLASS_COUNT = 38
MODEL_CHECKPOINT_SHA256 = "4f34b8da5c996362a6d20582a090f1f9a67926e591922156a780046c66493fed"
MODEL_PREPROCESSING_VERSION = "plantvillage-efficientnetb4-rgb-nearest-380-v1"
MODEL_REGISTRY_ID = "plantvillage-efficientnetb4-upstream-v1"
MODEL_LIMITATIONS = (
    "Trained on PlantVillage-style leaf images and restricted to its 38 known classes. "
    "It does not detect non-leaf or out-of-distribution images; predictions are screening "
    "signals, not field diagnoses."
)
MAX_IMAGE_PIXELS = 40_000_000


class DiseasePredictor:
    """Loads one pinned, integrity-checked EfficientNet-B4 checkpoint per process."""

    _instance: Optional["DiseasePredictor"] = None

    def __init__(self, model_path: Optional[Path] = None):
        base_dir = Path(__file__).resolve().parent.parent.parent.parent
        configured_model_root = Path(os.getenv("AGRISENSE_DISEASE_MODEL_ROOT") or str(base_dir / "models")).expanduser()
        self.model_root = configured_model_root if configured_model_root.is_absolute() else base_dir / configured_model_root
        configured_registry_path = Path(os.getenv("AGRISENSE_MODEL_REGISTRY_PATH") or str(base_dir / "provenance" / "model_registry.json")).expanduser()
        self.registry_path = configured_registry_path if configured_registry_path.is_absolute() else base_dir / configured_registry_path
        self.model_path = model_path or (self.model_root / "disease" / "plant_disease_efficientnetb4.h5")
        self.model_version = f"{MODEL_REPOSITORY}@{MODEL_REVISION}"
        self.model_status = "UNREGISTERED"
        self.model_record: Optional[Dict[str, Any]] = None
        self.model = None
        self.gradcam_model = None
        self.model_loaded = False
        self.checksum_verified = False
        self.is_production_approved = False
        self.load_error: Optional[str] = None
        self._tf: Any = None
        self._keras: Any = None

        try:
            registration = self._load_approved_registration()
            self.model_record = registration
            raw_status = str(registration.get("status", "UNREGISTERED"))
            self.is_production_approved = raw_status == "APPROVED" and approved_model_is_deployable(registration, self.model_root)
            self.model_status = raw_status if self.is_production_approved else "CANDIDATE_OPT_IN"
            if model_path is None:
                registered_path = (self.model_root / str(registration["artifact_path"])).resolve()
                registered_path.relative_to(self.model_root.resolve())
                self.model_path = registered_path
            elif Path(model_path).resolve() != (self.model_root / str(registration["artifact_path"])).resolve():
                raise ValueError("An explicit disease model path must match the approved registry artifact path.")
            if registration.get("artifact_sha256") != MODEL_CHECKPOINT_SHA256:
                raise ValueError("The approved registry SHA-256 does not match the pinned disease artifact.")
            if not os.getenv("KERAS_HOME"):
                keras_fallback = base_dir / ".keras_cache"
                try:
                    keras_fallback.mkdir(parents=True, exist_ok=True)
                    os.environ["KERAS_HOME"] = str(keras_fallback)
                except OSError:
                    pass
            import tensorflow as tf
            import tf_keras as keras

            self._tf = tf
            self._keras = keras

            if not self.model_path.is_file():
                raise FileNotFoundError("The configured EfficientNet-B4 checkpoint is missing.")
            actual_hash = self._sha256(self.model_path)
            if actual_hash != MODEL_CHECKPOINT_SHA256:
                raise ValueError("The EfficientNet-B4 checkpoint SHA-256 does not match the pinned artifact.")
            self.checksum_verified = True

            model = keras.models.load_model(
                self.model_path,
                compile=False,
            )
            self._validate_model(model)
            backbone = model.get_layer("efficientnetb4")
            feature_maps = backbone(model.inputs[0])
            head = feature_maps
            for layer in model.layers[2:]:
                if isinstance(layer, keras.layers.Dropout):
                    head = layer(head, training=False)
                else:
                    head = layer(head)
            self.gradcam_model = keras.Model(
                inputs=model.inputs,
                outputs=[feature_maps, head],
            )
            self.model = model
            self.model_loaded = True
            logger.info("Loaded verified EfficientNet-B4 disease checkpoint.")
        except Exception as error:
            self.load_error = f"{type(error).__name__}: {error}"
            logger.exception("EfficientNet-B4 disease inference is unavailable.")

    @classmethod
    def get_instance(cls, model_path: Optional[Path] = None) -> "DiseasePredictor":
        if cls._instance is None:
            cls._instance = DiseasePredictor(model_path)
        return cls._instance

    @staticmethod
    def _sha256(path: Path) -> str:
        digest = hashlib.sha256()
        with path.open("rb") as checkpoint:
            for chunk in iter(lambda: checkpoint.read(1024 * 1024), b""):
                digest.update(chunk)
        return digest.hexdigest()

    @staticmethod
    def _validate_model(model: keras.Model) -> None:
        input_shape = model.input_shape
        output_shape = model.output_shape
        if isinstance(input_shape, list) or isinstance(output_shape, list):
            raise ValueError("The disease checkpoint must have a single input and output.")
        if tuple(input_shape[1:]) != (MODEL_INPUT_SIZE, MODEL_INPUT_SIZE, 3):
            raise ValueError(f"Expected RGB input shape 380x380; got {input_shape}.")
        if output_shape[-1] != MODEL_CLASS_COUNT or MODEL_CLASS_COUNT != len(CLASS_NAMES_LIST):
            raise ValueError(
                f"Expected {len(CLASS_NAMES_LIST)} PlantVillage outputs; got {output_shape}."
            )
        backbone = model.get_layer("efficientnetb4")
        if len(backbone.output_shape) != 4:
            raise ValueError("EfficientNet-B4 feature map is not spatial.")

    def get_model_info(self) -> Dict[str, Any]:
        checkpoint_size = self.model_path.stat().st_size if self.model_path.is_file() else None
        tf_version = (
            getattr(self._tf, "__version__", "unknown")
            if self._tf is not None
            else "not loaded; approval gate prevented checkpoint loading"
        )
        return {
            "architecture": MODEL_ARCHITECTURE,
            "framework": f"TensorFlow {tf_version} / tf-keras",
            "input_resolution": f"{MODEL_INPUT_SIZE}x{MODEL_INPUT_SIZE} RGB",
            "input_preprocessing": (
                "PIL RGB resize to 380x380 with nearest-neighbor interpolation; "
                "float pixels remain in [0,255] because EfficientNet includes rescaling."
            ),
            "num_classes": len(CLASS_NAMES_LIST),
            "class_mapping": CLASS_NAMES_LIST,
            "model_version": self.model_version,
            "model_status": self.model_status,
            "preprocessing_version": MODEL_PREPROCESSING_VERSION,
            "checkpoint_source": MODEL_REPOSITORY,
            "checkpoint_revision": MODEL_REVISION,
            "checkpoint_sha256": MODEL_CHECKPOINT_SHA256,
            "checkpoint_size_bytes": checkpoint_size,
            "license": MODEL_LICENSE,
            "device": "CPU",
            "available": self.model_loaded,
            "process_running": True,
            "artifact_exists": self.model_path.is_file(),
            "artifact_checksum_verified": self.checksum_verified,
            "model_loaded": self.model_loaded,
            "inference_ready": bool(self.model_loaded and self.model is not None),
            "is_production_approved": self.is_production_approved,
            "unavailable_reason": None if self.model_loaded else (
                self.load_error or "The pinned EfficientNet-B4 checkpoint could not be loaded or validated."
            ),
            "limitations": MODEL_LIMITATIONS,
        }

    def predict_image(
        self,
        image_input: Union[Image.Image, bytes, str, Path],
        top_k: int = 3,
        generate_gradcam: bool = True,
    ) -> Dict[str, Any]:
        if not self.model_loaded or self.model is None:
            raise RuntimeError("The verified EfficientNet-B4 checkpoint is unavailable; inference cannot run.")
        if not isinstance(top_k, int) or top_k < 1:
            raise ValueError("top_k must be a positive integer.")

        image = self._open_image(image_input)

        input_tensor = self.preprocess_image(image)
        if self._tf is None:
            raise RuntimeError("TensorFlow is not installed.")
        with self._tf.device("/CPU:0"):
            probabilities = np.asarray(
                self.model(input_tensor, training=False)[0],
                dtype=np.float32,
            )
        if probabilities.shape != (len(CLASS_NAMES_LIST),) or not np.isfinite(probabilities).all():
            raise RuntimeError("EfficientNet-B4 returned invalid class probabilities.")

        top_indices = np.argsort(probabilities)[::-1][:min(top_k, len(CLASS_NAMES_LIST))]
        top_predictions = []
        for index in top_indices:
            raw_class = CLASS_NAMES_LIST[int(index)]
            class_info = PLANTVILLAGE_CLASSES[raw_class]
            top_predictions.append({
                "raw_class": raw_class,
                "crop": class_info["crop"],
                "condition": class_info["condition"],
                "is_healthy": class_info["is_healthy"],
                "confidence_score": round(float(probabilities[index]), 4),
            })

        top1 = top_predictions[0]
        confidence = top1["confidence_score"]
        if confidence >= 0.85:
            confidence_tier = "HIGH_CONFIDENCE"
            advisory = "Strong model score; verify against field conditions. Softmax scores are not calibrated field accuracy."
        elif confidence >= 0.60:
            confidence_tier = "MODERATE_CONFIDENCE"
            advisory = "Partial visual match; monitor the crop and verify with a local expert. Softmax scores are not calibrated field accuracy."
        else:
            confidence_tier = "UNCERTAIN_LOW_CONFIDENCE"
            advisory = "Low model score; no reliable class is indicated. Consult a local agricultural extension officer."

        gradcam = None
        gradcam_warning = None
        if generate_gradcam:
            try:
                gradcam = self._generate_gradcam(input_tensor, int(top_indices[0]), image)
            except Exception as error:
                gradcam_warning = f"Grad-CAM could not be generated: {error}"
                logger.warning(gradcam_warning)

        return {
            "predicted_crop": top1["crop"],
            "predicted_condition": top1["condition"],
            "is_healthy": top1["is_healthy"],
            "confidence_score": confidence,
            "confidence_tier": confidence_tier,
            "uncertainty_advisory": advisory,
            "model_version": self.model_version,
            "architecture": MODEL_ARCHITECTURE,
            "top_predictions": top_predictions,
            "gradcam_heatmap_base64": gradcam,
            "gradcam_warning": gradcam_warning,
            "requires_expert_verification": confidence < 0.85,
            "model_limitations": MODEL_LIMITATIONS,
        }

    @staticmethod
    def _open_image(image_input: Union[Image.Image, bytes, str, Path]) -> Image.Image:
        if isinstance(image_input, Image.Image):
            DiseasePredictor._validate_image_size(image_input.size)
            return image_input.convert("RGB")
        if isinstance(image_input, bytes):
            source: Any = io.BytesIO(image_input)
        elif isinstance(image_input, (str, Path)):
            source = image_input
        else:
            raise ValueError(f"Unsupported image input type: {type(image_input)}")
        with Image.open(source) as image:
            DiseasePredictor._validate_image_size(image.size)
            return image.convert("RGB")

    @staticmethod
    def preprocess_image(image: Image.Image) -> np.ndarray:
        """Apply the pinned PlantVillage model's RGB resize without external scaling."""
        rgb = image.convert("RGB")
        resized = rgb.resize(
            (MODEL_INPUT_SIZE, MODEL_INPUT_SIZE),
            resample=Image.Resampling.NEAREST,
        )
        return np.asarray(resized, dtype=np.float32)[np.newaxis, ...]

    def _load_approved_registration(self) -> Dict[str, Any]:
        if not self.registry_path.is_file():
            raise FileNotFoundError("The tracked model registry is missing; disease inference is fail-closed.")
        records = json.loads(self.registry_path.read_text(encoding="utf-8"))
        if not isinstance(records, list):
            raise ValueError("The tracked model registry must contain a list of model records.")
        registration = next((item for item in records if item.get("model_id") == MODEL_REGISTRY_ID), None)
        if registration is None:
            raise ValueError("The pinned disease checkpoint has no model registry record.")
        if not approved_model_is_deployable(registration, self.model_root):
            status = registration.get("status", "UNREGISTERED")
            self.model_status = str(status)
            allow_candidate = os.getenv("AGRISENSE_ALLOW_CANDIDATE_DISEASE_MODEL", "false").strip().lower() in {
                "1", "true", "yes", "on",
            }
            if allow_candidate and status == "CANDIDATE" and registration.get("artifact_sha256") == MODEL_CHECKPOINT_SHA256:
                logger.warning(
                    "AGRISENSE_ALLOW_CANDIDATE_DISEASE_MODEL is enabled: loading SHA-256 verified candidate disease model for non-production screening/testing."
                )
                return registration
            raise ValueError(f"Disease model status is {status}; verified APPROVED provenance is required.")
        return registration

    @staticmethod
    def _validate_image_size(size: tuple[int, int]) -> None:
        if size[0] * size[1] > MAX_IMAGE_PIXELS:
            raise ValueError("Image dimensions exceed the supported 40-megapixel limit.")

    def _generate_gradcam(
        self,
        input_tensor: np.ndarray,
        class_index: int,
        original_image: Image.Image,
    ) -> str:
        if self.gradcam_model is None or self._tf is None:
            raise RuntimeError("Grad-CAM model is unavailable.")
        tf = self._tf
        with tf.device("/CPU:0"):
            tensor = tf.convert_to_tensor(input_tensor)
            with tf.GradientTape() as tape:
                feature_maps, probabilities = self.gradcam_model(tensor, training=False)
                class_score = probabilities[:, class_index]
            gradients = tape.gradient(class_score, feature_maps)
        if gradients is None:
            raise RuntimeError("No gradients were produced for the selected class.")

        channel_weights = tf.reduce_mean(gradients, axis=(1, 2), keepdims=True)
        heatmap = tf.nn.relu(tf.reduce_sum(channel_weights * feature_maps, axis=-1))[0]
        heatmap = heatmap - tf.reduce_min(heatmap)
        heatmap = heatmap / tf.maximum(tf.reduce_max(heatmap), 1e-9)
        heatmap_image = Image.fromarray(
            np.uint8(255 * heatmap.numpy()),
        ).resize(original_image.size, resample=Image.Resampling.BILINEAR)
        heatmap_array = np.asarray(heatmap_image, dtype=np.float32) / 255.0
        red = np.clip(1.5 - np.abs(heatmap_array * 4.0 - 3.0), 0.0, 1.0)
        green = np.clip(1.5 - np.abs(heatmap_array * 4.0 - 2.0), 0.0, 1.0)
        blue = np.clip(1.5 - np.abs(heatmap_array * 4.0 - 1.0), 0.0, 1.0)
        color_map = np.dstack([red, green, blue])
        original = np.asarray(original_image, dtype=np.float32)
        overlay = np.uint8(np.clip(0.6 * original + 0.4 * color_map * 255.0, 0, 255))
        buffer = io.BytesIO()
        Image.fromarray(overlay).save(buffer, format="PNG")
        return base64.b64encode(buffer.getvalue()).decode("utf-8")
