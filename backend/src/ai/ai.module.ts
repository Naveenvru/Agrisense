import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UserSettings } from '../settings/user-settings.entity';
import { MarketModule } from '../market/market.module';
import { AiController } from './ai.controller';
import { AiGatewayService } from './ai-gateway.service';
import { CommodityMcpClient } from './mcp/commodity-mcp.client';
import { OpenAiService } from './openai.service';
import { IntentRouterService } from './routing/intent-router.service';
import { AiMlServiceClient } from './ai-ml-service.client';
import { ApplicationChatService } from './application-chat.service';
import { User } from '../users/user.entity';
import { FarmerProfile } from '../farmer-profiles/farmer-profile.entity';
import { FarmerCrop } from '../farmer-crops/farmer-crop.entity';
import { CalendarEvent } from '../calendar/calendar-event.entity';
import { GeminiModule } from '../gemini/gemini.module';
import { CalendarModule } from '../calendar/calendar.module';
import { MongodbModule } from '../mongodb/mongodb.module';

@Module({
  imports: [TypeOrmModule.forFeature([UserSettings, User, FarmerProfile, FarmerCrop, CalendarEvent]), MarketModule, GeminiModule, CalendarModule, MongodbModule],
  controllers: [AiController],
  providers: [AiGatewayService, CommodityMcpClient, OpenAiService, IntentRouterService, AiMlServiceClient, ApplicationChatService],
  exports: [AiMlServiceClient],
})
export class AiModule {}
