import { HttpException, Injectable, Logger } from '@nestjs/common';
import { INTEGRATION_CONSTANTS } from './integration.constants';
import { RetryConfig } from './integration.types';
import { ProviderHttpError } from './provider-http.error';

const HARD_MAX_ATTEMPTS = 10;

/**
 * RetryService
 *
 * Bounded exponential-backoff retry utility honoring HTTP status classification,
 * network error retryability, and provider Retry-After headers.
 */
@Injectable()
export class RetryService {
  private readonly logger = new Logger(RetryService.name);

  async execute<T>(
    operation: () => Promise<T>,
    context: string,
    config?: RetryConfig,
  ): Promise<T> {
    const rawMaxRetries =
      config?.maxRetries ?? INTEGRATION_CONSTANTS.DEFAULT_MAX_RETRIES;
    const maxAttempts = Math.min(
      Math.max(1, Number.isFinite(rawMaxRetries) ? Math.floor(rawMaxRetries) : 3),
      HARD_MAX_ATTEMPTS,
    );
    const baseDelayMs = Math.max(
      1,
      config?.baseDelayMs ?? INTEGRATION_CONSTANTS.DEFAULT_RETRY_DELAY_MS,
    );
    const maxDelayMs = Math.max(
      baseDelayMs,
      config?.maxDelayMs ?? INTEGRATION_CONSTANTS.DEFAULT_MAX_RETRY_DELAY_MS,
    );

    let lastError: unknown;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await operation();
      } catch (error: unknown) {
        lastError = error;

        if (!this.isRetryableError(error, config)) {
          this.logger.warn(
            `[${context}] Non-retryable error on attempt ${attempt}/${maxAttempts}: ${this.describeError(error)}`,
          );
          throw error;
        }

        if (attempt >= maxAttempts) {
          this.logger.error(
            `[${context}] Exhausted all ${maxAttempts} attempts. Last error: ${this.describeError(error)}`,
          );
          throw error;
        }

        const delay = this.computeDelayMs(error, attempt, baseDelayMs, maxDelayMs);
        this.logger.warn(
          `[${context}] Attempt ${attempt}/${maxAttempts} failed (${this.describeError(error)}). Retrying in ${delay}ms...`,
        );

        await this.sleep(delay);
      }
    }

    throw (
      lastError ??
      new Error(`[${context}] Retry exhausted with no captured error.`)
    );
  }

  isRetryableError(error: unknown, config?: RetryConfig): boolean {
    if (error instanceof ProviderHttpError) {
      if (
        error.statusCode !== undefined &&
        config?.retryableStatusCodes &&
        config.retryableStatusCodes.includes(error.statusCode)
      ) {
        return true;
      }
      if (
        error.statusCode !== undefined &&
        (INTEGRATION_CONSTANTS.NON_RETRYABLE_STATUS_CODES as readonly number[]).includes(
          error.statusCode,
        )
      ) {
        return false;
      }
      return error.retryable;
    }

    if (error instanceof HttpException) {
      const status = error.getStatus();
      const allowed =
        config?.retryableStatusCodes ??
        INTEGRATION_CONSTANTS.RETRYABLE_STATUS_CODES;
      return (allowed as readonly number[]).includes(status);
    }

    const code = this.extractNetworkCode(error);
    if (code) {
      return [
        'ETIMEDOUT',
        'ECONNRESET',
        'ECONNREFUSED',
        'EHOSTUNREACH',
        'ENETUNREACH',
        'ENOTFOUND',
        'EAI_AGAIN',
        'EPIPE',
        'ECONNABORTED',
        'UND_ERR_CONNECT_TIMEOUT',
        'UND_ERR_HEADERS_TIMEOUT',
        'UND_ERR_BODY_TIMEOUT',
        'UND_ERR_SOCKET',
      ].includes(code);
    }

    if (error instanceof Error && error.name === 'AbortError') {
      return true;
    }

    return false;
  }

  private computeDelayMs(
    error: unknown,
    attempt: number,
    baseDelayMs: number,
    maxDelayMs: number,
  ): number {
    if (
      error instanceof ProviderHttpError &&
      typeof error.retryAfterMs === 'number' &&
      Number.isFinite(error.retryAfterMs) &&
      error.retryAfterMs > 0
    ) {
      const jitter = Math.round(Math.random() * 250);
      return Math.min(maxDelayMs, Math.max(baseDelayMs, error.retryAfterMs + jitter));
    }

    const exponential = baseDelayMs * Math.pow(2, attempt - 1);
    const jitter = 0.8 + Math.random() * 0.4;
    return Math.min(maxDelayMs, Math.round(exponential * jitter));
  }

  private extractNetworkCode(error: unknown): string | undefined {
    const anyErr = error as { code?: string; cause?: { code?: string } } | null;
    return anyErr?.code || anyErr?.cause?.code;
  }

  private describeError(error: unknown): string {
    if (error instanceof ProviderHttpError) {
      return `${error.failureCategory}${error.statusCode ? `(${error.statusCode})` : ''}: ${error.message}`;
    }
    if (error instanceof Error) {
      return error.message;
    }
    return String(error);
  }

  protected sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
