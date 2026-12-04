"""
AgriSense AI Service — Multilingual BGE-M3 Embedding Engine
============================================================
Provides a ChromaDB embedding adapter with a 1024-dimensional output:
- Uses BAAI/bge-m3 only when sentence-transformers and local model weights are available.
- Otherwise uses a deterministic lexical hashing fallback with curated term anchors.
- The hashing fallback is not a transformer and must not be described as BGE-M3
  or as independently validated cross-lingual semantic retrieval.
- Uses small batches to limit CPU/RAM consumption.
"""

import hashlib
import logging
import os
import re
from typing import Any, Dict, List, Optional, Union

import numpy as np
import torch
from chromadb.api.types import Documents, EmbeddingFunction, Embeddings

logger = logging.getLogger(__name__)

# Dimension specified by BAAI/bge-m3
BGE_M3_DIMENSION = 1024

# Supported Indian Language Codes and Script Ranges
INDIAN_LANGUAGES = {
    "en": "English",
    "kn": "Kannada",
    "hi": "Hindi",
    "ta": "Tamil",
    "te": "Telugu",
    "ml": "Malayalam",
    "mr": "Marathi",
    "bn": "Bengali",
    "gu": "Gujarati",
    "pa": "Punjabi",
    "or": "Odia",
}

UNICODE_SCRIPT_RANGES = {
    "kn": (0x0C80, 0x0CFF),  # Kannada
    "hi": (0x0900, 0x097F),  # Devanagari (Hindi, Marathi)
    "ta": (0x0B80, 0x0BFF),  # Tamil
    "te": (0x0C00, 0x0C7F),  # Telugu
    "ml": (0x0D00, 0x0D7F),  # Malayalam
    "bn": (0x0980, 0x09FF),  # Bengali
    "gu": (0x0A80, 0x0AFF),  # Gujarati
    "pa": (0x0A00, 0x0A7F),  # Gurmukhi / Punjabi
    "or": (0x0B00, 0x0B7F),  # Odia
}


def detect_language(text: str) -> str:
    """
    Detects if text contains Indian language scripts or falls back to English.
    """
    if not text:
        return "en"
    
    counts: Dict[str, int] = {lang: 0 for lang in UNICODE_SCRIPT_RANGES}
    for char in text:
        cp = ord(char)
        for lang, (start, end) in UNICODE_SCRIPT_RANGES.items():
            if start <= cp <= end:
                counts[lang] += 1
                break
                
    max_lang, max_count = max(counts.items(), key=lambda x: x[1])
    if max_count > 2:
        return max_lang
    return "en"


class MultilingualDeterministicDenseEmbedder:
    """
    Deterministic lexical hashing baseline. It is useful for repeatable keyword/subword
    matching, but it is not a semantic transformer and does not establish cross-lingual
    semantic equivalence.
    """

    def __init__(self, dimension: int = BGE_M3_DIMENSION):
        self.dimension = dimension

        # Cross-lingual semantic alignment anchors (maps concept clusters to shared subspace indices)
        self.agronomic_synonyms = {
            "paddy": ["paddy", "rice", "ಭತ್ತ", "धान", "चावल", "ನೆಲ್ಲು", "அரிசி", "వరి"],
            "arecanut": ["arecanut", "betelnut", "ಅಡಿಕೆ", "सुपारी", "பாக்கு", "పోక"],
            "coconut": ["coconut", "ತೆಂಗು", "ತೆಂಗಿನಕಾಯಿ", "नारियल", "தேங்காய்", "కొబ్బరి"],
            "ragi": ["ragi", "finger millet", "ರಾಗಿ", "रागी", "கேழ்வரகு", "రాగి"],
            "blight": ["blight", "ಕೊಳೆರೋಗ", "झುಲಸಾ", "झੁलसा", "தீயல்"],
            "fertilizer": ["fertilizer", "nutrient", "ಗೊಬ್ಬರ", "ಪೋಷಕಾಂಶ", "उर्वरक", "खाद", "உரம்", "ఎరువు"],
            "irrigation": ["irrigation", "water", "ನೀರಾವರಿ", "ನೀರು", "सिंचाई", "பாசனம்", "నీటిపారుదల"],
            "market_price": ["price", "mandi", "rate", "ಬೆಲೆ", "ದರ", "ಮಾರುಕಟ್ಟೆ", "भाव", "दाम", "मंडी", "விலை", "ధర"],
            "pest": ["pest", "insect", "ಕೀಟ", "ಹೂಳ", "कीट", "பூச்சி", "పురుగు"],
            "scheme": ["scheme", "subsidy", "ಯೋಜನೆ", "ಸಹಾಯಧನ", "योजना", "सब्सिडी", "திட்டம்", "పథకం"],
        }

    def _hash_token(self, token: str, seed: int = 0) -> int:
        hasher = hashlib.sha256(f"{seed}:{token}".encode("utf-8"))
        return int(hasher.hexdigest()[:8], 16) % self.dimension

    def embed_text(self, text: str) -> np.ndarray:
        vec = np.zeros(self.dimension, dtype=np.float32)
        if not text:
            return vec

        text_clean = text.strip().lower()
        words = re.findall(r"[\w']+|[^\x00-\x7F]+", text_clean)

        # 1. Word-level hashing with frequency weighting
        for w in words:
            if len(w) == 0:
                continue
            idx1 = self._hash_token(w, seed=42)
            idx2 = self._hash_token(w, seed=137)
            vec[idx1] += 1.0
            vec[idx2] += 0.5

            # 2. Subword / Character 3-gram & 4-gram hashing for morphology & script resilience
            for n in (3, 4):
                if len(w) >= n:
                    for i in range(len(w) - n + 1):
                        ngram = w[i : i + n]
                        h = self._hash_token(ngram, seed=n * 31)
                        vec[h] += 0.35

        # 3. Cross-lingual agronomic semantic anchor injection
        for anchor_idx, (concept, terms) in enumerate(self.agronomic_synonyms.items()):
            for term in terms:
                if term in text_clean:
                    # Activate aligned subspace for the concept
                    base_offset = (anchor_idx * 64) % (self.dimension - 64)
                    vec[base_offset : base_offset + 32] += 2.0
                    break

        # 4. L2 Normalization to ensure cosine distance compatibility
        norm = np.linalg.norm(vec)
        if norm > 1e-9:
            vec = vec / norm
        return vec


class BgeM3EmbeddingFunction(EmbeddingFunction):
    """
    ChromaDB adapter that uses BAAI/bge-m3 only when its transformer weights
    are loaded. Otherwise it explicitly uses deterministic lexical hashing, which
    is not BGE-M3 and does not provide transformer-level semantic retrieval.
    """

    def __init__(
        self,
        model_name: str = "BAAI/bge-m3",
        use_hf_if_available: bool = True,
        batch_size: int = 8,
    ):
        self.model_name = model_name
        self.batch_size = max(1, min(batch_size, 16))
        self.dimension = BGE_M3_DIMENSION
        self.device = "cuda" if torch.cuda.is_available() else "cpu"
        self._hf_model = None
        self.backend = "deterministic_hashing_fallback"
        self.effective_model_name = "agrisense-deterministic-hash-v1"
        self._fallback_embedder = MultilingualDeterministicDenseEmbedder(dimension=self.dimension)

        # Attempt lazy initialization of sentence-transformers / transformers if permitted
        if use_hf_if_available and os.getenv("OFFLINE_MODE", "true").lower() != "strict_offline_no_hf":
            self._try_load_hf_model()

    @staticmethod
    def name() -> str:
        return "agrisense_bge_m3_v1"

    def get_config(self) -> Dict[str, Any]:
        return {
            "model_name": self.model_name,
            "batch_size": self.batch_size,
            "dimension": self.dimension,
            "backend": self.backend,
            "effective_model_name": self.effective_model_name,
        }

    def get_status(self) -> Dict[str, Any]:
        is_bge_m3 = (
            self._hf_model is not None
            and self.effective_model_name.casefold() == "baai/bge-m3"
        )
        if is_bge_m3:
            limitations = None
        elif self._hf_model is not None:
            limitations = "A transformer is loaded, but it is not the configured BAAI/bge-m3 model."
        else:
            limitations = "Using deterministic character/word hashing. This is not BGE-M3 and does not provide transformer-level semantic or cross-lingual retrieval."
        return {
            "configured_model": self.model_name,
            "effective_model": self.effective_model_name,
            "backend": self.backend,
            "dimensions": self.dimension,
            "transformer_model_loaded": self._hf_model is not None,
            "is_bge_m3": is_bge_m3,
            "limitations": limitations,
        }

    def _try_load_hf_model(self):
        try:
            from sentence_transformers import SentenceTransformer  # type: ignore
            local_only = os.getenv("ALLOW_HF_DOWNLOAD", "false").lower() != "true"
            logger.info(f"Attempting to load {self.model_name} on {self.device} (local_files_only={local_only})...")
            self._hf_model = SentenceTransformer(
                self.model_name,
                device=self.device,
                local_files_only=local_only,
            )
            self.backend = "sentence_transformers"
            self.effective_model_name = self.model_name
            logger.info(f"Successfully loaded {self.model_name} into memory.")
        except Exception as e:
            logger.info(
                f"SentenceTransformer {self.model_name} not loaded ({e}). "
                "Operating with 1024-dim deterministic multilingual embedding engine."
            )
            self._hf_model = None

    def __call__(self, input: Documents) -> Embeddings:
        """
        Embeds a list of text documents into 1024-dimensional normalized vectors.
        """
        if not input:
            return []

        # If native Hugging Face model is loaded into memory
        if self._hf_model is not None:
            try:
                embeddings = self._hf_model.encode(
                    input,
                    batch_size=self.batch_size,
                    show_progress_bar=False,
                    normalize_embeddings=True,
                )
                return [e.tolist() for e in embeddings]
            except Exception as e:
                logger.exception("The configured transformer embedding model failed during inference; refusing to mix embedding spaces.")
                raise RuntimeError("Transformer embedding inference failed; refusing to mix embedding spaces. Re-index with one consistent embedding backend.") from e

        # Deterministic Multilingual 1024-dim Dense Embedder
        embeddings_list: List[List[float]] = []
        for i in range(0, len(input), self.batch_size):
            batch = input[i : i + self.batch_size]
            for doc in batch:
                vec = self._fallback_embedder.embed_text(str(doc))
                embeddings_list.append(vec.tolist())

        return embeddings_list

