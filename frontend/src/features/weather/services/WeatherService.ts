import { apiClient } from '@/lib/axios';

export interface WeatherParcel {
  id: string;
  parcelName: string;
  latitude: number | null;
  longitude: number | null;
  locationAccuracy?: string | null;
  district?: string | null;
  state?: string | null;
}

export interface CurrentObservation {
  parcelId: string;
  district?: string;
  state?: string;
  country?: string;
  timestamp: string;
  timestampIst?: string;
  temperature: number;
  feelsLike: number;
  humidity: number;
  rainfall: number;
  windSpeed: number;
  pressure: number;
  weatherCondition: string;
  weatherDescription: string;
  source?: string;
  dataClassification?: 'current_observation';
  freshnessStatus?: 'fresh' | 'stale' | 'unknown';
  sourceUrl?: string;
}

export interface ForecastObservation {
  forecastDate: string;
  forecastDateIst?: string;
  temperature: number;
  tempMin?: number;
  tempMax?: number;
  feelsLike: number;
  humidity: number;
  rainProbability: number;
  rainfall: number;
  windSpeed: number;
  weatherCondition: string;
  weatherDescription: string;
  weatherIcon: string;
}

export interface ForecastResult {
  parcelId: string;
  source?: string;
  dataClassification: 'short_term_forecast';
  climatologyDisclaimer: string;
  freshnessStatus: 'fresh' | 'stale' | 'unknown';
  fetchedAt?: string;
  forecasts: ForecastObservation[];
}

export interface HistoricalObservation {
  timestamp: string;
  localDateIst?: string;
  temperature: number;
  humidity: number;
  rainfall: number;
  windSpeed: number;
  pressure: number;
  weatherCondition: string;
}

export interface HistoryResult {
  parcelId: string;
  startDate: string;
  endDate: string;
  historySourceType: string;
  dataClassification: 'historical_observations';
  historicalLimitation: string;
  timezone: string;
  history: HistoricalObservation[];
}

export interface RegionalObservation extends Omit<CurrentObservation, 'parcelId'> {
  regionId: string;
  geographicResolutionLevel: string;
  stale: boolean;
}

export interface SoilLayerProperties {
  pH: number | null;
  sandPercent: number | null;
  clayPercent: number | null;
  siltPercent: number | null;
  organicCarbonGPerKg: number | null;
  nitrogenGPerKg: number | null;
  bulkDensityGPerCm3: number | null;
}

export interface ParcelSoilProfileResponse {
  parcelId: string;
  locationAccuracy: string;
  reportedSoilType: string | null;
  soil: {
    topsoil: SoilLayerProperties;
    subsoil: SoilLayerProperties | null;
    depthsReturned: string[];
    hasSubsoilDepth: boolean;
    rootZoneCovered?: boolean;
    uncertainty: {
      pHIqrWidth: number | null;
      sandIqrWidth: number | null;
      clayIqrWidth: number | null;
    };
    spatialResolutionMeters: number;
    source: string;
    measurementType?: 'modeled_spatial_estimate' | 'laboratory_measurement' | 'unavailable';
    providerNote?: string;
    retrievedAt: string;
    cacheStatus?: 'fresh_persistent_cache' | 'fresh_memory_cache' | 'live_provider' | 'laboratory_override' | 'unavailable';
    labNutrients?: {
      nitrogenKgHa?: number | null;
      phosphorusKgHa?: number | null;
      potassiumKgHa?: number | null;
    };
    conflictingMeasurements?: Array<{
      property: string;
      selectedSource: string;
      selectedValue: number | string;
      selectedUnit: string;
      alternateSource: string;
      alternateValue: number | string;
      alternateUnit: string;
      resolutionPolicy: string;
    }>;
  };
}

export interface CreateSoilLabTestPayload {
  sampleDate: string;
  labName?: string;
  depthLabel?: string;
  pH?: number;
  organicCarbonPct?: number;
  nitrogenKgHa?: number;
  phosphorusKgHa?: number;
  potassiumKgHa?: number;
  soilTextureLabel?: string;
}

interface RawWeatherParcel {
  id: string | number;
  parcelName?: string | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
  locationAccuracy?: string | null;
  district?: string | null;
  state?: string | null;
}

export class WeatherService {
  static async getParcels(): Promise<WeatherParcel[]> {
    const { data } = await apiClient.get('/land-parcels');
    const raw: unknown = data?.data || [];
    return (Array.isArray(raw) ? (raw as RawWeatherParcel[]) : []).map((parcel) => ({
      id: String(parcel.id),
      parcelName: parcel.parcelName || `Parcel #${parcel.id}`,
      latitude: parcel.latitude != null ? Number(parcel.latitude) : null,
      longitude: parcel.longitude != null ? Number(parcel.longitude) : null,
      locationAccuracy: parcel.locationAccuracy ?? null,
      district: parcel.district ?? null,
      state: parcel.state ?? null,
    }));
  }

  static async getCurrentWeather(parcelId: string): Promise<CurrentObservation> {
    const { data } = await apiClient.get(`/weather/current/${encodeURIComponent(parcelId)}`);
    return data;
  }

  static async getForecast(parcelId: string): Promise<ForecastResult> {
    const { data } = await apiClient.get(`/weather/forecast/${encodeURIComponent(parcelId)}`);
    return {
      parcelId: String(data.parcelId || parcelId),
      source: data.source || undefined,
      dataClassification: 'short_term_forecast',
      climatologyDisclaimer: data.climatologyDisclaimer || 'Short-term 5-day weather forecast only; not a seasonal climatology baseline.',
      freshnessStatus: data.freshnessStatus || 'unknown',
      fetchedAt: data.fetchedAt,
      forecasts: Array.isArray(data.forecasts) ? data.forecasts : [],
    };
  }

  static async getHistory(parcelId: string): Promise<HistoryResult> {
    const { data } = await apiClient.get(`/weather/history/${encodeURIComponent(parcelId)}`);
    return {
      parcelId: String(data.parcelId || parcelId),
      startDate: data.startDate,
      endDate: data.endDate,
      historySourceType: data.historySourceType || 'application_collected_observations',
      dataClassification: 'historical_observations',
      historicalLimitation: data.historicalLimitation || 'History reflects stored application-collected weather observations.',
      timezone: data.timezone || 'Asia/Kolkata',
      history: Array.isArray(data.history) ? data.history : [],
    };
  }

  static async getRegionalCurrent(regionId: string): Promise<RegionalObservation> {
    const { data } = await apiClient.get('/weather/regional/current', { params: { regionId } });
    return data;
  }

  static async getParcelSoilProfile(parcelId: string): Promise<ParcelSoilProfileResponse> {
    const { data } = await apiClient.get(`/soil/parcels/${encodeURIComponent(parcelId)}/profile`);
    return data;
  }

  static async submitSoilLabTest(parcelId: string, payload: CreateSoilLabTestPayload) {
    const { data } = await apiClient.post(`/soil/parcels/${encodeURIComponent(parcelId)}/lab-tests`, payload);
    return data;
  }
}
