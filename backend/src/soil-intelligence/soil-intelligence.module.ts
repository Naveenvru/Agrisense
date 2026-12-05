import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Crop } from '../crops/crop.entity';
import { IntegrationModule } from '../integrations/common/integration.module';
import { SoilIntelligenceController } from './soil-intelligence.controller';
import { SoilGridsClient } from './soilgrids.client';
import { SoilIntelligenceService } from './soil-intelligence.service';
import { SoilSuitabilityEngine } from './soil-suitability.engine';
import { SoilHealthCardFallbackProvider } from './soil-provider.abstraction';

@Module({
  imports: [TypeOrmModule.forFeature([Crop]), IntegrationModule],
  controllers: [SoilIntelligenceController],
  providers: [
    SoilGridsClient,
    SoilHealthCardFallbackProvider,
    SoilSuitabilityEngine,
    SoilIntelligenceService,
  ],
  exports: [SoilIntelligenceService],
})
export class SoilIntelligenceModule {}
