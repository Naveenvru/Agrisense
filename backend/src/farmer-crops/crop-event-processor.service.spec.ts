import { ForbiddenException } from '@nestjs/common';
import { CropEventProcessingStatus, CropEventType } from './crop-event.contract';
import { CropEventProcessorService } from './crop-event-processor.service';

describe('CropEventProcessorService', () => {
  const farmerCrop = { id: 'cycle-1', parcelId: 'parcel-1', parcel: { farmerProfileId: 'profile-1' } };
  const farmerProfile = { id: 'profile-1', userId: 'farmer-1' };
  const condition = {
    _id: 'condition-1',
    userId: 'farmer-1',
    farmerProfileId: 'profile-1',
    parcelId: 'parcel-1',
    farmerCropId: 'cycle-1',
    observedAt: new Date('2026-12-01T00:00:00.000Z'),
    conditionLabel: 'Field observation',
    growthStage: 'possibly flowering',
    soilMoisturePercent: 35,
  };
  let cropRepository: { findOne: jest.Mock };
  let profileRepository: { findOne: jest.Mock };
  let outcomeRepository: { findOne: jest.Mock };
  let conditionModel: { findById: jest.Mock };
  let eventModel: { findOne: jest.Mock; findOneAndUpdate: jest.Mock };
  let service: CropEventProcessorService;

  const leanQuery = (value: any) => ({ lean: () => ({ exec: jest.fn().mockResolvedValue(value) }) });

  function setup() {
    cropRepository = { findOne: jest.fn().mockResolvedValue(farmerCrop) };
    profileRepository = { findOne: jest.fn().mockResolvedValue(farmerProfile) };
    outcomeRepository = { findOne: jest.fn() };
    conditionModel = { findById: jest.fn().mockReturnValue(leanQuery(condition)) };
    eventModel = {
      findOne: jest.fn().mockReturnValue(leanQuery(null)),
      findOneAndUpdate: jest.fn().mockReturnValue(leanQuery({ eventId: 'event-1', processingStatus: CropEventProcessingStatus.AWAITING_REVIEW })),
    };
    service = new CropEventProcessorService(
      cropRepository as any,
      profileRepository as any,
      conditionModel as any,
      eventModel as any,
      outcomeRepository as any,
    );
  }

  it('rejects Farmer A when the target crop cycle belongs to Farmer B', async () => {
    setup();
    profileRepository.findOne.mockResolvedValue({ id: 'profile-2', userId: 'farmer-2' });

    await expect(service.processConditionObservation('farmer-2', 'cycle-1', 'condition-1'))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(conditionModel.findById).not.toHaveBeenCalled();
    expect(eventModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('rejects a source condition owned by another farmer or crop cycle', async () => {
    setup();
    conditionModel.findById.mockReturnValue(leanQuery({ ...condition, userId: 'farmer-2' }));

    await expect(service.processConditionObservation('farmer-1', 'cycle-1', 'condition-1'))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(eventModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('stores free-form stage text as farmer-reported review evidence without interpreting it', async () => {
    setup();

    await service.processConditionObservation('farmer-1', 'cycle-1', 'condition-1');
    const envelope = eventModel.findOneAndUpdate.mock.calls[0][1].$setOnInsert;
    expect(envelope.eventType).toBe(CropEventType.CROP_CONDITION_RECORDED);
    expect(envelope.processingStatus).toBe(CropEventProcessingStatus.AWAITING_REVIEW);
    expect(envelope.evidence).toMatchObject({
      provenance: 'farmer_reported',
      growthStageInterpretation: 'unvalidated_free_form_report',
    });
    expect(envelope.idempotencyKey).toBe('farmer_crop_conditions:condition-1');
  });

  it('returns an existing idempotent event without inserting a second event', async () => {
    setup();
    const existing = { eventId: 'event-existing', processingStatus: CropEventProcessingStatus.AWAITING_REVIEW };
    eventModel.findOne.mockReturnValue(leanQuery(existing));

    await expect(service.processConditionObservation('farmer-1', 'cycle-1', 'condition-1')).resolves.toBe(existing);
    expect(eventModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('resolves a concurrent unique-index collision by returning the stored event', async () => {
    setup();
    const raced = { eventId: 'event-from-first-request', processingStatus: CropEventProcessingStatus.AWAITING_REVIEW };
    eventModel.findOne
      .mockReturnValueOnce(leanQuery(null))
      .mockReturnValueOnce(leanQuery(raced));
    eventModel.findOneAndUpdate.mockReturnValue({
      lean: () => ({ exec: jest.fn().mockRejectedValue({ code: 11000 }) }),
    });

    await expect(service.processConditionObservation('farmer-1', 'cycle-1', 'condition-1')).resolves.toBe(raced);
    expect(eventModel.findOne).toHaveBeenCalledTimes(2);
  });

  it('accepts only a farmer-recorded harvested outcome as a harvest signal', async () => {
    setup();
    outcomeRepository.findOne.mockResolvedValue({
      id: 'outcome-1',
      userId: 'farmer-1',
      farmerCropId: 'cycle-1',
      cropOutcomeStatus: 'ready',
    });

    await expect(service.processHarvestOutcome('farmer-1', 'cycle-1', 'outcome-1'))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(eventModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('records a farmer-reported harvested outcome as reviewable evidence', async () => {
    setup();
    outcomeRepository.findOne.mockResolvedValue({
      id: 'outcome-1',
      userId: 'farmer-1',
      farmerCropId: 'cycle-1',
      cropOutcomeStatus: 'harvested',
      actualYieldKg: 125,
      recordedAt: new Date('2026-12-02T00:00:00.000Z'),
      updatedAt: new Date('2026-12-02T00:00:00.000Z'),
    });

    await service.processHarvestOutcome('farmer-1', 'cycle-1', 'outcome-1');
    const envelope = eventModel.findOneAndUpdate.mock.calls[0][1].$setOnInsert;
    expect(envelope.eventType).toBe(CropEventType.HARVEST_SIGNAL_RECEIVED);
    expect(envelope.eventPayload).toMatchObject({ cropOutcomeStatus: 'harvested', actualYieldKg: 125 });
    expect(envelope.evidence).toMatchObject({
      provenance: 'farmer_reported_outcome',
      modelPredictionUsedAsConfirmation: false,
    });
    expect(envelope.processingStatus).toBe(CropEventProcessingStatus.AWAITING_REVIEW);
  });
});
