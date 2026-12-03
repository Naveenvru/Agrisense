import base64
import io

import pytest
from fastapi import HTTPException
import numpy as np
from PIL import Image, UnidentifiedImageError

from api.routes.disease import (
    DiseasePredictRequest,
    _get_available_predictor,
    predict_crop_disease_base64,
)
from src.disease_detection.inference.predict import DiseasePredictor


@pytest.fixture(scope="module")
def predictor():
    instance = DiseasePredictor.get_instance()
    assert instance.model_loaded, instance.load_error
    return instance


def _png_image_bytes(size=(96, 72)):
    image = Image.new("RGB", size, color=(54, 132, 72))
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def test_efficientnet_inference_and_gradcam(predictor):
    image_bytes = _png_image_bytes()
    result = predictor.predict_image(image_bytes, top_k=3, generate_gradcam=True)

    assert result["architecture"] == "EfficientNetB4"
    assert len(result["top_predictions"]) == 3
    assert result["top_predictions"][0]["confidence_score"] >= result["top_predictions"][1]["confidence_score"]
    assert result["gradcam_heatmap_base64"]

    overlay_bytes = base64.b64decode(result["gradcam_heatmap_base64"], validate=True)
    with Image.open(io.BytesIO(overlay_bytes)) as overlay:
        assert overlay.format == "PNG"
        assert overlay.size == (96, 72)


def test_base64_api_returns_real_prediction_and_crop_mismatch(predictor):
    image_base64 = base64.b64encode(_png_image_bytes()).decode("ascii")
    result = predict_crop_disease_base64(
        DiseasePredictRequest(
            image_base64=image_base64,
            generate_gradcam=False,
            crop_name="NotAPlantVillageCrop",
        )
    )

    assert result["architecture"] == "EfficientNetB4"
    assert result["crop_compatibility"] == "mismatch"
    assert "does not match" in result["uncertainty_advisory"]
    assert len(result["top_predictions"]) == 3


def test_invalid_image_is_rejected(predictor):
    with pytest.raises(UnidentifiedImageError):
        predictor.predict_image(b"not an image", generate_gradcam=False)


@pytest.mark.parametrize(
    ("score", "expected_tier", "requires_expert_verification"),
    [
        (0.85, "HIGH_CONFIDENCE", False),
        (0.60, "MODERATE_CONFIDENCE", True),
        (0.5999, "UNCERTAIN_LOW_CONFIDENCE", True),
    ],
)
def test_confidence_threshold_handling(
    predictor,
    monkeypatch,
    score,
    expected_tier,
    requires_expert_verification,
):
    class FixedProbabilityModel:
        def __call__(self, _image, training=False):
            probabilities = np.full((1, 38), (1 - score) / 37, dtype=np.float32)
            probabilities[0, 0] = score
            return probabilities

    monkeypatch.setattr(predictor, "model", FixedProbabilityModel())
    result = predictor.predict_image(_png_image_bytes(), generate_gradcam=False)

    assert result["confidence_tier"] == expected_tier
    assert result["requires_expert_verification"] is requires_expert_verification


def test_checkpoint_hash_mismatch_disables_inference(tmp_path):
    checkpoint = tmp_path / "altered.h5"
    checkpoint.write_bytes(b"not the pinned checkpoint")

    predictor = DiseasePredictor(checkpoint)

    assert not predictor.model_loaded
    assert "SHA-256" in predictor.load_error
    with pytest.raises(RuntimeError, match="checkpoint is unavailable"):
        predictor.predict_image(_png_image_bytes(), generate_gradcam=False)


def test_unavailable_model_returns_service_unavailable(monkeypatch):
    class UnavailablePredictor:
        model_loaded = False

    monkeypatch.setattr(
        DiseasePredictor,
        "get_instance",
        classmethod(lambda cls: UnavailablePredictor()),
    )

    with pytest.raises(HTTPException) as error:
        _get_available_predictor()
    assert error.value.status_code == 503
