import { Crop } from '../../crops/crop.entity';
import { CropAgronomicProfile } from '../../crops/crop-agronomic-profile.entity';
import {
  AgronomicRuleEvaluation,
  DistrictHistoryPriorAssessment,
  EligibilityEvaluation,
  RuleEvaluationOutcome,
  ValidatedEvidenceBundle,
} from '../interfaces/crop-recommendation.types';

const MONTH_NAMES = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

export function formatSowingWindow(
  profile: CropAgronomicProfile | null,
  season: 'Kharif' | 'Rabi' | 'Summer' | 'Year-round',
): string | null {
  if (!profile) return null;
  const pickMonths = (list: number[], label: string) =>
    list.length
      ? `${label}: ${list.map((m) => MONTH_NAMES[m - 1] || String(m)).join(', ')}`
      : null;

  if (season === 'Kharif') return pickMonths(profile.sowingMonthsKharif, 'Kharif');
  if (season === 'Rabi') return pickMonths(profile.sowingMonthsRabi, 'Rabi');
  if (season === 'Summer') return pickMonths(profile.sowingMonthsSummer, 'Summer');

  const parts = [
    pickMonths(profile.sowingMonthsKharif, 'Kharif'),
    pickMonths(profile.sowingMonthsRabi, 'Rabi'),
    pickMonths(profile.sowingMonthsSummer, 'Summer'),
  ].filter(Boolean);
  return parts.length ? parts.join(' | ') : 'Perennial / Year-round staggered planting';
}

export function isProvenanceSourceVerified(source: string | null | undefined): boolean {
  const clean = (source || '').trim();
  if (!clean) return false;
  return !/^(unknown|unverified|none|n\/a|tbd|placeholder)$/i.test(clean);
}

export class AgronomicRuleEvaluator {
  evaluateRules(params: {
    crop: Crop;
    profile: CropAgronomicProfile | null;
    season: 'Kharif' | 'Rabi' | 'Summer' | 'Year-round';
    sowingMonth: number | null;
    irrigationType: string | null;
    evidence: ValidatedEvidenceBundle;
    eligibilityEval: EligibilityEvaluation;
    districtHistoryPrior?: DistrictHistoryPriorAssessment;
  }): {
    ruleEvaluations: AgronomicRuleEvaluation[];
    matchedFactors: string[];
    partiallySuitableFactors: string[];
    unsuitableFactors: string[];
    notEvaluatedFactors: string[];
    factorSources: Record<string, string>;
    recommendedSowingWindow: string | null;
    waterAndIrrigationRequirements: string;
  } {
    const { crop, profile, season, sowingMonth, irrigationType, evidence, eligibilityEval, districtHistoryPrior } = params;
    const cropId = String(crop.id);

    if (!profile) {
      const missingRule: AgronomicRuleEvaluation = {
        ruleId: `CROP_${cropId}_MISSING_PROFILE`,
        cropId,
        parameter: 'agronomic_profile',
        requirement: { categorical: 'Verified CropAgronomicProfile' },
        unit: 'profile',
        applicableSeason: season,
        geographicApplicability: 'Karnataka',
        sourceReference: 'UNAVAILABLE',
        sourceVersionOrReviewDate: 'unversioned',
        evaluationOutcome: 'not_evaluated',
        observedValue: null,
        explanation: `No agronomic rule profile exists for ${crop.cropName}.`,
        confidenceOrLimitations: 'Requires agronomist rule authoring before evaluation.',
        requiresAgronomistReview: true,
      };
      return {
        ruleEvaluations: [missingRule],
        matchedFactors: [],
        partiallySuitableFactors: [],
        unsuitableFactors: [],
        notEvaluatedFactors: ['agronomic_profile'],
        factorSources: { agronomic_profile: 'UNAVAILABLE' },
        recommendedSowingWindow: null,
        waterAndIrrigationRequirements: crop.waterRequirement || 'Unspecified — requires agronomic profile',
      };
    }

    const versionOrDate = profile.sourceReviewDate
      ? `${profile.profileVersion} (reviewed ${profile.sourceReviewDate})`
      : profile.profileVersion;
    const srcVerified = isProvenanceSourceVerified(profile.provenanceSource);
    const requiresSignoff =
      !srcVerified || profile.validationStatus === 'draft-pending-agronomist-signoff';
    const geoScope = profile.geographicApplicability || profile.agroClimaticZone || 'Karnataka';
    const srcRef = srcVerified ? profile.provenanceSource : 'UNVERIFIED_SOURCE';

    const rules: AgronomicRuleEvaluation[] = [];
    const addRule = (
      paramKey: string,
      requirement: AgronomicRuleEvaluation['requirement'],
      unit: string,
      outcome: RuleEvaluationOutcome,
      observedValue: string | number | null,
      explanation: string,
      confidenceOrLimitations: string,
      sourceOverride?: string,
    ) => {
      const ruleSrc = sourceOverride ? `${srcRef} vs ${sourceOverride}` : srcRef;
      rules.push({
        ruleId: `RULE_${cropId}_${profile.profileVersion}_${paramKey.toUpperCase()}`,
        cropId,
        parameter: paramKey,
        requirement,
        unit,
        applicableSeason: season,
        geographicApplicability: geoScope,
        sourceReference: ruleSrc,
        sourceVersionOrReviewDate: versionOrDate,
        evaluationOutcome: outcome,
        observedValue,
        explanation,
        confidenceOrLimitations,
        requiresAgronomistReview: requiresSignoff,
      });
    };

    // 1. Growing season
    const seasonSupported =
      profile.seasons.includes('Year-round') ||
      season === 'Year-round' ||
      profile.seasons.some((s) => s.toLowerCase() === season.toLowerCase());
    addRule(
      'growing_season',
      { categorical: profile.seasons },
      'season',
      seasonSupported ? 'matched' : 'unsuitable',
      season,
      seasonSupported
        ? `${season} is supported by calibrated seasons (${profile.seasons.join(', ')}).`
        : `${crop.cropName} is restricted to ${profile.seasons.join(', ')}; incompatible with ${season}.`,
      requiresSignoff ? 'Profile marked pending agronomist sign-off.' : 'Verified crop calendar.',
    );

    // 2. Sowing window
    const sowingWindow = formatSowingWindow(profile, season);
    if (sowingMonth === null || season === 'Year-round') {
      addRule(
        'sowing_window',
        { categorical: sowingWindow || 'unspecified' },
        'month (1-12)',
        sowingWindow ? 'not_evaluated' : 'not_evaluated',
        sowingMonth,
        sowingWindow
          ? `No specific sowingMonth supplied; documented window for ${season} is ${sowingWindow}.`
          : 'No specific sowing month provided or calibrated.',
        'Specify planned sowingMonth for strict planting-date check.',
      );
    } else {
      const monthList =
        season === 'Kharif'
          ? profile.sowingMonthsKharif
          : season === 'Rabi'
            ? profile.sowingMonthsRabi
            : profile.sowingMonthsSummer;
      if (!monthList.length) {
        addRule(
          'sowing_window',
          { categorical: 'unspecified' },
          'month (1-12)',
          'not_evaluated',
          sowingMonth,
          `Sowing window months are not defined for ${season}.`,
          'Requires regional sowing-window definition.',
        );
      } else if (monthList.includes(sowingMonth)) {
        addRule(
          'sowing_window',
          { categorical: monthList.map(String) },
          'month (1-12)',
          'matched',
          sowingMonth,
          `Planned sowing month (${sowingMonth}) matches peak ${season} window (${monthList.join(', ')}).`,
          'Calibrated monthly sowing calendar.',
        );
      } else if (monthList.some((m) => Math.abs(m - sowingMonth) <= 1)) {
        addRule(
          'sowing_window',
          { categorical: monthList.map(String) },
          'month (1-12)',
          'partially_suitable',
          sowingMonth,
          `Planned sowing month (${sowingMonth}) is near boundary of peak window (${monthList.join(', ')}).`,
          'Marginal sowing date may shift germination risk.',
        );
      } else {
        addRule(
          'sowing_window',
          { categorical: monthList.map(String) },
          'month (1-12)',
          'unsuitable',
          sowingMonth,
          `Planned sowing month (${sowingMonth}) lies outside valid ${season} sowing months (${monthList.join(', ')}).`,
          'Hard sowing-window rejection.',
        );
      }
    }

    // 3. Temperature & Rainfall vs Historical Climate Normals
    const normals = evidence.agroClimate.data;
    if (!normals || !normals.available || normals.seasonalMeanTempMinC === null || normals.seasonalMeanTempMaxC === null) {
      addRule(
        'temperature_suitability',
        { min: Number(profile.optTempMinC), max: Number(profile.optTempMaxC) },
        'degC',
        'not_evaluated',
        null,
        'Historical seasonal temperature normals unavailable; 5-day weather forecast cannot substitute.',
        'Insufficient multi-year climate normals for district.',
        evidence.agroClimate.sourceProvider,
      );
    } else {
      const meanT = Number(((normals.seasonalMeanTempMinC + normals.seasonalMeanTempMaxC) / 2).toFixed(1));
      const inLethal =
        normals.seasonalMeanTempMaxC > Number(profile.lethalTempMaxC) ||
        normals.seasonalMeanTempMinC < Number(profile.lethalTempMinC);
      const inOpt = meanT >= Number(profile.optTempMinC) && meanT <= Number(profile.optTempMaxC);
      addRule(
        'temperature_suitability',
        { min: Number(profile.optTempMinC), max: Number(profile.optTempMaxC) },
        'degC',
        inLethal ? 'unsuitable' : inOpt ? 'matched' : 'partially_suitable',
        `${normals.seasonalMeanTempMinC}..${normals.seasonalMeanTempMaxC} (mean ${meanT})`,
        inLethal
          ? `Seasonal normal temperatures violate lethal limits (${profile.lethalTempMinC}..${profile.lethalTempMaxC}°C).`
          : inOpt
            ? `Seasonal mean temperature (${meanT}°C) lies within optimal band (${profile.optTempMinC}..${profile.optTempMaxC}°C).`
            : `Seasonal mean temperature (${meanT}°C) is outside optimal (${profile.optTempMinC}..${profile.optTempMaxC}°C) but within survival bounds.`,
        `Normals baseline: ${normals.baselinePeriod || 'historical'}.`,
        normals.sourceDataset || evidence.agroClimate.sourceProvider,
      );
    }

    if (!normals || !normals.available || normals.seasonalRainfallMm === null || profile.seasonRainMinMm == null || profile.seasonRainMaxMm == null) {
      addRule(
        'rainfall_requirement',
        { min: profile.seasonRainMinMm != null ? Number(profile.seasonRainMinMm) : null, max: profile.seasonRainMaxMm != null ? Number(profile.seasonRainMaxMm) : null },
        'mm/season',
        'not_evaluated',
        normals?.seasonalRainfallMm ?? null,
        'District seasonal rainfall normals unavailable or crop rainfall band unset.',
        'Cannot assess seasonal precipitation alignment without district normals.',
        evidence.agroClimate.sourceProvider,
      );
    } else {
      const rMin = Number(profile.seasonRainMinMm);
      const rMax = Number(profile.seasonRainMaxMm);
      const obsRain = normals.seasonalRainfallMm;
      const outcome: RuleEvaluationOutcome =
        obsRain >= rMin && obsRain <= rMax
          ? 'matched'
          : obsRain >= rMin * 0.7 && obsRain <= rMax * 1.25
            ? 'partially_suitable'
            : 'partially_suitable';
      addRule(
        'rainfall_requirement',
        { min: rMin, max: rMax },
        'mm/season',
        outcome,
        obsRain,
        outcome === 'matched'
          ? `District normal ${season} rainfall (${obsRain} mm) fits ${rMin}..${rMax} mm band.`
          : `District normal ${season} rainfall (${obsRain} mm) diverges from ideal ${rMin}..${rMax} mm band (irrigation adjustment needed).`,
        `District normal (${normals.baselinePeriod}).`,
        normals.sourceDataset || evidence.agroClimate.sourceProvider,
      );
    }

    // 4. Soil pH, Soil Texture, Organic Carbon, Nitrogen, P & K
    const soil = evidence.soil.data?.effectiveProfile ?? null;
    if (!soil || soil.pH === null) {
      addRule(
        'soil_ph',
        { min: Number(profile.phMin), max: Number(profile.phMax) },
        'pH',
        'not_evaluated',
        null,
        'Soil pH measurement or estimate unavailable.',
        'Requires SoilGrids retrieval or lab Soil Health Card.',
        evidence.soil.sourceProvider,
      );
    } else {
      const ph = soil.pH;
      const outAbs = ph < Number(profile.phAbsoluteMin) || ph > Number(profile.phAbsoluteMax);
      const inOpt = ph >= Number(profile.phMin) && ph <= Number(profile.phMax);
      addRule(
        'soil_ph',
        { min: Number(profile.phMin), max: Number(profile.phMax) },
        'pH',
        outAbs ? 'unsuitable' : inOpt ? 'matched' : 'partially_suitable',
        ph,
        outAbs
          ? `Observed pH ${ph} falls outside survival limits (${profile.phAbsoluteMin}..${profile.phAbsoluteMax}).`
          : inOpt
            ? `Observed pH ${ph} falls inside optimal band (${profile.phMin}..${profile.phMax}).`
            : `Observed pH ${ph} is tolerated but outside optimal ${profile.phMin}..${profile.phMax}.`,
        `Source tier: ${evidence.soil.reliabilityTier} (${evidence.soil.depthOrHorizon}).`,
        evidence.soil.sourceProvider,
      );
    }

    if (!soil || soil.sandPercent === null || soil.clayPercent === null) {
      addRule(
        'soil_texture',
        { min: Number(profile.sandMinPct), max: Number(profile.sandMaxPct) },
        'sand%/clay%',
        'not_evaluated',
        evidence.soil.data?.parcelReportedSoilType ?? null,
        'Particle-size sand/clay fractions unavailable; parcel soil label alone is insufficient for numeric texture match.',
        'Topsoil sand/clay fractions missing.',
        evidence.soil.sourceProvider,
      );
    } else {
      const sandOk = soil.sandPercent >= Number(profile.sandMinPct) && soil.sandPercent <= Number(profile.sandMaxPct);
      const clayOk = soil.clayPercent >= Number(profile.clayMinPct) && soil.clayPercent <= Number(profile.clayMaxPct);
      const outcome: RuleEvaluationOutcome = sandOk && clayOk ? 'matched' : (sandOk || clayOk ? 'partially_suitable' : 'partially_suitable');
      addRule(
        'soil_texture',
        { min: Number(profile.sandMinPct), max: Number(profile.sandMaxPct), categorical: `clay ${profile.clayMinPct}..${profile.clayMaxPct}%` },
        '%',
        outcome,
        `sand=${soil.sandPercent}%, clay=${soil.clayPercent}%`,
        sandOk && clayOk
          ? `Topsoil sand (${soil.sandPercent}%) and clay (${soil.clayPercent}%) align with crop texture bounds.`
          : `Topsoil texture (sand ${soil.sandPercent}%, clay ${soil.clayPercent}%) partially diverges from preferred texture envelope.`,
        `Root depth class=${profile.rootDepthClass}; depth=${evidence.soil.depthOrHorizon}.`,
        evidence.soil.sourceProvider,
      );
    }

    // Organic carbon
    if (!soil || soil.organicCarbonGPerKg === null) {
      addRule(
        'organic_carbon',
        { min: profile.organicCarbonMinGKg != null ? Number(profile.organicCarbonMinGKg) : 5.0 },
        'g/kg',
        'not_evaluated',
        null,
        'Soil organic carbon unavailable.',
        'Provide lab Soil Health Card organic carbon %.',
        evidence.soil.sourceProvider,
      );
    } else {
      const ocMin = profile.organicCarbonMinGKg != null ? Number(profile.organicCarbonMinGKg) : 5.0;
      const ocOk = soil.organicCarbonGPerKg >= ocMin;
      addRule(
        'organic_carbon',
        { min: ocMin },
        'g/kg',
        ocOk ? 'matched' : 'partially_suitable',
        soil.organicCarbonGPerKg,
        ocOk
          ? `Soil organic carbon (${soil.organicCarbonGPerKg} g/kg) meets baseline soil fertility threshold (>=${ocMin} g/kg).`
          : `Low organic carbon (${soil.organicCarbonGPerKg} g/kg < ${ocMin} g/kg); FYM/compost enrichment advisable.`,
        profile.organicCarbonMinGKg == null
          ? 'Evaluated against ICAR general soil health baseline (5.0 g/kg); requires agronomist crop-specific tuning.'
          : `Source tier: ${evidence.soil.reliabilityTier}.`,
        evidence.soil.sourceProvider,
      );
    }

    // Nitrogen
    const labN = evidence.soil.data?.labNutrients?.nitrogenKgHa ?? null;
    const modeledN = soil?.nitrogenGPerKg ?? null;
    if (labN !== null) {
      const nMin = profile.nitrogenMinKgHa != null ? Number(profile.nitrogenMinKgHa) : 280;
      const nOk = labN >= nMin;
      addRule(
        'nitrogen',
        { min: nMin },
        'kg/ha',
        nOk ? 'matched' : 'partially_suitable',
        labN,
        nOk
          ? `Lab-measured available Nitrogen (${labN} kg/ha) meets threshold (>=${nMin} kg/ha).`
          : `Lab-measured available Nitrogen (${labN} kg/ha) is below ${nMin} kg/ha; split N top-dressing required.`,
        'Lab-measured Soil Health Card input.',
        evidence.soil.sourceProvider,
      );
    } else if (modeledN !== null) {
      addRule(
        'nitrogen',
        { categorical: 'total topsoil N indicator (g/kg)' },
        'g/kg',
        modeledN >= 0.5 ? 'matched' : 'partially_suitable',
        modeledN,
        `Modeled total SoilGrids Nitrogen is ${modeledN} g/kg (total N estimate, not plant-available kg/ha).`,
        'SoilGrids total N cannot replace available N from a Soil Health Card.',
        evidence.soil.sourceProvider,
      );
    } else {
      addRule(
        'nitrogen',
        { categorical: 'Available N (kg/ha)' },
        'kg/ha',
        'not_evaluated',
        null,
        'Nitrogen measurement/estimate unavailable.',
        'Submit lab Soil Health Card nitrogen value.',
        evidence.soil.sourceProvider,
      );
    }

    // Phosphorus & Potassium (ONLY evaluated when genuine lab SHC measurements exist)
    const labP = evidence.soil.data?.labNutrients?.phosphorusKgHa ?? null;
    const labK = evidence.soil.data?.labNutrients?.potassiumKgHa ?? null;
    if (labP === null && labK === null) {
      addRule(
        'phosphorus_and_potassium',
        { categorical: 'Genuine lab SHC P and K required' },
        'kg/ha',
        'not_evaluated',
        null,
        'Available Phosphorus and Potassium were not evaluated because SoilGrids does not provide P/K and no lab Soil Health Card measurements were supplied.',
        'Requires farmer Soil Health Card lab report.',
      );
    } else {
      const pText = labP !== null ? `P=${labP} kg/ha` : 'P=unmeasured';
      const kText = labK !== null ? `K=${labK} kg/ha` : 'K=unmeasured';
      addRule(
        'phosphorus_and_potassium',
        { categorical: 'Lab P>=11, K>=120 kg/ha indicative baseline' },
        'kg/ha',
        (labP === null || labP >= 11) && (labK === null || labK >= 120) ? 'matched' : 'partially_suitable',
        `${pText}, ${kText}`,
        `Lab-reported ${pText}, ${kText} recorded and distinguished from modeled soil data.`,
        'Requires crop-specific UAS/KVK nutrient dose calibration.',
        'Farmer Lab Soil Health Card',
      );
    }

    // 5. Water & Irrigation
    const cleanIrr = (irrigationType || '').trim();
    if (!cleanIrr) {
      addRule(
        'water_and_irrigation',
        { categorical: profile.compatibleIrrigation, min: profile.seasonalWaterMmMin != null ? Number(profile.seasonalWaterMmMin) : null },
        'mm / method',
        'not_evaluated',
        null,
        'Parcel irrigation type is not recorded.',
        'Mandatory irrigation status unknown.',
      );
    } else {
      const irrOk = profile.compatibleIrrigation.some(
        (allowed) =>
          cleanIrr.toLowerCase().includes(allowed.toLowerCase()) ||
          allowed.toLowerCase().includes(cleanIrr.toLowerCase()),
      );
      addRule(
        'water_and_irrigation',
        { categorical: profile.compatibleIrrigation, min: profile.seasonalWaterMmMin != null ? Number(profile.seasonalWaterMmMin) : null, max: profile.seasonalWaterMmMax != null ? Number(profile.seasonalWaterMmMax) : null },
        'mm/season',
        irrOk ? 'matched' : 'unsuitable',
        cleanIrr,
        irrOk
          ? `Parcel irrigation (${cleanIrr}) matches compatible methods (${profile.compatibleIrrigation.join(', ')}).`
          : `Parcel irrigation (${cleanIrr}) is incompatible with required methods (${profile.compatibleIrrigation.join(', ')}).`,
        'Parcel infrastructure check.',
      );
    }

    // 6. Crop duration
    const duration = crop.durationDays;
    addRule(
      'crop_duration',
      { max: season === 'Year-round' ? 365 : 180 },
      'days',
      duration != null ? (season !== 'Year-round' && duration > 180 ? 'partially_suitable' : 'matched') : 'not_evaluated',
      duration,
      duration != null
        ? `Expected crop duration is ${duration} days${season !== 'Year-round' && duration > 180 ? ' (extends beyond single ~120-150 day seasonal cycle).' : '.'}`
        : 'Crop duration metadata missing from crop master.',
      duration != null ? 'Crop catalog duration metadata.' : 'Requires crop catalog durationDays.',
    );

    // 7. Crop rotation
    const rot = eligibilityEval.rotationAssessment;
    const rotOutcome: RuleEvaluationOutcome =
      rot.compatibility === 'conflict'
        ? 'unsuitable'
        : rot.compatibility === 'beneficial-rotation' || rot.compatibility === 'neutral'
          ? 'matched'
          : 'not_evaluated';
    addRule(
      'crop_rotation',
      { categorical: `avoid [${profile.incompatiblePrevFamilies.join(', ')}]; min gap=${profile.minRotationGapSeasons}` },
      'seasons',
      rotOutcome,
      rot.previousCrop,
      rot.notes,
      'Derived from farmer_crops parcel history.',
    );

    // 8. Geographic applicability
    const parcelState = (evidence.parcel.state || '').trim();
    if (!parcelState) {
      addRule(
        'geographic_applicability',
        { categorical: geoScope },
        'region',
        'not_evaluated',
        null,
        'Parcel state/district unresolved.',
        'Location metadata incomplete.',
      );
    } else {
      const kaRule = /karnataka|cauvery|krishna|malnad|deccan/i.test(geoScope);
      const inKa = parcelState.toLowerCase() === 'karnataka';
      const geoOutcome: RuleEvaluationOutcome =
        inKa || !kaRule ? 'matched' : 'partially_suitable';
      addRule(
        'geographic_applicability',
        { categorical: geoScope },
        'region',
        geoOutcome,
        `${evidence.parcel.district || 'Unknown district'}, ${parcelState}`,
        geoOutcome === 'matched'
          ? `Parcel region (${evidence.parcel.district || ''}, ${parcelState}) is covered by rule scope (${geoScope}).`
          : `Rule calibrated for ${geoScope}; parcel is in ${parcelState} and requires local state agronomist validation.`,
        geoOutcome === 'partially_suitable' ? 'Regional transfer uncertainty.' : 'Target geography match.',
      );
    }

    // 9. District History Prior (when available, informational/prior only)
    if (districtHistoryPrior) {
      addRule(
        'district_history_prior',
        { categorical: 'Historical district-season prevalence & yield stability' },
        'area_share_% / t_ha',
        districtHistoryPrior.available ? 'matched' : 'not_evaluated',
        districtHistoryPrior.available ? districtHistoryPrior.historicalAreaSharePct : null,
        districtHistoryPrior.priorNote,
        'Historical popularity is treated strictly as a contextual prior, never as proof of suitability or overriding hard constraints.',
        districtHistoryPrior.sourceDataset || undefined,
      );
    }

    const matchedFactors = rules.filter((r) => r.evaluationOutcome === 'matched').map((r) => r.parameter);
    const partiallySuitableFactors = rules.filter((r) => r.evaluationOutcome === 'partially_suitable').map((r) => r.parameter);
    const unsuitableFactors = rules.filter((r) => r.evaluationOutcome === 'unsuitable').map((r) => r.parameter);
    const notEvaluatedFactors = rules.filter((r) => r.evaluationOutcome === 'not_evaluated').map((r) => r.parameter);
    const factorSources: Record<string, string> = {};
    for (const r of rules) {
      factorSources[r.parameter] = r.sourceReference;
    }

    const waterReq = `${profile.seasonalWaterMmMin ?? '?'}–${profile.seasonalWaterMmMax ?? '?'} mm/season (${crop.waterRequirement || 'Unspecified'}); compatible methods: ${profile.compatibleIrrigation.join(', ')}`;

    return {
      ruleEvaluations: rules,
      matchedFactors,
      partiallySuitableFactors,
      unsuitableFactors,
      notEvaluatedFactors,
      factorSources,
      recommendedSowingWindow: sowingWindow,
      waterAndIrrigationRequirements: waterReq,
    };
  }
}
