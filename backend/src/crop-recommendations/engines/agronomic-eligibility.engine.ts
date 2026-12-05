import { Injectable } from '@nestjs/common';
import { CropAgronomicProfile } from '../../crops/crop-agronomic-profile.entity';
import { EligibilityStatus } from '../entities/crop-recommendation-item.entity';
import {
  EligibilityEvaluation,
  ValidatedEvidenceBundle,
} from '../interfaces/crop-recommendation.types';
import { isProvenanceSourceVerified } from './agronomic-rule-evaluator';

@Injectable()
export class AgronomicEligibilityEngine {
  evaluate(params: {
    cropName: string;
    profile: CropAgronomicProfile | null;
    season: 'Kharif' | 'Rabi' | 'Summer' | 'Year-round';
    sowingMonth: number | null;
    irrigationType: string | null;
    evidence: ValidatedEvidenceBundle;
  }): EligibilityEvaluation {
    const { cropName, profile, season, sowingMonth, irrigationType, evidence } = params;
    const reasons: string[] = [];
    const risks: string[] = [];
    const missingEvidence: string[] = [];

    if (!profile) {
      return {
        eligibility: 'insufficient-evidence',
        reasons: [],
        risks: [],
        missingEvidence: [`No agronomic profile is configured for ${cropName}.`],
        rotationAssessment: {
          previousCrop: null,
          compatibility: 'unknown',
          gapSeasonsObserved: null,
          notes: 'No agronomic profile available to evaluate rotation compatibility.',
        },
      };
    }

    if (!isProvenanceSourceVerified(profile.provenanceSource)) {
      return {
        eligibility: 'insufficient-evidence',
        reasons: [],
        risks: [
          `Agronomic rule source for ${cropName} (${profile.profileVersion}) is missing or unverified.`,
        ],
        missingEvidence: [
          `Verified agronomic rule provenance source unavailable for ${cropName}; requires agronomist review before use.`,
        ],
        rotationAssessment: {
          previousCrop: null,
          compatibility: 'unknown',
          gapSeasonsObserved: null,
          notes: 'Agronomic rule source unverified.',
        },
      };
    }

    if (profile.validationStatus === 'draft-pending-agronomist-signoff') {
      risks.push(`Profile (${profile.profileVersion}) is pending regional agronomist sign-off.`);
    }

    let hardFail = false;
    let conditionalFlag = false;

    // 1. Season & Sowing Window Check
    const seasonSupported =
      profile.seasons.includes('Year-round') ||
      season === 'Year-round' ||
      profile.seasons.some((s) => s.toLowerCase() === season.toLowerCase());

    if (!seasonSupported) {
      hardFail = true;
      reasons.push(
        `${cropName} is calibrated for ${profile.seasons.join('/')} rather than ${season}.`,
      );
    } else {
      reasons.push(`${season} season matches ${cropName} calendar.`);
    }

    if (sowingMonth !== null && season !== 'Year-round') {
      const monthList =
        season === 'Kharif'
          ? profile.sowingMonthsKharif
          : season === 'Rabi'
            ? profile.sowingMonthsRabi
            : profile.sowingMonthsSummer;
      if (monthList.length > 0 && !monthList.includes(sowingMonth)) {
        const nearWindow = monthList.some((m) => Math.abs(m - sowingMonth) <= 1);
        if (nearWindow) {
          conditionalFlag = true;
          risks.push(
            `Sowing month (${sowingMonth}) is slightly outside peak ${season} window (${monthList.join(', ')}).`,
          );
        } else {
          hardFail = true;
          reasons.push(
            `Sowing month (${sowingMonth}) falls outside valid ${season} sowing months (${monthList.join(', ')}).`,
          );
        }
      }
    }

    // 2. Rotation & Previous-Crop Constraint
    const rotationAssessment = this.evaluateRotation(profile, evidence);
    if (rotationAssessment.compatibility === 'conflict') {
      const recentFailed = evidence.rotation.data?.[0]?.status === 'failed';
      if (recentFailed) {
        hardFail = true;
        reasons.push(rotationAssessment.notes);
      } else {
        conditionalFlag = true;
        risks.push(rotationAssessment.notes);
      }
    } else if (rotationAssessment.compatibility === 'beneficial-rotation') {
      reasons.push(rotationAssessment.notes);
    }

    // 3. Soil Compatibility Gate (Extreme pH bounds)
    const soilProfile = evidence.soil.data?.effectiveProfile ?? null;
    if (!soilProfile || soilProfile.pH === null) {
      missingEvidence.push('Soil pH measurement/estimate unavailable.');
    } else {
      const ph = soilProfile.pH;
      if (ph < Number(profile.phAbsoluteMin) || ph > Number(profile.phAbsoluteMax)) {
        hardFail = true;
        reasons.push(
          `Soil pH (${ph.toFixed(1)}) lies outside ${cropName} survival tolerance (${profile.phAbsoluteMin}-${profile.phAbsoluteMax}).`,
        );
      } else if (ph < Number(profile.phMin) || ph > Number(profile.phMax)) {
        conditionalFlag = true;
        risks.push(
          `Soil pH (${ph.toFixed(1)}) is suboptimal (preferred ${profile.phMin}-${profile.phMax}); soil amendment may be needed.`,
        );
      }
      if (!evidence.soil.data?.labOverrideUsed && profile.rootDepthClass === 'deep') {
        conditionalFlag = true;
        risks.push(
          `Deep-rooted crop evaluated without Soil Health Card or full 30-60cm subsoil measurements.`,
        );
      }
    }

    // 4. Water & Irrigation Gate
    const normalizedIrrigation = (irrigationType || '').trim();
    const isRainfed = /rainfed/i.test(normalizedIrrigation);
    const minWaterMm = profile.seasonalWaterMmMin != null ? Number(profile.seasonalWaterMmMin) : null;

    if (!normalizedIrrigation) {
      missingEvidence.push('Parcel irrigation type not recorded.');
    } else {
      const irrigationAllowed = profile.compatibleIrrigation.some(
        (allowed) =>
          normalizedIrrigation.toLowerCase().includes(allowed.toLowerCase()) ||
          allowed.toLowerCase().includes(normalizedIrrigation.toLowerCase()),
      );
      if (!irrigationAllowed) {
        hardFail = true;
        reasons.push(
          `${cropName} requires compatible irrigation (${profile.compatibleIrrigation.join('/')}), incompatible with ${normalizedIrrigation}.`,
        );
      } else if (isRainfed && minWaterMm !== null && minWaterMm >= 900) {
        const normalRain = evidence.agroClimate.data?.seasonalRainfallMm ?? null;
        if (normalRain === null || normalRain < minWaterMm * 0.85) {
          hardFail = true;
          reasons.push(
            `High water demand (${minWaterMm}+ mm) cannot be met reliably under Rainfed parcel conditions without verified high seasonal rainfall.`,
          );
        }
      }
    }

    // 5. Agro-Climatic Lethal Temperature Gate (Historical normals first; acute short-term weather as risk only)
    const normals = evidence.agroClimate.data;
    if (!normals || !normals.available) {
      missingEvidence.push('Historical district seasonal climate normals unavailable.');
    } else {
      if (
        normals.seasonalMeanTempMaxC != null &&
        normals.seasonalMeanTempMaxC > Number(profile.lethalTempMaxC)
      ) {
        hardFail = true;
        reasons.push(
          `Seasonal mean maximum temperature (${normals.seasonalMeanTempMaxC}°C) exceeds ${cropName} lethal heat limit (${profile.lethalTempMaxC}°C).`,
        );
      }
      if (
        normals.seasonalMeanTempMinC != null &&
        normals.seasonalMeanTempMinC < Number(profile.lethalTempMinC)
      ) {
        hardFail = true;
        reasons.push(
          `Seasonal mean minimum temperature (${normals.seasonalMeanTempMinC}°C) falls below ${cropName} cold tolerance (${profile.lethalTempMinC}°C).`,
        );
      }
    }

    const shortWeather = evidence.shortTermWeather.data;
    if (shortWeather?.hasHeavyRainSignal && profile.waterloggingSensitive) {
      conditionalFlag = true;
      risks.push(
        `Short-term 5-day forecast indicates heavy rainfall; ${cropName} is waterlogging-sensitive at establishment.`,
      );
    }
    if (
      shortWeather?.forecastMaxTempC != null &&
      shortWeather.forecastMaxTempC > Number(profile.lethalTempMaxC)
    ) {
      conditionalFlag = true;
      risks.push(
        `Acute 5-day peak forecast (${shortWeather.forecastMaxTempC}°C) exceeds crop upper threshold (${profile.lethalTempMaxC}°C).`,
      );
    }

    let eligibility: EligibilityStatus = 'eligible';
    if (hardFail) {
      eligibility = 'ineligible';
    } else if (
      missingEvidence.length >= 2 &&
      evidence.soil.freshnessStatus === 'missing' &&
      evidence.agroClimate.freshnessStatus === 'missing'
    ) {
      eligibility = 'insufficient-evidence';
    } else if (conditionalFlag || missingEvidence.length > 0) {
      eligibility = 'conditional';
    }

    return {
      eligibility,
      reasons,
      risks,
      missingEvidence,
      rotationAssessment,
    };
  }

  private evaluateRotation(
    profile: CropAgronomicProfile,
    evidence: ValidatedEvidenceBundle,
  ): EligibilityEvaluation['rotationAssessment'] {
    const history = evidence.rotation.data ?? [];
    if (!history.length) {
      return {
        previousCrop: null,
        compatibility: 'unknown',
        gapSeasonsObserved: null,
        notes: 'No prior parcel crop history recorded.',
      };
    }

    const latest = history[0];
    const prevFamily = latest.rotationFamily;
    if (!prevFamily) {
      return {
        previousCrop: latest.cropName,
        compatibility: 'neutral',
        gapSeasonsObserved: 1,
        notes: `Previous crop was ${latest.cropName}; botanical family rotation metadata unavailable.`,
      };
    }

    const incompatible = profile.incompatiblePrevFamilies.some(
      (f) => f.toLowerCase() === prevFamily.toLowerCase(),
    );
    if (incompatible && profile.minRotationGapSeasons > 0) {
      const gap = history.findIndex(
        (item) => (item.rotationFamily || '').toLowerCase() !== prevFamily.toLowerCase(),
      );
      const seasonsSinceConflict = gap === -1 ? history.length : gap;
      if (seasonsSinceConflict < profile.minRotationGapSeasons || latest.rotationFamily === prevFamily) {
        return {
          previousCrop: `${latest.cropName} (${prevFamily})`,
          compatibility: 'conflict',
          gapSeasonsObserved: 0,
          notes: `Rotation conflict: planting ${profile.rotationFamily} immediately after ${latest.cropName} (${prevFamily}) increases soil-borne disease carry-over (recommended gap: ${profile.minRotationGapSeasons} seasons).`,
        };
      }
    }

    const beneficial = profile.beneficialPrevFamilies.some(
      (f) => f.toLowerCase() === prevFamily.toLowerCase(),
    );
    if (beneficial) {
      return {
        previousCrop: `${latest.cropName} (${prevFamily})`,
        compatibility: 'beneficial-rotation',
        gapSeasonsObserved: 1,
        notes: `Beneficial crop rotation following ${latest.cropName} (${prevFamily}).`,
      };
    }

    return {
      previousCrop: `${latest.cropName} (${prevFamily})`,
      compatibility: 'neutral',
      gapSeasonsObserved: 1,
      notes: `Neutral crop sequence after ${latest.cropName} (${prevFamily}).`,
    };
  }
}
