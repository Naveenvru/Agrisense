import { CropLifecycleEngine } from './crop-lifecycle.engine';

describe('CropLifecycleEngine', () => {
  const engine = new CropLifecycleEngine();

  it('calculates crop-specific observed GDD without imputing days without observations', () => {
    const now = new Date();
    const sowingDate = new Date(now.getTime() - 2 * 86_400_000);
    const observations = [15, 25, 5].map((meanTemperatureC, index) => ({
      date: new Date(sowingDate.getTime() + index * 86_400_000),
      meanTemperatureC,
    }));

    const result = engine.compute(sowingDate, 90, null, 'Tomato', observations);

    expect(result.growingDegreeDays).toBe(20);
    expect(result.gddBaseTemperatureC).toBe(10);
    expect(result.gddObservedDays).toBe(3);
    expect(result.gddExpectedDays).toBe(3);
    expect(result.gddCoveragePercent).toBe(100);
    expect(result.gddIsComplete).toBe(true);
  });

  it('keeps GDD unavailable for a supported crop when observations are missing', () => {
    const result = engine.compute(
      new Date(Date.now() - 10 * 86_400_000),
      90,
      null,
      'Wheat',
      [],
    );

    expect(result.growingDegreeDays).toBeNull();
    expect(result.gddObservedDays).toBe(0);
    expect(result.gddIsComplete).toBe(false);
  });

  it('uses crop-specific phenology boundaries for known crops', () => {
    const sowingDate = new Date(Date.now() - 42 * 86_400_000);

    const tomato = engine.compute(sowingDate, 100, null, 'Tomato');
    const wheat = engine.compute(sowingDate, 100, null, 'Wheat');

    expect(tomato.lifecycleStage).toBe('vegetative');
    expect(wheat.lifecycleStage).toBe('reproductive');
  });
});
