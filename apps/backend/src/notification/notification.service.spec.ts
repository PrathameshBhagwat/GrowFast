import { Test, TestingModule } from '@nestjs/testing';
import { NotificationService } from './notification.service';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationEventType, NotificationChannel } from '@growfast/shared-types';
import { NotFoundException, ForbiddenException } from '@nestjs/common';

/**
 * C8 Notification Service Tests
 *
 * Covers:
 * 1. Event creation
 * 2. Store isolation
 * 3. Cross-store rejection
 * 4. Valid/invalid event types
 * 5. Provider failure handling
 * 6. Notification failure doesn't corrupt payment/delivery
 * 7. IDOR protection
 * 8. Duplicate event handling
 * 9. Query filtering
 */

// Mock Prisma service
const mockPrismaService = () => ({
  notification: {
    create: jest.fn(),
    findUnique: jest.fn(),
    findFirst: jest.fn().mockResolvedValue(null),
    findMany: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  },
  order: {
    findUnique: jest.fn(),
  },
  customer: {
    findUnique: jest.fn(),
    findMany: jest.fn(),
    update: jest.fn(),
  },
  store: {
    findUnique: jest
      .fn()
      .mockResolvedValue({ name: 'GrowFast', address: 'Main St', phone: '+919999999999' }),
  },
});

describe('NotificationService', () => {
  let service: NotificationService;
  let prisma: ReturnType<typeof mockPrismaService>;

  const STORE_A = 'store-a';
  const STORE_B = 'store-b';
  const ORDER_ID = 'order-001';
  const CUSTOMER_ID = 'cust-001';
  const RECIPIENT = '+919876543210';

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [NotificationService, { provide: PrismaService, useFactory: mockPrismaService }],
    }).compile();

    service = module.get<NotificationService>(NotificationService);
    prisma = module.get(PrismaService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  // ─── Event Creation ─────────────────────────────────────────────

  describe('createNotificationEvent', () => {
    it('should create a notification event successfully', async () => {
      const mockNotification = {
        id: 'notif-001',
        storeId: STORE_A,
        orderId: null,
        customerId: CUSTOMER_ID,
        eventType: NotificationEventType.ORDER_CREATED,
        channel: NotificationChannel.SMS,
        status: 'CREATED',
        recipient: RECIPIENT,
        payload: null,
        sentAt: null,
        failedAt: null,
        failureReason: null,
        retryCount: 0,
        createdAt: new Date(),
      };

      prisma.notification.create.mockResolvedValue(mockNotification);
      // LogProvider returns success=false, so update sets FAILED
      prisma.notification.update.mockResolvedValue({
        ...mockNotification,
        status: 'FAILED',
        failedAt: new Date(),
        failureReason: 'No real provider configured — event recorded only',
      });
      prisma.notification.findUnique.mockResolvedValue({
        ...mockNotification,
        status: 'FAILED',
        failedAt: new Date(),
        failureReason: 'No real provider configured — event recorded only',
      });

      const result = await service.createNotificationEvent(
        STORE_A,
        NotificationEventType.ORDER_CREATED,
        NotificationChannel.SMS,
        RECIPIENT,
        undefined,
        CUSTOMER_ID,
      );

      expect(result).toBeDefined();
      expect(result!.storeId).toBe(STORE_A);
      expect(result!.eventType).toBe(NotificationEventType.ORDER_CREATED);
      expect(result!.channel).toBe(NotificationChannel.SMS);
      expect(result!.recipient).toBe(RECIPIENT);
      expect(prisma.notification.create).toHaveBeenCalledTimes(1);
    });

    it('should validate orderId belongs to the correct store', async () => {
      prisma.order.findUnique.mockResolvedValue({ storeId: STORE_A });

      const mockNotification = {
        id: 'notif-002',
        storeId: STORE_A,
        orderId: ORDER_ID,
        customerId: null,
        eventType: NotificationEventType.ORDER_CREATED,
        channel: NotificationChannel.SMS,
        status: 'CREATED',
        recipient: RECIPIENT,
        payload: null,
        sentAt: null,
        failedAt: null,
        failureReason: null,
        retryCount: 0,
        createdAt: new Date(),
      };

      prisma.notification.create.mockResolvedValue(mockNotification);
      prisma.notification.update.mockResolvedValue({
        ...mockNotification,
        status: 'FAILED',
      });
      prisma.notification.findUnique.mockResolvedValue({
        ...mockNotification,
        status: 'FAILED',
      });

      const result = await service.createNotificationEvent(
        STORE_A,
        NotificationEventType.ORDER_CREATED,
        NotificationChannel.SMS,
        RECIPIENT,
        ORDER_ID,
      );

      expect(result).toBeDefined();
      expect(prisma.order.findUnique).toHaveBeenCalledWith({
        where: { id: ORDER_ID },
        select: { storeId: true },
      });
    });

    // ─── Cross-Store Rejection ───────────────────────────────────

    it('should reject notification when order belongs to different store', async () => {
      prisma.order.findUnique.mockResolvedValue({ storeId: STORE_B });

      const result = await service.createNotificationEvent(
        STORE_A,
        NotificationEventType.ORDER_CREATED,
        NotificationChannel.SMS,
        RECIPIENT,
        ORDER_ID,
      );

      expect(result).toBeNull();
      expect(prisma.notification.create).not.toHaveBeenCalled();
    });

    it('should reject notification when order does not exist', async () => {
      prisma.order.findUnique.mockResolvedValue(null);

      const result = await service.createNotificationEvent(
        STORE_A,
        NotificationEventType.ORDER_CREATED,
        NotificationChannel.SMS,
        RECIPIENT,
        'non-existent-order',
      );

      expect(result).toBeNull();
      expect(prisma.notification.create).not.toHaveBeenCalled();
    });

    // ─── Provider Failure Handling ────────────────────────────────

    it('should create event as CREATED (dispatch deferred to background)', async () => {
      const mockNotification = {
        id: 'notif-003',
        storeId: STORE_A,
        orderId: null,
        customerId: null,
        eventType: NotificationEventType.PAYMENT_RECEIVED,
        channel: NotificationChannel.SMS,
        status: 'CREATED',
        recipient: RECIPIENT,
        payload: null,
        sentAt: null,
        failedAt: null,
        failureReason: null,
        retryCount: 0,
        createdAt: new Date(),
      };

      prisma.notification.create.mockResolvedValue(mockNotification);
      prisma.notification.findUnique.mockResolvedValue(mockNotification);

      const result = await service.createNotificationEvent(
        STORE_A,
        NotificationEventType.PAYMENT_RECEIVED,
        NotificationChannel.SMS,
        RECIPIENT,
      );

      // Event is created successfully and deferred
      expect(result).toBeDefined();
      expect(result!.status).toBe('CREATED');
    });

    it('should handle provider dispatch failure gracefully in processNotification', async () => {
      const mockNotification = {
        id: 'notif-004',
        storeId: STORE_A,
        orderId: null,
        customerId: null,
        eventType: NotificationEventType.PAYMENT_RECEIVED,
        channel: NotificationChannel.SMS,
        status: 'QUEUED',
        recipient: RECIPIENT,
        payload: null,
        sentAt: null,
        failedAt: null,
        failureReason: null,
        retryCount: 0,
        createdAt: new Date(),
      };

      prisma.notification.findUnique.mockResolvedValue(mockNotification);
      prisma.notification.update.mockResolvedValue({
        ...mockNotification,
        status: 'FAILED',
        failedAt: new Date(),
        failureReason: 'No real provider configured — event recorded only',
        retryCount: 1,
      });

      const success = await service.processNotification('notif-004');

      expect(success).toBe(false);
      expect(prisma.notification.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: 'FAILED', retryCount: 99 }),
        }),
      );
    });

    it('should skip dispatch if notification status is already SENT', async () => {
      prisma.notification.findUnique.mockResolvedValue({
        id: 'notif-already-sent',
        storeId: STORE_A,
        status: 'SENT',
      });

      const result = await service.processNotification('notif-already-sent');
      expect(result).toBe(true);
      expect(prisma.notification.update).not.toHaveBeenCalled();
    });

    it('should abort dispatch if atomic status claim returns count 0 (claimed by worker)', async () => {
      prisma.notification.findUnique
        .mockResolvedValueOnce({
          id: 'notif-racing',
          storeId: STORE_A,
          status: 'CREATED',
        })
        .mockResolvedValueOnce({
          id: 'notif-racing',
          storeId: STORE_A,
          status: 'QUEUED', // Claimed by worker
        });
      prisma.notification.updateMany.mockResolvedValueOnce({ count: 0 });

      const result = await service.processNotification('notif-racing');
      expect(result).toBe(false);
      expect(prisma.notification.update).not.toHaveBeenCalled();
    });

    it('should block concurrent in-flight executions for the same notificationId', async () => {
      const mockNotification = {
        id: 'notif-inflight-lock',
        storeId: STORE_A,
        status: 'QUEUED',
        channel: NotificationChannel.IN_APP,
        recipient: RECIPIENT,
      };

      prisma.notification.findUnique.mockImplementation(async () => {
        await new Promise((r) => setTimeout(r, 25));
        return mockNotification;
      });
      prisma.notification.update.mockResolvedValue({});

      const [p1, p2] = await Promise.all([
        service.processNotification('notif-inflight-lock'),
        service.processNotification('notif-inflight-lock'),
      ]);

      // At least one should be rejected/skipped by lock
      expect([p1, p2]).toContain(false);
    });

    // ─── Notification Failure Must Not Corrupt Business Transactions ──

    it('should return null on database error without throwing', async () => {
      prisma.notification.create.mockRejectedValue(new Error('Database connection lost'));

      // This simulates calling createNotificationEvent from inside a
      // payment or delivery transaction — it must NOT throw
      const result = await service.createNotificationEvent(
        STORE_A,
        NotificationEventType.PAYMENT_RECEIVED,
        NotificationChannel.SMS,
        RECIPIENT,
      );

      expect(result).toBeNull();
      // No exception thrown — calling transaction is safe
    });

    // ─── Deduplication & Idempotency ──────────────────────────────

    it('should deduplicate repeated calls for the same order, event, and recipient', async () => {
      const baseNotification = {
        id: 'notif-idemp-1',
        storeId: STORE_A,
        orderId: ORDER_ID,
        customerId: null,
        eventType: NotificationEventType.ORDER_CREATED,
        channel: NotificationChannel.SMS,
        status: 'CREATED',
        recipient: RECIPIENT,
        payload: null,
        sentAt: null,
        failedAt: null,
        failureReason: null,
        retryCount: 0,
        createdAt: new Date(),
      };

      prisma.order.findUnique.mockResolvedValue({ storeId: STORE_A });
      // First call finds no existing record, calls create
      prisma.notification.findFirst.mockResolvedValueOnce(null);
      prisma.notification.create.mockResolvedValueOnce(baseNotification);

      const result1 = await service.createNotificationEvent(
        STORE_A,
        NotificationEventType.ORDER_CREATED,
        NotificationChannel.SMS,
        RECIPIENT,
        ORDER_ID,
      );

      // Second call finds the existing notification
      prisma.notification.findFirst.mockResolvedValueOnce(baseNotification);

      const result2 = await service.createNotificationEvent(
        STORE_A,
        NotificationEventType.ORDER_CREATED,
        NotificationChannel.SMS,
        RECIPIENT,
        ORDER_ID,
      );

      expect(result1).toBeDefined();
      expect(result2).toBeDefined();
      expect(result1!.id).toBe(result2!.id);
      expect(prisma.notification.create).toHaveBeenCalledTimes(1);
    });

    it('should deduplicate concurrent in-flight calls to createNotificationEvent', async () => {
      const baseNotification = {
        id: 'notif-concurrent-1',
        storeId: STORE_A,
        orderId: ORDER_ID,
        customerId: null,
        eventType: NotificationEventType.ORDER_CREATED,
        channel: NotificationChannel.SMS,
        status: 'CREATED',
        recipient: RECIPIENT,
        payload: null,
        sentAt: null,
        failedAt: null,
        failureReason: null,
        retryCount: 0,
        createdAt: new Date(),
      };

      prisma.order.findUnique.mockResolvedValue({ storeId: STORE_A });
      prisma.notification.findFirst.mockResolvedValue(null);
      prisma.notification.create.mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        return baseNotification;
      });

      const [r1, r2] = await Promise.all([
        service.createNotificationEvent(
          STORE_A,
          NotificationEventType.ORDER_CREATED,
          NotificationChannel.SMS,
          RECIPIENT,
          ORDER_ID,
        ),
        service.createNotificationEvent(
          STORE_A,
          NotificationEventType.ORDER_CREATED,
          NotificationChannel.SMS,
          RECIPIENT,
          ORDER_ID,
        ),
      ]);

      expect(r1).toBeDefined();
      expect(r2).toBeDefined();
      expect(r1!.id).toBe(r2!.id);
      expect(prisma.notification.create).toHaveBeenCalledTimes(1);
    });

    it('should allow legitimate different event types for the same order', async () => {
      const notifCreated = {
        id: 'notif-created-1',
        storeId: STORE_A,
        orderId: ORDER_ID,
        customerId: null,
        eventType: NotificationEventType.ORDER_CREATED,
        channel: NotificationChannel.SMS,
        status: 'CREATED',
        recipient: RECIPIENT,
        payload: null,
        sentAt: null,
        failedAt: null,
        failureReason: null,
        retryCount: 0,
        createdAt: new Date(),
      };

      const notifReady = {
        id: 'notif-ready-1',
        storeId: STORE_A,
        orderId: ORDER_ID,
        customerId: null,
        eventType: NotificationEventType.ORDER_READY,
        channel: NotificationChannel.SMS,
        status: 'CREATED',
        recipient: RECIPIENT,
        payload: null,
        sentAt: null,
        failedAt: null,
        failureReason: null,
        retryCount: 0,
        createdAt: new Date(),
      };

      prisma.order.findUnique.mockResolvedValue({ storeId: STORE_A });
      prisma.notification.findFirst.mockResolvedValue(null);
      prisma.notification.create
        .mockResolvedValueOnce(notifCreated)
        .mockResolvedValueOnce(notifReady);

      const resCreated = await service.createNotificationEvent(
        STORE_A,
        NotificationEventType.ORDER_CREATED,
        NotificationChannel.SMS,
        RECIPIENT,
        ORDER_ID,
      );

      const resReady = await service.createNotificationEvent(
        STORE_A,
        NotificationEventType.ORDER_READY,
        NotificationChannel.SMS,
        RECIPIENT,
        ORDER_ID,
      );

      expect(resCreated!.id).toBe('notif-created-1');
      expect(resReady!.id).toBe('notif-ready-1');
      expect(prisma.notification.create).toHaveBeenCalledTimes(2);
    });

    it('should allow retry if previous notification status was FAILED', async () => {
      const retryNotification = {
        id: 'notif-retried-1',
        storeId: STORE_A,
        orderId: ORDER_ID,
        customerId: null,
        eventType: NotificationEventType.ORDER_CREATED,
        channel: NotificationChannel.SMS,
        status: 'CREATED',
        recipient: RECIPIENT,
        payload: null,
        sentAt: null,
        failedAt: null,
        failureReason: null,
        retryCount: 0,
        createdAt: new Date(),
      };

      prisma.order.findUnique.mockResolvedValue({ storeId: STORE_A });
      // When findFirst queries for CREATED, QUEUED, SENT, none match because existing is FAILED
      prisma.notification.findFirst.mockResolvedValueOnce(null);
      prisma.notification.create.mockResolvedValueOnce(retryNotification);

      const result = await service.createNotificationEvent(
        STORE_A,
        NotificationEventType.ORDER_CREATED,
        NotificationChannel.SMS,
        RECIPIENT,
        ORDER_ID,
      );

      expect(result).toBeDefined();
      expect(result!.id).toBe('notif-retried-1');
      expect(prisma.notification.create).toHaveBeenCalledTimes(1);
    });

    // ─── All Event Types ─────────────────────────────────────────

    it.each([
      NotificationEventType.ORDER_CREATED,
      NotificationEventType.ORDER_READY,
      NotificationEventType.ORDER_OUT_FOR_DELIVERY,
      NotificationEventType.ORDER_DELIVERED,
      NotificationEventType.PAYMENT_RECEIVED,
    ])('should accept event type %s', async (eventType) => {
      const mockNotification = {
        id: `notif-${eventType}`,
        storeId: STORE_A,
        orderId: null,
        customerId: null,
        eventType,
        channel: NotificationChannel.IN_APP,
        status: 'CREATED',
        recipient: RECIPIENT,
        payload: null,
        sentAt: null,
        failedAt: null,
        failureReason: null,
        retryCount: 0,
        createdAt: new Date(),
      };

      prisma.notification.create.mockResolvedValue(mockNotification);
      prisma.notification.update.mockResolvedValue({
        ...mockNotification,
        status: 'FAILED',
      });
      prisma.notification.findUnique.mockResolvedValue({
        ...mockNotification,
        status: 'FAILED',
      });

      const result = await service.createNotificationEvent(
        STORE_A,
        eventType,
        NotificationChannel.IN_APP,
        RECIPIENT,
      );

      expect(result).toBeDefined();
      expect(result!.eventType).toBe(eventType);
    });

    // ─── All Channels ────────────────────────────────────────────

    it.each([
      NotificationChannel.SMS,
      NotificationChannel.WHATSAPP,
      NotificationChannel.EMAIL,
      NotificationChannel.IN_APP,
    ])('should accept channel %s', async (channel) => {
      const mockNotification = {
        id: `notif-${channel}`,
        storeId: STORE_A,
        orderId: null,
        customerId: null,
        eventType: NotificationEventType.ORDER_CREATED,
        channel,
        status: 'CREATED',
        recipient: RECIPIENT,
        payload: null,
        sentAt: null,
        failedAt: null,
        failureReason: null,
        retryCount: 0,
        createdAt: new Date(),
      };

      prisma.notification.create.mockResolvedValue(mockNotification);
      prisma.notification.update.mockResolvedValue({
        ...mockNotification,
        status: 'FAILED',
      });
      prisma.notification.findUnique.mockResolvedValue({
        ...mockNotification,
        status: 'FAILED',
      });

      const result = await service.createNotificationEvent(
        STORE_A,
        NotificationEventType.ORDER_CREATED,
        channel,
        RECIPIENT,
      );

      expect(result).toBeDefined();
      expect(result!.channel).toBe(channel);
    });

    // ─── Payload Handling ────────────────────────────────────────

    it('should pass payload metadata correctly', async () => {
      const testPayload = { orderNumber: 'ORD-0001', amount: 500 };
      const mockNotification = {
        id: 'notif-payload',
        storeId: STORE_A,
        orderId: ORDER_ID,
        customerId: null,
        eventType: NotificationEventType.PAYMENT_RECEIVED,
        channel: NotificationChannel.SMS,
        status: 'CREATED',
        recipient: RECIPIENT,
        payload: testPayload,
        sentAt: null,
        failedAt: null,
        failureReason: null,
        retryCount: 0,
        createdAt: new Date(),
      };

      prisma.order.findUnique.mockResolvedValue({ storeId: STORE_A });
      prisma.notification.create.mockResolvedValue(mockNotification);
      prisma.notification.update.mockResolvedValue({
        ...mockNotification,
        status: 'FAILED',
      });
      prisma.notification.findUnique.mockResolvedValue({
        ...mockNotification,
        status: 'FAILED',
      });

      const result = await service.createNotificationEvent(
        STORE_A,
        NotificationEventType.PAYMENT_RECEIVED,
        NotificationChannel.SMS,
        RECIPIENT,
        ORDER_ID,
        undefined,
        testPayload,
      );

      expect(result).toBeDefined();
      expect(prisma.notification.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            payload: testPayload,
          }),
        }),
      );
    });
  });

  // ─── findNotifications ──────────────────────────────────────────

  describe('findNotifications', () => {
    it('should return notifications filtered by storeId', async () => {
      const mockNotifications = [
        {
          id: 'notif-1',
          storeId: STORE_A,
          orderId: null,
          customerId: null,
          eventType: 'ORDER_CREATED',
          channel: 'SMS',
          status: 'CREATED',
          recipient: RECIPIENT,
          payload: null,
          sentAt: null,
          failedAt: null,
          failureReason: null,
          retryCount: 0,
          createdAt: new Date(),
        },
      ];

      prisma.notification.findMany.mockResolvedValue(mockNotifications);

      const result = await service.findNotifications(STORE_A);

      expect(result).toHaveLength(1);
      expect(prisma.notification.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { storeId: STORE_A },
        }),
      );
    });

    it('should apply optional filters', async () => {
      prisma.notification.findMany.mockResolvedValue([]);

      await service.findNotifications(STORE_A, {
        eventType: NotificationEventType.ORDER_READY,
        status: 'CREATED' as any,
        orderId: ORDER_ID,
      });

      expect(prisma.notification.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            storeId: STORE_A,
            eventType: NotificationEventType.ORDER_READY,
            status: 'CREATED',
            orderId: ORDER_ID,
          },
        }),
      );
    });
  });

  // ─── findById — IDOR Protection ─────────────────────────────────

  describe('findById', () => {
    it('should return notification when found and store matches', async () => {
      const mockNotification = {
        id: 'notif-find-1',
        storeId: STORE_A,
        orderId: null,
        customerId: null,
        eventType: 'ORDER_CREATED',
        channel: 'SMS',
        status: 'CREATED',
        recipient: RECIPIENT,
        payload: null,
        sentAt: null,
        failedAt: null,
        failureReason: null,
        retryCount: 0,
        createdAt: new Date(),
      };

      prisma.notification.findUnique.mockResolvedValue(mockNotification);

      const result = await service.findById('notif-find-1', STORE_A);
      expect(result.id).toBe('notif-find-1');
    });

    it('should throw NotFoundException when notification does not exist', async () => {
      prisma.notification.findUnique.mockResolvedValue(null);

      await expect(service.findById('non-existent', STORE_A)).rejects.toThrow(NotFoundException);
    });

    it('should throw ForbiddenException for cross-store access (IDOR)', async () => {
      prisma.notification.findUnique.mockResolvedValue({
        id: 'notif-idor',
        storeId: STORE_B,
        orderId: null,
        customerId: null,
        eventType: 'ORDER_CREATED',
        channel: 'SMS',
        status: 'CREATED',
        recipient: RECIPIENT,
        payload: null,
        sentAt: null,
        failedAt: null,
        failureReason: null,
        retryCount: 0,
        createdAt: new Date(),
      });

      await expect(service.findById('notif-idor', STORE_A)).rejects.toThrow(ForbiddenException);
    });
  });

  describe('Phase 3: ORDER_CANCELLED Partial Notification Deduplication', () => {
    it('allows distinct partial ORDER_CANCELLED notifications on the same order when cancellationId differs, while deduplicating identical cancellationId retries', async () => {
      prisma.order.findUnique.mockResolvedValue({ storeId: STORE_A });
      prisma.notification.findFirst = jest
        .fn()
        .mockResolvedValueOnce(null) // 1st partial cancellation not found
        .mockResolvedValueOnce(null) // 2nd partial cancellation not found
        .mockResolvedValueOnce({
          // Replay of 1st cancellationId IS deduplicated
          id: 'notif-canc-1',
          storeId: STORE_A,
          orderId: ORDER_ID,
          customerId: 'cust-1',
          eventType: NotificationEventType.ORDER_CANCELLED,
          channel: NotificationChannel.SMS,
          status: 'SENT',
          recipient: RECIPIENT,
          payload: { cancellationId: 'canc-1' },
          sentAt: new Date(),
          failedAt: null,
          failureReason: null,
          retryCount: 0,
          createdAt: new Date(),
        });

      prisma.notification.create
        .mockResolvedValueOnce({
          id: 'notif-canc-1',
          storeId: STORE_A,
          orderId: ORDER_ID,
          customerId: 'cust-1',
          eventType: NotificationEventType.ORDER_CANCELLED,
          channel: NotificationChannel.SMS,
          status: 'CREATED',
          recipient: RECIPIENT,
          payload: { cancellationId: 'canc-1' },
          sentAt: null,
          failedAt: null,
          failureReason: null,
          retryCount: 0,
          createdAt: new Date(),
        })
        .mockResolvedValueOnce({
          id: 'notif-canc-2',
          storeId: STORE_A,
          orderId: ORDER_ID,
          customerId: 'cust-1',
          eventType: NotificationEventType.ORDER_CANCELLED,
          channel: NotificationChannel.SMS,
          status: 'CREATED',
          recipient: RECIPIENT,
          payload: { cancellationId: 'canc-2' },
          sentAt: null,
          failedAt: null,
          failureReason: null,
          retryCount: 0,
          createdAt: new Date(),
        });

      const first = await service.createNotificationEvent(
        STORE_A,
        NotificationEventType.ORDER_CANCELLED,
        NotificationChannel.SMS,
        RECIPIENT,
        ORDER_ID,
        'cust-1',
        { cancellationId: 'canc-1', orderNumber: 'ORD-100' },
      );

      const second = await service.createNotificationEvent(
        STORE_A,
        NotificationEventType.ORDER_CANCELLED,
        NotificationChannel.SMS,
        RECIPIENT,
        ORDER_ID,
        'cust-1',
        { cancellationId: 'canc-2', orderNumber: 'ORD-100' },
      );

      const duplicateFirst = await service.createNotificationEvent(
        STORE_A,
        NotificationEventType.ORDER_CANCELLED,
        NotificationChannel.SMS,
        RECIPIENT,
        ORDER_ID,
        'cust-1',
        { cancellationId: 'canc-1', orderNumber: 'ORD-100' },
      );

      expect(first!.id).toBe('notif-canc-1');
      expect(second!.id).toBe('notif-canc-2');
      expect(duplicateFirst!.id).toBe('notif-canc-1');
      expect(prisma.notification.create).toHaveBeenCalledTimes(2);
      expect(prisma.notification.findFirst).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          where: expect.objectContaining({
            payload: { path: ['cancellationId'], equals: 'canc-1' },
          }),
        }),
      );
      expect(prisma.notification.findFirst).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          where: expect.objectContaining({
            payload: { path: ['cancellationId'], equals: 'canc-2' },
          }),
        }),
      );
    });
  });

  describe('Priority 1 Safety: Immediate Dispatch Guard', () => {
    const originalNodeEnv = process.env.NODE_ENV;
    const originalWorkerEnabled = process.env.NOTIFICATION_WORKER_ENABLED;
    const originalProvider = process.env.WHATSAPP_PROVIDER;
    const originalAccessToken = process.env.WHATSAPP_ACCESS_TOKEN;
    const originalPhoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
    const originalFetch = global.fetch;

    const flushImmediate = () => new Promise<void>((resolve) => setImmediate(resolve));

    afterEach(() => {
      process.env.NODE_ENV = originalNodeEnv;
      if (originalWorkerEnabled === undefined) delete process.env.NOTIFICATION_WORKER_ENABLED;
      else process.env.NOTIFICATION_WORKER_ENABLED = originalWorkerEnabled;

      if (originalProvider === undefined) delete process.env.WHATSAPP_PROVIDER;
      else process.env.WHATSAPP_PROVIDER = originalProvider;

      if (originalAccessToken === undefined) delete process.env.WHATSAPP_ACCESS_TOKEN;
      else process.env.WHATSAPP_ACCESS_TOKEN = originalAccessToken;

      if (originalPhoneId === undefined) delete process.env.WHATSAPP_PHONE_NUMBER_ID;
      else process.env.WHATSAPP_PHONE_NUMBER_ID = originalPhoneId;

      global.fetch = originalFetch;
    });

    it('records event as CREATED and skips immediate dispatch when NOTIFICATION_WORKER_ENABLED=false', async () => {
      process.env.NODE_ENV = 'production';
      process.env.NOTIFICATION_WORKER_ENABLED = 'false';

      const mockNotification = {
        id: 'notif-guard-disabled',
        storeId: STORE_A,
        orderId: ORDER_ID,
        customerId: CUSTOMER_ID,
        eventType: NotificationEventType.ORDER_CREATED,
        channel: NotificationChannel.WHATSAPP,
        status: 'CREATED',
        recipient: RECIPIENT,
        payload: { orderNumber: 'ORD-201' },
        sentAt: null,
        failedAt: null,
        failureReason: null,
        retryCount: 0,
        createdAt: new Date(),
      };

      prisma.order.findUnique.mockResolvedValue({ storeId: STORE_A });
      prisma.notification.findFirst.mockResolvedValue(null);
      prisma.notification.create.mockResolvedValue(mockNotification);

      const processSpy = jest.spyOn(service, 'processNotification');

      const result = await service.createNotificationEvent(
        STORE_A,
        NotificationEventType.ORDER_CREATED,
        NotificationChannel.WHATSAPP,
        RECIPIENT,
        ORDER_ID,
        CUSTOMER_ID,
        { orderNumber: 'ORD-201' },
      );

      await flushImmediate();

      expect(result).toBeDefined();
      expect(result!.status).toBe('CREATED');
      expect(prisma.notification.create).toHaveBeenCalledTimes(1);
      expect(processSpy).not.toHaveBeenCalled();
    });

    it('never triggers immediate dispatch or outbound Meta API calls when worker is disabled or non-true', async () => {
      process.env.NODE_ENV = 'production';
      process.env.WHATSAPP_PROVIDER = 'meta';
      process.env.WHATSAPP_ACCESS_TOKEN = 'test-token';
      process.env.WHATSAPP_PHONE_NUMBER_ID = 'test-phone-id';
      const fetchMock = jest.fn();
      global.fetch = fetchMock as any;

      const metaService = new NotificationService(prisma as any);
      const processSpy = jest.spyOn(metaService, 'processNotification');

      prisma.order.findUnique.mockResolvedValue({ storeId: STORE_A });
      prisma.notification.findFirst.mockResolvedValue(null);

      for (const flagValue of [undefined, '', 'false', 'FALSE', ' false ', '"false"', '0']) {
        if (flagValue === undefined) delete process.env.NOTIFICATION_WORKER_ENABLED;
        else process.env.NOTIFICATION_WORKER_ENABLED = flagValue;

        prisma.notification.create.mockResolvedValueOnce({
          id: `notif-no-send-${String(flagValue)}`,
          storeId: STORE_A,
          orderId: ORDER_ID,
          customerId: CUSTOMER_ID,
          eventType: NotificationEventType.ORDER_CREATED,
          channel: NotificationChannel.WHATSAPP,
          status: 'CREATED',
          recipient: RECIPIENT,
          payload: null,
          sentAt: null,
          failedAt: null,
          failureReason: null,
          retryCount: 0,
          createdAt: new Date(),
        });

        await metaService.createNotificationEvent(
          STORE_A,
          NotificationEventType.ORDER_CREATED,
          NotificationChannel.WHATSAPP,
          RECIPIENT,
          ORDER_ID,
          CUSTOMER_ID,
        );
      }

      await flushImmediate();

      expect(processSpy).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('triggers immediate dispatch outside test mode when NOTIFICATION_WORKER_ENABLED=true', async () => {
      process.env.NODE_ENV = 'production';
      process.env.NOTIFICATION_WORKER_ENABLED = 'true';

      const mockNotification = {
        id: 'notif-guard-enabled',
        storeId: STORE_A,
        orderId: ORDER_ID,
        customerId: CUSTOMER_ID,
        eventType: NotificationEventType.ORDER_CREATED,
        channel: NotificationChannel.WHATSAPP,
        status: 'CREATED',
        recipient: RECIPIENT,
        payload: null,
        sentAt: null,
        failedAt: null,
        failureReason: null,
        retryCount: 0,
        createdAt: new Date(),
      };

      prisma.order.findUnique.mockResolvedValue({ storeId: STORE_A });
      prisma.notification.findFirst.mockResolvedValue(null);
      prisma.notification.create.mockResolvedValue(mockNotification);

      const processSpy = jest.spyOn(service, 'processNotification').mockResolvedValue(true);

      await service.createNotificationEvent(
        STORE_A,
        NotificationEventType.ORDER_CREATED,
        NotificationChannel.WHATSAPP,
        RECIPIENT,
        ORDER_ID,
        CUSTOMER_ID,
      );

      await flushImmediate();

      expect(processSpy).toHaveBeenCalledTimes(1);
      expect(processSpy).toHaveBeenCalledWith('notif-guard-enabled');
    });

    it('preserves deferred dispatch in NODE_ENV=test even when NOTIFICATION_WORKER_ENABLED=true', async () => {
      process.env.NODE_ENV = 'test';
      process.env.NOTIFICATION_WORKER_ENABLED = 'true';

      const mockNotification = {
        id: 'notif-guard-test-env',
        storeId: STORE_A,
        orderId: ORDER_ID,
        customerId: CUSTOMER_ID,
        eventType: NotificationEventType.ORDER_CREATED,
        channel: NotificationChannel.WHATSAPP,
        status: 'CREATED',
        recipient: RECIPIENT,
        payload: null,
        sentAt: null,
        failedAt: null,
        failureReason: null,
        retryCount: 0,
        createdAt: new Date(),
      };

      prisma.order.findUnique.mockResolvedValue({ storeId: STORE_A });
      prisma.notification.findFirst.mockResolvedValue(null);
      prisma.notification.create.mockResolvedValue(mockNotification);

      const processSpy = jest.spyOn(service, 'processNotification');

      await service.createNotificationEvent(
        STORE_A,
        NotificationEventType.ORDER_CREATED,
        NotificationChannel.WHATSAPP,
        RECIPIENT,
        ORDER_ID,
        CUSTOMER_ID,
      );

      await flushImmediate();

      expect(processSpy).not.toHaveBeenCalled();
    });
  });

  describe('Phase 1 Channel & Phone Canonicalization', () => {
    it('normalizes 10-digit Indian phone numbers to +91 for WHATSAPP events and deduplicates consistently', async () => {
      const storedNotification = {
        id: 'notif-wa-norm-1',
        storeId: STORE_A,
        orderId: ORDER_ID,
        customerId: CUSTOMER_ID,
        eventType: NotificationEventType.ORDER_CREATED,
        channel: NotificationChannel.WHATSAPP,
        status: 'CREATED',
        recipient: '+919876543210',
        payload: null,
        sentAt: null,
        failedAt: null,
        failureReason: null,
        retryCount: 0,
        createdAt: new Date(),
      };

      prisma.order.findUnique.mockResolvedValue({ storeId: STORE_A });
      prisma.notification.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(storedNotification);
      prisma.notification.create.mockResolvedValueOnce(storedNotification);

      const first = await service.createNotificationEvent(
        STORE_A,
        NotificationEventType.ORDER_CREATED,
        NotificationChannel.WHATSAPP,
        '9876543210',
        ORDER_ID,
        CUSTOMER_ID,
      );

      const second = await service.createNotificationEvent(
        STORE_A,
        NotificationEventType.ORDER_CREATED,
        NotificationChannel.WHATSAPP,
        '+919876543210',
        ORDER_ID,
        CUSTOMER_ID,
      );

      expect(first!.recipient).toBe('+919876543210');
      expect(second!.id).toBe(first!.id);
      expect(prisma.notification.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            channel: NotificationChannel.WHATSAPP,
            recipient: '+919876543210',
          }),
        }),
      );
    });
  });

  describe('Phase 2 Schema & ExternalId Tracking Preparation', () => {
    it.each([
      NotificationEventType.CUSTOMER_CREATED,
      NotificationEventType.ORDER_CREATED,
      NotificationEventType.ORDER_READY,
      NotificationEventType.ORDER_PARTIALLY_DELIVERED,
      NotificationEventType.ORDER_DELIVERED,
      NotificationEventType.ORDER_OUT_FOR_DELIVERY,
      NotificationEventType.PAYMENT_RECEIVED,
      NotificationEventType.ORDER_CANCELLED,
    ])(
      'supports notification event type %s in createNotificationEvent and toDTO',
      async (eventType) => {
        const mockRecord = {
          id: `notif-p2-${eventType}`,
          storeId: STORE_A,
          orderId: eventType === NotificationEventType.CUSTOMER_CREATED ? null : ORDER_ID,
          customerId: CUSTOMER_ID,
          eventType,
          channel: NotificationChannel.WHATSAPP,
          status: 'CREATED',
          recipient: '+919876543210',
          externalId: null,
          payload: null,
          sentAt: null,
          failedAt: null,
          failureReason: null,
          retryCount: 0,
          createdAt: new Date(),
        };

        if (eventType === NotificationEventType.CUSTOMER_CREATED) {
          prisma.customer.findUnique.mockResolvedValueOnce({
            id: CUSTOMER_ID,
            storeId: STORE_A,
            whatsappOptIn: false,
            whatsappMarketingOptIn: true,
            whatsappMarketingOptOutAt: null,
          });
        } else {
          prisma.order.findUnique.mockResolvedValueOnce({ storeId: STORE_A });
        }
        prisma.notification.findFirst.mockResolvedValueOnce(null);
        prisma.notification.create.mockResolvedValueOnce(mockRecord);

        const dto = await service.createNotificationEvent(
          STORE_A,
          eventType,
          NotificationChannel.WHATSAPP,
          '+919876543210',
          eventType === NotificationEventType.CUSTOMER_CREATED ? undefined : ORDER_ID,
          CUSTOMER_ID,
          eventType === NotificationEventType.ORDER_PARTIALLY_DELIVERED
            ? { handoverKey: 'handover-p2-test' }
            : undefined,
        );

        expect(dto).toBeDefined();
        expect(dto!.eventType).toBe(eventType);
        expect(dto!.externalId).toBeNull();
      },
    );

    it('persists top-level externalId alongside payload when dispatch succeeds and exposes it in toDTO', async () => {
      const createdRecord = {
        id: 'notif-ext-1',
        storeId: STORE_A,
        orderId: null,
        customerId: CUSTOMER_ID,
        eventType: NotificationEventType.ORDER_READY,
        channel: NotificationChannel.WHATSAPP,
        status: 'CREATED',
        recipient: '+919876543210',
        externalId: null,
        payload: { orderNumber: 'ORD-301' },
        sentAt: null,
        failedAt: null,
        failureReason: null,
        retryCount: 0,
        createdAt: new Date(),
      };

      prisma.notification.findUnique.mockResolvedValueOnce(createdRecord);
      prisma.notification.updateMany.mockResolvedValueOnce({ count: 1 });
      prisma.customer.findUnique.mockResolvedValueOnce({
        id: CUSTOMER_ID,
        storeId: STORE_A,
        whatsappOptIn: true,
      });
      prisma.notification.update.mockResolvedValueOnce({});

      jest.spyOn((service as any).whatsappProvider, 'dispatch').mockResolvedValueOnce({
        success: true,
        providerName: 'WhatsAppNotificationProvider',
        externalId: 'wamid.EXT_TRACK_123',
      });

      const ok = await service.processNotification('notif-ext-1');

      expect(ok).toBe(true);
      expect(prisma.notification.update).toHaveBeenCalledWith({
        where: { id: 'notif-ext-1' },
        data: expect.objectContaining({
          status: 'SENT',
          externalId: 'wamid.EXT_TRACK_123',
          payload: expect.objectContaining({
            externalId: 'wamid.EXT_TRACK_123',
          }),
        }),
      });

      prisma.notification.findUnique.mockResolvedValueOnce({
        ...createdRecord,
        status: 'SENT',
        externalId: 'wamid.EXT_TRACK_123',
      });
      const fetched = await service.findById('notif-ext-1', STORE_A);
      expect(fetched.externalId).toBe('wamid.EXT_TRACK_123');
    });

    it('correlates webhook callbacks using indexed externalId or legacy payload.externalId', async () => {
      prisma.notification.findFirst.mockResolvedValueOnce({
        id: 'notif-ext-cb-1',
        channel: NotificationChannel.WHATSAPP,
        status: 'SENT',
        externalId: 'wamid.INDEXED_999',
        retryCount: 0,
        payload: {},
      });
      prisma.notification.update.mockResolvedValueOnce({});

      const summary = await service.handleWhatsAppWebhook({
        object: 'whatsapp_business_account',
        entry: [
          {
            changes: [
              {
                value: {
                  statuses: [
                    {
                      id: 'wamid.INDEXED_999',
                      status: 'delivered',
                      timestamp: '1735200500',
                    },
                  ],
                },
              },
            ],
          },
        ],
      });

      expect(summary.statusesProcessed).toBe(1);
      expect(prisma.notification.findFirst).toHaveBeenCalledWith({
        where: {
          channel: NotificationChannel.WHATSAPP,
          OR: [
            { externalId: 'wamid.INDEXED_999' },
            { payload: { path: ['externalId'], equals: 'wamid.INDEXED_999' } },
          ],
        },
      });
    });
  });

  describe('Phase 2B: WhatsApp Consent Enforcement, Welcome Eligibility & STOP Webhook', () => {
    it('blocks WHATSAPP dispatch when customer whatsappOptIn is false and marks FAILED without calling provider', async () => {
      const dispatchSpy = jest.spyOn((service as any).whatsappProvider, 'dispatch');
      prisma.notification.findUnique.mockResolvedValueOnce({
        id: 'notif-no-consent',
        storeId: STORE_A,
        orderId: ORDER_ID,
        customerId: CUSTOMER_ID,
        eventType: NotificationEventType.ORDER_READY,
        channel: NotificationChannel.WHATSAPP,
        status: 'CREATED',
        recipient: '+919876543210',
        payload: {},
        retryCount: 0,
        createdAt: new Date(),
      });
      prisma.notification.updateMany.mockResolvedValueOnce({ count: 1 });
      prisma.customer.findUnique.mockResolvedValueOnce({
        id: CUSTOMER_ID,
        storeId: STORE_A,
        whatsappOptIn: false,
      });
      prisma.notification.update.mockResolvedValueOnce({});

      const ok = await service.processNotification('notif-no-consent');

      expect(ok).toBe(false);
      expect(dispatchSpy).not.toHaveBeenCalled();
      expect(prisma.notification.update).toHaveBeenCalledWith({
        where: { id: 'notif-no-consent' },
        data: expect.objectContaining({
          status: 'FAILED',
          failureReason: 'WhatsApp dispatch blocked: customer has not opted in',
          retryCount: 99,
        }),
      });
    });

    it('blocks WHATSAPP dispatch when customer belongs to another store or cannot be resolved', async () => {
      const dispatchSpy = jest.spyOn((service as any).whatsappProvider, 'dispatch');
      prisma.notification.findUnique.mockResolvedValueOnce({
        id: 'notif-cross-store',
        storeId: STORE_A,
        orderId: null,
        customerId: CUSTOMER_ID,
        eventType: NotificationEventType.ORDER_READY,
        channel: NotificationChannel.WHATSAPP,
        status: 'CREATED',
        recipient: '+919876543210',
        payload: {},
        retryCount: 0,
        createdAt: new Date(),
      });
      prisma.notification.updateMany.mockResolvedValueOnce({ count: 1 });
      prisma.customer.findUnique.mockResolvedValueOnce({
        id: CUSTOMER_ID,
        storeId: STORE_B,
        whatsappOptIn: true,
      });
      prisma.notification.update.mockResolvedValueOnce({});

      const ok = await service.processNotification('notif-cross-store');

      expect(ok).toBe(false);
      expect(dispatchSpy).not.toHaveBeenCalled();
      expect(prisma.notification.update).toHaveBeenCalledWith({
        where: { id: 'notif-cross-store' },
        data: expect.objectContaining({
          status: 'FAILED',
          failureReason: 'WhatsApp dispatch blocked: customer not found or cross-store',
        }),
      });
    });

    it('does not queue CUSTOMER_CREATED welcome notification or consume dedup key when customer lacks marketing consent (even if transactional opted in), and allows later marketing opt-in once', async () => {
      prisma.customer.findUnique.mockResolvedValueOnce({
        id: CUSTOMER_ID,
        storeId: STORE_A,
        whatsappOptIn: true,
        whatsappMarketingOptIn: false,
        whatsappMarketingOptOutAt: null,
      });

      const blockedWelcome = await service.createNotificationEvent(
        STORE_A,
        NotificationEventType.CUSTOMER_CREATED,
        NotificationChannel.WHATSAPP,
        '+919876543210',
        undefined,
        CUSTOMER_ID,
      );

      expect(blockedWelcome).toBeNull();
      expect(prisma.notification.create).not.toHaveBeenCalled();

      // Later explicit marketing opt-in unlocks welcome eligibility
      prisma.customer.findUnique.mockResolvedValueOnce({
        id: CUSTOMER_ID,
        storeId: STORE_A,
        whatsappOptIn: false,
        whatsappMarketingOptIn: true,
        whatsappMarketingOptOutAt: null,
      });
      prisma.notification.findFirst.mockResolvedValueOnce(null);
      prisma.notification.create.mockResolvedValueOnce({
        id: 'notif-welcome-1',
        storeId: STORE_A,
        orderId: null,
        customerId: CUSTOMER_ID,
        eventType: NotificationEventType.CUSTOMER_CREATED,
        channel: NotificationChannel.WHATSAPP,
        status: 'CREATED',
        recipient: '+919876543210',
        payload: null,
        sentAt: null,
        failedAt: null,
        failureReason: null,
        retryCount: 0,
        createdAt: new Date(),
      });

      const createdWelcome = await service.createNotificationEvent(
        STORE_A,
        NotificationEventType.CUSTOMER_CREATED,
        NotificationChannel.WHATSAPP,
        '+919876543210',
        undefined,
        CUSTOMER_ID,
      );

      expect(createdWelcome).toBeDefined();
      expect(createdWelcome!.id).toBe('notif-welcome-1');
      expect(prisma.notification.create).toHaveBeenCalledTimes(1);

      // Re-triggering CUSTOMER_CREATED after welcome exists deduplicates cleanly
      prisma.customer.findUnique.mockResolvedValueOnce({
        id: CUSTOMER_ID,
        storeId: STORE_A,
        whatsappOptIn: true,
        whatsappMarketingOptIn: true,
        whatsappMarketingOptOutAt: null,
      });
      prisma.notification.findFirst.mockResolvedValueOnce({
        id: 'notif-welcome-1',
        storeId: STORE_A,
        orderId: null,
        customerId: CUSTOMER_ID,
        eventType: NotificationEventType.CUSTOMER_CREATED,
        channel: NotificationChannel.WHATSAPP,
        status: 'SENT',
        recipient: '+919876543210',
        payload: null,
        sentAt: new Date(),
        failedAt: null,
        failureReason: null,
        retryCount: 0,
        createdAt: new Date(),
      });

      const dedupedWelcome = await service.createNotificationEvent(
        STORE_A,
        NotificationEventType.CUSTOMER_CREATED,
        NotificationChannel.WHATSAPP,
        '+919876543210',
        undefined,
        CUSTOMER_ID,
      );

      expect(dedupedWelcome!.id).toBe('notif-welcome-1');
      expect(prisma.notification.create).toHaveBeenCalledTimes(1);
    });

    it('blocks CUSTOMER_CREATED marketing dispatch when transactional whatsappOptIn is true but marketing consent is false/revoked', async () => {
      const dispatchSpy = jest.spyOn((service as any).whatsappProvider, 'dispatch');
      prisma.notification.findUnique.mockResolvedValueOnce({
        id: 'notif-mkt-blocked',
        storeId: STORE_A,
        orderId: null,
        customerId: CUSTOMER_ID,
        eventType: NotificationEventType.CUSTOMER_CREATED,
        channel: NotificationChannel.WHATSAPP,
        status: 'CREATED',
        recipient: '+919876543210',
        payload: { customerName: 'Asha' },
        retryCount: 0,
        createdAt: new Date(),
      });
      prisma.notification.updateMany.mockResolvedValueOnce({ count: 1 });
      prisma.customer.findUnique.mockResolvedValueOnce({
        id: CUSTOMER_ID,
        storeId: STORE_A,
        whatsappOptIn: true,
        whatsappOptOutAt: null,
        whatsappMarketingOptIn: false,
        whatsappMarketingOptOutAt: new Date(),
      });
      prisma.notification.update.mockResolvedValueOnce({});

      const ok = await service.processNotification('notif-mkt-blocked');

      expect(ok).toBe(false);
      expect(dispatchSpy).not.toHaveBeenCalled();
      expect(prisma.notification.update).toHaveBeenCalledWith({
        where: { id: 'notif-mkt-blocked' },
        data: expect.objectContaining({
          status: 'FAILED',
          failureReason:
            'WhatsApp marketing dispatch blocked: customer has not granted active marketing consent',
          retryCount: 99,
        }),
      });
    });

    it('never routes SMS channel notifications to WhatsAppNotificationProvider even when WHATSAPP_PROVIDER=meta', async () => {
      const prevProvider = process.env.WHATSAPP_PROVIDER;
      process.env.WHATSAPP_PROVIDER = 'meta';
      try {
        const metaService = new NotificationService(prisma as any);
        const waDispatchSpy = jest.spyOn((metaService as any).whatsappProvider, 'dispatch');
        prisma.notification.findUnique.mockResolvedValueOnce({
          id: 'notif-sms-isolated',
          storeId: STORE_A,
          orderId: ORDER_ID,
          customerId: CUSTOMER_ID,
          eventType: NotificationEventType.ORDER_READY,
          channel: NotificationChannel.SMS,
          status: 'CREATED',
          recipient: '+919876543210',
          payload: { orderNumber: 'ORD-SMS-1' },
          retryCount: 0,
          createdAt: new Date(),
        });
        prisma.notification.updateMany.mockResolvedValueOnce({ count: 1 });
        prisma.notification.update.mockResolvedValueOnce({});

        const ok = await metaService.processNotification('notif-sms-isolated');

        expect(ok).toBe(false);
        expect(waDispatchSpy).not.toHaveBeenCalled();
        expect(prisma.notification.update).toHaveBeenCalledWith({
          where: { id: 'notif-sms-isolated' },
          data: expect.objectContaining({
            status: 'FAILED',
            failureReason: 'No real provider configured — event recorded only',
            retryCount: 99,
          }),
        });
      } finally {
        if (prevProvider === undefined) delete process.env.WHATSAPP_PROVIDER;
        else process.env.WHATSAPP_PROVIDER = prevProvider;
      }
    });

    it('routes WHATSAPP channel notifications strictly to WhatsAppNotificationProvider', () => {
      const prevProvider = process.env.WHATSAPP_PROVIDER;
      process.env.WHATSAPP_PROVIDER = 'meta';
      try {
        const metaService = new NotificationService(prisma as any);
        expect((metaService as any).getProvider(NotificationChannel.WHATSAPP)).toBe(
          (metaService as any).whatsappProvider,
        );
        expect((metaService as any).getProvider(NotificationChannel.SMS)).toBe(
          (metaService as any).logProvider,
        );
        expect((metaService as any).whatsappProvider).not.toBe((metaService as any).logProvider);
      } finally {
        if (prevProvider === undefined) delete process.env.WHATSAPP_PROVIDER;
        else process.env.WHATSAPP_PROVIDER = prevProvider;
      }
    });

    it('invokes CustomerService.recordWhatsAppOptOutByPhone when webhook receives STOP keyword', async () => {
      const mockCustomerSvc = {
        recordWhatsAppOptOutByPhone: jest.fn().mockResolvedValue({
          updated: true,
          customerId: CUSTOMER_ID,
          storeId: STORE_A,
          reason: 'OPTED_OUT',
        }),
      };
      const webhookService = new NotificationService(
        prisma as any,
        undefined,
        mockCustomerSvc as any,
      );

      prisma.notification.findFirst.mockResolvedValueOnce({
        id: 'notif-thread-1',
        storeId: STORE_A,
        customerId: CUSTOMER_ID,
        channel: NotificationChannel.WHATSAPP,
        recipient: '+919876543210',
        payload: {},
      });
      prisma.notification.update.mockResolvedValueOnce({});

      const summary = await webhookService.handleWhatsAppWebhook({
        object: 'whatsapp_business_account',
        entry: [
          {
            changes: [
              {
                value: {
                  messages: [
                    {
                      id: 'wamid.INBOUND_STOP_1',
                      from: '919876543210',
                      type: 'text',
                      timestamp: '1735200600',
                      text: { body: 'STOP' },
                    },
                  ],
                },
              },
            ],
          },
        ],
      });

      expect(mockCustomerSvc.recordWhatsAppOptOutByPhone).toHaveBeenCalledWith(
        '919876543210',
        STORE_A,
        CUSTOMER_ID,
      );
      expect(summary.messagesProcessed).toBe(1);
    });
  });

  describe('Phase 3A Step 1: ORDER_PARTIALLY_DELIVERED Handover Deduplication & Consent', () => {
    const partialPayload = (handoverKey = 'delivery:del-101') => ({
      handoverKey,
      deliveryId: 'del-101',
      orderNumber: 'ORD-301',
      customerName: 'Sneha Joshi',
      handedOverItems: [
        { orderItemId: 'item-1', garmentName: 'Shirt', serviceType: 'Dry Clean', quantity: 2 },
        { orderItemId: 'item-2', garmentName: 'Trouser', quantity: 1 },
      ],
      remainingItems: [
        { orderItemId: 'item-1', garmentName: 'Shirt', serviceType: 'Dry Clean', quantity: 1 },
        { orderItemId: 'item-2', garmentName: 'Trouser', quantity: 1 },
        { orderItemId: 'item-3', garmentName: 'Jacket', serviceType: 'Dry Clean', quantity: 1 },
      ],
      totalHandedOverCount: 3,
      totalRemainingCount: 3,
    });

    it('1. creates first ORDER_PARTIALLY_DELIVERED notification with valid handoverKey', async () => {
      const payload = partialPayload('delivery:del-101');
      prisma.order.findUnique.mockResolvedValueOnce({ storeId: STORE_A });
      prisma.notification.findFirst.mockResolvedValueOnce(null);
      prisma.notification.create.mockResolvedValueOnce({
        id: 'notif-partial-1',
        storeId: STORE_A,
        orderId: ORDER_ID,
        customerId: CUSTOMER_ID,
        eventType: NotificationEventType.ORDER_PARTIALLY_DELIVERED,
        channel: NotificationChannel.WHATSAPP,
        status: 'CREATED',
        recipient: '+919876543210',
        payload,
        sentAt: null,
        failedAt: null,
        failureReason: null,
        retryCount: 0,
        createdAt: new Date(),
      });

      const dto = await service.createNotificationEvent(
        STORE_A,
        NotificationEventType.ORDER_PARTIALLY_DELIVERED,
        NotificationChannel.WHATSAPP,
        '9876543210',
        ORDER_ID,
        CUSTOMER_ID,
        payload,
      );

      expect(dto).toBeDefined();
      expect(dto!.id).toBe('notif-partial-1');
      expect(prisma.notification.findFirst).toHaveBeenCalledWith({
        where: {
          storeId: STORE_A,
          orderId: ORDER_ID,
          eventType: NotificationEventType.ORDER_PARTIALLY_DELIVERED,
          channel: NotificationChannel.WHATSAPP,
          recipient: '+919876543210',
          payload: { path: ['handoverKey'], equals: 'delivery:del-101' },
          status: { in: ['CREATED', 'QUEUED', 'SENT', 'FAILED'] },
        },
      });
    });

    it('2. deduplicates duplicate handoverKey when existing record is SENT', async () => {
      prisma.order.findUnique.mockResolvedValueOnce({ storeId: STORE_A });
      prisma.notification.findFirst.mockResolvedValueOnce({
        id: 'notif-partial-sent',
        storeId: STORE_A,
        orderId: ORDER_ID,
        customerId: CUSTOMER_ID,
        eventType: NotificationEventType.ORDER_PARTIALLY_DELIVERED,
        channel: NotificationChannel.WHATSAPP,
        status: 'SENT',
        recipient: '+919876543210',
        payload: partialPayload('delivery:del-101'),
        sentAt: new Date(),
        failedAt: null,
        failureReason: null,
        retryCount: 0,
        createdAt: new Date(),
      });

      const dto = await service.createNotificationEvent(
        STORE_A,
        NotificationEventType.ORDER_PARTIALLY_DELIVERED,
        NotificationChannel.WHATSAPP,
        '+919876543210',
        ORDER_ID,
        CUSTOMER_ID,
        partialPayload('delivery:del-101'),
      );

      expect(dto!.id).toBe('notif-partial-sent');
      expect(prisma.notification.create).not.toHaveBeenCalled();
    });

    it('3. prevents duplicate when existing notification with same handoverKey is FAILED', async () => {
      prisma.order.findUnique.mockResolvedValueOnce({ storeId: STORE_A });
      prisma.notification.findFirst.mockResolvedValueOnce({
        id: 'notif-partial-failed',
        storeId: STORE_A,
        orderId: ORDER_ID,
        customerId: CUSTOMER_ID,
        eventType: NotificationEventType.ORDER_PARTIALLY_DELIVERED,
        channel: NotificationChannel.WHATSAPP,
        status: 'FAILED',
        recipient: '+919876543210',
        payload: partialPayload('pickup:pg-hash-1'),
        sentAt: null,
        failedAt: new Date(),
        failureReason: 'WhatsApp dispatch blocked: customer has not opted in',
        retryCount: 99,
        createdAt: new Date(),
      });

      const dto = await service.createNotificationEvent(
        STORE_A,
        NotificationEventType.ORDER_PARTIALLY_DELIVERED,
        NotificationChannel.WHATSAPP,
        '+919876543210',
        ORDER_ID,
        CUSTOMER_ID,
        partialPayload('pickup:pg-hash-1'),
      );

      expect(dto!.id).toBe('notif-partial-failed');
      expect(prisma.notification.create).not.toHaveBeenCalled();
    });

    it('4. allows two distinct handoverKeys for the same order without suppressing the second', async () => {
      prisma.order.findUnique.mockResolvedValue({ storeId: STORE_A });
      prisma.notification.findFirst.mockResolvedValue(null);
      prisma.notification.create
        .mockResolvedValueOnce({
          id: 'notif-handover-a',
          storeId: STORE_A,
          orderId: ORDER_ID,
          customerId: CUSTOMER_ID,
          eventType: NotificationEventType.ORDER_PARTIALLY_DELIVERED,
          channel: NotificationChannel.WHATSAPP,
          status: 'CREATED',
          recipient: '+919876543210',
          payload: partialPayload('delivery:del-1'),
          sentAt: null,
          failedAt: null,
          failureReason: null,
          retryCount: 0,
          createdAt: new Date(),
        })
        .mockResolvedValueOnce({
          id: 'notif-handover-b',
          storeId: STORE_A,
          orderId: ORDER_ID,
          customerId: CUSTOMER_ID,
          eventType: NotificationEventType.ORDER_PARTIALLY_DELIVERED,
          channel: NotificationChannel.WHATSAPP,
          status: 'CREATED',
          recipient: '+919876543210',
          payload: partialPayload('delivery:del-2'),
          sentAt: null,
          failedAt: null,
          failureReason: null,
          retryCount: 0,
          createdAt: new Date(),
        });

      const first = await service.createNotificationEvent(
        STORE_A,
        NotificationEventType.ORDER_PARTIALLY_DELIVERED,
        NotificationChannel.WHATSAPP,
        '+919876543210',
        ORDER_ID,
        CUSTOMER_ID,
        partialPayload('delivery:del-1'),
      );
      const second = await service.createNotificationEvent(
        STORE_A,
        NotificationEventType.ORDER_PARTIALLY_DELIVERED,
        NotificationChannel.WHATSAPP,
        '+919876543210',
        ORDER_ID,
        CUSTOMER_ID,
        partialPayload('delivery:del-2'),
      );

      expect(first!.id).toBe('notif-handover-a');
      expect(second!.id).toBe('notif-handover-b');
      expect(prisma.notification.create).toHaveBeenCalledTimes(2);
    });

    it('5. deduplicates concurrent duplicate calls sharing the same handoverKey via in-memory lock', async () => {
      prisma.order.findUnique.mockImplementation(
        () =>
          new Promise((resolve) => {
            setTimeout(() => resolve({ storeId: STORE_A }), 20);
          }),
      );
      prisma.notification.findFirst.mockResolvedValueOnce(null);
      prisma.notification.create.mockResolvedValueOnce({
        id: 'notif-partial-concurrent',
        storeId: STORE_A,
        orderId: ORDER_ID,
        customerId: CUSTOMER_ID,
        eventType: NotificationEventType.ORDER_PARTIALLY_DELIVERED,
        channel: NotificationChannel.WHATSAPP,
        status: 'CREATED',
        recipient: '+919876543210',
        payload: partialPayload('pickup:concurrent-1'),
        sentAt: null,
        failedAt: null,
        failureReason: null,
        retryCount: 0,
        createdAt: new Date(),
      });

      const [resA, resB] = await Promise.all([
        service.createNotificationEvent(
          STORE_A,
          NotificationEventType.ORDER_PARTIALLY_DELIVERED,
          NotificationChannel.WHATSAPP,
          '+919876543210',
          ORDER_ID,
          CUSTOMER_ID,
          partialPayload('pickup:concurrent-1'),
        ),
        service.createNotificationEvent(
          STORE_A,
          NotificationEventType.ORDER_PARTIALLY_DELIVERED,
          NotificationChannel.WHATSAPP,
          '9876543210',
          ORDER_ID,
          CUSTOMER_ID,
          partialPayload('pickup:concurrent-1'),
        ),
      ]);

      expect(resA!.id).toBe('notif-partial-concurrent');
      expect(resB!.id).toBe('notif-partial-concurrent');
      expect(prisma.notification.create).toHaveBeenCalledTimes(1);
    });

    it('6. rejects ORDER_PARTIALLY_DELIVERED when handoverKey is missing or blank', async () => {
      const missingRes = await service.createNotificationEvent(
        STORE_A,
        NotificationEventType.ORDER_PARTIALLY_DELIVERED,
        NotificationChannel.WHATSAPP,
        '+919876543210',
        ORDER_ID,
        CUSTOMER_ID,
        { orderNumber: 'ORD-301' },
      );
      const blankRes = await service.createNotificationEvent(
        STORE_A,
        NotificationEventType.ORDER_PARTIALLY_DELIVERED,
        NotificationChannel.WHATSAPP,
        '+919876543210',
        ORDER_ID,
        CUSTOMER_ID,
        { handoverKey: '   ', orderNumber: 'ORD-301' },
      );

      expect(missingRes).toBeNull();
      expect(blankRes).toBeNull();
      expect(prisma.notification.create).not.toHaveBeenCalled();
    });

    it('10. enforces cross-store isolation for ORDER_PARTIALLY_DELIVERED', async () => {
      prisma.order.findUnique.mockResolvedValueOnce({ storeId: STORE_B });

      const result = await service.createNotificationEvent(
        STORE_A,
        NotificationEventType.ORDER_PARTIALLY_DELIVERED,
        NotificationChannel.WHATSAPP,
        '+919876543210',
        ORDER_ID,
        CUSTOMER_ID,
        partialPayload('delivery:cross-store'),
      );

      expect(result).toBeNull();
      expect(prisma.notification.create).not.toHaveBeenCalled();
    });

    it('11. enforces existing customer consent safeguard before dispatching ORDER_PARTIALLY_DELIVERED', async () => {
      const dispatchSpy = jest.spyOn((service as any).whatsappProvider, 'dispatch');
      prisma.notification.findUnique.mockResolvedValueOnce({
        id: 'notif-partial-unconsented',
        storeId: STORE_A,
        orderId: ORDER_ID,
        customerId: CUSTOMER_ID,
        eventType: NotificationEventType.ORDER_PARTIALLY_DELIVERED,
        channel: NotificationChannel.WHATSAPP,
        status: 'CREATED',
        recipient: '+919876543210',
        payload: partialPayload('delivery:unconsented'),
        retryCount: 0,
        createdAt: new Date(),
      });
      prisma.notification.updateMany.mockResolvedValueOnce({ count: 1 });
      prisma.customer.findUnique.mockResolvedValueOnce({
        id: CUSTOMER_ID,
        storeId: STORE_A,
        whatsappOptIn: false,
      });
      prisma.notification.update.mockResolvedValueOnce({});

      const ok = await service.processNotification('notif-partial-unconsented');

      expect(ok).toBe(false);
      expect(dispatchSpy).not.toHaveBeenCalled();
      expect(prisma.notification.update).toHaveBeenCalledWith({
        where: { id: 'notif-partial-unconsented' },
        data: expect.objectContaining({
          status: 'FAILED',
          failureReason: 'WhatsApp dispatch blocked: customer has not opted in',
          retryCount: 99,
        }),
      });
    });

    it('12. preserves existing ORDER_CANCELLED cancellationId deduplication behavior unchanged', async () => {
      prisma.order.findUnique.mockResolvedValueOnce({ storeId: STORE_A });
      prisma.notification.findFirst.mockResolvedValueOnce(null);
      prisma.notification.create.mockResolvedValueOnce({
        id: 'notif-cancel-preserve',
        storeId: STORE_A,
        orderId: ORDER_ID,
        customerId: CUSTOMER_ID,
        eventType: NotificationEventType.ORDER_CANCELLED,
        channel: NotificationChannel.WHATSAPP,
        status: 'CREATED',
        recipient: '+919876543210',
        payload: { cancellationId: 'canc-777' },
        sentAt: null,
        failedAt: null,
        failureReason: null,
        retryCount: 0,
        createdAt: new Date(),
      });

      const dto = await service.createNotificationEvent(
        STORE_A,
        NotificationEventType.ORDER_CANCELLED,
        NotificationChannel.WHATSAPP,
        '+919876543210',
        ORDER_ID,
        CUSTOMER_ID,
        { cancellationId: 'canc-777' },
      );

      expect(dto!.id).toBe('notif-cancel-preserve');
      expect(prisma.notification.findFirst).toHaveBeenCalledWith({
        where: {
          storeId: STORE_A,
          orderId: ORDER_ID,
          eventType: NotificationEventType.ORDER_CANCELLED,
          channel: NotificationChannel.WHATSAPP,
          recipient: '+919876543210',
          payload: { path: ['cancellationId'], equals: 'canc-777' },
          status: { in: ['CREATED', 'QUEUED', 'SENT'] },
        },
      });
    });

    it('locks retryCount >= 99 on non-retryable provider failures (e.g., pending Meta approval)', async () => {
      const notif = {
        id: 'notif-nonretry-1',
        storeId: STORE_A,
        orderId: ORDER_ID,
        customerId: CUSTOMER_ID,
        eventType: NotificationEventType.ORDER_READY,
        channel: NotificationChannel.WHATSAPP,
        status: 'CREATED',
        recipient: '+919876543210',
        payload: { customerName: 'Asha', orderNumber: 'ORD-55' },
        retryCount: 0,
        createdAt: new Date(),
      };
      prisma.notification.findUnique.mockResolvedValue(notif);
      prisma.customer.findUnique.mockResolvedValue({
        id: CUSTOMER_ID,
        storeId: STORE_A,
        whatsappOptIn: true,
      });
      prisma.order.findUnique.mockResolvedValue({
        id: ORDER_ID,
        storeId: STORE_A,
        orderNumber: 'ORD-55',
        orderDate: new Date(),
        effectiveDueDate: new Date(),
        totalAmount: 500,
        amountPaid: 0,
        amountDue: 500,
        paymentStatus: 'PENDING',
        customer: { name: 'Asha' },
        items: [],
      });
      jest.spyOn((service as any).whatsappProvider, 'dispatch').mockResolvedValue({
        success: false,
        providerName: 'WhatsAppNotificationProvider',
        failureReason:
          "WhatsApp template 'growfast_order_ready' is pending approval and disabled for live sending",
        nonRetryable: true,
      });

      const ok = await service.processNotification('notif-nonretry-1');

      expect(ok).toBe(false);
      expect(prisma.notification.update).toHaveBeenCalledWith({
        where: { id: 'notif-nonretry-1' },
        data: expect.objectContaining({
          status: 'FAILED',
          retryCount: 99,
        }),
      });
    });
  });
});
