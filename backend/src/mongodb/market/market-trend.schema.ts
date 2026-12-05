import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import type { IMarketTrend, TrendDirection, TrendPeriod } from '../../market/interfaces/market.interface';

export type MarketTrendDocument = MarketTrend & Document;

/**
 * market_trends — Aggregated price trend records computed over a period.
 */
@Schema({ timestamps: true, collection: 'market_trends' })
export class MarketTrend implements IMarketTrend {
  @Prop({ required: true, index: true })
  commodity: string;

  @Prop({ required: true, index: true })
  market: string;

  @Prop({ required: true })
  state: string;

  @Prop({ required: true })
  district: string;

  @Prop({ default: 'Unknown' })
  unit?: string;

  @Prop()
  variety?: string;

  @Prop()
  grade?: string;

  @Prop({ required: true, type: String, enum: ['daily', 'weekly', 'monthly'] })
  period: TrendPeriod;

  @Prop({ required: true })
  startDate: Date;

  @Prop({ required: true })
  endDate: Date;

  @Prop({ required: true })
  avgPrice: number;

  @Prop({ type: Number, default: null })
  previousAvgPrice?: number | null;

  @Prop({ type: Number, default: null })
  priceChangeAbs?: number | null;

  @Prop({ type: Number, default: null })
  priceChangePct?: number | null;

  @Prop({ type: Number, default: null })
  movingAverage7d?: number | null;

  @Prop({ type: Number, default: null })
  movingAverage30d?: number | null;

  @Prop({ type: Number, default: null })
  volatilityStdDev?: number | null;

  @Prop({ type: Number, default: null })
  volatilityCvPct?: number | null;

  @Prop({ required: true })
  minPrice: number;

  @Prop({ required: true })
  maxPrice: number;

  @Prop({ type: Number, default: null })
  totalArrival: number | null;

  @Prop({ default: 0 })
  observationCount?: number;

  @Prop({ default: true })
  trendAvailable?: boolean;

  @Prop()
  unavailableReason?: string;

  @Prop()
  source?: string;

  @Prop()
  computedAt?: Date;

  @Prop({ required: true, type: String, enum: ['rising', 'falling', 'stable', 'insufficient_data'] })
  trend: TrendDirection;
}

export const MarketTrendSchema = SchemaFactory.createForClass(MarketTrend);

MarketTrendSchema.index({ commodity: 1, market: 1, period: 1, startDate: -1 });
MarketTrendSchema.index(
  {
    commodity: 1,
    market: 1,
    state: 1,
    district: 1,
    unit: 1,
    variety: 1,
    grade: 1,
    period: 1,
    startDate: 1,
    endDate: 1,
  },
  { unique: true },
);
