import { GatewayTimeoutException, ServiceUnavailableException } from '@nestjs/common';
import { AiMlServiceClient } from './ai-ml-service.client';

describe('AiMlServiceClient RAG transport', () => {
  const originalServiceUrl = process.env.AI_SERVICE_URL;
  const originalServiceToken = process.env.AI_SERVICE_AUTH_TOKEN;
  const originalRagTimeout = process.env.AI_RAG_TIMEOUT_MS;

  beforeEach(() => {
    process.env.AI_SERVICE_URL = 'http://ai-service:8000';
    process.env.AI_SERVICE_AUTH_TOKEN = 'test-service-token';
    process.env.AI_RAG_TIMEOUT_MS = '1000';
  });

  afterEach(() => {
    jest.restoreAllMocks();
    if (originalServiceUrl === undefined) delete process.env.AI_SERVICE_URL;
    else process.env.AI_SERVICE_URL = originalServiceUrl;
    if (originalServiceToken === undefined) delete process.env.AI_SERVICE_AUTH_TOKEN;
    else process.env.AI_SERVICE_AUTH_TOKEN = originalServiceToken;
    if (originalRagTimeout === undefined) delete process.env.AI_RAG_TIMEOUT_MS;
    else process.env.AI_RAG_TIMEOUT_MS = originalRagTimeout;
  });

  it('surfaces RAG search connection failures instead of returning empty success-shaped results', async () => {
    jest.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const client = new AiMlServiceClient();

    await expect(client.searchRag('arecanut koleroga')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('maps RAG chat deadline expiry to a gateway timeout', async () => {
    jest.spyOn(globalThis, 'fetch').mockRejectedValueOnce(
      Object.assign(new Error('deadline exceeded'), { name: 'TimeoutError' }),
    );
    const client = new AiMlServiceClient();

    await expect(client.chatRag({ message: 'arecanut koleroga' })).rejects.toBeInstanceOf(
      GatewayTimeoutException,
    );
  });
});
