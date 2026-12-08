import { randomUUID } from 'crypto';
import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, HttpStatus, NotFoundException, Optional, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { UserSettings } from '../settings/user-settings.entity';
import { FarmerCrop } from '../farmer-crops/farmer-crop.entity';
import { EventBusService } from '../common/events/event-bus.service';
import { AiGatewayService } from './ai-gateway.service';
import { AiChatDto } from './dto/chat.dto';
import { DetectDiseaseDto } from './dto/detect-disease.dto';
import { AiMlServiceClient, ForecastRequestDto } from './ai-ml-service.client';
import { ApplicationChatService } from './application-chat.service';

@ApiTags('AI Gateway')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('ai')
export class AiController {
  constructor(
    private readonly ai: AiGatewayService,
    private readonly aiMlClient: AiMlServiceClient,
    private readonly applicationChat: ApplicationChatService,
    @InjectRepository(UserSettings) private readonly settings: Repository<UserSettings>,
    @Optional() @InjectRepository(FarmerCrop) private readonly farmerCrops?: Repository<FarmerCrop>,
    @Optional() private readonly eventBus?: EventBusService,
  ) {}

  @Get('health')
  @ApiOperation({ summary: 'Check status of AI Gateway and FastAPI ML microservice' })
  async getHealth() {
    return this.aiMlClient.checkHealth();
  }

  private async resolveConsent(userId: string): Promise<{ aiEnabled: boolean; personalizationEnabled: boolean }> {
    if (!this.settings || typeof this.settings.findOne !== 'function') {
      return { aiEnabled: true, personalizationEnabled: false };
    }
    const settings = await this.settings.findOne({ where: { userId } });
    if (settings && settings.aiAssistanceEnabled === false) {
      throw new ForbiddenException('AI assistance is turned off. Enable it in Settings > AI Preferences to continue.');
    }
    if (!settings) {
      throw new ForbiddenException('AI assistance consent has not been enabled. Enable it in Settings > AI Preferences to continue.');
    }
    return {
      aiEnabled: Boolean(settings.aiAssistanceEnabled),
      personalizationEnabled: Boolean(settings.personalizedRecommendationsEnabled),
    };
  }

  @Post('chat')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Chat with AgriSense AI and retrieve verified commodity data when available' })
  async chat(@Req() req: any, @Body() dto: AiChatDto) {
    const consent = await this.resolveConsent(req.user.id);
    const data = await this.applicationChat.answer(req.user.id, dto.prompt, undefined, {
      conversationId: dto.conversationId,
      includePersonalContext: consent.personalizationEnabled,
      userRole: req.user.role,
    });
    return { success: true, data };
  }

  @Post('forecast')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Retrieve multi-horizon machine learning price forecast from Python ML service' })
  async forecast(@Req() req: any, @Body() dto: ForecastRequestDto) {
    await this.resolveConsent(req.user.id);
    const data = await this.aiMlClient.getForecast(dto);
    return { success: true, data };
  }

  @Post('rag/query')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Query verified ICAR / agronomic documents via ChromaDB vector store' })
  async queryRag(@Req() req: any, @Body() body: { query: string; cropFilter?: string; nResults?: number }) {
    await this.resolveConsent(req.user.id);
    const data = await this.aiMlClient.searchRag(body.query, body.nResults ?? 3, body.cropFilter, undefined, undefined, {
      userId: req.user.id,
      userRole: req.user.role,
    });
    return { success: true, data };
  }

  @Post('disease/detect')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Run EfficientNet-B4 foliar symptom classification and Grad-CAM on uploaded leaf' })
  async detectDisease(@Req() req: any, @Body() dto: DetectDiseaseDto) {
    await this.resolveConsent(req.user.id);
    let resolvedCropName = dto.cropName?.trim() || undefined;
    if (dto.farmerCropId && this.farmerCrops && typeof this.farmerCrops.findOne === 'function') {
      const fc = await this.farmerCrops.findOne({
        where: { id: dto.farmerCropId },
        relations: { parcel: { farmerProfile: true }, crop: true },
      });
      if (!fc) {
        throw new NotFoundException(`Farmer crop #${dto.farmerCropId} not found.`);
      }
      if (req.user?.role !== 'admin' && fc.parcel?.farmerProfile?.userId !== req.user.id) {
        throw new ForbiddenException('Not authorized to analyze images for this farmer crop.');
      }
      if (!resolvedCropName && fc.crop?.cropName) {
        resolvedCropName = fc.crop.cropName;
      }
    }
    const data = await this.aiMlClient.predictDisease(
      dto.imageBase64,
      resolvedCropName,
      dto.generateGradcam ?? true,
    );
    if (this.eventBus) {
      await this.eventBus.publish({
        type: 'disease.detected',
        id: randomUUID(),
        source: 'AiController',
        occurredAt: new Date(),
        version: 1,
        payload: {
          userId: req.user.id,
          farmerCropId: dto.farmerCropId,
          cropName: resolvedCropName,
          prediction: data,
        },
      });
    }
    return { success: true, data };
  }

  // --- Offline Multilingual RAG Endpoints (Phase 7 & 8) ---

  @Post('rag/chat')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Conversational RAG query grounded in unified ChromaDB with citations' })
  async chatRag(@Req() req: any, @Body() body: { message: string; conversationId?: string; history?: any[]; cropFilter?: string; categoryFilter?: string; language?: string }) {
    const consent = await this.resolveConsent(req.user.id);
    const data = await this.applicationChat.answer(req.user.id, body.message, undefined, {
      conversationId: body.conversationId,
      includePersonalContext: consent.personalizationEnabled,
      cropFilter: body.cropFilter,
      categoryFilter: body.categoryFilter,
      language: body.language,
      userRole: req.user.role,
    });
    return { success: true, data };
  }

  @Post('rag/search')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Raw semantic vector search across unified KB' })
  async searchRag(@Req() req: any, @Body() body: { query: string; nResults?: number; cropFilter?: string; categoryFilter?: string; languageFilter?: string }) {
    await this.resolveConsent(req.user.id);
    const data = await this.aiMlClient.searchRag(body.query, body.nResults, body.cropFilter, body.categoryFilter, body.languageFilter, {
      userId: req.user.id,
      userRole: req.user.role,
    });
    return { success: true, data };
  }

  @UseGuards(RolesGuard)
  @Roles('admin')
  @Post('rag/ingest')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Ingest agronomic text documents into agrisense_bge_m3_v1 collection' })
  async ingestRag(@Req() req: any, @Body() body: { title: string; content: string; publisher?: string; sourceUrl?: string; crop?: string; category?: string; language?: string }) {
    const data = await this.aiMlClient.ingestRag(body, { userId: req.user.id, userRole: req.user.role });
    return { success: true, data };
  }

  @Get('rag/health')
  @ApiOperation({ summary: 'Check health of BGE-M3 ChromaDB, memory profile, and local LLM' })
  async getRagHealth() {
    return this.aiMlClient.getRagHealth();
  }

  @Get('rag/models')
  @ApiOperation({ summary: 'Get details of loaded BGE-M3 embedding model and local LLM' })
  async getRagModels() {
    return this.aiMlClient.getRagModels();
  }

  @Get('rag/languages')
  @ApiOperation({ summary: 'Get supported Indian languages in AgriSense RAG' })
  async getRagLanguages() {
    return this.aiMlClient.getRagLanguages();
  }

  @Delete('rag/conversations/:id')
  @ApiOperation({ summary: 'Clear conversation memory session' })
  async deleteRagConversation(@Param('id') id: string, @Req() req: any) {
    return this.aiMlClient.deleteRagConversation(id, req.user.id, req.user.role);
  }

  @Delete('conversations/:id')
  @ApiOperation({ summary: 'Clear AI conversation memory session' })
  async deleteConversation(@Param('id') id: string, @Req() req: any) {
    return this.deleteRagConversation(id, req);
  }
}
