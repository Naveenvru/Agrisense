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
from contextlib import asynccontextmanager
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

# Load the AI service's local environment before importing route modules.
load_dotenv(Path(__file__).resolve().parent / ".env")

from api.routes.disease import router as disease_router
from api.routes.intelligence import router as intelligence_router
from api.routes.market import router as market_router
from api.routes.rag import router as rag_router
from src.disease_detection.inference.predict import DiseasePredictor
from src.rag.agricultural_kb import AgriculturalRAG
from src.rag.bge_m3_kb import BgeM3AgriculturalKB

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
        stats = bge_kb.get_stats()
        if stats.get("is_bge_m3"):
            logger.info("Transformer embedding model %s loaded (%s advisories).", stats["embedding_model"], stats["document_count"])
        else:
            logger.warning(
                "RAG is using %s rather than BGE-M3 (%s advisories): %s",
                stats.get("embedding_backend"),
                stats.get("document_count"),
                stats.get("embedding_limitations"),
            )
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
