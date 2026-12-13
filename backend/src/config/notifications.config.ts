import { Logger } from '@nestjs/common';
import { registerAs } from '@nestjs/config';

const logger = new Logger('NotificationsConfig');

const TWILIO_PLACEHOLDER_VALUES = new Set([
  '',
  'whatsapp:',
  'your_twilio_account_sid',
  'your_twilio_auth_token',
  'ac_your_account_sid',
  'replace_me',
]);

export const TWILIO_CONTENT_SID_ENV_MAP = {
  weather_alert: 'TWILIO_CONTENT_SID_WEATHER_ALERT',
  crop_reminder: 'TWILIO_CONTENT_SID_CROP_REMINDER',
  calendar_update: 'TWILIO_CONTENT_SID_CALENDAR_UPDATE',
  market_price_alert: 'TWILIO_CONTENT_SID_MARKET_UPDATE',
  market_update: 'TWILIO_CONTENT_SID_MARKET_UPDATE',
  marketplace_new_order: 'TWILIO_CONTENT_SID_MARKET_UPDATE',
  marketplace_order_confirmed: 'TWILIO_CONTENT_SID_MARKET_UPDATE',
  marketplace_order_packed: 'TWILIO_CONTENT_SID_MARKET_UPDATE',
  marketplace_order_shipped: 'TWILIO_CONTENT_SID_MARKET_UPDATE',
  marketplace_order_delivered: 'TWILIO_CONTENT_SID_MARKET_UPDATE',
  marketplace_order_cancelled: 'TWILIO_CONTENT_SID_MARKET_UPDATE',
  disease_alert: 'TWILIO_CONTENT_SID_DISEASE_ALERT',
  farmer_announcement: 'TWILIO_CONTENT_SID_ANNOUNCEMENT',
  system_announcement: 'TWILIO_CONTENT_SID_ANNOUNCEMENT',
  daily_digest: 'TWILIO_CONTENT_SID_DAILY_DIGEST',
} as const;

export interface TwilioValidatedConfig {
  enabled: boolean;
  sandboxMode: boolean;
  whatsappActive: boolean;
  smsActive: boolean;
  accountSid: string;
  authToken: string;
  whatsappFrom: string;
  smsFrom: string;
  statusCallbackUrl: string;
  allowFreeformInSandbox: boolean;
  contentSids: Record<string, string>;
}

function isNonPlaceholderTwilioValue(value?: string): boolean {
  const trimmed = (value ?? '').trim();
  return Boolean(trimmed) && !TWILIO_PLACEHOLDER_VALUES.has(trimmed.toLowerCase());
}

export function validateTwilioEnvironment(
  env: NodeJS.ProcessEnv = process.env,
  options: { logSummary?: boolean; requireCompleteWhenEnabled?: boolean } = {},
): TwilioValidatedConfig {
  const requestedEnabled = (env.TWILIO_ENABLED ?? 'false').trim().toLowerCase() === 'true';
  const sandboxMode = (env.TWILIO_SANDBOX_MODE ?? 'true').trim().toLowerCase() !== 'false';
  const allowFreeformInSandbox =
    (env.TWILIO_WHATSAPP_ALLOW_FREEFORM_SANDBOX ?? 'true').trim().toLowerCase() !== 'false';

  const accountSid = isNonPlaceholderTwilioValue(env.TWILIO_ACCOUNT_SID)
    ? env.TWILIO_ACCOUNT_SID!.trim()
    : '';
  const authToken = isNonPlaceholderTwilioValue(env.TWILIO_AUTH_TOKEN)
    ? env.TWILIO_AUTH_TOKEN!.trim()
    : '';

  if (accountSid && !/^AC[a-f0-9]{32}$/i.test(accountSid)) {
    throw new Error('TWILIO_ACCOUNT_SID must start with "AC" followed by 32 hex characters.');
  }

  const rawWhatsappFrom = (env.TWILIO_WHATSAPP_FROM ?? '').trim();
  let whatsappFrom = '';
  if (rawWhatsappFrom && rawWhatsappFrom.toLowerCase() !== 'whatsapp:') {
    const normalizedWa = rawWhatsappFrom.startsWith('whatsapp:')
      ? rawWhatsappFrom
      : `whatsapp:${rawWhatsappFrom}`;
    if (!/^whatsapp:\+[1-9]\d{7,14}$/.test(normalizedWa)) {
      throw new Error(
        'TWILIO_WHATSAPP_FROM must be in Twilio WhatsApp format (whatsapp:+<E.164>) or blank "whatsapp:".',
      );
    }
    whatsappFrom = normalizedWa;
  }

  const rawSmsFrom = (env.TWILIO_FROM_NUMBER ?? '').trim();
  let smsFrom = '';
  if (isNonPlaceholderTwilioValue(rawSmsFrom)) {
    if (!/^\+[1-9]\d{7,14}$/.test(rawSmsFrom)) {
      throw new Error('TWILIO_FROM_NUMBER must be in valid E.164 format (+<country><number>).');
    }
    smsFrom = rawSmsFrom;
  }

  const rawCallback = (env.TWILIO_STATUS_CALLBACK_URL ?? '').trim();
  const webhookBase = (env.NOTIFICATION_WEBHOOK_BASE_URL ?? '').trim();
  let statusCallbackUrl = '';
  if (rawCallback) {
    let parsed: URL;
    try {
      parsed = new URL(rawCallback);
    } catch {
      throw new Error('TWILIO_STATUS_CALLBACK_URL must be a valid HTTP(S) URL.');
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('TWILIO_STATUS_CALLBACK_URL must use HTTP or HTTPS.');
    }
    statusCallbackUrl = rawCallback.replace(/\/+$/, '');
  } else if (webhookBase) {
    let parsed: URL;
    try {
      parsed = new URL(webhookBase);
    } catch {
      throw new Error('NOTIFICATION_WEBHOOK_BASE_URL must be a valid HTTP(S) URL.');
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('NOTIFICATION_WEBHOOK_BASE_URL must use HTTP or HTTPS.');
    }
    statusCallbackUrl = `${webhookBase.replace(/\/+$/, '')}/notifications/webhooks/twilio`;
  }

  const contentSids: Record<string, string> = {};
  for (const [category, envName] of Object.entries(TWILIO_CONTENT_SID_ENV_MAP)) {
    const val = (env[envName] ?? '').trim();
    if (!val) continue;
    if (!/^HX[a-f0-9]{32}$/i.test(val)) {
      throw new Error(`${envName} must be a valid Twilio Content SID starting with "HX" (34 chars).`);
    }
    contentSids[category] = val;
  }
  if (!contentSids.calendar_update && contentSids.crop_reminder) {
    contentSids.calendar_update = contentSids.crop_reminder;
  }

  const hasCredentials = Boolean(accountSid && authToken);
  if (requestedEnabled && !hasCredentials && options.requireCompleteWhenEnabled) {
    throw new Error(
      'TWILIO_ENABLED=true requires valid non-placeholder TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN.',
    );
  }
  if (requestedEnabled && !whatsappFrom && !smsFrom && options.requireCompleteWhenEnabled) {
    throw new Error(
      'TWILIO_ENABLED=true requires TWILIO_WHATSAPP_FROM (whatsapp:+...) or TWILIO_FROM_NUMBER.',
    );
  }

  const whatsappActive = Boolean(requestedEnabled && hasCredentials && whatsappFrom);
  const smsActive = Boolean(hasCredentials && smsFrom && (requestedEnabled || (env.TWILIO_ENABLED ?? '').trim() === ''));
  const enabled = Boolean(requestedEnabled && hasCredentials && (Boolean(whatsappFrom) || Boolean(smsFrom)));

  if (options.logSummary !== false) {
    logger.log(
      `Twilio config validated | enabled=${enabled} (requested=${requestedEnabled}) sandboxMode=${sandboxMode} whatsappSenderConfigured=${Boolean(whatsappFrom)} smsSenderConfigured=${Boolean(smsFrom)} callbackConfigured=${Boolean(statusCallbackUrl)} templatesConfigured=${new Set(Object.values(contentSids)).size}`,
    );
  }

  return {
    enabled,
    sandboxMode,
    whatsappActive,
    smsActive,
    accountSid,
    authToken,
    whatsappFrom,
    smsFrom,
    statusCallbackUrl,
    allowFreeformInSandbox,
    contentSids,
  };
}

export default registerAs('notifications', () => ({
  dailyDeliveryTime: process.env.NOTIFICATION_DEFAULT_TIME || '08:00',
  defaultTimezone: process.env.NOTIFICATION_DEFAULT_TIMEZONE || 'Asia/Kolkata',
  defaultLanguage: process.env.NOTIFICATION_DEFAULT_LANGUAGE || 'en-kn',
  schedulerEnabled: process.env.NOTIFICATION_SCHEDULER_ENABLED !== 'false',
  schedulerPollMs: Number(process.env.NOTIFICATION_SCHEDULER_POLL_MS || 60_000),
  twilio: validateTwilioEnvironment(process.env, { logSummary: true }),
}));
