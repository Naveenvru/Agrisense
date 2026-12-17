"""
AgriSense AI Service — BGE-M3 Multilingual Knowledge Base
=========================================================
ChromaDB persistent collection utilizing 1024-dimensional multilingual embeddings.
Covers 8 core agronomic categories:
1. Crop Knowledge (Arecanut, Coconut, Paddy, Ragi, Coffee, Pepper, Sugarcane)
2. Fertilizer & Nutrient Management (NPK ratios, micronutrients, biofertilizers)
3. Disease Management (Blights, rusts, wilts, koleroga, PHI safety)
4. Pest Control (BPH, stem borer, pink bollworm, fall armyworm)
5. Irrigation Guidelines (AWD, drip scheduling, moisture thresholds)
6. Soil Health & Amendments (pH, liming, organic carbon, red/black soils)
7. Government Schemes (PM-KISAN, Raitha Siri, Krishi Bhagya, PMFBY)
8. Research Bulletins & Extension Publications (ICAR, UAS Bengaluru, CPCRI)

Preserves existing collections (such as 'agricultural_advisories') without collision.
"""

import logging
import os
import re
import unicodedata
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

import chromadb
from chromadb.config import Settings

from src.rag.bge_m3_embeddings import BgeM3EmbeddingFunction, INDIAN_LANGUAGES, detect_language

logger = logging.getLogger(__name__)

COLLECTION_NAME = "agrisense_bge_m3_v3"
FALLBACK_COLLECTION_NAME = "agrisense_bge_fallback_v1"
LEGACY_COLLECTION_NAMES = (
    COLLECTION_NAME,
    FALLBACK_COLLECTION_NAME,
    "agrisense_bge_m3_v2",
    "agrisense_bge_m3_v1",
)

# Comprehensive Curated Knowledge Base across 8 Categories (Bilingual: English, Kannada, Hindi)
AUTHENTIC_AGRONOMIC_DOCUMENTS: List[Dict[str, Any]] = [
    # ---------------- 1. CROP KNOWLEDGE ----------------
    {
        "id": "uasb_crop_arecanut_cultivation",
        "title": "Arecanut Cultivation Package of Practices for Malnad & Coastal Karnataka",
        "publisher": "University of Agricultural Sciences (UAS) Bengaluru & CPCRI Regional Station Vittal",
        "source_url": "https://uasbangalore.edu.in/arecanut-package",
        "crop": "Arecanut",
        "topic": "Cultivation & Intercropping",
        "category": "Crop Knowledge",
        "language": "en",
        "district": "Shivamogga, Chikkamagaluru, Dakshina Kannada",
        "season": "Year-round",
        "content": (
            "Arecanut (Areca catechu) flourishes in tropical humid climates with annual rainfall of 750-4500 mm. "
            "Spacing: Recommended spacing is 2.7 m x 2.7 m (1370 palms/ha). Dig planting pits of 90x90x90 cm and fill with topsoil, FYM, and neem cake. "
            "Intercropping systems: Highly suitable for high-density multi-species cropping systems (HDMSCS) with Black Pepper trained on areca trunks, "
            "banana, cocoa, and cardamom in valleys. Intercropping increases net farm income by 40-60% while optimizing canopy solar radiation interception."
        ),
    },
    {
        "id": "uasb_crop_arecanut_kannada",
        "title": "ಅಡಿಕೆ ತೋಟ ನಿರ್ವಹಣೆ ಮತ್ತು ಅಧಿಕ ಇಳುವರಿ ಕ್ರಮಗಳು",
        "publisher": "ತೋಟಗಾರಿಕೆ ಇಲಾಖೆ, ಕರ್ನಾಟಕ ಸರ್ಕಾರ ಮತ್ತು ಕೃಷಿ ವಿಜ್ಞಾನ ಕೇಂದ್ರ",
        "source_url": "https://horticulture.karnataka.gov.in/areca-kn",
        "crop": "Arecanut",
        "topic": "Cultivation Practices",
        "category": "Crop Knowledge",
        "language": "kn",
        "district": "ಶಿವಮೊಗ್ಗ, ಉತ್ತರ ಕನ್ನಡ, ದಕ್ಷಿಣ ಕನ್ನಡ, ಚಿಕ್ಕಮಗಳೂರು",
        "season": "Year-round",
        "content": (
            "ಅಡಿಕೆ ಸಸಿ ನಾಟಿ ಮಾಡಲು 2.7 ಮೀ x 2.7 ಮೀ ಅಂತರ ಅತ್ಯುತ್ತಮ. ನಾಟಿ ಗುಂಡಿಗೆ 10-15 ಕೆ.ಜಿ ಕೊಟ್ಟಿಗೆ ಗೊಬ್ಬರ, 1 ಕೆ.ಜಿ ಬೇವಿನ ಹಿಂಡಿ ಹಾಗೂ ಟ್ರೈಕೋಡರ್ಮ ಮಿಶ್ರಣ ಹಾಕಿ ನಾಟಿ ಮಾಡಬೇಕು. "
            "ಅಡಿಕೆ ತೋಟದಲ್ಲಿ ಕಾಳುಮೆಣಸು, ಕೋಕೋ, ಬಾಳೆ ಮತ್ತು ಏಲಕ್ಕಿ ಮಿಶ್ರ ಬೆಳೆಗಳಾಗಿ ಬೆಳೆಯುವುದರಿಂದ ತೇವಾಂಶ ಸಂರಕ್ಷಣೆ ಜತೆಗೆ ಅಧಿಕ ಆದಾಯ ಗಳಿಸಬಹುದು. "
            "ಬೇಸಿಗೆಯಲ್ಲಿ ಹನಿ ನೀರಾವರಿ ಮೂಲಕ ಪ್ರತಿ ಗಿಡಕ್ಕೆ ದಿನಕ್ಕೆ 15 ರಿಂದ 20 ಲೀಟರ್ ನೀರು ಒದಗಿಸಬೇಕು."
        ),
    },
    {
        "id": "cpcri_crop_coconut_management",
        "title": "Coconut Production Technology and Root Health Management",
        "publisher": "ICAR - Central Plantation Crops Research Institute (CPCRI Kasaragod)",
        "source_url": "https://cpcri.icar.gov.in/coconut-production",
        "crop": "Coconut",
        "topic": "Canopy & Root Management",
        "category": "Crop Knowledge",
        "language": "en",
        "district": "Tumakuru, Hassan, Mandya, Udupi",
        "season": "Year-round",
        "content": (
            "Coconut palms require 7.5 m x 7.5 m triangular or square planting system (175 palms/ha). "
            "Basin management: Form circular basins of 1.8 m radius around each palm. Mulch basin with dried coconut fronds or coir pith to retain soil moisture. "
            "Green manuring: Sow 100 g sunnhemp (Crotalaria juncea) or cowpea in palm basin during pre-monsoon showers and incorporate into soil at 50% flowering. "
            "This adds 15-20 kg organic biomass and 80-100 g atmospheric nitrogen per palm annually."
        ),
    },
    {
        "id": "uasb_crop_ragi_finger_millet",
        "title": "Finger Millet (Ragi) High Yielding Varieties and Crop Geometry",
        "publisher": "UAS Bengaluru - All India Coordinated Research Project on Small Millets (AICRP)",
        "source_url": "https://uasbangalore.edu.in/ragi-package",
        "crop": "Ragi",
        "topic": "Varietal Selection & Sowing",
        "category": "Crop Knowledge",
        "language": "en",
        "district": "Bengaluru Rural, Ramanagara, Tumakuru, Kolar",
        "season": "Kharif",
        "content": (
            "Ragi (Eleusine coracana) is a drought-resilient super-cereal for Karnataka rainfed regions. "
            "Recommended varieties: GPU-28 (blast resistant, duration 115-120 days), ML-365 (drought tolerant, duration 105-110 days), KMR-301 (long duration, bold grain). "
            "Sowing: July 15 to August 15 is optimum for Kharif. Sowing geometry: 30 cm row spacing with 10 cm intra-row spacing. "
            "Seed priming: Treat seeds with Azospirillum brasilense and PSB @ 200 g/acre to enhance seedling vigor and phosphorus uptake."
        ),
    },
    {
        "id": "uasb_crop_ragi_kannada",
        "title": "ರಾಗಿ ಸುಧಾರಿತ ತಳಿಗಳು ಮತ್ತು ಬಿತ್ತನೆ ಮಾರ್ಗದರ್ಶಿ",
        "publisher": "ಕೃಷಿ ವಿಶ್ವವಿದ್ಯಾನಿಲಯ ಬೆಂಗಳೂರು (ಜಿಕೆವಿಕೆ)",
        "source_url": "https://uasbangalore.edu.in/ragi-kn",
        "crop": "Ragi",
        "topic": "Sowing & Varieties",
        "category": "Crop Knowledge",
        "language": "kn",
        "district": "ಬೆಂಗಳೂರು ಗ್ರಾಮಾಂತರ, ರಾಮನಗರ, ತುಮಕೂರು, ಕೋಲಾರ, ಹಾಸನ",
        "season": "Kharif",
        "content": (
            "ಕರ್ನಾಟಕದ ಪ್ರಮುಖ ಸಿರಿಧಾನ್ಯ ರಾಗಿ ಬೆಳೆಯಲು ಜಿಪಿಯು-28, ಎಂಎಲ್-365 ಮತ್ತು ಕೆಎಂಆರ್-301 ಅತ್ಯುತ್ತಮ ತಳಿಗಳು. "
            "ಜುಲೈ ದ್ವಿತೀಯಾರ್ಧದಿಂದ ಆಗಸ್ಟ್ ಮೊದಲ ವಾರದವರೆಗೆ ಬಿತ್ತನೆಗೆ ಸೂಕ್ತ ಸಮಯ. ಸಾಲಿನಿಂದ ಸಾಲಿಗೆ 30 ಸೆಂ.ಮೀ ಅಂತರವಿರಲಿ. "
            "ಎಕರೆಗೆ 5 ಕೆ.ಜಿ ಬೀಜ ಬೇಕಾಗುತ್ತದೆ. ಬಿತ್ತನೆಗೆ ಮುನ್ನ ಬೀಜಕ್ಕೆ ಅಜೋಸ್ಪೈರಿಲಂ ಮತ್ತು ಪಿಎಸ್‌ಬಿ ಜೈವಿಕ ಗೊಬ್ಬರ ಉಪಚಾರ ಮಾಡುವುದರಿಂದ ರೋಗ ನಿರೋಧಕ ಶಕ್ತಿ ಹೆಚ್ಚುತ್ತದೆ."
        ),
    },
    {
        "id": "coffee_board_pepper_cultivation",
        "title": "Black Pepper Intercropping & Bush Pepper Cultivation Protocols",
        "publisher": "Central Coffee Research Institute (CCRI Balehonnur) & ICAR-IISR Kozhikode",
        "source_url": "https://spices.res.in/black-pepper-package",
        "crop": "Black Pepper",
        "topic": "Trailing & Vine Management",
        "category": "Crop Knowledge",
        "language": "en",
        "district": "Kodagu, Chikkamagaluru, Hassan",
        "season": "Monsoon",
        "content": (
            "Black Pepper (Piper nigrum) trailing on silver oak or areca standards. Recommended varieties: Panniyur-1, Panniyur-5, IISR Thevam, IISR Shakthi. "
            "Vines are planted at the onset of South-West monsoon. Mulch base with green leaf loppings. "
            "Pruning of shade trees: Maintain 50% diffused light by regulated canopy lopping in May before blossom emergence."
        ),
    },
    {
        "id": "sugarcane_sbi_coimbatore",
        "title": "Sustainable Sugarcane Initiative (SSI) and Crop Management",
        "publisher": "ICAR - Sugarcane Breeding Institute (SBI Coimbatore)",
        "source_url": "https://sugarcane.icar.gov.in/ssi-guidelines",
        "crop": "Sugarcane",
        "topic": "SSI Methodology & Bud Transplants",
        "category": "Crop Knowledge",
        "language": "en",
        "district": "Mandya, Belagavi, Bagalkote",
        "season": "Kharif & Adsali",
        "content": (
            "Sustainable Sugarcane Initiative (SSI) reduces seed requirement from 75 quintals/ha to 12 quintals using single-bud chip nursery trays. "
            "Transplanting geometry: 25-30 day seedlings transplanted at wide row spacing of 1.5 m x 0.6 m. "
            "Increases tillering to 15-20 millable canes per clump and cane yield to 140-160 tonnes/ha with 40% water savings via subsurface drip."
        ),
    },

    # ---------------- 2. FERTILIZER & NUTRIENT MANAGEMENT ----------------
    {
        "id": "icar_paddy_nutrient_management",
        "title": "Precision Nutrient Management Schedule for Wet Direct Seeded and Transplanted Rice",
        "publisher": "ICAR - Indian Institute of Rice Research (IIRR Hyderabad)",
        "source_url": "https://icar-iirr.org/nutrient-management",
        "crop": "Paddy",
        "topic": "NPK Split Dosing & Micronutrients",
        "category": "Fertilizer & Nutrient",
        "language": "en",
        "district": "Mandya, Raichur, Ballari, Koppal",
        "season": "Kharif & Rabi",
        "content": (
            "Standard Recommended Dose of Fertilizer (RDF): N:P2O5:K2O @ 100:50:50 kg/ha for medium duration rice varieties. "
            "Basal Application: 50% N (108 kg Urea), 100% P (312 kg Single Super Phosphate), and 50% K (42 kg MOP) at last puddling. "
            "First Top Dressing: 25% N (54 kg Urea) at active tillering (20-25 days after transplanting - DAT). "
            "Second Top Dressing: Remaining 25% N (54 kg Urea) and 50% K (42 kg MOP) at panicle initiation (40-45 DAT). "
            "Zinc Deficiency Management: Basal broadcast of Zinc Sulphate heptahydrate (21%) @ 25 kg/ha or foliar spray of 0.5% ZnSO4 + 0.25% lime at tillering."
        ),
    },
    {
        "id": "icar_paddy_fertilizer_kannada",
        "title": "ಭತ್ತದ ಬೆಳೆಗೆ ಸಮಗ್ರ ಪೋಷಕಾಂಶ ಮತ್ತು ರಸಗೊಬ್ಬರ ನಿರ್ವಹಣೆ",
        "publisher": "ಕೃಷಿ ಇಲಾಖೆ ಕರ್ನಾಟಕ ಮತ್ತು ಐಸಿಎಆರ್ ಐಐಆರ್‌ಆರ್",
        "source_url": "https://raitamitra.karnataka.gov.in/paddy-npk",
        "crop": "Paddy",
        "topic": "Fertilizer Schedule",
        "category": "Fertilizer & Nutrient",
        "language": "kn",
        "district": "ಮಂಡ್ಯ, ರಾಯಚೂರು, ಬಳ್ಳಾರಿ, ಶಿವಮೊಗ್ಗ",
        "season": "Kharif",
        "content": (
            "ಮಧ್ಯಮಾವಧಿ ಭತ್ತದ ಬೆಳೆಗೆ ಹೆಕ್ಟೇರಿಗೆ 100:50:50 ಕೆ.ಜಿ ಸಾರಜನಕ, ರಂಜಕ ಮತ್ತು ಪೊಟ್ಯಾಷ್ ಶಿಫಾರಸು ಮಾಡಲಾಗಿದೆ. "
            "ನಾಟಿ ಸಮಯದಲ್ಲಿ: ಪೂರ್ಣ ರಂಜಕ (312 ಕೆ.ಜಿ ಸಿಂಗಲ್ ಸೂಪರ್ ಫಾಸ್ಫೇಟ್), ಅರ್ಧ ಸಾರಜನಕ (108 ಕೆ.ಜಿ ಯೂರಿಯಾ) ಮತ್ತು ಅರ್ಧ ಪೊಟ್ಯಾಷ್ (42 ಕೆ.ಜಿ ಎಂಒಪಿ) ಬುಡಕ್ಕೆ ಹಾಕಬೇಕು. "
            "ನಾಟಿ ಮಾಡಿದ 25 ದಿನಕ್ಕೆ ಕವಲೊಡೆಯುವ ಹಂತದಲ್ಲಿ 25% ಯೂರಿಯಾ (54 ಕೆ.ಜಿ) ಮೇಲುಗೊಬ್ಬರವಾಗಿ ನೀಡಬೇಕು. "
            "ತೆನೆ ಮೂಡುವ ಹಂತದಲ್ಲಿ ಉಳಿದ 25% ಯೂರಿಯಾ ಮತ್ತು 50% ಪೊಟ್ಯಾಷ್ ಒದಗಿಸಬೇಕು. ಸತುವಿನ ಕೊರತೆಯಿದ್ದರೆ ಎಕರೆಗೆ 10 ಕೆ.ಜಿ ಜಿಂಕ್ ಸಲ್ಫೇಟ್ ಹಾಕಿ."
        ),
    },
    {
        "id": "cpcri_arecanut_fertilizer_schedule",
        "title": "Scientific Nutrient Schedule for Bearing Arecanut Palms",
        "publisher": "ICAR - Central Plantation Crops Research Institute (CPCRI Regional Station Vittal)",
        "source_url": "https://cpcri.icar.gov.in/areca-fertilizer",
        "crop": "Arecanut",
        "topic": "Adult Palm Dosing",
        "category": "Fertilizer & Nutrient",
        "language": "en",
        "district": "Shivamogga, Dakshina Kannada, Uttara Kannada",
        "season": "Pre & Post Monsoon",
        "content": (
            "Annual fertilizer requirement for adult bearing arecanut palm (>5 years): N:P2O5:K2O @ 100:40:140 grams per palm per year, "
            "plus 12 kg well-decomposed FYM or compost and 1 kg neem cake. "
            "Split schedule: Split-1 (Pre-monsoon May-June): Apply 1/3rd of the chemical dose in circular basin 0.75-1.0 m away from trunk. "
            "Split-2 (Post-monsoon Sept-Oct): Apply remaining 2/3rd dose along with compost and fork lightly into top 10 cm soil."
        ),
    },
    {
        "id": "sugarcane_fertilizer_fertigation",
        "title": "Nutrient Dosing & Drip Fertigation Architecture for Sugarcane",
        "publisher": "Vasantdada Sugar Institute (VSI Pune) & ICAR-SBI",
        "source_url": "https://vsisugar.com/fertigation-protocol",
        "crop": "Sugarcane",
        "topic": "Drip Fertigation & NPK",
        "category": "Fertilizer & Nutrient",
        "language": "en",
        "district": "Belagavi, Bagalkote, Mandya",
        "season": "Adsali & Suru",
        "content": (
            "Recommended Dose of Fertilizer for Sugarcane: 250:100:125 kg N:P2O5:K2O per hectare. "
            "Under drip fertigation, nutrient use efficiency rises by 35%: Apply water-soluble fertilizers (19:19:19, Urea, 0:0:50) "
            "divided into 24 weekly splits from 15th to 180th day after planting. Cease nitrogen fertigation at 180 days to prevent excessive vegetative growth and sugar inversion."
        ),
    },

    # ---------------- 3. DISEASE IDENTIFICATION & MANAGEMENT ----------------
    {
        "id": "cpcri_arecanut_koleroga_fruit_rot",
        "title": "Comprehensive Management of Koleroga / Mahali (Fruit Rot) in Arecanut",
        "publisher": "ICAR - CPCRI & Directorate of Arecanut and Spices Development (DASD Calicut)",
        "source_url": "https://cpcri.icar.gov.in/koleroga-management",
        "crop": "Arecanut",
        "topic": "Fungal Phytophthora Control",
        "category": "Disease Management",
        "language": "en",
        "district": "Shivamogga, Udupi, Dakshina Kannada, Uttara Kannada",
        "season": "South-West Monsoon (June-Sept)",
        "content": (
            "Koleroga / Mahali is caused by Phytophthora meadii, characterized by water-soaked lesions on tender nuts leading to heavy fruit drop and rotting nut bunches. "
            "Prophylactic Spray 1: Mandatory spraying of freshly prepared 1% Bordeaux Mixture (1 kg Copper Sulphate + 1 kg Quicklime in 100 L water) "
            "prior to the onset of South-West monsoon in late May. Ensure thorough drenching of all nut bunches. "
            "Spray 2: Repeat Bordeaux mixture spray 40-45 days later during a break in monsoon rains. "
            "Curative Alternative: Spray Metalaxyl-M + Mancozeb 72 WP @ 2.5 g/L or Dimethomorph 50 WP @ 1.5 g/L on bunches showing early symptoms. "
            "Observe mandatory Pre-Harvest Interval (PHI) of 21 days."
        ),
    },
    {
        "id": "cpcri_arecanut_koleroga_kannada",
        "title": "ಅಡಿಕೆ ಕೊಳೆರೋಗ (ಮಹಳಿ) ಸಮಗ್ರ ಹತೋಟಿ ವಿಧಾನ",
        "publisher": "ತೋಟಗಾರಿಕೆ ಸಂಶೋಧನಾ ಕೇಂದ್ರ ಹಾಗೂ ಕೃಷಿ ಇಲಾಖೆ ಕರ್ನಾಟಕ",
        "source_url": "https://horticulture.karnataka.gov.in/areca-koleroga-kn",
        "crop": "Arecanut",
        "topic": "Disease Control",
        "category": "Disease Management",
        "language": "kn",
        "district": "ಶಿವಮೊಗ್ಗ, ಚಿಕ್ಕಮಗಳೂರು, ದಕ್ಷಿಣ ಕನ್ನಡ, ಉತ್ತರ ಕನ್ನಡ",
        "season": "ಮುಂಗಾರು (South-West Monsoon)",
        "content": (
            "ಅಡಿಕೆ ಕೊಳೆರೋಗ (ಫೈಟೋಪ್ತೋರಾ ಮೀಡಿಯಿ) ಮಳೆಗಾಲದಲ್ಲಿ ಉಂಟಾಗುವ ಅತಿ ಹಾನಿಕಾರಕ ಶಿಲೀಂಧ್ರ ರೋಗ. ಎಳೆಯ ಕಾಯಿಗಳ ಮೇಲೆ ನೀರಿನಿಂದ ಕೂಡಿದ ಕಲೆಗಳು ಕಾಣಿಸಿಕೊಂಡು ಕಾಯಿಗಳು ಉದುರುತ್ತವೆ. "
            "ರೋಗ ತಡೆಗಟ್ಟಲು ಮುಂಗಾರು ಆರಂಭವಾಗುವ ಮುನ್ನ (ಮೇ ಅಂತ್ಯ) 1% ಬೋರ್ಡೋ ದ್ರಾವಣವನ್ನು (1 ಕೆ.ಜಿ ಮೈಲುತುತ್ತು + 1 ಕೆ.ಜಿ ಸುಣ್ಣ + 100 ಲೀಟರ್ ನೀರು) ಗೊಂಚಲುಗಳಿಗೆ ಸಂಪೂರ್ಣವಾಗಿ ಸಿಂಪಡಿಸಬೇಕು. "
            "ಮಳೆ ನಿರಂತರವಾಗಿದ್ದರೆ 40-45 ದಿನಗಳ ನಂತರ 2ನೇ ಬಾರಿ ಸಿಂಪರಣೆ ಅಗತ್ಯ. "
            "ತೀವ್ರ ಬಾಧೆಯಿದ್ದಲ್ಲಿ ಮೆಟಲಾಕ್ಸಿಲ್ + ಮ್ಯಾಂಕೋಜೆಬ್ (ರಿಡೋಮಿಲ್) 2.5 ಗ್ರಾಂ ಪ್ರತಿ ಲೀಟರ್ ನೀರಿಗೆ ಬೆರೆಸಿ ಸಿಂಪಡಿಸಿ."
        ),
    },
    {
        "id": "uas_paddy_blast_sheath_blight",
        "title": "Diagnosis and IPM of Paddy Neck Blast and Sheath Blight",
        "publisher": "UAS Bengaluru Department of Plant Pathology",
        "source_url": "https://uasbangalore.edu.in/paddy-blast",
        "crop": "Paddy",
        "topic": "Pyricularia oryzae & Rhizoctonia solani",
        "category": "Disease Management",
        "language": "en",
        "district": "Mandya, Mysuru, Davanagere, Shivamogga",
        "season": "Kharif",
        "content": (
            "Paddy Blast (Magnaporthe oryzae): Diamond/spindle shaped lesions with gray ash centers and brown borders on foliage. "
            "Neck blast causes blackening and breaking of panicle base causing 50-80% empty grains. "
            "Management: Avoid excess nitrogen (>120 kg N/ha). Seed treatment with Tricyclazole 75 WP @ 2 g/kg seed. "
            "Foliar spray: Tricyclazole 75 WP @ 0.6 g/L or Isoprothiolane 40 EC @ 1.5 ml/L at boot leaf stage and 5% panicle emergence. "
            "Sheath Blight (Rhizoctonia solani): Spray Hexaconazole 5 EC @ 2 ml/L or Validamycin 3 L @ 2.5 ml/L. Pre-Harvest Interval (PHI): 14 days."
        ),
    },
    {
        "id": "iihr_tomato_bacterial_fungal_blights",
        "title": "Differential Diagnosis: Early Blight, Late Blight and Bacterial Wilt in Solanaceous Crops",
        "publisher": "ICAR - Indian Institute of Horticultural Research (IIHR Bengaluru)",
        "source_url": "https://iihr.res.in/tomato-blight-diagnosis",
        "crop": "Tomato",
        "topic": "Differential Diagnosis & PHI",
        "category": "Disease Management",
        "language": "en",
        "district": "Kolar, Chikkaballapura, Belagavi",
        "season": "Kharif & Rabi",
        "content": (
            "Early Blight (Alternaria solani): Distinct concentric rings ('target board') on older foliage. Control: Mancozeb 75 WP @ 2 g/L or Azoxystrobin 23 SC @ 1 ml/L (PHI: 5 days). "
            "Late Blight (Phytophthora infestans): Rapid water-soaked spreading necrosis with white downy mildew on leaf underside during cool humid weather (<20 C, >90% RH). "
            "Control: Cymoxanil 8% + Mancozeb 64% WP @ 2.5 g/L or Dimethomorph 50 WP @ 1 g/L (PHI: 7 days). "
            "Bacterial Wilt (Ralstonia solanacearum): Sudden wilting without yellowing. Conduct stem ooze test in clear water (milky stream confirms bacteria). Use resistant rootstocks."
        ),
    },
    {
        "id": "iisr_pepper_quick_wilt",
        "title": "Foot Rot / Quick Wilt Management in Black Pepper",
        "publisher": "ICAR - Indian Institute of Spices Research (IISR Kozhikode)",
        "source_url": "https://spices.res.in/pepper-footrot",
        "crop": "Black Pepper",
        "topic": "Phytophthora capsici",
        "category": "Disease Management",
        "language": "en",
        "district": "Kodagu, Chikkamagaluru, Hassan",
        "season": "South-West Monsoon",
        "content": (
            "Quick Wilt (Phytophthora capsici) attacks roots, collar, and leaves, causing sudden foliar yellowing, leaf shed, and vine collapse within 2-3 weeks. "
            "Management: Ensure unobstructed drainage around base of standards. "
            "Soil drenching and foliar spray: 1% Bordeaux mixture spray on foliage and drenching palm/vine basin with Copper Oxychloride 50 WP @ 2.5 g/L (5-10 L per vine). "
            "Bio-control: Apply 50 g Trichoderma harzianum enriched in 5 kg FYM per vine in May and August."
        ),
    },

    # ---------------- 4. PEST CONTROL ----------------
    {
        "id": "uas_paddy_bph_stemborer_ipm",
        "title": "Integrated Management of Brown Plant Hopper and Yellow Stem Borer in Paddy",
        "publisher": "University of Agricultural Sciences (UAS) Bengaluru & Mandya ZARS",
        "source_url": "https://uasbangalore.edu.in/paddy-ipm",
        "crop": "Paddy",
        "topic": "ETL-based Chemical & Cultural Control",
        "category": "Pest Control",
        "language": "en",
        "district": "Mandya, Mysuru, Raichur",
        "season": "Kharif & Rabi",
        "content": (
            "Brown Plant Hopper (BPH - Nilaparvata lugens): Nymphs and adults congregate at the base of tillers sucking sap, producing characteristic circular patches of drying called 'hopper burn'. "
            "Cultural management: Form alleyways of 30 cm width every 2 meters in east-west direction to allow light and ventilation. "
            "Economic Threshold Level (ETL): 10-15 hoppers/hill. "
            "Chemical control: Spray Pymetrozine 50 WG @ 0.6 g/L or Triflumezopyrim 10 SC @ 0.5 ml/L directed strictly at the base of the plants. "
            "Avoid broad-spectrum synthetic pyrethroids (Cypermethrin, Deltamethrin) which trigger massive BPH resurgence by eliminating spider predators."
        ),
    },
    {
        "id": "uas_paddy_pests_kannada",
        "title": "ಭತ್ತದ ಕಂದು ಜಿಗಿಹುಳು ಮತ್ತು ಕಾಂಡಕೊರಕ ಕೀಟ ನಿರ್ವಹಣೆ",
        "publisher": "ಕೃಷಿ ವಿಜ್ಞಾನ ಕೇಂದ್ರ ಮಂಡ್ಯ ಮತ್ತು ಜಿಕೆವಿಕೆ ಬೆಂಗಳೂರು",
        "source_url": "https://uasbangalore.edu.in/paddy-pests-kn",
        "crop": "Paddy",
        "topic": "Pest Control & IPM",
        "category": "Pest Control",
        "language": "kn",
        "district": "ಮಂಡ್ಯ, ಮೈಸೂರು, ರಾಯಚೂರು, ಬಳ್ಳಾರಿ",
        "season": "Kharif",
        "content": (
            "ಭತ್ತದ ಗದ್ದೆಯಲ್ಲಿ ಕಂದು ಜಿಗಿಹುಳು (BPH) ಬುಡದಲ್ಲಿ ರಸ ಹೀರುವುದರಿಂದ ಗಿಡಗಳು ಒಣಗಿ 'ಹಾಪ್ಪರ್ ಬರ್ನ್' ಉಂಟಾಗುತ್ತದೆ. "
            "ಹತೋಟಿ ಕ್ರಮಗಳು: ಪ್ರತಿ 2 ಮೀಟರ್‌ಗೆ 30 ಸೆಂ.ಮೀ ಅಂತರದ ಕಾಲುದಾರಿ (ಅಲ್ಲಿ) ಬಿಡುವುದರಿಂದ ಗಾಳಿ ಬೆಳಕು ಆಡಿ ಕೀಟದ ಸಂಖ್ಯೆ ಕಡಿಮೆಯಾಗುತ್ತದೆ. "
            "ಆರ್ಥಿಕ ನಷ್ಟದ ಮಟ್ಟ (ETL) ಮೀರಿ ಕೀಟ ಕಂಡರೆ, ಪೈಮೆಟ್ರೋಜೈನ್ 50 WG ಅನ್ನು 0.6 ಗ್ರಾಂ ಪ್ರತಿ ಲೀಟರ್ ನೀರಿಗೆ ಬೆರೆಸಿ ಗಿಡಗಳ ಬುಡಕ್ಕೆ ತಲುಪುವಂತೆ ಸಿಂಪಡಿಸಬೇಕು. "
            "ಸೈಪರ್‌ಮೆಥ್ರಿನ್‌ನಂತಹ ಸಿಂಥೆಟಿಕ್ ಪೈರೆಥ್ರಾಯ್ಡ್ ಕೀಟನಾಶಕ ಬಳಸಬೇಡಿ, ಇದರಿಂದ ಮಿತ್ರ ಕೀಟಗಳು ನಾಶವಾಗಿ ಕೀಟ ಬಾಧೆ ಉಲ್ಬಣಿಸುತ್ತದೆ."
        ),
    },
    {
        "id": "cicr_cotton_pink_bollworm_mgmt",
        "title": "Protocols for Pink Bollworm (Pectinophora gossypiella) Containment in Cotton",
        "publisher": "ICAR - Central Institute for Cotton Research (CICR Nagpur)",
        "source_url": "https://cicr.icar.gov.in/pink-bollworm",
        "crop": "Cotton",
        "topic": "Pheromone Trapping & Bio-interventions",
        "category": "Pest Control",
        "language": "en",
        "district": "Raichur, Ballari, Haveri, Dharwad",
        "season": "Kharif",
        "content": (
            "Pink Bollworm causes rosette flowers and bores into maturing bolls feeding on developing seeds and staining lint. "
            "Monitoring: Install Gossyplure pheromone traps @ 5 traps/ha at 45 days after sowing. ETL: 8 moths/trap/night for 3 consecutive days. "
            "Mating disruption: SPLAT PBW or pheromone rope dispensers @ 400 ropes/ha. "
            "Chemical control: Spray Chlorantraniliprole 18.5 SC @ 0.3 ml/L or Profenophos 50 EC @ 2 ml/L during evening hours. PHI: 15 days."
        ),
    },
    {
        "id": "iimr_maize_fall_armyworm_ipm",
        "title": "Fall Armyworm (Spodoptera frugiperda) Management Protocol in Maize",
        "publisher": "ICAR - Indian Institute of Maize Research (IIMR Ludhiana)",
        "source_url": "https://iimr.icar.gov.in/faw-protocol",
        "crop": "Maize",
        "topic": "Whorl Treatment & Bio-Pesticides",
        "category": "Pest Control",
        "language": "en",
        "district": "Davanagere, Haveri, Belagavi, Chikkaballapura",
        "season": "Kharif & Rabi",
        "content": (
            "Fall Armyworm larvae cause extensive windowing and ragged pin-holes in whorl leaves with heavy frass. "
            "First 30 days: Seed treatment with Cyantraniliprole 19.8% + Thiamethoxam 19.8% FS @ 6 ml/kg seed protects crop for 20 days. "
            "Bio-control: Foliar application of Bacillus thuringiensis var. kurstaki @ 2 g/L or Metarhizium rileyi @ 5 g/L into central whorls. "
            "Chemical intervention: Spinetoram 11.7 SC @ 0.5 ml/L or Emamectin Benzoate 5 SG @ 0.4 g/L applied directly into plant whorls using knapsack sprayer with hollow cone nozzle."
        ),
    },

    # ---------------- 5. IRRIGATION GUIDELINES ----------------
    {
        "id": "iirr_paddy_awd_irrigation",
        "title": "Alternate Wetting and Drying (AWD) Smart Water Management in Paddy",
        "publisher": "ICAR - Indian Institute of Rice Research (IIRR) & IRRI",
        "source_url": "https://icar-iirr.org/awd-technology",
        "crop": "Paddy",
        "topic": "Water Conservation & Methane Reduction",
        "category": "Irrigation Guidelines",
        "language": "en",
        "district": "Mandya, Raichur, Shivamogga",
        "season": "Kharif & Rabi",
        "content": (
            "Alternate Wetting and Drying (AWD) saves 25-30% irrigation water and reduces methane emissions by 30-50% with zero yield penalty. "
            "Field Pani Pipe Protocol: Install perforated 30 cm PVC pipe (10-15 cm diameter) into field with 20 cm underground and 10 cm above surface. "
            "Remove soil inside pipe. Re-irrigate only when water level inside tube drops to 15 cm below soil surface. "
            "Critical ponding phase: Maintain continuous 3-5 cm standing water during flowering/heading stage (panicle initiation to grain milk stage)."
        ),
    },
    {
        "id": "cpcri_plantation_drip_scheduling",
        "title": "Precision Drip Irrigation Protocols for Arecanut and Coconut Orchards",
        "publisher": "ICAR - CPCRI Kasaragod",
        "source_url": "https://cpcri.icar.gov.in/drip-irrigation",
        "crop": "Arecanut & Coconut",
        "topic": "Evapotranspiration-based Water Scheduling",
        "category": "Irrigation Guidelines",
        "language": "en",
        "district": "All Karnataka Plantation Belts",
        "season": "Summer (Feb-May)",
        "content": (
            "Water requirement calculated based on pan evaporation rate: "
            "Coconut palm: 35-45 L/day in winter, 65-80 L/day in peak summer through 4 drippers of 8 LPH placed 1.2 m away from palm trunk. "
            "Arecanut palm: 10-12 L/day in winter, 16-20 L/day in summer through 2 drippers of 4 LPH placed 0.6 m from base. "
            "Mulch basins with dry biomass (coir pith or shredded fronds to 10 cm thickness) to reduce evaporative soil losses by 40%."
        ),
    },

    # ---------------- 6. SOIL HEALTH & MANAGEMENT ----------------
    {
        "id": "uas_karnataka_acid_soils_liming",
        "title": "Soil Acidity Reclamation & Balanced Lime Application in Malnad & Coastal Soils",
        "publisher": "UAS Bengaluru Department of Soil Science & Agricultural Chemistry",
        "source_url": "https://uasbangalore.edu.in/soil-acidity",
        "crop": "All Crops",
        "topic": "pH Amendment & Micronutrient Availability",
        "category": "Soil Health & Management",
        "language": "en",
        "district": "Shivamogga, Chikkamagaluru, Hassan, Kodagu, Udupi",
        "season": "Pre-Monsoon",
        "content": (
            "Soils in high-rainfall Western Ghats and coastal Karnataka are predominantly acidic (pH 4.5 to 5.8), leading to toxic aluminum/iron solubility and phosphorus fixation. "
            "Soil testing protocol: Check soil pH and lime requirement annually. "
            "Reclamation: Apply Agricultural Lime (CaCO3) or Dolomite (CaMg(CO3)2) @ 500-1000 kg/ha once every 2-3 years, 2 weeks prior to fertilizer application. "
            "Dolomite provides crucial magnesium for chlorophyll synthesis in plantation crops. "
            "Apply green leaf manure @ 5 tonnes/ha or compost to boost soil organic carbon above 0.75%."
        ),
    },
    {
        "id": "icar_black_cotton_soil_management",
        "title": "Management of Vertisols (Black Cotton Soils) for Rainfed Agriculture",
        "publisher": "ICAR - Indian Institute of Soil Science (IISS Bhopal)",
        "source_url": "https://iiss.icar.gov.in/vertisol-management",
        "crop": "Cotton, Bengal Gram, Pigeonpea",
        "topic": "Drainage & Tillage",
        "category": "Soil Health & Management",
        "language": "en",
        "district": "Dharwad, Belagavi, Vijayapura, Kalaburagi",
        "season": "Rabi & Kharif",
        "content": (
            "Vertisols contain high montmorillonite clay (>40%), causing swelling when wet and severe deep cracking upon drying. "
            "Tillage: Practice broad bed and furrow (BBF) system (100 cm bed with 50 cm furrow) to provide drainage during heavy downpours and promote in-situ rainwater harvesting. "
            "Zinc and Iron chlorosis: Vertisols with free calcium carbonate (calcareous) often cause lime-induced iron chlorosis in groundnut and pulses. "
            "Apply Ferrous Sulphate @ 10 kg/ha or foliar spray 0.5% FeSO4 + 0.1% citric acid."
        ),
    },

    # ---------------- 7. GOVERNMENT SCHEMES & SUBSIDIES ----------------
    {
        "id": "gok_scheme_raitha_siri",
        "title": "Raitha Siri Scheme Guidelines for Millet Cultivation in Karnataka",
        "publisher": "Department of Agriculture, Government of Karnataka",
        "source_url": "https://raitamitra.karnataka.gov.in/raitha-siri",
        "crop": "Millets (Ragi, Jowar, Foxtail, Little Millet)",
        "topic": "Direct Benefit Transfer (DBT)",
        "category": "Government Schemes",
        "language": "en",
        "district": "All Districts of Karnataka",
        "season": "Kharif",
        "content": (
            "The Raitha Siri scheme incentivizes cultivation of nutritious climate-resilient millets across Karnataka. "
            "Financial Assistance: Direct incentive of Rs. 10,000 per hectare (up to a maximum of 2 hectares per eligible farmer) credited directly via DBT into the Aadhaar-seeded bank account. "
            "Eligible crops: Ragi, Foxtail millet (Navane), Little millet (Same), Browntop millet (Korale), Barnyard millet (Oodalu), Proso millet (Baragu). "
            "Verification process: Farmers must register on the FRUITS (Farmer Registration and Unified Beneficiary Information System) portal. "
            "Crop inspection is validated via the Karnataka Farmer Crop Survey Mobile App."
        ),
    },
    {
        "id": "gok_scheme_raitha_siri_kannada",
        "title": "ಕರ್ನಾಟಕ ರೈತ ಸಿರಿ ಯೋಜನೆ — ಸಿರಿಧಾನ್ಯ ಬೆಳೆಗಾರರಿಗೆ ಪ್ರೋತ್ಸಾಹಧನ",
        "publisher": "ಕೃಷಿ ಇಲಾಖೆ, ಕರ್ನಾಟಕ ಸರ್ಕಾರ",
        "source_url": "https://raitamitra.karnataka.gov.in/raitha-siri-kn",
        "crop": "Millets (ರಾಗಿ, ನವಣೆ, ಸಾಮೆ, ಹಾರಕ, ಕೊರಲೆ, ಬರಗು)",
        "topic": "Direct Benefit Transfer",
        "category": "Government Schemes",
        "language": "kn",
        "district": "ಕರ್ನಾಟಕದ ಎಲ್ಲಾ ಜಿಲ್ಲೆಗಳು",
        "season": "Kharif",
        "content": (
            "ರೈತ ಸಿರಿ ಯೋಜನೆಯಡಿ ಸಿರಿಧಾನ್ಯಗಳನ್ನು ಬೆಳೆಯುವ ರೈತರಿಗೆ ಪ್ರತಿ ಹೆಕ್ಟೇರ್‌ಗೆ ರೂ. 10,000 ಪ್ರೋತ್ಸಾಹಧನ ನೀಡಲಾಗುತ್ತದೆ (ಗರಿಷ್ಠ 2 ಹೆಕ್ಟೇರ್‌ಗೆ ರೂ. 20,000). "
            "ಅರ್ಹ ಸಿರಿಧಾನ್ಯಗಳು: ನವಣೆ, ಸಾಮೆ, ಹಾರಕ, ಕೊರಲೆ, ಊದಲು ಮತ್ತು ಬರಗು. "
            "ಅರ್ಹತೆ: ರೈತರು ಕರ್ನಾಟಕ ಸರ್ಕಾರದ FRUITS (ಫ್ರೂಟ್ಸ್) ಪೋರ್ಟಲ್‌ನಲ್ಲಿ ನೋಂದಣಿಯಾಗಿರಬೇಕು ಹಾಗೂ ಕಂದಾಯ ಇಲಾಖೆಯ ಬೆಳೆ ಸಮೀಕ್ಷೆಯಲ್ಲಿ ಬೆಳೆ ದೃಢೀಕರಣವಾಗಿರಬೇಕು. "
            "ಪ್ರೋತ್ಸಾಹಧನ ಮೊತ್ತವನ್ನು ಡಿಬಿಟಿ (DBT) ಮೂಲಕ ನೇರವಾಗಿ ರೈತರ ಆಧಾರ್ ಜೋಡಿತ ಬ್ಯಾಂಕ್ ಖಾತೆಗೆ ಜಮೆ ಮಾಡಲಾಗುತ್ತದೆ."
        ),
    },
    {
        "id": "gok_scheme_krishi_bhagya",
        "title": "Krishi Bhagya Scheme: Rainwater Harvesting and Farm Ponds in Karnataka",
        "publisher": "Watershed Development Department, Government of Karnataka",
        "source_url": "https://raitamitra.karnataka.gov.in/krishi-bhagya",
        "crop": "All Rainfed Crops",
        "topic": "Farm Ponds & Micro-irrigation Subsidy",
        "category": "Government Schemes",
        "language": "en",
        "district": "Rainfed Dry Zones of Karnataka",
        "season": "Year-round",
        "content": (
            "Krishi Bhagya provides up to 80-90% subsidy for scheduled caste/tribe farmers and 50-80% for general category farmers for constructing: "
            "1. In-situ field water harvesting structures (Farm Ponds / Krishi Honda). "
            "2. Polythene lining / geomembrane sheets to prevent seepage loss. "
            "3. Solar or diesel water lifting pump sets and portable diesel pumps. "
            "4. Micro-irrigation systems (Sprinkler and Drip kits). "
            "Water stored in the farm pond provides lifesaving protective irrigation during dry spells of 20-30 days."
        ),
    },
    {
        "id": "goi_scheme_pm_kisan_pmfby",
        "title": "PM-KISAN and Pradhan Mantri Fasal Bima Yojana (PMFBY) Operational Guidelines",
        "publisher": "Ministry of Agriculture & Farmers Welfare, Government of India",
        "source_url": "https://pmkisan.gov.in/",
        "crop": "All Food Grains & Horticultural Crops",
        "topic": "Income Support & Crop Insurance",
        "category": "Government Schemes",
        "language": "en",
        "district": "All India",
        "season": "Year-round",
        "content": (
            "PM-KISAN provides Rs. 6,000 annually to landholding farmer families, disbursed in three equal four-monthly installments of Rs. 2,000 via DBT. "
            "Pradhan Mantri Fasal Bima Yojana (PMFBY): Comprehensive crop insurance against localized risks, post-harvest losses, and unseasonal rainfall. "
            "Farmer premium share: 2.0% of sum insured for Kharif food grains/oilseeds, 1.5% for Rabi crops, and 5.0% for commercial and annual horticultural crops."
        ),
    },

    # ---------------- 8. RESEARCH PAPERS & UNIVERSITY EXTENSION BULLETINS ----------------
    {
        "id": "iihr_bulletin_biofertilizers_trichoderma",
        "title": "Protocol for Mass Multiplication and Delivery of Bio-Agents (Trichoderma & Pseudomonas)",
        "publisher": "ICAR - Indian Institute of Horticultural Research (IIHR Bengaluru)",
        "source_url": "https://iihr.res.in/bio-agents-protocol",
        "crop": "Horticultural Crops",
        "topic": "Biological Disease Suppression",
        "category": "Research & Extension",
        "language": "en",
        "district": "Bengaluru, Kolar, Mandya",
        "season": "Year-round",
        "content": (
            "Trichoderma harzianum (IIHR-Th-2) and Pseudomonas fluorescens (IIHR-Pf-4) are proven antagonistic bio-agents against soil-borne pathogens (Fusarium, Pythium, Phytophthora). "
            "Carrier enrichment: Mix 1 kg bio-agent formulation into 100 kg farmyard manure (FYM) with 10 kg neem cake. "
            "Moisten to 30% moisture and cover with gunny bag for 10-15 days under shade for exponential spore multiplication. "
            "Apply enriched manure at 500 g per plant or 500 kg per acre around root zones during field preparation. Do not apply chemical fungicides within 7 days of bio-agent application."
        ),
    },
    {
        "id": "uas_bulletin_soil_water_conservation",
        "title": "Climate-Resilient In-Situ Soil Moisture Conservation Practices in Southern Dry Zone",
        "publisher": "UAS Bengaluru Dryland Agricultural Research Project",
        "source_url": "https://uasbangalore.edu.in/dryland-bulletin",
        "crop": "Dryland Cereals & Pulses",
        "topic": "Moisture Conservation & Mulching",
        "category": "Research & Extension",
        "language": "en",
        "district": "Tumakuru, Chitradurga, Chikkaballapura",
        "season": "Kharif",
        "content": (
            "In rainfed agricultural ecosystems receiving 500-750 mm rainfall, conservation furrowing between every 3-6 rows of crops "
            "increases in-situ soil moisture retention by 22-28% and grain yields by 18-24%. "
            "Coir pith and organic straw mulching at 5 tonnes/ha suppresses weed germination by 75% and moderates rhizosphere soil temperatures by 3-5 C during prolonged dry spells."
        ),
    },
    {
        "id": "icar_iihr_tomato_hindi",
        "title": "टमाटर में अगेती व पछेती झुलसा रोग की वैज्ञानिक रोकथाम",
        "publisher": "भा.कृ.अनु.प. - भारतीय बागवानी अनुसंधान संस्थान (ICAR - IIHR)",
        "source_url": "https://iihr.res.in/tomato-hindi",
        "crop": "Tomato",
        "topic": "Disease Management",
        "category": "Disease Management",
        "language": "hi",
        "district": "समस्त बागवानी क्षेत्र",
        "season": "Kharif & Rabi",
        "content": (
            "टमाटर में अगेती झुलसा (अल्टरनेरिया) के लक्षण पुरानी पत्तियों पर गोलाकार कत्थई छल्लों के रूप में दिखाई देते हैं। "
            "रोकथाम के लिए मैंकोजेब 75 WP @ 2 ग्राम प्रति लीटर पानी या एज़ोक्सीस्ट्रोबिन 23 SC @ 1 मिली प्रति लीटर की दर से छिड़काव करें। "
            "पछेती झुलसा के लिए साइमोक्सानिल + मैंकोजेब 2.5 ग्राम प्रति लीटर पानी का छिड़काव करें। "
            "टमाटर तोड़ने से पूर्व कम से कम 7 दिनों का प्रतीक्षा काल (Pre-Harvest Interval - PHI) अवश्य रखें।"
        ),
    },
    {
        "id": "icar_potato_late_blight",
        "title": "Advisory on Late Blight Management in Potato",
        "publisher": "ICAR - Central Potato Research Institute (CPRI Shimla)",
        "source_url": "https://cpri.icar.gov.in/late-blight-advisory",
        "crop": "Potato",
        "topic": "Disease Management",
        "category": "Disease Management",
        "language": "en",
        "district": "Hassan, Chikkaballapura, Kolar, Belagavi",
        "season": "Kharif & Rabi",
        "content": (
            "Late blight (Phytophthora infestans) in Potato is favored by relative humidity >90% and temperatures between 10-21 C. "
            "Symptoms: Water-soaked irregular pale lesions that turn brown/black with white downy fungal growth on lower leaf surfaces. "
            "Prophylactic: Plant certified disease-free seed tubers and apply preventive spray of Mancozeb @ 2.5 kg/ha before symptom emergence. "
            "Curative: Spray Cymoxanil 8% + Mancozeb 64% WP @ 3 g/L or Dimethomorph 50% WP @ 1 g/L. Maintain 7-10 day PHI and dehaulm 10-12 days before harvest."
        ),
    },
    {
        "id": "icar_dogr_onion_storage",
        "title": "Rabi Onion Curing, Neck Rot Prevention, and Scientific Storage",
        "publisher": "ICAR - Directorate of Onion and Garlic Research (DOGR Pune)",
        "source_url": "https://dogr.icar.gov.in/onion-storage",
        "crop": "Onion",
        "topic": "Post-Harvest Storage",
        "category": "Crop Knowledge",
        "language": "en",
        "district": "Vijayapura, Gadag, Dharwad, Chitradurga",
        "season": "Rabi",
        "content": (
            "Harvest Rabi Onion 1 week after 50% top-fall. Field-cure bulbs in windrows for 3-5 days followed by shade curing for 10-14 days leaving a 2-2.5 cm neck. "
            "Recommended storage condition in ventilated structures: 25-30 C with 65-70% relative humidity to minimize black mould, sprouting, and storage neck rot."
        ),
    },
]


class BgeM3AgriculturalKB:
    """
    ChromaDB Persistent Knowledge Base for Collection: agrisense_bge_m3_v3.
    Uses 1024-dimensional BgeM3EmbeddingFunction.
    """

    def __init__(
        self,
        persist_dir: Optional[Path] = None,
        embedding_fn: Optional[BgeM3EmbeddingFunction] = None,
    ):
        default_dir = Path(__file__).resolve().parents[2] / "chroma_db"
        self.persist_dir = Path(persist_dir) if persist_dir else default_dir
        self.persist_dir.mkdir(parents=True, exist_ok=True)

        self.client = chromadb.PersistentClient(path=str(self.persist_dir))
        self.embedding_fn = embedding_fn or BgeM3EmbeddingFunction()
        self.collection_name = (
            COLLECTION_NAME
            if self.embedding_fn.active_backend == "sentence-transformers"
            else FALLBACK_COLLECTION_NAME
        )

        self.collection = self.client.get_or_create_collection(
            name=self.collection_name,
            embedding_function=self.embedding_fn,
            metadata={
                "description": "AgriSense Offline Multilingual BGE-M3 Agricultural Knowledge Base",
                "embedding_model": self.embedding_fn.model_name
                if self.embedding_fn.active_backend == "sentence-transformers"
                else "deterministic_multilingual_fallback",
                "embedding_backend": self.embedding_fn.active_backend,
                "dimension": 1024,
                "version": "3.0"
                if self.embedding_fn.active_backend == "sentence-transformers"
                else "fallback-1.0",
                "hnsw:space": "cosine",
            },
        )

        self._migrate_legacy_collections()
        self._backfill_verified_public_metadata()
        self.seed_knowledge()

    def _migrate_legacy_collections(self) -> int:
        migrated_ids = set(self.collection.get(include=[])["ids"])
        migrated_count = 0
        batch_size = 1
        for collection_name in LEGACY_COLLECTION_NAMES:
            if collection_name == self.collection_name:
                continue
            try:
                legacy = self.client.get_collection(name=collection_name)
            except chromadb.errors.NotFoundError:
                continue

            for offset in range(0, legacy.count(), batch_size):
                batch = legacy.get(
                    limit=batch_size,
                    offset=offset,
                    include=["documents", "metadatas"],
                )
                ids = batch["ids"]
                documents = batch["documents"]
                metadatas = batch["metadatas"] or [{} for _ in ids]
                if documents is None or any(document is None for document in documents):
                    raise ValueError(
                        f"Legacy RAG collection {collection_name!r} contains a document without text at offset {offset}."
                    )
                if len(documents) != len(ids) or len(metadatas) != len(ids):
                    raise ValueError(
                        f"Legacy RAG collection {collection_name!r} returned inconsistent data at offset {offset}."
                    )

                rows = [
                    (doc_id, document, metadata or {})
                    for doc_id, document, metadata in zip(ids, documents, metadatas)
                    if doc_id not in migrated_ids
                ]
                if not rows:
                    continue

                self.collection.upsert(
                    ids=[row[0] for row in rows],
                    documents=[row[1] for row in rows],
                    metadatas=[row[2] for row in rows],
                )
                migrated_ids.update(row[0] for row in rows)
                migrated_count += len(rows)

        if migrated_count:
            logger.info(
                "Re-embedded %s documents from preserved collection '%s' into '%s'.",
                migrated_count,
                ", ".join(LEGACY_COLLECTION_NAMES),
                self.collection_name,
            )
        return migrated_count

    def _backfill_verified_public_metadata(self) -> int:
        """Mark only byte-for-byte verified built-in advisories as public.

        Legacy vectors without access metadata stay excluded.  This additive
        backfill does not delete or re-embed any vector and deliberately avoids
        inferring that an arbitrary legacy row is public.
        """
        updated = 0
        for document in AUTHENTIC_AGRONOMIC_DOCUMENTS:
            try:
                rows = self.collection.get(
                    ids=[document["id"]], include=["documents", "metadatas"]
                )
                if not rows.get("ids"):
                    continue
                existing_text = (rows.get("documents") or [None])[0]
                if existing_text != document["content"]:
                    continue
                metadata = dict((rows.get("metadatas") or [{}])[0] or {})
                scope = str(metadata.get("access_scope") or "").strip().lower()
                if scope:
                    continue
                metadata.update({
                    "access_scope": "global",
                    "owner_id": "",
                    "source_type": "verified_public_agronomic",
                    "schema_version": "2",
                })
                self.collection.update(ids=[document["id"]], metadatas=[metadata])
                updated += 1
            except Exception:
                logger.exception(
                    "Could not safely backfill public metadata for curated vector %s",
                    document.get("id", "unknown"),
                )
        if updated:
            logger.info("Safely labeled %s verified curated vectors as public", updated)
        return updated

    def seed_knowledge(self) -> int:
        """Adds curated documents missing from the active embedding collection."""
        existing_ids = set(self.collection.get(include=[])["ids"])
        missing_docs = [
            doc for doc in AUTHENTIC_AGRONOMIC_DOCUMENTS if doc["id"] not in existing_ids
        ]
        if not missing_docs:
            return 0

        ids = [doc["id"] for doc in missing_docs]
        documents = [doc["content"] for doc in missing_docs]
        metadatas = [{
                "title": doc["title"],
                "publisher": doc["publisher"],
                "source_url": doc["source_url"],
                "crop": doc["crop"],
                "topic": doc["topic"],
                "category": doc["category"],
                "language": doc["language"],
                "district": doc.get("district", ""),
                "season": doc.get("season", ""),
                "access_scope": "global",
                "owner_id": "",
                "source_type": "verified_public_agronomic",
                "schema_version": "2",
            }
            for doc in missing_docs]

        batch_size = self.embedding_fn.batch_size
        for i in range(0, len(ids), batch_size):
            end_idx = i + batch_size
            self.collection.upsert(
                ids=ids[i:end_idx],
                documents=documents[i:end_idx],
                metadatas=metadatas[i:end_idx],
            )

        logger.info(
            "Seeded %s authentic agronomic documents into collection '%s'.",
            len(ids),
            self.collection_name,
        )
        return len(ids)

    def query_knowledge(
        self,
        query_text: str,
        n_results: int = 3,
        crop_filter: Optional[str] = None,
        category_filter: Optional[str] = None,
        language_filter: Optional[str] = None,
        caller_id: Optional[str] = None,
        caller_role: Optional[str] = None,
    ) -> List[Dict[str, Any]]:
        """Cross-lingual semantic retrieval with strict metadata and access-control filtering.

        Never drops a ``where`` or caller isolation filter on error.
        """
        total_docs = self.collection.count()
        if total_docs == 0:
            return []

        where_conditions: List[Dict[str, Any]] = []
        if crop_filter:
            where_conditions.append({"crop": crop_filter})
        if category_filter:
            where_conditions.append({"category": category_filter})
        if language_filter:
            where_conditions.append({"language": language_filter})

        is_admin = (caller_role or "").strip().lower() == "admin"

        def combine(conditions: List[Dict[str, Any]]) -> Dict[str, Any]:
            if len(conditions) == 1:
                return conditions[0]
            return {"$and": conditions}

        # Chroma must filter before returning documents.  In particular, never
        # retrieve the whole collection and rely on post-filtering to protect
        # private content.  Unknown/missing access metadata is never public.
        public_filter = combine([*where_conditions, {"access_scope": "global"}])
        access_queries = [public_filter]
        if caller_id and not is_admin:
            private_conditions = [
                *where_conditions,
                {"access_scope": "farmer_private"},
                {"owner_id": str(caller_id)},
            ]
            private_documents_enabled = (
                os.getenv("PRIVATE_DOCUMENT_RAG_ENABLED", "false").strip().lower() == "true"
                and os.getenv("AGRISENSE_A10_04_TENANT_ISOLATION_VERIFIED", "false").strip().lower() == "true"
            )
            if not private_documents_enabled:
                private_conditions.append({"source_type": {"$ne": "farmer_document"}})
            access_queries.append(combine(private_conditions))

        is_neural = bool(getattr(self.embedding_fn, "is_neural_model", False))
        # In offline deterministic mode over small curated KBs, widen candidate fetch
        # within the exact access-controlled filter so cross-lingual reranking sees
        # relevant documents without modifying stored ChromaDB vectors.
        if not is_neural and total_docs <= 250:
            fetch_k = min(total_docs, max(n_results * 10, 35))
        else:
            fetch_k = min(max(n_results, 1), total_docs)
        try:
            query_results = [
                self.collection.query(
                    query_texts=[query_text],
                    n_results=fetch_k,
                    where=access_filter,
                )
                for access_filter in access_queries
            ]
        except Exception as e:
            logger.error("ChromaDB filtered query failed without relaxing filters: %s", e)
            return []

        matched_docs: List[Dict[str, Any]] = []
        space = (self.collection.metadata or {}).get("hnsw:space", "l2")
        candidate_rows: Dict[str, tuple[Any, Any, str, Any]] = {}
        for results in query_results:
            if not results["documents"] or not results["documents"][0]:
                continue
            distances = results.get("distances", [[0.0] * len(results["ids"][0])])[0]
            for doc, meta, doc_id, dist in zip(
                results["documents"][0],
                results["metadatas"][0],
                results["ids"][0],
                distances,
            ):
                candidate_rows.setdefault(doc_id, (doc, meta, doc_id, dist))

        for doc, meta, doc_id, dist in candidate_rows.values():
            meta = meta or {}
            scope = str(meta.get("access_scope") or "").strip().lower()
            owner = str(meta.get("owner_id") or "")
            if scope == "global":
                pass
            elif scope == "farmer_private":
                if is_admin or not caller_id or not owner or owner != str(caller_id):
                    continue
            else:
                # Includes legacy rows with missing/incomplete ownership metadata.
                continue

            d_val = float(dist) if dist is not None else 0.0
            sim = 1.0 - d_val if space == "cosine" else 1.0 - (d_val / 2.0)
            matched_docs.append({
                "id": doc_id,
                "title": meta.get("title", ""),
                "publisher": meta.get("publisher", ""),
                "source_url": meta.get("source_url", ""),
                "crop": meta.get("crop", ""),
                "topic": meta.get("topic", ""),
                "category": meta.get("category", ""),
                "language": meta.get("language", "en"),
                "district": meta.get("district", ""),
                "season": meta.get("season", ""),
                "access_scope": scope,
                "owner_id": owner or None,
                "farmer_id": meta.get("farmer_id"),
                "document_id": meta.get("document_id"),
                "chunk_id": meta.get("chunk_id"),
                "source_type": meta.get("source_type"),
                "page_number": meta.get("page_number"),
                "section_heading": meta.get("section_heading"),
                "extraction_version": meta.get("extraction_version"),
                "ingested_at": meta.get("ingested_at"),
                "updated_at": meta.get("updated_at"),
                "content": doc,
                "distance": d_val,
                "relevance_score": round(max(0.0, min(1.0, sim)), 4),
            })

        def _tokenize(text: str) -> set[str]:
            buf: List[str] = []
            for ch in text.lower():
                cat = unicodedata.category(ch)
                if ch == "_" or (cat and cat[0] in ("L", "M", "N")):
                    buf.append(ch)
                else:
                    buf.append(" ")
            return set("".join(buf).split())

        concept_aliases = {
            "tomato": ("tomato", "ಟೊಮೆಟೊ", "ಟೊಮೇಟೊ", "ಟೊಮ್ಯಾಟೊ", "टमाटर"),
            "paddy": ("paddy", "rice", "ಭತ್ತ", "ಭತ್ತದ", "धान"),
            "arecanut": ("arecanut", "areca", "ಅಡಿಕೆ", "ಅಡಿಕೆತೋಟ"),
            "ragi": ("ragi", "millet", "ರಾಗಿ", "ಸಿರಿಧಾನ್ಯ"),
            "coconut": ("coconut", "ತೆಂಗು", "ತೆಂಗಿನಕಾಯಿ"),
            "potato": ("potato", "ಆಲೂಗಡ್ಡೆ", "आलू"),
            "onion": ("onion", "ಈರುಳ್ಳಿ", "प्याज"),
            "sugarcane": ("sugarcane", "ಕಬ್ಬು", "गन्ना"),
            "cotton": ("cotton", "ಹತ್ತಿ", "कपास"),
            "maize": ("maize", "corn", "ಮೆಕ್ಕೆಜೋಳ", "ಮಕ್ಕೆಜೋಳ"),
            "pepper": ("pepper", "ಕಾಳುಮೆಣಸು"),
            "disease": ("disease", "blight", "wilt", "koleroga", "blast", "ರೋಗ", "ಎಲೆ", "ಕೊಳೆರೋಗ", "ಅಂಗಮಾರಿ", "ಬೆಂಕಿ", "ಸೊರಗು", "झुलसा"),
            "pest": ("pest", "borer", "hopper", "ಕೀಟ", "ಹುಳು", "ಜಿಗಿಹುಳು", "ಕಾಂಡಕೊರಕ"),
            "fertilizer": ("fertilizer", "nutrient", "npk", "urea", "ಗೊಬ್ಬರ", "ರಸಗೊಬ್ಬರ", "ಪೋಷಕಾಂಶ"),
            "irrigation": ("irrigation", "water", "drip", "awd", "ನೀರಾವರಿ", "ನೀರು", "ಹನಿ"),
            "scheme": ("scheme", "subsidy", "dbt", "pmfby", "raitha", "ಯೋಜನೆ", "ಸಹಾಯಧನ", "ಪ್ರೋತ್ಸಾಹಧನ", "ರೈತ"),
        }

        def _extract_concepts(text: str) -> set[str]:
            lowered = text.lower()
            found: set[str] = set()
            for concept, aliases in concept_aliases.items():
                if any(alias in lowered for alias in aliases):
                    found.add(concept)
            return found

        crop_concepts_set = {"tomato", "potato", "onion", "paddy", "arecanut", "ragi", "coconut", "sugarcane", "cotton", "maize", "pepper"}
        query_words = _tokenize(query_text)
        query_concepts = _extract_concepts(query_text)
        query_lang = detect_language(query_text)
        if (query_words or query_concepts) and matched_docs:
            def _rank_key(item: Dict[str, Any]) -> float:
                crop_text = str(item.get("crop", "")).lower()
                doc_meta_text = f"{crop_text} {item.get('category', '')} {item.get('topic', '')} {item.get('title', '')}".lower()
                crop_tokens = [
                    w for w in _tokenize(crop_text)
                    if len(w) >= 3 and w not in {"all", "crops", "general"}
                ]
                crop_match = bool(crop_tokens) and all(tok in query_words for tok in crop_tokens)
                doc_crop_concepts = _extract_concepts(crop_text)
                doc_all_concepts = _extract_concepts(doc_meta_text)
                concept_crop_overlap = bool(query_concepts & doc_crop_concepts)
                concept_topic_overlap = bool((query_concepts & doc_all_concepts) - doc_crop_concepts)
                if not is_neural and (query_lang != str(item.get("language", "en")).lower()) and concept_crop_overlap:
                    item["cross_lingual_aligned"] = True
                bonus = 0.0
                if crop_match or concept_crop_overlap:
                    bonus += 0.24
                if concept_topic_overlap:
                    bonus += 0.30
                if (query_concepts & crop_concepts_set) and doc_crop_concepts and not (query_concepts & doc_crop_concepts):
                    bonus -= 0.08
                vector_score = float(item.get("relevance_score", 0.0))
                item["vector_relevance_score"] = round(vector_score, 4)
                item["relevance_score"] = round(max(0.0, min(1.0, vector_score + bonus)), 4)
                return float(item["relevance_score"])

            matched_docs.sort(key=_rank_key, reverse=True)

        return matched_docs[:n_results]

    def find_by_content_hash(
        self, content_sha256: str, access_scope: str = "global", owner_id: str = ""
    ) -> List[str]:
        """Returns matching document IDs for duplicate content prevention within the same scope/owner."""
        try:
            where_clauses: List[Dict[str, Any]] = [
                {"content_sha256": content_sha256},
                {"access_scope": access_scope},
            ]
            if access_scope == "farmer_private" and owner_id:
                where_clauses.append({"owner_id": owner_id})
            found = self.collection.get(where={"$and": where_clauses}, include=[])
            return list(found.get("ids") or [])
        except Exception:
            return []

    def add_custom_document(
        self,
        doc_id: str,
        content: str,
        metadata: Dict[str, Any],
    ) -> bool:
        """Adds or updates a single verified agronomic document chunk preserving timestamps & access scope."""
        try:
            now_iso = datetime.now(timezone.utc).isoformat()
            scope = str(metadata.get("access_scope") or "unverified").strip().lower()
            owner_id = str(metadata.get("owner_id") or "").strip()
            if scope not in {"global", "farmer_private"}:
                scope = "unverified"
            if scope == "farmer_private" and (
                not owner_id or not str(metadata.get("document_id") or "").strip()
            ):
                logger.error("Refusing private vector %s without owner/document metadata", doc_id)
                return False
            clean_meta = {
                **metadata,
                "access_scope": scope,
                "owner_id": owner_id,
                "schema_version": str(metadata.get("schema_version") or "2"),
                "ingested_at": str(metadata.get("ingested_at") or now_iso),
                "updated_at": now_iso,
            }
            self.collection.upsert(
                ids=[doc_id],
                documents=[content],
                metadatas=[clean_meta],
            )
            return True
        except Exception as e:
            logger.error(f"Failed to add document {doc_id}: {e}")
            return False

    def delete_document(
        self,
        doc_id: str,
        caller_id: Optional[str] = None,
        is_admin: bool = False,
    ) -> Dict[str, Any]:
        """Deletes a document (or all chunks sharing doc_id prefix) with ownership verification."""
        if not is_admin and not caller_id:
            return {"success": False, "deleted": 0, "error": "Caller identity is required."}

        all_rows = self.collection.get(include=["metadatas"])
        ids = all_rows.get("ids") or []
        metas = all_rows.get("metadatas") or [{} for _ in ids]

        target_ids: List[str] = []
        for item_id, meta in zip(ids, metas):
            m = meta or {}
            if item_id == doc_id or m.get("document_id") == doc_id or item_id.startswith(f"{doc_id}_"):
                owner = str(m.get("owner_id") or "")
                scope = str(m.get("access_scope") or "unverified")
                if not is_admin:
                    if scope != "farmer_private" or owner != str(caller_id):
                        return {"success": False, "deleted": 0, "error": "Forbidden: cannot delete another owner or global document."}
                target_ids.append(item_id)

        if not target_ids:
            return {"success": False, "deleted": 0, "error": "Document not found."}

        self.collection.delete(ids=target_ids)
        return {"success": True, "deleted": len(target_ids), "deleted_ids": target_ids}

    def count(self) -> int:
        return self.collection.count()

    def get_stats(self) -> Dict[str, Any]:
        return {
            "collection_name": self.collection_name,
            "document_count": self.collection.count(),
            "dimension": 1024,
            "embedding_model": self.embedding_fn.model_name
            if self.embedding_fn.active_backend == "sentence-transformers"
            else "deterministic_multilingual_fallback",
            "embedding_backend": self.embedding_fn.active_backend,
            "is_neural_model": self.embedding_fn.is_neural_model,
            "provenance_label": self.embedding_fn.provenance_label,
            "categories": [
                "Crop Knowledge",
                "Fertilizer & Nutrient",
                "Disease Management",
                "Pest Control",
                "Irrigation Guidelines",
                "Soil Health & Management",
                "Government Schemes",
                "Research & Extension",
            ],
            "supported_languages": list(INDIAN_LANGUAGES.keys()),
        }

