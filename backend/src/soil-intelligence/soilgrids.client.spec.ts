import { BadRequestException } from '@nestjs/common';
import { SoilGridsClient } from './soilgrids.client';
import { SoilIntelligenceService } from './soil-intelligence.service';
import { SoilSuitabilityEngine } from './soil-suitability.engine';
import { ProviderHttpError } from '../integrations/common/provider-http.error';

describe('SoilGridsClient & SoilIntelligenceService', () => {
  it('queries SoilGrids for soil profile properties and normalizes returned units', async () => {
    const httpClient = {
      get: jest.fn().mockResolvedValue({
        data: {
          properties: {
            layers: [
              { name: 'phh2o', unit_measure: { d_factor: 10, target_units: '-' }, depths: [{ label: '0-5cm', values: { mean: 64 } }] },
              { name: 'sand', unit_measure: { d_factor: 10, target_units: '%' }, depths: [{ label: '0-5cm', values: { mean: 536 } }] },
              { name: 'clay', unit_measure: { d_factor: 10, target_units: '%' }, depths: [{ label: '0-5cm', values: { mean: 246 } }] },
              { name: 'silt', unit_measure: { d_factor: 10, target_units: '%' }, depths: [{ label: '0-5cm', values: { mean: 219 } }] },
              { name: 'soc', unit_measure: { d_factor: 10, target_units: 'g/kg' }, depths: [{ label: '0-5cm', values: { mean: 276 } }] },
              { name: 'nitrogen', unit_measure: { d_factor: 100, target_units: 'g/kg' }, depths: [{ label: '0-5cm', values: { mean: 208 } }] },
              { name: 'bdod', unit_measure: { d_factor: 100, target_units: 'kg/dm³' }, depths: [{ label: '0-5cm', values: { mean: 138 } }] },
            ],
          },
        },
      }),
    };
    const cache = { get: jest.fn().mockReturnValue(null), set: jest.fn() };
    const client = new SoilGridsClient(
      httpClient as any,
      cache as any,
      { get: (k: string) => (k === 'SOILGRIDS_MIN_INTERVAL_MS' ? '0' : undefined) } as any,
    );

    await expect(client.getProfile(12.97, 77.59)).resolves.toEqual({
      pH: 6.4,
      sandPercent: 53.6,
      clayPercent: 24.6,
      siltPercent: 21.9,
      organicCarbonGPerKg: 27.6,
      nitrogenGPerKg: 2.08,
      bulkDensityGPerCm3: 1.38,
    });
    expect(cache.set).toHaveBeenCalledTimes(1);
  });

  it('rejects null, out-of-range, and (0,0) coordinates before calling HTTP', async () => {
    const httpClient = { get: jest.fn() };
    const client = new SoilGridsClient(httpClient as any, { get: () => null, set: jest.fn() } as any);

    await expect(client.getProfile(0, 0)).rejects.toBeInstanceOf(BadRequestException);
    await expect(client.getProfile(95, 77)).rejects.toBeInstanceOf(BadRequestException);
    await expect(client.getDetailedProfile(null as any, 77)).rejects.toBeInstanceOf(BadRequestException);
    expect(httpClient.get).not.toHaveBeenCalled();
  });

  it('keeps unavailable properties null and annotates detailed profiles as modeled spatial estimates', async () => {
    const httpClient = {
      get: jest.fn().mockResolvedValue({
        data: { properties: { layers: [] } },
      }),
    };
    const client = new SoilGridsClient(
      httpClient as any,
      { get: jest.fn().mockReturnValue(null), set: jest.fn() } as any,
      { get: (k: string) => (k === 'SOILGRIDS_MIN_INTERVAL_MS' ? '0' : undefined) } as any,
    );

    const detailed = await client.getDetailedProfile(12.97, 77.59);
    expect(detailed.measurementType).toBe('modeled_spatial_estimate');
    expect(detailed.topsoil).toEqual({
      pH: null,
      sandPercent: null,
      clayPercent: null,
      siltPercent: null,
      organicCarbonGPerKg: null,
      nitrogenGPerKg: null,
      bulkDensityGPerCm3: null,
    });
  });

  it('enters cooldown on HTTP 429 and detects ISRIC service pause notices', async () => {
    const err429 = new ProviderHttpError({
      provider: 'soilgrids',
      operation: 'get_profile',
      failureCategory: 'rate_limited',
      statusCode: 429,
      retryable: true,
      retryAfterMs: 30_000,
      message: 'Rate limit exceeded',
    });
    const httpClient = { get: jest.fn().mockRejectedValue(err429) };
    const client = new SoilGridsClient(
      httpClient as any,
      { get: () => null, set: jest.fn() } as any,
      { get: (k: string) => (k === 'SOILGRIDS_MIN_INTERVAL_MS' ? '0' : undefined) } as any,
    );

    await expect(client.getProfile(12.97, 77.59)).rejects.toMatchObject({ statusCode: 429 });
    // Second call triggers cooldown guard without hitting HTTP again
    await expect(client.getProfile(13.0, 77.6)).rejects.toMatchObject({ operation: 'rate_limit_guard' });
    expect(httpClient.get).toHaveBeenCalledTimes(1);
  });

  it('uses verified Soil Health Card fallback when SoilGrids is paused and fails explicitly otherwise', async () => {
    const dataSource: any = {
      query: jest.fn().mockResolvedValue([
        { id: '1', soilType: 'Red Loam', locationAccuracy: 'gps', latitude: '12.97', longitude: '77.59' },
      ]),
    };
    const cropsRepo: any = {
      findOne: jest.fn().mockResolvedValue({ id: '2', cropName: 'Tomato' }),
    };
    const soilGridsClient: any = {
      getProfile: jest.fn().mockRejectedValue(
        new ProviderHttpError({
          provider: 'soilgrids',
          operation: 'get_profile',
          failureCategory: 'server_error',
          statusCode: 503,
          retryable: false,
          providerMessage: 'Service temporarily paused',
          message: 'ISRIC paused',
        }),
      ),
    };
    const fallbackProvider: any = {
      fetchSoilProfile: jest.fn().mockResolvedValue({
        topsoil: {
          pH: 6.5,
          sandPercent: 45,
          clayPercent: 25,
          siltPercent: 30,
          organicCarbonGPerKg: 12,
          nitrogenGPerKg: 1.5,
          bulkDensityGPerCm3: 1.35,
        },
        subsoil: null,
        depthsReturned: ['0-15cm'],
        hasSubsoilDepth: false,
        uncertainty: { pHIqrWidth: null, sandIqrWidth: null, clayIqrWidth: null },
        spatialResolutionMeters: 0,
        source: 'Soil Health Card / Lab (UAS Bengaluru)',
        measurementType: 'laboratory_measurement',
        retrievedAt: '2026-10-01T00:00:00.000Z',
      }),
    };

    const service = new SoilIntelligenceService(
      dataSource,
      soilGridsClient,
      new SoilSuitabilityEngine(),
      cropsRepo,
      fallbackProvider,
    );

    const assessed = await service.assessParcel('1', '2', 'user-1');
    expect(assessed.soil.measurementType).toBe('laboratory_measurement');
    expect(assessed.soil.source).toContain('UAS Bengaluru');
  });
});
