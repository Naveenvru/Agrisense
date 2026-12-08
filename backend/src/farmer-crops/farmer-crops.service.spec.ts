import { FarmerCropsService } from './farmer-crops.service';

describe('FarmerCropsService safe AI calendar regeneration', () => {
  it('records provider failure and leaves the previous calendar untouched', async () => {
    const cycle = {
      id: 'cycle-1', parcelId: 'parcel-1', cropId: 'crop-1',
      sowingDate: new Date('2026-01-01'), expectedHarvestDate: new Date('2026-12-31'),
      parcel: { farmerProfileId: 'profile-1' },
    };
    const parcel = { id: 'parcel-1', farmerProfileId: 'profile-1', parcelName: 'Field', soilType: null, irrigationType: null };
    const previousEvent = { id: 'event-1', taskName: 'Existing valid task', isCompleted: false };
    const conditionsQuery: any = {
      sort() { return this; },
      limit() { return this; },
      lean() { return this; },
      exec: jest.fn().mockResolvedValue([]),
    };
    const calendarPersistence: any = {
      readState: jest.fn().mockResolvedValue({ revision: 4, events: [previousEvent] }),
      findCompletedRequest: jest.fn().mockResolvedValue(null),
      recordFailure: jest.fn().mockResolvedValue(undefined),
      applyTasks: jest.fn(),
    };
    const provider: any = { generate: jest.fn().mockRejectedValue(new Error('provider unavailable')) };
    const service = new FarmerCropsService(
      { findOne: jest.fn().mockResolvedValue(cycle) } as any,
      {} as any,
      { findOne: jest.fn().mockResolvedValue(parcel) } as any,
      { findOne: jest.fn().mockResolvedValue({ id: 'crop-1', cropName: 'Tomato', durationDays: 365 }) } as any,
      { findOne: jest.fn().mockResolvedValue({ id: 'profile-1' }) } as any,
      { findOne: jest.fn().mockResolvedValue({ aiAssistanceEnabled: true }) } as any,
      {} as any,
      { find: jest.fn().mockReturnValue(conditionsQuery) } as any,
      {} as any,
      provider,
      calendarPersistence,
    );

    const result = await service.regenerateCalendar('cycle-1', 'farmer-1', 'crop-event-1');

    expect(result).toMatchObject({ updated: false, revisionNumber: 4 });
    expect(result.warning).toContain('existing calendar remains unchanged');
    expect(calendarPersistence.recordFailure).toHaveBeenCalledWith(expect.objectContaining({
      farmerCropId: 'cycle-1',
      idempotencyKey: 'crop-event-ai:crop-event-1',
    }), expect.any(Error));
    expect(calendarPersistence.applyTasks).not.toHaveBeenCalled();
    expect(previousEvent).toMatchObject({ taskName: 'Existing valid task', isCompleted: false });
  });
});
