import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { Repository } from 'typeorm';
import { CropAgronomicProfile } from '../crops/crop-agronomic-profile.entity';
import { DetailedSoilGridsProfile } from '../soil-intelligence/soilgrids.types';
import { ClimateNormalsEvidence } from '../weather/climate-normals.service';
import { CropRecommendationFeedback } from './entities/crop-recommendation-feedback.entity';
import { CropRecommendationItem } from './entities/crop-recommendation-item.entity';
import {
  CropRecommendationRun,
  RecommendationRunStatus,
} from './entities/crop-recommendation-run.entity';
import {
  AnalyzeCropRecommendationDto,
  CropRecommendationFeedbackDto,
} from './dto/crop-recommendation.dto';
import { AgronomicEligibilityEngine } from './engines/agronomic-eligibility.engine';
import {
  AGRONOMIC_ENGINE_VERSION,
  AgronomicScoringEngine,
} from './engines/agronomic-scoring.engine';
import {
  AgronomicScoredCandidate,
  DEFAULT_AGRONOMIC_WEIGHTS,
  MarketAssessmentResult,
  RotationHistoryRecord,
  ShortTermWeatherData,
  ValidatedEvidenceBundle,
} from './interfaces/crop-recommendation.types';
import {
  CLIMATE_NORMALS_PROVIDER,
  CROP_HISTORY_PROVIDER,
  CROP_PROFILE_PROVIDER,
  DISTRICT_CROP_HISTORY_PROVIDER,
  IAgroClimaticNormalsProvider,
  ICropHistoryProvider,
  ICropProfileProvider,
  IDistrictCropHistoryProvider,
  IParcelContextProvider,
  ISoilEvidenceProvider,
  IWeatherEvidenceProvider,
  PARCEL_CONTEXT_PROVIDER,
  SOIL_EVIDENCE_PROVIDER,
  WEATHER_EVIDENCE_PROVIDER,
} from './interfaces/evidence-providers.interface';
import { MarketOpportunityService } from './services/market-opportunity.service';
import {
  ExplanationGenerationResult,
  RecommendationExplanationService,
} from './services/recommendation-explanation.service';
import { EvidenceQualityValidator } from './validators/evidence-quality.validator';

export interface RecommendationRunResponse {
  runId: string;
  parcelId: string;
  parcelName: string | null;
  district: string | null;
  state: string | null;
  season: 'Kharif' | 'Rabi' | 'Summer' | 'Year-round';
  sowingMonth: number | null;
  status: RecommendationRunStatus;
  recommendationStatus: 'available' | 'partial_available' | 'abstained' | 'no_eligible_crops';
  abstained: boolean;
  missingInputs: string[];
  reason: string | null;
  requiredFarmerActions: string[];
  topRankExplanation: string | null;
  scoringDisclaimer: string;
  engineVersion: string;
  scoringWeights: typeof DEFAULT_AGRONOMIC_WEIGHTS;
  createdAt: string;
  limitations: string[];
  evidenceQuality: {
    soil: Omit<ValidatedEvidenceBundle['soil'], 'data'>;
    agroClimate: Omit<ValidatedEvidenceBundle['agroClimate'], 'data'>;
    shortTermWeather: Omit<ValidatedEvidenceBundle['shortTermWeather'], 'data'>;
    rotation: Omit<ValidatedEvidenceBundle['rotation'], 'data'>;
  };
  evidenceSnapshot: ValidatedEvidenceBundle;
  recommendations: AgronomicScoredCandidate[];
  ineligibleOrInsufficient: AgronomicScoredCandidate[];
  explanation: ExplanationGenerationResult | null;
}

@Injectable()
export class CropRecommendationOrchestrator {
  private readonly logger = new Logger(CropRecommendationOrchestrator.name);

  constructor(
    @InjectRepository(CropRecommendationRun)
    private readonly runsRepo: Repository<CropRecommendationRun>,
    @InjectRepository(CropRecommendationItem)
    private readonly itemsRepo: Repository<CropRecommendationItem>,
    @InjectRepository(CropRecommendationFeedback)
    private readonly feedbackRepo: Repository<CropRecommendationFeedback>,
    @Inject(PARCEL_CONTEXT_PROVIDER)
    private readonly parcelProvider: IParcelContextProvider,
    @Inject(CROP_PROFILE_PROVIDER)
    private readonly cropProfileProvider: ICropProfileProvider,
    @Inject(CROP_HISTORY_PROVIDER)
    private readonly cropHistoryProvider: ICropHistoryProvider,
    @Inject(SOIL_EVIDENCE_PROVIDER)
    private readonly soilProvider: ISoilEvidenceProvider,
    @Inject(CLIMATE_NORMALS_PROVIDER)
    private readonly climateNormalsProvider: IAgroClimaticNormalsProvider,
    @Inject(WEATHER_EVIDENCE_PROVIDER)
    private readonly weatherProvider: IWeatherEvidenceProvider,
    private readonly evidenceValidator: EvidenceQualityValidator,
    private readonly eligibilityEngine: AgronomicEligibilityEngine,
    private readonly scoringEngine: AgronomicScoringEngine,
    private readonly marketOpportunityService: MarketOpportunityService,
    private readonly explanationService: RecommendationExplanationService,
    @Optional()
    @Inject(DISTRICT_CROP_HISTORY_PROVIDER)
    private readonly districtHistoryProvider?: IDistrictCropHistoryProvider,
  ) {}

  async analyzeParcel(
    userId: string,
    dto: AnalyzeCropRecommendationDto,
  ): Promise<RecommendationRunResponse> {
    const sowingMonth = dto.sowingMonth ?? null;
    const language = dto.language ?? 'en';
    const includeMarketSignals = dto.includeMarketSignals ?? true;

    // 1. Verify parcel ownership & resolve location / administrative context
    const parcel = await this.parcelProvider.getOwnedParcelContext(dto.parcelId, userId);
    const effectiveIrrigation = dto.irrigationTypeOverride ?? parcel.irrigationType;

    const seasonMissing = !dto.season;
    const season: 'Kharif' | 'Rabi' | 'Summer' | 'Year-round' = dto.season ?? 'Kharif';

    const hasValidCoordinates =
      parcel.latitude !== null &&
      parcel.longitude !== null &&
      Number.isFinite(parcel.latitude) &&
      Number.isFinite(parcel.longitude) &&
      parcel.latitude >= -90 &&
      parcel.latitude <= 90 &&
      parcel.longitude >= -180 &&
      parcel.longitude <= 180;

    // 2. Gather multi-domain evidence in parallel (gracefully isolated error handling per domain)
    let modeledSoil: DetailedSoilGridsProfile | null = null;
    let soilError: string | null = null;
    const soilPromise = hasValidCoordinates
      ? this.soilProvider
          .getDetailedParcelSoil(parcel.latitude as number, parcel.longitude as number, parcel.parcelId)
          .then((res) => {
            modeledSoil = res;
          })
          .catch((err: any) => {
            soilError = err?.message || 'SoilGrids service request failed.';
          })
      : Promise.resolve().then(() => {
          soilError = 'Parcel GPS coordinates are missing or out of valid WGS84 bounds.';
        });

    let climateNormals: ClimateNormalsEvidence | null = null;
    let normalsError: string | null = null;
    const normalsPromise = this.climateNormalsProvider
      .findSeasonalNormals(parcel.state, parcel.district, season)
      .then((res) => {
        climateNormals = res;
      })
      .catch((err: any) => {
        normalsError = err?.message || 'Climate normals lookup failed.';
      });

    let shortTermWeather: ShortTermWeatherData | null = null;
    let weatherError: string | null = null;
    const weatherPromise = this.weatherProvider
      .getShortTermWeatherSummary(parcel.parcelId, userId)
      .then((res) => {
        shortTermWeather = res;
      })
      .catch((err: any) => {
        weatherError = err?.message || 'Short-term weather lookup failed.';
      });

    let rotationHistory: RotationHistoryRecord[] = [];
    const historyPromise = this.cropHistoryProvider
      .getParcelRotationHistory(parcel.parcelId, userId)
      .then((rows) => {
        rotationHistory = rows;
      })
      .catch((err: any) => {
        this.logger.warn(`Rotation history fetch failed for parcel ${parcel.parcelId}: ${err?.message || err}`);
      });

    const catalogPromise = this.cropProfileProvider.getCatalogWithProfiles();

    const [, , , , catalogWithProfiles] = await Promise.all([
      soilPromise,
      normalsPromise,
      weatherPromise,
      historyPromise,
      catalogPromise,
    ]);

    // 3. Common Layer 1 Evidence Quality Validation
    const validatedBundle: ValidatedEvidenceBundle = {
      parcel: {
        ...parcel,
        irrigationType: effectiveIrrigation,
      },
      soil: this.evidenceValidator.validateSoil({
        modeled: modeledSoil,
        soilGridsError: soilError,
        labCard: dto.soilHealthCard ?? null,
        parcelSoilType: parcel.soilType,
      }),
      agroClimate: this.evidenceValidator.validateAgroClimateNormals(
        climateNormals ?? {
          available: false,
          stateName: parcel.state ?? null,
          districtName: parcel.district ?? null,
          agroClimaticZone: null,
          season,
          seasonalRainfallMm: null,
          seasonalMeanTempMinC: null,
          seasonalMeanTempMaxC: null,
          rainyDaysMean: null,
          sourceDataset: 'IMD District Normals',
          datasetVersion: null,
          baselinePeriod: 'unavailable',
          unavailableReason: normalsError || 'Climate normals lookup returned no data.',
        },
      ),
      shortTermWeather: this.evidenceValidator.validateShortTermWeather(shortTermWeather, weatherError),
      rotation: this.evidenceValidator.validateRotationHistory(rotationHistory),
    };

    // 4. Evaluate Eligibility + District History Prior + Market Assessment + Deterministic Scoring
    const candidates: AgronomicScoredCandidate[] = [];

    for (const entry of catalogWithProfiles) {
      const selectedProfile = this.selectBestProfile(entry.profiles, season);

      const eligibilityEval = this.eligibilityEngine.evaluate({
        cropName: entry.crop.cropName,
        profile: selectedProfile,
        season,
        sowingMonth,
        irrigationType: effectiveIrrigation,
        evidence: validatedBundle,
      });

      const districtHistoryPrior = this.districtHistoryProvider
        ? await this.districtHistoryProvider.findDistrictHistoryPrior(
            parcel.state,
            parcel.district,
            season,
            entry.crop.cropName,
          )
        : undefined;

      const marketAssessment: MarketAssessmentResult = includeMarketSignals
        ? await this.marketOpportunityService.assessCandidateMarket({
            cropName: entry.crop.cropName,
            eligibility: eligibilityEval.eligibility,
            district: parcel.district,
            state: parcel.state,
          })
        : {
            status: 'insufficient-data',
            district: parcel.district,
            state: parcel.state,
            modalPriceInrPerQuintal: null,
            minPriceInrPerQuintal: null,
            maxPriceInrPerQuintal: null,
            volatilityCv: null,
            recordCount: 0,
            latestObservedDate: null,
            shortTermPriceSignal: null,
            sources: [],
            disclaimer:
              'Market intelligence omitted per request; agronomic suitability is strictly independent of market prices.',
          };

      const scored = this.scoringEngine.scoreCandidate({
        crop: entry.crop,
        profile: selectedProfile,
        eligibilityEval,
        season,
        sowingMonth,
        irrigationType: effectiveIrrigation,
        evidence: validatedBundle,
        marketAssessment,
        districtHistoryPrior,
        weights: DEFAULT_AGRONOMIC_WEIGHTS,
      });

      candidates.push(scored);
    }

    // 5. Strict Agronomic Ranking (marketAssessment cannot alter rank)
    const rankedCandidates = this.scoringEngine.rankCandidates(candidates);
    let eligibleOrConditional = rankedCandidates.filter(
      (c) =>
        (c.eligibility === 'eligible' || c.eligibility === 'conditional') &&
        c.agronomicRank !== null,
    );
    let ineligibleOrInsufficient = rankedCandidates
      .filter((c) => c.agronomicRank === null)
      .sort((a, b) => a.cropName.localeCompare(b.cropName));

    // 6. Mandatory Missing Inputs & Abstention Evaluation
    const abstention = this.evaluateAbstentionAndStatus({
      seasonMissing,
      hasValidCoordinates,
      irrigationMissing: !(effectiveIrrigation || '').trim(),
      evidence: validatedBundle,
      ranked: eligibleOrConditional,
    });

    if (abstention.abstained) {
      ineligibleOrInsufficient = [
        ...eligibleOrConditional.map((c) => ({
          ...c,
          agronomicRank: null,
          rankingExplanation: `Withheld: ${abstention.reason}`,
        })),
        ...ineligibleOrInsufficient,
      ];
      eligibleOrConditional = [];
    }

    const limitations = Array.from(
      new Set([
        ...this.collectRunLimitations(validatedBundle, eligibleOrConditional),
        ...(abstention.reason ? [abstention.reason] : []),
      ]),
    );
    const status = abstention.status;
    const topRankExplanation = abstention.abstained
      ? null
      : eligibleOrConditional[0]?.rankingExplanation ?? null;
    const scoringDisclaimer =
      'Suitability scores are deterministic rule-based agronomic evaluations (0-100), not trained ML probabilities.';

    // 7. Layer 4 Read-Only Explanation (cannot mutate eligibility, rank, or scores)
    const explanation = await this.explanationService.generateExplanation({
      userId,
      language,
      season,
      evidence: validatedBundle,
      candidates: eligibleOrConditional,
    });

    // 8. Persist immutable Run & Items snapshot
    const runId = randomUUID();
    const stripData = <T>(env: ValidatedEvidenceBundle[keyof Pick<ValidatedEvidenceBundle, 'soil' | 'agroClimate' | 'shortTermWeather' | 'rotation'>]) => {
      const { data: _omitted, ...meta } = env;
      return meta;
    };

    const evidenceQualityMeta = {
      soil: stripData(validatedBundle.soil),
      agroClimate: stripData(validatedBundle.agroClimate),
      shortTermWeather: stripData(validatedBundle.shortTermWeather),
      rotation: stripData(validatedBundle.rotation),
    };

    const runEntity = this.runsRepo.create({
      id: runId,
      farmerProfileId: parcel.farmerProfileId,
      parcelId: parcel.parcelId,
      season,
      sowingMonth,
      status,
      abstained: abstention.abstained,
      missingInputs: abstention.missingInputs,
      engineVersion: AGRONOMIC_ENGINE_VERSION,
      scoringWeightsSnapshot: DEFAULT_AGRONOMIC_WEIGHTS as unknown as Record<string, unknown>,
      inputParametersSnapshot: {
        parcelId: dto.parcelId,
        season: dto.season ?? null,
        seasonMissing,
        sowingMonth,
        irrigationTypeOverride: dto.irrigationTypeOverride ?? null,
        language,
        includeMarketSignals,
        soilHealthCardProvided: Boolean(dto.soilHealthCard),
        abstained: abstention.abstained,
        missingInputs: abstention.missingInputs,
        reason: abstention.reason,
        requiredFarmerActions: abstention.requiredFarmerActions,
      },
      evidenceQualitySnapshot: evidenceQualityMeta as unknown as Record<string, unknown>,
      evidenceBundleSnapshot: validatedBundle as unknown as Record<string, unknown>,
      limitations,
      explanationPayload: explanation as unknown as Record<string, unknown>,
    });

    const savedRun = await this.runsRepo.save(runEntity);

    const allOrdered = [...eligibleOrConditional, ...ineligibleOrInsufficient];
    const itemEntities = allOrdered.map((c) =>
      this.itemsRepo.create({
        runId: savedRun.id,
        cropId: c.cropId,
        agronomicProfileId: c.agronomicProfileId,
        profileVersion: c.profileVersion,
        agronomicRank: c.agronomicRank,
        eligibility: c.eligibility,
        agronomicSuitabilityScore: c.agronomicSuitabilityScore,
        agronomicCompletenessPct: c.agronomicCompletenessPct,
        agronomicFactorScores: c.agronomicFactorScores,
        rotationAssessment: c.rotationAssessment as unknown as Record<string, unknown>,
        marketAssessment: c.marketAssessment as unknown as Record<string, unknown>,
        reasons: c.reasons,
        risks: c.risks,
        missingEvidence: c.missingEvidence,
      }),
    );

    await this.itemsRepo.save(itemEntities);

    return {
      runId: savedRun.id,
      parcelId: parcel.parcelId,
      parcelName: parcel.parcelName,
      district: parcel.district,
      state: parcel.state,
      season,
      sowingMonth,
      status,
      recommendationStatus: abstention.recommendationStatus,
      abstained: abstention.abstained,
      missingInputs: abstention.missingInputs,
      reason: abstention.reason,
      requiredFarmerActions: abstention.requiredFarmerActions,
      topRankExplanation,
      scoringDisclaimer,
      engineVersion: AGRONOMIC_ENGINE_VERSION,
      scoringWeights: DEFAULT_AGRONOMIC_WEIGHTS,
      createdAt: savedRun.createdAt ? savedRun.createdAt.toISOString() : new Date().toISOString(),
      limitations,
      evidenceQuality: evidenceQualityMeta,
      evidenceSnapshot: validatedBundle,
      recommendations: eligibleOrConditional,
      ineligibleOrInsufficient,
      explanation,
    };
  }

  async getRun(runId: string, userId: string): Promise<RecommendationRunResponse> {
    const run = await this.runsRepo.findOne({
      where: { id: runId },
      relations: { items: { crop: true } },
    });

    if (!run) {
      throw new NotFoundException(`Recommendation run ${runId} not found`);
    }

    // Re-verify parcel ownership cleanly using IParcelContextProvider
    const parcel = await this.parcelProvider.getOwnedParcelContext(String(run.parcelId), userId);

    const mapped: AgronomicScoredCandidate[] = (run.items || []).map((item) => ({
      cropId: String(item.cropId),
      cropName: item.crop?.cropName ?? `Crop #${item.cropId}`,
      scientificName: item.crop?.scientificName ?? null,
      cropCategory: item.crop?.cropCategory ?? null,
      durationDays: item.crop?.durationDays ?? null,
      agronomicProfileId: item.agronomicProfileId ? String(item.agronomicProfileId) : null,
      varietyGroup: null,
      agroClimaticZone: null,
      profileVersion: item.profileVersion,
      profileValidationStatus: 'snapshot',
      agronomicRank: item.agronomicRank,
      eligibility: item.eligibility,
      agronomicSuitabilityScore:
        item.agronomicSuitabilityScore !== null ? Number(item.agronomicSuitabilityScore) : null,
      agronomicCompletenessPct: Number(item.agronomicCompletenessPct),
      agronomicFactorScores: item.agronomicFactorScores as AgronomicScoredCandidate['agronomicFactorScores'],
      rotationAssessment: item.rotationAssessment as unknown as AgronomicScoredCandidate['rotationAssessment'],
      marketAssessment: item.marketAssessment as unknown as MarketAssessmentResult,
      reasons: item.reasons || [],
      risks: item.risks || [],
      missingEvidence: item.missingEvidence || [],
    }));

    const recommendations = mapped
      .filter((c) => c.eligibility === 'eligible' || c.eligibility === 'conditional')
      .sort((a, b) => (a.agronomicRank ?? 999) - (b.agronomicRank ?? 999));

    const ineligibleOrInsufficient = mapped.filter(
      (c) => c.eligibility === 'ineligible' || c.eligibility === 'insufficient-evidence',
    );

    const bundle = run.evidenceBundleSnapshot as unknown as ValidatedEvidenceBundle;
    const snapParams = (run.inputParametersSnapshot ?? {}) as Record<string, any>;
    const abstained = Boolean(run.abstained ?? snapParams.abstained ?? (run.status === 'insufficient-evidence' || run.status === 'no-eligible-crops'));
    const recommendationStatus: RecommendationRunResponse['recommendationStatus'] =
      run.status === 'no-eligible-crops'
        ? 'abstained'
        : abstained
          ? 'abstained'
          : run.status === 'partial-evidence'
            ? 'partial_available'
            : 'available';

    return {
      runId: run.id,
      parcelId: String(run.parcelId),
      parcelName: parcel.parcelName,
      district: parcel.district,
      state: parcel.state,
      season: run.season,
      sowingMonth: run.sowingMonth,
      status: run.status,
      recommendationStatus,
      abstained,
      missingInputs: Array.isArray(run.missingInputs)
        ? run.missingInputs
        : Array.isArray(snapParams.missingInputs)
          ? snapParams.missingInputs
          : [],
      reason: snapParams.reason ?? null,
      requiredFarmerActions: Array.isArray(snapParams.requiredFarmerActions)
        ? snapParams.requiredFarmerActions
        : [],
      topRankExplanation: null,
      scoringDisclaimer:
        'Suitability scores are deterministic rule-based agronomic evaluations (0-100), not trained ML probabilities.',
      engineVersion: run.engineVersion,
      scoringWeights: run.scoringWeightsSnapshot as unknown as typeof DEFAULT_AGRONOMIC_WEIGHTS,
      createdAt: run.createdAt.toISOString(),
      limitations: run.limitations || [],
      evidenceQuality: run.evidenceQualitySnapshot as RecommendationRunResponse['evidenceQuality'],
      evidenceSnapshot: bundle,
      recommendations,
      ineligibleOrInsufficient,
      explanation: (run.explanationPayload as unknown as ExplanationGenerationResult) ?? null,
    };
  }

  async getHistory(
    userId: string,
    parcelId?: string,
    limit = 15,
  ): Promise<
    Array<{
      runId: string;
      parcelId: string;
      season: string;
      sowingMonth: number | null;
      status: RecommendationRunStatus;
      engineVersion: string;
      createdAt: string;
      topCrop: string | null;
      topScore: number | null;
    }>
  > {
    let whereClause: { farmerProfileId: string; parcelId?: string };

    if (parcelId) {
      const owned = await this.parcelProvider.getOwnedParcelContext(parcelId, userId);
      whereClause = {
        farmerProfileId: owned.farmerProfileId,
        parcelId: owned.parcelId,
      };
    } else {
      const rows = await this.runsRepo.manager.query(
        'SELECT id FROM farmer_profiles WHERE user_id = $1 LIMIT 1',
        [userId],
      );
      if (!rows?.length) {
        return [];
      }
      whereClause = { farmerProfileId: String(rows[0].id) };
    }

    const runs = await this.runsRepo.find({
      where: whereClause,
      relations: { items: { crop: true } },
      order: { createdAt: 'DESC' },
      take: limit,
    });

    return runs.map((run) => {
      const top = (run.items || [])
        .filter((i) => i.agronomicRank !== null)
        .sort((a, b) => (a.agronomicRank ?? 999) - (b.agronomicRank ?? 999))[0];

      return {
        runId: run.id,
        parcelId: String(run.parcelId),
        season: run.season,
        sowingMonth: run.sowingMonth,
        status: run.status,
        engineVersion: run.engineVersion,
        createdAt: run.createdAt.toISOString(),
        topCrop: top?.crop?.cropName ?? null,
        topScore:
          top?.agronomicSuitabilityScore !== null && top?.agronomicSuitabilityScore !== undefined
            ? Number(top.agronomicSuitabilityScore)
            : null,
      };
    });
  }

  async submitFeedback(
    runId: string,
    userId: string,
    dto: CropRecommendationFeedbackDto,
  ): Promise<CropRecommendationFeedback> {
    const run = await this.runsRepo.findOne({ where: { id: runId } });
    if (!run) {
      throw new NotFoundException(`Recommendation run ${runId} not found`);
    }

    await this.parcelProvider.getOwnedParcelContext(String(run.parcelId), userId);

    const feedback = this.feedbackRepo.create({
      runId: run.id,
      itemId: dto.recommendationItemId ?? null,
      cropId: dto.cropId,
      userId,
      decisionStatus: dto.decisionStatus,
      reasonCode: dto.decisionReason ?? null,
      notes: dto.farmerNotes ?? null,
      actualCropPlanted: dto.actualCropPlanted ?? null,
      sowingDate: dto.sowingDate ?? null,
      harvestOutcomeSummary: dto.harvestOutcomeSummary ?? null,
      isGroundTruthVerified: false,
    });

    return this.feedbackRepo.save(feedback);
  }

  private evaluateAbstentionAndStatus(params: {
    seasonMissing: boolean;
    hasValidCoordinates: boolean;
    irrigationMissing: boolean;
    evidence: ValidatedEvidenceBundle;
    ranked: AgronomicScoredCandidate[];
  }): {
    abstained: boolean;
    recommendationStatus: RecommendationRunResponse['recommendationStatus'];
    status: RecommendationRunStatus;
    missingInputs: string[];
    reason: string | null;
    requiredFarmerActions: string[];
  } {
    const missingInputs: string[] = [];
    const actions: string[] = [];

    if (params.seasonMissing) {
      missingInputs.push('season');
      actions.push('Specify target agricultural season (Kharif, Rabi, Summer, or Year-round).');
    }
    if (!params.hasValidCoordinates) {
      missingInputs.push('parcel_coordinates');
      actions.push('Add valid parcel GPS coordinates (latitude/longitude) before running recommendations.');
    }
    if (params.evidence.soil.freshnessStatus === 'missing') {
      missingInputs.push('soil_profile');
      actions.push('Provide Soil Health Card lab measurements or ensure parcel coordinates can query SoilGrids.');
    }
    if (params.irrigationMissing) {
      missingInputs.push('irrigation_type');
      actions.push('Specify parcel irrigation availability (e.g. Rainfed, Canal, Borewell, Drip, Sprinkler).');
    }
    if (params.evidence.agroClimate.freshnessStatus === 'missing') {
      missingInputs.push('historical_district_climate_normals');
      actions.push('Verify parcel district/state or await verified district seasonal climate normals ingestion.');
    }

    const criticalAbstain =
      params.seasonMissing ||
      !params.hasValidCoordinates ||
      params.evidence.soil.freshnessStatus === 'missing' ||
      params.irrigationMissing;

    if (criticalAbstain) {
      return {
        abstained: true,
        recommendationStatus: 'abstained',
        status: 'insufficient-evidence',
        missingInputs,
        reason: `Recommendation abstained due to missing mandatory inputs: ${missingInputs.join(', ')}.`,
        requiredFarmerActions: actions,
      };
    }

    if (params.ranked.length === 0) {
      return {
        abstained: true,
        recommendationStatus: 'abstained',
        status: 'no-eligible-crops',
        missingInputs,
        reason: 'No candidate crop satisfies all documented hard agronomic constraints for this parcel and season.',
        requiredFarmerActions: [
          ...actions,
          'Review seasonal sowing window, soil pH/amendment options, or alternative irrigation availability.',
        ],
      };
    }

    const isPartial =
      params.evidence.agroClimate.freshnessStatus === 'missing' ||
      params.evidence.soil.reliabilityTier === 'modeled-gridded';

    if (isPartial) {
      if (params.evidence.soil.reliabilityTier === 'modeled-gridded') {
        actions.push('Upload a regional Soil Health Card lab report to confirm topsoil + subsoil nutrients (pH, OC, N, P, K).');
      }
      return {
        abstained: false,
        recommendationStatus: 'partial_available',
        status: 'partial-evidence',
        missingInputs,
        reason: null,
        requiredFarmerActions: actions,
      };
    }

    return {
      abstained: false,
      recommendationStatus: 'available',
      status: 'available',
      missingInputs: [],
      reason: null,
      requiredFarmerActions: [],
    };
  }

  private selectBestProfile(
    profiles: CropAgronomicProfile[],
    season: 'Kharif' | 'Rabi' | 'Summer' | 'Year-round',
  ): CropAgronomicProfile | null {
    const active = profiles.filter((p) => p.validationStatus !== 'deprecated');
    if (!active.length) return null;

    const seasonMatch = active.find(
      (p) =>
        p.seasons.includes('Year-round') ||
        season === 'Year-round' ||
        p.seasons.some((s) => s.toLowerCase() === season.toLowerCase()),
    );
    return seasonMatch ?? active[0];
  }

  private collectRunLimitations(
    evidence: ValidatedEvidenceBundle,
    ranked: AgronomicScoredCandidate[],
  ): string[] {
    const notes: string[] = [
      ...evidence.soil.warnings,
      ...evidence.agroClimate.warnings,
      ...evidence.shortTermWeather.warnings,
    ];

    notes.push(
      'Scoring weights are initial unvalidated agronomic hypotheses requiring regional UAS/KVK calibration.',
    );

    if (ranked.some((c) => c.profileValidationStatus === 'draft-pending-agronomist-signoff')) {
      notes.push(
        'Candidate agronomic profiles are seeded baselines marked draft-pending-agronomist-signoff.',
      );
    }

    return Array.from(new Set(notes));
  }
}
