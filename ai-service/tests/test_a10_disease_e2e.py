import base64
import io
import time

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from api.routes.disease import DiseasePredictRequest, _apply_crop_compatibility, _normalize_crop_label
from main import app
from src.disease_detection.inference.predict import DiseasePredictor
from src.llm.ollama_provider import OllamaClient


def _sample_png_bytes(color=(58, 128, 62)) -> bytes:
    image = Image.new("RGB", (128, 128), color=color)
    buf = io.BytesIO()
    image.save(buf, format="PNG")
    return buf.getvalue()


def test_crop_alias_normalization():
    assert _normalize_crop_label("Corn (Maize)") == "corn maize"
    assert _normalize_crop_label("Maize") == "corn maize"
    assert _normalize_crop_label("Bell Pepper") == "pepper bell"
    assert _normalize_crop_label("Capsicum") == "pepper bell"

    matched = _apply_crop_compatibility({"predicted_crop": "Corn (Maize)", "uncertainty_advisory": "ok"}, "Maize")
    assert matched["crop_compatibility"] == "matched_or_not_provided"

    mismatch = _apply_crop_compatibility({"predicted_crop": "Tomato", "uncertainty_advisory": "ok"}, "Maize")
    assert mismatch["crop_compatibility"] == "mismatch"


def test_real_candidate_checkpoint_opt_in_e2e_and_readiness(monkeypatch):
    monkeypatch.setenv("AGRISENSE_ALLOW_CANDIDATE_DISEASE_MODEL", "true")
    monkeypatch.setenv("AI_SERVICE_AUTH_TOKEN", "test-a10-token")
    old_instance = DiseasePredictor._instance
    DiseasePredictor._instance = None
    try:
        predictor = DiseasePredictor.get_instance()
        assert predictor.model_loaded is True
        assert predictor.checksum_verified is True
        assert predictor.model_status == "CANDIDATE_OPT_IN"
        assert predictor.is_production_approved is False

        info = predictor.get_model_info()
        assert info["process_running"] is True
        assert info["artifact_exists"] is True
        assert info["artifact_checksum_verified"] is True
        assert info["inference_ready"] is True

        client = TestClient(app)

        # Health endpoint is public and shows full model readiness breakdown
        health_res = client.get("/disease/health")
        assert health_res.status_code == 200
        assert health_res.json()["inference_ready"] is True

        # Unauthenticated inference fails closed (401)
        png_bytes = _sample_png_bytes()
        unauth = client.post(
            "/disease/predict/base64",
            json={"image_base64": base64.b64encode(png_bytes).decode("ascii")},
        )
        assert unauth.status_code == 401

        # Whitespace/newline inside base64 payload succeeds with real inference + Grad-CAM
        raw_b64 = base64.b64encode(png_bytes).decode("ascii")
        spaced_b64 = f"data:image/png;base64,{raw_b64[:40]}\n  {raw_b64[40:]}"
        t0 = time.perf_counter()
        ok_res = client.post(
            "/disease/predict/base64",
            headers={"X-AgriSense-Service-Token": "test-a10-token"},
            json={
                "image_base64": spaced_b64,
                "generate_gradcam": True,
                "crop_name": "Tomato",
            },
        )
        latency_s = time.perf_counter() - t0
        assert ok_res.status_code == 200
        payload = ok_res.json()
        assert payload["architecture"] == "EfficientNetB4"
        assert len(payload["top_predictions"]) == 3
        assert payload["gradcam_heatmap_base64"]
        assert payload["confidence_tier"] in {
            "HIGH_CONFIDENCE",
            "MODERATE_CONFIDENCE",
            "UNCERTAIN_LOW_CONFIDENCE",
        }
        assert latency_s < 30.0

        # Multipart /disease/predict endpoint accepts file + form crop_name
        mp_res = client.post(
            "/disease/predict",
            headers={"X-AgriSense-Service-Token": "test-a10-token"},
            files={"file": ("leaf.png", png_bytes, "image/png")},
            data={"crop_name": "NotAPlantCrop", "generate_gradcam": "false"},
        )
        assert mp_res.status_code == 200
        assert mp_res.json()["crop_compatibility"] == "mismatch"
        assert mp_res.json()["gradcam_heatmap_base64"] is None

        # Invalid MIME/extension rejected cleanly (400)
        bad_mime = client.post(
            "/disease/predict",
            headers={"X-AgriSense-Service-Token": "test-a10-token"},
            files={"file": ("notes.txt", b"hello", "text/plain")},
        )
        assert bad_mime.status_code == 400

        # Corrupted image bytes rejected cleanly (400)
        corrupt = client.post(
            "/disease/predict/base64",
            headers={"X-AgriSense-Service-Token": "test-a10-token"},
            json={"image_base64": base64.b64encode(b"not-an-image").decode("ascii")},
        )
        assert corrupt.status_code == 400
    finally:
        DiseasePredictor._instance = old_instance


def test_ollama_client_parses_configured_host_not_hardcoded_localhost():
    client = OllamaClient(base_url="http://10.0.0.5:11435", model="gemma3:4b")
    health = client.check_health()
    assert health["online"] is False
    assert "10.0.0.5:11435" in health["error"]
