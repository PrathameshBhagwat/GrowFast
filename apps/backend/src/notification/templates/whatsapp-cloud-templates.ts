import { NotificationEventType } from '@growfast/shared-types';
import { formatCurrencyVal, formatWhatsAppDate } from './notification-templates';

export type WhatsAppTemplateCategory = 'MARKETING' | 'UTILITY';

export type WhatsAppTemplateHeader =
  | { kind: 'STATIC_TEXT'; text: string }
  | { kind: 'TEXT_VARIABLE'; variableName: string }
  | { kind: 'DOCUMENT' };

export interface WhatsAppTemplateDefinition {
  eventType: NotificationEventType;
  templateName: string;
  category: WhatsAppTemplateCategory;
  defaultLanguage: string;
  header: WhatsAppTemplateHeader;
  expectedBodyParams: number;
  buildBodyParams: (payload: Record<string, any>) => string[];
}

export interface WhatsAppTemplateComponent {
  type: 'header' | 'body';
  parameters: Array<
    | { type: 'text'; text: string }
    | { type: 'document'; document: { id: string; filename: string } }
  >;
}

export interface BuiltWhatsAppTemplatePayload {
  name: string;
  language: { code: string };
  components: WhatsAppTemplateComponent[];
}

const DEFAULT_MAX_PARAM_LENGTH = 1024;

/**
 * Sanitize a single Meta Cloud API template parameter value.
 * Meta rejects parameters containing newlines, tabs, or 4+ consecutive spaces.
 */
export function sanitizeTemplateParam(
  rawValue: unknown,
  maxLength = DEFAULT_MAX_PARAM_LENGTH,
): string {
  if (rawValue === null || rawValue === undefined) {
    return '';
  }
  const normalized = String(rawValue)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/ {4,}/g, '   ')
    .trim();
  if (!normalized) {
    return '';
  }
  return normalized.length > maxLength
    ? normalized.slice(0, maxLength - 1).trimEnd() + '…'
    : normalized;
}

/**
 * Build a safe, deterministic PDF filename for an order without path traversal or illegal chars.
 */
export function buildSafeInvoiceFilename(orderNumber: unknown, uniqueSuffix?: string): string {
  const safeOrder = String(orderNumber || 'order')
    .replace(/[^A-Za-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 48);
  const safeSuffix = uniqueSuffix
    ? '_' +
      String(uniqueSuffix)
        .replace(/[^A-Za-z0-9_-]/g, '')
        .slice(0, 12)
    : '';
  return `Invoice_${safeOrder || 'order'}${safeSuffix}.pdf`;
}

/**
 * Format handover item arrays for Meta template body variables (single line, no cancelled/zero items).
 */
export function formatHandoverItemsSummary(rawItems: unknown): string {
  if (!Array.isArray(rawItems)) {
    return '';
  }
  const parts: string[] = [];
  for (const entry of rawItems) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Record<string, any>;
    if (
      String(item.itemStatus || '').toUpperCase() === 'CANCELLED' ||
      item.isCancelled === true ||
      item.cancelled === true
    ) {
      continue;
    }
    const qty = Number(item.quantity);
    if (!Number.isFinite(qty) || qty <= 0) continue;

    const garmentName =
      typeof item.garmentName === 'string' && item.garmentName.trim()
        ? sanitizeTemplateParam(item.garmentName, 80)
        : 'Garment';
    const serviceType =
      typeof item.serviceType === 'string' && item.serviceType.trim()
        ? sanitizeTemplateParam(item.serviceType, 60)
        : '';

    parts.push(`${qty} × ${garmentName}${serviceType ? ` (${serviceType})` : ''}`);
  }
  return sanitizeTemplateParam(parts.join(', '));
}

function getCustomerName(payload: Record<string, any>): string {
  return sanitizeTemplateParam(payload.customerName || 'Customer', 120) || 'Customer';
}

function getOrderNumber(payload: Record<string, any>): string {
  return sanitizeTemplateParam(payload.orderNumber, 80);
}

/**
 * Centralized registry of the five Meta WhatsApp Cloud API templates for
 * Super Laundry and DryClean.
 *
 * IMPORTANT: Never assume templates are approved in Meta Business Manager.
 * Live dispatch requires each template name to be explicitly listed in
 * WHATSAPP_APPROVED_TEMPLATES.
 */
export const WHATSAPP_CLOUD_TEMPLATES: Partial<
  Record<NotificationEventType, WhatsAppTemplateDefinition>
> = {
  [NotificationEventType.CUSTOMER_CREATED]: {
    eventType: NotificationEventType.CUSTOMER_CREATED,
    templateName: 'growfast_welcome',
    category: 'MARKETING',
    defaultLanguage: 'en',
    header: {
      kind: 'STATIC_TEXT',
      text: 'Welcome to Super Laundry! 👋',
    },
    expectedBodyParams: 1,
    buildBodyParams: (payload) => [getCustomerName(payload)],
  },

  [NotificationEventType.ORDER_CREATED]: {
    eventType: NotificationEventType.ORDER_CREATED,
    templateName: 'growfast_order_confirmation',
    category: 'UTILITY',
    defaultLanguage: 'en',
    header: {
      kind: 'DOCUMENT',
    },
    expectedBodyParams: 5,
    buildBodyParams: (payload) => {
      const orderDateRaw = payload.orderDate;
      const deliveryDateRaw =
        payload.deliveryDate ?? payload.effectiveDueDate ?? payload.systemDueDate;
      const orderTotalRaw = payload.orderTotal ?? payload.totalAmount;

      const orderDate = orderDateRaw ? formatWhatsAppDate(orderDateRaw) : '';
      const deliveryDate = deliveryDateRaw ? formatWhatsAppDate(deliveryDateRaw) : '';
      const hasTotal =
        orderTotalRaw !== null && orderTotalRaw !== undefined && !isNaN(Number(orderTotalRaw));
      const totalAmount = hasTotal ? `₹${formatCurrencyVal(orderTotalRaw)}` : '';

      return [
        getCustomerName(payload),
        getOrderNumber(payload),
        sanitizeTemplateParam(orderDate, 40),
        sanitizeTemplateParam(deliveryDate, 40),
        sanitizeTemplateParam(totalAmount, 40),
      ];
    },
  },

  [NotificationEventType.ORDER_READY]: {
    eventType: NotificationEventType.ORDER_READY,
    templateName: 'growfast_order_ready',
    category: 'UTILITY',
    defaultLanguage: 'en',
    header: {
      kind: 'STATIC_TEXT',
      text: 'Your Order Is Ready!',
    },
    expectedBodyParams: 2,
    buildBodyParams: (payload) => [getCustomerName(payload), getOrderNumber(payload)],
  },

  [NotificationEventType.ORDER_PARTIALLY_DELIVERED]: {
    eventType: NotificationEventType.ORDER_PARTIALLY_DELIVERED,
    templateName: 'growfast_order_partial_handover',
    category: 'UTILITY',
    defaultLanguage: 'en',
    header: {
      kind: 'STATIC_TEXT',
      text: 'Order Collection Update.',
    },
    expectedBodyParams: 4,
    buildBodyParams: (payload) => {
      const handedOver = formatHandoverItemsSummary(payload.handedOverItems);
      const remaining = formatHandoverItemsSummary(payload.remainingItems) || 'None';
      return [getCustomerName(payload), getOrderNumber(payload), handedOver, remaining];
    },
  },

  [NotificationEventType.ORDER_DELIVERED]: {
    eventType: NotificationEventType.ORDER_DELIVERED,
    templateName: 'growfast_order_delivered',
    category: 'UTILITY',
    defaultLanguage: 'en',
    header: {
      kind: 'STATIC_TEXT',
      text: 'Order Successfully Delivered.',
    },
    expectedBodyParams: 2,
    buildBodyParams: (payload) => [getCustomerName(payload), getOrderNumber(payload)],
  },
};

export function getWhatsAppTemplateDefinition(
  eventType: string,
): WhatsAppTemplateDefinition | null {
  return WHATSAPP_CLOUD_TEMPLATES[eventType as NotificationEventType] ?? null;
}

/**
 * Resolve configured language code for a template.
 * Checks WHATSAPP_TEMPLATE_LANGUAGE, falling back to template's defaultLanguage.
 */
export function resolveTemplateLanguage(definition: WhatsAppTemplateDefinition): string {
  const envLang = (process.env.WHATSAPP_TEMPLATE_LANGUAGE || '').trim();
  return envLang || definition.defaultLanguage;
}

/**
 * Strict approval gate: returns true ONLY when the template name is explicitly listed
 * in WHATSAPP_APPROVED_TEMPLATES (comma-separated). Unset/empty defaults to NOT approved
 * so pending or rejected Meta templates can never be dispatched live accidentally.
 */
export function isWhatsAppTemplateApproved(templateName: string): boolean {
  const rawList = process.env.WHATSAPP_APPROVED_TEMPLATES;
  if (!rawList || typeof rawList !== 'string') {
    return false;
  }
  const normalizedTarget = templateName.trim().toLowerCase();
  if (!normalizedTarget) {
    return false;
  }
  const approvedSet = new Set(
    rawList
      .split(',')
      .map((entry) =>
        entry
          .trim()
          .replace(/^['"]+|['"]+$/g, '')
          .trim()
          .toLowerCase(),
      )
      .filter(Boolean),
  );
  return approvedSet.has(normalizedTarget);
}

/**
 * Build and validate a Meta Cloud API template payload before making any network call.
 * Throws no exceptions; returns structured error when required params are missing or invalid.
 */
export function buildWhatsAppTemplatePayload(params: {
  definition: WhatsAppTemplateDefinition;
  payload: Record<string, any> | null;
  documentMediaId?: string;
  documentFilename?: string;
  headerTextValue?: string;
}): { ok: true; template: BuiltWhatsAppTemplatePayload } | { ok: false; reason: string } {
  const { definition, payload, documentMediaId, documentFilename, headerTextValue } = params;

  if (!payload || typeof payload !== 'object') {
    return {
      ok: false,
      reason: `Missing payload for WhatsApp template '${definition.templateName}'`,
    };
  }

  const bodyValues = definition.buildBodyParams(payload);
  if (bodyValues.length !== definition.expectedBodyParams) {
    return {
      ok: false,
      reason: `Template '${definition.templateName}' expected ${definition.expectedBodyParams} body params, got ${bodyValues.length}`,
    };
  }

  for (let i = 0; i < bodyValues.length; i++) {
    if (!bodyValues[i]) {
      return {
        ok: false,
        reason: `Missing required body parameter #${i + 1} for template '${definition.templateName}'`,
      };
    }
  }

  const components: WhatsAppTemplateComponent[] = [];

  if (definition.header.kind === 'DOCUMENT') {
    const cleanMediaId = (documentMediaId || '').trim();
    const cleanFilename = (documentFilename || '').trim();
    if (!cleanMediaId) {
      return {
        ok: false,
        reason: `Missing uploaded PDF media_id for template '${definition.templateName}'`,
      };
    }
    if (!cleanFilename) {
      return {
        ok: false,
        reason: `Missing document filename for template '${definition.templateName}'`,
      };
    }
    components.push({
      type: 'header',
      parameters: [
        {
          type: 'document',
          document: {
            id: cleanMediaId,
            filename: cleanFilename,
          },
        },
      ],
    });
  } else if (definition.header.kind === 'TEXT_VARIABLE') {
    const cleanHeader = sanitizeTemplateParam(headerTextValue, 60);
    if (!cleanHeader) {
      return {
        ok: false,
        reason: `Missing required text header parameter for template '${definition.templateName}'`,
      };
    }
    components.push({
      type: 'header',
      parameters: [{ type: 'text', text: cleanHeader }],
    });
  }
  // STATIC_TEXT headers are stored in Meta's template definition and must NOT be sent in components.

  components.push({
    type: 'body',
    parameters: bodyValues.map((text) => ({ type: 'text' as const, text })),
  });

  return {
    ok: true,
    template: {
      name: definition.templateName,
      language: { code: resolveTemplateLanguage(definition) },
      components,
    },
  };
}
