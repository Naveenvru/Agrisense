import * as crypto from 'node:crypto';
import mongoose, { Connection, Model } from 'mongoose';
import { MarketArrival, MarketArrivalSchema } from './market/market-arrival.schema';
import { MarketPriceV2, MarketPriceV2Schema } from './market/market-price.schema';
import { MarketTrend, MarketTrendSchema } from './market/market-trend.schema';
import { initializeMongoIndexes } from './mongodb-index-initializer.service';

const enabled = process.env.AGRISENSE_RUN_MONGO_INTEGRATION === '1';
(enabled ? describe : describe.skip)('MongoDB initialization integration', () => {
  let connection: Connection;
  let databaseName: string;

  beforeAll(async () => {
    const uri = process.env.AGRISENSE_TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017';
    databaseName = `agrisense_a10_01_test_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    connection = await mongoose.createConnection(uri, {
      dbName: databaseName,
      autoIndex: false,
      autoCreate: false,
      serverSelectionTimeoutMS: 5000,
      connectTimeoutMS: 5000,
    }).asPromise();
  }, 30000);

  afterAll(async () => {
    await connection?.close();
    if (databaseName) console.log(`A10-01 isolated MongoDB test database retained: ${databaseName}`);
  });

  it('connects, initializes canonical market indexes, and repeats without duplicating index definitions', async () => {
    connection.model(MarketPriceV2.name, MarketPriceV2Schema);
    connection.model(MarketArrival.name, MarketArrivalSchema);
    connection.model(MarketTrend.name, MarketTrendSchema);
    const models = connection.modelNames().map((name) => connection.model(name) as Model<unknown>);
    const logger = { log: jest.fn(), warn: jest.fn() };

    const first = await initializeMongoIndexes(models, logger);
    const firstIndexes = await Promise.all(
      ['market_prices_v2', 'market_arrivals', 'market_trends'].map((name) =>
        connection.db!.collection(name).indexes(),
      ),
    );
    const second = await initializeMongoIndexes(models, logger);
    const secondIndexes = await Promise.all(
      ['market_prices_v2', 'market_arrivals', 'market_trends'].map((name) =>
        connection.db!.collection(name).indexes(),
      ),
    );
    const collections = (await connection.db!.listCollections({}, { nameOnly: true }).toArray())
      .map((collection) => collection.name)
      .sort();

    expect(first.initialized).toEqual(['market_arrivals', 'market_prices_v2', 'market_trends']);
    expect(second.initialized).toEqual(first.initialized);
    expect(firstIndexes.map((indexes) => indexes.map((index) => index.name))).toEqual(
      secondIndexes.map((indexes) => indexes.map((index) => index.name)),
    );
    expect(collections).toEqual(['market_arrivals', 'market_prices_v2', 'market_trends']);
  }, 60000);

  it('reports an unavailable MongoDB endpoint without swallowing the connection failure', async () => {
    const unavailable = mongoose.createConnection('mongodb://127.0.0.1:1', {
      serverSelectionTimeoutMS: 250,
      connectTimeoutMS: 250,
    });
    await expect(unavailable.asPromise()).rejects.toBeDefined();
    await unavailable.close().catch(() => undefined);
  }, 10000);
});
