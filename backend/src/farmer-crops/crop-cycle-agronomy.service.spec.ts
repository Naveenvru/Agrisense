import { CropCycleAgronomyService } from './crop-cycle-agronomy.service';
import { CropLifecycleEngine } from '../harvest-intelligence/engines/crop-lifecycle.engine';
import { AdaptiveCalendarEngine } from './engines/adaptive-calendar.engine';
import { Fao56IrrigationEngine } from './engines/fao56-irrigation.engine';

describe('CropCycleAgronomyService', () => {
  const futureDate = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const forecast = Array.from({ length: 8 }, (_, index) => ({
    forecastDate: new Date(`${futureDate.toISOString().slice(0, 10)}T${String(index * 3).padStart(2, '0')}:00:00.000Z`),
    temperature: [18, 19, 21, 24, 27, 30, 26, 22][index],
    rainfall: 0,
    rainProbability: 20,
  }));
  const cropCycle = {
    id: 'cycle-1',
    parcelId: 'parcel-1',
    cropId: 'crop-1',
    sowingDate: new Date(Date.now() - 30 * 86_400_000),
    expectedHarvestDate: null,
    status: 'active',
  };
  const crop = { id: 'crop-1', cropName: 'Tomato', durationDays: 90 };

  function createService(existingEvents: any[] = []) {
    const calendarPersistence: any = {
      readState: jest.fn().mockResolvedValue({ revision: 4, events: existingEvents }),
      applyTasks: jest.fn().mockResolvedValue({
        added: 1,
        superseded: 0,
        revisionNumber: 5,
        revisionId: 'revision-5',
        duplicate: false,
        unchanged: false,
      }),
    };
    const weatherService: any = {
      getWeatherHistory: jest.fn().mockResolvedValue({
        history: [{
          timestamp: cropCycle.sowingDate,
          temperature: 22,
        }],
      }),
      getForecast: jest.fn().mockResolvedValue({
        latitude: 12.97,
        forecasts: forecast,
      }),
    };
    const service = new CropCycleAgronomyService(
      { findOne: jest.fn().mockResolvedValue(cropCycle) } as any,
      weatherService,
      new CropLifecycleEngine(),
      new Fao56IrrigationEngine(),
      new AdaptiveCalendarEngine(),
      { findOne: jest.fn().mockResolvedValue(crop) } as any,
      calendarPersistence,
    );
    return { service, weatherService, calendarPersistence };
  }

  it('returns observed phenology and forecast-based irrigation screening', async () => {
    const { service, weatherService } = createService();

    const result = await service.assess('cycle-1', 'user-1');

    expect(weatherService.getWeatherHistory).toHaveBeenCalledWith(
      'parcel-1',
      'user-1',
      cropCycle.sowingDate,
      expect.any(Date),
    );
    expect(result.phenology.growingDegreeDays).toBeGreaterThan(0);
    expect(result.phenology.gddIsComplete).toBe(false);
    expect(result.irrigation?.method).toBe('FAO-56 Hargreaves-Samani');
    expect(result.adaptiveCalendar.suggestions.length).toBeGreaterThan(0);
  });

  it('appends suggestions without deleting or rewriting completed activities', async () => {
    const completedEvent = {
      eventDate: new Date(Date.now() - 24 * 60 * 60 * 1000),
      taskName: 'Sowing completed',
      isCompleted: true,
      isCancelled: false,
    };
    const { service, calendarPersistence } = createService([completedEvent]);

    const result = await service.applyAdaptiveCalendar('cycle-1', 'user-1');

    expect(result.added).toBeGreaterThan(0);
    expect(calendarPersistence.applyTasks).toHaveBeenCalledWith(expect.objectContaining({
      expectedRevision: 4,
      mode: 'append',
      tasks: expect.arrayContaining([
        expect.objectContaining({ generatedByWeather: true, generatedByAi: false }),
      ]),
      notify: true,
    }));
    expect(completedEvent.isCompleted).toBe(true);
  });
});
