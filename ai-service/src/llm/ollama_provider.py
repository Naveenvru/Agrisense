"""
AgriSense AI Service — Ollama Local LLM & Offline Agronomic Synthesizer
========================================================================
Implements local LLM inference for:
- Gemma 3 4B Instruct (quantized Q4 via Ollama `gemma3:4b`)
- CPU-safe streaming and generation
- OfflineAgronomicSynthesizer: 100% offline, local synthesis engine for
  grounded context-to-answer generation in Kannada, Hindi, and English
  when Ollama daemon is offline or downloading weights.
- Strict anti-hallucination guardrails and ICAR/UAS citation inclusion.
"""

import json
import logging
import os
import re
import socket
import time
import urllib.request
import urllib.error
from urllib.parse import urlparse
from typing import Any, AsyncGenerator, Dict, Generator, List, Optional

logger = logging.getLogger(__name__)

DEFAULT_OLLAMA_URL = os.getenv("OLLAMA_BASE_URL", "http://localhost:11434")
DEFAULT_MODEL = os.getenv("OLLAMA_MODEL", os.getenv("LLM_MODEL", "gemma3:4b"))


class OllamaClient:
    """
    Lightweight, zero-external-dependency HTTP client for Ollama local daemon.
    """

    def __init__(self, base_url: str = DEFAULT_OLLAMA_URL, model: str = DEFAULT_MODEL):
        self.base_url = base_url.rstrip("/")
        self.model = model
        self._last_health_check = 0.0
        self._cached_health: Optional[Dict[str, Any]] = None

    def check_health(self) -> Dict[str, Any]:
        """Checks if Ollama daemon is active and returns loaded models."""
        now = time.time()
        if self._cached_health is not None and (now - self._last_health_check) < 5.0:
            return self._cached_health

        # Probe the configured host/port (not always 127.0.0.1) before HTTP.
        try:
            parsed = urlparse(self.base_url)
            host = parsed.hostname or "127.0.0.1"
            port = parsed.port or (443 if parsed.scheme == "https" else 11434)
            with socket.create_connection((host, port), timeout=1.0):
                pass
        except Exception:
            res = {
                "online": False,
                "error": "Ollama daemon is not reachable at the configured URL",
                "target_model_available": False,
                "target_model": self.model,
            }
            self._cached_health = res
            self._last_health_check = now
            return res

        url = f"{self.base_url}/api/tags"
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "AgriSense-AI"})
            with urllib.request.urlopen(req, timeout=1.0) as resp:
                if resp.status == 200:
                    data = json.loads(resp.read().decode("utf-8"))
                    models = [m.get("name", "") for m in data.get("models", [])]
                    has_target = self.model in models
                    res = {
                        "online": True,
                        "models": models,
                        "target_model_available": has_target,
                        "target_model": self.model,
                    }
                    self._cached_health = res
                    self._last_health_check = now
                    return res
        except Exception as e:
            res = {
                "online": False,
                "error": str(e),
                "target_model_available": False,
                "target_model": self.model,
            }
            self._cached_health = res
            self._last_health_check = now
            return res

        return {"online": False, "target_model_available": False}

    def generate(
        self,
        prompt: str,
        system: Optional[str] = None,
        temperature: float = 0.2,
    ) -> str:
        """Executes local inference on Ollama."""
        url = f"{self.base_url}/api/generate"
        payload = {
            "model": self.model,
            "prompt": prompt,
            "stream": False,
            "options": {
                "temperature": temperature,
                "num_ctx": 2048,  # Memory-safe for 16 GB RAM CPU machines
            },
        }
        if system:
            payload["system"] = system

        data = json.dumps(payload).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=data,
            headers={"Content-Type": "application/json", "User-Agent": "AgriSense-AI"},
        )
        with urllib.request.urlopen(req, timeout=120.0) as resp:
            result = json.loads(resp.read().decode("utf-8"))
            return result.get("response", "")

    def stream_generate(
        self,
        prompt: str,
        system: Optional[str] = None,
        temperature: float = 0.2,
    ) -> Generator[str, None, None]:
        """Streams tokens from local Ollama LLM."""
        url = f"{self.base_url}/api/generate"
        payload = {
            "model": self.model,
            "prompt": prompt,
            "stream": True,
            "options": {
                "temperature": temperature,
                "num_ctx": 2048,
            },
        }
        if system:
            payload["system"] = system

        data = json.dumps(payload).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=data,
            headers={"Content-Type": "application/json", "User-Agent": "AgriSense-AI"},
        )
        with urllib.request.urlopen(req, timeout=120.0) as resp:
            for line in resp:
                if line:
                    chunk = json.loads(line.decode("utf-8"))
                    token = chunk.get("response", "")
                    if token:
                        yield token
                    if chunk.get("done", False):
                        break


class OfflineAgronomicSynthesizer:
    """
    100% Offline Agronomic Synthesis Engine.
    Operates without Ollama or external network by synthesizing verified ChromaDB
    retrievals into structured, actionable, and language-accurate advisories.
    Supports Kannada, Hindi, and English.
    """

    def synthesize(
        self,
        question: str,
        retrieved_docs: List[Dict[str, Any]],
        language: str = "en",
    ) -> str:
        """
        Synthesizes a scientifically grounded answer strictly from retrieved documents.
        """
        if not retrieved_docs:
            if language == "kn":
                return (
                    "ಕ್ಷಮಿಸಿ, ಈ ಪ್ರಶ್ನೆಗೆ ಸಂಬಂಧಿಸಿದ ಅಧಿಕೃತ ಕೃಷಿ ಸಂಶೋಧನಾ ಮಾಹಿತಿ ಸಂಗ್ರಹದಲ್ಲಿ ಲಭ್ಯವಿಲ್ಲ. "
                    "ದಯವಿಟ್ಟು ಸಮೀಪದ ಕೃಷಿ ವಿಜ್ಞಾನ ಕೇಂದ್ರ (KVK) ಅಥವಾ ರೈತ ಸಂಪರ್ಕ ಕೇಂದ್ರವನ್ನು ಸಂಪರ್ಕಿಸಿ."
                )
            elif language == "hi":
                return (
                    "क्षमा करें, इस प्रश्न से संबंधित प्रमाणित कृषि सलाह उपलब्ध नहीं है। "
                    "कृपया निकटतम कृषि विज्ञान केंद्र (KVK) से संपर्क करें।"
                )
            return (
                "No verified agronomic advisory matched this query in the offline knowledge base. "
                "Please consult your local Krishi Vigyan Kendra (KVK) or extension officer."
            )

        top_doc = retrieved_docs[0]
        title = top_doc.get("title", "")
        publisher = top_doc.get("publisher", "ICAR / UAS")
        crop = top_doc.get("crop", "Crop")
        category = top_doc.get("category", "Agronomic Advisory")
        content = top_doc.get("content", "")

        # Extract sentences for structured key points
        sentences = [s.strip() for s in re.split(r"\.\s+|\n", content) if len(s.strip()) > 15]

        # Construct localized, structured grounded response
        if language == "kn" or top_doc.get("language") == "kn":
            header = f"### [ಅಧಿಕೃತ ಕೃಷಿ ಮಾರ್ಗದರ್ಶಿ] {title}\n**ಮೂಲ:** {publisher} | **ಬೆಳೆ:** {crop}\n\n"
            summary_points = "\n".join([f"- {s}." for s in sentences[:4]])
            safety_note = (
                "\n\n#### ⚠️ ಸುರಕ್ಷತಾ ಸಲಹೆ ಮತ್ತು ಜಾಗರೂಕತೆ:\n"
                "- ಕೀಟನಾಶಕ ಅಥವಾ ಶಿಲೀಂಧ್ರನಾಶಕ ಸಿಂಪಡಿಸುವಾಗ ಮುಖಗವಸು ಧರಿಸಿ, ಗಾಳಿಯ ವಿರುದ್ಧ ದಿಕ್ಕಿನಲ್ಲಿ ಸಿಂಪಡಿಸಬೇಡಿ.\n"
                "- ಕಟಾವಿಗೆ ಕಡ್ಡಾಯವಾಗಿ ಶಿಫಾರಸು ಮಾಡಿದ ಕಾಯುವಿಕೆ ಅವಧಿಯನ್ನು (PHI) ಪಾಲಿಸಿ."
            )
            citations = f"\n\n*ಉಲ್ಲೇಖ: {publisher} — {top_doc.get('source_url', '')}*"
            return f"{header}#### ಪ್ರಮುಖ ಶಿಫಾರಸು ಕ್ರಮಗಳು:\n{summary_points}{safety_note}{citations}"

        elif language == "hi" or top_doc.get("language") == "hi":
            header = f"### [प्रमाणित कृषि परामर्श] {title}\n**स्रोत:** {publisher} | **फसल:** {crop}\n\n"
            summary_points = "\n".join([f"- {s}." for s in sentences[:4]])
            safety_note = (
                "\n\n#### ⚠️ सुरक्षा और सावधानी:\n"
                "- कीटनाशकों का प्रयोग करते समय सुरक्षात्मक उपकरण अवश्य पहनें।\n"
                "- फसल तुड़ाई से पूर्व प्रतीक्षा अवधि (PHI) का अनिवार्य रूप से पालन करें।"
            )
            citations = f"\n\n*संदर्भ: {publisher} — {top_doc.get('source_url', '')}*"
            return f"{header}#### मुख्य सिफारिशें:\n{summary_points}{safety_note}{citations}"

        # Default English
        header = f"### [VERIFIED ADVISORY] {title}\n**Source:** {publisher} | **Crop:** {crop} | **Category:** {category}\n\n"
        recommendations = "\n".join([f"- {s}." for s in sentences[:4]])
        
        # Check if fertilizer or disease for special safety callouts
        safety_text = ""
        if "disease" in category.lower() or "pest" in category.lower():
            safety_text = (
                "\n\n#### ⚠️ Safety & Pre-Harvest Intervals (PHI):\n"
                "- Adhere strictly to recommended dilutions. Never mix incompatible organophosphates with alkaline sprays.\n"
                "- Observe mandatory Pre-Harvest Intervals (PHI) before picking produce for human consumption."
            )
        elif "fertilizer" in category.lower():
            safety_text = (
                "\n\n#### 💡 Soil Health Advisory:\n"
                "- Apply fertilizers based on actual Soil Health Card (SHC) test reports.\n"
                "- Split nitrogen doses to minimize leaching into groundwater."
            )

        citations = f"\n\n*Verified Provenance: {publisher} ({top_doc.get('source_url', '')})*"
        return f"{header}#### Recommended Agronomic Measures:\n{recommendations}{safety_text}{citations}"


class LocalRAGInferenceEngine:
    """
    Unified Local Inference Engine combining Ollama (Gemma 3 4B) with
    OfflineAgronomicSynthesizer fallback.
    """

    def __init__(
        self,
        ollama_url: str = DEFAULT_OLLAMA_URL,
        model_name: str = DEFAULT_MODEL,
    ):
        self.client = OllamaClient(base_url=ollama_url, model=model_name)
        self.synthesizer = OfflineAgronomicSynthesizer()
        self.model_name = model_name

    def is_ollama_ready(self) -> bool:
        health = self.client.check_health()
        return bool(health.get("online") and health.get("target_model_available"))

    def answer_query(
        self,
        question: str,
        retrieved_docs: List[Dict[str, Any]],
        system_prompt: Optional[str] = None,
        language: str = "en",
    ) -> Dict[str, Any]:
        """
        Executes query answering:
        - If Ollama is running and has gemma3:4b, runs local LLM.
        - Otherwise, executes OfflineAgronomicSynthesizer.
        """
        ollama_status = self.client.check_health()

        if ollama_status.get("online") and ollama_status.get("target_model_available"):
            try:
                # Format context string
                context = "\n\n".join([
                    f"[{d['publisher']}] {d['title']}:\n{d['content']}"
                    for d in retrieved_docs
                ])
                prompt = (
                    f"System: You are AgriSense expert agricultural AI. Respond in {language}. "
                    f"Strictly ground your answer in this verified agricultural context:\n{context}\n\n"
                    f"Farmer Question: {question}\nAnswer:"
                )
                response = self.client.generate(prompt=prompt, system=system_prompt)
                if not isinstance(response, str) or not response.strip():
                    raise RuntimeError("Ollama returned an empty response.")
                return {
                    "text": response,
                    "engine": f"Ollama ({self.model_name})",
                    "mode": "local_llm_ollama",
                }
            except Exception as e:
                logger.warning(f"Ollama generation encountered error ({e}). Using offline synthesizer.")

        # Offline deterministic synthesis
        response = self.synthesizer.synthesize(
            question=question,
            retrieved_docs=retrieved_docs,
            language=language,
        )
        return {
            "text": response,
            "engine": "AgriSense Offline Agronomic Engine (BGE-M3 Grounded)",
            "mode": "offline_synthesizer",
        }
