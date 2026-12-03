import { SoilGridsClient } from './soilgrids.client';

describe('SoilGridsClient', () => {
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
    const client = new SoilGridsClient(httpClient as any, cache as any);

    await expect(client.getProfile(12.97, 77.59)).resolves.toEqual({
      pH: 6.4,
      sandPercent: 53.6,
      clayPercent: 24.6,
      siltPercent: 21.9,
      organicCarbonGPerKg: 27.6,
      nitrogenGPerKg: 2.08,
      bulkDensityGPerCm3: 1.38,
    });
    const requestedUrl = new URL(httpClient.get.mock.calls[0][0]);
    expect(requestedUrl.searchParams.getAll('property')).toEqual([
      'phh2o',
      'sand',
      'clay',
      'silt',
      'soc',
      'nitrogen',
      'bdod',
    ]);
    expect(requestedUrl.searchParams.get('depth')).toBe('0-5cm');
    expect(cache.set).toHaveBeenCalledTimes(1);
  });

  it('keeps unavailable properties null instead of manufacturing soil values', async () => {
    const httpClient = {
      get: jest.fn().mockResolvedValue({
        data: { properties: { layers: [] } },
      }),
    };
    const cache = { get: jest.fn().mockReturnValue(null), set: jest.fn() };
    const client = new SoilGridsClient(httpClient as any, cache as any);

    await expect(client.getProfile(12.97, 77.59)).resolves.toEqual({
      pH: null,
      sandPercent: null,
      clayPercent: null,
      siltPercent: null,
      organicCarbonGPerKg: null,
      nitrogenGPerKg: null,
      bulkDensityGPerCm3: null,
    });
  });
});
