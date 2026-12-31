import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { OrderService } from './order.service';
import { PaymentService } from '../payment/payment.service';
import { DashboardService } from '../dashboard/dashboard.service';
import {
  AdjustmentStatus,
  AdjustmentType,
  GarmentCategory,
  ItemStatus,
  OrderStatus,
  PaymentMode,
  PaymentStatus,
  PickupType,
  Role,
  ServiceCategory,
} from '@growfast/shared-types';

describe('Stage 2 Business Readiness Workflow Regression Suite', () => {
  const STORE_A = 'store-kp-001';

  it('1. PaymentService rejects >2 decimal payment amounts before DB write', async () => {
    const prisma: any = {
      $transaction: jest.fn(),
      payment: { create: jest.fn() },
    };
    const svc = new PaymentService(prisma, {} as any);

    await expect(
      svc.recordPayment('emp-1', STORE_A, {
        orderId: 'ord-1',
        amount: 100.555,
        mode: PaymentMode.UPI,
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      svc.recordPayment('emp-1', STORE_A, {
        orderId: 'ord-1',
        amount: 0.004,
        mode: PaymentMode.CASH,
      }),
    ).rejects.toThrow(BadRequestException);

    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('2. OrderService.findAllOrders includes adjustments for accurate financial summaries', async () => {
    const prisma: any = {
      order: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
    };
    const svc = new OrderService(prisma, {} as any, {} as any, {} as any);

    await svc.findAllOrders({ page: 1, pageSize: 10 }, STORE_A);

    expect(prisma.order.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          adjustments: true,
        }),
      }),
    );
  });

  it('3. OrderService.recordPickup uses Serializable isolation and forwards idempotencyKey', async () => {
    let txOptions: any = null;
    const prisma: any = {
      $transaction: jest.fn(async (cb: any, opts: any) => {
        txOptions = opts;
        return cb(prisma);
      }),
      order: {
        findUnique: jest
          .fn()
          .mockResolvedValueOnce({
            id: 'ord-1',
            orderNumber: 'ORD-001',
            storeId: STORE_A,
            status: OrderStatus.READY,
            customerId: 'c1',
            customer: { id: 'c1', name: 'A', phone: '9876543210' },
            items: [
              {
                id: 'item-1',
                quantity: 1,
                deliveredQuantity: 0,
                itemStatus: ItemStatus.READY,
                physicalGarments: [
                  { id: 'pg-1', isReady: true, isCancelled: false, isDelivered: false },
                ],
              },
            ],
          })
          .mockResolvedValueOnce({
            id: 'ord-1',
            orderNumber: 'ORD-001',
            storeId: STORE_A,
            status: OrderStatus.READY,
            totalAmount: 200,
            amountPaid: 200,
            amountDue: 0,
            paymentStatus: PaymentStatus.PAID,
            customerId: 'c1',
            customer: { id: 'c1', name: 'A', phone: '9876543210' },
            adjustments: [],
            items: [
              {
                id: 'item-1',
                quantity: 1,
                deliveredQuantity: 1,
                itemStatus: ItemStatus.DELIVERED,
                physicalGarments: [
                  { id: 'pg-1', isReady: true, isCancelled: false, isDelivered: true },
                ],
              },
            ],
          }),
        update: jest.fn().mockResolvedValue({}),
      },
      physicalGarment: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findMany: jest
          .fn()
          .mockResolvedValue([
            { id: 'pg-1', isReady: true, isCancelled: false, isDelivered: true },
          ]),
      },
      orderItem: { update: jest.fn().mockResolvedValue({}) },
    };

    const paymentService: any = {
      recordPayment: jest.fn().mockResolvedValue({ id: 'pay-1' }),
      calculateOrderFinancialState: jest.fn().mockReturnValue({
        amountDue: 0,
        effectivePaid: 200,
        paymentStatus: PaymentStatus.PAID,
      }),
    };
    const svc = new OrderService(prisma, {} as any, {} as any, paymentService);
    jest.spyOn(svc, 'findOrderById').mockResolvedValue({ id: 'ord-1' } as any);

    await svc.recordPickup(
      'ord-1',
      {
        garmentIds: ['pg-1'],
        payment: {
          amount: 200,
          mode: PaymentMode.UPI,
          reference: 'UPI-99',
          idempotencyKey: 'pickup-idem-123',
        },
      },
      'emp-1',
      STORE_A,
    );

    expect(txOptions).toEqual({
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    });
    expect(paymentService.recordPayment).toHaveBeenCalledWith(
      'emp-1',
      STORE_A,
      expect.objectContaining({
        orderId: 'ord-1',
        amount: 200,
        mode: PaymentMode.UPI,
        idempotencyKey: 'pickup-idem-123',
      }),
      prisma,
    );
  });

  it('4. OrderService.createOrder stores base per-kg unitPrice on weight items with add-ons', async () => {
    const prisma: any = {
      $transaction: jest.fn(async (cb: any) => cb(prisma)),
      customer: { findUnique: jest.fn().mockResolvedValue({ id: 'c1', storeId: STORE_A }) },
      store: {
        findUnique: jest.fn().mockResolvedValue({
          id: STORE_A,
          turnaroundExtraDays: 1,
          expressSurchargePercent: 0,
          topUpServices: [{ id: 'starch', name: 'Starch', price: 30 }],
        }),
      },
      garmentCatalog: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'g-mix',
            name: 'Mix Laundry',
            category: GarmentCategory.WEIGHT_BASED,
            isActive: true,
            storeId: null,
          },
        ]),
      },
      serviceType: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 's-wf',
            name: 'Wash & Fold',
            category: ServiceCategory.WEIGHT_BASED,
            estimatedDays: 2,
            isActive: true,
            storeId: null,
          },
        ]),
      },
      serviceGarmentPrice: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { garmentCatalogId: 'g-mix', serviceTypeId: 's-wf', storeId: STORE_A, price: 100 },
          ]),
      },
      order: {
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn(async ({ data }: any) => ({ id: 'ord-w', ...data, items: [] })),
      },
      orderPhoto: { count: jest.fn().mockResolvedValue(1) },
    };

    const paymentService: any = {
      calculateOrderFinancialState: jest.fn().mockReturnValue({
        amountDue: 330,
        effectivePaid: 0,
        paymentStatus: PaymentStatus.PENDING,
        refundAmount: 0,
        storeCreditAmount: 0,
        totalAdjustments: 0,
      }),
    };
    const svc = new OrderService(prisma, {} as any, {} as any, paymentService);

    await svc.createOrder(
      {
        customerId: 'c1',
        entryMode: 'WEIGHT',
        pickupType: PickupType.STORE_PICKUP,
        items: [
          {
            garmentCatalogId: 'g-mix',
            serviceTypeId: 's-wf',
            quantity: 2,
            weight: 3,
            addOnIds: ['starch'],
            pieces: [
              { unitNumber: 1, photos: ['p1'] },
              { unitNumber: 2, photos: ['p2'] },
            ],
          },
        ],
      } as any,
      'emp-1',
      STORE_A,
      Role.COUNTER,
    );

    const createdItem = prisma.order.create.mock.calls[0][0].data.items.create[0];
    expect(createdItem.unitPrice).toBe(100); // base rate per kg, NOT 130
    expect(createdItem.lineTotal).toBe(330); // 3 * 100 + 30
  });

  it('5. OrderService.updateOrderItem prefers branch-specific price over global price deterministically', async () => {
    const prisma: any = {
      $transaction: jest.fn(async (cb: any) => cb(prisma)),
      store: { findUnique: jest.fn().mockResolvedValue({ id: STORE_A, turnaroundExtraDays: 0 }) },
      order: {
        findUnique: jest
          .fn()
          .mockResolvedValueOnce({
            id: 'ord-1',
            storeId: STORE_A,
            status: OrderStatus.RECEIVED,
            isExpress: false,
            items: [
              {
                id: 'item-1',
                garmentCatalogId: 'g1',
                serviceTypeId: 's1',
                quantity: 1,
                deliveredQuantity: 0,
                unitPrice: 80,
                itemStatus: ItemStatus.RECEIVED,
              },
            ],
          })
          .mockResolvedValueOnce({
            id: 'ord-1',
            storeId: STORE_A,
            status: OrderStatus.RECEIVED,
            isExpress: false,
            orderDate: new Date(),
            totalAmount: 150,
            amountPaid: 0,
            amountDue: 150,
            paymentStatus: PaymentStatus.PENDING,
            adjustments: [],
            items: [
              {
                id: 'item-1',
                garmentCatalogId: 'g1',
                serviceTypeId: 's1',
                quantity: 1,
                deliveredQuantity: 0,
                unitPrice: 150,
                itemStatus: ItemStatus.RECEIVED,
                serviceType: { name: 'Dry Clean', estimatedDays: 2 },
              },
            ],
          }),
        update: jest.fn().mockResolvedValue({}),
      },
      physicalGarment: { count: jest.fn().mockResolvedValue(0) },
      serviceGarmentPrice: {
        findMany: jest.fn().mockResolvedValue([
          { garmentCatalogId: 'g1', serviceTypeId: 's1', storeId: null, price: 80 },
          { garmentCatalogId: 'g1', serviceTypeId: 's1', storeId: STORE_A, price: 150 },
        ]),
      },
      serviceType: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: 's1', name: 'Dry Clean', category: ServiceCategory.DRY_CLEAN }),
      },
      garmentCatalog: {
        findUnique: jest.fn().mockResolvedValue({ id: 'g1', category: GarmentCategory.MEN }),
      },
      orderItem: { update: jest.fn().mockResolvedValue({}) },
    };

    const paymentService: any = {
      calculateOrderFinancialState: jest.fn().mockReturnValue({
        amountDue: 150,
        paymentStatus: PaymentStatus.PENDING,
      }),
    };
    const svc = new OrderService(prisma, {} as any, {} as any, paymentService);
    jest.spyOn(svc, 'findOrderById').mockResolvedValue({ id: 'ord-1' } as any);

    await svc.updateOrderItem('ord-1', 'item-1', { quantity: 1 }, STORE_A);

    expect(prisma.orderItem.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          unitPrice: 150,
          lineTotal: 150,
        }),
      }),
    );
  });

  it('6. DashboardService excludes STORE_CREDIT from collections, filters isArchived: false, and counts overdue < todayStart', async () => {
    const prisma: any = {
      order: {
        groupBy: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        aggregate: jest
          .fn()
          .mockResolvedValue({ _sum: { totalAmount: 0, amountDue: 0 }, _count: { id: 0 } }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      orderItem: {
        count: jest.fn().mockResolvedValue(0),
        findMany: jest.fn().mockResolvedValue([]),
      },
      payment: {
        aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 0 }, _count: { id: 0 } }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      financialAdjustment: {
        aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 0 }, _count: { id: 0 } }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      deliveryRecord: { groupBy: jest.fn().mockResolvedValue([]) },
      customer: { count: jest.fn().mockResolvedValue(0) },
      notification: { findMany: jest.fn().mockResolvedValue([]) },
    };

    jest.useFakeTimers().setSystemTime(new Date('2026-12-31T06:00:00.000Z'));
    try {
      const svc = new DashboardService(prisma);
      const start = new Date('2026-12-31T00:00:00.000+05:30');
      const end = new Date('2026-12-31T23:59:59.999+05:30');
      await svc.getSummary(STORE_A, start, end);

      // Collections aggregate excludes STORE_CREDIT
      expect(prisma.payment.aggregate).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ mode: { not: 'STORE_CREDIT' } }),
        }),
      );
      // Booked order aggregate excludes CANCELLED
      expect(prisma.order.aggregate).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ status: { not: OrderStatus.CANCELLED } }),
        }),
      );
      // Overdue uses strict < todayStart (not < now) and isArchived: false
      const overdueCall = prisma.order.count.mock.calls.find(
        (c: any) => c[0]?.where?.effectiveDueDate?.lt,
      );
      expect(overdueCall[0].where.isArchived).toBe(false);
      expect(overdueCall[0].where.effectiveDueDate.lt.toISOString()).toBe(start.toISOString());

      // Refunded adjustments still scoped to COMPLETED + REFUND
      expect(prisma.financialAdjustment.aggregate).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            type: AdjustmentType.REFUND,
            status: AdjustmentStatus.COMPLETED,
          }),
        }),
      );
    } finally {
      jest.useRealTimers();
    }
  });
});
