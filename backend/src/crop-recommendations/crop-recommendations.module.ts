import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AiModule } from '../ai/ai.module';
import { CropsModule } from '../crops/crops.module';
import { FarmerCropsModule } from '../farmer-crops/farmer-crops.module';
import { GeminiModule } from '../gemini/gemini.module';
import { GeoBoundaryModule } from '../geoboundary/geoboundary.module';
import { LandParcelsModule } from '../land-parcels/land-parcels.module';
import { MarketModule } from '../market/market.module';
import { SoilIntelligenceModule } from '../soil-intelligence/soil-intelligence.module';
import { WeatherModule } from '../weather/weather.module';
import { MlMarketSignalAdapter } from './adapters/ml-market-signal.adapter';
import {
  ClimateNormalsAdapter,
  CropHistoryAdapter,
  CropProfileAdapter,
  MarketEvidenceAdapter,
  ParcelContextAdapter,
  SoilEvidenceAdapter,
  WeatherEvidenceAdapter,
} from './adapters/service-providers.adapters';
import { CropRecommendationOrchestrator } from './crop-recommendation.orchestrator';
import { CropRecommendationsController } from './crop-recommendations.controller';
import { AgronomicEligibilityEngine } from './engines/agronomic-eligibility.engine';
import { AgronomicScoringEngine } from './engines/agronomic-scoring.engine';
import { CropRecommendationFeedback } from './entities/crop-recommendation-feedback.entity';
import { CropRecommendationItem } from './entities/crop-recommendation-item.entity';
import { CropRecommendationRun } from './entities/crop-recommendation-run.entity';
import { DistrictCropHistoryPrior } from './entities/district-crop-history-prior.entity';
import { DistrictCropHistoryAdapter } from './adapters/district-crop-history.adapter';
import { AgronomicRuleEvaluator } from './engines/agronomic-rule-evaluator';
import {
  CLIMATE_NORMALS_PROVIDER,
  CROP_HISTORY_PROVIDER,
  CROP_PROFILE_PROVIDER,
  DISTRICT_CROP_HISTORY_PROVIDER,
  MARKET_EVIDENCE_PROVIDER,
  ML_MARKET_SIGNAL_PROVIDER,
  PARCEL_CONTEXT_PROVIDER,
  SOIL_EVIDENCE_PROVIDER,
  WEATHER_EVIDENCE_PROVIDER,
} from './interfaces/evidence-providers.interface';
import { MarketOpportunityService } from './services/market-opportunity.service';
import { RecommendationExplanationService } from './services/recommendation-explanation.service';
import { EvidenceQualityValidator } from './validators/evidence-quality.validator';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      CropRecommendationRun,
      CropRecommendationItem,
      CropRecommendationFeedback,
      DistrictCropHistoryPrior,
    ]),
    LandParcelsModule,
    GeoBoundaryModule,
    CropsModule,
    FarmerCropsModule,
    SoilIntelligenceModule,
    WeatherModule,
    MarketModule,
    AiModule,
    GeminiModule,
  ],
  controllers: [CropRecommendationsController],
  providers: [
    EvidenceQualityValidator,
    AgronomicRuleEvaluator,
    AgronomicEligibilityEngine,
    AgronomicScoringEngine,
    MarketOpportunityService,
    RecommendationExplanationService,
    CropRecommendationOrchestrator,
    ParcelContextAdapter,
    CropProfileAdapter,
    CropHistoryAdapter,
    SoilEvidenceAdapter,
    ClimateNormalsAdapter,
    WeatherEvidenceAdapter,
    MarketEvidenceAdapter,
    MlMarketSignalAdapter,
    DistrictCropHistoryAdapter,
    { provide: PARCEL_CONTEXT_PROVIDER, useExisting: ParcelContextAdapter },
    { provide: CROP_PROFILE_PROVIDER, useExisting: CropProfileAdapter },
    { provide: CROP_HISTORY_PROVIDER, useExisting: CropHistoryAdapter },
    { provide: SOIL_EVIDENCE_PROVIDER, useExisting: SoilEvidenceAdapter },
    { provide: CLIMATE_NORMALS_PROVIDER, useExisting: ClimateNormalsAdapter },
    { provide: WEATHER_EVIDENCE_PROVIDER, useExisting: WeatherEvidenceAdapter },
    { provide: MARKET_EVIDENCE_PROVIDER, useExisting: MarketEvidenceAdapter },
    { provide: ML_MARKET_SIGNAL_PROVIDER, useExisting: MlMarketSignalAdapter },
    { provide: DISTRICT_CROP_HISTORY_PROVIDER, useExisting: DistrictCropHistoryAdapter },
  ],
  exports: [CropRecommendationOrchestrator],
})
export class CropRecommendationsModule {}
