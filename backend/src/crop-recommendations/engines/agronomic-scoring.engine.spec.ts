import { Crop } from '../../crops/crop.entity';
import { CropAgronomicProfile } from '../../crops/crop-agronomic-profile.entity';
import { SoilSuitabilityEngine } from '../../soil-intelligence/soil-suitability.engine';
import {
  EligibilityEvaluation,
  MarketAssessmentResult,
  ValidatedEvidenceBundle,
} from '../interfaces/crop-recommendation.types';
import { AgronomicScoringEngine } from './agronomic-scoring.engine';

function makeCrop(id: string, name: string): Crop {
  return {
    id,
    cropName: name,
    scientificName: null,
    cropCategory: 'Cereal',
    season: 'Kharif',
    durationDays: 120,
    waterRequirement: 'Medium',
    idealTemperatureMin: 20,
    idealTemperatureMax: 32,
    createdAt: new Date(),
    updatedAt: new Date(),
  } as unknown as Crop;
}

function makeProfile(overrides: Partial<CropAgronomicProfile> = {}): CropAgronomicProfile {
  return {
    id: '1',
    cropId: '1',
    varietyName: 'Standard',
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
    seasonRainMinMm: 500,
    seasonRainMaxMm: 1000,
    seasonalWaterMmMin: 500,
    seasonalWaterMmMax: 800,
    compatibleIrrigation: ['Canal', 'Drip', 'Rainfed'],
    waterloggingSensitive: false,
    provenanceSource: 'UAS Bengaluru baseline',
    profileVersion: 'v1.0-draft',
    validationStatus: 'agronomist-validated',
    effectiveFrom: new Date('2026-01-01'),
    ...overrides,
  } as CropAgronomicProfile;
}

function makeEvidence(withClimateNormals = true): ValidatedEvidenceBundle {
  const nowIso = new Date().toISOString();
  return {
    parcel: {
      parcelId: '1',
      farmerProfileId: '1',
      parcelName: 'Plot A',
      areaHectares: 1,
      latitude: 12.5,
      longitude: 76.9,
      locationAccuracy: 'gps',
      district: 'Mandya',
      state: 'Karnataka',
      irrigationType: 'Canal',
      soilType: 'Red Loamy',
    },
    soil: {
      domain: 'soil',
      sourceProvider: 'ISRIC SoilGrids v2.0',
      reliabilityTier: 'modeled-gridded',
      spatialResolution: '250m-grid',
      depthOrHorizon: '0-5cm',
      units: 'pH, %',
      observedAt: nowIso,
      fetchedAt: nowIso,
      freshnessStatus: 'fresh',
      completenessPct: 100,
      uncertaintySummary: null,
      warnings: [],
      data: {
        modeled: {
          topsoil: {
            pH: 6.5,
            sandPercent: 42,
            clayPercent: 25,
            siltPercent: 33,
            organicCarbonGPerKg: 7.5,
            nitrogenGPerKg: 0.7,
            bulkDensityGPerCm3: 1.3,
          },
          subsoil: null,
          hasSubsoilDepth: false,
          depthsReturned: ['0-5cm'],
          uncertainty: { pHIqrWidth: 0.9, sandIqrWidth: 8, clayIqrWidth: 5 },
          source: 'ISRIC SoilGrids v2.0',
          spatialResolutionMeters: 250,
          retrievedAt: nowIso,
        },
        effectiveProfile: {
          pH: 6.5,
          sandPercent: 42,
          clayPercent: 25,
          siltPercent: 33,
          organicCarbonGPerKg: 7.5,
          nitrogenGPerKg: 0.7,
          bulkDensityGPerCm3: 1.3,
        },
        labOverrideUsed: false,
        labName: null,
        parcelReportedSoilType: 'Red Loamy',
      },
    },
    agroClimate: {
      domain: 'agroClimate',
      sourceProvider: 'IMD Normals',
      reliabilityTier: withClimateNormals ? 'official-census' : 'unavailable',
      spatialResolution: 'district',
      depthOrHorizon: 'seasonal-Kharif',
      units: 'degC, mm',
      observedAt: withClimateNormals ? '1991-2020' : null,
      fetchedAt: nowIso,
      freshnessStatus: withClimateNormals ? 'fresh' : 'missing',
      completenessPct: withClimateNormals ? 100 : 0,
      uncertaintySummary: null,
      warnings: [],
      data: withClimateNormals
        ? {
            available: true,
            stateName: 'Karnataka',
            districtName: 'Mandya',
            agroClimaticZone: 'Southern Dry Zone',
            season: 'Kharif',
            seasonalRainfallMm: 700,
            seasonalMeanTempMinC: 21,
            seasonalMeanTempMaxC: 30,
            rainyDaysMean: 35,
            sourceDataset: 'IMD Normals',
            datasetVersion: 'v1',
            baselinePeriod: '1991-2020',
            unavailableReason: null,
          }
        : {
            available: false,
            stateName: 'Karnataka',
            districtName: 'Mandya',
            agroClimaticZone: null,
            season: 'Kharif',
            seasonalRainfallMm: null,
            seasonalMeanTempMinC: null,
            seasonalMeanTempMaxC: null,
            rainyDaysMean: null,
            sourceDataset: 'IMD Normals',
            datasetVersion: null,
            baselinePeriod: 'unavailable',
            unavailableReason: 'No seeded normals',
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
        currentHumidityPct: 70,
        forecastDaysCount: 5,
        forecastMinTempC: 21,
        forecastMaxTempC: 31,
        forecastTotalRainfallMm: 30,
        hasHeatStressSignal: false,
        hasHeavyRainSignal: false,
        observedAt: nowIso,
      },
    },
    rotation: {
      domain: 'rotation',
      sourceProvider: 'Farmer Registry',
      reliabilityTier: 'unavailable',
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
  };
}

describe('AgronomicScoringEngine', () => {
  let scoringEngine: AgronomicScoringEngine;

  beforeEach(() => {
    const soilEngine = new SoilSuitabilityEngine();
    scoringEngine = new AgronomicScoringEngine({
      getDetailedParcelSoil: jest.fn(),
      scoreWithRule: (rule, soil) => soilEngine.assessWithRule(rule, soil),
    });
  });

  const baseEligibility: EligibilityEvaluation = {
    eligibility: 'eligible',
    reasons: [],
    risks: [],
    missingEvidence: [],
    rotationAssessment: {
      previousCrop: null,
      compatibility: 'neutral',
      gapSeasonsObserved: null,
      notes: 'No previous planted cycle recorded.',
    },
  };

  it('omits agroClimate score cleanly when historical climate normals are unavailable (never extrapolates 5-day forecast)', () => {
    const scored = scoringEngine.scoreCandidate({
      crop: makeCrop('1', 'Maize'),
      profile: makeProfile(),
      eligibilityEval: baseEligibility,
      season: 'Kharif',
      sowingMonth: 6,
      irrigationType: 'Canal',
      evidence: makeEvidence(false),
      marketAssessment: {
        status: 'insufficient-data',
        district: 'Mandya',
        state: 'Karnataka',
        modalPriceInrPerQuintal: null,
        minPriceInrPerQuintal: null,
        maxPriceInrPerQuintal: null,
        volatilityCv: null,
        recordCount: 0,
        latestObservedDate: null,
        shortTermPriceSignal: null,
        sources: [],
        disclaimer: '',
      },
    });

    expect(scored.agronomicFactorScores.agroClimate).toBeNull();
    expect(scored.agronomicCompletenessPct).toBe(75);
    expect(scored.agronomicSuitabilityScore).toBeGreaterThan(0);
  });

  it('applies 10-point soil depth discount on deep-rooted crops when SoilGrids only has 0-5cm topsoil', () => {
    const shallow = scoringEngine.scoreCandidate({
      crop: makeCrop('1', 'Maize'),
      profile: makeProfile({ rootDepthClass: 'medium' }),
      eligibilityEval: baseEligibility,
      season: 'Kharif',
      sowingMonth: 6,
      irrigationType: 'Canal',
      evidence: makeEvidence(true),
      marketAssessment: {
        status: 'insufficient-data',
        district: 'Mandya',
        state: 'Karnataka',
        modalPriceInrPerQuintal: null,
        minPriceInrPerQuintal: null,
        maxPriceInrPerQuintal: null,
        volatilityCv: null,
        recordCount: 0,
        latestObservedDate: null,
        shortTermPriceSignal: null,
        sources: [],
        disclaimer: '',
      },
    });

    const deep = scoringEngine.scoreCandidate({
      crop: makeCrop('2', 'Red Gram (Tur)'),
      profile: makeProfile({ rootDepthClass: 'deep' }),
      eligibilityEval: baseEligibility,
      season: 'Kharif',
      sowingMonth: 6,
      irrigationType: 'Canal',
      evidence: makeEvidence(true),
      marketAssessment: {
        status: 'insufficient-data',
        district: 'Mandya',
        state: 'Karnataka',
        modalPriceInrPerQuintal: null,
        minPriceInrPerQuintal: null,
        maxPriceInrPerQuintal: null,
        volatilityCv: null,
        recordCount: 0,
        latestObservedDate: null,
        shortTermPriceSignal: null,
        sources: [],
        disclaimer: '',
      },
    });

    expect(deep.agronomicFactorScores.soil).toBe((shallow.agronomicFactorScores.soil as number) - 10);
  });

  it('enforces strict non-compensatory invariant: booming market price never raises agronomicSuitabilityScore or agronomicRank', () => {
    const weakSoilEvidence = makeEvidence(true);
    if (weakSoilEvidence.soil.data?.effectiveProfile) {
      weakSoilEvidence.soil.data.effectiveProfile.pH = 5.1;
      weakSoilEvidence.soil.data.effectiveProfile.sandPercent = 80;
    }

    const strongMarket: MarketAssessmentResult = {
      status: 'observed-with-short-term-signal',
      district: 'Mandya',
      state: 'Karnataka',
      modalPriceInrPerQuintal: 9500,
      minPriceInrPerQuintal: 8800,
      maxPriceInrPerQuintal: 10200,
      volatilityCv: 0.04,
      recordCount: 40,
      latestObservedDate: new Date().toISOString().slice(0, 10),
      shortTermPriceSignal: {
        available: true,
        horizonDays: 7,
        forecastTargetDate: '2026-12-10',
        projectedModalPrice: 9900,
        priceChangePct: 4.2,
        trendDirection: 'up',
        modelId: 'stage5-v1',
        validationR2: 0.72,
        validationWape: 6.1,
        disclaimer: 'Short-term indicator only',
        unavailableReason: null,
      },
      sources: ['AGMARKNET'],
      disclaimer: 'Separate market view',
    };

    const poorSoilHighPrice = scoringEngine.scoreCandidate({
      crop: makeCrop('1', 'Tomato'),
      profile: makeProfile({ phMin: 6.0, phMax: 7.0, sandMinPct: 30, sandMaxPct: 50 }),
      eligibilityEval: baseEligibility,
      season: 'Kharif',
      sowingMonth: 6,
      irrigationType: 'Canal',
      evidence: weakSoilEvidence,
      marketAssessment: strongMarket,
    });

    const strongSoilNoMarket = scoringEngine.scoreCandidate({
      crop: makeCrop('2', 'Finger Millet (Ragi)'),
      profile: makeProfile(),
      eligibilityEval: baseEligibility,
      season: 'Kharif',
      sowingMonth: 6,
      irrigationType: 'Canal',
      evidence: makeEvidence(true),
      marketAssessment: {
        status: 'insufficient-data',
        district: 'Mandya',
        state: 'Karnataka',
        modalPriceInrPerQuintal: null,
        minPriceInrPerQuintal: null,
        maxPriceInrPerQuintal: null,
        volatilityCv: null,
        recordCount: 0,
        latestObservedDate: null,
        shortTermPriceSignal: null,
        sources: [],
        disclaimer: '',
      },
    });

    const ranked = scoringEngine.rankCandidates([poorSoilHighPrice, strongSoilNoMarket]);
    expect(ranked[0].cropName).toBe('Finger Millet (Ragi)');
    expect(ranked[0].agronomicRank).toBe(1);
    expect(ranked[1].cropName).toBe('Tomato');
    expect(ranked[1].agronomicRank).toBe(2);
  });
});
