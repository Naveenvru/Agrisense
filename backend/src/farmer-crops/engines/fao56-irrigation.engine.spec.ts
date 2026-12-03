import { Fao56IrrigationEngine } from './fao56-irrigation.engine';

describe('Fao56IrrigationEngine', () => {
  const engine = new Fao56IrrigationEngine();
  const forecasts = (rainfall: number) => Array.from({ length: 8 }, (_, index) => ({
    forecastDate: new Date(`2026-03-10T${String(index * 3).padStart(2, '0')}:00:00.000Z`),
    temperature: [18, 19, 21, 24, 27, 30, 26, 22][index],
    rainfall,
    rainProbability: 50,
  }));

  it('calculates daily reference ET, crop ET, and a transparent soil-check signal', () => {
    const result = engine.calculate({
      cropName: 'Tomato',
      sowingDate: new Date('2026-01-01T00:00:00.000Z'),
      durationDays: 90,
      latitude: 12.97,
      forecasts: forecasts(0),
    });

    expect(result.method).toBe('FAO-56 Hargreaves-Samani');
    expect(result.supportedCrop).toBe(true);
    expect(result.daily).toHaveLength(1);
    expect(result.daily[0].referenceEvapotranspirationMm).toBeGreaterThan(0);
    expect(result.daily[0].cropEvapotranspirationMm).toBeGreaterThan(0);
    expect(result.daily[0].action).toBe('check-soil-moisture');
    expect(result.decisionLimit).toContain('soil moisture');
  });

  it('credits observed forecast rainfall and does not invent a crop profile', () => {
    const rainy = engine.calculate({
      cropName: 'Wheat',
      sowingDate: new Date('2026-01-01T00:00:00.000Z'),
      durationDays: 120,
      latitude: 12.97,
      forecasts: forecasts(10),
    });
    const unknown = engine.calculate({
      cropName: 'Unknown crop',
      sowingDate: new Date('2026-01-01T00:00:00.000Z'),
      durationDays: 100,
      latitude: 12.97,
      forecasts: forecasts(0),
    });

    expect(rainy.daily[0].forecastWaterDeficitMm).toBe(0);
    expect(rainy.daily[0].action).toBe('no-deficit-indicated');
    expect(unknown).toMatchObject({ supportedCrop: false, daily: [] });
  });
});
