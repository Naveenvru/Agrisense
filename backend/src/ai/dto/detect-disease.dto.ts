import { IsBoolean, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class DetectDiseaseDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(15_000_000)
  imageBase64!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  cropName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  farmerCropId?: string;

  @IsOptional()
  @IsBoolean()
  generateGradcam?: boolean;
}
