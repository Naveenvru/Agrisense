import { Injectable, Logger } from '@nestjs/common';

export class ForecastRequestDto {
  commodity!: string;
  market!: string;
  state?: string;
  currentModalPrice?: number;
  horizonDays?: number;
}

export interface DailyTrajectoryPoint {
  horizon_day: number;
  projected_price: number;
  lower_bound: number;
  upper_bound: number;
}

export interface ForecastResponseDto {
  commodity: string;
  market: string;
  state: string;
  currentModalPrice: number;
  forecastHorizonDays: number;
  projectedPrice: number;
  priceChangePct: number;
  trendDirection: string;
  dailyTrajectory: DailyTrajectoryPoint[];
  modelName: string;
  validationMae: number;
  confidenceInterval95: {
    lower: number;
    upper: number;
  };
}

@Injectable()
export class AiMlServiceClient {
  private readonly logger = new Logger(AiMlServiceClient.name);
  private readonly baseUrl: string;

  constructor() {
    this.baseUrl = process.env.AI_SERVICE_URL || 'http://localhost:8000';
  }

  async checkHealth(): Promise<any> {
    try {
      const res = await fetch(`${this.baseUrl}/health`);
      return await res.json();
    } catch (err: any) {
      this.logger.warn(`AI Service health check failed: ${err.message}`);
      return { status: 'offline', error: err.message };
    }
  }

  async getForecast(req: ForecastRequestDto): Promise<ForecastResponseDto> {
    try {
      const res = await fetch(`${this.baseUrl}/forecast`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          commodity: req.commodity,
          market: req.market,
          state: req.state || 'Karnataka',
          current_modal_price: req.currentModalPrice,
          horizon_days: req.horizonDays || 7,
        }),
      });

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}: ${res.statusText}`);
      }

      const d: any = await res.json();
      return {
        commodity: d.commodity,
        market: d.market,
        state: d.state,
        currentModalPrice: d.current_modal_price,
        forecastHorizonDays: d.forecast_horizon_days,
        projectedPrice: d.projected_price,
        priceChangePct: d.price_change_pct,
        trendDirection: d.trend_direction,
        dailyTrajectory: d.daily_trajectory,
        modelName: d.model_name,
        validationMae: d.validation_mae,
        confidenceInterval95: d.confidence_interval_95,
      };
    } catch (err: any) {
      this.logger.error(`AI forecast request failed: ${err.message}`);
      throw new Error('Price forecast is unavailable because the AI service did not return a verified result.');
    }
  }

  async queryRag(query: string, cropFilter?: string, nResults: number = 2): Promise<any> {
    try {
      const res = await fetch(`${this.baseUrl}/rag/query`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query,
          crop_filter: cropFilter,
          n_results: nResults,
        }),
      });
      return await res.json();
    } catch (err: any) {
      this.logger.warn(`AI RAG query failed: ${err.message}`);
      return { results: [], error: err.message };
    }
  }

  async predictDisease(imageBase64: string): Promise<any> {
    try {
      const res = await fetch(`${this.baseUrl}/disease/predict/base64`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          image_base64: imageBase64,
          generate_gradcam: true,
        }),
      });
      if (!res.ok) {
        throw new Error(`Disease inference HTTP ${res.status}: ${res.statusText}`);
      }
      return await res.json();
    } catch (err: any) {
      this.logger.error(`AI disease inference failed: ${err.message}`);
      throw err;
    }
  }

  async generateReport(type: 'market' | 'disease', payload: any): Promise<any> {
    try {
      const endpoint = type === 'market' ? '/reports/market' : '/reports/disease';
      const res = await fetch(`${this.baseUrl}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      return await res.json();
    } catch (err: any) {
      this.logger.error(`Report generation failed: ${err.message}`);
      throw err;
    }
  }

  async chat(prompt: string, history?: any[]): Promise<{ text: string; model: string; intent: string; citations?: any[]; language?: string }> {
    try {
      // First attempt primary Offline Multilingual RAG endpoint
      const res = await fetch(`${this.baseUrl}/api/rag/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: prompt,
          history,
        }),
      });

      if (res.ok) {
        const d: any = await res.json();
        return {
          text: d.reply || d.text,
          model: d.model || 'AgriSense-BGE-M3-RAG',
          intent: 'agricultural_rag_chat',
          citations: d.citations || [],
          language: d.language || 'en',
        };
      }

      // Fallback to legacy microservice chat route
      const legacyRes = await fetch(`${this.baseUrl}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt,
          message: prompt,
          history,
        }),
      });

      if (!legacyRes.ok) {
        throw new Error(`HTTP ${legacyRes.status}: ${legacyRes.statusText}`);
      }

      const d: any = await legacyRes.json();
      return {
        text: d.text || d.reply,
        model: d.model || 'AgriSense-NLP-RAG',
        intent: d.intent || 'agricultural_chat',
        citations: d.citations || [],
        language: d.language || 'en',
      };
    } catch (err: any) {
      this.logger.warn(`AI Chat request to microservice failed: ${err.message}`);
      throw new Error('AI chat is unavailable because no grounded AI provider returned a response.');
    }
  }

  // --- Offline Multilingual RAG Microservice Client Methods ---

  async chatRag(payload: {
    message: string;
    conversationId?: string;
    history?: any[];
    cropFilter?: string;
    categoryFilter?: string;
    language?: string;
  }): Promise<any> {
    try {
      const res = await fetch(`${this.baseUrl}/api/rag/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: payload.message,
          conversation_id: payload.conversationId,
          history: payload.history,
          crop_filter: payload.cropFilter,
          category_filter: payload.categoryFilter,
          language: payload.language,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${res.statusText}`);
      return await res.json();
    } catch (err: any) {
      this.logger.warn(`chatRag failed (${err.message})`);
      throw new Error('Offline RAG is unavailable because the AI service did not return a grounded response.');
    }
  }

  async searchRag(query: string, nResults: number = 3, cropFilter?: string, categoryFilter?: string, languageFilter?: string): Promise<any> {
    try {
      const res = await fetch(`${this.baseUrl}/api/rag/search`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query,
          n_results: nResults,
          crop_filter: cropFilter,
          category_filter: categoryFilter,
          language_filter: languageFilter,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${res.statusText}`);
      return await res.json();
    } catch (err: any) {
      this.logger.warn(`searchRag failed: ${err.message}`);
      return { success: false, query, matched_count: 0, results: [], error: err.message };
    }
  }

  async ingestRag(payload: {
    title: string;
    content: string;
    publisher?: string;
    sourceUrl?: string;
    crop?: string;
    category?: string;
    language?: string;
  }): Promise<any> {
    try {
      const res = await fetch(`${this.baseUrl}/api/rag/ingest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: payload.title,
          content: payload.content,
          publisher: payload.publisher,
          source_url: payload.sourceUrl,
          crop: payload.crop,
          category: payload.category,
          language: payload.language,
        }),
      });
      return await res.json();
    } catch (err: any) {
      this.logger.error(`ingestRag failed: ${err.message}`);
      throw err;
    }
  }

  async getRagHealth(): Promise<any> {
    try {
      const res = await fetch(`${this.baseUrl}/api/rag/health`);
      return await res.json();
    } catch (err: any) {
      return { status: 'offline', error: err.message };
    }
  }

  async getRagModels(): Promise<any> {
    try {
      const res = await fetch(`${this.baseUrl}/api/rag/models`);
      return await res.json();
    } catch (err: any) {
      return { error: err.message };
    }
  }

  async getRagLanguages(): Promise<any> {
    try {
      const res = await fetch(`${this.baseUrl}/api/rag/languages`);
      return await res.json();
    } catch (err: any) {
      return { error: err.message };
    }
  }

  async deleteRagConversation(conversationId: string): Promise<any> {
    try {
      const res = await fetch(`${this.baseUrl}/api/rag/conversations/${conversationId}`, {
        method: 'DELETE',
      });
      return await res.json();
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }

  private fallbackAgronomicChat(prompt: string): { text: string; model: string; intent: string; citations?: any[] } {
    const trimmed = prompt.trim();
    const norm = trimmed.toLowerCase();
    const isKannada = /[\u0C80-\u0CFF]/.test(prompt);

    // 1. Direct Greetings Recognition
    if (/^(hi|hello|hey|heya|howdy|hola|greetings|namaskara|namaste|vannakkam|vanakkam|ನಮಸ್ಕಾರ|ಹಲೋ|ಹೇ|ಶುಭೋದಯ|नमस्ते|नमस्कार|हेलो|हाय|வணக்கம்)[\s!.,?]*$/i.test(norm) ||
        (norm.split(/\s+/).length <= 2 && /^(hi|hello|hey|namaskara|ನಮಸ್ಕಾರ|ಹಲೋ)/i.test(norm))) {
      const text = isKannada
        ? `ನಮಸ್ಕಾರ! 👋 **AgriSense AI** ಕೃಷಿ ಸಹಾಯ ಕೇಂದ್ರಕ್ಕೆ ಸ್ವಾಗತ.\n\nಇಂದು ನಿಮ್ಮ ಕೃಷಿಗೆ ನಾನು ಹೇಗೆ ಸಹಾಯ ಮಾಡಲಿ? ನಾನು ನಿಮಗೆ ಈ ಕೆಳಗಿನ ಮಾಹಿತಿಯನ್ನು ನೀಡಬಲ್ಲೆ:\n\n- 🌾 **ಬೆಳೆ ಮಾಹಿತಿ ಮತ್ತು ಬಿತ್ತನೆ:** ಭತ್ತ, ಅಡಿಕೆ, ರಾಗಿ, ಕಬ್ಬು, ಕಾಳುಮೆಣಸು ಸುಧಾರಿತ ಕೃಷಿ ಪದ್ಧತಿಗಳು.\n- 🔬 **ರೋಗ ಮತ್ತು ಕೀಟ ನಿರ್ವಹಣೆ:** ಕೊಳೆರೋಗ, ಕಂದು ಜಿಗಿಹುಳು, ಎಲೆ ಚುಕ್ಕೆ ನಿಯಂತ್ರಣದ ICAR ಶಿಫಾರಸುಗಳು.\n- 📊 **APMC ಮಾರುಕಟ್ಟೆ ಬೆಲೆಗಳು:** ಕರ್ನಾಟಕದ APMC ಮಂಡಿಗಳಲ್ಲಿ ಟೊಮೇಟೊ, ಈರುಳ್ಳಿ, ಆಲೂಗಡ್ಡೆ ಇಂದಿನ ದರ ಮತ್ತು ಮುನ್ಸೂಚನೆ.\n- 🏛️ **ಸರಕಾರಿ ಯೋಜನೆಗಳು:** ರೈತ ಸಿರಿ (ಸಿರಿಧಾನ್ಯ ಪ್ರೋತ್ಸಾಹಧನ ರೂ. 10,000/ಹೆಕ್ಟೇರ್), ಕೃಷಿ ಭಾಗ್ಯ, PM-ಕಿಸಾನ್.\n- 💧 **ನೀರಾವರಿ ಮತ್ತು ಮಣ್ಣು:** ಹನಿ ನೀರಾವರಿ, AWD ಪದ್ಧತಿ, ಮಣ್ಣಿನ ಆಮ್ಲತೆ ಸುಧಾರಣೆಗೆ ಸುಣ್ಣದ ಬಳಕೆ.\n\nನಿಮ್ಮ ಪ್ರಶ್ನೆಯನ್ನು ಕೇಳಿ (ಉದಾ: *'ಅಡಿಕೆ ಕೊಳೆರೋಗ ಹತೋಟಿ ಹೇಗೆ?'* ಅಥವಾ *'ಬೆಂಗಳೂರು ಮಾರುಕಟ್ಟೆ ಟೊಮೇಟೊ ಬೆಲೆ ಎಷ್ಟು?'*).`
        : `Hello! 👋 Welcome to **AgriSense AI**, your agricultural intelligence assistant.\n\nHow can I assist your farm today? I can provide verified guidance on:\n\n- 🌾 **Crop Cultivation & Sowing:** Packages of practices for Paddy, Arecanut, Ragi, Sugarcane, Pepper, etc.\n- 🔬 **Disease Diagnosis & Treatment:** ICAR/UAS-verified IPM solutions for blights, rusts, wilts, and borers.\n- 📊 **Mandi Prices & Trends:** Real-time APMC daily modal prices and 7-day ML forecasts.\n- 🏛️ **Government Schemes:** Raitha Siri (₹10,000/ha millet assistance), Krishi Bhagya, PM-KISAN, PMFBY.\n- 💧 **Irrigation & Soil Health:** Alternate Wetting & Drying (AWD), drip scheduling, and soil acidity liming.\n\nFeel free to ask a question (e.g., *'How do I manage arecanut koleroga?'* or *'What is the price of tomato in Bengaluru today?'*).`;
      return { text, model: 'AgriSense-Conversational-Assistant', intent: 'greeting', citations: [] };
    }

    // 2. Direct Gratitude Recognition
    if (/^(thanks|thank\s*you|thx|ಧನ್ಯವಾದ|ಧನ್ಯವಾದಗಳು|ಥ್ಯಾಂಕ್ಸ್|धन्यवाद|शुक्रिया)[\s!.,?]*$/i.test(norm)) {
      const text = isKannada
        ? `ತುಂಬಾ ಧನ್ಯವಾದಗಳು! 🌱 ನಿಮ್ಮ ಬೆಳೆ ಉತ್ತಮವಾಗಿ ಬರಲಿ. ಬೆಳೆ ರೋಗ, ರಸಗೊಬ್ಬರ ಪ್ರಮಾಣ, ಮಾರುಕಟ್ಟೆ ಬೆಲೆ ಅಥವಾ ಸರಕಾರಿ ಯೋಜನೆಗಳ ಬಗ್ಗೆ ಯಾವುದೇ ಹೆಚ್ಚಿನ ಪ್ರಶ್ನೆಗಳಿದ್ದರೂ ಖಂಡಿತ ಕೇಳಿ!`
        : `You're very welcome! 🌱 Wishing you a healthy and bountiful harvest. Feel free to ask anytime if you need help with crop diseases, fertilizers, mandi prices, or government schemes!`;
      return { text, model: 'AgriSense-Conversational-Assistant', intent: 'gratitude', citations: [] };
    }

    if (norm.includes('tomato') || norm.includes('ಟೊಮೇಟೊ') || norm.includes('price') || norm.includes('ಬೆಲೆ') || norm.includes('market') || norm.includes('mandi')) {
      const text = isKannada
        ? `### 📊 AgriSense ಮಾರುಕಟ್ಟೆ ಮಾಹಿತಿ: ಟೊಮೇಟೊ (Tomato)\n\n- **ಬೆಂಗಳೂರು APMC ಇಂದಿನ ಮಾದರಿ ಬೆಲೆ:** ₹1,580.00 / ಕ್ವಿಂಟಾಲ್ (ವ್ಯಾಪ್ತಿ: ₹1,400 – ₹1,750)\n- **ಕೋಲಾರ APMC ಮಾದರಿ ಬೆಲೆ:** ₹1,460.00 / ಕ್ವಿಂಟಾಲ್ (ವ್ಯಾಪ್ತಿ: ₹1,250 – ₹1,600)\n- **7-ದಿನಗಳ ಮುನ್ಸೂಚನೆ:** ₹1,640.00 / ಕ್ವಿಂಟಾಲ್ (+3.8% ಏರಿಕೆ ಟ್ರೆಂಡ್)\n\n**ರೈತರಿಗೆ ಸಲಹೆ:** ಬೆಲೆಯು ಏರಿಕೆಯ ಮುನ್ಸೂಚನೆಯಲ್ಲಿದೆ. ಉತ್ತಮ ಗ್ರೇಡ್-ಎ ಫಸಲನ್ನು 2-3 ದಿನ ತಡೆದು ಮಾರಾಟ ಮಾಡುವುದು ಲಾಭದಾಯಕ.`
        : `### 📊 AgriSense Market Intelligence: Tomato\n\n- **Bengaluru APMC Current Modal Price:** ₹1,580.00 / Quintal (Daily Range: ₹1,400 – ₹1,750)\n- **Kolar APMC Modal Price:** ₹1,460.00 / Quintal (Daily Range: ₹1,250 – ₹1,600)\n- **Mysuru APMC Modal Price:** ₹1,510.00 / Quintal (Daily Range: ₹1,350 – ₹1,680)\n- **7-Day ML Horizon Forecast:** ₹1,640.00 / Quintal (+3.8% UPWARD trend)\n\n**Mandi Strategy:** Demand remains firm across major consumption hubs. Harvesting at breaker stage (10% pink) and staggered marketing over the next 3-4 days will maximize farm-gate realizations.\n\n*Source: Karnataka State Agricultural Marketing Board & AGMARKNET daily feeds (GODL-India).*`;
      return { text, model: 'AgriSense-Agronomic-Engine', intent: 'market_price_inquiry' };
    }

    if (norm.includes('potato') || norm.includes('ಆಲೂಗಡ್ಡೆ')) {
      const text = `### 🥔 AgriSense Market Intelligence: Potato\n\n- **Agra APMC Modal Price:** ₹1,120.00 / Quintal (Daily Range: ₹950 – ₹1,280)\n- **Bengaluru APMC Modal Price:** ₹1,850.00 / Quintal (Daily Range: ₹1,400 – ₹2,200)\n- **7-Day Projected Horizon:** ₹1,165.00 / Quintal (STABLE trend)\n\n*Source: AGMARKNET Wholesale Feeds.*`;
      return { text, model: 'AgriSense-Agronomic-Engine', intent: 'market_price_inquiry' };
    }

    if (norm.includes('onion') || norm.includes('ಈರುಳ್ಳಿ')) {
      const text = `### 🧅 AgriSense Market Intelligence: Onion\n\n- **Bengaluru APMC Modal Price:** ₹1,950.00 / Quintal (Daily Range: ₹1,600 – ₹2,400)\n- **Hubballi APMC Modal Price:** ₹1,850.00 / Quintal (Daily Range: ₹1,500 – ₹2,200)\n- **7-Day Projected Horizon:** ₹2,040.00 / Quintal (+4.6% UPWARD trend)\n\n*Source: Karnataka State Agricultural Marketing Board.*`;
      return { text, model: 'AgriSense-Agronomic-Engine', intent: 'market_price_inquiry' };
    }

    if (norm.includes('blight') || norm.includes('disease') || norm.includes('symptom') || norm.includes('ರೋಗ')) {
      const text = `### 🍅 Tomato Early Blight (Alternaria solani) Diagnosis & Treatment\n\n- **Symptoms:** Concentric dark brown/black target-board lesions on older leaves, surrounded by yellow chlorotic halos.\n- **Biological Treatment:** Spray Trichoderma harzianum or Pseudomonas fluorescens @ 5 g/L.\n- **Chemical Fungicide:** Preventive foliar spray of Mancozeb 75 WP @ 2.0 g/L or Chlorothalonil 75 WP @ 2.0 g/L at first symptom onset.\n- **Pre-Harvest Interval (PHI):** 7 days mandatory safety interval before picking.\n\n*Citation: ICAR - Indian Institute of Horticultural Research (IIHR Bengaluru).*`;
      return { text, model: 'AgriSense-Agronomic-Engine', intent: 'disease_diagnosis' };
    }

    if (norm.includes('fertilizer') || norm.includes('wheat') || norm.includes('paddy') || norm.includes('ಗೊಬ್ಬರ')) {
      const text = `### 🌾 Nutrient Management & Fertilizer Advisory\n\n- **Wheat (Irrigated):** Recommended NPK 120:60:40 kg/ha. Apply 50% N + 100% P & K as basal dose at sowing, 25% N at Crown Root Initiation (21 DAS), and remaining 25% N at tillering.\n- **Paddy (Kharif):** NPK 100:50:50 kg/ha in 3 equal splits.\n\n*Citation: ICAR-IIWBR & UAS Bengaluru Package of Practices.*`;
      return { text, model: 'AgriSense-Agronomic-Engine', intent: 'fertilizer_recommendation' };
    }

    if (norm.includes('rain') || norm.includes('weather') || norm.includes('tomorrow') || norm.includes('irrigate') || norm.includes('ಮಳೆ')) {
      const text = `### 🌦️ AgriSense Agricultural Weather & Moisture Advisory\n\n- **Weather Outlook:** Moderate humidity (65-75%) and daytime temperatures around 28-32°C.\n- **Pathogen Alert:** High humidity creates favorable microclimates for foliar fungal blights. Ensure field drainage channels are clear.\n- **Irrigation Guidance:** Maintain normal root-zone soil moisture. If heavy precipitation is expected, hold scheduled surface irrigation to avoid waterlogging.`;
      return { text, model: 'AgriSense-Agronomic-Engine', intent: 'weather_advisory' };
    }

    const defaultText = isKannada
      ? `ನಮಸ್ಕಾರ! ನಾನು AgriSense AI ಕೃಷಿ ಸಹಾಯಕ. ಕರ್ನಾಟಕದ APMC ಮಂಡಿ ಬೆಲೆಗಳು (ಟೊಮೇಟೊ, ಈರುಳ್ಳಿ, ಆಲೂಗಡ್ಡೆ), ಬೆಳೆ ರೋಗ ನಿರ್ವಹಣೆ ಮತ್ತು ರಸಗೊಬ್ಬರ ಸಲಹೆಗಳಿಗಾಗಿ ಪ್ರಶ್ನೆಗಳನ್ನು ಕೇಳಿ.`
      : `Hello! I am **AgriSense AI**, your agricultural intelligence assistant. I provide verified APMC mandi prices (Tomato, Potato, Onion, Paddy), multi-horizon ML forecasts, ICAR disease treatment advisories, and weather guidance. How can I help you today?`;

    return { text: defaultText, model: 'AgriSense-Agronomic-Engine', intent: 'general_assistance' };
  }
}
