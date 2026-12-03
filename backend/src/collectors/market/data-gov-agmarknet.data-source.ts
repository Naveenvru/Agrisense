import { Injectable, Optional, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BaseHttpClient } from '../../integrations/common/base-http.client';
import { CacheService } from '../../integrations/common/cache.service';
import { INTEGRATION_CONSTANTS } from '../../integrations/common/integration.constants';
import { IMarketRawRecord, MarketFetchParams } from '../../market/interfaces/market.interface';
import { IMarketDataSource } from './market-data-source.interface';

const AGMARKNET_RESOURCE_ID = '9ef84268-d588-465a-a308-a864a43d0070';
const DEFAULT_BASE_URL = 'https://api.data.gov.in/resource';
const MAX_PAGE_SIZE = 1000;

interface DataGovRecord {
  state?: string;
  district?: string;
  market?: string;
  commodity?: string;
  variety?: string | null;
  grade?: string | null;
  arrival_date?: string;
  min_price?: string | number | null;
  max_price?: string | number | null;
  modal_price?: string | number | null;
  arrival_qty?: string | number | null;
  arrival_quantity?: string | number | null;
}

interface DataGovResponse {
  records?: DataGovRecord[];
  count?: number;
  total?: number;
}

@Injectable()
export class DataGovAgmarknetDataSource implements IMarketDataSource {
  readonly sourceName = INTEGRATION_CONSTANTS.PROVIDERS.DATA_GOV_IN_AGMARKNET;
  private readonly baseUrl: string;
  private readonly resourceId: string;
  private readonly apiKey: string;

  constructor(
    private readonly http: BaseHttpClient,
    private readonly cache: CacheService,
    @Optional() private readonly configService?: ConfigService,
  ) {
    this.baseUrl = this.getConfig('DATA_GOV_IN_BASE_URL') || DEFAULT_BASE_URL;
    this.resourceId = this.getConfig('DATA_GOV_IN_AGMARKNET_RESOURCE_ID') || AGMARKNET_RESOURCE_ID;
    this.apiKey = this.getConfig('DATA_GOV_IN_API_KEY') || '';
  }

  async fetchPrices(params: MarketFetchParams): Promise<IMarketRawRecord[]> {
    if (!this.apiKey || this.apiKey === 'your_data_gov_in_api_key_here') {
      throw new ServiceUnavailableException('DATA_GOV_IN_API_KEY is not configured.');
    }

    const query: Record<string, string | number> = {
      'api-key': this.apiKey,
      format: 'json',
      limit: Math.min(Math.max(params.limit ?? 200, 1), MAX_PAGE_SIZE),
      offset: 0,
    };
    if (params.state) query['filters[state]'] = params.state;
    if (params.district) query['filters[district]'] = params.district;
    if (params.market) query['filters[market]'] = params.market;
    if (params.commodity) query['filters[commodity]'] = params.commodity;
    if (params.date) query['filters[arrival_date]'] = this.formatProviderDate(params.date);

    const cacheKey = `data-gov-in:agmarknet:${JSON.stringify({ ...query, 'api-key': undefined })}`;
    const cached = this.cache.get<IMarketRawRecord[]>(cacheKey);
    if (cached) return cached;

    const endpoint = `${this.baseUrl.replace(/\/$/, '')}/${this.resourceId}`;
    const { data } = await this.http.get<DataGovResponse>(endpoint, { params: query });
    if (!Array.isArray(data?.records)) {
      throw new ServiceUnavailableException('data.gov.in Agmarknet response did not contain a records array.');
    }

    const fetchedAt = new Date();
    const sourceUrl = endpoint;
    const records = data.records
      .map((row) => this.mapRecord(row, fetchedAt, sourceUrl))
      .filter((record): record is IMarketRawRecord => record !== null);
    this.cache.set(cacheKey, records, { ttlMs: 30 * 60 * 1000 });
    return records;
  }

  async isAvailable(): Promise<boolean> {
    try {
      await this.fetchPrices({ limit: 1 });
      return true;
    } catch {
      return false;
    }
  }

  private mapRecord(
    row: DataGovRecord,
    fetchedAt: Date,
    sourceUrl: string,
  ): IMarketRawRecord | null {
    const date = this.parseProviderDate(row.arrival_date);
    const minPrice = this.toNumber(row.min_price);
    const maxPrice = this.toNumber(row.max_price);
    const modalPrice = this.toNumber(row.modal_price);
    if (
      !row.state || !row.district || !row.market || !row.commodity || !date ||
      minPrice === null || maxPrice === null || modalPrice === null
    ) {
      return null;
    }

    const arrivalQty = this.toNumber(row.arrival_qty ?? row.arrival_quantity);
    return {
      state: row.state,
      district: row.district,
      market: row.market,
      commodity: row.commodity,
      variety: row.variety ?? undefined,
      grade: row.grade ?? undefined,
      date,
      minPrice,
      maxPrice,
      modalPrice,
      ...(arrivalQty === null ? {} : { arrivalQty }),
      unit: 'Quintal',
      source: this.sourceName,
      sourceUrl,
      rawPayload: JSON.stringify(row),
      providerFetchedAt: fetchedAt,
      collectedAt: fetchedAt,
      batchId: `data-gov-in-${fetchedAt.toISOString()}`,
    };
  }

  private toNumber(value: string | number | null | undefined): number | null {
    if (value === null || value === undefined || value === '') return null;
    const result = Number(String(value).replace(/,/g, '').trim());
    return Number.isFinite(result) ? result : null;
  }

  private parseProviderDate(value?: string): Date | null {
    if (!value) return null;
    const match = value.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (match) {
      const [, day, month, year] = match;
      const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
      return date.getUTCDate() === Number(day) &&
        date.getUTCMonth() === Number(month) - 1 &&
        date.getUTCFullYear() === Number(year)
        ? date
        : null;
    }
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  private formatProviderDate(date: Date): string {
    const day = String(date.getUTCDate()).padStart(2, '0');
    const month = String(date.getUTCMonth() + 1).padStart(2, '0');
    return `${day}/${month}/${date.getUTCFullYear()}`;
  }

  private getConfig(name: string): string | undefined {
    return this.configService?.get<string>(name) ?? process.env[name];
  }
}
