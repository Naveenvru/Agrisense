import {
  BadRequestException,
  ForbiddenException,
  GatewayTimeoutException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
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

export interface ExtractedDocumentPage {
  page_number: number | null;
  text: string;
  section_heading?: string | null;
  ocr_confidence?: number | null;
}

export interface ExtractedDocumentResult {
  pages: ExtractedDocumentPage[];
  page_count: number;
  extracted_character_count: number;
  ocr_used: boolean;
  ocr_confidence: number | null;
  failed_pages: number[];
  warnings: string[];
  extraction_version: string;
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
      const res = await fetch(`${this.baseUrl}/health`, {
        signal: AbortSignal.timeout(Number(process.env.AI_HEALTH_TIMEOUT_MS || 5000)),
      });
      return await res.json();
    } catch (err: any) {
      this.logger.warn(`AI Service health check failed: ${err.message}`);
      return { status: 'offline', readiness: 'degraded', error: err.message };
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

  async predictDisease(
    imageBase64: string,
    cropName?: string,
    generateGradcam = true,
  ): Promise<DiseasePredictionDto> {
    const timeoutMs = Number(process.env.AI_DISEASE_TIMEOUT_MS || 45000);
    try {
      const res = await fetch(`${this.baseUrl}/disease/predict/base64`, {
        method: 'POST',
        headers: this.getServiceHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          image_base64: imageBase64,
          generate_gradcam: generateGradcam,
          crop_name: cropName,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        let detail = res.statusText;
        try {
          const errJson: any = await res.json();
          if (errJson?.detail) detail = String(errJson.detail);
        } catch {}

        if (res.status === 413) {
          throw new PayloadTooLargeException(detail || 'Uploaded image must be 10 MB or smaller.');
        }
        if (res.status === 503) {
          throw new ServiceUnavailableException(
            detail || 'Disease detection AI service or model is currently unavailable.',
          );
        }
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
      if (err?.name === 'AbortError' || err?.name === 'TimeoutError') {
        throw new GatewayTimeoutException(
          `Disease detection AI service timed out after ${Math.round(timeoutMs / 1000)}s.`,
        );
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

  async chat(
    prompt: string,
    history?: any[],
    identity?: { userId?: string; userRole?: string; conversationId?: string },
  ): Promise<{
    text: string;
    model: string;
    intent: string;
    citations?: any[];
    language?: string;
    abstained?: boolean;
    fallbackUsed?: boolean;
    fallbackReason?: string;
  }> {
    try {
      const headers = this.getServiceHeaders({
        'Content-Type': 'application/json',
        ...(identity?.userId ? { 'X-AgriSense-User-Id': identity.userId } : {}),
        ...(identity?.userRole ? { 'X-AgriSense-User-Role': identity.userRole } : {}),
      });
      // First attempt primary Offline Multilingual RAG endpoint
      const res = await fetch(`${this.baseUrl}/api/rag/chat`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          message: prompt,
          conversation_id: identity?.conversationId,
        }),
      });

      if (res.status === 401 || res.status === 403) {
        throw new ForbiddenException('Not authorized to access or update this conversation.');
      }

      if (res.ok) {
        const d: any = await res.json();
        return {
          text: d.reply || d.text,
          model: d.model || 'AgriSense-BGE-M3-RAG',
          intent: 'agricultural_rag_chat',
          citations: d.citations || [],
          language: d.language || 'en',
          abstained: Boolean(d.abstained),
          fallbackUsed: Boolean(d.fallback_used),
          fallbackReason: d.fallback_reason,
        };
      }

      // Fallback to legacy microservice chat route
      const legacyRes = await fetch(`${this.baseUrl}/chat`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          prompt,
          message: prompt,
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
        abstained: Boolean(d.abstained),
        fallbackUsed: Boolean(d.fallback_used),
        fallbackReason: d.fallback_reason,
      };
    } catch (err: any) {
      if (err instanceof HttpException) throw err;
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
    userId?: string;
    userRole?: string;
  }): Promise<any> {
    const timeoutMs = Number(process.env.AI_RAG_TIMEOUT_MS || 165000);
    try {
      const res = await fetch(`${this.baseUrl}/api/rag/chat`, {
        method: 'POST',
        headers: this.getServiceHeaders({
          'Content-Type': 'application/json',
          ...(payload.userId ? { 'X-AgriSense-User-Id': payload.userId } : {}),
          ...(payload.userRole ? { 'X-AgriSense-User-Role': payload.userRole } : {}),
        }),
        body: JSON.stringify({
          message: payload.message,
          conversation_id: payload.conversationId,
          crop_filter: payload.cropFilter,
          category_filter: payload.categoryFilter,
          language: payload.language,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status === 401 || res.status === 403) {
        throw new ForbiddenException('Not authorized for this RAG conversation.');
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${res.statusText}`);
      return await res.json();
    } catch (err: any) {
      if (err instanceof HttpException) throw err;
      if (err?.name === 'AbortError' || err?.name === 'TimeoutError') {
        throw new GatewayTimeoutException(`AI RAG chat timed out after ${Math.round(timeoutMs / 1000)}s.`);
      }
      this.logger.warn(`chatRag failed (${err.message})`);
      throw new ServiceUnavailableException('Offline RAG is unavailable because the AI service did not return a grounded response.');
    }
  }

  async searchRag(
    query: string,
    nResults: number = 3,
    cropFilter?: string,
    categoryFilter?: string,
    languageFilter?: string,
    identity?: { userId?: string; userRole?: string },
  ): Promise<any> {
    const timeoutMs = Number(process.env.AI_RAG_TIMEOUT_MS || 165000);
    try {
      const res = await fetch(`${this.baseUrl}/api/rag/search`, {
        method: 'POST',
        headers: this.getServiceHeaders({
          'Content-Type': 'application/json',
          ...(identity?.userId ? { 'X-AgriSense-User-Id': identity.userId } : {}),
          ...(identity?.userRole ? { 'X-AgriSense-User-Role': identity.userRole } : {}),
        }),
        body: JSON.stringify({
          query,
          n_results: nResults,
          crop_filter: cropFilter,
          category_filter: categoryFilter,
          language_filter: languageFilter,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${res.statusText}`);
      return await res.json();
    } catch (err: any) {
      if (err instanceof HttpException) throw err;
      if (err?.name === 'AbortError' || err?.name === 'TimeoutError') {
        throw new GatewayTimeoutException(`AI RAG search timed out after ${Math.round(timeoutMs / 1000)}s.`);
      }
      this.logger.warn(`searchRag failed: ${err.message}`);
      throw new ServiceUnavailableException('AI RAG search is unavailable because the AI service did not return retrieval results.');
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
  }, identity?: { userId?: string; userRole?: string }): Promise<any> {
    try {
      const res = await fetch(`${this.baseUrl}/api/rag/ingest`, {
        method: 'POST',
        headers: this.getServiceHeaders({
          'Content-Type': 'application/json',
          ...(identity?.userId ? { 'X-AgriSense-User-Id': identity.userId } : {}),
          ...(identity?.userRole ? { 'X-AgriSense-User-Role': identity.userRole } : {}),
        }),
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

  async extractFarmerDocument(bytes: Buffer, mimeType: string): Promise<ExtractedDocumentResult> {
    try {
      const res = await fetch(`${this.baseUrl}/api/documents/extract`, {
        method: 'POST',
        headers: this.getServiceHeaders({ 'Content-Type': mimeType }),
        body: new Uint8Array(bytes),
      });
      if (!res.ok) {
        const body: any = await res.json().catch(() => ({}));
        const detail = body?.detail;
        const code = typeof detail === 'object' ? detail?.code : undefined;
        const message = typeof detail === 'object' && typeof detail?.message === 'string'
          ? detail.message
          : 'The document could not be extracted.';
        const error = new Error(message) as Error & { documentErrorCode?: string };
        if (typeof code === 'string') error.documentErrorCode = code;
        throw error;
      }
      return await res.json() as ExtractedDocumentResult;
    } catch (error: any) {
      if (error instanceof HttpException) throw error;
      if (error?.documentErrorCode) throw error;
      this.logger.warn(`Farmer document extraction request failed (${error?.name ?? 'Error'}).`);
      throw new ServiceUnavailableException('Document extraction is temporarily unavailable.');
    }
  }

  async indexFarmerDocument(
    documentId: string,
    documentTitle: string,
    pages: ExtractedDocumentPage[],
    extractionVersion: string,
    identity: { userId: string; userRole: string },
  ): Promise<{ success: boolean; chunks_indexed: number; embedding_model: string }> {
    const res = await fetch(`${this.baseUrl}/api/rag/private-documents/index`, {
      method: 'POST',
      headers: this.getServiceHeaders({
        'Content-Type': 'application/json',
        'X-AgriSense-User-Id': identity.userId,
        'X-AgriSense-User-Role': identity.userRole,
      }),
      body: JSON.stringify({ document_id: documentId, document_title: documentTitle, pages, extraction_version: extractionVersion }),
    });
    if (!res.ok) throw new ServiceUnavailableException('Private document indexing is unavailable.');
    return await res.json() as { success: boolean; chunks_indexed: number; embedding_model: string };
  }

  async deleteFarmerDocumentVectors(documentId: string, identity: { userId: string; userRole: string }): Promise<void> {
    const res = await fetch(`${this.baseUrl}/api/rag/private-documents/${encodeURIComponent(documentId)}`, {
      method: 'DELETE',
      headers: this.getServiceHeaders({
        'X-AgriSense-User-Id': identity.userId,
        'X-AgriSense-User-Role': identity.userRole,
      }),
    });
    if (!res.ok) throw new ServiceUnavailableException('Private document vectors could not be removed yet.');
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
}
