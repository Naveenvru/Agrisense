import { MarketQualityService } from './market-quality.service';
import { IMarketRawRecord } from '../interfaces/market.interface';

const record = (overrides: Partial<IMarketRawRecord> = {}): IMarketRawRecord => ({
  commodity: 'Tomato',
  market: 'Market X',
  district: 'District X',
  state: 'State X',
  date: new Date(),
  minPrice: 100,
  maxPrice: 200,
  modalPrice: 150,
  unit: 'Quintal',
  source: 'data_gov_in_agmarknet',
  collectedAt: new Date(),
  batchId: 'batch-1',
  ...overrides,
});

describe('MarketQualityService', () => {
  const service = new MarketQualityService();

  it('rejects zero or disordered prices', () => {
    const result = service.validate([
      record({ modalPrice: 0 }),
      record({ minPrice: 175, modalPrice: 150 }),
    ]);

    expect(result.totalValid).toBe(0);
    expect(result.rejected).toHaveLength(2);
  });

  it('retains suspicious Quintal prices with an outlier flag for review', () => {
    const result = service.validate([record({ maxPrice: 600_000, modalPrice: 550_000 })]);

    expect(result.totalValid).toBe(1);
    expect(result.valid[0]).toMatchObject({
      isOutlier: true,
      outlierReason: expect.stringContaining('review threshold'),
    });
  });

  it('does not apply the Quintal outlier threshold to unknown price units', () => {
    const result = service.validate([
      record({ unit: 'Crate', maxPrice: 600_000, modalPrice: 550_000 }),
    ]);

    expect(result.totalValid).toBe(1);
    expect(result.valid[0].isOutlier).toBeUndefined();
  });
});
