import { IsEnum, IsOptional } from 'class-validator';
import { FarmerDocumentCategory } from './farmer-document.entity';

export class DocumentUploadDto {
  @IsOptional()
  @IsEnum(FarmerDocumentCategory)
  category?: FarmerDocumentCategory;
}
