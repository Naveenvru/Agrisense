import type { IstDailyWeatherBucket } from '../common/utils/ist-time.util';
import type { DetailedSoilGridsProfile } from '../soil-intelligence/soilgrids.types';
import type { ClimateNormalsEvidence } from '../weather/climate-normals.service';

export type FeatureMeasurementClassification =
  | 'laboratory_measurement'
  | 'modeled_spatial_estimate'
  | 'current_observation'
  | 'short_term_forecast'
  | 'historical_observations'
  | 'historical_climatology'
  | 'unavailable';

export type FeatureQualityStatus = 'valid' | 'partial' | 'missing' | 'conflict';
export type FeatureFreshnessStatus = 'fresh' | 'stale' | 'missing';

export interface ParcelFeatureEntry {
  parcelId: string;
  featureId: string;
  category: 'soil' | 'weather_current' | 'weather_forecast' | 'historical_climate';
  value: number | string | null;
  unit: string;
  sourceProvider: string;
  observationDate: string | null;
  observationDateIst: string | null;
  retrievedAt: string;
  soilDepth: string | null;
  measurementClassification: FeatureMeasurementClassification;
  isEstimated: boolean;
  qualityStatus: FeatureQualityStatus;
  freshnessStatus: FeatureFreshnessStatus;
  metadata?: Record<string, unknown>;
}

export interface ParcelFeatureBundle {
  parcelId: string;
  farmerProfileId: string;
  parcelName: string | null;
  coordinates: {
    latitude: number;
    longitude: number;
    locationAccuracy: string;
  };
  locationContext: {
    district: string | null;
    state: string | null;
    irrigationType: string | null;
    reportedSoilType: string | null;
  };
  featureRecords: ParcelFeatureEntry[];
  soilSummary: DetailedSoilGridsProfile | null;
  weatherCurrentSummary: {
    available: boolean;
    source: string;
    observedAt: string | null;
    localDateIst: string | null;
    temperatureC: number | null;
    humidityPct: number | null;
    rainfallMm: number | null;
    windSpeedMs: number | null;
    windDirectionDeg: number | null;
    freshnessStatus: FeatureFreshnessStatus;
  };
  weatherForecastSummary: {
    available: boolean;
    source: string;
    fetchedAt: string | null;
    slotsCount: number;
    forecastMinTempC: number | null;
    forecastMaxTempC: number | null;
    forecastTotalRainfallMm: number | null;
    freshnessStatus: FeatureFreshnessStatus;
    climatologyDisclaimer: string;
  };
  historicalClimateSummary: ClimateNormalsEvidence | null;
  istDailySummary: IstDailyWeatherBucket[];
  missingFeatures: string[];
  cachePolicy: {
    soilEstimateTtlDays: number;
    weatherCurrentTtlMinutes: number;
    weatherForecastTtlHours: number;
  };
  persistedRecordId: string | null;
  aggregatedAt: string;
  aggregatedAtIst: string;
}
