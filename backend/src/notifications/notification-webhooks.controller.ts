import { Body, Controller, Headers, HttpCode, HttpStatus, Post, UnauthorizedException } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import * as crypto from 'crypto';
import { NotificationsService } from './notifications.service';

@ApiTags('Notification Webhooks')
@Controller('notifications/webhooks')
export class NotificationWebhooksController {
  constructor(private readonly notifications: NotificationsService) {}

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

  @Post('whatsapp')
  @HttpCode(HttpStatus.OK)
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
  @ApiOperation({ summary: 'Process Twilio SMS delivery StatusCallback webhooks' })
  async twilioWebhook(
    @Headers('x-agrisense-webhook-secret') webhookSecret: string | undefined,
    @Body() body: any,
  ) {
    this.assertWebhookSecret(webhookSecret);
    const sid = body?.MessageSid || body?.SmsSid;
    const status = body?.MessageStatus || body?.SmsStatus;
    if (!sid || !status) {
      return { processed: 0, ignored: 1 };
    }
    return this.notifications.processProviderStatusWebhook('twilio', [
      {
        providerMessageId: String(sid),
        status: String(status),
        errorMessage: body?.ErrorMessage ? String(body.ErrorMessage) : body?.ErrorCode ? `Twilio error ${body.ErrorCode}` : undefined,
        raw: body,
      },
    ]);
  }
}
