"""
AgriSense AI Microservice — Main Application Entry Point (Stage 14)
===================================================================
Production FastAPI microservice integrating:
- Price forecasting engines
- TensorFlow EfficientNet disease classification & Grad-CAM
- ChromaDB agricultural RAG
- LangChain multi-provider conversational intelligence
- Bilingual agricultural report generator
"""

import logging
import os
import secrets
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from dotenv import load_dotenv

from api.routes.disease import router as disease_router
from api.routes.intelligence import router as intelligence_router
from api.routes.market import router as market_router
from api.routes.rag import router as rag_router
from api.routes.crop_intelligence import router as crop_intelligence_router
from src.disease_detection.inference.predict import DiseasePredictor
from src.rag.agricultural_kb import AgriculturalRAG
from src.rag.bge_m3_kb import BgeM3AgriculturalKB

load_dotenv(Path(__file__).resolve().parent / ".env")

# Configure structured logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("agrisense-ai")


@asynccontextmanager
async def lifespan(app: FastAPI):
    """
    Startup & shutdown events:
    Preloads disease model weights and ChromaDB collections into RAM.
    """
    logger.info("Initializing AgriSense AI Microservice...")

    # 1. Preload Disease Vision Model
    try:
        predictor = DiseasePredictor.get_instance()
        if predictor.model_loaded:
            logger.info("EfficientNet-B4 disease model is ready on CPU.")
        else:
            logger.error(
                "EfficientNet-B4 disease model is unavailable; disease inference endpoints will return 503."
            )
    except Exception as e:
        logger.warning(f"Disease Vision Model initialization notice: {e}")

    # 2. Preload ChromaDB Vector Knowledge Base
    try:
        rag = AgriculturalRAG()
        logger.info(f"ChromaDB Vector Store loaded ({rag.collection.count()} advisories)")
        bge_kb = BgeM3AgriculturalKB()
        logger.info(f"BGE-M3 Multilingual Vector Store loaded ({bge_kb.count()} advisories)")
    except Exception as e:
        logger.warning(f"ChromaDB initialization notice: {e}")

    logger.info("AgriSense AI Microservice initialization complete.")
    yield
    logger.info("Shutting down AgriSense AI Microservice...")


app = FastAPI(
    title="AgriSense AI Microservice",
    description="Enterprise agricultural intelligence platform providing price forecasting, foliar disease detection, and agronomic RAG.",
    version="2.0.0",
    lifespan=lifespan,
)

PUBLIC_PROBE_PATHS = {
    "/",
    "/health",
    "/api/rag/health",
    "/api/rag/models",
    "/api/rag/languages",
    "/docs",
    "/redoc",
    "/openapi.json",
}


@app.middleware("http")
async def verify_service_to_service_token(request: Request, call_next):
    """
    Fail closed on all operational AI endpoints unless an authenticated caller
    presents the shared X-AgriSense-Service-Token header matching AI_SERVICE_AUTH_TOKEN.
    """
    if request.method == "OPTIONS" or (
        request.method in ("GET", "HEAD") and request.url.path in PUBLIC_PROBE_PATHS
    ):
        return await call_next(request)

    expected_token = os.getenv("AI_SERVICE_AUTH_TOKEN", "").strip()
    if not expected_token:
        return JSONResponse(
            status_code=503,
            content={"detail": "AI service authentication token is not configured."},
        )

    provided_token = request.headers.get("X-AgriSense-Service-Token", "").strip()
    if not provided_token or not secrets.compare_digest(provided_token, expected_token):
        return JSONResponse(
            status_code=401,
            content={"detail": "Unauthorized AI service request."},
        )

    return await call_next(request)

# CORS Middleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Mount Modular Routers
app.include_router(market_router)
app.include_router(disease_router)
app.include_router(intelligence_router)
app.include_router(rag_router)
app.include_router(crop_intelligence_router)


@app.get("/", tags=["Root"])
def root():
    return {
        "service": "AgriSense AI Microservice",
        "status": "online",
        "documentation": "/docs",
        "version": "2.0.0",
    }


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=False)
