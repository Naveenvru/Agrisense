import { apiClient } from '@/lib/axios';
import {
  AnalyzeCropRecommendationPayload,
  DecisionFeedbackStatus,
  RecommendationHistorySummary,
  RecommendationRunResponse,
} from '../types';

export interface FarmerParcelSummary {
  id: string;
  parcelName: string;
  district?: string | null;
  state?: string | null;
  soilType?: string | null;
  irrigationType?: string | null;
  areaAcres?: number | null;
  latitude?: number | null;
  longitude?: number | null;
}

interface RawOwnedParcel {
  id: string | number;
  parcelName?: string | null;
  district?: string | null;
  state?: string | null;
  soilType?: string | null;
  irrigationType?: string | null;
  areaAcres?: number | string | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
  additionalMetadata?: {
    district?: string | null;
    state?: string | null;
  } | null;
}

class RecommendationService {
  async listOwnedParcels(): Promise<FarmerParcelSummary[]> {
    const res = await apiClient.get('/land-parcels');
    const raw: unknown = res.data?.data ?? [];
    return (Array.isArray(raw) ? (raw as RawOwnedParcel[]) : []).map((p) => ({
      id: String(p.id),
      parcelName: p.parcelName || `Parcel #${p.id}`,
      district: p.district ?? p.additionalMetadata?.district ?? null,
      state: p.state ?? p.additionalMetadata?.state ?? null,
      soilType: p.soilType ?? null,
      irrigationType: p.irrigationType ?? null,
      areaAcres: p.areaAcres != null ? Number(p.areaAcres) : null,
      latitude: p.latitude != null ? Number(p.latitude) : null,
      longitude: p.longitude != null ? Number(p.longitude) : null,
    }));
  }

  async analyzeParcel(payload: AnalyzeCropRecommendationPayload): Promise<RecommendationRunResponse> {
    const res = await apiClient.post('/crop-recommendations/analyze', payload);
    return res.data.data;
  }

  async getHistory(parcelId?: string, limit = 10): Promise<RecommendationHistorySummary[]> {
    const params: Record<string, string | number> = { limit };
    if (parcelId) params.parcelId = parcelId;
    const res = await apiClient.get('/crop-recommendations/history', { params });
    return res.data?.data ?? [];
  }

  async getRun(runId: string): Promise<RecommendationRunResponse> {
    const res = await apiClient.get(`/crop-recommendations/${encodeURIComponent(runId)}`);
    return res.data.data;
  }

  async submitFeedback(params: {
    runId: string;
    cropId: string;
    decisionStatus: DecisionFeedbackStatus;
    decisionReason?: string;
    farmerNotes?: string;
  }): Promise<void> {
    await apiClient.post(`/crop-recommendations/${encodeURIComponent(params.runId)}/feedback`, {
      cropId: params.cropId,
      decisionStatus: params.decisionStatus,
      decisionReason: params.decisionReason,
      farmerNotes: params.farmerNotes,
    });
  }
}

export const recommendationService = new RecommendationService();
