import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AiMlServiceClient } from '../ai/ai-ml-service.client';
import { StorageService } from '../storage/common/storage.service';
import { FarmerDocument, FarmerDocumentStatus } from './farmer-document.entity';
import { DocumentsService } from './documents.service';

const MAX_PROCESSING_ATTEMPTS = 4;
const PROCESSING_LEASE_MINUTES = 30;
const IN_FLIGHT_STATUSES = "'VALIDATING','EXTRACTING','OCR_PROCESSING','CHUNKING','EMBEDDING','INDEXING'";

@Injectable()
export class DocumentProcessingService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DocumentProcessingService.name);
  private timer: NodeJS.Timeout | undefined;
  private active = false;

  constructor(
    @InjectRepository(FarmerDocument)
    private readonly documents: Repository<FarmerDocument>,
    private readonly storage: StorageService,
    private readonly aiMl: AiMlServiceClient,
    private readonly documentApi: DocumentsService,
  ) {}

  onModuleInit(): void {
    if (process.env.DOCUMENT_PROCESSOR_ENABLED === 'false') return;
    this.timer = setInterval(() => { void this.runOne(); }, 2_000);
    this.timer.unref?.();
    void this.runOne();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Public for deterministic worker tests; production also polls from onModuleInit. */
  async runOne(): Promise<boolean> {
    if (this.active) return false;
    this.active = true;
    try {
      const deleting = await this.claimDeletion();
      if (deleting) {
        await this.processDeletion(deleting);
        return true;
      }
      const document = await this.claimProcessing();
      if (!document) return false;
      await this.processDocument(document);
      return true;
    } catch (error) {
      this.logger.warn(`Document worker cycle failed (${this.errorClass(error)}).`);
      return false;
    } finally {
      this.active = false;
    }
  }

  private async claimProcessing(): Promise<FarmerDocument | null> {
    await this.documents.query(
      `UPDATE farmer_documents
       SET processing_status = 'FAILED',
           processing_lease_until = NULL,
           next_attempt_at = NULL,
           last_error_code = 'processing_interrupted',
           extraction_status = CASE
             WHEN processing_status IN ('VALIDATING','EXTRACTING','OCR_PROCESSING') THEN 'FAILED'
             ELSE extraction_status END,
           ocr_status = CASE WHEN processing_status = 'OCR_PROCESSING' THEN 'FAILED' ELSE ocr_status END,
           indexing_status = CASE
             WHEN processing_status IN ('EMBEDDING','INDEXING') THEN 'FAILED'
             ELSE indexing_status END,
           updated_at = NOW()
       WHERE processing_status IN (${IN_FLIGHT_STATUSES})
         AND processing_attempts >= $1
         AND (processing_lease_until IS NULL OR processing_lease_until < NOW())`,
      [MAX_PROCESSING_ATTEMPTS],
    );
    const rows = await this.documents.query(
      `WITH candidate AS (
         SELECT id FROM farmer_documents
         WHERE (
             (processing_status IN ('UPLOADED', 'FAILED')
               AND processing_attempts < $1
               AND (next_attempt_at IS NULL OR next_attempt_at <= NOW())
               AND (processing_lease_until IS NULL OR processing_lease_until < NOW()))
             OR (processing_status IN (${IN_FLIGHT_STATUSES})
               AND processing_attempts < $1
               AND (processing_lease_until IS NULL OR processing_lease_until < NOW()))
           )
         ORDER BY created_at ASC, id ASC
         FOR UPDATE SKIP LOCKED
         LIMIT 1
       )
       UPDATE farmer_documents AS document
       SET processing_status = 'VALIDATING',
           processing_attempts = document.processing_attempts + 1,
           processing_lease_until = NOW() + ($2 * INTERVAL '1 minute'),
           next_attempt_at = NULL,
           last_error_code = NULL,
           updated_at = NOW()
       FROM candidate
       WHERE document.id = candidate.id
       RETURNING document.id`,
      [MAX_PROCESSING_ATTEMPTS, PROCESSING_LEASE_MINUTES],
    );
    if (!rows[0]?.id) return null;
    return this.documents.findOneBy({ id: rows[0].id });
  }

  private async claimDeletion(): Promise<FarmerDocument | null> {
    const rows = await this.documents.query(
      `WITH candidate AS (
         SELECT id FROM farmer_documents
         WHERE processing_status = 'DELETING'
           AND (deletion_next_attempt_at IS NULL OR deletion_next_attempt_at <= NOW())
           AND (processing_lease_until IS NULL OR processing_lease_until < NOW())
         ORDER BY created_at ASC, id ASC
         FOR UPDATE SKIP LOCKED
         LIMIT 1
       )
       UPDATE farmer_documents AS document
       SET deletion_attempts = document.deletion_attempts + 1,
           processing_lease_until = NOW() + ($1 * INTERVAL '1 minute'),
           deletion_next_attempt_at = NULL,
           updated_at = NOW()
       FROM candidate
       WHERE document.id = candidate.id
       RETURNING document.id`,
      [PROCESSING_LEASE_MINUTES],
    );
    if (!rows[0]?.id) return null;
    return this.documents.findOneBy({ id: rows[0].id });
  }

  private async processDocument(document: FarmerDocument): Promise<void> {
    try {
      if (!document.storageKey) throw this.processingError('unsupported_or_corrupt');
      await this.advance(document.id, FarmerDocumentStatus.EXTRACTING, { extractionStatus: 'PROCESSING' });
      const stored = await this.storage.read(this.documentApi.location(document), { encoding: null }, document.storageProvider);
      if (!stored.success || !Buffer.isBuffer(stored.data)) throw this.processingError('ai_service_unavailable');

      const extraction = await this.aiMl.extractFarmerDocument(stored.data, document.mimeType);
      const pages = (extraction.pages ?? []).filter((page) => typeof page.text === 'string' && page.text.trim());
      const totalCharacters = pages.reduce((sum, page) => sum + page.text.length, 0);
      if (!pages.length || totalCharacters < 4) throw this.processingError('extraction_empty');

      await this.advance(document.id, FarmerDocumentStatus.CHUNKING, {
        extractionStatus: extraction.failed_pages?.length ? 'PARTIAL' : 'COMPLETE',
        ocrStatus: extraction.failed_pages?.length
          ? 'PARTIAL'
          : extraction.ocr_used ? 'COMPLETE' : 'NOT_REQUIRED',
        pageCount: extraction.page_count,
        extractedCharacterCount: extraction.extracted_character_count || totalCharacters,
        ocrUsed: Boolean(extraction.ocr_used),
        ocrConfidence: extraction.ocr_confidence === null || extraction.ocr_confidence === undefined
          ? null : String(extraction.ocr_confidence),
        failedPages: extraction.failed_pages ?? [],
        extractionWarnings: extraction.warnings ?? [],
        extractionVersion: extraction.extraction_version,
      });

      if (!this.documentApi.isPrivateRagEnabled()) {
        await this.advance(document.id, FarmerDocumentStatus.QUARANTINED, {
          indexingStatus: 'BLOCKED',
          processingLeaseUntil: null,
          lastErrorCode: 'private_rag_verification_required',
        });
        return;
      }

      if (!await this.stillProcessable(document.id)) {
        await this.releaseLeaseForDeletion(document.id);
        return;
      }
      await this.advance(document.id, FarmerDocumentStatus.EMBEDDING, { indexingStatus: 'PROCESSING' });
      await this.advance(document.id, FarmerDocumentStatus.INDEXING, {});
      const indexed = await this.aiMl.indexFarmerDocument(
        document.id,
        document.originalFilename,
        pages,
        extraction.extraction_version,
        { userId: document.farmerId, userRole: 'farmer' },
      );
      if (!indexed.success || indexed.chunks_indexed < 1) throw this.processingError('indexing_failed');

      await this.advance(document.id, FarmerDocumentStatus.READY, {
        indexingStatus: 'COMPLETE',
        embeddingModel: indexed.embedding_model,
        processingLeaseUntil: null,
        nextAttemptAt: null,
        lastErrorCode: null,
      });
    } catch (error) {
      if (await this.isDeleting(document.id)) {
        await this.documents.update({ id: document.id, processingStatus: FarmerDocumentStatus.DELETING }, {
          processingLeaseUntil: null,
          deletionNextAttemptAt: new Date(),
        });
        return;
      }
      await this.markProcessingFailed(document, error);
      this.logger.warn(`Document processing failed for ${document.id} (${this.errorCode(error)}).`);
    }
  }

  private async processDeletion(document: FarmerDocument): Promise<void> {
    const failures: string[] = [];
    try {
      await this.aiMl.deleteFarmerDocumentVectors(document.id, { userId: document.farmerId, userRole: 'farmer' });
    } catch {
      failures.push('vector_delete_failed');
    }

    try {
      if (document.storageKey) {
        const location = this.documentApi.location(document);
        const exists = await this.storage.exists(location, document.storageProvider);
        if (exists) {
          const removed = await this.storage.delete(location, document.storageProvider);
          if (!removed.success) failures.push('storage_delete_failed');
        }
      }
    } catch {
      failures.push('storage_delete_failed');
    }

    if (failures.length) {
      const delayMs = Math.min(60 * 60_000, 30_000 * (2 ** Math.min(document.deletionAttempts, 7)));
      await this.documents.update({ id: document.id, processingStatus: FarmerDocumentStatus.DELETING }, {
        processingLeaseUntil: null,
        deletionNextAttemptAt: new Date(Date.now() + delayMs),
        lastErrorCode: failures[0],
      });
      return;
    }

    await this.documents.update({ id: document.id, processingStatus: FarmerDocumentStatus.DELETING }, {
      processingStatus: FarmerDocumentStatus.DELETED,
      storageKey: null,
      processingLeaseUntil: null,
      deletionNextAttemptAt: null,
      deletedAt: new Date(),
      lastErrorCode: null,
      indexingStatus: 'DELETED',
    });
  }

  private async advance(documentId: string, status: FarmerDocumentStatus, patch: Partial<FarmerDocument>): Promise<void> {
    const result = await this.documents.createQueryBuilder()
      .update(FarmerDocument)
      .set({ ...patch, processingStatus: status })
      .where('id = :documentId AND processing_status <> :deleting', {
        documentId,
        deleting: FarmerDocumentStatus.DELETING,
      })
      .execute();
    if (result.affected === 0) await this.releaseLeaseForDeletion(documentId);
  }

  private async releaseLeaseForDeletion(documentId: string): Promise<void> {
    await this.documents.update(
      { id: documentId, processingStatus: FarmerDocumentStatus.DELETING },
      { processingLeaseUntil: null, deletionNextAttemptAt: new Date() },
    );
  }

  private async stillProcessable(documentId: string): Promise<boolean> {
    const document = await this.documents.findOne({ where: { id: documentId } });
    return Boolean(document && document.processingStatus !== FarmerDocumentStatus.DELETING && document.processingStatus !== FarmerDocumentStatus.DELETED);
  }

  private async isDeleting(documentId: string): Promise<boolean> {
    const document = await this.documents.findOne({ where: { id: documentId } });
    return !document || document.processingStatus === FarmerDocumentStatus.DELETING || document.processingStatus === FarmerDocumentStatus.DELETED;
  }

  private async markProcessingFailed(document: FarmerDocument, error: unknown): Promise<void> {
    if (await this.isDeleting(document.id)) return;
    const code = this.errorCode(error);
    const current = await this.documents.findOneBy({ id: document.id });
    if (!current || current.processingStatus === FarmerDocumentStatus.DELETING || current.processingStatus === FarmerDocumentStatus.DELETED) return;
    const retryable = document.processingAttempts < MAX_PROCESSING_ATTEMPTS;
    const delayMs = Math.min(15 * 60_000, 60_000 * (2 ** Math.max(0, document.processingAttempts - 1)));
    await this.documents.createQueryBuilder()
      .update(FarmerDocument)
      .set({
        processingStatus: FarmerDocumentStatus.FAILED,
        processingLeaseUntil: null,
        nextAttemptAt: retryable ? new Date(Date.now() + delayMs) : null,
        lastErrorCode: code,
        extractionStatus: [FarmerDocumentStatus.VALIDATING, FarmerDocumentStatus.EXTRACTING, FarmerDocumentStatus.OCR_PROCESSING].includes(current.processingStatus)
          ? 'FAILED' : undefined,
        ocrStatus: current.processingStatus === FarmerDocumentStatus.OCR_PROCESSING ? 'FAILED' : undefined,
        indexingStatus: [FarmerDocumentStatus.EMBEDDING, FarmerDocumentStatus.INDEXING].includes(current.processingStatus)
          ? 'FAILED' : undefined,
      })
      .where('id = :documentId AND processing_status <> :deleting', {
        documentId: document.id,
        deleting: FarmerDocumentStatus.DELETING,
      })
      .execute();
  }

  private processingError(code: string): Error & { documentErrorCode: string } {
    return Object.assign(new Error(code), { documentErrorCode: code });
  }

  private errorCode(error: unknown): string {
    if (typeof error === 'object' && error !== null && 'documentErrorCode' in error) {
      const raw = String((error as { documentErrorCode: unknown }).documentErrorCode);
      if (raw === 'extraction_empty' || raw === 'ocr_provider_unavailable') return raw;
      if (raw === 'extraction_provider_unavailable') return raw;
      if (raw === 'unsupported_or_corrupt' || raw === 'file_too_large') return 'unsupported_or_corrupt';
      return 'processing_failed';
    }
    const message = error instanceof Error ? error.message : '';
    if (message.includes('OCR is not configured')) return 'ocr_provider_unavailable';
    if (message.includes('could not be extracted')) return 'unsupported_or_corrupt';
    if (message.includes('indexing')) return 'indexing_failed';
    if (message.includes('fetch failed') || message.includes('temporarily unavailable')) return 'ai_service_unavailable';
    return 'processing_failed';
  }

  private errorClass(error: unknown): string {
    return error instanceof Error ? error.name : 'UnknownError';
  }
}
