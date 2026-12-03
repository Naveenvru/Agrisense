import { Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { SoilIntelligenceService } from './soil-intelligence.service';

@ApiTags('Soil Intelligence')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('soil')
export class SoilIntelligenceController {
  constructor(private readonly soilIntelligenceService: SoilIntelligenceService) {}

  @Get('parcels/:parcelId/suitability')
  @ApiOperation({
    summary: 'Assess crop soil suitability from SoilGrids properties and transparent screening rules',
  })
  @ApiQuery({ name: 'cropId', required: true, description: 'Crop catalog ID' })
  async assessParcel(
    @Param('parcelId') parcelId: string,
    @Query('cropId') cropId: string,
    @Req() request: any,
  ) {
    return this.soilIntelligenceService.assessParcel(parcelId, cropId, request.user.id);
  }
}
