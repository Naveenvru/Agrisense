import { AcquisitionLockService } from '../integrations/common/acquisition-lock.service';
import { MarketNormalizationService } from './normalization/market-normalization.service';
import { MarketQualityService } from './quality/market-quality.service';
import { MarketService } from './market.service';

describe('MarketService regional acquisition', () => {
  it('uses the configured market collector for one stale regional acquisition', async () => {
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
      new AcquisitionLockService(),
    );

    const [farmerA, farmerB] = await Promise.all([
      service.getPricesForUser('farmer-a', { commodity: 'Tomato' }),
      service.getPricesForUser('farmer-b', { commodity: 'Tomato' }),
    ]);

    expect(farmerA).toHaveLength(1);
    expect(farmerB).toHaveLength(1);
    expect(collector.collect).toHaveBeenCalledTimes(1);
    expect(repository.savePriceBatch).toHaveBeenCalledTimes(1);
  });

  it('builds a recent, date-deduplicated forecast series from stored observations', async () => {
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
        date: new Date(now.getTime() - (31 - index) * 24 * 60 * 60 * 1000),
        modalPrice: 100 + index,
      });
    }
    records.push({
      ...records[records.length - 1],
      source: 'lower-quality-source',
      qualityScore: 20,
      modalPrice: 1,
    });
    for (let index = 0; index < 30; index += 1) {
      records.push({
        ...records[index],
        variety: 'Other',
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
      new AcquisitionLockService(),
    );

    const history = await service.getForecastPriceHistoryForUser('farmer-a', {
      commodity: 'Tomato',
      market: 'Market X',
      state: 'State X',
    });

    expect(history).toHaveLength(32);
    expect(history[0].date.getTime()).toBeLessThan(history[history.length - 1].date.getTime());
    expect(history[history.length - 1].modalPrice).toBe(131);
    expect(repository.findPrices).toHaveBeenCalledTimes(2);
  });
});
