"""
AgriSense AI Service — Crop Disease Identification Router
=========================================================
PyTorch deep learning inference with Grad-CAM heatmaps & uncertainty classification.
"""

import base64
import binascii
import logging
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, File, HTTPException, UploadFile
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
    return {
        "architecture": "MobileNetV3-Small (Transfer Learning)",
        "framework": "PyTorch 2.15",
        "input_resolution": "224x224 RGB",
        "num_classes": len(CLASS_NAMES_LIST),
        "explainability": "Grad-CAM (Gradient-weighted Class Activation Mapping)",
        "uncertainty_mechanism": "Calibrated Softmax with Tri-Tier Risk Thresholds",
        "device": "CPU / CUDA Auto-detected",
    }


@router.post("/predict")
async def predict_crop_disease(file: UploadFile = File(...)):
    """
    Accepts multipart leaf image upload and returns pathogen prediction + Grad-CAM heatmap.
    """
    if file.content_type not in ALLOWED_IMAGE_TYPES or Path(file.filename or "").suffix.lower() not in ALLOWED_IMAGE_EXTENSIONS:
        raise HTTPException(status_code=400, detail="Uploaded file must be a JPG, PNG, or WebP image")

    image_bytes = await file.read()
    if len(image_bytes) == 0:
        raise HTTPException(status_code=400, detail="Uploaded image file is empty")
    if len(image_bytes) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="Uploaded image must be 10 MB or smaller")

    predictor = DiseasePredictor.get_instance()
    try:
        result = predictor.predict_image(image_bytes, top_k=3, generate_gradcam=True)
        return result
    except (UnidentifiedImageError, OSError, ValueError) as e:
        raise HTTPException(status_code=400, detail=f"Uploaded file is not a readable image: {e}")
    except Exception as e:
        logger.error(f"Inference error: {e}")
        raise HTTPException(status_code=500, detail=f"Image inference failed: {str(e)}")


@router.post("/predict/base64")
def predict_crop_disease_base64(req: DiseasePredictRequest):
    """
    Accepts base64 encoded image string.
    """
    try:
        raw_b64 = req.image_base64
        if "," in raw_b64:
            raw_b64 = raw_b64.split(",")[1]
        image_bytes = base64.b64decode(raw_b64, validate=True)
    except (binascii.Error, ValueError) as e:
        raise HTTPException(status_code=400, detail=f"Invalid base64 encoding: {e}")
    if not image_bytes:
        raise HTTPException(status_code=400, detail="Uploaded image file is empty")
    if len(image_bytes) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="Uploaded image must be 10 MB or smaller")

    predictor = DiseasePredictor.get_instance()
    try:
        result = predictor.predict_image(image_bytes, top_k=3, generate_gradcam=req.generate_gradcam)
        if req.crop_name and result.get("predicted_crop", "").casefold() != req.crop_name.casefold():
            result["crop_compatibility"] = "mismatch"
            result["uncertainty_advisory"] = "The predicted crop does not match the supplied crop. Verify the image and crop before acting."
        else:
            result["crop_compatibility"] = "matched_or_not_provided"
        return result
    except (UnidentifiedImageError, OSError, ValueError) as e:
        raise HTTPException(status_code=400, detail=f"Uploaded file is not a readable image: {e}")
    except Exception as e:
        logger.error(f"Inference error: {e}")
        raise HTTPException(status_code=500, detail=f"Image inference failed: {str(e)}")
