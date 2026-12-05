export interface MarketData {
  commodity: string;
  currentPrice: number;
  market: string;
  district: string;
  state: string;
  unit: string;
  date: string;
  source: string;
  retrievedAt?: string;
  freshnessStatus?: 'fresh' | 'aging' | 'stale' | 'unknown';
  isVerified?: boolean;
}
