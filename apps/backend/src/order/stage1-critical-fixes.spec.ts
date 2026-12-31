import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { OrderService } from './order.service';
import {
  GarmentCategory,
  ItemStatus,
  OrderStatus,
  PaymentStatus,
  PickupType,
  Role,
  ServiceCategory,
} from '@growfast/shared-types';

describe('OrderService — Stage 1 Critical Fixes (C3, C4, C5)', () => {
  const STORE_A = 'store-kp-001';
  const STORE_B = 'store-kp-002';

  const makeHarness = () => {
    const prisma: any = {
      $transaction: jest.fn(async (cb: any) => cb(prisma)),
      customer: { findUnique: jest.fn() },
      store: { findUnique: jest.fn() },
      garmentCatalog: { findMany: jest.fn(), findUnique: jest.fn() },
      serviceType: { findMany: jest.fn(), findUnique: jest.fn() },
      serviceGarmentPrice: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
        upsert: jest.fn().mockResolvedValue({}),
      },
      order: {
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn(async ({ data }: any) => ({ id: 'ord-new', ...data, items: [] })),
        findUnique: jest.fn(),
        update: jest.fn().mockResolvedValue({}),
      },
      orderItem: { update: jest.fn().mockResolvedValue({}), updateMany: jest.fn() },
      physicalGarment: {
        count: jest.fn().mockResolvedValue(0),
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn(),
      },
      orderPhoto: { count: jest.fn().mockResolvedValue(1) },
      notification: { findFirst: jest.fn().mockResolvedValue(null) },
    };

    const paymentService: any = {
      recordPayment: jest.fn(),
      calculateOrderFinancialState: jest.fn(({ totalAmount, amountPaid, paymentStatus }: any) => {
        const due = Math.max(0, totalAmount - amountPaid);
        return {
          refundAmount: 0,
          storeCreditAmount: 0,
          totalAdjustments: 0,
          effectivePaid: amountPaid,
          amountDue: due,
          paymentStatus: due === 0 ? PaymentStatus.PAID : paymentStatus,
        };
      }),
    };

    const notificationService: any = {
      createNotificationEvent: jest.fn().mockResolvedValue(null),
    };

    const service = new OrderService(prisma, {} as any, notificationService, paymentService);
    jest.spyOn(service, 'findOrderById').mockResolvedValue({
      id: 'ord-1',
      status: OrderStatus.RECEIVED,
      items: [],
    } as any);

    return { service, prisma, paymentService };
  };

  describe('C3 — Price override and catalog security', () => {
    const setupBaseCreateMocks = (prisma: any, overrides: any = {}) => {
      prisma.customer.findUnique.mockResolvedValue({
        id: 'cust-1',
        storeId: STORE_A,
        name: 'Test',
        phone: '9876543210',
        ...overrides.customer,
      });
      prisma.store.findUnique.mockResolvedValue({
        id: STORE_A,
        turnaroundExtraDays: 1,
        expressSurchargePercent: 0,
        topUpServices: [],
      });
      prisma.garmentCatalog.findMany.mockResolvedValue(
        overrides.garments || [
          {
            id: 'g-shirt',
            name: 'Shirt',
            category: GarmentCategory.MEN,
            isActive: true,
            storeId: null,
          },
        ],
      );
      prisma.serviceType.findMany.mockResolvedValue(
        overrides.services || [
          {
            id: 's-dc',
            name: 'Dry Clean',
            category: ServiceCategory.DRY_CLEAN,
            estimatedDays: 2,
            isActive: true,
            storeId: null,
          },
        ],
      );
      prisma.serviceGarmentPrice.findMany.mockResolvedValue(
        overrides.prices ?? [
          { garmentCatalogId: 'g-shirt', serviceTypeId: 's-dc', storeId: STORE_A, price: 100 },
        ],
      );
    };

    const baseDto = (itemOverrides: any = {}) => ({
      customerId: 'cust-1',
      pickupType: PickupType.STORE_PICKUP,
      items: [
        {
          garmentCatalogId: 'g-shirt',
          serviceTypeId: 's-dc',
          quantity: 1,
          pieces: [{ unitNumber: 1, photos: ['p1'] }],
          ...itemOverrides,
        },
      ],
    });

    it('rejects cross-store customer in createOrder', async () => {
      const { service, prisma } = makeHarness();
      setupBaseCreateMocks(prisma, { customer: { storeId: STORE_B } });

      await expect(
        service.createOrder(baseDto() as any, 'emp-1', STORE_A, Role.COUNTER),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects cross-store garment and service in createOrder', async () => {
      const { service, prisma } = makeHarness();
      setupBaseCreateMocks(prisma, {
        garments: [
          {
            id: 'g-shirt',
            name: 'Branch B Shirt',
            category: GarmentCategory.MEN,
            isActive: true,
            storeId: STORE_B,
          },
        ],
      });

      await expect(
        service.createOrder(baseDto() as any, 'emp-1', STORE_A, Role.OWNER),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects COUNTER overriding catalog price on per-piece item', async () => {
      const { service, prisma } = makeHarness();
      setupBaseCreateMocks(prisma);

      await expect(
        service.createOrder(baseDto({ unitPrice: 1 }) as any, 'emp-c', STORE_A, Role.COUNTER),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects COUNTER setting custom price on unpriced per-piece item', async () => {
      const { service, prisma } = makeHarness();
      setupBaseCreateMocks(prisma, { prices: [] });

      await expect(
        service.createOrder(baseDto({ unitPrice: 10 }) as any, 'emp-c', STORE_A, Role.COUNTER),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects COUNTER overriding weight-based rate and prevents catalog upsert', async () => {
      const { service, prisma } = makeHarness();
      setupBaseCreateMocks(prisma, {
        garments: [
          {
            id: 'g-mix',
            name: 'Mix Laundry',
            category: GarmentCategory.WEIGHT_BASED,
            isActive: true,
            storeId: null,
          },
        ],
        services: [
          {
            id: 's-wf',
            name: 'Wash & Fold',
            category: ServiceCategory.WEIGHT_BASED,
            estimatedDays: 2,
            isActive: true,
            storeId: null,
          },
        ],
        prices: [{ garmentCatalogId: 'g-mix', serviceTypeId: 's-wf', storeId: STORE_A, price: 80 }],
      });

      await expect(
        service.createOrder(
          baseDto({
            garmentCatalogId: 'g-mix',
            serviceTypeId: 's-wf',
            weight: 3,
            unitPrice: 50,
          }) as any,
          'emp-c',
          STORE_A,
          Role.COUNTER,
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.serviceGarmentPrice.upsert).not.toHaveBeenCalled();
    });

    it('rejects MANAGER overriding weight-based rate (OWNER-only policy)', async () => {
      const { service, prisma } = makeHarness();
      setupBaseCreateMocks(prisma, {
        garments: [
          {
            id: 'g-mix',
            name: 'Mix Laundry',
            category: GarmentCategory.WEIGHT_BASED,
            isActive: true,
            storeId: null,
          },
        ],
        services: [
          {
            id: 's-wf',
            name: 'Wash & Fold',
            category: ServiceCategory.WEIGHT_BASED,
            estimatedDays: 2,
            isActive: true,
            storeId: null,
          },
        ],
        prices: [{ garmentCatalogId: 'g-mix', serviceTypeId: 's-wf', storeId: STORE_A, price: 80 }],
      });

      await expect(
        service.createOrder(
          baseDto({
            garmentCatalogId: 'g-mix',
            serviceTypeId: 's-wf',
            weight: 3,
            unitPrice: 90,
          }) as any,
          'emp-m',
          STORE_A,
          Role.MANAGER,
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.serviceGarmentPrice.upsert).not.toHaveBeenCalled();
    });

    it('allows COUNTER when submitted unitPrice matches authoritative catalog price', async () => {
      const { service, prisma } = makeHarness();
      setupBaseCreateMocks(prisma);

      await expect(
        service.createOrder(baseDto({ unitPrice: 100 }) as any, 'emp-c', STORE_A, Role.COUNTER),
      ).resolves.toBeDefined();
    });

    it('allows OWNER exceptional price override on weight item and persists store price', async () => {
      const { service, prisma } = makeHarness();
      setupBaseCreateMocks(prisma, {
        garments: [
          {
            id: 'g-mix',
            name: 'Mix Laundry',
            category: GarmentCategory.WEIGHT_BASED,
            isActive: true,
            storeId: null,
          },
        ],
        services: [
          {
            id: 's-wf',
            name: 'Wash & Fold',
            category: ServiceCategory.WEIGHT_BASED,
            estimatedDays: 2,
            isActive: true,
            storeId: null,
          },
        ],
        prices: [{ garmentCatalogId: 'g-mix', serviceTypeId: 's-wf', storeId: STORE_A, price: 80 }],
      });

      await expect(
        service.createOrder(
          baseDto({
            garmentCatalogId: 'g-mix',
            serviceTypeId: 's-wf',
            weight: 3,
            unitPrice: 95,
          }) as any,
          'emp-o',
          STORE_A,
          Role.OWNER,
        ),
      ).resolves.toBeDefined();
      expect(prisma.serviceGarmentPrice.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          update: { price: 95 },
        }),
      );
    });
  });

  describe('C4 — recordPickup legacyItems readiness bypass', () => {
    it('rejects legacyItems targeting an item that tracks physical garments', async () => {
      const { service, prisma } = makeHarness();
      prisma.order.findUnique.mockResolvedValue({
        id: 'ord-1',
        orderNumber: 'ORD-001',
        storeId: STORE_A,
        status: OrderStatus.PROCESSING,
        items: [
          {
            id: 'item-pg',
            quantity: 2,
            deliveredQuantity: 0,
            itemStatus: ItemStatus.PROCESSING,
            physicalGarments: [
              { id: 'pg-1', isReady: false, isCancelled: false, isDelivered: false },
              { id: 'pg-2', isReady: false, isCancelled: false, isDelivered: false },
            ],
          },
        ],
      });

      await expect(
        service.recordPickup(
          'ord-1',
          { legacyItems: [{ itemId: 'item-pg', quantity: 2 }] },
          'emp-1',
          STORE_A,
        ),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.orderItem.updateMany).not.toHaveBeenCalled();
    });

    it('rejects duplicate legacyItems IDs in a single pickup request', async () => {
      const { service, prisma } = makeHarness();
      prisma.order.findUnique.mockResolvedValue({
        id: 'ord-1',
        orderNumber: 'ORD-001',
        storeId: STORE_A,
        status: OrderStatus.READY,
        items: [
          {
            id: 'item-leg',
            quantity: 2,
            deliveredQuantity: 0,
            itemStatus: ItemStatus.READY,
            physicalGarments: [],
          },
        ],
      });

      await expect(
        service.recordPickup(
          'ord-1',
          {
            legacyItems: [
              { itemId: 'item-leg', quantity: 1 },
              { itemId: 'item-leg', quantity: 1 },
            ],
          },
          'emp-1',
          STORE_A,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects legacyItems when item is not READY', async () => {
      const { service, prisma } = makeHarness();
      prisma.order.findUnique.mockResolvedValue({
        id: 'ord-1',
        orderNumber: 'ORD-001',
        storeId: STORE_A,
        status: OrderStatus.PROCESSING,
        items: [
          {
            id: 'item-leg',
            quantity: 2,
            deliveredQuantity: 0,
            itemStatus: ItemStatus.PROCESSING,
            physicalGarments: [],
          },
        ],
      });

      await expect(
        service.recordPickup(
          'ord-1',
          { legacyItems: [{ itemId: 'item-leg', quantity: 1 }] },
          'emp-1',
          STORE_A,
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('C5 — updateOrderItem delivery consistency', () => {
    const baseOrder = (itemOverrides: any = {}, orderOverrides: any = {}) => ({
      id: 'ord-1',
      orderNumber: 'ORD-001',
      storeId: STORE_A,
      status: OrderStatus.READY,
      isExpress: false,
      totalAmount: 200,
      amountPaid: 0,
      amountDue: 200,
      paymentStatus: PaymentStatus.PENDING,
      orderDate: new Date('2026-12-31T08:00:00.000Z'),
      deliveredAt: null,
      deliveredById: null,
      items: [
        {
          id: 'item-1',
          garmentCatalogId: 'g1',
          serviceTypeId: 's1',
          quantity: 2,
          cancelledQuantity: 0,
          deliveredQuantity: 0,
          unitPrice: 100,
          lineTotal: 200,
          itemStatus: ItemStatus.READY,
          ...itemOverrides,
        },
      ],
      adjustments: [],
      ...orderOverrides,
    });

    it('rejects deliveredQuantity mutation on items backed by physical garments', async () => {
      const { service, prisma } = makeHarness();
      prisma.store.findUnique.mockResolvedValue({ id: STORE_A, turnaroundExtraDays: 0 });
      prisma.order.findUnique.mockResolvedValue(baseOrder({ itemStatus: ItemStatus.READY }));
      prisma.physicalGarment.count.mockResolvedValue(2);

      await expect(
        service.updateOrderItem('ord-1', 'item-1', { deliveredQuantity: 1 }, STORE_A, 'emp-1'),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects marking non-ready legacy item directly as DELIVERED', async () => {
      const { service, prisma } = makeHarness();
      prisma.store.findUnique.mockResolvedValue({ id: STORE_A, turnaroundExtraDays: 0 });
      prisma.order.findUnique.mockResolvedValue(baseOrder({ itemStatus: ItemStatus.RECEIVED }));
      prisma.physicalGarment.count.mockResolvedValue(0);

      await expect(
        service.updateOrderItem(
          'ord-1',
          'item-1',
          { itemStatus: ItemStatus.DELIVERED, deliveredQuantity: 2 },
          STORE_A,
          'emp-1',
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('blocks transitioning order to DELIVERED when unpaid balance remains', async () => {
      const { service, prisma } = makeHarness();
      prisma.store.findUnique.mockResolvedValue({ id: STORE_A, turnaroundExtraDays: 0 });
      prisma.serviceGarmentPrice.findMany.mockResolvedValue([{ storeId: STORE_A, price: 100 }]);
      prisma.serviceType.findUnique.mockResolvedValue({
        id: 's1',
        name: 'Dry Clean',
        category: ServiceCategory.DRY_CLEAN,
      });
      prisma.garmentCatalog.findUnique.mockResolvedValue({
        id: 'g1',
        category: GarmentCategory.MEN,
      });

      const preOrder = baseOrder(
        { itemStatus: ItemStatus.READY, deliveredQuantity: 0 },
        { amountPaid: 0 },
      );
      const postOrder = baseOrder(
        { itemStatus: ItemStatus.DELIVERED, deliveredQuantity: 2 },
        { amountPaid: 0 },
      );
      prisma.order.findUnique.mockResolvedValueOnce(preOrder).mockResolvedValueOnce(postOrder);

      await expect(
        service.updateOrderItem(
          'ord-1',
          'item-1',
          { itemStatus: ItemStatus.DELIVERED, deliveredQuantity: 2 },
          STORE_A,
          'emp-1',
        ),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.order.update).not.toHaveBeenCalled();
    });

    it('stamps deliveredAt and deliveredById when delivering settled legacy order via deriveOrderStatus()', async () => {
      const { service, prisma } = makeHarness();
      prisma.store.findUnique.mockResolvedValue({ id: STORE_A, turnaroundExtraDays: 0 });
      prisma.serviceGarmentPrice.findMany.mockResolvedValue([{ storeId: STORE_A, price: 100 }]);
      prisma.serviceType.findUnique.mockResolvedValue({
        id: 's1',
        name: 'Dry Clean',
        category: ServiceCategory.DRY_CLEAN,
      });
      prisma.garmentCatalog.findUnique.mockResolvedValue({
        id: 'g1',
        category: GarmentCategory.MEN,
      });

      const preOrder = baseOrder(
        { itemStatus: ItemStatus.READY, deliveredQuantity: 0 },
        { amountPaid: 200, amountDue: 0, paymentStatus: PaymentStatus.PAID },
      );
      const postOrder = baseOrder(
        { itemStatus: ItemStatus.DELIVERED, deliveredQuantity: 2 },
        { amountPaid: 200, amountDue: 0, paymentStatus: PaymentStatus.PAID },
      );
      prisma.order.findUnique.mockResolvedValueOnce(preOrder).mockResolvedValueOnce(postOrder);

      await service.updateOrderItem(
        'ord-1',
        'item-1',
        { itemStatus: ItemStatus.DELIVERED, deliveredQuantity: 2 },
        STORE_A,
        'emp-counter-1',
      );

      expect(prisma.order.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'ord-1' },
          data: expect.objectContaining({
            status: OrderStatus.DELIVERED,
            deliveredById: 'emp-counter-1',
            deliveredAt: expect.any(Date),
          }),
        }),
      );
    });
  });
});
