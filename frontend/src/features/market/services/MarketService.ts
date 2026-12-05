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
  source: string;
  sourceUrl?: string;
  provenanceTier?: string;
  isVerified?: boolean;
  freshnessStatus?: 'fresh' | 'aging' | 'stale' | 'unknown';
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
  district: string;
  state: string;
  variety?: string;
  grade?: string;
  period: 'daily' | 'weekly' | 'monthly';
  startDate: string;
  endDate: string;
  avgPrice: number;
  previousAvgPrice?: number | null;
  priceChangePct?: number | null;
  unit: string;
  trend: 'rising' | 'falling' | 'stable';
  observationCount: number;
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
  isVerified: boolean;
}

export class MarketService {
  static async getPrices(query: MarketQuery): Promise<MarketPriceRecord[]> {
    const { data } = await apiClient.get('/market/prices', { params: query });
    return data;
  }

  static async getTrends(query: Pick<MarketQuery, 'commodity' | 'market' | 'district' | 'state' | 'limit'>): Promise<MarketTrendRecord[]> {
    const { data } = await apiClient.get('/market/trends', { params: query });
    return data;
  }

  static async getArrivals(query: Pick<MarketQuery, 'commodity' | 'market' | 'district' | 'state' | 'limit'>): Promise<MarketArrivalRecord[]> {
    const { data } = await apiClient.get('/market/arrivals', { params: query });
    return data;
  }
}
