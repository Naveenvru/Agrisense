import 'reflect-metadata';
import { ForbiddenException, ValidationPipe } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CropAgronomicProfile } from '../crops/crop-agronomic-profile.entity';
import { Crop } from '../crops/crop.entity';
import { SoilSuitabilityEngine } from '../soil-intelligence/soil-suitability.engine';
import { CropRecommendationsController } from './crop-recommendations.controller';
import { CropRecommendationOrchestrator } from './crop-recommendation.orchestrator';
import { AnalyzeCropRecommendationDto } from './dto/crop-recommendation.dto';
import { AgronomicEligibilityEngine } from './engines/agronomic-eligibility.engine';
import { AgronomicScoringEngine } from './engines/agronomic-scoring.engine';
import { MarketOpportunityService } from './services/market-opportunity.service';
import { RecommendationExplanationService } from './services/recommendation-explanation.service';
import { EvidenceQualityValidator } from './validators/evidence-quality.validator';

function buildCropCatalog(): Array<{ crop: Crop; profiles: CropAgronomicProfile[] }> {
  const make = (
    id: string,
    cropName: string,
    category: string,
    durationDays: number,
    waterReq: string,
    p: Partial<CropAgronomicProfile>,
  ): { crop: Crop; profiles: CropAgronomicProfile[] } => ({
    crop: {
      id,
      cropName,
      scientificName: null,
      cropCategory: category,
      season: (p.seasons?.[0] ?? 'Kharif') as string,
      durationDays,
      waterRequirement: waterReq,
      idealTemperatureMin: p.optTempMinC ?? 20,
      idealTemperatureMax: p.optTempMaxC ?? 32,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as unknown as Crop,
    profiles: [
      {
        id: `prof-${id}`,
        cropId: id,
        varietyName: 'Karnataka PoP Baseline',
        agroClimaticZone: 'Karnataka-General',
        rotationFamily: p.rotationFamily ?? 'Poaceae',
        incompatiblePrevFamilies: p.incompatiblePrevFamilies ?? [],
        beneficialPrevFamilies: p.beneficialPrevFamilies ?? ['Fabaceae'],
        minRotationGapSeasons: p.minRotationGapSeasons ?? 1,
        rootDepthClass: p.rootDepthClass ?? 'medium',
        recommendedSoilDepthsCm: ['0-5cm', '15-30cm'],
        seasons: p.seasons ?? ['Kharif'],
        sowingMonthsKharif: p.sowingMonthsKharif ?? [6, 7],
        sowingMonthsRabi: p.sowingMonthsRabi ?? [],
        sowingMonthsSummer: p.sowingMonthsSummer ?? [],
        phMin: p.phMin ?? 5.5,
        phMax: p.phMax ?? 7.5,
        phAbsoluteMin: p.phAbsoluteMin ?? 4.8,
        phAbsoluteMax: p.phAbsoluteMax ?? 8.2,
        sandMinPct: p.sandMinPct ?? 20,
        sandMaxPct: p.sandMaxPct ?? 75,
        clayMinPct: p.clayMinPct ?? 10,
        clayMaxPct: p.clayMaxPct ?? 45,
        optTempMinC: p.optTempMinC ?? 20,
        optTempMaxC: p.optTempMaxC ?? 32,
        lethalTempMinC: p.lethalTempMinC ?? 10,
        lethalTempMaxC: p.lethalTempMaxC ?? 41,
        seasonRainMinMm: p.seasonRainMinMm ?? 450,
        seasonRainMaxMm: p.seasonRainMaxMm ?? 1000,
        seasonalWaterMmMin: p.seasonalWaterMmMin ?? 450,
        seasonalWaterMmMax: p.seasonalWaterMmMax ?? 800,
        compatibleIrrigation: p.compatibleIrrigation ?? ['Rainfed', 'Canal', 'Borewell', 'Drip', 'Sprinkler'],
        waterloggingSensitive: p.waterloggingSensitive ?? true,
        provenanceSource: p.provenanceSource ?? 'UAS Bengaluru / ICAR PoP (v1)',
        profileVersion: 'uasb-v1',
        sourceReviewDate: '2026-01-15',
        validationStatus: p.validationStatus ?? 'agronomist-validated',
        effectiveFrom: new Date('2026-01-01'),
        ...p,
      } as CropAgronomicProfile,
    ],
  });

  return [
    make('1', 'Finger Millet (Ragi)', 'Cereal', 115, 'Low', {
      seasons: ['Kharif', 'Summer'],
      sowingMonthsKharif: [6, 7, 8],
      sowingMonthsSummer: [1, 2],
      phMin: 5.0,
      phMax: 7.5,
      phAbsoluteMin: 4.5,
      phAbsoluteMax: 8.2,
      sandMinPct: 25,
      sandMaxPct: 80,
      clayMinPct: 10,
      clayMaxPct: 35,
      optTempMinC: 18,
      optTempMaxC: 32,
      seasonRainMinMm: 350,
      seasonRainMaxMm: 850,
      seasonalWaterMmMin: 300,
      seasonalWaterMmMax: 450,
      compatibleIrrigation: ['Rainfed', 'Sprinkler', 'Borewell'],
      provenanceSource: 'UAS Bengaluru AICRP Small Millets PoP',
    }),
    make('2', 'Paddy (Rice)', 'Cereal', 130, 'High', {
      seasons: ['Kharif', 'Summer'],
      sowingMonthsKharif: [6, 7, 8],
      sowingMonthsSummer: [1, 2],
      phMin: 5.0,
      phMax: 6.8,
      phAbsoluteMin: 4.5,
      phAbsoluteMax: 8.0,
      sandMinPct: 0,
      sandMaxPct: 45,
      clayMinPct: 20,
      clayMaxPct: 65,
      optTempMinC: 20,
      optTempMaxC: 34,
      seasonRainMinMm: 900,
      seasonRainMaxMm: 2500,
      seasonalWaterMmMin: 1000,
      seasonalWaterMmMax: 1400,
      compatibleIrrigation: ['Canal', 'Borewell', 'Rainfed'],
      waterloggingSensitive: false,
      provenanceSource: 'UAS Bengaluru Paddy PoP',
    }),
    make('3', 'Bengal Gram (Chana)', 'Pulse', 105, 'Low', {
      rotationFamily: 'Fabaceae',
      incompatiblePrevFamilies: ['Fabaceae'],
      beneficialPrevFamilies: ['Poaceae', 'Malvaceae'],
      seasons: ['Rabi'],
      sowingMonthsKharif: [],
      sowingMonthsRabi: [10, 11],
      phMin: 6.0,
      phMax: 8.2,
      phAbsoluteMin: 5.5,
      phAbsoluteMax: 8.6,
      sandMinPct: 10,
      sandMaxPct: 55,
      clayMinPct: 20,
      clayMaxPct: 55,
      optTempMinC: 14,
      optTempMaxC: 28,
      lethalTempMinC: 6,
      lethalTempMaxC: 35,
      seasonRainMinMm: 100,
      seasonRainMaxMm: 450,
      seasonalWaterMmMin: 250,
      seasonalWaterMmMax: 400,
      compatibleIrrigation: ['Rainfed', 'Sprinkler', 'Borewell', 'Canal'],
      provenanceSource: 'UAS Dharwad Chickpea PoP',
    }),
    make('4', 'Cotton', 'Cash Crop', 165, 'Medium', {
      rotationFamily: 'Malvaceae',
      incompatiblePrevFamilies: ['Malvaceae'],
      beneficialPrevFamilies: ['Fabaceae', 'Poaceae'],
      rootDepthClass: 'deep',
      seasons: ['Kharif'],
      sowingMonthsKharif: [6, 7],
      phMin: 5.8,
      phMax: 8.2,
      phAbsoluteMin: 5.0,
      phAbsoluteMax: 8.7,
      sandMinPct: 10,
      sandMaxPct: 50,
      clayMinPct: 25,
      clayMaxPct: 65,
      optTempMinC: 21,
      optTempMaxC: 35,
      seasonRainMinMm: 500,
      seasonRainMaxMm: 1000,
      seasonalWaterMmMin: 600,
      seasonalWaterMmMax: 950,
      compatibleIrrigation: ['Rainfed', 'Drip', 'Canal', 'Borewell'],
      provenanceSource: 'UAS Dharwad/Raichur Cotton PoP',
    }),
  ];
}

function createHarness(opts: {
  parcel?: Partial<{
    parcelId: string;
    farmerProfileId: string;
    parcelName: string | null;
    areaHectares: number | null;
    latitude: number | null;
    longitude: number | null;
    locationAccuracy: string;
    district: string | null;
    state: string | null;
    irrigationType: string | null;
    soilType: string | null;
  }>;
  soil?: { pH: number; sandPercent: number; clayPercent: number; siltPercent: number; organicCarbonGPerKg: number | null; nitrogenGPerKg: number | null } | null;
  normals?: { minT: number; maxT: number; rain: number; season: string } | null;
  catalog?: Array<{ crop: Crop; profiles: CropAgronomicProfile[] }>;
  districtPriors?: Record<string, { areaSharePct: number; meanYieldTPerHa: number; yieldCv: number }>;
  shortWeatherObservedAt?: string;
}) {
  const runsRepo = {
    create: jest.fn((x) => x),
    save: jest.fn(async (x) => ({ ...x, createdAt: new Date('2026-12-05T00:00:00Z') })),
    findOne: jest.fn(),
    find: jest.fn(async () => []),
  } as any;
  const itemsRepo = {
    create: jest.fn((x) => x),
    save: jest.fn(async (x) => x),
  } as any;
  const feedbackRepo = {
    create: jest.fn((x) => x),
    save: jest.fn(async (x) => ({ id: 'fb-1', ...x })),
  } as any;

  const defaultParcel = {
    parcelId: 'p-ka-1',
    farmerProfileId: 'fp-1',
    parcelName: 'Kolar Red Loam Plot',
    areaHectares: 1.5,
    latitude: 13.13,
    longitude: 78.13,
    locationAccuracy: 'gps',
    district: 'Kolar',
    state: 'Karnataka',
    irrigationType: 'Rainfed',
    soilType: 'Red Loamy',
    ...opts.parcel,
  };

  const parcelProvider = {
    getOwnedParcelContext: jest.fn(async (parcelId: string, userId: string) => {
      if (userId !== 'farmer-owner') {
        throw new ForbiddenException('You do not own this land parcel');
      }
      return { ...defaultParcel, parcelId };
    }),
  };

  const soilProvider = {
    getDetailedParcelSoil: jest.fn(async () => {
      if (opts.soil === null) {
        throw new Error('SoilGrids unavailable');
      }
      const s = opts.soil ?? {
        pH: 6.3,
        sandPercent: 52,
        clayPercent: 22,
        siltPercent: 26,
        organicCarbonGPerKg: 6.8,
        nitrogenGPerKg: 0.65,
      };
      return {
        source: 'ISRIC SoilGrids v2.0',
        retrievedAt: new Date().toISOString(),
        depthsReturned: ['0-5cm', '15-30cm'],
        hasSubsoilDepth: true,
        uncertainty: { pHIqrWidth: 0.6 },
        topsoil: {
          pH: s.pH,
          sandPercent: s.sandPercent,
          clayPercent: s.clayPercent,
          siltPercent: s.siltPercent,
          organicCarbonGPerKg: s.organicCarbonGPerKg,
          nitrogenGPerKg: s.nitrogenGPerKg,
          bulkDensityGPerCm3: 1.32,
        },
      };
    }),
    scoreWithRule: (rule: any, soil: any) => new SoilSuitabilityEngine().assessWithRule(rule, soil),
  };

  const climateNormalsProvider = {
    findSeasonalNormals: jest.fn(async (_state: string, _dist: string, season: string) => {
      if (opts.normals === null) {
        return {
          available: false,
          stateName: defaultParcel.state,
          districtName: defaultParcel.district,
          agroClimaticZone: null,
          season,
          seasonalMeanTempMinC: null,
          seasonalMeanTempMaxC: null,
          seasonalRainfallMm: null,
          rainyDaysMean: null,
          sourceDataset: 'IMD District Normals',
          datasetVersion: null,
          baselinePeriod: 'unavailable',
          unavailableReason: 'Normals missing for test fixture',
        };
      }
      const n = opts.normals ?? { minT: 20, maxT: 30, rain: 620, season };
      return {
        available: true,
        stateName: defaultParcel.state,
        districtName: defaultParcel.district,
        agroClimaticZone: 'Eastern Dry Zone (Karnataka)',
        season,
        seasonalMeanTempMinC: n.minT,
        seasonalMeanTempMaxC: n.maxT,
        seasonalRainfallMm: n.rain,
        rainyDaysMean: 34,
        sourceDataset: 'IMD 1991-2020 District Normals',
        datasetVersion: 'v1',
        baselinePeriod: '1991-2020',
        unavailableReason: null,
      };
    }),
  };

  const weatherProvider = {
    getShortTermWeatherSummary: jest.fn(async () => ({
      currentTemperatureC: 25,
      currentHumidityPct: 68,
      forecastDaysCount: 5,
      forecastMinTempC: 19,
      forecastMaxTempC: 31,
      forecastTotalRainfallMm: 18,
      hasHeatStressSignal: false,
      hasHeavyRainSignal: false,
      observedAt: opts.shortWeatherObservedAt ?? new Date().toISOString(),
    })),
  };

  const districtHistoryProvider = {
    findDistrictHistoryPrior: jest.fn(async (_s: string, _d: string, season: string, cropName: string) => {
      const hit = opts.districtPriors?.[cropName];
      if (!hit) {
        return {
          available: false,
          stateName: defaultParcel.state,
          districtName: defaultParcel.district,
          season,
          historicalAreaSharePct: null,
          meanYieldTPerHa: null,
          yieldVolatilityCv: null,
          yearsObserved: 0,
          sourceDataset: null,
          licenseName: null,
          priorNote: 'No census prior loaded',
        };
      }
      return {
        available: true,
        stateName: defaultParcel.state,
        districtName: defaultParcel.district,
        season,
        historicalAreaSharePct: hit.areaSharePct,
        meanYieldTPerHa: hit.meanYieldTPerHa,
        yieldVolatilityCv: hit.yieldCv,
        yearsObserved: 10,
        sourceDataset: 'ICRISAT Karnataka District Census (2012-2021)',
        licenseName: 'CC BY 4.0',
        priorNote: `Historical area share ${hit.areaSharePct}%`,
      };
    }),
  };

  const orchestrator = new CropRecommendationOrchestrator(
    runsRepo,
    itemsRepo,
    feedbackRepo,
    parcelProvider as any,
    { getCatalogWithProfiles: jest.fn(async () => opts.catalog ?? buildCropCatalog()) } as any,
    { getParcelRotationHistory: jest.fn(async () => []) } as any,
    soilProvider as any,
    climateNormalsProvider as any,
    weatherProvider as any,
    new EvidenceQualityValidator(),
    new AgronomicEligibilityEngine(),
    new AgronomicScoringEngine(soilProvider as any),
    new MarketOpportunityService(
      { getCommodityMarketSummary: jest.fn(async () => null) } as any,
      { getShortTermPriceSignal: jest.fn(async () => ({ available: false })) } as any,
      new EvidenceQualityValidator(),
    ),
    new RecommendationExplanationService(
      { searchRag: jest.fn(async () => ({ results: [] })) } as any,
      { generateResponse: jest.fn(async () => { throw new Error('offline'); }) } as any,
    ),
    districtHistoryProvider as any,
  );

  return { orchestrator, runsRepo, feedbackRepo };
}

describe('Phase 4 Crop Recommendation Intelligence', () => {
  it('Golden Parcel 1 (Kolar Kharif Rainfed Red Loam): deterministically ranks Ragi #1, rejects high-water Rainfed Paddy & Rabi Chana, preserves rule lineage', async () => {
    const { orchestrator } = createHarness({
      parcel: { district: 'Kolar', state: 'Karnataka', irrigationType: 'Rainfed' },
      soil: { pH: 6.3, sandPercent: 52, clayPercent: 22, siltPercent: 26, organicCarbonGPerKg: 6.8, nitrogenGPerKg: 0.65 },
      normals: { minT: 20, maxT: 30, rain: 620, season: 'Kharif' },
    });

    const first = await orchestrator.analyzeParcel('farmer-owner', {
      parcelId: 'p-ka-1',
      season: 'Kharif',
      sowingMonth: 7,
      includeMarketSignals: false,
    });
    const second = await orchestrator.analyzeParcel('farmer-owner', {
      parcelId: 'p-ka-1',
      season: 'Kharif',
      sowingMonth: 7,
      includeMarketSignals: false,
    });

    expect(first.abstained).toBe(false);
    expect(first.recommendationStatus).toBe('partial_available'); // modeled 250m soil
    expect(first.topRankExplanation).toContain('Ranked #1');
    expect(first.scoringDisclaimer).toContain('not trained ML probabilities');
    expect(first.recommendations[0].cropName).toBe('Finger Millet (Ragi)');
    expect(first.recommendations[0].scoreType).toBe('deterministic_rule_suitability_score');
    expect(first.recommendations[0].matchedFactors).toContain('soil_ph');
    expect(first.recommendations[0].notEvaluatedFactors).toContain('phosphorus_and_potassium');
    expect(first.recommendations[0].ruleEvaluations?.length).toBeGreaterThanOrEqual(8);

    // Determinism
    expect(first.recommendations.map((c) => [c.cropName, c.agronomicSuitabilityScore])).toEqual(
      second.recommendations.map((c) => [c.cropName, c.agronomicSuitabilityScore]),
    );

    // Rainfed Paddy (requires 1000+ mm) and Rabi-only Bengal Gram must be hard rejected
    const rejectedNames = first.ineligibleOrInsufficient.map((c) => c.cropName);
    expect(rejectedNames).toContain('Paddy (Rice)');
    expect(rejectedNames).toContain('Bengal Gram (Chana)');
  });

  it('Golden Parcel 2 (Belagavi Black-Cotton Kharif) & Golden Parcel 3 (Northern Dry Rabi)', async () => {
    const blackSoilKharif = createHarness({
      parcel: { district: 'Belagavi', state: 'Karnataka', irrigationType: 'Drip', soilType: 'Black Cotton' },
      soil: { pH: 7.4, sandPercent: 25, clayPercent: 45, siltPercent: 30, organicCarbonGPerKg: 5.5, nitrogenGPerKg: 0.55 },
      normals: { minT: 22, maxT: 32, rain: 700, season: 'Kharif' },
    });
    const resKharif = await blackSoilKharif.orchestrator.analyzeParcel('farmer-owner', {
      parcelId: 'p-ka-2',
      season: 'Kharif',
      sowingMonth: 6,
      includeMarketSignals: false,
    });
    expect(resKharif.abstained).toBe(false);
    expect(resKharif.recommendations.some((c) => c.cropName === 'Cotton')).toBe(true);

    const northernDryRabi = createHarness({
      parcel: { district: 'Vijayapura', state: 'Karnataka', irrigationType: 'Sprinkler', soilType: 'Deep Black' },
      soil: { pH: 7.3, sandPercent: 28, clayPercent: 40, siltPercent: 32, organicCarbonGPerKg: 5.2, nitrogenGPerKg: 0.45 },
      normals: { minT: 16, maxT: 26, rain: 180, season: 'Rabi' },
    });
    const resRabi = await northernDryRabi.orchestrator.analyzeParcel('farmer-owner', {
      parcelId: 'p-ka-3',
      season: 'Rabi',
      sowingMonth: 11,
      includeMarketSignals: false,
    });
    expect(resRabi.abstained).toBe(false);
    expect(resRabi.recommendations[0].cropName).toBe('Bengal Gram (Chana)');
  });

  it('Mandatory Abstention on missing/invalid coordinates, missing soil, missing irrigation, unknown season, or zero eligible crops', async () => {
    // Missing coordinates
    const noCoords = createHarness({ parcel: { latitude: null, longitude: null } });
    const resNoCoords = await noCoords.orchestrator.analyzeParcel('farmer-owner', {
      parcelId: 'p-ka-1',
      season: 'Kharif',
    });
    expect(resNoCoords.abstained).toBe(true);
    expect(resNoCoords.recommendationStatus).toBe('abstained');
    expect(resNoCoords.missingInputs).toContain('parcel_coordinates');
    expect(resNoCoords.recommendations).toHaveLength(0);

    // Invalid out-of-range coordinates
    const badCoords = createHarness({ parcel: { latitude: 135, longitude: 78 } });
    const resBadCoords = await badCoords.orchestrator.analyzeParcel('farmer-owner', {
      parcelId: 'p-ka-1',
      season: 'Kharif',
    });
    expect(resBadCoords.abstained).toBe(true);
    expect(resBadCoords.missingInputs).toContain('parcel_coordinates');

    // Missing soil profile
    const noSoil = createHarness({ soil: null });
    const resNoSoil = await noSoil.orchestrator.analyzeParcel('farmer-owner', {
      parcelId: 'p-ka-1',
      season: 'Kharif',
    });
    expect(resNoSoil.abstained).toBe(true);
    expect(resNoSoil.missingInputs).toContain('soil_profile');

    // Missing irrigation
    const noIrrigation = createHarness({ parcel: { irrigationType: null } });
    const resNoIrr = await noIrrigation.orchestrator.analyzeParcel('farmer-owner', {
      parcelId: 'p-ka-1',
      season: 'Kharif',
    });
    expect(resNoIrr.abstained).toBe(true);
    expect(resNoIrr.missingInputs).toContain('irrigation_type');

    // Missing season (does not silently default to Kharif)
    const noSeason = createHarness({});
    const resNoSeason = await noSeason.orchestrator.analyzeParcel('farmer-owner', {
      parcelId: 'p-ka-1',
    });
    expect(resNoSeason.abstained).toBe(true);
    expect(resNoSeason.missingInputs).toContain('season');

    // Incompatible conditions (extreme pH 3.2 -> zero surviving crops)
    const extremeSoil = createHarness({
      soil: { pH: 3.2, sandPercent: 50, clayPercent: 25, siltPercent: 25, organicCarbonGPerKg: 5, nitrogenGPerKg: 0.5 },
    });
    const resZeroCrops = await extremeSoil.orchestrator.analyzeParcel('farmer-owner', {
      parcelId: 'p-ka-1',
      season: 'Kharif',
    });
    expect(resZeroCrops.abstained).toBe(true);
    expect(resZeroCrops.status).toBe('no-eligible-crops');
    expect(resZeroCrops.recommendations).toHaveLength(0);
  });

  it('Enforces unverified agronomic rule blocking and ensures district history prior cannot override hard constraints', async () => {
    const customCatalog = buildCropCatalog();
    // Mark Cotton rule as having unknown provenance source
    const cottonIdx = customCatalog.findIndex((c) => c.crop.cropName === 'Cotton');
    customCatalog[cottonIdx].profiles[0].provenanceSource = 'unknown';

    const harness = createHarness({
      catalog: customCatalog,
      parcel: { irrigationType: 'Rainfed' },
      normals: { minT: 20, maxT: 30, rain: 550, season: 'Kharif' },
      districtPriors: {
        // Paddy has huge historical share, yet must STILL be rejected under Rainfed 550mm!
        'Paddy (Rice)': { areaSharePct: 72.0, meanYieldTPerHa: 4.1, yieldCv: 0.12 },
      },
    });

    const res = await harness.orchestrator.analyzeParcel('farmer-owner', {
      parcelId: 'p-ka-1',
      season: 'Kharif',
      sowingMonth: 7,
      includeMarketSignals: false,
    });

    const cottonOut = res.ineligibleOrInsufficient.find((c) => c.cropName === 'Cotton');
    expect(cottonOut?.eligibility).toBe('insufficient-evidence');
    expect(cottonOut?.ruleEvaluations?.[0].requiresAgronomistReview).toBe(true);

    const paddyOut = res.ineligibleOrInsufficient.find((c) => c.cropName === 'Paddy (Rice)');
    expect(paddyOut?.eligibility).toBe('ineligible');
    expect(res.recommendations.some((c) => c.cropName === 'Paddy (Rice)')).toBe(false);
  });

  it('Evaluates lab SHC P & K only when genuine lab measurements are provided & marks stale weather', async () => {
    const staleObsDate = new Date(Date.now() - 48 * 3600 * 1000).toISOString();
    const { orchestrator } = createHarness({ shortWeatherObservedAt: staleObsDate });
    const res = await orchestrator.analyzeParcel('farmer-owner', {
      parcelId: 'p-ka-1',
      season: 'Kharif',
      sowingMonth: 7,
      soilHealthCard: {
        pH: 6.4,
        organicCarbonPct: 0.78,
        nitrogenKgHa: 310,
        phosphorusKgHa: 24,
        potassiumKgHa: 185,
        labName: 'KVK Kolar Soil Lab',
      },
    });

    expect(res.evidenceQuality.soil.reliabilityTier).toBe('lab-measured');
    expect(res.evidenceQuality.shortTermWeather.freshnessStatus).toBe('expired');
    expect(res.recommendations[0].matchedFactors).toContain('phosphorus_and_potassium');
    expect(res.recommendations[0].matchedFactors).toContain('nitrogen');
  });

  it('Enforces JWT auth guard, DTO validation, cross-farmer parcel isolation, POST /crop-recommendations alias, and unverified feedback flag', async () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, CropRecommendationsController);
    expect(guards).toContain(JwtAuthGuard);

    const orchestratorMock: any = {
      analyzeParcel: jest.fn(async (_uid: string, dto: AnalyzeCropRecommendationDto) => ({
        runId: 'run-1',
        parcelId: dto.parcelId,
        abstained: false,
      })),
    };
    const controller = new CropRecommendationsController(orchestratorMock);
    const resp = await controller.recommend({ user: { id: 'farmer-1' } }, { parcelId: '1', season: 'Kharif' });
    expect(resp.data.parcelId).toBe('1');

    // DTO validation rejects fabricated pH > 14
    const pipe = new ValidationPipe({ transform: true, whitelist: true });
    await expect(
      pipe.transform(
        {
          parcelId: '1',
          season: 'Kharif',
          soilHealthCard: { pH: 19 },
        },
        { type: 'body', metatype: AnalyzeCropRecommendationDto },
      ),
    ).rejects.toThrow();

    // Cross-farmer ownership check & feedback separation
    const { orchestrator, runsRepo, feedbackRepo } = createHarness({});
    await expect(
      orchestrator.analyzeParcel('other-farmer-99', { parcelId: 'p-ka-1', season: 'Kharif' }),
    ).rejects.toThrow(ForbiddenException);

    runsRepo.findOne.mockResolvedValue({ id: 'run-owned', parcelId: 'p-ka-1' });
    await expect(
      orchestrator.submitFeedback('run-owned', 'other-farmer-99', {
        cropId: '1',
        decisionStatus: 'accepted',
      }),
    ).rejects.toThrow(ForbiddenException);

    const savedFb = await orchestrator.submitFeedback('run-owned', 'farmer-owner', {
      cropId: '1',
      decisionStatus: 'accepted',
      actualCropPlanted: 'Finger Millet (Ragi)',
      sowingDate: '2026-07-10',
      harvestOutcomeSummary: '3.2 t/ha harvested (farmer self-report)',
    });
    expect(feedbackRepo.save).toHaveBeenCalledTimes(1);
    expect(savedFb.isGroundTruthVerified).toBe(false);
    expect(savedFb.actualCropPlanted).toBe('Finger Millet (Ragi)');
  });
});
