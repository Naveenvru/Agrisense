import { ForbiddenException } from '@nestjs/common';
import { MlMarketSignalAdapter } from './adapters/ml-market-signal.adapter';
import { CropRecommendationOrchestrator } from './crop-recommendation.orchestrator';
import { AgronomicEligibilityEngine } from './engines/agronomic-eligibility.engine';
import { AgronomicScoringEngine } from './engines/agronomic-scoring.engine';
import { MarketOpportunityService } from './services/market-opportunity.service';
import { RecommendationExplanationService } from './services/recommendation-explanation.service';
import { SoilSuitabilityEngine } from '../soil-intelligence/soil-suitability.engine';
import { EvidenceQualityValidator } from './validators/evidence-quality.validator';

describe('MlMarketSignalAdapter & CropRecommendationOrchestrator', () => {
  it('skips ML short-term price forecast when validationR2 is below threshold or negative', async () => {
    const aiMock = {
      getForecast: jest.fn().mockResolvedValue({
        projectedPrice: 3100,
        priceChangePct: 2.5,
        trendDirection: 'up',
        forecastHorizonDays: 7,
        forecastTargetDate: '2026-12-10',
        modelId: 'stage5-v1',
        validationR2: -1.11,
        validationWape: 18.4,
      }),
    } as any;

    const adapter = new MlMarketSignalAdapter(aiMock);
    const today = new Date().toISOString().slice(0, 10);
    const series = Array.from({ length: 35 }, (_, i) => ({
      date: `2026-11-${String((i % 28) + 1).padStart(2, '0')}`,
      modalPrice: 2900 + i,
      source: 'data_gov_in_agmarknet',
      isVerified: true as const,
      provenanceTier: 'official' as const,
    }));

    const signal = await adapter.getShortTermPriceSignal({
      commodity: 'Tomato',
      district: 'Kolar',
      state: 'Karnataka',
      recordCount: 35,
      latestObservedDate: today,
      avgModalPrice: 2950,
      minPrice: 2500,
      maxPrice: 3400,
      volatilityCv: 0.08,
      unit: 'INR/Quintal',
      sources: ['AGMARKNET'],
      recentSeriesForMl: series,
      latestMarketName: 'Kolar APMC',
    });

    expect(signal.available).toBe(false);
    expect(signal.projectedModalPrice).toBeNull();
    expect(signal.unavailableReason).toContain('0.3');
  });

  it('orchestrates analysis end-to-end with deterministic fallback when LLMs are offline and enforces ownership', async () => {
    const runsRepo = {
      create: jest.fn((x) => x),
      save: jest.fn(async (x) => ({ ...x, createdAt: new Date('2026-12-04T00:00:00Z') })),
      findOne: jest.fn(),
      createQueryBuilder: jest.fn(),
    } as any;
    const itemsRepo = {
      create: jest.fn((x) => x),
      save: jest.fn(async (x) => x),
    } as any;
    const feedbackRepo = {
      create: jest.fn((x) => x),
      save: jest.fn(async (x) => x),
    } as any;

    const parcelProvider = {
      getOwnedParcelContext: jest.fn(async (parcelId: string, userId: string) => {
        if (userId !== 'owner-1') throw new ForbiddenException('Not owner');
        return {
          parcelId,
          farmerProfileId: 'fp-1',
          parcelName: 'Mandya Plot',
          areaHectares: 1.2,
          latitude: 12.52,
          longitude: 76.89,
          locationAccuracy: 'gps',
          district: 'Mandya',
          state: 'Karnataka',
          irrigationType: 'Canal',
          soilType: 'Red Loamy',
        };
      }),
    };

    const cropProfileProvider = {
      getCatalogWithProfiles: jest.fn(async () => [
        {
          crop: {
            id: '2',
            cropName: 'Finger Millet (Ragi)',
            scientificName: 'Eleusine coracana',
            cropCategory: 'Millet',
            durationDays: 110,
          },
          profiles: [
            {
              id: '2',
              cropId: '2',
              varietyName: 'GPU-28',
              agroClimaticZone: 'Karnataka-Baseline',
              rotationFamily: 'Poaceae',
              incompatiblePrevFamilies: ['Poaceae'],
              beneficialPrevFamilies: ['Fabaceae'],
              minRotationGapSeasons: 1,
              rootDepthClass: 'shallow',
              recommendedSoilDepthsCm: ['0-5cm'],
              seasons: ['Kharif'],
              sowingMonthsKharif: [6, 7, 8],
              sowingMonthsRabi: [],
              sowingMonthsSummer: [],
              phMin: 5.0,
              phMax: 7.5,
              phAbsoluteMin: 4.5,
              phAbsoluteMax: 8.2,
              sandMinPct: 25,
              sandMaxPct: 70,
              clayMinPct: 10,
              clayMaxPct: 35,
              optTempMinC: 20,
              optTempMaxC: 32,
              lethalTempMinC: 10,
              lethalTempMaxC: 41,
              seasonRainMinMm: 450,
              seasonRainMaxMm: 950,
              seasonalWaterMmMin: 450,
              seasonalWaterMmMax: 700,
              compatibleIrrigation: ['Rainfed', 'Canal'],
              waterloggingSensitive: true,
              provenanceSource: 'UAS Bengaluru',
              profileVersion: 'v1.0-draft',
              validationStatus: 'draft-pending-agronomist-signoff',
              effectiveFrom: new Date(),
            },
          ],
        },
      ]),
    };

    const orchestrator = new CropRecommendationOrchestrator(
      runsRepo,
      itemsRepo,
      feedbackRepo,
      parcelProvider,
      cropProfileProvider as any,
      { getParcelRotationHistory: jest.fn(async () => []) },
      {
        getDetailedParcelSoil: jest.fn(async () => ({
          topsoil: {
            pH: 6.2,
            sandPercent: 48,
            clayPercent: 22,
            siltPercent: 30,
            organicCarbonGPerKg: 7.5,
            nitrogenGPerKg: 0.6,
            bulkDensityGPerCm3: 1.3,
          },
          subsoil: null,
          hasSubsoilDepth: false,
          depthsReturned: ['0-5cm'],
          uncertainty: { pHIqrWidth: 0.8, sandIqrWidth: 7, clayIqrWidth: 6 },
          source: 'ISRIC SoilGrids v2.0',
          spatialResolutionMeters: 250,
          retrievedAt: new Date().toISOString(),
        })),
        scoreWithRule: (rule, soil) => new SoilSuitabilityEngine().assessWithRule(rule, soil),
      },
      {
        findSeasonalNormals: jest.fn(async () => ({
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
          unavailableReason: 'No seeded normals',
        })),
      },
      {
        getShortTermWeatherSummary: jest.fn(async () => ({
          currentTemperatureC: 26,
          currentHumidityPct: 70,
          forecastDaysCount: 5,
          forecastMinTempC: 21,
          forecastMaxTempC: 30,
          forecastTotalRainfallMm: 18,
          hasHeatStressSignal: false,
          hasHeavyRainSignal: false,
          observedAt: new Date().toISOString(),
        })),
      },
      new EvidenceQualityValidator(),
      new AgronomicEligibilityEngine(),
      new AgronomicScoringEngine({
        getDetailedParcelSoil: jest.fn(),
        scoreWithRule: (rule, soil) => new SoilSuitabilityEngine().assessWithRule(rule, soil),
      }),
      new MarketOpportunityService(
        {
          getCommodityMarketSummary: jest.fn(async () => ({
            commodity: 'Ragi',
            district: 'Mandya',
            state: 'Karnataka',
            recordCount: 10,
            latestObservedDate: new Date().toISOString().slice(0, 10),
            avgModalPrice: 3400,
            minPrice: 3100,
            maxPrice: 3700,
            volatilityCv: 0.05,
            unit: 'INR/Quintal',
            sources: ['AGMARKNET'],
            recentSeriesForMl: [],
            latestMarketName: 'Mandya APMC',
          })),
        },
        {
          getShortTermPriceSignal: jest.fn(async () => ({
            available: false,
            horizonDays: null,
            forecastTargetDate: null,
            projectedModalPrice: null,
            priceChangePct: null,
            trendDirection: null,
            modelId: null,
            validationR2: null,
            validationWape: null,
            disclaimer: '',
            unavailableReason: '<31 obs',
          })),
        },
        new EvidenceQualityValidator(),
      ),
      new RecommendationExplanationService(
        {
          searchRag: jest.fn(async () => {
            throw new Error('offline');
          }),
          chatRag: jest.fn(async () => {
            throw new Error('offline');
          }),
        } as any,
        {
          generateResponse: jest.fn(async () => {
            throw new Error('offline');
          }),
        } as any,
      ),
    );

    await expect(
      orchestrator.analyzeParcel('attacker-2', { parcelId: '1', season: 'Kharif' }),
    ).rejects.toThrow(ForbiddenException);

    const res = await orchestrator.analyzeParcel('owner-1', {
      parcelId: '1',
      season: 'Kharif',
      sowingMonth: 7,
      language: 'en',
    });

    expect(res.status).toBe('partial-evidence');
    expect(res.recommendations).toHaveLength(1);
    expect(res.recommendations[0].cropName).toBe('Finger Millet (Ragi)');
    expect(res.recommendations[0].agronomicRank).toBe(1);
    expect(res.recommendations[0].agronomicFactorScores.agroClimate).toBeNull();
    expect(res.explanation?.provider).toBe('deterministic-template-fallback');
    expect(runsRepo.save).toHaveBeenCalledTimes(1);
    expect(itemsRepo.save).toHaveBeenCalledTimes(1);
  });
});
