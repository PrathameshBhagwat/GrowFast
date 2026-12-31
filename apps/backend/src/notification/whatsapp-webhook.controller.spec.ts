import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException, Logger, UnauthorizedException } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { NotificationChannel, NotificationStatus } from '@growfast/shared-types';
import { WhatsAppWebhookController } from './whatsapp-webhook.controller';
import { NotificationService } from './notification.service';
import { PrismaService } from '../prisma/prisma.service';

describe('WhatsAppWebhookController', () => {
  let controller: WhatsAppWebhookController;
  let prisma: {
    notification: {
      findFirst: jest.Mock;
      update: jest.Mock;
    };
  };

  const VERIFY_TOKEN = 'test-verify-token-growfast-123';
  const APP_SECRET = 'test-meta-app-secret-456';

  function signPayload(body: unknown, secret = APP_SECRET): { rawBody: Buffer; sig: string } {
    const rawBody = Buffer.from(JSON.stringify(body), 'utf8');
    const sig = 'sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex');
    return { rawBody, sig };
  }

  beforeEach(async () => {
    process.env.WHATSAPP_VERIFY_TOKEN = VERIFY_TOKEN;
    process.env.WHATSAPP_APP_SECRET = APP_SECRET;

    prisma = {
      notification: {
        findFirst: jest.fn(),
        update: jest.fn().mockResolvedValue({}),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [WhatsAppWebhookController],
      providers: [NotificationService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    controller = module.get<WhatsAppWebhookController>(WhatsAppWebhookController);
  });

  afterEach(() => {
    delete process.env.WHATSAPP_VERIFY_TOKEN;
    delete process.env.WHATSAPP_APP_SECRET;
    delete process.env.META_APP_SECRET;
    jest.restoreAllMocks();
  });

  describe('GET /api/notifications/whatsapp/webhook (Verification)', () => {
    it('returns plain-text hub.challenge when hub.mode=subscribe and verify token matches', () => {
      const send = jest.fn();
      const type = jest.fn().mockReturnValue({ send });
      const status = jest.fn().mockReturnValue({ type });
      const mockRes = { status } as any;

      controller.verifyWebhook('subscribe', VERIFY_TOKEN, '987654321', mockRes);

      expect(status).toHaveBeenCalledWith(200);
      expect(type).toHaveBeenCalledWith('text/plain');
      expect(send).toHaveBeenCalledWith('987654321');
    });

    it('rejects invalid verify token with ForbiddenException', () => {
      const mockRes = { status: jest.fn() } as any;
      expect(() =>
        controller.verifyWebhook('subscribe', 'wrong-token', '987654321', mockRes),
      ).toThrow(ForbiddenException);
      expect(mockRes.status).not.toHaveBeenCalled();
    });

    it('rejects when WHATSAPP_VERIFY_TOKEN is unconfigured or hub.mode is wrong', () => {
      const mockRes = { status: jest.fn() } as any;
      expect(() => controller.verifyWebhook('unsubscribe', VERIFY_TOKEN, '1234', mockRes)).toThrow(
        ForbiddenException,
      );

      delete process.env.WHATSAPP_VERIFY_TOKEN;
      expect(() => controller.verifyWebhook('subscribe', VERIFY_TOKEN, '1234', mockRes)).toThrow(
        ForbiddenException,
      );
    });
  });

  describe('POST /api/notifications/whatsapp/webhook (Signature & Events)', () => {
    it('rejects missing or invalid X-Hub-Signature-256 with UnauthorizedException', async () => {
      const body = { object: 'whatsapp_business_account', entry: [] };
      const rawBody = Buffer.from(JSON.stringify(body), 'utf8');

      await expect(controller.handleWebhook(undefined, { rawBody, body } as any)).rejects.toThrow(
        UnauthorizedException,
      );

      await expect(
        controller.handleWebhook(
          'sha256=0000000000000000000000000000000000000000000000000000000000000000',
          { rawBody, body } as any,
        ),
      ).rejects.toThrow(UnauthorizedException);

      delete process.env.WHATSAPP_APP_SECRET;
      const { sig } = signPayload(body);
      await expect(controller.handleWebhook(sig, { rawBody, body } as any)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('rejects POST webhook when rawBody is missing even if JSON.stringify(body) matches signature', async () => {
      const body = { object: 'whatsapp_business_account', entry: [] };
      const { sig } = signPayload(body);

      await expect(
        controller.handleWebhook(sig, { rawBody: undefined, body } as any),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('rejects POST webhook when signature matches re-serialized JSON but not original wire bytes', async () => {
      const body = { object: 'whatsapp_business_account', entry: [] };
      // Exact wire bytes include extra whitespace that JSON.stringify drops
      const rawBody = Buffer.from(
        '{ "object": "whatsapp_business_account",  "entry": [] }',
        'utf8',
      );
      const { sig } = signPayload(body);

      await expect(controller.handleWebhook(sig, { rawBody, body } as any)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('records sent, delivered, and read statuses onto matching Notification payload without duplicates', async () => {
      const baseNotif: {
        id: string;
        channel: NotificationChannel;
        status: NotificationStatus;
        retryCount: number;
        payload: Record<string, any>;
      } = {
        id: 'notif-wa-1',
        channel: NotificationChannel.WHATSAPP,
        status: NotificationStatus.SENT,
        retryCount: 0,
        payload: {
          externalId: 'wamid.HBgLOTk5OTk5',
          orderNumber: 'ORD-0010',
        },
      };
      prisma.notification.findFirst.mockResolvedValue(baseNotif);

      const makeStatusPayload = (status: string, ts: string) => ({
        object: 'whatsapp_business_account',
        entry: [
          {
            changes: [
              {
                field: 'messages',
                value: {
                  statuses: [{ id: 'wamid.HBgLOTk5OTk5', status, timestamp: ts }],
                },
              },
            ],
          },
        ],
      });

      // 1. Sent
      const sentBody = makeStatusPayload('sent', '1735200000');
      const signedSent = signPayload(sentBody);
      const resSent = await controller.handleWebhook(signedSent.sig, {
        rawBody: signedSent.rawBody,
        body: sentBody,
      } as any);
      expect(resSent).toEqual({
        received: true,
        statusesProcessed: 1,
        messagesProcessed: 0,
        ignored: 0,
      });
      expect(prisma.notification.update).toHaveBeenCalledTimes(1);

      // Simulate persisted payload between webhooks
      baseNotif.payload = prisma.notification.update.mock.calls[0][0].data.payload;

      // 2. Duplicate 'sent' callback -> must be ignored cleanly
      const dupRes = await controller.handleWebhook(signedSent.sig, {
        rawBody: signedSent.rawBody,
        body: sentBody,
      } as any);
      expect(dupRes).toEqual({
        received: true,
        statusesProcessed: 0,
        messagesProcessed: 0,
        ignored: 1,
      });
      expect(prisma.notification.update).toHaveBeenCalledTimes(1);

      // 3. Delivered
      const delivBody = makeStatusPayload('delivered', '1735200010');
      const signedDeliv = signPayload(delivBody);
      await controller.handleWebhook(signedDeliv.sig, {
        rawBody: signedDeliv.rawBody,
        body: delivBody,
      } as any);
      baseNotif.payload = prisma.notification.update.mock.calls[1][0].data.payload;
      expect(baseNotif.payload.deliveryStatus).toBe('delivered');
      expect(baseNotif.payload.deliveredAt).toBeDefined();

      // 4. Read
      const readBody = makeStatusPayload('read', '1735200025');
      const signedRead = signPayload(readBody);
      await controller.handleWebhook(signedRead.sig, {
        rawBody: signedRead.rawBody,
        body: readBody,
      } as any);
      const latestPayload = prisma.notification.update.mock.calls[2][0].data.payload;
      expect(latestPayload.deliveryStatus).toBe('read');
      expect(latestPayload.readAt).toBeDefined();
      expect(latestPayload.statusHistory).toHaveLength(3);
    });

    it('records Meta failed status (e.g. error 131031) without re-enabling worker retry spam', async () => {
      prisma.notification.findFirst.mockResolvedValue({
        id: 'notif-wa-fail',
        channel: NotificationChannel.WHATSAPP,
        status: NotificationStatus.SENT,
        retryCount: 0,
        payload: { externalId: 'wamid.FAIL131031' },
      });

      const body = {
        object: 'whatsapp_business_account',
        entry: [
          {
            changes: [
              {
                value: {
                  statuses: [
                    {
                      id: 'wamid.FAIL131031',
                      status: 'failed',
                      timestamp: '1735200100',
                      errors: [{ code: 131031, title: 'Business Account locked' }],
                    },
                  ],
                },
              },
            ],
          },
        ],
      };
      const { rawBody, sig } = signPayload(body);
      const res = await controller.handleWebhook(sig, { rawBody, body } as any);

      expect(res.statusesProcessed).toBe(1);
      const updateCall = prisma.notification.update.mock.calls[0][0].data;
      expect(updateCall.status).toBe(NotificationStatus.FAILED);
      expect(updateCall.failureReason).toContain('131031');
      expect(updateCall.retryCount).toBeGreaterThanOrEqual(3);
    });

    it('records incoming customer message safely without creating duplicate notification rows or logging PII', async () => {
      const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
      prisma.notification.findFirst.mockResolvedValue({
        id: 'notif-wa-thread',
        channel: NotificationChannel.WHATSAPP,
        recipient: '+919876543210',
        payload: { externalId: 'wamid.SENT1' },
      });

      const body = {
        object: 'whatsapp_business_account',
        entry: [
          {
            changes: [
              {
                value: {
                  messages: [
                    {
                      id: 'wamid.INBOUND1',
                      from: '919876543210',
                      type: 'text',
                      timestamp: '1735200200',
                      text: { body: 'My secret pickup note at Flat 402' },
                    },
                  ],
                },
              },
            ],
          },
        ],
      };
      const { rawBody, sig } = signPayload(body);
      const res = await controller.handleWebhook(sig, { rawBody, body } as any);

      expect(res).toEqual({
        received: true,
        statusesProcessed: 0,
        messagesProcessed: 1,
        ignored: 0,
      });
      const updated = prisma.notification.update.mock.calls[0][0].data.payload;
      expect(updated.lastInboundMessage).toMatchObject({
        id: 'wamid.INBOUND1',
        type: 'text',
      });
      // Customer message body & phone must never leak into logs
      const allLogs = logSpy.mock.calls.map((c) => JSON.stringify(c)).join(' ');
      expect(allLogs).not.toContain('9876543210');
      expect(allLogs).not.toContain('Flat 402');
      expect(allLogs).not.toContain(APP_SECRET);
    });

    it('handles malformed or unexpected payloads safely without crashing', async () => {
      const malformedPayloads = [
        null,
        [],
        {},
        { object: 'instagram', entry: [] },
        { object: 'whatsapp_business_account', entry: ['bad-entry'] },
      ];

      for (const body of malformedPayloads) {
        const { rawBody, sig } = signPayload(body);
        const res = await controller.handleWebhook(sig, { rawBody, body } as any);
        expect(res.received).toBe(true);
      }
    });
  });
});
