import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleInit,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BaseHttpClient } from '../integrations/common/base-http.client';
import { CacheService } from '../integrations/common/cache.service';
import { INTEGRATION_CONSTANTS } from '../integrations/common/integration.constants';
import { IntegrationRegistry } from '../integrations/common/integration.registry';
import { IIntegrationProvider } from '../integrations/common/provider.interface';
import { ProviderHealthResult } from '../integrations/common/integration.types';
import { ProviderHttpError } from '../integrations/common/provider-http.error';
import { validateParcelCoordinates } from '../common/utils/coordinate-validator.util';
import {
  DetailedSoilGridsProfile,
  SoilGridsLayer,
  SoilGridsProfile,
  SoilGridsResponse,
} from './soilgrids.types';

const DEFAULT_SOILGRIDS_BASE_URL = 'https://rest.isric.org/soilgrids/v2.0';
const SOILGRIDS_DEPTH = '0-5cm';
const SOILGRIDS_SUBSOIL_DEPTH = '15-30cm';
const SOILGRIDS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_MIN_INTERVAL_MS = 12_000; // ISRIC fair use: max 5 req/min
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
export class SoilGridsClient implements OnModuleInit, IIntegrationProvider {
  readonly providerName = INTEGRATION_CONSTANTS.PROVIDERS.SOILGRIDS;
  private readonly logger = new Logger(SoilGridsClient.name);
  private readonly baseUrl: string;
  private readonly minIntervalMs: number;
  private lastRequestAtMs = 0;
  private rateLimitCooldownUntilMs = 0;

  constructor(
    private readonly httpClient: BaseHttpClient,
    private readonly cache: CacheService,
    @Optional() private readonly configService?: ConfigService,
    @Optional() private readonly registry?: IntegrationRegistry,
  ) {
    const rawBase =
      this.configService?.get<string>('SOILGRIDS_BASE_URL') ??
      process.env.SOILGRIDS_BASE_URL ??
      DEFAULT_SOILGRIDS_BASE_URL;
    this.baseUrl = this.validateBaseUrl(rawBase.replace(/\/+$/, ''));

    const rawInterval = Number(
      this.configService?.get<string>('SOILGRIDS_MIN_INTERVAL_MS') ??
        process.env.SOILGRIDS_MIN_INTERVAL_MS ??
        DEFAULT_MIN_INTERVAL_MS,
    );
    this.minIntervalMs =
      Number.isFinite(rawInterval) && rawInterval >= 0
        ? rawInterval
        : DEFAULT_MIN_INTERVAL_MS;
  }

  onModuleInit(): void {
    this.registry?.register(this.providerName, this);
  }

  async fetch<T = unknown>(params: Record<string, unknown>): Promise<T> {
    const lat = Number(params.latitude ?? params.lat);
    const lon = Number(params.longitude ?? params.lon);
    return (await this.getDetailedProfile(lat, lon)) as unknown as T;
  }

  async authenticate(): Promise<void> {
    // Public REST API — no credentials required.
  }

  async health(): Promise<ProviderHealthResult> {
    const start = Date.now();
    try {
      this.enforceThrottleOrCooldown();
      const url = new URL(`${this.baseUrl}/properties/query`);
      url.searchParams.set('lat', '12.9716');
      url.searchParams.set('lon', '77.5946');
      url.searchParams.set('depth', SOILGRIDS_DEPTH);
      url.searchParams.set('value', 'mean');
      url.searchParams.set('property', 'phh2o');
      const response = await this.performGet(url.toString(), 'health_check');
      const hasLayers = Array.isArray(response?.data?.properties?.layers);
      return {
        provider: this.providerName,
        healthy: hasLayers,
        checkedAt: new Date(),
        latencyMs: Date.now() - start,
        message: hasLayers ? 'ISRIC SoilGrids v2.0 responding cleanly' : 'Missing soil property layers',
      };
    } catch (error: any) {
      return {
        provider: this.providerName,
        healthy: false,
        checkedAt: new Date(),
        latencyMs: Date.now() - start,
        message: error?.message || 'SoilGrids health probe failed',
      };
    }
  }

  async getProfile(latitude: number, longitude: number): Promise<SoilGridsProfile> {
    this.validateCoordinates(latitude, longitude);

    const cacheKey = `soilgrids:v2:${latitude.toFixed(4)}:${longitude.toFixed(4)}`;
    const cached = this.cache.get<SoilGridsProfile>(cacheKey);
    if (cached) return cached;

    this.enforceThrottleOrCooldown();

    const url = new URL(`${this.baseUrl}/properties/query`);
    url.searchParams.set('lat', String(latitude));
    url.searchParams.set('lon', String(longitude));
    url.searchParams.set('depth', SOILGRIDS_DEPTH);
    url.searchParams.set('value', 'mean');
    for (const property of SOILGRIDS_PROPERTIES) {
      url.searchParams.append('property', property);
    }

    const response = await this.performGet(url.toString(), 'get_profile');
    const profile = this.mapProfile(response.data);
    this.cache.set(cacheKey, profile, { ttlMs: SOILGRIDS_CACHE_TTL_MS });
    return profile;
  }

  async getDetailedProfile(latitude: number, longitude: number): Promise<DetailedSoilGridsProfile> {
    this.validateCoordinates(latitude, longitude);

    const cacheKey = `soilgrids:v2:detailed:${latitude.toFixed(4)}:${longitude.toFixed(4)}`;
    const cached = this.cache.get<DetailedSoilGridsProfile>(cacheKey);
    if (cached) return cached;

    this.enforceThrottleOrCooldown();

    const url = new URL(`${this.baseUrl}/properties/query`);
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

    const response = await this.performGet(url.toString(), 'get_detailed_profile');
    const layers = response?.data?.properties?.layers;
    if (!Array.isArray(layers)) {
      throw new ProviderHttpError({
        provider: INTEGRATION_CONSTANTS.PROVIDERS.SOILGRIDS,
        operation: 'get_detailed_profile',
        failureCategory: 'invalid_response',
        retryable: false,
        message: 'SoilGrids returned an invalid detailed soil profile.',
      });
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
      rootZoneCovered: hasSubsoilDepth,
      uncertainty: {
        pHIqrWidth: this.readQuantileSpread(layers, 'phh2o', SOILGRIDS_DEPTH, 'pH'),
        sandIqrWidth: this.readQuantileSpread(layers, 'sand', SOILGRIDS_DEPTH, 'percent'),
        clayIqrWidth: this.readQuantileSpread(layers, 'clay', SOILGRIDS_DEPTH, 'percent'),
      },
      spatialResolutionMeters: 250,
      source: 'ISRIC SoilGrids v2.0',
      measurementType: 'modeled_spatial_estimate',
      providerNote: hasSubsoilDepth
        ? 'ISRIC SoilGrids v2.0 returns 250 m spatial model predictions (0-5cm topsoil & 15-30cm subsoil), not laboratory soil measurements.'
        : 'ISRIC SoilGrids v2.0 returned 0-5cm topsoil model estimates only; root-zone subsoil is unavailable.',
      retrievedAt: new Date().toISOString(),
      cacheStatus: 'live_provider',
    };
    this.cache.set(cacheKey, detailed, { ttlMs: SOILGRIDS_CACHE_TTL_MS });
    return detailed;
  }

  private async performGet(url: string, operation: string) {
    this.lastRequestAtMs = Date.now();
    try {
      return await this.httpClient.get<SoilGridsResponse>(
        url,
        {
          provider: INTEGRATION_CONSTANTS.PROVIDERS.SOILGRIDS,
          operation,
          timeoutMs: 15_000,
        },
        { maxRetries: 0 },
      );
    } catch (error: unknown) {
      if (error instanceof ProviderHttpError && error.statusCode === 429) {
        const cooldownMs = error.retryAfterMs && error.retryAfterMs > 0
          ? error.retryAfterMs
          : 60_000;
        this.rateLimitCooldownUntilMs = Date.now() + cooldownMs;
        this.logger.warn(
          `SoilGrids rate-limited (${operation}); pausing requests for ${cooldownMs}ms.`,
        );
      }
      if (
        error instanceof ProviderHttpError &&
        error.providerMessage &&
        /paused|maintenance|unavailable|beta/i.test(error.providerMessage)
      ) {
        throw new ProviderHttpError({
          provider: INTEGRATION_CONSTANTS.PROVIDERS.SOILGRIDS,
          operation,
          failureCategory: error.failureCategory,
          statusCode: error.statusCode,
          durationMs: error.durationMs,
          retryable: false,
          providerMessage: error.providerMessage,
          message: `ISRIC SoilGrids service is currently unavailable or paused: ${error.providerMessage}`,
        });
      }
      throw error;
    }
  }

  private validateCoordinates(latitude: number, longitude: number): void {
    validateParcelCoordinates(latitude, longitude, 'SoilGrids lookup');
  }

  private enforceThrottleOrCooldown(): void {
    const now = Date.now();
    if (now < this.rateLimitCooldownUntilMs) {
      const waitSec = Math.ceil((this.rateLimitCooldownUntilMs - now) / 1000);
      throw new ProviderHttpError({
        provider: INTEGRATION_CONSTANTS.PROVIDERS.SOILGRIDS,
        operation: 'rate_limit_guard',
        failureCategory: 'rate_limited',
        statusCode: 429,
        retryable: false,
        retryAfterMs: this.rateLimitCooldownUntilMs - now,
        message: `SoilGrids is in rate-limit cooldown (${waitSec}s remaining).`,
      });
    }
    if (
      this.minIntervalMs > 0 &&
      this.lastRequestAtMs > 0 &&
      now - this.lastRequestAtMs < this.minIntervalMs
    ) {
      const waitMs = this.minIntervalMs - (now - this.lastRequestAtMs);
      throw new ProviderHttpError({
        provider: INTEGRATION_CONSTANTS.PROVIDERS.SOILGRIDS,
        operation: 'throttle_guard',
        failureCategory: 'rate_limited',
        statusCode: 429,
        retryable: false,
        retryAfterMs: waitMs,
        message: `SoilGrids request throttled to respect ISRIC fair-use limits; retry in ${Math.ceil(waitMs / 1000)}s.`,
      });
    }
  }

  private validateBaseUrl(url: string): string {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new Error('Invalid protocol');
      }
      return url;
    } catch {
      throw new ServiceUnavailableException(`SOILGRIDS_BASE_URL is invalid: "${url}".`);
    }
  }

  private mapProfile(response: SoilGridsResponse): SoilGridsProfile {
    const layers = response?.properties?.layers;
    if (!Array.isArray(layers)) {
      throw new ProviderHttpError({
        provider: INTEGRATION_CONSTANTS.PROVIDERS.SOILGRIDS,
        operation: 'get_profile',
        failureCategory: 'invalid_response',
        retryable: false,
        message: 'SoilGrids returned an invalid soil profile.',
      });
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
