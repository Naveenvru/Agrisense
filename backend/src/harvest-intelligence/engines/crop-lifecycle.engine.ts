import { Injectable } from '@nestjs/common';
import type { IHarvestLifecycleEngine } from '../interfaces/harvest-lifecycle.interface';
import type {
  DailyTemperatureObservation,
  LifecycleContext,
  LifecycleStage,
} from '../interfaces/harvest-intelligence.types';

interface CropPhenologyRule {
  baseTemperatureC: number;
  upperTemperatureC: number;
  seedlingEndPercent: number;
  vegetativeEndPercent: number;
  reproductiveEndPercent: number;
}

const CROP_PHENOLOGY_RULES: Record<string, CropPhenologyRule> = {
  chilli: { baseTemperatureC: 10, upperTemperatureC: 35, seedlingEndPercent: 15, vegetativeEndPercent: 45, reproductiveEndPercent: 75 },
  cotton: { baseTemperatureC: 15.6, upperTemperatureC: 32, seedlingEndPercent: 12, vegetativeEndPercent: 45, reproductiveEndPercent: 75 },
  maize: { baseTemperatureC: 10, upperTemperatureC: 30, seedlingEndPercent: 15, vegetativeEndPercent: 45, reproductiveEndPercent: 75 },
  mango: { baseTemperatureC: 10, upperTemperatureC: 35, seedlingEndPercent: 10, vegetativeEndPercent: 40, reproductiveEndPercent: 70 },
  onion: { baseTemperatureC: 4, upperTemperatureC: 30, seedlingEndPercent: 15, vegetativeEndPercent: 50, reproductiveEndPercent: 80 },
  paddy: { baseTemperatureC: 10, upperTemperatureC: 30, seedlingEndPercent: 15, vegetativeEndPercent: 45, reproductiveEndPercent: 75 },
  potato: { baseTemperatureC: 4, upperTemperatureC: 30, seedlingEndPercent: 15, vegetativeEndPercent: 45, reproductiveEndPercent: 75 },
  rice: { baseTemperatureC: 10, upperTemperatureC: 30, seedlingEndPercent: 15, vegetativeEndPercent: 45, reproductiveEndPercent: 75 },
  soybean: { baseTemperatureC: 10, upperTemperatureC: 30, seedlingEndPercent: 15, vegetativeEndPercent: 45, reproductiveEndPercent: 75 },
  tomato: { baseTemperatureC: 10, upperTemperatureC: 35, seedlingEndPercent: 15, vegetativeEndPercent: 45, reproductiveEndPercent: 75 },
  wheat: { baseTemperatureC: 0, upperTemperatureC: 30, seedlingEndPercent: 12, vegetativeEndPercent: 40, reproductiveEndPercent: 80 },
};

const DEFAULT_PHENOLOGY_RULE: Omit<CropPhenologyRule, 'baseTemperatureC' | 'upperTemperatureC'> = {
  seedlingEndPercent: 15,
  vegetativeEndPercent: 50,
  reproductiveEndPercent: 80,
};

/**
 * CropLifecycleEngine
 *
 * Rule-based implementation of IHarvestLifecycleEngine.
 * Computes crop growth stage from sowing date and crop master duration.
 *
 * Reusable by: Harvest Intelligence, Yield Intelligence (Phase 12),
 *              Supply Intelligence (Phase 13), Disease Intelligence.
 *
 * Known crops use crop-specific duration stage boundaries and base temperatures.
 * GDD is accumulated only from observed OpenWeather daily means; it does not
 * replace the duration-based stage until locally calibrated thermal targets exist.
 */
@Injectable()
export class CropLifecycleEngine implements IHarvestLifecycleEngine {
  compute(
    sowingDate: Date,
    durationDays: number,
    expectedHarvestDate: Date | null,
    cropName = '',
    observations: DailyTemperatureObservation[] = [],
  ): LifecycleContext {
    const now = new Date();
    const sowingMs = new Date(sowingDate).getTime();
    const daysElapsed = Math.max(0, Math.floor((now.getTime() - sowingMs) / 86_400_000));
    const cropKey = cropName.toLowerCase().replace(/[^a-z]/g, '');
    const ruleKey = cropKey.startsWith('mango') ? 'mango'
      : cropKey.startsWith('paddy') ? 'paddy'
        : cropKey;
    const cropRule = CROP_PHENOLOGY_RULES[ruleKey];

    // Effective duration: prefer Crop.durationDays, fall back to
    // difference between expectedHarvestDate and sowingDate if set.
    let effectiveDuration = durationDays;
    if (!effectiveDuration && expectedHarvestDate) {
      effectiveDuration = Math.max(
        1,
        Math.ceil(
          (new Date(expectedHarvestDate).getTime() - sowingMs) / 86_400_000,
        ),
      );
    }
    if (!effectiveDuration) effectiveDuration = 90; // safe default

    const daysRemaining = Math.max(0, effectiveDuration - daysElapsed);
    const growthPercentage = Math.min(
      110, // cap at 110% to show overdue
      Math.round((daysElapsed / effectiveDuration) * 100),
    );

    // Compute expected harvest date from sowing + duration if not manually set
    const computedHarvestDate = expectedHarvestDate
      ? new Date(expectedHarvestDate)
      : new Date(sowingMs + effectiveDuration * 86_400_000);

    return {
      sowingDate: new Date(sowingDate),
      durationDays: effectiveDuration,
      expectedHarvestDate: computedHarvestDate,
      daysElapsed,
      daysRemaining,
      growthPercentage,
      lifecycleStage: this.resolveStage(
        growthPercentage,
        cropRule ?? DEFAULT_PHENOLOGY_RULE,
      ),
      ...this.calculateObservedGdd(
        new Date(sowingDate),
        now,
        observations,
        cropRule,
      ),
      phenologyMethod: cropRule ? 'crop-specific-duration' : 'catalog-duration-fallback',
    };
  }

  private resolveStage(
    pct: number,
    rule: Pick<CropPhenologyRule, 'seedlingEndPercent' | 'vegetativeEndPercent' | 'reproductiveEndPercent'>,
  ): LifecycleStage {
    if (pct <= 0) return 'pre-sowing';
    if (pct < rule.seedlingEndPercent) return 'seedling';
    if (pct < rule.vegetativeEndPercent) return 'vegetative';
    if (pct < rule.reproductiveEndPercent) return 'reproductive';
    if (pct < 100) return 'ripening';
    if (pct < 106) return 'ready';
    return 'overdue';
  }

  private calculateObservedGdd(
    sowingDate: Date,
    now: Date,
    observations: DailyTemperatureObservation[],
    rule?: CropPhenologyRule,
  ): Pick<
    LifecycleContext,
    | 'growingDegreeDays'
    | 'gddBaseTemperatureC'
    | 'gddObservedDays'
    | 'gddExpectedDays'
    | 'gddCoveragePercent'
    | 'gddIsComplete'
  > {
    const baseDate = Date.UTC(sowingDate.getUTCFullYear(), sowingDate.getUTCMonth(), sowingDate.getUTCDate());
    const todayDate = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const expectedDays = Math.max(0, Math.floor((todayDate - baseDate) / 86_400_000) + 1);
    const dailyTotals = new Map<number, { total: number; count: number }>();

    for (const observation of observations) {
      const observedAt = new Date(observation.date);
      const temperature = Number(observation.meanTemperatureC);
      if (!Number.isFinite(observedAt.getTime()) || !Number.isFinite(temperature)) continue;
      const day = Date.UTC(observedAt.getUTCFullYear(), observedAt.getUTCMonth(), observedAt.getUTCDate());
      if (day < baseDate || day > todayDate) continue;
      const current = dailyTotals.get(day) ?? { total: 0, count: 0 };
      current.total += temperature;
      current.count += 1;
      dailyTotals.set(day, current);
    }

    const observedDays = dailyTotals.size;
    const gdd = rule && dailyTotals.size > 0
      ? [...dailyTotals.values()].reduce((sum, day) => {
        const mean = day.total / day.count;
        return sum + Math.max(0, Math.min(mean, rule.upperTemperatureC) - rule.baseTemperatureC);
      }, 0)
      : null;
    const coveragePercent = expectedDays > 0
      ? Math.min(100, Math.round((observedDays / expectedDays) * 100))
      : 0;

    return {
      growingDegreeDays: gdd === null ? null : Math.round(gdd * 10) / 10,
      gddBaseTemperatureC: rule?.baseTemperatureC ?? null,
      gddObservedDays: observedDays,
      gddExpectedDays: expectedDays,
      gddCoveragePercent: coveragePercent,
      gddIsComplete: expectedDays > 0 && coveragePercent >= 90,
    };
  }
}
