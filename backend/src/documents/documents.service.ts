import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, readFile, unlink } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { Not, Repository } from 'typeorm';
import { StorageService } from '../storage/common/storage.service';
import { StorageRegistry } from '../storage/common/storage.registry';
import { STORAGE_CONSTANTS } from '../storage/common/storage.constants';
import {
  FarmerDocument,
  FarmerDocumentCategory,
  FarmerDocumentStatus,
} from './farmer-document.entity';

export interface UploadedDocumentFile {
  path: string;
  originalname: string;
  mimetype: string;
  size: number;
}

const HARD_UPLOAD_LIMIT = STORAGE_CONSTANTS.LIMITS.MAX_PRIVATE_DOCUMENT_SIZE_BYTES;
const ALLOWED_DOCUMENT_CATEGORIES = new Set(Object.values(FarmerDocumentCategory));

@Injectable()
export class DocumentsService {
  private readonly logger = new Logger(DocumentsService.name);

  constructor(
    @InjectRepository(FarmerDocument)
    private readonly documents: Repository<FarmerDocument>,
    private readonly storage: StorageService,
    private readonly storageRegistry: StorageRegistry,
  ) {}

  async upload(
    file: UploadedDocumentFile | undefined,
    farmerId: string,
    role: string,
    category?: FarmerDocumentCategory,
  ) {
    if (role !== 'farmer') throw new ForbiddenException('Only farmer accounts can upload private documents.');
    if (!farmerId) throw new ForbiddenException('Authenticated farmer identity is required.');
    if (!file?.path) throw new BadRequestException('Choose a supported document to upload.');

    try {
      const maxBytes = this.getMaxUploadBytes();
      const stat = await lstat(file.path);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new BadRequestException('The uploaded document could not be validated.');
      if (stat.size <= 0) throw new BadRequestException('Empty documents are not supported.');
      if (stat.size > maxBytes || stat.size !== file.size) throw new BadRequestException('The document is empty or exceeds the upload size limit.');

      const bytes = await readFile(file.path);
      const originalFilename = this.safeOriginalFilename(file.originalname);
      const detected = this.detectSupportedType(originalFilename, file.mimetype, bytes);
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      if (category && !ALLOWED_DOCUMENT_CATEGORIES.has(category)) throw new BadRequestException('Choose a supported document category.');

      const duplicate = await this.documents.findOne({
        where: {
          farmerId,
          contentSha256: sha256,
          processingStatus: this.notDeletedCondition(),
        },
      });
      if (duplicate) throw new ConflictException({
        message: 'This document is already in your library.',
        documentId: duplicate.id,
      });

      const id = randomUUID();
      const storageKey = `${id}${detected.extension}`;
      const providerName = this.storageRegistry.getDefault()?.providerName ?? STORAGE_CONSTANTS.PROVIDERS.LOCAL;
      const location = {
        tier: STORAGE_CONSTANTS.TIERS.RAW,
        domain: STORAGE_CONSTANTS.DOMAINS.DOCUMENTS,
        filename: storageKey,
      } as const;
      const saved = await this.storage.save(location, bytes, {
        private: true,
        mimeType: detected.mimeType,
        tags: { source: 'farmer_document', documentId: id },
      }, providerName);
      if (!saved.success) {
        throw new ServiceUnavailableException('Document storage is temporarily unavailable. Please try again.');
      }

      try {
        const document = this.documents.create({
          id,
          farmerId,
          originalFilename,
          storageProvider: providerName,
          storageKey,
          mimeType: detected.mimeType,
          fileSizeBytes: String(bytes.length),
          contentSha256: sha256,
          category: category ?? FarmerDocumentCategory.OTHER,
          processingStatus: FarmerDocumentStatus.UPLOADED,
          extractionStatus: 'PENDING',
          ocrStatus: 'PENDING',
          indexingStatus: 'PENDING',
          ocrUsed: false,
          extractionWarnings: [],
          failedPages: [],
          metadataVersion: 1,
          processingAttempts: 0,
          deletionAttempts: 0,
        });
        const stored = await this.documents.save(document);
        return this.toSafeDocument(stored);
      } catch (error: any) {
        const removed = await this.storage.delete(location, providerName);
        if (!removed.success) this.logger.error(`Orphan cleanup failed for document ${id}; provider=${providerName}`);
        if (error?.code === '23505') throw new ConflictException('This document is already in your library.');
        throw error;
      }
    } catch (error: any) {
      if (error?.status && Number.isInteger(error.status)) throw error;
      this.logger.warn(`Farmer document upload failed (${error?.code ?? error?.name ?? 'Error'}).`);
      throw new ServiceUnavailableException('The document could not be uploaded. Please try again.');
    } finally {
      await unlink(file.path).catch(() => undefined);
    }
  }

  async list(farmerId: string, pageValue: string | undefined, pageSizeValue: string | undefined) {
    const page = this.parsePage(pageValue, 1, 1_000_000);
    const pageSize = this.parsePage(pageSizeValue, 20, 100);
    const [rows, total] = await this.documents.findAndCount({
      where: { farmerId, processingStatus: this.notDeletedCondition() },
      order: { createdAt: 'DESC', id: 'DESC' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    });
    return { items: rows.map((row) => this.toSafeDocument(row)), page, pageSize, total };
  }

  async getOwned(documentId: string, farmerId: string): Promise<FarmerDocument> {
    const document = await this.documents.findOne({
      where: { id: documentId, farmerId, processingStatus: this.notDeletedCondition() },
    });
    if (!document) throw new NotFoundException('Document was not found.');
    return document;
  }

  async status(documentId: string, farmerId: string) {
    return this.toSafeDocument(await this.getOwned(documentId, farmerId));
  }

  async download(documentId: string, farmerId: string): Promise<{ document: FarmerDocument; bytes: Buffer }> {
    const document = await this.getOwned(documentId, farmerId);
    if (document.processingStatus === FarmerDocumentStatus.DELETING) {
      throw new NotFoundException('Document content is unavailable.');
    }
    if (!document.storageKey) throw new NotFoundException('Document content is unavailable.');
    const result = await this.storage.read(this.location(document), { encoding: null }, document.storageProvider);
    if (!result.success || !Buffer.isBuffer(result.data)) {
      throw new NotFoundException('Document content is unavailable.');
    }
    return { document, bytes: result.data };
  }

  async requestDelete(documentId: string, farmerId: string) {
    const document = await this.getOwned(documentId, farmerId);
    if (document.processingStatus === FarmerDocumentStatus.DELETING) return this.toSafeDocument(document);
    document.processingStatus = FarmerDocumentStatus.DELETING;
    document.deletionNextAttemptAt = new Date();
    document.lastErrorCode = null;
    return this.toSafeDocument(await this.documents.save(document));
  }

  async requestReprocess(documentId: string, farmerId: string) {
    const document = await this.getOwned(documentId, farmerId);
    if (document.processingStatus === FarmerDocumentStatus.DELETING) {
      throw new ConflictException('A document being deleted cannot be reprocessed.');
    }
    if (document.processingStatus === FarmerDocumentStatus.QUARANTINED && !this.privateRagActivationEnabled()) {
      throw new ConflictException('Private document indexing is paused pending A10-04 tenant-isolation verification.');
    }
    document.processingStatus = FarmerDocumentStatus.UPLOADED;
    document.extractionStatus = 'PENDING';
    document.ocrStatus = 'PENDING';
    document.indexingStatus = 'PENDING';
    document.processingAttempts = 0;
    document.nextAttemptAt = new Date();
    document.processingLeaseUntil = null;
    document.lastErrorCode = null;
    return this.toSafeDocument(await this.documents.save(document));
  }

  location(document: FarmerDocument) {
    const extension = extname(document.storageKey ?? '');
    if (!document.storageKey || !/^[a-f0-9-]{36}\.(pdf|jpg|png|txt)$/i.test(document.storageKey)) {
      throw new NotFoundException('Document content is unavailable.');
    }
    return {
      tier: STORAGE_CONSTANTS.TIERS.RAW,
      domain: STORAGE_CONSTANTS.DOMAINS.DOCUMENTS,
      filename: `${document.id}${extension}`,
    } as const;
  }

  private getMaxUploadBytes(): number {
    const configured = Number(process.env.DOCUMENT_MAX_UPLOAD_BYTES);
    if (!Number.isSafeInteger(configured) || configured < 1) return HARD_UPLOAD_LIMIT;
    return Math.min(configured, HARD_UPLOAD_LIMIT);
  }

  private safeOriginalFilename(value: string): string {
    const crossPlatformBase = basename(String(value ?? '').replace(/[\\/]+/g, '/'));
    const cleaned = crossPlatformBase.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 255);
    return cleaned || 'farmer-document';
  }

  private detectSupportedType(filename: string, suppliedMime: string, bytes: Buffer) {
    const extension = extname(filename).toLowerCase();
    const mime = String(suppliedMime || '').toLowerCase().split(';')[0].trim();
    if (extension === '.pdf' && mime === 'application/pdf' && bytes.subarray(0, 5).toString('ascii') === '%PDF-') {
      return { extension, mimeType: 'application/pdf' };
    }
    if (['.jpg', '.jpeg'].includes(extension) && mime === 'image/jpeg' && bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return { extension: '.jpg', mimeType: 'image/jpeg' };
    }
    if (extension === '.png' && mime === 'image/png' && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
      return { extension, mimeType: 'image/png' };
    }
    if (extension === '.txt' && ['text/plain', 'application/octet-stream'].includes(mime)) {
      let text = '';
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
      catch { throw new BadRequestException('Text files must be valid UTF-8.'); }
      if (text.includes('\0') || !text.trim()) throw new BadRequestException('The text file is empty or invalid.');
      const controls = [...text].filter((char) => /[\u0001-\u0008\u000b\u000c\u000e-\u001f]/.test(char)).length;
      if (controls / Math.max(text.length, 1) > 0.01) throw new BadRequestException('The uploaded file is not a supported text document.');
      return { extension, mimeType: 'text/plain' };
    }
    throw new BadRequestException('Supported documents are PDF, JPG, PNG, and UTF-8 TXT files with valid file contents.');
  }

  private parsePage(value: string | undefined, fallback: number, max: number): number {
    if (value === undefined) return fallback;
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < 1) throw new BadRequestException('Pagination values must be positive integers.');
    return Math.min(parsed, max);
  }

  private notDeletedCondition() {
    // A string condition avoids exposing tombstoned documents while retaining their audit rows.
    return Not(FarmerDocumentStatus.DELETED);
  }

  private toSafeDocument(document: FarmerDocument) {
    const status = document.processingStatus;
    const statusMessage = status === FarmerDocumentStatus.QUARANTINED
      ? 'The document is stored and extracted. Private indexing is paused pending tenant-isolation verification.'
      : status === FarmerDocumentStatus.DELETING
        ? 'Deletion is pending. Content remains unavailable while storage and indexed chunks are removed.'
      : status === FarmerDocumentStatus.FAILED
        ? this.safeFailureMessage(document.lastErrorCode)
        : undefined;
    return {
      id: document.id,
      originalFilename: document.originalFilename,
      mimeType: document.mimeType,
      fileSizeBytes: Number(document.fileSizeBytes),
      category: document.category,
      status,
      extractionStatus: document.extractionStatus,
      ocrStatus: document.ocrStatus,
      indexingStatus: document.indexingStatus,
      pageCount: document.pageCount,
      extractedCharacterCount: document.extractedCharacterCount,
      ocrUsed: document.ocrUsed,
      ocrConfidence: document.ocrConfidence === null ? null : Number(document.ocrConfidence),
      extractionWarnings: document.extractionWarnings ?? [],
      failedPages: document.failedPages ?? [],
      errorMessage: statusMessage,
      createdAt: document.createdAt,
      updatedAt: document.updatedAt,
      deletedAt: document.deletedAt,
      canDownload: Boolean(document.storageKey) && status !== FarmerDocumentStatus.DELETING,
      canReprocess: [FarmerDocumentStatus.FAILED, FarmerDocumentStatus.READY].includes(status)
        || (status === FarmerDocumentStatus.QUARANTINED && this.privateRagActivationEnabled()),
    };
  }

  private safeFailureMessage(errorCode: string | null): string {
    const messages: Record<string, string> = {
      ocr_provider_unavailable: 'OCR is not configured on this server. The file remains stored and can be retried after OCR is configured.',
      extraction_provider_unavailable: 'PDF text extraction is not installed on this server. The file remains stored and can be retried after extraction support is configured.',
      extraction_empty: 'No readable text was found. Check the file and try a clearer scan.',
      unsupported_or_corrupt: 'The document could not be read. Upload a valid PDF, image, or UTF-8 text file.',
      ai_service_unavailable: 'Document processing is temporarily unavailable. You can retry later.',
      indexing_failed: 'The document could not be indexed. It is not available to AI chat.',
      processing_interrupted: 'Document processing stopped unexpectedly and can be retried.',
      processing_failed: 'Document processing failed and can be retried.',
    };
    return messages[errorCode ?? ''] ?? messages.processing_failed;
  }

  isPrivateRagEnabled(): boolean {
    return this.privateRagActivationEnabled();
  }

  private privateRagActivationEnabled(): boolean {
    return process.env.PRIVATE_DOCUMENT_RAG_ENABLED === 'true'
      && process.env.AGRISENSE_A10_04_TENANT_ISOLATION_VERIFIED === 'true';
  }
}
