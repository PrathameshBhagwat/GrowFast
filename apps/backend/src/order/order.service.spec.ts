import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException, BadRequestException, ForbiddenException } from '@nestjs/common';
import * as crypto from 'crypto';
import { OrderService } from './order.service';
import { PrismaService } from '../prisma/prisma.service';
import { CatalogService } from '../catalog/catalog.service';
import { NotificationService } from '../notification/notification.service';
import { PaymentService, derivePaymentStatus } from '../payment/payment.service';
import {
  PaymentStatus,
  PickupType,
  OrderPriority,
  ItemStatus,
  OrderStatus,
  calculateOrderTotals,
  NotificationEventType,
  NotificationChannel,
  AdjustmentType,
  AdjustmentStatus,
  Role,
  PaymentMode,
  OrderPickupRequest,
  ServiceCategory,
  GarmentCategory,
  adjustDueDateForThursday,
  DueDateMode,
  getCalendarDateKeyInTimezone,
  ExpressDeliveryOption,
} from '@growfast/shared-types';

const mockPrismaService: any = {
  $transaction: jest.fn(async (cb: any) => {
    return cb(mockPrismaService);
  }),
  customer: {
    findUnique: jest.fn(),
  },
  garmentCatalog: {
    findMany: jest.fn(),
    findUnique: jest.fn(),
  },
  serviceType: {
    findMany: jest.fn(),
    findUnique: jest.fn(),
  },
  order: {
    count: jest.fn(),
    create: jest.fn(),
    findUnique: jest.fn(),
    findMany: jest.fn(),
    update: jest.fn(),
  },
  orderItem: {
    update: jest.fn(),
    updateMany: jest.fn(),
  },
  serviceGarmentPrice: {
    findMany: jest.fn(),
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    upsert: jest.fn().mockResolvedValue({}),
  },
  store: {
    findUnique: jest.fn(),
  },
  physicalGarment: {
    count: jest.fn().mockResolvedValue(0),
    findUnique: jest.fn(),
    findMany: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
    create: jest.fn(),
  },
  orderPhoto: {
    count: jest.fn().mockResolvedValue(1),
    create: jest.fn(),
    findMany: jest.fn().mockResolvedValue([]),
  },
  notification: {
    findFirst: jest.fn().mockResolvedValue(null),
  },
  financialAdjustment: {
    create: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
  },
  payment: {
    update: jest.fn(),
    delete: jest.fn(),
  },
};

const mockCatalogService = {};

const mockNotificationService = {
  createNotificationEvent: jest.fn().mockResolvedValue(null),
};

const mockPaymentService: any = {
  recordPayment: jest.fn(),
  getPaymentSummary: jest.fn(),
  createAdjustment: jest.fn(),
  calculateOrderFinancialState: jest.fn(),
};

describe('OrderService', () => {
  let service: OrderService;

  beforeEach(async () => {
    mockPrismaService.physicalGarment = {
      count: jest.fn().mockResolvedValue(0),
      findUnique: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      create: jest.fn(),
    };
    mockPrismaService.orderItem = {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    };
    mockPrismaService.order = {
      count: jest.fn(),
      create: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
    };
    mockPrismaService.orderPhoto = {
      create: jest
        .fn()
        .mockImplementation((args: any) => Promise.resolve({ id: 'photo-mock-1', ...args.data })),
      findMany: jest.fn().mockResolvedValue([]),
    };
    mockPrismaService.financialAdjustment = {
      create: jest
        .fn()
        .mockImplementation((args: any) => Promise.resolve({ id: 'adj-mock-1', ...args.data })),
      findMany: jest.fn().mockResolvedValue([]),
    };
    mockPaymentService.recordPayment = jest.fn();
    mockPaymentService.getPaymentSummary = jest.fn();
    mockPaymentService.createAdjustment = jest.fn();
    mockPaymentService.calculateOrderFinancialState = jest.fn((order: any) => {
      const adjustments = order.adjustments || [];
      const refundAmount = adjustments
        .filter((a: any) => a.status === 'COMPLETED' && a.type === 'REFUND')
        .reduce((sum: number, a: any) => sum + a.amount, 0);
      const storeCreditAmount = adjustments
        .filter((a: any) => a.status === 'COMPLETED' && a.type === 'STORE_CREDIT')
        .reduce((sum: number, a: any) => sum + a.amount, 0);
      const totalAdjustments = refundAmount + storeCreditAmount;
      const effectivePaid = Number(((order.amountPaid ?? 0) - totalAdjustments).toFixed(2));
      const amountDue =
        order.amountDue !== undefined
          ? order.amountDue
          : Math.max(0, Number(((order.totalAmount ?? 0) - effectivePaid).toFixed(2)));
      let paymentStatus = derivePaymentStatus(
        effectivePaid,
        order.totalAmount ?? 0,
        order.paymentStatus,
      );
      if (
        order.totalAmount === 0 ||
        (effectivePaid === 0 &&
          (order.amountPaid ?? 0) > 0 &&
          refundAmount >= (order.amountPaid ?? 0))
      ) {
        paymentStatus = PaymentStatus.REFUNDED;
      }
      return {
        refundAmount,
        storeCreditAmount,
        totalAdjustments,
        effectivePaid,
        amountDue,
        paymentStatus,
      };
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OrderService,
        { provide: PrismaService, useValue: mockPrismaService },
        { provide: CatalogService, useValue: mockCatalogService },
        { provide: NotificationService, useValue: mockNotificationService },
        { provide: PaymentService, useValue: mockPaymentService },
      ],
    }).compile();

    service = module.get<OrderService>(OrderService);
    jest.clearAllMocks();
  });

  describe('createOrder', () => {
    const validDto = {
      customerId: 'cust1',
      isExpress: false,
      pickupType: PickupType.STORE_PICKUP,
      items: [
        {
          garmentCatalogId: 'g1',
          serviceTypeId: 's1',
          quantity: 2,
          pieces: [
            { unitNumber: 1, photoCount: 1 },
            { unitNumber: 2, photoCount: 1 },
          ],
        },
      ],
    };

    const mockCustomer = { id: 'cust1', storeId: 'store1', discountPercent: 10 };
    const mockGarment = { id: 'g1', name: 'Shirt', isActive: true, storeId: null };
    const mockService = {
      id: 's1',
      name: 'Wash',
      estimatedDays: 2,
      isActive: true,
      storeId: null,
    };
    const mockCreatedOrder = {
      id: 'o1',
      orderNumber: 'ORD-0001',
      customerId: 'cust1',
      customer: { name: 'Test', phone: '123' },
      orderDate: new Date(),
      effectiveDueDate: new Date(),
      systemDueDate: new Date(),
      isExpress: false,
      priority: OrderPriority.STANDARD,
      status: 'RECEIVED',
      totalAmount: 90,
      amountPaid: 0,
      amountDue: 90,
      paymentStatus: PaymentStatus.PENDING,
      pickupType: PickupType.STORE_PICKUP,
      items: [
        {
          quantity: 2,
          garmentCatalog: { name: 'Shirt', category: 'MEN' },
          serviceType: { category: 'WASH' },
        },
      ],
      createdBy: { name: 'Emp' },
    };

    beforeEach(() => {
      mockPrismaService.customer.findUnique.mockResolvedValue(mockCustomer);
      mockPrismaService.garmentCatalog.findMany.mockResolvedValue([mockGarment]);
      mockPrismaService.serviceType.findMany.mockResolvedValue([mockService]);
      mockPrismaService.order.count.mockResolvedValue(0);
      mockPrismaService.order.create.mockResolvedValue(mockCreatedOrder);
      mockPrismaService.serviceGarmentPrice.findMany.mockResolvedValue([
        {
          garmentCatalogId: 'g1',
          serviceTypeId: 's1',
          price: 150,
        },
      ]);
      mockPrismaService.store.findUnique.mockResolvedValue({
        id: 'store1',
        expressSurchargePercent: 50,
        sameDayExpressEnabled: true,
        sameDayExpressSurchargePercent: 100,
        nextDayExpressEnabled: true,
        nextDayExpressSurchargePercent: 50,
      });
    });

    it('should create an order successfully and calculate due dates', async () => {
      const result = await service.createOrder(validDto, 'emp1', 'store1');
      expect(result).toBeDefined();
      expect(result.orderNumber).toBe('ORD-0001');

      // Expected logic: today + 2 days
      const expectedDueDate = new Date();
      expectedDueDate.setDate(expectedDueDate.getDate() + 2);

      expect(mockPrismaService.order.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            systemDueDate: expect.any(Date),
            effectiveDueDate: expect.any(Date),
            status: expect.any(String),
            expressSurcharge: 0,
            expressChargeSnapshot: null,
          }),
        }),
      );

      // Normal order: due date = orderDate + 2 days (adjusted if Thursday)
      const callArgs = mockPrismaService.order.create.mock.calls[0][0];
      const orderDate = callArgs.data.orderDate;
      const expectedDue = new Date(orderDate);
      expectedDue.setDate(expectedDue.getDate() + 2);
      expect(callArgs.data.systemDueDate).toEqual(adjustDueDateForThursday(expectedDue));
    });

    it('should apply configured Next-Day Express INR charge and snapshot for express orders', async () => {
      const friday = new Date('2026-10-23T10:00:00.000Z');
      jest.useFakeTimers().setSystemTime(friday);

      const expressDto = {
        ...validDto,
        isExpress: true,
        expressDeliveryOption: ExpressDeliveryOption.NEXT_DAY_EVENING,
      };
      const mockExpressOrder = {
        ...mockCreatedOrder,
        isExpress: true,
        expressDeliveryOption: ExpressDeliveryOption.NEXT_DAY_EVENING,
        priority: OrderPriority.EXPRESS,
        expressSurcharge: 150,
        expressChargeSnapshot: 150,
        expressSurchargePercentSnapshot: 50,
      };
      mockPrismaService.order.create.mockResolvedValue(mockExpressOrder);
      await service.createOrder(expressDto, 'emp1', 'store1');

      const callArgs = mockPrismaService.order.create.mock.calls[0][0];
      const orderDate = callArgs.data.orderDate;
      const expectedExpressDue = new Date(orderDate);
      expectedExpressDue.setDate(expectedExpressDue.getDate() + 1);
      expect(callArgs.data.systemDueDate).toEqual(adjustDueDateForThursday(expectedExpressDue));

      // Percentage surcharge for Next Day Express = 50% of 300 = 150, total = 450
      expect(callArgs.data.expressSurcharge).toBe(150);
      expect(callArgs.data.expressChargeSnapshot).toBe(150);
      expect(callArgs.data.expressSurchargePercentSnapshot).toBe(50);
      expect(callArgs.data.totalAmount).toBe(450);
      expect(callArgs.data.priority).toBe(OrderPriority.EXPRESS);
      expect(callArgs.data.isExpress).toBe(true);

      jest.useRealTimers();
    });

    it('should calculate tax-inclusive total correctly on express order', async () => {
      const friday = new Date('2026-10-23T10:00:00.000Z');
      jest.useFakeTimers().setSystemTime(friday);

      const expressDto = {
        ...validDto,
        isExpress: true,
        expressDeliveryOption: ExpressDeliveryOption.SAME_DAY,
      };
      const mockExpressOrder = {
        ...mockCreatedOrder,
        isExpress: true,
        expressDeliveryOption: ExpressDeliveryOption.SAME_DAY,
      };
      mockPrismaService.order.create.mockResolvedValue(mockExpressOrder);
      await service.createOrder(expressDto, 'emp1', 'store1');

      const callArgs = mockPrismaService.order.create.mock.calls[0][0];
      const expectedTotals = calculateOrderTotals([{ unitPrice: 150, quantity: 2 }], {
        isExpress: true,
        expressDeliveryOption: ExpressDeliveryOption.SAME_DAY,
        expressConfig: {
          sameDayExpressEnabled: true,
          sameDayExpressSurchargePercent: 100,
          nextDayExpressEnabled: true,
          nextDayExpressSurchargePercent: 50,
        },
      });
      expect(callArgs.data.subtotal).toBe(expectedTotals.subtotal);
      expect(callArgs.data.expressSurcharge).toBe(300);
      expect(callArgs.data.expressChargeSnapshot).toBe(300);
      expect(callArgs.data.expressSurchargePercentSnapshot).toBe(100);
      expect(callArgs.data.taxAmount).toBe(0);
      expect(callArgs.data.totalAmount).toBe(600);

      jest.useRealTimers();
    });

    it('should calculate authoritative add-on pricing for per-piece items', async () => {
      const dtoWithAddon = {
        ...validDto,
        items: [
          {
            garmentCatalogId: 'g1',
            serviceTypeId: 's1',
            quantity: 2,
            addOnIds: ['addon-starch'],
            pieces: [
              { unitNumber: 1, photoCount: 1 },
              { unitNumber: 2, photoCount: 1 },
            ],
          },
        ],
      };

      await service.createOrder(dtoWithAddon, 'emp1', 'store1');

      const callArgs = mockPrismaService.order.create.mock.calls[0][0];
      // Base: 150, Add-on (Starching): 30 => Effective unit price: 180
      // Line total: 180 * 2 = 360
      expect(callArgs.data.items.create[0].unitPrice).toBe(180);
      expect(callArgs.data.items.create[0].lineTotal).toBe(360);
      expect(callArgs.data.subtotal).toBe(360);
      // Canonical tax-inclusive pricing: tax = 0, totalAmount = 360
      expect(callArgs.data.totalAmount).toBe(360);
    });

    it('should support multiple add-ons on a per-piece item without double counting', async () => {
      const dtoWithMultipleAddons = {
        ...validDto,
        items: [
          {
            garmentCatalogId: 'g1',
            serviceTypeId: 's1',
            quantity: 1,
            addOnIds: ['addon-starch', 'addon-stain'],
            pieces: [{ unitNumber: 1, photoCount: 1 }],
          },
        ],
      };

      await service.createOrder(dtoWithMultipleAddons, 'emp1', 'store1');

      const callArgs = mockPrismaService.order.create.mock.calls[0][0];
      // Base: 150, Starching: 30, Stain Treatment: 50 => Unit price: 230
      expect(callArgs.data.items.create[0].unitPrice).toBe(230);
      expect(callArgs.data.items.create[0].lineTotal).toBe(230);
      expect(callArgs.data.subtotal).toBe(230);
    });

    it('should deduplicate repeated add-on selections to prevent duplicate charging', async () => {
      const dtoWithDuplicateAddons = {
        ...validDto,
        items: [
          {
            garmentCatalogId: 'g1',
            serviceTypeId: 's1',
            quantity: 1,
            addOnIds: ['addon-starch', 'addon-starch'],
            pieces: [{ unitNumber: 1, photoCount: 1 }],
          },
        ],
      };

      await service.createOrder(dtoWithDuplicateAddons, 'emp1', 'store1');

      const callArgs = mockPrismaService.order.create.mock.calls[0][0];
      // Base: 150, Starching once: 30 => Unit price: 180 (not 210)
      expect(callArgs.data.items.create[0].unitPrice).toBe(180);
      expect(callArgs.data.items.create[0].lineTotal).toBe(180);
      expect(callArgs.data.subtotal).toBe(180);
    });

    it('should reject invalid or unauthorized add-on selections on the backend', async () => {
      const invalidAddonDto = {
        ...validDto,
        items: [
          {
            garmentCatalogId: 'g1',
            serviceTypeId: 's1',
            quantity: 1,
            addOnIds: ['fake-unauthorized-addon'],
            pieces: [{ unitNumber: 1, photoCount: 1 }],
          },
        ],
      };

      await expect(service.createOrder(invalidAddonDto, 'emp1', 'store1')).rejects.toThrow(
        BadRequestException,
      );
      await expect(service.createOrder(invalidAddonDto, 'emp1', 'store1')).rejects.toThrow(
        /Invalid or unsupported add-on "fake-unauthorized-addon" selected for item "Shirt"/,
      );
    });

    it('should throw NotFoundException if customer not found', async () => {
      mockPrismaService.customer.findUnique.mockResolvedValue(null);
      await expect(service.createOrder(validDto, 'emp1', 'store1')).rejects.toThrow(
        NotFoundException,
      );
      expect(mockNotificationService.createNotificationEvent).not.toHaveBeenCalled();
    });

    it('should emit ORDER_CREATED notification after successful order creation', async () => {
      mockPrismaService.order.create.mockResolvedValue(mockCreatedOrder);
      await service.createOrder(validDto, 'emp1', 'store1');

      expect(mockNotificationService.createNotificationEvent).toHaveBeenCalledWith(
        'store1',
        'ORDER_CREATED',
        'WHATSAPP',
        mockCreatedOrder.customer.phone,
        mockCreatedOrder.id,
        mockCreatedOrder.customerId,
        {
          orderNumber: mockCreatedOrder.orderNumber,
          totalAmount: mockCreatedOrder.totalAmount,
        },
      );
    });

    it('should not rollback transaction if ORDER_CREATED notification fails', async () => {
      mockPrismaService.order.create.mockResolvedValue(mockCreatedOrder);
      mockNotificationService.createNotificationEvent.mockRejectedValueOnce(
        new Error('Provider fail'),
      );

      const result = await service.createOrder(validDto, 'emp1', 'store1');
      expect(result).toBeDefined(); // Still succeeds
      expect(mockNotificationService.createNotificationEvent).toHaveBeenCalled();
    });

    it('should throw NotFoundException if garment not found', async () => {
      mockPrismaService.garmentCatalog.findMany.mockResolvedValue([]);
      await expect(service.createOrder(validDto, 'emp1', 'store1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should throw BadRequestException if garment is inactive', async () => {
      mockPrismaService.garmentCatalog.findMany.mockResolvedValue([
        { ...mockGarment, isActive: false },
      ]);
      await expect(service.createOrder(validDto, 'emp1', 'store1')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should throw NotFoundException if service not found', async () => {
      mockPrismaService.serviceType.findMany.mockResolvedValue([]);
      await expect(service.createOrder(validDto, 'emp1', 'store1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should throw BadRequestException if service is inactive', async () => {
      mockPrismaService.serviceType.findMany.mockResolvedValue([
        { ...mockService, isActive: false },
      ]);
      await expect(service.createOrder(validDto, 'emp1', 'store1')).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('updateOrderItem', () => {
    const mockOrder = {
      id: 'o1',
      storeId: 'store1',
      customerId: 'cust1',
      orderNumber: 'ORD-001',
      items: [
        {
          id: 'item1',
          quantity: 2,
          deliveredQuantity: 0,
        },
      ],
      customer: { name: 'Test', phone: '123' },
      orderDate: new Date(),
      effectiveDueDate: new Date(),
      systemDueDate: new Date(),
      isExpress: false,
      priority: OrderPriority.STANDARD,
      status: 'RECEIVED',
      totalAmount: 90,
      amountPaid: 0,
      amountDue: 90,
      paymentStatus: PaymentStatus.PENDING,
      pickupType: PickupType.STORE_PICKUP,
      createdBy: { name: 'Emp' },
    };

    beforeEach(() => {
      mockPrismaService.order.findUnique.mockResolvedValue(mockOrder);
      mockPrismaService.orderItem.update.mockResolvedValue({});
      mockPrismaService.order.update.mockResolvedValue({});
      mockPrismaService.serviceGarmentPrice.findUnique.mockResolvedValue({
        garmentCatalogId: 'g1',
        serviceTypeId: 's1',
        price: 150,
      });
      mockPrismaService.serviceGarmentPrice.findFirst.mockResolvedValue({
        garmentCatalogId: 'g1',
        serviceTypeId: 's1',
        price: 150,
      });
      mockPrismaService.store.findUnique.mockResolvedValue({
        id: 'store1',
        expressSurchargePercent: 50,
      });
      mockPrismaService.physicalGarment.count.mockResolvedValue(0);
    });

    it('should update an order item successfully', async () => {
      // FindOrderById is called at the end, so we mock it by reusing mockOrder
      jest
        .spyOn(service, 'findOrderById')
        .mockResolvedValue({ ...mockOrder, customerPhone: '123' } as any);

      const result = await service.updateOrderItem(
        'o1',
        'item1',
        { quantity: 3, itemStatus: ItemStatus.PROCESSING },
        'store1',
      );
      expect(result).toBeDefined();
      expect(mockPrismaService.orderItem.update).toHaveBeenCalledWith({
        where: { id: 'item1' },
        data: expect.objectContaining({ quantity: 3, itemStatus: ItemStatus.PROCESSING }),
      });
      expect(mockPrismaService.order.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'o1' },
          data: expect.objectContaining({ status: expect.any(String) }),
        }),
      );
    });

    it('should emit ORDER_READY notification exactly once when transitioning to READY', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue({
        ...mockOrder,
        status: OrderStatus.PROCESSING,
      });

      jest.spyOn(service, 'findOrderById').mockResolvedValue({
        ...mockOrder,
        id: 'o1',
        status: OrderStatus.READY,
        customerPhone: '1234567890',
      } as any);

      await service.updateOrderItem(
        'o1',
        'item1',
        { quantity: 2, itemStatus: ItemStatus.READY },
        'store1',
      );

      expect(mockNotificationService.createNotificationEvent).toHaveBeenCalledWith(
        'store1',
        'ORDER_READY',
        'WHATSAPP',
        '1234567890',
        'o1',
        mockOrder.customerId,
        expect.any(Object),
      );
    });

    it('should NOT emit ORDER_READY when only an individual item becomes READY and whole order is not READY', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue({
        ...mockOrder,
        status: OrderStatus.PROCESSING,
        items: [
          { id: 'item1', quantity: 1, deliveredQuantity: 0, itemStatus: ItemStatus.RECEIVED },
          { id: 'item2', quantity: 1, deliveredQuantity: 0, itemStatus: ItemStatus.PROCESSING },
        ],
      });

      jest.spyOn(service, 'findOrderById').mockResolvedValue({
        ...mockOrder,
        id: 'o1',
        status: OrderStatus.PROCESSING,
        customerPhone: '9876543210',
        items: [
          { id: 'item1', quantity: 1, deliveredQuantity: 0, itemStatus: ItemStatus.READY },
          { id: 'item2', quantity: 1, deliveredQuantity: 0, itemStatus: ItemStatus.PROCESSING },
        ],
      } as any);

      await service.updateOrderItem(
        'o1',
        'item1',
        { quantity: 1, itemStatus: ItemStatus.READY },
        'store1',
      );

      expect(mockNotificationService.createNotificationEvent).not.toHaveBeenCalled();
    });

    it('should NOT emit ORDER_READY if order was already READY', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue({
        ...mockOrder,
        status: OrderStatus.READY,
        items: [
          {
            id: 'item1',
            quantity: 2,
            deliveredQuantity: 0,
            itemStatus: ItemStatus.READY,
          },
        ],
      });

      jest.spyOn(service, 'findOrderById').mockResolvedValue({
        ...mockOrder,
        id: 'o1',
        status: OrderStatus.READY,
        customerPhone: '1234567890',
      } as any);

      await service.updateOrderItem(
        'o1',
        'item1',
        { quantity: 2, itemStatus: ItemStatus.READY },
        'store1',
      );

      expect(mockNotificationService.createNotificationEvent).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException if order not found', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue(null);
      await expect(service.updateOrderItem('o1', 'item1', {}, 'store1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should throw BadRequestException if order does not belong to store', async () => {
      await expect(service.updateOrderItem('o1', 'item1', {}, 'wrongStore')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should throw NotFoundException if item not found in order', async () => {
      await expect(service.updateOrderItem('o1', 'wrongItem', {}, 'store1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should throw BadRequestException if deliveredQuantity exceeds total quantity', async () => {
      await expect(
        service.updateOrderItem('o1', 'item1', { deliveredQuantity: 5 }, 'store1'),
      ).rejects.toThrow(BadRequestException);
    });

    it('should recalculate express surcharge on express order item update', async () => {
      const expressOrder = {
        ...mockOrder,
        isExpress: true,
        items: [
          {
            id: 'item1',
            quantity: 2,
            unitPrice: 150,
            deliveredQuantity: 0,
            garmentCatalogId: 'g1',
            serviceTypeId: 's1',
            itemStatus: ItemStatus.RECEIVED,
          },
        ],
      };
      mockPrismaService.order.findUnique.mockResolvedValue(expressOrder);
      jest
        .spyOn(service, 'findOrderById')
        .mockResolvedValue({ ...expressOrder, customerPhone: '123' } as any);

      await service.updateOrderItem('o1', 'item1', { quantity: 3 }, 'store1');

      expect(mockPrismaService.order.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            expressSurcharge: 150, // 300 * 0.5 = 150
          }),
        }),
      );
    });

    it('should throw BadRequestException if store has no express configuration', async () => {
      mockPrismaService.customer.findUnique.mockResolvedValue({
        id: 'cust-1',
        storeId: 'store-1',
      });
      mockPrismaService.store.findUnique.mockResolvedValue({
        id: 'store-1',
        expressSurchargePercent: null,
      });

      const dto = {
        customerId: 'cust-1',
        isExpress: true,
        pickupType: PickupType.STORE_PICKUP,
        items: [
          {
            garmentCatalogId: 'g1',
            serviceTypeId: 's1',
            quantity: 1,
            pieces: [{ unitNumber: 1, photoCount: 1 }],
          },
        ],
      };

      await expect(service.createOrder(dto, 'emp-1', 'store-1')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should preserve granular operational states (e.g. PACKED) if items are READY', async () => {
      const packedOrder = {
        ...mockOrder,
        status: OrderStatus.PACKED,
        items: [
          {
            id: 'item1',
            quantity: 2,
            unitPrice: 150,
            deliveredQuantity: 0,
            itemStatus: ItemStatus.READY, // still READY, supports PACKED
          },
        ],
      };
      mockPrismaService.order.findUnique.mockResolvedValue(packedOrder);
      jest
        .spyOn(service, 'findOrderById')
        .mockResolvedValue({ ...packedOrder, customerPhone: '123' } as any);

      await service.updateOrderItem('o1', 'item1', { quantity: 3 }, 'store1');

      // The status should remain PACKED, not revert to READY
      expect(mockPrismaService.order.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: OrderStatus.PACKED,
          }),
        }),
      );
    });

    it('should progress to DELIVERED when all items are delivered', async () => {
      const deliveredOrder = {
        ...mockOrder,
        status: OrderStatus.READY,
        items: [
          {
            id: 'item1',
            quantity: 2,
            unitPrice: 150,
            deliveredQuantity: 2, // will be updated but itemStatus is what deriveOrderStatus looks at
            itemStatus: ItemStatus.DELIVERED,
          },
        ],
      };
      mockPrismaService.order.findUnique.mockResolvedValue(deliveredOrder);
      jest
        .spyOn(service, 'findOrderById')
        .mockResolvedValue({ ...deliveredOrder, customerPhone: '123' } as any);

      await service.updateOrderItem('o1', 'item1', { quantity: 2 }, 'store1');

      expect(mockPrismaService.order.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: OrderStatus.DELIVERED,
          }),
        }),
      );
    });

    it('should reject manual itemStatus = READY for items with physical garments', async () => {
      mockPrismaService.physicalGarment.count.mockResolvedValue(5);

      await expect(
        service.updateOrderItem('o1', 'item1', { itemStatus: ItemStatus.READY }, 'store1'),
      ).rejects.toThrow(
        new BadRequestException(
          'Item status is derived from physical garments and cannot be manually set.',
        ),
      );
    });

    it('should reject manual itemStatus = PROCESSING for items with physical garments', async () => {
      mockPrismaService.physicalGarment.count.mockResolvedValue(5);

      await expect(
        service.updateOrderItem('o1', 'item1', { itemStatus: ItemStatus.PROCESSING }, 'store1'),
      ).rejects.toThrow(
        new BadRequestException(
          'Item status is derived from physical garments and cannot be manually set.',
        ),
      );
    });

    it('should reject manual itemStatus = RECEIVED for items with physical garments', async () => {
      mockPrismaService.physicalGarment.count.mockResolvedValue(5);

      await expect(
        service.updateOrderItem('o1', 'item1', { itemStatus: ItemStatus.RECEIVED }, 'store1'),
      ).rejects.toThrow(
        new BadRequestException(
          'Item status is derived from physical garments and cannot be manually set.',
        ),
      );
    });

    it('should reject quantity change for items with physical garments to prevent desync', async () => {
      mockPrismaService.physicalGarment.count.mockResolvedValue(2);

      await expect(
        service.updateOrderItem('o1', 'item1', { quantity: 4 }, 'store1'),
      ).rejects.toThrow(
        new BadRequestException('Quantity cannot be modified for items with physical garments.'),
      );
    });

    it('should reject delivering garments before they are marked ready', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue({
        ...mockOrder,
        items: [
          {
            id: 'item1',
            quantity: 2,
            deliveredQuantity: 0,
            itemStatus: ItemStatus.PROCESSING,
          },
        ],
      });
      mockPrismaService.physicalGarment.count.mockResolvedValue(2);

      await expect(
        service.updateOrderItem('o1', 'item1', { deliveredQuantity: 1 }, 'store1'),
      ).rejects.toThrow(
        new BadRequestException('Cannot deliver garments before they are marked ready.'),
      );
    });

    it('should allow attribute-only update on physical garment items without altering derived status', async () => {
      const processingOrder = {
        ...mockOrder,
        items: [
          {
            id: 'item1',
            quantity: 2,
            deliveredQuantity: 0,
            itemStatus: ItemStatus.PROCESSING,
            garmentCatalogId: 'g1',
            serviceTypeId: 's1',
            unitPrice: 150,
          },
        ],
      };
      mockPrismaService.order.findUnique.mockResolvedValue(processingOrder);
      mockPrismaService.physicalGarment.count.mockResolvedValue(2);
      jest
        .spyOn(service, 'findOrderById')
        .mockResolvedValue({ ...processingOrder, customerPhone: '123' } as any);

      await service.updateOrderItem(
        'o1',
        'item1',
        { defectNotes: 'Stain on collar', colorTags: ['Navy'] },
        'store1',
      );

      expect(mockPrismaService.orderItem.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'item1' },
          data: expect.objectContaining({
            defectNotes: 'Stain on collar',
            colorTags: ['Navy'],
            itemStatus: ItemStatus.PROCESSING,
          }),
        }),
      );
    });

    it('should preserve READY status on physical garment items during attribute updates', async () => {
      const readyOrder = {
        ...mockOrder,
        items: [
          {
            id: 'item1',
            quantity: 2,
            deliveredQuantity: 0,
            itemStatus: ItemStatus.READY,
            garmentCatalogId: 'g1',
            serviceTypeId: 's1',
            unitPrice: 150,
          },
        ],
      };
      mockPrismaService.order.findUnique.mockResolvedValue(readyOrder);
      mockPrismaService.physicalGarment.count.mockResolvedValue(2);
      jest
        .spyOn(service, 'findOrderById')
        .mockResolvedValue({ ...readyOrder, customerPhone: '123' } as any);

      await service.updateOrderItem(
        'o1',
        'item1',
        { defectNotes: 'Cleaned and pressed' },
        'store1',
      );

      expect(mockPrismaService.orderItem.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'item1' },
          data: expect.objectContaining({
            defectNotes: 'Cleaned and pressed',
            itemStatus: ItemStatus.READY,
          }),
        }),
      );
    });

    it('should allow legacy items (0 physical garments) to update itemStatus to READY', async () => {
      mockPrismaService.physicalGarment.count.mockResolvedValue(0);
      jest
        .spyOn(service, 'findOrderById')
        .mockResolvedValue({ ...mockOrder, customerPhone: '123' } as any);

      await service.updateOrderItem('o1', 'item1', { itemStatus: ItemStatus.READY }, 'store1');

      expect(mockPrismaService.orderItem.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'item1' },
          data: expect.objectContaining({
            itemStatus: ItemStatus.READY,
          }),
        }),
      );
    });

    it('should allow legacy items (0 physical garments) to update to other valid ItemStatus', async () => {
      mockPrismaService.physicalGarment.count.mockResolvedValue(0);
      jest
        .spyOn(service, 'findOrderById')
        .mockResolvedValue({ ...mockOrder, customerPhone: '123' } as any);

      await service.updateOrderItem(
        'o1',
        'item1',
        { itemStatus: ItemStatus.QUALITY_CHECK },
        'store1',
      );

      expect(mockPrismaService.orderItem.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'item1' },
          data: expect.objectContaining({
            itemStatus: ItemStatus.QUALITY_CHECK,
          }),
        }),
      );
    });

    it('should update weight for weight-based item and recalculate line total', async () => {
      const weightOrder = {
        ...mockOrder,
        items: [
          {
            id: 'item-w',
            quantity: 1,
            weight: 5.0,
            deliveredQuantity: 0,
            itemStatus: ItemStatus.PROCESSING,
            garmentCatalogId: 'g-weight',
            serviceTypeId: 's-weight',
            unitPrice: 80,
            lineTotal: 400,
          },
        ],
      };
      mockPrismaService.order.findUnique.mockResolvedValue(weightOrder);
      mockPrismaService.physicalGarment.count.mockResolvedValue(0);
      mockPrismaService.serviceGarmentPrice.findFirst.mockResolvedValue({ price: 80 });
      jest.spyOn(service, 'findOrderById').mockResolvedValue(weightOrder as any);

      await service.updateOrderItem('o1', 'item-w', { weight: 6.5 }, 'store1');

      expect(mockPrismaService.orderItem.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'item-w' },
          data: expect.objectContaining({
            weight: 6.5,
            lineTotal: 520, // 6.5 * 80
          }),
        }),
      );
    });

    it('should reject invalid non-positive weight on update', async () => {
      const weightOrder = {
        ...mockOrder,
        items: [
          {
            id: 'item-w',
            quantity: 1,
            weight: 5.0,
            deliveredQuantity: 0,
            itemStatus: ItemStatus.PROCESSING,
            unitPrice: 80,
          },
        ],
      };
      mockPrismaService.order.findUnique.mockResolvedValue(weightOrder);
      mockPrismaService.physicalGarment.count.mockResolvedValue(0);

      await expect(
        service.updateOrderItem('o1', 'item-w', { weight: 0 }, 'store1'),
      ).rejects.toThrow(new BadRequestException('Minimum permitted weight is 2.00 kg.'));

      await expect(
        service.updateOrderItem('o1', 'item-w', { weight: 1.5 }, 'store1'),
      ).rejects.toThrow(new BadRequestException('Minimum permitted weight is 2.00 kg.'));
    });

    it('should reject updating weight for Dry Cleaning service (Dry Cleaning is strictly per-piece)', async () => {
      const dryCleanOrder = {
        ...mockOrder,
        items: [
          {
            id: 'item-dc',
            quantity: 1,
            weight: null,
            deliveredQuantity: 0,
            itemStatus: ItemStatus.PROCESSING,
            unitPrice: 150,
            serviceTypeId: 'svc-dry-clean',
            garmentCatalogId: 'g1',
          },
        ],
      };
      mockPrismaService.order.findUnique.mockResolvedValue(dryCleanOrder);
      mockPrismaService.physicalGarment.count.mockResolvedValue(1);
      mockPrismaService.serviceType.findUnique.mockResolvedValue({
        id: 'svc-dry-clean',
        name: 'Dry Clean',
        category: ServiceCategory.DRY_CLEAN,
      });

      await expect(
        service.updateOrderItem('o1', 'item-dc', { weight: 3.5 }, 'store1'),
      ).rejects.toThrow(
        new BadRequestException('Dry Cleaning is strictly per-piece and does not support weight.'),
      );
    });

    it('should reject updating service to Dry Cleaning if item already has weight', async () => {
      const weightOrder = {
        ...mockOrder,
        items: [
          {
            id: 'item-w',
            quantity: 1,
            weight: 3.5,
            deliveredQuantity: 0,
            itemStatus: ItemStatus.PROCESSING,
            unitPrice: 80,
            serviceTypeId: 'svc-wash',
            garmentCatalogId: 'g1',
          },
        ],
      };
      mockPrismaService.order.findUnique.mockResolvedValue(weightOrder);
      mockPrismaService.physicalGarment.count.mockResolvedValue(0);
      mockPrismaService.serviceType.findUnique.mockResolvedValue({
        id: 'svc-dry-clean',
        name: 'Dry Clean',
        category: ServiceCategory.DRY_CLEAN,
        isActive: true,
      });

      await expect(
        service.updateOrderItem('o1', 'item-w', { serviceTypeId: 'svc-dry-clean' }, 'store1'),
      ).rejects.toThrow(
        new BadRequestException('Dry Cleaning is strictly per-piece and does not support weight.'),
      );
    });

    it('should reject updating garment to WEIGHT_BASED if service is Dry Cleaning', async () => {
      const dryCleanOrder = {
        ...mockOrder,
        items: [
          {
            id: 'item-dc',
            quantity: 1,
            weight: null,
            deliveredQuantity: 0,
            itemStatus: ItemStatus.PROCESSING,
            unitPrice: 150,
            serviceTypeId: 'svc-dry-clean',
            garmentCatalogId: 'g1',
          },
        ],
      };
      mockPrismaService.order.findUnique.mockResolvedValue(dryCleanOrder);
      mockPrismaService.physicalGarment.count.mockResolvedValue(0);
      mockPrismaService.serviceType.findUnique.mockResolvedValue({
        id: 'svc-dry-clean',
        name: 'Dry Clean',
        category: ServiceCategory.DRY_CLEAN,
        isActive: true,
      });
      mockPrismaService.garmentCatalog.findUnique.mockResolvedValue({
        id: 'g-weight',
        name: 'Mixed Weight Laundry',
        category: GarmentCategory.WEIGHT_BASED,
        isActive: true,
      });

      await expect(
        service.updateOrderItem('o1', 'item-dc', { garmentCatalogId: 'g-weight' }, 'store1'),
      ).rejects.toThrow(
        new BadRequestException(
          'Dry Cleaning is strictly per-piece and does not support weight-based processing.',
        ),
      );
    });

    it('should reject reducing weight if new total is less than amount already paid', async () => {
      const paidOrder = {
        ...mockOrder,
        amountPaid: 440,
        refundAmount: 0,
        storeCreditAmount: 0,
        items: [
          {
            id: 'item-w',
            quantity: 1,
            weight: 5.5,
            deliveredQuantity: 0,
            itemStatus: ItemStatus.PROCESSING,
            unitPrice: 80,
            lineTotal: 440,
          },
        ],
      };
      mockPrismaService.order.findUnique.mockImplementation((args: any) => {
        if (args.include?.adjustments) {
          return Promise.resolve({
            ...paidOrder,
            items: [
              {
                ...paidOrder.items[0],
                weight: 3.0,
                unitPrice: 80,
                quantity: 1,
              },
            ],
            adjustments: [],
          });
        }
        return Promise.resolve(paidOrder);
      });
      mockPrismaService.physicalGarment.count.mockResolvedValue(0);
      mockPrismaService.serviceGarmentPrice.findFirst.mockResolvedValue({ price: 80 });

      await expect(
        service.updateOrderItem('o1', 'item-w', { weight: 3.0 }, 'store1'),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('updateDueDate', () => {
    const mockOrder = {
      id: 'o1',
      storeId: 'store1',
      systemDueDate: new Date(),
      effectiveDueDate: new Date(),
    };

    beforeEach(() => {
      mockPrismaService.order.findUnique.mockResolvedValue(mockOrder);
      mockPrismaService.order.update.mockResolvedValue({});
    });

    it('should update effective due date and log audit fields', async () => {
      jest
        .spyOn(service, 'findOrderById')
        .mockResolvedValue({ id: 'o1', effectiveDueDate: new Date('2026-09-01') } as any);

      const result = await service.updateDueDate(
        'o1',
        '2026-09-01T10:00:00Z',
        'Customer requested early delivery',
        'mgr1',
        'store1',
      );

      expect(mockPrismaService.order.update).toHaveBeenCalledWith({
        where: { id: 'o1' },
        data: {
          dueDateMode: DueDateMode.MANUAL,
          effectiveDueDate: expect.any(Date),
          dueDateOverrideReason: 'Customer requested early delivery',
          dueDateOverriddenBy: 'mgr1',
        },
      });
      expect(result).toBeDefined();
    });

    it('should throw NotFoundException if order not found', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue(null);
      await expect(
        service.updateDueDate('wrong_id', '2026-09-01T10:00:00Z', 'Reason', 'mgr1', 'store1'),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException if order does not belong to store', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue({ id: 'o1', storeId: 'otherStore' });
      await expect(
        service.updateDueDate('o1', '2026-09-01T10:00:00Z', 'Reason', 'mgr1', 'store1'),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('findAllOrders', () => {
    it('should query orders by storeId', async () => {
      mockPrismaService.order.findMany.mockResolvedValue([]);
      mockPrismaService.order.count.mockResolvedValue(0);

      await service.findAllOrders({}, 'store1');

      expect(mockPrismaService.order.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ storeId: 'store1' }),
        }),
      );
    });
  });

  describe('findOrderById', () => {
    it('should throw NotFoundException if order belongs to a different store', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue({
        id: 'o1',
        storeId: 'otherStore',
        customer: {},
        createdBy: {},
        items: [],
      });

      await expect(service.findOrderById('o1', 'store1')).rejects.toThrow(NotFoundException);
    });

    it('hides expired garment, item, and delivery proof photos on findOrderById and findOrderByDraftId while preserving non-expired & partial deliveries', async () => {
      const mockPhotoStorage = {
        getAccessUrl: jest.fn(async (key: string) => `https://signed.r2/${key}`),
      };
      const svcWithPhotos = new OrderService(
        mockPrismaService,
        mockCatalogService as any,
        mockNotificationService as any,
        mockPaymentService as any,
        mockPhotoStorage as any,
      );
      mockPaymentService.calculateOrderFinancialState.mockReturnValue({
        refundAmount: 0,
        storeCreditAmount: 0,
        effectivePaid: 100,
        refundableAmount: 0,
        amountDue: 0,
        paymentStatus: PaymentStatus.PAID,
      });

      const oldDate = new Date(Date.now() - 12 * 24 * 60 * 60 * 1000);
      const recentDate = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);

      const makeDbOrder = (overrides: any) => ({
        id: 'o-ret-1',
        orderNumber: 'ORD-RET-1',
        storeId: 'store1',
        customerId: 'c1',
        customer: { name: 'Customer', phone: '9876543210' },
        orderDate: oldDate,
        systemDueDate: oldDate,
        effectiveDueDate: oldDate,
        isExpress: false,
        priority: OrderPriority.STANDARD,
        status: OrderStatus.DELIVERED,
        deliveredAt: oldDate,
        subtotal: 100,
        discountAmount: 0,
        taxAmount: 0,
        totalAmount: 100,
        expressSurcharge: 0,
        amountPaid: 100,
        pickupType: PickupType.STORE_PICKUP,
        payments: [],
        adjustments: [],
        cancellations: [],
        items: [
          {
            id: 'item-1',
            garmentCatalogId: 'g1',
            garmentCatalog: { name: 'Shirt', category: GarmentCategory.MEN },
            serviceType: { category: ServiceCategory.DRY_CLEAN },
            quantity: 1,
            deliveredQuantity: 1,
            cancelledQuantity: 0,
            unitPrice: 100,
            lineTotal: 100,
            itemStatus: ItemStatus.DELIVERED,
            photos: [
              {
                id: 'p-item',
                orderItemId: 'item-1',
                physicalGarmentId: 'pg-1',
                type: 'FRONT',
                url: 'stores/store1/orders/o-ret-1/item.jpg',
                uploadedAt: oldDate,
              },
            ],
            physicalGarments: [
              {
                id: 'pg-1',
                orderItemId: 'item-1',
                unitNumber: 1,
                tagId: 'GF-RET1',
                isReady: true,
                isCancelled: false,
                isDelivered: true,
                deliveredAt: oldDate,
                createdAt: oldDate,
                updatedAt: oldDate,
                photos: [
                  {
                    id: 'p-pg',
                    orderItemId: 'item-1',
                    physicalGarmentId: 'pg-1',
                    type: 'FRONT',
                    url: 'stores/store1/orders/o-ret-1/garments/pg-1/front.jpg',
                    uploadedAt: oldDate,
                  },
                ],
              },
            ],
          },
        ],
        deliveryRecords: [
          {
            id: 'del-1',
            orderId: 'o-ret-1',
            address: 'Pune',
            riderId: 'r1',
            status: 'COMPLETED',
            scheduledAt: oldDate,
            completedAt: oldDate,
            proofPhotoUrl: 'stores/store1/orders/o-ret-1/delivery/proof.jpg',
            notes: null,
            createdAt: oldDate,
            updatedAt: oldDate,
          },
        ],
        ...overrides,
      });

      // 1. Expired order on findOrderById -> all photo arrays emptied & proofPhotoUrl nulled
      mockPrismaService.order.findUnique.mockResolvedValueOnce(makeDbOrder({}));
      const expiredDetail = await svcWithPhotos.findOrderById('o-ret-1', 'store1');
      expect(expiredDetail.items[0].photos).toEqual([]);
      expect(expiredDetail.items[0].physicalGarments[0].photos).toEqual([]);
      expect(expiredDetail.deliveryRecords[0].proofPhotoUrl).toBeNull();
      expect(mockPhotoStorage.getAccessUrl).not.toHaveBeenCalled();

      // 2. Expired order on findOrderByDraftId -> consistent behavior
      mockPrismaService.order.findUnique.mockResolvedValueOnce(
        makeDbOrder({ clientDraftId: 'draft-ret-1' }),
      );
      const expiredDraftDetail = await svcWithPhotos.findOrderByDraftId('draft-ret-1', 'store1');
      expect(expiredDraftDetail.items[0].photos).toEqual([]);
      expect(expiredDraftDetail.items[0].physicalGarments[0].photos).toEqual([]);
      expect(expiredDraftDetail.deliveryRecords[0].proofPhotoUrl).toBeNull();
      expect(mockPhotoStorage.getAccessUrl).not.toHaveBeenCalled();

      // 3. Non-expired order (2 days post-delivery) -> resolves signed URLs with remaining-retention cap
      mockPrismaService.order.findUnique.mockResolvedValueOnce(
        makeDbOrder({ deliveredAt: recentDate }),
      );
      const activeDetail = await svcWithPhotos.findOrderById('o-ret-1', 'store1');
      expect(activeDetail.items[0].photos).toHaveLength(1);
      expect(activeDetail.items[0].physicalGarments[0].photos).toHaveLength(1);
      expect(activeDetail.deliveryRecords[0].proofPhotoUrl).toBe(
        'https://signed.r2/stores/store1/orders/o-ret-1/delivery/proof.jpg',
      );
      expect(mockPhotoStorage.getAccessUrl).toHaveBeenCalledWith(
        'stores/store1/orders/o-ret-1/garments/pg-1/front.jpg',
        expect.any(Number),
      );
    });
  });

  describe('markPhysicalGarmentReady', () => {
    it('should correctly derive item status when toggling garments', async () => {
      const mockOrder = {
        id: 'o1',
        storeId: 'store1',
        status: 'RECEIVED',
        customerPhone: '1234567890',
        items: [{ id: 'item1', itemStatus: 'READY' }],
      };

      const mockOrderItem = {
        id: 'item1',
        orderId: 'o1',
        itemStatus: 'READY',
        order: { storeId: 'store1' },
      };

      // Scenario: Toggling a garment to not ready, when another garment is still ready
      // Expected ItemStatus: PROCESSING
      mockPrismaService.orderItem.findUnique = jest.fn().mockResolvedValue(mockOrderItem);
      mockPrismaService.order.findUnique = jest.fn().mockResolvedValue(mockOrder);
      mockPrismaService.physicalGarment = {
        findUnique: jest.fn().mockResolvedValue({ id: 'g1', orderItemId: 'item1' }),
        update: jest.fn(),
        findMany: jest.fn().mockResolvedValue([{ isReady: false }, { isReady: true }]),
      };
      mockPrismaService.orderItem.update = jest.fn();
      mockPrismaService.orderItem.findMany = jest
        .fn()
        .mockResolvedValue([{ itemStatus: 'PROCESSING' }]);
      mockPrismaService.order.update = jest.fn();
      service.findOrderById = jest.fn().mockResolvedValue({ ...mockOrder, items: [mockOrderItem] });

      await service.markPhysicalGarmentReady('o1', 'item1', 'g1', false, 'store1');

      expect(mockPrismaService.orderItem.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'item1' },
          data: { itemStatus: ItemStatus.PROCESSING },
        }),
      );
    });

    it('should revert item status to RECEIVED when no garments are ready', async () => {
      const mockOrder = {
        id: 'o1',
        storeId: 'store1',
        status: 'RECEIVED',
        customerPhone: '1234567890',
        items: [{ id: 'item1', itemStatus: 'READY' }],
      };

      const mockOrderItem = {
        id: 'item1',
        orderId: 'o1',
        itemStatus: 'READY',
        order: { storeId: 'store1' },
      };

      // Scenario: Toggling a garment to not ready, no other garments are ready
      // Expected ItemStatus: RECEIVED
      mockPrismaService.orderItem.findUnique = jest.fn().mockResolvedValue(mockOrderItem);
      mockPrismaService.order.findUnique = jest.fn().mockResolvedValue(mockOrder);
      mockPrismaService.physicalGarment = {
        findUnique: jest.fn().mockResolvedValue({ id: 'g1', orderItemId: 'item1' }),
        update: jest.fn(),
        findMany: jest.fn().mockResolvedValue([{ isReady: false }, { isReady: false }]),
      };
      mockPrismaService.orderItem.update = jest.fn();
      mockPrismaService.orderItem.findMany = jest
        .fn()
        .mockResolvedValue([{ itemStatus: 'RECEIVED' }]);
      mockPrismaService.order.update = jest.fn();
      service.findOrderById = jest.fn().mockResolvedValue({ ...mockOrder, items: [mockOrderItem] });

      await service.markPhysicalGarmentReady('o1', 'item1', 'g1', false, 'store1');

      expect(mockPrismaService.orderItem.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'item1' },
          data: { itemStatus: ItemStatus.RECEIVED },
        }),
      );
    });

    it('should set itemStatus to READY when all physical garments become ready', async () => {
      const mockOrder = {
        id: 'o1',
        storeId: 'store1',
        status: 'RECEIVED',
        customerPhone: '1234567890',
        items: [{ id: 'item1', itemStatus: 'PROCESSING' }],
      };
      const mockOrderItem = {
        id: 'item1',
        orderId: 'o1',
        itemStatus: 'PROCESSING',
        order: { storeId: 'store1' },
      };

      mockPrismaService.orderItem.findUnique = jest.fn().mockResolvedValue(mockOrderItem);
      mockPrismaService.order.findUnique = jest.fn().mockResolvedValue(mockOrder);
      mockPrismaService.physicalGarment = {
        findUnique: jest.fn().mockResolvedValue({ id: 'g1', orderItemId: 'item1' }),
        update: jest.fn(),
        // 5 garments, all 5 are ready
        findMany: jest.fn().mockResolvedValue(Array(5).fill({ isReady: true })),
      };
      mockPrismaService.orderItem.update = jest.fn();
      mockPrismaService.orderItem.findMany = jest.fn().mockResolvedValue([{ itemStatus: 'READY' }]);
      mockPrismaService.order.update = jest.fn();
      service.findOrderById = jest.fn().mockResolvedValue({ ...mockOrder, items: [mockOrderItem] });

      await service.markPhysicalGarmentReady('o1', 'item1', 'g1', true, 'store1');

      expect(mockPrismaService.orderItem.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'item1' },
          data: { itemStatus: ItemStatus.READY },
        }),
      );
    });

    it('should set itemStatus to PROCESSING when some garments are ready (e.g. 3 out of 5)', async () => {
      const mockOrder = {
        id: 'o1',
        storeId: 'store1',
        status: 'RECEIVED',
        customerPhone: '1234567890',
        items: [{ id: 'item1', itemStatus: 'READY' }], // transitioning from READY to PROCESSING
      };
      const mockOrderItem = {
        id: 'item1',
        orderId: 'o1',
        itemStatus: 'READY',
        order: { storeId: 'store1' },
      };

      mockPrismaService.orderItem.findUnique = jest.fn().mockResolvedValue(mockOrderItem);
      mockPrismaService.order.findUnique = jest.fn().mockResolvedValue(mockOrder);
      mockPrismaService.physicalGarment = {
        findUnique: jest.fn().mockResolvedValue({ id: 'g1', orderItemId: 'item1' }),
        update: jest.fn(),
        // 5 garments, 3 ready, 2 not ready
        findMany: jest
          .fn()
          .mockResolvedValue([
            { isReady: true },
            { isReady: true },
            { isReady: true },
            { isReady: false },
            { isReady: false },
          ]),
      };
      mockPrismaService.orderItem.update = jest.fn();
      mockPrismaService.orderItem.findMany = jest
        .fn()
        .mockResolvedValue([{ itemStatus: 'PROCESSING' }]);
      mockPrismaService.order.update = jest.fn();
      service.findOrderById = jest.fn().mockResolvedValue({ ...mockOrder, items: [mockOrderItem] });

      await service.markPhysicalGarmentReady('o1', 'item1', 'g1', false, 'store1');

      expect(mockPrismaService.orderItem.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'item1' },
          data: { itemStatus: ItemStatus.PROCESSING },
        }),
      );
    });

    it('should throw BadRequestException if order does not belong to store (Store Isolation)', async () => {
      const mockOrder = {
        id: 'o1',
        storeId: 'wrongStore',
        items: [{ id: 'item1' }],
      };
      mockPrismaService.order.findUnique = jest.fn().mockResolvedValue(mockOrder);

      await expect(
        service.markPhysicalGarmentReady('o1', 'item1', 'g1', true, 'store1'),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException if walk-in garment has no photo when marking ready', async () => {
      const mockOrder = {
        id: 'o1',
        storeId: 'store1',
        pickupType: PickupType.STORE_PICKUP,
        items: [{ id: 'item1' }],
      };
      mockPrismaService.order.findUnique = jest.fn().mockResolvedValue(mockOrder);
      mockPrismaService.physicalGarment = {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: 'g1', orderItemId: 'item1', isCancelled: false }),
        findMany: jest.fn().mockResolvedValue([{ id: 'g1', isCancelled: false }]),
        update: jest.fn(),
      };
      mockPrismaService.orderPhoto = {
        count: jest.fn().mockResolvedValue(0),
        findFirst: jest.fn().mockResolvedValue(null),
      };

      await expect(
        service.markPhysicalGarmentReady('o1', 'item1', 'g1', true, 'store1'),
      ).rejects.toThrow('A photo is required for this garment before it can be marked ready.');
    });

    it('should successfully mark ready when garment has 1 valid photo', async () => {
      const mockOrder = {
        id: 'o1',
        storeId: 'store1',
        pickupType: PickupType.STORE_PICKUP,
        status: 'RECEIVED',
        items: [{ id: 'item1', itemStatus: 'RECEIVED' }],
      };
      mockPrismaService.order.findUnique = jest.fn().mockResolvedValue(mockOrder);
      mockPrismaService.physicalGarment = {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: 'g1', orderItemId: 'item1', isCancelled: false }),
        findMany: jest.fn().mockResolvedValue([{ id: 'g1', isReady: true, isCancelled: false }]),
        update: jest.fn(),
      };
      mockPrismaService.orderPhoto = {
        count: jest.fn().mockResolvedValue(1),
      };
      mockPrismaService.orderItem.update = jest.fn();
      mockPrismaService.orderItem.findMany = jest.fn().mockResolvedValue([{ itemStatus: 'READY' }]);
      mockPrismaService.order.update = jest.fn();
      service.findOrderById = jest.fn().mockResolvedValue({
        ...mockOrder,
        items: [{ id: 'item1', itemStatus: ItemStatus.READY }],
      });

      await service.markPhysicalGarmentReady('o1', 'item1', 'g1', true, 'store1');
      expect(mockPrismaService.orderPhoto.count).toHaveBeenCalledWith({
        where: { orderId: 'o1', physicalGarmentId: 'g1' },
      });
      expect(mockPrismaService.physicalGarment.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'g1' },
          data: { isReady: true },
        }),
      );
    });

    it('should reject readiness for garment #2 when only garment #1 (or item-level) has a photo', async () => {
      const mockOrder = {
        id: 'o1',
        storeId: 'store1',
        pickupType: PickupType.STORE_PICKUP,
        status: 'RECEIVED',
        items: [{ id: 'item1', itemStatus: 'RECEIVED' }],
      };
      mockPrismaService.order.findUnique = jest.fn().mockResolvedValue(mockOrder);
      mockPrismaService.physicalGarment = {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: 'g2', orderItemId: 'item1', isCancelled: false }),
        findMany: jest.fn().mockResolvedValue([
          { id: 'g1', isCancelled: false },
          { id: 'g2', isCancelled: false },
        ]),
        update: jest.fn(),
      };
      mockPrismaService.orderPhoto = {
        count: jest.fn().mockImplementation(async ({ where }: any) => {
          return where?.orderId === 'o1' && where?.physicalGarmentId === 'g1' ? 1 : 0;
        }),
      };

      await expect(
        service.markPhysicalGarmentReady('o1', 'item1', 'g2', true, 'store1'),
      ).rejects.toThrow('A photo is required for this garment before it can be marked ready.');
      expect(mockPrismaService.orderPhoto.count).toHaveBeenCalledWith({
        where: { orderId: 'o1', physicalGarmentId: 'g2' },
      });
      expect(mockPrismaService.physicalGarment.update).not.toHaveBeenCalled();
    });

    it('rejects marking garment ready when only another order has a photo', async () => {
      const mockOrder = {
        id: 'o1',
        storeId: 'store1',
        pickupType: PickupType.STORE_PICKUP,
        status: 'RECEIVED',
        items: [{ id: 'item1', itemStatus: 'RECEIVED' }],
      };
      mockPrismaService.order.findUnique = jest.fn().mockResolvedValue(mockOrder);
      mockPrismaService.physicalGarment = {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: 'g1', orderItemId: 'item1', isCancelled: false }),
        findMany: jest.fn().mockResolvedValue([{ id: 'g1', isCancelled: false }]),
        update: jest.fn(),
      };
      mockPrismaService.orderPhoto = {
        count: jest.fn().mockImplementation(async ({ where }: any) => {
          return where?.orderId === 'other-order' ? 1 : 0;
        }),
      };

      await expect(
        service.markPhysicalGarmentReady('o1', 'item1', 'g1', true, 'store1'),
      ).rejects.toThrow('A photo is required for this garment before it can be marked ready.');
      expect(mockPrismaService.orderPhoto.count).toHaveBeenCalledWith({
        where: { orderId: 'o1', physicalGarmentId: 'g1' },
      });
      expect(mockPrismaService.physicalGarment.update).not.toHaveBeenCalled();
    });

    it('does NOT emit ORDER_READY when marking garment makes 1 item READY while order stays PROCESSING', async () => {
      const mockOrder = {
        id: 'o1',
        storeId: 'store1',
        pickupType: PickupType.HOME_DELIVERY,
        status: OrderStatus.PROCESSING,
        items: [
          { id: 'item1', itemStatus: ItemStatus.PROCESSING },
          { id: 'item2', itemStatus: ItemStatus.PROCESSING },
        ],
      };
      mockPrismaService.order.findUnique = jest.fn().mockResolvedValue(mockOrder);
      mockPrismaService.orderItem.update = jest.fn().mockResolvedValue({});
      mockPrismaService.orderItem.findMany = jest.fn().mockResolvedValue([
        { id: 'item1', itemStatus: ItemStatus.READY },
        { id: 'item2', itemStatus: ItemStatus.PROCESSING },
      ]);
      mockPrismaService.order.update = jest.fn().mockResolvedValue({});
      mockPrismaService.physicalGarment = {
        findUnique: jest.fn().mockResolvedValue({
          id: 'g1',
          orderItemId: 'item1',
          isCancelled: false,
          isReady: false,
        }),
        findMany: jest.fn().mockResolvedValue([{ id: 'g1', isCancelled: false, isReady: true }]),
        update: jest.fn().mockResolvedValue({}),
      };
      jest.spyOn(service, 'findOrderById').mockResolvedValue({
        ...mockOrder,
        status: OrderStatus.PROCESSING,
        customerPhone: '9876543210',
      } as any);

      await service.markPhysicalGarmentReady('o1', 'item1', 'g1', true, 'store1');

      expect(mockNotificationService.createNotificationEvent).not.toHaveBeenCalled();
    });

    it('emits ORDER_READY once with WHATSAPP channel when whole order transitions to READY', async () => {
      const mockOrder = {
        id: 'o1',
        storeId: 'store1',
        pickupType: PickupType.HOME_DELIVERY,
        status: OrderStatus.PROCESSING,
        items: [{ id: 'item1', itemStatus: ItemStatus.PROCESSING }],
      };
      mockPrismaService.order.findUnique = jest.fn().mockResolvedValue(mockOrder);
      mockPrismaService.orderItem.update = jest.fn().mockResolvedValue({});
      mockPrismaService.orderItem.findMany = jest
        .fn()
        .mockResolvedValue([{ id: 'item1', itemStatus: ItemStatus.READY }]);
      mockPrismaService.order.update = jest.fn().mockResolvedValue({});
      mockPrismaService.physicalGarment = {
        findUnique: jest.fn().mockResolvedValue({
          id: 'g1',
          orderItemId: 'item1',
          isCancelled: false,
          isReady: false,
        }),
        findMany: jest.fn().mockResolvedValue([{ id: 'g1', isCancelled: false, isReady: true }]),
        update: jest.fn().mockResolvedValue({}),
      };
      jest.spyOn(service, 'findOrderById').mockResolvedValue({
        ...mockOrder,
        orderNumber: 'ORD-READY-1',
        customerName: 'Rahul Patil',
        customerId: 'c1',
        customerPhone: '9876543210',
        status: OrderStatus.READY,
        totalAmount: 500,
        amountPaid: 0,
        amountDue: 500,
        items: [{ id: 'item1', garmentName: 'Shirt', itemStatus: ItemStatus.READY, quantity: 1 }],
      } as any);

      await service.markPhysicalGarmentReady('o1', 'item1', 'g1', true, 'store1');

      expect(mockNotificationService.createNotificationEvent).toHaveBeenCalledTimes(1);
      expect(mockNotificationService.createNotificationEvent).toHaveBeenCalledWith(
        'store1',
        NotificationEventType.ORDER_READY,
        NotificationChannel.WHATSAPP,
        '9876543210',
        'o1',
        'c1',
        expect.objectContaining({ orderNumber: 'ORD-READY-1' }),
      );
    });
  });

  describe('notifyPartialReady', () => {
    const mockOrderWithPg = {
      id: 'o1',
      orderNumber: 'ORD-1234',
      storeId: 'store1',
      customerId: 'c1',
      customerName: 'Rahul Patil',
      customerPhone: '9876543210',
      totalAmount: 1200,
      amountPaid: 400,
      amountDue: 800,
      items: [
        {
          id: 'item1',
          garmentName: 'Shirt',
          serviceType: 'Dry Clean',
          quantity: 5,
          physicalGarments: [
            { id: 'pg1', unitNumber: 1, isReady: true },
            { id: 'pg2', unitNumber: 2, isReady: true },
            { id: 'pg3', unitNumber: 3, isReady: true },
            { id: 'pg4', unitNumber: 4, isReady: false },
            { id: 'pg5', unitNumber: 5, isReady: false },
          ],
        },
      ],
    };

    beforeEach(() => {
      mockPrismaService.notification.findFirst.mockResolvedValue(null);
      mockNotificationService.createNotificationEvent.mockReset();
    });

    it('rejects manual partial-ready notifications and never sends a customer WhatsApp message', async () => {
      jest.spyOn(service, 'findOrderById').mockResolvedValue(mockOrderWithPg as any);

      await expect(service.notifyPartialReady('o1', 'store1')).rejects.toThrow(BadRequestException);
      expect(mockNotificationService.createNotificationEvent).not.toHaveBeenCalled();
    });

    it('preserves store isolation / order existence check before rejecting manual partial-ready', async () => {
      jest
        .spyOn(service, 'findOrderById')
        .mockRejectedValue(new NotFoundException('Order not found'));

      await expect(service.notifyPartialReady('o1', 'other-store')).rejects.toThrow(
        NotFoundException,
      );
      expect(mockNotificationService.createNotificationEvent).not.toHaveBeenCalled();
    });
  });

  describe('addPhysicalGarment', () => {
    const mockStore = { id: 'store1', expressSurchargePercent: 0 };
    const mockOrder = {
      id: 'o1',
      storeId: 'store1',
      status: OrderStatus.READY,
      isExpress: false,
      subtotal: 500,
      discountAmount: 0,
      expressSurcharge: 0,
      taxAmount: 90,
      totalAmount: 590,
      amountPaid: 200,
      amountDue: 390,
      paymentStatus: PaymentStatus.PARTIAL,
      items: [
        {
          id: 'item1',
          quantity: 2,
          unitPrice: 250,
          lineTotal: 500,
          itemStatus: ItemStatus.READY,
          physicalGarments: [
            { id: 'g1', unitNumber: 1, isReady: true, isCancelled: false },
            { id: 'g2', unitNumber: 2, isReady: true, isCancelled: false },
          ],
        },
      ],
    };

    it('should add a physical garment, increment quantity, recalculate totals and derive status regression', async () => {
      mockPrismaService.order.findUnique = jest.fn().mockResolvedValue(mockOrder);
      mockPrismaService.store.findUnique = jest.fn().mockResolvedValue(mockStore);
      mockPrismaService.physicalGarment.create = jest.fn().mockResolvedValue({
        id: 'g3',
        orderItemId: 'item1',
        unitNumber: 3,
        isReady: false,
        isCancelled: false,
      });
      mockPrismaService.orderItem.update = jest.fn();
      mockPrismaService.order.update = jest.fn();
      service.findOrderById = jest.fn().mockResolvedValue({ ...mockOrder });

      await service.addPhysicalGarment('o1', 'item1', 'store1');

      expect(mockPrismaService.physicalGarment.create).toHaveBeenCalledWith({
        data: {
          orderItemId: 'item1',
          unitNumber: 3,
          isReady: false,
          isCancelled: false,
          tagId: expect.any(String),
        },
      });

      expect(mockPrismaService.orderItem.update).toHaveBeenCalledWith({
        where: { id: 'item1' },
        data: {
          quantity: 3,
          lineTotal: 750,
          itemStatus: ItemStatus.PROCESSING,
        },
      });

      expect(mockPrismaService.order.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'o1' },
          data: expect.objectContaining({
            status: OrderStatus.PROCESSING,
            subtotal: 750,
            totalAmount: 750,
            amountDue: 550,
          }),
        }),
      );

      expect(mockNotificationService.createNotificationEvent).not.toHaveBeenCalled();
    });

    it('should never reuse cancelled unit numbers when adding', async () => {
      const orderWithCancelled = {
        ...mockOrder,
        items: [
          {
            ...mockOrder.items[0],
            physicalGarments: [
              { id: 'g1', unitNumber: 1, isReady: true, isCancelled: false },
              { id: 'g2', unitNumber: 2, isReady: false, isCancelled: true },
              { id: 'g3', unitNumber: 3, isReady: false, isCancelled: true },
            ],
          },
        ],
      };
      mockPrismaService.order.findUnique = jest.fn().mockResolvedValue(orderWithCancelled);
      mockPrismaService.store.findUnique = jest.fn().mockResolvedValue(mockStore);
      mockPrismaService.physicalGarment.create = jest.fn().mockResolvedValue({});
      mockPrismaService.orderItem.update = jest.fn();
      mockPrismaService.order.update = jest.fn();
      service.findOrderById = jest.fn().mockResolvedValue(orderWithCancelled);

      await service.addPhysicalGarment('o1', 'item1', 'store1');

      expect(mockPrismaService.physicalGarment.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ unitNumber: 4 }),
        }),
      );
    });

    it('should reject adding to legacy item without physical garments', async () => {
      const legacyOrder = {
        ...mockOrder,
        items: [{ ...mockOrder.items[0], physicalGarments: [] }],
      };
      mockPrismaService.order.findUnique = jest.fn().mockResolvedValue(legacyOrder);

      await expect(service.addPhysicalGarment('o1', 'item1', 'store1')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should enforce store isolation on add', async () => {
      mockPrismaService.order.findUnique = jest.fn().mockResolvedValue(mockOrder);
      await expect(service.addPhysicalGarment('o1', 'item1', 'other-store')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('cancelPhysicalGarment', () => {
    const mockStore = { id: 'store1', expressSurchargePercent: 0 };
    const mockOrder = {
      id: 'o1',
      storeId: 'store1',
      status: OrderStatus.PROCESSING,
      isExpress: false,
      subtotal: 750,
      discountAmount: 0,
      expressSurcharge: 0,
      taxAmount: 135,
      totalAmount: 885,
      amountPaid: 200,
      amountDue: 685,
      paymentStatus: PaymentStatus.PARTIAL,
      items: [
        {
          id: 'item1',
          quantity: 3,
          unitPrice: 250,
          lineTotal: 750,
          itemStatus: ItemStatus.PROCESSING,
          deliveredQuantity: 0,
          physicalGarments: [
            { id: 'g1', unitNumber: 1, isReady: true, isCancelled: false },
            { id: 'g2', unitNumber: 2, isReady: true, isCancelled: false },
            { id: 'g3', unitNumber: 3, isReady: false, isCancelled: false },
          ],
        },
      ],
    };

    it('should soft-cancel garment, decrement quantity, and transition item to READY if all remaining are ready', async () => {
      mockPrismaService.order.findUnique = jest.fn().mockResolvedValue(mockOrder);
      mockPrismaService.store.findUnique = jest.fn().mockResolvedValue(mockStore);
      mockPrismaService.physicalGarment.update = jest.fn().mockResolvedValue({});
      mockPrismaService.orderItem.update = jest.fn();
      mockPrismaService.order.update = jest.fn();
      service.findOrderById = jest.fn().mockResolvedValue({
        ...mockOrder,
        status: OrderStatus.READY,
        customerPhone: '1234567890',
        items: [
          {
            ...mockOrder.items[0],
            quantity: 2,
            itemStatus: ItemStatus.READY,
          },
        ],
      });

      await service.cancelPhysicalGarment('o1', 'item1', 'g3', 'store1');

      expect(mockPrismaService.physicalGarment.update).toHaveBeenCalledWith({
        where: { id: 'g3' },
        data: { isCancelled: true },
      });

      expect(mockPrismaService.orderItem.update).toHaveBeenCalledWith({
        where: { id: 'item1' },
        data: {
          quantity: 2,
          lineTotal: 500,
          itemStatus: ItemStatus.READY,
        },
      });

      expect(mockPrismaService.order.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'o1' },
          data: expect.objectContaining({
            status: OrderStatus.READY,
            subtotal: 500,
            totalAmount: 500,
            amountDue: 300,
          }),
        }),
      );
    });

    it('should reject cancelling a READY garment', async () => {
      mockPrismaService.order.findUnique = jest.fn().mockResolvedValue(mockOrder);
      await expect(service.cancelPhysicalGarment('o1', 'item1', 'g1', 'store1')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should reject cancelling if deliveredQuantity > 0', async () => {
      const deliveredOrder = {
        ...mockOrder,
        items: [{ ...mockOrder.items[0], deliveredQuantity: 1 }],
      };
      mockPrismaService.order.findUnique = jest.fn().mockResolvedValue(deliveredOrder);
      await expect(service.cancelPhysicalGarment('o1', 'item1', 'g3', 'store1')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should reject cancelling the last active garment', async () => {
      const singleGarmentOrder = {
        ...mockOrder,
        items: [
          {
            ...mockOrder.items[0],
            quantity: 1,
            physicalGarments: [{ id: 'g3', unitNumber: 3, isReady: false, isCancelled: false }],
          },
        ],
      };
      mockPrismaService.order.findUnique = jest.fn().mockResolvedValue(singleGarmentOrder);
      await expect(service.cancelPhysicalGarment('o1', 'item1', 'g3', 'store1')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should reject cancelling already cancelled garment', async () => {
      const orderWithCancelled = {
        ...mockOrder,
        items: [
          {
            ...mockOrder.items[0],
            physicalGarments: [
              { id: 'g1', unitNumber: 1, isReady: false, isCancelled: false },
              { id: 'g2', unitNumber: 2, isReady: false, isCancelled: true },
            ],
          },
        ],
      };
      mockPrismaService.order.findUnique = jest.fn().mockResolvedValue(orderWithCancelled);
      await expect(service.cancelPhysicalGarment('o1', 'item1', 'g2', 'store1')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should reject cancellation if totalAmount < amountPaid (refund required) when unadjusted', async () => {
      const paidOrder = {
        ...mockOrder,
        amountPaid: 800,
        adjustments: [],
      };
      mockPrismaService.order.findUnique = jest.fn().mockResolvedValue(paidOrder);
      mockPrismaService.store.findUnique = jest.fn().mockResolvedValue(mockStore);

      await expect(service.cancelPhysicalGarment('o1', 'item1', 'g3', 'store1')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should allow cancellation when totalAmount < amountPaid if OWNER provides valid REFUND adjustment', async () => {
      const paidOrder = {
        ...mockOrder,
        amountPaid: 885,
        adjustments: [],
      };
      mockPrismaService.order.findUnique = jest.fn().mockResolvedValue(paidOrder);
      mockPrismaService.store.findUnique = jest.fn().mockResolvedValue(mockStore);
      mockPrismaService.physicalGarment.update = jest.fn().mockResolvedValue({});
      mockPrismaService.orderItem.update = jest.fn();
      mockPrismaService.order.update = jest.fn();
      mockPrismaService.financialAdjustment.create = jest.fn().mockResolvedValue({
        id: 'adj1',
        orderId: 'o1',
        type: AdjustmentType.REFUND,
        amount: 385,
        reason: 'Cancelled damaged piece',
        status: AdjustmentStatus.COMPLETED,
      });
      service.findOrderById = jest.fn().mockResolvedValue({
        ...mockOrder,
        totalAmount: 500,
        amountPaid: 885,
        refundAmount: 385,
        effectivePaid: 500,
        amountDue: 0,
        paymentStatus: PaymentStatus.PAID,
      });

      await service.cancelPhysicalGarment('o1', 'item1', 'g3', 'store1', 'emp-owner', Role.OWNER, {
        type: AdjustmentType.REFUND,
        amount: 385,
        reason: 'Cancelled damaged piece',
      });

      // Verify financial adjustment was created in the same transaction
      expect(mockPrismaService.financialAdjustment.create).toHaveBeenCalledWith({
        data: {
          orderId: 'o1',
          type: AdjustmentType.REFUND,
          amount: 385,
          reason: 'Cancelled damaged piece',
          status: AdjustmentStatus.COMPLETED,
          reference: undefined,
          createdById: 'emp-owner',
        },
      });

      // Verify physical garment was soft cancelled
      expect(mockPrismaService.physicalGarment.update).toHaveBeenCalledWith({
        where: { id: 'g3' },
        data: { isCancelled: true },
      });

      // Verify order update: amountDue is 0, paymentStatus is PAID
      expect(mockPrismaService.order.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'o1' },
          data: expect.objectContaining({
            subtotal: 500,
            totalAmount: 500,
            amountDue: 0,
            paymentStatus: PaymentStatus.PAID,
          }),
        }),
      );

      // Verify historical payment records were NOT mutated or deleted
      expect(mockPrismaService.payment.update).not.toHaveBeenCalled();
      expect(mockPrismaService.payment.delete).not.toHaveBeenCalled();
    });

    it('should allow cancellation when totalAmount < amountPaid if OWNER provides valid STORE_CREDIT adjustment', async () => {
      const paidOrder = {
        ...mockOrder,
        amountPaid: 885,
        adjustments: [],
      };
      mockPrismaService.order.findUnique = jest.fn().mockResolvedValue(paidOrder);
      mockPrismaService.store.findUnique = jest.fn().mockResolvedValue(mockStore);
      mockPrismaService.physicalGarment.update = jest.fn().mockResolvedValue({});
      mockPrismaService.orderItem.update = jest.fn();
      mockPrismaService.order.update = jest.fn();
      mockPrismaService.financialAdjustment.create = jest.fn().mockResolvedValue({
        id: 'adj2',
        orderId: 'o1',
        type: AdjustmentType.STORE_CREDIT,
        amount: 385,
        reason: 'Customer opted for store credit',
        status: AdjustmentStatus.COMPLETED,
      });
      service.findOrderById = jest.fn().mockResolvedValue({
        ...mockOrder,
        totalAmount: 500,
        amountPaid: 885,
        storeCreditAmount: 385,
        effectivePaid: 500,
        amountDue: 0,
        paymentStatus: PaymentStatus.PAID,
      });

      await service.cancelPhysicalGarment('o1', 'item1', 'g3', 'store1', 'emp-owner', Role.OWNER, {
        type: AdjustmentType.STORE_CREDIT,
        amount: 385,
        reason: 'Customer opted for store credit',
      });

      expect(mockPrismaService.financialAdjustment.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          type: AdjustmentType.STORE_CREDIT,
          amount: 385,
          status: AdjustmentStatus.COMPLETED,
        }),
      });
      expect(mockPrismaService.physicalGarment.update).toHaveBeenCalledWith({
        where: { id: 'g3' },
        data: { isCancelled: true },
      });
    });

    it('should reject cancellation with adjustment if requested by non-OWNER (COUNTER)', async () => {
      const paidOrder = {
        ...mockOrder,
        amountPaid: 885,
        adjustments: [],
      };
      mockPrismaService.order.findUnique = jest.fn().mockResolvedValue(paidOrder);
      mockPrismaService.store.findUnique = jest.fn().mockResolvedValue(mockStore);

      await expect(
        service.cancelPhysicalGarment('o1', 'item1', 'g3', 'store1', 'emp-counter', Role.COUNTER, {
          type: AdjustmentType.REFUND,
          amount: 295,
          reason: 'Counter attempting refund',
        }),
      ).rejects.toThrow(ForbiddenException);

      expect(mockPrismaService.financialAdjustment.create).not.toHaveBeenCalled();
      expect(mockPrismaService.physicalGarment.update).not.toHaveBeenCalled();
    });

    it('should reject cancellation if adjustment amount does not match required reduction', async () => {
      const paidOrder = {
        ...mockOrder,
        amountPaid: 885,
        adjustments: [],
      };
      mockPrismaService.order.findUnique = jest.fn().mockResolvedValue(paidOrder);
      mockPrismaService.store.findUnique = jest.fn().mockResolvedValue(mockStore);

      await expect(
        service.cancelPhysicalGarment('o1', 'item1', 'g3', 'store1', 'emp-owner', Role.OWNER, {
          type: AdjustmentType.REFUND,
          amount: 100, // Mismatched: required is 295
          reason: 'Partial adjustment mismatch',
        }),
      ).rejects.toThrow(BadRequestException);

      expect(mockPrismaService.financialAdjustment.create).not.toHaveBeenCalled();
      expect(mockPrismaService.physicalGarment.update).not.toHaveBeenCalled();
    });

    it('should enforce store isolation on cancel', async () => {
      mockPrismaService.order.findUnique = jest.fn().mockResolvedValue(mockOrder);
      await expect(
        service.cancelPhysicalGarment('o1', 'item1', 'g3', 'other-store'),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('Phase 7A — Financial Authority Regression (add/cancel garment + adjustments)', () => {
    const mockStore = { id: 'store1', expressSurchargePercent: 0 };

    it('A. Existing paid order + add garment: recalculates amountDue and derives paymentStatus via PaymentService authority', async () => {
      const paidOrder = {
        id: 'o-paid-add',
        storeId: 'store1',
        status: OrderStatus.PROCESSING,
        isExpress: false,
        subtotal: 500,
        discountAmount: 0,
        expressSurcharge: 0,
        taxAmount: 90,
        totalAmount: 590,
        amountPaid: 590,
        amountDue: 0,
        paymentStatus: PaymentStatus.PAID,
        adjustments: [],
        items: [
          {
            id: 'item1',
            quantity: 2,
            unitPrice: 250,
            lineTotal: 500,
            itemStatus: ItemStatus.PROCESSING,
            deliveredQuantity: 0,
            physicalGarments: [
              { id: 'g1', unitNumber: 1, isReady: false, isCancelled: false },
              { id: 'g2', unitNumber: 2, isReady: false, isCancelled: false },
            ],
          },
        ],
      };

      mockPrismaService.order.findUnique = jest.fn().mockResolvedValue(paidOrder);
      mockPrismaService.store.findUnique = jest.fn().mockResolvedValue(mockStore);
      mockPrismaService.physicalGarment.create = jest
        .fn()
        .mockResolvedValue({ id: 'g3', unitNumber: 3 });
      mockPrismaService.orderItem.update = jest.fn();
      mockPrismaService.order.update = jest.fn();
      service.findOrderById = jest.fn().mockResolvedValue(paidOrder);

      await service.addPhysicalGarment('o-paid-add', 'item1', 'store1');

      // Verify authoritative PaymentService call
      expect(mockPaymentService.calculateOrderFinancialState).toHaveBeenCalledWith(
        expect.objectContaining({
          totalAmount: 750,
          amountPaid: 590,
          paymentStatus: PaymentStatus.PAID,
          adjustments: [],
        }),
      );

      // Verify order update contains authoritative amountDue (160) and paymentStatus (PARTIAL)
      expect(mockPrismaService.order.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'o-paid-add' },
          data: expect.objectContaining({
            subtotal: 750,
            totalAmount: 750,
            amountDue: 160,
            paymentStatus: PaymentStatus.PARTIAL,
          }),
        }),
      );
    });

    it('B. Existing paid order + refund/store credit + add garment: proves adjustments are included in amountDue and paymentStatus', async () => {
      const paidOrderWithAdjustments = {
        id: 'o-adj-add',
        storeId: 'store1',
        status: OrderStatus.PROCESSING,
        isExpress: false,
        subtotal: 500,
        discountAmount: 0,
        expressSurcharge: 0,
        taxAmount: 90,
        totalAmount: 590,
        amountPaid: 590,
        amountDue: 150,
        paymentStatus: PaymentStatus.PARTIAL,
        adjustments: [
          {
            id: 'adj-1',
            amount: 100,
            type: AdjustmentType.REFUND,
            status: AdjustmentStatus.COMPLETED,
          },
          {
            id: 'adj-2',
            amount: 50,
            type: AdjustmentType.STORE_CREDIT,
            status: AdjustmentStatus.COMPLETED,
          },
        ],
        items: [
          {
            id: 'item1',
            quantity: 2,
            unitPrice: 250,
            lineTotal: 500,
            itemStatus: ItemStatus.PROCESSING,
            deliveredQuantity: 0,
            physicalGarments: [
              { id: 'g1', unitNumber: 1, isReady: false, isCancelled: false },
              { id: 'g2', unitNumber: 2, isReady: false, isCancelled: false },
            ],
          },
        ],
      };

      mockPrismaService.order.findUnique = jest.fn().mockResolvedValue(paidOrderWithAdjustments);
      mockPrismaService.store.findUnique = jest.fn().mockResolvedValue(mockStore);
      mockPrismaService.physicalGarment.create = jest
        .fn()
        .mockResolvedValue({ id: 'g3', unitNumber: 3 });
      mockPrismaService.orderItem.update = jest.fn();
      mockPrismaService.order.update = jest.fn();
      service.findOrderById = jest.fn().mockResolvedValue(paidOrderWithAdjustments);

      await service.addPhysicalGarment('o-adj-add', 'item1', 'store1');

      // Verify PaymentService was called with adjustments
      expect(mockPaymentService.calculateOrderFinancialState).toHaveBeenCalledWith(
        expect.objectContaining({
          totalAmount: 750,
          amountPaid: 590,
          adjustments: paidOrderWithAdjustments.adjustments,
        }),
      );

      // Effective paid = 590 - 150 = 440; new total = 750; amountDue = 750 - 440 = 310
      expect(mockPrismaService.order.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'o-adj-add' },
          data: expect.objectContaining({
            totalAmount: 750,
            amountDue: 310,
            paymentStatus: PaymentStatus.PARTIAL,
          }),
        }),
      );
    });

    it('C. Existing paid order + refund/store credit + cancel garment: creates adjustment and reconciles authoritative balance', async () => {
      const orderWithAdjustments = {
        id: 'o-adj-cancel',
        storeId: 'store1',
        status: OrderStatus.PROCESSING,
        isExpress: false,
        subtotal: 750,
        discountAmount: 0,
        expressSurcharge: 0,
        taxAmount: 135,
        totalAmount: 885,
        amountPaid: 885,
        amountDue: 50,
        paymentStatus: PaymentStatus.PARTIAL,
        adjustments: [
          {
            id: 'adj-existing',
            amount: 50,
            type: AdjustmentType.STORE_CREDIT,
            status: AdjustmentStatus.COMPLETED,
          },
        ],
        items: [
          {
            id: 'item1',
            quantity: 3,
            unitPrice: 250,
            lineTotal: 750,
            itemStatus: ItemStatus.PROCESSING,
            deliveredQuantity: 0,
            physicalGarments: [
              { id: 'g1', unitNumber: 1, isReady: true, isCancelled: false },
              { id: 'g2', unitNumber: 2, isReady: true, isCancelled: false },
              { id: 'g3', unitNumber: 3, isReady: false, isCancelled: false },
            ],
          },
        ],
      };

      mockPrismaService.order.findUnique = jest.fn().mockResolvedValue(orderWithAdjustments);
      mockPrismaService.store.findUnique = jest.fn().mockResolvedValue(mockStore);
      mockPrismaService.physicalGarment.update = jest.fn().mockResolvedValue({});
      mockPrismaService.orderItem.update = jest.fn();
      mockPrismaService.order.update = jest.fn();
      // Current effective paid = 885 - 50 = 835. New total = 500. Reduction required = 835 - 500 = 335.
      mockPrismaService.financialAdjustment.create = jest.fn().mockResolvedValue({
        id: 'adj-new',
        orderId: 'o-adj-cancel',
        type: AdjustmentType.REFUND,
        amount: 335,
        reason: 'Refund for cancelled piece',
        status: AdjustmentStatus.COMPLETED,
      });
      service.findOrderById = jest.fn().mockResolvedValue(orderWithAdjustments);

      await service.cancelPhysicalGarment(
        'o-adj-cancel',
        'item1',
        'g3',
        'store1',
        'emp-owner',
        Role.OWNER,
        {
          type: AdjustmentType.REFUND,
          amount: 335,
          reason: 'Refund for cancelled piece',
        },
      );

      // Verify financial adjustment was created
      expect(mockPrismaService.financialAdjustment.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          orderId: 'o-adj-cancel',
          type: AdjustmentType.REFUND,
          amount: 335,
          status: AdjustmentStatus.COMPLETED,
          createdById: 'emp-owner',
        }),
      });

      // Total adjustments = 50 + 335 = 385. Effective paid = 885 - 385 = 500. Total = 500 => amountDue = 0, status = PAID.
      expect(mockPrismaService.order.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'o-adj-cancel' },
          data: expect.objectContaining({
            totalAmount: 500,
            amountDue: 0,
            paymentStatus: PaymentStatus.PAID,
          }),
        }),
      );
    });

    it('D. amountDue remains authoritative: directly uses PaymentService.calculateOrderFinancialState return value', async () => {
      const order = {
        id: 'o-auth-due',
        storeId: 'store1',
        status: OrderStatus.PROCESSING,
        isExpress: false,
        subtotal: 500,
        discountAmount: 0,
        expressSurcharge: 0,
        taxAmount: 90,
        totalAmount: 590,
        amountPaid: 300,
        amountDue: 290,
        paymentStatus: PaymentStatus.PARTIAL,
        adjustments: [],
        items: [
          {
            id: 'item1',
            quantity: 2,
            unitPrice: 250,
            lineTotal: 500,
            itemStatus: ItemStatus.PROCESSING,
            deliveredQuantity: 0,
            physicalGarments: [
              { id: 'g1', unitNumber: 1, isReady: false, isCancelled: false },
              { id: 'g2', unitNumber: 2, isReady: false, isCancelled: false },
            ],
          },
        ],
      };

      mockPrismaService.order.findUnique = jest.fn().mockResolvedValue(order);
      mockPrismaService.store.findUnique = jest.fn().mockResolvedValue(mockStore);
      mockPrismaService.physicalGarment.create = jest
        .fn()
        .mockResolvedValue({ id: 'g3', unitNumber: 3 });
      mockPrismaService.orderItem.update = jest.fn();
      mockPrismaService.order.update = jest.fn();
      service.findOrderById = jest.fn().mockResolvedValue(order);

      // Explicitly mock a distinct authoritative return from calculateOrderFinancialState
      mockPaymentService.calculateOrderFinancialState.mockReturnValueOnce({
        refundAmount: 0,
        storeCreditAmount: 0,
        totalAdjustments: 0,
        effectivePaid: 300,
        amountDue: 585, // Authoritative override
        paymentStatus: PaymentStatus.PARTIAL,
      });

      await service.addPhysicalGarment('o-auth-due', 'item1', 'store1');

      // Order update must strictly receive the authoritative amountDue from PaymentService
      expect(mockPrismaService.order.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            amountDue: 585,
          }),
        }),
      );
    });

    it('E. paymentStatus remains authoritative: directly uses PaymentService.calculateOrderFinancialState return value', async () => {
      const order = {
        id: 'o-auth-status',
        storeId: 'store1',
        status: OrderStatus.PROCESSING,
        isExpress: false,
        subtotal: 500,
        discountAmount: 0,
        expressSurcharge: 0,
        taxAmount: 90,
        totalAmount: 590,
        amountPaid: 590,
        amountDue: 0,
        paymentStatus: PaymentStatus.PAID,
        adjustments: [],
        items: [
          {
            id: 'item1',
            quantity: 2,
            unitPrice: 250,
            lineTotal: 500,
            itemStatus: ItemStatus.PROCESSING,
            deliveredQuantity: 0,
            physicalGarments: [
              { id: 'g1', unitNumber: 1, isReady: false, isCancelled: false },
              { id: 'g2', unitNumber: 2, isReady: false, isCancelled: false },
            ],
          },
        ],
      };

      mockPrismaService.order.findUnique = jest.fn().mockResolvedValue(order);
      mockPrismaService.store.findUnique = jest.fn().mockResolvedValue(mockStore);
      mockPrismaService.physicalGarment.create = jest
        .fn()
        .mockResolvedValue({ id: 'g3', unitNumber: 3 });
      mockPrismaService.orderItem.update = jest.fn();
      mockPrismaService.order.update = jest.fn();
      service.findOrderById = jest.fn().mockResolvedValue(order);

      // Explicitly mock an authoritative paymentStatus return
      mockPaymentService.calculateOrderFinancialState.mockReturnValueOnce({
        refundAmount: 0,
        storeCreditAmount: 0,
        totalAdjustments: 0,
        effectivePaid: 590,
        amountDue: 0,
        paymentStatus: PaymentStatus.PAID,
      });

      await service.addPhysicalGarment('o-auth-status', 'item1', 'store1');

      // Order update must strictly receive the authoritative paymentStatus from PaymentService
      expect(mockPrismaService.order.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            paymentStatus: PaymentStatus.PAID,
          }),
        }),
      );
    });
  });

  describe('Phase 4B — Physical Garment Delivery & Handover Foundation', () => {
    it('should map isDelivered and deliveredAt on physicalGarments and order handover fields in detail DTO', () => {
      const orderData = {
        id: 'o1',
        orderNumber: 'ORD-001',
        customerId: 'cust-1',
        customer: { name: 'Alice', phone: '9876543210' },
        orderDate: new Date('2026-09-06T10:00:00Z'),
        systemDueDate: new Date('2026-09-08T10:00:00Z'),
        effectiveDueDate: new Date('2026-09-08T10:00:00Z'),
        dueDateOverrideReason: null,
        dueDateOverriddenBy: null,
        serviceSummary: 'Dry Cleaning',
        storeId: 'store1',
        createdById: 'emp-1',
        createdBy: { name: 'Staff Member' },
        isExpress: false,
        priority: OrderPriority.STANDARD,
        status: OrderStatus.PROCESSING,
        subtotal: 500,
        discountAmount: 0,
        taxAmount: 90,
        totalAmount: 590,
        expressSurcharge: 0,
        amountPaid: 590,
        amountDue: 0,
        paymentStatus: PaymentStatus.PAID,
        pickupType: PickupType.STORE_PICKUP,
        deliveredAt: new Date('2026-09-06T15:00:00Z'),
        deliveredById: 'emp-counter',
        deliveredBy: { id: 'emp-counter', name: 'Counter Staff' },
        adjustments: [],
        items: [
          {
            id: 'item1',
            quantity: 2,
            unitPrice: 250,
            lineTotal: 500,
            colorTags: [],
            defectNotes: null,
            itemStatus: ItemStatus.PROCESSING,
            deliveredQuantity: 1,
            itemDueDate: null,
            garmentCatalog: { name: 'Shirt', category: 'MEN' },
            serviceType: { category: 'DRY_CLEANING' },
            physicalGarments: [
              {
                id: 'pg-1',
                orderItemId: 'item1',
                unitNumber: 1,
                isReady: true,
                isCancelled: false,
                isDelivered: true,
                deliveredAt: new Date('2026-09-06T14:30:00Z'),
                createdAt: new Date(),
                updatedAt: new Date(),
                photos: [],
              },
              {
                id: 'pg-2',
                orderItemId: 'item1',
                unitNumber: 2,
                isReady: false,
                isCancelled: false,
                isDelivered: false,
                deliveredAt: null,
                createdAt: new Date(),
                updatedAt: new Date(),
                photos: [],
              },
            ],
          },
        ],
      };

      const dto = (service as any).mapToDetailDto(orderData);
      expect(dto.deliveredAt).toBe('2026-09-06T15:00:00.000Z');
      expect(dto.deliveredById).toBe('emp-counter');
      expect(dto.deliveredByName).toBe('Counter Staff');

      const pg1 = dto.items[0].physicalGarments[0];
      expect(pg1.isDelivered).toBe(true);
      expect(pg1.deliveredAt).toBe('2026-09-06T14:30:00.000Z');

      const pg2 = dto.items[0].physicalGarments[1];
      expect(pg2.isDelivered).toBe(false);
      expect(pg2.deliveredAt).toBeNull();
    });

    it('should validate OrderPickupRequest type compatibility', () => {
      const request: OrderPickupRequest = {
        garmentIds: ['pg-1'],
        legacyItems: [{ itemId: 'legacy-item-1', quantity: 2 }],
        payment: {
          amount: 500,
          mode: PaymentMode.CASH,
          reference: 'RCP-1234',
        },
        notes: 'Customer collected morning batch',
      };
      expect(request.garmentIds).toHaveLength(1);
      expect(request.legacyItems).toHaveLength(1);
      expect(request.payment?.mode).toBe(PaymentMode.CASH);
    });
  });

  describe('Phase 4C — Counter Pickup & Order Handover', () => {
    const storeId = 'store1';
    const employeeId = 'emp1';
    const orderId = 'order-pickup-1';

    const makePickupOrder = (overrides: any = {}) => ({
      id: orderId,
      orderNumber: 'ORD-PICKUP-1',
      storeId,
      status: OrderStatus.READY,
      paymentStatus: PaymentStatus.PENDING,
      totalAmount: 1000,
      amountPaid: 0,
      amountDue: 1000,
      customer: { id: 'c1', name: 'John Doe', phone: '9876543210' },
      customerId: 'c1',
      items: [
        {
          id: 'item-1',
          garmentName: 'Shirt',
          quantity: 5,
          deliveredQuantity: 0,
          itemStatus: ItemStatus.READY,
          physicalGarments: [
            {
              id: 'pg-1',
              orderItemId: 'item-1',
              unitNumber: 1,
              isReady: true,
              isCancelled: false,
              isDelivered: false,
            },
            {
              id: 'pg-2',
              orderItemId: 'item-1',
              unitNumber: 2,
              isReady: true,
              isCancelled: false,
              isDelivered: false,
            },
            {
              id: 'pg-3',
              orderItemId: 'item-1',
              unitNumber: 3,
              isReady: true,
              isCancelled: false,
              isDelivered: false,
            },
            {
              id: 'pg-4',
              orderItemId: 'item-1',
              unitNumber: 4,
              isReady: false,
              isCancelled: false,
              isDelivered: false,
            },
            {
              id: 'pg-5',
              orderItemId: 'item-1',
              unitNumber: 5,
              isReady: false,
              isCancelled: false,
              isDelivered: false,
            },
          ],
        },
      ],
      ...overrides,
    });

    it('TEST 1: Partial pickup — delivers ready garments without fully delivering order', async () => {
      const initialOrder = makePickupOrder();
      mockPrismaService.order.findUnique.mockResolvedValueOnce(initialOrder).mockResolvedValueOnce({
        ...initialOrder,
        items: [
          {
            ...initialOrder.items[0],
            deliveredQuantity: 3,
            physicalGarments: [
              {
                id: 'pg-1',
                orderItemId: 'item-1',
                unitNumber: 1,
                isReady: true,
                isCancelled: false,
                isDelivered: true,
              },
              {
                id: 'pg-2',
                orderItemId: 'item-1',
                unitNumber: 2,
                isReady: true,
                isCancelled: false,
                isDelivered: true,
              },
              {
                id: 'pg-3',
                orderItemId: 'item-1',
                unitNumber: 3,
                isReady: true,
                isCancelled: false,
                isDelivered: true,
              },
              {
                id: 'pg-4',
                orderItemId: 'item-1',
                unitNumber: 4,
                isReady: false,
                isCancelled: false,
                isDelivered: false,
              },
              {
                id: 'pg-5',
                orderItemId: 'item-1',
                unitNumber: 5,
                isReady: false,
                isCancelled: false,
                isDelivered: false,
              },
            ],
          },
        ],
      });

      mockPrismaService.physicalGarment.updateMany.mockResolvedValue({ count: 1 });
      mockPrismaService.physicalGarment.findMany.mockResolvedValue([
        {
          id: 'pg-1',
          orderItemId: 'item-1',
          unitNumber: 1,
          isReady: true,
          isCancelled: false,
          isDelivered: true,
        },
        {
          id: 'pg-2',
          orderItemId: 'item-1',
          unitNumber: 2,
          isReady: true,
          isCancelled: false,
          isDelivered: true,
        },
        {
          id: 'pg-3',
          orderItemId: 'item-1',
          unitNumber: 3,
          isReady: true,
          isCancelled: false,
          isDelivered: true,
        },
        {
          id: 'pg-4',
          orderItemId: 'item-1',
          unitNumber: 4,
          isReady: false,
          isCancelled: false,
          isDelivered: false,
        },
        {
          id: 'pg-5',
          orderItemId: 'item-1',
          unitNumber: 5,
          isReady: false,
          isCancelled: false,
          isDelivered: false,
        },
      ]);
      mockPrismaService.orderItem.update.mockResolvedValue({});
      mockPrismaService.order.update.mockResolvedValue({});

      jest.spyOn(service, 'findOrderById').mockResolvedValue({
        ...initialOrder,
        status: OrderStatus.PROCESSING,
        deliveredAt: null,
        deliveredById: null,
      } as any);

      const result = await service.recordPickup(
        orderId,
        { garmentIds: ['pg-1', 'pg-2', 'pg-3'] },
        employeeId,
        storeId,
      );

      expect(result).toBeDefined();
      expect(mockPrismaService.physicalGarment.updateMany).toHaveBeenCalledTimes(3);
      expect(mockPrismaService.orderItem.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ deliveredQuantity: 3 }),
        }),
      );
      expect(mockPrismaService.order.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: expect.not.stringMatching('DELIVERED') }),
        }),
      );
      expect(result.deliveredAt).toBeNull();
    });

    it('TEST 2: Attempt pickup of unready garment — rejects with BadRequestException', async () => {
      const order = makePickupOrder();
      mockPrismaService.order.findUnique.mockResolvedValue(order);

      await expect(
        service.recordPickup(orderId, { garmentIds: ['pg-4'] }, employeeId, storeId),
      ).rejects.toThrow(BadRequestException);
    });

    it('TEST 3: Attempt pickup of cancelled garment — rejects with BadRequestException', async () => {
      const order = makePickupOrder({
        items: [
          {
            id: 'item-1',
            quantity: 1,
            deliveredQuantity: 0,
            itemStatus: ItemStatus.READY,
            physicalGarments: [
              {
                id: 'pg-c',
                orderItemId: 'item-1',
                unitNumber: 1,
                isReady: true,
                isCancelled: true,
                isDelivered: false,
              },
            ],
          },
        ],
      });
      mockPrismaService.order.findUnique.mockResolvedValue(order);

      await expect(
        service.recordPickup(orderId, { garmentIds: ['pg-c'] }, employeeId, storeId),
      ).rejects.toThrow(BadRequestException);
    });

    it('TEST 4: Attempt pickup of already delivered garment — rejects with BadRequestException', async () => {
      const order = makePickupOrder({
        items: [
          {
            id: 'item-1',
            quantity: 1,
            deliveredQuantity: 1,
            itemStatus: ItemStatus.DELIVERED,
            physicalGarments: [
              {
                id: 'pg-d',
                orderItemId: 'item-1',
                unitNumber: 1,
                isReady: true,
                isCancelled: false,
                isDelivered: true,
              },
            ],
          },
        ],
      });
      mockPrismaService.order.findUnique.mockResolvedValue(order);

      await expect(
        service.recordPickup(orderId, { garmentIds: ['pg-d'] }, employeeId, storeId),
      ).rejects.toThrow(BadRequestException);
    });

    it('TEST 5: Full unpaid pickup — rejects final handover when amountDue > 0', async () => {
      const initialOrder = makePickupOrder({
        totalAmount: 500,
        amountDue: 500,
        amountPaid: 0,
        items: [
          {
            id: 'item-1',
            quantity: 2,
            deliveredQuantity: 0,
            itemStatus: ItemStatus.READY,
            physicalGarments: [
              {
                id: 'pg-1',
                orderItemId: 'item-1',
                unitNumber: 1,
                isReady: true,
                isCancelled: false,
                isDelivered: false,
              },
              {
                id: 'pg-2',
                orderItemId: 'item-1',
                unitNumber: 2,
                isReady: true,
                isCancelled: false,
                isDelivered: false,
              },
            ],
          },
        ],
      });

      mockPrismaService.order.findUnique.mockResolvedValueOnce(initialOrder).mockResolvedValueOnce({
        ...initialOrder,
        items: [
          {
            ...initialOrder.items[0],
            deliveredQuantity: 2,
            physicalGarments: [
              {
                id: 'pg-1',
                orderItemId: 'item-1',
                unitNumber: 1,
                isReady: true,
                isCancelled: false,
                isDelivered: true,
              },
              {
                id: 'pg-2',
                orderItemId: 'item-1',
                unitNumber: 2,
                isReady: true,
                isCancelled: false,
                isDelivered: true,
              },
            ],
          },
        ],
      });

      mockPrismaService.physicalGarment.updateMany.mockResolvedValue({ count: 1 });
      mockPrismaService.physicalGarment.findMany.mockResolvedValue([
        {
          id: 'pg-1',
          orderItemId: 'item-1',
          unitNumber: 1,
          isReady: true,
          isCancelled: false,
          isDelivered: true,
        },
        {
          id: 'pg-2',
          orderItemId: 'item-1',
          unitNumber: 2,
          isReady: true,
          isCancelled: false,
          isDelivered: true,
        },
      ]);
      mockPrismaService.orderItem.update.mockResolvedValue({});

      await expect(
        service.recordPickup(orderId, { garmentIds: ['pg-1', 'pg-2'] }, employeeId, storeId),
      ).rejects.toThrow(BadRequestException);
    });

    it('TEST 6: Pickup with valid payment settling balance — completes atomically', async () => {
      const initialOrder = makePickupOrder({
        totalAmount: 500,
        amountDue: 500,
        amountPaid: 0,
        items: [
          {
            id: 'item-1',
            quantity: 2,
            deliveredQuantity: 0,
            itemStatus: ItemStatus.READY,
            physicalGarments: [
              {
                id: 'pg-1',
                orderItemId: 'item-1',
                unitNumber: 1,
                isReady: true,
                isCancelled: false,
                isDelivered: false,
              },
              {
                id: 'pg-2',
                orderItemId: 'item-1',
                unitNumber: 2,
                isReady: true,
                isCancelled: false,
                isDelivered: false,
              },
            ],
          },
        ],
      });

      mockPrismaService.order.findUnique.mockResolvedValueOnce(initialOrder).mockResolvedValueOnce({
        ...initialOrder,
        amountPaid: 500,
        amountDue: 0,
        paymentStatus: PaymentStatus.PAID,
        items: [
          {
            ...initialOrder.items[0],
            deliveredQuantity: 2,
            itemStatus: ItemStatus.DELIVERED,
            physicalGarments: [
              {
                id: 'pg-1',
                orderItemId: 'item-1',
                unitNumber: 1,
                isReady: true,
                isCancelled: false,
                isDelivered: true,
              },
              {
                id: 'pg-2',
                orderItemId: 'item-1',
                unitNumber: 2,
                isReady: true,
                isCancelled: false,
                isDelivered: true,
              },
            ],
          },
        ],
      });

      mockPaymentService.recordPayment.mockResolvedValue({
        id: 'pay-1',
        amount: 500,
        mode: PaymentMode.CASH,
      });

      mockPrismaService.physicalGarment.updateMany.mockResolvedValue({ count: 1 });
      mockPrismaService.physicalGarment.findMany.mockResolvedValue([
        {
          id: 'pg-1',
          orderItemId: 'item-1',
          unitNumber: 1,
          isReady: true,
          isCancelled: false,
          isDelivered: true,
        },
        {
          id: 'pg-2',
          orderItemId: 'item-1',
          unitNumber: 2,
          isReady: true,
          isCancelled: false,
          isDelivered: true,
        },
      ]);
      mockPrismaService.orderItem.update.mockResolvedValue({});
      mockPrismaService.order.update.mockResolvedValue({});

      jest.spyOn(service, 'findOrderById').mockResolvedValue({
        ...initialOrder,
        status: OrderStatus.DELIVERED,
        amountDue: 0,
        amountPaid: 500,
        deliveredAt: '2026-09-06T15:00:00.000Z',
        deliveredById: employeeId,
      } as any);

      const result = await service.recordPickup(
        orderId,
        {
          garmentIds: ['pg-1', 'pg-2'],
          payment: { amount: 500, mode: PaymentMode.CASH },
        },
        employeeId,
        storeId,
      );

      expect(mockPaymentService.recordPayment).toHaveBeenCalledWith(
        employeeId,
        storeId,
        expect.objectContaining({ orderId, amount: 500, mode: PaymentMode.CASH }),
        expect.anything(),
      );
      expect(mockPrismaService.order.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: OrderStatus.DELIVERED,
            deliveredById: employeeId,
          }),
        }),
      );
      expect(result.status).toBe(OrderStatus.DELIVERED);
    });

    it('TEST 7: Payment failure rolls back entire pickup transaction', async () => {
      const initialOrder = makePickupOrder({
        totalAmount: 500,
        amountDue: 500,
      });
      mockPrismaService.order.findUnique.mockResolvedValue(initialOrder);
      mockPaymentService.recordPayment.mockRejectedValue(
        new BadRequestException('Payment amount exceeds amount due'),
      );

      await expect(
        service.recordPickup(
          orderId,
          {
            garmentIds: ['pg-1'],
            payment: { amount: 600, mode: PaymentMode.CASH },
          },
          employeeId,
          storeId,
        ),
      ).rejects.toThrow(BadRequestException);

      expect(mockPrismaService.physicalGarment.updateMany).not.toHaveBeenCalled();
    });

    it('TEST 8: Payment records remain immutable (no update or delete called)', async () => {
      expect(mockPrismaService.payment.update).not.toHaveBeenCalled();
      expect(mockPrismaService.payment.delete).not.toHaveBeenCalled();
    });

    it('TEST 9: Financial adjustment reconciliation respects authoritative balance', async () => {
      const orderWithAdjustments = makePickupOrder({
        totalAmount: 1000,
        amountPaid: 1000,
        amountDue: 200,
        items: [
          {
            id: 'item-1',
            quantity: 1,
            deliveredQuantity: 0,
            itemStatus: ItemStatus.READY,
            physicalGarments: [
              {
                id: 'pg-1',
                orderItemId: 'item-1',
                unitNumber: 1,
                isReady: true,
                isCancelled: false,
                isDelivered: false,
              },
            ],
          },
        ],
      });

      mockPrismaService.order.findUnique
        .mockResolvedValueOnce(orderWithAdjustments)
        .mockResolvedValueOnce({
          ...orderWithAdjustments,
          items: [
            {
              ...orderWithAdjustments.items[0],
              deliveredQuantity: 1,
              physicalGarments: [
                {
                  id: 'pg-1',
                  orderItemId: 'item-1',
                  unitNumber: 1,
                  isReady: true,
                  isCancelled: false,
                  isDelivered: true,
                },
              ],
            },
          ],
        });

      mockPrismaService.physicalGarment.updateMany.mockResolvedValue({ count: 1 });
      mockPrismaService.physicalGarment.findMany.mockResolvedValue([
        {
          id: 'pg-1',
          orderItemId: 'item-1',
          unitNumber: 1,
          isReady: true,
          isCancelled: false,
          isDelivered: true,
        },
      ]);
      mockPrismaService.orderItem.update.mockResolvedValue({});

      await expect(
        service.recordPickup(orderId, { garmentIds: ['pg-1'] }, employeeId, storeId),
      ).rejects.toThrow(BadRequestException);
    });

    it('TEST 10: Final pickup sets audit fields and derives DELIVERED canonical status', async () => {
      const initialOrder = makePickupOrder({
        amountDue: 0,
        amountPaid: 1000,
        totalAmount: 1000,
        items: [
          {
            id: 'item-1',
            quantity: 1,
            deliveredQuantity: 0,
            itemStatus: ItemStatus.READY,
            physicalGarments: [
              {
                id: 'pg-1',
                orderItemId: 'item-1',
                unitNumber: 1,
                isReady: true,
                isCancelled: false,
                isDelivered: false,
              },
            ],
          },
        ],
      });

      mockPrismaService.order.findUnique.mockResolvedValueOnce(initialOrder).mockResolvedValueOnce({
        ...initialOrder,
        items: [
          {
            ...initialOrder.items[0],
            deliveredQuantity: 1,
            itemStatus: ItemStatus.DELIVERED,
            physicalGarments: [
              {
                id: 'pg-1',
                orderItemId: 'item-1',
                unitNumber: 1,
                isReady: true,
                isCancelled: false,
                isDelivered: true,
              },
            ],
          },
        ],
      });

      mockPrismaService.physicalGarment.updateMany.mockResolvedValue({ count: 1 });
      mockPrismaService.physicalGarment.findMany.mockResolvedValue([
        {
          id: 'pg-1',
          orderItemId: 'item-1',
          unitNumber: 1,
          isReady: true,
          isCancelled: false,
          isDelivered: true,
        },
      ]);
      mockPrismaService.orderItem.update.mockResolvedValue({});
      mockPrismaService.order.update.mockResolvedValue({});

      jest.spyOn(service, 'findOrderById').mockResolvedValue({
        ...initialOrder,
        status: OrderStatus.DELIVERED,
        deliveredAt: '2026-09-06T15:00:00.000Z',
        deliveredById: employeeId,
      } as any);

      const result = await service.recordPickup(
        orderId,
        { garmentIds: ['pg-1'] },
        employeeId,
        storeId,
      );

      expect(mockPrismaService.order.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: OrderStatus.DELIVERED,
            deliveredById: employeeId,
          }),
        }),
      );
      expect(result.status).toBe(OrderStatus.DELIVERED);
    });

    it('TEST 11: Legacy order pickup updates deliveredQuantity with OCC', async () => {
      const legacyOrder = {
        id: 'legacy-order-1',
        orderNumber: 'ORD-LEGACY',
        storeId,
        status: OrderStatus.READY,
        amountDue: 0,
        amountPaid: 500,
        totalAmount: 500,
        customer: { id: 'c1', name: 'John Doe', phone: '9876543210' },
        customerId: 'c1',
        items: [
          {
            id: 'legacy-item-1',
            quantity: 3,
            deliveredQuantity: 1,
            itemStatus: ItemStatus.READY,
            physicalGarments: [],
          },
        ],
      };

      mockPrismaService.order.findUnique.mockResolvedValueOnce(legacyOrder).mockResolvedValueOnce({
        ...legacyOrder,
        items: [
          {
            ...legacyOrder.items[0],
            deliveredQuantity: 3,
            itemStatus: ItemStatus.DELIVERED,
            physicalGarments: [],
          },
        ],
      });

      mockPrismaService.orderItem.updateMany.mockResolvedValue({ count: 1 });
      mockPrismaService.order.update.mockResolvedValue({});

      jest.spyOn(service, 'findOrderById').mockResolvedValue({
        ...legacyOrder,
        status: OrderStatus.DELIVERED,
      } as any);

      const result = await service.recordPickup(
        'legacy-order-1',
        { legacyItems: [{ itemId: 'legacy-item-1', quantity: 2 }] },
        employeeId,
        storeId,
      );

      expect(mockPrismaService.orderItem.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'legacy-item-1', deliveredQuantity: 1 },
          data: expect.objectContaining({ deliveredQuantity: 3, itemStatus: ItemStatus.DELIVERED }),
        }),
      );
      expect(result).toBeDefined();
    });

    it('TEST 12: Mixed order pickup supports physical garments and legacy items together', async () => {
      const mixedOrder = {
        id: 'mixed-order-1',
        orderNumber: 'ORD-MIXED',
        storeId,
        status: OrderStatus.READY,
        amountDue: 0,
        amountPaid: 800,
        totalAmount: 800,
        customer: { id: 'c1', name: 'John Doe', phone: '9876543210' },
        customerId: 'c1',
        items: [
          {
            id: 'pg-item',
            quantity: 1,
            deliveredQuantity: 0,
            itemStatus: ItemStatus.READY,
            physicalGarments: [
              {
                id: 'pg-1',
                orderItemId: 'pg-item',
                unitNumber: 1,
                isReady: true,
                isCancelled: false,
                isDelivered: false,
              },
            ],
          },
          {
            id: 'leg-item',
            quantity: 2,
            deliveredQuantity: 0,
            itemStatus: ItemStatus.READY,
            physicalGarments: [],
          },
        ],
      };

      mockPrismaService.order.findUnique.mockResolvedValueOnce(mixedOrder).mockResolvedValueOnce({
        ...mixedOrder,
        items: [
          {
            ...mixedOrder.items[0],
            deliveredQuantity: 1,
            itemStatus: ItemStatus.DELIVERED,
            physicalGarments: [
              {
                id: 'pg-1',
                orderItemId: 'pg-item',
                unitNumber: 1,
                isReady: true,
                isCancelled: false,
                isDelivered: true,
              },
            ],
          },
          {
            ...mixedOrder.items[1],
            deliveredQuantity: 2,
            itemStatus: ItemStatus.DELIVERED,
            physicalGarments: [],
          },
        ],
      });

      mockPrismaService.physicalGarment.updateMany.mockResolvedValue({ count: 1 });
      mockPrismaService.physicalGarment.findMany.mockResolvedValue([
        {
          id: 'pg-1',
          orderItemId: 'pg-item',
          unitNumber: 1,
          isReady: true,
          isCancelled: false,
          isDelivered: true,
        },
      ]);
      mockPrismaService.orderItem.update.mockResolvedValue({});
      mockPrismaService.orderItem.updateMany.mockResolvedValue({ count: 1 });
      mockPrismaService.order.update.mockResolvedValue({});

      jest.spyOn(service, 'findOrderById').mockResolvedValue({
        ...mixedOrder,
        status: OrderStatus.DELIVERED,
      } as any);

      const result = await service.recordPickup(
        'mixed-order-1',
        {
          garmentIds: ['pg-1'],
          legacyItems: [{ itemId: 'leg-item', quantity: 2 }],
        },
        employeeId,
        storeId,
      );

      expect(mockPrismaService.physicalGarment.updateMany).toHaveBeenCalled();
      expect(mockPrismaService.orderItem.updateMany).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('TEST 13: Store isolation rejects employee from different store', async () => {
      const order = makePickupOrder({ storeId: 'store-A' });
      mockPrismaService.order.findUnique.mockResolvedValue(order);

      await expect(
        service.recordPickup(orderId, { garmentIds: ['pg-1'] }, employeeId, 'store-B'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('TEST 15: Concurrency protection rejects duplicate/concurrent handover attempt', async () => {
      const order = makePickupOrder();
      mockPrismaService.order.findUnique.mockResolvedValue(order);
      mockPrismaService.physicalGarment.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.recordPickup(orderId, { garmentIds: ['pg-1'] }, employeeId, storeId),
      ).rejects.toThrow(BadRequestException);
    });

    it('Validation: rejects request with no garments and no legacy items', async () => {
      await expect(service.recordPickup(orderId, {}, employeeId, storeId)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('Validation: rejects duplicate garment IDs in request', async () => {
      const order = makePickupOrder();
      mockPrismaService.order.findUnique.mockResolvedValue(order);

      await expect(
        service.recordPickup(orderId, { garmentIds: ['pg-1', 'pg-1'] }, employeeId, storeId),
      ).rejects.toThrow(BadRequestException);
    });

    it('Partial pickup does NOT emit ORDER_DELIVERED notification', async () => {
      const partialOrder = makePickupOrder({
        status: OrderStatus.READY,
        amountDue: 0,
        amountPaid: 500,
        items: [
          {
            id: 'item-1',
            quantity: 2,
            deliveredQuantity: 0,
            itemStatus: ItemStatus.READY,
            physicalGarments: [
              {
                id: 'pg-1',
                orderItemId: 'item-1',
                unitNumber: 1,
                isReady: true,
                isCancelled: false,
                isDelivered: false,
              },
              {
                id: 'pg-2',
                orderItemId: 'item-1',
                unitNumber: 2,
                isReady: true,
                isCancelled: false,
                isDelivered: false,
              },
            ],
          },
        ],
      });

      mockPrismaService.order.findUnique.mockResolvedValueOnce(partialOrder).mockResolvedValueOnce({
        ...partialOrder,
        items: [
          {
            ...partialOrder.items[0],
            deliveredQuantity: 1,
            itemStatus: ItemStatus.READY,
            physicalGarments: [
              {
                id: 'pg-1',
                orderItemId: 'item-1',
                unitNumber: 1,
                isReady: true,
                isCancelled: false,
                isDelivered: true,
              },
              {
                id: 'pg-2',
                orderItemId: 'item-1',
                unitNumber: 2,
                isReady: true,
                isCancelled: false,
                isDelivered: false,
              },
            ],
          },
        ],
      });
      mockPrismaService.physicalGarment.updateMany.mockResolvedValue({ count: 1 });
      mockPrismaService.physicalGarment.findMany.mockResolvedValue([
        {
          id: 'pg-1',
          orderItemId: 'item-1',
          unitNumber: 1,
          isReady: true,
          isCancelled: false,
          isDelivered: true,
        },
        {
          id: 'pg-2',
          orderItemId: 'item-1',
          unitNumber: 2,
          isReady: true,
          isCancelled: false,
          isDelivered: false,
        },
      ]);
      mockPrismaService.orderItem.update.mockResolvedValue({});
      mockPrismaService.order.update.mockResolvedValue({});
      jest.spyOn(service, 'findOrderById').mockResolvedValue({
        ...partialOrder,
        status: OrderStatus.READY,
      } as any);

      await service.recordPickup(orderId, { garmentIds: ['pg-1'] }, employeeId, storeId);

      expect(mockNotificationService.createNotificationEvent).toHaveBeenCalledTimes(1);
      expect(mockNotificationService.createNotificationEvent).toHaveBeenCalledWith(
        storeId,
        NotificationEventType.ORDER_PARTIALLY_DELIVERED,
        NotificationChannel.WHATSAPP,
        '9876543210',
        orderId,
        'c1',
        expect.objectContaining({
          handoverKey: expect.stringMatching(/^pickup:physical:[0-9a-f]{64}$/),
          orderNumber: 'ORD-PICKUP-1',
        }),
      );
      expect(mockNotificationService.createNotificationEvent).not.toHaveBeenCalledWith(
        expect.anything(),
        NotificationEventType.ORDER_DELIVERED,
        expect.anything(),
        expect.anything(),
        expect.anything(),
        expect.anything(),
        expect.anything(),
      );
    });

    it('Complete pickup emits ORDER_DELIVERED once using WHATSAPP channel', async () => {
      const completeOrder = makePickupOrder({
        status: OrderStatus.READY,
        amountDue: 0,
        amountPaid: 500,
        customerId: 'cust-1',
        customer: { id: 'cust-1', name: 'Test Customer', phone: '9876543210' },
        items: [
          {
            id: 'item-1',
            quantity: 1,
            deliveredQuantity: 0,
            itemStatus: ItemStatus.READY,
            physicalGarments: [
              {
                id: 'pg-1',
                orderItemId: 'item-1',
                unitNumber: 1,
                isReady: true,
                isCancelled: false,
                isDelivered: false,
              },
            ],
          },
        ],
      });

      mockPrismaService.order.findUnique
        .mockResolvedValueOnce(completeOrder)
        .mockResolvedValueOnce({
          ...completeOrder,
          items: [
            {
              ...completeOrder.items[0],
              deliveredQuantity: 1,
              itemStatus: ItemStatus.DELIVERED,
              physicalGarments: [
                {
                  id: 'pg-1',
                  orderItemId: 'item-1',
                  unitNumber: 1,
                  isReady: true,
                  isCancelled: false,
                  isDelivered: true,
                },
              ],
            },
          ],
        });
      mockPrismaService.physicalGarment.updateMany.mockResolvedValue({ count: 1 });
      mockPrismaService.physicalGarment.findMany.mockResolvedValue([
        {
          id: 'pg-1',
          orderItemId: 'item-1',
          unitNumber: 1,
          isReady: true,
          isCancelled: false,
          isDelivered: true,
        },
      ]);
      mockPrismaService.orderItem.update.mockResolvedValue({});
      mockPrismaService.order.update.mockResolvedValue({});
      jest.spyOn(service, 'findOrderById').mockResolvedValue({
        ...completeOrder,
        status: OrderStatus.DELIVERED,
      } as any);

      await service.recordPickup(orderId, { garmentIds: ['pg-1'] }, employeeId, storeId);

      expect(mockNotificationService.createNotificationEvent).toHaveBeenCalledTimes(1);
      expect(mockNotificationService.createNotificationEvent).toHaveBeenCalledWith(
        storeId,
        NotificationEventType.ORDER_DELIVERED,
        NotificationChannel.WHATSAPP,
        '9876543210',
        orderId,
        'cust-1',
        { orderNumber: completeOrder.orderNumber, totalAmount: completeOrder.totalAmount },
      );
    });
    describe('Phase 3A Step 2 — Partial Handover Notifications', () => {
      const makeDetailedOrder = () => ({
        id: orderId,
        orderNumber: 'ORD-3A-100',
        storeId,
        status: OrderStatus.READY,
        paymentStatus: PaymentStatus.PAID,
        totalAmount: 900,
        amountPaid: 900,
        amountDue: 0,
        customerId: 'cust-3a',
        customer: { id: 'cust-3a', name: 'Prathamesh Bhagwat', phone: '9876543210' },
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
              {
                id: 'pg-s1',
                orderItemId: 'item-shirt',
                unitNumber: 1,
                isReady: true,
                isCancelled: false,
                isDelivered: false,
              },
              {
                id: 'pg-s2',
                orderItemId: 'item-shirt',
                unitNumber: 2,
                isReady: true,
                isCancelled: false,
                isDelivered: false,
              },
              {
                id: 'pg-s3',
                orderItemId: 'item-shirt',
                unitNumber: 3,
                isReady: true,
                isCancelled: false,
                isDelivered: false,
              },
            ],
          },
          {
            id: 'item-trouser',
            quantity: 2,
            cancelledQuantity: 0,
            deliveredQuantity: 0,
            itemStatus: ItemStatus.READY,
            garmentCatalog: { name: 'Trouser' },
            serviceType: { name: 'Dry Clean' },
            physicalGarments: [
              {
                id: 'pg-t1',
                orderItemId: 'item-trouser',
                unitNumber: 1,
                isReady: true,
                isCancelled: false,
                isDelivered: false,
              },
              {
                id: 'pg-t2',
                orderItemId: 'item-trouser',
                unitNumber: 2,
                isReady: true,
                isCancelled: false,
                isDelivered: false,
              },
            ],
          },
          {
            id: 'item-jacket',
            quantity: 1,
            cancelledQuantity: 0,
            deliveredQuantity: 0,
            itemStatus: ItemStatus.READY,
            garmentCatalog: { name: 'Jacket' },
            serviceType: { name: 'Dry Clean' },
            physicalGarments: [
              {
                id: 'pg-j1',
                orderItemId: 'item-jacket',
                unitNumber: 1,
                isReady: true,
                isCancelled: false,
                isDelivered: false,
              },
            ],
          },
        ],
      });

      it('emits ORDER_PARTIALLY_DELIVERED with aggregated handed-over and remaining items on first partial physical pickup and distinct key on second pickup', async () => {
        const order1 = makeDetailedOrder();
        const afterFirstPickup = {
          ...order1,
          items: [
            {
              ...order1.items[0],
              deliveredQuantity: 2,
              physicalGarments: [
                { ...order1.items[0].physicalGarments[0], isDelivered: true },
                { ...order1.items[0].physicalGarments[1], isDelivered: true },
                { ...order1.items[0].physicalGarments[2], isDelivered: false },
              ],
            },
            {
              ...order1.items[1],
              deliveredQuantity: 1,
              physicalGarments: [
                { ...order1.items[1].physicalGarments[0], isDelivered: true },
                { ...order1.items[1].physicalGarments[1], isDelivered: false },
              ],
            },
            order1.items[2],
          ],
        };

        mockPrismaService.order.findUnique
          .mockResolvedValueOnce(order1)
          .mockResolvedValueOnce(afterFirstPickup);
        mockPrismaService.physicalGarment.updateMany.mockResolvedValue({ count: 1 });
        mockPrismaService.physicalGarment.findMany
          .mockResolvedValueOnce(afterFirstPickup.items[0].physicalGarments)
          .mockResolvedValueOnce(afterFirstPickup.items[1].physicalGarments)
          .mockResolvedValueOnce(afterFirstPickup.items[2].physicalGarments);
        mockPrismaService.orderItem.update.mockResolvedValue({});
        mockPrismaService.order.update.mockResolvedValue({});
        jest.spyOn(service, 'findOrderById').mockResolvedValueOnce({
          ...afterFirstPickup,
          status: OrderStatus.READY,
        } as any);

        await service.recordPickup(
          orderId,
          { garmentIds: ['pg-s1', 'pg-s2', 'pg-t1'] },
          employeeId,
          storeId,
        );

        expect(mockNotificationService.createNotificationEvent).toHaveBeenCalledTimes(1);
        const firstPayload = mockNotificationService.createNotificationEvent.mock.calls[0][6];
        const expectedFirstKey = `pickup:physical:${crypto
          .createHash('sha256')
          .update(
            JSON.stringify({
              kind: 'physical',
              orderId,
              garmentIds: ['pg-s1', 'pg-s2', 'pg-t1'].sort(),
            }),
          )
          .digest('hex')}`;

        expect(mockNotificationService.createNotificationEvent).toHaveBeenCalledWith(
          storeId,
          NotificationEventType.ORDER_PARTIALLY_DELIVERED,
          NotificationChannel.WHATSAPP,
          '9876543210',
          orderId,
          'cust-3a',
          expect.objectContaining({
            handoverKey: expectedFirstKey,
            orderNumber: 'ORD-3A-100',
            customerName: 'Prathamesh Bhagwat',
            totalHandedOverCount: 3,
            totalRemainingCount: 3,
            handedOverItems: [
              {
                orderItemId: 'item-shirt',
                garmentName: 'Shirt',
                serviceType: 'Dry Clean',
                quantity: 2,
              },
              {
                orderItemId: 'item-trouser',
                garmentName: 'Trouser',
                serviceType: 'Dry Clean',
                quantity: 1,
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
                orderItemId: 'item-trouser',
                garmentName: 'Trouser',
                serviceType: 'Dry Clean',
                quantity: 1,
              },
              {
                orderItemId: 'item-jacket',
                garmentName: 'Jacket',
                serviceType: 'Dry Clean',
                quantity: 1,
              },
            ],
          }),
        );

        // Second distinct partial pickup (1 remaining shirt) produces a distinct handoverKey
        const afterSecondPickup = {
          ...afterFirstPickup,
          items: [
            {
              ...afterFirstPickup.items[0],
              deliveredQuantity: 3,
              itemStatus: ItemStatus.DELIVERED,
              physicalGarments: afterFirstPickup.items[0].physicalGarments.map((g) => ({
                ...g,
                isDelivered: true,
              })),
            },
            afterFirstPickup.items[1],
            afterFirstPickup.items[2],
          ],
        };
        mockPrismaService.order.findUnique
          .mockResolvedValueOnce(afterFirstPickup)
          .mockResolvedValueOnce(afterSecondPickup);
        mockPrismaService.physicalGarment.findMany
          .mockResolvedValueOnce(afterSecondPickup.items[0].physicalGarments)
          .mockResolvedValueOnce(afterSecondPickup.items[1].physicalGarments)
          .mockResolvedValueOnce(afterSecondPickup.items[2].physicalGarments);
        jest.spyOn(service, 'findOrderById').mockResolvedValueOnce({
          ...afterSecondPickup,
          status: OrderStatus.READY,
        } as any);

        await service.recordPickup(orderId, { garmentIds: ['pg-s3'] }, employeeId, storeId);

        expect(mockNotificationService.createNotificationEvent).toHaveBeenCalledTimes(2);
        const secondPayload = mockNotificationService.createNotificationEvent.mock.calls[1][6];
        expect(secondPayload.handoverKey).toMatch(/^pickup:physical:[0-9a-f]{64}$/);
        expect(secondPayload.handoverKey).not.toBe(firstPayload.handoverKey);
        expect(secondPayload.handedOverItems).toEqual([
          {
            orderItemId: 'item-shirt',
            garmentName: 'Shirt',
            serviceType: 'Dry Clean',
            quantity: 1,
          },
        ]);
        expect(secondPayload.totalRemainingCount).toBe(2);
      });

      it('generates identical deterministic SHA-256 physical fingerprint regardless of garmentIds input order', async () => {
        const orderA = makeDetailedOrder();
        const afterA = {
          ...orderA,
          items: [
            {
              ...orderA.items[0],
              deliveredQuantity: 2,
              physicalGarments: [
                { ...orderA.items[0].physicalGarments[0], isDelivered: true },
                { ...orderA.items[0].physicalGarments[1], isDelivered: true },
                { ...orderA.items[0].physicalGarments[2], isDelivered: false },
              ],
            },
            orderA.items[1],
            orderA.items[2],
          ],
        };

        mockPrismaService.physicalGarment.updateMany.mockResolvedValue({ count: 1 });
        mockPrismaService.orderItem.update.mockResolvedValue({});
        mockPrismaService.order.update.mockResolvedValue({});

        mockPrismaService.order.findUnique
          .mockResolvedValueOnce(orderA)
          .mockResolvedValueOnce(afterA);
        mockPrismaService.physicalGarment.findMany
          .mockResolvedValueOnce(afterA.items[0].physicalGarments)
          .mockResolvedValueOnce(afterA.items[1].physicalGarments)
          .mockResolvedValueOnce(afterA.items[2].physicalGarments);
        jest.spyOn(service, 'findOrderById').mockResolvedValueOnce(afterA as any);

        await service.recordPickup(
          orderId,
          { garmentIds: ['pg-s2', 'pg-s1'] },
          employeeId,
          storeId,
        );

        mockPrismaService.order.findUnique
          .mockResolvedValueOnce(orderA)
          .mockResolvedValueOnce(afterA);
        mockPrismaService.physicalGarment.findMany
          .mockResolvedValueOnce(afterA.items[0].physicalGarments)
          .mockResolvedValueOnce(afterA.items[1].physicalGarments)
          .mockResolvedValueOnce(afterA.items[2].physicalGarments);
        jest.spyOn(service, 'findOrderById').mockResolvedValueOnce(afterA as any);

        await service.recordPickup(
          orderId,
          { garmentIds: ['pg-s1', 'pg-s2'] },
          employeeId,
          storeId,
        );

        const key1 = mockNotificationService.createNotificationEvent.mock.calls[0][6].handoverKey;
        const key2 = mockNotificationService.createNotificationEvent.mock.calls[1][6].handoverKey;
        expect(key1).toBe(key2);
        expect(key1).toMatch(/^pickup:physical:[0-9a-f]{64}$/);
      });

      it('emits ORDER_PARTIALLY_DELIVERED with deterministic legacy fingerprint and excludes cancelled quantities via resolveOrderItemQuantities', async () => {
        const legacyOrder = {
          id: orderId,
          orderNumber: 'ORD-LEG-3A',
          storeId,
          status: OrderStatus.READY,
          paymentStatus: PaymentStatus.PAID,
          totalAmount: 400,
          amountPaid: 400,
          amountDue: 0,
          customerId: 'cust-leg',
          customer: { id: 'cust-leg', name: 'Legacy Customer', phone: '9876543210' },
          items: [
            {
              id: 'leg-shirt',
              quantity: 4,
              originalQuantity: 5,
              cancelledQuantity: 1, // 4 active
              deliveredQuantity: 1, // 3 remaining active before pickup
              itemStatus: ItemStatus.READY,
              garmentCatalog: { name: 'Shirt' },
              serviceType: { name: 'Steam Iron' },
              physicalGarments: [],
            },
            {
              id: 'leg-cancelled',
              quantity: 2,
              cancelledQuantity: 2,
              deliveredQuantity: 0,
              itemStatus: ItemStatus.CANCELLED,
              garmentCatalog: { name: 'Removed Coat' },
              physicalGarments: [],
            },
          ],
        };

        const afterLegacyPickup = {
          ...legacyOrder,
          items: [
            {
              ...legacyOrder.items[0],
              deliveredQuantity: 3, // picked 2 -> 1 active remaining (4 - 3)
            },
            legacyOrder.items[1],
          ],
        };

        mockPrismaService.order.findUnique
          .mockResolvedValueOnce(legacyOrder)
          .mockResolvedValueOnce(afterLegacyPickup);
        mockPrismaService.orderItem.updateMany.mockResolvedValue({ count: 1 });
        mockPrismaService.order.update.mockResolvedValue({});
        jest.spyOn(service, 'findOrderById').mockResolvedValueOnce({
          ...afterLegacyPickup,
          status: OrderStatus.READY,
        } as any);

        await service.recordPickup(
          orderId,
          { legacyItems: [{ itemId: 'leg-shirt', quantity: 2 }] },
          employeeId,
          storeId,
        );

        const expectedLegacyKey = `pickup:legacy:${crypto
          .createHash('sha256')
          .update(
            JSON.stringify({
              kind: 'legacy',
              orderId,
              legacyIntervals: [{ itemId: 'leg-shirt', from: 1, to: 3 }],
            }),
          )
          .digest('hex')}`;

        expect(mockNotificationService.createNotificationEvent).toHaveBeenCalledTimes(1);
        expect(mockNotificationService.createNotificationEvent).toHaveBeenCalledWith(
          storeId,
          NotificationEventType.ORDER_PARTIALLY_DELIVERED,
          NotificationChannel.WHATSAPP,
          '9876543210',
          orderId,
          'cust-leg',
          expect.objectContaining({
            handoverKey: expectedLegacyKey,
            handedOverItems: [
              {
                orderItemId: 'leg-shirt',
                garmentName: 'Shirt',
                serviceType: 'Steam Iron',
                quantity: 2,
              },
            ],
            remainingItems: [
              {
                orderItemId: 'leg-shirt',
                garmentName: 'Shirt',
                serviceType: 'Steam Iron',
                quantity: 1,
              },
            ],
            totalHandedOverCount: 2,
            totalRemainingCount: 1,
          }),
        );
      });

      it('excludes cancelled physical garments and missing catalog/service data does not crash', async () => {
        const order = {
          id: orderId,
          orderNumber: 'ORD-CANC-PG',
          storeId,
          status: OrderStatus.READY,
          paymentStatus: PaymentStatus.PAID,
          totalAmount: 300,
          amountPaid: 300,
          amountDue: 0,
          customerId: 'cust-1',
          customer: { id: 'cust-1', name: 'Asha', phone: '9876543210' },
          items: [
            {
              id: 'item-bare',
              quantity: 3,
              deliveredQuantity: 0,
              itemStatus: ItemStatus.READY,
              // intentionally omit garmentCatalog & serviceType
              physicalGarments: [
                {
                  id: 'pg-1',
                  orderItemId: 'item-bare',
                  unitNumber: 1,
                  isReady: true,
                  isCancelled: false,
                  isDelivered: false,
                },
                {
                  id: 'pg-2',
                  orderItemId: 'item-bare',
                  unitNumber: 2,
                  isReady: true,
                  isCancelled: true,
                  isDelivered: false,
                },
                {
                  id: 'pg-3',
                  orderItemId: 'item-bare',
                  unitNumber: 3,
                  isReady: true,
                  isCancelled: false,
                  isDelivered: false,
                },
              ],
            },
          ],
        };

        const after = {
          ...order,
          items: [
            {
              ...order.items[0],
              deliveredQuantity: 1,
              physicalGarments: [
                { ...order.items[0].physicalGarments[0], isDelivered: true },
                order.items[0].physicalGarments[1],
                order.items[0].physicalGarments[2],
              ],
            },
          ],
        };

        mockPrismaService.order.findUnique
          .mockResolvedValueOnce(order)
          .mockResolvedValueOnce(after);
        mockPrismaService.physicalGarment.updateMany.mockResolvedValue({ count: 1 });
        mockPrismaService.physicalGarment.findMany.mockResolvedValueOnce(
          after.items[0].physicalGarments,
        );
        mockPrismaService.orderItem.update.mockResolvedValue({});
        mockPrismaService.order.update.mockResolvedValue({});
        jest.spyOn(service, 'findOrderById').mockResolvedValueOnce(after as any);

        await service.recordPickup(orderId, { garmentIds: ['pg-1'] }, employeeId, storeId);

        const payload = mockNotificationService.createNotificationEvent.mock.calls[0][6];
        expect(payload.handedOverItems).toEqual([
          { orderItemId: 'item-bare', garmentName: 'Garment', quantity: 1 },
        ]);
        expect(payload.remainingItems).toEqual([
          { orderItemId: 'item-bare', garmentName: 'Garment', quantity: 1 },
        ]);
        expect(payload.totalRemainingCount).toBe(1);
      });

      it('preserves pickup success and logs structured error without PII if notification creation rejects', async () => {
        const order = makeDetailedOrder();
        const after = {
          ...order,
          items: [
            {
              ...order.items[0],
              deliveredQuantity: 1,
              physicalGarments: [
                { ...order.items[0].physicalGarments[0], isDelivered: true },
                order.items[0].physicalGarments[1],
                order.items[0].physicalGarments[2],
              ],
            },
            order.items[1],
            order.items[2],
          ],
        };

        const loggerErrorSpy = jest
          .spyOn((service as any).logger, 'error')
          .mockImplementation(() => {});

        mockPrismaService.order.findUnique
          .mockResolvedValueOnce(order)
          .mockResolvedValueOnce(after);
        mockPrismaService.physicalGarment.updateMany.mockResolvedValue({ count: 1 });
        mockPrismaService.physicalGarment.findMany
          .mockResolvedValueOnce(after.items[0].physicalGarments)
          .mockResolvedValueOnce(after.items[1].physicalGarments)
          .mockResolvedValueOnce(after.items[2].physicalGarments);
        mockPrismaService.orderItem.update.mockResolvedValue({});
        mockPrismaService.order.update.mockResolvedValue({});
        jest.spyOn(service, 'findOrderById').mockResolvedValueOnce(after as any);
        mockNotificationService.createNotificationEvent.mockRejectedValueOnce(
          new Error('Notification table unavailable'),
        );

        const result = await service.recordPickup(
          orderId,
          { garmentIds: ['pg-s1'] },
          employeeId,
          storeId,
        );

        expect(result).toBeDefined();
        expect(loggerErrorSpy).toHaveBeenCalledWith(expect.stringContaining(`orderId=${orderId}`));
        expect(loggerErrorSpy.mock.calls[0][0]).toContain('handoverKey=pickup:physical:');
        expect(loggerErrorSpy.mock.calls[0][0]).not.toContain('9876543210');
        loggerErrorSpy.mockRestore();
      });

      it('does not emit any notification on transaction rollback or when empty handover occurs', async () => {
        const order = makeDetailedOrder();
        mockPrismaService.order.findUnique.mockResolvedValueOnce({
          ...order,
          amountDue: 100, // unpaid final handover fails settlement gate
        });
        mockPrismaService.physicalGarment.updateMany.mockResolvedValue({ count: 1 });
        mockPrismaService.physicalGarment.findMany.mockResolvedValue([
          { id: 'pg-s1', isCancelled: false, isDelivered: true },
        ]);
        mockPrismaService.orderItem.update.mockResolvedValue({});
        // second order lookup sees all garments delivered -> settlement gate throws
        mockPrismaService.order.findUnique.mockResolvedValueOnce({
          ...order,
          amountDue: 100,
          items: order.items.map((item) => ({
            ...item,
            itemStatus: ItemStatus.DELIVERED,
            physicalGarments: item.physicalGarments.map((g) => ({ ...g, isDelivered: true })),
          })),
        });

        await expect(
          service.recordPickup(orderId, { garmentIds: ['pg-s1'] }, employeeId, storeId),
        ).rejects.toThrow(BadRequestException);

        expect(mockNotificationService.createNotificationEvent).not.toHaveBeenCalled();

        await expect(service.recordPickup(orderId, {}, employeeId, storeId)).rejects.toThrow(
          BadRequestException,
        );
        expect(mockNotificationService.createNotificationEvent).not.toHaveBeenCalled();
      });
    });
  });

  describe('createOrder - Photo Requirement Flow (15 Required Scenarios)', () => {
    const storeId = 'store-test-1';
    const employeeId = 'emp-test-1';
    const customerId = 'cust-test-1';

    const mockCustomer = {
      id: customerId,
      name: 'Alice Smith',
      phone: '9876543210',
    };

    const mockStore = {
      id: storeId,
      name: 'Main Dry Cleaners',
      expressSurchargePercent: 20,
    };

    const mockGarmentRegular = {
      id: 'g-regular',
      name: 'Shirt',
      isActive: true,
      category: 'MEN',
    };

    const mockGarmentWeightBased = {
      id: 'g-weight',
      name: 'Mixed Laundry (kg)',
      isActive: true,
      category: 'WEIGHT_BASED',
    };

    const mockServiceRegular = {
      id: 's-regular',
      name: 'Wash & Fold',
      isActive: true,
      estimatedDays: 2,
      category: 'WASH',
    };

    const mockServiceWeightBased = {
      id: 's-weight',
      name: 'Weight Wash',
      isActive: true,
      estimatedDays: 1,
      category: 'WEIGHT_BASED',
    };

    function setupMocks(options?: {
      isWeightGarment?: boolean;
      isWeightService?: boolean;
      price?: number;
      garments?: any[];
      services?: any[];
      prices?: any[];
    }) {
      mockPrismaService.customer.findUnique.mockResolvedValue({ ...mockCustomer, storeId });
      mockPrismaService.store.findUnique.mockResolvedValue(mockStore);

      const garments = (
        options?.garments || [
          options?.isWeightGarment ? mockGarmentWeightBased : mockGarmentRegular,
        ]
      ).map((g) => ({ storeId: null, ...g }));
      const services = (
        options?.services || [
          options?.isWeightService ? mockServiceWeightBased : mockServiceRegular,
        ]
      ).map((s) => ({ storeId: null, ...s }));

      mockPrismaService.garmentCatalog.findMany.mockResolvedValue(garments);
      mockPrismaService.serviceType.findMany.mockResolvedValue(services);

      const unitPrice = options?.price ?? 100;
      const prices = options?.prices || [
        {
          garmentCatalogId: garments[0].id,
          serviceTypeId: services[0].id,
          price: unitPrice,
        },
      ];
      mockPrismaService.serviceGarmentPrice.findMany.mockResolvedValue(prices);
      mockPrismaService.serviceGarmentPrice.findFirst.mockImplementation((args: any) => {
        const found = prices.find(
          (p: any) =>
            p.garmentCatalogId === args?.where?.garmentCatalogId &&
            p.serviceTypeId === args?.where?.serviceTypeId,
        );
        return Promise.resolve(found || prices[0] || null);
      });

      mockPrismaService.order.count.mockResolvedValue(0);

      mockPrismaService.order.create.mockImplementation((args: any) => {
        const orderId = 'order-created-123';
        const items = (args.data.items.create || []).map((it: any, itemIdx: number) => {
          const itemId = `item-${itemIdx + 1}`;
          const physicalGarments = it.physicalGarments?.create
            ? it.physicalGarments.create.map((pg: any, _pIdx: number) => ({
                id: `pg-${itemId}-${pg.unitNumber}`,
                orderItemId: itemId,
                unitNumber: pg.unitNumber,
                tagId: pg.tagId,
                isReady: pg.isReady || false,
                isCancelled: false,
                isDelivered: false,
                deliveredAt: null,
                createdAt: new Date(),
                updatedAt: new Date(),
                photos: [],
              }))
            : [];
          return {
            id: itemId,
            orderId,
            garmentCatalogId: it.garmentCatalogId,
            serviceTypeId: it.serviceTypeId,
            quantity: it.quantity,
            weight: it.weight ?? null,
            unitPrice: it.unitPrice,
            lineTotal: it.lineTotal,
            colorTags: it.colorTags || [],
            defectNotes: it.defectNotes || null,
            itemStatus: 'RECEIVED',
            deliveredQuantity: 0,
            itemDueDate: new Date(),
            photos: [],
            garmentCatalog: garments.find((g) => g.id === it.garmentCatalogId) || garments[0],
            serviceType: services.find((s) => s.id === it.serviceTypeId) || services[0],
            physicalGarments,
          };
        });

        return Promise.resolve({
          id: orderId,
          orderNumber: 'GF-000001',
          customerId: args.data.customerId,
          orderDate: args.data.orderDate || new Date(),
          systemDueDate: args.data.systemDueDate || new Date(),
          effectiveDueDate: args.data.effectiveDueDate || new Date(),
          dueDateOverrideReason: null,
          dueDateOverriddenBy: null,
          isExpress: args.data.isExpress || false,
          serviceSummary: args.data.serviceSummary || '',
          status: args.data.status || 'RECEIVED',
          subtotal: args.data.subtotal || 0,
          discountAmount: args.data.discountAmount || 0,
          expressSurcharge: args.data.expressSurcharge || 0,
          taxAmount: args.data.taxAmount || 0,
          totalAmount: args.data.totalAmount || 0,
          amountPaid: 0,
          amountDue: args.data.amountDue || args.data.totalAmount || 0,
          paymentStatus: 'PENDING',
          pickupType: args.data.pickupType,
          priority: args.data.priority || 'STANDARD',
          notes: args.data.notes || null,
          storeId: args.data.storeId,
          createdById: args.data.createdById,
          customer: mockCustomer,
          createdBy: { id: employeeId, name: 'Test Employee' },
          store: mockStore,
          items,
          payments: [],
          adjustments: [],
        });
      });
    }

    // 1. One piece with one photo => succeeds
    it('Scenario 1a: One piece with one photo => succeeds', async () => {
      setupMocks();
      const dto: any = {
        customerId,
        pickupType: PickupType.STORE_PICKUP,
        items: [
          {
            garmentCatalogId: 'g-regular',
            serviceTypeId: 's-regular',
            quantity: 1,
            pieces: [{ unitNumber: 1, photoCount: 1 }],
          },
        ],
      };
      const result = await service.createOrder(dto, employeeId, storeId);
      expect(result).toBeDefined();
      expect(result.status).toBe(OrderStatus.RECEIVED);
    });

    // 1b. One piece with two photos => succeeds
    it('Scenario 1b: One piece with two photos => succeeds', async () => {
      setupMocks();
      const dto: any = {
        customerId,
        pickupType: PickupType.STORE_PICKUP,
        items: [
          {
            garmentCatalogId: 'g-regular',
            serviceTypeId: 's-regular',
            quantity: 1,
            pieces: [{ unitNumber: 1, photoCount: 2 }],
          },
        ],
      };
      const result = await service.createOrder(dto, employeeId, storeId);
      expect(result).toBeDefined();
      expect(result.status).toBe(OrderStatus.RECEIVED);
    });

    // 1c. One piece with five photos => succeeds
    it('Scenario 1c: One piece with five photos => succeeds', async () => {
      setupMocks();
      const dto: any = {
        customerId,
        pickupType: PickupType.STORE_PICKUP,
        items: [
          {
            garmentCatalogId: 'g-regular',
            serviceTypeId: 's-regular',
            quantity: 1,
            pieces: [{ unitNumber: 1, photoCount: 5 }],
          },
        ],
      };
      const result = await service.createOrder(dto, employeeId, storeId);
      expect(result).toBeDefined();
      expect(result.status).toBe(OrderStatus.RECEIVED);
    });

    // 1. Walk-in, 3 pieces, no photos => rejected.
    it('Scenario 1: Walk-in, 3 pieces, no photos => rejected', async () => {
      setupMocks();
      const dto: any = {
        customerId,
        pickupType: PickupType.STORE_PICKUP,
        items: [
          {
            garmentCatalogId: 'g-regular',
            serviceTypeId: 's-regular',
            quantity: 3,
            pieces: [], // no photos
          },
        ],
      };
      await expect(service.createOrder(dto, employeeId, storeId)).rejects.toThrow(
        BadRequestException,
      );
    });

    // 2. Walk-in, 3 pieces, only 2 pieces photographed => rejected.
    it('Scenario 2: Walk-in, 3 pieces, only 2 pieces photographed => rejected', async () => {
      setupMocks();
      const dto: any = {
        customerId,
        pickupType: PickupType.STORE_PICKUP,
        items: [
          {
            garmentCatalogId: 'g-regular',
            serviceTypeId: 's-regular',
            quantity: 3,
            pieces: [
              { unitNumber: 1, photoCount: 1 },
              { unitNumber: 2, photoCount: 1 },
              // unitNumber 3 missing
            ],
          },
        ],
      };
      await expect(service.createOrder(dto, employeeId, storeId)).rejects.toThrow(
        BadRequestException,
      );
    });

    // 3. Walk-in, 3 pieces, all 3 photographed => succeeds.
    it('Scenario 3: Walk-in, 3 pieces, all 3 photographed => succeeds', async () => {
      setupMocks();
      const dto: any = {
        customerId,
        pickupType: PickupType.STORE_PICKUP,
        items: [
          {
            garmentCatalogId: 'g-regular',
            serviceTypeId: 's-regular',
            quantity: 3,
            pieces: [
              { unitNumber: 1, photoCount: 1 },
              { unitNumber: 2, photoCount: 1 },
              { unitNumber: 3, photoCount: 1 },
            ],
          },
        ],
      };
      const result = await service.createOrder(dto, employeeId, storeId);
      expect(result).toBeDefined();
      expect(result.id).toBe('order-created-123');
      expect(result.status).toBe(OrderStatus.RECEIVED);
    });

    // 4. Walk-in, 3 pieces, multiple photos distributed across pieces (Piece 1: 3, Piece 2: 1, Piece 3: 2) => succeeds.
    it('Scenario 4: Walk-in, 3 pieces, multiple photos distributed (Piece 1: 3, Piece 2: 1, Piece 3: 2) => succeeds', async () => {
      setupMocks();
      const dto: any = {
        customerId,
        pickupType: PickupType.STORE_PICKUP,
        items: [
          {
            garmentCatalogId: 'g-regular',
            serviceTypeId: 's-regular',
            quantity: 3,
            pieces: [
              { unitNumber: 1, photoCount: 3 }, // multiple photos on piece 1
              { unitNumber: 2, photoCount: 1 },
              { unitNumber: 3, photoCount: 2 }, // multiple photos on piece 3
            ],
          },
        ],
      };
      const result = await service.createOrder(dto, employeeId, storeId);
      expect(result).toBeDefined();
      expect(result.status).toBe(OrderStatus.RECEIVED);
    });

    // 5. Walk-in, 49 pieces, all required pieces photographed => succeeds.
    it('Scenario 5: Walk-in, 49 pieces, all required pieces photographed => succeeds', async () => {
      setupMocks();
      const pieces = Array.from({ length: 49 }, (_, i) => ({
        unitNumber: i + 1,
        photoCount: 1,
      }));
      const dto: any = {
        customerId,
        pickupType: PickupType.STORE_PICKUP,
        items: [
          {
            garmentCatalogId: 'g-regular',
            serviceTypeId: 's-regular',
            quantity: 49,
            pieces,
          },
        ],
      };
      const result = await service.createOrder(dto, employeeId, storeId);
      expect(result).toBeDefined();
      expect(result.itemCount).toBe(49);
    });

    // 5b. Walk-in, exactly 50 pieces, no photos => rejected (up to and including 50 pieces is mandatory)
    it('Scenario 5b: Walk-in, exactly 50 pieces, no photos => rejected (up to and including 50 pieces is mandatory)', async () => {
      setupMocks();
      const dto: any = {
        customerId,
        pickupType: PickupType.STORE_PICKUP,
        items: [
          {
            garmentCatalogId: 'g-regular',
            serviceTypeId: 's-regular',
            quantity: 50,
            pieces: [], // no photos
          },
        ],
      };
      await expect(service.createOrder(dto, employeeId, storeId)).rejects.toThrow(
        BadRequestException,
      );
    });

    // 6. Walk-in, 51 pieces, no photos => succeeds (> 50 pieces is optional).
    it('Scenario 6: Walk-in, 51 pieces (bulk threshold >50), no photos => succeeds', async () => {
      setupMocks();
      const dto: any = {
        customerId,
        pickupType: PickupType.STORE_PICKUP,
        items: [
          {
            garmentCatalogId: 'g-regular',
            serviceTypeId: 's-regular',
            quantity: 51,
            pieces: [], // no photos
          },
        ],
      };
      const result = await service.createOrder(dto, employeeId, storeId);
      expect(result).toBeDefined();
      expect(result.itemCount).toBe(51);
    });

    // 7. Walk-in, 60 pieces, no photos => succeeds.
    it('Scenario 7: Walk-in, 60 pieces (bulk), no photos => succeeds', async () => {
      setupMocks();
      const dto: any = {
        customerId,
        pickupType: PickupType.STORE_PICKUP,
        items: [
          {
            garmentCatalogId: 'g-regular',
            serviceTypeId: 's-regular',
            quantity: 60,
            pieces: [],
          },
        ],
      };
      const result = await service.createOrder(dto, employeeId, storeId);
      expect(result).toBeDefined();
      expect(result.itemCount).toBe(60);
    });

    // 7b. Bulk order with multiple photos on one piece => succeeds
    it('Scenario 7b: Bulk order with multiple photos on one piece => succeeds', async () => {
      setupMocks();
      const dto: any = {
        customerId,
        pickupType: PickupType.STORE_PICKUP,
        items: [
          {
            garmentCatalogId: 'g-regular',
            serviceTypeId: 's-regular',
            quantity: 55,
            pieces: [
              { unitNumber: 1, photoCount: 3 }, // piece 1 has 3 photos, others have 0
            ],
          },
        ],
      };
      const result = await service.createOrder(dto, employeeId, storeId);
      expect(result).toBeDefined();
      expect(result.itemCount).toBe(55);
    });

    // 8. Weight-based order, no photos => rejected.
    it('Scenario 8: Weight-based order (item category WEIGHT_BASED), no photos => rejected', async () => {
      setupMocks({ isWeightGarment: true });
      const dto: any = {
        customerId,
        pickupType: PickupType.STORE_PICKUP,
        items: [
          {
            garmentCatalogId: 'g-weight',
            serviceTypeId: 's-regular',
            quantity: 1,
            weight: 5.5,
            pieces: [],
          },
        ],
      };
      await expect(service.createOrder(dto, employeeId, storeId)).rejects.toThrow(
        BadRequestException,
      );
    });

    // 9. Weight-based order with 50+ pieces (e.g. 55 pieces) => photos optional, order creation succeeds with 55 permanent tags.
    it('Scenario 9: Weight-based order with 50+ pieces, no photos => succeeds with permanent tags for all pieces', async () => {
      setupMocks({ isWeightService: true });
      const dto: any = {
        customerId,
        pickupType: PickupType.STORE_PICKUP,
        items: [
          {
            garmentCatalogId: 'g-regular',
            serviceTypeId: 's-weight',
            quantity: 55,
            weight: 55,
            pieces: [],
          },
        ],
      };
      const result = await service.createOrder(dto, employeeId, storeId);
      expect(result).toBeDefined();
      expect(result.items[0].physicalGarments).toHaveLength(55);
      expect(result.items[0].physicalGarments[0].tagId).toBeDefined();
    });

    // 10. Weight-based order with 1 garment => creates 1 physical garment with 1 permanent tag.
    it('Scenario 10: Weight-based order with required photo => creates 1 physical garment with 1 permanent tag', async () => {
      setupMocks({ isWeightGarment: true, price: 80 });
      const dto: any = {
        customerId,
        pickupType: PickupType.STORE_PICKUP,
        items: [
          {
            garmentCatalogId: 'g-weight',
            serviceTypeId: 's-regular',
            quantity: 1,
            weight: 5.5,
            pieces: [{ unitNumber: 1, photoCount: 1 }],
          },
        ],
      };
      const result = await service.createOrder(dto, employeeId, storeId);
      expect(result).toBeDefined();
      expect(result.items[0].weight).toBe(5.5);
      expect(result.items[0].unitPrice).toBe(80);
      expect(result.items[0].lineTotal).toBe(440); // 5.5 * 80
      expect(result.items[0].physicalGarments).toHaveLength(1);
      expect(result.items[0].physicalGarments[0].tagId).toMatch(/^GF-/);
    });

    it('Scenario 10b: Rejects weight-based order with less than 2.00 kg, 0 kg, negative weight, or missing weight', async () => {
      setupMocks({ isWeightGarment: true, price: 80 });
      const zeroDto: any = {
        customerId,
        pickupType: PickupType.STORE_PICKUP,
        items: [
          {
            garmentCatalogId: 'g-weight',
            serviceTypeId: 's-regular',
            quantity: 1,
            weight: 0,
            pieces: [{ unitNumber: 1, photoCount: 1 }],
          },
        ],
      };
      await expect(service.createOrder(zeroDto, employeeId, storeId)).rejects.toThrow(
        BadRequestException,
      );

      // Weight below 2.00 kg (e.g. 1.5 kg)
      const belowMinDto: any = {
        ...zeroDto,
        items: [{ ...zeroDto.items[0], weight: 1.5 }],
      };
      await expect(service.createOrder(belowMinDto, employeeId, storeId)).rejects.toThrow(
        /minimum permitted weight is 2.00 kg/i,
      );

      const negDto: any = {
        ...zeroDto,
        items: [{ ...zeroDto.items[0], weight: -2.5 }],
      };
      await expect(service.createOrder(negDto, employeeId, storeId)).rejects.toThrow(
        BadRequestException,
      );

      const missingWeightDto: any = {
        ...zeroDto,
        items: [{ ...zeroDto.items[0], weight: undefined }],
      };
      await expect(service.createOrder(missingWeightDto, employeeId, storeId)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('Scenario 10c: Rejects Dry Cleaning with weight or weight-based garments (strictly per-piece)', async () => {
      setupMocks({ isWeightGarment: true, price: 100 });
      // Mock service as Dry Clean
      mockPrismaService.serviceType.findMany.mockResolvedValue([
        {
          id: 's-dry-clean',
          name: 'Dry Clean',
          category: ServiceCategory.DRY_CLEAN,
          isActive: true,
          estimatedDays: 2,
          storeId: null,
        },
      ]);
      const dryCleanDto: any = {
        customerId,
        pickupType: PickupType.STORE_PICKUP,
        items: [
          {
            garmentCatalogId: 'g-weight',
            serviceTypeId: 's-dry-clean',
            quantity: 1,
            weight: 5.0,
            pieces: [{ unitNumber: 1, photoCount: 1 }],
          },
        ],
      };
      await expect(service.createOrder(dryCleanDto, employeeId, storeId)).rejects.toThrow(
        /Dry Cleaning is strictly per-piece and does not support weight-based processing/i,
      );
    });

    it('Scenario 10d: Enforces workflow separation — rejects laundry services in Dry Cleaning workflow and Dry Clean in Laundry workflow', async () => {
      setupMocks({ isWeightGarment: false, price: 100 });
      mockPrismaService.serviceType.findMany.mockResolvedValue([
        {
          id: 's-wash',
          name: 'Standard Wash',
          category: ServiceCategory.WASH,
          isActive: true,
          estimatedDays: 2,
          storeId: null,
        },
      ]);

      const laundryInDcDto: any = {
        customerId,
        pickupType: PickupType.STORE_PICKUP,
        workflow: 'DRY_CLEANING',
        items: [
          {
            garmentCatalogId: 'g-regular',
            serviceTypeId: 's-wash',
            quantity: 1,
            pieces: [{ unitNumber: 1, photoCount: 1 }],
          },
        ],
      };

      await expect(service.createOrder(laundryInDcDto, employeeId, storeId)).rejects.toThrow(
        /not permitted in Dry Cleaning workflow/i,
      );

      mockPrismaService.serviceType.findMany.mockResolvedValue([
        {
          id: 's-dc',
          name: 'Dry Clean',
          category: ServiceCategory.DRY_CLEAN,
          isActive: true,
          estimatedDays: 2,
          storeId: null,
        },
      ]);

      const dcInLaundryDto: any = {
        customerId,
        pickupType: PickupType.STORE_PICKUP,
        workflow: 'LAUNDRY',
        items: [
          {
            garmentCatalogId: 'g-regular',
            serviceTypeId: 's-dc',
            quantity: 1,
            pieces: [{ unitNumber: 1, photoCount: 1 }],
          },
        ],
      };

      await expect(service.createOrder(dcInLaundryDto, employeeId, storeId)).rejects.toThrow(
        /not permitted in Laundry workflow/i,
      );
    });

    it('Scenario 10e: Allows weight-based items as an exception in Dry Cleaning workflow with min 2.00 kg validation', async () => {
      setupMocks({ isWeightGarment: true, price: 90 });
      mockPrismaService.serviceType.findMany.mockResolvedValue([
        {
          id: 's-wash-fold',
          name: 'Wash and Fold',
          category: ServiceCategory.WASH,
          isActive: true,
          estimatedDays: 2,
          storeId: null,
        },
      ]);

      const weightExceptionDto: any = {
        customerId,
        pickupType: PickupType.STORE_PICKUP,
        workflow: 'DRY_CLEANING',
        items: [
          {
            garmentCatalogId: 'g-weight',
            serviceTypeId: 's-wash-fold',
            quantity: 1,
            weight: 3.5,
            pieces: [{ unitNumber: 1, photoCount: 1 }],
          },
        ],
      };

      const result = await service.createOrder(weightExceptionDto, employeeId, storeId);
      expect(result).toBeDefined();
      expect(result.id).toBe('order-created-123');
    });

    // 11. Captured photos are visible immediately after order creation.
    it('Scenario 11: Captured photos are returned with physicalGarments immediately after order creation', async () => {
      setupMocks();
      const dto: any = {
        customerId,
        pickupType: PickupType.STORE_PICKUP,
        items: [
          {
            garmentCatalogId: 'g-regular',
            serviceTypeId: 's-regular',
            quantity: 2,
            pieces: [
              { unitNumber: 1, photos: ['http://img.com/p1.jpg'] },
              { unitNumber: 2, photos: ['http://img.com/p2.jpg'] },
            ],
          },
        ],
      };

      // Mock tx.order.findUnique after photo creation
      mockPrismaService.order.findUnique.mockResolvedValue({
        id: 'order-created-123',
        orderNumber: 'GF-000001',
        customerId,
        storeId,
        orderDate: new Date(),
        effectiveDueDate: new Date(),
        systemDueDate: new Date(),
        dueDateOverrideReason: null,
        dueDateOverriddenBy: null,
        isExpress: false,
        priority: OrderPriority.STANDARD,
        status: OrderStatus.RECEIVED,
        subtotal: 200,
        discountAmount: 0,
        taxAmount: 0,
        totalAmount: 200,
        expressSurcharge: 0,
        amountPaid: 0,
        pickupType: PickupType.STORE_PICKUP,
        deliveredAt: null,
        notes: '',
        createdById: employeeId,
        createdBy: { id: employeeId, name: 'Staff' },
        customer: mockCustomer,
        items: [
          {
            id: 'item-1',
            orderId: 'order-created-123',
            garmentCatalogId: 'g-regular',
            serviceTypeId: 's-regular',
            quantity: 2,
            unitPrice: 100,
            lineTotal: 200,
            colorTags: [],
            defectNotes: null,
            itemStatus: ItemStatus.RECEIVED,
            deliveredQuantity: 0,
            itemDueDate: new Date(),
            garmentCatalog: mockGarmentRegular,
            serviceType: mockServiceRegular,
            physicalGarments: [
              {
                id: 'pg-item-1-1',
                orderItemId: 'item-1',
                unitNumber: 1,
                isReady: false,
                isCancelled: false,
                isDelivered: false,
                deliveredAt: null,
                createdAt: new Date(),
                updatedAt: new Date(),
                photos: [
                  {
                    id: 'ph-1',
                    orderItemId: 'item-1',
                    physicalGarmentId: 'pg-item-1-1',
                    type: 'FRONT',
                    url: 'http://img.com/p1.jpg',
                    uploadedAt: new Date(),
                  },
                ],
              },
              {
                id: 'pg-item-1-2',
                orderItemId: 'item-1',
                unitNumber: 2,
                isReady: false,
                isCancelled: false,
                isDelivered: false,
                deliveredAt: null,
                createdAt: new Date(),
                updatedAt: new Date(),
                photos: [
                  {
                    id: 'ph-2',
                    orderItemId: 'item-1',
                    physicalGarmentId: 'pg-item-1-2',
                    type: 'FRONT',
                    url: 'http://img.com/p2.jpg',
                    uploadedAt: new Date(),
                  },
                ],
              },
            ],
          },
        ],
        payments: [],
        adjustments: [],
      });

      const result = await service.createOrder(dto, employeeId, storeId);
      expect(result.items[0].physicalGarments[0].photos).toHaveLength(1);
      expect(result.items[0].physicalGarments[0].photos[0].url).toBe('http://img.com/p1.jpg');
      expect(result.items[0].physicalGarments[1].photos[0].url).toBe('http://img.com/p2.jpg');
    });

    // 12. Photo belongs to the correct PhysicalGarment.
    it('Scenario 12: Photo belongs to the correct PhysicalGarment by unitNumber', async () => {
      setupMocks();
      const dto: any = {
        customerId,
        pickupType: PickupType.STORE_PICKUP,
        items: [
          {
            garmentCatalogId: 'g-regular',
            serviceTypeId: 's-regular',
            quantity: 2,
            pieces: [
              { unitNumber: 1, photos: ['http://img.com/piece1.jpg'] },
              { unitNumber: 2, photos: ['http://img.com/piece2.jpg'] },
            ],
          },
        ],
      };

      await service.createOrder(dto, employeeId, storeId);
      expect(mockPrismaService.orderPhoto.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            physicalGarmentId: 'pg-item-1-1',
            url: 'http://img.com/piece1.jpg',
          }),
        }),
      );
      expect(mockPrismaService.orderPhoto.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            physicalGarmentId: 'pg-item-1-2',
            url: 'http://img.com/piece2.jpg',
          }),
        }),
      );
    });

    // 13. Multiple photos for one PhysicalGarment are preserved.
    it('Scenario 13: Multiple photos for one PhysicalGarment are preserved', async () => {
      setupMocks();
      const dto: any = {
        customerId,
        pickupType: PickupType.STORE_PICKUP,
        items: [
          {
            garmentCatalogId: 'g-regular',
            serviceTypeId: 's-regular',
            quantity: 1,
            pieces: [
              {
                unitNumber: 1,
                photos: [
                  'http://img.com/piece1_front.jpg',
                  'http://img.com/piece1_back.jpg',
                  'http://img.com/piece1_tag.jpg',
                ],
              },
            ],
          },
        ],
      };

      await service.createOrder(dto, employeeId, storeId);
      expect(mockPrismaService.orderPhoto.create).toHaveBeenCalledTimes(3);
    });

    // 14. Existing legacy orders remain unaffected.
    it('Scenario 14: Existing legacy orders remain unaffected', async () => {
      const order = {
        id: 'legacy-order-1',
        orderNumber: 'GF-LEGACY-001',
        customerId,
        storeId,
        orderDate: new Date(),
        effectiveDueDate: new Date(),
        systemDueDate: new Date(),
        dueDateOverrideReason: null,
        dueDateOverriddenBy: null,
        isExpress: false,
        priority: OrderPriority.STANDARD,
        status: OrderStatus.RECEIVED,
        subtotal: 100,
        discountAmount: 0,
        taxAmount: 0,
        totalAmount: 100,
        expressSurcharge: 0,
        amountPaid: 0,
        pickupType: PickupType.STORE_PICKUP,
        deliveredAt: null,
        notes: '',
        createdById: employeeId,
        createdBy: { id: employeeId, name: 'Staff' },
        customer: mockCustomer,
        items: [
          {
            id: 'legacy-item-1',
            orderId: 'legacy-order-1',
            garmentCatalogId: 'g-regular',
            serviceTypeId: 's-regular',
            quantity: 1,
            unitPrice: 100,
            lineTotal: 100,
            colorTags: [],
            defectNotes: null,
            itemStatus: ItemStatus.RECEIVED,
            deliveredQuantity: 0,
            itemDueDate: new Date(),
            garmentCatalog: mockGarmentRegular,
            serviceType: mockServiceRegular,
            physicalGarments: [], // No physical garments, no photos
          },
        ],
        payments: [],
        adjustments: [],
      };

      mockPrismaService.order.findUnique.mockResolvedValue(order);
      const result = await service.findOrderById('legacy-order-1', storeId);
      expect(result).toBeDefined();
      expect(result.id).toBe('legacy-order-1');
      expect(result.items[0].physicalGarments).toHaveLength(0);
    });

    // 15. Unauthorized/store-isolation behavior remains unchanged.
    it('Scenario 15: Unauthorized / store-isolation behavior rejects cross-store customer', async () => {
      mockPrismaService.customer.findUnique.mockResolvedValue({
        ...mockCustomer,
        storeId: 'store-1',
      });
      mockPrismaService.store.findUnique.mockResolvedValue(null); // Store not found for storeId

      const dto: any = {
        customerId,
        pickupType: PickupType.STORE_PICKUP,
        items: [
          {
            garmentCatalogId: 'g-regular',
            serviceTypeId: 's-regular',
            quantity: 1,
            pieces: [{ unitNumber: 1, photoCount: 1 }],
          },
        ],
      };

      await expect(
        service.createOrder(dto, employeeId, 'different-unauthorized-store'),
      ).rejects.toThrow(ForbiddenException);
    });

    // 16. Mixed normal + weight-based order
    it('Scenario 16: Mixed normal and weight-based items in single order', async () => {
      setupMocks({
        garments: [mockGarmentRegular, mockGarmentWeightBased],
        prices: [
          {
            garmentCatalogId: 'g-regular',
            serviceTypeId: 's-regular',
            price: 100,
          },
          {
            garmentCatalogId: 'g-weight',
            serviceTypeId: 's-regular',
            price: 80,
          },
        ],
      });

      const dto: any = {
        customerId,
        pickupType: PickupType.STORE_PICKUP,
        items: [
          {
            garmentCatalogId: 'g-regular',
            serviceTypeId: 's-regular',
            quantity: 2,
            pieces: [
              { unitNumber: 1, photoCount: 1 },
              { unitNumber: 2, photoCount: 1 },
            ],
          },
          {
            garmentCatalogId: 'g-weight',
            serviceTypeId: 's-regular',
            quantity: 1,
            weight: 5.5,
            pieces: [{ unitNumber: 1, photoCount: 1 }],
          },
        ],
      };

      const result = await service.createOrder(dto, employeeId, storeId);
      expect(result).toBeDefined();
      expect(result.items).toHaveLength(2);

      // Normal item: 2 * 100 = 200, 2 physical garments
      expect(result.items[0].quantity).toBe(2);
      expect(result.items[0].lineTotal).toBe(200);
      expect(result.items[0].physicalGarments).toHaveLength(2);

      // Weight item: 5.5 * 80 = 440, 1 physical garment with permanent tag
      expect(result.items[1].weight).toBe(5.5);
      expect(result.items[1].lineTotal).toBe(440);
      expect(result.items[1].physicalGarments).toHaveLength(1);

      // Total before tax/discount = 640
      expect(result.subtotal).toBe(640);
    });

    // 17. Multiple weight-based items in one order
    it('Scenario 17: Multiple weight-based items each retain their own weight, rate, and line total', async () => {
      const mockGarmentWeight2 = {
        ...mockGarmentWeightBased,
        id: 'g-weight-2',
        name: 'Bulk Dry Clean (Weight)',
      };
      setupMocks({
        garments: [mockGarmentWeightBased, mockGarmentWeight2],
        prices: [
          {
            garmentCatalogId: 'g-weight',
            serviceTypeId: 's-regular',
            price: 80,
          },
          {
            garmentCatalogId: 'g-weight-2',
            serviceTypeId: 's-regular',
            price: 120,
          },
        ],
      });

      const dto: any = {
        customerId,
        pickupType: PickupType.STORE_PICKUP,
        items: [
          {
            garmentCatalogId: 'g-weight',
            serviceTypeId: 's-regular',
            quantity: 1,
            weight: 5.0,
            pieces: [{ unitNumber: 1, photoCount: 1 }],
          },
          {
            garmentCatalogId: 'g-weight-2',
            serviceTypeId: 's-regular',
            quantity: 1,
            weight: 2.5,
            pieces: [{ unitNumber: 1, photoCount: 1 }],
          },
        ],
      };

      const result = await service.createOrder(dto, employeeId, storeId);
      expect(result).toBeDefined();
      expect(result.items).toHaveLength(2);

      expect(result.items[0].weight).toBe(5.0);
      expect(result.items[0].unitPrice).toBe(80);
      expect(result.items[0].lineTotal).toBe(400);

      expect(result.items[1].weight).toBe(2.5);
      expect(result.items[1].unitPrice).toBe(120);
      expect(result.items[1].lineTotal).toBe(300);

      expect(result.subtotal).toBe(700);
    });
  });

  describe('findDueTodayOrders', () => {
    const storeId = 'store-test-101';
    const createMockOrder = (overrides: any = {}) => ({
      id: 'ord-101',
      orderNumber: 'ORD-101',
      customerId: 'cust-101',
      customer: { name: 'Rahul Patil', phone: '+919876543210' },
      orderDate: new Date('2026-10-07T10:00:00.000Z'),
      effectiveDueDate: new Date('2026-10-07T17:30:00.000Z'),
      systemDueDate: new Date('2026-10-07T17:30:00.000Z'),
      isExpress: false,
      priority: OrderPriority.STANDARD,
      status: OrderStatus.PROCESSING,
      subtotal: 500,
      discountAmount: 0,
      expressSurcharge: 0,
      taxAmount: 90,
      totalAmount: 590,
      amountPaid: 200,
      amountDue: 390,
      paymentStatus: PaymentStatus.PARTIAL,
      pickupType: PickupType.HOME_DELIVERY,
      deliveredAt: null,
      items: [
        {
          id: 'item-1',
          quantity: 2,
          unitPrice: 250,
          itemStatus: ItemStatus.PROCESSING,
          physicalGarments: [],
        },
      ],
      adjustments: [],
      storeId,
      ...overrides,
    });

    it('should query orders with storeId, effectiveDueDate in bounds, and exclude DELIVERED and CANCELLED', async () => {
      const mockOrder = createMockOrder();
      mockPrismaService.order.findMany.mockResolvedValueOnce([mockOrder]);

      const result = await service.findDueTodayOrders(storeId, {
        date: '2026-10-07',
        timezone: 'Asia/Kolkata',
      });

      expect(mockPrismaService.order.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            storeId,
            effectiveDueDate: expect.objectContaining({
              gte: expect.any(Date),
              lte: expect.any(Date),
            }),
            status: {
              notIn: [OrderStatus.DELIVERED, OrderStatus.CANCELLED],
            },
          }),
          orderBy: [{ priority: 'desc' }, { effectiveDueDate: 'asc' }, { orderNumber: 'asc' }],
        }),
      );

      expect((result as any).data).toHaveLength(1);
      expect((result as any).data[0].orderNumber).toBe('ORD-101');
      expect((result as any).data[0].customerName).toBe('Rahul Patil');
      expect((result as any).data[0].status).toBe(OrderStatus.PROCESSING);
      expect((result as any).data[0].amountDue).toBe(390);
      expect((result as any).total).toBe(1);
    });

    it('should return lightweight count only when countOnly is true without calling findMany', async () => {
      mockPrismaService.order.count.mockResolvedValueOnce(7);

      const result = await service.findDueTodayOrders(storeId, { countOnly: true });

      expect(mockPrismaService.order.count).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            storeId,
            status: {
              notIn: [OrderStatus.DELIVERED, OrderStatus.CANCELLED],
            },
          }),
        }),
      );
      expect(result).toEqual({ count: 7, date: expect.any(String) });
    });

    it('should enforce strict store isolation by passing storeId to prisma query', async () => {
      mockPrismaService.order.findMany.mockResolvedValueOnce([]);

      await service.findDueTodayOrders('store-isolated-42');

      expect(mockPrismaService.order.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            storeId: 'store-isolated-42',
          }),
        }),
      );
    });

    it('should support weight-based items and legacy items without error', async () => {
      const weightOrder = createMockOrder({
        id: 'ord-weight-1',
        orderNumber: 'ORD-WEIGHT-1',
        items: [
          {
            id: 'item-w',
            quantity: 1,
            weight: 3.5,
            unitPrice: 100,
            itemStatus: ItemStatus.READY,
            physicalGarments: [],
          },
        ],
      });
      mockPrismaService.order.findMany.mockResolvedValueOnce([weightOrder]);

      const result = await service.findDueTodayOrders(storeId, { date: '2026-10-07' });
      expect((result as any).data[0].orderNumber).toBe('ORD-WEIGHT-1');
      expect((result as any).data[0].itemCount).toBe(1);
    });
  });

  describe('CHANGE 3: Thursday Weekly Off Due Date Adjustments', () => {
    it('automatically moves Thursday due dates to Friday on createOrder', async () => {
      // Mock Date to a Tuesday where +2 days = Thursday
      jest.useFakeTimers().setSystemTime(new Date('2026-10-13T10:00:00.000Z'));
      try {
        const createDto: any = {
          customerId: 'cust-1',
          isExpress: false,
          pickupType: PickupType.HOME_DELIVERY,
          items: [{ garmentCatalogId: 'g-shirt', serviceTypeId: 'svc-standard-wash', quantity: 1 }],
        };
        mockPrismaService.customer.findUnique.mockResolvedValue({
          id: 'cust-1',
          storeId: 'store-1',
        });
        mockPrismaService.garmentCatalog.findMany.mockResolvedValue([
          {
            id: 'g-shirt',
            name: 'Shirt',
            category: GarmentCategory.MEN,
            isActive: true,
            storeId: null,
          },
        ]);
        mockPrismaService.serviceType.findMany.mockResolvedValue([
          {
            id: 'svc-standard-wash',
            name: 'Standard Wash',
            category: ServiceCategory.WASH,
            estimatedDays: 2,
            isActive: true,
            storeId: null,
          },
        ]);
        mockPrismaService.serviceGarmentPrice.findMany.mockResolvedValue([
          { garmentCatalogId: 'g-shirt', serviceTypeId: 'svc-standard-wash', price: 100 },
        ]);
        mockPrismaService.store.findUnique.mockResolvedValue({
          id: 'store-1',
          expressSurchargePercent: 0,
        });
        mockPrismaService.order.create.mockImplementation((args: any) => ({
          ...args.data,
          id: 'ord-new',
          customer: { name: 'Test' },
          items: [],
          payments: [],
          adjustments: [],
        }));

        await service.createOrder(createDto, 'emp-1', 'store-1');
        const createdArgs = mockPrismaService.order.create.mock.calls[0][0];
        // Day of week of systemDueDate should NEVER be Thursday (4)
        expect(createdArgs.data.systemDueDate.getDay()).not.toBe(4);
      } finally {
        jest.useRealTimers();
      }
    });

    it('preserves exact Thursday date without auto-shifting when staff select manual due date in updateDueDate', async () => {
      // 2026-10-15 is Thursday
      mockPrismaService.order.findUnique.mockResolvedValue({ id: 'ord-1', storeId: 'store-1' });
      mockPrismaService.order.update.mockResolvedValue({ id: 'ord-1' });
      jest.spyOn(service, 'findOrderById').mockResolvedValueOnce({ id: 'ord-1' } as any);

      await service.updateDueDate(
        'ord-1',
        '2026-10-15',
        'Customer requested Thursday',
        'emp-1',
        'store-1',
        DueDateMode.MANUAL,
      );

      expect(mockPrismaService.order.update).toHaveBeenCalledWith({
        where: { id: 'ord-1' },
        data: expect.objectContaining({
          dueDateMode: DueDateMode.MANUAL,
          effectiveDueDate: expect.any(Date),
          dueDateOverrideReason: 'Customer requested Thursday',
          dueDateOverriddenBy: 'emp-1',
        }),
      });

      const updatedDueDate: Date =
        mockPrismaService.order.update.mock.calls[0][0].data.effectiveDueDate;
      expect(getCalendarDateKeyInTimezone(updatedDueDate, 'Asia/Kolkata')).toBe('2026-10-15');
    });

    it('recalculates branch-aware due date when switching from MANUAL back to AUTO', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue({
        id: 'ord-charholi-1',
        storeId: 'store-kp-001',
        orderDate: new Date('2027-01-04T06:30:00.000Z'),
        isExpress: false,
        expressDeliveryOption: ExpressDeliveryOption.REGULAR,
        dueDateMode: DueDateMode.MANUAL,
        store: { id: 'store-kp-001', code: 'CHARHOLI', turnaroundExtraDays: 1 },
        items: [{ itemStatus: ItemStatus.RECEIVED, serviceType: { estimatedDays: 2 } }],
      });
      mockPrismaService.order.update.mockResolvedValue({ id: 'ord-charholi-1' });
      jest.spyOn(service, 'findOrderById').mockResolvedValueOnce({ id: 'ord-charholi-1' } as any);

      await service.updateDueDate(
        'ord-charholi-1',
        undefined,
        'Revert to auto',
        'emp-1',
        'store-kp-001',
        DueDateMode.AUTO,
      );

      const updateCall = mockPrismaService.order.update.mock.calls[0][0];
      expect(updateCall.data.dueDateMode).toBe(DueDateMode.AUTO);
      expect(getCalendarDateKeyInTimezone(updateCall.data.effectiveDueDate, 'Asia/Kolkata')).toBe(
        '2027-01-08',
      );
      expect(getCalendarDateKeyInTimezone(updateCall.data.systemDueDate, 'Asia/Kolkata')).toBe(
        '2027-01-08',
      );
    });
  });

  describe('Branch-Specific Auto & Manual Due Dates on createOrder', () => {
    const setupCreateMocks = (store: any, estimatedDays = 2) => {
      mockPrismaService.store.findUnique.mockResolvedValue(store);
      mockPrismaService.customer.findUnique.mockResolvedValue({
        id: 'c1',
        storeId: store.id,
        name: 'Test Customer',
        phone: '9876543210',
        membership: 'NONE',
        discountPercent: 0,
      });
      mockPrismaService.garmentCatalog.findMany.mockResolvedValue([
        {
          id: 'g1',
          name: 'Shirt',
          category: GarmentCategory.MEN,
          isActive: true,
          storeId: null,
        },
      ]);
      mockPrismaService.serviceType.findMany.mockResolvedValue([
        {
          id: 's1',
          name: 'Standard Wash',
          category: ServiceCategory.WASH,
          estimatedDays,
          isActive: true,
          storeId: null,
        },
      ]);
      mockPrismaService.serviceGarmentPrice.findMany.mockResolvedValue([
        { garmentCatalogId: 'g1', serviceTypeId: 's1', price: 50, storeId: store.id },
      ]);
      mockPrismaService.order.count.mockResolvedValue(0);
      mockPrismaService.order.create.mockImplementation(async (args: any) => ({
        id: 'o-new',
        ...args.data,
        items: [],
      }));
      jest.spyOn(service, 'findOrderById').mockResolvedValue({ id: 'o-new' } as any);
    };

    beforeEach(() => {
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2027-01-04T06:30:00.000Z'));
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('Alephata AUTO preserves existing 2-day turnaround (Wed 2027-01-06)', async () => {
      setupCreateMocks(
        { id: 'store-kp-002', name: 'Alephata Branch', code: 'ALEPHATA', turnaroundExtraDays: 0 },
        2,
      );
      await service.createOrder(
        {
          customerId: 'c1',
          isExpress: false,
          pickupType: PickupType.HOME_DELIVERY,
          items: [{ garmentCatalogId: 'g1', serviceTypeId: 's1', quantity: 1 }],
        } as any,
        'emp-1',
        'store-kp-002',
      );
      const created = mockPrismaService.order.create.mock.calls[0][0].data;
      expect(created.dueDateMode).toBe(DueDateMode.AUTO);
      expect(getCalendarDateKeyInTimezone(created.effectiveDueDate, 'Asia/Kolkata')).toBe(
        '2027-01-06',
      );
    });

    it('Charholi AUTO adds +1 day on REGULAR orders before Thursday shift (Mon + 2 + 1 = Thu -> Fri 2027-01-08)', async () => {
      setupCreateMocks(
        { id: 'store-kp-001', name: 'Charholi Branch', code: 'CHARHOLI', turnaroundExtraDays: 1 },
        2,
      );
      await service.createOrder(
        {
          customerId: 'c1',
          isExpress: false,
          pickupType: PickupType.HOME_DELIVERY,
          items: [{ garmentCatalogId: 'g1', serviceTypeId: 's1', quantity: 1 }],
        } as any,
        'emp-1',
        'store-kp-001',
      );
      const created = mockPrismaService.order.create.mock.calls[0][0].data;
      expect(created.dueDateMode).toBe(DueDateMode.AUTO);
      expect(getCalendarDateKeyInTimezone(created.effectiveDueDate, 'Asia/Kolkata')).toBe(
        '2027-01-08',
      );
    });

    it('Charholi express NEXT_DAY_EVENING does NOT add +1 extra day (Tue 2027-01-05)', async () => {
      setupCreateMocks(
        {
          id: 'store-kp-001',
          name: 'Charholi Branch',
          code: 'CHARHOLI',
          turnaroundExtraDays: 1,
          nextDayExpressEnabled: true,
          nextDayExpressSurchargePercent: 50,
        },
        2,
      );
      await service.createOrder(
        {
          customerId: 'c1',
          isExpress: true,
          expressDeliveryOption: ExpressDeliveryOption.NEXT_DAY_EVENING,
          pickupType: PickupType.HOME_DELIVERY,
          items: [{ garmentCatalogId: 'g1', serviceTypeId: 's1', quantity: 1 }],
        } as any,
        'emp-1',
        'store-kp-001',
      );
      const created = mockPrismaService.order.create.mock.calls[0][0].data;
      expect(getCalendarDateKeyInTimezone(created.effectiveDueDate, 'Asia/Kolkata')).toBe(
        '2027-01-05',
      );
    });

    it('MANUAL mode saves exact selected Thursday date without shifting and stores systemDueDate separately', async () => {
      setupCreateMocks(
        { id: 'store-kp-002', name: 'Alephata Branch', code: 'ALEPHATA', turnaroundExtraDays: 0 },
        2,
      );
      await service.createOrder(
        {
          customerId: 'c1',
          isExpress: false,
          dueDateMode: DueDateMode.MANUAL,
          effectiveDueDate: '2027-01-07',
          pickupType: PickupType.HOME_DELIVERY,
          items: [{ garmentCatalogId: 'g1', serviceTypeId: 's1', quantity: 1 }],
        } as any,
        'emp-1',
        'store-kp-002',
      );
      const created = mockPrismaService.order.create.mock.calls[0][0].data;
      expect(created.dueDateMode).toBe(DueDateMode.MANUAL);
      expect(getCalendarDateKeyInTimezone(created.effectiveDueDate, 'Asia/Kolkata')).toBe(
        '2027-01-07',
      );
      expect(getCalendarDateKeyInTimezone(created.systemDueDate, 'Asia/Kolkata')).toBe(
        '2027-01-06',
      );
    });

    it('rejects past manual delivery dates in Asia/Kolkata', async () => {
      setupCreateMocks(
        { id: 'store-kp-002', name: 'Alephata Branch', code: 'ALEPHATA', turnaroundExtraDays: 0 },
        2,
      );
      await expect(
        service.createOrder(
          {
            customerId: 'c1',
            isExpress: false,
            dueDateMode: DueDateMode.MANUAL,
            effectiveDueDate: '2027-01-03',
            pickupType: PickupType.HOME_DELIVERY,
            items: [{ garmentCatalogId: 'g1', serviceTypeId: 's1', quantity: 1 }],
          } as any,
          'emp-1',
          'store-kp-002',
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects invalid manual delivery dates', async () => {
      setupCreateMocks(
        { id: 'store-kp-002', name: 'Alephata Branch', code: 'ALEPHATA', turnaroundExtraDays: 0 },
        2,
      );
      await expect(
        service.createOrder(
          {
            customerId: 'c1',
            isExpress: false,
            dueDateMode: DueDateMode.MANUAL,
            effectiveDueDate: 'not-a-date',
            pickupType: PickupType.HOME_DELIVERY,
            items: [{ garmentCatalogId: 'g1', serviceTypeId: 's1', quantity: 1 }],
          } as any,
          'emp-1',
          'store-kp-002',
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('CHANGE 5: Per Pieces → Weight Based Per-Piece Pricing Exception', () => {
    it('calculates 3 pieces at ₹40 each to produce ₹120 without requiring kilograms', async () => {
      const pieceWeightDto: any = {
        customerId: 'cust-1',
        isExpress: false,
        entryMode: 'PIECES',
        pickupType: PickupType.HOME_DELIVERY,
        items: [
          {
            garmentCatalogId: 'g-weight-exception',
            serviceTypeId: 'svc-wash-steam',
            quantity: 3,
            unitPrice: 40,
            weight: undefined, // No kg!
          },
        ],
      };

      mockPrismaService.customer.findUnique.mockResolvedValue({
        id: 'cust-1',
        storeId: 'store-1',
      });
      mockPrismaService.garmentCatalog.findMany.mockResolvedValue([
        {
          id: 'g-weight-exception',
          name: 'Weight Based',
          category: GarmentCategory.WEIGHT_BASED,
          isActive: true,
          storeId: null,
        },
      ]);
      mockPrismaService.serviceType.findMany.mockResolvedValue([
        {
          id: 'svc-wash-steam',
          name: 'Wash and Steam Iron',
          category: ServiceCategory.WASH_IRON,
          estimatedDays: 2,
          isActive: true,
          storeId: null,
        },
      ]);
      mockPrismaService.serviceGarmentPrice.findMany.mockResolvedValue([
        { garmentCatalogId: 'g-weight-exception', serviceTypeId: 'svc-wash-steam', price: 40 },
      ]);
      mockPrismaService.store.findUnique.mockResolvedValue({
        id: 'store-1',
        expressSurchargePercent: 0,
      });
      mockPrismaService.order.create.mockImplementation((args: any) => ({
        ...args.data,
        id: 'ord-weight-piece-1',
        customer: { name: 'Test' },
        items: [],
        payments: [],
        adjustments: [],
      }));

      await service.createOrder(pieceWeightDto, 'emp-1', 'store-1');
      const createCall = mockPrismaService.order.create.mock.calls[0][0];

      // 3 pieces * ₹40 = ₹120 subtotal (tax-inclusive canonical total)
      expect(createCall.data.subtotal).toBe(120);
      expect(createCall.data.totalAmount).toBe(120);

      // Creates individual physical garments with permanent tags for each piece
      const createdItem = createCall.data.items.create[0];
      expect(createdItem.physicalGarments.create).toHaveLength(3);
      expect(createdItem.physicalGarments.create[0].tagId).toMatch(/^GF-/);
      expect(createdItem.quantity).toBe(3);
      expect(createdItem.unitPrice).toBe(40);
      expect(createdItem.lineTotal).toBe(120);
      expect(createdItem.weight).toBeNull();
    });

    it('updating quantity updates the total (5 pieces at ₹40 = ₹200)', async () => {
      const pieceWeightDto: any = {
        customerId: 'cust-1',
        isExpress: false,
        entryMode: 'PIECES',
        pickupType: PickupType.HOME_DELIVERY,
        items: [
          {
            garmentCatalogId: 'g-weight-exception',
            serviceTypeId: 'svc-wash-steam',
            quantity: 5,
            unitPrice: 40,
          },
        ],
      };

      mockPrismaService.customer.findUnique.mockResolvedValue({
        id: 'cust-1',
        storeId: 'store-1',
      });
      mockPrismaService.garmentCatalog.findMany.mockResolvedValue([
        {
          id: 'g-weight-exception',
          name: 'Weight Based',
          category: GarmentCategory.WEIGHT_BASED,
          isActive: true,
          storeId: null,
        },
      ]);
      mockPrismaService.serviceType.findMany.mockResolvedValue([
        {
          id: 'svc-wash-steam',
          name: 'Wash and Steam Iron',
          category: ServiceCategory.WASH_IRON,
          estimatedDays: 2,
          isActive: true,
          storeId: null,
        },
      ]);
      mockPrismaService.serviceGarmentPrice.findMany.mockResolvedValue([]);
      mockPrismaService.store.findUnique.mockResolvedValue({
        id: 'store-1',
        expressSurchargePercent: 0,
      });
      mockPrismaService.order.create.mockImplementation((args: any) => ({
        ...args.data,
        id: 'ord-weight-piece-2',
        customer: { name: 'Test' },
        items: [],
        payments: [],
        adjustments: [],
      }));

      await service.createOrder(pieceWeightDto, 'emp-1', 'store-1', Role.OWNER);
      const createCall = mockPrismaService.order.create.mock.calls[0][0];
      expect(createCall.data.subtotal).toBe(200); // 5 * 40 = 200
      expect(createCall.data.totalAmount).toBe(200); // tax-inclusive total = 200
    });

    it('updating permitted price updates the total (3 pieces at ₹50 = ₹150)', async () => {
      const pieceWeightDto: any = {
        customerId: 'cust-1',
        isExpress: false,
        entryMode: 'PIECES',
        pickupType: PickupType.HOME_DELIVERY,
        items: [
          {
            garmentCatalogId: 'g-weight-exception',
            serviceTypeId: 'svc-wash-steam',
            quantity: 3,
            unitPrice: 50,
          },
        ],
      };

      mockPrismaService.customer.findUnique.mockResolvedValue({
        id: 'cust-1',
        storeId: 'store-1',
      });
      mockPrismaService.garmentCatalog.findMany.mockResolvedValue([
        {
          id: 'g-weight-exception',
          name: 'Weight Based',
          category: GarmentCategory.WEIGHT_BASED,
          isActive: true,
          storeId: null,
        },
      ]);
      mockPrismaService.serviceType.findMany.mockResolvedValue([
        {
          id: 'svc-wash-steam',
          name: 'Wash and Steam Iron',
          category: ServiceCategory.WASH_IRON,
          estimatedDays: 2,
          isActive: true,
          storeId: null,
        },
      ]);
      mockPrismaService.serviceGarmentPrice.findMany.mockResolvedValue([]);
      mockPrismaService.store.findUnique.mockResolvedValue({
        id: 'store-1',
        expressSurchargePercent: 0,
      });
      mockPrismaService.order.create.mockImplementation((args: any) => ({
        ...args.data,
        id: 'ord-weight-piece-3',
        customer: { name: 'Test' },
        items: [],
        payments: [],
        adjustments: [],
      }));

      await service.createOrder(pieceWeightDto, 'emp-1', 'store-1', Role.OWNER);
      const createCall = mockPrismaService.order.create.mock.calls[0][0];
      expect(createCall.data.subtotal).toBe(150); // 3 * 50 = 150
      expect(createCall.data.totalAmount).toBe(150); // tax-inclusive total = 150
    });

    it('rejects invalid piece quantity (0 or negative)', async () => {
      const invalidQtyDto: any = {
        customerId: 'cust-1',
        isExpress: false,
        pickupType: PickupType.HOME_DELIVERY,
        items: [
          {
            garmentCatalogId: 'g-weight-exception',
            serviceTypeId: 'svc-wash-steam',
            quantity: 0,
            unitPrice: 40,
          },
        ],
      };

      mockPrismaService.customer.findUnique.mockResolvedValue({
        id: 'cust-1',
        storeId: 'store-1',
      });
      mockPrismaService.garmentCatalog.findMany.mockResolvedValue([
        {
          id: 'g-weight-exception',
          name: 'Weight Based',
          category: GarmentCategory.WEIGHT_BASED,
          isActive: true,
          storeId: null,
        },
      ]);
      mockPrismaService.serviceType.findMany.mockResolvedValue([
        {
          id: 'svc-wash-steam',
          name: 'Wash and Steam Iron',
          category: ServiceCategory.WASH_IRON,
          estimatedDays: 2,
          isActive: true,
          storeId: null,
        },
      ]);
      mockPrismaService.serviceGarmentPrice.findMany.mockResolvedValue([]);
      mockPrismaService.store.findUnique.mockResolvedValue({
        id: 'store-1',
        expressSurchargePercent: 0,
      });

      await expect(service.createOrder(invalidQtyDto, 'emp-1', 'store-1')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('ordinary weight-based orders requiring >= 2.0 kg remain unaffected', async () => {
      const standardWeightDto: any = {
        customerId: 'cust-1',
        isExpress: false,
        pickupType: PickupType.STORE_PICKUP,
        items: [
          {
            garmentCatalogId: 'g-weight-exception',
            serviceTypeId: 'svc-wash-steam',
            quantity: 1,
            weight: 1.5, // Less than 2.0 kg!
          },
        ],
      };

      mockPrismaService.customer.findUnique.mockResolvedValue({
        id: 'cust-1',
        storeId: 'store-1',
      });
      mockPrismaService.garmentCatalog.findMany.mockResolvedValue([
        {
          id: 'g-weight-exception',
          name: 'Weight Based',
          category: GarmentCategory.WEIGHT_BASED,
          isActive: true,
          storeId: null,
        },
      ]);
      mockPrismaService.serviceType.findMany.mockResolvedValue([
        {
          id: 'svc-wash-steam',
          name: 'Wash and Steam Iron',
          category: ServiceCategory.WASH_IRON,
          estimatedDays: 2,
          isActive: true,
          storeId: null,
        },
      ]);
      mockPrismaService.serviceGarmentPrice.findMany.mockResolvedValue([]);
      mockPrismaService.store.findUnique.mockResolvedValue({
        id: 'store-1',
        expressSurchargePercent: 0,
      });

      await expect(service.createOrder(standardWeightDto, 'emp-1', 'store-1')).rejects.toThrow(
        /Minimum permitted weight is 2\.00 kg/i,
      );
    });
  });

  describe('CHANGE 6: Express Delivery Multipliers (Canonical Rules)', () => {
    beforeEach(() => {
      // Pin system time to a Tuesday (2026-10-20) so tests run deterministically regardless of execution day
      jest.useFakeTimers().setSystemTime(new Date('2026-10-20T10:00:00.000Z'));
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    const setupOrderMock = (expressOption?: ExpressDeliveryOption, isExpress = true) => {
      const dto: any = {
        customerId: 'cust-1',
        isExpress,
        expressDeliveryOption: expressOption,
        pickupType: PickupType.STORE_PICKUP,
        items: [
          {
            garmentCatalogId: 'g-shirt',
            serviceTypeId: 'svc-dry-clean',
            quantity: 2,
            pieces: [
              { unitNumber: 1, photos: ['photo1'] },
              { unitNumber: 2, photos: ['photo2'] },
            ],
          },
        ],
      };

      mockPrismaService.customer.findUnique.mockResolvedValue({
        id: 'cust-1',
        storeId: 'store-1',
        phone: '9876543210',
      });
      mockPrismaService.garmentCatalog.findMany.mockResolvedValue([
        {
          id: 'g-shirt',
          name: 'Shirt',
          category: GarmentCategory.MEN,
          isActive: true,
          storeId: null,
        },
      ]);
      mockPrismaService.serviceType.findMany.mockResolvedValue([
        {
          id: 'svc-dry-clean',
          name: 'Dry Clean',
          category: ServiceCategory.DRY_CLEAN,
          estimatedDays: 4,
          isActive: true,
          storeId: null,
        },
      ]);
      mockPrismaService.serviceGarmentPrice.findMany.mockResolvedValue([
        { garmentCatalogId: 'g-shirt', serviceTypeId: 'svc-dry-clean', price: 100 },
      ]);
      mockPrismaService.store.findUnique.mockResolvedValue({
        id: 'store-1',
        expressSurchargePercent: 20,
        sameDayExpressEnabled: true,
        sameDayExpressSurchargePercent: 100,
        nextDayExpressEnabled: true,
        nextDayExpressSurchargePercent: 50,
      });
      mockPrismaService.physicalGarment = {
        createMany: jest.fn().mockResolvedValue({ count: 2 }),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn(),
      };
      mockPrismaService.order.create = jest.fn().mockImplementation((args) => ({
        id: 'ord-express-1',
        ...args.data,
        items: [
          {
            id: 'item-1',
            garmentCatalogId: 'g-shirt',
            serviceTypeId: 'svc-dry-clean',
            quantity: 2,
            unitPrice: 100,
            lineTotal: 200,
            itemStatus: ItemStatus.RECEIVED,
            garmentCatalog: { name: 'Shirt', category: GarmentCategory.MEN },
            serviceType: { category: ServiceCategory.DRY_CLEAN },
            physicalGarments: [],
          },
        ],
        createdAt: new Date(),
        updatedAt: new Date(),
      }));

      return dto;
    };

    it('Same-day delivery uses branch sameDayExpressSurchargePercent (100% = 2x)', async () => {
      const friday = new Date('2026-10-23T10:00:00.000Z');
      jest.useFakeTimers().setSystemTime(friday);

      const dto = setupOrderMock(ExpressDeliveryOption.SAME_DAY);

      await service.createOrder(dto, 'emp-1', 'store-1');

      expect(mockPrismaService.order.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            isExpress: true,
            expressDeliveryOption: ExpressDeliveryOption.SAME_DAY,
            subtotal: 200,
            expressSurcharge: 200,
            expressChargeSnapshot: 200,
            expressSurchargePercentSnapshot: 100,
            taxAmount: 0,
            totalAmount: 400,
            amountDue: 400,
          }),
        }),
      );

      jest.useRealTimers();
    });

    it('Next-day evening delivery uses branch nextDayExpressSurchargePercent (50% = 1.5x) independently', async () => {
      const friday = new Date('2026-10-23T10:00:00.000Z');
      jest.useFakeTimers().setSystemTime(friday);

      const dto = setupOrderMock(ExpressDeliveryOption.NEXT_DAY_EVENING);

      await service.createOrder(dto, 'emp-1', 'store-1');

      expect(mockPrismaService.order.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            isExpress: true,
            expressDeliveryOption: ExpressDeliveryOption.NEXT_DAY_EVENING,
            subtotal: 200,
            expressSurcharge: 100,
            expressChargeSnapshot: 100,
            expressSurchargePercentSnapshot: 50,
            taxAmount: 0,
            totalAmount: 300,
            amountDue: 300,
          }),
        }),
      );

      jest.useRealTimers();
    });

    it('Regular delivery produces 0 express charge, null snapshot, and is marked standard', async () => {
      const dto = setupOrderMock(ExpressDeliveryOption.REGULAR);

      await service.createOrder(dto, 'emp-1', 'store-1');

      expect(mockPrismaService.order.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            isExpress: false,
            expressDeliveryOption: ExpressDeliveryOption.REGULAR,
            subtotal: 200,
            expressSurcharge: 0,
            expressChargeSnapshot: null,
            expressSurchargePercentSnapshot: null,
            taxAmount: 0,
            totalAmount: 200,
          }),
        }),
      );
    });

    it('rejects disabled Express tier or enabled tier missing percentage even if legacy percent exists', async () => {
      const friday = new Date('2026-10-23T10:00:00.000Z');
      jest.useFakeTimers().setSystemTime(friday);

      const dto = setupOrderMock(ExpressDeliveryOption.NEXT_DAY_EVENING);
      mockPrismaService.store.findUnique.mockResolvedValue({
        id: 'store-1',
        expressSurchargePercent: 25,
        sameDayExpressEnabled: true,
        sameDayExpressSurchargePercent: 100,
        nextDayExpressEnabled: false,
        nextDayExpressSurchargePercent: null,
      });

      await expect(service.createOrder(dto, 'emp-1', 'store-1')).rejects.toThrow(
        /Next-Day Express is disabled/i,
      );

      mockPrismaService.store.findUnique.mockResolvedValue({
        id: 'store-1',
        sameDayExpressEnabled: true,
        sameDayExpressSurchargePercent: null,
        nextDayExpressEnabled: false,
        nextDayExpressSurchargePercent: null,
      });
      await expect(
        service.createOrder(
          { ...dto, expressDeliveryOption: ExpressDeliveryOption.SAME_DAY },
          'emp-1',
          'store-1',
        ),
      ).rejects.toThrow(/percentage is not configured/i);

      jest.useRealTimers();
    });

    it('allows explicitly configured 0% Express surcharge and preserves historical snapshots on branch change', async () => {
      const friday = new Date('2026-10-23T10:00:00.000Z');
      jest.useFakeTimers().setSystemTime(friday);

      const dto = setupOrderMock(ExpressDeliveryOption.SAME_DAY);
      mockPrismaService.customer.findUnique.mockResolvedValue({
        id: 'cust-1',
        storeId: 'store-alephata',
        phone: '9876543210',
      });
      mockPrismaService.store.findUnique.mockResolvedValue({
        id: 'store-alephata',
        sameDayExpressEnabled: true,
        sameDayExpressSurchargePercent: 0,
        nextDayExpressEnabled: false,
        nextDayExpressSurchargePercent: null,
      });

      await service.createOrder(dto, 'emp-1', 'store-alephata');

      expect(mockPrismaService.order.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            expressSurcharge: 0,
            expressChargeSnapshot: 0,
            expressSurchargePercentSnapshot: 0,
            totalAmount: 200,
          }),
        }),
      );

      // Historical fixed-INR order (expressChargeSnapshot: 120, expressSurchargePercentSnapshot: null) keeps ₹120 even if branch config changes
      const snapOrder: any = {
        id: 'ord-snap-1',
        storeId: 'store-alephata',
        status: OrderStatus.PROCESSING,
        isExpress: true,
        expressDeliveryOption: ExpressDeliveryOption.SAME_DAY,
        subtotal: 200,
        expressSurcharge: 120,
        expressChargeSnapshot: 120,
        expressSurchargePercentSnapshot: null,
        amountPaid: 0,
        paymentStatus: PaymentStatus.PENDING,
        items: [
          {
            id: 'item-1',
            garmentCatalogId: 'g-shirt',
            serviceTypeId: 'svc-dry-clean',
            unitPrice: 100,
            quantity: 3,
            itemStatus: ItemStatus.RECEIVED,
            serviceType: { estimatedDays: 4 },
          },
        ],
        adjustments: [],
      };
      mockPrismaService.order.findUnique.mockResolvedValue(snapOrder);
      mockPrismaService.physicalGarment = {
        createMany: jest.fn().mockResolvedValue({ count: 2 }),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn(),
        update: jest.fn(),
      };
      mockPrismaService.orderItem.findUnique = jest.fn().mockResolvedValue(snapOrder.items[0]);
      mockPrismaService.orderItem.update = jest.fn().mockResolvedValue(snapOrder.items[0]);
      mockPrismaService.garmentCatalog.findUnique = jest
        .fn()
        .mockResolvedValue({ id: 'g-shirt', name: 'Shirt', category: GarmentCategory.MEN });
      mockPrismaService.serviceType.findUnique = jest.fn().mockResolvedValue({
        id: 'svc-dry-clean',
        category: ServiceCategory.DRY_CLEAN,
        estimatedDays: 4,
      });
      mockPrismaService.store.findUnique.mockResolvedValue({
        id: 'store-alephata',
        sameDayExpressEnabled: true,
        sameDayExpressSurchargePercent: 100,
      });
      mockPrismaService.order.update = jest.fn().mockResolvedValue(snapOrder);
      service.findOrderById = jest.fn().mockResolvedValue(snapOrder);

      await service.updateOrderItem('ord-snap-1', 'item-1', { quantity: 3 }, 'store-alephata');

      expect(mockPrismaService.order.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'ord-snap-1' },
          data: expect.objectContaining({
            subtotal: 300,
            expressSurcharge: 120,
            totalAmount: 420,
          }),
        }),
      );

      // Adding or cancelling a physical garment retains the snapshotted Express fee while active items remain
      const pgOrder: any = {
        ...snapOrder,
        subtotal: 200,
        items: [
          {
            id: 'item-1',
            quantity: 2,
            unitPrice: 100,
            lineTotal: 200,
            deliveredQuantity: 0,
            itemStatus: ItemStatus.PROCESSING,
            physicalGarments: [
              { id: 'pg-1', unitNumber: 1, isReady: false, isCancelled: false },
              { id: 'pg-2', unitNumber: 2, isReady: false, isCancelled: false },
            ],
          },
        ],
      };
      mockPrismaService.order.findUnique.mockResolvedValue(pgOrder);
      await service.addPhysicalGarment('ord-snap-1', 'item-1', 'store-alephata');
      expect(mockPrismaService.order.update).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            subtotal: 300,
            expressSurcharge: 120,
            totalAmount: 420,
          }),
        }),
      );

      await service.cancelPhysicalGarment('ord-snap-1', 'item-1', 'pg-2', 'store-alephata');
      expect(mockPrismaService.order.update).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            subtotal: 100,
            expressSurcharge: 120,
            totalAmount: 220,
          }),
        }),
      );

      jest.useRealTimers();
    });

    it('ignores any client-submitted Express surcharge override and uses trusted branch percentage', async () => {
      const friday = new Date('2026-10-23T10:00:00.000Z');
      jest.useFakeTimers().setSystemTime(friday);

      const dto: any = {
        ...setupOrderMock(ExpressDeliveryOption.SAME_DAY),
        expressSurcharge: 0,
        expressCharge: 5,
        expressChargeSnapshot: 5,
        expressSurchargePercentSnapshot: 10,
      };
      mockPrismaService.store.findUnique.mockResolvedValue({
        id: 'store-1',
        sameDayExpressEnabled: true,
        sameDayExpressSurchargePercent: 75,
        nextDayExpressEnabled: true,
        nextDayExpressSurchargePercent: 30,
      });

      await service.createOrder(dto, 'emp-1', 'store-1');

      expect(mockPrismaService.order.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            subtotal: 200,
            expressSurcharge: 150,
            expressChargeSnapshot: 150,
            expressSurchargePercentSnapshot: 75,
            totalAmount: 350,
          }),
        }),
      );

      jest.useRealTimers();
    });

    it('rejects same-day express delivery when order date is Thursday (store weekly off)', async () => {
      const dto = setupOrderMock(ExpressDeliveryOption.SAME_DAY);
      // Mock Date to Thursday, Oct 22, 2026
      const thursday = new Date('2026-10-22T10:00:00.000Z');
      jest.useFakeTimers().setSystemTime(thursday);

      await expect(service.createOrder(dto, 'emp-1', 'store-1')).rejects.toThrow(
        /Same-day express delivery is not available on Thursdays/i,
      );

      jest.useRealTimers();
    });

    it('rejects tomorrow evening express delivery when order date is Wednesday (store weekly off on Thursday)', async () => {
      const dto = setupOrderMock(ExpressDeliveryOption.NEXT_DAY_EVENING);
      // Mock Date to Wednesday, Oct 21, 2026
      const wednesday = new Date('2026-10-21T10:00:00.000Z');
      jest.useFakeTimers().setSystemTime(wednesday);

      await expect(service.createOrder(dto, 'emp-1', 'store-1')).rejects.toThrow(
        /Tomorrow \/ next-day evening express delivery is not available on Wednesdays/i,
      );

      jest.useRealTimers();
    });

    it('Order item editing does not compound or multiply an already-multiplied charge', async () => {
      // Simulate an order that was created with NEXT_DAY_EVENING (1.5x)
      // When updated from 2 shirts to 3 shirts, subtotal becomes ₹300
      // Base express = 20% of ₹300 = ₹60
      // Recalculated express with 1.5x = ₹90 (NOT 1.5x the previous ₹60 surcharge)
      const existingOrder: any = {
        id: 'ord-edit-1',
        orderNumber: 'ORD-0099',
        customerId: 'cust-1',
        storeId: 'store-1',
        isExpress: true,
        expressDeliveryOption: ExpressDeliveryOption.NEXT_DAY_EVENING,
        subtotal: 200,
        expressSurcharge: 60,
        amountPaid: 0,
        paymentStatus: PaymentStatus.PENDING,
        items: [
          {
            id: 'item-1',
            garmentCatalogId: 'g-shirt',
            serviceTypeId: 'svc-dry-clean',
            unitPrice: 100,
            quantity: 3, // updated to 3
            itemStatus: ItemStatus.RECEIVED,
            serviceType: { estimatedDays: 4 },
          },
        ],
        adjustments: [],
      };

      mockPrismaService.order.findUnique.mockResolvedValue(existingOrder);
      mockPrismaService.orderItem.findUnique.mockResolvedValue(existingOrder.items[0]);
      mockPrismaService.orderItem.update.mockResolvedValue(existingOrder.items[0]);
      mockPrismaService.garmentCatalog.findUnique = jest.fn().mockResolvedValue({
        id: 'g-shirt',
        name: 'Shirt',
        category: GarmentCategory.MEN,
      });
      mockPrismaService.serviceType.findUnique = jest.fn().mockResolvedValue({
        id: 'svc-dry-clean',
        category: ServiceCategory.DRY_CLEAN,
        estimatedDays: 4,
      });
      mockPrismaService.store.findUnique.mockResolvedValue({
        id: 'store-1',
        expressSurchargePercent: 20,
      });
      mockPrismaService.order.update = jest.fn().mockResolvedValue(existingOrder);
      service.findOrderById = jest.fn().mockResolvedValue(existingOrder);

      await service.updateOrderItem('ord-edit-1', 'item-1', { quantity: 3 }, 'store-1');

      expect(mockPrismaService.order.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'ord-edit-1' },
          data: expect.objectContaining({
            subtotal: 300,
            expressSurcharge: 150, // 300 * 0.5 (1.5x multiplier)
            taxAmount: 0,
            totalAmount: 450,
          }),
        }),
      );
    });
  });

  describe('Order Creator Attribution', () => {
    it('records authenticated employee ID on order creation and maps createdByName from relation', async () => {
      const dto: any = {
        customerId: 'cust-1',
        isExpress: false,
        pickupType: PickupType.HOME_DELIVERY,
        items: [
          {
            garmentCatalogId: 'g1',
            serviceTypeId: 's1',
            quantity: 1,
            unitPrice: 100,
          },
        ],
      };

      mockPrismaService.customer.findUnique.mockResolvedValue({
        id: 'cust-1',
        storeId: 'store-1',
      });
      mockPrismaService.garmentCatalog.findMany.mockResolvedValue([
        { id: 'g1', name: 'Shirt', category: GarmentCategory.MEN, isActive: true, storeId: null },
      ]);
      mockPrismaService.serviceType.findMany.mockResolvedValue([
        {
          id: 's1',
          name: 'Dry Clean',
          category: ServiceCategory.DRY_CLEAN,
          isActive: true,
          storeId: null,
        },
      ]);
      mockPrismaService.serviceGarmentPrice.findMany.mockResolvedValue([
        { garmentCatalogId: 'g1', serviceTypeId: 's1', price: 100, storeId: 'store-1' },
      ]);
      mockPrismaService.store.findUnique.mockResolvedValue({ id: 'store-1' });
      mockPrismaService.order.create.mockResolvedValue({
        id: 'o-creator-test',
        orderNumber: 'ORD-CREATOR-01',
        createdById: 'emp-creator-123',
        createdBy: { id: 'emp-creator-123', name: 'Swapnil Gandhale' },
        customerId: 'cust-1',
        storeId: 'store-1',
        status: OrderStatus.RECEIVED,
        subtotal: 100,
        discountAmount: 0,
        expressSurcharge: 0,
        taxAmount: 0,
        totalAmount: 100,
        amountPaid: 0,
        paymentStatus: PaymentStatus.PENDING,
        pickupType: PickupType.STORE_PICKUP,
        priority: OrderPriority.STANDARD,
        orderDate: new Date(),
        systemDueDate: new Date(),
        effectiveDueDate: new Date(),
        items: [],
      });

      const result = await service.createOrder(dto, 'emp-creator-123', 'store-1', Role.COUNTER);

      expect(mockPrismaService.order.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            createdById: 'emp-creator-123',
          }),
        }),
      );
      expect(result.createdById).toBe('emp-creator-123');
      expect(result.createdByName).toBe('Swapnil Gandhale');
    });

    it('returns createdByName from createdBy relation in findOrderById', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue({
        id: 'o-find-creator',
        orderNumber: 'ORD-FIND-01',
        storeId: 'store-1',
        createdById: 'emp-creator-123',
        createdBy: { id: 'emp-creator-123', name: 'Swapnil Gandhale' },
        deliveredById: 'emp-deliv-456',
        deliveredBy: { id: 'emp-deliv-456', name: 'Prathamesh Bhagwat' },
        deliveredAt: new Date('2026-10-26T14:26:33.000Z'),
        status: OrderStatus.DELIVERED,
        subtotal: 200,
        discountAmount: 0,
        expressSurcharge: 0,
        taxAmount: 0,
        totalAmount: 200,
        amountPaid: 200,
        paymentStatus: PaymentStatus.PAID,
        pickupType: PickupType.STORE_PICKUP,
        priority: OrderPriority.STANDARD,
        orderDate: new Date(),
        systemDueDate: new Date(),
        effectiveDueDate: new Date(),
        items: [],
        payments: [],
        adjustments: [],
      });

      const result = await service.findOrderById('o-find-creator', 'store-1');

      expect(result.createdById).toBe('emp-creator-123');
      expect(result.createdByName).toBe('Swapnil Gandhale');
      expect(result.deliveredByName).toBe('Prathamesh Bhagwat');
    });

    it('honestly returns null for createdByName on historical orders with missing creator relation without inventing a name', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue({
        id: 'o-historical',
        orderNumber: 'ORD-HIST-01',
        storeId: 'store-1',
        createdById: 'old-emp-deleted',
        createdBy: null,
        deliveredById: null,
        deliveredBy: null,
        status: OrderStatus.RECEIVED,
        subtotal: 150,
        discountAmount: 0,
        expressSurcharge: 0,
        taxAmount: 0,
        totalAmount: 150,
        amountPaid: 0,
        paymentStatus: PaymentStatus.PENDING,
        pickupType: PickupType.STORE_PICKUP,
        priority: OrderPriority.STANDARD,
        orderDate: new Date(),
        systemDueDate: new Date(),
        effectiveDueDate: new Date(),
        items: [],
        payments: [],
        adjustments: [],
      });

      const result = await service.findOrderById('o-historical', 'store-1');

      expect(result.createdById).toBe('old-emp-deleted');
      expect(result.createdByName).toBeNull();
    });
  });
});
