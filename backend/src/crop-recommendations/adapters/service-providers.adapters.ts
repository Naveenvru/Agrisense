import { Injectable, Logger } from '@nestjs/common';
import { CropsService } from '../../crops/crops.service';
import { Crop } from '../../crops/crop.entity';
import { CropAgronomicProfile } from '../../crops/crop-agronomic-profile.entity';
import { FarmerCropsService } from '../../farmer-crops/farmer-crops.service';
import { GeoBoundaryService } from '../../geoboundary/geoboundary.service';
import { LandParcelsService } from '../../land-parcels/land-parcels.service';
import { MarketService } from '../../market/market.service';
import { SoilIntelligenceService } from '../../soil-intelligence/soil-intelligence.service';
import { CropSoilRule } from '../../soil-intelligence/soil-suitability.engine';
import { DetailedSoilGridsProfile, SoilGridsProfile } from '../../soil-intelligence/soilgrids.types';
import { ClimateNormalsEvidence, ClimateNormalsService } from '../../weather/climate-normals.service';
import { WeatherService } from '../../weather/weather.service';
import {
  MarketPriceObservationSummary,
  RotationHistoryRecord,
  ShortTermWeatherData,
} from '../interfaces/crop-recommendation.types';
import {
  IAgroClimaticNormalsProvider,
  ICropHistoryProvider,
  ICropProfileProvider,
  IMarketEvidenceProvider,
  IParcelContextProvider,
  ISoilEvidenceProvider,
  IWeatherEvidenceProvider,
  ParcelOwnershipContext,
} from '../interfaces/evidence-providers.interface';

@Injectable()
export class ParcelContextAdapter implements IParcelContextProvider {
  private readonly logger = new Logger(ParcelContextAdapter.name);

  constructor(
    private readonly landParcelsService: LandParcelsService,
    private readonly geoBoundaryService: GeoBoundaryService,
  ) {}

  async getOwnedParcelContext(parcelId: string, userId: string): Promise<ParcelOwnershipContext> {
    const parcel = await this.landParcelsService.findOneByUser(parcelId, userId);

    let district: string | null = parcel.district ?? parcel.landProfile?.district ?? null;
    let state: string | null = parcel.state ?? parcel.landProfile?.state ?? null;

    if (!district || !state) {
      try {
        const boundary = await this.geoBoundaryService.resolveForUser(userId);
        district = district ?? boundary?.districtName ?? null;
        state = state ?? boundary?.stateName ?? null;
      } catch (err: any) {
        this.logger.warn(`GeoBoundary fallback lookup failed for user ${userId}: ${err?.message || err}`);
      }
    }

    const latNum = parcel.latitude !== null && parcel.latitude !== undefined ? Number(parcel.latitude) : null;
    const lonNum = parcel.longitude !== null && parcel.longitude !== undefined ? Number(parcel.longitude) : null;
    const areaHa =
      parcel.calculatedAreaHectares !== null && parcel.calculatedAreaHectares !== undefined
        ? Number(parcel.calculatedAreaHectares)
        : parcel.areaAcres !== null && parcel.areaAcres !== undefined
          ? Number(parcel.areaAcres) * 0.404686
          : null;

    return {
      parcelId: String(parcel.id),
      farmerProfileId: String(parcel.farmerProfileId),
      parcelName: parcel.parcelName ?? null,
      areaHectares: areaHa !== null && Number.isFinite(areaHa) ? Number(areaHa.toFixed(3)) : null,
      latitude: latNum !== null && Number.isFinite(latNum) ? latNum : null,
      longitude: lonNum !== null && Number.isFinite(lonNum) ? lonNum : null,
      locationAccuracy: parcel.locationAccuracy ?? 'unknown',
      district,
      state,
      irrigationType: parcel.irrigationType ?? parcel.landProfile?.irrigationType ?? null,
      soilType: parcel.soilType ?? parcel.landProfile?.soilType ?? null,
    };
  }
}

@Injectable()
export class CropProfileAdapter implements ICropProfileProvider {
  constructor(private readonly cropsService: CropsService) {}

  async getCatalogWithProfiles(): Promise<Array<{ crop: Crop; profiles: CropAgronomicProfile[] }>> {
    return this.cropsService.findAllWithProfiles();
  }
}

@Injectable()
export class CropHistoryAdapter implements ICropHistoryProvider {
  constructor(private readonly farmerCropsService: FarmerCropsService) {}

  async getParcelRotationHistory(parcelId: string, userId: string): Promise<RotationHistoryRecord[]> {
    return this.farmerCropsService.findParcelCropHistory(parcelId, userId);
  }
}

@Injectable()
export class SoilEvidenceAdapter implements ISoilEvidenceProvider {
  constructor(private readonly soilIntelligenceService: SoilIntelligenceService) {}

  async getDetailedParcelSoil(latitude: number, longitude: number, parcelId?: string): Promise<DetailedSoilGridsProfile> {
    return this.soilIntelligenceService.getDetailedParcelSoil(latitude, longitude, parcelId);
  }

  scoreWithRule(rule: CropSoilRule, soil: SoilGridsProfile) {
    return this.soilIntelligenceService.scoreWithRule(rule, soil);
  }
}

@Injectable()
export class ClimateNormalsAdapter implements IAgroClimaticNormalsProvider {
  constructor(private readonly climateNormalsService: ClimateNormalsService) {}

  async findSeasonalNormals(
    stateName: string | null | undefined,
    districtName: string | null | undefined,
    season: 'Kharif' | 'Rabi' | 'Summer' | 'Year-round',
  ): Promise<ClimateNormalsEvidence> {
    return this.climateNormalsService.findSeasonalNormals(stateName, districtName, season);
  }
}

@Injectable()
export class WeatherEvidenceAdapter implements IWeatherEvidenceProvider {
  private readonly logger = new Logger(WeatherEvidenceAdapter.name);

  constructor(private readonly weatherService: WeatherService) {}

  async getShortTermWeatherSummary(parcelId: string, userId: string): Promise<ShortTermWeatherData> {
    let currentTemp: number | null = null;
    let currentHumidity: number | null = null;
    let observedAt: string | null = null;

    try {
      const current = await this.weatherService.getCurrentWeather(parcelId, userId);
      currentTemp = typeof current.temperature === 'number' ? current.temperature : null;
      currentHumidity = typeof current.humidity === 'number' ? current.humidity : null;
      observedAt = current.timestamp ? new Date(current.timestamp).toISOString() : null;
    } catch (err: any) {
      this.logger.warn(`Current weather fetch skipped for parcel ${parcelId}: ${err?.message || err}`);
    }

    let forecastDaysCount = 0;
    let forecastMinTempC: number | null = null;
    let forecastMaxTempC: number | null = null;
    let forecastTotalRainfallMm: number | null = null;

    try {
      const forecast = await this.weatherService.getForecast(parcelId, userId);
      const list = Array.isArray(forecast?.forecasts) ? forecast.forecasts : [];
      if (list.length > 0) {
        const temps = list.map((f: any) => Number(f.temperature)).filter((v: number) => Number.isFinite(v));
        const rains = list.map((f: any) => Number(f.rainfall ?? 0)).filter((v: number) => Number.isFinite(v));
        const distinctDays = new Set(
          list.map((f: any) => new Date(f.forecastDate).toISOString().slice(0, 10)),
        );
        forecastDaysCount = distinctDays.size;
        forecastMinTempC = temps.length ? Math.min(...temps) : null;
        forecastMaxTempC = temps.length ? Math.max(...temps) : null;
        forecastTotalRainfallMm = rains.length ? Number(rains.reduce((s: number, v: number) => s + v, 0).toFixed(1)) : 0;
      }
    } catch (err: any) {
      this.logger.warn(`5-day forecast fetch skipped for parcel ${parcelId}: ${err?.message || err}`);
    }

    return {
      currentTemperatureC: currentTemp,
      currentHumidityPct: currentHumidity,
      forecastDaysCount,
      forecastMinTempC,
      forecastMaxTempC,
      forecastTotalRainfallMm,
      hasHeatStressSignal: forecastMaxTempC !== null && forecastMaxTempC >= 40,
      hasHeavyRainSignal: forecastTotalRainfallMm !== null && forecastTotalRainfallMm >= 120,
      observedAt,
    };
  }
}

const COMMODITY_SEARCH_ALIASES: Record<string, string[]> = {
  'paddy (rice)': ['Paddy', 'Rice'],
  'finger millet (ragi)': ['Ragi', 'Finger Millet'],
  'red gram (tur)': ['Red Gram', 'Arhar', 'Tur'],
  'bengal gram (chana)': ['Bengal Gram', 'Gram', 'Chana'],
  'green gram (moong)': ['Green Gram', 'Moong'],
  'black gram (urad)': ['Black Gram', 'Urad'],
  'sorghum (jowar)': ['Jowar', 'Sorghum'],
  'pearl millet (bajra)': ['Bajra', 'Pearl Millet'],
  'groundnut': ['Groundnut'],
  'cotton': ['Cotton'],
  'maize': ['Maize'],
  'soybean': ['Soyabean', 'Soybean'],
  'sugarcane': ['Sugarcane', 'Gur', 'Jaggery'],
  'onion': ['Onion'],
  'tomato': ['Tomato'],
};

const MAX_ML_HISTORY_AGE_DAYS = 30;

@Injectable()
export class MarketEvidenceAdapter implements IMarketEvidenceProvider {
  constructor(private readonly marketService: MarketService) {}

  private resolveAliases(commodity: string): string[] {
    const key = commodity.trim().toLowerCase();
    if (COMMODITY_SEARCH_ALIASES[key]) {
      return COMMODITY_SEARCH_ALIASES[key];
    }
    const stripped = commodity.replace(/\([^)]*\)/g, '').trim();
    return stripped && stripped !== commodity ? [commodity, stripped] : [commodity];
  }

  async getCommodityMarketSummary(
    commodity: string,
    district: string | null,
    state: string | null,
  ): Promise<MarketPriceObservationSummary> {
    const aliases = this.resolveAliases(commodity);
    let rows: any[] = [];
    let matchedCommodity = commodity;

    // 1. District + state match across commodity aliases
    for (const alias of aliases) {
      const res = await this.marketService.getPrices(
        alias,
        undefined,
        undefined,
        undefined,
        120,
        district ?? undefined,
        state ?? undefined,
      );
      if (Array.isArray(res) && res.length > 0) {
        rows = res;
        matchedCommodity = alias;
        break;
      }
    }

    // 2. Fallback to state-wide observations if district has no recorded APMC rows
    if (rows.length === 0 && state) {
      for (const alias of aliases) {
        const res = await this.marketService.getPrices(
          alias,
          undefined,
          undefined,
          undefined,
          120,
          undefined,
          state,
        );
        if (Array.isArray(res) && res.length > 0) {
          rows = res;
          matchedCommodity = alias;
          break;
        }
      }
    }

    if (rows.length === 0) {
      return {
        commodity,
        district: district ?? '',
        state: state ?? '',
        recordCount: 0,
        latestObservedDate: null,
        avgModalPrice: null,
        minPrice: null,
        maxPrice: null,
        volatilityCv: null,
        unit: 'INR/Quintal',
        sources: [],
        recentSeriesForMl: [],
        latestMarketName: null,
      };
    }

    rows.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

    const modals = rows.map((r) => Number(r.modalPrice)).filter((v) => Number.isFinite(v) && v > 0);
    const mins = rows.map((r) => Number(r.minPrice)).filter((v) => Number.isFinite(v) && v > 0);
    const maxs = rows.map((r) => Number(r.maxPrice)).filter((v) => Number.isFinite(v) && v > 0);

    const mean = modals.length ? modals.reduce((s, v) => s + v, 0) / modals.length : null;
    let volatilityCv: number | null = null;
    if (mean && modals.length >= 2) {
      const variance = modals.reduce((s, v) => s + (v - mean) ** 2, 0) / modals.length;
      volatilityCv = Number((Math.sqrt(variance) / mean).toFixed(4));
    }

    const latestMarket = rows[0]?.market ? String(rows[0].market) : null;
    const marketSeriesRows = latestMarket
      ? rows.filter((r) => String(r.market) === latestMarket)
      : rows;

    const officialRows = marketSeriesRows.filter((row) =>
      row.isVerified === true
      && row.provenanceTier === 'official'
      && row.isOutlier !== true
      && Number.isFinite(Number(row.modalPrice))
      && Number(row.modalPrice) > 0,
    );
    const identities = new Set(officialRows.map((row) => [
      row.state ?? '',
      row.district ?? '',
      row.variety ?? '',
      row.grade ?? '',
      row.unit ?? '',
    ].join('\u0000')));
    let recentSeriesForMl: MarketPriceObservationSummary['recentSeriesForMl'] = [];
    if (identities.size === 1) {
      const byDate = new Map<string, any>();
      for (const row of [...officialRows].sort(
        (left, right) => (Number(right.qualityScore) || 0) - (Number(left.qualityScore) || 0),
      )) {
        const observedAt = new Date(row.date);
        if (!Number.isFinite(observedAt.getTime())) continue;
        const date = observedAt.toISOString().slice(0, 10);
        if (!byDate.has(date)) byDate.set(date, row);
      }
      const observations = [...byDate.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([date, row]) => ({
          date,
          modalPrice: Number(row.modalPrice),
          source: String(row.source),
          isVerified: true as const,
          provenanceTier: 'official' as const,
        }));
      const spanDays = observations.length > 1
        ? (Date.parse(`${observations[observations.length - 1].date}T00:00:00Z`)
          - Date.parse(`${observations[0].date}T00:00:00Z`)) / 86_400_000
        : 0;
      const latestAgeDays = observations.length
        ? (Date.now() - Date.parse(`${observations[observations.length - 1].date}T00:00:00Z`)) / 86_400_000
        : Infinity;
      const hasLargeGap = observations.some((observation, index) => {
        if (index === 0) return false;
        const previous = observations[index - 1];
        const gapDays = (Date.parse(`${observation.date}T00:00:00Z`)
          - Date.parse(`${previous.date}T00:00:00Z`)) / 86_400_000;
        return gapDays > 7;
      });
      if (
        observations.length >= 31
        && spanDays >= 30
        && latestAgeDays >= 0
        && latestAgeDays <= MAX_ML_HISTORY_AGE_DAYS
        && !hasLargeGap
      ) {
        recentSeriesForMl = observations.slice(-60);
      }
    }

    const sources = Array.from(new Set(rows.map((r) => String(r.source || 'AGMARKNET'))));

    return {
      commodity: rows[0]?.commodity || matchedCommodity,
      district: rows[0]?.district || district || '',
      state: rows[0]?.state || state || '',
      recordCount: rows.length,
      latestObservedDate: rows[0]?.date ? new Date(rows[0].date).toISOString().slice(0, 10) : null,
      avgModalPrice: mean !== null ? Math.round(mean) : null,
      minPrice: mins.length ? Math.round(Math.min(...mins)) : null,
      maxPrice: maxs.length ? Math.round(Math.max(...maxs)) : null,
      volatilityCv,
      unit: rows[0]?.unit || 'INR/Quintal',
      sources,
      recentSeriesForMl,
      latestMarketName: latestMarket,
    };
  }
}
