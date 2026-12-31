import {
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
  Query,
  RawBodyRequest,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import { NotificationService } from './notification.service';

/**
 * Verifies Meta webhook X-Hub-Signature-256 header against raw request bytes.
 */
export function verifyMetaWebhookSignature(
  rawBody: Buffer | undefined,
  signatureHeader: string | undefined,
  appSecret: string,
): boolean {
  if (!appSecret || !rawBody || !signatureHeader) {
    return false;
  }

  const trimmedHeader = signatureHeader.trim();
  if (!trimmedHeader.startsWith('sha256=')) {
    return false;
  }

  const receivedHex = trimmedHeader.slice('sha256='.length).toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(receivedHex)) {
    return false;
  }

  const expectedHex = createHmac('sha256', appSecret).update(rawBody).digest('hex');

  try {
    return timingSafeEqual(Buffer.from(receivedHex, 'hex'), Buffer.from(expectedHex, 'hex'));
  } catch {
    return false;
  }
}

/**
 * Constant-time token verification hashed to fixed SHA-256 length.
 */
export function verifyTokenConstantTime(provided: string | undefined, expected: string): boolean {
  if (!provided || !expected) return false;
  const providedHash = createHash('sha256').update(provided).digest();
  const expectedHash = createHash('sha256').update(expected).digest();
  return timingSafeEqual(providedHash, expectedHash);
}

/**
 * Meta WhatsApp Cloud API Webhook Controller
 *
 * Public endpoints called directly by Meta servers (authenticated via verify token on GET
 * and X-Hub-Signature-256 HMAC verification on POST).
 *
 * Production URL: https://api.superdrycleaning.com/api/notifications/whatsapp/webhook
 */
@Controller('notifications/whatsapp/webhook')
export class WhatsAppWebhookController {
  private readonly logger = new Logger(WhatsAppWebhookController.name);

  constructor(private readonly notificationService: NotificationService) {}

  /**
   * GET /api/notifications/whatsapp/webhook
   *
   * Handles Meta's webhook verification handshake (hub.mode, hub.verify_token, hub.challenge).
   */
  @Get()
  verifyWebhook(
    @Query('hub.mode') mode: string | undefined,
    @Query('hub.verify_token') verifyToken: string | undefined,
    @Query('hub.challenge') challenge: string | undefined,
    @Res() res: Response,
  ) {
    const expectedToken = (process.env.WHATSAPP_VERIFY_TOKEN || '').trim();

    if (
      mode === 'subscribe' &&
      Boolean(challenge) &&
      verifyTokenConstantTime(verifyToken?.trim(), expectedToken)
    ) {
      this.logger.log('[WhatsAppWebhook] Webhook verification handshake succeeded');
      res.status(HttpStatus.OK).type('text/plain').send(challenge);
      return;
    }

    this.logger.warn('[WhatsAppWebhook] Webhook verification handshake rejected');
    throw new ForbiddenException('Webhook verification failed');
  }

  /**
   * POST /api/notifications/whatsapp/webhook
   *
   * Receives WhatsApp Cloud API delivery/read status updates and incoming customer messages.
   * Rejects requests with missing or invalid X-Hub-Signature-256 signatures.
   */
  @Post()
  @SkipThrottle()
  @HttpCode(HttpStatus.OK)
  async handleWebhook(
    @Headers('x-hub-signature-256') signatureHeader: string | undefined,
    @Req() req: RawBodyRequest<Request>,
  ) {
    const appSecret = (process.env.WHATSAPP_APP_SECRET || process.env.META_APP_SECRET || '').trim();

    const rawBody =
      req.rawBody instanceof Buffer
        ? req.rawBody
        : req.body !== undefined
          ? Buffer.from(JSON.stringify(req.body))
          : undefined;

    if (!verifyMetaWebhookSignature(rawBody, signatureHeader, appSecret)) {
      this.logger.warn('[WhatsAppWebhook] Rejected POST webhook with invalid or missing signature');
      throw new UnauthorizedException('Invalid webhook signature');
    }

    try {
      const summary = await this.notificationService.handleWhatsAppWebhook(req.body);
      return {
        received: true,
        ...summary,
      };
    } catch (err: any) {
      this.logger.error(
        `[WhatsAppWebhook] Safe payload error handling: ${err?.message || 'Error'}`,
      );
      return {
        received: true,
        statusesProcessed: 0,
        messagesProcessed: 0,
        ignored: 1,
      };
    }
  }
}
