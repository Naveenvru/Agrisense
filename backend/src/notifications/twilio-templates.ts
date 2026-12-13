import { TwilioValidatedConfig } from '../config/notifications.config';

export type TwilioTemplateCategory =
  | 'weather_alert'
  | 'crop_reminder'
  | 'market_price_alert'
  | 'disease_alert'
  | 'farmer_announcement'
  | 'daily_digest';

export interface TwilioWhatsAppPayloadResult {
  allowed: boolean;
  mode: 'content_template' | 'sandbox_freeform' | 'session_freeform' | 'blocked_template_required';
  category: TwilioTemplateCategory;
  contentSid?: string;
  contentVariables?: Record<string, string>;
  body?: string;
  reason?: string;
}

export function mapNotificationTypeToTwilioCategory(notificationType: string): TwilioTemplateCategory {
  if (notificationType === 'weather_alert') return 'weather_alert';
  if (notificationType === 'crop_reminder' || notificationType === 'calendar_update') {
    return 'crop_reminder';
  }
  if (
    notificationType === 'market_price_alert' ||
    notificationType === 'market_update' ||
    notificationType.startsWith('marketplace_')
  ) {
    return 'market_price_alert';
  }
  if (notificationType === 'disease_alert') return 'disease_alert';
  if (notificationType === 'daily_digest') return 'daily_digest';
  return 'farmer_announcement';
}

export function hasActiveCustomerServiceWindow(
  payload?: Record<string, unknown> | null,
  now = new Date(),
): boolean {
  const rawExpiry = payload?.customerServiceWindowExpiresAt;
  if (typeof rawExpiry !== 'string' && !(rawExpiry instanceof Date)) {
    return false;
  }
  const parsed = rawExpiry instanceof Date ? rawExpiry.getTime() : Date.parse(rawExpiry);
  return Number.isFinite(parsed) && parsed > now.getTime();
}

export function buildContentTemplateVariables(input: {
  notificationType: string;
  farmerName: string;
  body: string;
  language: string;
  payload?: Record<string, unknown> | null;
}): Record<string, string> {
  const category = mapNotificationTypeToTwilioCategory(input.notificationType);
  const payload = input.payload ?? {};
  const compactSummary = input.body.replace(/\s+/g, ' ').trim().slice(0, 900);

  if (category === 'weather_alert') {
    return {
      '1': input.farmerName,
      '2': String(payload.title || payload.alertType || 'Weather Advisory').slice(0, 120),
      '3': String(payload.message || compactSummary).slice(0, 500),
      '4': String(payload.observedDateIst || new Date().toISOString().slice(0, 10)),
    };
  }

  if (category === 'crop_reminder') {
    return {
      '1': input.farmerName,
      '2': compactSummary.slice(0, 500),
      '3': String(payload.dueDate || payload.observedDateIst || new Date().toISOString().slice(0, 10)),
    };
  }

  if (category === 'market_price_alert') {
    return {
      '1': input.farmerName,
      '2': String(payload.commodity || 'Crop').slice(0, 80),
      '3': String(payload.market || payload.district || 'Regional Mandi').slice(0, 100),
      '4': String(payload.priceSummary || payload.message || compactSummary).slice(0, 500),
    };
  }

  if (category === 'disease_alert') {
    return {
      '1': input.farmerName,
      '2': String(payload.predictedCrop || 'Crop').slice(0, 80),
      '3': String(payload.predictedCondition || 'Leaf Abnormality').slice(0, 120),
      '4': String(payload.message || compactSummary).slice(0, 500),
    };
  }

  if (category === 'daily_digest') {
    return {
      '1': input.farmerName,
      '2': new Date().toISOString().slice(0, 10),
      '3': compactSummary.slice(0, 700),
    };
  }

  return {
    '1': input.farmerName,
    '2': String(payload.title || 'AgriSense Update').slice(0, 120),
    '3': compactSummary.slice(0, 600),
  };
}

export function resolveTwilioWhatsAppPayload(input: {
  config: TwilioValidatedConfig;
  notificationType: string;
  farmerName: string;
  body: string;
  language: string;
  payload?: Record<string, unknown> | null;
  now?: Date;
}): TwilioWhatsAppPayloadResult {
  const category = mapNotificationTypeToTwilioCategory(input.notificationType);
  const configuredSid =
    input.config.contentSids[input.notificationType] ||
    input.config.contentSids[category];

  if (configuredSid) {
    return {
      allowed: true,
      mode: 'content_template',
      category,
      contentSid: configuredSid,
      contentVariables: buildContentTemplateVariables({
        notificationType: input.notificationType,
        farmerName: input.farmerName,
        body: input.body,
        language: input.language,
        payload: input.payload,
      }),
    };
  }

  if (hasActiveCustomerServiceWindow(input.payload, input.now)) {
    return {
      allowed: true,
      mode: 'session_freeform',
      category,
      body: input.body,
    };
  }

  if (input.config.sandboxMode && input.config.allowFreeformInSandbox) {
    return {
      allowed: true,
      mode: 'sandbox_freeform',
      category,
      body: input.body,
    };
  }

  return {
    allowed: false,
    mode: 'blocked_template_required',
    category,
    reason: `Approved Twilio Content Template SID is required for production WhatsApp category "${category}" outside an active 24h customer-service window.`,
  };
}
