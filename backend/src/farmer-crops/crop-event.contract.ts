import { BadRequestException } from '@nestjs/common';

export enum CropEventType {
  CROP_CONDITION_RECORDED = 'CROP_CONDITION_RECORDED',
  HARVEST_SIGNAL_RECEIVED = 'HARVEST_SIGNAL_RECEIVED',
}

export enum CropEventProcessingStatus {
  RECEIVED = 'RECEIVED',
  IGNORED = 'IGNORED',
  AWAITING_REVIEW = 'AWAITING_REVIEW',
  FAILED = 'FAILED',
}

export interface CropEventEnvelope {
  eventId: string;
  eventType: CropEventType;
  farmerId: string;
  farmerCropId: string;
  sourceModule: string;
  sourceRecordId: string;
  occurredAt: Date;
  receivedAt: Date;
  eventPayload: Record<string, unknown>;
  evidence: Record<string, unknown>;
  processingStatus: CropEventProcessingStatus;
  processingReason: string;
  idempotencyKey: string;
  schemaVersion: number;
}

const SUPPORTED_EVENT_TYPES = new Set<string>(Object.values(CropEventType));
const SUPPORTED_STATUSES = new Set<string>(Object.values(CropEventProcessingStatus));

export function validateCropEventEnvelope(value: unknown): asserts value is CropEventEnvelope {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BadRequestException('Crop event must be an object.');
  }

  const event = value as Record<string, unknown>;
  for (const field of ['eventId', 'farmerId', 'farmerCropId', 'sourceModule', 'sourceRecordId', 'idempotencyKey']) {
    if (typeof event[field] !== 'string' || !event[field].trim()) {
      throw new BadRequestException(`Crop event is missing ${field}.`);
    }
  }

  if (!SUPPORTED_EVENT_TYPES.has(String(event.eventType))) {
    throw new BadRequestException('Crop event type is not supported.');
  }
  if (!SUPPORTED_STATUSES.has(String(event.processingStatus))) {
    throw new BadRequestException('Crop event processing status is not supported.');
  }
  if (event.schemaVersion !== 1) {
    throw new BadRequestException('Crop event schema version is not supported.');
  }
  if (!(event.occurredAt instanceof Date) || Number.isNaN(event.occurredAt.getTime())) {
    throw new BadRequestException('Crop event occurredAt must be a valid date.');
  }
  if (!(event.receivedAt instanceof Date) || Number.isNaN(event.receivedAt.getTime())) {
    throw new BadRequestException('Crop event receivedAt must be a valid date.');
  }
  if (!event.eventPayload || typeof event.eventPayload !== 'object' || Array.isArray(event.eventPayload)) {
    throw new BadRequestException('Crop event eventPayload must be an object.');
  }
  if (!event.evidence || typeof event.evidence !== 'object' || Array.isArray(event.evidence)) {
    throw new BadRequestException('Crop event evidence must be an object.');
  }
}
