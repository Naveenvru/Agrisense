import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as crypto from 'crypto';
import { DataLakeService } from './datalake.service';
import { StorageService } from '../common/storage.service';
import { LocalStorageProvider } from '../local/local-storage.provider';
import { STORAGE_CONSTANTS, STORAGE_ROOT } from '../common/storage.constants';
import { MarketCollector } from '../../collectors/market/market.collector';
import { MarketService } from '../../market/market.service';
import { MarketNormalizationService } from '../../market/normalization/market-normalization.service';
import { MarketQualityService } from '../../market/quality/market-quality.service';
import { AcquisitionLockService } from '../../integrations/common/acquisition-lock.service';
import { COLLECTOR_CONSTANTS } from '../../collectors/common/collector.constants';

describe('DataLakeService & Collector Persistence', () => {
  it('writes organized raw object with companion SHA-256 manifest and verifies checksum', async () => {
    const tmpFiles: string[] = [];
    const savedPayloads = new Map<string, string>();
    const storageService: any = {
      save: jest.fn(async (loc: any, content: string | Buffer) => {
        const str = Buffer.isBuffer(content) ? content.toString('utf8') : content;
        const key = `${loc.tier}/${loc.domain}/${loc.subPath ? `${loc.subPath}/` : ''}${loc.filename}`;
        savedPayloads.set(key, str);
        const checksum = crypto.createHash('sha256').update(str, 'utf8').digest('hex');
        return {
          success: true,
          location: loc,
          durationMs: 1,
          metadata: {
            id: key,
            filename: loc.filename,
            originalFilename: loc.filename,
            provider: 'local',
            path: key,
            extension: path.extname(loc.filename),
            mimeType: 'application/json',
            size: Buffer.byteLength(str, 'utf8'),
            checksum,
            createdAt: new Date(),
            updatedAt: new Date(),
            source: 'data_gov_in_agmarknet',
            status: 'active',
            version: 1,
            tier: loc.tier,
            domain: loc.domain,
          },
        };
      }),
      read: jest.fn(async (loc: any) => {
        const key = `${loc.tier}/${loc.domain}/${loc.subPath ? `${loc.subPath}/` : ''}${loc.filename}`;
        if (!savedPayloads.has(key)) {
          return { success: false, errorMessage: 'Not found', durationMs: 1 };
        }
        const str = savedPayloads.get(key)!;
        const checksum = crypto.createHash('sha256').update(str, 'utf8').digest('hex');
        return {
          success: true,
          data: str,
          durationMs: 1,
          metadata: {
            id: key,
            filename: loc.filename,
            originalFilename: loc.filename,
            provider: 'local',
            path: key,
            extension: '.json',
            mimeType: 'application/json',
            size: Buffer.byteLength(str, 'utf8'),
            checksum,
            createdAt: new Date(),
            updatedAt: new Date(),
            source: 'data_gov_in_agmarknet',
            status: 'active',
            version: 1,
            tier: loc.tier,
            domain: loc.domain,
          },
        };
      }),
      exists: jest.fn(async () => true),
      delete: jest.fn(),
      list: jest.fn(async () => []),
    };

    const dataLake = new DataLakeService(storageService);
    const collectedAt = new Date('2026-12-05T10:00:00.000Z');
    const storeResult = await dataLake.writeRaw(STORAGE_CONSTANTS.DOMAINS.MARKET, {
      domain: COLLECTOR_CONSTANTS.DOMAINS.MARKET as any,
      operation: COLLECTOR_CONSTANTS.OPERATIONS.MARKET_PRICES,
      provider: 'data_gov_in_agmarknet',
      rawData: [{ commodity: 'Tomato', modal_price: 2200 }],
      status: COLLECTOR_CONSTANTS.STATUS.SUCCESS,
      collectedAt,
      durationMs: 15,
      retryCount: 0,
    });

    expect(storeResult.success).toBe(true);
    expect(storeResult.location?.subPath).toBe('data_gov_in_agmarknet/2026-12-05');

    const manifestKey = `raw/market/data_gov_in_agmarknet/2026-12-05/${storeResult.location!.filename}.manifest.json`;
    expect(savedPayloads.has(manifestKey)).toBe(true);
    const manifestJson = JSON.parse(savedPayloads.get(manifestKey)!);
    expect(manifestJson.checksumSha256).toBe(storeResult.metadata!.checksum);

    const verified = await dataLake.verifyChecksum(
      STORAGE_CONSTANTS.TIERS.RAW,
      STORAGE_CONSTANTS.DOMAINS.MARKET,
      storeResult.location!.filename,
      undefined,
      'data_gov_in_agmarknet/2026-12-05',
    );
    expect(verified.valid).toBe(true);
    expect(tmpFiles).toHaveLength(0);
  });

  it('surfaces storage failures visibly in DataLakeService, MarketCollector, and MarketService', async () => {
    const failingDataLake: any = {
      writeRaw: jest.fn(async () => ({
        success: false,
        errorMessage: 'Disk quota exceeded',
        durationMs: 2,
      })),
    };
    const collectorLogger: any = {
      logStart: jest.fn(),
      logCollection: jest.fn(),
      logStore: jest.fn(),
    };
    const collector = new MarketCollector(
      { sourceName: 'mock', fetchPrices: jest.fn() } as any,
      { sourceName: 'mandi-api', fetchPrices: jest.fn() } as any,
      { sourceName: 'data_gov_in_agmarknet', fetchPrices: jest.fn() } as any,
      collectorLogger,
      failingDataLake,
    );

    await expect(
      collector.store({
        domain: COLLECTOR_CONSTANTS.DOMAINS.MARKET as any,
        operation: COLLECTOR_CONSTANTS.OPERATIONS.MARKET_PRICES,
        provider: 'data_gov_in_agmarknet',
        rawData: [{ commodity: 'Tomato', modal_price: 2000 }],
        status: COLLECTOR_CONSTANTS.STATUS.SUCCESS,
        collectedAt: new Date(),
        durationMs: 5,
        retryCount: 0,
      }),
    ).rejects.toThrow('Disk quota exceeded');

    const marketCollectorMock: any = {
      collect: jest.fn(async () => ({
        status: COLLECTOR_CONSTANTS.STATUS.SUCCESS,
        provider: 'data_gov_in_agmarknet',
        durationMs: 10,
        rawData: [
          {
            sourceUrl: 'https://api.data.gov.in/resource/test',
            collectedAt: new Date(),
            batchId: 'b1',
            commodity: 'Tomato',
            market: 'Kolar',
            state: 'Karnataka',
            district: 'Kolar',
            date: new Date(),
            minPrice: 1800,
            maxPrice: 2200,
            modalPrice: 2000,
            unit: 'Quintal',
            source: 'data_gov_in_agmarknet',
          },
        ],
      })),
      store: jest.fn(async () => {
        throw new Error('Disk quota exceeded');
      }),
    };

    const repository: any = {
      savePriceBatch: jest.fn(async () => undefined),
      saveArrivalBatch: jest.fn(async () => undefined),
      saveRawBatch: jest.fn(async () => undefined),
    };

    const marketService = new MarketService(
      marketCollectorMock,
      new MarketNormalizationService(),
      new MarketQualityService(),
      repository,
      {} as any,
      {} as any,
      new AcquisitionLockService(),
    );

    const out = await marketService.collect({ state: 'Karnataka' });
    expect(out.dataLake.stored).toBe(false);
    expect(out.dataLake.errorMessage).toContain('Disk quota exceeded');
  });

  it('local storage provider writes real files and SHA-256 into subPath without leaking outside temp namespace', async () => {
    const provider = new LocalStorageProvider();
    const subPath = `test-phase3-${Date.now()}`;
    const targetDir = path.join(STORAGE_ROOT, 'raw', 'market', subPath);
    try {
      const saveRes = await provider.save(
        {
          tier: STORAGE_CONSTANTS.TIERS.RAW,
          domain: STORAGE_CONSTANTS.DOMAINS.MARKET,
          subPath,
          filename: 'sample.json',
        },
        JSON.stringify({ ok: true }),
      );
      expect(saveRes.success).toBe(true);
      expect(saveRes.metadata?.checksum).toHaveLength(64);
      expect(fs.existsSync(path.join(targetDir, 'sample.json'))).toBe(true);
    } finally {
      if (fs.existsSync(targetDir)) {
        fs.rmSync(targetDir, { recursive: true, force: true });
      }
    }
  });
});
