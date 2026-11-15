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

  private async refresh(): Promise<void> {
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
    let processed = 0;
    for (const region of regions) {
      try {
        await this.acquisitionLock.run(`weather:${region.geographicId}:current`, () =>
          this.weather.getRegionalCurrent(region.geographicId),
        );
        processed++;
      } catch (error: any) {
        this.logger.warn(`Weather refresh skipped for ${region.geographicId}: ${error?.message || error}`);
      }
      for (const crop of crops) {
        try {
          await this.acquisitionLock.run(
            `market:${region.geographicId}:${crop.commodity}`,
            () => this.market.collect({
              commodity: crop.commodity,
              state: region.state,
              district: region.district,
              limit: 50,
            }),
          );
          processed++;
        } catch (error: any) {
          this.logger.warn(`Market refresh skipped for ${region.geographicId}/${crop.commodity}: ${error?.message || error}`);
        }
      }
    }
    this.logger.log(`Regional ingestion completed | regions=${regions.length} commodities=${crops.length} operations=${processed}`);
  }
}
