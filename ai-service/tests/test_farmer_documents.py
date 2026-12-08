from __future__ import annotations

import io
import uuid

import pytest
from PIL import Image

from api.routes.rag import private_document_rag_enabled
from src.documents.document_extractor import DocumentExtractionError, _guess_heading, extract_document
from src.rag.ingestion_pipeline import DocumentIngestionPipeline, chunk_private_document_page


class FixedOcr:
    def __init__(self, text: str = "Soil pH 5.4. Organic carbon 0.62 percent."):
        self.text = text
        self.calls = 0

    def extract(self, image):
        self.calls += 1
        assert image.mode == "RGB"
        return self.text, 88.5


def test_text_document_extraction_preserves_page_and_normalizes_whitespace():
    result = extract_document(
        b"Soil report\r\n\r\nSoil pH: 5.4\t\tOrganic carbon: 0.62%",
        "text/plain",
    )
    assert result["page_count"] == 1
    assert result["pages"][0]["page_number"] == 1
    assert result["pages"][0]["section_heading"] == "Soil report"
    assert "\r" not in result["pages"][0]["text"]
    assert result["ocr_used"] is False


def test_section_heading_detection_uses_layout_or_explicit_heading_markers():
    assert _guess_heading("Soil report\n\nSoil pH measured at the lab was 5.4.") == "Soil report"
    assert _guess_heading("The sample showed a soil pH of 5.4.\n\nMore details follow.") is None
    assert _guess_heading("# Laboratory results\nThe pH value is 5.4.") == "Laboratory results"


def test_private_page_chunking_bounds_single_long_paragraphs():
    chunks = chunk_private_document_page(" ".join(f"word{i}" for i in range(1_501)))
    assert len(chunks) > 1
    assert all(len(chunk.split()) <= 600 for chunk in chunks)


def test_pdf_ocr_limit_marks_unprocessed_pages_as_failed(monkeypatch):
    import sys
    from types import ModuleType

    page_count = 51
    blank_image = Image.new("RGB", (8, 8), "white")
    image_bytes = io.BytesIO()
    blank_image.save(image_bytes, format="PNG")

    class PdfPage:
        def extract_text(self):
            return ""

    class Reader:
        pages = [PdfPage() for _ in range(page_count)]
        is_encrypted = False

        def __init__(self, *_args, **_kwargs):
            pass

    pypdf_module = ModuleType("pypdf")
    pypdf_module.PdfReader = Reader

    class RenderedPage:
        def get_pixmap(self, **_kwargs):
            return self

        def tobytes(self, _format):
            return image_bytes.getvalue()

    class PdfDocument:
        def __getitem__(self, _index):
            return RenderedPage()

        def close(self):
            pass

    fitz_module = ModuleType("fitz")
    fitz_module.open = lambda **_kwargs: PdfDocument()
    fitz_module.Matrix = lambda *_args: object()
    monkeypatch.setitem(sys.modules, "pypdf", pypdf_module)
    monkeypatch.setitem(sys.modules, "fitz", fitz_module)

    ocr = FixedOcr()
    result = extract_document(b"%PDF-fake", "application/pdf", ocr_provider=ocr)
    assert ocr.calls == 50
    assert result["page_count"] == page_count
    assert result["failed_pages"] == [51]
    assert "ocr_page_limit_exceeded" in result["warnings"]


def test_uploaded_image_uses_ocr_adapter_and_records_confidence():
    image = Image.new("RGB", (32, 24), "white")
    output = io.BytesIO()
    image.save(output, format="PNG")
    ocr = FixedOcr()
    result = extract_document(output.getvalue(), "image/png", ocr_provider=ocr)
    assert ocr.calls == 1
    assert result["ocr_used"] is True
    assert result["ocr_confidence"] == 88.5
    assert result["pages"][0]["page_number"] == 1
    assert "Soil pH 5.4" in result["pages"][0]["text"]


def test_empty_and_invalid_text_are_not_treated_as_success():
    with pytest.raises(DocumentExtractionError) as empty:
        extract_document(b"  ", "text/plain")
    assert empty.value.code == "extraction_empty"
    with pytest.raises(DocumentExtractionError) as invalid:
        extract_document(b"\xff\xfe", "text/plain")
    assert invalid.value.code == "unsupported_or_corrupt"


def test_corrupt_pdf_is_rejected_without_fabricating_text():
    with pytest.raises(DocumentExtractionError) as error:
        extract_document(b"%PDF-1.7 not-a-pdf", "application/pdf")
    assert error.value.code in {"unsupported_or_corrupt", "extraction_provider_unavailable"}


def test_native_pdf_extraction_keeps_page_references_when_dependency_is_installed():
    pypdf = pytest.importorskip("pypdf")
    writer = pypdf.PdfWriter()
    page = writer.add_blank_page(width=300, height=300)
    # An empty native page is intentionally rejected or routed to OCR; this test
    # verifies that an unreadable scan is never silently reported as extracted.
    output = io.BytesIO()
    writer.write(output)
    with pytest.raises(DocumentExtractionError) as error:
        extract_document(output.getvalue(), "application/pdf", ocr_provider=FixedOcr(""))
    assert error.value.code in {"ocr_provider_unavailable", "extraction_empty"}


def test_private_document_vectors_are_scoped_to_exact_farmer_and_keep_page_source(isolated_bge_rag, monkeypatch):
    monkeypatch.setenv("PRIVATE_DOCUMENT_RAG_ENABLED", "true")
    monkeypatch.setenv("AGRISENSE_A10_04_TENANT_ISOLATION_VERIFIED", "true")
    kb, _, _ = isolated_bge_rag
    pipeline = DocumentIngestionPipeline(kb=kb)
    document_a = str(uuid.uuid4())
    document_b = str(uuid.uuid4())
    query = "What is the soil pH reading in the unique north field laboratory report?"

    pipeline.index_private_document(
        document_id=document_a,
        owner_id="farmer-a",
        title="north-field-soil-report.pdf",
        extraction_version="farmer-doc-extract-v1",
        pages=[{
            "page_number": 3,
            "section_heading": "Laboratory results",
            "text": "North field soil laboratory report. Unique soil pH reading is 5.4. Organic carbon 0.62 percent.",
        }],
    )
    pipeline.index_private_document(
        document_id=document_b,
        owner_id="farmer-b",
        title="south-field-soil-report.pdf",
        extraction_version="farmer-doc-extract-v1",
        pages=[{
            "page_number": 8,
            "section_heading": "South laboratory results",
            "text": "South field soil laboratory report. Unique soil pH reading is 7.1. Organic carbon 0.91 percent.",
        }],
    )

    farmer_a_results = kb.query_knowledge(query, n_results=10, caller_id="farmer-a", caller_role="farmer")
    farmer_b_results = kb.query_knowledge(query, n_results=10, caller_id="farmer-b", caller_role="farmer")
    anonymous_results = kb.query_knowledge(query, n_results=10)

    own_result = next(item for item in farmer_a_results if item.get("document_id") == document_a)
    assert own_result["page_number"] == 3
    assert own_result["section_heading"] == "Laboratory results"
    assert own_result["source_type"] == "farmer_document"
    assert all(item.get("document_id") != document_a for item in farmer_b_results)
    assert all(item.get("document_id") not in {document_a, document_b} for item in anonymous_results)


def test_private_document_reindex_is_idempotent_and_old_chunks_are_removed(isolated_bge_rag):
    kb, _, _ = isolated_bge_rag
    pipeline = DocumentIngestionPipeline(kb=kb)
    document_id = str(uuid.uuid4())
    first = pipeline.index_private_document(
        document_id, "farmer-a", "soil.pdf",
        [{"page_number": 2, "text": "Unique first version lab report, soil nitrogen value is 15."}],
        "extract-v1",
    )
    repeated = pipeline.index_private_document(
        document_id, "farmer-a", "soil.pdf",
        [{"page_number": 2, "text": "Unique first version lab report, soil nitrogen value is 15."}],
        "extract-v1",
    )
    assert first["chunks_indexed"] == repeated["chunks_indexed"]

    pipeline.index_private_document(
        document_id, "farmer-a", "soil.pdf",
        [{"page_number": 4, "text": "Unique replacement version lab report, soil nitrogen value is 21."}],
        "extract-v1",
    )
    current = kb.collection.get(where={"document_id": document_id}, include=["metadatas"])
    assert len(current["ids"]) == 1
    assert current["metadatas"][0]["page_number"] == 4


def test_private_document_deletion_only_removes_requested_owner_document(isolated_bge_rag, monkeypatch):
    monkeypatch.setenv("PRIVATE_DOCUMENT_RAG_ENABLED", "true")
    monkeypatch.setenv("AGRISENSE_A10_04_TENANT_ISOLATION_VERIFIED", "true")
    kb, _, _ = isolated_bge_rag
    pipeline = DocumentIngestionPipeline(kb=kb)
    document_a, document_b = str(uuid.uuid4()), str(uuid.uuid4())
    text_a = "Unique orchard sample A report: pH value is 4.8."
    text_b = "Unique orchard sample B report: pH value is 6.8."
    pipeline.index_private_document(document_a, "farmer-a", "a.txt", [{"page_number": 1, "text": text_a}], "v1")
    pipeline.index_private_document(document_b, "farmer-b", "b.txt", [{"page_number": 1, "text": text_b}], "v1")

    removed = pipeline.delete_private_document(document_a, "farmer-a")
    remaining = kb.query_knowledge("Unique orchard sample B report", n_results=10, caller_id="farmer-b", caller_role="farmer")
    assert removed["deleted_chunks"] == 1
    assert any(item.get("document_id") == document_b for item in remaining)
    assert not any(item.get("document_id") == document_a for item in remaining)


def test_private_document_retrieval_stays_disabled_without_both_flags(isolated_bge_rag, monkeypatch):
    kb, _, _ = isolated_bge_rag
    pipeline = DocumentIngestionPipeline(kb=kb)
    document_id = str(uuid.uuid4())
    pipeline.index_private_document(
        document_id,
        "farmer-a",
        "private.txt",
        [{"page_number": 1, "text": "Unique private soil result has pH 5.2."}],
        "v1",
    )
    monkeypatch.setenv("PRIVATE_DOCUMENT_RAG_ENABLED", "true")
    monkeypatch.setenv("AGRISENSE_A10_04_TENANT_ISOLATION_VERIFIED", "false")

    results = kb.query_knowledge("Unique private soil result", caller_id="farmer-a", caller_role="farmer")

    assert all(item.get("document_id") != document_id for item in results)


def test_private_document_activation_requires_both_explicit_verification_flags(monkeypatch):
    monkeypatch.setenv("PRIVATE_DOCUMENT_RAG_ENABLED", "true")
    monkeypatch.setenv("AGRISENSE_A10_04_TENANT_ISOLATION_VERIFIED", "false")
    assert private_document_rag_enabled() is False
    monkeypatch.setenv("AGRISENSE_A10_04_TENANT_ISOLATION_VERIFIED", "true")
    assert private_document_rag_enabled() is True
