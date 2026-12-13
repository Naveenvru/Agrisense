"""
AgriSense AI Service — Crop Disease Classification Router
=========================================================
EfficientNet-B4 inference with Grad-CAM heatmaps and uncertainty messaging.
"""

import base64
import binascii
import logging
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from PIL import UnidentifiedImageError
from pydantic import BaseModel, Field

from src.disease_detection.datasets.plantvillage_loader import (
    CLASS_NAMES_LIST,
    PLANTVILLAGE_CLASSES,
)
from src.disease_detection.inference.predict import DiseasePredictor

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/disease", tags=["Disease Detection"])
MAX_IMAGE_BYTES = 10 * 1024 * 1024
ALLOWED_IMAGE_TYPES = {"image/jpeg", "image/png", "image/webp"}
ALLOWED_IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}


class DiseasePredictRequest(BaseModel):
    image_base64: str = Field(..., description="Base64 encoded image string (JPEG/PNG)")
    generate_gradcam: bool = Field(default=True, description="Whether to compute Grad-CAM heatmap")
    crop_name: Optional[str] = Field(default=None, description="Optional farmer-provided crop name")


@router.get("/classes")
def get_supported_classes():
    return {
        "total_classes": len(CLASS_NAMES_LIST),
        "classes": PLANTVILLAGE_CLASSES,
    }


@router.get("/models")
def get_model_info():
    return DiseasePredictor.get_instance().get_model_info()


@router.get("/health")
def get_disease_health():
    info = DiseasePredictor.get_instance().get_model_info()
    return {
        "status": "ready" if info["inference_ready"] else "degraded",
        "process_running": info["process_running"],
        "artifact_exists": info["artifact_exists"],
        "artifact_checksum_verified": info["artifact_checksum_verified"],
        "model_status": info["model_status"],
        "model_loaded": info["model_loaded"],
        "inference_ready": info["inference_ready"],
        "is_production_approved": info["is_production_approved"],
        "unavailable_reason": info["unavailable_reason"],
    }


CROP_ALIASES = {
    "corn": "corn maize",
    "maize": "corn maize",
    "corn maize": "corn maize",
    "sweet corn": "corn maize",
    "bell pepper": "pepper bell",
    "capsicum": "pepper bell",
    "pepper bell": "pepper bell",
    "pepper": "pepper bell",
    "sour cherry": "cherry",
    "cherry including sour": "cherry",
}


def _normalize_crop_label(crop: str) -> str:
    cleaned = " ".join("".join(ch.lower() if ch.isalnum() else " " for ch in crop).split())
    return CROP_ALIASES.get(cleaned, cleaned)


def _apply_crop_compatibility(result: Dict[str, Any], crop_name: Optional[str]) -> Dict[str, Any]:
    if crop_name and _normalize_crop_label(result.get("predicted_crop", "")) != _normalize_crop_label(crop_name):
        result["crop_compatibility"] = "mismatch"
        result["confidence_tier"] = "UNCERTAIN_CROP_MISMATCH"
        result["requires_expert_verification"] = True
        result["uncertainty_advisory"] = "The predicted crop does not match the supplied crop. Verify the image and crop before acting."
    else:
        result["crop_compatibility"] = "matched_or_not_provided"
    return result


def _get_available_predictor() -> DiseasePredictor:
    predictor = DiseasePredictor.get_instance()
    if not predictor.model_loaded:
        raise HTTPException(
            status_code=503,
            detail="The verified EfficientNet-B4 disease model is unavailable.",
        )
    return predictor


@router.post("/predict")
def predict_crop_disease(
    file: UploadFile = File(...),
    crop_name: Optional[str] = Form(default=None),
    generate_gradcam: bool = Form(default=True),
):
    """
    Accepts multipart leaf image upload and returns pathogen prediction + Grad-CAM heatmap.
    """
    if file.content_type not in ALLOWED_IMAGE_TYPES or Path(file.filename or "").suffix.lower() not in ALLOWED_IMAGE_EXTENSIONS:
        raise HTTPException(status_code=400, detail="Uploaded file must be a JPG, PNG, or WebP image")

    image_bytes = file.file.read()
    if len(image_bytes) == 0:
        raise HTTPException(status_code=400, detail="Uploaded image file is empty")
    if len(image_bytes) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="Uploaded image must be 10 MB or smaller")

    predictor = _get_available_predictor()
    try:
        result = predictor.predict_image(image_bytes, top_k=3, generate_gradcam=generate_gradcam)
        return _apply_crop_compatibility(result, crop_name)
    except (UnidentifiedImageError, OSError, ValueError) as e:
        raise HTTPException(status_code=400, detail=f"Uploaded file is not a readable image: {e}")
    except Exception as e:
        logger.exception("Disease inference failed")
        raise HTTPException(status_code=500, detail="Image inference failed") from e


@router.post("/predict/base64")
def predict_crop_disease_base64(req: DiseasePredictRequest):
    """
    Accepts base64 encoded image string.
    """
    try:
        raw_b64 = req.image_base64
        if "," in raw_b64:
            raw_b64 = raw_b64.split(",", 1)[1]
        cleaned_b64 = "".join(raw_b64.split())
        image_bytes = base64.b64decode(cleaned_b64, validate=True)
    except (binascii.Error, ValueError) as e:
        raise HTTPException(status_code=400, detail=f"Invalid base64 encoding: {e}")
    if not image_bytes:
        raise HTTPException(status_code=400, detail="Uploaded image file is empty")
    if len(image_bytes) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="Uploaded image must be 10 MB or smaller")

    predictor = _get_available_predictor()
    try:
        result = predictor.predict_image(image_bytes, top_k=3, generate_gradcam=req.generate_gradcam)
        return _apply_crop_compatibility(result, req.crop_name)
    except (UnidentifiedImageError, OSError, ValueError) as e:
        raise HTTPException(status_code=400, detail=f"Uploaded file is not a readable image: {e}")
    except Exception as e:
        logger.exception("Disease inference failed")
        raise HTTPException(status_code=500, detail="Image inference failed") from e
