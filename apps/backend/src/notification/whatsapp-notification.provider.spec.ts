import { WhatsAppNotificationProvider } from './whatsapp-notification.provider';
import { normalizeWhatsAppPhone } from './notification-config.util';
import {
  buildSafeInvoiceFilename,
  formatHandoverItemsSummary,
  isWhatsAppTemplateApproved,
  sanitizeTemplateParam,
  WHATSAPP_CLOUD_TEMPLATES,
} from './templates/whatsapp-cloud-templates';
import { NotificationEventType } from '@growfast/shared-types';

const SAMPLE_PDF_BUFFER = Buffer.from('%PDF-1.4\n1 0 obj <<>> endobj\n%%EOF', 'utf-8');
const ALL_FIVE_TEMPLATES = [
  'growfast_welcome',
  'growfast_order_confirmation',
  'growfast_order_ready',
  'growfast_order_partial_handover',
  'growfast_order_delivered',
].join(',');

describe('WhatsAppNotificationProvider (Meta Cloud API Templates & PDF Upload)', () => {
  let provider: WhatsAppNotificationProvider;

  beforeEach(() => {
    process.env.WHATSAPP_ACCESS_TOKEN = 'test-token-secret-xyz';
    process.env.WHATSAPP_PHONE_NUMBER_ID = '123456789012345';
    process.env.WHATSAPP_API_VERSION = 'v21.0';
    process.env.WHATSAPP_TEMPLATE_LANGUAGE = 'en';
    process.env.WHATSAPP_APPROVED_TEMPLATES = ALL_FIVE_TEMPLATES;
    process.env.WHATSAPP_APP_SECRET = 'test-app-secret-abc';

    provider = new WhatsAppNotificationProvider();
    global.fetch = jest.fn();
  });

  afterEach(() => {
    delete process.env.WHATSAPP_ACCESS_TOKEN;
    delete process.env.WHATSAPP_PHONE_NUMBER_ID;
    delete process.env.WHATSAPP_API_VERSION;
    delete process.env.WHATSAPP_TEMPLATE_LANGUAGE;
    delete process.env.WHATSAPP_APPROVED_TEMPLATES;
    delete process.env.WHATSAPP_APP_SECRET;
    jest.restoreAllMocks();
  });

  describe('Template registry & approval gate', () => {
    it('defines all five exact Meta template names with expected header and body variable counts', () => {
      expect(WHATSAPP_CLOUD_TEMPLATES[NotificationEventType.CUSTOMER_CREATED]).toMatchObject({
        templateName: 'growfast_welcome',
        category: 'MARKETING',
        header: { kind: 'STATIC_TEXT', text: 'Welcome to Super Laundry! 👋' },
        expectedBodyParams: 1,
      });
      expect(WHATSAPP_CLOUD_TEMPLATES[NotificationEventType.ORDER_CREATED]).toMatchObject({
        templateName: 'growfast_order_confirmation',
        category: 'UTILITY',
        header: { kind: 'DOCUMENT' },
        expectedBodyParams: 5,
      });
      expect(WHATSAPP_CLOUD_TEMPLATES[NotificationEventType.ORDER_READY]).toMatchObject({
        templateName: 'growfast_order_ready',
        category: 'UTILITY',
        header: { kind: 'STATIC_TEXT', text: 'Your Order Is Ready!' },
        expectedBodyParams: 2,
      });
      expect(
        WHATSAPP_CLOUD_TEMPLATES[NotificationEventType.ORDER_PARTIALLY_DELIVERED],
      ).toMatchObject({
        templateName: 'growfast_order_partial_handover',
        category: 'UTILITY',
        header: { kind: 'STATIC_TEXT', text: 'Order Collection Update.' },
        expectedBodyParams: 4,
      });
      expect(WHATSAPP_CLOUD_TEMPLATES[NotificationEventType.ORDER_DELIVERED]).toMatchObject({
        templateName: 'growfast_order_delivered',
        category: 'UTILITY',
        header: { kind: 'STATIC_TEXT', text: 'Order Successfully Delivered.' },
        expectedBodyParams: 2,
      });
    });

    it('blocks live dispatch when WHATSAPP_APPROVED_TEMPLATES is unset or excludes the template', async () => {
      delete process.env.WHATSAPP_APPROVED_TEMPLATES;
      expect(isWhatsAppTemplateApproved('growfast_order_ready')).toBe(false);

      const blocked = await provider.dispatch({
        id: 'notif-unapproved-1',
        channel: 'WHATSAPP',
        recipient: '+919876543210',
        eventType: NotificationEventType.ORDER_READY,
        payload: { customerName: 'Asha', orderNumber: 'ORD-100' },
      });

      expect(blocked.success).toBe(false);
      expect(blocked.nonRetryable).toBe(true);
      expect(blocked.failureReason).toContain('pending approval');
      expect(global.fetch).not.toHaveBeenCalled();

      process.env.WHATSAPP_APPROVED_TEMPLATES = 'growfast_order_delivered';
      expect(isWhatsAppTemplateApproved('growfast_order_ready')).toBe(false);
      expect(isWhatsAppTemplateApproved('growfast_order_delivered')).toBe(true);
    });

    it('rejects suppressed events (PAYMENT_RECEIVED, ORDER_CANCELLED, ORDER_OUT_FOR_DELIVERY) without calling Meta', async () => {
      for (const eventType of [
        NotificationEventType.PAYMENT_RECEIVED,
        NotificationEventType.ORDER_CANCELLED,
        NotificationEventType.ORDER_OUT_FOR_DELIVERY,
      ]) {
        const res = await provider.dispatch({
          id: `notif-suppressed-${eventType}`,
          channel: 'WHATSAPP',
          recipient: '+919876543210',
          eventType,
          payload: { customerName: 'Asha', orderNumber: 'ORD-101', totalAmount: 200 },
        });
        expect(res.success).toBe(false);
        expect(res.nonRetryable).toBe(true);
        expect(res.failureReason).toContain('Unsupported or suppressed');
      }
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('sanitizes newlines, tabs, and 4+ consecutive spaces from template parameters', () => {
      expect(sanitizeTemplateParam('Hello\nWorld\tFoo    Bar')).toBe('Hello World Foo   Bar');
      expect(buildSafeInvoiceFilename('ORD/2026 #01', 'notif-1')).toBe(
        'Invoice_ORD_2026_01_notif-1.pdf',
      );
      expect(
        formatHandoverItemsSummary([
          { garmentName: 'Shirt', serviceType: 'Dry Clean', quantity: 2 },
          { garmentName: 'Cancelled Pant', itemStatus: 'CANCELLED', quantity: 1 },
          { garmentName: 'Zero Coat', quantity: 0 },
          { garmentName: 'Trouser', quantity: 1 },
        ]),
      ).toBe('2 × Shirt (Dry Clean), 1 × Trouser');
    });
  });

  describe('All five template payloads', () => {
    it('Template 1: growfast_welcome sends 1 body param and omits static text header from components', async () => {
      (global.fetch as jest.Mock).mockResolvedValue({
        ok: true,
        json: async () => ({ messages: [{ id: 'wamid.welcome' }] }),
      });

      const result = await provider.dispatch({
        id: 'notif-welcome-1',
        channel: 'WHATSAPP',
        recipient: '+919876543210',
        eventType: NotificationEventType.CUSTOMER_CREATED,
        payload: { customerName: 'Prathamesh Bhagwat' },
      });

      expect(result).toEqual({
        success: true,
        providerName: 'WhatsAppNotificationProvider',
        externalId: 'wamid.welcome',
      });

      const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
      expect(url).toBe('https://graph.facebook.com/v21.0/123456789012345/messages');
      expect(init.headers['Authorization']).toBe('Bearer test-token-secret-xyz');

      const body = JSON.parse(init.body);
      expect(body).toEqual({
        messaging_product: 'whatsapp',
        to: '919876543210',
        type: 'template',
        template: {
          name: 'growfast_welcome',
          language: { code: 'en' },
          components: [
            {
              type: 'body',
              parameters: [{ type: 'text', text: 'Prathamesh Bhagwat' }],
            },
          ],
        },
      });
    });

    it('Template 2: growfast_order_confirmation uploads PDF buffer to /media and attaches media_id + 5 ordered body params', async () => {
      (global.fetch as jest.Mock)
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ id: 'media-id-98765' }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ messages: [{ id: 'wamid.confirm' }] }),
        });

      const result = await provider.dispatch({
        id: 'notif-order-1',
        channel: 'WHATSAPP',
        recipient: '9876543210',
        eventType: NotificationEventType.ORDER_CREATED,
        payload: {
          customerName: 'Asha Patil',
          orderNumber: 'ORD-0042',
          orderDate: '2026-12-30T10:00:00Z',
          deliveryDate: '2027-01-02T18:00:00Z',
          orderTotal: 750.5,
        },
        document: {
          buffer: SAMPLE_PDF_BUFFER,
          fileName: 'Invoice_ORD-0042.pdf',
          mimetype: 'application/pdf',
        },
      });

      expect(result.success).toBe(true);
      expect(result.externalId).toBe('wamid.confirm');
      expect(global.fetch).toHaveBeenCalledTimes(2);

      // Call 1: Multipart PDF upload to /media
      const [uploadUrl, uploadInit] = (global.fetch as jest.Mock).mock.calls[0];
      expect(uploadUrl).toBe('https://graph.facebook.com/v21.0/123456789012345/media');
      expect(uploadInit.method).toBe('POST');
      expect(uploadInit.headers['Authorization']).toBe('Bearer test-token-secret-xyz');
      expect(uploadInit.headers['Content-Type']).toBeUndefined(); // boundary managed by FormData
      expect(uploadInit.body).toBeInstanceOf(FormData);
      expect(uploadInit.body.get('messaging_product')).toBe('whatsapp');
      expect(uploadInit.body.get('type')).toBe('application/pdf');
      const uploadedFile = uploadInit.body.get('file') as File;
      expect(uploadedFile.name).toBe('Invoice_ORD-0042_notif-order-.pdf');
      expect(uploadedFile.type).toBe('application/pdf');

      // Call 2: Template message with document header referencing returned media_id
      const [msgUrl, msgInit] = (global.fetch as jest.Mock).mock.calls[1];
      expect(msgUrl).toBe('https://graph.facebook.com/v21.0/123456789012345/messages');
      const body = JSON.parse(msgInit.body);
      expect(body).toEqual({
        messaging_product: 'whatsapp',
        to: '919876543210',
        type: 'template',
        template: {
          name: 'growfast_order_confirmation',
          language: { code: 'en' },
          components: [
            {
              type: 'header',
              parameters: [
                {
                  type: 'document',
                  document: {
                    id: 'media-id-98765',
                    filename: 'Invoice_ORD-0042_notif-order-.pdf',
                  },
                },
              ],
            },
            {
              type: 'body',
              parameters: [
                { type: 'text', text: 'Asha Patil' },
                { type: 'text', text: 'ORD-0042' },
                { type: 'text', text: '30-Dec-2026' },
                { type: 'text', text: '02-Jan-2027' },
                { type: 'text', text: '₹750.50' },
              ],
            },
          ],
        },
      });
    });

    it('Template 3: growfast_order_ready sends 2 ordered body params', async () => {
      (global.fetch as jest.Mock).mockResolvedValue({
        ok: true,
        json: async () => ({ messages: [{ id: 'wamid.ready' }] }),
      });

      await provider.dispatch({
        id: 'notif-ready-1',
        channel: 'WHATSAPP',
        recipient: '+919876543210',
        eventType: NotificationEventType.ORDER_READY,
        payload: { customerName: 'Rahul Joshi', orderNumber: 'ORD-0099' },
      });

      const body = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body);
      expect(body.template).toEqual({
        name: 'growfast_order_ready',
        language: { code: 'en' },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', text: 'Rahul Joshi' },
              { type: 'text', text: 'ORD-0099' },
            ],
          },
        ],
      });
    });

    it('Template 4: growfast_order_partial_handover sends 4 ordered body params excluding cancelled/zero items', async () => {
      (global.fetch as jest.Mock).mockResolvedValue({
        ok: true,
        json: async () => ({ messages: [{ id: 'wamid.partial' }] }),
      });

      await provider.dispatch({
        id: 'notif-partial-1',
        channel: 'WHATSAPP',
        recipient: '+919876543210',
        eventType: NotificationEventType.ORDER_PARTIALLY_DELIVERED,
        payload: {
          customerName: 'Rohan Desai',
          orderNumber: 'ORD-0501',
          handedOverItems: [
            { garmentName: 'Shirt', serviceType: 'Dry Clean', quantity: 2 },
            { garmentName: 'Cancelled Tie', itemStatus: 'CANCELLED', quantity: 1 },
            { garmentName: 'Zero Sock', quantity: 0 },
          ],
          remainingItems: [
            { garmentName: 'Trouser', quantity: 1 },
            { garmentName: 'Jacket', serviceType: 'Steam Iron', quantity: 1 },
          ],
        },
      });

      const body = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body);
      expect(body.template).toEqual({
        name: 'growfast_order_partial_handover',
        language: { code: 'en' },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', text: 'Rohan Desai' },
              { type: 'text', text: 'ORD-0501' },
              { type: 'text', text: '2 × Shirt (Dry Clean)' },
              { type: 'text', text: '1 × Trouser, 1 × Jacket (Steam Iron)' },
            ],
          },
        ],
      });
    });

    it('Template 5: growfast_order_delivered sends 2 ordered body params', async () => {
      (global.fetch as jest.Mock).mockResolvedValue({
        ok: true,
        json: async () => ({ messages: [{ id: 'wamid.delivered' }] }),
      });

      await provider.dispatch({
        id: 'notif-deliv-1',
        channel: 'WHATSAPP',
        recipient: '+919876543210',
        eventType: NotificationEventType.ORDER_DELIVERED,
        payload: { customerName: 'Meera Nair', orderNumber: 'ORD-0777' },
      });

      const body = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body);
      expect(body.template).toEqual({
        name: 'growfast_order_delivered',
        language: { code: 'en' },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', text: 'Meera Nair' },
              { type: 'text', text: 'ORD-0777' },
            ],
          },
        ],
      });
    });
  });

  describe('PDF upload failure & safety guards', () => {
    it('fails without sending incomplete confirmation when PDF attachment is missing or invalid', async () => {
      const missingPdf = await provider.dispatch({
        id: 'notif-no-pdf',
        channel: 'WHATSAPP',
        recipient: '+919876543210',
        eventType: NotificationEventType.ORDER_CREATED,
        payload: {
          customerName: 'Asha',
          orderNumber: 'ORD-11',
          orderDate: '2026-12-30T10:00:00Z',
          deliveryDate: '2027-01-01T10:00:00Z',
          orderTotal: 300,
        },
      });
      expect(missingPdf.success).toBe(false);
      expect(missingPdf.failureReason).toContain('PDF attachment is missing');
      expect(global.fetch).not.toHaveBeenCalled();

      const badPdf = await provider.dispatch({
        id: 'notif-bad-pdf',
        channel: 'WHATSAPP',
        recipient: '+919876543210',
        eventType: NotificationEventType.ORDER_CREATED,
        payload: {
          customerName: 'Asha',
          orderNumber: 'ORD-11',
          orderDate: '2026-12-30T10:00:00Z',
          deliveryDate: '2027-01-01T10:00:00Z',
          orderTotal: 300,
        },
        document: {
          buffer: Buffer.from('not-a-pdf', 'utf-8'),
          fileName: 'bad.pdf',
          mimetype: 'application/pdf',
        },
      });
      expect(badPdf.success).toBe(false);
      expect(badPdf.nonRetryable).toBe(true);
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('never calls /messages when Meta /media upload fails (5xx retryable, 4xx non-retryable)', async () => {
      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: false,
        status: 503,
        json: async () => ({ error: { code: 2, message: 'Temporary media error' } }),
      });

      const res503 = await provider.dispatch({
        id: 'notif-upload-503',
        channel: 'WHATSAPP',
        recipient: '+919876543210',
        eventType: NotificationEventType.ORDER_CREATED,
        payload: {
          customerName: 'Asha',
          orderNumber: 'ORD-12',
          orderDate: '2026-12-30T10:00:00Z',
          deliveryDate: '2027-01-01T10:00:00Z',
          orderTotal: 300,
        },
        document: { buffer: SAMPLE_PDF_BUFFER, fileName: 'i.pdf', mimetype: 'application/pdf' },
      });
      expect(res503.success).toBe(false);
      expect(res503.nonRetryable).toBe(false); // safe to retry — message was NOT sent
      expect(global.fetch).toHaveBeenCalledTimes(1);

      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: false,
        status: 400,
        json: async () => ({ error: { code: 100, message: 'Invalid file' } }),
      });

      const res400 = await provider.dispatch({
        id: 'notif-upload-400',
        channel: 'WHATSAPP',
        recipient: '+919876543210',
        eventType: NotificationEventType.ORDER_CREATED,
        payload: {
          customerName: 'Asha',
          orderNumber: 'ORD-13',
          orderDate: '2026-12-30T10:00:00Z',
          deliveryDate: '2027-01-01T10:00:00Z',
          orderTotal: 300,
        },
        document: { buffer: SAMPLE_PDF_BUFFER, fileName: 'i.pdf', mimetype: 'application/pdf' },
      });
      expect(res400.success).toBe(false);
      expect(res400.nonRetryable).toBe(true);
      expect(global.fetch).toHaveBeenCalledTimes(2);
    });

    it('fails before uploading PDF when required body parameters are missing', async () => {
      const res = await provider.dispatch({
        id: 'notif-missing-param',
        channel: 'WHATSAPP',
        recipient: '+919876543210',
        eventType: NotificationEventType.ORDER_CREATED,
        payload: { customerName: 'Asha', orderNumber: 'ORD-14' }, // missing dates & total
        document: { buffer: SAMPLE_PDF_BUFFER, fileName: 'i.pdf', mimetype: 'application/pdf' },
      });

      expect(res.success).toBe(false);
      expect(res.nonRetryable).toBe(true);
      expect(res.failureReason).toContain('Missing required body parameter');
      expect(global.fetch).not.toHaveBeenCalled();
    });
  });

  describe('Retry semantics, error redaction & deduplication', () => {
    it('treats HTTP 429 on /messages as retryable, while 400/500/timeout are non-retryable to prevent duplicates', async () => {
      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: false,
        status: 429,
        json: async () => ({ error: { code: 130429, message: 'Rate limit hit' } }),
      });
      const r429 = await provider.dispatch({
        id: 'notif-429',
        channel: 'WHATSAPP',
        recipient: '+919876543210',
        eventType: NotificationEventType.ORDER_READY,
        payload: { customerName: 'Asha', orderNumber: 'ORD-1' },
      });
      expect(r429.success).toBe(false);
      expect(r429.nonRetryable).toBe(false);

      (global.fetch as jest.Mock).mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: async () => ({ error: { message: 'Internal error' } }),
      });
      const r500 = await provider.dispatch({
        id: 'notif-500',
        channel: 'WHATSAPP',
        recipient: '+919876543210',
        eventType: NotificationEventType.ORDER_READY,
        payload: { customerName: 'Asha', orderNumber: 'ORD-1' },
      });
      expect(r500.success).toBe(false);
      expect(r500.nonRetryable).toBe(true);

      const abortError = new Error('The operation was aborted');
      abortError.name = 'AbortError';
      (global.fetch as jest.Mock).mockRejectedValueOnce(abortError);
      const rTimeout = await provider.dispatch({
        id: 'notif-timeout',
        channel: 'WHATSAPP',
        recipient: '+919876543210',
        eventType: NotificationEventType.ORDER_READY,
        payload: { customerName: 'Asha', orderNumber: 'ORD-1' },
      });
      expect(rTimeout.success).toBe(false);
      expect(rTimeout.nonRetryable).toBe(true);
      expect(rTimeout.failureReason).toContain('uncertain');
    });

    it('redacts access tokens and app secrets from failure reasons', async () => {
      (global.fetch as jest.Mock).mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({
          error: {
            message: 'Bad token test-token-secret-xyz and secret test-app-secret-abc',
          },
        }),
      });

      const res = await provider.dispatch({
        id: 'notif-redact',
        channel: 'WHATSAPP',
        recipient: '+919876543210',
        eventType: NotificationEventType.ORDER_READY,
        payload: { customerName: 'Asha', orderNumber: 'ORD-1' },
      });

      expect(res.success).toBe(false);
      expect(res.nonRetryable).toBe(true);
      expect(res.failureReason).not.toContain('test-token-secret-xyz');
      expect(res.failureReason).not.toContain('test-app-secret-abc');
      expect(res.failureReason).toContain('[REDACTED]');
    });

    it('suppresses duplicate dispatches for the same notification id within 15 minutes', async () => {
      (global.fetch as jest.Mock).mockResolvedValue({
        ok: true,
        json: async () => ({ messages: [{ id: 'wamid.once' }] }),
      });

      const first = await provider.dispatch({
        id: 'notif-dup-1',
        channel: 'WHATSAPP',
        recipient: '+919876543210',
        eventType: NotificationEventType.ORDER_DELIVERED,
        payload: { customerName: 'Asha', orderNumber: 'ORD-22' },
      });
      const second = await provider.dispatch({
        id: 'notif-dup-1',
        channel: 'WHATSAPP',
        recipient: '+919876543210',
        eventType: NotificationEventType.ORDER_DELIVERED,
        payload: { customerName: 'Asha', orderNumber: 'ORD-22' },
      });

      expect(first.externalId).toBe('wamid.once');
      expect(second.externalId).toBe('wamid.once');
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    it('handles missing configuration and invalid phone numbers without calling fetch', async () => {
      delete process.env.WHATSAPP_ACCESS_TOKEN;
      const unconfigured = new WhatsAppNotificationProvider();
      const missingCfg = await unconfigured.dispatch({
        id: 'notif-no-cfg',
        channel: 'WHATSAPP',
        recipient: '+919876543210',
        eventType: NotificationEventType.ORDER_READY,
        payload: { customerName: 'Asha', orderNumber: 'ORD-1' },
      });
      expect(missingCfg.success).toBe(false);
      expect(missingCfg.nonRetryable).toBe(true);

      expect(normalizeWhatsAppPhone('+91919876543210')).toBeNull();
      const badPhone = await provider.dispatch({
        id: 'notif-bad-phone',
        channel: 'WHATSAPP',
        recipient: 'abcd',
        eventType: NotificationEventType.ORDER_READY,
        payload: { customerName: 'Asha', orderNumber: 'ORD-1' },
      });
      expect(badPhone.success).toBe(false);
      expect(badPhone.nonRetryable).toBe(true);
      expect(global.fetch).not.toHaveBeenCalled();
    });
  });
});
