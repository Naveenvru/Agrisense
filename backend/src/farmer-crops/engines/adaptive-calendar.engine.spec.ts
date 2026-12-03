import { AdaptiveCalendarEngine } from './adaptive-calendar.engine';
import { Fao56IrrigationEngine } from './fao56-irrigation.engine';

describe('AdaptiveCalendarEngine', () => {
  it('suggests weather-based checks without duplicating existing calendar tasks', () => {
    const irrigation = new Fao56IrrigationEngine().calculate({
      cropName: 'Tomato',
      sowingDate: new Date('2026-01-01T00:00:00.000Z'),
      durationDays: 90,
      latitude: 12.97,
      forecasts: Array.from({ length: 8 }, (_, index) => ({
        forecastDate: new Date(`2026-03-10T${String(index * 3).padStart(2, '0')}:00:00.000Z`),
        temperature: [18, 19, 21, 24, 27, 30, 26, 22][index],
        rainfall: 0,
        rainProbability: 20,
      })),
    });
    const engine = new AdaptiveCalendarEngine();
    const tasks = engine.suggest(irrigation, []);
    const deduplicated = engine.suggest(irrigation, [{
      eventDate: new Date('2026-03-10T00:00:00.000Z'),
      taskName: 'Check root-zone soil moisture before irrigation',
    }]);

    expect(tasks).toHaveLength(1);
    expect(tasks[0].generatedByWeather).toBe(true);
    expect(tasks[0].generatedByAi).toBe(false);
    expect(deduplicated).toHaveLength(0);
  });
});
