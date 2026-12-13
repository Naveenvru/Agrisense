import { Test } from '@nestjs/testing';
import { MarketNormalizationService } from './normalization/market-normalization.service';
import { MarketQualityService } from './quality/market-quality.service';
import { MarketService } from './market.service';
import { classifyDataTier, getNearbyDistrictsFor, matchRegisteredCrop } from './market-region.helper';
import { EventBusService } from '../common/events/event-bus.service';
import { GeoBoundaryService } from '../geoboundary/geoboundary.service';
import { RegionalIngestionService } from '../scheduler/regional-ingestion.service';
import { SchedulerService } from '../scheduler/scheduler.service';
import { AcquisitionLockService } from '../integrations/common/acquisition-lock.service';

describe('Location-Based & Personalized Market Intelligence Workflow', () => {
  const buildService = (opts?: {
    records?: any[];
    collectImpl?: (p: any) => Promise<any>;
    source?: string;
    apiKey?: string;
    geoMap?: Record<string, { stateName: string; districtName: string; talukName?: string; villageName?: string; latitude?: number; longitude?: number }>;
    cropsMap?: Record<string, string[]>;
  }) => {
    const stored = [...(opts?.records ?? [])];
    const cacheMap = new Map<string, any>();

    const repository: any = {
      findPrices: jest.fn(async (_c?: any, _m?: any, _sd?: any, _ed?: any, limit = 100, district?: string, state?: string) => {
        return stored
          .filter((r) => (!state || r.state.toLowerCase() === state.toLowerCase()) && (!district || r.district.toLowerCase() === district.toLowerCase()))
          .slice(0, limit);
      }),
      findPricesByScope: jest.fn(async (params: any) => {
        return stored
          .filter((r) => {
            if (params.state && r.state.toLowerCase() !== params.state.toLowerCase()) return false;
            if (params.districts?.length && !params.districts.some((d: string) => d.toLowerCase() === r.district.toLowerCase())) return false;
            if (params.commodity && r.commodity.toLowerCase() !== params.commodity.toLowerCase()) return false;
            if (params.commodities?.length && !params.commodities.some((c: string) => r.commodity.toLowerCase().includes(c.toLowerCase()))) return false;
            return true;
          })
          .slice(0, params.limit ?? 100);
      }),
      savePriceBatch: jest.fn(async (items: any[]) => {
        for (const it of items) stored.push(it);
      }),
      saveRawBatch: jest.fn(async () => {}),
      saveCache: jest.fn(async (doc: any) => {
        cacheMap.set(doc.key, doc);
        return doc;
      }),
      getCache: jest.fn(async (key: string) => {
        const hit = cacheMap.get(key);
        return hit && hit.expiresAt > new Date() ? hit : null;
      }),
    };

    const collector: any = {
      collect: jest.fn(opts?.collectImpl ?? (async () => ({
        status: 'failed',
        provider: opts?.source || 'unconfigured',
        rawData: null,
        durationMs: 10,
        errorMessage: 'Provider unavailable',
      }))),
      store: jest.fn(async () => {}),
    };

    const geoBoundary: any = {
      resolveForUser: jest.fn(async (uid: string) => {
        const hit = opts?.geoMap?.[uid] ?? { stateName: 'Maharashtra', districtName: 'Pune', talukName: 'Baramati', villageName: 'Baramati' };
        return { ...hit, source: 'profile-authoritative', provider: 'profile-authoritative' };
      }),
    };

    const dataSource: any = {
      query: jest.fn(async (_sql: string, params: any[]) => {
        const uid = String(params?.[0] ?? '');
        return (opts?.cropsMap?.[uid] ?? []).map((cropName) => ({ cropName }));
      }),
    };

    const configService: any = {
      get: jest.fn((k: string) => {
        if (k === 'MARKET_DATA_SOURCE') return opts?.source ?? '';
        if (k === 'DATA_GOV_IN_API_KEY') return opts?.apiKey ?? '';
        return undefined;
      }),
    };

    const eventBus = new EventBusService();
    const service = new MarketService(
      collector,
      new MarketNormalizationService(),
      new MarketQualityService(),
      repository,
      { recalculateTrends: jest.fn(async () => ({ status: 'updated', recordsUpdated: 1 })) } as any,
      geoBoundary,
      eventBus,
      dataSource,
      configService,
    );
    service.onModuleInit();
    return { service, repository, collector, dataSource, eventBus, stored };
  };

  it('delivers regionally isolated and crop-matched data for Kolar (Karnataka) vs Pune (Maharashtra)', async () => {
    const now = new Date();
    const oldDate = new Date(Date.now() - 10 * 86_400_000);
    const { service, dataSource } = buildService({
      source: 'data-gov-in',
      apiKey: 'valid-test-key',
      geoMap: {
        'user-kolar': { stateName: 'Karnataka', districtName: 'Kolar', talukName: 'Bangarpet', latitude: 12.9912, longitude: 78.1812 },
        'user-pune': { stateName: 'Maharashtra', districtName: 'Pune', talukName: 'Baramati', latitude: 18.1517, longitude: 74.5815 },
      },
      cropsMap: {
        'user-kolar': ['Tomato', 'Maize'],
        'user-pune': ['Tomato', 'Wheat'],
      },
      records: [
        { commodity: 'Tomato', market: 'Ramanagara APMC', district: 'Bengaluru South', state: 'Karnataka', date: now, minPrice: 1500, maxPrice: 2500, modalPrice: 2000, unit: 'Quintal', source: 'data_gov_in_agmarknet', provenanceTier: 'official', isVerified: true, retrievedAt: now },
        { commodity: 'Maize', market: 'Kustagi APMC', district: 'Koppal', state: 'Karnataka', date: now, minPrice: 3000, maxPrice: 3150, modalPrice: 3094, unit: 'Quintal', source: 'data_gov_in_agmarknet', provenanceTier: 'official', isVerified: true, retrievedAt: now },
        { commodity: 'Green Chilli', market: 'Kolar APMC', district: 'Kolar', state: 'Karnataka', date: oldDate, minPrice: 2300, maxPrice: 4000, modalPrice: 3100, unit: 'Quintal', source: 'Karnataka State Agricultural Marketing Board / AGMARKNET (GODL-India)', provenanceTier: 'official', isVerified: true },
        { commodity: 'Wheat', market: 'Baramati APMC', district: 'Pune', state: 'Maharashtra', date: now, minPrice: 2600, maxPrice: 2800, modalPrice: 2700, unit: 'Quintal', source: 'data_gov_in_agmarknet', provenanceTier: 'official', isVerified: true, retrievedAt: now, arrivalQty: null },
        { commodity: 'Beans', market: 'Pune(Khadiki)', district: 'Pune', state: 'Maharashtra', date: now, minPrice: 1600, maxPrice: 2000, modalPrice: 1800, unit: 'Quintal', source: 'data_gov_in_agmarknet', provenanceTier: 'official', isVerified: true, retrievedAt: now, arrivalQty: 0 },
      ],
    });

    const kolarRes = await service.getPersonalizedMarketForUser('user-kolar', { limit: 50 });
    const puneRes = await service.getPersonalizedMarketForUser('user-pune', { limit: 50 });

    expect(kolarRes.location.district).toBe('Kolar');
    expect(kolarRes.registeredCrops).toEqual(['Tomato', 'Maize']);
    expect(kolarRes.prices.every((p: any) => p.state === 'Karnataka')).toBe(true);
    expect(kolarRes.prices[0].matchesRegisteredCrop).toBe(true);
    expect(kolarRes.prices.some((p: any) => p.district === 'Bengaluru South' && p.matchScope === 'nearby')).toBe(true);

    expect(puneRes.location.district).toBe('Pune');
    expect(puneRes.registeredCrops).toEqual(['Tomato', 'Wheat']);
    expect(puneRes.prices.every((p: any) => p.state === 'Maharashtra')).toBe(true);
    expect(puneRes.prices[0].commodity).toBe('Wheat');
    expect(puneRes.prices[0].arrivalAvailable).toBe(false);
    expect(puneRes.prices.find((p: any) => p.commodity === 'Beans')?.arrivalAvailable).toBe(true);
    expect(puneRes.prices.find((p: any) => p.commodity === 'Beans')?.arrivalQty).toBe(0);

    // Tenant isolation check: queries strictly pass respective userId
    expect(dataSource.query).toHaveBeenNthCalledWith(1, expect.any(String), ['user-kolar']);
    expect(dataSource.query).toHaveBeenNthCalledWith(2, expect.any(String), ['user-pune']);
  });

  it('distinguishes live, cached, and historical observations and handles missing credentials / rate limits cleanly', async () => {
    const oldObs = new Date(Date.now() - 8 * 86_400_000);
    expect(classifyDataTier(oldObs, new Date())).toBe('historical');
    expect(classifyDataTier(new Date(), new Date())).toBe('live');
    expect(classifyDataTier(new Date(), new Date(Date.now() - 25 * 60_000))).toBe('cached');

    // Missing credentials scenario -> graceful historical fallback
    const missingCreds = buildService({
      source: 'data-gov-in',
      apiKey: '',
      geoMap: { 'u1': { stateName: 'Karnataka', districtName: 'Kolar' } },
      cropsMap: { 'u1': ['Tomato'] },
      records: [
        { commodity: 'Tomato', market: 'Bangarpet APMC', district: 'Kolar', state: 'Karnataka', date: oldObs, minPrice: 1200, maxPrice: 1600, modalPrice: 1400, unit: 'Quintal', source: 'GODL-India', isVerified: true },
      ],
    });
    const resMissing = await missingCreds.service.getPersonalizedMarketForUser('u1');
    expect(resMissing.acquisition.configured).toBe(false);
    expect(resMissing.acquisition.outcome).toBe('credentials_missing');
    expect(resMissing.acquisition.deliveryMode).toBe('historical_fallback');
    expect(resMissing.prices).toHaveLength(1);
    expect(resMissing.prices[0].dataTier).toBe('historical');

    // HTTP 429 Rate Limit scenario -> enters cooldown and stops hammering API
    const rateLimitSvc = buildService({
      source: 'data-gov-in',
      apiKey: 'valid-key',
      geoMap: { 'u1': { stateName: 'Maharashtra', districtName: 'Pune' } },
      cropsMap: { 'u1': ['Tomato'] },
      collectImpl: async () => ({
        status: 'failed',
        provider: 'data_gov_in_agmarknet',
        rawData: null,
        durationMs: 12,
        errorMessage: 'HTTP 429 Too Many Requests',
      }),
    });
    const r1 = await rateLimitSvc.service.getPersonalizedMarketForUser('u1', { refresh: true });
    expect(r1.acquisition.outcome).toBe('rate_limited');
    const callsAfterFirst = rateLimitSvc.collector.collect.mock.calls.length;
    await rateLimitSvc.service.refreshPricesForLocation('Maharashtra', 'Pune', { force: true });
    expect(rateLimitSvc.collector.collect.mock.calls.length).toBe(callsAfterFirst);
  });

  it('GeoBoundaryService resolves parcel/profile text ignoring Default placeholder and matches crop synonyms', async () => {
    const mockDs: any = {
      query: jest.fn(async (sql: string) => {
        if (sql.includes('FROM farmer_land_parcels')) {
          return [{ latitude: 12.9912, longitude: 78.1812, parcel_state: null, parcel_district: null, parcel_taluk: null, parcel_village: null }];
        }
        if (sql.includes('FROM administrative_boundaries')) return [];
        if (sql.includes('FROM farmer_profiles')) {
          return [{ state: 'Default', district: 'Default', village: null }];
        }
        return [];
      }),
    };
    const mockRepo: any = { getCachedBoundary: jest.fn(), setCachedBoundary: jest.fn(), getStaleCachedBoundary: jest.fn() };
    const geo = new GeoBoundaryService(mockRepo, {} as any, {} as any, mockDs);
    const resolved = await geo.resolveForUser('user-default');
    expect(resolved.stateName).toBe('Maharashtra');
    expect(resolved.districtName).toBe('Pune');
    expect(resolved.stateName).not.toBe('Default');

    expect(getNearbyDistrictsFor('Karnataka', 'Kolar', 12.9912, 78.1812).length).toBeGreaterThan(0);
    expect(matchRegisteredCrop('Paddy(Dhan)(Common)', ['Paddy'])).toEqual({ matched: true, matchedCrop: 'Paddy' });
  });

  it('fills missing taluk and village from the authenticated farmer parcel when a point boundary is district-level', async () => {
    const mockDs: any = {
      query: jest.fn(async (sql: string) => {
        if (sql.includes('FROM farmer_land_parcels')) {
          return [{
            latitude: 12.9912,
            longitude: 78.1812,
            parcel_state: 'Karnataka',
            parcel_district: 'Kolar',
            parcel_taluk: 'Bangarpet',
            parcel_village: 'Bangarpet',
          }];
        }
        if (sql.includes('FROM administrative_boundaries')) {
          return [{
            geographic_id: 'IN-KA-KOL',
            level: 'district',
            country_id: 'IND',
            country_name: 'India',
            state_id: 'KA',
            state_name: 'Karnataka',
            district_id: 'KOL',
            district_name: 'Kolar',
            taluk_id: null,
            taluk_name: null,
            village_id: null,
            village_name: null,
          }];
        }
        if (sql.includes('FROM farmer_profiles')) {
          return [{ state: 'Karnataka', district: 'Kolar', village: 'Bangarpet' }];
        }
        return [];
      }),
    };
    const mockRepo: any = { getCachedBoundary: jest.fn(), setCachedBoundary: jest.fn(), getStaleCachedBoundary: jest.fn() };
    const geo = new GeoBoundaryService(mockRepo, {} as any, {} as any, mockDs);

    const resolved = await geo.resolveForUser('farmer-kolar');

    expect(resolved.stateName).toBe('Karnataka');
    expect(resolved.districtName).toBe('Kolar');
    expect(resolved.talukName).toBe('Bangarpet');
    expect(resolved.villageName).toBe('Bangarpet');
    expect(resolved.source).toBe('registered-farm');
  });

  it('triggers login market refresh with farmer registered crops and runs scheduler pairs sequentially', async () => {
    const { collector, eventBus } = buildService({
      source: 'data-gov-in',
      apiKey: 'valid-key',
      geoMap: { 'u-kolar': { stateName: 'Karnataka', districtName: 'Kolar' } },
      cropsMap: { 'u-kolar': ['Tomato', 'Maize'] },
      collectImpl: async () => ({ status: 'success', provider: 'data_gov_in_agmarknet', rawData: [], durationMs: 5 }),
    });
    await eventBus.publish({
      id: 'evt-login-1',
      type: 'user.authenticated',
      source: 'auth-test',
      occurredAt: new Date(),
      version: 1,
      payload: { userId: 'u-kolar', role: 'farmer' },
    });
    await new Promise((r) => setTimeout(r, 550));
    expect(collector.collect).toHaveBeenCalledWith(expect.objectContaining({
      payload: expect.objectContaining({ state: 'Karnataka', district: 'Kolar' }),
    }));
    expect(collector.collect).toHaveBeenCalledWith(expect.objectContaining({
      payload: expect.objectContaining({ state: 'Karnataka', commodity: 'Tomato' }),
    }));

    const dsMock: any = {
      query: jest.fn(async (sql: string) => {
        if (sql.includes('FROM administrative_boundaries')) return [];
        if (sql.includes('FROM crops')) return [];
        if (sql.includes('FROM farmer_crops')) return [{ state: 'Karnataka', district: 'Kolar', commodity: 'Tomato' }];
        return [];
      }),
    };
    const weatherMock: any = { getRegionalCurrent: jest.fn() };
    const marketMock: any = {
      collect: jest.fn(async () => ({
        collectionResult: { status: 'success', recordsCollected: 1, durationMs: 5 },
        trendResult: { status: 'updated', recordsUpdated: 1 },
        dataLake: { stored: true },
      })),
    };
    const moduleRef = await Test.createTestingModule({
      providers: [
        SchedulerService,
        AcquisitionLockService,
        { provide: RegionalIngestionService, useFactory: (w, m, s, l) => new RegionalIngestionService(dsMock, w, m, s, l), inject: ['W', 'M', SchedulerService, AcquisitionLockService] },
        { provide: 'W', useValue: weatherMock },
        { provide: 'M', useValue: marketMock },
      ],
    }).compile();
    const scheduler = moduleRef.get(SchedulerService);
    const ingestion = moduleRef.get(RegionalIngestionService);
    ingestion.onModuleInit();
    await (ingestion as any).refresh();
    expect(marketMock.collect).toHaveBeenCalledWith(expect.objectContaining({ commodity: 'Tomato', state: 'Karnataka', district: 'Kolar' }));
    scheduler.onModuleDestroy();
  });
});
