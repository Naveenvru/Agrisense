import { DocumentProcessingService } from './document-processing.service';
import { FarmerDocumentStatus } from './farmer-document.entity';

describe('DocumentProcessingService queue recovery', () => {
  const storage = {} as any;
  const aiMl = {} as any;
  const documentApi = {} as any;

  it('reclaims expired in-flight leases after a worker interruption', async () => {
    const claimedDocument = { id: 'doc-1', processingStatus: 'VALIDATING', processingAttempts: 2 };
    const repository = {
      query: jest.fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: 'doc-1' }]),
      findOneBy: jest.fn().mockResolvedValue(claimedDocument),
    };
    const worker = new DocumentProcessingService(repository as any, storage, aiMl, documentApi);

    const claimed = await (worker as any).claimProcessing();

    expect(claimed).toBe(claimedDocument);
    expect(repository.query).toHaveBeenNthCalledWith(2,
      expect.stringContaining("'VALIDATING','EXTRACTING','OCR_PROCESSING','CHUNKING','EMBEDDING','INDEXING'"),
      [4, 30],
    );
    expect(repository.query.mock.calls[1][0]).toContain('processing_lease_until IS NULL OR processing_lease_until < NOW()');
  });

  it('moves an expired in-flight item to FAILED after exhausting automatic attempts', async () => {
    const repository = {
      query: jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([]),
      findOneBy: jest.fn(),
    };
    const worker = new DocumentProcessingService(repository as any, storage, aiMl, documentApi);

    const claimed = await (worker as any).claimProcessing();

    expect(claimed).toBeNull();
    expect(repository.query.mock.calls[0][0]).toContain("SET processing_status = 'FAILED'");
    expect(repository.query.mock.calls[0][0]).toContain("last_error_code = 'processing_interrupted'");
    expect(repository.query.mock.calls[0][1]).toEqual([4]);
  });

  it('releases the processing lease when deletion wins a status transition race', async () => {
    const queryBuilder = {
      update: jest.fn().mockReturnThis(),
      set: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({ affected: 0 }),
    };
    const repository = {
      createQueryBuilder: jest.fn(() => queryBuilder),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const worker = new DocumentProcessingService(repository as any, storage, aiMl, documentApi);

    await (worker as any).advance('doc-1', FarmerDocumentStatus.QUARANTINED, {});

    expect(repository.update).toHaveBeenCalledWith(
      { id: 'doc-1', processingStatus: 'DELETING' },
      expect.objectContaining({ processingLeaseUntil: null, deletionNextAttemptAt: expect.any(Date) }),
    );
  });
});
