import { EvidenceQualityValidator } from './evidence-quality.validator';

describe('EvidenceQualityValidator', () => {
  let validator: EvidenceQualityValidator;

  beforeEach(() => {
    validator = new EvidenceQualityValidator();
  });

  it('marks soil as missing when SoilGrids fails and no Soil Health Card is supplied', () => {
    const res = validator.validateSoil({
      modeled: null,
      soilGridsError: 'ISRIC timeout',
      labCard: null,
      parcelSoilType: null,
    });

    expect(res.freshnessStatus).toBe('missing');
    expect(res.reliabilityTier).toBe('unavailable');
    expect(res.completenessPct).toBe(0);
    expect(res.data?.effectiveProfile).toBeNull();
    expect(res.warnings[0]).toContain('ISRIC timeout');
  });

  it('promotes soil evidence to lab-measured when Soil Health Card pH is provided', () => {
    const res = validator.validateSoil({
      modeled: null,
      labCard: {
        pH: 6.4,
        organicCarbonPct: 0.75,
        labName: 'UAS Dharwad Lab',
        sampledAt: '2026-10-01',
      },
      parcelSoilType: 'Red Loamy',
    });

    expect(res.reliabilityTier).toBe('lab-measured');
    expect(res.data?.labOverrideUsed).toBe(true);
    expect(res.data?.effectiveProfile?.pH).toBe(6.4);
    expect(res.data?.effectiveProfile?.organicCarbonGPerKg).toBe(7.5);
    expect(res.data?.labName).toBe('UAS Dharwad Lab');
  });

  it('notes 0-5cm topsoil limitation when modeled subsoil is absent', () => {
    const res = validator.validateSoil({
      modeled: {
        topsoil: {
          pH: 6.5,
          sandPercent: 45,
          clayPercent: 25,
          siltPercent: 30,
          organicCarbonGPerKg: 8,
          nitrogenGPerKg: 0.8,
          bulkDensityGPerCm3: 1.3,
        },
        subsoil: null,
        hasSubsoilDepth: false,
        depthsReturned: ['0-5cm'],
        uncertainty: { pHIqrWidth: 1.6, sandIqrWidth: 10, clayIqrWidth: 8 },
        source: 'ISRIC SoilGrids v2.0',
        spatialResolutionMeters: 250,
        retrievedAt: new Date().toISOString(),
      },
    });

    expect(res.reliabilityTier).toBe('modeled-gridded');
    expect(res.depthOrHorizon).toBe('0-5cm');
    expect(res.warnings.some((w) => w.includes('root-zone 15-30cm profile is absent'))).toBe(true);
    expect(res.warnings.some((w) => w.includes('High SoilGrids pH spatial uncertainty'))).toBe(true);
  });

  it('returns missing agroClimate envelope when seasonal district climate normals are unavailable', () => {
    const res = validator.validateAgroClimateNormals({
      available: false,
      stateName: 'Karnataka',
      districtName: 'Mandya',
      agroClimaticZone: null,
      season: 'Kharif',
      seasonalRainfallMm: null,
      seasonalMeanTempMinC: null,
      seasonalMeanTempMaxC: null,
      rainyDaysMean: null,
      sourceDataset: 'IMD District Normals',
      datasetVersion: null,
      baselinePeriod: 'unavailable',
      unavailableReason: 'No seeded normals yet',
    });

    expect(res.freshnessStatus).toBe('missing');
    expect(res.reliabilityTier).toBe('unavailable');
    expect(res.completenessPct).toBe(0);
    expect(res.warnings[0]).toContain('No seeded normals yet');
  });
});
