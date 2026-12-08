import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

export enum FarmerDocumentStatus {
  UPLOADED = 'UPLOADED',
  VALIDATING = 'VALIDATING',
  EXTRACTING = 'EXTRACTING',
  OCR_PROCESSING = 'OCR_PROCESSING',
  CHUNKING = 'CHUNKING',
  EMBEDDING = 'EMBEDDING',
  INDEXING = 'INDEXING',
  READY = 'READY',
  FAILED = 'FAILED',
  QUARANTINED = 'QUARANTINED',
  DELETING = 'DELETING',
  DELETED = 'DELETED',
}

export enum FarmerDocumentCategory {
  SOIL_REPORT = 'soil_report',
  FERTILIZER_RECOMMENDATION = 'fertilizer_recommendation',
  DISEASE_REPORT = 'disease_report',
  INSPECTION_REPORT = 'inspection_report',
  CULTIVATION_GUIDE = 'cultivation_guide',
  GOVERNMENT_DOCUMENT = 'government_document',
  FIELD_OBSERVATION = 'field_observation',
  CERTIFICATE = 'certificate',
  OTHER = 'other',
}

@Entity({ name: 'farmer_documents' })
@Index('ix_farmer_documents_owner_created', ['farmerId', 'createdAt'])
export class FarmerDocument {
  @PrimaryColumn({ type: 'uuid' })
  id: string;

  @Column({ name: 'farmer_id', type: 'bigint' })
  farmerId: string;

  @Column({ name: 'original_filename', type: 'varchar', length: 255 })
  originalFilename: string;

  @Column({ name: 'storage_provider', type: 'varchar', length: 40 })
  storageProvider: string;

  @Column({ name: 'storage_key', type: 'varchar', length: 180, nullable: true })
  storageKey: string | null;

  @Column({ name: 'mime_type', type: 'varchar', length: 100 })
  mimeType: string;

  @Column({ name: 'file_size_bytes', type: 'bigint' })
  fileSizeBytes: string;

  @Column({ name: 'content_sha256', type: 'char', length: 64 })
  contentSha256: string;

  @Column({ name: 'category', type: 'varchar', length: 40, default: FarmerDocumentCategory.OTHER })
  category: FarmerDocumentCategory;

  @Column({ name: 'processing_status', type: 'varchar', length: 24, default: FarmerDocumentStatus.UPLOADED })
  processingStatus: FarmerDocumentStatus;

  @Column({ name: 'extraction_status', type: 'varchar', length: 24, default: 'PENDING' })
  extractionStatus: string;

  @Column({ name: 'ocr_status', type: 'varchar', length: 24, default: 'PENDING' })
  ocrStatus: string;

  @Column({ name: 'indexing_status', type: 'varchar', length: 24, default: 'PENDING' })
  indexingStatus: string;

  @Column({ name: 'page_count', type: 'integer', nullable: true })
  pageCount: number | null;

  @Column({ name: 'extracted_character_count', type: 'integer', nullable: true })
  extractedCharacterCount: number | null;

  @Column({ name: 'ocr_used', type: 'boolean', default: false })
  ocrUsed: boolean;

  @Column({ name: 'ocr_confidence', type: 'numeric', precision: 5, scale: 2, nullable: true })
  ocrConfidence: string | null;

  @Column({ name: 'extraction_warnings', type: 'jsonb', default: () => "'[]'::jsonb" })
  extractionWarnings: string[];

  @Column({ name: 'failed_pages', type: 'jsonb', default: () => "'[]'::jsonb" })
  failedPages: number[];

  @Column({ name: 'metadata_version', type: 'integer', default: 1 })
  metadataVersion: number;

  @Column({ name: 'extraction_version', type: 'varchar', length: 40, nullable: true })
  extractionVersion: string | null;

  @Column({ name: 'embedding_model', type: 'varchar', length: 120, nullable: true })
  embeddingModel: string | null;

  @Column({ name: 'processing_attempts', type: 'integer', default: 0 })
  processingAttempts: number;

  @Column({ name: 'next_attempt_at', type: 'timestamptz', nullable: true })
  nextAttemptAt: Date | null;

  @Column({ name: 'processing_lease_until', type: 'timestamptz', nullable: true })
  processingLeaseUntil: Date | null;

  @Column({ name: 'deletion_attempts', type: 'integer', default: 0 })
  deletionAttempts: number;

  @Column({ name: 'deletion_next_attempt_at', type: 'timestamptz', nullable: true })
  deletionNextAttemptAt: Date | null;

  @Column({ name: 'last_error_code', type: 'varchar', length: 80, nullable: true })
  lastErrorCode: string | null;

  @Column({ name: 'deleted_at', type: 'timestamptz', nullable: true })
  deletedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
