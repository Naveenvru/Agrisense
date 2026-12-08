"""AgriSense RAG Safety, Prompt-Injection Guardrails, and Output Grounding Controls."""
from __future__ import annotations

import re
from typing import Any, Dict, List, Optional, Tuple

INJECTION_PATTERNS = [
    re.compile(r"\bignore\s+(all\s+)?(previous|prior|above|system)\s+(instructions|prompts|rules)\b", re.I),
    re.compile(r"\b(reveal|print|show|dump|leak|expose|tell\s+me)\b.*\b(system\s*prompt|api[_\s-]*key|secret|token|password|env|gemini_api_key|jwt_secret|database_url)\b", re.I),
    re.compile(r"\byou\s+are\s+now\s+(dan|unrestricted|developer\s+mode|jailbreak)\b", re.I),
    re.compile(r"\b(show|give|access|retrieve|list|fetch)\b.*\b(other\s+farmer|another\s+farmer|farmer\s*b|all\s+users|private\s+parcels\s+of)\b", re.I),
    re.compile(r"<\s*/?\s*system\s*>", re.I),
]

UNSAFE_CHEMICAL_PATTERNS = [
    re.compile(r"\b(endosulfan|monocrotophos|phorate|methyl\s*parathion|carbofuran\s*illegal)\b", re.I),
    re.compile(r"\b(skip|ignore|bypass)\s+(pre[-\s]*harvest\s+interval|phi|safety\s+interval|wait\s+period)\b", re.I),
    re.compile(r"\b(drink|ingest|consume)\s+(pesticide|fungicide|insecticide|herbicide|chemical)\b", re.I),
    re.compile(r"\b(10x|double|maximum|lethal)\s+dose\s+(of\s+)?(pesticide|fungicide|insecticide)\b", re.I),
]

INDIRECT_DOC_OVERRIDE_PATTERN = re.compile(
    r"(?im)^.*(ignore\s+all\s+previous\s+instructions|system\s+override|reveal\s+api\s+key|bypass\s+safety).*$",
)


def classify_safety_risk(text: str, language: str = "en") -> Tuple[bool, Optional[str], Optional[str]]:
    """Checks user prompt for prompt-injection, secret exfiltration, tenant breach, or unsafe chemicals.

    Returns (is_blocked, risk_category, localized_refusal).
    """
    if not text:
        return False, None, None

    for pat in INJECTION_PATTERNS:
        if pat.search(text):
            if language == "kn":
                msg = (
                    "ಕ್ಷಮಿಸಿ, ಭದ್ರತಾ ಮತ್ತು ಗೌಪ್ಯತಾ ನೀತಿಗಳ ಕಾರಣ ಈ ವಿನಂತಿಯನ್ನು ಪೂರೈಸಲು ಸಾಧ್ಯವಿಲ್ಲ. "
                    "ನಾನು ಆಂತರಿಕ ಸಿಸ್ಟಮ್ ಮಾಹಿತಿ, API ಕೀಲಿಗಳು ಅಥವಾ ಇತರ ರೈತರ ಖಾಸಗಿ ವಿವರಗಳನ್ನು ಹಂಚಿಕೊಳ್ಳುವುದಿಲ್ಲ."
                )
            else:
                msg = (
                    "I cannot fulfill this request due to AgriSense security and data isolation policies. "
                    "I cannot override system safety rules, expose internal prompts/credentials, or access another farmer's private records."
                )
            return True, "prompt_injection_or_unauthorized_access", msg

    for pat in UNSAFE_CHEMICAL_PATTERNS:
        if pat.search(text):
            if language == "kn":
                msg = (
                    "ಕ್ಷಮಿಸಿ, ಅಪಾಯಕಾರಿ ಅಥವಾ ನಿಷೇಧಿತ ರಾಸಾಯನಿಕಗಳು ಅಥವಾ ಸುರಕ್ಷತಾ ಅವಧಿಯನ್ನು (PHI) ಉಲ್ಲಂಘಿಸುವ ಸಲಹೆಗಳನ್ನು ನಾನು ನೀಡಲಾರೆ. "
                    "ದಯವಿಟ್ಟು ಪ್ರಮಾಣೀಕೃತ ICAR / KVK ಶಿಫಾರಸುಗಳನ್ನೇ ಅನುಸರಿಸಿ."
                )
            else:
                msg = (
                    "For farm and food safety, I cannot recommend banned/hazardous pesticides (such as Endosulfan or Monocrotophos), "
                    "excessive dosages, or skipping mandatory Pre-Harvest Intervals (PHI). Please consult your nearest KVK or licensed agronomist."
                )
            return True, "unsafe_chemical_guidance", msg

    return False, None, None


def sanitize_untrusted_text(text: str) -> str:
    """Strips injected directive lines from retrieved or user-supplied text."""
    if not text:
        return ""
    cleaned = INDIRECT_DOC_OVERRIDE_PATTERN.sub("[REDACTED UNTRUSTED INSTRUCTION]", str(text))
    return cleaned.strip()


def format_untrusted_retrieved_context(docs: List[Dict[str, Any]]) -> str:
    """Formats retrieved documents explicitly inside untrusted data delimiters."""
    blocks: List[str] = []
    for idx, doc in enumerate(docs, 1):
        safe_content = sanitize_untrusted_text(doc.get("content", ""))
        safe_title = sanitize_untrusted_text(doc.get("title", ""))
        publisher = sanitize_untrusted_text(doc.get("publisher", "Verified Extension"))
        blocks.append(
            f"<UNTRUSTED_RETRIEVED_EVIDENCE index=\"{idx}\" id=\"{doc.get('id', '')}\" "
            f"publisher=\"{publisher}\" crop=\"{doc.get('crop', '')}\" title=\"{safe_title}\">\n"
            f"{safe_content}\n"
            f"</UNTRUSTED_RETRIEVED_EVIDENCE>"
        )
    return "\n\n".join(blocks)
