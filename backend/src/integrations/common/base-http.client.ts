import { Injectable, Logger } from '@nestjs/common';
import { INTEGRATION_CONSTANTS } from './integration.constants';
import { RetryService } from './retry.service';
import {
  FailureCategory,
  HttpRequestConfig,
  HttpResponse,
  RetryConfig,
} from './integration.types';
import { ProviderHttpError } from './provider-http.error';

const MAX_SNIPPET_LENGTH = 300;
const SENSITIVE_PARAM_PATTERN = /^(api[-_]?key|appid|access[-_]?token|token|key|secret|password|auth)$/i;
const SENSITIVE_HEADER_PATTERN = /^(authorization|x-api-key|x-agrisense-service-token|proxy-authorization)$/i;

/**
 * BaseHttpClient
 *
 * Centralized HTTP client for all external API communication in AgriSense.
 * Enforces configurable timeouts, RetryService bounded retries, sanitized
 * error preservation, and credential redaction across URLs, headers, and logs.
 */
@Injectable()
export class BaseHttpClient {
  private readonly logger = new Logger(BaseHttpClient.name);

  constructor(private readonly retryService: RetryService) {}

  async get<T>(
    url: string,
    options?: Omit<HttpRequestConfig, 'url' | 'method' | 'body'>,
    retryConfig?: RetryConfig,
  ): Promise<HttpResponse<T>> {
    return this.request<T>({ url, method: 'GET', ...options }, retryConfig);
  }

  async post<T>(
    url: string,
    body: unknown,
    options?: Omit<HttpRequestConfig, 'url' | 'method' | 'body'>,
    retryConfig?: RetryConfig,
  ): Promise<HttpResponse<T>> {
    return this.request<T>({ url, method: 'POST', body, ...options }, retryConfig);
  }

  async put<T>(
    url: string,
    body: unknown,
    options?: Omit<HttpRequestConfig, 'url' | 'method' | 'body'>,
    retryConfig?: RetryConfig,
  ): Promise<HttpResponse<T>> {
    return this.request<T>({ url, method: 'PUT', body, ...options }, retryConfig);
  }

  async delete<T>(
    url: string,
    options?: Omit<HttpRequestConfig, 'url' | 'method' | 'body'>,
    retryConfig?: RetryConfig,
  ): Promise<HttpResponse<T>> {
    return this.request<T>({ url, method: 'DELETE', ...options }, retryConfig);
  }

  private async request<T>(
    config: HttpRequestConfig,
    retryConfig?: RetryConfig,
  ): Promise<HttpResponse<T>> {
    const method = config.method ?? 'GET';
    const fullUrl = this.buildUrl(config.url, config.params);
    const safeUrl = this.redactSensitiveQueryParams(fullUrl);
    const timeoutMs =
      config.timeoutMs ?? INTEGRATION_CONSTANTS.DEFAULT_TIMEOUT_MS;
    const provider = config.provider ?? this.inferProviderName(safeUrl);
    const operation = config.operation ?? `${method} ${this.safePathLabel(safeUrl)}`;
    const context = `${provider}:${operation}`;

    return this.retryService.execute<HttpResponse<T>>(
      () => this.executeRequest<T>(fullUrl, safeUrl, method, config, timeoutMs, provider, operation),
      context,
      retryConfig,
    );
  }

  private async executeRequest<T>(
    url: string,
    safeUrl: string,
    method: string,
    config: HttpRequestConfig,
    timeoutMs: number,
    provider: string,
    operation: string,
  ): Promise<HttpResponse<T>> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    const startTime = Date.now();

    const secretsToRedact = this.collectSecrets(config);
    this.logger.log(
      `→ provider=${provider} op="${operation}" ${method} ${safeUrl} headers=${JSON.stringify(this.redactHeaders(config.headers))}`,
    );

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...config.headers,
      };

      const fetchOptions: RequestInit = {
        method,
        headers,
        signal: controller.signal,
      };

      if (config.body && method !== 'GET' && method !== 'DELETE') {
        fetchOptions.body = JSON.stringify(config.body);
      }

      const response = await fetch(url, fetchOptions);
      const durationMs = Date.now() - startTime;
      const responseHeaders = this.extractHeaders(response.headers);

      this.logger.log(
        `← provider=${provider} op="${operation}" status=${response.status} durationMs=${durationMs} ${method} ${safeUrl}`,
      );

      const rawText = await this.safeReadText(response);

      if (!response.ok) {
        const providerMessage = this.sanitizeProviderMessage(rawText, secretsToRedact);
        const failureCategory = this.classifyStatus(response.status);
        const retryable = (INTEGRATION_CONSTANTS.RETRYABLE_STATUS_CODES as readonly number[]).includes(
          response.status,
        );
        const retryAfterMs = this.parseRetryAfterMs(responseHeaders['retry-after']);

        this.logger.error(
          `provider=${provider} op="${operation}" status=${response.status} category=${failureCategory} durationMs=${durationMs} url=${safeUrl}${providerMessage ? ` detail="${providerMessage}"` : ''}`,
        );

        throw new ProviderHttpError({
          provider,
          operation,
          failureCategory,
          statusCode: response.status,
          durationMs,
          retryable,
          retryAfterMs,
          providerMessage,
          message: providerMessage
            ? `${provider} returned HTTP ${response.status}: ${providerMessage}`
            : `${provider} returned HTTP ${response.status}`,
        });
      }

      let data: T;
      try {
        data = (rawText ? JSON.parse(rawText) : {}) as T;
      } catch {
        this.logger.error(
          `provider=${provider} op="${operation}" category=malformed_json durationMs=${durationMs} url=${safeUrl}`,
        );
        throw new ProviderHttpError({
          provider,
          operation,
          failureCategory: 'malformed_json',
          statusCode: response.status,
          durationMs,
          retryable: false,
          message: `${provider} returned malformed JSON (HTTP ${response.status}).`,
        });
      }

      return { data, status: response.status, headers: responseHeaders, durationMs };
    } catch (error: any) {
      const durationMs = Date.now() - startTime;

      if (error instanceof ProviderHttpError) {
        throw error;
      }

      if (error?.name === 'AbortError') {
        this.logger.error(
          `provider=${provider} op="${operation}" category=timeout durationMs=${durationMs} url=${safeUrl}`,
        );
        throw new ProviderHttpError({
          provider,
          operation,
          failureCategory: 'timeout',
          durationMs,
          retryable: true,
          message: `${provider} request timed out after ${timeoutMs}ms`,
        });
      }

      const { category, retryable } = this.classifyNetworkError(error);
      const sanitizedErr = this.redactSecrets(String(error?.message || error?.name || 'network error'), secretsToRedact);
      this.logger.error(
        `provider=${provider} op="${operation}" category=${category} durationMs=${durationMs} url=${safeUrl} detail="${sanitizedErr}"`,
      );
      throw new ProviderHttpError({
        provider,
        operation,
        failureCategory: category,
        durationMs,
        retryable,
        message: `${provider} communication failed (${category}): ${sanitizedErr}`,
      });
    } finally {
      clearTimeout(timeoutId);
    }
  }

  private classifyStatus(status: number): FailureCategory {
    if (status === 401 || status === 403) return 'auth_error';
    if (status === 404) return 'not_found';
    if (status === 429) return 'rate_limited';
    if (status >= 400 && status < 500) return 'client_error';
    if (status >= 500) return 'server_error';
    return 'network_error';
  }

  private classifyNetworkError(error: any): { category: FailureCategory; retryable: boolean } {
    const code = error?.code || error?.cause?.code || '';
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
      return { category: 'dns_failure', retryable: true };
    }
    if (
      code === 'ECONNREFUSED' ||
      code === 'ECONNRESET' ||
      code === 'EHOSTUNREACH' ||
      code === 'ENETUNREACH' ||
      code === 'EPIPE' ||
      code === 'UND_ERR_SOCKET'
    ) {
      return { category: 'connection_failure', retryable: true };
    }
    if (
      code === 'ETIMEDOUT' ||
      code === 'ECONNABORTED' ||
      code === 'UND_ERR_CONNECT_TIMEOUT' ||
      code === 'UND_ERR_HEADERS_TIMEOUT' ||
      code === 'UND_ERR_BODY_TIMEOUT'
    ) {
      return { category: 'timeout', retryable: true };
    }
    return { category: 'network_error', retryable: false };
  }

  private parseRetryAfterMs(header?: string): number | undefined {
    if (!header) return undefined;
    const trimmed = header.trim();
    if (/^\d+(\.\d+)?$/.test(trimmed)) {
      return Math.max(0, Math.round(Number(trimmed) * 1000));
    }
    const parsedDate = Date.parse(trimmed);
    if (!Number.isNaN(parsedDate)) {
      return Math.max(0, parsedDate - Date.now());
    }
    return undefined;
  }

  private async safeReadText(response: Response): Promise<string> {
    try {
      if (typeof response.text === 'function') {
        return await response.text();
      }
      if (typeof response.json === 'function') {
        const parsed = await response.json();
        return JSON.stringify(parsed);
      }
    } catch {
      return '';
    }
    return '';
  }

  private extractHeaders(headers: Headers): Record<string, string> {
    const result: Record<string, string> = {};
    if (headers && typeof headers.forEach === 'function') {
      headers.forEach((value, key) => {
        result[key.toLowerCase()] = value;
      });
    }
    return result;
  }

  private sanitizeProviderMessage(rawText: string, secrets: string[]): string | undefined {
    const trimmed = (rawText || '').trim();
    if (!trimmed) return undefined;

    let candidate = trimmed;
    try {
      const parsed = JSON.parse(trimmed);
      candidate =
        parsed?.message ||
        parsed?.error?.message ||
        (typeof parsed?.error === 'string' ? parsed.error : '') ||
        parsed?.detail ||
        trimmed;
    } catch {
      // plain text error snippet
    }

    const sanitized = this.redactSecrets(String(candidate), secrets)
      .replace(/\s+/g, ' ')
      .trim();
    return sanitized ? sanitized.slice(0, MAX_SNIPPET_LENGTH) : undefined;
  }

  private collectSecrets(config: HttpRequestConfig): string[] {
    const secrets: string[] = [];
    if (config.params) {
      for (const [k, v] of Object.entries(config.params)) {
        if (SENSITIVE_PARAM_PATTERN.test(k) && String(v).trim().length >= 4) {
          secrets.push(String(v).trim());
        }
      }
    }
    if (config.headers) {
      for (const [k, v] of Object.entries(config.headers)) {
        if (SENSITIVE_HEADER_PATTERN.test(k) && v.trim().length >= 4) {
          const trimmed = v.trim();
          secrets.push(trimmed);
          const stripped = trimmed.replace(/^(?:Bearer|Basic|Token)\s+/i, '').trim();
          if (stripped.length >= 4 && stripped !== trimmed) {
            secrets.push(stripped);
          }
        }
      }
    }
    return secrets;
  }

  private redactHeaders(headers?: Record<string, string>): Record<string, string> {
    if (!headers) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(headers)) {
      out[k] = SENSITIVE_HEADER_PATTERN.test(k) ? '[REDACTED]' : v;
    }
    return out;
  }

  private redactSecrets(text: string, secrets: string[]): string {
    let clean = text.replace(
      /([?&](?:api[-_]?key|appid|access[-_]?token|token|key|secret)=)[^&\s]+/gi,
      '$1[REDACTED]',
    );
    clean = clean.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[REDACTED]');
    for (const s of secrets) {
      if (s) {
        clean = clean.split(s).join('[REDACTED]');
      }
    }
    return clean;
  }

  private buildUrl(
    base: string,
    params?: Record<string, string | number | boolean>,
  ): string {
    if (!params || Object.keys(params).length === 0) return base;
    const qs = Object.entries(params)
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
      .join('&');
    const sep = base.includes('?') ? '&' : '?';
    return `${base}${sep}${qs}`;
  }

  private redactSensitiveQueryParams(url: string): string {
    try {
      const parsed = new URL(url);
      for (const key of parsed.searchParams.keys()) {
        if (SENSITIVE_PARAM_PATTERN.test(key)) {
          parsed.searchParams.set(key, '[REDACTED]');
        }
      }
      return parsed.toString();
    } catch {
      return '[invalid external URL]';
    }
  }

  private inferProviderName(safeUrl: string): string {
    try {
      const host = new URL(safeUrl).hostname.toLowerCase();
      if (host.includes('openweathermap.org')) return INTEGRATION_CONSTANTS.PROVIDERS.OPENWEATHER;
      if (host.includes('data.gov.in')) return INTEGRATION_CONSTANTS.PROVIDERS.DATA_GOV_IN_AGMARKNET;
      if (host.includes('mandi-api')) return INTEGRATION_CONSTANTS.PROVIDERS.MANDI_API;
      if (host.includes('isric.org')) return INTEGRATION_CONSTANTS.PROVIDERS.SOILGRIDS;
      return host;
    } catch {
      return 'external';
    }
  }

  private safePathLabel(safeUrl: string): string {
    try {
      return new URL(safeUrl).pathname;
    } catch {
      return 'request';
    }
  }
}
