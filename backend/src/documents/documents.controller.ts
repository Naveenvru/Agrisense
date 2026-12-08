import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
  UseInterceptors,
  UploadedFile,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Response } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { STORAGE_CONSTANTS } from '../storage/common/storage.constants';
import { DocumentUploadDto } from './document-upload.dto';
import { DocumentsService, UploadedDocumentFile } from './documents.service';

const uploadTempDirectory = join(tmpdir(), 'agrisense-document-uploads');
mkdirSync(uploadTempDirectory, { recursive: true, mode: 0o700 });

@ApiTags('Farmer Documents')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('documents')
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Post('upload')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', {
    dest: uploadTempDirectory,
    limits: { fileSize: STORAGE_CONSTANTS.LIMITS.MAX_PRIVATE_DOCUMENT_SIZE_BYTES, files: 1 },
  }))
  async upload(
    @UploadedFile() file: UploadedDocumentFile | undefined,
    @Body() body: DocumentUploadDto,
    @Req() req: any,
  ) {
    return this.documents.upload(file, String(req.user.id), String(req.user.role), body.category);
  }

  @Get()
  async list(@Req() req: any, @Query('page') page?: string, @Query('pageSize') pageSize?: string) {
    return this.documents.list(String(req.user.id), page, pageSize);
  }

  @Get(':id/status')
  async status(@Param('id') id: string, @Req() req: any) {
    return this.documents.status(id, String(req.user.id));
  }

  @Get(':id/download')
  async download(@Param('id') id: string, @Req() req: any, @Res() res: Response) {
    const { document, bytes } = await this.documents.download(id, String(req.user.id));
    const filename = this.safeDownloadFilename(document.originalFilename);
    res.setHeader('Content-Type', document.mimeType);
    res.setHeader('Content-Length', String(bytes.length));
    res.setHeader('Content-Disposition', `attachment; filename="document${this.safeExtension(filename)}"; filename*=UTF-8''${encodeURIComponent(filename)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.end(bytes);
  }

  @Post(':id/reprocess')
  async reprocess(@Param('id') id: string, @Req() req: any) {
    return this.documents.requestReprocess(id, String(req.user.id));
  }

  @Delete(':id')
  async remove(@Param('id') id: string, @Req() req: any) {
    return this.documents.requestDelete(id, String(req.user.id));
  }

  private safeDownloadFilename(value: string): string {
    const cleaned = String(value ?? 'farmer-document')
      .replace(/[\\/]+/g, '_')
      .replace(/[\u0000-\u001f\u007f";]/g, '_')
      .trim()
      .slice(0, 200);
    if (!cleaned || cleaned === '.' || cleaned === '..') throw new BadRequestException('Document filename is invalid.');
    return cleaned;
  }

  private safeExtension(filename: string): string {
    const extension = filename.includes('.') ? filename.slice(filename.lastIndexOf('.')).toLowerCase() : '';
    return ['.pdf', '.jpg', '.jpeg', '.png', '.txt'].includes(extension) ? extension : '';
  }
}
