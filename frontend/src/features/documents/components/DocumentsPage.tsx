import { ChangeEvent, useCallback, useEffect, useRef, useState } from 'react';
import { FileText, FolderOpen, Loader2, RefreshCw, Download, Trash2, Upload, MessageSquareText, AlertCircle } from 'lucide-react';
import { PageHeader } from '@/components/common/PageHeader';
import { PageTransition } from '@/components/common/PageTransition';
import { FarmerDocument, DocumentCategory, documentsService } from '../services/documents.service';

const categoryOptions: Array<{ value: DocumentCategory; label: string }> = [
  { value: 'soil_report', label: 'Soil test report' },
  { value: 'fertilizer_recommendation', label: 'Fertilizer recommendation' },
  { value: 'disease_report', label: 'Disease or pest report' },
  { value: 'inspection_report', label: 'Agricultural inspection report' },
  { value: 'cultivation_guide', label: 'Cultivation guide' },
  { value: 'government_document', label: 'Government document' },
  { value: 'field_observation', label: 'Field observation' },
  { value: 'certificate', label: 'Agricultural certificate' },
  { value: 'other', label: 'Other' },
];

const activeStatuses = new Set(['UPLOADED', 'VALIDATING', 'EXTRACTING', 'OCR_PROCESSING', 'CHUNKING', 'EMBEDDING', 'INDEXING', 'DELETING']);

function getErrorMessage(error: unknown, fallback: string): string {
  const value = error as { response?: { data?: { message?: string | string[] } }; message?: string };
  const message = value?.response?.data?.message;
  if (Array.isArray(message)) return message.join(' ');
  return message || value?.message || fallback;
}

function statusLabel(status: string): string {
  return status.toLowerCase().replaceAll('_', ' ');
}

function statusStyle(status: string): string {
  if (status === 'READY') return 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300';
  if (status === 'FAILED') return 'border-rose-500/40 bg-rose-500/10 text-rose-300';
  if (status === 'QUARANTINED') return 'border-amber-500/40 bg-amber-500/10 text-amber-200';
  if (status === 'DELETING') return 'border-rose-500/30 bg-rose-500/5 text-rose-200';
  return 'border-sky-500/30 bg-sky-500/5 text-sky-200';
}

export function DocumentsPage() {
  const [documents, setDocuments] = useState<FarmerDocument[]>([]);
  const [page, setPage] = useState(1);
  const [pageSize] = useState(20);
  const [total, setTotal] = useState(0);
  const [category, setCategory] = useState<DocumentCategory>('other');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadPercent, setUploadPercent] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyDocumentId, setBusyDocumentId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const loadDocuments = useCallback(async (showLoader = false) => {
    if (showLoader) setLoading(true);
    try {
      const result = await documentsService.list(page, pageSize);
      setDocuments(result.items);
      setTotal(result.total);
      setError('');
    } catch (loadError) {
      setError(getErrorMessage(loadError, 'Your documents could not be loaded.'));
    } finally {
      if (showLoader) setLoading(false);
    }
  }, [page, pageSize]);

  useEffect(() => { void loadDocuments(true); }, [loadDocuments]);

  useEffect(() => {
    if (!documents.some((document) => activeStatuses.has(document.status))) return;
    const timer = window.setInterval(() => { void loadDocuments(); }, 3_000);
    return () => window.clearInterval(timer);
  }, [documents, loadDocuments]);

  const chooseFile = (event: ChangeEvent<HTMLInputElement>) => {
    setSelectedFile(event.target.files?.[0] ?? null);
    setError('');
    setNotice('');
  };

  const upload = async () => {
    if (!selectedFile || uploading) return;
    setUploading(true);
    setUploadPercent(null);
    setError('');
    setNotice('');
    try {
      const stored = await documentsService.upload(selectedFile, category, (loaded, totalBytes) => {
        if (totalBytes && totalBytes > 0) setUploadPercent(Math.min(100, Math.round((loaded / totalBytes) * 100)));
      });
      setNotice(`${stored.originalFilename} was securely uploaded. Processing status: ${statusLabel(stored.status)}.`);
      setSelectedFile(null);
      if (inputRef.current) inputRef.current.value = '';
      await loadDocuments(true);
    } catch (uploadError) {
      setError(getErrorMessage(uploadError, 'The document could not be uploaded.'));
    } finally {
      setUploading(false);
      setUploadPercent(null);
    }
  };

  const download = async (document: FarmerDocument) => {
    setBusyDocumentId(document.id);
    setError('');
    try {
      const blob = await documentsService.download(document.id);
      const objectUrl = URL.createObjectURL(blob);
      const link = window.document.createElement('a');
      link.href = objectUrl;
      link.download = document.originalFilename;
      link.click();
      URL.revokeObjectURL(objectUrl);
    } catch (downloadError) {
      setError(getErrorMessage(downloadError, 'The document could not be downloaded.'));
    } finally {
      setBusyDocumentId(null);
    }
  };

  const reprocess = async (document: FarmerDocument) => {
    setBusyDocumentId(document.id);
    setError('');
    setNotice('');
    try {
      await documentsService.reprocess(document.id);
      setNotice('The document was queued for processing again.');
      await loadDocuments(true);
    } catch (retryError) {
      setError(getErrorMessage(retryError, 'The document could not be queued for retry.'));
    } finally {
      setBusyDocumentId(null);
    }
  };

  const remove = async (document: FarmerDocument) => {
    if (!window.confirm(`Delete “${document.originalFilename}” and its indexed content?`)) return;
    setBusyDocumentId(document.id);
    setError('');
    setNotice('');
    try {
      await documentsService.remove(document.id);
      setNotice('Deletion was queued. The document stays unavailable while stored content and indexed chunks are removed.');
      await loadDocuments(true);
    } catch (deleteError) {
      setError(getErrorMessage(deleteError, 'The document could not be queued for deletion.'));
    } finally {
      setBusyDocumentId(null);
    }
  };

  const readyCount = documents.filter((document) => document.status === 'READY').length;
  const startIndex = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const endIndex = Math.min(page * pageSize, total);

  return (
    <PageTransition className="space-y-6 pb-16">
      <PageHeader title="My Documents" description="Keep your soil reports, field observations, and agricultural records in one private library." />

      <section className="glass rounded-xl border border-border p-5" aria-labelledby="document-upload-heading">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-primary/10 p-3 text-primary"><Upload className="h-5 w-5" /></div>
          <div><h2 id="document-upload-heading" className="font-bold text-text-primary">Upload a document</h2><p className="mt-1 text-sm text-text-secondary">PDF, JPG, PNG, or UTF-8 TXT · maximum 10 MB. Uploaded files are private to your account.</p></div>
        </div>
        <div className="mt-5 grid gap-4 md:grid-cols-[minmax(0,1fr)_240px_auto] md:items-end">
          <label className="block text-sm font-medium text-text-secondary">Choose a file
            <input ref={inputRef} type="file" accept="application/pdf,image/jpeg,image/png,text/plain,.pdf,.jpg,.jpeg,.png,.txt" onChange={chooseFile} className="mt-2 block w-full rounded-lg border border-border bg-background p-2.5 text-sm text-text-primary file:mr-3 file:rounded-md file:border-0 file:bg-primary/15 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-primary focus:outline-none focus:ring-2 focus:ring-primary/50" />
          </label>
          <label className="block text-sm font-medium text-text-secondary">Document category
            <select value={category} onChange={(event) => setCategory(event.target.value as DocumentCategory)} className="mt-2 block w-full rounded-lg border border-border bg-background px-3 py-2.5 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/50">
              {categoryOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <button type="button" onClick={() => void upload()} disabled={!selectedFile || uploading} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-bold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50">
            {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            {uploading ? (uploadPercent === null ? 'Uploading…' : `Uploading ${uploadPercent}%`) : 'Upload document'}
          </button>
        </div>
        {selectedFile && <p className="mt-2 break-all text-xs text-text-secondary">Selected: {selectedFile.name} ({(selectedFile.size / (1024 * 1024)).toFixed(2)} MB)</p>}
      </section>

      {error && <div role="alert" className="flex items-start gap-2 rounded-lg border border-error/30 bg-error/5 p-4 text-sm text-error"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{error}</div>}
      {notice && <div role="status" className="rounded-lg border border-primary/30 bg-primary/5 p-4 text-sm text-text-primary">{notice}</div>}

      <section className="glass rounded-xl border border-border p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="font-bold text-text-primary">Your document library</h2><p className="mt-1 text-xs text-text-secondary">{total} {total === 1 ? 'document' : 'documents'} · Processing continues in the background.</p></div>
          {readyCount > 0 && <button type="button" onClick={() => window.dispatchEvent(new Event('open-ai-chat'))} className="inline-flex items-center gap-2 rounded-lg border border-primary/40 bg-primary/10 px-3 py-2 text-sm font-semibold text-primary hover:bg-primary/15"><MessageSquareText className="h-4 w-4" />Ask AI about my documents</button>}
        </div>

        {documents.some((document) => document.status === 'QUARANTINED') && (
          <div role="status" className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm text-amber-100">Document processing and storage are available. Private AI indexing is paused until A10-04 tenant-isolation verification is enabled.</div>
        )}

        {loading ? <div className="flex items-center justify-center gap-2 py-12 text-sm text-text-secondary"><Loader2 className="h-4 w-4 animate-spin" />Loading your documents…</div>
          : documents.length === 0 ? <div className="flex flex-col items-center py-12 text-center"><FolderOpen className="h-10 w-10 text-text-secondary/70" /><h3 className="mt-3 font-semibold text-text-primary">No documents uploaded</h3><p className="mt-1 max-w-md text-sm text-text-secondary">Upload a report or field note to start a private document record.</p></div>
            : <div className="mt-4 space-y-3">{documents.map((document) => (
              <article key={document.id} className="rounded-xl border border-border bg-background/40 p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex min-w-0 items-start gap-3">
                    <div className="rounded-lg bg-surface p-2 text-primary"><FileText className="h-5 w-5" /></div>
                    <div className="min-w-0">
                      <h3 className="break-all font-semibold text-text-primary">{document.originalFilename}</h3>
                      <p className="mt-1 text-xs text-text-secondary">{categoryOptions.find((item) => item.value === document.category)?.label ?? 'Other'} · {new Date(document.createdAt).toLocaleDateString()} · {(document.fileSizeBytes / (1024 * 1024)).toFixed(2)} MB</p>
                      <p className="mt-1 text-xs text-text-secondary">{document.pageCount === null ? 'Pages pending' : `${document.pageCount} ${document.pageCount === 1 ? 'page' : 'pages'}`} · {document.ocrUsed ? 'OCR used' : 'Native text extraction'}{document.ocrConfidence !== null ? ` · OCR confidence ${document.ocrConfidence}%` : ''}</p>
                    </div>
                  </div>
                  <span className={`w-fit rounded-full border px-2.5 py-1 text-[11px] font-semibold capitalize ${statusStyle(document.status)}`} aria-label={`Processing status: ${statusLabel(document.status)}`}>
                    {activeStatuses.has(document.status) && <Loader2 className="mr-1 inline h-3 w-3 animate-spin" />}{statusLabel(document.status)}
                  </span>
                </div>

                {document.errorMessage && <p className="mt-3 rounded-md bg-surface/70 p-2.5 text-xs text-text-secondary">{document.errorMessage}</p>}
                {!!document.extractionWarnings.length && <p className="mt-2 text-xs text-amber-200">Some pages could not be read: {document.failedPages.length ? document.failedPages.join(', ') : 'review extraction warnings'}.</p>}
                {document.status === 'READY' && <p className="mt-2 text-xs text-emerald-200">Indexed for your private AI document questions.</p>}

                <div className="mt-3 flex flex-wrap gap-2">
                  {document.canDownload && <button type="button" onClick={() => void download(document)} disabled={busyDocumentId === document.id} className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-xs text-text-primary hover:bg-surface disabled:opacity-50"><Download className="h-3.5 w-3.5" />Download</button>}
                  {document.canReprocess && <button type="button" onClick={() => void reprocess(document)} disabled={busyDocumentId === document.id} className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-xs text-text-primary hover:bg-surface disabled:opacity-50"><RefreshCw className="h-3.5 w-3.5" />Retry processing</button>}
                  {document.status !== 'DELETING' && <button type="button" onClick={() => void remove(document)} disabled={busyDocumentId === document.id} className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/30 px-2.5 py-1.5 text-xs text-rose-200 hover:bg-rose-500/10 disabled:opacity-50"><Trash2 className="h-3.5 w-3.5" />Delete</button>}
                </div>
              </article>
            ))}</div>}

        {!loading && total > pageSize && <div className="mt-4 flex items-center justify-between border-t border-border pt-4 text-sm text-text-secondary"><span>Showing {startIndex}–{endIndex} of {total}</span><div className="flex gap-2"><button type="button" onClick={() => setPage((current) => Math.max(1, current - 1))} disabled={page <= 1} className="rounded-md border border-border px-3 py-1.5 disabled:opacity-40">Previous</button><button type="button" onClick={() => setPage((current) => current + 1)} disabled={endIndex >= total} className="rounded-md border border-border px-3 py-1.5 disabled:opacity-40">Next</button></div></div>}
      </section>
    </PageTransition>
  );
}
