import { CacheService } from '../../integrations/common/cache.service';
import { BaseHttpClient } from '../../integrations/common/base-http.client';
import { ProviderHttpError } from '../../integrations/common/provider-http.error';
import { MarketNormalizationService } from '../../market/normalization/market-normalization.service';
import { DataGovAgmarknetDataSource } from './data-gov-agmarknet.data-source';

describe('DataGovAgmarknetDataSource & MarketNormalizationService', () => {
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
      provenanceTier: 'official',
      isVerified: true,
      unit: 'Unknown',
    });
    expect(records[0].date.toISOString()).toBe('2026-10-30T00:00:00.000Z');
    expect(records[0].arrivalQty).toBeUndefined();
    expect(records[0].providerFetchedAt).toBeInstanceOf(Date);
    expect(normalized.prices).toHaveLength(1);
    expect(normalized.prices[0].sourceUrl).toContain('api.data.gov.in');
    expect(normalized.prices[0].provenanceTier).toBe('official');
    expect(normalized.prices[0].isVerified).toBe(true);
    expect(normalized.arrivals).toHaveLength(0);
  });

  it('rejects malformed dates, non-numeric prices, and negative prices without fabricating 0', async () => {
    const http = {
      get: jest.fn().mockResolvedValue({
        data: {
          records: [
            { state: 'Karnataka', district: 'Hassan', market: 'Hassan', commodity: 'Onion', arrival_date: '31/02/2026', min_price: '10', max_price: '20', modal_price: '15' },
            { state: 'Karnataka', district: 'Hassan', market: 'Hassan', commodity: 'Onion', arrival_date: '30/10/2026', min_price: 'NA', max_price: '20', modal_price: '15' },
            { state: 'Karnataka', district: 'Hassan', market: 'Hassan', commodity: 'Onion', arrival_date: '30/10/2026', min_price: '-100', max_price: '20', modal_price: '15' },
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

  it('paginates across offset slices and deduplicates repeated observations', async () => {
    const page1 = Array.from({ length: 1000 }, (_, i) => ({
      state: 'Karnataka',
      district: 'Bengaluru',
      market: `Market-${i}`,
      commodity: 'Tomato',
      arrival_date: '30/10/2026',
      min_price: 1000,
      max_price: 1500,
      modal_price: 1200,
    }));
    const page2 = [
      page1[0], // duplicate across page boundary
      {
        state: 'Karnataka',
        district: 'Mysuru',
        market: 'Mysuru APMC',
        commodity: 'Tomato',
        arrival_date: '30/10/2026',
        min_price: 1100,
        max_price: 1400,
        modal_price: 1250,
      },
    ];
    const http = {
      get: jest
        .fn()
        .mockResolvedValueOnce({ data: { records: page1, total: 1002 } })
        .mockResolvedValueOnce({ data: { records: page2, total: 1002 } }),
    } as unknown as BaseHttpClient;

    const source = new DataGovAgmarknetDataSource(
      http,
      new CacheService(),
      { get: (name: string) => name === 'DATA_GOV_IN_API_KEY' ? 'test-key' : undefined } as any,
    );

    const results = await source.fetchPrices({ limit: 1200 });
    expect(http.get).toHaveBeenCalledTimes(2);
    expect(results).toHaveLength(1001);
  });

  it('uses the provider count field to determine when pagination is complete', async () => {
    const page = Array.from({ length: 2 }, (_, index) => ({
      state: 'Karnataka',
      district: 'Bengaluru',
      market: `Market-${index}`,
      commodity: 'Tomato',
      arrival_date: '30/10/2026',
      min_price: 1000,
      max_price: 1500,
      modal_price: 1200,
    }));
    const http = {
      get: jest
        .fn()
        .mockResolvedValueOnce({ data: { records: page, count: 4 } })
        .mockResolvedValueOnce({ data: { records: page.map((row, i) => ({ ...row, market: `Market-${i + 2}` })), count: 4 } }),
    } as unknown as BaseHttpClient;
    const source = new DataGovAgmarknetDataSource(
      http,
      new CacheService(),
      { get: (name: string) => name === 'DATA_GOV_IN_API_KEY' ? 'test-key' : undefined } as any,
    );

    const records = await source.fetchPrices({ limit: 4 });

    expect(http.get).toHaveBeenCalledTimes(2);
    expect(records).toHaveLength(4);
  });

  it('diagnoses HTTP 400 per filter parameter without leaking the API key', async () => {
    const http = {
      get: jest.fn(async (_url: string, opts: any) => {
        if (opts?.params?.['filters[arrival_date]']) {
          throw new ProviderHttpError({
            provider: 'data_gov_in_agmarknet',
            operation: 'fetch_prices',
            failureCategory: 'client_error',
            statusCode: 400,
            retryable: false,
            providerMessage: 'Invalid filter date',
            message: 'HTTP 400',
          });
        }
        return { status: 200, data: { records: [{ state: 'Karnataka' }] } };
      }),
    } as unknown as BaseHttpClient;

    const source = new DataGovAgmarknetDataSource(
      http,
      new CacheService(),
      { get: (name: string) => name === 'DATA_GOV_IN_API_KEY' ? 'secret-gov-key' : undefined } as any,
    );

    const report = await source.diagnoseRequest({
      state: 'Karnataka',
      date: new Date('2026-10-30T00:00:00Z'),
    });

    expect(report.baselineOk).toBe(true);
    expect(report.failingFilters).toEqual(['filters[arrival_date]']);
    expect(JSON.stringify(report)).not.toContain('secret-gov-key');
  });

  it('preserves Paddy vs Rice distinction, unknown units, and rejects negative prices in normalization', () => {
    const normalizer = new MarketNormalizationService();
    expect(normalizer.normalizeCommodity('paddy')).toBe('Paddy');
    expect(normalizer.normalizeCommodity('rice')).toBe('Rice');
    expect(normalizer.normalizeUnit('Crate')).toBe('Crate');
    expect(() => normalizer.normalizePrice(-50)).toThrow(RangeError);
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
