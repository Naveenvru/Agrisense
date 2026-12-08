from __future__ import annotations

import logging
import os

from fastapi import APIRouter, Depends, HTTPException, Request, status

from api.routes.rag import require_service_token
from src.documents.document_extractor import DocumentExtractionError, extract_document

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/documents", tags=["Farmer Documents"])


@router.post("/extract", dependencies=[Depends(require_service_token)])
async def extract_farmer_document(request: Request):
    content_length = request.headers.get("content-length")
    try:
        configured_limit = int(os.getenv("DOCUMENT_MAX_UPLOAD_BYTES", "10485760"))
    except ValueError:
        configured_limit = 10 * 1024 * 1024
    max_bytes = min(max(configured_limit, 1), 10 * 1024 * 1024)
    if content_length:
        try:
            parsed_content_length = int(content_length)
            if parsed_content_length < 0:
                raise ValueError("negative content length")
            if parsed_content_length > max_bytes:
                raise HTTPException(status_code=413, detail={"code": "file_too_large"})
        except ValueError as exc:
            raise HTTPException(status_code=400, detail={"code": "invalid_content_length"}) from exc

    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > max_bytes:
            raise HTTPException(status_code=413, detail={"code": "file_too_large"})
        body.extend(chunk)
    data = bytes(body)
    try:
        return extract_document(data, request.headers.get("content-type", ""))
    except DocumentExtractionError as exc:
        code = 503 if exc.code in {"ocr_provider_unavailable", "extraction_provider_unavailable"} else 422
        raise HTTPException(status_code=code, detail={"code": exc.code, "message": exc.public_message}) from exc
    except Exception as exc:
        logger.exception("Unexpected farmer document extraction failure (%s)", type(exc).__name__)
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail={"code": "unsupported_or_corrupt"}) from exc
