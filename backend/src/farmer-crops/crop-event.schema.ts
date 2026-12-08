import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema } from 'mongoose';
import { CropEventProcessingStatus, CropEventType } from './crop-event.contract';

export type CropEventDocument = HydratedDocument<CropEvent>;

@Schema({ timestamps: true, collection: 'crop_events' })
export class CropEvent {
  @Prop({ required: true }) eventId: string;
  @Prop({ required: true, enum: Object.values(CropEventType), index: true }) eventType: CropEventType;
  @Prop({ required: true, index: true }) farmerId: string;
  @Prop({ required: true, index: true }) farmerCropId: string;
  @Prop({ required: true }) sourceModule: string;
  @Prop({ required: true }) sourceRecordId: string;
  @Prop({ required: true, index: true }) occurredAt: Date;
  @Prop({ required: true, default: Date.now }) receivedAt: Date;
  @Prop({ type: MongooseSchema.Types.Mixed, required: true }) eventPayload: Record<string, unknown>;
  @Prop({ type: MongooseSchema.Types.Mixed, required: true }) evidence: Record<string, unknown>;
  @Prop({ required: true, enum: Object.values(CropEventProcessingStatus), index: true })
  processingStatus: CropEventProcessingStatus;
  @Prop({ required: true }) processingReason: string;
  @Prop({ required: true }) idempotencyKey: string;
  @Prop({ required: true, default: 1 }) schemaVersion: number;
}

export const CropEventSchema = SchemaFactory.createForClass(CropEvent);
CropEventSchema.index({ eventId: 1 }, { unique: true, name: 'uq_crop_events_event_id' });
CropEventSchema.index(
  { farmerId: 1, farmerCropId: 1, idempotencyKey: 1 },
  { unique: true, name: 'uq_crop_events_farmer_cycle_idempotency' },
);
CropEventSchema.index(
  { farmerCropId: 1, processingStatus: 1, occurredAt: -1 },
  { name: 'ix_crop_events_cycle_status_occurred' },
);
