import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { IMarketArrival } from '../../market/interfaces/market.interface';

export type MarketArrivalDocument = MarketArrival & Document;

/**
 * market_arrivals — Daily arrival quantities per commodity per market.
 */
@Schema({ timestamps: true, collection: 'market_arrivals' })
export class MarketArrival implements IMarketArrival {
  @Prop({ required: true, index: true })
  commodity: string;

  @Prop({ required: true, index: true })
  market: string;

  @Prop({ required: true })
  district: string;

  @Prop({ required: true })
  state: string;

  @Prop({ required: true, index: true })
  date: Date;

  @Prop({ type: Number, default: null })
  arrivalQty: number | null;

  @Prop()
  arrivalAvailable?: boolean;

  @Prop({ default: 'Unknown' })
  unit: string;

  @Prop({ required: true })
  source: string;

  @Prop()
  sourceUrl?: string;

  @Prop()
  provenanceTier?: 'official' | 'secondary_provider' | 'historical_snapshot' | 'development_mock' | 'unverified';

  @Prop()
  isVerified?: boolean;

  @Prop()
  retrievedAt?: Date;

  @Prop()
  variety?: string;
}

export const MarketArrivalSchema = SchemaFactory.createForClass(MarketArrival);

MarketArrivalSchema.index({ commodity: 1, market: 1, date: -1 });
MarketArrivalSchema.index(
  { source: 1, state: 1, market: 1, commodity: 1, variety: 1, date: 1 },
  { unique: true, partialFilterExpression: { source: 'mandi_api' } },
);
MarketArrivalSchema.index(
  { source: 1, state: 1, district: 1, market: 1, commodity: 1, variety: 1, date: 1 },
  { unique: true, partialFilterExpression: { source: 'data_gov_in_agmarknet' } },
);
