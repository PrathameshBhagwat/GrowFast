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
import { DeliveryStatus, ItemStatus, OrderStatus, Role } from '@growfast/shared-types';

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

    it('should emit ORDER_OUT_FOR_DELIVERY notification on transition to IN_TRANSIT', async () => {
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

      const mockOrderWithCustomer = {
        ...mockOrder,
        customer: { id: 'cust1', phone: '1234567890' },
      };

      prisma.order.findUnique.mockResolvedValue(mockOrderWithCustomer as any);
      prisma.employee = { findUnique: jest.fn().mockResolvedValue(mockDriver as any) };

      await service.updateDeliveryStatus(
        DELIVERY_ID,
        DeliveryStatus.IN_TRANSIT,
        undefined,
        STORE_ID,
        DRIVER_ID,
        Role.DELIVERY,
      );

      expect((service as any).notificationService.createNotificationEvent).toHaveBeenCalledWith(
        STORE_ID,
        'ORDER_OUT_FOR_DELIVERY',
        'SMS',
        '1234567890',
        ORDER_ID,
        'cust1',
        expect.objectContaining({
          orderNumber: mockOrder.orderNumber,
          riderName: mockDriver.name,
        }),
      );
    });

    it('should not rollback if ORDER_OUT_FOR_DELIVERY notification fails', async () => {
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

      const mockOrderWithCustomer = {
        ...mockOrder,
        customer: { id: 'cust1', phone: '1234567890' },
      };

      prisma.order.findUnique.mockResolvedValue(mockOrderWithCustomer as any);
      prisma.employee = { findUnique: jest.fn().mockResolvedValue(mockDriver as any) };

      (service as any).notificationService.createNotificationEvent.mockRejectedValueOnce(
        new Error('Provider fail'),
      );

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
        'SMS',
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
});
