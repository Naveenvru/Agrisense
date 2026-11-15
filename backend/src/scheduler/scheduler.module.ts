import { Module } from '@nestjs/common';
import { SchedulerService } from './scheduler.service';
import { TypeOrmModule } from '@nestjs/typeorm';
import { WeatherModule } from '../weather/weather.module';
import { MarketModule } from '../market/market.module';
import { IntegrationModule } from '../integrations/common/integration.module';
import { RegionalIngestionService } from './regional-ingestion.service';
import { SchedulerController } from './scheduler.controller';

/**
 * SchedulerModule
 *
 * Registers the SchedulerService for dependency injection.
 *
 * Phase 8.7: Job registration framework — NO cron execution.
 * Phase 8.8: Add ScheduleModule.forRoot() and @Cron-decorated job classes.
 *
 * Future jobs to add to providers[]:
 *   WeatherCollectorJob
 *   MarketCollectorJob
 *   DataCleanupJob
 *   ArchiveRawJob
 */
@Module({
  imports: [TypeOrmModule, WeatherModule, MarketModule, IntegrationModule],
  controllers: [SchedulerController],
  providers: [SchedulerService, RegionalIngestionService],
  exports: [SchedulerService],
})
export class SchedulerModule {}
