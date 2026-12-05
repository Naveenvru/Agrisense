import { Inject, Injectable, Optional } from '@nestjs/common';
import { Crop } from '../../crops/crop.entity';
import { CropAgronomicProfile } from '../../crops/crop-agronomic-profile.entity';
import {
  ISoilEvidenceProvider,
  SOIL_EVIDENCE_PROVIDER,
} from '../interfaces/evidence-providers.interface';
import {
  AgronomicScoredCandidate,
  DEFAULT_AGRONOMIC_WEIGHTS,
  DistrictHistoryPriorAssessment,
  EligibilityEvaluation,
  MarketAssessmentResult,
  ScoringWeightsConfig,
  ValidatedEvidenceBundle,
} from '../interfaces/crop-recommendation.types';
import { AgronomicRuleEvaluator } from './agronomic-rule-evaluator';

export const AGRONOMIC_ENGINE_VERSION = '2.1.0-deterministic';

@Injectable()
export class AgronomicScoringEngine {
  private readonly ruleEvaluator: AgronomicRuleEvaluator;

  constructor(
    @Inject(SOIL_EVIDENCE_PROVIDER)
    private readonly soilEvidenceProvider: ISoilEvidenceProvider,
    @Optional() ruleEvaluator?: AgronomicRuleEvaluator,
  ) {
    this.ruleEvaluator = ruleEvaluator ?? new AgronomicRuleEvaluator();
  }

  scoreCandidate(params: {
    crop: Crop;
    profile: CropAgronomicProfile | null;
    eligibilityEval: EligibilityEvaluation;
    season: 'Kharif' | 'Rabi' | 'Summer' | 'Year-round';
    sowingMonth: number | null;
    irrigationType: string | null;
    evidence: ValidatedEvidenceBundle;
    marketAssessment: MarketAssessmentResult;
    districtHistoryPrior?: DistrictHistoryPriorAssessment;
    weights?: ScoringWeightsConfig;
  }): AgronomicScoredCandidate {
    const {
      crop,
      profile,
      eligibilityEval,
      season,
      sowingMonth,
      irrigationType,
      evidence,
      marketAssessment,
      districtHistoryPrior,
      weights = DEFAULT_AGRONOMIC_WEIGHTS,
    } = params;

    const reasons = [...eligibilityEval.reasons];
    const risks = [...eligibilityEval.risks];
    const missingEvidence = [...eligibilityEval.missingEvidence];

    const ruleSummary = this.ruleEvaluator.evaluateRules({
      crop,
      profile,
      season,
      sowingMonth,
      irrigationType,
      evidence,
      eligibilityEval,
      districtHistoryPrior,
    });

    if (
      !profile ||
      eligibilityEval.eligibility === 'ineligible' ||
      eligibilityEval.eligibility === 'insufficient-evidence'
    ) {
      return {
        cropId: String(crop.id),
        cropName: crop.cropName,
        scientificName: crop.scientificName,
        cropCategory: crop.cropCategory,
        durationDays: crop.durationDays,
        agronomicProfileId: profile ? String(profile.id) : null,
        varietyGroup: profile?.varietyName ?? null,
        agroClimaticZone: profile?.agroClimaticZone ?? null,
        profileVersion: profile?.profileVersion ?? null,
        profileValidationStatus: profile?.validationStatus ?? 'missing-profile',
        agronomicRank: null,
        eligibility: eligibilityEval.eligibility,
        agronomicSuitabilityScore: null,
        scoreType: 'deterministic_rule_suitability_score',
        agronomicCompletenessPct: 0,
        agronomicFactorScores: {
          soil: null,
          agroClimate: null,
          seasonAndRotation: null,
          water: null,
        },
        rotationAssessment: eligibilityEval.rotationAssessment,
        marketAssessment,
        reasons,
        risks,
        missingEvidence,
        ...ruleSummary,
        districtHistoryPrior,
        rankingExplanation:
          eligibilityEval.eligibility === 'ineligible'
            ? `Excluded by documented hard agronomic constraints (${ruleSummary.unsuitableFactors.join(', ') || 'hard gate'}).`
            : `Not ranked due to insufficient or unverified evidence.`,
      };
    }

    // 1. Soil Score (Pure agronomic; accounts for depth gap & SoilGrids spatial uncertainty)
    const soilScore = this.scoreSoil(profile, evidence, reasons, risks, missingEvidence);

    // 2. Full-Season Agro-Climatic Score (NEVER extrapolated from 5-day OpenWeather forecast)
    const agroClimateScore = this.scoreAgroClimate(profile, evidence, reasons, risks, missingEvidence);

    // 3. Season, Sowing Window & Crop Rotation Score
    const seasonAndRotationScore = this.scoreSeasonAndRotation(
      profile,
      season,
      sowingMonth,
      eligibilityEval.rotationAssessment.compatibility,
      reasons,
    );

    // 4. Water & Irrigation Feasibility Score
    const waterScore = this.scoreWater(profile, irrigationType, evidence, reasons, missingEvidence);

    const factors: Array<{ key: keyof ScoringWeightsConfig; weight: number; score: number | null }> = [
      { key: 'soil', weight: weights.soil, score: soilScore },
      { key: 'agroClimate', weight: weights.agroClimate, score: agroClimateScore },
      { key: 'seasonAndRotation', weight: weights.seasonAndRotation, score: seasonAndRotationScore },
      { key: 'water', weight: weights.water, score: waterScore },
    ];

    const totalWeight = factors.reduce((sum, f) => sum + f.weight, 0) || 1;
    const availableFactors = factors.filter((f) => f.score !== null);
    const availableWeight = availableFactors.reduce((sum, f) => sum + f.weight, 0);
    const agronomicCompletenessPct = Math.round((availableWeight / totalWeight) * 100);

    // Minimum evidence threshold: below 50% agronomic evidence weight, do NOT emit a ranking score
    if (agronomicCompletenessPct < 50 || availableWeight <= 0) {
      return {
        cropId: String(crop.id),
        cropName: crop.cropName,
        scientificName: crop.scientificName,
        cropCategory: crop.cropCategory,
        durationDays: crop.durationDays,
        agronomicProfileId: String(profile.id),
        varietyGroup: profile.varietyName,
        agroClimaticZone: profile.agroClimaticZone,
        profileVersion: profile.profileVersion,
        profileValidationStatus: profile.validationStatus,
        agronomicRank: null,
        eligibility: 'insufficient-evidence',
        agronomicSuitabilityScore: null,
        scoreType: 'deterministic_rule_suitability_score',
        agronomicCompletenessPct,
        agronomicFactorScores: {
          soil: soilScore,
          agroClimate: agroClimateScore,
          seasonAndRotation: seasonAndRotationScore,
          water: waterScore,
        },
        rotationAssessment: eligibilityEval.rotationAssessment,
        marketAssessment,
        reasons,
        risks,
        missingEvidence: [...new Set([...missingEvidence, 'Agronomic evidence completeness is below 50%.'])],
        ...ruleSummary,
        districtHistoryPrior,
        rankingExplanation: 'Not ranked: agronomic evidence completeness is below 50%.',
      };
    }

    const weightedSum = availableFactors.reduce((sum, f) => sum + f.weight * (f.score as number), 0);
    const normalizedScore = Number((weightedSum / availableWeight).toFixed(1));

    // Partial-evidence cap: force 'conditional' if completeness < 75%
    const finalEligibility =
      agronomicCompletenessPct < 75 && eligibilityEval.eligibility === 'eligible'
        ? 'conditional'
        : eligibilityEval.eligibility;

    return {
      cropId: String(crop.id),
      cropName: crop.cropName,
      scientificName: crop.scientificName,
      cropCategory: crop.cropCategory,
      durationDays: crop.durationDays,
      agronomicProfileId: String(profile.id),
      varietyGroup: profile.varietyName,
      agroClimaticZone: profile.agroClimaticZone,
      profileVersion: profile.profileVersion,
      profileValidationStatus: profile.validationStatus,
      agronomicRank: null,
      eligibility: finalEligibility,
      agronomicSuitabilityScore: normalizedScore,
      scoreType: 'deterministic_rule_suitability_score',
      agronomicCompletenessPct,
      agronomicFactorScores: {
        soil: soilScore,
        agroClimate: agroClimateScore,
        seasonAndRotation: seasonAndRotationScore,
        water: waterScore,
      },
      rotationAssessment: eligibilityEval.rotationAssessment,
      marketAssessment,
      reasons: [...new Set(reasons)],
      risks: [...new Set(risks)],
      missingEvidence: [...new Set(missingEvidence)],
      ...ruleSummary,
      districtHistoryPrior,
      rankingExplanation: `Deterministic score ${normalizedScore}/100 (${finalEligibility}, completeness ${agronomicCompletenessPct}%); matched [${ruleSummary.matchedFactors.join(', ') || 'none'}].`,
    };
  }

  rankCandidates(candidates: AgronomicScoredCandidate[]): AgronomicScoredCandidate[] {
    const eligibilityOrder: Record<string, number> = {
      eligible: 0,
      conditional: 1,
      'insufficient-evidence': 2,
      ineligible: 3,
    };

    const sorted = [...candidates].sort((a, b) => {
      const eligDiff = (eligibilityOrder[a.eligibility] ?? 9) - (eligibilityOrder[b.eligibility] ?? 9);
      if (eligDiff !== 0) return eligDiff;

      const scoreA = a.agronomicSuitabilityScore ?? -1;
      const scoreB = b.agronomicSuitabilityScore ?? -1;
      if (scoreB !== scoreA) return scoreB - scoreA;

      if (b.agronomicCompletenessPct !== a.agronomicCompletenessPct) {
        return b.agronomicCompletenessPct - a.agronomicCompletenessPct;
      }

      const soilA = a.agronomicFactorScores.soil ?? -1;
      const soilB = b.agronomicFactorScores.soil ?? -1;
      if (soilB !== soilA) return soilB - soilA;

      // Secondary tie-breaker ONLY: verified historical district crop area share
      const priorA = a.districtHistoryPrior?.available ? (a.districtHistoryPrior.historicalAreaSharePct ?? 0) : 0;
      const priorB = b.districtHistoryPrior?.available ? (b.districtHistoryPrior.historicalAreaSharePct ?? 0) : 0;
      if (priorB !== priorA) return priorB - priorA;

      return a.cropName.localeCompare(b.cropName);
    });

    let rank = 1;
    return sorted.map((candidate) => {
      if (
        (candidate.eligibility === 'eligible' || candidate.eligibility === 'conditional') &&
        candidate.agronomicSuitabilityScore !== null
      ) {
        const assignedRank = rank++;
        return {
          ...candidate,
          agronomicRank: assignedRank,
          rankingExplanation:
            assignedRank === 1
              ? `Ranked #1 (${candidate.agronomicSuitabilityScore}/100, ${candidate.eligibility}) with ${candidate.agronomicCompletenessPct}% evidence completeness; matched [${candidate.matchedFactors?.join(', ') || 'core rules'}].`
              : `Ranked #${assignedRank} (${candidate.agronomicSuitabilityScore}/100, ${candidate.eligibility}).`,
        };
      }
      return { ...candidate, agronomicRank: null };
    });
  }

  private scoreSoil(
    profile: CropAgronomicProfile,
    evidence: ValidatedEvidenceBundle,
    reasons: string[],
    risks: string[],
    missingEvidence: string[],
  ): number | null {
    const soilProfile = evidence.soil.data?.effectiveProfile;
    if (!soilProfile) {
      missingEvidence.push('Soil profile unavailable.');
      return null;
    }

    const result = this.soilEvidenceProvider.scoreWithRule(
      {
        pH: [Number(profile.phMin), Number(profile.phMax)],
        sandPercent: [Number(profile.sandMinPct), Number(profile.sandMaxPct)],
        clayPercent: [Number(profile.clayMinPct), Number(profile.clayMaxPct)],
      },
      soilProfile,
    );

    if (result.score === null) {
      missingEvidence.push('Soil pH and texture metrics unavailable for scoring.');
      return null;
    }

    let score = result.score;
    const modeled = evidence.soil.data?.modeled;
    const labOverride = Boolean(evidence.soil.data?.labOverrideUsed);

    if (!labOverride && profile.rootDepthClass === 'deep' && !modeled?.hasSubsoilDepth) {
      score = Math.max(0, score - 10);
      risks.push('Deep root-zone soil score discounted by 10 pts due to 0-5cm topsoil-only modeled data.');
    }

    const pHIqr = modeled?.uncertainty?.pHIqrWidth;
    if (!labOverride && pHIqr != null && pHIqr >= 1.5) {
      score = Math.max(0, score - 5);
    }

    if (score >= 80) {
      reasons.push(
        `Soil compatibility (${score}/100) evaluated via ${labOverride ? 'lab Soil Health Card + SoilGrids' : 'SoilGrids 250m model'}.`,
      );
    }

    return Math.round(score);
  }

  private scoreAgroClimate(
    profile: CropAgronomicProfile,
    evidence: ValidatedEvidenceBundle,
    reasons: string[],
    risks: string[],
    missingEvidence: string[],
  ): number | null {
    const normals = evidence.agroClimate.data;
    if (!normals || !normals.available) {
      missingEvidence.push('Historical district seasonal climate normals unavailable.');
      return null;
    }

    const subScores: number[] = [];
    const optMin = Number(profile.optTempMinC);
    const optMax = Number(profile.optTempMaxC);

    if (normals.seasonalMeanTempMinC !== null && normals.seasonalMeanTempMaxC !== null) {
      const meanSeasonTemp = (normals.seasonalMeanTempMinC + normals.seasonalMeanTempMaxC) / 2;
      subScores.push(this.scoreBand(meanSeasonTemp, optMin, optMax, 12));
    }

    if (
      normals.seasonalRainfallMm !== null &&
      profile.seasonRainMinMm !== null &&
      profile.seasonRainMaxMm !== null
    ) {
      subScores.push(
        this.scoreBand(
          normals.seasonalRainfallMm,
          Number(profile.seasonRainMinMm),
          Number(profile.seasonRainMaxMm),
          500,
        ),
      );
    }

    if (!subScores.length) {
      missingEvidence.push('Seasonal rainfall or temperature normals missing.');
      return null;
    }

    let score = Math.round(subScores.reduce((a, b) => a + b, 0) / subScores.length);

    // Secondary acute 5-day sowing risk penalty only (capped at -15 pts)
    const shortWeather = evidence.shortTermWeather.data;
    if (shortWeather?.hasHeavyRainSignal && profile.waterloggingSensitive) {
      score = Math.max(0, score - 10);
    }
    if (shortWeather?.hasHeatStressSignal && shortWeather.forecastMaxTempC && shortWeather.forecastMaxTempC > optMax + 4) {
      score = Math.max(0, score - 8);
      risks.push('Short-term heat stress expected during upcoming 5-day sowing window.');
    }

    if (score >= 75) {
      reasons.push(`Historical ${normals.season} climate normals (${normals.baselinePeriod}) align with crop thermal/rainfall range.`);
    }

    return score;
  }

  private scoreSeasonAndRotation(
    profile: CropAgronomicProfile,
    season: 'Kharif' | 'Rabi' | 'Summer' | 'Year-round',
    sowingMonth: number | null,
    rotationCompatibility: 'beneficial-rotation' | 'neutral' | 'conflict' | 'unknown',
    reasons: string[],
  ): number {
    let base = 85;
    if (sowingMonth !== null && season !== 'Year-round') {
      const months =
        season === 'Kharif'
          ? profile.sowingMonthsKharif
          : season === 'Rabi'
            ? profile.sowingMonthsRabi
            : profile.sowingMonthsSummer;
      if (months.length > 0) {
        if (months.includes(sowingMonth)) {
          base = 95;
          reasons.push(`Target sowing month (${sowingMonth}) is within optimal ${season} window.`);
        } else {
          base = 65;
        }
      }
    }

    if (rotationCompatibility === 'beneficial-rotation') {
      base = Math.min(100, base + 10);
    } else if (rotationCompatibility === 'conflict') {
      base = Math.max(20, base - 35);
    }

    return Math.round(base);
  }

  private scoreWater(
    profile: CropAgronomicProfile,
    irrigationType: string | null,
    evidence: ValidatedEvidenceBundle,
    reasons: string[],
    missingEvidence: string[],
  ): number | null {
    const cleanIrrigation = (irrigationType || '').trim().toLowerCase();
    if (!cleanIrrigation) {
      missingEvidence.push('Parcel irrigation method unavailable.');
      return null;
    }

    const minMm = profile.seasonalWaterMmMin != null ? Number(profile.seasonalWaterMmMin) : 450;
    const isDripOrSprinkler = cleanIrrigation.includes('drip') || cleanIrrigation.includes('sprinkler');
    const isCanalOrBorewell = cleanIrrigation.includes('canal') || cleanIrrigation.includes('bore') || cleanIrrigation.includes('well');
    const isRainfed = cleanIrrigation.includes('rainfed');

    let score = 75;
    if (isDripOrSprinkler) {
      score = minMm >= 1200 ? 78 : 95;
      reasons.push(`Parcel ${irrigationType} irrigation supports controlled crop water scheduling.`);
    } else if (isCanalOrBorewell) {
      score = 88;
    } else if (isRainfed) {
      const normalRain = evidence.agroClimate.data?.seasonalRainfallMm ?? null;
      if (normalRain !== null) {
        score = normalRain >= minMm ? 85 : Math.max(30, Math.round((normalRain / Math.max(minMm, 1)) * 80));
      } else {
        score = minMm <= 500 ? 75 : 50;
      }
    }

    return Math.round(score);
  }

  private scoreBand(value: number, min: number, max: number, tolerance: number): number {
    if (value >= min && value <= max) return 100;
    const dist = value < min ? min - value : value - max;
    return Math.max(0, Math.round(100 - (dist / Math.max(tolerance, 1)) * 75));
  }
}
