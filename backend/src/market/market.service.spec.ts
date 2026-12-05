import { MarketNormalizationService } from './normalization/market-normalization.service';
import { MarketQualityService } from './quality/market-quality.service';
import { MarketService } from './market.service';

describe('MarketService regional acquisition', () => {
  it('returns only persisted records and does not replace an empty response with local fallback data', async () => {
    const stored: any[] = [];
    const repository: any = {
      findPrices: jest.fn(async () => stored),
      savePriceBatch: jest.fn(async (records) => stored.push(...records)),
      saveRawBatch: jest.fn(),
    };
    const collector: any = {
      collect: jest.fn(async () => ({
        status: 'success',
        provider: 'data_gov_in_agmarknet',
        rawData: [{
          sourceUrl: 'https://api.data.gov.in/resource/test',
          collectedAt: new Date(),
          batchId: 'test-batch',
          commodity: 'Tomato',
          market: 'Market X',
          state: 'State X',
          district: 'District X',
          date: new Date(),
          minPrice: 90,
          maxPrice: 110,
          modalPrice: 100,
          unit: 'Quintal',
          source: 'data_gov_in_agmarknet',
        }],
      })),
      store: jest.fn(),
    };
    const geoBoundary: any = {
      resolveForUser: jest.fn(async () => ({
        administrativeBoundaryReference: 'region-x',
        geographicResolutionLevel: 'district',
        stateName: 'State X',
        districtName: 'District X',
      })),
    };
    const service = new MarketService(
      collector,
      new MarketNormalizationService(),
      new MarketQualityService(),
      repository,
      {} as any,
      geoBoundary,
    );

    const [farmerA, farmerB] = await Promise.all([
      service.getPricesForUser('farmer-a', { commodity: 'Tomato' }),
      service.getPricesForUser('farmer-b', { commodity: 'Tomato' }),
    ]);

    expect(farmerA).toEqual([]);
    expect(farmerB).toEqual([]);
    expect(collector.collect).not.toHaveBeenCalled();
    expect(repository.findPrices).toHaveBeenCalledTimes(2);
  });

  it('does not relax an explicit date range when no observation matches', async () => {
    const repository: any = { findPrices: jest.fn(async () => []) };
    const service = new MarketService(
      {} as any,
      new MarketNormalizationService(),
      new MarketQualityService(),
      repository,
      {} as any,
      { resolveForUser: jest.fn() } as any,
    );
    const startDate = new Date('2026-01-01T00:00:00.000Z');
    const endDate = new Date('2026-01-31T00:00:00.000Z');

    await expect(service.getPricesForUser('farmer-a', {
      commodity: 'Tomato',
      market: 'Market X',
      state: 'State X',
      startDate,
      endDate,
    })).resolves.toEqual([]);

    expect(repository.findPrices).toHaveBeenCalledTimes(1);
    expect(repository.findPrices).toHaveBeenCalledWith(
      'Tomato',
      'Market X',
      startDate,
      endDate,
      100,
      undefined,
      'State X',
    );
  });

  it('passes location filters through to trend and arrival reads', async () => {
    const repository: any = {
      findArrivals: jest.fn(async () => []),
      findTrends: jest.fn(async () => []),
    };
    const service = new MarketService(
      {} as any,
      new MarketNormalizationService(),
      new MarketQualityService(),
      repository,
      {} as any,
      { resolveForUser: jest.fn() } as any,
    );

    await service.getArrivals('Tomato', 'Market X', undefined, undefined, 10, 'District X', 'State X');
    await service.getTrends('Tomato', 'Market X', undefined, 10, 'District X', 'State X');

    expect(repository.findArrivals).toHaveBeenCalledWith(
      'Tomato', 'Market X', undefined, undefined, 10, 'District X', 'State X',
    );
    expect(repository.findTrends).toHaveBeenCalledWith(
      'Tomato', 'Market X', undefined, 10, 'District X', 'State X',
    );
  });

  it('builds a recent, date-deduplicated forecast series only from verified official records', async () => {
    const now = new Date();
    const records: any[] = [];
    for (let index = 0; index < 32; index += 1) {
      records.push({
        state: 'State X',
        district: 'District X',
        variety: 'Local',
        grade: 'FAQ',
        unit: 'Quintal',
        qualityScore: 90,
        provenanceTier: 'official',
        isVerified: true,
        date: new Date(now.getTime() - (31 - index) * 24 * 60 * 60 * 1000),
        modalPrice: 100 + index,
      });
    }
    records.push({
      ...records[records.length - 1],
      source: 'lower-quality-source',
      qualityScore: 20,
      provenanceTier: 'unverified',
      isVerified: false,
      modalPrice: 1,
    });
    records.push({
      ...records[records.length - 1],
      source: 'official-outlier',
      qualityScore: 100,
      provenanceTier: 'official',
      isVerified: true,
      isOutlier: true,
      modalPrice: 10000,
    });
    for (let index = 0; index < 30; index += 1) {
      records.push({
        ...records[index],
        variety: 'Other',
        provenanceTier: 'unverified',
        isVerified: false,
        date: new Date(now.getTime() - (29 - index) * 24 * 60 * 60 * 1000),
      });
    }
    const repository: any = {
      findPrices: jest.fn(async () => records.sort(
        (left, right) => new Date(right.date).getTime() - new Date(left.date).getTime(),
      )),
    };
    const service = new MarketService(
      {} as any,
      new MarketNormalizationService(),
      new MarketQualityService(),
      repository,
      {} as any,
      { resolveForUser: jest.fn() } as any,
    );

    const history = await service.getForecastPriceHistory({
      commodity: 'Tomato',
      market: 'Market X',
      state: 'State X',
    });

    expect(history).toHaveLength(32);
    expect(history[0].date.getTime()).toBeLessThan(history[history.length - 1].date.getTime());
    expect(history[history.length - 1].modalPrice).toBe(131);
    expect(repository.findPrices).toHaveBeenCalledTimes(1);
  });
});
