export type SeasonOption = 'Kharif' | 'Rabi' | 'Summer' | 'Year-round';
export type EligibilityStatus = 'eligible' | 'conditional' | 'ineligible' | 'insufficient-evidence';
export type DecisionFeedbackStatus = 'accepted' | 'rejected' | 'modified' | 'deferred';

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

export interface AnalyzeCropRecommendationPayload {
  parcelId: string;
  season: SeasonOption;
  sowingMonth?: number;
  irrigationTypeOverride?: string;
  language?: 'en' | 'kn';
  includeMarketSignals?: boolean;
  soilHealthCard?: SoilHealthCardInput;
}

export interface EvidenceQualityMeta {
  domain: 'soil' | 'agroClimate' | 'shortTermWeather' | 'rotation';
  sourceProvider: string;
  reliabilityTier: string;
  spatialResolution: string;
  depthOrHorizon: string;
  units: string;
  observedAt: string | null;
  fetchedAt: string;
  freshnessStatus: 'fresh' | 'stale-usable' | 'expired' | 'missing';
  completenessPct: number;
  uncertaintySummary: string | null;
  warnings: string[];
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
  scoreType?: string;
  agronomicCompletenessPct: number;
  agronomicFactorScores: {
    soil: number | null;
    agroClimate: number | null;
    seasonAndRotation: number | null;
    water: number | null;
  };
  rotationAssessment: {
    previousCrop: string | null;
    compatibility: 'beneficial-rotation' | 'neutral' | 'conflict' | 'unknown';
    gapSeasonsObserved: number | null;
    notes: string;
  };
  marketAssessment: MarketAssessmentResult;
  reasons: string[];
  risks: string[];
  missingEvidence: string[];
}

export interface RecommendationExplanation {
  summaryText: string;
  provider: string;
  language: 'en' | 'kn';
  citations: Array<{ title: string; publisher?: string; crop?: string; snippet?: string }>;
  generatedAt: string;
}

export interface RecommendationRunResponse {
  runId: string;
  parcelId: string;
  parcelName: string | null;
  district: string | null;
  state: string | null;
  season: SeasonOption;
  sowingMonth: number | null;
  status: 'available' | 'partial-evidence' | 'insufficient-evidence' | 'no-eligible-crops';
  recommendationStatus?: 'available' | 'partial_available' | 'abstained' | 'no_eligible_crops';
  abstained?: boolean;
  missingInputs?: string[];
  reason?: string | null;
  requiredFarmerActions?: string[];
  topRankExplanation?: string | null;
  scoringDisclaimer?: string;
  engineVersion: string;
  scoringWeights: {
    soil: number;
    agroClimate: number;
    seasonAndRotation: number;
    water: number;
    hypothesisNote: string;
  };
  createdAt: string;
  limitations: string[];
  evidenceQuality: {
    soil: EvidenceQualityMeta;
    agroClimate: EvidenceQualityMeta;
    shortTermWeather: EvidenceQualityMeta;
    rotation: EvidenceQualityMeta;
  };
  recommendations: AgronomicScoredCandidate[];
  ineligibleOrInsufficient: AgronomicScoredCandidate[];
  explanation: RecommendationExplanation | null;
}

export interface RecommendationHistorySummary {
  runId: string;
  parcelId: string;
  season: string;
  sowingMonth: number | null;
  status: string;
  engineVersion: string;
  createdAt: string;
  topCrop: string | null;
  topScore: number | null;
}
