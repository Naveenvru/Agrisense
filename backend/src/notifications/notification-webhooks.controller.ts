import { Body, Controller, Headers, HttpCode, HttpStatus, Optional, Post, Req, UnauthorizedException, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import * as crypto from 'crypto';
import { AuthRateLimit, AuthRateLimitGuard } from '../auth/guards/auth-rate-limit.guard';
import { NotificationsService } from './notifications.service';
import { TwilioNotificationService } from './twilio-notification.service';

@ApiTags('Notification Webhooks')
@Controller('notifications/webhooks')
export class NotificationWebhooksController {
  private fallbackTwilio?: TwilioNotificationService;

  constructor(
    private readonly notifications: NotificationsService,
    @Optional() private readonly twilioService?: TwilioNotificationService,
  ) {}

  private get twilio(): TwilioNotificationService {
    if (!this.fallbackTwilio) {
      this.fallbackTwilio = new TwilioNotificationService();
    }
    return this.twilioService ?? this.fallbackTwilio;
  }

  private assertWebhookSecret(providedSecret?: string): void {
    const expected = process.env.NOTIFICATION_WEBHOOK_SECRET?.trim();
    if (!expected) {
      throw new UnauthorizedException('Notification webhook secret is not configured.');
    }
    const supplied = (providedSecret || '').trim();
    if (!supplied || supplied.length !== expected.length) {
      throw new UnauthorizedException('Invalid webhook verification secret.');
    }
    if (!crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) {
      throw new UnauthorizedException('Invalid webhook verification secret.');
    }
  }

  private resolveTwilioCallbackUrl(req?: any): string {
    const configured = process.env.TWILIO_STATUS_CALLBACK_URL?.trim();
    if (configured) return configured;
    const proto =
      (typeof req?.headers?.['x-forwarded-proto'] === 'string' && req.headers['x-forwarded-proto'].split(',')[0].trim()) ||
      req?.protocol ||
      'https';
    const host =
      (typeof req?.headers?.['x-forwarded-host'] === 'string' && req.headers['x-forwarded-host'].split(',')[0].trim()) ||
      (typeof req?.get === 'function' ? req.get('host') : req?.headers?.host) ||
      'localhost';
    const path = req?.originalUrl || req?.url || '/notifications/webhooks/twilio';
    return `${proto}://${host}${path}`;
  }

  private assertTwilioWebhookAuth(
    twilioSignature: string | undefined,
    webhookSecret: string | undefined,
    req: any,
    body: Record<string, unknown>,
  ): void {
    const authToken = this.twilio.getConfig().authToken;
    if (authToken) {
      const callbackUrl = this.resolveTwilioCallbackUrl(req);
      if (
        this.twilio.validateWebhookSignature({
          signature: twilioSignature,
          url: callbackUrl,
          params: body ?? {},
        })
      ) {
        return;
      }
      throw new UnauthorizedException('Invalid Twilio webhook signature.');
    }
    if (webhookSecret && process.env.NOTIFICATION_WEBHOOK_SECRET?.trim()) {
      this.assertWebhookSecret(webhookSecret);
      return;
    }
    throw new UnauthorizedException('Twilio webhook authentication is not configured.');
  }

  @Post('whatsapp')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AuthRateLimitGuard)
  @AuthRateLimit(120, 60_000)
  @ApiOperation({ summary: 'Process Meta WhatsApp Cloud API delivery status webhooks' })
  async whatsappWebhook(
    @Headers('x-agrisense-webhook-secret') webhookSecret: string | undefined,
    @Body() body: any,
  ) {
    this.assertWebhookSecret(webhookSecret);
    const updates: Array<{ providerMessageId: string; status: string; errorMessage?: string; raw?: Record<string, unknown> }> = [];
    for (const entry of body?.entry ?? []) {
      for (const change of entry?.changes ?? []) {
        for (const s of change?.value?.statuses ?? []) {
          if (!s?.id || !s?.status) continue;
          const err = Array.isArray(s.errors) && s.errors[0]?.message ? String(s.errors[0].message) : undefined;
          updates.push({
            providerMessageId: String(s.id),
            status: String(s.status),
            errorMessage: err,
            raw: s,
          });
        }
      }
    }
    return this.notifications.processProviderStatusWebhook('whatsapp', updates);
  }

  @Post('twilio')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AuthRateLimitGuard)
  @AuthRateLimit(120, 60_000)
  @ApiOperation({ summary: 'Process Twilio WhatsApp and SMS delivery StatusCallback webhooks' })
  async twilioWebhook(
    @Headers('x-twilio-signature') twilioSignature: string | undefined,
    @Headers('x-agrisense-webhook-secret') webhookSecret: string | undefined,
    @Body() body: any,
    @Req() req?: any,
  ) {
    this.assertTwilioWebhookAuth(twilioSignature, webhookSecret, req, body ?? {});
    const sid = body?.MessageSid || body?.SmsSid;
    const status = body?.MessageStatus || body?.SmsStatus;
    if (!sid || !status) {
      return { processed: 0, ignored: 1 };
    }
    const parsedErrorCode = body?.ErrorCode ? Number(body.ErrorCode) : undefined;
    return this.notifications.processProviderStatusWebhook('twilio', [
      {
        providerMessageId: String(sid),
        status: String(status),
        errorCode: Number.isFinite(parsedErrorCode) ? parsedErrorCode : undefined,
        errorMessage: body?.ErrorMessage
          ? String(body.ErrorMessage)
          : body?.ErrorCode
            ? `Twilio error ${body.ErrorCode}`
            : undefined,
        raw: body,
      },
    ]);
  }
}
