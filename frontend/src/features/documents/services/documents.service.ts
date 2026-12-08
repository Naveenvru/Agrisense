import { apiClient } from '@/lib/axios';

export type DocumentCategory =
  | 'soil_report'
  | 'fertilizer_recommendation'
  | 'disease_report'
  | 'inspection_report'
  | 'cultivation_guide'
  | 'government_document'
  | 'field_observation'
  | 'certificate'
  | 'other';

export type DocumentStatus =
  | 'UPLOADED' | 'VALIDATING' | 'EXTRACTING' | 'OCR_PROCESSING'
  | 'CHUNKING' | 'EMBEDDING' | 'INDEXING' | 'READY'
  | 'FAILED' | 'QUARANTINED' | 'DELETING' | 'DELETED';

export interface FarmerDocument {
  id: string;
  originalFilename: string;
  mimeType: string;
  fileSizeBytes: number;
  category: DocumentCategory;
  status: DocumentStatus;
  extractionStatus: string;
  ocrStatus: string;
  indexingStatus: string;
  pageCount: number | null;
  extractedCharacterCount: number | null;
  ocrUsed: boolean;
  ocrConfidence: number | null;
  extractionWarnings: string[];
  failedPages: number[];
  errorMessage?: string;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
  canDownload: boolean;
  canReprocess: boolean;
}

export interface FarmerDocumentPage {
  items: FarmerDocument[];
  page: number;
  pageSize: number;
  total: number;
}

export const documentsService = {
  async list(page = 1, pageSize = 20): Promise<FarmerDocumentPage> {
    const { data } = await apiClient.get<FarmerDocumentPage>('/documents', { params: { page, pageSize } });
    return data;
  },

  async upload(file: File, category: DocumentCategory, onUploadProgress?: (loaded: number, total?: number) => void): Promise<FarmerDocument> {
    const body = new FormData();
    body.append('file', file);
    body.append('category', category);
    const { data } = await apiClient.post<FarmerDocument>('/documents/upload', body, {
      onUploadProgress: (event) => onUploadProgress?.(event.loaded, event.total),
    });
    return data;
  },

  async download(documentId: string): Promise<Blob> {
    const { data } = await apiClient.get<Blob>(`/documents/${encodeURIComponent(documentId)}/download`, { responseType: 'blob' });
    return data;
  },

  async reprocess(documentId: string): Promise<FarmerDocument> {
    const { data } = await apiClient.post<FarmerDocument>(`/documents/${encodeURIComponent(documentId)}/reprocess`);
    return data;
  },

  async remove(documentId: string): Promise<FarmerDocument> {
    const { data } = await apiClient.delete<FarmerDocument>(`/documents/${encodeURIComponent(documentId)}`);
    return data;
  },
};
