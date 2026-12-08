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
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import {
  IsDateString,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { SoilIntelligenceService } from './soil-intelligence.service';

export class CreateManualSoilLabDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  labName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  sourceReference?: string;

  @IsDateString()
  sampleDate: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  depthLabel?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(14)
  pH?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  sandPercent?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  clayPercent?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  siltPercent?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(25)
  organicCarbonPct?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(250)
  organicCarbonGPerKg?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(50)
  nitrogenGPerKg?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(2000)
  nitrogenKgHa?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1000)
  phosphorusKgHa?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(3000)
  potassiumKgHa?: number;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  soilTextureLabel?: string;
}

@ApiTags('Soil Intelligence')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('soil')
export class SoilIntelligenceController {
  constructor(private readonly soilIntelligenceService: SoilIntelligenceService) {}

  @Get('parcels/:parcelId/profile')
  @ApiOperation({
    summary: 'Retrieve parcel soil profile prioritizing verified manual laboratory measurements over SoilGrids estimates',
  })
  async getParcelSoilProfile(@Param('parcelId') parcelId: string, @Req() request: any) {
    return this.soilIntelligenceService.getOwnedParcelSoilProfile(parcelId, request.user.id);
  }

  @Post('parcels/:parcelId/lab-tests')
  @ApiOperation({
    summary: 'Record a manual laboratory / Soil Health Card test for an owned parcel',
  })
  async recordLabTest(
    @Param('parcelId') parcelId: string,
    @Body() dto: CreateManualSoilLabDto,
    @Req() request: any,
  ) {
    return this.soilIntelligenceService.recordManualLabMeasurement(parcelId, request.user.id, dto);
  }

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
