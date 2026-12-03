import { SoilSuitabilityEngine } from './soil-suitability.engine';

describe('SoilSuitabilityEngine', () => {
  const engine = new SoilSuitabilityEngine();

  it('scores matching SoilGrids pH and texture against the named crop rule', () => {
    const result = engine.assess('Tomato', {
      pH: 6.4,
      sandPercent: 45,
      clayPercent: 25,
      siltPercent: 30,
      organicCarbonGPerKg: 12,
      nitrogenGPerKg: 1.5,
      bulkDensityGPerCm3: 1.2,
    });

    expect(result.status).toBe('suitable');
    expect(result.score).toBe(100);
    expect(result.factors).toHaveProperty('pH');
    expect(result.explanation).toContain('not a yield prediction');
  });

  it('reports insufficient evidence rather than inventing a crop score', () => {
    const result = engine.assess('Unlisted crop', {
      pH: 6.5,
      sandPercent: 40,
      clayPercent: 25,
      siltPercent: 35,
      organicCarbonGPerKg: null,
      nitrogenGPerKg: null,
      bulkDensityGPerCm3: null,
    });

    expect(result).toMatchObject({
      status: 'insufficient-data',
      score: null,
    });
  });

  it('caps a high rating when only partial soil properties are available', () => {
    const result = engine.assess('Tomato', {
      pH: 6.4,
      sandPercent: null,
      clayPercent: null,
      siltPercent: null,
      organicCarbonGPerKg: null,
      nitrogenGPerKg: null,
      bulkDensityGPerCm3: null,
    });

    expect(result).toMatchObject({
      status: 'conditionally-suitable',
      score: 100,
    });
    expect(result.explanation).toContain('Partial soil properties');
  });

  it('returns an unscored result when none of the required soil properties are available', () => {
    const result = engine.assess('Wheat', {
      pH: null,
      sandPercent: null,
      clayPercent: null,
      siltPercent: null,
      organicCarbonGPerKg: null,
      nitrogenGPerKg: null,
      bulkDensityGPerCm3: null,
    });

    expect(result).toMatchObject({
      status: 'insufficient-data',
      score: null,
    });
  });
});
