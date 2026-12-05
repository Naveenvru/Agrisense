import { ServiceUnavailableException } from '@nestjs/common';
import { FailureCategory } from './integration.types';

export interface ProviderHttpErrorOptions {
  provider: string;
  operation: string;
  failureCategory: FailureCategory;
  statusCode?: number;
  durationMs?: number;
  retryable: boolean;
  retryAfterMs?: number;
  providerMessage?: string;
  message: string;
}

/**
 * Normalised external provider error preserving sanitized diagnostics,
 * HTTP status classification, and retryability while remaining a
 * ServiceUnavailableException for NestJS callers.
 */
export class ProviderHttpError extends ServiceUnavailableException {
  readonly provider: string;
  readonly operation: string;
  readonly failureCategory: FailureCategory;
  readonly statusCode?: number;
  readonly durationMs?: number;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;
  readonly providerMessage?: string;

  constructor(options: ProviderHttpErrorOptions) {
    super(options.message);
    this.name = 'ProviderHttpError';
    this.provider = options.provider;
    this.operation = options.operation;
    this.failureCategory = options.failureCategory;
    this.statusCode = options.statusCode;
    this.durationMs = options.durationMs;
    this.retryable = options.retryable;
    this.retryAfterMs = options.retryAfterMs;
    this.providerMessage = options.providerMessage;
  }
}
