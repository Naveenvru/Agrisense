import { DetailedSoilGridsProfile, SoilGridsProfile } from '../../soil-intelligence/soilgrids.types';
import { ClimateNormalsEvidence } from '../../weather/climate-normals.service';
import { EligibilityStatus } from '../entities/crop-recommendation-item.entity';

export type EvidenceReliabilityTier =
  | 'lab-measured'
  | 'station-observed'
  | 'official-census'
  | 'modeled-gridded'
  | 'short-term-forecast'
  | 'farmer-reported'
  | 'unavailable';

export type FreshnessStatus = 'fresh' | 'stale-usable' | 'expired' | 'missing';

export type SpatialResolution =
  | 'parcel-point'
  | '250m-grid'
  | 'district'
  | 'agro-climatic-zone'
  | 'state'
  | 'unknown';

export interface EvidenceEnvelope<T> {
  domain: 'soil' | 'agroClimate' | 'shortTermWeather' | 'market' | 'rotation';
  sourceProvider: string;
  reliabilityTier: EvidenceReliabilityTier;
  spatialResolution: SpatialResolution;
  depthOrHorizon: string;
  units: string;
  observedAt: string | null;
  fetchedAt: string;
  freshnessStatus: FreshnessStatus;
  completenessPct: number;
  uncertaintySummary: string | null;
  warnings: string[];
  data: T | null;
}

export interface SoilHealthCardInput {
  pH?: number;
  organicCarbonPct?: number;
  soilType?: string;
  labName?: string;
  sampledAt?: string;
  nitrogenKgHa?: number;
  phosphorusKgHa?: number;
  potassiumKgHa?: number;
}

export interface SoilEvidenceData {
  modeled: DetailedSoilGridsProfile | null;
  effectiveProfile: SoilGridsProfile | null;
  labOverrideUsed: boolean;
  labName: string | null;
  parcelReportedSoilType: string | null;
  labNutrients?: {
    nitrogenKgHa: number | null;
    phosphorusKgHa: number | null;
    potassiumKgHa: number | null;
  };
}

export interface ShortTermWeatherData {
  currentTemperatureC: number | null;
  currentHumidityPct: number | null;
  forecastDaysCount: number;
  forecastMinTempC: number | null;
  forecastMaxTempC: number | null;
  forecastTotalRainfallMm: number | null;
  hasHeatStressSignal: boolean;
  hasHeavyRainSignal: boolean;
  observedAt: string | null;
}

export interface RotationHistoryRecord {
  farmerCropId: string;
  cropId: string;
  cropName: string;
  rotationFamily: string | null;
  status: 'active' | 'harvested' | 'failed';
  sowingDate: string | null;
  expectedHarvestDate: string | null;
}

export interface MarketPriceObservationSummary {
  commodity: string;
  district: string;
  state: string;
  recordCount: number;
  latestObservedDate: string | null;
  avgModalPrice: number | null;
  minPrice: number | null;
  maxPrice: number | null;
  volatilityCv: number | null;
  unit: string;
  sources: string[];
  recentSeriesForMl: Array<{
    date: string;
    modalPrice: number;
    source: string;
    isVerified: true;
    provenanceTier: 'official';
  }>;
  latestMarketName: string | null;
}

export interface ScoringWeightsConfig {
  soil: number;
  agroClimate: number;
  seasonAndRotation: number;
  water: number;
  hypothesisNote: string;
}

export const DEFAULT_AGRONOMIC_WEIGHTS: ScoringWeightsConfig = {
  soil: 0.30,
  agroClimate: 0.25,
  seasonAndRotation: 0.25,
  water: 0.20,
  hypothesisNote:
    'Initial unvalidated agronomic weights (excludes market price and pre-planting yield). Requires regional UAS/KVK calibration.',
};

export interface ValidatedEvidenceBundle {
  parcel: {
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
  };
  soil: EvidenceEnvelope<SoilEvidenceData>;
  agroClimate: EvidenceEnvelope<ClimateNormalsEvidence>;
  shortTermWeather: EvidenceEnvelope<ShortTermWeatherData>;
  rotation: EvidenceEnvelope<RotationHistoryRecord[]>;
}

export interface EligibilityEvaluation {
  eligibility: EligibilityStatus;
  reasons: string[];
  risks: string[];
  missingEvidence: string[];
  rotationAssessment: {
    previousCrop: string | null;
    compatibility: 'beneficial-rotation' | 'neutral' | 'conflict' | 'unknown';
    gapSeasonsObserved: number | null;
    notes: string;
  };
}

export interface ShortTermMlPriceSignal {
  available: boolean;
  horizonDays: number | null;
  forecastTargetDate: string | null;
  projectedModalPrice: number | null;
  priceChangePct: number | null;
  trendDirection: string | null;
  modelId: string | null;
  validationR2: number | null;
  validationWape: number | null;
  disclaimer: string;
  unavailableReason: string | null;
}

export interface MarketAssessmentResult {
  status: 'observed-only' | 'observed-with-short-term-signal' | 'insufficient-data';
  district: string | null;
  state: string | null;
  modalPriceInrPerQuintal: number | null;
  minPriceInrPerQuintal: number | null;
  maxPriceInrPerQuintal: number | null;
  volatilityCv: number | null;
  recordCount: number;
  latestObservedDate: string | null;
  shortTermPriceSignal: ShortTermMlPriceSignal | null;
  sources: string[];
  disclaimer: string;
}

export type RuleEvaluationOutcome =
  | 'matched'
  | 'partially_suitable'
  | 'unsuitable'
  | 'not_evaluated';

export interface AgronomicRuleEvaluation {
  ruleId: string;
  cropId: string;
  parameter: string;
  requirement: {
    min?: number | string | null;
    max?: number | string | null;
    categorical?: string[] | string | null;
  };
  unit: string;
  applicableSeason: string;
  geographicApplicability: string;
  sourceReference: string;
  sourceVersionOrReviewDate: string;
  evaluationOutcome: RuleEvaluationOutcome;
  observedValue?: string | number | null;
  explanation: string;
  confidenceOrLimitations: string;
  requiresAgronomistReview: boolean;
}

export interface DistrictHistoryPriorAssessment {
  available: boolean;
  stateName: string | null;
  districtName: string | null;
  season: string;
  historicalAreaSharePct: number | null;
  meanYieldTPerHa: number | null;
  yieldVolatilityCv: number | null;
  yearsObserved: number;
  sourceDataset: string | null;
  licenseName: string | null;
  priorNote: string;
}

export interface AgronomicScoredCandidate {
  cropId: string;
  cropName: string;
  scientificName: string | null;
  cropCategory: string | null;
  durationDays: number | null;
  agronomicProfileId: string | null;
  varietyGroup: string | null;
  agroClimaticZone: string | null;
  profileVersion: string | null;
  profileValidationStatus: string;
  agronomicRank: number | null;
  eligibility: EligibilityStatus;
  agronomicSuitabilityScore: number | null;
  scoreType?: 'deterministic_rule_suitability_score';
  agronomicCompletenessPct: number;
  agronomicFactorScores: {
    soil: number | null;
    agroClimate: number | null;
    seasonAndRotation: number | null;
    water: number | null;
  };
  rotationAssessment: EligibilityEvaluation['rotationAssessment'];
  marketAssessment: MarketAssessmentResult;
  reasons: string[];
  risks: string[];
  missingEvidence: string[];
  matchedFactors?: string[];
  partiallySuitableFactors?: string[];
  unsuitableFactors?: string[];
  notEvaluatedFactors?: string[];
  factorSources?: Record<string, string>;
  ruleEvaluations?: AgronomicRuleEvaluation[];
  recommendedSowingWindow?: string | null;
  waterAndIrrigationRequirements?: string;
  rankingExplanation?: string;
  districtHistoryPrior?: DistrictHistoryPriorAssessment;
}
