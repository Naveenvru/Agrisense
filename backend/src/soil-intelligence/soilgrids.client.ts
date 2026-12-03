import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { BaseHttpClient } from '../integrations/common/base-http.client';
import { CacheService } from '../integrations/common/cache.service';
import {
  DetailedSoilGridsProfile,
  SoilGridsLayer,
  SoilGridsProfile,
  SoilGridsResponse,
} from './soilgrids.types';

const SOILGRIDS_BASE_URL = 'https://rest.isric.org/soilgrids/v2.0';
const SOILGRIDS_DEPTH = '0-5cm';
const SOILGRIDS_SUBSOIL_DEPTH = '15-30cm';
const SOILGRIDS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const SOILGRIDS_PROPERTIES = [
  'phh2o',
  'sand',
  'clay',
  'silt',
  'soc',
  'nitrogen',
  'bdod',
] as const;

@Injectable()
export class SoilGridsClient {
  constructor(
    private readonly httpClient: BaseHttpClient,
    private readonly cache: CacheService,
  ) {}

  async getProfile(latitude: number, longitude: number): Promise<SoilGridsProfile> {
    const cacheKey = `soilgrids:v2:${latitude.toFixed(4)}:${longitude.toFixed(4)}`;
    const cached = this.cache.get<SoilGridsProfile>(cacheKey);
    if (cached) return cached;

    const url = new URL(`${SOILGRIDS_BASE_URL}/properties/query`);
    url.searchParams.set('lat', String(latitude));
    url.searchParams.set('lon', String(longitude));
    url.searchParams.set('depth', SOILGRIDS_DEPTH);
    url.searchParams.set('value', 'mean');
    for (const property of SOILGRIDS_PROPERTIES) {
      url.searchParams.append('property', property);
    }

    const response = await this.httpClient.get<SoilGridsResponse>(url.toString(), {
      timeoutMs: 15_000,
    });
    const profile = this.mapProfile(response.data);
    this.cache.set(cacheKey, profile, { ttlMs: SOILGRIDS_CACHE_TTL_MS });
    return profile;
  }

  async getDetailedProfile(latitude: number, longitude: number): Promise<DetailedSoilGridsProfile> {
    const cacheKey = `soilgrids:v2:detailed:${latitude.toFixed(4)}:${longitude.toFixed(4)}`;
    const cached = this.cache.get<DetailedSoilGridsProfile>(cacheKey);
    if (cached) return cached;

    const url = new URL(`${SOILGRIDS_BASE_URL}/properties/query`);
    url.searchParams.set('lat', String(latitude));
    url.searchParams.set('lon', String(longitude));
    url.searchParams.append('depth', SOILGRIDS_DEPTH);
    url.searchParams.append('depth', SOILGRIDS_SUBSOIL_DEPTH);
    url.searchParams.append('value', 'mean');
    url.searchParams.append('value', 'Q0.05');
    url.searchParams.append('value', 'Q0.95');
    for (const property of SOILGRIDS_PROPERTIES) {
      url.searchParams.append('property', property);
    }

    const response = await this.httpClient.get<SoilGridsResponse>(url.toString(), {
      timeoutMs: 15_000,
    });
    const layers = response?.data?.properties?.layers;
    if (!Array.isArray(layers)) {
      throw new ServiceUnavailableException('SoilGrids returned an invalid detailed soil profile.');
    }

    const topsoil = this.mapDepthProfile(layers, SOILGRIDS_DEPTH);
    const subsoilCandidate = this.mapDepthProfile(layers, SOILGRIDS_SUBSOIL_DEPTH);
    const hasSubsoilDepth = Object.values(subsoilCandidate).some((value) => value !== null);
    const depthsReturned = [
      ...(Object.values(topsoil).some((value) => value !== null) ? [SOILGRIDS_DEPTH] : []),
      ...(hasSubsoilDepth ? [SOILGRIDS_SUBSOIL_DEPTH] : []),
    ];

    const detailed: DetailedSoilGridsProfile = {
      topsoil,
      subsoil: hasSubsoilDepth ? subsoilCandidate : null,
      depthsReturned,
      hasSubsoilDepth,
      uncertainty: {
        pHIqrWidth: this.readQuantileSpread(layers, 'phh2o', SOILGRIDS_DEPTH, 'pH'),
        sandIqrWidth: this.readQuantileSpread(layers, 'sand', SOILGRIDS_DEPTH, 'percent'),
        clayIqrWidth: this.readQuantileSpread(layers, 'clay', SOILGRIDS_DEPTH, 'percent'),
      },
      spatialResolutionMeters: 250,
      source: 'ISRIC SoilGrids v2.0',
      retrievedAt: new Date().toISOString(),
    };
    this.cache.set(cacheKey, detailed, { ttlMs: SOILGRIDS_CACHE_TTL_MS });
    return detailed;
  }

  private mapProfile(response: SoilGridsResponse): SoilGridsProfile {
    const layers = response?.properties?.layers;
    if (!Array.isArray(layers)) {
      throw new ServiceUnavailableException('SoilGrids returned an invalid soil profile.');
    }
    return this.mapDepthProfile(layers, SOILGRIDS_DEPTH);
  }

  private mapDepthProfile(layers: SoilGridsLayer[], depthLabel: string): SoilGridsProfile {
    return {
      pH: this.readValue(layers, 'phh2o', 'pH', depthLabel, 'mean'),
      sandPercent: this.readValue(layers, 'sand', 'percent', depthLabel, 'mean'),
      clayPercent: this.readValue(layers, 'clay', 'percent', depthLabel, 'mean'),
      siltPercent: this.readValue(layers, 'silt', 'percent', depthLabel, 'mean'),
      organicCarbonGPerKg: this.readValue(layers, 'soc', 'g/kg', depthLabel, 'mean'),
      nitrogenGPerKg: this.readValue(layers, 'nitrogen', 'g/kg', depthLabel, 'mean'),
      bulkDensityGPerCm3: this.readValue(layers, 'bdod', 'density', depthLabel, 'mean'),
    };
  }

  private readQuantileSpread(
    layers: SoilGridsLayer[],
    property: string,
    depthLabel: string,
    target: 'pH' | 'percent',
  ): number | null {
    const q05 = this.readValue(layers, property, target, depthLabel, 'Q0.05');
    const q95 = this.readValue(layers, property, target, depthLabel, 'Q0.95');
    if (q05 === null || q95 === null) return null;
    return Number(Math.max(0, q95 - q05).toFixed(2));
  }

  private readValue(
    layers: NonNullable<SoilGridsResponse['properties']>['layers'],
    property: string,
    target: 'pH' | 'percent' | 'g/kg' | 'density',
    depthLabel = SOILGRIDS_DEPTH,
    valueKey = 'mean',
  ): number | null {
    const layer = layers?.find((item) => item.name === property);
    const depth = layer?.depths?.find((item) => item.label === depthLabel);
    const raw = depth?.values?.[valueKey];
    if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;

    const factor = Number(layer?.unit_measure?.d_factor ?? 1);
    if (!Number.isFinite(factor) || factor <= 0) return null;
    const value = raw / factor;
    const units = String(
      layer?.unit_measure?.target_units
      || layer?.unit_measure?.mapped_units
      || '',
    ).toLowerCase().replace(/\s+/g, '').replace(/³/g, '3');

    if (target === 'pH') return Number.isFinite(value) ? value : null;
    if (target === 'density') {
      if (units.includes('kg/dm3')) return value;
      if (units.includes('cg/cm3')) return value / 100;
      if (units.includes('g/cm3')) return value;
      if (units.includes('kg/m3')) return value / 1000;
      return null;
    }
    const isGramsPerKilogram = units.includes('g/kg')
      || units.includes('gkg-1')
      || units.includes('gkg^-1');
    if (target === 'percent') {
      if (isGramsPerKilogram) return value / 10;
      if (units.includes('%') || units.includes('percent')) return value;
      return null;
    }
    if (isGramsPerKilogram) return value;
    if (units.includes('%') || units.includes('percent')) return value * 10;
    return null;
  }
}
