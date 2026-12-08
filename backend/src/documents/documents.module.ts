import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AiModule } from '../ai/ai.module';
import { StorageModule } from '../storage/common/storage.module';
import { DocumentsController } from './documents.controller';
import { DocumentProcessingService } from './document-processing.service';
import { FarmerDocument } from './farmer-document.entity';
import { DocumentsService } from './documents.service';

@Module({
  imports: [TypeOrmModule.forFeature([FarmerDocument]), StorageModule, AiModule],
  controllers: [DocumentsController],
  providers: [DocumentsService, DocumentProcessingService],
  exports: [DocumentsService],
})
export class DocumentsModule {}
