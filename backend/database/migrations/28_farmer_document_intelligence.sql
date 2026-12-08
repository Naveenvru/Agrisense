CREATE TABLE farmer_documents (
  id UUID PRIMARY KEY,
  farmer_id BIGINT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  original_filename VARCHAR(255) NOT NULL,
  storage_provider VARCHAR(40) NOT NULL,
  storage_key VARCHAR(180),
  mime_type VARCHAR(100) NOT NULL,
  file_size_bytes BIGINT NOT NULL CHECK (file_size_bytes > 0),
  content_sha256 CHAR(64) NOT NULL,
  category VARCHAR(40) NOT NULL DEFAULT 'other',
  processing_status VARCHAR(24) NOT NULL DEFAULT 'UPLOADED'
    CHECK (processing_status IN ('UPLOADED','VALIDATING','EXTRACTING','OCR_PROCESSING','CHUNKING','EMBEDDING','INDEXING','READY','FAILED','QUARANTINED','DELETING','DELETED')),
  extraction_status VARCHAR(24) NOT NULL DEFAULT 'PENDING',
  ocr_status VARCHAR(24) NOT NULL DEFAULT 'PENDING',
  indexing_status VARCHAR(24) NOT NULL DEFAULT 'PENDING',
  page_count INTEGER CHECK (page_count IS NULL OR page_count >= 0),
  extracted_character_count INTEGER CHECK (extracted_character_count IS NULL OR extracted_character_count >= 0),
  ocr_used BOOLEAN NOT NULL DEFAULT FALSE,
  ocr_confidence NUMERIC(5,2) CHECK (ocr_confidence IS NULL OR (ocr_confidence BETWEEN 0 AND 100)),
  extraction_warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
  failed_pages JSONB NOT NULL DEFAULT '[]'::jsonb,
  metadata_version INTEGER NOT NULL DEFAULT 1 CHECK (metadata_version > 0),
  extraction_version VARCHAR(40),
  embedding_model VARCHAR(120),
  processing_attempts INTEGER NOT NULL DEFAULT 0 CHECK (processing_attempts >= 0),
  next_attempt_at TIMESTAMPTZ,
  processing_lease_until TIMESTAMPTZ,
  deletion_attempts INTEGER NOT NULL DEFAULT 0 CHECK (deletion_attempts >= 0),
  deletion_next_attempt_at TIMESTAMPTZ,
  last_error_code VARCHAR(80),
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX ix_farmer_documents_owner_created
  ON farmer_documents (farmer_id, created_at DESC, id);

CREATE INDEX ix_farmer_documents_processing_queue
  ON farmer_documents (processing_status, next_attempt_at, created_at)
  WHERE processing_status IN ('UPLOADED','FAILED','VALIDATING','EXTRACTING','OCR_PROCESSING','CHUNKING','EMBEDDING','INDEXING');

CREATE INDEX ix_farmer_documents_deletion_queue
  ON farmer_documents (processing_status, deletion_next_attempt_at, created_at)
  WHERE processing_status = 'DELETING';

CREATE UNIQUE INDEX uq_farmer_documents_owner_hash_active
  ON farmer_documents (farmer_id, content_sha256)
  WHERE processing_status <> 'DELETED';
