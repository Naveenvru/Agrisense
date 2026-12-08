"""AgriSense AI Service — Crop Intelligence & Multi-Model Recommendation Router."""
from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from src.crop_intelligence.ranking_engine import (
    BASE_DIR,
    generate_ranked_recommendations,
    missing_required_crop_intelligence_artifacts,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/crop-intelligence", tags=["Crop Recommendation Intelligence"])


class CropIntelligenceRequest(BaseModel):
    state: Optional[str] = Field(default="Karnataka", json_schema_extra={"example": "Karnataka"})
    district: Optional[str] = Field(default="Kolar", json_schema_extra={"example": "Kolar"})
    season: str = Field(default="Kharif", json_schema_extra={"example": "Kharif"})
    soil_ph: Optional[float] = Field(default=None, ge=3.5, le=10.5)
    organic_carbon_g_kg: Optional[float] = Field(default=None, ge=0.0, le=100.0)
    soil_moisture_pct: Optional[float] = Field(default=None, ge=0.0, le=100.0)
    soil_type: Optional[str] = Field(default="Red")
    nitrogen: Optional[float] = Field(default=None, ge=0.0, le=300.0)
    phosphorus: Optional[float] = Field(default=None, ge=0.0, le=300.0)
    potassium: Optional[float] = Field(default=None, ge=0.0, le=300.0)
    temperature_c: Optional[float] = Field(default=None, ge=-10.0, le=55.0)
    humidity_pct: Optional[float] = Field(default=None, ge=0.0, le=100.0)
    rainfall_mm: Optional[float] = Field(default=None, ge=0.0, le=6000.0)
    irrigation_available: bool = Field(default=True)
    irrigation_type: Optional[str] = Field(default="Drip")
    top_k: int = Field(default=5, ge=1, le=10)


@router.get("/health")
def crop_intelligence_health():
    missing = missing_required_crop_intelligence_artifacts()
    eval_path = BASE_DIR / "reports" / "evaluation" / "evaluation_report.json"
    return {
        "status": "operational" if not missing else "artifacts_missing",
        "artifacts_ready": not missing,
        "missing_artifacts": missing,
        "evaluation_ready": eval_path.exists(),
    }


@router.get("/evaluation")
def get_evaluation_summary():
    eval_path = BASE_DIR / "reports" / "evaluation" / "evaluation_report.json"
    if not eval_path.exists():
        raise HTTPException(status_code=404, detail="Crop intelligence evaluation report not generated yet.")
    return json.loads(eval_path.read_text(encoding="utf-8"))


@router.post("/recommend")
def recommend_crops(req: CropIntelligenceRequest):
    missing = missing_required_crop_intelligence_artifacts()
    if missing:
        raise HTTPException(
            status_code=503,
            detail="Required Crop Intelligence artifacts are missing: " + ", ".join(missing),
        )
    try:
        return generate_ranked_recommendations(req.model_dump())
    except FileNotFoundError as exc:
        raise HTTPException(status_code=503, detail=f"Missing required artifact: {exc}") from exc
    except Exception as exc:
        logger.exception("Crop intelligence recommendation failure")
        raise HTTPException(status_code=500, detail=f"Recommendation inference error: {exc}") from exc
