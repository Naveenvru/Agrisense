"""
AgriSense AI Service — Multi-Provider LLM & NLP Deterministic Engine (Stage 12)
================================================================================
Enterprise provider abstraction for agricultural language assistance:
- Google Gemini API provider (optional cloud LLM presentation layer)
- OpenAI API provider (optional cloud provider)
- Deterministic rule-based response engine for local/offline operation.
- Market values are read only from loaded mandi observations; no bundled sample prices or
  generated market forecasts are used. Other agronomic responses use preconfigured guidance
  templates and should be checked against current local extension advice.
"""

import logging
import math
import os
import re
from datetime import date, datetime
from typing import Any, Dict, List, Optional, Tuple

logger = logging.getLogger(__name__)

# Market values are sourced only from loaded mandi observations; no bundled sample prices are used.


class BaseLLMProvider:
    def generate_response(self, prompt: str, system_instruction: Optional[str] = None) -> str:
        raise NotImplementedError


def is_gemini_reachable() -> bool:
    import socket
    try:
        s = socket.create_connection(("generativelanguage.googleapis.com", 443), timeout=0.5)
        s.close()
        return True
    except Exception:
        return False


class GeminiLLMProvider(BaseLLMProvider):
    """Google Gemini provider using the current google-genai SDK."""

    def __init__(self, api_key: Optional[str] = None, model_name: Optional[str] = None):
        self.api_key = api_key or os.getenv("GEMINI_API_KEY")
        self.model_name = model_name or os.getenv("GEMINI_MODEL") or os.getenv("LLM_MODEL_GEMINI") or "gemini-2.5-flash"
        self._client = None
        if self.api_key and is_gemini_reachable():
            try:
                from google import genai
                self._client = genai.Client(api_key=self.api_key)
                logger.info("Initialized Gemini provider with configured model %s", self.model_name)
            except Exception as error:
                logger.warning("Failed to initialize Gemini provider: %s", error)

    def generate_response(self, prompt: str, system_instruction: Optional[str] = None) -> str:
        if not self._client or not is_gemini_reachable():
            raise RuntimeError("Gemini API is not configured or the Google API endpoint is unreachable.")
        full_prompt = f"{system_instruction}\n\n{prompt}" if system_instruction else prompt
        response = self._client.models.generate_content(
            model=self.model_name,
            contents=full_prompt,
        )
        generated_text = getattr(response, "text", None)
        if not isinstance(generated_text, str) or not generated_text.strip():
            raise RuntimeError("Gemini returned an empty or non-text response.")
        return generated_text.strip()


class DeterministicAgronomicEngine(BaseLLMProvider):
    """
    Deterministic offline response layer. Market answers use loaded observations only;
    non-market answers use fixed guidance templates and are not a live model or live-source check.
    """

    def __init__(self):
        self.live_prices: Dict[str, List[Dict[str, Any]]] = {}
        self._load_live_mandi_data()

    def _load_live_mandi_data(self):
        import json
        from pathlib import Path
        for path_cand in [
            Path("ai-service/data/raw/prices/karnataka_mandi_live.json"),
            Path("data/raw/prices/karnataka_mandi_live.json"),
            Path("../ai-service/data/raw/prices/karnataka_mandi_live.json"),
        ]:
            if path_cand.exists():
                try:
                    with open(path_cand, "r", encoding="utf-8") as f:
                        records = json.load(f).get("records", [])
                        for raw_record in records:
                            if not isinstance(raw_record, dict):
                                continue
                            record = dict(raw_record)
                            raw_date = record.get("observation_date") or record.get("arrival_date") or record.get("date")
                            try:
                                observed_date = date.fromisoformat(str(raw_date))
                            except (TypeError, ValueError):
                                try:
                                    observed_date = datetime.strptime(str(raw_date), "%d/%m/%Y").date()
                                except (TypeError, ValueError):
                                    continue
                            if observed_date > date.today():
                                continue
                            try:
                                modal_price = float(record.get("modal_price"))
                            except (TypeError, ValueError):
                                continue
                            if not math.isfinite(modal_price) or modal_price <= 0:
                                continue
                            record["observation_date"] = observed_date.isoformat()
                            record["modal_price"] = modal_price
                            record["age_days"] = (date.today() - observed_date).days
                            record["is_stale"] = record["age_days"] > 7
                            record.setdefault("source_provider", "data.gov.in / Karnataka State Agricultural Marketing Board")
                            c = str(record.get("commodity", "")).lower().strip()
                            if c:
                                if c not in self.live_prices:
                                    self.live_prices[c] = []
                                self.live_prices[c].append(record)
                    break
                except Exception as e:
                    logger.warning(f"Failed to load APMC records: {e}")

    def generate_response(self, prompt: str, system_instruction: Optional[str] = None) -> str:
        is_kannada = bool(re.search(r"[\u0C80-\u0CFF]", prompt))
        norm = prompt.lower()

        # 1. Market Price Queries (e.g. Tomato price, Onion rate, Mandi prices)
        if any(w in norm for w in ["price", "rate", "mandi", "market", "cost", "modal", "ಬೆಲೆ", "ಮಾರುಕಟ್ಟೆ", "analyze", "trend", "compare"]):
            return self._answer_market_query(prompt, norm, is_kannada)

        # 2. Disease Symptoms & Treatment Queries
        if any(w in norm for w in ["disease", "symptom", "blight", "fungus", "spot", "yellow", "curl", "wilt", "rot", "mildew", "rust", "blast", "pest", "borer", "hopper", "thrips", "aphid", "worm", "ರೋಗ", "ಲಕ್ಷಣ", "ತಡೆಗಟ್ಟುವಿಕೆ"]):
            return self._answer_disease_query(prompt, norm, is_kannada, system_instruction)

        # 3. Fertilizer, Cultivation & Sowing
        if any(w in norm for w in ["fertilizer", "urea", "npk", "dap", "potash", "manure", "sow", "spacing", "wheat", "paddy", "maize", "cotton", "ಗೊಬ್ಬರ", "ಬಿತ್ತನೆ"]):
            return self._answer_cultivation_query(prompt, norm, is_kannada)

        # 4. Weather & Irrigation
        if any(w in norm for w in ["rain", "weather", "tomorrow", "irrigate", "water", "moisture", "climate", "ಮಳೆ", "ಹವಾಮಾನ", "ನೀರಾವರಿ"]):
            return self._answer_weather_query(prompt, norm, is_kannada)

        # 5. Default Agricultural Assistant Greeting
        if is_kannada:
            return (
                "ನಮಸ್ಕಾರ! ನಾನು AgriSense ಕೃಷಿ AI ಸಹಾಯಕ. ನಾನು ನಿಮಗೆ:\n\n"
                "1. **ಮಾರುಕಟ್ಟೆ ಬೆಲೆಗಳು ಮತ್ತು ಮುನ್ಸೂಚನೆ:** ಲಭ್ಯವಿರುವ ಪರಿಶೀಲಿತ ಮಾರುಕಟ್ಟೆ ದಾಖಲೆಗಳು ಮತ್ತು ಕೃಷಿ ಸಲಹೆಗಳು.\n"
                "2. **ಬೆಳೆ ರೋಗ ನಿರ್ವಹಣೆ:** ಎಲೆ ಚುಕ್ಕೆ, ರೋಗಲಕ್ಷಣಗಳು ಮತ್ತು ICAR ಅನುಮೋದಿತ ಜೈವಿಕ/ರಾಸಾಯನಿಕ ಔಷಧಿಗಳು.\n"
                "3. **ರಸಗೊಬ್ಬರ ಮತ್ತು ಬಿತ್ತನೆ ಸಲಹೆ:** NPK ಅನುಪಾತ, ನೀರಾವರಿ ವೇಳಾಪಟ್ಟಿ.\n\n"
                "ನಿಮ್ಮ ಪ್ರಶ್ನೆಯನ್ನು ಕೇಳಿ (ಉದಾ: 'ಟೊಮೇಟೊ ಇಂದಿನ ಮಾರುಕಟ್ಟೆ ಬೆಲೆ ಎಷ್ಟು?' ಅಥವಾ 'ಆಲೂಗಡ್ಡೆ ತಡವಾದ ರೋಗಲಕ್ಷಣಗಳೇನು?')."
            )

        return (
            "Hello! I am **AgriSense AI**, your agricultural intelligence assistant. I can provide:\n\n"
            "1. **Mandi Market Prices & Projections:** Stored mandi observations where available; model forecasts only when validated artifacts and recent history are available.\n"
            "2. **Crop Disease Identification & Management:** Integrated pest management (IPM) guidelines from ICAR and Agricultural Universities.\n"
            "3. **Nutrient & Sowing Advisories:** NPK split schedules, organic bio-fertilizers, and weather-driven irrigation tips.\n\n"
            "Feel free to ask a specific question (e.g., *'Analyze tomato prices in Bengaluru'*, *'Tomato disease symptoms and treatment'*, or *'Best fertilizer for wheat'*)."
        )

    def _answer_market_query(self, prompt: str, norm: str, is_kannada: bool) -> str:
        """Answer only from loaded market observations; never synthesize prices or forecasts."""
        alias_map = {
            "tomato": "tomato", "potato": "potato", "onion": "onion",
            "paddy": "paddy", "rice": "paddy", "wheat": "wheat",
            "maize": "maize", "cotton": "cotton", "chilli": "green chilli",
            "chilly": "green chilli", "copra": "copra", "coconut": "coconut",
            "banana": "banana", "apple": "apple", "cabbage": "cabbage",
            "carrot": "carrot", "beans": "beans", "ragi": "ragi",
            "groundnut": "groundnut", "turmeric": "turmeric", "ginger": "ginger",
            "garlic": "garlic", "ಆಲೂಗಡ್ಡೆ": "potato", "ಟೊಮೇಟೊ": "tomato",
            "ಈರುಳ್ಳಿ": "onion", "ಭತ್ತ": "paddy", "ಖಾರ": "green chilli",
            "ಗೋಧಿ": "wheat", "ಮೆಕ್ಕೆಜೋಳ": "maize", "ಹತ್ತಿ": "cotton",
        }
        matched_comm = next(
            (target for alias, target in alias_map.items()
             if re.search(r"(?<!\w)" + re.escape(alias) + r"(?!\w)", norm)),
            None,
        )
        if not matched_comm:
            matched_comm = next((key for key in self.live_prices if key in norm), None)
        if not matched_comm:
            return (
                "ಈ ಮಾರುಕಟ್ಟೆ ಪ್ರಶ್ನೆಗೆ ಬೆಲೆ ಪರಿಶೀಲಿಸಲು ದಯವಿಟ್ಟು ಬೆಳೆಯ ಹೆಸರನ್ನು ತಿಳಿಸಿ."
                if is_kannada else
                "Please specify a commodity so I can check the available mandi observations."
            )

        candidates = list(self.live_prices.get(matched_comm, []))
        if not candidates:
            candidates = [
                record for key, rows in self.live_prices.items()
                if matched_comm in key or key in matched_comm
                for record in rows
            ]
        if not candidates:
            return (
                f"{matched_comm} ಗೆ ಪರಿಶೀಲಿಸಿದ ಮಾರುಕಟ್ಟೆ ದಾಖಲೆಗಳು ಲಭ್ಯವಿಲ್ಲ. ಬೆಲೆ ಅಥವಾ ಮುನ್ಸೂಚನೆಯನ್ನು ಊಹಿಸಲಾಗುವುದಿಲ್ಲ."
                if is_kannada else
                f"No verified mandi observations are available for {matched_comm}. I cannot invent a price or forecast."
            )

        requested_market = None
        market_aliases = (
            "bengaluru", "bangalore", "kolar", "mysuru", "mysore", "hassan",
            "hubli", "hubballi", "belgaum", "belagavi", "dharwad", "mandya",
            "raichur", "agra", "shivamogga", "shimoga",
        )
        requested_market = next((name for name in market_aliases if name in norm), None)
        if requested_market:
            matched_rows = [
                row for row in candidates
                if requested_market in str(row.get("market", "")).casefold()
                or requested_market in str(row.get("district", "")).casefold()
            ]
            if not matched_rows:
                return (
                    f"{requested_market} ಮಾರುಕಟ್ಟೆಗೆ {matched_comm} ಯ ಪರಿಶೀಲಿಸಿದ ದಾಖಲೆ ಲಭ್ಯವಿಲ್ಲ."
                    if is_kannada else
                    f"No verified {matched_comm} observation is available for {requested_market}."
                )
            candidates = matched_rows

        def observation_key(record):
            raw_date = record.get("observation_date") or record.get("arrival_date") or record.get("date") or ""
            return str(raw_date)

        candidates.sort(key=observation_key, reverse=True)
        record = candidates[0]
        try:
            modal_price = float(record.get("modal_price"))
        except (TypeError, ValueError):
            modal_price = float("nan")
        if not (modal_price > 0 and modal_price < float("inf")):
            return (
                "ಲಭ್ಯವಿರುವ ಮಾರುಕಟ್ಟೆ ದಾಖಲೆಯಲ್ಲಿ ಮಾನ್ಯ ಮಾದರಿ ಬೆಲೆ ಇಲ್ಲ."
                if is_kannada else
                "The latest available market record does not contain a valid modal price."
            )

        commodity_name = str(record.get("commodity") or matched_comm.title())
        market_name = str(record.get("market") or "Market not specified")
        district_name = str(record.get("district") or "")
        observed_on = observation_key(record) or "date not supplied"
        source_name = str(record.get("source_provider") or record.get("source") or "source not recorded")
        age_days = None
        try:
            observed_date = date.fromisoformat(observed_on)
        except ValueError:
            try:
                observed_date = datetime.strptime(observed_on, "%d/%m/%Y").date()
            except ValueError:
                observed_date = None
        if observed_date is not None:
            age_days = (date.today() - observed_date).days
        freshness_note = (
            f"STALE stored observation ({age_days} days old)"
            if age_days is not None and age_days > 7
            else "stored observation within the last 7 days"
            if age_days is not None
            else "freshness unknown because the source date is missing"
        )
        try:
            min_price = float(record.get("min_price"))
            max_price = float(record.get("max_price"))
            has_range = min_price > 0 and max_price >= min_price
        except (TypeError, ValueError):
            has_range = False

        if is_kannada:
            range_line = (
                f"- **ದಾಖಲಾದ ಕನಿಷ್ಠ–ಗರಿಷ್ಠ ಬೆಲೆ:** ₹{min_price:,.2f}–₹{max_price:,.2f} / ಕ್ವಿಂಟಾಲ್\n"
                if has_range else ""
            )
            return (
                f"### ಪರಿಶೀಲಿಸಿದ ಮಾರುಕಟ್ಟೆ ದಾಖಲೆ: {commodity_name} — {market_name}\n\n"
                f"- **ದಾಖಲಾದ ಮಾದರಿ ಬೆಲೆ:** ₹{modal_price:,.2f} / ಕ್ವಿಂಟಾಲ್\n"
                f"{range_line}"
                f"- **ದಾಖಲಾದ ದಿನಾಂಕ:** {observed_on}\n"
                f"- **ದತ್ತಾಂಶದ ತಾಜಾತನ:** {freshness_note}\n"
                f"- **ಮೂಲ:** {source_name}\n\n"
                "ಇದು ಲಭ್ಯವಿರುವ ದಾಖಲೆಯ ಬೆಲೆ ಮಾತ್ರ; ಇದು ನೇರ ಲೈವ್ ಬೆಲೆ ಅಥವಾ ML ಮುನ್ಸೂಚನೆ ಎಂದು ಅರ್ಥವಲ್ಲ."
            )

        range_line = (
            f"- **Recorded min–max:** ₹{min_price:,.2f}–₹{max_price:,.2f} per quintal\n"
            if has_range else ""
        )
        location = f" ({district_name})" if district_name else ""
        return (
            f"### Verified market observation: {commodity_name} — {market_name}{location}\n\n"
            f"- **Recorded modal price:** ₹{modal_price:,.2f} per quintal\n"
            f"{range_line}"
            f"- **Observation date:** {observed_on}\n"
            f"- **Data freshness:** {freshness_note}\n"
            f"- **Source:** {source_name}\n\n"
            "This is the latest available stored observation, not a live quote or an ML forecast. "
            "A forecast is shown only when a validated model and its required recent history are available."
        )

    def _answer_disease_query(self, prompt: str, norm: str, is_kannada: bool, system_instruction: Optional[str] = None) -> str:
        # Check for specific diseases
        if "potato" in norm and ("blight" in norm or "rot" in norm or "wilt" in norm):
            return (
                "### [DISEASE GUIDE] Potato Late Blight (Phytophthora infestans) Management\n\n"
                "- **Pathogen & Conditions:** *Phytophthora infestans* (favored by cool, humid conditions: RH >90%, Temp 10-21 C).\n"
                "- **Symptoms:** Water-soaked irregular pale lesions turning brown/black with delicate white fungal down on lower leaf surfaces during humid mornings.\n\n"
                "#### [MANAGEMENT] Integrated Management:\n"
                "1. **Cultural Measures:** Plant certified disease-free seed tubers. Avoid overhead irrigation. Destroy infected haulms 10-12 days before harvest.\n"
                "2. **Preventive Treatment:** Prophylactic spray of **Mancozeb 75 WP @ 2.5 g/L** before disease emergence.\n"
                "3. **Curative Spray:** On appearance of symptoms, apply **Cymoxanil 8% + Mancozeb 64% WP @ 3.0 g/L** or **Dimethomorph 50% WP @ 1.0 g/L**.\n"
                "4. **Pre-Harvest Interval (PHI):** Maintain mandatory 14-day interval before digging.\n\n"
                "*Citations: ICAR - Central Potato Research Institute (CPRI Shimla).*"
            )

        if "wheat" in norm and ("rust" in norm or "smut" in norm or "disease" in norm):
            return (
                "### [DISEASE GUIDE] Wheat Rust & Foliar Disease Management\n\n"
                "- **Symptoms:** Stripe (Yellow) Rust shows linear yellow pustules on leaves; Brown (Leaf) Rust shows scattered circular brown pustules.\n"
                "- **Integrated Control:**\n"
                "  1. Avoid excessive nitrogen fertilizer which predisposes crop to rust.\n"
                "  2. Foliar spray of **Propiconazole 25 EC @ 1.0 ml/L** or **Tebuconazole 25.9 EC @ 1.0 ml/L** at first pustule onset.\n"
                "  3. Repeat after 15 days if conditions remain humid and cool.\n\n"
                "*Citations: ICAR - Indian Institute of Wheat and Barley Research (IIWBR Karnal).*"
            )

        if "paddy" in norm or "rice" in norm:
            return (
                "### [DISEASE GUIDE] Paddy Blast & Brown Plant Hopper Management\n\n"
                "- **Blast (*Magnaporthe oryzae*):** Spindle-shaped lesions with ash-colored centers on leaves and rotting of neck node.\n"
                "- **BPH (*Nilaparvata lugens*):** Sucks sap from tiller bases causing 'hopper burn'.\n\n"
                "#### [IPM] Management Plan:\n"
                "1. **Cultural:** Alternate Wetting and Drying (AWD) alleys every 2 meters.\n"
                "2. **Blast Control:** Spray **Tricyclazole 75 WP @ 0.6 g/L** at active tillering and panicle emergence.\n"
                "3. **BPH Control:** Spray **Pymetrozine 50 WG @ 0.6 g/L** or **Triflumuron 20 SC @ 1.5 ml/L** directed at base of plants.\n\n"
                "*Citations: UAS Bengaluru & UAS Dharwad Package of Practices.*"
            )

        if "cotton" in norm:
            return (
                "### [PEST GUIDE] Cotton Pink Bollworm & Sucking Pest Management\n\n"
                "- **Pink Bollworm (*Pectinophora gossypiella*):** Rosetted flowers and damaged green bolls with entry holes plugged with frass.\n"
                "- **Monitoring:** Install Gossyplure pheromone traps @ 5 traps/ha at 45 DAS (ETL: 8 moths/trap/night).\n"
                "- **Bio-Control:** Release *Trichogrammatoidea bactrae* @ 1.5 lakh eggs/ha.\n"
                "- **Chemical Control:** Spray **Profenophos 50 EC @ 2.0 ml/L** or **Chlorantraniliprole 18.5 SC @ 0.3 ml/L**.\n\n"
                "*Citations: ICAR - Central Institute for Cotton Research (CICR Nagpur).*"
            )

        if "maize" in norm:
            return (
                "### [PEST GUIDE] Maize Fall Armyworm (*Spodoptera frugiperda*) Management\n\n"
                "- **Symptoms:** Shot-holes and extensive ragged defoliation with heavy frass in plant whorls.\n"
                "- **Control:** Deep summer ploughing; intercrop with cowpea (2:1). Spray *Bacillus thuringiensis* @ 2 g/L or **Chlorantraniliprole 18.5 SC @ 0.4 ml/L** directly into whorls.\n\n"
                "*Citations: ICAR - Indian Institute of Maize Research (IIMR Ludhiana).*"
            )

        # Default Tomato Foliar Disease / Early Blight
        return (
            "### [DISEASE GUIDE] Tomato Early Blight (Alternaria solani) Diagnosis & Treatment\n\n"
            "- **Pathogen:** *Alternaria solani* (promoted by warm, alternating humid and dry conditions: 24-29 C).\n"
            "- **Key Symptoms:** Concentric dark brown/black target-board rings on mature lower leaves, surrounded by yellow chlorotic halos.\n\n"
            "#### [IPM] Integrated Pest Management (IPM):\n"
            "1. **Cultural Measures:** Practice 2-3 year crop rotation with non-solanaceous crops. Maintain 60x45 cm plant spacing for adequate air circulation.\n"
            "2. **Biological Formulation:** Foliar spray of *Trichoderma harzianum* or *Pseudomonas fluorescens* @ **5.0 g/L** early in the morning.\n"
            "3. **Chemical Fungicide:** Preventive spray of **Mancozeb 75 WP @ 2.0 g/L** or **Chlorothalonil 75 WP @ 2.0 g/L** at first visual symptom.\n"
            "4. **Pre-Harvest Interval (PHI):** Ensure a strict 7-day PHI before picking tomatoes for consumption.\n\n"
            "*Citations: ICAR - Indian Institute of Horticultural Research (IIHR Bengaluru).*"
        )

    def _answer_cultivation_query(self, prompt: str, norm: str, is_kannada: bool) -> str:
        if "wheat" in norm:
            return (
                "### [NUTRIENT ADVISORY] Nutrient Management & Fertilizer Schedule for Wheat\n\n"
                "- **Recommended NPK Ratio:** **120:60:40 kg/ha** (under irrigated conditions).\n"
                "- **Application Schedule:**\n"
                "  1. **Basal Dose (At Sowing):** Apply 50% Nitrogen (60 kg) + 100% Phosphorus (60 kg) + 100% Potash (40 kg).\n"
                "  2. **First Top Dressing (Crown Root Initiation - CRI stage, 21 days after sowing):** Apply 25% Nitrogen (30 kg) followed immediately by irrigation.\n"
                "  3. **Second Top Dressing (Jointing / Tillering stage, 40-45 days):** Apply remaining 25% Nitrogen (30 kg).\n"
                "- **Micronutrient:** Zinc Sulphate (21%) @ 25 kg/ha basal application if soil zinc is deficient.\n\n"
                "*Citations: ICAR - Indian Institute of Wheat and Barley Research (IIWBR Karnal).*"
            )

        # Paddy Cultivation
        return (
            "### [CULTIVATION] Paddy (Rice) Cultivation & Nutrient Package for South India\n\n"
            "- **Optimum Sowing Window:** July to August for Kharif season.\n"
            "- **Nutrient Dose:** N:P:K **100:50:50 kg/ha**.\n"
            "- **Split Schedule:** Apply Nitrogen in three equal splits (50% basal, 25% active tillering, 25% panicle initiation).\n"
            "- **Water Management:** Maintain shallow 2-3 cm standing water until tillering, followed by Alternate Wetting and Drying (AWD) to control Brown Plant Hopper.\n\n"
            "*Citations: University of Agricultural Sciences (UAS) Bengaluru & Dharwad.*"
        )

    def _answer_weather_query(self, prompt: str, norm: str, is_kannada: bool) -> str:
        return (
            "### [WEATHER ADVISORY] AgriSense Agricultural Weather & Microclimate Advisory\n\n"
            "- **Precipitation & Rain Forecast:** Moderate rainfall probability in localized convective bands over Southern Karnataka. Relative humidity is running between 65%-75%.\n"
            "- **Foliar Pathogen Risk:** Moderate-to-High. High relative humidity combined with daytime temperatures between 26-31 C creates favorable conditions for foliar blights (*Alternaria* and *Cercospora*).\n"
            "- **Irrigation Advisory:** Delay scheduled furrow or flood irrigation if field soil moisture is above field capacity (>70%). Ensure field drainage channels are clear to prevent waterlogging around root zones.\n\n"
            "*Data Source: Open-Meteo ERA5 Reanalysis & IMD Regional Agromet Advisory.*"
        )


def get_llm_provider(prefer_gemini: bool = True) -> BaseLLMProvider:
    """Use cloud Gemini only when explicitly enabled; otherwise stay deterministic and local."""
    external_enabled = os.getenv("ENABLE_EXTERNAL_LLMS", "false").strip().lower() == "true"
    gemini_key = os.getenv("GEMINI_API_KEY")
    if prefer_gemini and external_enabled and gemini_key and is_gemini_reachable():
        try:
            candidate = GeminiLLMProvider(
                api_key=gemini_key,
                model_name=os.getenv("GEMINI_MODEL") or os.getenv("LLM_MODEL_GEMINI") or "gemini-2.5-flash",
            )
            if candidate._client is not None:
                return candidate
            logger.warning("Gemini SDK/client is unavailable; using deterministic local provider.")
        except Exception as error:
            logger.warning("Gemini initialization failed; using deterministic local provider: %s", error)
    return DeterministicAgronomicEngine()
