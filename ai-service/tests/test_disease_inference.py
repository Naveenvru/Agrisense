import base64
import io
import shutil
from pathlib import Path
from uuid import uuid4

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


@pytest.fixture
def tmp_path():
    workspace_fixture_root = Path(__file__).resolve().parent / ".a10_06_fixtures"
    workspace_fixture_root.mkdir(exist_ok=True)
    fixture_path = workspace_fixture_root / uuid4().hex
    fixture_path.mkdir()
    try:
        yield fixture_path
    finally:
        resolved_root = workspace_fixture_root.resolve()
        resolved_target = fixture_path.resolve()
        if not resolved_target.is_relative_to(resolved_root):
            raise RuntimeError("Refusing to clean a test fixture outside its workspace fixture root")
        shutil.rmtree(resolved_target)


@pytest.fixture(scope="module")
def predictor():
    instance = DiseasePredictor.get_instance()
    if not instance.model_loaded and "status is CANDIDATE" in (instance.load_error or ""):
        pytest.skip("The pinned checkpoint remains a candidate until provenance and test evidence are approved.")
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
    assert result["confidence_tier"] == "UNCERTAIN_CROP_MISMATCH"
    assert result["requires_expert_verification"] is True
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
    assert "approved registry artifact path" in predictor.load_error
    with pytest.raises(RuntimeError, match="checkpoint is unavailable"):
        predictor.predict_image(_png_image_bytes(), generate_gradcam=False)


def test_unapproved_pinned_checkpoint_fails_closed(monkeypatch):
    # Do not let a process-level candidate opt-in weaken this fail-closed test.
    monkeypatch.setenv("AGRISENSE_ALLOW_CANDIDATE_DISEASE_MODEL", "false")
    instance = DiseasePredictor()

    assert not instance.model_loaded
    assert instance.model_status == "CANDIDATE"
    assert "CANDIDATE" in instance.load_error


def test_disease_preprocessing_contract_is_explicit():
    image = Image.new("RGB", (12, 20), color=(54, 132, 72))
    tensor = DiseasePredictor.preprocess_image(image)

    assert tensor.shape == (1, 380, 380, 3)
    assert tensor.dtype == np.float32
    assert tensor.min() >= 0
    assert tensor.max() <= 255


def test_pinned_checkpoint_artifact_loads_and_runs_isolated_real_inference():
    keras = pytest.importorskip("tf_keras")
    checkpoint = (
        Path(__file__).resolve().parents[1]
        / "models"
        / "disease"
        / "plant_disease_efficientnetb4.h5"
    )
    assert DiseasePredictor._sha256(checkpoint) == "4f34b8da5c996362a6d20582a090f1f9a67926e591922156a780046c66493fed"
    model = keras.models.load_model(checkpoint, compile=False)
    sample = DiseasePredictor.preprocess_image(Image.new("RGB", (96, 72), color=(54, 132, 72)))
    probabilities = np.asarray(model(sample, training=False), dtype=np.float32)

    assert tuple(model.input_shape[1:]) == (380, 380, 3)
    assert probabilities.shape == (1, 38)
    assert np.isfinite(probabilities).all()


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
