import { Test, TestingModule } from '@nestjs/testing';
import { DeliveryService } from './delivery.service';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationService } from '../notification/notification.service';
import { PaymentService } from '../payment/payment.service';
import { PhotoStorageService } from '../photo/photo-storage.service';
import {
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  ConflictException,
} from '@nestjs/common';
import {
  DeliveryStatus,
  ItemStatus,
  OrderStatus,
  Role,
  NotificationChannel,
  NotificationEventType,
} from '@growfast/shared-types';

// Mock deriveOrderStatus
jest.mock('@growfast/shared-types', () => {
  const actual = jest.requireActual('@growfast/shared-types');
  return {
    ...actual,
    deriveOrderStatus: jest.fn().mockReturnValue('DELIVERED'),
  };
});

import { deriveOrderStatus } from '@growfast/shared-types';

describe('DeliveryService', () => {
  let service: DeliveryService;
  let prisma: any;
  let mockPhotoStorage: any;

  const STORE_ID = 'store-1';
  const OTHER_STORE_ID = 'store-2';
  const EMPLOYEE_ID = 'emp-1';
  const DRIVER_ID = 'driver-1';
  const OTHER_DRIVER_ID = 'driver-2';
  const ORDER_ID = 'order-1';
  const DELIVERY_ID = 'delivery-1';

  const mockOrder = {
    id: ORDER_ID,
    storeId: STORE_ID,
    status: 'READY',
    orderNumber: 'ORD-001',
    customer: { id: 'cust-1', name: 'Test Customer' },
    items: [
      { id: 'item-1', itemStatus: 'READY', quantity: 3, deliveredQuantity: 0 },
      { id: 'item-2', itemStatus: 'READY', quantity: 2, deliveredQuantity: 0 },
    ],
  };

  const mockDriver = {
    id: DRIVER_ID,
    name: 'Test Driver',
    storeId: STORE_ID,
    role: Role.DELIVERY,
    isActive: true,
  };

  const mockDelivery = {
    id: DELIVERY_ID,
    orderId: ORDER_ID,
    address: '123 Test St',
    riderId: DRIVER_ID,
    status: DeliveryStatus.ASSIGNED,
    scheduledAt: new Date(),
    completedAt: null,
    proofPhotoUrl: null,
    notes: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    order: mockOrder,
    rider: mockDriver,
  };

  const mockTx = {
    order: {
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    deliveryRecord: {
      create: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      count: jest.fn(),
    },
    employee: {
      findUnique: jest.fn(),
    },
    orderItem: {
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    physicalGarment: {
      updateMany: jest.fn(),
    },
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockTx.order.updateMany.mockResolvedValue({ count: 1 });
    mockTx.deliveryRecord.updateMany.mockResolvedValue({ count: 1 });
    mockTx.orderItem.updateMany.mockResolvedValue({ count: 1 });
    mockTx.physicalGarment.updateMany.mockResolvedValue({ count: 1 });

    prisma = {
      $transaction: jest.fn((fn: any) => fn(mockTx)),
      deliveryRecord: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
      },
      order: {
        findUnique: jest.fn().mockResolvedValue(mockOrder),
      },
    };

    const mockPaymentService = {
      calculateOrderFinancialState: jest.fn((order: any) => ({
        amountDue: order.amountDue ?? 0,
        effectivePaid: order.amountPaid ?? 0,
        refundAmount: 0,
        storeCreditAmount: 0,
        totalAdjustments: 0,
        paymentStatus: 'PAID',
      })),
    };

    mockPhotoStorage = {
      getAccessUrl: jest.fn().mockImplementation(async (url: string) => {
        if (url.startsWith('http://') || url.startsWith('https://')) return url;
        return `https://presigned.example.com/${url}?token=signed`;
      }),
      store: jest.fn(),
      delete: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DeliveryService,
        { provide: PrismaService, useValue: prisma },
        {
          provide: NotificationService,
          useValue: { createNotificationEvent: jest.fn().mockResolvedValue(null) },
        },
        { provide: PaymentService, useValue: mockPaymentService },
        { provide: PhotoStorageService, useValue: mockPhotoStorage },
      ],
    }).compile();

    service = module.get<DeliveryService>(DeliveryService);
  });

  // ─── CREATE DELIVERY ─────────────────────────────────────────────

  describe('createDelivery', () => {
    it('should create a delivery for a valid order in the same store', async () => {
      mockTx.order.findUnique.mockResolvedValue(mockOrder);
      mockTx.deliveryRecord.create.mockResolvedValue({
        ...mockDelivery,
        status: DeliveryStatus.SCHEDULED,
        riderId: null,
        rider: null,
      });

      const result = await service.createDelivery(ORDER_ID, '123 Test St', undefined, STORE_ID);
      expect(result).toBeDefined();
      expect(result.orderId).toBe(ORDER_ID);
    });

    it('should reject if order not found', async () => {
      mockTx.order.findUnique.mockResolvedValue(null);

      await expect(
        service.createDelivery('bad-id', '123 Test St', undefined, STORE_ID),
      ).rejects.toThrow(NotFoundException);
    });

    it('should reject if order belongs to a different store', async () => {
      mockTx.order.findUnique.mockResolvedValue({ ...mockOrder, storeId: OTHER_STORE_ID });

      await expect(
        service.createDelivery(ORDER_ID, '123 Test St', undefined, STORE_ID),
      ).rejects.toThrow(NotFoundException);
    });
  });

  // ─── ASSIGN DRIVER ───────────────────────────────────────────────

  describe('assignDriver', () => {
    it('should assign a driver to a SCHEDULED delivery', async () => {
      mockTx.deliveryRecord.findUnique
        .mockResolvedValueOnce({
          ...mockDelivery,
          status: DeliveryStatus.SCHEDULED,
          riderId: null,
        })
        .mockResolvedValueOnce({
          ...mockDelivery,
          status: DeliveryStatus.ASSIGNED,
        });
      mockTx.employee.findUnique.mockResolvedValue(mockDriver);
      mockTx.deliveryRecord.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.assignDriver(DELIVERY_ID, DRIVER_ID, undefined, STORE_ID);
      expect(result).toBeDefined();
      expect(mockTx.deliveryRecord.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: DELIVERY_ID, status: DeliveryStatus.SCHEDULED },
        }),
      );
    });

    it('should reject assigning driver to non-SCHEDULED delivery', async () => {
      mockTx.deliveryRecord.findUnique.mockResolvedValue({
        ...mockDelivery,
        status: DeliveryStatus.IN_TRANSIT,
        order: mockOrder,
      });

      await expect(
        service.assignDriver(DELIVERY_ID, DRIVER_ID, undefined, STORE_ID),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject driver from different store', async () => {
      mockTx.deliveryRecord.findUnique.mockResolvedValue({
        ...mockDelivery,
        status: DeliveryStatus.SCHEDULED,
        order: mockOrder,
      });
      mockTx.employee.findUnique.mockResolvedValue({
        ...mockDriver,
        storeId: OTHER_STORE_ID,
      });

      await expect(
        service.assignDriver(DELIVERY_ID, DRIVER_ID, undefined, STORE_ID),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject non-DELIVERY role employee', async () => {
      mockTx.deliveryRecord.findUnique.mockResolvedValue({
        ...mockDelivery,
        status: DeliveryStatus.SCHEDULED,
        order: mockOrder,
      });
      mockTx.employee.findUnique.mockResolvedValue({
        ...mockDriver,
        role: Role.COUNTER,
      });

      await expect(
        service.assignDriver(DELIVERY_ID, DRIVER_ID, undefined, STORE_ID),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject cross-store delivery access', async () => {
      mockTx.deliveryRecord.findUnique.mockResolvedValue({
        ...mockDelivery,
        status: DeliveryStatus.SCHEDULED,
        order: { ...mockOrder, storeId: OTHER_STORE_ID },
      });

      await expect(
        service.assignDriver(DELIVERY_ID, DRIVER_ID, undefined, STORE_ID),
      ).rejects.toThrow(NotFoundException);
    });
  });

  // ─── FIND DELIVERY BY ID ─────────────────────────────────────────

  describe('findDeliveryById', () => {
    it('should return delivery for same-store manager', async () => {
      prisma.deliveryRecord.findUnique.mockResolvedValue(mockDelivery);

      const result = await service.findDeliveryById(
        DELIVERY_ID,
        STORE_ID,
        EMPLOYEE_ID,
        Role.MANAGER,
      );
      expect(result).toBeDefined();
      expect(result.id).toBe(DELIVERY_ID);
    });

    it('should allow driver to see own delivery', async () => {
      prisma.deliveryRecord.findUnique.mockResolvedValue(mockDelivery);

      const result = await service.findDeliveryById(
        DELIVERY_ID,
        STORE_ID,
        DRIVER_ID,
        Role.DELIVERY,
      );
      expect(result).toBeDefined();
    });

    it('should reject driver viewing another driver delivery', async () => {
      prisma.deliveryRecord.findUnique.mockResolvedValue(mockDelivery);

      await expect(
        service.findDeliveryById(DELIVERY_ID, STORE_ID, OTHER_DRIVER_ID, Role.DELIVERY),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should reject cross-store access', async () => {
      prisma.deliveryRecord.findUnique.mockResolvedValue(mockDelivery);

      await expect(
        service.findDeliveryById(DELIVERY_ID, OTHER_STORE_ID, EMPLOYEE_ID, Role.MANAGER),
      ).rejects.toThrow(NotFoundException);
    });
  });

  // ─── UPDATE DELIVERY STATUS ──────────────────────────────────────

  describe('updateDeliveryStatus', () => {
    it('should allow valid transition ASSIGNED → IN_TRANSIT', async () => {
      mockTx.deliveryRecord.findUnique
        .mockResolvedValueOnce({
          ...mockDelivery,
          status: DeliveryStatus.ASSIGNED,
        })
        .mockResolvedValueOnce({
          ...mockDelivery,
          status: DeliveryStatus.IN_TRANSIT,
        });
      mockTx.deliveryRecord.updateMany.mockResolvedValue({ count: 1 });
      mockTx.order.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.updateDeliveryStatus(
        DELIVERY_ID,
        DeliveryStatus.IN_TRANSIT,
        undefined,
        STORE_ID,
        DRIVER_ID,
        Role.DELIVERY,
      );
      expect(result).toBeDefined();
    });

    it('should NOT emit ORDER_OUT_FOR_DELIVERY notification when transitioning to IN_TRANSIT (Phase 1 WhatsApp scope)', async () => {
      mockTx.deliveryRecord.findUnique
        .mockResolvedValueOnce({
          ...mockDelivery,
          status: DeliveryStatus.ASSIGNED,
        })
        .mockResolvedValueOnce({
          ...mockDelivery,
          status: DeliveryStatus.IN_TRANSIT,
          riderId: DRIVER_ID,
        });
      mockTx.deliveryRecord.updateMany.mockResolvedValue({ count: 1 });
      mockTx.order.updateMany.mockResolvedValue({ count: 1 });

      prisma.employee = { findUnique: jest.fn().mockResolvedValue(mockDriver as any) };

      const result = await service.updateDeliveryStatus(
        DELIVERY_ID,
        DeliveryStatus.IN_TRANSIT,
        undefined,
        STORE_ID,
        DRIVER_ID,
        Role.DELIVERY,
      );

      expect(result.status).toBe(DeliveryStatus.IN_TRANSIT);
      expect((service as any).notificationService.createNotificationEvent).not.toHaveBeenCalled();
    });

    it('should reject invalid transition SCHEDULED → IN_TRANSIT', async () => {
      mockTx.deliveryRecord.findUnique.mockResolvedValue({
        ...mockDelivery,
        status: DeliveryStatus.SCHEDULED,
        order: mockOrder,
      });

      await expect(
        service.updateDeliveryStatus(
          DELIVERY_ID,
          DeliveryStatus.IN_TRANSIT,
          undefined,
          STORE_ID,
          EMPLOYEE_ID,
          Role.MANAGER,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject transition from COMPLETED', async () => {
      mockTx.deliveryRecord.findUnique.mockResolvedValue({
        ...mockDelivery,
        status: DeliveryStatus.COMPLETED,
        order: mockOrder,
      });

      await expect(
        service.updateDeliveryStatus(
          DELIVERY_ID,
          DeliveryStatus.SCHEDULED,
          undefined,
          STORE_ID,
          EMPLOYEE_ID,
          Role.MANAGER,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject driver updating another driver delivery', async () => {
      mockTx.deliveryRecord.findUnique.mockResolvedValue({
        ...mockDelivery,
        status: DeliveryStatus.ASSIGNED,
        riderId: OTHER_DRIVER_ID,
        order: mockOrder,
      });

      await expect(
        service.updateDeliveryStatus(
          DELIVERY_ID,
          DeliveryStatus.IN_TRANSIT,
          undefined,
          STORE_ID,
          DRIVER_ID,
          Role.DELIVERY,
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should reject COMPLETED via updateStatus (must use completeDelivery)', async () => {
      mockTx.deliveryRecord.findUnique.mockResolvedValue({
        ...mockDelivery,
        status: DeliveryStatus.IN_TRANSIT,
        order: mockOrder,
      });

      await expect(
        service.updateDeliveryStatus(
          DELIVERY_ID,
          DeliveryStatus.COMPLETED,
          undefined,
          STORE_ID,
          DRIVER_ID,
          Role.DELIVERY,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('should call deriveOrderStatus when transitioning to IN_TRANSIT', async () => {
      mockTx.deliveryRecord.findUnique
        .mockResolvedValueOnce({
          ...mockDelivery,
          status: DeliveryStatus.ASSIGNED,
        })
        .mockResolvedValueOnce({
          ...mockDelivery,
          status: DeliveryStatus.IN_TRANSIT,
        });
      mockTx.deliveryRecord.updateMany.mockResolvedValue({ count: 1 });
      mockTx.order.updateMany.mockResolvedValue({ count: 1 });

      await service.updateDeliveryStatus(
        DELIVERY_ID,
        DeliveryStatus.IN_TRANSIT,
        undefined,
        STORE_ID,
        DRIVER_ID,
        Role.DELIVERY,
      );

      expect(deriveOrderStatus).toHaveBeenCalledWith(
        expect.objectContaining({
          hasActiveTransitDelivery: true,
        }),
      );
    });
  });

  // ─── COMPLETE DELIVERY ───────────────────────────────────────────

  describe('completeDelivery', () => {
    it('should complete an IN_TRANSIT delivery and update order items (Full Delivery Fallback)', async () => {
      mockTx.deliveryRecord.findUnique
        .mockResolvedValueOnce({
          ...mockDelivery,
          status: DeliveryStatus.IN_TRANSIT,
        })
        .mockResolvedValueOnce({
          ...mockDelivery,
          status: DeliveryStatus.COMPLETED,
        });
      mockTx.deliveryRecord.updateMany.mockResolvedValue({ count: 1 });
      mockTx.orderItem.updateMany.mockResolvedValue({ count: 1 });
      mockTx.order.findUnique.mockResolvedValue({
        ...mockOrder,
        items: mockOrder.items.map((i) => ({
          ...i,
          itemStatus: ItemStatus.DELIVERED,
          deliveredQuantity: i.quantity,
        })),
      });
      mockTx.deliveryRecord.count.mockResolvedValue(0);
      mockTx.order.update.mockResolvedValue({});

      const result = await service.completeDelivery(
        DELIVERY_ID,
        'proof-url',
        'Delivered OK',
        undefined,
        STORE_ID,
        DRIVER_ID,
        Role.DELIVERY,
      );

      expect(result).toBeDefined();
      expect(mockTx.orderItem.updateMany).toHaveBeenCalledTimes(2);
      expect(deriveOrderStatus).toHaveBeenCalled();
    });

    it('should emit ORDER_DELIVERED notification after successful delivery completion', async () => {
      mockTx.deliveryRecord.findUnique
        .mockResolvedValueOnce({
          ...mockDelivery,
          status: DeliveryStatus.IN_TRANSIT,
        })
        .mockResolvedValueOnce({
          ...mockDelivery,
          status: DeliveryStatus.COMPLETED,
        });
      mockTx.deliveryRecord.updateMany.mockResolvedValue({ count: 1 });
      mockTx.orderItem.updateMany.mockResolvedValue({ count: 1 });
      mockTx.order.findUnique.mockResolvedValue({
        ...mockOrder,
        items: mockOrder.items.map((i) => ({
          ...i,
          itemStatus: ItemStatus.DELIVERED,
          deliveredQuantity: i.quantity,
        })),
        customer: { id: 'cust1', phone: '1234567890' },
      });
      mockTx.deliveryRecord.count.mockResolvedValue(0);
      mockTx.order.update.mockResolvedValue({});

      prisma.order.findUnique.mockResolvedValue({
        ...mockOrder,
        customer: { id: 'cust1', phone: '1234567890' },
      } as any);

      await service.completeDelivery(
        DELIVERY_ID,
        'proof-url',
        'Delivered OK',
        undefined,
        STORE_ID,
        DRIVER_ID,
        Role.DELIVERY,
      );

      expect((service as any).notificationService.createNotificationEvent).toHaveBeenCalledWith(
        STORE_ID,
        'ORDER_DELIVERED',
        'WHATSAPP',
        '1234567890',
        ORDER_ID,
        'cust1',
        expect.objectContaining({
          orderNumber: mockOrder.orderNumber,
        }),
      );
    });

    it('should reject completeDelivery when order status is DELIVERED and amountDue > 0', async () => {
      mockTx.deliveryRecord.findUnique.mockResolvedValueOnce({
        ...mockDelivery,
        status: DeliveryStatus.IN_TRANSIT,
      });
      mockTx.deliveryRecord.updateMany.mockResolvedValue({ count: 1 });
      mockTx.orderItem.updateMany.mockResolvedValue({ count: 1 });
      mockTx.order.findUnique.mockResolvedValue({
        ...mockOrder,
        amountDue: 250,
        items: mockOrder.items.map((i) => ({
          ...i,
          itemStatus: ItemStatus.DELIVERED,
          deliveredQuantity: i.quantity,
        })),
        customer: { id: 'cust1', phone: '1234567890' },
      });

      await expect(
        service.completeDelivery(
          DELIVERY_ID,
          'proof-url',
          'Delivered OK',
          undefined,
          STORE_ID,
          DRIVER_ID,
          Role.DELIVERY,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('should not rollback if ORDER_DELIVERED notification fails', async () => {
      mockTx.deliveryRecord.findUnique
        .mockResolvedValueOnce({
          ...mockDelivery,
          status: DeliveryStatus.IN_TRANSIT,
        })
        .mockResolvedValueOnce({
          ...mockDelivery,
          status: DeliveryStatus.COMPLETED,
        });
      mockTx.deliveryRecord.updateMany.mockResolvedValue({ count: 1 });
      mockTx.orderItem.updateMany.mockResolvedValue({ count: 1 });
      mockTx.order.findUnique.mockResolvedValue({
        ...mockOrder,
        items: mockOrder.items.map((i) => ({
          ...i,
          itemStatus: ItemStatus.DELIVERED,
          deliveredQuantity: i.quantity,
        })),
        customer: { id: 'cust1', phone: '1234567890' },
      });
      mockTx.deliveryRecord.count.mockResolvedValue(0);
      mockTx.order.update.mockResolvedValue({});

      prisma.order.findUnique.mockResolvedValue({
        ...mockOrder,
        customer: { id: 'cust1', phone: '1234567890' },
      } as any);

      (service as any).notificationService.createNotificationEvent.mockRejectedValueOnce(
        new Error('Provider fail'),
      );

      const result = await service.completeDelivery(
        DELIVERY_ID,
        'proof-url',
        'Delivered OK',
        undefined,
        STORE_ID,
        DRIVER_ID,
        Role.DELIVERY,
      );

      expect(result).toBeDefined();
    });

    it('should process partial delivery quantities correctly', async () => {
      mockTx.deliveryRecord.findUnique
        .mockResolvedValueOnce({
          ...mockDelivery,
          status: DeliveryStatus.IN_TRANSIT,
        })
        .mockResolvedValueOnce({
          ...mockDelivery,
          status: DeliveryStatus.COMPLETED,
        });

      mockTx.deliveryRecord.updateMany.mockResolvedValue({ count: 1 });
      mockTx.orderItem.updateMany.mockResolvedValue({ count: 1 });
      mockTx.order.findUnique.mockResolvedValue(mockOrder);
      mockTx.deliveryRecord.count.mockResolvedValue(0);
      mockTx.order.update.mockResolvedValue({});

      await service.completeDelivery(
        DELIVERY_ID,
        undefined,
        undefined,
        [{ itemId: 'item-1', quantity: 2 }],
        STORE_ID,
        DRIVER_ID,
        Role.DELIVERY,
      );

      expect(mockTx.orderItem.updateMany).toHaveBeenCalledTimes(1);
      expect(mockTx.orderItem.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'item-1',
          itemStatus: { not: ItemStatus.CANCELLED },
          quantity: 3,
          cancelledQuantity: 0,
          deliveredQuantity: 0,
        },
        data: {
          deliveredQuantity: 2,
          itemStatus: 'READY', // unchanged because 2 < 3
        },
      });
      // Partial delivery must NEVER emit complete-order-received (ORDER_DELIVERED)
      expect((service as any).notificationService.createNotificationEvent).not.toHaveBeenCalled();
    });

    it('should reject over-delivery', async () => {
      mockTx.deliveryRecord.findUnique.mockResolvedValue({
        ...mockDelivery,
        status: DeliveryStatus.IN_TRANSIT,
      });

      await expect(
        service.completeDelivery(
          DELIVERY_ID,
          undefined,
          undefined,
          [{ itemId: 'item-1', quantity: 5 }], // quantity is 3
          STORE_ID,
          DRIVER_ID,
          Role.DELIVERY,
        ),
      ).rejects.toThrow(BadRequestException);

      expect((service as any).notificationService.createNotificationEvent).not.toHaveBeenCalled();
    });

    it('should reject completing a non-IN_TRANSIT delivery', async () => {
      mockTx.deliveryRecord.findUnique.mockResolvedValue({
        ...mockDelivery,
        status: DeliveryStatus.ASSIGNED,
      });

      await expect(
        service.completeDelivery(
          DELIVERY_ID,
          undefined,
          undefined,
          undefined,
          STORE_ID,
          DRIVER_ID,
          Role.DELIVERY,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('should skip cancelled items when completing delivery', async () => {
      const orderWithCancelled = {
        ...mockOrder,
        items: [
          { id: 'item-1', itemStatus: 'READY', quantity: 3, deliveredQuantity: 0 },
          { id: 'item-2', itemStatus: 'CANCELLED', quantity: 2, deliveredQuantity: 0 },
        ],
      };

      mockTx.deliveryRecord.findUnique
        .mockResolvedValueOnce({
          ...mockDelivery,
          status: DeliveryStatus.IN_TRANSIT,
          order: orderWithCancelled,
        })
        .mockResolvedValueOnce({
          ...mockDelivery,
          status: DeliveryStatus.COMPLETED,
          order: orderWithCancelled,
        });
      mockTx.deliveryRecord.updateMany.mockResolvedValue({ count: 1 });
      mockTx.orderItem.updateMany.mockResolvedValue({ count: 1 });
      mockTx.order.findUnique.mockResolvedValue({
        ...orderWithCancelled,
        items: [
          { id: 'item-1', itemStatus: ItemStatus.DELIVERED, quantity: 3, deliveredQuantity: 3 },
          { id: 'item-2', itemStatus: ItemStatus.CANCELLED, quantity: 2, deliveredQuantity: 0 },
        ],
      });
      mockTx.deliveryRecord.count.mockResolvedValue(0);
      mockTx.order.update.mockResolvedValue({});

      await service.completeDelivery(
        DELIVERY_ID,
        undefined,
        undefined,
        undefined,
        STORE_ID,
        DRIVER_ID,
        Role.DELIVERY,
      );

      // Only 1 item updated (non-cancelled)
      expect(mockTx.orderItem.updateMany).toHaveBeenCalledTimes(1);
    });

    it('should reject driver completing another driver delivery', async () => {
      mockTx.deliveryRecord.findUnique.mockResolvedValue({
        ...mockDelivery,
        status: DeliveryStatus.IN_TRANSIT,
        riderId: OTHER_DRIVER_ID,
      });

      await expect(
        service.completeDelivery(
          DELIVERY_ID,
          undefined,
          undefined,
          undefined,
          STORE_ID,
          DRIVER_ID,
          Role.DELIVERY,
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should reject cross-store completion', async () => {
      mockTx.deliveryRecord.findUnique.mockResolvedValue({
        ...mockDelivery,
        status: DeliveryStatus.IN_TRANSIT,
        order: { ...mockOrder, storeId: OTHER_STORE_ID },
      });

      await expect(
        service.completeDelivery(
          DELIVERY_ID,
          undefined,
          undefined,
          undefined,
          STORE_ID,
          DRIVER_ID,
          Role.DELIVERY,
        ),
      ).rejects.toThrow(NotFoundException);
    });
  });

  // ─── FIND DELIVERIES ─────────────────────────────────────────────

  describe('findDeliveries', () => {
    it('should filter by store for manager', async () => {
      prisma.deliveryRecord.findMany.mockResolvedValue([mockDelivery]);

      const result = await service.findDeliveries(STORE_ID, EMPLOYEE_ID, Role.MANAGER);
      expect(result).toHaveLength(1);
    });

    it('should filter by riderId for DELIVERY role', async () => {
      prisma.deliveryRecord.findMany.mockResolvedValue([mockDelivery]);

      await service.findDeliveries(STORE_ID, DRIVER_ID, Role.DELIVERY);

      expect(prisma.deliveryRecord.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            riderId: DRIVER_ID,
          }),
        }),
      );
    });
  });

  // ─── PROOF PHOTO URL RESOLUTION ───────────────────────────────────

  describe('proofPhotoUrl resolution via PhotoStorageService', () => {
    it('should keep proofPhotoUrl null when delivery has no proof photo', async () => {
      prisma.deliveryRecord.findUnique.mockResolvedValue({
        ...mockDelivery,
        proofPhotoUrl: null,
      });

      const result = await service.findDeliveryById(
        DELIVERY_ID,
        STORE_ID,
        EMPLOYEE_ID,
        Role.MANAGER,
      );

      expect(result.proofPhotoUrl).toBeNull();
      expect(mockPhotoStorage.getAccessUrl).not.toHaveBeenCalled();
    });

    it('should resolve R2 object key to presigned URL via getAccessUrl()', async () => {
      const r2Key = 'stores/store-1/orders/order-1/delivery/delivery_proof_abc123.jpg';
      prisma.deliveryRecord.findUnique.mockResolvedValue({
        ...mockDelivery,
        proofPhotoUrl: r2Key,
      });

      const result = await service.findDeliveryById(
        DELIVERY_ID,
        STORE_ID,
        EMPLOYEE_ID,
        Role.MANAGER,
      );

      expect(mockPhotoStorage.getAccessUrl).toHaveBeenCalledWith(r2Key);
      expect(result.proofPhotoUrl).toBe(`https://presigned.example.com/${r2Key}?token=signed`);
    });

    it('should pass through existing http/https URLs safely', async () => {
      const legacyUrl = 'https://example.com/photos/proof.jpg';
      prisma.deliveryRecord.findUnique.mockResolvedValue({
        ...mockDelivery,
        proofPhotoUrl: legacyUrl,
      });

      const result = await service.findDeliveryById(
        DELIVERY_ID,
        STORE_ID,
        EMPLOYEE_ID,
        Role.MANAGER,
      );

      expect(mockPhotoStorage.getAccessUrl).toHaveBeenCalledWith(legacyUrl);
      // getAccessUrl mock returns http/https URLs as-is
      expect(result.proofPhotoUrl).toBe(legacyUrl);
    });

    it('should return null proofPhotoUrl when PhotoStorageService.getAccessUrl() fails', async () => {
      const r2Key = 'stores/store-1/orders/order-1/delivery/delivery_proof_abc123.jpg';
      prisma.deliveryRecord.findUnique.mockResolvedValue({
        ...mockDelivery,
        proofPhotoUrl: r2Key,
      });
      mockPhotoStorage.getAccessUrl.mockRejectedValueOnce(new Error('R2 signing failed'));

      const result = await service.findDeliveryById(
        DELIVERY_ID,
        STORE_ID,
        EMPLOYEE_ID,
        Role.MANAGER,
      );

      // Should not expose raw R2 key
      expect(result.proofPhotoUrl).toBeNull();
    });

    it('should resolve proof photo URL in completeDelivery response', async () => {
      const r2Key = 'stores/store-1/orders/order-1/delivery/delivery_proof_xyz.jpg';

      mockTx.deliveryRecord.findUnique
        .mockResolvedValueOnce({
          ...mockDelivery,
          status: DeliveryStatus.IN_TRANSIT,
        })
        .mockResolvedValueOnce({
          ...mockDelivery,
          status: DeliveryStatus.COMPLETED,
          proofPhotoUrl: r2Key,
        });
      mockTx.deliveryRecord.updateMany.mockResolvedValue({ count: 1 });
      mockTx.orderItem.updateMany.mockResolvedValue({ count: 1 });
      mockTx.order.findUnique.mockResolvedValue({
        ...mockOrder,
        items: mockOrder.items.map((i) => ({
          ...i,
          itemStatus: ItemStatus.DELIVERED,
          deliveredQuantity: i.quantity,
        })),
      });
      mockTx.deliveryRecord.count.mockResolvedValue(0);
      mockTx.order.update.mockResolvedValue({});

      const result = await service.completeDelivery(
        DELIVERY_ID,
        r2Key,
        'Delivered OK',
        undefined,
        STORE_ID,
        DRIVER_ID,
        Role.DELIVERY,
      );

      expect(mockPhotoStorage.getAccessUrl).toHaveBeenCalledWith(r2Key);
      expect(result.proofPhotoUrl).toBe(`https://presigned.example.com/${r2Key}?token=signed`);
    });

    it('normalizes signed R2 proofPhotoUrl back to canonical object key when completing delivery and respects partial-delivery retention', async () => {
      const r2Key = 'stores/store-1/orders/order-1/delivery/delivery_proof_signed.jpg';
      const signedInput = `https://test-bucket.test-acct.r2.cloudflarestorage.com/${r2Key}?X-Amz-Signature=deadbeef`;
      mockPhotoStorage.resolveObjectKey = jest.fn(() => r2Key);

      mockTx.deliveryRecord.findUnique
        .mockResolvedValueOnce({
          ...mockDelivery,
          status: DeliveryStatus.IN_TRANSIT,
        })
        .mockResolvedValueOnce({
          ...mockDelivery,
          status: DeliveryStatus.COMPLETED,
          proofPhotoUrl: r2Key,
        });
      mockTx.deliveryRecord.updateMany.mockResolvedValue({ count: 1 });
      mockTx.orderItem.updateMany.mockResolvedValue({ count: 1 });
      mockTx.order.findUnique.mockResolvedValue({
        ...mockOrder,
        items: mockOrder.items.map((i) => ({
          ...i,
          itemStatus: ItemStatus.DELIVERED,
          deliveredQuantity: i.quantity,
        })),
      });
      mockTx.deliveryRecord.count.mockResolvedValue(0);
      mockTx.order.update.mockResolvedValue({});

      await service.completeDelivery(
        DELIVERY_ID,
        signedInput,
        'Signed URL normalized',
        undefined,
        STORE_ID,
        DRIVER_ID,
        Role.DELIVERY,
      );

      expect(mockTx.deliveryRecord.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            proofPhotoUrl: r2Key,
          }),
        }),
      );

      // Partial delivery older than 10 days still retains proofPhotoUrl until order is fully DELIVERED
      const fifteenDaysAgo = new Date(Date.now() - 15 * 24 * 60 * 60 * 1000);
      prisma.deliveryRecord.findUnique.mockResolvedValueOnce({
        ...mockDelivery,
        status: DeliveryStatus.COMPLETED,
        completedAt: fifteenDaysAgo,
        proofPhotoUrl: r2Key,
        order: {
          ...mockOrder,
          status: OrderStatus.PROCESSING,
          deliveredAt: null,
          items: [{ itemStatus: ItemStatus.PROCESSING }],
        },
      });
      const partialRes = await service.findDeliveryById(
        DELIVERY_ID,
        STORE_ID,
        EMPLOYEE_ID,
        Role.MANAGER,
      );
      expect(partialRes.proofPhotoUrl).toBe(`https://presigned.example.com/${r2Key}?token=signed`);

      // Fully delivered order >= 10 days hides proofPhotoUrl
      prisma.deliveryRecord.findUnique.mockResolvedValueOnce({
        ...mockDelivery,
        status: DeliveryStatus.COMPLETED,
        completedAt: fifteenDaysAgo,
        proofPhotoUrl: r2Key,
        order: {
          ...mockOrder,
          status: OrderStatus.DELIVERED,
          deliveredAt: fifteenDaysAgo,
          items: [{ itemStatus: ItemStatus.DELIVERED }],
        },
      });
      const expiredRes = await service.findDeliveryById(
        DELIVERY_ID,
        STORE_ID,
        EMPLOYEE_ID,
        Role.MANAGER,
      );
      expect(expiredRes.proofPhotoUrl).toBeNull();
    });
  });

  describe('Phase 3: Cancelled Order & Mixed Quantity Delivery Guards', () => {
    it('rejects createDelivery, assignDriver, updateDeliveryStatus(IN_TRANSIT), and completeDelivery on CANCELLED orders', async () => {
      mockTx.order.findUnique.mockResolvedValueOnce({
        ...mockOrder,
        status: 'CANCELLED',
      });
      await expect(service.createDelivery(ORDER_ID, '123 St', undefined, STORE_ID)).rejects.toThrow(
        /cancelled order/i,
      );

      mockTx.deliveryRecord.findUnique.mockResolvedValueOnce({
        ...mockDelivery,
        status: DeliveryStatus.SCHEDULED,
        order: { ...mockOrder, status: 'CANCELLED' },
      });
      await expect(
        service.assignDriver(DELIVERY_ID, DRIVER_ID, undefined, STORE_ID),
      ).rejects.toThrow(/cancelled order/i);

      mockTx.deliveryRecord.findUnique.mockResolvedValueOnce({
        ...mockDelivery,
        status: DeliveryStatus.FAILED,
        order: { ...mockOrder, status: 'CANCELLED', items: [] },
      });
      await expect(
        service.updateDeliveryStatus(
          DELIVERY_ID,
          DeliveryStatus.SCHEDULED,
          undefined,
          STORE_ID,
          EMPLOYEE_ID,
          Role.MANAGER,
        ),
      ).rejects.toThrow(/cancelled order/i);

      mockTx.deliveryRecord.findUnique.mockResolvedValueOnce({
        ...mockDelivery,
        status: DeliveryStatus.IN_TRANSIT,
        order: { ...mockOrder, status: 'CANCELLED', items: [] },
      });
      await expect(
        service.completeDelivery(
          DELIVERY_ID,
          undefined,
          undefined,
          undefined,
          STORE_ID,
          DRIVER_ID,
          Role.DELIVERY,
        ),
      ).rejects.toThrow(/cancelled order/i);
    });
  });

  describe('Phase 3B: Delivery Cancellation Semantics, OCC Locks & Quantity Hydration', () => {
    it('rejects any transition out of terminal CANCELLED state, rejects manual CANCELLED on active orders, and preserves FAILED -> SCHEDULED retry', async () => {
      mockTx.deliveryRecord.findUnique.mockResolvedValueOnce({
        ...mockDelivery,
        status: DeliveryStatus.CANCELLED,
        order: { ...mockOrder, status: OrderStatus.CANCELLED, items: [] },
      });
      await expect(
        service.updateDeliveryStatus(
          DELIVERY_ID,
          DeliveryStatus.SCHEDULED,
          undefined,
          STORE_ID,
          EMPLOYEE_ID,
          Role.OWNER,
        ),
      ).rejects.toThrow(BadRequestException);

      mockTx.deliveryRecord.findUnique.mockResolvedValueOnce({
        ...mockDelivery,
        status: DeliveryStatus.ASSIGNED,
        order: { ...mockOrder, status: OrderStatus.READY, items: [] },
      });
      await expect(
        service.updateDeliveryStatus(
          DELIVERY_ID,
          DeliveryStatus.CANCELLED,
          undefined,
          STORE_ID,
          EMPLOYEE_ID,
          Role.MANAGER,
        ),
      ).rejects.toThrow(/Use order cancellation/i);

      mockTx.deliveryRecord.findUnique.mockResolvedValueOnce({
        ...mockDelivery,
        status: DeliveryStatus.ASSIGNED,
        order: { ...mockOrder, status: OrderStatus.CANCELLED, items: [] },
      });
      await expect(
        service.updateDeliveryStatus(
          DELIVERY_ID,
          DeliveryStatus.CANCELLED,
          undefined,
          STORE_ID,
          DRIVER_ID,
          Role.DELIVERY,
        ),
      ).rejects.toThrow(ForbiddenException);

      // Genuine FAILED handover can still reschedule when order is active (not CANCELLED)
      mockTx.deliveryRecord.findUnique
        .mockResolvedValueOnce({
          ...mockDelivery,
          status: DeliveryStatus.FAILED,
          order: { ...mockOrder, status: OrderStatus.READY, items: [] },
        })
        .mockResolvedValueOnce({
          ...mockDelivery,
          status: DeliveryStatus.SCHEDULED,
          riderId: null,
          rider: null,
          order: { ...mockOrder, status: OrderStatus.READY, items: [] },
        });
      const rescheduled = await service.updateDeliveryStatus(
        DELIVERY_ID,
        DeliveryStatus.SCHEDULED,
        'Retry tomorrow',
        STORE_ID,
        EMPLOYEE_ID,
        Role.MANAGER,
      );
      expect(rescheduled.status).toBe(DeliveryStatus.SCHEDULED);
      expect(rescheduled.riderId).toBeNull();
    });

    it('throws ConflictException when assignDriver, updateDeliveryStatus, or completeDelivery hits concurrent OCC mismatch', async () => {
      // assignDriver racing with full cancellation
      mockTx.deliveryRecord.findUnique.mockResolvedValueOnce({
        ...mockDelivery,
        status: DeliveryStatus.SCHEDULED,
        order: { ...mockOrder, status: OrderStatus.READY },
      });
      mockTx.employee.findUnique.mockResolvedValueOnce(mockDriver);
      mockTx.deliveryRecord.updateMany.mockResolvedValueOnce({ count: 0 });
      await expect(
        service.assignDriver(DELIVERY_ID, DRIVER_ID, undefined, STORE_ID),
      ).rejects.toThrow(ConflictException);

      // updateDeliveryStatus(IN_TRANSIT) racing on order status
      mockTx.deliveryRecord.findUnique.mockResolvedValueOnce({
        ...mockDelivery,
        status: DeliveryStatus.ASSIGNED,
        order: { ...mockOrder, status: OrderStatus.READY },
      });
      mockTx.deliveryRecord.updateMany.mockResolvedValueOnce({ count: 1 });
      mockTx.order.updateMany.mockResolvedValueOnce({ count: 0 });
      await expect(
        service.updateDeliveryStatus(
          DELIVERY_ID,
          DeliveryStatus.IN_TRANSIT,
          undefined,
          STORE_ID,
          DRIVER_ID,
          Role.DELIVERY,
        ),
      ).rejects.toThrow(ConflictException);

      // completeDelivery racing with item cancellation
      mockTx.deliveryRecord.findUnique.mockResolvedValueOnce({
        ...mockDelivery,
        status: DeliveryStatus.IN_TRANSIT,
        order: { ...mockOrder, status: OrderStatus.OUT_FOR_DELIVERY },
      });
      mockTx.orderItem.updateMany.mockResolvedValueOnce({ count: 0 });
      await expect(
        service.completeDelivery(
          DELIVERY_ID,
          undefined,
          undefined,
          [{ itemId: 'item-1', quantity: 1 }],
          STORE_ID,
          DRIVER_ID,
          Role.DELIVERY,
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('hydrates orderStatus and full resolved quantities (preserving legacy null originalQuantity) on findDeliveries & findDeliveryById', async () => {
      const legacyMixedDelivery = {
        ...mockDelivery,
        status: DeliveryStatus.IN_TRANSIT,
        order: {
          ...mockOrder,
          status: OrderStatus.OUT_FOR_DELIVERY,
          items: [
            {
              id: 'item-legacy-mixed',
              orderId: ORDER_ID,
              garmentCatalogId: 'gc-1',
              serviceTypeId: 'st-1',
              garmentCatalog: { name: 'Silk Kurta', category: 'MEN' },
              serviceType: { category: 'WASH_IRON' },
              quantity: 5,
              originalQuantity: null,
              cancelledQuantity: 1,
              deliveredQuantity: 2,
              unitPrice: 120,
              lineTotal: 480,
              originalLineTotal: null,
              colorTags: ['White'],
              defectNotes: null,
              itemStatus: ItemStatus.READY,
              itemDueDate: null,
              cancelledAt: null,
              cancelledById: null,
              cancelledBy: null,
              cancellationReason: null,
              physicalGarments: [
                {
                  id: 'pg-1',
                  orderItemId: 'item-legacy-mixed',
                  unitNumber: 1,
                  isReady: true,
                  isDelivered: true,
                  isCancelled: false,
                  createdAt: new Date(),
                  updatedAt: new Date(),
                },
                {
                  id: 'pg-2',
                  orderItemId: 'item-legacy-mixed',
                  unitNumber: 2,
                  isReady: true,
                  isDelivered: true,
                  isCancelled: false,
                  createdAt: new Date(),
                  updatedAt: new Date(),
                },
                {
                  id: 'pg-3',
                  orderItemId: 'item-legacy-mixed',
                  unitNumber: 3,
                  isReady: true,
                  isDelivered: false,
                  isCancelled: false,
                  createdAt: new Date(),
                  updatedAt: new Date(),
                },
                {
                  id: 'pg-4',
                  orderItemId: 'item-legacy-mixed',
                  unitNumber: 4,
                  isReady: true,
                  isDelivered: false,
                  isCancelled: false,
                  createdAt: new Date(),
                  updatedAt: new Date(),
                },
                {
                  id: 'pg-5',
                  orderItemId: 'item-legacy-mixed',
                  unitNumber: 5,
                  isReady: false,
                  isDelivered: false,
                  isCancelled: true,
                  createdAt: new Date(),
                  updatedAt: new Date(),
                },
              ],
            },
          ],
        },
      };

      prisma.deliveryRecord.findMany.mockResolvedValueOnce([legacyMixedDelivery]);
      const list = await service.findDeliveries(STORE_ID, EMPLOYEE_ID, Role.MANAGER, {
        orderId: ORDER_ID,
      });

      expect(prisma.deliveryRecord.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ orderId: ORDER_ID }),
        }),
      );
      expect(list[0].orderStatus).toBe(OrderStatus.OUT_FOR_DELIVERY);
      expect(list[0].items?.[0]).toMatchObject({
        id: 'item-legacy-mixed',
        garmentName: 'Silk Kurta',
        quantity: 5,
        originalQuantity: null,
        cancelledQuantity: 1,
        deliveredQuantity: 2,
        activeQuantity: 4,
        remainingCancellableQuantity: 2,
      });
      expect(list[0].items?.[0].physicalGarments).toHaveLength(5);
    });

    it('synchronizes PhysicalGarment isDelivered flags during completeDelivery without touching cancelled garments', async () => {
      const pgItem = {
        ...mockOrder.items[0],
        quantity: 3,
        deliveredQuantity: 0,
        cancelledQuantity: 1,
        physicalGarments: [
          {
            id: 'pg-canc',
            orderItemId: 'item-1',
            unitNumber: 1,
            isReady: false,
            isCancelled: true,
            isDelivered: false,
          },
          {
            id: 'pg-ready',
            orderItemId: 'item-1',
            unitNumber: 2,
            isReady: true,
            isCancelled: false,
            isDelivered: false,
          },
          {
            id: 'pg-unready',
            orderItemId: 'item-1',
            unitNumber: 3,
            isReady: false,
            isCancelled: false,
            isDelivered: false,
          },
        ],
      };

      mockTx.deliveryRecord.findUnique
        .mockResolvedValueOnce({
          ...mockDelivery,
          status: DeliveryStatus.IN_TRANSIT,
          order: { ...mockOrder, items: [pgItem] },
        })
        .mockResolvedValueOnce({
          ...mockDelivery,
          status: DeliveryStatus.COMPLETED,
        });
      mockTx.order.findUnique.mockResolvedValueOnce({
        ...mockOrder,
        items: [{ ...pgItem, deliveredQuantity: 1 }],
      });
      mockTx.deliveryRecord.count.mockResolvedValueOnce(0);
      mockTx.physicalGarment.updateMany.mockResolvedValueOnce({ count: 1 });

      await service.completeDelivery(
        DELIVERY_ID,
        undefined,
        undefined,
        [{ itemId: 'item-1', quantity: 1 }],
        STORE_ID,
        DRIVER_ID,
        Role.DELIVERY,
      );

      expect(mockTx.physicalGarment.updateMany).toHaveBeenCalledWith({
        where: {
          id: { in: ['pg-ready'] },
          isCancelled: false,
          isDelivered: false,
        },
        data: {
          isDelivered: true,
          deliveredAt: expect.any(Date),
        },
      });
    });
  });

  // ─── PHASE 3A STEP 3: PARTIAL HANDOVER NOTIFICATIONS ─────────────

  describe('Phase 3A Step 3 — Home Delivery Partial-Handover Notifications', () => {
    const actualSharedTypes = jest.requireActual('@growfast/shared-types');

    beforeEach(() => {
      mockTx.deliveryRecord.findUnique.mockReset();
      mockTx.order.findUnique.mockReset();
      mockTx.order.updateMany.mockReset().mockResolvedValue({ count: 1 });
      mockTx.deliveryRecord.updateMany.mockReset().mockResolvedValue({ count: 1 });
      mockTx.orderItem.updateMany.mockReset().mockResolvedValue({ count: 1 });
      mockTx.physicalGarment.updateMany.mockReset().mockResolvedValue({ count: 1 });
      mockTx.deliveryRecord.count.mockReset().mockResolvedValue(0);
    });

    const buildDeliveryOrder = (overrides: Record<string, any> = {}): any => ({
      id: ORDER_ID,
      storeId: STORE_ID,
      status: OrderStatus.OUT_FOR_DELIVERY,
      orderNumber: 'ORD-DEL-3A',
      totalAmount: 500,
      amountPaid: 500,
      amountDue: 0,
      customerId: 'cust-del-1',
      customer: {
        id: 'cust-del-1',
        name: 'Riya Sharma',
        phone: '+919876543210',
      },
      items: [],
      adjustments: [],
      ...overrides,
    });

    it('emits exactly one ORDER_PARTIALLY_DELIVERED notification with delivery:${deliveryId} on partial handover', async () => {
      (deriveOrderStatus as jest.Mock).mockImplementationOnce(actualSharedTypes.deriveOrderStatus);

      const initialOrder = buildDeliveryOrder({
        items: [
          {
            id: 'item-shirt',
            quantity: 3,
            cancelledQuantity: 0,
            deliveredQuantity: 0,
            itemStatus: ItemStatus.READY,
            garmentCatalog: { name: 'Shirt' },
            serviceType: { name: 'Dry Clean' },
            physicalGarments: [
              { id: 'pg-s1', unitNumber: 1, isReady: true, isCancelled: false, isDelivered: false },
              { id: 'pg-s2', unitNumber: 2, isReady: true, isCancelled: false, isDelivered: false },
              { id: 'pg-s3', unitNumber: 3, isReady: true, isCancelled: false, isDelivered: false },
            ],
          },
          {
            id: 'item-pant',
            quantity: 2,
            cancelledQuantity: 0,
            deliveredQuantity: 0,
            itemStatus: ItemStatus.READY,
            garmentCatalog: { name: 'Pant' },
            serviceType: { name: 'Steam Iron' },
            physicalGarments: [],
          },
        ],
      });

      const updatedOrder = {
        ...initialOrder,
        items: [
          {
            ...initialOrder.items[0],
            deliveredQuantity: 2,
            physicalGarments: [
              { id: 'pg-s1', unitNumber: 1, isReady: true, isCancelled: false, isDelivered: true },
              { id: 'pg-s2', unitNumber: 2, isReady: true, isCancelled: false, isDelivered: true },
              { id: 'pg-s3', unitNumber: 3, isReady: true, isCancelled: false, isDelivered: false },
            ],
          },
          initialOrder.items[1],
        ],
      };

      mockTx.deliveryRecord.findUnique
        .mockResolvedValueOnce({
          ...mockDelivery,
          id: 'del-partial-1',
          status: DeliveryStatus.IN_TRANSIT,
          order: initialOrder,
        })
        .mockResolvedValueOnce({
          ...mockDelivery,
          id: 'del-partial-1',
          status: DeliveryStatus.COMPLETED,
          order: updatedOrder,
        });
      mockTx.order.findUnique.mockResolvedValueOnce(updatedOrder);
      mockTx.deliveryRecord.count.mockResolvedValueOnce(0);
      mockTx.physicalGarment.updateMany.mockResolvedValueOnce({ count: 2 });

      await service.completeDelivery(
        'del-partial-1',
        undefined,
        'Partial drop-off',
        [{ itemId: 'item-shirt', quantity: 2 }],
        STORE_ID,
        DRIVER_ID,
        Role.DELIVERY,
      );

      const notifSpy = (service as any).notificationService.createNotificationEvent;
      expect(notifSpy).toHaveBeenCalledTimes(1);
      expect(notifSpy).toHaveBeenCalledWith(
        STORE_ID,
        NotificationEventType.ORDER_PARTIALLY_DELIVERED,
        NotificationChannel.WHATSAPP,
        '+919876543210',
        ORDER_ID,
        'cust-del-1',
        {
          handoverKey: 'delivery:del-partial-1',
          deliveryId: 'del-partial-1',
          orderNumber: 'ORD-DEL-3A',
          customerName: 'Riya Sharma',
          handedOverItems: [
            {
              orderItemId: 'item-shirt',
              garmentName: 'Shirt',
              serviceType: 'Dry Clean',
              quantity: 2,
            },
          ],
          remainingItems: [
            {
              orderItemId: 'item-shirt',
              garmentName: 'Shirt',
              serviceType: 'Dry Clean',
              quantity: 1,
            },
            {
              orderItemId: 'item-pant',
              garmentName: 'Pant',
              serviceType: 'Steam Iron',
              quantity: 2,
            },
          ],
          totalHandedOverCount: 2,
          totalRemainingCount: 3,
        },
      );
    });

    it('produces identical handoverKey on repeated invocation for the same deliveryId and distinct keys for different deliveries', async () => {
      const setupPartial = (deliveryId: string) => {
        (deriveOrderStatus as jest.Mock).mockImplementationOnce(
          actualSharedTypes.deriveOrderStatus,
        );
        const initialOrder = buildDeliveryOrder({
          items: [
            {
              id: 'item-1',
              quantity: 2,
              cancelledQuantity: 0,
              deliveredQuantity: 0,
              itemStatus: ItemStatus.READY,
              garmentCatalog: { name: 'Kurta' },
              serviceType: { name: 'Wash & Iron' },
              physicalGarments: [],
            },
          ],
        });
        const updatedOrder = {
          ...initialOrder,
          items: [{ ...initialOrder.items[0], deliveredQuantity: 1 }],
        };
        mockTx.deliveryRecord.findUnique
          .mockResolvedValueOnce({
            ...mockDelivery,
            id: deliveryId,
            status: DeliveryStatus.IN_TRANSIT,
            order: initialOrder,
          })
          .mockResolvedValueOnce({
            ...mockDelivery,
            id: deliveryId,
            status: DeliveryStatus.COMPLETED,
            order: updatedOrder,
          });
        mockTx.order.findUnique.mockResolvedValueOnce(updatedOrder);
        mockTx.deliveryRecord.count.mockResolvedValueOnce(0);
      };

      setupPartial('del-same-1');
      await service.completeDelivery(
        'del-same-1',
        undefined,
        undefined,
        [{ itemId: 'item-1', quantity: 1 }],
        STORE_ID,
        DRIVER_ID,
        Role.DELIVERY,
      );

      setupPartial('del-same-1');
      await service.completeDelivery(
        'del-same-1',
        undefined,
        undefined,
        [{ itemId: 'item-1', quantity: 1 }],
        STORE_ID,
        DRIVER_ID,
        Role.DELIVERY,
      );

      setupPartial('del-other-2');
      await service.completeDelivery(
        'del-other-2',
        undefined,
        undefined,
        [{ itemId: 'item-1', quantity: 1 }],
        STORE_ID,
        DRIVER_ID,
        Role.DELIVERY,
      );

      const notifSpy = (service as any).notificationService.createNotificationEvent;
      expect(notifSpy).toHaveBeenCalledTimes(3);
      expect(notifSpy.mock.calls[0][6].handoverKey).toBe('delivery:del-same-1');
      expect(notifSpy.mock.calls[1][6].handoverKey).toBe('delivery:del-same-1');
      expect(notifSpy.mock.calls[2][6].handoverKey).toBe('delivery:del-other-2');
    });

    it('emits ONLY ORDER_DELIVERED when a subsequent delivery finishes the remaining items (no partial event)', async () => {
      (deriveOrderStatus as jest.Mock).mockImplementationOnce(actualSharedTypes.deriveOrderStatus);

      const beforeFinal = buildDeliveryOrder({
        items: [
          {
            id: 'item-1',
            quantity: 2,
            cancelledQuantity: 0,
            deliveredQuantity: 1,
            itemStatus: ItemStatus.READY,
            garmentCatalog: { name: 'Shirt' },
            serviceType: { name: 'Dry Clean' },
            physicalGarments: [],
          },
        ],
      });

      const afterFinal = {
        ...beforeFinal,
        items: [
          {
            ...beforeFinal.items[0],
            deliveredQuantity: 2,
            itemStatus: ItemStatus.DELIVERED,
          },
        ],
      };

      mockTx.deliveryRecord.findUnique
        .mockResolvedValueOnce({
          ...mockDelivery,
          id: 'del-final-2',
          status: DeliveryStatus.IN_TRANSIT,
          order: beforeFinal,
        })
        .mockResolvedValueOnce({
          ...mockDelivery,
          id: 'del-final-2',
          status: DeliveryStatus.COMPLETED,
          order: afterFinal,
        });
      mockTx.order.findUnique.mockResolvedValueOnce(afterFinal);
      mockTx.deliveryRecord.count.mockResolvedValueOnce(0);

      await service.completeDelivery(
        'del-final-2',
        undefined,
        undefined,
        [{ itemId: 'item-1', quantity: 1 }],
        STORE_ID,
        DRIVER_ID,
        Role.DELIVERY,
      );

      const notifSpy = (service as any).notificationService.createNotificationEvent;
      expect(notifSpy).toHaveBeenCalledTimes(1);
      expect(notifSpy).toHaveBeenCalledWith(
        STORE_ID,
        NotificationEventType.ORDER_DELIVERED,
        NotificationChannel.WHATSAPP,
        '+919876543210',
        ORDER_ID,
        'cust-del-1',
        { orderNumber: 'ORD-DEL-3A' },
      );
    });

    it('aggregates multiple garments (including duplicate itemId inputs) and excludes cancelled garments/items/legacy quantities', async () => {
      (deriveOrderStatus as jest.Mock).mockImplementationOnce(actualSharedTypes.deriveOrderStatus);

      const initialOrder = buildDeliveryOrder({
        items: [
          {
            id: 'item-phys',
            quantity: 3,
            cancelledQuantity: 1,
            deliveredQuantity: 0,
            itemStatus: ItemStatus.READY,
            garmentCatalog: { name: 'Blazer' },
            serviceType: { name: 'Dry Clean' },
            physicalGarments: [
              {
                id: 'pg-canc',
                unitNumber: 1,
                isReady: false,
                isCancelled: true,
                isDelivered: false,
              },
              { id: 'pg-1', unitNumber: 2, isReady: true, isCancelled: false, isDelivered: false },
              { id: 'pg-2', unitNumber: 3, isReady: true, isCancelled: false, isDelivered: false },
            ],
          },
          {
            id: 'item-legacy',
            quantity: 4, // original 5 minus 1 cancelled = 4 active
            originalQuantity: 5,
            cancelledQuantity: 1,
            deliveredQuantity: 1, // 3 active remaining before this delivery
            itemStatus: ItemStatus.READY,
            garmentCatalog: null, // tests safe fallback when catalog/service missing
            garmentName: 'Cotton Saree',
            serviceType: null,
            physicalGarments: [],
          },
          {
            id: 'item-cancelled',
            quantity: 2,
            cancelledQuantity: 2,
            deliveredQuantity: 0,
            itemStatus: ItemStatus.CANCELLED,
            garmentCatalog: { name: 'Cancelled Suit' },
            physicalGarments: [],
          },
        ],
      });

      const updatedOrder = {
        ...initialOrder,
        items: [
          {
            ...initialOrder.items[0],
            deliveredQuantity: 1,
            physicalGarments: [
              {
                id: 'pg-canc',
                unitNumber: 1,
                isReady: false,
                isCancelled: true,
                isDelivered: false,
              },
              { id: 'pg-1', unitNumber: 2, isReady: true, isCancelled: false, isDelivered: true },
              { id: 'pg-2', unitNumber: 3, isReady: true, isCancelled: false, isDelivered: false },
            ],
          },
          {
            ...initialOrder.items[1],
            deliveredQuantity: 3, // picked 1 + 1 = 2; 4 - 3 = 1 active remaining
          },
          initialOrder.items[2],
        ],
      };

      mockTx.deliveryRecord.findUnique
        .mockResolvedValueOnce({
          ...mockDelivery,
          id: 'del-multi',
          status: DeliveryStatus.IN_TRANSIT,
          order: initialOrder,
        })
        .mockResolvedValueOnce({
          ...mockDelivery,
          id: 'del-multi',
          status: DeliveryStatus.COMPLETED,
          order: updatedOrder,
        });
      mockTx.order.findUnique.mockResolvedValueOnce(updatedOrder);
      mockTx.deliveryRecord.count.mockResolvedValueOnce(0);

      await service.completeDelivery(
        'del-multi',
        undefined,
        undefined,
        [
          { itemId: 'item-phys', quantity: 1 },
          { itemId: 'item-legacy', quantity: 1 },
          { itemId: 'item-legacy', quantity: 1 },
        ],
        STORE_ID,
        DRIVER_ID,
        Role.DELIVERY,
      );

      // Duplicate itemId inputs aggregated into a single OCC update (2 orderItem updates total)
      expect(mockTx.orderItem.updateMany).toHaveBeenCalledTimes(2);
      const notifSpy = (service as any).notificationService.createNotificationEvent;
      expect(notifSpy).toHaveBeenCalledTimes(1);
      expect(notifSpy).toHaveBeenCalledWith(
        STORE_ID,
        NotificationEventType.ORDER_PARTIALLY_DELIVERED,
        NotificationChannel.WHATSAPP,
        '+919876543210',
        ORDER_ID,
        'cust-del-1',
        {
          handoverKey: 'delivery:del-multi',
          deliveryId: 'del-multi',
          orderNumber: 'ORD-DEL-3A',
          customerName: 'Riya Sharma',
          handedOverItems: [
            {
              orderItemId: 'item-phys',
              garmentName: 'Blazer',
              serviceType: 'Dry Clean',
              quantity: 1,
            },
            {
              orderItemId: 'item-legacy',
              garmentName: 'Cotton Saree',
              quantity: 2,
            },
          ],
          remainingItems: [
            {
              orderItemId: 'item-phys',
              garmentName: 'Blazer',
              serviceType: 'Dry Clean',
              quantity: 1,
            },
            {
              orderItemId: 'item-legacy',
              garmentName: 'Cotton Saree',
              quantity: 1,
            },
          ],
          totalHandedOverCount: 3,
          totalRemainingCount: 2,
        },
      );
    });

    it('captures all remaining active items when deliveredItems is omitted (partial order due to concurrent transit / remaining items)', async () => {
      (deriveOrderStatus as jest.Mock).mockImplementationOnce(actualSharedTypes.deriveOrderStatus);

      // Scenario: deliveredItems omitted delivers remaining READY item-1 (2 pcs),
      // while another active IN_TRANSIT delivery keeps order OUT_FOR_DELIVERY (partial at order level)
      // or another item remains undelivered.
      const initialOrder = buildDeliveryOrder({
        items: [
          {
            id: 'item-1',
            quantity: 3,
            cancelledQuantity: 0,
            deliveredQuantity: 1, // 2 remaining active handed over in this fallback trip
            itemStatus: ItemStatus.READY,
            garmentCatalog: { name: 'Trouser' },
            serviceType: { name: 'Dry Clean' },
            physicalGarments: [],
          },
          {
            id: 'item-2',
            quantity: 2,
            cancelledQuantity: 0,
            deliveredQuantity: 2,
            itemStatus: ItemStatus.DELIVERED,
            garmentCatalog: { name: 'Shirt' },
            serviceType: { name: 'Steam Iron' },
            physicalGarments: [],
          },
        ],
      });

      const updatedPartialFallback = {
        ...initialOrder,
        items: [
          { ...initialOrder.items[0], deliveredQuantity: 3, itemStatus: ItemStatus.DELIVERED },
          initialOrder.items[1],
        ],
      };

      // Case A: All active items delivered when deliveredItems omitted -> emits ONLY ORDER_DELIVERED
      mockTx.deliveryRecord.findUnique
        .mockResolvedValueOnce({
          ...mockDelivery,
          id: 'del-omitted-full',
          status: DeliveryStatus.IN_TRANSIT,
          order: initialOrder,
        })
        .mockResolvedValueOnce({
          ...mockDelivery,
          id: 'del-omitted-full',
          status: DeliveryStatus.COMPLETED,
          order: updatedPartialFallback,
        });
      mockTx.order.findUnique.mockResolvedValueOnce(updatedPartialFallback);
      mockTx.deliveryRecord.count.mockResolvedValueOnce(0);

      await service.completeDelivery(
        'del-omitted-full',
        undefined,
        undefined,
        undefined,
        STORE_ID,
        DRIVER_ID,
        Role.DELIVERY,
      );

      const notifSpy = (service as any).notificationService.createNotificationEvent;
      expect(notifSpy).toHaveBeenCalledTimes(1);
      expect(notifSpy).toHaveBeenCalledWith(
        STORE_ID,
        NotificationEventType.ORDER_DELIVERED,
        NotificationChannel.WHATSAPP,
        '+919876543210',
        ORDER_ID,
        'cust-del-1',
        { orderNumber: 'ORD-DEL-3A' },
      );

      // Case B: Omitted deliveredItems delivers remaining active quantities of item-1 while item-2 is undelivered in DB view
      notifSpy.mockClear();
      (deriveOrderStatus as jest.Mock).mockImplementationOnce(actualSharedTypes.deriveOrderStatus);
      const orderWithPendingItem = buildDeliveryOrder({
        items: [
          {
            id: 'item-1',
            quantity: 3,
            cancelledQuantity: 0,
            deliveredQuantity: 1, // 2 handed over
            itemStatus: ItemStatus.READY,
            garmentCatalog: { name: 'Trouser' },
            serviceType: { name: 'Dry Clean' },
            physicalGarments: [],
          },
          {
            id: 'item-2',
            quantity: 2,
            cancelledQuantity: 0,
            deliveredQuantity: 0,
            itemStatus: ItemStatus.READY,
            garmentCatalog: { name: 'Shirt' },
            serviceType: { name: 'Steam Iron' },
            physicalGarments: [],
          },
        ],
      });
      const updatedWithPending = {
        ...orderWithPendingItem,
        items: [
          {
            ...orderWithPendingItem.items[0],
            deliveredQuantity: 3,
            itemStatus: ItemStatus.DELIVERED,
          },
          {
            ...orderWithPendingItem.items[1],
            deliveredQuantity: 0,
            itemStatus: ItemStatus.PROCESSING,
          },
        ],
      };

      mockTx.deliveryRecord.findUnique
        .mockResolvedValueOnce({
          ...mockDelivery,
          id: 'del-omitted-partial',
          status: DeliveryStatus.IN_TRANSIT,
          order: orderWithPendingItem,
        })
        .mockResolvedValueOnce({
          ...mockDelivery,
          id: 'del-omitted-partial',
          status: DeliveryStatus.COMPLETED,
          order: updatedWithPending,
        });
      mockTx.order.findUnique.mockResolvedValueOnce(updatedWithPending);
      mockTx.deliveryRecord.count.mockResolvedValueOnce(0);

      await service.completeDelivery(
        'del-omitted-partial',
        undefined,
        undefined,
        undefined,
        STORE_ID,
        DRIVER_ID,
        Role.DELIVERY,
      );

      expect(notifSpy).toHaveBeenCalledTimes(1);
      expect(notifSpy).toHaveBeenCalledWith(
        STORE_ID,
        NotificationEventType.ORDER_PARTIALLY_DELIVERED,
        NotificationChannel.WHATSAPP,
        '+919876543210',
        ORDER_ID,
        'cust-del-1',
        expect.objectContaining({
          handoverKey: 'delivery:del-omitted-partial',
          deliveryId: 'del-omitted-partial',
          handedOverItems: expect.arrayContaining([
            {
              orderItemId: 'item-1',
              garmentName: 'Trouser',
              serviceType: 'Dry Clean',
              quantity: 2,
            },
            {
              orderItemId: 'item-2',
              garmentName: 'Shirt',
              serviceType: 'Steam Iron',
              quantity: 2,
            },
          ]),
          totalHandedOverCount: 4,
          totalRemainingCount: 2,
        }),
      );
    });

    it('does not create any partial event on empty handover, zero/negative quantity, or transaction rollback', async () => {
      const notifSpy = (service as any).notificationService.createNotificationEvent;

      // 1. Zero quantity rejected before commit -> no notification
      const order = buildDeliveryOrder({
        items: [
          {
            id: 'item-1',
            quantity: 2,
            cancelledQuantity: 0,
            deliveredQuantity: 0,
            itemStatus: ItemStatus.READY,
            physicalGarments: [],
          },
        ],
      });
      mockTx.deliveryRecord.findUnique.mockResolvedValueOnce({
        ...mockDelivery,
        id: 'del-zero',
        status: DeliveryStatus.IN_TRANSIT,
        order,
      });

      await expect(
        service.completeDelivery(
          'del-zero',
          undefined,
          undefined,
          [{ itemId: 'item-1', quantity: 0 }],
          STORE_ID,
          DRIVER_ID,
          Role.DELIVERY,
        ),
      ).rejects.toThrow(BadRequestException);

      // 2. Negative quantity rejected -> no notification
      mockTx.deliveryRecord.findUnique.mockResolvedValueOnce({
        ...mockDelivery,
        id: 'del-neg',
        status: DeliveryStatus.IN_TRANSIT,
        order,
      });
      await expect(
        service.completeDelivery(
          'del-neg',
          undefined,
          undefined,
          [{ itemId: 'item-1', quantity: -1 }],
          STORE_ID,
          DRIVER_ID,
          Role.DELIVERY,
        ),
      ).rejects.toThrow(BadRequestException);

      // 3. No remaining active items to hand over -> 0 handed over, no ORDER_PARTIALLY_DELIVERED
      (deriveOrderStatus as jest.Mock).mockReturnValueOnce(OrderStatus.READY);
      const alreadyDoneOrder = buildDeliveryOrder({
        status: OrderStatus.READY,
        items: [
          {
            id: 'item-done',
            quantity: 2,
            cancelledQuantity: 0,
            deliveredQuantity: 2,
            itemStatus: ItemStatus.READY,
            physicalGarments: [],
          },
        ],
      });
      mockTx.deliveryRecord.findUnique
        .mockResolvedValueOnce({
          ...mockDelivery,
          id: 'del-empty',
          status: DeliveryStatus.IN_TRANSIT,
          order: alreadyDoneOrder,
        })
        .mockResolvedValueOnce({
          ...mockDelivery,
          id: 'del-empty',
          status: DeliveryStatus.COMPLETED,
          order: alreadyDoneOrder,
        });
      mockTx.order.findUnique.mockResolvedValueOnce(alreadyDoneOrder);
      mockTx.deliveryRecord.count.mockResolvedValueOnce(0);

      await service.completeDelivery(
        'del-empty',
        undefined,
        undefined,
        undefined,
        STORE_ID,
        DRIVER_ID,
        Role.DELIVERY,
      );

      // 4. Transaction rollback (order.updateMany throws) -> no notification
      mockTx.deliveryRecord.findUnique.mockResolvedValueOnce({
        ...mockDelivery,
        id: 'del-rb',
        status: DeliveryStatus.IN_TRANSIT,
        order,
      });
      mockTx.order.findUnique.mockResolvedValueOnce(order);
      mockTx.deliveryRecord.count.mockResolvedValueOnce(0);
      mockTx.order.updateMany.mockResolvedValueOnce({ count: 0 });
      (deriveOrderStatus as jest.Mock).mockReturnValueOnce(OrderStatus.READY);

      await expect(
        service.completeDelivery(
          'del-rb',
          undefined,
          undefined,
          [{ itemId: 'item-1', quantity: 1 }],
          STORE_ID,
          DRIVER_ID,
          Role.DELIVERY,
        ),
      ).rejects.toThrow(ConflictException);

      expect(notifSpy).not.toHaveBeenCalled();
    });

    it('preserves committed delivery and logs orderId, deliveryId, and handoverKey without customer PII when partial notification rejects', async () => {
      (deriveOrderStatus as jest.Mock).mockImplementationOnce(actualSharedTypes.deriveOrderStatus);

      const initialOrder = buildDeliveryOrder({
        items: [
          {
            id: 'item-1',
            quantity: 3,
            cancelledQuantity: 0,
            deliveredQuantity: 0,
            itemStatus: ItemStatus.READY,
            garmentCatalog: { name: 'Shirt' },
            serviceType: { name: 'Dry Clean' },
            physicalGarments: [],
          },
        ],
      });
      const updatedOrder = {
        ...initialOrder,
        items: [{ ...initialOrder.items[0], deliveredQuantity: 1 }],
      };

      mockTx.deliveryRecord.findUnique
        .mockResolvedValueOnce({
          ...mockDelivery,
          id: 'del-fail-notif',
          status: DeliveryStatus.IN_TRANSIT,
          order: initialOrder,
        })
        .mockResolvedValueOnce({
          ...mockDelivery,
          id: 'del-fail-notif',
          status: DeliveryStatus.COMPLETED,
          order: updatedOrder,
        });
      mockTx.order.findUnique.mockResolvedValueOnce(updatedOrder);
      mockTx.deliveryRecord.count.mockResolvedValueOnce(0);

      (service as any).notificationService.createNotificationEvent.mockRejectedValueOnce(
        new Error('Queue unavailable'),
      );
      const loggerErrorSpy = jest.spyOn((service as any).logger, 'error').mockImplementation();

      const result = await service.completeDelivery(
        'del-fail-notif',
        undefined,
        undefined,
        [{ itemId: 'item-1', quantity: 1 }],
        STORE_ID,
        DRIVER_ID,
        Role.DELIVERY,
      );

      expect(result).toBeDefined();
      expect(result.status).toBe(DeliveryStatus.COMPLETED);
      expect(loggerErrorSpy).toHaveBeenCalledTimes(1);
      const loggedMessage = String(loggerErrorSpy.mock.calls[0][0]);
      expect(loggedMessage).toContain(`orderId=${ORDER_ID}`);
      expect(loggedMessage).toContain('deliveryId=del-fail-notif');
      expect(loggedMessage).toContain('handoverKey=delivery:del-fail-notif');
      expect(loggedMessage).not.toContain('9876543210');
      expect(loggedMessage).not.toContain('Riya Sharma');
      loggerErrorSpy.mockRestore();
    });

    it('preserves P2034 retry, payment settlement gate, store isolation, and rider authorization without emitting notifications on denied attempts', async () => {
      const notifSpy = (service as any).notificationService.createNotificationEvent;

      // 1. P2034 serialization conflict retries and succeeds cleanly on partial delivery
      (deriveOrderStatus as jest.Mock).mockImplementationOnce(actualSharedTypes.deriveOrderStatus);
      const p2034Order = buildDeliveryOrder({
        items: [
          {
            id: 'item-1',
            quantity: 2,
            cancelledQuantity: 0,
            deliveredQuantity: 0,
            itemStatus: ItemStatus.READY,
            garmentCatalog: { name: 'Coat' },
            serviceType: { name: 'Dry Clean' },
            physicalGarments: [],
          },
        ],
      });
      const p2034Updated = {
        ...p2034Order,
        items: [{ ...p2034Order.items[0], deliveredQuantity: 1 }],
      };

      prisma.$transaction.mockRejectedValueOnce({ code: 'P2034' });
      mockTx.deliveryRecord.findUnique
        .mockResolvedValueOnce({
          ...mockDelivery,
          id: 'del-retry',
          status: DeliveryStatus.IN_TRANSIT,
          order: p2034Order,
        })
        .mockResolvedValueOnce({
          ...mockDelivery,
          id: 'del-retry',
          status: DeliveryStatus.COMPLETED,
          order: p2034Updated,
        });
      mockTx.order.findUnique.mockResolvedValueOnce(p2034Updated);
      mockTx.deliveryRecord.count.mockResolvedValueOnce(0);

      await service.completeDelivery(
        'del-retry',
        undefined,
        undefined,
        [{ itemId: 'item-1', quantity: 1 }],
        STORE_ID,
        DRIVER_ID,
        Role.DELIVERY,
      );
      expect(prisma.$transaction).toHaveBeenCalledTimes(2);
      expect(notifSpy).toHaveBeenCalledTimes(1);
      notifSpy.mockClear();

      // 2. Payment settlement still blocks full delivery when amountDue > 0 (and emits no notification)
      (deriveOrderStatus as jest.Mock).mockImplementationOnce(actualSharedTypes.deriveOrderStatus);
      const unpaidFull = buildDeliveryOrder({
        amountDue: 150,
        items: [
          {
            id: 'item-1',
            quantity: 1,
            cancelledQuantity: 0,
            deliveredQuantity: 1,
            itemStatus: ItemStatus.DELIVERED,
            physicalGarments: [],
          },
        ],
      });
      mockTx.deliveryRecord.findUnique.mockResolvedValueOnce({
        ...mockDelivery,
        id: 'del-unpaid',
        status: DeliveryStatus.IN_TRANSIT,
        order: buildDeliveryOrder({
          amountDue: 150,
          items: [
            {
              id: 'item-1',
              quantity: 1,
              cancelledQuantity: 0,
              deliveredQuantity: 0,
              itemStatus: ItemStatus.READY,
              physicalGarments: [],
            },
          ],
        }),
      });
      mockTx.order.findUnique.mockResolvedValueOnce(unpaidFull);
      mockTx.deliveryRecord.count.mockResolvedValueOnce(0);

      await expect(
        service.completeDelivery(
          'del-unpaid',
          undefined,
          undefined,
          [{ itemId: 'item-1', quantity: 1 }],
          STORE_ID,
          DRIVER_ID,
          Role.DELIVERY,
        ),
      ).rejects.toThrow(/outstanding balance/i);

      // 3. Cross-store and unauthorized rider still blocked with no notifications
      mockTx.deliveryRecord.findUnique.mockResolvedValueOnce({
        ...mockDelivery,
        status: DeliveryStatus.IN_TRANSIT,
        order: buildDeliveryOrder({ storeId: OTHER_STORE_ID, items: [] }),
      });
      await expect(
        service.completeDelivery(
          DELIVERY_ID,
          undefined,
          undefined,
          undefined,
          STORE_ID,
          DRIVER_ID,
          Role.DELIVERY,
        ),
      ).rejects.toThrow(NotFoundException);

      mockTx.deliveryRecord.findUnique.mockResolvedValueOnce({
        ...mockDelivery,
        status: DeliveryStatus.IN_TRANSIT,
        riderId: OTHER_DRIVER_ID,
        order: buildDeliveryOrder({ items: [] }),
      });
      await expect(
        service.completeDelivery(
          DELIVERY_ID,
          undefined,
          undefined,
          undefined,
          STORE_ID,
          DRIVER_ID,
          Role.DELIVERY,
        ),
      ).rejects.toThrow(ForbiddenException);

      expect(notifSpy).not.toHaveBeenCalled();
    });
  });
});
