import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { BaseHttpClient } from '../integrations/common/base-http.client';
import { CacheService } from '../integrations/common/cache.service';
import { SoilGridsProfile, SoilGridsResponse } from './soilgrids.types';

const SOILGRIDS_BASE_URL = 'https://rest.isric.org/soilgrids/v2.0';
const SOILGRIDS_DEPTH = '0-5cm';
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

  private mapProfile(response: SoilGridsResponse): SoilGridsProfile {
    const layers = response?.properties?.layers;
    if (!Array.isArray(layers)) {
      throw new ServiceUnavailableException('SoilGrids returned an invalid soil profile.');
    }

    return {
      pH: this.readValue(layers, 'phh2o', 'pH'),
      sandPercent: this.readValue(layers, 'sand', 'percent'),
      clayPercent: this.readValue(layers, 'clay', 'percent'),
      siltPercent: this.readValue(layers, 'silt', 'percent'),
      organicCarbonGPerKg: this.readValue(layers, 'soc', 'g/kg'),
      nitrogenGPerKg: this.readValue(layers, 'nitrogen', 'g/kg'),
      bulkDensityGPerCm3: this.readValue(layers, 'bdod', 'density'),
    };
  }

  private readValue(
    layers: NonNullable<SoilGridsResponse['properties']>['layers'],
    property: string,
    target: 'pH' | 'percent' | 'g/kg' | 'density',
  ): number | null {
    const layer = layers?.find((item) => item.name === property);
    const depth = layer?.depths?.find((item) => item.label === SOILGRIDS_DEPTH);
    const raw = depth?.values?.mean;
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
