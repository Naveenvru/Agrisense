import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';
import { CropOutcomeStatus } from '../../crop-recommendations/entities/crop-cycle-outcome.entity';

export class RecordCropOutcomeDto {
  @ApiProperty({ enum: ['harvested', 'failed', 'abandoned'] })
  @IsEnum(['harvested', 'failed', 'abandoned'])
  cropOutcomeStatus: CropOutcomeStatus;

  @ApiPropertyOptional({ description: 'Verified yield in kilograms' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  actualYieldKg?: number;

  @ApiPropertyOptional({ description: 'Failure reason if crop failed/abandoned' })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  failureReason?: string;

  @ApiPropertyOptional({ description: 'Total input cost in INR' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  inputCostInr?: number;

  @ApiPropertyOptional({ description: 'Total gross revenue in INR' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  grossRevenueInr?: number;

  @ApiPropertyOptional({ description: 'Associated recommendation run UUID' })
  @IsOptional()
  @IsUUID()
  recommendationRunId?: string;

  @ApiPropertyOptional({ description: 'Associated recommendation item ID' })
  @IsOptional()
  @IsString()
  recommendationItemId?: string;

  @ApiPropertyOptional({ description: 'Whether Soil Health Card was verified' })
  @IsOptional()
  @IsBoolean()
  soilHealthCardVerified?: boolean;

  @ApiPropertyOptional({ description: 'Farmer post-cycle notes' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  farmerNotes?: string;
}
