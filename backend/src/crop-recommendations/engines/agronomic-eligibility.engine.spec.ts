import { CropAgronomicProfile } from '../../crops/crop-agronomic-profile.entity';
import { ValidatedEvidenceBundle } from '../interfaces/crop-recommendation.types';
import { AgronomicEligibilityEngine } from './agronomic-eligibility.engine';

function buildProfile(overrides: Partial<CropAgronomicProfile> = {}): CropAgronomicProfile {
  return {
    id: '1',
    cropId: '1',
    varietyName: 'Baseline',
    agroClimaticZone: 'Karnataka-Baseline',
    rotationFamily: 'Poaceae',
    incompatiblePrevFamilies: ['Poaceae'],
    beneficialPrevFamilies: ['Fabaceae'],
    minRotationGapSeasons: 1,
    rootDepthClass: 'medium',
    recommendedSoilDepthsCm: ['0-5cm', '15-30cm'],
    seasons: ['Kharif'],
    sowingMonthsKharif: [6, 7],
    sowingMonthsRabi: [],
    sowingMonthsSummer: [],
    phMin: 5.5,
    phMax: 7.5,
    phAbsoluteMin: 4.8,
    phAbsoluteMax: 8.5,
    sandMinPct: 20,
    sandMaxPct: 65,
    clayMinPct: 15,
    clayMaxPct: 45,
    optTempMinC: 20,
    optTempMaxC: 32,
    lethalTempMinC: 10,
    lethalTempMaxC: 42,
    seasonRainMinMm: 450,
    seasonRainMaxMm: 1100,
    seasonalWaterMmMin: 500,
    seasonalWaterMmMax: 800,
    compatibleIrrigation: ['Rainfed', 'Canal', 'Drip', 'Borewell'],
    waterloggingSensitive: false,
    provenanceSource: 'UAS Bengaluru baseline',
    profileVersion: 'v1.0-draft',
    validationStatus: 'agronomist-validated',
    effectiveFrom: new Date('2026-01-01'),
    ...overrides,
  } as CropAgronomicProfile;
}

function buildEvidence(overrides: Partial<ValidatedEvidenceBundle> = {}): ValidatedEvidenceBundle {
  const nowIso = new Date().toISOString();
  return {
    parcel: {
      parcelId: '1',
      farmerProfileId: '1',
      parcelName: 'Test Parcel',
      areaHectares: 1.5,
      latitude: 12.52,
      longitude: 76.89,
      locationAccuracy: 'gps',
      district: 'Mandya',
      state: 'Karnataka',
      irrigationType: 'Canal',
      soilType: 'Red Loamy',
    },
    soil: {
      domain: 'soil',
      sourceProvider: 'Soil Health Card',
      reliabilityTier: 'lab-measured',
      spatialResolution: 'parcel-point',
      depthOrHorizon: '0-30cm',
      units: 'pH, %',
      observedAt: nowIso,
      fetchedAt: nowIso,
      freshnessStatus: 'fresh',
      completenessPct: 100,
      uncertaintySummary: null,
      warnings: [],
      data: {
        modeled: null,
        effectiveProfile: {
          pH: 6.5,
          sandPercent: 40,
          clayPercent: 25,
          siltPercent: 35,
          organicCarbonGPerKg: 7.5,
          nitrogenGPerKg: 0.7,
          bulkDensityGPerCm3: 1.3,
        },
        labOverrideUsed: true,
        labName: 'Mandya SHC Lab',
        parcelReportedSoilType: 'Red Loamy',
      },
    },
    agroClimate: {
      domain: 'agroClimate',
      sourceProvider: 'IMD Normals',
      reliabilityTier: 'official-census',
      spatialResolution: 'district',
      depthOrHorizon: 'seasonal-Kharif',
      units: 'degC, mm',
      observedAt: '1991-2020',
      fetchedAt: nowIso,
      freshnessStatus: 'fresh',
      completenessPct: 100,
      uncertaintySummary: null,
      warnings: [],
      data: {
        available: true,
        stateName: 'Karnataka',
        districtName: 'Mandya',
        agroClimaticZone: 'Southern Dry Zone',
        season: 'Kharif',
        seasonalRainfallMm: 680,
        seasonalMeanTempMinC: 21,
        seasonalMeanTempMaxC: 31,
        rainyDaysMean: 34,
        sourceDataset: 'IMD Normals',
        datasetVersion: 'v1',
        baselinePeriod: '1991-2020',
        unavailableReason: null,
      },
    },
    shortTermWeather: {
      domain: 'shortTermWeather',
      sourceProvider: 'OpenWeather API',
      reliabilityTier: 'short-term-forecast',
      spatialResolution: 'parcel-point',
      depthOrHorizon: '5-day-forecast',
      units: 'degC, mm',
      observedAt: nowIso,
      fetchedAt: nowIso,
      freshnessStatus: 'fresh',
      completenessPct: 100,
      uncertaintySummary: null,
      warnings: [],
      data: {
        currentTemperatureC: 27,
        currentHumidityPct: 68,
        forecastDaysCount: 5,
        forecastMinTempC: 22,
        forecastMaxTempC: 31,
        forecastTotalRainfallMm: 28,
        hasHeatStressSignal: false,
        hasHeavyRainSignal: false,
        observedAt: nowIso,
      },
    },
    rotation: {
      domain: 'rotation',
      sourceProvider: 'Farmer Registry',
      reliabilityTier: 'farmer-reported',
      spatialResolution: 'parcel-point',
      depthOrHorizon: 'historical-crop-cycles',
      units: 'seasons',
      observedAt: null,
      fetchedAt: nowIso,
      freshnessStatus: 'missing',
      completenessPct: 0,
      uncertaintySummary: null,
      warnings: [],
      data: [],
    },
    ...overrides,
  };
}

describe('AgronomicEligibilityEngine', () => {
  let engine: AgronomicEligibilityEngine;

  beforeEach(() => {
    engine = new AgronomicEligibilityEngine();
  });

  it('marks wrong-season crops as ineligible', () => {
    const res = engine.evaluate({
      cropName: 'Bengal Gram (Chana)',
      profile: buildProfile({ seasons: ['Rabi'] }),
      season: 'Kharif',
      sowingMonth: 7,
      irrigationType: 'Canal',
      evidence: buildEvidence(),
    });

    expect(res.eligibility).toBe('ineligible');
    expect(res.reasons.some((r) => r.includes('Rabi'))).toBe(true);
  });

  it('detects beneficial legume-after-cereal or cereal-after-legume rotation', () => {
    const evidence = buildEvidence();
    evidence.rotation.data = [
      {
        farmerCropId: '10',
        cropId: '7',
        cropName: 'Red Gram (Tur)',
        rotationFamily: 'Fabaceae',
        status: 'harvested',
        sowingDate: '2025-07-01',
        expectedHarvestDate: '2025-12-15',
      },
    ];

    const res = engine.evaluate({
      cropName: 'Maize',
      profile: buildProfile(),
      season: 'Kharif',
      sowingMonth: 6,
      irrigationType: 'Canal',
      evidence,
    });

    expect(res.eligibility).toBe('eligible');
    expect(res.rotationAssessment.compatibility).toBe('beneficial-rotation');
  });

  it('hard-fails incompatible rotation following a failed previous crop cycle', () => {
    const evidence = buildEvidence();
    evidence.rotation.data = [
      {
        farmerCropId: '11',
        cropId: '1',
        cropName: 'Paddy (Rice)',
        rotationFamily: 'Poaceae',
        status: 'failed',
        sowingDate: '2026-01-15',
        expectedHarvestDate: '2026-05-15',
      },
    ];

    const res = engine.evaluate({
      cropName: 'Maize',
      profile: buildProfile(),
      season: 'Kharif',
      sowingMonth: 6,
      irrigationType: 'Canal',
      evidence,
    });

    expect(res.eligibility).toBe('ineligible');
    expect(res.rotationAssessment.compatibility).toBe('conflict');
  });

  it('flags deep-rooted crops as conditional when only SoilGrids (no lab Soil Health Card) is available', () => {
    const evidence = buildEvidence();
    evidence.soil.reliabilityTier = 'modeled-gridded';
    if (evidence.soil.data) {
      evidence.soil.data.labOverrideUsed = false;
    }

    const res = engine.evaluate({
      cropName: 'Red Gram (Tur)',
      profile: buildProfile({ rootDepthClass: 'deep' }),
      season: 'Kharif',
      sowingMonth: 7,
      irrigationType: 'Canal',
      evidence,
    });

    expect(res.eligibility).toBe('conditional');
    expect(res.risks.some((r) => r.includes('Deep-rooted'))).toBe(true);
  });
});
