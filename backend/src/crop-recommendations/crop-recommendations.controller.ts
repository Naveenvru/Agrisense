import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CropRecommendationOrchestrator } from './crop-recommendation.orchestrator';
import {
  AnalyzeCropRecommendationDto,
  CropRecommendationFeedbackDto,
  QueryRecommendationHistoryDto,
} from './dto/crop-recommendation.dto';

@ApiTags('Crop Recommendations')
@ApiBearerAuth()
@Controller('crop-recommendations')
@UseGuards(JwtAuthGuard)
export class CropRecommendationsController {
  constructor(private readonly orchestrator: CropRecommendationOrchestrator) {}

  @ApiOperation({
    summary: 'Run deterministic rules-first crop recommendation analysis for an owned land parcel',
  })
  @Post()
  async recommend(@Req() req: any, @Body() dto: AnalyzeCropRecommendationDto) {
    const data = await this.orchestrator.analyzeParcel(req.user.id, dto);
    return {
      message: data.abstained
        ? 'Crop recommendation abstained due to missing essential inputs or unmet constraints'
        : 'Crop recommendation analysis completed',
      data,
    };
  }

  @ApiOperation({
    summary: 'Run hybrid agronomic crop recommendation analysis for an owned land parcel',
  })
  @Post('analyze')
  async analyze(@Req() req: any, @Body() dto: AnalyzeCropRecommendationDto) {
    const data = await this.orchestrator.analyzeParcel(req.user.id, dto);
    return {
      message: data.abstained
        ? 'Crop recommendation abstained due to missing essential inputs or unmet constraints'
        : 'Crop recommendation analysis completed',
      data,
    };
  }

  @ApiOperation({ summary: 'List historical recommendation runs for the authenticated farmer' })
  @Get('history')
  async getHistory(@Req() req: any, @Query() query: QueryRecommendationHistoryDto) {
    const data = await this.orchestrator.getHistory(
      req.user.id,
      query.parcelId,
      query.limit ?? 15,
    );
    return {
      message: 'Crop recommendation history retrieved',
      data,
    };
  }

  @ApiOperation({ summary: 'Retrieve full immutable snapshot of a specific recommendation run' })
  @ApiParam({ name: 'runId', description: 'UUID of the recommendation run' })
  @Get(':runId')
  async getRun(@Req() req: any, @Param('runId') runId: string) {
    const data = await this.orchestrator.getRun(runId, req.user.id);
    return {
      message: 'Crop recommendation run retrieved',
      data,
    };
  }

  @ApiOperation({
    summary: 'Record farmer decision acceptance/rejection feedback (separate from harvest outcome)',
  })
  @ApiParam({ name: 'runId', description: 'UUID of the recommendation run' })
  @Post(':runId/feedback')
  async submitFeedback(
    @Req() req: any,
    @Param('runId') runId: string,
    @Body() dto: CropRecommendationFeedbackDto,
  ) {
    const data = await this.orchestrator.submitFeedback(runId, req.user.id, dto);
    return {
      message: 'Recommendation decision feedback recorded',
      data,
    };
  }
}
