import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { MarketCollector } from '../collectors/market/market.collector';
import { MarketNormalizationService } from './normalization/market-normalization.service';
import { MarketQualityService } from './quality/market-quality.service';
import { MarketRepository } from './repository/market.repository';
import { MarketAggregationService } from './aggregation/market-aggregation.service';
import { COLLECTOR_CONSTANTS } from '../collectors/common/collector.constants';
import { GeoBoundaryService } from '../geoboundary/geoboundary.service';
import { EventBusService } from '../common/events/event-bus.service';
import {
  classifyDataTier,
  getNearbyDistrictsFor,
  isUsableRegionText,
  MarketDataTier,
  MarketMatchScope,
  matchRegisteredCrop,
  NearbyDistrictCandidate,
  normalizeRegionToken,
} from './market-region.helper';
import {
  MarketCollectParams,
  IMarketRawRecord,
  IMarketPrice,
  MarketValidationResult,
  MarketPriceStats,
  MarketArrivalStats,
} from './interfaces/market.interface';

const DAY_MS = 24 * 60 * 60 * 1000;
const CACHE_WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT_COOLDOWN_MS = 10 * 60 * 1000;

export type RegionAcquisitionOutcome =
  | 'live_refreshed'
  | 'cached_hit'
  | 'credentials_missing'
  | 'rate_limited'
  | 'provider_unavailable'
  | 'empty_provider_response';

export interface RegionAcquisitionState {
  provider: string;
  configured: boolean;
  lastAttemptAt?: string;
  lastSuccessAt?: string;
  lastResult: RegionAcquisitionOutcome;
  lastError?: string | null;
  lastFetchedCount?: number;
  rateLimitedUntil?: number;
}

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
  private readonly regionAcquisitionState = new Map<string, RegionAcquisitionState>();

  constructor(
    private readonly collector: MarketCollector,
    private readonly normalization: MarketNormalizationService,
    private readonly quality: MarketQualityService,
    private readonly repository: MarketRepository,
    private readonly aggregation: MarketAggregationService,
    private readonly geoBoundary: GeoBoundaryService,
    @Optional() private readonly eventBus?: EventBusService,
    @Optional() private readonly dataSource?: DataSource,
    @Optional() private readonly configService?: ConfigService,
  ) {}

  private getProviderConfigSnapshot(): { provider: string; configured: boolean; reason?: string } {
    const source = (
      this.configService?.get<string>('MARKET_DATA_SOURCE') ??
      process.env.MARKET_DATA_SOURCE ??
      ''
    ).trim();
    if (!source) {
      return {
        provider: 'unconfigured',
        configured: false,
        reason: 'MARKET_DATA_SOURCE is not configured.',
      };
    }
    if (source === 'data-gov-in') {
      const key = (
        this.configService?.get<string>('DATA_GOV_IN_API_KEY') ??
        process.env.DATA_GOV_IN_API_KEY ??
        ''
      ).trim();
      const validKey = Boolean(key) && key !== 'your_data_gov_in_api_key_here';
      return {
        provider: source,
        configured: validKey,
        reason: validKey ? undefined : 'DATA_GOV_IN_API_KEY is missing or set to a placeholder.',
      };
    }
    return { provider: source, configured: true };
  }

  async getRegisteredCropsForUser(userId: string): Promise<string[]> {
    if (!this.dataSource || typeof this.dataSource.query !== 'function') return [];
    try {
      const rows = await this.dataSource.query(
        `SELECT DISTINCT c.crop_name AS "cropName"
           FROM farmer_crops fc
           JOIN farmer_land_parcels lp ON lp.id = fc.parcel_id
           JOIN farmer_profiles fp ON fp.id = lp.farmer_profile_id
           JOIN crops c ON c.id = fc.crop_id
          WHERE fp.user_id = $1
            AND LOWER(COALESCE(fc.status::text, 'active')) <> 'failed'
            AND c.crop_name IS NOT NULL
          ORDER BY c.crop_name ASC`,
        [userId],
      );
      return Array.isArray(rows)
        ? rows.map((r: any) => String(r.cropName || '').trim()).filter(Boolean)
        : [];
    } catch (err: any) {
      this.logger.warn(`Could not read registered crops for user=${userId}: ${err?.message || err}`);
      return [];
    }
  }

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
    const state = isUsableRegionText(region?.stateName) ? region.stateName.trim() : undefined;
    const district = isUsableRegionText(region?.districtName) ? region.districtName.trim() : undefined;
    if (!state && !district) return;
    const commodities = await this.getRegisteredCropsForUser(userId);
    await this.refreshPricesForLocation(state, district, { ...options, commodities });
  }

  async refreshPricesForLocation(
    state?: string,
    district?: string,
    options?: { force?: boolean; minCooldownMs?: number; commodities?: string[] },
  ): Promise<void> {
    if (!this.collector || typeof this.collector.collect !== 'function') return;
    const cleanState = isUsableRegionText(state) ? state.trim() : undefined;
    const cleanDistrict = isUsableRegionText(district) ? district.trim() : undefined;
    if (!cleanState && !cleanDistrict) return;

    const regionKey = `${(cleanState || '').toLowerCase()}:${(cleanDistrict || '').toLowerCase()}`;
    const existing = this.regionRefreshInFlight.get(regionKey);
    if (existing) {
      await existing;
      return;
    }

    const prevState = this.regionAcquisitionState.get(regionKey);
    if (prevState?.rateLimitedUntil && Date.now() < prevState.rateLimitedUntil) {
      return;
    }

    const cooldownMs = options?.minCooldownMs ?? (options?.force ? 60_000 : CACHE_WINDOW_MS);
    const lastRun = this.lastRegionRefreshAt.get(regionKey) ?? 0;
    if (Date.now() - lastRun < cooldownMs) {
      return;
    }

    const providerSnapshot = this.getProviderConfigSnapshot();
    if (!providerSnapshot.configured) {
      this.regionAcquisitionState.set(regionKey, {
        provider: providerSnapshot.provider,
        configured: false,
        lastAttemptAt: new Date().toISOString(),
        lastResult: 'credentials_missing',
        lastError: providerSnapshot.reason ?? 'Market data provider credentials missing.',
      });
      this.lastRegionRefreshAt.set(regionKey, Date.now());
      return;
    }

    const commodities = [...new Set((options?.commodities ?? []).map((c) => c.trim()).filter(Boolean))].slice(0, 5);
    const run = (async () => {
      const attemptIso = new Date().toISOString();
      let collectedCount = 0;
      let anySuccess = false;
      let lastError: string | null = null;
      let rateLimited = false;

      const sleepDelay = (ms: number) => new Promise((r) => setTimeout(r, ms));
      const runCollect = async (collectParams: MarketCollectParams) => {
        const res = await this.collect(collectParams);
        if (res.collectionResult.status === COLLECTOR_CONSTANTS.STATUS.SUCCESS) {
          anySuccess = true;
          collectedCount += res.stored.prices;
        } else if (res.collectionResult.errorMessage) {
          lastError = res.collectionResult.errorMessage;
          if (/429|rate limit|too many requests/i.test(lastError)) {
            rateLimited = true;
          }
        }
        return res;
      };

      try {
        if (cleanDistrict && cleanState) {
          await runCollect({ state: cleanState, district: cleanDistrict, limit: 100 });
        }

        // Targeted crop acquisition for farmer-registered crops within state when district returns sparse/partial data
        if (cleanState && commodities.length > 0 && !rateLimited) {
          for (const cropName of commodities) {
            await sleepDelay(200);
            await runCollect({ state: cleanState, commodity: cropName, limit: 40 });
            if (rateLimited) break;
          }
        }

        if (cleanState && collectedCount < 8 && !rateLimited) {
          await sleepDelay(200);
          await runCollect({ state: cleanState, limit: 100 });
        }

        const nowMs = Date.now();
        this.lastRegionRefreshAt.set(regionKey, nowMs);
        const outcome: RegionAcquisitionOutcome = rateLimited
          ? 'rate_limited'
          : anySuccess
            ? collectedCount > 0
              ? 'live_refreshed'
              : 'empty_provider_response'
            : 'provider_unavailable';

        this.regionAcquisitionState.set(regionKey, {
          provider: providerSnapshot.provider,
          configured: true,
          lastAttemptAt: attemptIso,
          lastSuccessAt: anySuccess ? new Date(nowMs).toISOString() : prevState?.lastSuccessAt,
          lastResult: outcome,
          lastError,
          lastFetchedCount: collectedCount,
          rateLimitedUntil: rateLimited ? nowMs + RATE_LIMIT_COOLDOWN_MS : undefined,
        });

        if (typeof this.repository?.saveCache === 'function') {
          await this.repository
            .saveCache({
              key: `market:region-refresh:${regionKey}`,
              data: JSON.stringify({
                outcome,
                collectedCount,
                commodities,
                provider: providerSnapshot.provider,
                lastError,
              }),
              source: providerSnapshot.provider,
              expiresAt: new Date(nowMs + CACHE_WINDOW_MS),
            })
            .catch(() => {});
        }

        this.logger.log(
          `Location market refresh completed | state=${cleanState || 'any'} district=${cleanDistrict || 'any'} crops=${commodities.join(',') || 'all'} stored=${collectedCount} outcome=${outcome}`,
        );
      } catch (err: any) {
        const msg = err?.message || String(err);
        this.regionAcquisitionState.set(regionKey, {
          provider: providerSnapshot.provider,
          configured: true,
          lastAttemptAt: attemptIso,
          lastSuccessAt: prevState?.lastSuccessAt,
          lastResult: /429|rate limit/i.test(msg) ? 'rate_limited' : 'provider_unavailable',
          lastError: msg,
        });
        this.logger.warn(
          `Location market refresh failed | state=${cleanState || 'any'} district=${cleanDistrict || 'any'}: ${msg}`,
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
    selection: { district?: string; state?: string; commodities?: string[]; force?: boolean },
    maxWaitMs = 5000,
  ): Promise<void> {
    if (!this.collector || typeof this.collector.collect !== 'function') return;
    let state = isUsableRegionText(selection.state) ? selection.state.trim() : undefined;
    let district = isUsableRegionText(selection.district) ? selection.district.trim() : undefined;
    if (!state && !district) {
      try {
        const resolved = await this.geoBoundary.resolveForUser(userId);
        state = isUsableRegionText(resolved?.stateName) ? resolved.stateName.trim() : undefined;
        district = isUsableRegionText(resolved?.districtName) ? resolved.districtName.trim() : undefined;
      } catch {
        return;
      }
    }
    if (!state && !district) return;

    const regionKey = `${(state || '').toLowerCase()}:${(district || '').toLowerCase()}`;
    let pending = this.regionRefreshInFlight.get(regionKey);
    if (!pending) {
      if (!selection.force) {
        if (typeof this.repository?.getCache === 'function') {
          const cachedPass = await this.repository.getCache(`market:region-refresh:${regionKey}`).catch(() => null);
          if (cachedPass) return;
        }
        const existing = await this.repository.findPrices(undefined, undefined, undefined, undefined, 5, district, state);
        const hasFreshLive = existing.some(
          (rec) =>
            rec.provenanceTier === 'official' &&
            this.getFreshnessStatus(rec.date, Date.now()) === 'fresh',
        );
        if (hasFreshLive) return;
      }
      const commodities = selection.commodities ?? (await this.getRegisteredCropsForUser(userId));
      pending = this.refreshPricesForLocation(state, district, {
        force: selection.force,
        minCooldownMs: selection.force ? 10_000 : CACHE_WINDOW_MS,
        commodities,
      });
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
    collectionResult: { status: string; provider?: string; errorMessage?: string; recordsCollected: number; durationMs: number };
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
        collectionResult: {
          status: collectionResult.status,
          provider: collectionResult.provider,
          errorMessage: collectionResult.errorMessage,
          recordsCollected: 0,
          durationMs: collectionResult.durationMs,
        },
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
        provider: collectionResult.provider,
        errorMessage: collectionResult.errorMessage,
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
    return records.map((record) => {
      const obj = record.toObject?.() ?? record;
      return {
        ...obj,
        isVerified: obj.isVerified === true,
        freshnessStatus: this.getFreshnessStatus(obj.date, now),
        dataTier: classifyDataTier(obj.date, obj.retrievedAt, now, CACHE_WINDOW_MS),
        arrivalAvailable: obj.arrivalQty !== undefined && obj.arrivalQty !== null,
      };
    });
  }

  async getPersonalizedMarketForUser(
    userId: string,
    options: {
      commodity?: string;
      district?: string;
      state?: string;
      includeNearby?: boolean;
      cropOnly?: boolean;
      refresh?: boolean;
      limit?: number;
    } = {},
  ) {
    const resolved = await this.geoBoundary.resolveForUser(userId, {
      state: isUsableRegionText(options.state) ? options.state : undefined,
      district: isUsableRegionText(options.district) ? options.district : undefined,
    });
    const state = isUsableRegionText(options.state)
      ? options.state.trim()
      : isUsableRegionText(resolved?.stateName)
        ? resolved.stateName.trim()
        : undefined;
    const district = isUsableRegionText(options.district)
      ? options.district.trim()
      : isUsableRegionText(resolved?.districtName)
        ? resolved.districtName.trim()
        : undefined;
    const taluk = isUsableRegionText(resolved?.talukName) ? resolved.talukName.trim() : undefined;
    const village = isUsableRegionText(resolved?.villageName) ? resolved.villageName.trim() : undefined;

    const registeredCrops = await this.getRegisteredCropsForUser(userId);
    const includeNearby = options.includeNearby !== false;
    const nearbyDistricts: NearbyDistrictCandidate[] = includeNearby
      ? getNearbyDistrictsFor(state, district, resolved?.latitude, resolved?.longitude)
      : [];
    const limit = Math.min(Math.max(options.limit ?? 60, 1), 200);
    const targetCommodity = options.commodity?.trim() || undefined;

    const regionKey = `${(state || '').toLowerCase()}:${(district || '').toLowerCase()}`;
    const hadRecentPass =
      Boolean(this.lastRegionRefreshAt.get(regionKey)) &&
      Date.now() - (this.lastRegionRefreshAt.get(regionKey) ?? 0) < CACHE_WINDOW_MS;

    await this.ensurePricesFreshForRegion(
      userId,
      {
        state,
        district,
        commodities: targetCommodity ? [targetCommodity] : registeredCrops,
        force: options.refresh === true,
      },
      5000,
    ).catch(() => {});

    const queryByScope = async (params: {
      state?: string;
      districts?: string[];
      commodities?: string[];
      commodity?: string;
      limit: number;
    }) => {
      if (typeof this.repository?.findPricesByScope === 'function') {
        return this.repository.findPricesByScope(params);
      }
      return this.repository.findPrices(
        params.commodity,
        undefined,
        undefined,
        undefined,
        params.limit,
        params.districts?.[0],
        params.state,
      );
    };

    const districtRows = await queryByScope({
      state,
      districts: district ? [district] : undefined,
      commodity: targetCommodity,
      limit,
    });

    const nearbyNames = nearbyDistricts.map((n) => n.district);
    const nearbyRows =
      includeNearby && nearbyNames.length > 0
        ? await queryByScope({
            state,
            districts: nearbyNames,
            commodity: targetCommodity,
            commodities: !targetCommodity && registeredCrops.length ? registeredCrops : undefined,
            limit,
          })
        : [];

    const stateCropRows =
      state && (registeredCrops.length > 0 || targetCommodity || districtRows.length < 5)
        ? await queryByScope({
            state,
            commodity: targetCommodity,
            commodities: !targetCommodity && registeredCrops.length ? registeredCrops : undefined,
            limit,
          })
        : [];

    const normDistrict = normalizeRegionToken(district);
    const nearbyMap = new Map<string, NearbyDistrictCandidate>(
      nearbyDistricts.map((n) => [normalizeRegionToken(n.district), n]),
    );
    const now = Date.now();
    const dedup = new Map<string, any>();

    const ingestRows = (rows: any[]) => {
      for (const rawDoc of rows) {
        const obj = rawDoc?.toObject?.() ?? rawDoc;
        if (!obj || obj.isOutlier === true) continue;
        const key = String(
          obj.sourceRecordId ||
            `${normalizeRegionToken(obj.source)}|${normalizeRegionToken(obj.state)}|${normalizeRegionToken(obj.district)}|${normalizeRegionToken(obj.market)}|${normalizeRegionToken(obj.commodity)}|${obj.variety ?? ''}|${new Date(obj.date).toISOString().slice(0, 10)}`,
        );
        if (dedup.has(key)) continue;

        const recDistNorm = normalizeRegionToken(obj.district);
        const nearbyInfo = nearbyMap.get(recDistNorm);
        let matchScope: MarketMatchScope = 'other';
        if (normDistrict && recDistNorm === normDistrict) {
          matchScope = 'district';
        } else if (nearbyInfo) {
          matchScope = 'nearby';
        } else if (state && normalizeRegionToken(obj.state) === normalizeRegionToken(state)) {
          matchScope = 'state';
        }

        const cropMatch = matchRegisteredCrop(obj.commodity, registeredCrops);
        if (options.cropOnly && registeredCrops.length > 0 && !cropMatch.matched) {
          continue;
        }

        const freshnessStatus = this.getFreshnessStatus(obj.date, now);
        const dataTier: MarketDataTier = classifyDataTier(obj.date, obj.retrievedAt, now, CACHE_WINDOW_MS);
        const arrivalAvailable = obj.arrivalQty !== undefined && obj.arrivalQty !== null;

        dedup.set(key, {
          ...obj,
          isVerified: obj.isVerified === true,
          freshnessStatus,
          dataTier,
          matchScope,
          distanceKm: matchScope === 'district' ? 0 : (nearbyInfo?.approxDistanceKm ?? null),
          matchesRegisteredCrop: cropMatch.matched,
          matchedCrop: cropMatch.matchedCrop,
          arrivalAvailable,
        });
      }
    };

    ingestRows(districtRows);
    ingestRows(nearbyRows);
    ingestRows(stateCropRows);

    const scopeWeight: Record<MarketMatchScope, number> = {
      district: 0,
      nearby: 1,
      state: 2,
      other: 3,
    };

    const sorted = Array.from(dedup.values())
      .sort((a, b) => {
        if (a.matchesRegisteredCrop !== b.matchesRegisteredCrop) {
          return a.matchesRegisteredCrop ? -1 : 1;
        }
        if (scopeWeight[a.matchScope as MarketMatchScope] !== scopeWeight[b.matchScope as MarketMatchScope]) {
          return scopeWeight[a.matchScope as MarketMatchScope] - scopeWeight[b.matchScope as MarketMatchScope];
        }
        return new Date(b.date).getTime() - new Date(a.date).getTime();
      })
      .slice(0, limit);

    const acq = this.regionAcquisitionState.get(regionKey);
    const providerSnap = this.getProviderConfigSnapshot();
    const hasLive = sorted.some((r) => r.dataTier === 'live');
    const hasCachedFresh = sorted.some((r) => r.dataTier === 'cached');
    const deliveryMode: 'live' | 'cached' | 'historical_fallback' = hasLive
      ? 'live'
      : hasCachedFresh || (hadRecentPass && sorted.length > 0)
        ? 'cached'
        : 'historical_fallback';

    return {
      location: {
        state: state || null,
        district: district || null,
        taluk: taluk || null,
        village: village || null,
        source: resolved?.source || 'profile-authoritative',
        provider: resolved?.provider || null,
        nearbyDistricts,
      },
      registeredCrops,
      acquisition: {
        provider: acq?.provider ?? providerSnap.provider,
        configured: acq?.configured ?? providerSnap.configured,
        deliveryMode,
        liveRefreshAttempted: Boolean(acq?.lastAttemptAt),
        liveRefreshSucceeded: acq?.lastResult === 'live_refreshed' || acq?.lastResult === 'empty_provider_response',
        outcome: acq?.lastResult ?? (providerSnap.configured ? (hadRecentPass ? 'cached_hit' : 'empty_provider_response') : 'credentials_missing'),
        lastAttemptAt: acq?.lastAttemptAt ?? null,
        lastSuccessAt: acq?.lastSuccessAt ?? null,
        lastError: acq?.lastError ?? providerSnap.reason ?? null,
      },
      summary: {
        totalReturned: sorted.length,
        districtMatches: sorted.filter((r) => r.matchScope === 'district').length,
        nearbyMatches: sorted.filter((r) => r.matchScope === 'nearby').length,
        stateMatches: sorted.filter((r) => r.matchScope === 'state').length,
        cropMatches: sorted.filter((r) => r.matchesRegisteredCrop).length,
        liveCount: sorted.filter((r) => r.dataTier === 'live').length,
        cachedCount: sorted.filter((r) => r.dataTier === 'cached').length,
        historicalCount: sorted.filter((r) => r.dataTier === 'historical').length,
      },
      prices: sorted,
    };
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
