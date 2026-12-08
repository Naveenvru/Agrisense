import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';

describe('farmer documents ownership and upload validation', () => {
  let tempDirectory: string;
  let repository: any;
  let storage: any;
  let storageRegistry: any;
  let service: DocumentsService;

  beforeEach(async () => {
    tempDirectory = await mkdtemp(join(tmpdir(), 'agrisense-documents-test-'));
    repository = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((document) => document),
      save: jest.fn(async (document) => ({
        ...document,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      })),
      findAndCount: jest.fn().mockResolvedValue([[], 0]),
    };
    storage = {
      save: jest.fn().mockResolvedValue({ success: true }),
      read: jest.fn(),
      delete: jest.fn().mockResolvedValue({ success: true }),
    };
    storageRegistry = { getDefault: jest.fn(() => ({ providerName: 'local' })) };
    service = new DocumentsService(repository, storage, storageRegistry);
  });

  afterEach(async () => {
    await rm(tempDirectory, { recursive: true, force: true });
  });

  async function makePdf(filename = 'soil-report.pdf') {
    const path = join(tempDirectory, `tmp-${Date.now()}-${Math.random().toString(16).slice(2)}`);
    const bytes = Buffer.from('%PDF-1.7\nprivate farmer report contents');
    await writeFile(path, bytes, { mode: 0o600 });
    return { path, originalname: filename, mimetype: 'application/pdf', size: bytes.length };
  }

  it('rejects non-farmer uploads before touching storage', async () => {
    await expect(service.upload(undefined, 'user-1', 'admin')).rejects.toBeInstanceOf(ForbiddenException);
    expect(storage.save).not.toHaveBeenCalled();
  });

  it('uses the verified request principal even if a body carries another farmer ID', async () => {
    const upload = jest.fn().mockResolvedValue({ id: 'doc-1' });
    const controller = new DocumentsController({ upload } as any);
    const file = await makePdf();
    await controller.upload(file, { category: 'soil_report', farmerId: 'farmer-b' } as any, {
      user: { id: 'farmer-a', role: 'farmer' },
    });
    expect(upload).toHaveBeenCalledWith(file, 'farmer-a', 'farmer', 'soil_report');
  });

  it('stores a valid PDF under a random key and records only the authenticated owner', async () => {
    const file = await makePdf('C:\\fakepath\\..\\..\\soil-report.pdf');
    const result = await service.upload(file, 'farmer-a', 'farmer', 'soil_report' as any);
    expect(result.originalFilename).toBe('soil-report.pdf');
    expect(result.status).toBe('UPLOADED');
    expect(result).not.toHaveProperty('farmerId');
    expect(result).not.toHaveProperty('storageKey');
    expect(repository.create).toHaveBeenCalledWith(expect.objectContaining({ farmerId: 'farmer-a' }));
    expect(storage.save).toHaveBeenCalledWith(
      expect.objectContaining({ domain: 'documents', filename: expect.stringMatching(/^[0-9a-f-]{36}\.pdf$/i) }),
      expect.any(Buffer),
      expect.objectContaining({ private: true, mimeType: 'application/pdf' }),
      'local',
    );
  });

  it('rejects a mismatched signature and removes its temporary upload', async () => {
    const path = join(tempDirectory, 'bad.pdf');
    await writeFile(path, 'not a pdf');
    await expect(service.upload({ path, originalname: 'bad.pdf', mimetype: 'application/pdf', size: 9 }, 'farmer-a', 'farmer'))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(storage.save).not.toHaveBeenCalled();
    await expect(import('node:fs/promises').then((fs) => fs.stat(path))).rejects.toThrow();
  });

  it('rejects duplicate file content within the same farmer account', async () => {
    const file = await makePdf();
    repository.findOne.mockResolvedValueOnce({ id: 'existing-doc', processingStatus: 'READY' });
    await expect(service.upload(file, 'farmer-a', 'farmer')).rejects.toBeInstanceOf(ConflictException);
    expect(repository.findOne).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ farmerId: 'farmer-a', contentSha256: expect.any(String) }),
    }));
    expect(storage.save).not.toHaveBeenCalled();
  });

  it('uses the caller owner in document lookup and hides other farmers’ IDs as not found', async () => {
    repository.findOne.mockResolvedValueOnce(null);
    await expect(service.getOwned('guessed-document-id', 'farmer-a')).rejects.toBeInstanceOf(NotFoundException);
    expect(repository.findOne).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'guessed-document-id', farmerId: 'farmer-a' }),
    }));
  });

  it('blocks downloads as soon as deletion is queued', async () => {
    repository.findOne.mockResolvedValueOnce({
      id: 'doc-1',
      farmerId: 'farmer-a',
      storageKey: 'doc-1.pdf',
      processingStatus: 'DELETING',
    });
    await expect(service.download('doc-1', 'farmer-a')).rejects.toBeInstanceOf(NotFoundException);
    expect(storage.read).not.toHaveBeenCalled();
  });

  it('lists documents only with the authenticated farmer filter', async () => {
    await service.list('farmer-a', '1', '20');
    expect(repository.findAndCount).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ farmerId: 'farmer-a' }),
      skip: 0,
      take: 20,
    }));
  });
});
