export const NOTIFICATION_LANGUAGE_DEFAULT = 'en-kn';
export const VERIFIED_NOTIFICATION_LANGUAGES = ['en', 'en-kn', 'kn'] as const;

export function formatEventDate(value: Date | string): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  return String(value).slice(0, 10);
}

export function shouldIncludeKannada(preference: string | null | undefined): boolean {
  return String(preference || '').toLowerCase().includes('kn');
}

export function getDeliveryLanguage(preference: string): 'en' | 'en-kn' | 'kn' {
  const normalized = String(preference || '').toLowerCase();
  if (normalized === 'kn') return 'kn';
  if (normalized.includes('kn')) return 'en-kn';
  return 'en';
}

export function renderDailyDigest(input: { dateLabel: string; sections: string[]; language?: string }): string | null {
  const sections = input.sections.map((section) => section.trim()).filter(Boolean);
  if (!sections.length) return null;
  const header = shouldIncludeKannada(input.language)
    ? `AgriSense ದೈನಂದಿನ ನವೀಕರಣ · ${input.dateLabel}`
    : `AgriSense Daily Update · ${input.dateLabel}`;
  return [header, ...sections.map((section) => `• ${section}`)].join('\n');
}

export function buildDigestMessage(
  name: string,
  events: Array<{ taskName: string; eventDate: Date | string }>,
  language: string,
  now = new Date(),
): string {
  if (!events.length) return '';
  const todayIso = now.toISOString().slice(0, 10);
  const lines = events.map((event) => {
    const dateStr = formatEventDate(event.eventDate);
    const state = dateStr < todayIso ? 'OVERDUE' : dateStr === todayIso ? 'DUE TODAY' : 'UPCOMING';
    return `${state}: ${event.taskName} (${dateStr})`;
  });
  return shouldIncludeKannada(language)
    ? `AgriSense ಕಾರ್ಯಗಳ ಸಾರಾಂಶ - ${name}:\n${lines.join('\n')}\nಸಹಾಯ ಬೇಕಿದ್ದರೆ ಈ ಸಂದೇಶಕ್ಕೆ ಉತ್ತರಿಸಿ.`
    : `AgriSense task digest for ${name}:\n${lines.join('\n')}\nOnly reply to this message if you need help.`;
}

export function buildCalendarUpdateMessage(
  name: string,
  events: Array<{
    taskName: string;
    eventDate: Date | string;
    isSuperseded?: boolean;
    isCancelled?: boolean;
    isCompleted?: boolean;
  }>,
  language: string,
): string {
  if (!events.length) return '';
  const lines = events.map((event) => {
    const state = event.isSuperseded
      ? 'REPLACED'
      : event.isCancelled
        ? 'CANCELLED'
        : event.isCompleted
          ? 'COMPLETED'
          : 'UPDATED';
    return `${state}: ${event.taskName} (${formatEventDate(event.eventDate)})`;
  });
  return shouldIncludeKannada(language)
    ? `AgriSense ಬೆಳೆ ಕ್ಯಾಲೆಂಡರ್ ನವೀಕರಣ - ${name}:\n${lines.join('\n')}`
    : `AgriSense crop calendar update for ${name}:\n${lines.join('\n')}`;
}

export function buildAlertMessage(input: {
  notificationType: string;
  name: string;
  payload?: Record<string, unknown> | null;
  fallbackMessage?: string | null;
  language: string;
}): string {
  const payload = input.payload ?? {};
  const explicit =
    (typeof payload.message === 'string' && payload.message.trim()) ||
    (typeof input.fallbackMessage === 'string' && input.fallbackMessage.trim()) ||
    '';
  const kn = shouldIncludeKannada(input.language);

  if (input.notificationType === 'disease_alert') {
    const crop = String(payload.predictedCrop || payload.cropName || 'crop');
    const condition = String(payload.predictedCondition || 'leaf abnormality');
    const tier = String(payload.confidenceTier || '');
    const baseText =
      explicit ||
      (tier === 'UNCERTAIN_LOW_CONFIDENCE'
        ? `Low-confidence AI screening signal on ${crop} (${condition}). Do NOT treat as confirmed diagnosis; inspect in field or consult an agronomist.`
        : `Automated AI screening signal for ${crop}: ${condition}. Verify in the field before chemical treatment.`);
    return kn
      ? `AgriSense ರೋಗ ತಪಾಸಣೆ ಸೂಚನೆ - ${input.name}:\n${baseText}`
      : `AgriSense Disease Screening Alert for ${input.name}:\n${baseText}`;
  }

  if (input.notificationType === 'weather_alert') {
    const title = typeof payload.title === 'string' ? `${payload.title}: ` : '';
    const detail = explicit || 'Severe weather threshold observed for your parcel forecast.';
    return kn
      ? `AgriSense ಹವಾಮಾನ ಎಚ್ಚರಿಕೆ - ${input.name}:\n${title}${detail}`
      : `AgriSense Weather Alert for ${input.name}:\n${title}${detail}`;
  }

  if (input.notificationType === 'crop_reminder') {
    const detail = explicit || 'You have pending or overdue farm calendar tasks requiring attention.';
    return kn
      ? `AgriSense ಕೃಷಿ ಕಾರ್ಯ ಜ್ಞಾಪನೆ - ${input.name}:\n${detail}`
      : `AgriSense Activity Reminder for ${input.name}:\n${detail}`;
  }

  if (input.notificationType.startsWith('marketplace_') || input.notificationType === 'market_price_alert' || input.notificationType === 'market_update') {
    const commodity = typeof payload.commodity === 'string' ? payload.commodity : '';
    const market = typeof payload.market === 'string' ? ` (${payload.market})` : '';
    const detail = explicit || (commodity
      ? `Market price update for ${commodity}${market}.`
      : 'Your AgriSense marketplace or regional market update is ready.');
    return kn
      ? `AgriSense ಮಾರುಕಟ್ಟೆ ಸೂಚನೆ - ${input.name}:\n${detail}`
      : `AgriSense Market Update for ${input.name}:\n${detail}`;
  }

  if (input.notificationType === 'farmer_announcement' || input.notificationType === 'system_announcement' || input.notificationType.startsWith('system_')) {
    const title = typeof payload.title === 'string' && payload.title.trim() ? `${payload.title.trim()}: ` : '';
    const detail = explicit || 'Important update from AgriSense for your farm account.';
    return kn
      ? `AgriSense ಪ್ರಕಟಣೆ - ${input.name}:\n${title}${detail}`
      : `AgriSense Announcement for ${input.name}:\n${title}${detail}`;
  }

  if (!explicit) return '';
  return kn
    ? `AgriSense ಸೂಚನೆ - ${input.name}:\n${explicit}`
    : `AgriSense Notification for ${input.name}:\n${explicit}`;
}
