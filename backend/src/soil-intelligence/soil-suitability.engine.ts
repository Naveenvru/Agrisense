import { Injectable } from '@nestjs/common';
import { SoilGridsProfile } from './soilgrids.types';

export type SuitabilityStatus =
  | 'suitable'
  | 'conditionally-suitable'
  | 'unsuitable'
  | 'insufficient-data';

export interface CropSoilRule {
  pH: [number, number];
  sandPercent: [number, number];
  clayPercent: [number, number];
}

interface SoilFactor {
  observed: number;
  preferredRange: [number, number];
  score: number;
}

const CROP_SOIL_RULES: Record<string, CropSoilRule> = {
  chilli: { pH: [5.5, 7.5], sandPercent: [20, 70], clayPercent: [10, 40] },
  cotton: { pH: [5.5, 8], sandPercent: [10, 60], clayPercent: [20, 60] },
  maize: { pH: [5.5, 7.5], sandPercent: [20, 70], clayPercent: [15, 40] },
  mango: { pH: [5.5, 7.5], sandPercent: [25, 80], clayPercent: [5, 35] },
  onion: { pH: [6, 7.5], sandPercent: [20, 70], clayPercent: [10, 35] },
  paddy: { pH: [5, 6.5], sandPercent: [0, 45], clayPercent: [20, 60] },
  rice: { pH: [5, 6.5], sandPercent: [0, 45], clayPercent: [20, 60] },
  potato: { pH: [5, 6.5], sandPercent: [30, 80], clayPercent: [5, 30] },
  soybean: { pH: [6, 7.5], sandPercent: [15, 65], clayPercent: [15, 40] },
  tomato: { pH: [5.5, 7.5], sandPercent: [20, 70], clayPercent: [10, 40] },
  wheat: { pH: [6, 7.5], sandPercent: [10, 60], clayPercent: [15, 45] },
};

@Injectable()
export class SoilSuitabilityEngine {
  assess(cropName: string, soil: SoilGridsProfile) {
    const cropKey = cropName.toLowerCase().replace(/[^a-z]/g, '');
    const ruleKey = cropKey.startsWith('mango') ? 'mango'
      : cropKey.startsWith('paddy') ? 'paddy'
        : cropKey;
    const rule = CROP_SOIL_RULES[ruleKey];

    if (!rule) {
      return {
        status: 'insufficient-data' as SuitabilityStatus,
        score: null,
        factors: {},
        explanation: 'No crop-specific soil screening rule is available for this catalog crop.',
      };
    }

    return this.assessWithRule(rule, soil);
  }

  assessWithRule(rule: CropSoilRule, soil: SoilGridsProfile) {
    const factors: Record<string, SoilFactor> = {};
    if (soil.pH !== null) {
      factors.pH = {
        observed: soil.pH,
        preferredRange: rule.pH,
        score: this.scoreRange(soil.pH, rule.pH, 2),
      };
    }
    if (soil.sandPercent !== null) {
      factors.sandPercent = {
        observed: soil.sandPercent,
        preferredRange: rule.sandPercent,
        score: this.scoreRange(soil.sandPercent, rule.sandPercent, 30),
      };
    }
    if (soil.clayPercent !== null) {
      factors.clayPercent = {
        observed: soil.clayPercent,
        preferredRange: rule.clayPercent,
        score: this.scoreRange(soil.clayPercent, rule.clayPercent, 30),
      };
    }

    const scores = Object.values(factors).map((factor) => factor.score);
    if (!scores.length) {
      return {
        status: 'insufficient-data' as SuitabilityStatus,
        score: null,
        factors,
        explanation: 'SoilGrids did not return pH or texture values needed for this screening.',
      };
    }

    const score = Math.round(scores.reduce((sum, value) => sum + value, 0) / scores.length);
    const fullScoreStatus: SuitabilityStatus = score >= 80
      ? 'suitable'
      : score >= 55
        ? 'conditionally-suitable'
        : 'unsuitable';
    const status = scores.length < 3 && fullScoreStatus === 'suitable'
      ? 'conditionally-suitable'
      : fullScoreStatus;
    const coverage = scores.length < 3 ? 'Partial soil properties were available. ' : '';

    return {
      status,
      score,
      factors,
      explanation: `${coverage}Screening compares SoilGrids pH and available texture values with broad crop-specific preferred bands. Organic carbon, nitrogen, silt, and bulk density are reported as context, not scored. This is not a yield prediction or a substitute for a local soil test.`,
    };
  }

  private scoreRange(value: number, range: [number, number], tolerance: number): number {
    if (value >= range[0] && value <= range[1]) return 100;
    const distance = value < range[0] ? range[0] - value : value - range[1];
    return Math.max(0, Math.round(100 - (distance / tolerance) * 70));
  }
}
