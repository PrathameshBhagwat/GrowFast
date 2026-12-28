import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { OrderController } from './order.controller';
import { OrderService } from './order.service';
import { BranchAuthGuard } from '../auth/branch-auth.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { PrismaService } from '../prisma/prisma.service';
import { CatalogService } from '../catalog/catalog.service';
import { NotificationService } from '../notification/notification.service';
import { PaymentService } from '../payment/payment.service';
import { Role, OrderStatus, PickupType } from '@growfast/shared-types';

describe('Multi-Branch Due Orders Backend Isolation Tests', () => {
  const CHARHOLI_ID = 'store-kp-001';
  const ALEPHATA_ID = 'store-kp-002';

  let controller: OrderController;
  let guard: BranchAuthGuard;

  const mockCharholiOrder = {
    id: 'cmwemm4hq0002bpk4a8xswh32',
    orderNumber: 'ORD-000702',
    storeId: CHARHOLI_ID,
    customerId: 'cust-charholi-01',
    customer: {
      id: 'cust-charholi-01',
      name: 'Swapnil Gandhale',
      phone: '9284850474',
    },
    status: OrderStatus.RECEIVED,
    priority: 'NORMAL',
    isExpress: false,
    orderDate: new Date('2026-11-13T05:00:00Z'),
    effectiveDueDate: new Date('2026-11-13T06:59:15.010Z'),
    subtotal: 600,
    discountAmount: 0,
    taxAmount: 0,
    totalAmount: 600,
    expressSurcharge: 0,
    amountPaid: 0,
    pickupType: PickupType.STORE_PICKUP,
    items: [{ id: 'item-1', name: 'Shirt', quantity: 1, status: OrderStatus.RECEIVED }],
    adjustments: [],
  };

  const mockAlephataOrder = {
    id: 'cmw-alephata-999',
    orderNumber: 'ORD-000888',
    storeId: ALEPHATA_ID,
    customerId: 'cust-alephata-01',
    customer: {
      id: 'cust-alephata-01',
      name: 'Pooja Patil',
      phone: '9876543210',
    },
    status: OrderStatus.PROCESSING,
    priority: 'NORMAL',
    isExpress: false,
    orderDate: new Date('2026-11-13T05:00:00Z'),
    effectiveDueDate: new Date('2026-11-13T08:00:00.000Z'),
    subtotal: 450,
    discountAmount: 0,
    taxAmount: 0,
    totalAmount: 450,
    expressSurcharge: 0,
    amountPaid: 0,
    pickupType: PickupType.HOME_DELIVERY,
    items: [{ id: 'item-2', name: 'Saree', quantity: 1, status: OrderStatus.PROCESSING }],
    adjustments: [],
  };

  const mockPrismaService = {
    store: {
      findUnique: jest.fn().mockImplementation(({ where }) => {
        if (where.id === CHARHOLI_ID) {
          return Promise.resolve({
            id: CHARHOLI_ID,
            name: 'Charholi Branch',
            code: 'CHARHOLI',
            isActive: true,
          });
        }
        if (where.id === ALEPHATA_ID) {
          return Promise.resolve({
            id: ALEPHATA_ID,
            name: 'Alephata Branch',
            code: 'ALEPHATA',
            isActive: true,
          });
        }
        return Promise.resolve(null);
      }),
      findFirst: jest.fn().mockImplementation(({ where }) => {
        const code = where?.code?.equals?.toUpperCase();
        if (code === 'CHARHOLI')
          return Promise.resolve({
            id: CHARHOLI_ID,
            name: 'Charholi Branch',
            code: 'CHARHOLI',
            isActive: true,
          });
        if (code === 'ALEPHATA')
          return Promise.resolve({
            id: ALEPHATA_ID,
            name: 'Alephata Branch',
            code: 'ALEPHATA',
            isActive: true,
          });
        return Promise.resolve(null);
      }),
    },
    order: {
      count: jest.fn().mockImplementation(({ where }) => {
        if (where.storeId === CHARHOLI_ID) {
          if (where.effectiveDueDate?.gte) {
            // Due today query: only matches if date range covers Nov 13 2026
            const gte = where.effectiveDueDate.gte;
            const lte = where.effectiveDueDate.lte;
            if (
              gte <= mockCharholiOrder.effectiveDueDate &&
              lte >= mockCharholiOrder.effectiveDueDate
            ) {
              return Promise.resolve(1);
            }
            return Promise.resolve(0);
          }
          if (where.effectiveDueDate?.lt) {
            // Overdue query: matches if threshold is after Nov 13 2026
            if (where.effectiveDueDate.lt > mockCharholiOrder.effectiveDueDate) {
              return Promise.resolve(1);
            }
            return Promise.resolve(0);
          }
          return Promise.resolve(1);
        }
        if (where.storeId === ALEPHATA_ID) return Promise.resolve(0);
        return Promise.resolve(0);
      }),
      findMany: jest.fn().mockImplementation(({ where }) => {
        if (where.storeId === CHARHOLI_ID) {
          if (where.effectiveDueDate?.gte) {
            const gte = where.effectiveDueDate.gte;
            const lte = where.effectiveDueDate.lte;
            if (
              gte <= mockCharholiOrder.effectiveDueDate &&
              lte >= mockCharholiOrder.effectiveDueDate
            ) {
              return Promise.resolve([mockCharholiOrder]);
            }
            return Promise.resolve([]);
          }
          if (where.effectiveDueDate?.lt) {
            if (where.effectiveDueDate.lt > mockCharholiOrder.effectiveDueDate) {
              return Promise.resolve([mockCharholiOrder]);
            }
            return Promise.resolve([]);
          }
          return Promise.resolve([mockCharholiOrder]);
        }
        if (where.storeId === ALEPHATA_ID) return Promise.resolve([]);
        return Promise.resolve([]);
      }),
    },
  };

  const mockPaymentService = {
    calculateOrderFinancialState: jest.fn().mockReturnValue({
      refundAmount: 0,
      storeCreditAmount: 0,
      effectivePaid: 0,
      amountDue: 600,
      paymentStatus: 'PENDING',
    }),
  };

  const setupDefaultOrderMocks = () => {
    mockPrismaService.order.count.mockImplementation(({ where }) => {
      if (where.storeId === CHARHOLI_ID) {
        if (where.effectiveDueDate?.gte) {
          // Due today query: only matches if date range covers Nov 13 2026
          const gte = where.effectiveDueDate.gte;
          const lte = where.effectiveDueDate.lte;
          if (
            gte <= mockCharholiOrder.effectiveDueDate &&
            lte >= mockCharholiOrder.effectiveDueDate
          ) {
            return Promise.resolve(1);
          }
          return Promise.resolve(0);
        }
        if (where.effectiveDueDate?.lt) {
          // Overdue query: matches if threshold is after Nov 13 2026
          if (where.effectiveDueDate.lt > mockCharholiOrder.effectiveDueDate) {
            return Promise.resolve(1);
          }
          return Promise.resolve(0);
        }
        return Promise.resolve(1);
      }
      if (where.storeId === ALEPHATA_ID) return Promise.resolve(0);
      return Promise.resolve(0);
    });

    mockPrismaService.order.findMany.mockImplementation(({ where }) => {
      if (where.storeId === CHARHOLI_ID) {
        if (where.effectiveDueDate?.gte) {
          const gte = where.effectiveDueDate.gte;
          const lte = where.effectiveDueDate.lte;
          if (
            gte <= mockCharholiOrder.effectiveDueDate &&
            lte >= mockCharholiOrder.effectiveDueDate
          ) {
            return Promise.resolve([mockCharholiOrder]);
          }
          return Promise.resolve([]);
        }
        if (where.effectiveDueDate?.lt) {
          if (where.effectiveDueDate.lt > mockCharholiOrder.effectiveDueDate) {
            return Promise.resolve([mockCharholiOrder]);
          }
          return Promise.resolve([]);
        }
        return Promise.resolve([mockCharholiOrder]);
      }
      if (where.storeId === ALEPHATA_ID) return Promise.resolve([]);
      return Promise.resolve([]);
    });
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    setupDefaultOrderMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [OrderController],
      providers: [
        OrderService,
        BranchAuthGuard,
        { provide: PrismaService, useValue: mockPrismaService },
        { provide: PaymentService, useValue: mockPaymentService },
        { provide: CatalogService, useValue: {} },
        { provide: NotificationService, useValue: {} },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<OrderController>(OrderController);
    guard = module.get<BranchAuthGuard>(BranchAuthGuard);
  });

  it('1. Charholi due-order endpoint returns only Charholi orders', async () => {
    const req = {
      user: { id: 'emp-owner-01', role: Role.OWNER, storeId: CHARHOLI_ID },
      branchContext: {
        employeeId: 'emp-owner-01',
        employeeRole: Role.OWNER,
        homeStoreId: CHARHOLI_ID,
        activeStoreId: CHARHOLI_ID,
        isWildcard: false,
      },
    };

    const res: any = await controller.getDueToday(req, 'false', '2026-11-13', 'Asia/Kolkata');

    expect(res.success).toBe(true);
    expect(res.total).toBe(1);
    expect(res.data).toHaveLength(1);
    expect(res.data[0].orderNumber).toBe('ORD-000702');
    expect(res.data[0].customerName).toBe('Swapnil Gandhale');
    expect(mockPrismaService.order.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ storeId: CHARHOLI_ID }),
      }),
    );
  });

  it('2. Alephata due-order endpoint returns only Alephata orders (count 0 when empty)', async () => {
    const req = {
      user: { id: 'emp-owner-01', role: Role.OWNER, storeId: CHARHOLI_ID },
      branchContext: {
        employeeId: 'emp-owner-01',
        employeeRole: Role.OWNER,
        homeStoreId: CHARHOLI_ID,
        activeStoreId: ALEPHATA_ID,
        isWildcard: false,
      },
    };

    const res: any = await controller.getDueToday(req, 'false', '2026-11-13', 'Asia/Kolkata');

    expect(res.success).toBe(true);
    expect(res.total).toBe(0);
    expect(res.data).toHaveLength(0);
    expect(mockPrismaService.order.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ storeId: ALEPHATA_ID }),
      }),
    );
  });

  it("3. An order from Charholi never appears in Alephata's response", async () => {
    const reqAlephata = {
      user: { id: 'emp-owner-01', role: Role.OWNER, storeId: CHARHOLI_ID },
      branchContext: {
        employeeId: 'emp-owner-01',
        employeeRole: Role.OWNER,
        homeStoreId: CHARHOLI_ID,
        activeStoreId: ALEPHATA_ID,
        isWildcard: false,
      },
    };

    const res: any = await controller.getDueToday(
      reqAlephata,
      'false',
      '2026-11-13',
      'Asia/Kolkata',
    );

    const hasCharholiOrder = (res.data || []).some(
      (order: any) => order.orderNumber === 'ORD-000702',
    );
    expect(hasCharholiOrder).toBe(false);
  });

  it("4. An order from Alephata never appears in Charholi's response", async () => {
    mockPrismaService.order.findMany.mockImplementation(({ where }) => {
      if (where.storeId === CHARHOLI_ID) return Promise.resolve([mockCharholiOrder]);
      if (where.storeId === ALEPHATA_ID) return Promise.resolve([mockAlephataOrder]);
      return Promise.resolve([]);
    });

    const reqCharholi = {
      user: { id: 'emp-owner-01', role: Role.OWNER, storeId: CHARHOLI_ID },
      branchContext: {
        employeeId: 'emp-owner-01',
        employeeRole: Role.OWNER,
        homeStoreId: CHARHOLI_ID,
        activeStoreId: CHARHOLI_ID,
        isWildcard: false,
      },
    };

    const res: any = await controller.getDueToday(
      reqCharholi,
      'false',
      '2026-11-13',
      'Asia/Kolkata',
    );

    const hasAlephataOrder = (res.data || []).some(
      (order: any) => order.orderNumber === 'ORD-000888',
    );
    expect(hasAlephataOrder).toBe(false);
  });

  it('5. Due-order count matches the returned branch-scoped records', async () => {
    const reqCharholi = {
      user: { id: 'emp-owner-01', role: Role.OWNER, storeId: CHARHOLI_ID },
      branchContext: {
        employeeId: 'emp-owner-01',
        employeeRole: Role.OWNER,
        homeStoreId: CHARHOLI_ID,
        activeStoreId: CHARHOLI_ID,
        isWildcard: false,
      },
    };

    const countRes: any = await controller.getDueToday(
      reqCharholi,
      'true',
      '2026-11-13',
      'Asia/Kolkata',
    );
    expect(countRes.success).toBe(true);
    expect(countRes.count).toBe(1);

    const listRes: any = await controller.getDueToday(
      reqCharholi,
      'false',
      '2026-11-13',
      'Asia/Kolkata',
    );
    expect(listRes.total).toBe(countRes.count);
    expect(listRes.data.length).toBe(countRes.count);
  });

  it("6. Unauthorized staff cannot request another branch's orders via BranchAuthGuard", async () => {
    const counterReq: any = {
      user: { id: 'emp-counter-01', role: Role.COUNTER, storeId: CHARHOLI_ID },
      headers: { 'x-branch-id': ALEPHATA_ID },
      query: {},
      body: {},
    };

    const context = {
      switchToHttp: () => ({
        getRequest: () => counterReq,
      }),
    } as unknown as ExecutionContext;

    await expect(guard.canActivate(context)).rejects.toThrow(ForbiddenException);
  });

  it('7. Missing or invalid branch context rejected safely (e.g. "all" throws BadRequestException)', async () => {
    const invalidReq = {
      user: { id: 'emp-owner-01', role: Role.OWNER, storeId: CHARHOLI_ID },
      branchContext: {
        employeeId: 'emp-owner-01',
        employeeRole: Role.OWNER,
        homeStoreId: CHARHOLI_ID,
        activeStoreId: 'all',
        isWildcard: true,
      },
    };

    await expect(
      controller.getDueToday(invalidReq, 'false', '2026-11-13', 'Asia/Kolkata', 'all'),
    ).rejects.toThrow(BadRequestException);
  });

  it('8. Nested order and customer information remains branch-scoped', async () => {
    const req = {
      user: { id: 'emp-owner-01', role: Role.OWNER, storeId: CHARHOLI_ID },
      branchContext: {
        employeeId: 'emp-owner-01',
        employeeRole: Role.OWNER,
        homeStoreId: CHARHOLI_ID,
        activeStoreId: CHARHOLI_ID,
        isWildcard: false,
      },
    };

    const res: any = await controller.getDueToday(req, 'false', '2026-11-13', 'Asia/Kolkata');

    expect(res.data).toHaveLength(1);
    const order = res.data[0];
    expect(order.orderNumber).toBe('ORD-000702');
    expect(order.customerName).toBe('Swapnil Gandhale');
    expect(order.customerPhone).toBe('9284850474');
  });

  it('9. Overdue endpoint: on Nov 18 2026, Charholi returns ORD-000702 as overdue', async () => {
    const req = {
      user: { id: 'emp-owner-01', role: Role.OWNER, storeId: CHARHOLI_ID },
      branchContext: {
        employeeId: 'emp-owner-01',
        employeeRole: Role.OWNER,
        homeStoreId: CHARHOLI_ID,
        activeStoreId: CHARHOLI_ID,
        isWildcard: false,
      },
    };

    const res: any = await controller.getOverdue(req, 'false', '2026-11-18', 'Asia/Kolkata');

    expect(res.success).toBe(true);
    expect(res.total).toBe(1);
    expect(res.data).toHaveLength(1);
    expect(res.data[0].orderNumber).toBe('ORD-000702');
    expect(res.data[0].customerName).toBe('Swapnil Gandhale');
    expect(res.data[0].amountDue).toBe(600);
  });

  it('10. Due Today endpoint: on Nov 18 2026, Charholi returns 0 due today orders (ORD-000702 is not due today)', async () => {
    const req = {
      user: { id: 'emp-owner-01', role: Role.OWNER, storeId: CHARHOLI_ID },
      branchContext: {
        employeeId: 'emp-owner-01',
        employeeRole: Role.OWNER,
        homeStoreId: CHARHOLI_ID,
        activeStoreId: CHARHOLI_ID,
        isWildcard: false,
      },
    };

    const res: any = await controller.getDueToday(req, 'false', '2026-11-18', 'Asia/Kolkata');

    expect(res.success).toBe(true);
    expect(res.total).toBe(0);
    expect(res.data).toHaveLength(0);
  });

  it('11. Overdue endpoint: Alephata has 0 overdue orders', async () => {
    const req = {
      user: { id: 'emp-owner-01', role: Role.OWNER, storeId: CHARHOLI_ID },
      branchContext: {
        employeeId: 'emp-owner-01',
        employeeRole: Role.OWNER,
        homeStoreId: CHARHOLI_ID,
        activeStoreId: ALEPHATA_ID,
        isWildcard: false,
      },
    };

    const res: any = await controller.getOverdue(req, 'false', '2026-11-18', 'Asia/Kolkata');

    expect(res.success).toBe(true);
    expect(res.total).toBe(0);
    expect(res.data).toHaveLength(0);
  });

  it('12. Overdue endpoint: rejects "all" or missing branch with BadRequestException', async () => {
    const invalidReq = {
      user: { id: 'emp-owner-01', role: Role.OWNER, storeId: CHARHOLI_ID },
      branchContext: {
        employeeId: 'emp-owner-01',
        employeeRole: Role.OWNER,
        homeStoreId: CHARHOLI_ID,
        activeStoreId: 'all',
        isWildcard: true,
      },
    };

    await expect(
      controller.getOverdue(invalidReq, 'false', '2026-11-18', 'Asia/Kolkata', 'all'),
    ).rejects.toThrow(BadRequestException);
  });

  it('13. Overdue endpoint: unauthorized staff cannot request another branch overdue orders via BranchAuthGuard', async () => {
    const counterReq = {
      user: { id: 'emp-counter-01', role: Role.COUNTER, storeId: CHARHOLI_ID },
      headers: { 'x-branch-id': ALEPHATA_ID },
      query: {},
      body: {},
    };

    const context = {
      switchToHttp: () => ({
        getRequest: () => counterReq,
      }),
    } as unknown as ExecutionContext;

    await expect(guard.canActivate(context)).rejects.toThrow(ForbiddenException);
  });
});
