from __future__ import annotations

import io
import logging
import os
import re
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Protocol

from PIL import Image, ImageOps

logger = logging.getLogger(__name__)

EXTRACTION_VERSION = "farmer-doc-extract-v1"
MAX_DOCUMENT_PAGES = 200
MAX_EXTRACTED_CHARACTERS = 500_000
MIN_NATIVE_PAGE_CHARACTERS = 24
MAX_IMAGE_PIXELS = 80_000_000


class DocumentExtractionError(Exception):
    def __init__(self, code: str, public_message: str):
        super().__init__(public_message)
        self.code = code
        self.public_message = public_message


class OcrProvider(Protocol):
    def extract(self, image: Image.Image) -> tuple[str, Optional[float]]: ...


@dataclass
class TesseractOcrProvider:
    """CPU OCR adapter. The Python package and system Tesseract binary are separate requirements."""

    def extract(self, image: Image.Image) -> tuple[str, Optional[float]]:
        try:
            import pytesseract  # type: ignore
            from pytesseract import Output  # type: ignore
        except ImportError as exc:
            raise DocumentExtractionError(
                "ocr_provider_unavailable",
                "OCR is not configured on this server.",
            ) from exc

        command = os.getenv("TESSERACT_CMD", "").strip()
        if command:
            pytesseract.pytesseract.tesseract_cmd = command
        try:
            data = pytesseract.image_to_data(
                image,
                lang=os.getenv("TESSERACT_LANGUAGES", "eng"),
                config="--psm 6",
                output_type=Output.DICT,
                timeout=30,
            )
            words: List[str] = []
            confidences: List[float] = []
            for word, raw_confidence in zip(data.get("text", []), data.get("conf", [])):
                value = str(word or "").strip()
                try:
                    confidence = float(raw_confidence)
                except (TypeError, ValueError):
                    confidence = -1.0
                if value:
                    words.append(value)
                    if confidence >= 0:
                        confidences.append(confidence)
            text = " ".join(words)
            confidence = round(sum(confidences) / len(confidences), 2) if confidences else None
            return text, confidence
        except DocumentExtractionError:
            raise
        except Exception as exc:
            logger.info("Configured OCR provider could not process a page (%s)", type(exc).__name__)
            raise DocumentExtractionError(
                "ocr_page_failed",
                "OCR could not read one or more pages.",
            ) from exc


def _normalize_text(value: str) -> str:
    value = value.replace("\x00", "").replace("\r\n", "\n").replace("\r", "\n")
    value = re.sub(r"[\t \f\v]+", " ", value)
    value = re.sub(r" *\n *", "\n", value)
    value = re.sub(r"\n{3,}", "\n\n", value)
    return value.strip()


def _guess_heading(text: str) -> Optional[str]:
    lines = text.splitlines()
    for index, line in enumerate(lines):
        candidate = line.strip()
        if not candidate or len(candidate) > 120 or len(candidate.split()) > 16:
            continue
        markdown_heading = re.fullmatch(r"#{1,6}\s+(.{2,120})", candidate)
        if markdown_heading:
            return markdown_heading.group(1).strip()
        numbered_heading = re.fullmatch(r"\d+(?:\.\d+){0,4}[.)]?\s+([A-Z][^:.!?]{2,100})", candidate)
        if numbered_heading:
            return numbered_heading.group(1).strip()
        if (
            index == 0
            and len(lines) > 1
            and not lines[1].strip()
            and re.fullmatch(r"[A-Z][A-Za-z0-9 &()/\-]{1,80}", candidate)
        ):
            return candidate
        if (
            len(candidate.split()) >= 2
            and candidate == candidate.upper()
            and re.fullmatch(r"[A-Z0-9][A-Z0-9 &()/\-]*", candidate)
            and any(character.isalpha() for character in candidate)
        ):
            return candidate
    return None


def _page(page_number: int, text: str, confidence: Optional[float] = None) -> Dict[str, Any]:
    normalized = _normalize_text(text)
    return {
        "page_number": page_number,
        "text": normalized,
        "section_heading": _guess_heading(normalized),
        "ocr_confidence": confidence,
    }


def _check_total_size(pages: List[Dict[str, Any]]) -> int:
    count = sum(len(page["text"]) for page in pages)
    if count > MAX_EXTRACTED_CHARACTERS:
        raise DocumentExtractionError(
            "document_text_limit_exceeded",
            "The document contains more text than this service can safely process.",
        )
    if count < 4:
        raise DocumentExtractionError("extraction_empty", "No readable text was found in the document.")
    return count


def _make_result(
    pages: List[Dict[str, Any]],
    *,
    ocr_used: bool,
    confidences: List[float],
    failed_pages: List[int],
    warnings: List[str],
) -> Dict[str, Any]:
    chars = _check_total_size(pages)
    confidence = round(sum(confidences) / len(confidences), 2) if confidences else None
    return {
        "pages": pages,
        "page_count": len(pages),
        "extracted_character_count": chars,
        "ocr_used": ocr_used,
        "ocr_confidence": confidence,
        "failed_pages": sorted(set(failed_pages)),
        "warnings": sorted(set(warnings)),
        "extraction_version": EXTRACTION_VERSION,
    }


def extract_document(
    data: bytes,
    mime_type: str,
    ocr_provider: Optional[OcrProvider] = None,
) -> Dict[str, Any]:
    if not data:
        raise DocumentExtractionError("empty_upload", "The uploaded document is empty.")
    if len(data) > 10 * 1024 * 1024:
        raise DocumentExtractionError("file_too_large", "The document exceeds the upload size limit.")

    mime = (mime_type or "").lower().split(";")[0].strip()
    if mime == "text/plain":
        try:
            text = data.decode("utf-8", errors="strict")
        except UnicodeDecodeError as exc:
            raise DocumentExtractionError("unsupported_or_corrupt", "The text document is not valid UTF-8.") from exc
        if "\x00" in text:
            raise DocumentExtractionError("unsupported_or_corrupt", "The text document is invalid.")
        pages = [_page(1, text)]
        return _make_result(pages, ocr_used=False, confidences=[], failed_pages=[], warnings=[])

    provider = ocr_provider or TesseractOcrProvider()
    if mime in {"image/jpeg", "image/png"}:
        try:
            Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS
            image = Image.open(io.BytesIO(data))
            image.verify()
            image = Image.open(io.BytesIO(data))
            image = ImageOps.exif_transpose(image).convert("RGB")
        except Exception as exc:
            raise DocumentExtractionError("unsupported_or_corrupt", "The image document is invalid or unreadable.") from exc
        try:
            text, confidence = provider.extract(image)
        except DocumentExtractionError as exc:
            raise exc
        page = _page(1, text, confidence)
        return _make_result(
            [page], ocr_used=True,
            confidences=[confidence] if confidence is not None else [],
            failed_pages=[] if page["text"] else [1],
            warnings=[] if page["text"] else ["ocr_returned_no_text"],
        )

    if mime != "application/pdf" or not data.startswith(b"%PDF-"):
        raise DocumentExtractionError("unsupported_or_corrupt", "The document type or file signature is not supported.")

    try:
        from pypdf import PdfReader  # type: ignore
    except ImportError as exc:
        raise DocumentExtractionError("extraction_provider_unavailable", "PDF text extraction is not installed on this server.") from exc

    try:
        reader = PdfReader(io.BytesIO(data), strict=True)
        if reader.is_encrypted:
            raise DocumentExtractionError("unsupported_or_corrupt", "Password-protected PDF files are not supported.")
        if not reader.pages or len(reader.pages) > MAX_DOCUMENT_PAGES:
            raise DocumentExtractionError("unsupported_or_corrupt", "The PDF page count is outside supported limits.")
        pages = [_page(index + 1, page.extract_text() or "") for index, page in enumerate(reader.pages)]
    except DocumentExtractionError:
        raise
    except Exception as exc:
        raise DocumentExtractionError("unsupported_or_corrupt", "The PDF file is corrupted or unreadable.") from exc

    needs_ocr = [index for index, page in enumerate(pages) if len(page["text"]) < MIN_NATIVE_PAGE_CHARACTERS]
    if not needs_ocr:
        return _make_result(pages, ocr_used=False, confidences=[], failed_pages=[], warnings=[])

    ocr_used = False
    confidences: List[float] = []
    failed_pages: List[int] = []
    warnings: List[str] = []
    try:
        import fitz  # type: ignore
        pdf = fitz.open(stream=data, filetype="pdf")
    except Exception:
        fitz = None
        pdf = None
        warnings.append("pdf_page_renderer_unavailable")

    for index in needs_ocr[:50]:
        page_number = index + 1
        if pdf is None:
            failed_pages.append(page_number)
            continue
        try:
            pixmap = pdf[index].get_pixmap(matrix=fitz.Matrix(2, 2), alpha=False)
            image = Image.open(io.BytesIO(pixmap.tobytes("png"))).convert("RGB")
            text, confidence = provider.extract(image)
            ocr_used = True
            normalized = _normalize_text(text)
            if normalized:
                pages[index] = _page(page_number, normalized, confidence)
            else:
                failed_pages.append(page_number)
                warnings.append("ocr_returned_no_text")
            if confidence is not None:
                confidences.append(confidence)
        except DocumentExtractionError as exc:
            failed_pages.append(page_number)
            warnings.append(exc.code)
        except Exception as exc:
            logger.info("OCR failed for a PDF page (%s)", type(exc).__name__)
            failed_pages.append(page_number)
            warnings.append("ocr_page_failed")
    if len(needs_ocr) > 50:
        failed_pages.extend(index + 1 for index in needs_ocr[50:])
        warnings.append("ocr_page_limit_exceeded")
    if pdf is not None:
        pdf.close()

    if not any(page["text"] for page in pages):
        code = "ocr_provider_unavailable" if any("unavailable" in warning for warning in warnings) else "extraction_empty"
        public = "OCR is not configured on this server." if code == "ocr_provider_unavailable" else "No readable text was found in the document."
        raise DocumentExtractionError(code, public)
    return _make_result(
        pages,
        ocr_used=ocr_used,
        confidences=confidences,
        failed_pages=failed_pages,
        warnings=warnings,
    )
