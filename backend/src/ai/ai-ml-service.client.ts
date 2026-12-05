import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';

export class ForecastRequestDto {
  commodity!: string;
  market!: string;
  state?: string;
  priceUnit!: string;
  history!: Array<{
    date: string;
    modalPrice: number;
    source: string;
    isVerified: boolean;
    provenanceTier: 'official';
  }>;
  horizonDays?: number;
}

export interface ForecastResponseDto {
  commodity: string;
  market: string;
  state: string;
  priceUnit: string;
  currentModalPrice: number;
  forecastHorizonDays: number;
  forecastTargetDate: string;
  forecastTargetDefinition: 'exact_calendar_day';
  projectedPrice: number;
  priceChangePct: number;
  trendDirection: string;
  modelName: string;
  modelId: string;
  predictionSource: 'validated_lightgbm';
  validationMae: number;
  validationWape: number;
  validationR2: number;
  baselineModelFamily: string;
  baselineMae: number;
  baselineRmse: number;
  sourceProviders: string[];
  historyObservationCount: number;
  historyStartDate: string;
  historyEndDate: string;
  validationMetricsNote: string;
}

export interface DiseasePredictionDto {
  predicted_crop: string;
  predicted_condition: string;
  is_healthy: boolean;
  confidence_score: number;
  confidence_tier: string;
  uncertainty_advisory: string;
  model_version: string;
  architecture: string;
  model_limitations: string;
  top_predictions: Array<{
    raw_class: string;
    crop: string;
    condition: string;
    is_healthy: boolean;
    confidence_score: number;
  }>;
  gradcam_heatmap_base64: string | null;
  gradcam_warning: string | null;
  requires_expert_verification: boolean;
  crop_compatibility: string;
}

@Injectable()
export class AiMlServiceClient {
  private readonly logger = new Logger(AiMlServiceClient.name);
  private readonly baseUrl: string;

  constructor() {
    this.baseUrl = process.env.AI_SERVICE_URL || 'http://localhost:8000';
  }

  private getServiceHeaders(extraHeaders?: Record<string, string>): Record<string, string> {
    const token = process.env.AI_SERVICE_AUTH_TOKEN?.trim();
    if (!token) {
      throw new ServiceUnavailableException(
        'AI_SERVICE_AUTH_TOKEN is not configured for AI microservice communication.',
      );
    }
    return {
      'X-AgriSense-Service-Token': token,
      ...extraHeaders,
    };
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
        headers: this.getServiceHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          commodity: req.commodity,
          market: req.market,
          state: req.state,
          price_unit: req.priceUnit,
          history: req.history.map((item) => ({
            observation_date: item.date,
            modal_price: item.modalPrice,
            source: item.source,
            is_verified: item.isVerified,
            provenance_tier: item.provenanceTier,
          })),
          horizon_days: req.horizonDays ?? 7,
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
        priceUnit: d.price_unit,
        currentModalPrice: d.current_modal_price,
        forecastHorizonDays: d.forecast_horizon_days,
        forecastTargetDate: d.forecast_target_date,
        forecastTargetDefinition: d.forecast_target_definition,
        projectedPrice: d.projected_price,
        priceChangePct: d.price_change_pct,
        trendDirection: d.trend_direction,
        modelName: d.model_name,
        modelId: d.model_id,
        predictionSource: d.prediction_source,
        validationMae: d.validation_mae,
        validationWape: d.validation_wape,
        validationR2: d.validation_r2,
        baselineModelFamily: d.baseline_model_family,
        baselineMae: d.baseline_mae,
        baselineRmse: d.baseline_rmse,
        sourceProviders: d.source_providers,
        historyObservationCount: d.history_observation_count,
        historyStartDate: d.history_start_date,
        historyEndDate: d.history_end_date,
        validationMetricsNote: d.validation_metrics_note,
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
        headers: this.getServiceHeaders({ 'Content-Type': 'application/json' }),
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

  async predictDisease(imageBase64: string, cropName?: string): Promise<DiseasePredictionDto> {
    try {
      const res = await fetch(`${this.baseUrl}/disease/predict/base64`, {
        method: 'POST',
        headers: this.getServiceHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          image_base64: imageBase64,
          generate_gradcam: true,
          crop_name: cropName,
        }),
      });
      if (!res.ok) {
        let detail = res.statusText;
        try {
          const errJson: any = await res.json();
          if (errJson?.detail) detail = String(errJson.detail);
        } catch {}

        if (res.status >= 400 && res.status < 500) {
          throw new BadRequestException(detail || `Invalid disease image request (HTTP ${res.status})`);
        }
        throw new ServiceUnavailableException(
          detail || `Disease detection AI service unavailable (HTTP ${res.status}).`,
        );
      }
      return await res.json();
    } catch (err: any) {
      if (err instanceof HttpException) {
        throw err;
      }
      this.logger.error(`AI disease inference failed: ${err.message}`);
      throw new ServiceUnavailableException(
        `AI disease service at ${this.baseUrl} is unreachable or unavailable (${err.message}).`,
      );
    }
  }

  async generateReport(type: 'market' | 'disease', payload: any): Promise<any> {
    try {
      const endpoint = type === 'market' ? '/reports/market' : '/reports/disease';
      const res = await fetch(`${this.baseUrl}${endpoint}`, {
        method: 'POST',
        headers: this.getServiceHeaders({ 'Content-Type': 'application/json' }),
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
        headers: this.getServiceHeaders({ 'Content-Type': 'application/json' }),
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
        headers: this.getServiceHeaders({ 'Content-Type': 'application/json' }),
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
        headers: this.getServiceHeaders({ 'Content-Type': 'application/json' }),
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
        headers: this.getServiceHeaders({ 'Content-Type': 'application/json' }),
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
        headers: this.getServiceHeaders({ 'Content-Type': 'application/json' }),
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
      if (res.status === 401 || res.status === 403) {
        throw new ForbiddenException('RAG ingestion rejected due to missing or invalid service token.');
      }
      if (!res.ok) {
        throw new ServiceUnavailableException(`AI RAG ingestion unavailable (HTTP ${res.status}).`);
      }
      return await res.json();
    } catch (err: any) {
      if (err instanceof HttpException) throw err;
      this.logger.error(`ingestRag failed: ${err.message}`);
      throw new ServiceUnavailableException(`AI RAG ingestion failed: ${err.message}`);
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

  async deleteRagConversation(conversationId: string, userId: string, userRole?: string): Promise<any> {
    const res = await fetch(`${this.baseUrl}/api/rag/conversations/${encodeURIComponent(conversationId)}`, {
      method: 'DELETE',
      headers: this.getServiceHeaders({
        'X-AgriSense-User-Id': userId,
        'X-AgriSense-User-Role': userRole || '',
      }),
    });
    if (res.status === 401 || res.status === 403) {
      throw new ForbiddenException('Not authorized to clear this RAG conversation.');
    }
    if (res.status === 404) {
      throw new NotFoundException('RAG conversation not found.');
    }
    if (!res.ok) {
      throw new ServiceUnavailableException(`AI RAG conversation delete failed (HTTP ${res.status}).`);
    }
    return await res.json();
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

    if (norm.includes('price') || norm.includes('ಬೆಲೆ') || norm.includes('market') || norm.includes('mandi') || norm.includes('ಮಾರುಕಟ್ಟೆ')) {
      const text = isKannada
        ? 'ಈ ಪ್ರದೇಶಕ್ಕೆ ಪರಿಶೀಲಿಸಿದ ಮಾರುಕಟ್ಟೆ ದಾಖಲೆಗಳು ಲಭ್ಯವಿಲ್ಲ. ಆದ್ದರಿಂದ ಬೆಲೆ ಅಥವಾ ಮುನ್ಸೂಚನೆಯನ್ನು ಊಹಿಸಲಾಗುವುದಿಲ್ಲ.'
        : 'No verified market records are available for the selected region. I cannot fabricate a price or forecast.';
      return { text, model: 'provider-unavailable', intent: 'market_price_inquiry' };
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
