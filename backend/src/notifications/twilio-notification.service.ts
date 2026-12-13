import { Injectable, Logger } from '@nestjs/common';
import twilio from 'twilio';
import { TwilioValidatedConfig, validateTwilioEnvironment } from '../config/notifications.config';
import { resolveTwilioWhatsAppPayload } from './twilio-templates';

const E164_REGEX = /^\+[1-9]\d{7,14}$/;

/**
 * Twilio error codes where retrying or switching channels on the same invalid target
 * should not loop as a transient delivery issue.
 */
export const PERMANENT_TWILIO_ERROR_CODES = new Set<number>([
  21211, // Invalid 'To' Phone Number
  21214, // 'To' phone number cannot be reached
  21217, // Phone number does not appear to be valid
  21219, // 'To' phone number not verified (trial restriction)
  21408, // Permission to send an SMS has not been enabled for the region
  21610, // Attempt to send to unsubscribed recipient (STOP)
  21612, // The 'To' phone number is not currently reachable via SMS
  21614, // 'To' number is not a valid mobile number
  63003, // Channel could not find To address (not registered on WhatsApp)
  63016, // Failed to send freeform message outside the 24-hour window
  63018, // Rate / account channel restriction / opt-out
  63024, // Invalid message recipient
  63027, // Template does not exist or language not approved
  63049, // Meta refused delivery for marketing/template rule
]);

export const STOP_OPT_OUT_TWILIO_CODES = new Set<number>([21610]);
export const INVALID_PHONE_TWILIO_CODES = new Set<number>([21211, 21217, 21614, 63024]);

export type NotificationErrorCode =
  | 'PROVIDER_NOT_CONFIGURED'
  | 'INVALID_PHONE_NUMBER'
  | 'PHONE_NOT_VERIFIED'
  | 'CONSENT_REVOKED'
  | 'WHATSAPP_TEMPLATE_REQUIRED'
  | 'TWILIO_OPT_OUT'
  | 'TWILIO_PERMANENT_REJECTION'
  | 'TWILIO_TRANSIENT_ERROR';

export class NotificationDeliveryError extends Error {
  readonly code: NotificationErrorCode;
  readonly retryable: boolean;
  readonly allowChannelFallback: boolean;
  readonly providerErrorCode?: number;
  readonly revokeConsent?: boolean;

  constructor(
    message: string,
    options: {
      code: NotificationErrorCode;
      retryable: boolean;
      allowChannelFallback: boolean;
      providerErrorCode?: number;
      revokeConsent?: boolean;
    },
  ) {
    super(message);
    this.name = 'NotificationDeliveryError';
    this.code = options.code;
    this.retryable = options.retryable;
    this.allowChannelFallback = options.allowChannelFallback;
    this.providerErrorCode = options.providerErrorCode;
    this.revokeConsent = options.revokeConsent;
  }
}

export function normalizeE164Phone(rawPhone: string): string {
  const trimmed = String(rawPhone || '').trim();
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return trimmed;
  if (trimmed.startsWith('+')) return `+${digits}`;
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `+91${digits.slice(1)}`;
  return `+${digits}`;
}

export function assertValidE164Phone(rawPhone: string): string {
  const normalized = normalizeE164Phone(rawPhone);
  if (!E164_REGEX.test(normalized)) {
    throw new NotificationDeliveryError(
      'Farmer mobile number is not in valid E.164 format.',
      {
        code: 'INVALID_PHONE_NUMBER',
        retryable: false,
        allowChannelFallback: false,
      },
    );
  }
  return normalized;
}

export function maskPhoneNumber(rawPhone?: string | null): string | null {
  if (!rawPhone) return null;
  const normalized = normalizeE164Phone(rawPhone);
  if (normalized.length <= 6) return '***';
  const prefix = normalized.slice(0, 3);
  const suffix = normalized.slice(-4);
  return `${prefix}${'•'.repeat(Math.max(2, normalized.length - 7))}${suffix}`;
}

export interface TwilioSendResult {
  id: string;
  status: string;
  response: Record<string, unknown>;
}

export interface TwilioClientLike {
  messages: {
    create(params: Record<string, unknown>): Promise<{
      sid: string;
      status?: string;
      dateCreated?: Date;
      errorCode?: number | null;
      errorMessage?: string | null;
      numSegments?: string;
    }>;
  };
}

@Injectable()
export class TwilioNotificationService {
  private readonly logger = new Logger(TwilioNotificationService.name);
  private clientFactory?: (accountSid: string, authToken: string) => TwilioClientLike;
  private signatureValidator?: (authToken: string, signature: string, url: string, params: Record<string, unknown>) => boolean;

  setTestHooks(hooks: {
    clientFactory?: (accountSid: string, authToken: string) => TwilioClientLike;
    signatureValidator?: (authToken: string, signature: string, url: string, params: Record<string, unknown>) => boolean;
  }): void {
    this.clientFactory = hooks.clientFactory;
    this.signatureValidator = hooks.signatureValidator;
  }

  getConfig(env: NodeJS.ProcessEnv = process.env): TwilioValidatedConfig {
    return validateTwilioEnvironment(env, { logSummary: false });
  }

  isWhatsAppConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
    const cfg = this.getConfig(env);
    return cfg.enabled && cfg.whatsappActive;
  }

  isSmsConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
    const cfg = this.getConfig(env);
    return cfg.smsActive;
  }

  validateWebhookSignature(input: {
    signature?: string;
    url: string;
    params: Record<string, unknown>;
    env?: NodeJS.ProcessEnv;
  }): boolean {
    const cfg = this.getConfig(input.env);
    if (!cfg.authToken || !input.signature) return false;
    const validator = this.signatureValidator ?? ((token, sig, url, body) => twilio.validateRequest(token, sig, url, body as Record<string, any>));
    try {
      return Boolean(validator(cfg.authToken, input.signature.trim(), input.url, input.params));
    } catch {
      return false;
    }
  }

  async sendWhatsApp(input: {
    to: string;
    notificationType: string;
    farmerName: string;
    body: string;
    language: string;
    payload?: Record<string, unknown> | null;
  }): Promise<TwilioSendResult> {
    const cfg = this.getConfig();
    if (!cfg.enabled || !cfg.whatsappActive) {
      throw new NotificationDeliveryError(
        'Twilio WhatsApp provider is disabled or missing valid credentials.',
        {
          code: 'PROVIDER_NOT_CONFIGURED',
          retryable: true,
          allowChannelFallback: true,
        },
      );
    }

    const normalizedTo = assertValidE164Phone(input.to);
    const resolved = resolveTwilioWhatsAppPayload({
      config: cfg,
      notificationType: input.notificationType,
      farmerName: input.farmerName,
      body: input.body,
      language: input.language,
      payload: input.payload,
    });

    if (!resolved.allowed) {
      throw new NotificationDeliveryError(
        resolved.reason || 'Approved WhatsApp template is required.',
        {
          code: 'WHATSAPP_TEMPLATE_REQUIRED',
          retryable: false,
          allowChannelFallback: true,
        },
      );
    }

    const messageParams: Record<string, unknown> = {
      from: cfg.whatsappFrom,
      to: `whatsapp:${normalizedTo}`,
    };
    if (resolved.mode === 'content_template' && resolved.contentSid) {
      messageParams.contentSid = resolved.contentSid;
      messageParams.contentVariables = JSON.stringify(resolved.contentVariables ?? {});
    } else {
      messageParams.body = resolved.body;
    }
    if (cfg.statusCallbackUrl) {
      messageParams.statusCallback = cfg.statusCallbackUrl;
    }

    return this.executeCreate(cfg, 'whatsapp', normalizedTo, messageParams, {
      templateMode: resolved.mode,
      templateCategory: resolved.category,
      contentSid: resolved.contentSid ?? null,
      sandboxMode: cfg.sandboxMode,
    });
  }

  async sendSms(input: {
    to: string;
    body: string;
  }): Promise<TwilioSendResult> {
    const cfg = this.getConfig();
    if (!cfg.smsActive) {
      throw new NotificationDeliveryError(
        'SMS provider credentials are not configured',
        {
          code: 'PROVIDER_NOT_CONFIGURED',
          retryable: true,
          allowChannelFallback: false,
        },
      );
    }

    const normalizedTo = assertValidE164Phone(input.to);
    const messageParams: Record<string, unknown> = {
      from: cfg.smsFrom,
      to: normalizedTo,
      body: input.body,
    };
    if (cfg.statusCallbackUrl) {
      messageParams.statusCallback = cfg.statusCallbackUrl;
    }

    return this.executeCreate(cfg, 'sms', normalizedTo, messageParams, {
      sandboxMode: cfg.sandboxMode,
    });
  }

  private createClient(cfg: TwilioValidatedConfig): TwilioClientLike {
    if (this.clientFactory) {
      return this.clientFactory(cfg.accountSid, cfg.authToken);
    }
    const timeoutMs = Math.max(2000, Number(process.env.NOTIFICATION_HTTP_TIMEOUT_MS || 15_000));
    return twilio(cfg.accountSid, cfg.authToken, {
      lazyLoading: true,
      timeout: timeoutMs,
    } as any) as unknown as TwilioClientLike;
  }

  private async executeCreate(
    cfg: TwilioValidatedConfig,
    channel: 'whatsapp' | 'sms',
    normalizedTo: string,
    params: Record<string, unknown>,
    metadata: Record<string, unknown>,
  ): Promise<TwilioSendResult> {
    const client = this.createClient(cfg);
    try {
      const msg = await client.messages.create(params);
      const rawStatus = String(msg?.status || 'accepted').toLowerCase();
      // Provider acceptance ('accepted'/'queued'/'sent') never guarantees handset delivery.
      const providerStatus = rawStatus === 'delivered' || rawStatus === 'read' ? 'queued' : rawStatus;

      this.logger.log(
        `Twilio ${channel} request accepted | sid=${msg.sid} to=${maskPhoneNumber(normalizedTo)} providerStatus=${providerStatus}`,
      );

      return {
        id: msg.sid,
        status: 'sent',
        response: {
          provider: 'twilio',
          channel,
          sid: msg.sid,
          providerStatus,
          ...metadata,
        },
      };
    } catch (error: any) {
      throw this.classifyTwilioError(channel, normalizedTo, error);
    }
  }

  private classifyTwilioError(
    channel: 'whatsapp' | 'sms',
    normalizedTo: string,
    error: any,
  ): NotificationDeliveryError {
    if (error instanceof NotificationDeliveryError) {
      return error;
    }

    const twilioCode = Number(error?.code);
    const status = Number(error?.status);
    const rawMessage = typeof error?.message === 'string' && error.message.trim()
      ? error.message.trim()
      : `HTTP ${status || 'error'}`;
    const maskedTo = maskPhoneNumber(normalizedTo);

    if (Number.isFinite(twilioCode) && STOP_OPT_OUT_TWILIO_CODES.has(twilioCode)) {
      this.logger.warn(
        `Twilio ${channel} permanent opt-out | code=${twilioCode} to=${maskedTo}`,
      );
      return new NotificationDeliveryError(`Recipient opted out (Twilio ${twilioCode})`, {
        code: 'TWILIO_OPT_OUT',
        retryable: false,
        allowChannelFallback: false,
        providerErrorCode: twilioCode,
        revokeConsent: true,
      });
    }

    if (Number.isFinite(twilioCode) && INVALID_PHONE_TWILIO_CODES.has(twilioCode)) {
      this.logger.warn(
        `Twilio ${channel} invalid phone rejection | code=${twilioCode} to=${maskedTo}`,
      );
      return new NotificationDeliveryError(`Invalid recipient phone number (Twilio ${twilioCode})`, {
        code: 'INVALID_PHONE_NUMBER',
        retryable: false,
        allowChannelFallback: false,
        providerErrorCode: twilioCode,
      });
    }

    if (Number.isFinite(twilioCode) && PERMANENT_TWILIO_ERROR_CODES.has(twilioCode)) {
      this.logger.warn(
        `Twilio ${channel} permanent rejection | code=${twilioCode} to=${maskedTo}`,
      );
      return new NotificationDeliveryError(
        `Twilio rejected ${channel} message (code ${twilioCode}): ${rawMessage}`,
        {
          code: 'TWILIO_PERMANENT_REJECTION',
          retryable: false,
          allowChannelFallback: channel === 'whatsapp',
          providerErrorCode: twilioCode,
        },
      );
    }

    const safePrefix = channel === 'whatsapp' ? 'WhatsApp' : 'SMS';
    this.logger.warn(
      `Twilio ${channel} transient/API failure | status=${status || 'n/a'} code=${Number.isFinite(twilioCode) ? twilioCode : 'n/a'} to=${maskedTo}: ${rawMessage}`,
    );
    return new NotificationDeliveryError(
      `${safePrefix} provider rejected message: ${rawMessage}`,
      {
        code: 'TWILIO_TRANSIENT_ERROR',
        retryable: true,
        allowChannelFallback: channel === 'whatsapp',
        providerErrorCode: Number.isFinite(twilioCode) ? twilioCode : undefined,
      },
    );
  }
}
