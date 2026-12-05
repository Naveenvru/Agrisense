import { BaseHttpClient } from './base-http.client';
import { RetryService } from './retry.service';
import { ProviderHttpError } from './provider-http.error';

class InstantRetryService extends RetryService {
  protected override sleep(_ms: number): Promise<void> {
    return Promise.resolve();
  }
}

describe('BaseHttpClient & RetryService', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('does not retry HTTP 400 and preserves sanitized provider error details', async () => {
    const retry = new InstantRetryService();
    const client = new BaseHttpClient(retry);
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: false,
      status: 400,
      headers: new Headers(),
      text: async () => JSON.stringify({ message: 'Invalid filter parameter for appid=SUPERSECRETKEY123' }),
    } as any);

    let caught: unknown;
    try {
      await client.get(
        'https://api.data.gov.in/resource/9ef84268',
        { params: { 'api-key': 'SUPERSECRETKEY123', format: 'json' } },
        { maxRetries: 3, baseDelayMs: 1 },
      );
    } catch (err) {
      caught = err;
    }

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(caught).toBeInstanceOf(ProviderHttpError);
    const err = caught as ProviderHttpError;
    expect(err.statusCode).toBe(400);
    expect(err.failureCategory).toBe('client_error');
    expect(err.message).not.toContain('SUPERSECRETKEY123');
    expect(err.message).toContain('[REDACTED]');
  });

  it('does not retry HTTP 401 unauthorized responses', async () => {
    const client = new BaseHttpClient(new InstantRetryService());
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: false,
      status: 401,
      headers: new Headers(),
      text: async () => JSON.stringify({ cod: 401, message: 'Invalid API key' }),
    } as any);

    await expect(
      client.get(
        'https://api.openweathermap.org/data/2.5/weather',
        { params: { appid: 'bad-key-9999' } },
        { maxRetries: 3, baseDelayMs: 1 },
      ),
    ).rejects.toMatchObject({ statusCode: 401, failureCategory: 'auth_error' });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries HTTP 429 and honors Retry-After header', async () => {
    const retry = new RetryService();
    const sleepSpy = jest.spyOn(retry as any, 'sleep').mockResolvedValue(undefined);
    const client = new BaseHttpClient(retry);

    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        headers: new Headers({ 'Retry-After': '3' }),
        text: async () => 'Too many requests',
      } as any)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        text: async () => JSON.stringify({ ok: true }),
      } as any);

    const res = await client.get<{ ok: boolean }>(
      'https://rest.isric.org/soilgrids/v2.0/properties/query',
      undefined,
      { maxRetries: 3, baseDelayMs: 100, maxDelayMs: 10_000 },
    );

    expect(res.data).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sleepSpy).toHaveBeenCalledTimes(1);
    expect(sleepSpy.mock.calls[0][0]).toBeGreaterThanOrEqual(3000);
  });

  it('bounds HTTP 5xx retries and preserves final ProviderHttpError on exhaustion', async () => {
    const client = new BaseHttpClient(new InstantRetryService());
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: false,
      status: 503,
      headers: new Headers(),
      text: async () => JSON.stringify({ error: 'Upstream unavailable' }),
    } as any);

    await expect(
      client.get(
        'https://mandi-api.onrender.com/v1/prices',
        undefined,
        { maxRetries: 3, baseDelayMs: 1 },
      ),
    ).rejects.toMatchObject({
      statusCode: 503,
      failureCategory: 'server_error',
      provider: 'mandi_api',
    });

    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('retries network failures such as DNS errors and rejects malformed JSON without retry', async () => {
    const client = new BaseHttpClient(new InstantRetryService());
    const dnsErr = Object.assign(new Error('getaddrinfo ENOTFOUND api.example.com'), {
      code: 'ENOTFOUND',
    });
    const netMock = jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(dnsErr)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        text: async () => '{not-valid-json',
      } as any);

    await expect(
      client.get('https://api.example.com/data', undefined, { maxRetries: 3, baseDelayMs: 1 }),
    ).rejects.toMatchObject({ failureCategory: 'malformed_json' });

    expect(netMock).toHaveBeenCalledTimes(2);
  });

  it('redacts bearer authorization headers and query secrets in errors', async () => {
    const client = new BaseHttpClient(new InstantRetryService());
    jest.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: false,
      status: 403,
      headers: new Headers(),
      text: async () => 'Denied token TOP_SECRET_BEARER_888',
    } as any);

    let caught: any;
    try {
      await client.get('https://api.example.com/secure', {
        headers: { Authorization: 'Bearer TOP_SECRET_BEARER_888' },
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ProviderHttpError);
    expect(caught.message).not.toContain('TOP_SECRET_BEARER_888');
  });
});
