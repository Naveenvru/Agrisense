import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { MarketCollector } from '../collectors/market/market.collector';
import { MarketNormalizationService } from './normalization/market-normalization.service';
import { MarketQualityService } from './quality/market-quality.service';
import { MarketRepository } from './repository/market.repository';
import { MarketAggregationService } from './aggregation/market-aggregation.service';
import { COLLECTOR_CONSTANTS } from '../collectors/common/collector.constants';
import { GeoBoundaryService } from '../geoboundary/geoboundary.service';
import { AcquisitionLockService } from '../integrations/common/acquisition-lock.service';
import {
  MarketCollectParams,
  IMarketRawRecord,
  IMarketPrice,
  MarketValidationResult,
  MarketPriceStats,
  MarketArrivalStats,
} from './interfaces/market.interface';

/**
 * MarketService — Phase 9
 *
 * Orchestrates the full market intelligence pipeline:
 *
 *   MarketCollector.collect()      ← raw data from IMarketDataSource
 *         ↓
 *   MarketCollector.store()        ← write raw JSON to storage/raw/market/
 *         ↓
 *   MarketQualityService.validate() ← reject invalid/duplicate records
 *         ↓
 *   MarketNormalizationService     ← normalize commodity/market/unit/date/price
 *         ↓
 *   MarketRepository               ← persist to MongoDB
 *
 * Logging
 * ────────
 * ✔ Collection started
 * ✔ Collection completed
 * ✔ Raw dataset stored
 * ✔ Records normalized
 * ✔ Invalid records rejected
 */
@Injectable()
export class MarketService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MarketService.name);
  private cachedFallbackPrices: IMarketPrice[] = [];

  constructor(
    private readonly collector: MarketCollector,
    private readonly normalization: MarketNormalizationService,
    private readonly quality: MarketQualityService,
    private readonly repository: MarketRepository,
    private readonly aggregation: MarketAggregationService,
    private readonly geoBoundary: GeoBoundaryService,
    private readonly acquisitionLock: AcquisitionLockService,
  ) {}

  async onApplicationBootstrap() {
    this.initFallbackDataset();
    await this.seedAuthenticMarketDataIfEmpty();
  }

  private initFallbackDataset() {
    try {
      const records: IMarketPrice[] = [];
      const blockedFiles = this.loadQuarantinedFilenames();
      const directories = [
        path.resolve(process.cwd(), 'ai-service/data/raw/prices'),
        path.resolve(process.cwd(), '../ai-service/data/raw/prices'),
      ];
      const directory = directories.find((candidate) => fs.existsSync(candidate));
      if (directory) {
        for (const filename of fs.readdirSync(directory).filter((name) => name.endsWith('.json'))) {
          if (blockedFiles.has(filename.toLowerCase())) {
            this.logger.warn(`Skipping quarantined market dataset file: ${filename}`);
            continue;
          }
          const dataset = JSON.parse(fs.readFileSync(path.join(directory, filename), 'utf8'));
          const items = Array.isArray(dataset.records)
            ? dataset.records
            : Object.values(dataset).flatMap((value) => Array.isArray(value) ? value : []);
          for (const item of items) {
            const price = this.mapRawToPrice(item, filename);
            if (price) records.push(price);
          }
        }
      }

      this.cachedFallbackPrices = records;
      this.logger.log(`Initialized in-memory APMC market dataset: ${this.cachedFallbackPrices.length} records available`);
    } catch (err: any) {
      this.logger.warn(`Could not load fallback market dataset: ${err.message}`);
    }
  }

  private loadQuarantinedFilenames(): Set<string> {
    const blocked = new Set<string>([
      'canonical_market_prices.csv',
      'canonical_market_prices.parquet',
      'agrisense_cleaned_dataset.csv',
      'pricedataset.csv',
    ]);
    try {
      const registryCandidates = [
        path.resolve(process.cwd(), 'ai-service/data/quarantine/registry.json'),
        path.resolve(process.cwd(), '../ai-service/data/quarantine/registry.json'),
      ];
      const registryPath = registryCandidates.find((c) => fs.existsSync(c));
      if (registryPath) {
        const raw = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
        for (const entry of raw?.records ?? []) {
          if (entry?.severity === 'hard_block' && entry?.relative_path) {
            blocked.add(path.basename(String(entry.relative_path)).toLowerCase());
          }
        }
      }
    } catch (err: any) {
      this.logger.warn(`Could not inspect quarantine registry: ${err.message}`);
    }
    return blocked;
  }

  private mapRawToPrice(item: any, sourceFile?: string): IMarketPrice | null {
    if (!item.commodity || !item.market || item.modal_price === undefined || !item.state || !item.district) return null;
    if (!item.arrival_date) return null;

    let date: Date;
    const parts = String(item.arrival_date).split('/');
    if (parts.length === 3) {
      date = new Date(`${parts[2]}-${parts[1]}-${parts[0]}`);
    } else {
      date = new Date(item.arrival_date);
    }
    if (isNaN(date.getTime())) return null;

    const modalPrice = Number(item.modal_price);
    const minPrice = Number(item.min_price ?? item.modal_price);
    const maxPrice = Number(item.max_price ?? item.modal_price);
    if (
      !Number.isFinite(modalPrice) ||
      !Number.isFinite(minPrice) ||
      !Number.isFinite(maxPrice) ||
      modalPrice <= 0 ||
      minPrice < 0 ||
      maxPrice <= 0 ||
      minPrice > modalPrice ||
      modalPrice > maxPrice
    ) {
      return null;
    }

    const ageDays = Math.floor((Date.now() - date.getTime()) / (1000 * 60 * 60 * 24));
    return {
      source: item.source || (sourceFile ? `historical_snapshot:${sourceFile}` : 'AGMARKNET'),
      state: item.state,
      district: item.district,
      market: item.market,
      commodity: item.commodity,
      variety: item.variety || 'Standard',
      grade: item.grade || 'Local',
      date,
      minPrice,
      maxPrice,
      modalPrice,
      unit: item.unit || 'Quintal',
      normalizedAt: new Date(),
      qualityScore: ageDays > 14 ? 75 : 95,
    };
  }

  async seedAuthenticMarketDataIfEmpty() {
    try {
      const count = await this.repository.countPrices();
      if (count === 0 && this.cachedFallbackPrices.length > 0) {
        this.logger.log(`MongoDB market_prices_v2 is empty. Seeding ${this.cachedFallbackPrices.length} authentic APMC records...`);
        await this.repository.savePriceBatch(this.cachedFallbackPrices);
        this.logger.log(`Successfully seeded ${this.cachedFallbackPrices.length} APMC price records into MongoDB.`);
      }
    } catch (err: any) {
      this.logger.warn(`MongoDB check/seeding skipped: ${err.message}`);
    }
  }

  findFallbackPrices(
    commodity?: string,
    market?: string,
    startDate?: Date,
    endDate?: Date,
    limit = 100,
    district?: string,
    state?: string,
  ): IMarketPrice[] {
    if (!this.cachedFallbackPrices.length) {
      this.initFallbackDataset();
    }

    const normDistrict = district ? district.trim().toLowerCase().replace(/\s+(urban|rural)$/i, '') : null;
    const normCommodity = commodity ? commodity.trim().toLowerCase() : null;
    const normMarket = market ? market.trim().toLowerCase() : null;
    const normState = state ? state.trim().toLowerCase() : null;

    let filtered = this.cachedFallbackPrices.filter((r) => {
      if (normCommodity && !r.commodity.toLowerCase().includes(normCommodity)) return false;
      if (normMarket && !r.market.toLowerCase().includes(normMarket)) return false;
      if (normDistrict && !r.district.toLowerCase().includes(normDistrict)) return false;
      if (normState && !r.state.toLowerCase().includes(normState)) return false;
      return true;
    });

    // If strict date filter matches, use it
    if (startDate || endDate) {
      const dateFiltered = filtered.filter((r) => {
        const t = r.date.getTime();
        if (startDate && t < startDate.getTime()) return false;
        if (endDate && t > endDate.getTime()) return false;
        return true;
      });
      if (dateFiltered.length > 0) {
        filtered = dateFiltered;
      }
    }

    // Sort descending by date
    filtered.sort((a, b) => b.date.getTime() - a.date.getTime());
    return filtered.slice(0, limit);
  }

  // ---------------------------------------------------------------------------
  // Collect & Process Pipeline
  // ---------------------------------------------------------------------------

  /**
   * Trigger a full market intelligence collection cycle.
   *
   * Pipeline:
   * 1. Collect raw records via MarketCollector
   * 2. Store raw dataset in Data Lake (storage/raw/market/)
   * 3. Validate with HashSet-based duplicate detection
   * 4. Normalize commodity/market/unit/price/date
   * 5. Persist normalized prices and arrivals to MongoDB
   */
  async collect(params: MarketCollectParams = {}): Promise<{
    collectionResult: { status: string; recordsCollected: number; durationMs: number };
    qualityResult: Pick<MarketValidationResult, 'totalInput' | 'totalValid' | 'totalRejected' | 'totalDuplicates'>;
    stored: { prices: number; arrivals: number };
    dataLake: { stored: boolean; filename?: string; checksum?: string; errorMessage?: string };
  }> {
    this.logger.log(`Collection started | params=${JSON.stringify(params)}`);

    // Step 1 — Collect
    const collectionResult = await this.collector.collect({
      domain: COLLECTOR_CONSTANTS.DOMAINS.MARKET as any,
      operation: COLLECTOR_CONSTANTS.OPERATIONS.MARKET_PRICES,
      payload: {
        commodity: params.commodity,
        market: params.market,
        state: params.state,
        district: params.district,
        date: params.date?.toISOString(),
        limit: params.limit ?? 200,
      },
      requestedAt: new Date(),
    });

    this.logger.log(
      `Collection completed | status=${collectionResult.status} duration=${collectionResult.durationMs}ms`,
    );

    const rawRecords = (collectionResult.rawData as IMarketRawRecord[]) ?? [];

    // Step 2 — Store to Data Lake (propagate storage failure visibly instead of hiding it)
    let dataLake: { stored: boolean; filename?: string; checksum?: string; errorMessage?: string } = {
      stored: false,
    };
    if (collectionResult.status === COLLECTOR_CONSTANTS.STATUS.SUCCESS) {
      try {
        await this.collector.store(collectionResult);
        const lastStore =
          typeof (this.collector as any).getLastStorageResult === 'function'
            ? (this.collector as any).getLastStorageResult()
            : undefined;
        dataLake = {
          stored: true,
          filename: lastStore?.location?.filename,
          checksum: lastStore?.metadata?.checksum,
        };
        this.logger.log(`Raw dataset stored in Data Lake | count=${rawRecords.length}`);
      } catch (storeErr: any) {
        dataLake = {
          stored: false,
          errorMessage: storeErr?.message || 'Data Lake persistence failed',
        };
        this.logger.error(`Raw dataset store FAILED | ${dataLake.errorMessage}`);
      }
    }

    if (!rawRecords.length) {
      return {
        collectionResult: { status: collectionResult.status, recordsCollected: 0, durationMs: collectionResult.durationMs },
        qualityResult: { totalInput: 0, totalValid: 0, totalRejected: 0, totalDuplicates: 0 },
        stored: { prices: 0, arrivals: 0 },
        dataLake,
      };
    }

    // Step 3 — Quality validation (HashSet duplicate detection)
    const qualityResult = this.quality.validate(rawRecords);
    this.logger.log(
      `Records normalized: ${qualityResult.totalValid} | Invalid records rejected: ${qualityResult.totalRejected}`,
    );

    // Step 4 — Normalize valid records
    const { prices, arrivals } = this.normalization.normalizeBatch(qualityResult.valid);

    // Step 5 — Persist to MongoDB
    let storedPrices = 0;
    let storedArrivals = 0;

    if (prices.length) {
      await this.repository.savePriceBatch(prices);
      storedPrices = prices.length;
    }

    if (arrivals.length) {
      await this.repository.saveArrivalBatch(arrivals);
      storedArrivals = arrivals.length;
    }

    // Also persist raw records
    if (rawRecords.length) {
      await this.repository.saveRawBatch(rawRecords);
    }

    return {
      collectionResult: {
        status: collectionResult.status,
        recordsCollected: rawRecords.length,
        durationMs: collectionResult.durationMs,
      },
      qualityResult: {
        totalInput: qualityResult.totalInput,
        totalValid: qualityResult.totalValid,
        totalRejected: qualityResult.totalRejected,
        totalDuplicates: qualityResult.totalDuplicates,
      },
      stored: { prices: storedPrices, arrivals: storedArrivals },
      dataLake,
    };
  }

  // ---------------------------------------------------------------------------
  // Query Operations
  // ---------------------------------------------------------------------------

  async getPrices(
    commodity?: string,
    market?: string,
    startDate?: Date,
    endDate?: Date,
    limit = 100,
    district?: string,
    state?: string,
  ) {
    let records: any[] = [];
    try {
      records = await this.repository.findPrices(commodity, market, startDate, endDate, limit, district, state);
    } catch (err: any) {
      this.logger.warn(`Failed to query repository findPrices: ${err.message}`);
    }

    if (!records || records.length === 0) {
      records = this.findFallbackPrices(commodity, market, startDate, endDate, limit, district, state);
    }
    return records;
  }

  async getPricesForUser(userId: string, query: { commodity?: string; market?: string; district?: string; state?: string; startDate?: Date; endDate?: Date; limit?: number }) {
    let { district, state } = query;
    let region: any;
    if (!district && !state && !query.market) {
      region = await this.geoBoundary.resolveForUser(userId);
      district = region.districtName;
      state = region.stateName;
    } else if (state && !district && !query.market) {
      // If state is explicitly given without district, only associate district if state matches region
      try {
        region = await this.geoBoundary.resolveForUser(userId);
        if (region.stateName && state.toLowerCase() === region.stateName.toLowerCase()) {
          district = region.districtName;
        }
      } catch {
        // Leave district undefined so all districts in that state match
      }
    }
    const limit = query.limit ?? 100;
    let cached = await this.repository.findPrices(
      query.commodity, query.market, query.startDate, query.endDate, limit, district, state,
    );
    // If strict date filter resulted in 0 records, fall back to recent available observations
    if (!cached.length && (query.startDate || query.endDate)) {
      cached = await this.repository.findPrices(
        query.commodity, query.market, undefined, undefined, limit, district, state,
      );
    }
    const latest = cached[0]?.date ? new Date(cached[0].date) : undefined;
    const stale = !query.startDate && !query.endDate
      && (!latest || latest.getTime() < Date.now() - 24 * 60 * 60 * 1000);
    if (!stale && cached.length) return cached;
    if (!stale) {
      const fallback = this.findFallbackPrices(query.commodity, query.market, query.startDate, query.endDate, limit, district, state);
      if (fallback.length) return fallback;
      return this.findFallbackPrices(query.commodity, query.market, undefined, undefined, limit, district, state);
    }

    const lockKey = `market:${region?.administrativeBoundaryReference || state || 'explicit'}:${query.market || '*'}:${query.commodity || '*'}`;
    await this.acquisitionLock.run(lockKey, async () => {
      const current = await this.repository.findPrices(
        query.commodity, query.market, undefined, undefined, limit, district, state,
      );
      const currentDate = current[0]?.date ? new Date(current[0].date).getTime() : 0;
      if (currentDate >= Date.now() - 24 * 60 * 60 * 1000) return;
      try {
        const result = await this.collect({
          commodity: query.commodity,
          market: query.market,
          state,
          district,
          limit,
        });
        if (result.collectionResult.status !== COLLECTOR_CONSTANTS.STATUS.SUCCESS) {
          this.logger.warn(`Market provider returned no fresh records: ${result.collectionResult.status}`);
        }
      } catch (error: any) {
        this.logger.warn(`Market acquisition skipped: ${error?.message || error}`);
      }
    });
    let refreshed = await this.repository.findPrices(
      query.commodity, query.market, query.startDate, query.endDate, limit, district, state,
    );
    if (!refreshed.length && (query.startDate || query.endDate)) {
      refreshed = await this.repository.findPrices(
        query.commodity, query.market, undefined, undefined, limit, district, state,
      );
    }
    if (refreshed.length) return refreshed;
    const fallback = this.findFallbackPrices(query.commodity, query.market, query.startDate, query.endDate, limit, district, state);
    if (fallback.length) return fallback;
    return this.findFallbackPrices(query.commodity, query.market, undefined, undefined, limit, district, state);
  }

  async getLatestPrice(commodity: string, market: string) {
    return this.repository.findLatestPrice(commodity, market);
  }

  async getForecastPriceHistoryForUser(
    userId: string,
    query: { commodity: string; market: string; state: string; district?: string },
  ): Promise<IMarketPrice[]> {
    await this.getPricesForUser(userId, { ...query, limit: 500 });
    const records = await this.repository.findPrices(
      query.commodity,
      query.market,
      undefined,
      undefined,
      2000,
      query.district,
      query.state,
    );
    const series = new Map<string, Map<string, IMarketPrice>>();

    for (const record of records) {
      const observedAt = new Date(record.date);
      if (!Number.isFinite(observedAt.getTime()) || !Number.isFinite(record.modalPrice) || record.modalPrice <= 0) continue;

      const seriesKey = [
        record.state,
        record.district,
        record.variety ?? '',
        record.grade ?? '',
        record.unit,
      ].join('\u0000');
      const day = observedAt.toISOString().slice(0, 10);
      const observations = series.get(seriesKey) ?? new Map<string, IMarketPrice>();
      const existing = observations.get(day);
      if (!existing || record.qualityScore > existing.qualityScore) {
        observations.set(day, record);
      }
      series.set(seriesKey, observations);
    }

    const candidates = [...series.values()]
      .map((observations) => [...observations.values()].sort(
        (left, right) => new Date(left.date).getTime() - new Date(right.date).getTime(),
      ))
      .sort((left, right) => {
        const byHistoryLength = right.length - left.length;
        if (byHistoryLength) return byHistoryLength;
        return new Date(right[right.length - 1].date).getTime()
          - new Date(left[left.length - 1].date).getTime();
      });
    const selected = candidates[0] ?? [];
    const latestObservedAt = selected.length ? new Date(selected[selected.length - 1].date) : undefined;
    if (!latestObservedAt || latestObservedAt.getTime() < Date.now() - 30 * 24 * 60 * 60 * 1000) {
      return [];
    }
    return selected.slice(-60);
  }

  async getArrivals(
    commodity?: string,
    market?: string,
    startDate?: Date,
    endDate?: Date,
    limit = 100,
  ) {
    return this.repository.findArrivals(commodity, market, startDate, endDate, limit);
  }

  async getTrends(
    commodity?: string,
    market?: string,
    period?: string,
    limit = 50,
  ) {
    return this.repository.findTrends(commodity, market, period, limit);
  }

  // ---------------------------------------------------------------------------
  // Aggregation
  // ---------------------------------------------------------------------------

  async getPriceStats(
    commodity: string,
    market: string,
    startDate: Date,
    endDate: Date,
  ): Promise<MarketPriceStats | null> {
    return this.aggregation.priceStats(commodity, market, startDate, endDate);
  }

  async getArrivalTotals(
    commodity: string,
    market: string,
    startDate?: Date,
    endDate?: Date,
  ): Promise<MarketArrivalStats[]> {
    return this.aggregation.arrivalTotals(commodity, market, startDate, endDate);
  }

  // ---------------------------------------------------------------------------
  // Health
  // ---------------------------------------------------------------------------

  healthCheck(): { status: string; module: string } {
    this.logger.log('MarketService health check called');
    return { status: 'operational', module: 'market-intelligence' };
  }
}
