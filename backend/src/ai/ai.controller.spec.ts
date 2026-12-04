import { ForbiddenException } from '@nestjs/common';
import { AiController } from './ai.controller';

describe('AiController shared RAG ingestion authorization', () => {
  const payload = {
    title: 'Verified agronomic advisory',
    content: 'Approved advisory content',
  };

  it('rejects non-admin users before calling the AI service', async () => {
    const aiMlClient = { ingestRag: jest.fn() };
    const controller = new AiController({} as any, aiMlClient as any, {} as any, {} as any);

    await expect(
      controller.ingestRag({ user: { role: 'farmer' } }, payload),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(aiMlClient.ingestRag).not.toHaveBeenCalled();
  });

  it('allows administrators to request ingestion', async () => {
    const aiMlClient = { ingestRag: jest.fn().mockResolvedValue({ success: true }) };
    const controller = new AiController({} as any, aiMlClient as any, {} as any, {} as any);

    await expect(
      controller.ingestRag({ user: { role: 'admin' } }, payload),
    ).resolves.toEqual({ success: true, data: { success: true } });

    expect(aiMlClient.ingestRag).toHaveBeenCalledWith(payload);
  });
});
