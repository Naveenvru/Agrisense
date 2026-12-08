import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { MarketCollector } from '../collectors/market/market.collector';
import { MarketNormalizationService } from './normalization/market-normalization.service';
import { MarketQualityService } from './quality/market-quality.service';
import { MarketRepository } from './repository/market.repository';
import { MarketAggregationService } from './aggregation/market-aggregation.service';
import { COLLECTOR_CONSTANTS } from '../collectors/common/collector.constants';
import { GeoBoundaryService } from '../geoboundary/geoboundary.service';
import { EventBusService } from '../common/events/event-bus.service';
import {
  MarketCollectParams,
  IMarketRawRecord,
  IMarketPrice,
  MarketValidationResult,
  MarketPriceStats,
  MarketArrivalStats,
} from './interfaces/market.interface';

const DAY_MS = 24 * 60 * 60 * 1000;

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
export class MarketService implements OnModuleInit {
  private readonly logger = new Logger(MarketService.name);
  private readonly regionRefreshInFlight = new Map<string, Promise<void>>();
  private readonly lastRegionRefreshAt = new Map<string, number>();

  constructor(
    private readonly collector: MarketCollector,
    private readonly normalization: MarketNormalizationService,
    private readonly quality: MarketQualityService,
    private readonly repository: MarketRepository,
    private readonly aggregation: MarketAggregationService,
    private readonly geoBoundary: GeoBoundaryService,
    @Optional() private readonly eventBus?: EventBusService,
  ) {}

  onModuleInit(): void {
    this.eventBus?.subscribe<{ userId?: string }>('user.authenticated', (event) => {
      const userId = event.payload?.userId;
      if (!userId) return;
      void this.refreshPricesForUser(userId, { force: true }).catch((err) => {
        this.logger.warn(`Login market refresh skipped for user=${userId}: ${err?.message || err}`);
      });
    });
  }

  async refreshPricesForUser(
    userId: string,
    options?: { force?: boolean; minCooldownMs?: number },
  ): Promise<void> {
    if (!this.geoBoundary || typeof this.geoBoundary.resolveForUser !== 'function') return;
    let region: any;
    try {
      region = await this.geoBoundary.resolveForUser(userId);
    } catch {
      return;
    }
    const state = region?.stateName?.trim();
    const district = region?.districtName?.trim();
    if (!state && !district) return;
    await this.refreshPricesForLocation(state, district, options);
  }

  async refreshPricesForLocation(
    state?: string,
    district?: string,
    options?: { force?: boolean; minCooldownMs?: number },
  ): Promise<void> {
    if (!this.collector || typeof this.collector.collect !== 'function') return;
    const cleanState = state?.trim() || undefined;
    const cleanDistrict = district?.trim() || undefined;
    if (!cleanState && !cleanDistrict) return;

    const regionKey = `${(cleanState || '').toLowerCase()}:${(cleanDistrict || '').toLowerCase()}`;
    const existing = this.regionRefreshInFlight.get(regionKey);
    if (existing) {
      await existing;
      return;
    }

    const cooldownMs = options?.minCooldownMs ?? (options?.force ? 60_000 : 15 * 60_000);
    const lastRun = this.lastRegionRefreshAt.get(regionKey) ?? 0;
    if (Date.now() - lastRun < cooldownMs) {
      return;
    }

    const run = (async () => {
      try {
        let collectedCount = 0;
        if (cleanDistrict && cleanState) {
          const districtRes = await this.collect({ state: cleanState, district: cleanDistrict, limit: 100 });
          collectedCount += districtRes.stored.prices;
        }
        if (cleanState && collectedCount < 8) {
          const stateRes = await this.collect({ state: cleanState, limit: 100 });
          collectedCount += stateRes.stored.prices;
        }
        this.lastRegionRefreshAt.set(regionKey, Date.now());
        this.logger.log(
          `Location market refresh completed | state=${cleanState || 'any'} district=${cleanDistrict || 'any'} stored=${collectedCount}`,
        );
      } catch (err: any) {
        this.logger.warn(
          `Location market refresh failed | state=${cleanState || 'any'} district=${cleanDistrict || 'any'}: ${err?.message || err}`,
        );
      } finally {
        this.regionRefreshInFlight.delete(regionKey);
      }
    })();

    this.regionRefreshInFlight.set(regionKey, run);
    await run;
  }

  async ensurePricesFreshForRegion(
    userId: string,
    selection: { district?: string; state?: string },
    maxWaitMs = 5000,
  ): Promise<void> {
    if (!this.collector || typeof this.collector.collect !== 'function') return;
    let state = selection.state?.trim() || undefined;
    let district = selection.district?.trim() || undefined;
    if (!state && !district) {
      try {
        const resolved = await this.geoBoundary.resolveForUser(userId);
        state = resolved?.stateName?.trim() || undefined;
        district = resolved?.districtName?.trim() || undefined;
      } catch {
        return;
      }
    }
    if (!state && !district) return;

    const regionKey = `${(state || '').toLowerCase()}:${(district || '').toLowerCase()}`;
    let pending = this.regionRefreshInFlight.get(regionKey);
    if (!pending) {
      const existing = await this.repository.findPrices(undefined, undefined, undefined, undefined, 5, district, state);
      const hasFreshOfficial = existing.some(
        (rec) =>
          rec.source === 'data_gov_in_agmarknet' &&
          this.getFreshnessStatus(rec.date, Date.now()) === 'fresh',
      );
      if (hasFreshOfficial) return;
      pending = this.refreshPricesForLocation(state, district, { minCooldownMs: 15 * 60_000 });
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        pending.catch(() => {}),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, maxWaitMs);
          timer.unref?.();
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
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
    trendResult: {
      status: 'not_applicable' | 'updated' | 'insufficient_data' | 'failed';
      recordsUpdated: number;
      errorMessage?: string;
    };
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
        trendResult: { status: 'not_applicable', recordsUpdated: 0 },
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

    let trendResult: {
      status: 'not_applicable' | 'updated' | 'insufficient_data' | 'failed';
      recordsUpdated: number;
      errorMessage?: string;
    } = { status: 'not_applicable', recordsUpdated: 0 };
    if (prices.length) {
      try {
        const marketKeys = new Set(prices.map((price) => `${price.commodity}\u0000${price.market}`));
        let allInsufficient = true;
        for (const key of marketKeys) {
          const [commodity, market] = key.split('\u0000');
          const result = await this.aggregation.recalculateTrends(commodity, market);
          trendResult.recordsUpdated += result.recordsUpdated;
          if (result.status === 'updated') allInsufficient = false;
        }
        trendResult.status = allInsufficient ? 'insufficient_data' : 'updated';
      } catch (error: any) {
        trendResult = {
          status: 'failed',
          recordsUpdated: trendResult.recordsUpdated,
          errorMessage: 'Price records were stored, but trend calculation failed.',
        };
        this.logger.error(
          `${trendResult.errorMessage} ${error?.message || String(error)}`,
        );
      }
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
      trendResult,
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
    return this.repository.findPrices(commodity, market, startDate, endDate, limit, district, state);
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
    const records = await this.repository.findPrices(
      query.commodity, query.market, query.startDate, query.endDate, limit, district, state,
    );
    const now = Date.now();
    return records.map((record) => ({
      ...(record.toObject?.() ?? record),
      isVerified: record.isVerified === true,
      freshnessStatus: this.getFreshnessStatus(record.date, now),
    }));
  }

  async getLatestPrice(commodity: string, market: string) {
    const record = await this.repository.findLatestPrice(commodity, market);
    if (!record) return null;
    return {
      ...record.toObject(),
      isVerified: record.isVerified === true,
      freshnessStatus: this.getFreshnessStatus(record.date, Date.now()),
    };
  }

  async getForecastPriceHistory(
    query: { commodity: string; market: string; state: string; district?: string },
  ): Promise<IMarketPrice[]> {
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
      if (
        record.isVerified !== true
        || record.provenanceTier !== 'official'
        || record.isOutlier === true
      ) continue;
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
      ));
    if (candidates.length !== 1 || candidates[0].length < 31) return [];
    const selected = candidates[0];
    const latestObservedAt = selected.length ? new Date(selected[selected.length - 1].date) : undefined;
    if (
      !latestObservedAt
      || latestObservedAt.getTime() > Date.now()
      || latestObservedAt.getTime() < Date.now() - 30 * 24 * 60 * 60 * 1000
    ) {
      return [];
    }
    const firstObservedAt = new Date(selected[0].date);
    if ((latestObservedAt.getTime() - firstObservedAt.getTime()) / DAY_MS < 30) return [];
    for (let index = 1; index < selected.length; index += 1) {
      const gapDays = (new Date(selected[index].date).getTime() - new Date(selected[index - 1].date).getTime()) / DAY_MS;
      if (gapDays > 7) return [];
    }
    return selected.slice(-60);
  }

  /**
   * Resolve the requesting farmer's state when the caller did not provide one,
   * then return the same verified public market series used by forecasts.
   * Market observations are shared data and are not farmer-owned records.
   */
  async getForecastPriceHistoryForUser(
    userId: string,
    query: { commodity: string; market: string; state?: string; district?: string },
  ): Promise<IMarketPrice[]> {
    let state = query.state?.trim();
    if (!state) {
      const region = await this.geoBoundary.resolveForUser(userId);
      state = region.stateName?.trim();
    }
    if (!state) return [];
    return this.getForecastPriceHistory({ ...query, state });
  }

  private getFreshnessStatus(date: Date, now: number): 'fresh' | 'aging' | 'stale' | 'unknown' {
    const observedAt = new Date(date).getTime();
    if (!Number.isFinite(observedAt) || observedAt > now) return 'unknown';
    const ageDays = (now - observedAt) / (24 * 60 * 60 * 1000);
    if (ageDays <= 2) return 'fresh';
    if (ageDays <= 7) return 'aging';
    return 'stale';
  }

  async getArrivals(
    commodity?: string,
    market?: string,
    startDate?: Date,
    endDate?: Date,
    limit = 100,
    district?: string,
    state?: string,
  ) {
    const records = await this.repository.findArrivals(
      commodity, market, startDate, endDate, limit, district, state,
    );
    return records.map((record) => ({
      ...record.toObject(),
      arrivalAvailable: record.arrivalAvailable
        ?? (record.arrivalQty !== undefined && record.arrivalQty !== null),
      isVerified: record.isVerified === true,
    }));
  }

  async getTrends(
    commodity?: string,
    market?: string,
    period?: string,
    limit = 50,
    district?: string,
    state?: string,
  ) {
    return this.repository.findTrends(commodity, market, period, limit, district, state);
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
