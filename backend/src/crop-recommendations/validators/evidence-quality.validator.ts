import { Injectable } from '@nestjs/common';
import { DetailedSoilGridsProfile, SoilGridsProfile } from '../../soil-intelligence/soilgrids.types';
import { ClimateNormalsEvidence } from '../../weather/climate-normals.service';
import {
  EvidenceEnvelope,
  FreshnessStatus,
  MarketPriceObservationSummary,
  RotationHistoryRecord,
  ShortTermWeatherData,
  SoilEvidenceData,
  SoilHealthCardInput,
} from '../interfaces/crop-recommendation.types';

const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;

@Injectable()
export class EvidenceQualityValidator {
  validateSoil(params: {
    modeled: DetailedSoilGridsProfile | null;
    soilGridsError?: string | null;
    labCard?: SoilHealthCardInput | null;
    parcelSoilType?: string | null;
  }): EvidenceEnvelope<SoilEvidenceData> {
    const nowIso = new Date().toISOString();
    const warnings: string[] = [];
    const labPh = params.labCard?.pH != null && Number.isFinite(Number(params.labCard.pH))
      ? Number(params.labCard.pH)
      : null;
    const labOrganicCarbonGPerKg =
      params.labCard?.organicCarbonPct != null && Number.isFinite(Number(params.labCard.organicCarbonPct))
        ? Number((Number(params.labCard.organicCarbonPct) * 10).toFixed(2))
        : null;
    const labNutrients = params.labCard
      ? {
          nitrogenKgHa:
            params.labCard.nitrogenKgHa != null && Number.isFinite(Number(params.labCard.nitrogenKgHa))
              ? Number(params.labCard.nitrogenKgHa)
              : null,
          phosphorusKgHa:
            params.labCard.phosphorusKgHa != null && Number.isFinite(Number(params.labCard.phosphorusKgHa))
              ? Number(params.labCard.phosphorusKgHa)
              : null,
          potassiumKgHa:
            params.labCard.potassiumKgHa != null && Number.isFinite(Number(params.labCard.potassiumKgHa))
              ? Number(params.labCard.potassiumKgHa)
              : null,
        }
      : undefined;

    const baseTopsoil: SoilGridsProfile | null = params.modeled?.topsoil ?? null;
    const effectiveProfile: SoilGridsProfile | null = baseTopsoil || labPh !== null
      ? {
          pH: labPh ?? baseTopsoil?.pH ?? null,
          sandPercent: baseTopsoil?.sandPercent ?? null,
          clayPercent: baseTopsoil?.clayPercent ?? null,
          siltPercent: baseTopsoil?.siltPercent ?? null,
          organicCarbonGPerKg: labOrganicCarbonGPerKg ?? baseTopsoil?.organicCarbonGPerKg ?? null,
          nitrogenGPerKg: baseTopsoil?.nitrogenGPerKg ?? null,
          bulkDensityGPerCm3: baseTopsoil?.bulkDensityGPerCm3 ?? null,
        }
      : null;

    if (!effectiveProfile) {
      return {
        domain: 'soil',
        sourceProvider: params.modeled?.source ?? 'ISRIC SoilGrids v2.0',
        reliabilityTier: 'unavailable',
        spatialResolution: 'unknown',
        depthOrHorizon: 'unavailable',
        units: 'pH (-), texture (%), SOC (g/kg)',
        observedAt: null,
        fetchedAt: nowIso,
        freshnessStatus: 'missing',
        completenessPct: 0,
        uncertaintySummary: null,
        warnings: [
          params.soilGridsError ||
            'SoilGrids data could not be retrieved and no Soil Health Card was provided.',
        ],
        data: {
          modeled: null,
          effectiveProfile: null,
          labOverrideUsed: false,
          labName: null,
          parcelReportedSoilType: params.parcelSoilType ?? null,
        },
      };
    }

    const coreVars = [
      effectiveProfile.pH,
      effectiveProfile.sandPercent,
      effectiveProfile.clayPercent,
    ];
    const nonNullCore = coreVars.filter((v) => v !== null).length;
    const completenessPct = Math.round((nonNullCore / 3) * 100);

    const hasSubsoil = Boolean(params.modeled?.hasSubsoilDepth);
    if (!hasSubsoil && params.modeled) {
      warnings.push('Only 0-5cm topsoil estimates were returned; root-zone 15-30cm profile is absent.');
    }

    const pHIqr = params.modeled?.uncertainty.pHIqrWidth;
    if (pHIqr != null && pHIqr >= 1.5) {
      warnings.push(`High SoilGrids pH spatial uncertainty (Q0.05-Q0.95 spread = ${pHIqr}).`);
    }
    if (labPh === null) {
      warnings.push(
        'SoilGrids properties are 250m modeled estimates, not laboratory measurements; available P, K, and EC are not measured.',
      );
    }

    return {
      domain: 'soil',
      sourceProvider: labPh !== null
        ? `Soil Health Card (${params.labCard?.labName || 'Farmer Lab Report'}) + ${params.modeled?.source || 'SoilGrids v2.0'}`
        : params.modeled?.source || 'ISRIC SoilGrids v2.0',
      reliabilityTier: labPh !== null ? 'lab-measured' : 'modeled-gridded',
      spatialResolution: labPh !== null ? 'parcel-point' : '250m-grid',
      depthOrHorizon: params.modeled?.depthsReturned?.join(', ') || '0-5cm',
      units: 'pH (-), sand/clay/silt (%), SOC/N (g/kg), bdod (g/cm3)',
      observedAt: params.labCard?.sampledAt ?? params.modeled?.retrievedAt ?? nowIso,
      fetchedAt: nowIso,
      freshnessStatus: this.computeFreshness(
        params.labCard?.sampledAt ?? params.modeled?.retrievedAt ?? nowIso,
        365 * MS_PER_DAY,
        730 * MS_PER_DAY,
      ),
      completenessPct,
      uncertaintySummary: pHIqr != null ? `pH 90% prediction interval width: ${pHIqr}` : null,
      warnings,
      data: {
        modeled: params.modeled,
        effectiveProfile,
        labOverrideUsed: labPh !== null || labOrganicCarbonGPerKg !== null || Boolean(
          labNutrients && (labNutrients.nitrogenKgHa !== null || labNutrients.phosphorusKgHa !== null || labNutrients.potassiumKgHa !== null),
        ),
        labName: params.labCard?.labName ?? null,
        parcelReportedSoilType: params.parcelSoilType ?? null,
        labNutrients,
      },
    };
  }

  validateAgroClimateNormals(normals: ClimateNormalsEvidence | null): EvidenceEnvelope<ClimateNormalsEvidence> {
    const nowIso = new Date().toISOString();
    if (!normals || !normals.available) {
      return {
        domain: 'agroClimate',
        sourceProvider: 'Historical District Climate Normals',
        reliabilityTier: 'unavailable',
        spatialResolution: 'district',
        depthOrHorizon: 'seasonal-normal',
        units: 'degC, mm',
        observedAt: null,
        fetchedAt: nowIso,
        freshnessStatus: 'missing',
        completenessPct: 0,
        uncertaintySummary: null,
        warnings: [
          normals?.unavailableReason ||
            'District historical seasonal climate normals are unavailable. Five-day forecasts cannot substitute for full-season climate suitability.',
        ],
        data: normals,
      };
    }

    const metrics = [
      normals.seasonalMeanTempMinC,
      normals.seasonalMeanTempMaxC,
      normals.seasonalRainfallMm,
    ];
    const completenessPct = Math.round((metrics.filter((v) => v !== null).length / 3) * 100);

    return {
      domain: 'agroClimate',
      sourceProvider: `${normals.sourceDataset} (${normals.baselinePeriod})`,
      reliabilityTier: 'official-census',
      spatialResolution: normals.agroClimaticZone ? 'agro-climatic-zone' : 'district',
      depthOrHorizon: `seasonal-${normals.season}`,
      units: 'degC, mm',
      observedAt: normals.baselinePeriod,
      fetchedAt: nowIso,
      freshnessStatus: 'fresh',
      completenessPct,
      uncertaintySummary: `District baseline (${normals.baselinePeriod}); microclimate variation is not captured.`,
      warnings: [],
      data: normals,
    };
  }

  validateShortTermWeather(
    weather: ShortTermWeatherData | null,
    weatherError?: string | null,
  ): EvidenceEnvelope<ShortTermWeatherData> {
    const nowIso = new Date().toISOString();
    if (!weather || (weather.currentTemperatureC === null && weather.forecastDaysCount === 0)) {
      return {
        domain: 'shortTermWeather',
        sourceProvider: 'OpenWeather API',
        reliabilityTier: 'unavailable',
        spatialResolution: 'parcel-point',
        depthOrHorizon: '5-day-forecast',
        units: 'degC, mm, %',
        observedAt: null,
        fetchedAt: nowIso,
        freshnessStatus: 'missing',
        completenessPct: 0,
        uncertaintySummary: null,
        warnings: [weatherError || 'Short-term parcel weather forecast is unavailable.'],
        data: null,
      };
    }

    const freshnessStatus = this.computeFreshness(
      weather.observedAt,
      3 * MS_PER_HOUR,
      24 * MS_PER_HOUR,
    );

    return {
      domain: 'shortTermWeather',
      sourceProvider: 'OpenWeather API',
      reliabilityTier: 'short-term-forecast',
      spatialResolution: 'parcel-point',
      depthOrHorizon: `${weather.forecastDaysCount}-day-forecast`,
      units: 'degC, mm, %',
      observedAt: weather.observedAt,
      fetchedAt: nowIso,
      freshnessStatus,
      completenessPct: weather.forecastDaysCount > 0 ? 100 : 50,
      uncertaintySummary: 'Valid only for acute sowing-window operations (next 5 days), not full-season climate.',
      warnings: freshnessStatus === 'expired' ? ['Cached OpenWeather observation is older than 24 hours.'] : [],
      data: weather,
    };
  }

  validateRotationHistory(history: RotationHistoryRecord[]): EvidenceEnvelope<RotationHistoryRecord[]> {
    const nowIso = new Date().toISOString();
    return {
      domain: 'rotation',
      sourceProvider: 'AgriSense Farmer Crop Registry',
      reliabilityTier: history.length ? 'farmer-reported' : 'unavailable',
      spatialResolution: 'parcel-point',
      depthOrHorizon: 'historical-crop-cycles',
      units: 'seasons',
      observedAt: history[0]?.sowingDate ?? null,
      fetchedAt: nowIso,
      freshnessStatus: history.length ? 'fresh' : 'missing',
      completenessPct: history.length ? 100 : 0,
      uncertaintySummary: history.length ? null : 'No prior planted crop cycle recorded for this parcel.',
      warnings: [],
      data: history,
    };
  }

  validateMarketSummary(summary: MarketPriceObservationSummary | null): {
    freshnessStatus: FreshnessStatus;
    isUsable: boolean;
    warnings: string[];
  } {
    if (!summary || !summary.recordCount || summary.avgModalPrice === null) {
      return {
        freshnessStatus: 'missing',
        isUsable: false,
        warnings: ['No verified local APMC price records found in market_prices_v2.'],
      };
    }
    if (summary.unit && !['quintal', 'quintals', 'rs/quintal'].includes(summary.unit.trim().toLowerCase())) {
      return {
        freshnessStatus: 'expired',
        isUsable: false,
        warnings: [`Unsupported price unit (${summary.unit}); expected INR/Quintal.`],
      };
    }
    const freshnessStatus = this.computeFreshness(
      summary.latestObservedDate,
      14 * MS_PER_DAY,
      90 * MS_PER_DAY,
    );
    const warnings: string[] = [];
    if (summary.recordCount < 3) {
      warnings.push(`Small sample size (${summary.recordCount} records); volatility cannot be reliably estimated.`);
    }
    if (freshnessStatus === 'stale-usable') {
      warnings.push(`Latest APMC observation (${summary.latestObservedDate}) is over 14 days old.`);
    } else if (freshnessStatus === 'expired') {
      warnings.push(`Market data is expired (${summary.latestObservedDate} > 90 days old).`);
    }
    return {
      freshnessStatus,
      isUsable: freshnessStatus !== 'expired' && summary.recordCount > 0,
      warnings,
    };
  }

  private computeFreshness(
    observedAt: string | null | undefined,
    freshMs: number,
    staleUsableMs: number,
  ): FreshnessStatus {
    if (!observedAt) return 'missing';
    const ts = new Date(observedAt).getTime();
    if (!Number.isFinite(ts)) return 'fresh'; // e.g., baseline period strings like '1991-2020'
    const ageMs = Math.max(0, Date.now() - ts);
    if (ageMs <= freshMs) return 'fresh';
    if (ageMs <= staleUsableMs) return 'stale-usable';
    return 'expired';
  }
}
