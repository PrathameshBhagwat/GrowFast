import { Logger } from '@nestjs/common';
import {
  NotificationProvider,
  NotificationDispatchPayload,
  NotificationDispatchResult,
} from './notification.provider';
import { formatNotificationMessage } from './templates/notification-templates';
import { normalizeWhatsAppPhone } from './notification-config.util';

export class WhatsAppNotificationProvider implements NotificationProvider {
  readonly name = 'WhatsAppNotificationProvider';
  private readonly logger = new Logger(WhatsAppNotificationProvider.name);

  private readonly accessToken: string;
  private readonly phoneNumberId: string;
  private readonly apiVersion: string;
  private readonly requestTimeoutMs: number;
  private readonly sentCache = new Map<string, { timestamp: number; externalId?: string }>();

  constructor() {
    this.accessToken = process.env.WHATSAPP_ACCESS_TOKEN || '';
    this.phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID || '';
    this.apiVersion = process.env.WHATSAPP_API_VERSION || 'v21.0';
    this.requestTimeoutMs = process.env.WHATSAPP_REQUEST_TIMEOUT_MS
      ? parseInt(process.env.WHATSAPP_REQUEST_TIMEOUT_MS, 10)
      : 30000;
  }

  async dispatch(payload: NotificationDispatchPayload): Promise<NotificationDispatchResult> {
    if (payload.id) {
      const cached = this.sentCache.get(payload.id);
      const fifteenMinutes = 15 * 60 * 1000;
      if (cached && Date.now() - cached.timestamp < fifteenMinutes) {
        this.logger.warn(
          `[WhatsAppNotificationProvider] Duplicate dispatch suppressed for notification ${payload.id}. Already sent with externalId: ${cached.externalId}`,
        );
        return {
          success: true,
          providerName: this.name,
          externalId: cached.externalId,
        };
      }
    }

    if (!this.accessToken || !this.phoneNumberId) {
      return {
        success: false,
        providerName: this.name,
        failureReason: 'WhatsApp configuration missing',
      };
    }

    if (!payload.recipient) {
      return {
        success: false,
        providerName: this.name,
        failureReason: 'Recipient phone number is missing',
      };
    }

    // Normalize phone number to E.164 and strip '+' for Meta Graph API
    const normalizedPhone = normalizeWhatsAppPhone(payload.recipient);
    if (!normalizedPhone) {
      return {
        success: false,
        providerName: this.name,
        failureReason: 'Invalid recipient phone number',
      };
    }
    const formattedPhone = normalizedPhone.slice(1);

    const messageBody = formatNotificationMessage(
      payload.eventType,
      payload.payload,
      payload.storeName,
    );
    if (!messageBody) {
      return {
        success: false,
        providerName: this.name,
        failureReason: `Unsupported event type or invalid payload for ${payload.eventType}`,
      };
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.requestTimeoutMs);

    try {
      const filename =
        payload.document?.fileName || `Invoice_${payload.payload?.orderNumber || 'order'}.pdf`;

      let requestBody: any;
      if (payload.document && payload.payload?.mediaUrl) {
        requestBody = {
          messaging_product: 'whatsapp',
          to: formattedPhone,
          type: 'document',
          document: {
            link: payload.payload.mediaUrl,
            caption: messageBody,
            filename,
          },
        };
      } else {
        requestBody = {
          messaging_product: 'whatsapp',
          to: formattedPhone,
          type: 'text',
          text: {
            body: messageBody,
          },
        };
      }

      const response = await fetch(
        `https://graph.facebook.com/${this.apiVersion}/${this.phoneNumberId}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(requestBody),
          signal: controller.signal,
        },
      );

      const data = await response.json();

      if (!response.ok) {
        // Sanitize: Meta error messages should not contain our token
        const reason = data.error?.message || `WhatsApp API error: ${response.status}`;
        return {
          success: false,
          providerName: this.name,
          failureReason: this.sanitizeErrorMessage(reason),
        };
      }

      const externalId = data.messages?.[0]?.id;
      if (payload.id) {
        this.sentCache.set(payload.id, { timestamp: Date.now(), externalId });
        if (this.sentCache.size > 2000) {
          const cutoff = Date.now() - 15 * 60 * 1000;
          for (const [k, v] of this.sentCache.entries()) {
            if (v.timestamp < cutoff) this.sentCache.delete(k);
          }
        }
      }

      return {
        success: true,
        providerName: this.name,
        externalId,
      };
    } catch (error: any) {
      const reason =
        error.name === 'AbortError'
          ? `WhatsApp API request timed out after ${this.requestTimeoutMs}ms`
          : error.message || 'Network failure communicating with WhatsApp API';
      return {
        success: false,
        providerName: this.name,
        failureReason: this.sanitizeErrorMessage(reason),
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  // generateMessageBody has been moved to notification-templates.ts

  /**
   * Ensure error messages never contain the access token.
   */
  private sanitizeErrorMessage(message: string): string {
    if (this.accessToken && message.includes(this.accessToken)) {
      return message.replaceAll(this.accessToken, '[REDACTED]');
    }
    return message;
  }
}
