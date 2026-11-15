import { AcquisitionLockService } from '../integrations/common/acquisition-lock.service';
import { MarketService } from './market.service';

describe('MarketService regional acquisition', () => {
  it('reuses one newly acquired regional record across farmers', async () => {
    const stored: any[] = [];
    const repository: any = {
      findPrices: jest.fn(async () => stored),
      savePriceBatch: jest.fn(async (records) => stored.push(...records)),
    };
    const gemini: any = {
      searchLiveData: jest.fn(async () => ({
        records: [{
          sourceUrl: 'https://source.example/tomato',
          sourceName: 'verified-source',
          observationDate: new Date().toISOString(),
          geographicId: 'region-x',
          commodity: 'Tomato',
          market: 'Market X',
          state: 'State X',
          district: 'District X',
          modalPrice: 100,
        }],
      })),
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
      {} as any,
      {} as any,
      {} as any,
      repository,
      {} as any,
      geoBoundary,
      gemini,
      new AcquisitionLockService(),
    );

    const [farmerA, farmerB] = await Promise.all([
      service.getPricesForUser('farmer-a', { commodity: 'Tomato' }),
      service.getPricesForUser('farmer-b', { commodity: 'Tomato' }),
    ]);

    expect(farmerA).toHaveLength(1);
    expect(farmerB).toHaveLength(1);
    expect(gemini.searchLiveData).toHaveBeenCalledTimes(1);
    expect(repository.savePriceBatch).toHaveBeenCalledTimes(1);
  });
});
