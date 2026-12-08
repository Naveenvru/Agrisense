import { BadRequestException } from '@nestjs/common';
import {
  CropEventEnvelope,
  CropEventProcessingStatus,
  CropEventType,
  validateCropEventEnvelope,
} from './crop-event.contract';

function validEnvelope(): CropEventEnvelope {
  return {
    eventId: 'c3b09a7e-9a91-441a-a266-56b837a151a4',
    eventType: CropEventType.CROP_CONDITION_RECORDED,
    farmerId: 'farmer-1',
    farmerCropId: 'crop-cycle-1',
    sourceModule: 'farmer-crops',
    sourceRecordId: 'condition-1',
    occurredAt: new Date('2026-12-01T00:00:00.000Z'),
    receivedAt: new Date('2026-12-01T00:01:00.000Z'),
    eventPayload: { soilMoisturePercent: 32 },
    evidence: { provenance: 'farmer_reported' },
    processingStatus: CropEventProcessingStatus.AWAITING_REVIEW,
    processingReason: 'Review required.',
    idempotencyKey: 'farmer_crop_conditions:condition-1',
    schemaVersion: 1,
  };
}

describe('Crop event contract', () => {
  it('accepts supported condition and harvest event envelopes', () => {
    expect(() => validateCropEventEnvelope(validEnvelope())).not.toThrow();
    expect(() => validateCropEventEnvelope({
      ...validEnvelope(),
      eventType: CropEventType.HARVEST_SIGNAL_RECEIVED,
    })).not.toThrow();
  });

  it('rejects unknown event types and unsupported schema versions', () => {
    expect(() => validateCropEventEnvelope({ ...validEnvelope(), eventType: 'DISEASE_DETECTED' }))
      .toThrow(BadRequestException);
    expect(() => validateCropEventEnvelope({ ...validEnvelope(), schemaVersion: 2 }))
      .toThrow(BadRequestException);
  });

  it('rejects missing farmer or crop-cycle identity and malformed evidence', () => {
    expect(() => validateCropEventEnvelope({ ...validEnvelope(), farmerId: '' }))
      .toThrow(BadRequestException);
    expect(() => validateCropEventEnvelope({ ...validEnvelope(), farmerCropId: undefined }))
      .toThrow(BadRequestException);
    expect(() => validateCropEventEnvelope({ ...validEnvelope(), evidence: [] }))
      .toThrow(BadRequestException);
  });
});
