import { Injectable, Logger } from '@nestjs/common';
import {
  IMarketRawRecord,
  IMarketPrice,
  IMarketArrival,
  RawMarketInput,
} from '../interfaces/market.interface';
import { INTEGRATION_CONSTANTS } from '../../integrations/common/integration.constants';

/**
 * MarketNormalizationService — Phase 9
 *
 * Transforms raw market records into normalized, consistent domain objects.
 *
 * Algorithms used
 * ────────────────
 * ✔ HashMap lookup tables — O(1) commodity, market, and unit normalization
 * ✔ Date normalization — standardize to UTC midnight
 * ✔ Price normalization — ensure numeric types and non-negative values
 *
 * What it does NOT do
 * ────────────────────
 * ✗ No validation (that belongs to MarketQualityService)
 * ✗ No prediction or analytics
 * ✗ No persistence
 */
@Injectable()
export class MarketNormalizationService {
  private readonly logger = new Logger(MarketNormalizationService.name);

  // ---------------------------------------------------------------------------
  // HashMaps — O(1) normalization lookups
  // ---------------------------------------------------------------------------

  /** Commodity name normalization map (preserves distinct identities e.g. Paddy vs Rice) */
  private readonly commodityMap = new Map<string, string>([
    ['paddy', 'Paddy'],
    ['rice', 'Rice'],
    ['chawal', 'Rice'],
    ['wheat', 'Wheat'],
    ['gehun', 'Wheat'],
    ['maize', 'Maize'],
    ['corn', 'Maize'],
    ['makka', 'Maize'],
    ['jowar', 'Sorghum'],
    ['bajra', 'Pearl Millet'],
    ['ragi', 'Finger Millet'],
    ['tomato', 'Tomato'],
    ['tamatar', 'Tomato'],
    ['onion', 'Onion'],
    ['pyaaz', 'Onion'],
    ['kanda', 'Onion'],
    ['potato', 'Potato'],
    ['aloo', 'Potato'],
    ['arhar', 'Tur Dal'],
    ['tur', 'Tur Dal'],
    ['tur dal', 'Tur Dal'],
    ['moong', 'Moong Dal'],
    ['moong dal', 'Moong Dal'],
    ['urad', 'Urad Dal'],
    ['urad dal', 'Urad Dal'],
    ['masoor', 'Masoor Dal'],
    ['soyabean', 'Soyabean'],
    ['soybean', 'Soyabean'],
    ['groundnut', 'Groundnut'],
    ['mungfali', 'Groundnut'],
    ['cotton', 'Cotton'],
    ['kapas', 'Cotton'],
    ['sugarcane', 'Sugarcane'],
    ['ganna', 'Sugarcane'],
    ['banana', 'Banana'],
    ['kela', 'Banana'],
  ]);


  /** Unit normalization map */
  private readonly unitMap = new Map<string, string>([
    ['qtl', 'Quintal'],
    ['quintal', 'Quintal'],
    ['q', 'Quintal'],
    ['kg', 'Kilogram'],
    ['kilogram', 'Kilogram'],
    ['kilograms', 'Kilogram'],
    ['ton', 'Tonne'],
    ['tonne', 'Tonne'],
    ['mt', 'Tonne'],
    ['metric ton', 'Tonne'],
    ['gm', 'Gram'],
    ['gram', 'Gram'],
    ['grams', 'Gram'],
    ['bag', 'Bag'],
    ['bags', 'Bag'],
    ['bale', 'Bale'],
    ['bales', 'Bale'],
    ['piece', 'Piece'],
    ['pieces', 'Piece'],
    ['dozen', 'Dozen'],
  ]);

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  /**
   * Normalize a batch of raw market records.
   * Returns both normalized prices and arrival records.
   */
  normalizeBatch(rawRecords: IMarketRawRecord[]): {
    prices: IMarketPrice[];
    arrivals: IMarketArrival[];
  } {
    const prices: IMarketPrice[] = [];
    const arrivals: IMarketArrival[] = [];
    const now = new Date();

    // Sort chronologically before processing
    const sorted = [...rawRecords].sort(
      (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime(),
    );

    for (const raw of sorted) {
      if (
        !Number.isFinite(Number(raw.minPrice)) ||
        !Number.isFinite(Number(raw.maxPrice)) ||
        !Number.isFinite(Number(raw.modalPrice)) ||
        Number(raw.minPrice) <= 0 ||
        Number(raw.maxPrice) <= 0 ||
        Number(raw.modalPrice) <= 0 ||
        Number(raw.minPrice) > Number(raw.maxPrice) ||
        Number(raw.modalPrice) < Number(raw.minPrice) ||
        Number(raw.modalPrice) > Number(raw.maxPrice)
      ) {
        this.logger.warn(
          `Skipping invalid market price record for ${raw.commodity} @ ${raw.market}: negative or disordered price`,
        );
        continue;
      }

      const price = this.normalizeToPrice(raw, now);
      if (price) prices.push(price);

      if (raw.arrivalQty !== undefined && raw.arrivalQty !== null && Number(raw.arrivalQty) >= 0) {
        arrivals.push(this.normalizeToArrival(raw));
      }
    }

    this.logger.log(
      `Normalized ${rawRecords.length} raw records → ${prices.length} prices, ${arrivals.length} arrivals`,
    );

    return { prices, arrivals };
  }

  /**
   * Normalize a single raw market input (for pipeline use).
   */
  normalizeRecord(input: RawMarketInput): IMarketPrice {
    return {
      commodity: this.normalizeCommodity(input.commodity),
      market: this.normalizeMarket(input.market),
      district: input.district,
      state: input.state,
      date: this.normalizeDate(input.date),
      minPrice: this.normalizePrice(input.minPrice),
      maxPrice: this.normalizePrice(input.maxPrice),
      modalPrice: this.normalizePrice(input.modalPrice),
      unit: this.normalizeUnit(input.unit),
      source: input.source,
      sourceUrl: input.sourceUrl,
      retrievedAt: input.retrievedAt,
      normalizedAt: new Date(),
      qualityScore: 100,
      variety: input.variety,
      grade: input.grade,
    };
  }

  /**
   * Normalize a commodity name using the HashMap.
   * Falls back to Title Case of the original if no mapping found.
   */
  normalizeCommodity(raw: string): string {
    const key = raw.toLowerCase().trim();
    return this.commodityMap.get(key) ?? this.toTitleCase(raw);
  }

  /**
   * Normalize a market name using the HashMap.
   * Falls back to Title Case of the original if no mapping found.
   */
  normalizeMarket(raw: string): string {
    const key = raw.toLowerCase().trim();
    return this.toTitleCase(raw);
  }

  /**
   * Normalize a unit string using the HashMap.
   * Preserves original unit string when unrecognized instead of assuming Quintal.
   */
  normalizeUnit(raw: string): string {
    const trimmed = (raw ?? '').trim();
    if (!trimmed) return 'Unknown';
    const key = trimmed.toLowerCase();
    return this.unitMap.get(key) ?? trimmed;
  }

  /**
   * Normalize a date to UTC midnight.
   */
  normalizeDate(raw: string | Date): Date {
    const d = raw instanceof Date ? raw : new Date(raw);
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  }

  /**
   * Normalize a validated positive price value; rejects zero, negative, or non-finite values.
   */
  normalizePrice(raw: number): number {
    const val = Number(raw);
    if (!Number.isFinite(val) || val <= 0) {
      throw new RangeError(`Invalid market price (${raw}): non-positive or non-finite values are rejected.`);
    }
    return Math.round(val * 100) / 100;
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  private normalizeToPrice(raw: IMarketRawRecord, normalizedAt: Date): IMarketPrice {
    return {
      commodity: this.normalizeCommodity(raw.commodity),
      market: this.normalizeMarket(raw.market),
      district: String(raw.district).trim(),
      state: String(raw.state).trim(),
      date: this.normalizeDate(raw.date),
      minPrice: this.normalizePrice(raw.minPrice),
      maxPrice: this.normalizePrice(raw.maxPrice),
      modalPrice: this.normalizePrice(raw.modalPrice),
      unit: this.normalizeUnit(raw.unit),
      rawUnit: raw.rawUnit ?? raw.unit,
      source: raw.source ?? INTEGRATION_CONSTANTS.PROVIDERS.AGMARKNET,
      sourceUrl: raw.sourceUrl,
      sourceRecordId: raw.sourceRecordId,
      provenanceTier: raw.provenanceTier,
      isVerified: raw.isVerified === true,
      retrievedAt: raw.providerFetchedAt ?? raw.collectedAt,
      normalizedAt,
      qualityScore: raw.isOutlier ? 60 : 100,
      isOutlier: raw.isOutlier ?? false,
      outlierReason: raw.outlierReason,
      variety: raw.variety,
      grade: raw.grade,
    };
  }

  private normalizeToArrival(raw: IMarketRawRecord): IMarketArrival {
    return {
      commodity: this.normalizeCommodity(raw.commodity),
      market: this.normalizeMarket(raw.market),
      district: String(raw.district).trim(),
      state: String(raw.state).trim(),
      date: this.normalizeDate(raw.date),
      arrivalQty: Math.max(0, raw.arrivalQty ?? 0),
      arrivalAvailable: true,
      unit: this.normalizeUnit(raw.arrivalUnit ?? ''),
      source: raw.source ?? INTEGRATION_CONSTANTS.PROVIDERS.AGMARKNET,
      sourceUrl: raw.sourceUrl,
      provenanceTier: raw.provenanceTier,
      isVerified: raw.isVerified === true,
      retrievedAt: raw.providerFetchedAt ?? raw.collectedAt,
      variety: raw.variety,
    };
  }

  private toTitleCase(s: string): string {
    return s
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  }
}
