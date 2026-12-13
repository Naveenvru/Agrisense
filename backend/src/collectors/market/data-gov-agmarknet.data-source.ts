import { Injectable, Logger, Optional, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BaseHttpClient } from '../../integrations/common/base-http.client';
import { CacheService } from '../../integrations/common/cache.service';
import { INTEGRATION_CONSTANTS } from '../../integrations/common/integration.constants';
import { ProviderHttpError } from '../../integrations/common/provider-http.error';
import { IMarketRawRecord, MarketFetchParams } from '../../market/interfaces/market.interface';
import { IMarketDataSource } from './market-data-source.interface';

const AGMARKNET_RESOURCE_ID = '9ef84268-d588-465a-a308-a864a43d0070';
const DEFAULT_BASE_URL = 'https://api.data.gov.in/resource';
const MAX_PAGE_SIZE = 1000;
const MAX_PAGES = 10;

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
  unit?: string | null;
  price_unit?: string | null;
  arrival_qty?: string | number | null;
  arrival_quantity?: string | number | null;
  arrival_unit?: string | null;
}

interface DataGovResponse {
  records?: DataGovRecord[];
  count?: number;
  total?: number;
  status?: string;
  message?: string;
}

export interface AgmarknetDiagnosticStep {
  step: string;
  ok: boolean;
  statusCode?: number;
  failureCategory?: string;
  recordCount?: number;
  sanitizedQuery: Record<string, string | number>;
  message: string;
}

export interface AgmarknetDiagnosticsReport {
  provider: string;
  endpoint: string;
  checkedAt: string;
  baselineOk: boolean;
  failingFilters: string[];
  steps: AgmarknetDiagnosticStep[];
}

@Injectable()
export class DataGovAgmarknetDataSource implements IMarketDataSource {
  private readonly logger = new Logger(DataGovAgmarknetDataSource.name);
  readonly sourceName = INTEGRATION_CONSTANTS.PROVIDERS.DATA_GOV_IN_AGMARKNET;
  private readonly baseUrl: string;
  private readonly resourceId: string;
  private readonly apiKey: string;

  constructor(
    private readonly http: BaseHttpClient,
    private readonly cache: CacheService,
    @Optional() private readonly configService?: ConfigService,
  ) {
    this.baseUrl = (this.getConfig('DATA_GOV_IN_BASE_URL') || DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.resourceId = (this.getConfig('DATA_GOV_IN_AGMARKNET_RESOURCE_ID') || AGMARKNET_RESOURCE_ID).trim();
    this.apiKey = (this.getConfig('DATA_GOV_IN_API_KEY') || '').trim();
  }

  async fetchPrices(params: MarketFetchParams): Promise<IMarketRawRecord[]> {
    this.requireApiKey();
    const endpoint = this.buildEndpoint();

    const targetLimit = Math.min(Math.max(params.limit ?? 200, 1), MAX_PAGE_SIZE * MAX_PAGES);
    const pageSize = Math.min(targetLimit, MAX_PAGE_SIZE);

    const baseQuery: Record<string, string | number> = {
      'api-key': this.apiKey,
      format: 'json',
      limit: pageSize,
      offset: 0,
    };
    if (params.state) baseQuery['filters[state]'] = params.state;
    if (params.district) baseQuery['filters[district]'] = params.district;
    if (params.market) baseQuery['filters[market]'] = params.market;
    if (params.commodity) baseQuery['filters[commodity]'] = params.commodity;
    if (params.date) baseQuery['filters[arrival_date]'] = this.formatProviderDate(params.date);

    const cacheKey = `data-gov-in:agmarknet:${JSON.stringify({ ...baseQuery, limit: targetLimit, 'api-key': undefined })}`;
    const cached = this.cache.get<IMarketRawRecord[]>(cacheKey);
    if (cached) return cached;

    const fetchedAt = new Date();
    const collected: IMarketRawRecord[] = [];
    const seen = new Set<string>();
    let offset = 0;

    for (let page = 0; page < MAX_PAGES; page++) {
      const remaining = targetLimit - collected.length;
      if (remaining <= 0) break;

      const pageQuery: Record<string, string | number> = {
        ...baseQuery,
        limit: Math.min(pageSize, remaining),
        offset,
      };

      if (page > 0) {
        const delayMs = Number(
          this.getConfig('DATA_GOV_IN_PAGE_DELAY_MS') ?? 150,
        );
        if (Number.isFinite(delayMs) && delayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
      }

      const { data } = await this.http.get<DataGovResponse>(endpoint, { params: pageQuery });
      if (!Array.isArray(data?.records)) {
        throw new ProviderHttpError({
          provider: this.sourceName,
          operation: 'fetch_prices',
          failureCategory: 'invalid_response',
          retryable: false,
          message: 'data.gov.in Agmarknet response did not contain a records array.',
        });
      }

      if (data.records.length === 0) break;

      for (const row of data.records) {
        const mapped = this.mapRecord(row, fetchedAt, endpoint);
        if (!mapped) continue;
        const dedupKey = `${mapped.state}|${mapped.district}|${mapped.market}|${mapped.commodity}|${mapped.variety ?? ''}|${mapped.grade ?? ''}|${mapped.date.toISOString().slice(0, 10)}`;
        if (!seen.has(dedupKey)) {
          seen.add(dedupKey);
          collected.push(mapped);
        }
      }

      const totalAvailable = typeof data.total === 'number'
        ? data.total
        : typeof data.count === 'number'
          ? data.count
          : undefined;
      offset += data.records.length;

      if (
        collected.length >= targetLimit ||
        (totalAvailable !== undefined && offset >= totalAvailable) ||
        (totalAvailable === undefined && data.records.length < Number(pageQuery.limit))
      ) {
        break;
      }
    }

    this.cache.set(cacheKey, collected, { ttlMs: 30 * 60 * 1000 });
    return collected.slice(0, targetLimit);
  }

  /**
   * Safe diagnostic probe isolating which query parameter triggers HTTP 400 or provider errors.
   * Step 1 calls minimal endpoint (api-key, format=json, limit=1); then tests each filter individually.
   */
  async diagnoseRequest(params: MarketFetchParams): Promise<AgmarknetDiagnosticsReport> {
    this.requireApiKey();
    const endpoint = this.buildEndpoint();
    const steps: AgmarknetDiagnosticStep[] = [];
    const failingFilters: string[] = [];

    const baselineParams: Record<string, string | number> = {
      'api-key': this.apiKey,
      format: 'json',
      limit: 1,
      offset: 0,
    };

    const baselineStep = await this.probeQuery('baseline', endpoint, baselineParams);
    steps.push(baselineStep);

    if (!baselineStep.ok) {
      return {
        provider: this.sourceName,
        endpoint,
        checkedAt: new Date().toISOString(),
        baselineOk: false,
        failingFilters,
        steps,
      };
    }

    const filterCandidates: Array<[string, string | undefined]> = [
      ['filters[state]', params.state],
      ['filters[district]', params.district],
      ['filters[market]', params.market],
      ['filters[commodity]', params.commodity],
      ['filters[arrival_date]', params.date ? this.formatProviderDate(params.date) : undefined],
    ];

    for (const [filterKey, filterValue] of filterCandidates) {
      if (!filterValue) continue;
      const step = await this.probeQuery(filterKey, endpoint, {
        ...baselineParams,
        [filterKey]: filterValue,
      });
      steps.push(step);
      if (!step.ok) {
        failingFilters.push(filterKey);
      }
    }

    return {
      provider: this.sourceName,
      endpoint,
      checkedAt: new Date().toISOString(),
      baselineOk: true,
      failingFilters,
      steps,
    };
  }

  async isAvailable(): Promise<boolean> {
    try {
      await this.fetchPrices({ limit: 1 });
      return true;
    } catch {
      return false;
    }
  }

  private async probeQuery(
    stepName: string,
    endpoint: string,
    params: Record<string, string | number>,
  ): Promise<AgmarknetDiagnosticStep> {
    const sanitizedQuery = { ...params, 'api-key': '[REDACTED]' };
    try {
      const response = await this.http.get<DataGovResponse>(endpoint, { params });
      const count = Array.isArray(response?.data?.records)
        ? response.data.records.length
        : 0;
      return {
        step: stepName,
        ok: Array.isArray(response?.data?.records),
        statusCode: response?.status ?? 200,
        recordCount: count,
        sanitizedQuery,
        message: `Succeeded (${count} records returned).`,
      };
    } catch (error: any) {
      if (error instanceof ProviderHttpError) {
        return {
          step: stepName,
          ok: false,
          statusCode: error.statusCode,
          failureCategory: error.failureCategory,
          sanitizedQuery,
          message: error.providerMessage || error.message,
        };
      }
      return {
        step: stepName,
        ok: false,
        sanitizedQuery,
        message: error?.message || 'Unknown error during probe',
      };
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
      !row.state ||
      !row.district ||
      !row.market ||
      !row.commodity ||
      !date ||
      minPrice === null ||
      maxPrice === null ||
      modalPrice === null ||
      minPrice < 0 ||
      maxPrice < 0 ||
      modalPrice < 0 ||
      minPrice > maxPrice
    ) {
      return null;
    }

    const cleanState = String(row.state).trim();
    const cleanDistrict = String(row.district).trim();
    const cleanMarket = String(row.market).trim();
    const cleanCommodity = String(row.commodity).trim();
    const cleanVariety = row.variety ? String(row.variety).trim() : undefined;
    const cleanGrade = row.grade ? String(row.grade).trim() : undefined;
    const arrivalQty = this.toNumber(row.arrival_qty ?? row.arrival_quantity);
    const rawUnit = (row.unit ?? row.price_unit ?? '').toString().trim();
    const recordId = [
      this.sourceName,
      cleanState,
      cleanDistrict,
      cleanMarket,
      cleanCommodity,
      cleanVariety ?? '',
      cleanGrade ?? '',
      date.toISOString().slice(0, 10),
    ]
      .map((part) => part.toLowerCase())
      .join('|');
    return {
      state: cleanState,
      district: cleanDistrict,
      market: cleanMarket,
      commodity: cleanCommodity,
      variety: cleanVariety || undefined,
      grade: cleanGrade || undefined,
      date,
      minPrice,
      maxPrice,
      modalPrice,
      ...(arrivalQty === null || arrivalQty < 0 ? {} : { arrivalQty }),
      ...(row.arrival_unit ? { arrivalUnit: row.arrival_unit } : {}),
      unit: rawUnit || 'Unknown',
      rawUnit: rawUnit || undefined,
      source: this.sourceName,
      sourceUrl,
      sourceRecordId: recordId,
      provenanceTier: 'official',
      isVerified: true,
      rawPayload: JSON.stringify(row),
      providerFetchedAt: fetchedAt,
      collectedAt: fetchedAt,
      batchId: `data-gov-in-${fetchedAt.toISOString()}`,
    };
  }

  private requireApiKey(): void {
    if (!this.apiKey || this.apiKey === 'your_data_gov_in_api_key_here') {
      throw new ServiceUnavailableException('DATA_GOV_IN_API_KEY is not configured.');
    }
  }

  private buildEndpoint(): string {
    try {
      const parsed = new URL(`${this.baseUrl}/${this.resourceId}`);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new Error('Invalid protocol');
      }
      return parsed.toString();
    } catch {
      throw new ServiceUnavailableException('Invalid DATA_GOV_IN_BASE_URL or resource ID.');
    }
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
