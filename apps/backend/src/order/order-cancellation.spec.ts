import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { OrderService } from './order.service';
import { OrderController } from './order.controller';
import { PrismaService } from '../prisma/prisma.service';
import { CatalogService } from '../catalog/catalog.service';
import { NotificationService } from '../notification/notification.service';
import { PaymentService } from '../payment/payment.service';
import { BranchAuthGuard } from '../auth/branch-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Reflector } from '@nestjs/core';
import {
  AdjustmentStatus,
  AdjustmentType,
  CancellationScope,
  DeliveryStatus,
  ExpressDeliveryOption,
  GarmentCategory,
  ItemStatus,
  NotificationChannel,
  NotificationEventType,
  OrderPriority,
  OrderStatus,
  PaymentStatus,
  PickupType,
  Role,
  ServiceCategory,
} from '@growfast/shared-types';
import { CancelOrderDto, CancelOrderItemsDto } from './dto/cancel-order.dto';

describe('Phase 3: Backend Order Cancellation Suite', () => {
  let service: OrderService;
  let paymentService: PaymentService;

  const mockNotificationService = {
    createNotificationEvent: jest.fn().mockResolvedValue({ id: 'notif-1' }),
  };

  let mockTx: any;
  let mockPrisma: any;

  const STORE_A = 'store-kp-001';
  const STORE_B = 'store-kp-002';
  const EMP_COUNTER = 'emp-counter-1';
  const EMP_MANAGER = 'emp-manager-1';
  const EMP_OWNER = 'emp-owner-1';

  const makePhysicalGarment = (overrides: Record<string, any> = {}) => ({
    id: 'pg-1',
    orderItemId: 'item-1',
    unitNumber: 1,
    tagId: 'GF-TAG001',
    isReady: false,
    isCancelled: false,
    isDelivered: false,
    deliveredAt: null,
    createdAt: new Date('2026-11-20T10:00:00Z'),
    updatedAt: new Date('2026-11-20T10:00:00Z'),
    photos: [],
    ...overrides,
  });

  const makeOrderItem = (overrides: Record<string, any> = {}) => ({
    id: 'item-1',
    orderId: 'ord-1',
    garmentCatalogId: 'garment-1',
    garmentCatalog: { id: 'garment-1', name: 'Shirt', category: GarmentCategory.MEN },
    serviceTypeId: 'svc-1',
    serviceType: { id: 'svc-1', name: 'Dry Clean', category: ServiceCategory.DRY_CLEAN },
    quantity: 3,
    originalQuantity: 3,
    cancelledQuantity: 0,
    weight: null,
    unitPrice: 100,
    lineTotal: 300,
    originalLineTotal: 300,
    colorTags: [],
    defectNotes: null,
    itemStatus: ItemStatus.PROCESSING,
    deliveredQuantity: 0,
    itemDueDate: null,
    cancelledAt: null,
    cancelledById: null,
    cancelledBy: null,
    cancellationReason: null,
    photos: [
      {
        id: 'photo-1',
        orderItemId: 'item-1',
        url: 'uploads/p1.jpg',
        type: 'FRONT',
        uploadedAt: new Date(),
      },
    ],
    physicalGarments: [
      makePhysicalGarment({ id: 'pg-1', unitNumber: 1, tagId: 'GF-001' }),
      makePhysicalGarment({ id: 'pg-2', unitNumber: 2, tagId: 'GF-002' }),
      makePhysicalGarment({ id: 'pg-3', unitNumber: 3, tagId: 'GF-003' }),
    ],
    ...overrides,
  });

  const makeOrder = (overrides: Record<string, any> = {}) => ({
    id: 'ord-1',
    orderNumber: 'ORD-000101',
    customerId: 'cust-1',
    customer: { id: 'cust-1', name: 'Asha Patil', phone: '9876543210', customerCode: 'CUS-000001' },
    orderDate: new Date('2026-11-20T09:00:00Z'),
    systemDueDate: new Date('2026-11-22T18:00:00Z'),
    effectiveDueDate: new Date('2026-11-22T18:00:00Z'),
    dueDateOverrideReason: null,
    dueDateOverriddenBy: null,
    isExpress: false,
    expressDeliveryOption: ExpressDeliveryOption.REGULAR,
    expressSurcharge: 0,
    expressChargeSnapshot: null,
    priority: OrderPriority.STANDARD,
    pickupType: PickupType.STORE_PICKUP,
    serviceSummary: 'Dry Clean × 3',
    status: OrderStatus.PROCESSING,
    subtotal: 300,
    discountAmount: 0,
    taxAmount: 0,
    totalAmount: 300,
    amountPaid: 0,
    amountDue: 300,
    paymentStatus: PaymentStatus.PENDING,
    storeId: STORE_A,
    store: {
      id: STORE_A,
      name: 'Charholi Branch',
      expressSurchargePercent: null,
      sameDayExpressEnabled: true,
      sameDayExpressSurchargePercent: 100,
      nextDayExpressEnabled: true,
      nextDayExpressSurchargePercent: 50,
    },
    createdById: EMP_COUNTER,
    createdBy: { id: EMP_COUNTER, name: 'Counter Staff' },
    deliveredAt: null,
    deliveredById: null,
    deliveredBy: null,
    cancelledAt: null,
    cancelledById: null,
    cancelledBy: null,
    cancellationReason: null,
    updatedAt: new Date('2026-11-20T09:30:00Z'),
    items: [makeOrderItem()],
    payments: [],
    adjustments: [],
    deliveryRecords: [],
    cancellations: [],
    ...overrides,
  });

  beforeEach(async () => {
    jest.clearAllMocks();

    mockTx = {
      order: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      orderItem: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      physicalGarment: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        count: jest.fn().mockResolvedValue(0),
      },
      deliveryRecord: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      orderCancellation: {
        create: jest.fn().mockImplementation(async ({ data }: any) => ({
          id: 'canc-001',
          ...data,
          cancelledBy: { id: data.cancelledById, name: 'Staff User' },
          createdAt: new Date('2026-11-27T12:00:00Z'),
        })),
        findMany: jest.fn().mockResolvedValue([]),
      },
      store: {
        findUnique: jest.fn(),
      },
      payment: {
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      },
      financialAdjustment: {
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      },
      orderPhoto: {
        delete: jest.fn(),
        deleteMany: jest.fn(),
      },
    };

    mockPrisma = {
      ...mockTx,
      $transaction: jest.fn(async (cb: any) => cb(mockTx)),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OrderService,
        PaymentService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: CatalogService, useValue: {} },
        { provide: NotificationService, useValue: mockNotificationService },
      ],
    }).compile();

    service = module.get<OrderService>(OrderService);
    paymentService = module.get<PaymentService>(PaymentService);
  });

  describe('1. Full-Order Cancellation', () => {
    it('cancels full order atomically, preserves photos/payments, creates audit record, and emits ORDER_CANCELLED', async () => {
      const originalOrder = makeOrder({
        isExpress: true,
        expressDeliveryOption: ExpressDeliveryOption.SAME_DAY,
        expressSurcharge: 120,
        expressChargeSnapshot: 120,
        discountAmount: 40,
        subtotal: 300,
        totalAmount: 380,
        amountPaid: 0,
        amountDue: 380,
      });

      const refreshedCancelled = makeOrder({
        ...originalOrder,
        status: OrderStatus.CANCELLED,
        subtotal: 0,
        discountAmount: 0,
        expressSurcharge: 0,
        taxAmount: 0,
        totalAmount: 0,
        amountDue: 0,
        paymentStatus: PaymentStatus.PENDING,
        cancelledAt: new Date('2026-11-27T12:00:00Z'),
        cancelledById: EMP_COUNTER,
        cancelledBy: { id: EMP_COUNTER, name: 'Counter Staff' },
        cancellationReason: 'Customer changed mind',
        items: [
          makeOrderItem({
            quantity: 0,
            lineTotal: 0,
            cancelledQuantity: 3,
            itemStatus: ItemStatus.CANCELLED,
          }),
        ],
        cancellations: [
          {
            id: 'canc-001',
            storeId: STORE_A,
            orderId: 'ord-1',
            scope: CancellationScope.FULL_ORDER,
            reason: 'Customer changed mind',
            cancelledById: EMP_COUNTER,
            cancelledBy: { name: 'Counter Staff' },
            previousTotal: 380,
            revisedTotal: 0,
            itemsSnapshot: [
              { orderItemId: 'item-1', quantityCancelled: 3, unitPrice: 100, amountCancelled: 300 },
            ],
            createdAt: new Date('2026-11-27T12:00:00Z'),
          },
        ],
      });

      mockTx.order.findUnique
        .mockResolvedValueOnce(originalOrder) // inside tx
        .mockResolvedValueOnce(refreshedCancelled); // findOrderById post-commit

      const res = await service.cancelOrder(
        'ord-1',
        '  Customer changed mind  ',
        STORE_A,
        EMP_COUNTER,
      );

      expect(res.previousTotal).toBe(380);
      expect(res.revisedTotal).toBe(0);
      expect(res.pendingRefundAmount).toBe(0);
      expect(res.cancellation.scope).toBe(CancellationScope.FULL_ORDER);
      expect(res.cancellation.reason).toBe('Customer changed mind');
      expect(res.order.status).toBe(OrderStatus.CANCELLED);
      // Zero-total unpaid order must NOT become REFUNDED
      expect(res.order.paymentStatus).toBe(PaymentStatus.PENDING);

      // Verify express waived & discount zeroed on full cancellation
      expect(mockTx.order.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: OrderStatus.CANCELLED,
            subtotal: 0,
            discountAmount: 0,
            expressSurcharge: 0,
            taxAmount: 0,
            totalAmount: 0,
            amountDue: 0,
            paymentStatus: PaymentStatus.PENDING,
            cancelledById: EMP_COUNTER,
            cancellationReason: 'Customer changed mind',
          }),
        }),
      );

      // Historical payments & photos remain untouched
      expect(mockTx.payment.update).not.toHaveBeenCalled();
      expect(mockTx.payment.delete).not.toHaveBeenCalled();
      expect(mockTx.financialAdjustment.create).not.toHaveBeenCalled();
      expect(mockTx.orderPhoto.delete).not.toHaveBeenCalled();
      expect(mockTx.orderPhoto.deleteMany).not.toHaveBeenCalled();

      // ORDER_CANCELLED notification emitted outside tx with cancellationId
      expect(mockNotificationService.createNotificationEvent).toHaveBeenCalledWith(
        STORE_A,
        NotificationEventType.ORDER_CANCELLED,
        NotificationChannel.SMS,
        '9876543210',
        'ord-1',
        'cust-1',
        expect.objectContaining({
          cancellationId: 'canc-001',
          scope: CancellationScope.FULL_ORDER,
          previousTotal: 380,
          revisedTotal: 0,
        }),
      );
    });

    it('rejects duplicate full-order cancellation when already CANCELLED', async () => {
      mockTx.order.findUnique.mockResolvedValueOnce(makeOrder({ status: OrderStatus.CANCELLED }));

      await expect(
        service.cancelOrder('ord-1', 'Duplicate attempt', STORE_A, EMP_OWNER),
      ).rejects.toThrow(BadRequestException);
      expect(mockTx.order.updateMany).not.toHaveBeenCalled();
    });

    it('rejects full-order cancellation when any piece has already been delivered', async () => {
      mockTx.order.findUnique.mockResolvedValueOnce(
        makeOrder({
          items: [
            makeOrderItem({
              deliveredQuantity: 1,
              physicalGarments: [
                makePhysicalGarment({
                  id: 'pg-1',
                  unitNumber: 1,
                  isReady: true,
                  isDelivered: true,
                }),
                makePhysicalGarment({ id: 'pg-2', unitNumber: 2 }),
                makePhysicalGarment({ id: 'pg-3', unitNumber: 3 }),
              ],
            }),
          ],
        }),
      );

      await expect(
        service.cancelOrder('ord-1', 'Full cancel after partial delivery', STORE_A, EMP_MANAGER),
      ).rejects.toThrow(/already been delivered/);
    });
  });

  describe('2. Selected-Item, Partial Quantity & Whole-Line Weight Cancellation', () => {
    it('cancels partial piece quantity (2 of 5 shirts), caps fixed discount, retains express charge, and calculates pending refund', async () => {
      const orderWithTwoItems = makeOrder({
        isExpress: true,
        expressDeliveryOption: ExpressDeliveryOption.NEXT_DAY_EVENING,
        expressSurcharge: 60,
        expressChargeSnapshot: 60,
        discountAmount: 250,
        subtotal: 700, // (5 * 100) + (1 * 200)
        totalAmount: 510, // 700 - 250 + 60
        amountPaid: 400,
        amountDue: 110,
        paymentStatus: PaymentStatus.PARTIAL,
        payments: [{ id: 'pay-1', amount: 400, createdAt: new Date() }],
        items: [
          makeOrderItem({
            id: 'item-shirts',
            quantity: 5,
            originalQuantity: 5,
            unitPrice: 100,
            lineTotal: 500,
            originalLineTotal: 500,
            physicalGarments: [
              makePhysicalGarment({ id: 's1', unitNumber: 1, isReady: true }),
              makePhysicalGarment({ id: 's2', unitNumber: 2, isReady: false }),
              makePhysicalGarment({ id: 's3', unitNumber: 3, isReady: false }),
              makePhysicalGarment({ id: 's4', unitNumber: 4, isReady: false }),
              makePhysicalGarment({ id: 's5', unitNumber: 5, isReady: false }),
            ],
          }),
          makeOrderItem({
            id: 'item-blazer',
            quantity: 1,
            originalQuantity: 1,
            unitPrice: 200,
            lineTotal: 200,
            originalLineTotal: 200,
            itemStatus: ItemStatus.CANCELLED,
            physicalGarments: [],
          }),
        ],
      });

      // Wait: active initially is item-shirts (5*100=500); blazer already cancelled -> suppose initially total was 510:
      // Active before: 5*100 = 500; Wait: make blazer active initially with 200 so subtotal 700 -> cancel entire blazer (200) + 3 shirts (300) = 500 cancelled!
      orderWithTwoItems.items[1] = makeOrderItem({
        id: 'item-blazer',
        quantity: 1,
        originalQuantity: 1,
        unitPrice: 200,
        lineTotal: 200,
        originalLineTotal: 200,
        itemStatus: ItemStatus.READY,
        physicalGarments: [makePhysicalGarment({ id: 'b1', unitNumber: 1, isReady: true })],
      });

      mockTx.order.findUnique.mockResolvedValueOnce(orderWithTwoItems).mockResolvedValueOnce({
        ...orderWithTwoItems,
        subtotal: 200,
        discountAmount: 200,
        expressSurcharge: 60,
        totalAmount: 60,
        amountDue: 0,
        paymentStatus: PaymentStatus.PAID,
        items: [
          makeOrderItem({
            id: 'item-shirts',
            quantity: 2,
            originalQuantity: 5,
            cancelledQuantity: 3,
            unitPrice: 100,
            lineTotal: 200,
            originalLineTotal: 500,
          }),
          makeOrderItem({
            id: 'item-blazer',
            quantity: 0,
            originalQuantity: 1,
            cancelledQuantity: 1,
            unitPrice: 200,
            lineTotal: 0,
            originalLineTotal: 200,
            itemStatus: ItemStatus.CANCELLED,
          }),
        ],
        cancellations: [
          {
            id: 'canc-001',
            storeId: STORE_A,
            orderId: 'ord-1',
            scope: CancellationScope.PARTIAL_ITEMS,
            reason: 'Customer reduced items',
            cancelledById: EMP_MANAGER,
            cancelledBy: { name: 'Staff User' },
            previousTotal: 510,
            revisedTotal: 60,
            itemsSnapshot: [],
            createdAt: new Date('2026-11-27T12:00:00Z'),
          },
        ],
      });

      const res = await service.cancelOrderItems(
        'ord-1',
        {
          reason: 'Customer reduced items',
          items: [
            { orderItemId: 'item-shirts', quantity: 3 },
            { orderItemId: 'item-blazer', cancelEntireItem: true },
          ],
        },
        STORE_A,
        EMP_MANAGER,
      );

      // Active subtotal left = 2 shirts * 100 = 200. Fixed discount 250 capped at 200!
      // Express flat 60 retained because 2 shirts remain active -> revisedTotal = 0 + 60 = 60.
      // Paid = 400 -> pendingRefundAmount = 340, paymentStatus stays PAID (no auto refund!)
      expect(res.previousTotal).toBe(510);
      expect(res.revisedTotal).toBe(60);
      expect(res.pendingRefundAmount).toBe(340);
      expect(res.cancellation.scope).toBe(CancellationScope.PARTIAL_ITEMS);

      // Prefer non-ready shirts (s2, s3, s4) before s1 when cancelling by quantity
      const pgCancelledCalls = mockTx.physicalGarment.updateMany.mock.calls.map(
        (c: any) => c[0].where.id,
      );
      expect(pgCancelledCalls).toEqual(['s2', 's3', 's4', 'b1']);

      expect(mockTx.order.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            subtotal: 200,
            discountAmount: 200,
            expressSurcharge: 60,
            totalAmount: 60,
            amountDue: 0,
            paymentStatus: PaymentStatus.PAID,
          }),
        }),
      );
      expect(mockTx.financialAdjustment.create).not.toHaveBeenCalled();
    });

    it('supports whole-line weight-based cancellation and rejects partial weight quantity cancellation', async () => {
      const weightOrder = makeOrder({
        subtotal: 400,
        totalAmount: 400,
        amountDue: 400,
        items: [
          makeOrderItem({
            id: 'item-w',
            quantity: 8,
            originalQuantity: 8,
            weight: 4.0,
            unitPrice: 100,
            lineTotal: 400,
            originalLineTotal: 400,
            physicalGarments: [
              makePhysicalGarment({ id: 'w-pg-1', orderItemId: 'item-w', unitNumber: 1 }),
            ],
          }),
        ],
      });

      mockTx.order.findUnique.mockResolvedValueOnce(weightOrder);
      await expect(
        service.cancelOrderItemQuantity(
          'ord-1',
          'item-w',
          { quantity: 2, reason: 'Partial weight attempt' },
          STORE_A,
          EMP_COUNTER,
        ),
      ).rejects.toThrow(/whole-line cancellation only/);

      mockTx.order.findUnique.mockResolvedValueOnce(weightOrder).mockResolvedValueOnce({
        ...weightOrder,
        status: OrderStatus.CANCELLED,
        subtotal: 0,
        totalAmount: 0,
        amountDue: 0,
      });

      const okRes = await service.cancelOrderItemQuantity(
        'ord-1',
        'item-w',
        { cancelEntireItem: true, reason: 'Whole weight line cancelled' },
        STORE_A,
        EMP_COUNTER,
      );

      expect(okRes.revisedTotal).toBe(0);
      expect(okRes.cancellation.scope).toBe(CancellationScope.FULL_ORDER);
      expect(okRes.cancellation.itemsSnapshot[0]).toMatchObject({
        isWeightBased: true,
        weightCancelled: 4.0,
        quantityCancelled: 8,
        amountCancelled: 400,
      });
    });

    it('supports cancelling specific garmentIds and rejects invalid/excessive/duplicate inputs', async () => {
      const order = makeOrder();
      await expect(service.cancelOrder('ord-1', '   ', STORE_A, EMP_COUNTER)).rejects.toThrow(
        BadRequestException,
      );
      await expect(
        service.cancelOrderItems('ord-1', { items: [], reason: 'No items' }, STORE_A, EMP_COUNTER),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.cancelOrderItems(
          'ord-1',
          { items: [{ orderItemId: 'item-1', quantity: 0 }], reason: 'Zero qty' },
          STORE_A,
          EMP_COUNTER,
        ),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.cancelOrderItems(
          'ord-1',
          { items: [{ orderItemId: 'item-1', quantity: 1.5 }], reason: 'Float qty' },
          STORE_A,
          EMP_COUNTER,
        ),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.cancelOrderItems(
          'ord-1',
          {
            items: [
              { orderItemId: 'item-1', quantity: 1 },
              { orderItemId: 'item-1', quantity: 1 },
            ],
            reason: 'Dup item',
          },
          STORE_A,
          EMP_COUNTER,
        ),
      ).rejects.toThrow(BadRequestException);

      mockTx.order.findUnique.mockResolvedValueOnce(order);
      await expect(
        service.cancelOrderItems(
          'ord-1',
          { items: [{ orderItemId: 'item-1', quantity: 5 }], reason: 'Exceeds active' },
          STORE_A,
          EMP_COUNTER,
        ),
      ).rejects.toThrow(/Only 3 undelivered piece/);
    });
  });

  describe('3. Delivery Coordination & Protection', () => {
    it('blocks both full and partial cancellation when a delivery is IN_TRANSIT or order is OUT_FOR_DELIVERY', async () => {
      mockTx.order.findUnique.mockResolvedValueOnce(
        makeOrder({
          status: OrderStatus.READY,
          deliveryRecords: [{ id: 'del-1', status: DeliveryStatus.IN_TRANSIT }],
        }),
      );
      await expect(service.cancelOrder('ord-1', 'Too late', STORE_A, EMP_OWNER)).rejects.toThrow(
        /IN_TRANSIT/,
      );

      mockTx.order.findUnique.mockResolvedValueOnce(
        makeOrder({
          status: OrderStatus.OUT_FOR_DELIVERY,
          deliveryRecords: [{ id: 'del-1', status: DeliveryStatus.IN_TRANSIT }],
        }),
      );
      await expect(
        service.cancelOrderItems(
          'ord-1',
          { items: [{ orderItemId: 'item-1', quantity: 1 }], reason: 'Partial in transit' },
          STORE_A,
          EMP_OWNER,
        ),
      ).rejects.toThrow(/IN_TRANSIT/);
    });

    it('keeps SCHEDULED and ASSIGNED deliveries untouched during partial cancellation', async () => {
      const orderWithTwoLines = makeOrder({
        status: OrderStatus.READY,
        subtotal: 200,
        totalAmount: 200,
        amountDue: 200,
        deliveryRecords: [
          { id: 'del-sched', status: DeliveryStatus.SCHEDULED, notes: null },
          { id: 'del-assign', status: DeliveryStatus.ASSIGNED, notes: null },
        ],
        items: [
          makeOrderItem({
            id: 'item-1',
            quantity: 1,
            originalQuantity: 1,
            lineTotal: 100,
            originalLineTotal: 100,
            itemStatus: ItemStatus.READY,
            physicalGarments: [makePhysicalGarment({ id: 'pg-1', isReady: true })],
          }),
          makeOrderItem({
            id: 'item-2',
            quantity: 1,
            originalQuantity: 1,
            lineTotal: 100,
            originalLineTotal: 100,
            itemStatus: ItemStatus.READY,
            physicalGarments: [
              makePhysicalGarment({ id: 'pg-2', orderItemId: 'item-2', isReady: true }),
            ],
          }),
        ],
      });

      mockTx.order.findUnique
        .mockResolvedValueOnce(orderWithTwoLines)
        .mockResolvedValueOnce({ ...orderWithTwoLines, subtotal: 100, totalAmount: 100 });

      await service.cancelOrderItems(
        'ord-1',
        { items: [{ orderItemId: 'item-1', cancelEntireItem: true }], reason: 'Drop 1 item' },
        STORE_A,
        EMP_COUNTER,
      );

      expect(mockTx.deliveryRecord.updateMany).not.toHaveBeenCalled();
    });

    it('transitions both SCHEDULED and ASSIGNED deliveries to CANCELLED on full cancellation while leaving COMPLETED and FAILED untouched', async () => {
      const mixedDeliveryOrder = makeOrder({
        status: OrderStatus.READY,
        deliveryRecords: [
          { id: 'del-sched', status: DeliveryStatus.SCHEDULED, notes: null },
          { id: 'del-assign', status: DeliveryStatus.ASSIGNED, notes: 'Morning slot' },
          { id: 'del-failed', status: DeliveryStatus.FAILED, notes: 'Customer away earlier' },
          { id: 'del-done', status: DeliveryStatus.COMPLETED, notes: 'First partial leg' },
        ],
      });
      mockTx.order.findUnique.mockResolvedValueOnce(mixedDeliveryOrder).mockResolvedValueOnce({
        ...mixedDeliveryOrder,
        status: OrderStatus.CANCELLED,
        subtotal: 0,
        totalAmount: 0,
      });

      await service.cancelOrder('ord-1', 'Customer away', STORE_A, EMP_MANAGER);

      expect(mockTx.deliveryRecord.updateMany).toHaveBeenCalledTimes(2);
      expect(mockTx.deliveryRecord.updateMany).toHaveBeenCalledWith({
        where: { id: 'del-sched', status: DeliveryStatus.SCHEDULED },
        data: {
          status: DeliveryStatus.CANCELLED,
          notes: 'Order cancelled: Customer away',
        },
      });
      expect(mockTx.deliveryRecord.updateMany).toHaveBeenCalledWith({
        where: { id: 'del-assign', status: DeliveryStatus.ASSIGNED },
        data: {
          status: DeliveryStatus.CANCELLED,
          notes: 'Morning slot | Order cancelled: Customer away',
        },
      });
    });

    it('hydrates activeDeliveryStatus, deliveryRecords with orderStatus, and explicit quantity fields on findOrderById including null legacy originalQuantity', async () => {
      const legacyOrder = makeOrder({
        status: OrderStatus.READY,
        deliveryRecords: [
          {
            id: 'del-1',
            orderId: 'ord-1',
            order: {
              orderNumber: 'ORD-100',
              status: OrderStatus.READY,
              customer: { name: 'Riya' },
            },
            address: 'MG Road',
            riderId: null,
            rider: null,
            status: DeliveryStatus.SCHEDULED,
            scheduledAt: null,
            completedAt: null,
            proofPhotoUrl: null,
            notes: null,
            createdAt: new Date('2026-11-26T09:00:00.000Z'),
            updatedAt: new Date('2026-11-26T09:00:00.000Z'),
          },
        ],
        items: [
          makeOrderItem({
            id: 'item-legacy',
            quantity: 5,
            originalQuantity: null,
            cancelledQuantity: 1,
            deliveredQuantity: 2,
            itemStatus: ItemStatus.PROCESSING,
            physicalGarments: [
              makePhysicalGarment({ id: 'pg-1', unitNumber: 1, isDelivered: true }),
              makePhysicalGarment({ id: 'pg-2', unitNumber: 2, isDelivered: true }),
              makePhysicalGarment({ id: 'pg-3', unitNumber: 3 }),
              makePhysicalGarment({ id: 'pg-4', unitNumber: 4 }),
              makePhysicalGarment({ id: 'pg-5', unitNumber: 5, isCancelled: true }),
            ],
          }),
        ],
      });

      mockPrisma.order.findUnique.mockResolvedValueOnce(legacyOrder);

      const dto = await service.findOrderById('ord-1', STORE_A);

      expect((dto as any).activeDeliveryStatus).toBe(DeliveryStatus.SCHEDULED);
      expect((dto as any).deliveryRecords).toHaveLength(1);
      expect((dto as any).deliveryRecords[0].orderStatus).toBe(OrderStatus.READY);
      expect((dto as any).items[0]).toMatchObject({
        id: 'item-legacy',
        quantity: 5,
        originalQuantity: null,
        cancelledQuantity: 1,
        deliveredQuantity: 2,
        activeQuantity: 4,
        remainingCancellableQuantity: 2,
      });
    });
  });

  describe('4. Historical Mixed-Data Compatibility & Canonical OrderStatus Derivation', () => {
    it('resolves historical non-decremented mixed-data item safely without over-cancelling or fabricating originalQuantity', async () => {
      // Legacy mixed row: quantity=5, deliveredQuantity=2, cancelledQuantity=1, originalQuantity=null
      // 5 PGs: pg1, pg2 delivered; pg3, pg4 active undelivered; pg5 already cancelled -> ONLY 2 remain active undelivered!
      const mixedLegacyOrder = makeOrder({
        subtotal: 1000,
        totalAmount: 1000,
        amountDue: 1000,
        items: [
          makeOrderItem({
            id: 'item-mixed',
            quantity: 5,
            originalQuantity: null,
            originalLineTotal: null,
            cancelledQuantity: 1,
            unitPrice: 200,
            lineTotal: 1000,
            deliveredQuantity: 2,
            itemStatus: ItemStatus.PROCESSING,
            physicalGarments: [
              makePhysicalGarment({ id: 'pg1', unitNumber: 1, isReady: true, isDelivered: true }),
              makePhysicalGarment({ id: 'pg2', unitNumber: 2, isReady: true, isDelivered: true }),
              makePhysicalGarment({ id: 'pg3', unitNumber: 3, isReady: false, isDelivered: false }),
              makePhysicalGarment({ id: 'pg4', unitNumber: 4, isReady: false, isDelivered: false }),
              makePhysicalGarment({ id: 'pg5', unitNumber: 5, isReady: false, isCancelled: true }),
            ],
          }),
        ],
      });

      // Trying to cancel 3 exceeds the 2 remaining undelivered active pieces (even though 5 - 1 = 4 naively!)
      mockTx.order.findUnique.mockResolvedValueOnce(mixedLegacyOrder);
      await expect(
        service.cancelOrderItemQuantity(
          'ord-1',
          'item-mixed',
          { quantity: 3, reason: 'Excess on legacy' },
          STORE_A,
          EMP_OWNER,
        ),
      ).rejects.toThrow(/Only 2 undelivered piece/);

      // Cancelling both remaining undelivered pieces (2) leaves ONLY the 2 delivered pieces -> ItemStatus.DELIVERED & OrderStatus.DELIVERED!
      mockTx.order.findUnique
        .mockResolvedValueOnce(mixedLegacyOrder)
        .mockResolvedValueOnce({ ...mixedLegacyOrder, status: OrderStatus.DELIVERED });

      const res = await service.cancelOrderItemQuantity(
        'ord-1',
        'item-mixed',
        { quantity: 2, reason: 'Cancel remaining undelivered' },
        STORE_A,
        EMP_OWNER,
      );

      expect(res.revisedTotal).toBe(400); // 2 remaining active * 200
      expect(mockTx.orderItem.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            quantity: 2,
            lineTotal: 400,
            cancelledQuantity: 3,
            originalQuantity: null,
            originalLineTotal: null,
            itemStatus: ItemStatus.DELIVERED,
          }),
        }),
      );
      expect(mockTx.order.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: OrderStatus.DELIVERED,
            totalAmount: 400,
          }),
        }),
      );
    });

    it('supports legacy zero-garment items (physicalGarments: []) accurately', async () => {
      const legacyNoPgOrder = makeOrder({
        subtotal: 400,
        totalAmount: 400,
        items: [
          makeOrderItem({
            id: 'item-legacy',
            quantity: 4,
            originalQuantity: null,
            originalLineTotal: null,
            cancelledQuantity: 0,
            unitPrice: 100,
            lineTotal: 400,
            deliveredQuantity: 1,
            physicalGarments: [],
          }),
        ],
      });

      mockTx.order.findUnique
        .mockResolvedValueOnce(legacyNoPgOrder)
        .mockResolvedValueOnce({ ...legacyNoPgOrder, subtotal: 200, totalAmount: 200 });

      const res = await service.cancelOrderItemQuantity(
        'ord-1',
        'item-legacy',
        { quantity: 2, reason: 'Partial legacy without PGs' },
        STORE_A,
        EMP_COUNTER,
      );

      expect(res.revisedTotal).toBe(200);
      expect(mockTx.orderItem.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            quantity: 2,
            lineTotal: 200,
            cancelledQuantity: 2,
            originalQuantity: 4,
            originalLineTotal: 400,
          }),
        }),
      );
    });
  });

  describe('5. Concurrency, OCC Races, Transaction Rollback & P2034 Retry', () => {
    it('detects OCC race when OrderItem updateMany returns count 0 (cancellation racing with delivery)', async () => {
      mockTx.order.findUnique.mockResolvedValueOnce(makeOrder());
      mockTx.orderItem.updateMany.mockResolvedValueOnce({ count: 0 });

      await expect(
        service.cancelOrder('ord-1', 'Race condition', STORE_A, EMP_COUNTER),
      ).rejects.toThrow(ConflictException);
      expect(mockNotificationService.createNotificationEvent).not.toHaveBeenCalled();
    });

    it('detects OCC race when DeliveryRecord moves to IN_TRANSIT concurrently', async () => {
      mockTx.order.findUnique.mockResolvedValueOnce(
        makeOrder({ deliveryRecords: [{ id: 'del-1', status: DeliveryStatus.ASSIGNED }] }),
      );
      mockTx.deliveryRecord.updateMany.mockResolvedValueOnce({ count: 0 });

      await expect(
        service.cancelOrder('ord-1', 'Delivery race', STORE_A, EMP_OWNER),
      ).rejects.toThrow(ConflictException);
    });

    it('rolls back cleanly if append-only audit write fails mid-transaction', async () => {
      mockTx.order.findUnique.mockResolvedValueOnce(makeOrder());
      mockTx.orderCancellation.create.mockRejectedValueOnce(new Error('DB write error'));

      await expect(
        service.cancelOrder('ord-1', 'Audit failure', STORE_A, EMP_OWNER),
      ).rejects.toThrow('DB write error');
      expect(mockNotificationService.createNotificationEvent).not.toHaveBeenCalled();
    });

    it('stops retrying P2034 after bounded maximum attempts (3) without unbounded loop', async () => {
      mockPrisma.$transaction.mockRejectedValue({ code: 'P2034' });

      await expect(
        service.cancelOrder('ord-1', 'Exhaust retries', STORE_A, EMP_COUNTER),
      ).rejects.toEqual({ code: 'P2034' });
      expect(mockPrisma.$transaction).toHaveBeenCalledTimes(3);
    });

    it('rejects recordPickup on CANCELLED orders and on cancelled items', async () => {
      mockTx.order.findUnique.mockResolvedValueOnce(makeOrder({ status: OrderStatus.CANCELLED }));
      await expect(
        service.recordPickup('ord-1', { garmentIds: ['pg-1'] }, EMP_COUNTER, STORE_A),
      ).rejects.toThrow(/cancelled order/i);

      mockTx.order.findUnique.mockResolvedValueOnce(
        makeOrder({
          status: OrderStatus.READY,
          items: [
            makeOrderItem({
              id: 'item-canc',
              itemStatus: ItemStatus.CANCELLED,
              physicalGarments: [],
            }),
          ],
        }),
      );
      await expect(
        service.recordPickup(
          'ord-1',
          { legacyItems: [{ itemId: 'item-canc', quantity: 1 }] },
          EMP_COUNTER,
          STORE_A,
        ),
      ).rejects.toThrow(/cancelled item/i);
    });

    it('retries bounded P2034 serialization conflict and succeeds on retry', async () => {
      const order = makeOrder();
      mockPrisma.$transaction
        .mockRejectedValueOnce({ code: 'P2034' })
        .mockImplementationOnce(async (cb: any) => cb(mockTx));

      mockTx.order.findUnique.mockResolvedValueOnce(order).mockResolvedValueOnce({
        ...order,
        status: OrderStatus.CANCELLED,
        subtotal: 0,
        totalAmount: 0,
      });

      const res = await service.cancelOrder('ord-1', 'P2034 retry test', STORE_A, EMP_COUNTER);
      expect(res.order.status).toBe(OrderStatus.CANCELLED);
      expect(mockPrisma.$transaction).toHaveBeenCalledTimes(2);
    });

    it('does not roll back committed cancellation when notification emission rejects', async () => {
      const order = makeOrder();
      mockTx.order.findUnique.mockResolvedValueOnce(order).mockResolvedValueOnce({
        ...order,
        status: OrderStatus.CANCELLED,
        subtotal: 0,
        totalAmount: 0,
      });
      mockNotificationService.createNotificationEvent.mockRejectedValueOnce(
        new Error('WhatsApp offline'),
      );

      const res = await service.cancelOrder('ord-1', 'Notif fail resilient', STORE_A, EMP_OWNER);
      expect(res.order.status).toBe(OrderStatus.CANCELLED);
    });
  });

  describe('6. Store Isolation, IDOR & Guard Security', () => {
    it('blocks cross-store cancellation and cancellation history access (IDOR)', async () => {
      mockTx.order.findUnique.mockResolvedValue(makeOrder({ storeId: STORE_B }));

      await expect(service.cancelOrder('ord-1', 'IDOR full', STORE_A, EMP_OWNER)).rejects.toThrow(
        NotFoundException,
      );
      await expect(
        service.cancelOrderItems(
          'ord-1',
          { items: [{ orderItemId: 'item-1', quantity: 1 }], reason: 'IDOR partial' },
          STORE_A,
          EMP_OWNER,
        ),
      ).rejects.toThrow(NotFoundException);
      await expect(service.getOrderCancellations('ord-1', STORE_A)).rejects.toThrow(
        NotFoundException,
      );
      expect(mockTx.orderCancellation.findMany).not.toHaveBeenCalled();
    });

    it('retrieves append-only cancellation history entries in reverse chronological order for the authenticated store', async () => {
      mockTx.order.findUnique.mockResolvedValueOnce({ id: 'ord-1', storeId: STORE_A });
      mockTx.orderCancellation.findMany.mockResolvedValueOnce([
        {
          id: 'canc-2',
          storeId: STORE_A,
          orderId: 'ord-1',
          scope: CancellationScope.PARTIAL_ITEMS,
          reason: 'Second item removed',
          cancelledById: EMP_MANAGER,
          cancelledBy: { name: 'Manager One' },
          previousTotal: 300,
          revisedTotal: 200,
          itemsSnapshot: [
            { orderItemId: 'item-1', quantityCancelled: 1, unitPrice: 100, amountCancelled: 100 },
          ],
          createdAt: new Date('2026-11-27T12:10:00Z'),
        },
        {
          id: 'canc-1',
          storeId: STORE_A,
          orderId: 'ord-1',
          scope: CancellationScope.PARTIAL_ITEMS,
          reason: 'First item removed',
          cancelledById: EMP_COUNTER,
          cancelledBy: { name: 'Counter One' },
          previousTotal: 400,
          revisedTotal: 300,
          itemsSnapshot: [
            { orderItemId: 'item-1', quantityCancelled: 1, unitPrice: 100, amountCancelled: 100 },
          ],
          createdAt: new Date('2026-11-27T12:00:00Z'),
        },
      ]);

      const history = await service.getOrderCancellations('ord-1', STORE_A);
      expect(history).toHaveLength(2);
      expect(history[0].id).toBe('canc-2');
      expect(history[0].cancelledByName).toBe('Manager One');
      expect(history[1].id).toBe('canc-1');
    });

    it('blocks updating or marking ready on CANCELLED order/items', async () => {
      mockTx.order.findUnique.mockResolvedValueOnce(makeOrder({ status: OrderStatus.CANCELLED }));
      await expect(
        service.markPhysicalGarmentReady('ord-1', 'item-1', 'pg-1', true, STORE_A),
      ).rejects.toThrow(/cancelled order/i);

      mockTx.order.findUnique.mockResolvedValueOnce(makeOrder({ status: OrderStatus.CANCELLED }));
      await expect(
        service.updateOrderItem('ord-1', 'item-1', { notes: 'edit' } as any, STORE_A),
      ).rejects.toThrow(/cancelled order/i);
    });

    it('enforces BranchAuthGuard, RolesGuard, and ValidationPipe across OWNER, MANAGER, COUNTER, and rejects DELIVERY & branch spoofing', async () => {
      const guard = new BranchAuthGuard();
      const rolesGuard = new RolesGuard(new Reflector());
      const pipe = new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      });

      const makeCtx = (user: any, headers: Record<string, string> = {}) =>
        ({
          switchToHttp: () => ({
            getRequest: () => ({ user, headers, query: {}, body: {} }),
          }),
          getHandler: () => OrderController.prototype.cancelOrder,
          getClass: () => OrderController,
        }) as any;

      // DELIVERY user fails RolesGuard
      expect(() =>
        rolesGuard.canActivate(makeCtx({ id: 'emp-d', role: Role.DELIVERY, storeId: STORE_A })),
      ).toThrow(ForbiddenException);

      // OWNER, MANAGER, COUNTER pass RolesGuard
      for (const role of [Role.OWNER, Role.MANAGER, Role.COUNTER]) {
        expect(rolesGuard.canActivate(makeCtx({ id: 'u', role, storeId: STORE_A }))).toBe(true);
      }

      // MANAGER or COUNTER attempting cross-branch header spoofing fails BranchAuthGuard
      await expect(
        guard.canActivate(
          makeCtx(
            { id: EMP_MANAGER, role: Role.MANAGER, storeId: STORE_A },
            { 'x-store-id': STORE_B },
          ),
        ),
      ).rejects.toThrow(ForbiddenException);

      await expect(
        guard.canActivate(
          makeCtx(
            { id: EMP_COUNTER, role: Role.COUNTER, storeId: STORE_A },
            { 'x-branch-id': 'all' },
          ),
        ),
      ).rejects.toThrow(ForbiddenException);

      // ValidationPipe rejects client-spoofed financial / store fields
      await expect(
        pipe.transform(
          { reason: 'ok', totalAmount: 0, storeId: STORE_B },
          { type: 'body', metatype: CancelOrderDto },
        ),
      ).rejects.toThrow(BadRequestException);
      await expect(
        pipe.transform(
          { reason: 'bad', items: [{ orderItemId: 'i1', quantity: -2 }] },
          { type: 'body', metatype: CancelOrderItemsDto },
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('8. Percentage-Snapshotted Express Cancellation Interactions', () => {
    it('retains snapshotted percentage Express surcharge on partial cancel even if branch percent changed, and waives on full cancel', async () => {
      const orderWithPercentSnap = makeOrder({
        isExpress: true,
        expressDeliveryOption: ExpressDeliveryOption.SAME_DAY,
        expressSurcharge: 500, // 100% of ₹500
        expressChargeSnapshot: 500,
        expressSurchargePercentSnapshot: 100,
        discountAmount: 0,
        subtotal: 500,
        totalAmount: 1000,
        amountPaid: 1000,
        amountDue: 0,
        paymentStatus: PaymentStatus.PAID,
        payments: [{ id: 'pay-pct-1', amount: 1000, createdAt: new Date() }],
        items: [
          makeOrderItem({
            id: 'item-1',
            quantity: 2,
            originalQuantity: 2,
            unitPrice: 250,
            lineTotal: 500,
            originalLineTotal: 500,
            physicalGarments: [
              makePhysicalGarment({ id: 'p1', unitNumber: 1 }),
              makePhysicalGarment({ id: 'p2', unitNumber: 2 }),
            ],
          }),
        ],
      });

      // Even if branch later changes Same-Day to 25%, partial cancel keeps booked ₹500 surcharge
      mockTx.store.findUnique.mockResolvedValue({
        id: STORE_A,
        sameDayExpressEnabled: true,
        sameDayExpressSurchargePercent: 25,
      });

      mockTx.order.findUnique.mockResolvedValueOnce(orderWithPercentSnap).mockResolvedValueOnce({
        ...orderWithPercentSnap,
        subtotal: 250,
        expressSurcharge: 500,
        totalAmount: 750,
        cancellations: [{ id: 'canc-pct-1', scope: CancellationScope.PARTIAL_ITEMS }],
      });

      await service.cancelOrderItemQuantity(
        'ord-1',
        'item-1',
        { quantity: 1, reason: 'Cancel 1 shirt' },
        STORE_A,
        EMP_OWNER,
      );

      expect(mockTx.order.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            subtotal: 250,
            expressSurcharge: 500,
            totalAmount: 750,
          }),
        }),
      );

      // Full cancellation waives Express surcharge cleanly to ₹0
      mockTx.order.findUnique.mockResolvedValueOnce(orderWithPercentSnap).mockResolvedValueOnce({
        ...orderWithPercentSnap,
        status: OrderStatus.CANCELLED,
        subtotal: 0,
        expressSurcharge: 0,
        totalAmount: 0,
      });

      await service.cancelOrder('ord-1', 'Full cancel', STORE_A, EMP_OWNER);

      expect(mockTx.order.updateMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: OrderStatus.CANCELLED,
            subtotal: 0,
            expressSurcharge: 0,
            totalAmount: 0,
          }),
        }),
      );
    });
  });

  describe('7. Physical Garment Targeted Cancellation & Audit Trail', () => {
    it('cancels strictly the targeted garmentId (Pants #2), preserves Pants #1, records audit snapshot, and rejects duplicate garmentIds', async () => {
      const orderWithTwoPants = makeOrder({
        subtotal: 400,
        totalAmount: 400,
        items: [
          {
            id: 'item-pants',
            orderId: 'ord-1',
            garmentCatalogId: 'g-pants',
            garmentCatalog: { name: 'Pants', category: 'MEN' },
            serviceType: { category: ServiceCategory.DRY_CLEAN },
            quantity: 2,
            originalQuantity: null,
            cancelledQuantity: 0,
            deliveredQuantity: 0,
            weight: null,
            unitPrice: 200,
            lineTotal: 400,
            originalLineTotal: null,
            itemStatus: ItemStatus.PROCESSING,
            physicalGarments: [
              makePhysicalGarment({
                id: 'pg-pants-1',
                orderItemId: 'item-pants',
                unitNumber: 1,
                tagId: 'GF-Z123',
              }),
              makePhysicalGarment({
                id: 'pg-pants-2',
                orderItemId: 'item-pants',
                unitNumber: 2,
                tagId: 'GF-L456',
              }),
            ],
          },
        ],
      });

      await expect(
        service.cancelOrderItemQuantity(
          'ord-1',
          'item-pants',
          { garmentIds: ['pg-pants-1', 'pg-pants-1'], reason: 'Dup garment ID' },
          STORE_A,
          EMP_COUNTER,
        ),
      ).rejects.toThrow(/Duplicate garment IDs/);

      mockTx.order.findUnique.mockResolvedValueOnce(orderWithTwoPants).mockResolvedValueOnce({
        ...orderWithTwoPants,
        subtotal: 200,
        totalAmount: 200,
        cancellations: [
          {
            id: 'canc-pants-2',
            scope: CancellationScope.PARTIAL_ITEMS,
            reason: 'Customer requested cancellation of Pants #2',
            itemsSnapshot: [
              {
                orderItemId: 'item-pants',
                garmentName: 'Pants',
                quantityCancelled: 1,
                garmentIds: ['pg-pants-2'],
              },
            ],
          },
        ],
      });

      const res = await service.cancelOrderItemQuantity(
        'ord-1',
        'item-pants',
        { garmentIds: ['pg-pants-2'], reason: 'Customer requested cancellation of Pants #2' },
        STORE_A,
        EMP_COUNTER,
      );

      expect(mockTx.physicalGarment.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: 'pg-pants-2',
            orderItemId: 'item-pants',
            isCancelled: false,
            isDelivered: false,
          },
          data: { isCancelled: true },
        }),
      );
      expect(mockTx.physicalGarment.updateMany).not.toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: 'pg-pants-1' }),
        }),
      );
      expect(mockTx.orderCancellation.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            reason: 'Customer requested cancellation of Pants #2',
            itemsSnapshot: expect.arrayContaining([
              expect.objectContaining({
                orderItemId: 'item-pants',
                quantityCancelled: 1,
                garmentIds: ['pg-pants-2'],
              }),
            ]),
          }),
        }),
      );
      expect(res.cancellation.reason).toBe('Customer requested cancellation of Pants #2');
      expect(res.order.cancellations?.[0]?.reason).toBe(
        'Customer requested cancellation of Pants #2',
      );
    });
  });
});
