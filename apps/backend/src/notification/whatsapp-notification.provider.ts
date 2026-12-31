import { Logger } from '@nestjs/common';
import {
  NotificationProvider,
  NotificationDispatchPayload,
  NotificationDispatchResult,
} from './notification.provider';
import { normalizeWhatsAppPhone } from './notification-config.util';
import {
  buildSafeInvoiceFilename,
  buildWhatsAppTemplatePayload,
  getWhatsAppTemplateDefinition,
  isWhatsAppTemplateApproved,
} from './templates/whatsapp-cloud-templates';

const DEFAULT_MEDIA_FILENAME_FALLBACK = 'order';
const PDF_HEADER_SIGNATURE = '%PDF';

export class WhatsAppNotificationProvider implements NotificationProvider {
  readonly name = 'WhatsAppNotificationProvider';
  private readonly logger = new Logger(WhatsAppNotificationProvider.name);

  private readonly accessToken: string;
  private readonly phoneNumberId: string;
  private readonly apiVersion: string;
  private readonly requestTimeoutMs: number;
  private readonly sentCache = new Map<string, { timestamp: number; externalId?: string }>();

  constructor() {
    this.accessToken = (process.env.WHATSAPP_ACCESS_TOKEN || '').trim();
    this.phoneNumberId = (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
    this.apiVersion = (process.env.WHATSAPP_API_VERSION || 'v21.0').trim();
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
        nonRetryable: true,
      };
    }

    if (!payload.recipient) {
      return {
        success: false,
        providerName: this.name,
        failureReason: 'Recipient phone number is missing',
        nonRetryable: true,
      };
    }

    // Normalize phone number to E.164 and strip '+' for Meta Graph API
    const normalizedPhone = normalizeWhatsAppPhone(payload.recipient);
    if (!normalizedPhone) {
      return {
        success: false,
        providerName: this.name,
        failureReason: 'Invalid recipient phone number',
        nonRetryable: true,
      };
    }
    const formattedPhone = normalizedPhone.slice(1);

    // Resolve centralized Meta template definition — never send free-form text for business-initiated events
    const templateDef = getWhatsAppTemplateDefinition(payload.eventType);
    if (!templateDef) {
      return {
        success: false,
        providerName: this.name,
        failureReason: `Unsupported or suppressed WhatsApp event type: ${payload.eventType}`,
        nonRetryable: true,
      };
    }

    // Strict template approval gate: never dispatch pending or rejected Meta templates
    if (!isWhatsAppTemplateApproved(templateDef.templateName)) {
      return {
        success: false,
        providerName: this.name,
        failureReason: `WhatsApp template '${templateDef.templateName}' is pending approval and disabled for live sending`,
        nonRetryable: true,
      };
    }

    // Validate body parameters BEFORE uploading any media so invalid events never waste API calls
    const preflight = buildWhatsAppTemplatePayload({
      definition: templateDef,
      payload: payload.payload,
      documentMediaId: templateDef.header.kind === 'DOCUMENT' ? 'preflight-check' : undefined,
      documentFilename:
        templateDef.header.kind === 'DOCUMENT'
          ? buildSafeInvoiceFilename(
              payload.payload?.orderNumber || DEFAULT_MEDIA_FILENAME_FALLBACK,
              payload.id,
            )
          : undefined,
    });
    if (!preflight.ok) {
      return {
        success: false,
        providerName: this.name,
        failureReason: preflight.reason,
        nonRetryable: true,
      };
    }

    // If template requires a document header, upload the actual generated PDF buffer to Meta /media
    let documentMediaId: string | undefined;
    let documentFilename: string | undefined;

    if (templateDef.header.kind === 'DOCUMENT') {
      if (
        !payload.document ||
        !Buffer.isBuffer(payload.document.buffer) ||
        payload.document.buffer.length === 0
      ) {
        return {
          success: false,
          providerName: this.name,
          failureReason: `Required PDF attachment is missing for template '${templateDef.templateName}'`,
          nonRetryable: false,
        };
      }

      if (payload.document.mimetype && payload.document.mimetype !== 'application/pdf') {
        return {
          success: false,
          providerName: this.name,
          failureReason: `Invalid document MIME type '${payload.document.mimetype}' for template '${templateDef.templateName}' (expected application/pdf)`,
          nonRetryable: true,
        };
      }

      const headerSignature = payload.document.buffer.subarray(0, 4).toString('utf-8');
      if (headerSignature !== PDF_HEADER_SIGNATURE) {
        return {
          success: false,
          providerName: this.name,
          failureReason: `Invalid PDF buffer for template '${templateDef.templateName}'`,
          nonRetryable: true,
        };
      }

      documentFilename = buildSafeInvoiceFilename(
        payload.payload?.orderNumber || DEFAULT_MEDIA_FILENAME_FALLBACK,
        payload.id,
      );

      const uploadResult = await this.uploadMediaBuffer(
        payload.document.buffer,
        documentFilename,
        'application/pdf',
      );
      if (!uploadResult.ok) {
        // No customer message was sent yet, so transient upload failures are safe to retry.
        return {
          success: false,
          providerName: this.name,
          failureReason: uploadResult.failureReason,
          nonRetryable: uploadResult.nonRetryable,
        };
      }
      documentMediaId = uploadResult.mediaId;
    }

    const built = buildWhatsAppTemplatePayload({
      definition: templateDef,
      payload: payload.payload,
      documentMediaId,
      documentFilename,
    });
    if (!built.ok) {
      return {
        success: false,
        providerName: this.name,
        failureReason: built.reason,
        nonRetryable: true,
      };
    }

    const requestBody = {
      messaging_product: 'whatsapp',
      to: formattedPhone,
      type: 'template',
      template: built.template,
    };

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.requestTimeoutMs);

    try {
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

      const data = await this.safeParseJson(response);

      if (!response.ok) {
        const metaCode = data?.error?.code;
        const metaMsg = data?.error?.message || `WhatsApp API error: ${response.status}`;
        const formattedReason = metaCode ? `Meta error ${metaCode}: ${metaMsg}` : metaMsg;

        // Only HTTP 429 (explicitly rejected rate limit before acceptance) is safe to retry.
        // 4xx errors are permanent config/payload issues; 5xx errors may be uncertain post-acceptance.
        const nonRetryable = response.status !== 429;
        return {
          success: false,
          providerName: this.name,
          failureReason: this.sanitizeErrorMessage(formattedReason),
          nonRetryable,
        };
      }

      const externalId = data?.messages?.[0]?.id;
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
      // Network/timeout failure on POST /messages has an uncertain outcome — never auto-retry blindly
      // because the message may already have been accepted by Meta.
      const reason =
        error?.name === 'AbortError'
          ? `WhatsApp API request timed out after ${this.requestTimeoutMs}ms (delivery outcome uncertain — manual review required)`
          : error?.message || 'Network failure communicating with WhatsApp API';
      return {
        success: false,
        providerName: this.name,
        failureReason: this.sanitizeErrorMessage(reason),
        nonRetryable: true,
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  /**
   * Upload an in-memory PDF buffer to Meta WhatsApp Cloud API Media endpoint.
   * POST https://graph.facebook.com/{apiVersion}/{phoneNumberId}/media
   * Uses native FormData + Blob — zero temporary files on disk.
   */
  private async uploadMediaBuffer(
    buffer: Buffer,
    filename: string,
    mimetype: string,
  ): Promise<
    { ok: true; mediaId: string } | { ok: false; failureReason: string; nonRetryable: boolean }
  > {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.requestTimeoutMs);

    try {
      const formData = new FormData();
      formData.append('messaging_product', 'whatsapp');
      formData.append('type', mimetype);
      const pdfBlob = new Blob([new Uint8Array(buffer)], { type: mimetype });
      formData.append('file', pdfBlob, filename);

      const response = await fetch(
        `https://graph.facebook.com/${this.apiVersion}/${this.phoneNumberId}/media`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.accessToken}`,
          },
          body: formData,
          signal: controller.signal,
        },
      );

      const data = await this.safeParseJson(response);

      if (!response.ok) {
        const metaCode = data?.error?.code;
        const metaMsg = data?.error?.message || `WhatsApp media upload error: ${response.status}`;
        const formattedReason = metaCode
          ? `Meta media upload error ${metaCode}: ${metaMsg}`
          : `WhatsApp media upload failed: ${metaMsg}`;
        const nonRetryable =
          response.status >= 400 && response.status < 500 && response.status !== 429;
        return {
          ok: false,
          failureReason: this.sanitizeErrorMessage(formattedReason),
          nonRetryable,
        };
      }

      const mediaId = typeof data?.id === 'string' ? data.id.trim() : '';
      if (!mediaId) {
        return {
          ok: false,
          failureReason: 'WhatsApp media upload succeeded without returning a media_id',
          nonRetryable: false,
        };
      }

      return { ok: true, mediaId };
    } catch (error: any) {
      const reason =
        error?.name === 'AbortError'
          ? `WhatsApp media upload timed out after ${this.requestTimeoutMs}ms`
          : error?.message || 'Network failure uploading PDF to WhatsApp API';
      return {
        ok: false,
        failureReason: this.sanitizeErrorMessage(reason),
        nonRetryable: false,
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  private async safeParseJson(response: Response): Promise<any> {
    try {
      return await response.json();
    } catch {
      return {};
    }
  }

  /**
   * Ensure error messages never contain the access token.
   */
  private sanitizeErrorMessage(message: string): string {
    let sanitized = message;
    if (this.accessToken && sanitized.includes(this.accessToken)) {
      sanitized = sanitized.replaceAll(this.accessToken, '[REDACTED]');
    }
    const appSecret = (process.env.WHATSAPP_APP_SECRET || process.env.META_APP_SECRET || '').trim();
    if (appSecret && sanitized.includes(appSecret)) {
      sanitized = sanitized.replaceAll(appSecret, '[REDACTED]');
    }
    return sanitized;
  }
}
