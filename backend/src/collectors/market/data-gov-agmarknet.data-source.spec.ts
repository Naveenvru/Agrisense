import { CacheService } from '../../integrations/common/cache.service';
import { BaseHttpClient } from '../../integrations/common/base-http.client';
import { MarketNormalizationService } from '../../market/normalization/market-normalization.service';
import { DataGovAgmarknetDataSource } from './data-gov-agmarknet.data-source';

describe('DataGovAgmarknetDataSource', () => {
  it('maps official records and preserves observation and retrieval provenance', async () => {
    const http = {
      get: jest.fn().mockResolvedValue({
        data: {
          records: [{
            state: 'Karnataka',
            district: 'Hassan',
            market: 'Hassan',
            commodity: 'Onion',
            variety: 'Local',
            grade: 'FAQ',
            arrival_date: '30/10/2026',
            min_price: '1,200',
            max_price: '1800',
            modal_price: '1500',
          }],
        },
      }),
    } as unknown as BaseHttpClient;
    const source = new DataGovAgmarknetDataSource(
      http,
      new CacheService(),
      { get: (name: string) => name === 'DATA_GOV_IN_API_KEY' ? 'test-key' : undefined } as any,
    );

    const records = await source.fetchPrices({ state: 'Karnataka', commodity: 'Onion', limit: 5 });
    const normalized = new MarketNormalizationService().normalizeBatch(records);

    expect(http.get).toHaveBeenCalledWith(
      'https://api.data.gov.in/resource/9ef84268-d588-465a-a308-a864a43d0070',
      expect.objectContaining({
        params: expect.objectContaining({
          'filters[state]': 'Karnataka',
          'filters[commodity]': 'Onion',
          format: 'json',
          limit: 5,
          offset: 0,
          'api-key': 'test-key',
        }),
      }),
    );
    expect(records[0]).toMatchObject({
      state: 'Karnataka',
      district: 'Hassan',
      market: 'Hassan',
      commodity: 'Onion',
      minPrice: 1200,
      maxPrice: 1800,
      modalPrice: 1500,
      source: 'data_gov_in_agmarknet',
      sourceUrl: 'https://api.data.gov.in/resource/9ef84268-d588-465a-a308-a864a43d0070',
    });
    expect(records[0].date.toISOString()).toBe('2026-10-30T00:00:00.000Z');
    expect(records[0].arrivalQty).toBeUndefined();
    expect(records[0].providerFetchedAt).toBeInstanceOf(Date);
    expect(normalized.prices).toHaveLength(1);
    expect(normalized.prices[0].sourceUrl).toContain('api.data.gov.in');
    expect(normalized.arrivals).toHaveLength(0);
  });

  it('does not fabricate prices from incomplete or malformed records', async () => {
    const http = {
      get: jest.fn().mockResolvedValue({
        data: {
          records: [
            { state: 'Karnataka', district: 'Hassan', market: 'Hassan', commodity: 'Onion', arrival_date: '31/02/2026', min_price: '10', max_price: '20', modal_price: '15' },
            { state: 'Karnataka', district: 'Hassan', market: 'Hassan', commodity: 'Onion', arrival_date: '30/10/2026', min_price: 'NA', max_price: '20', modal_price: '15' },
          ],
        },
      }),
    } as unknown as BaseHttpClient;
    const source = new DataGovAgmarknetDataSource(
      http,
      new CacheService(),
      { get: (name: string) => name === 'DATA_GOV_IN_API_KEY' ? 'test-key' : undefined } as any,
    );

    await expect(source.fetchPrices({})).resolves.toEqual([]);
  });

  it('fails explicitly when the official API credential is not configured', async () => {
    const source = new DataGovAgmarknetDataSource(
      {} as BaseHttpClient,
      new CacheService(),
      { get: () => undefined } as any,
    );

    await expect(source.fetchPrices({})).rejects.toThrow('DATA_GOV_IN_API_KEY is not configured.');
  });
});
