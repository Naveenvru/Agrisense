import { Crop } from '../../crops/crop.entity';
import { CropAgronomicProfile } from '../../crops/crop-agronomic-profile.entity';
import { DetailedSoilGridsProfile, SoilGridsProfile } from '../../soil-intelligence/soilgrids.types';
import { CropSoilRule } from '../../soil-intelligence/soil-suitability.engine';
import { ClimateNormalsEvidence } from '../../weather/climate-normals.service';
import {
  DistrictHistoryPriorAssessment,
  MarketPriceObservationSummary,
  RotationHistoryRecord,
  ShortTermMlPriceSignal,
  ShortTermWeatherData,
} from './crop-recommendation.types';

export const PARCEL_CONTEXT_PROVIDER = Symbol('PARCEL_CONTEXT_PROVIDER');
export const CROP_PROFILE_PROVIDER = Symbol('CROP_PROFILE_PROVIDER');
export const CROP_HISTORY_PROVIDER = Symbol('CROP_HISTORY_PROVIDER');
export const SOIL_EVIDENCE_PROVIDER = Symbol('SOIL_EVIDENCE_PROVIDER');
export const CLIMATE_NORMALS_PROVIDER = Symbol('CLIMATE_NORMALS_PROVIDER');
export const WEATHER_EVIDENCE_PROVIDER = Symbol('WEATHER_EVIDENCE_PROVIDER');
export const MARKET_EVIDENCE_PROVIDER = Symbol('MARKET_EVIDENCE_PROVIDER');
export const ML_MARKET_SIGNAL_PROVIDER = Symbol('ML_MARKET_SIGNAL_PROVIDER');
export const AGRONOMIC_EXPLANATION_PROVIDER = Symbol('AGRONOMIC_EXPLANATION_PROVIDER');
export const DISTRICT_CROP_HISTORY_PROVIDER = Symbol('DISTRICT_CROP_HISTORY_PROVIDER');

export interface IDistrictCropHistoryProvider {
  findDistrictHistoryPrior(
    stateName: string | null | undefined,
    districtName: string | null | undefined,
    season: 'Kharif' | 'Rabi' | 'Summer' | 'Year-round',
    cropName: string,
  ): Promise<DistrictHistoryPriorAssessment>;
}

export interface ParcelOwnershipContext {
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
}

export interface IParcelContextProvider {
  getOwnedParcelContext(parcelId: string, userId: string): Promise<ParcelOwnershipContext>;
}

export interface ICropProfileProvider {
  getCatalogWithProfiles(): Promise<Array<{ crop: Crop; profiles: CropAgronomicProfile[] }>>;
}

export interface ICropHistoryProvider {
  getParcelRotationHistory(parcelId: string, userId: string): Promise<RotationHistoryRecord[]>;
}

export interface ISoilEvidenceProvider {
  getDetailedParcelSoil(latitude: number, longitude: number, parcelId?: string): Promise<DetailedSoilGridsProfile>;
  scoreWithRule(rule: CropSoilRule, soil: SoilGridsProfile): {
    status: string;
    score: number | null;
    factors: Record<string, { observed: number; preferredRange: [number, number]; score: number }>;
    explanation: string;
  };
}

export interface IAgroClimaticNormalsProvider {
  findSeasonalNormals(
    stateName: string | null | undefined,
    districtName: string | null | undefined,
    season: 'Kharif' | 'Rabi' | 'Summer' | 'Year-round',
  ): Promise<ClimateNormalsEvidence>;
}

export interface IWeatherEvidenceProvider {
  getShortTermWeatherSummary(parcelId: string, userId: string): Promise<ShortTermWeatherData>;
}

export interface IMarketEvidenceProvider {
  getCommodityMarketSummary(
    commodity: string,
    district: string | null,
    state: string | null,
  ): Promise<MarketPriceObservationSummary>;
}

export interface IMlMarketSignalProvider {
  getShortTermPriceSignal(summary: MarketPriceObservationSummary): Promise<ShortTermMlPriceSignal>;
}
