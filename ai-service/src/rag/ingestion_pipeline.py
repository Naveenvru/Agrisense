"""
AgriSense AI Service — Agricultural Document Ingestion Pipeline (Phase 3)
========================================================================
Production ingestion pipeline supporting:
- Multi-format documents: .txt, .csv, .pdf, .docx, .json
- Semantic text chunking (500–800 words / tokens with configurable overlap)
- Automatic language detection (Kannada, Hindi, English, etc.)
- Metadata extraction (crop, category, topic, publisher, source)
- Memory-safe batch upserting into ChromaDB 'agrisense_bge_m3_v1'
"""

import csv
import io
import json
import logging
import re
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


class DocumentIngestionPipeline:
    """
    Manages loading, chunking, and indexing external documents into AgriSense RAG.
    """

    def __init__(self, kb: Optional[BgeM3AgriculturalKB] = None):
        self.kb = kb or BgeM3AgriculturalKB()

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
    ) -> Dict[str, Any]:
        """Ingests raw text by chunking, annotating metadata, and storing in ChromaDB."""
        if not content.strip():
            return {"success": False, "chunks_ingested": 0, "message": "Content is empty."}

        # Auto-infer missing metadata
        inferred = infer_metadata(content, filename=title)
        crop_final = crop or inferred["crop"]
        category_final = category or inferred["category"]
        lang_final = language or inferred["language"]

        chunks = chunk_text(content, chunk_size=600, overlap=80)
        base_id = re.sub(r"[^\w\-_]", "_", title.lower())[:40]

        ingested_count = 0
        for idx, chunk in enumerate(chunks):
            chunk_id = f"ingest_{base_id}_{idx}"
            metadata = {
                "title": f"{title} (Part {idx + 1}/{len(chunks)})",
                "publisher": publisher,
                "source_url": source_url,
                "crop": crop_final,
                "category": category_final,
                "topic": f"{crop_final} {category_final}",
                "language": lang_final,
                "district": "",
                "season": "",
            }
            if self.kb.add_custom_document(doc_id=chunk_id, content=chunk, metadata=metadata):
                ingested_count += 1

        return {
            "success": True,
            "title": title,
            "crop": crop_final,
            "category": category_final,
            "language": lang_final,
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

