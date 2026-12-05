import { Injectable, Logger } from '@nestjs/common';
import { MarketRepository } from '../repository/market.repository';
import {
  IMarketPrice,
  IMarketTrend,
  MarketPriceStats,
  MarketArrivalStats,
  TrendPeriod,
} from '../interfaces/market.interface';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * MarketAggregationService — Phase 9
 *
 * Runs MongoDB aggregation pipelines for market analytics.
 *
 * Pipelines implemented
 * ─────────────────────
 * ✔ priceStats()    — avg / min / max price for a commodity+market+date range
 * ✔ arrivalTotals() — total arrivals grouped by date for a commodity+market
 *
 * What it does NOT do
 * ────────────────────
 * ✗ No forecasting or prediction
 * ✗ No normalization
 * ✗ No persistence
 */
@Injectable()
export class MarketAggregationService {
  private readonly logger = new Logger(MarketAggregationService.name);

  constructor(private readonly repository: MarketRepository) {}

  async recalculateTrends(
    commodity: string,
    market: string,
  ): Promise<{ status: 'updated' | 'insufficient_data'; recordsUpdated: number }> {
    const records = await this.repository.findPrices(commodity, market, undefined, undefined, 5000);
    const series = new Map<string, IMarketPrice[]>();
    const now = Date.now();

    for (const record of records) {
      const observedAt = new Date(record.date).getTime();
      if (
        record.isVerified !== true ||
        record.provenanceTier !== 'official' ||
        record.isOutlier === true ||
        !Number.isFinite(observedAt) ||
        observedAt > now ||
        !Number.isFinite(record.modalPrice) ||
        record.modalPrice <= 0 ||
        record.minPrice > record.modalPrice ||
        record.modalPrice > record.maxPrice
      ) {
        continue;
      }

      const key = [
        record.state,
        record.district,
        record.variety ?? '',
        record.grade ?? '',
        record.unit,
      ].join('\u0000');
      const items = series.get(key) ?? [];
      items.push(record);
      series.set(key, items);
    }

    const trends: IMarketTrend[] = [];
    for (const observations of series.values()) {
      const byDate = new Map<string, IMarketPrice>();
      for (const observation of observations) {
        const key = new Date(observation.date).toISOString().slice(0, 10);
        const existing = byDate.get(key);
        if (!existing || observation.qualityScore > existing.qualityScore) {
          byDate.set(key, observation);
        }
      }
      const ordered = [...byDate.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([, observation]) => observation);
      if (ordered.length < 2) continue;

      const latestDate = this.startOfUtcDay(ordered[ordered.length - 1].date);
      const latestWindow = [ordered[ordered.length - 1]];
      const previousObservation = [ordered[ordered.length - 2]];
      trends.push(this.createTrend(
        ordered,
        'daily',
        latestWindow,
        previousObservation,
        latestDate,
        latestDate,
      ));

      for (const [period, days, minimum] of [
        ['weekly', 7, 3],
        ['monthly', 30, 5],
      ] as const) {
        const currentStart = new Date(latestDate.getTime() - (days - 1) * DAY_MS);
        const previousEnd = new Date(currentStart.getTime() - DAY_MS);
        const previousStart = new Date(previousEnd.getTime() - (days - 1) * DAY_MS);
        const current = ordered.filter((item) => {
          const date = this.startOfUtcDay(item.date);
          return date >= currentStart && date <= latestDate;
        });
        const previous = ordered.filter((item) => {
          const date = this.startOfUtcDay(item.date);
          return date >= previousStart && date <= previousEnd;
        });
        if (current.length < minimum || previous.length < minimum) continue;
        trends.push(this.createTrend(
          ordered,
          period,
          current,
          previous,
          currentStart,
          latestDate,
        ));
      }
    }

    if (!trends.length) return { status: 'insufficient_data', recordsUpdated: 0 };
    const recordsUpdated = await this.repository.upsertTrendBatch(trends);
    return { status: 'updated', recordsUpdated };
  }

  private createTrend(
    allObservations: IMarketPrice[],
    period: TrendPeriod,
    current: IMarketPrice[],
    previous: IMarketPrice[],
    startDate: Date,
    endDate: Date,
  ): IMarketTrend {
    const values = current.map((item) => item.modalPrice);
    const previousValues = previous.map((item) => item.modalPrice);
    const avgPrice = this.average(values);
    const previousAvgPrice = this.average(previousValues);
    const priceChangeAbs = previous.length ? avgPrice - previousAvgPrice : null;
    const priceChangePct = previousAvgPrice
      ? (priceChangeAbs! / previousAvgPrice) * 100
      : null;
    const stdDev = values.length > 1
      ? Math.sqrt(this.average(values.map((value) => (value - avgPrice) ** 2)))
      : null;
    const lastDate = this.startOfUtcDay(endDate);
    const movingAverage = (days: number, minimum: number) => {
      const start = new Date(lastDate.getTime() - (days - 1) * DAY_MS);
      const window = allObservations.filter((item) => {
        const date = this.startOfUtcDay(item.date);
        return date >= start && date <= lastDate;
      });
      return window.length >= minimum
        ? this.average(window.map((item) => item.modalPrice))
        : null;
    };

    return {
      commodity: current[0].commodity,
      market: current[0].market,
      state: current[0].state,
      district: current[0].district,
      unit: current[0].unit,
      variety: current[0].variety,
      grade: current[0].grade,
      period,
      startDate,
      endDate,
      avgPrice,
      previousAvgPrice,
      priceChangeAbs,
      priceChangePct,
      movingAverage7d: movingAverage(7, 3),
      movingAverage30d: movingAverage(30, 5),
      volatilityStdDev: stdDev,
      volatilityCvPct: avgPrice && stdDev !== null ? (stdDev / avgPrice) * 100 : null,
      minPrice: Math.min(...current.map((item) => item.minPrice)),
      maxPrice: Math.max(...current.map((item) => item.maxPrice)),
      totalArrival: null,
      observationCount: current.length,
      trendAvailable: true,
      source: [...new Set(current.map((item) => item.source))].sort().join(', '),
      computedAt: new Date(),
      trend: priceChangePct === null || Math.abs(priceChangePct) < 0.5
        ? 'stable'
        : priceChangePct > 0
          ? 'rising'
          : 'falling',
    };
  }

  private average(values: number[]): number {
    return values.reduce((total, value) => total + value, 0) / values.length;
  }

  private startOfUtcDay(value: Date): Date {
    const date = new Date(value);
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  }

  // ---------------------------------------------------------------------------
  // Price Statistics
  // ---------------------------------------------------------------------------

  /**
   * Compute average, minimum, and maximum modalPrice for a given
   * commodity and market over a date range.
   *
   * MongoDB pipeline:
   *   $match → filter by commodity, market, date range
   *   $group → compute $avg, $min, $max on modalPrice / minPrice / maxPrice
   *   $project → shape the output
   */
  async priceStats(
    commodity: string,
    market: string,
    startDate: Date,
    endDate: Date,
  ): Promise<MarketPriceStats | null> {
    this.logger.debug(
      `priceStats | commodity=${commodity} market=${market} ${startDate.toISOString().slice(0, 10)}→${endDate.toISOString().slice(0, 10)}`,
    );

    const priceModel = this.repository.getPriceModel();

    const pipeline = [
      {
        $match: {
          commodity: this.exactMatch(commodity),
          market: this.exactMatch(market),
          isVerified: true,
          provenanceTier: 'official',
          isOutlier: { $ne: true },
          date: { $gte: startDate, $lte: endDate },
        },
      },
      {
        $group: {
          _id: {
            state: '$state',
            district: '$district',
            unit: '$unit',
            variety: '$variety',
            grade: '$grade',
          },
          avgPrice: { $avg: '$modalPrice' },
          minPrice: { $min: '$minPrice' },
          maxPrice: { $max: '$maxPrice' },
          recordCount: { $sum: 1 },
        },
      },
      {
        $project: {
          _id: 0,
          state: '$_id.state',
          district: '$_id.district',
          unit: '$_id.unit',
          variety: '$_id.variety',
          grade: '$_id.grade',
          avgPrice: { $round: ['$avgPrice', 2] },
          minPrice: 1,
          maxPrice: 1,
          recordCount: 1,
        },
      },
    ];

    const results = await priceModel.aggregate(pipeline).exec();

    if (results.length !== 1) {
      this.logger.debug(`priceStats | expected one verified series, found=${results.length}`);
      return null;
    }

    const r = results[0];
    return {
      commodity,
      market,
      state: r.state,
      district: r.district,
      unit: r.unit,
      variety: r.variety,
      grade: r.grade,
      startDate,
      endDate,
      avgPrice: r.avgPrice ?? 0,
      minPrice: r.minPrice ?? 0,
      maxPrice: r.maxPrice ?? 0,
      recordCount: r.recordCount ?? 0,
    };
  }

  // ---------------------------------------------------------------------------
  // Arrival Totals
  // ---------------------------------------------------------------------------

  /**
   * Compute total arrival quantities grouped by date for a commodity+market.
   *
   * MongoDB pipeline:
   *   $match → filter by commodity, market, optional date range
   *   $group → sum arrivalQty per date
   *   $sort  → chronological order
   *   $project → shape the output
   */
  async arrivalTotals(
    commodity: string,
    market: string,
    startDate?: Date,
    endDate?: Date,
  ): Promise<MarketArrivalStats[]> {
    this.logger.debug(`arrivalTotals | commodity=${commodity} market=${market}`);

    const arrivalModel = this.repository.getArrivalModel();

    const matchStage: Record<string, any> = {
      commodity: this.exactMatch(commodity),
      market: this.exactMatch(market),
      arrivalAvailable: true,
      arrivalQty: { $ne: null },
      isVerified: true,
      provenanceTier: 'official',
    };

    if (startDate || endDate) {
      matchStage.date = {};
      if (startDate) matchStage.date.$gte = startDate;
      if (endDate) matchStage.date.$lte = endDate;
    }

    const pipeline = [
      { $match: matchStage },
      {
        $group: {
          _id: {
            date: {
              $dateToString: { format: '%Y-%m-%d', date: '$date' },
            },
            state: '$state',
            district: '$district',
            unit: '$unit',
            variety: '$variety',
          },
          totalArrival: { $sum: '$arrivalQty' },
        },
      },
      { $sort: { '_id.date': 1 as const } },
      {
        $project: {
          _id: 0,
          date: '$_id.date',
          state: '$_id.state',
          district: '$_id.district',
          unit: '$_id.unit',
          variety: '$_id.variety',
          totalArrival: 1,
        },
      },
    ] as any[];

    const results = await arrivalModel.aggregate(pipeline).exec();

    return results.map((r: any) => ({
      commodity,
      market,
      state: r.state,
      district: r.district,
      variety: r.variety,
      date: new Date(r.date),
      totalArrival: r.totalArrival ?? 0,
      unit: r.unit ?? 'Unknown',
    }));
  }

  private exactMatch(value: string): RegExp {
    const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`^${escaped}$`, 'i');
  }
}
