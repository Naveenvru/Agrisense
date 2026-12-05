import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export class SoilHealthCardDto {
  @ApiPropertyOptional({ description: 'Lab-measured soil pH (0-14)', example: 6.4 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(14)
  pH?: number;

  @ApiPropertyOptional({ description: 'Lab-measured organic carbon (%)', example: 0.72 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(25)
  organicCarbonPct?: number;

  @ApiPropertyOptional({ description: 'Soil texture / type observed by farmer or lab', example: 'Red Loamy' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  soilType?: string;

  @ApiPropertyOptional({ description: 'Soil testing laboratory or Soil Health Card reference' })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  labName?: string;

  @ApiPropertyOptional({ description: 'ISO date when soil sample was collected', example: '2026-10-15' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  sampledAt?: string;

  @ApiPropertyOptional({ description: 'Lab-measured available Nitrogen (kg/ha)' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(2000)
  nitrogenKgHa?: number;

  @ApiPropertyOptional({ description: 'Lab-measured available Phosphorus (kg/ha)' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1000)
  phosphorusKgHa?: number;

  @ApiPropertyOptional({ description: 'Lab-measured available Potassium (kg/ha)' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(3000)
  potassiumKgHa?: number;
}

export class AnalyzeCropRecommendationDto {
  @ApiProperty({ description: 'Owned land parcel ID', example: '1' })
  @IsString()
  parcelId: string;

  @ApiPropertyOptional({
    enum: ['Kharif', 'Rabi', 'Summer', 'Year-round'],
    default: 'Kharif',
  })
  @IsOptional()
  @IsEnum(['Kharif', 'Rabi', 'Summer', 'Year-round'])
  season?: 'Kharif' | 'Rabi' | 'Summer' | 'Year-round';

  @ApiPropertyOptional({ description: 'Planned sowing month (1=Jan .. 12=Dec)', minimum: 1, maximum: 12 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(12)
  sowingMonth?: number;

  @ApiPropertyOptional({ description: 'Irrigation availability override for scenario planning' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  irrigationTypeOverride?: string;

  @ApiPropertyOptional({ description: 'Farmer explanation language preference', enum: ['en', 'kn'], default: 'en' })
  @IsOptional()
  @IsEnum(['en', 'kn'])
  language?: 'en' | 'kn';

  @ApiPropertyOptional({ description: 'Include short-term (1-30 day) APMC ML spot signal when R² >= 0.30', default: true })
  @IsOptional()
  @IsBoolean()
  includeMarketSignals?: boolean;

  @ApiPropertyOptional({ type: SoilHealthCardDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => SoilHealthCardDto)
  soilHealthCard?: SoilHealthCardDto;
}

export class CropRecommendationFeedbackDto {
  @ApiProperty({ description: 'Crop ID from the recommendation run' })
  @IsString()
  cropId: string;

  @ApiPropertyOptional({ description: 'Recommendation item ID if known' })
  @IsOptional()
  @IsString()
  recommendationItemId?: string;

  @ApiProperty({ enum: ['accepted', 'rejected', 'modified', 'deferred'] })
  @IsEnum(['accepted', 'rejected', 'modified', 'deferred'])
  decisionStatus: 'accepted' | 'rejected' | 'modified' | 'deferred';

  @ApiPropertyOptional({ description: 'Reason or rejection note (e.g. water shortage, seed unavailability)' })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  decisionReason?: string;

  @ApiPropertyOptional({ description: 'Additional farmer notes' })
  @IsOptional()
  @IsString()
  @MaxLength(1500)
  farmerNotes?: string;

  @ApiPropertyOptional({ description: 'Actual crop planted by the farmer (not verified ground truth)' })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  actualCropPlanted?: string;

  @ApiPropertyOptional({ description: 'Actual sowing date (ISO YYYY-MM-DD)' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  sowingDate?: string;

  @ApiPropertyOptional({ description: 'Farmer-reported harvest outcome summary' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  harvestOutcomeSummary?: string;
}

export class QueryRecommendationHistoryDto {
  @ApiPropertyOptional({ description: 'Filter history to a specific parcel ID' })
  @IsOptional()
  @IsString()
  parcelId?: string;

  @ApiPropertyOptional({ description: 'Maximum runs to return', default: 15 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}
