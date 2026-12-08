import { initializeMongoIndexes } from './mongodb-index-initializer.service';

function makeModel(collectionName: string, createIndexes: () => Promise<unknown>) {
  return { collection: { collectionName }, createIndexes };
}

describe('MongoDB index initialization', () => {
  const logger = { log: jest.fn(), warn: jest.fn() };

  beforeEach(() => jest.clearAllMocks());

  it('creates indexes in stable collection order and can be repeated', async () => {
    const calls: string[] = [];
    const models = [
      makeModel('market_trends', async () => calls.push('market_trends')),
      makeModel('market_prices_v2', async () => calls.push('market_prices_v2')),
      makeModel('market_arrivals', async () => calls.push('market_arrivals')),
    ];

    const first = await initializeMongoIndexes(models, logger);
    const second = await initializeMongoIndexes(models, logger);

    expect(calls).toEqual([
      'market_arrivals', 'market_prices_v2', 'market_trends',
      'market_arrivals', 'market_prices_v2', 'market_trends',
    ]);
    expect(first.initialized).toEqual(['market_arrivals', 'market_prices_v2', 'market_trends']);
    expect(second.initialized).toEqual(first.initialized);
    expect(first.preservedConflicts).toEqual([]);
  });

  it('preserves an existing index-options conflict without dropping or synchronizing indexes', async () => {
    const error = Object.assign(new Error('different index options'), { code: 85 });
    const model = makeModel('market_cache', jest.fn().mockRejectedValue(error));

    const result = await initializeMongoIndexes([model], logger);

    expect(result.preservedConflicts).toEqual(['market_cache']);
    expect(model.createIndexes).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('kept existing indexes'));
    expect('syncIndexes' in model).toBe(false);
  });

  it('fails with the collection name when index creation fails for another reason', async () => {
    const model = makeModel('market_prices_v2', jest.fn().mockRejectedValue(Object.assign(new Error('failure'), { code: 13 })));

    await expect(initializeMongoIndexes([model], logger)).rejects.toThrow(
      /market_prices_v2.*no index was dropped/,
    );
  });
});
