import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { MarketService } from '../market/market.service';
import { WeatherService } from '../weather/weather.service';
import { SchedulerService } from './scheduler.service';
import { AcquisitionLockService } from '../integrations/common/acquisition-lock.service';

@Injectable()
export class RegionalIngestionService implements OnModuleInit {
  private readonly logger = new Logger(RegionalIngestionService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly weather: WeatherService,
    private readonly market: MarketService,
    private readonly scheduler: SchedulerService,
    private readonly acquisitionLock: AcquisitionLockService,
  ) {}

  onModuleInit(): void {
    this.scheduler.register({
      name: 'regional-data-ingestion',
      description: 'Refresh shared regional weather and market records',
      cronExpression: 'daily',
      priority: 10,
      enabled: process.env.REGIONAL_INGESTION_ENABLED !== 'false',
      timeoutMs: 300000,
      maxConcurrency: 1,
    });
    const intervalMs = Number(process.env.REGIONAL_INGESTION_INTERVAL_MS || 86400000);
    this.scheduler.registerExecutor('regional-data-ingestion', () => this.refresh(), intervalMs);
  }

  private async refresh(): Promise<{ partialFailure?: string }> {
    const regions = await this.dataSource.query(
      `SELECT geographic_id AS "geographicId", level,
              district_name AS district, state_name AS state
         FROM administrative_boundaries
        WHERE level IN ('district', 'taluk')
        ORDER BY geographic_id
        LIMIT $1`,
      [Number(process.env.REGIONAL_INGESTION_REGION_BATCH || 25)],
    );
    const crops = await this.dataSource.query(
      `SELECT crop_name AS commodity FROM crops WHERE crop_name IS NOT NULL ORDER BY crop_name LIMIT $1`,
      [Number(process.env.REGIONAL_INGESTION_COMMODITY_BATCH || 20)],
    );
    const farmerPairs = await this.dataSource.query(
      `SELECT DISTINCT
              COALESCE(NULLIF(TRIM(lp.state), 'Default'), NULLIF(TRIM(fp.state), 'Default')) AS state,
              COALESCE(NULLIF(TRIM(lp.district), 'Default'), NULLIF(TRIM(fp.district), 'Default')) AS district,
              TRIM(c.crop_name) AS commodity
         FROM farmer_crops fc
         JOIN farmer_land_parcels lp ON lp.id = fc.parcel_id
         JOIN farmer_profiles fp ON fp.id = lp.farmer_profile_id
         JOIN crops c ON c.id = fc.crop_id
        WHERE LOWER(COALESCE(fc.status::text, 'active')) <> 'failed'
          AND c.crop_name IS NOT NULL
        ORDER BY state, district, commodity
        LIMIT $1`,
      [Number(process.env.REGIONAL_INGESTION_FARMER_PAIR_BATCH || 50)],
    );

    const requestDelayMs = Math.max(100, Number(process.env.REGIONAL_INGESTION_DELAY_MS || 300));
    let processed = 0;
    let weatherFailures = 0;
    let marketFailures = 0;
    const executedMarketKeys = new Set<string>();

    const collectTarget = async (lockKey: string, params: { commodity?: string; state?: string; district?: string; limit: number }) => {
      const dedupKey = `${(params.state || '').toLowerCase()}|${(params.district || '').toLowerCase()}|${(params.commodity || '').toLowerCase()}`;
      if (executedMarketKeys.has(dedupKey)) return;
      executedMarketKeys.add(dedupKey);
      try {
        const result = await this.acquisitionLock.run(lockKey, () => this.market.collect(params));
        if (result.collectionResult.status !== 'success') {
          marketFailures++;
          this.logger.warn(`Market refresh returned ${result.collectionResult.status} for ${dedupKey}`);
        } else if (result.trendResult.status === 'failed' || !result.dataLake.stored) {
          marketFailures++;
          this.logger.warn(`Market refresh was partial for ${dedupKey}: trend or raw-data persistence failed`);
        } else {
          processed++;
        }
      } catch (error: any) {
        marketFailures++;
        this.logger.warn(`Market refresh skipped for ${dedupKey}: ${error?.message || error}`);
      }
      await new Promise((resolve) => setTimeout(resolve, requestDelayMs));
    };

    // Prioritize active farmer region + registered crop pairs first (e.g., Kolar Tomato/Maize, Pune Tomato/Wheat)
    for (const pair of farmerPairs) {
      if (!pair.state || !pair.district || !pair.commodity) continue;
      await collectTarget(`market:farmer:${pair.state}:${pair.district}:${pair.commodity}`, {
        commodity: pair.commodity,
        state: pair.state,
        district: pair.district,
        limit: 50,
      });
      // Also refresh state-wide crop feed for nearby mandi visibility
      await collectTarget(`market:state-crop:${pair.state}:${pair.commodity}`, {
        commodity: pair.commodity,
        state: pair.state,
        limit: 40,
      });
    }

    for (const region of regions) {
      try {
        await this.acquisitionLock.run(`weather:${region.geographicId}:current`, () =>
          this.weather.getRegionalCurrent(region.geographicId),
        );
        processed++;
      } catch (error: any) {
        weatherFailures++;
        this.logger.warn(`Weather refresh skipped for ${region.geographicId}: ${error?.message || error}`);
      }
      for (const crop of crops) {
        await collectTarget(`market:${region.geographicId}:${crop.commodity}`, {
          commodity: crop.commodity,
          state: region.state,
          district: region.district,
          limit: 50,
        });
      }
    }
    this.logger.log(
      `Regional ingestion completed | farmerPairs=${farmerPairs.length} regions=${regions.length} commodities=${crops.length} operations=${processed} weatherFailures=${weatherFailures} marketFailures=${marketFailures}`,
    );
    return weatherFailures || marketFailures
      ? { partialFailure: `weather failures=${weatherFailures}; market failures=${marketFailures}` }
      : {};
  }
}
