"""
AgriSense AI Service — Agricultural Document Ingestion Pipeline (Phase 3)
========================================================================
Production ingestion pipeline supporting:
- Multi-format documents: .txt, .csv, .pdf, .docx, .json
- Semantic text chunking (500–800 words / tokens with configurable overlap)
- Automatic language detection (Kannada, Hindi, English, etc.)
- Metadata extraction (crop, category, topic, publisher, source)
- Memory-safe batch upserting into ChromaDB 'agrisense_bge_m3_v3'
"""

import csv
import hashlib
import io
import json
import logging
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from src.rag.bge_m3_embeddings import detect_language
from src.rag.bge_m3_kb import BgeM3AgriculturalKB

logger = logging.getLogger(__name__)

# Agricultural Topic & Category Matching Rules
CATEGORY_KEYWORDS = {
    "Crop Knowledge": ["cultivation", "sowing", "variety", "transplanting", "harvesting", "ಬೆಳೆ", "ನಾಟಿ", "ತಳಿ"],
    "Fertilizer & Nutrient": ["fertilizer", "npk", "urea", "phosphorus", "potash", "zinc", "ಗೊಬ್ಬರ", "ಪೋಷಕಾಂಶ", "खाद"],
    "Disease Management": ["blight", "rust", "wilt", "fungus", "rot", "koleroga", "ರೋಗ", "ಕೊಳೆರೋಗ", "झुलसा"],
    "Pest Control": ["pest", "borer", "hopper", "bollworm", "armyworm", "thrips", "ಕೀಟ", "ಹುಳು", "कीट"],
    "Irrigation Guidelines": ["irrigation", "water", "drip", "sprinkler", "awd", "drainage", "ನೀರಾವರಿ", "ನೀರು", "सिंचाई"],
    "Soil Health & Management": ["soil", "acidity", "lime", "carbon", "salinity", "ಮಣ್ಣು", "ಸುಣ್ಣ", "मिट्टी"],
    "Government Schemes": ["scheme", "subsidy", "raitha siri", "pm-kisan", "pmfby", "krishi bhagya", "ಯೋಜನೆ", "ಸಹಾಯಧನ", "योजना"],
    "Research & Extension": ["research", "bulletin", "icar", "uas", "trial", "extension", "ಸಂಶೋಧನೆ", "अनुसंधान"],
}

CROP_KEYWORDS = {
    "Arecanut": ["arecanut", "areca", "betelnut", "ಅಡಿಕೆ", "ಸುಪಾರಿ"],
    "Coconut": ["coconut", "ತೆಂಗು", "ತೆಂಗಿನಕಾಯಿ", "ನಾರಿಯಲ್"],
    "Paddy": ["paddy", "rice", "ಭತ್ತ", "ಅಕ್ಕಿ", "धान", "चावल"],
    "Ragi": ["ragi", "finger millet", "ರಾಗಿ", "रागी"],
    "Tomato": ["tomato", "ಟೊಮೆಟೊ", "ತೊಗರಿ", "टमाटर"],
    "Potato": ["potato", "ಆಲೂಗಡ್ಡೆ", "आलू"],
    "Cotton": ["cotton", "ಹತ್ತಿ", "कपास"],
    "Maize": ["maize", "corn", "ಮೆಕ್ಕೆಜೋಳ", "मक्का"],
    "Sugarcane": ["sugarcane", "ಕಬ್ಬು", "गन्ना"],
    "Black Pepper": ["pepper", "ಕಾಳುಮೆಣಸು", "काली मिर्च"],
    "Green Chilli": ["chilli", "ಮೆಣಸಿನಕಾಯಿ", "मिर्च"],
    "Wheat": ["wheat", "ಗೋಧಿ", "गेहूं"],
}


def infer_metadata(text: str, filename: str = "") -> Dict[str, str]:
    """Infers crop, category, topic, and language from text and filename."""
    norm = f"{filename} {text[:2000]}".lower()
    
    # 1. Infer Language
    lang = detect_language(text[:1000])

    # 2. Infer Crop
    detected_crop = "General"
    for crop, kw_list in CROP_KEYWORDS.items():
        if any(kw.lower() in norm for kw in kw_list):
            detected_crop = crop
            break

    # 3. Infer Category
    detected_category = "Crop Knowledge"
    for cat, kw_list in CATEGORY_KEYWORDS.items():
        if any(kw.lower() in norm for kw in kw_list):
            detected_category = cat
            break

    # 4. Infer Topic
    topic = f"{detected_crop} {detected_category}"

    return {
        "crop": detected_crop,
        "category": detected_category,
        "topic": topic,
        "language": lang,
    }


def chunk_text(
    text: str,
    chunk_size: int = 600,
    overlap: int = 80,
) -> List[str]:
    """
    Splits text into semantically cohesive passages based on paragraph & sentence boundaries.
    """
    if not text:
        return []

    # Clean superfluous whitespace
    text = re.sub(r"\r\n|\r", "\n", text)
    paragraphs = [p.strip() for p in text.split("\n\n") if p.strip()]

    chunks: List[str] = []
    current_chunk: List[str] = []
    current_length = 0

    for para in paragraphs:
        words = para.split()
        if not words:
            continue

        if current_length + len(words) <= chunk_size:
            current_chunk.append(para)
            current_length += len(words)
        else:
            if current_chunk:
                chunks.append("\n\n".join(current_chunk))
            # Keep tail words for overlap if feasible
            tail = current_chunk[-1].split() if current_chunk else []
            overlap_words = tail[-overlap:] if len(tail) >= overlap else tail
            overlap_text = " ".join(overlap_words)
            
            current_chunk = [overlap_text, para] if overlap_text else [para]
            current_length = len(overlap_words) + len(words)

    if current_chunk:
        chunks.append("\n\n".join(current_chunk))

    return chunks if chunks else [text]


def chunk_private_document_page(
    text: str,
    chunk_size: int = 600,
    overlap: int = 80,
) -> List[str]:
    """Chunk a page while bounding even a single unusually long paragraph."""
    paragraphs = [part.strip() for part in re.split(r"\n\s*\n", text or "") if part.strip()]
    chunks: List[str] = []
    current: List[str] = []
    current_words = 0

    def flush() -> None:
        nonlocal current, current_words
        if current:
            chunks.append("\n\n".join(current))
            current = []
            current_words = 0

    for paragraph in paragraphs:
        words = paragraph.split()
        if len(words) > chunk_size:
            flush()
            step = max(1, chunk_size - overlap)
            start = 0
            while start < len(words):
                chunks.append(" ".join(words[start:start + chunk_size]))
                start += step
            continue
        if current and current_words + len(words) > chunk_size:
            flush()
        current.append(paragraph)
        current_words += len(words)

    flush()
    return chunks


class DocumentIngestionPipeline:
    """
    Manages loading, chunking, and indexing external documents into AgriSense RAG.
    """

    def __init__(self, kb: Optional[BgeM3AgriculturalKB] = None):
        self.kb = kb or BgeM3AgriculturalKB()

    def index_private_document(
        self,
        document_id: str,
        owner_id: str,
        title: str,
        pages: List[Dict[str, Any]],
        extraction_version: str,
    ) -> Dict[str, Any]:
        """Index a verified server-owned document with staged, fail-closed visibility."""
        if not re.fullmatch(r"[0-9a-fA-F-]{36}", str(document_id or "")):
            raise ValueError("document_id must be a server-generated UUID")
        owner = str(owner_id or "").strip()
        if not owner:
            raise ValueError("Authenticated farmer identity is required")
        if not pages:
            raise ValueError("Extracted document pages are required")

        chunks: List[Dict[str, Any]] = []
        for page in pages:
            page_text = str(page.get("text") or "").strip()
            if not page_text:
                continue
            page_number = page.get("page_number")
            if page_number is not None:
                try:
                    page_number = int(page_number)
                except (TypeError, ValueError):
                    page_number = None
                if page_number is not None and page_number < 1:
                    page_number = None
            section = str(page.get("section_heading") or "").strip()[:160]
            for part_index, content in enumerate(chunk_private_document_page(page_text, chunk_size=600, overlap=80)):
                if content.strip():
                    chunks.append({
                        "content": content,
                        "page_number": page_number,
                        "section_heading": section,
                        "page_part": part_index,
                    })
        if not chunks:
            raise ValueError("Document extraction produced no indexable text")

        full_text = "\n".join(str(page.get("text") or "") for page in pages)
        content_hash = hashlib.sha256(full_text.encode("utf-8")).hexdigest()
        version_hash = hashlib.sha256(
            f"{extraction_version}:{content_hash}".encode("utf-8")
        ).hexdigest()[:16]
        owner_hash = hashlib.sha256(owner.encode("utf-8")).hexdigest()[:24]
        vector_ids = [
            f"farmer_doc_{owner_hash}_{document_id.lower()}_{version_hash}_{index}"
            for index in range(len(chunks))
        ]
        now_iso = datetime.now(timezone.utc).isoformat()
        embedding_model = str(getattr(self.kb.embedding_fn, "model_name", "bge-m3-or-deterministic-fallback"))
        staged_metadata: List[Dict[str, Any]] = []
        for index, chunk in enumerate(chunks):
            metadata: Dict[str, Any] = {
                "document_id": document_id.lower(),
                "chunk_id": vector_ids[index],
                "title": str(title or "Farmer document")[:255],
                "publisher": "Farmer-uploaded private document",
                "source_url": "",
                "crop": "General",
                "category": "Farmer Document",
                "topic": "Farmer Document",
                "language": detect_language(chunk["content"][:1000]),
                "access_scope": "unverified",
                "owner_id": owner,
                "farmer_id": owner,
                "visibility": "unverified",
                "index_state": "staged",
                "source_type": "farmer_document",
                "schema_version": "2",
                "extraction_version": str(extraction_version or "unknown")[:40],
                "embedding_model": embedding_model[:120],
                "content_sha256": hashlib.sha256(chunk["content"].encode("utf-8")).hexdigest(),
                "chunk_index": index,
                "ingested_at": now_iso,
                "updated_at": now_iso,
            }
            if chunk["page_number"] is not None:
                metadata["page_number"] = chunk["page_number"]
            if chunk["section_heading"]:
                metadata["section_heading"] = chunk["section_heading"]
            staged_metadata.append(metadata)

        # The first write remains invisible to RAG. Only after every chunk exists
        # do we hide the previous version and publish the new one as private.
        self.kb.collection.upsert(
            ids=vector_ids,
            documents=[chunk["content"] for chunk in chunks],
            metadatas=staged_metadata,
        )
        stored = self.kb.collection.get(ids=vector_ids, include=["metadatas"])
        if len(stored.get("ids") or []) != len(vector_ids):
            raise RuntimeError("Not all document chunks were persisted")

        previous = self.kb.collection.get(
            where={"$and": [
                {"document_id": document_id.lower()},
                {"owner_id": owner},
                {"source_type": "farmer_document"},
            ]},
            include=["metadatas"],
        )
        old_ids = [item for item in (previous.get("ids") or []) if item not in set(vector_ids)]
        try:
            if old_ids:
                old_metadata = previous.get("metadatas") or []
                old_by_id = {
                    item_id: dict(metadata or {})
                    for item_id, metadata in zip(previous.get("ids") or [], old_metadata)
                }
                self.kb.collection.update(
                    ids=old_ids,
                    metadatas=[{
                        **old_by_id.get(item_id, {}),
                        "access_scope": "unverified",
                        "visibility": "unverified",
                        "index_state": "superseded",
                        "updated_at": now_iso,
                    } for item_id in old_ids],
                )
            self.kb.collection.update(
                ids=vector_ids,
                metadatas=[{
                    **dict(metadata or {}),
                    "access_scope": "farmer_private",
                    "visibility": "private",
                    "index_state": "ready",
                    "updated_at": now_iso,
                } for metadata in (stored.get("metadatas") or [])],
            )
        except Exception:
            # Best-effort rollback to an excluded state; unknown/staged metadata is
            # never treated as public by the A10-04 query path.
            try:
                self.kb.collection.update(
                    ids=vector_ids,
                    metadatas=[{**item, "access_scope": "unverified", "visibility": "unverified", "index_state": "staged"} for item in staged_metadata],
                )
            except Exception:
                logger.exception("Could not quarantine partially activated document vectors %s", document_id)
            raise

        if old_ids:
            try:
                self.kb.collection.delete(ids=old_ids)
            except Exception:
                logger.warning("Superseded document chunks remain stored but excluded for document %s", document_id)

        return {
            "success": True,
            "document_id": document_id.lower(),
            "chunks_indexed": len(vector_ids),
            "embedding_model": embedding_model,
            "extraction_version": str(extraction_version or "unknown"),
            "content_sha256": content_hash,
        }

    def delete_private_document(self, document_id: str, owner_id: str) -> Dict[str, Any]:
        """Delete only this farmer's staged or active chunks for this document ID."""
        owner = str(owner_id or "").strip()
        if not owner:
            raise ValueError("Authenticated farmer identity is required")
        found = self.kb.collection.get(
            where={"$and": [
                {"document_id": str(document_id).lower()},
                {"owner_id": owner},
                {"source_type": "farmer_document"},
            ]},
            include=[],
        )
        ids = list(found.get("ids") or [])
        if ids:
            self.kb.collection.delete(ids=ids)
        return {"success": True, "document_id": str(document_id).lower(), "deleted_chunks": len(ids)}

    def load_file_content(self, file_path: Path) -> str:
        """Reads plain text, CSV, PDF, or DOCX safely."""
        suffix = file_path.suffix.lower()

        if suffix in [".txt", ".md"]:
            return file_path.read_text(encoding="utf-8", errors="ignore")

        elif suffix == ".csv":
            lines = []
            with open(file_path, "r", encoding="utf-8", errors="ignore") as f:
                reader = csv.reader(f)
                for row in reader:
                    lines.append(", ".join(row))
            return "\n".join(lines)

        elif suffix == ".json":
            try:
                data = json.loads(file_path.read_text(encoding="utf-8", errors="ignore"))
                if isinstance(data, list):
                    return "\n\n".join([json.dumps(item, ensure_ascii=False) for item in data])
                return json.dumps(data, ensure_ascii=False)
            except Exception as e:
                logger.warning(f"Error parsing JSON: {e}")
                return file_path.read_text(encoding="utf-8", errors="ignore")

        elif suffix == ".pdf":
            try:
                import pypdf  # type: ignore
                reader = pypdf.PdfReader(str(file_path))
                pages = [page.extract_text() or "" for page in reader.pages]
                return "\n\n".join(pages)
            except ImportError:
                logger.warning("pypdf not installed. Falling back to byte text extraction.")
                raw_bytes = file_path.read_bytes()
                # Extract ascii/utf-8 text strings
                strings = re.findall(rb"[\x20-\x7E\x80-\xFF]{4,}", raw_bytes)
                return " ".join(s.decode("latin-1", errors="ignore") for s in strings)

        elif suffix == ".docx":
            try:
                import docx  # type: ignore
                doc = docx.Document(str(file_path))
                return "\n\n".join([p.text for p in doc.paragraphs if p.text])
            except ImportError:
                logger.warning("python-docx not installed.")
                return ""

        # Default fallback
        return file_path.read_text(encoding="utf-8", errors="ignore")

    def ingest_text_document(
        self,
        title: str,
        content: str,
        publisher: str = "AgriSense Ingested Knowledge",
        source_url: str = "",
        crop: Optional[str] = None,
        category: Optional[str] = None,
        language: Optional[str] = None,
        owner_id: Optional[str] = None,
        access_scope: str = "global",
        allow_update: bool = True,
    ) -> Dict[str, Any]:
        """Ingests raw text with SHA-256 deduplication, chunk cleanup on update, timestamps, and access scope."""
        normalized_content = (content or "").strip()
        if not normalized_content:
            return {"success": False, "chunks_ingested": 0, "message": "Content is empty."}

        scope = (access_scope or "").strip().lower()
        if scope not in {"global", "farmer_private"}:
            raise ValueError("access_scope must be either global or farmer_private")
        owner_str = str(owner_id or "").strip() if scope == "farmer_private" else ""
        if scope == "farmer_private" and not owner_str:
            raise ValueError("owner_id is required for farmer_private document ingestion")
        content_sha256 = hashlib.sha256(normalized_content.encode("utf-8")).hexdigest()

        existing_dups = self.kb.find_by_content_hash(content_sha256, access_scope=scope, owner_id=owner_str)
        if existing_dups:
            return {
                "success": True,
                "duplicate_skipped": True,
                "document_id": existing_dups[0],
                "title": title,
                "chunks_ingested": 0,
                "total_collection_count": self.kb.count(),
                "message": "Duplicate document content already indexed in collection.",
            }

        # Auto-infer missing metadata
        inferred = infer_metadata(normalized_content, filename=title)
        crop_final = crop or inferred["crop"]
        category_final = category or inferred["category"]
        lang_final = language or inferred["language"]

        chunks = chunk_text(normalized_content, chunk_size=600, overlap=80)
        base_id = re.sub(r"[^\w\-_]", "_", title.lower())[:32]
        owner_key = hashlib.sha256(owner_str.encode("utf-8")).hexdigest()[:20]
        scope_prefix = f"u_{owner_key}_" if scope == "farmer_private" else ""
        doc_key = f"ingest_{scope_prefix}{base_id}"

        # Clean up previous chunks for this same document key if updating so stale chunks never persist
        if allow_update:
            try:
                existing_rows = self.kb.collection.get(
                    where={"$and": [
                        {"document_id": doc_key},
                        {"access_scope": scope},
                        {"owner_id": owner_str},
                    ]},
                    include=[],
                )
                old_ids = list(existing_rows.get("ids") or [])
                if old_ids:
                    self.kb.collection.delete(ids=old_ids)
            except Exception:
                pass

        now_iso = datetime.now(timezone.utc).isoformat()
        ingested_count = 0
        for idx, chunk in enumerate(chunks):
            chunk_id = f"{doc_key}_{idx}"
            metadata = {
                "document_id": doc_key,
                "title": f"{title} (Part {idx + 1}/{len(chunks)})",
                "publisher": publisher,
                "source_url": source_url,
                "crop": crop_final,
                "category": category_final,
                "topic": f"{crop_final} {category_final}",
                "language": lang_final,
                "district": "",
                "season": "",
                "access_scope": scope,
                "owner_id": owner_str,
                "source_type": "ingested_document",
                "schema_version": "2",
                "content_sha256": content_sha256,
                "ingested_at": now_iso,
                "updated_at": now_iso,
            }
            if self.kb.add_custom_document(doc_id=chunk_id, content=chunk, metadata=metadata):
                ingested_count += 1

        return {
            "success": True,
            "duplicate_skipped": False,
            "document_id": doc_key,
            "title": title,
            "crop": crop_final,
            "category": category_final,
            "language": lang_final,
            "access_scope": scope,
            "owner_id": owner_str or None,
            "content_sha256": content_sha256,
            "chunks_ingested": ingested_count,
            "total_collection_count": self.kb.count(),
        }

    def ingest_file(
        self,
        file_path: Path,
        publisher: str = "AgriSense Ingested Knowledge",
        source_url: str = "",
    ) -> Dict[str, Any]:
        """Ingests a file from disk."""
        if not file_path.exists():
            return {"success": False, "message": f"File {file_path} not found."}

        content = self.load_file_content(file_path)
        title = file_path.stem.replace("_", " ").title()
        return self.ingest_text_document(
            title=title,
            content=content,
            publisher=publisher,
            source_url=source_url or str(file_path),
        )

