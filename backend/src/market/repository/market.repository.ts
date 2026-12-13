import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { MarketRaw, MarketRawDocument } from '../../mongodb/market/market-raw.schema';
import { MarketPriceV2, MarketPriceV2Document } from '../../mongodb/market/market-price.schema';
import { MarketArrival, MarketArrivalDocument } from '../../mongodb/market/market-arrival.schema';
import { MarketTrend, MarketTrendDocument } from '../../mongodb/market/market-trend.schema';
import { MarketCache, MarketCacheDocument } from '../../mongodb/market/market-cache.schema';
import {
  IMarketRawRecord,
  IMarketPrice,
  IMarketArrival,
  IMarketTrend,
  IMarketCache,
} from '../interfaces/market.interface';

/**
 * MarketRepository
 *
 * Single repository for all Phase 9 MongoDB collections.
 *
 * Responsibilities
 * ─────────────────
 * ✔ Save raw, price, arrival, trend, cache records
 * ✔ Query by commodity, market, date range
 * ✔ Provide base data for aggregation queries
 * ✔ Manage cache entries (save + evict)
 *
 * Design
 * ───────
 * ✔ No business logic — pure data access
 * ✔ Chronological sort on all date-ordered queries
 * ✔ All queries are async
 */
@Injectable()
export class MarketRepository {
  private readonly logger = new Logger(MarketRepository.name);

  constructor(
    @InjectModel(MarketRaw.name)
    private readonly rawModel: Model<MarketRawDocument>,

    @InjectModel(MarketPriceV2.name)
    private readonly priceModel: Model<MarketPriceV2Document>,

    @InjectModel(MarketArrival.name)
    private readonly arrivalModel: Model<MarketArrivalDocument>,

    @InjectModel(MarketTrend.name)
    private readonly trendModel: Model<MarketTrendDocument>,

    @InjectModel(MarketCache.name)
    private readonly cacheModel: Model<MarketCacheDocument>,
  ) {}

  // ---------------------------------------------------------------------------
  // Raw Records
  // ---------------------------------------------------------------------------

  async saveRaw(data: IMarketRawRecord): Promise<MarketRaw> {
    const doc = new this.rawModel(data);
    const saved = await doc.save();
    this.logger.debug(`Saved raw record | commodity=${data.commodity} market=${data.market}`);
    return saved;
  }

  async saveRawBatch(records: IMarketRawRecord[]): Promise<number> {
    if (!records.length) return 0;
    const result = await this.rawModel.bulkWrite(records.map((record) => ({
      updateOne: {
        filter: {
          source: record.source,
          state: record.state,
          district: record.district,
          market: record.market,
          commodity: record.commodity,
          variety: record.variety ?? null,
          grade: record.grade ?? null,
          unit: record.unit,
          date: record.date,
        },
        update: { $setOnInsert: record },
        upsert: true,
      },
    })));
    const inserted = result.upsertedCount ?? 0;
    this.logger.log(`Inserted ${inserted} new immutable raw records into market_raw`);
    return inserted;
  }

  async findRaw(
    commodity?: string,
    market?: string,
    startDate?: Date,
    endDate?: Date,
    limit = 100,
  ): Promise<MarketRaw[]> {
    const filter: Record<string, any> = {};
    if (commodity) filter.commodity = this.exactMatch(commodity);
    if (market) filter.market = this.exactMatch(market);
    if (startDate || endDate) {
      filter.date = {};
      if (startDate) filter.date.$gte = startDate;
      if (endDate) filter.date.$lte = endDate;
    }
    return this.rawModel
      .find(filter)
      .sort({ date: 1 })
      .limit(limit)
      .exec();
  }

  // ---------------------------------------------------------------------------
  // Prices
  // ---------------------------------------------------------------------------

  async savePrice(data: IMarketPrice): Promise<MarketPriceV2> {
    const doc = new this.priceModel(data);
    const saved = await doc.save();
    this.logger.debug(`Saved price | commodity=${data.commodity} market=${data.market} date=${data.date.toISOString().slice(0, 10)}`);
    return saved;
  }

  async savePriceBatch(records: IMarketPrice[]): Promise<void> {
    if (!records.length) return;
    await this.priceModel.bulkWrite(records.map((record) => ({
      updateOne: {
        filter: {
          source: record.source,
          state: record.state,
          district: record.district,
          market: record.market,
          commodity: record.commodity,
          variety: record.variety ?? null,
          grade: record.grade ?? null,
          date: record.date,
        },
        update: { $set: record },
        upsert: true,
      },
    })));
    this.logger.log(`Upserted ${records.length} price records to canonical market_prices_v2`);
  }

  async countPrices(): Promise<number> {
    return this.priceModel.countDocuments().exec();
  }

  async findPrices(
    commodity?: string,
    market?: string,
    startDate?: Date,
    endDate?: Date,
    limit = 100,
    district?: string,
    state?: string,
  ): Promise<MarketPriceV2Document[]> {
    const filter: Record<string, any> = {};
    if (commodity && commodity.trim()) {
      filter.commodity = this.exactMatch(commodity.trim());
    }
    if (market && market.trim()) {
      filter.market = this.exactMatch(market.trim());
    }
    if (district && district.trim()) {
      filter.district = this.exactMatch(district.trim());
    }
    if (state && state.trim()) {
      filter.state = this.exactMatch(state.trim());
    }
    if (startDate || endDate) {
      filter.date = {};
      if (startDate) filter.date.$gte = startDate;
      if (endDate) filter.date.$lte = endDate;
    }
    const results = await this.priceModel
      .find(filter)
      .sort({ date: -1 })
      .limit(limit)
      .exec();

    // Phase 6: Never silently relax requested startDate/endDate when 0 records match;
    // return an honest empty array so callers and UI present explicit unavailable states.
    return results;
  }

  async findPricesByScope(params: {
    state?: string;
    districts?: string[];
    commodities?: string[];
    commodity?: string;
    market?: string;
    startDate?: Date;
    endDate?: Date;
    limit?: number;
  }): Promise<MarketPriceV2Document[]> {
    const filter: Record<string, any> = {};
    if (params.commodity && params.commodity.trim()) {
      filter.commodity = this.exactMatch(params.commodity.trim());
    } else if (params.commodities && params.commodities.length > 0) {
      const patterns = params.commodities
        .map((c) => c.trim())
        .filter(Boolean)
        .map((c) => new RegExp(this.escapeRegex(c), 'i'));
      if (patterns.length > 0) {
        filter.commodity = { $in: patterns };
      }
    }
    if (params.market && params.market.trim()) {
      filter.market = this.exactMatch(params.market.trim());
    }
    if (params.districts && params.districts.length > 0) {
      filter.district = {
        $in: params.districts
          .map((d) => d.trim())
          .filter(Boolean)
          .map((d) => this.exactMatch(d)),
      };
    }
    if (params.state && params.state.trim()) {
      filter.state = this.exactMatch(params.state.trim());
    }
    if (params.startDate || params.endDate) {
      filter.date = {};
      if (params.startDate) filter.date.$gte = params.startDate;
      if (params.endDate) filter.date.$lte = params.endDate;
    }
    return this.priceModel
      .find(filter)
      .sort({ date: -1 })
      .limit(params.limit ?? 100)
      .exec();
  }

  private escapeRegex(value: string) { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  private exactMatch(value: string): RegExp {
    return new RegExp(`^${this.escapeRegex(value)}$`, 'i');
  }

  async findLatestPrice(commodity: string, market: string): Promise<MarketPriceV2Document | null> {
    return this.priceModel
      .findOne({ commodity: this.exactMatch(commodity), market: this.exactMatch(market) })
      .sort({ date: -1 })
      .exec();
  }

  // ---------------------------------------------------------------------------
  // Arrivals
  // ---------------------------------------------------------------------------

  async saveArrival(data: IMarketArrival): Promise<MarketArrival> {
    const doc = new this.arrivalModel(data);
    return doc.save();
  }

  async saveArrivalBatch(records: IMarketArrival[]): Promise<void> {
    if (!records.length) return;
    await this.arrivalModel.bulkWrite(records.map((record) => ({
      updateOne: {
        filter: {
          source: record.source,
          state: record.state,
          district: record.district,
          market: record.market,
          commodity: record.commodity,
          variety: record.variety ?? null,
          date: record.date,
        },
        update: { $set: record },
        upsert: true,
      },
    })));
    this.logger.log(`Upserted ${records.length} arrival records to market_arrivals`);
  }

  async findArrivals(
    commodity?: string,
    market?: string,
    startDate?: Date,
    endDate?: Date,
    limit = 100,
    district?: string,
    state?: string,
  ): Promise<MarketArrivalDocument[]> {
    const filter: Record<string, any> = {};
    if (commodity) filter.commodity = this.exactMatch(commodity);
    if (market) filter.market = this.exactMatch(market);
    if (district) filter.district = this.exactMatch(district);
    if (state) filter.state = this.exactMatch(state);
    if (startDate || endDate) {
      filter.date = {};
      if (startDate) filter.date.$gte = startDate;
      if (endDate) filter.date.$lte = endDate;
    }
    return this.arrivalModel
      .find(filter)
      .sort({ date: 1 })
      .limit(limit)
      .exec();
  }

  // ---------------------------------------------------------------------------
  // Trends
  // ---------------------------------------------------------------------------

  async saveTrend(data: IMarketTrend): Promise<MarketTrend> {
    return this.upsertTrend(data);
  }

  async upsertTrend(data: IMarketTrend): Promise<MarketTrend> {
    const filter = {
      commodity: data.commodity,
      market: data.market,
      state: data.state,
      district: data.district,
      unit: data.unit ?? 'Unknown',
      variety: data.variety ?? null,
      grade: data.grade ?? null,
      period: data.period,
      startDate: data.startDate,
      endDate: data.endDate,
    };
    const doc = await this.trendModel.findOneAndUpdate(
      filter,
      { $set: { ...data, unit: data.unit ?? 'Unknown', variety: data.variety ?? undefined } },
      { upsert: true, new: true },
    );
    return doc as unknown as MarketTrend;
  }

  async upsertTrendBatch(trends: IMarketTrend[]): Promise<number> {
    if (!trends.length) return 0;
    await this.trendModel.bulkWrite(
      trends.map((trend) => ({
        updateOne: {
          filter: {
            commodity: trend.commodity,
            market: trend.market,
            state: trend.state,
            district: trend.district,
            unit: trend.unit ?? 'Unknown',
            variety: trend.variety ?? null,
            grade: trend.grade ?? null,
            period: trend.period,
            startDate: trend.startDate,
            endDate: trend.endDate,
          },
          update: { $set: { ...trend, unit: trend.unit ?? 'Unknown' } },
          upsert: true,
        },
      })),
    );
    this.logger.log(`Upserted ${trends.length} market trend records into market_trends`);
    return trends.length;
  }

  async clearCacheByPrefix(prefix: string): Promise<void> {
    const escaped = this.escapeRegex(prefix);
    await this.cacheModel.deleteMany({ key: new RegExp(`^${escaped}`) }).exec();
  }

  async findTrends(
    commodity?: string,
    market?: string,
    period?: string,
    limit = 50,
    district?: string,
    state?: string,
  ): Promise<MarketTrend[]> {
    const filter: Record<string, any> = {};
    if (commodity) filter.commodity = this.exactMatch(commodity);
    if (market) filter.market = this.exactMatch(market);
    if (district) filter.district = this.exactMatch(district);
    if (state) filter.state = this.exactMatch(state);
    if (period) filter.period = period;
    return this.trendModel
      .find(filter)
      .sort({ startDate: -1 })
      .limit(limit)
      .exec();
  }

  // ---------------------------------------------------------------------------
  // Cache
  // ---------------------------------------------------------------------------

  async saveCache(data: IMarketCache): Promise<MarketCache> {
    // Upsert by key
    const doc = await this.cacheModel.findOneAndUpdate(
      { key: data.key },
      data,
      { upsert: true, new: true },
    );
    return doc as unknown as MarketCache;
  }

  async getCache(key: string): Promise<MarketCache | null> {
    return this.cacheModel
      .findOne({ key, expiresAt: { $gt: new Date() } })
      .exec();
  }

  async deleteCache(key: string): Promise<void> {
    await this.cacheModel.deleteOne({ key }).exec();
  }

  // ---------------------------------------------------------------------------
  // Aggregation — raw data access for MarketAggregationService
  // ---------------------------------------------------------------------------

  getPriceModel(): Model<MarketPriceV2Document> {
    return this.priceModel;
  }

  getArrivalModel(): Model<MarketArrivalDocument> {
    return this.arrivalModel;
  }
}
