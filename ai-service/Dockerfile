# AgriSense AI Microservice — CPU-Only Portable Offline Container
FROM python:3.11-slim-bookworm AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    HF_HOME=/app/.cache/huggingface \
    KERAS_HOME=/app/.keras_cache \
    TORCH_HOME=/app/.cache/torch \
    OMP_NUM_THREADS=4

WORKDIR /app

# Install minimal OS libraries required by LightGBM (libgomp1), PyMuPDF, Pillow, and Tesseract OCR.
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgomp1 \
    libglib2.0-0 \
    tesseract-ocr \
    tesseract-ocr-eng \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt ./requirements.txt

# Install CPU-only PyTorch and tensorflow-cpu without pulling duplicate GPU/CUDA tensorflow wheels.
RUN python -m pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir torch --index-url https://download.pytorch.org/whl/cpu && \
    pip install --no-cache-dir "tensorflow-cpu>=2.20,<2.21" && \
    pip install --no-cache-dir --no-deps "tf-keras>=2.20,<2.21" && \
    grep -Ev "^(tensorflow|tf-keras)" requirements.txt > requirements.cpu.txt && \
    pip install --no-cache-dir -r requirements.cpu.txt && \
    rm -f requirements.cpu.txt

# Copy source code, model checkpoints, provenance, and pre-built ChromaDB collection.
COPY . .

RUN mkdir -p /app/chroma_db /app/artifacts/agrisense /app/.keras_cache /app/.cache/huggingface /app/.agrisense-runtime

EXPOSE 8000

HEALTHCHECK --interval=20s --timeout=10s --start-period=45s --retries=5 \
  CMD python -c "import json, urllib.request, sys; d=json.loads(urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=5).read()); sys.exit(0 if d.get('status')=='online' and d.get('readiness')=='ready' else 1)"

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
