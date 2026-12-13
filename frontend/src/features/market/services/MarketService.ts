import { apiClient } from '@/lib/axios';

export interface MarketPriceRecord {
  _id: string;
  commodity: string;
  market: string;
  district: string;
  state: string;
  date: string;
  minPrice: number;
  maxPrice: number;
  modalPrice: number;
  unit: string;
  variety?: string;
  grade?: string;
  source: string;
  sourceUrl?: string;
  provenanceTier?: string;
  isVerified?: boolean;
  freshnessStatus?: 'fresh' | 'aging' | 'stale' | 'unknown';
  dataTier?: 'live' | 'cached' | 'historical';
  matchScope?: 'district' | 'nearby' | 'state' | 'other';
  distanceKm?: number | null;
  matchesRegisteredCrop?: boolean;
  matchedCrop?: string | null;
  arrivalAvailable?: boolean;
  retrievedAt?: string;
  qualityScore?: number;
  isOutlier?: boolean;
  outlierReason?: string;
  normalizedAt?: string;
  updatedAt?: string;
}

export interface MarketQuery {
  commodity?: string;
  market?: string;
  district?: string;
  state?: string;
  startDate?: string;
  endDate?: string;
  limit?: number;
}

export interface MarketTrendRecord {
  _id: string;
  commodity?: string;
  market?: string;
  district: string;
  state: string;
  variety?: string;
  grade?: string;
  period: 'daily' | 'weekly' | 'monthly';
  startDate: string;
  endDate: string;
  avgPrice: number;
  previousAvgPrice?: number | null;
  priceChangeAbs?: number | null;
  priceChangePct?: number | null;
  movingAverage7d?: number | null;
  movingAverage30d?: number | null;
  volatilityStdDev?: number | null;
  volatilityCvPct?: number | null;
  unit: string;
  trend: 'rising' | 'falling' | 'stable' | 'insufficient_data';
  observationCount: number;
  trendAvailable?: boolean;
  unavailableReason?: string;
  source?: string;
  computedAt?: string;
}

export interface MarketArrivalRecord {
  _id: string;
  commodity: string;
  market: string;
  district: string;
  state: string;
  date: string;
  arrivalQty: number | null;
  arrivalAvailable: boolean;
  unit: string;
  source: string;
  sourceUrl?: string;
  provenanceTier?: string;
  isVerified: boolean;
  retrievedAt?: string;
}

export interface MarketPriceStats {
  commodity: string;
  market: string;
  startDate: string;
  endDate: string;
  avgPrice: number;
  minPrice: number;
  maxPrice: number;
  recordCount: number;
}

export interface MarketForecastData {
  commodity: string;
  market: string;
  state?: string;
  priceUnit: string;
  currentModalPrice: number;
  forecastHorizonDays: number;
  forecastTargetDate: string;
  projectedPrice: number;
  priceChangePct: number;
  trendDirection: 'UPWARD' | 'DOWNWARD' | 'STABLE';
  modelName: string;
  modelId: string;
  predictionSource: string;
  validationMae?: number | null;
  validationWape?: number | null;
  validationR2?: number | null;
  baselineModelFamily?: string | null;
  historyObservationCount?: number;
  validationMetricsNote?: string | null;
}

export type MarketForecastResult =
  | { available: true; data: MarketForecastData }
  | { available: false; reason: string };

export interface PersonalizedMarketResponse {
  location: {
    state: string | null;
    district: string | null;
    taluk: string | null;
    village: string | null;
    source: string;
    provider: string | null;
    nearbyDistricts: Array<{ district: string; state: string; approxDistanceKm?: number }>;
  };
  registeredCrops: string[];
  acquisition: {
    provider: string;
    configured: boolean;
    deliveryMode: 'live' | 'cached' | 'historical_fallback';
    liveRefreshAttempted: boolean;
    liveRefreshSucceeded: boolean;
    outcome: string;
    lastAttemptAt: string | null;
    lastSuccessAt: string | null;
    lastError: string | null;
  };
  summary: {
    totalReturned: number;
    districtMatches: number;
    nearbyMatches: number;
    stateMatches: number;
    cropMatches: number;
    liveCount: number;
    cachedCount: number;
    historicalCount: number;
  };
  prices: MarketPriceRecord[];
}

export class MarketService {
  static async getPersonalized(params?: {
    commodity?: string;
    district?: string;
    state?: string;
    includeNearby?: boolean;
    cropOnly?: boolean;
    refresh?: boolean;
    limit?: number;
  }): Promise<PersonalizedMarketResponse> {
    const { data } = await apiClient.get('/market/personalized', { params });
    return data;
  }

  static async getPrices(query: MarketQuery): Promise<MarketPriceRecord[]> {
    const { data } = await apiClient.get('/market/prices', { params: query });
    return Array.isArray(data) ? data : [];
  }

  static async getTrends(
    query: Pick<MarketQuery, 'commodity' | 'market' | 'district' | 'state' | 'limit'>,
  ): Promise<MarketTrendRecord[]> {
    const { data } = await apiClient.get('/market/trends', { params: query });
    return Array.isArray(data) ? data : [];
  }

  static async getArrivals(
    query: Pick<MarketQuery, 'commodity' | 'market' | 'district' | 'state' | 'limit'>,
  ): Promise<MarketArrivalRecord[]> {
    const { data } = await apiClient.get('/market/arrivals', { params: query });
    return Array.isArray(data) ? data : [];
  }

  static async getPriceStats(
    query: Pick<MarketQuery, 'commodity' | 'market' | 'startDate' | 'endDate'>,
  ): Promise<MarketPriceStats | null> {
    const { data } = await apiClient.get('/market/aggregations/price-stats', { params: query });
    return data || null;
  }

  static async getForecast(params: {
    commodity: string;
    market: string;
    state?: string;
    horizonDays?: number;
  }): Promise<MarketForecastResult> {
    try {
      const { data } = await apiClient.get('/market/forecast', { params });
      if (data && typeof data.projectedPrice === 'number') {
        return { available: true, data };
      }
      return {
        available: false,
        reason: 'Forecast endpoint did not return an eligible model prediction.',
      };
    } catch (err: unknown) {
      const status = typeof err === 'object' && err !== null
        ? (err as { response?: { status?: number } }).response?.status
        : undefined;
      // Preserve the shared client's session and authorization handling.
      if (status === 401 || status === 403) throw err;

      let reason = 'No validated forecast model is available for this commodity/market selection.';
      if (typeof err === 'object' && err !== null) {
        const e = err as { response?: { data?: { message?: unknown; error?: { message?: unknown } } }; message?: unknown };
        const msg = e.response?.data?.message || e.response?.data?.error?.message || e.message;
        if (typeof msg === 'string' && msg.trim()) {
          reason = msg;
        }
      }
      return { available: false, reason };
    }
  }
}
