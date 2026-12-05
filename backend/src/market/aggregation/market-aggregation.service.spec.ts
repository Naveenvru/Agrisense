import { MarketAggregationService } from './market-aggregation.service';

const observation = (date: string, modalPrice: number, overrides: Record<string, unknown> = {}) => ({
  commodity: 'Tomato',
  market: 'Market X',
  state: 'State X',
  district: 'District X',
  unit: 'Quintal',
  variety: 'Local',
  grade: 'FAQ',
  date: new Date(`${date}T00:00:00.000Z`),
  minPrice: modalPrice - 10,
  maxPrice: modalPrice + 10,
  modalPrice,
  source: 'data_gov_in_agmarknet',
  isVerified: true,
  provenanceTier: 'official',
  qualityScore: 100,
  ...overrides,
});

describe('MarketAggregationService trend recalculation', () => {
  it('creates reproducible daily trends from verified observations and upserts them', async () => {
    const records = [
      observation('2026-12-03', 100),
      observation('2026-12-05', 110),
    ];
    const repository: any = {
      findPrices: jest.fn(async () => records),
      upsertTrendBatch: jest.fn(async (trends) => trends.length),
    };
    const service = new MarketAggregationService(repository);

    const first = await service.recalculateTrends('Tomato', 'Market X');
    const second = await service.recalculateTrends('Tomato', 'Market X');
    const trends = repository.upsertTrendBatch.mock.calls[0][0];

    expect(first).toEqual({ status: 'updated', recordsUpdated: 1 });
    expect(second).toEqual(first);
    expect(trends[0]).toMatchObject({
      period: 'daily',
      avgPrice: 110,
      previousAvgPrice: 100,
      priceChangeAbs: 10,
      trend: 'rising',
      unit: 'Quintal',
      totalArrival: null,
      observationCount: 1,
      source: 'data_gov_in_agmarknet',
    });
    expect(trends[0].startDate.toISOString()).toBe('2026-12-05T00:00:00.000Z');
    expect(trends[0].endDate.toISOString()).toBe('2026-12-05T00:00:00.000Z');
  });

  it('does not create trends from unverified or insufficient records', async () => {
    const repository: any = {
      findPrices: jest.fn(async () => [
        observation('2026-12-04', 100),
        observation('2026-12-05', 110, { isVerified: false }),
      ]),
      upsertTrendBatch: jest.fn(),
    };
    const service = new MarketAggregationService(repository);

    await expect(service.recalculateTrends('Tomato', 'Market X')).resolves.toEqual({
      status: 'insufficient_data',
      recordsUpdated: 0,
    });
    expect(repository.upsertTrendBatch).not.toHaveBeenCalled();
  });

  it('keeps distinct units in separate histories', async () => {
    const repository: any = {
      findPrices: jest.fn(async () => [
        observation('2026-12-04', 100, { unit: 'Quintal' }),
        observation('2026-12-05', 110, { unit: 'Kilogram' }),
      ]),
      upsertTrendBatch: jest.fn(),
    };
    const service = new MarketAggregationService(repository);

    await expect(service.recalculateTrends('Tomato', 'Market X')).resolves.toEqual({
      status: 'insufficient_data',
      recordsUpdated: 0,
    });
    expect(repository.upsertTrendBatch).not.toHaveBeenCalled();
  });

  it('keeps distinct grades in separate persisted trend series', async () => {
    const repository: any = {
      findPrices: jest.fn(async () => [
        observation('2026-12-04', 100, { grade: 'FAQ' }),
        observation('2026-12-05', 110, { grade: 'FAQ' }),
        observation('2026-12-04', 1000, { grade: 'Super' }),
        observation('2026-12-05', 1100, { grade: 'Super' }),
      ]),
      upsertTrendBatch: jest.fn(async (trends) => trends.length),
    };
    const service = new MarketAggregationService(repository);

    await service.recalculateTrends('Tomato', 'Market X');

    const trends = repository.upsertTrendBatch.mock.calls[0][0];
    expect(trends).toHaveLength(2);
    expect(trends.map((trend: any) => trend.grade).sort()).toEqual(['FAQ', 'Super']);
    expect(trends.map((trend: any) => trend.avgPrice).sort((a: number, b: number) => a - b)).toEqual([110, 1100]);
  });

  it('only aggregates verified official observations and declines ambiguous price series', async () => {
    const priceModel: any = {
      aggregate: jest.fn(() => ({
        exec: async () => [
          { unit: 'Quintal', grade: 'FAQ' },
          { unit: 'Kilogram', grade: 'FAQ' },
        ],
      })),
    };
    const arrivalModel: any = {
      aggregate: jest.fn(() => ({
        exec: async () => [{
          date: '2026-12-05',
          state: 'State X',
          district: 'District X',
          variety: 'Local',
          unit: 'Tonnes',
          totalArrival: 12,
        }],
      })),
    };
    const service = new MarketAggregationService({
      getPriceModel: () => priceModel,
      getArrivalModel: () => arrivalModel,
    } as any);

    await expect(service.priceStats('Tomato', 'Market X', new Date('2026-12-01'), new Date('2026-12-05')))
      .resolves.toBeNull();
    const priceMatch = priceModel.aggregate.mock.calls[0][0][0].$match;
    expect(priceMatch).toMatchObject({
      isVerified: true,
      provenanceTier: 'official',
      isOutlier: { $ne: true },
    });

    await expect(service.arrivalTotals('Tomato', 'Market X')).resolves.toMatchObject([{
      state: 'State X',
      district: 'District X',
      variety: 'Local',
      unit: 'Tonnes',
      totalArrival: 12,
    }]);
    const arrivalMatch = arrivalModel.aggregate.mock.calls[0][0][0].$match;
    expect(arrivalMatch).toMatchObject({
      arrivalAvailable: true,
      isVerified: true,
      provenanceTier: 'official',
    });
  });
});
