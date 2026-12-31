import {
  ExecutionContext,
  ForbiddenException,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { DeliveryController } from './delivery.controller';
import { DeliveryService } from './delivery.service';
import { BranchAuthGuard } from '../auth/branch-auth.guard';
import { Role } from '@growfast/shared-types';

describe('DeliveryController — C2 Multi-Branch Isolation', () => {
  let controller: DeliveryController;
  let mockDeliveryService: jest.Mocked<
    Pick<
      DeliveryService,
      | 'createDelivery'
      | 'findDeliveries'
      | 'findDeliveryById'
      | 'assignDriver'
      | 'updateDeliveryStatus'
      | 'completeDelivery'
    >
  >;

  const makeReq = (activeStoreId: string, homeStoreId = 'store-kp-001', role = Role.OWNER) => ({
    user: { id: 'emp-1', storeId: homeStoreId, role },
    branchContext: { activeStoreId, assignedStoreId: homeStoreId, employeeRole: role },
  });

  beforeEach(() => {
    mockDeliveryService = {
      createDelivery: jest.fn().mockResolvedValue({ id: 'del-1' } as any),
      findDeliveries: jest.fn().mockResolvedValue([] as any),
      findDeliveryById: jest.fn().mockResolvedValue({ id: 'del-1' } as any),
      assignDriver: jest.fn().mockResolvedValue({ id: 'del-1' } as any),
      updateDeliveryStatus: jest.fn().mockResolvedValue({ id: 'del-1' } as any),
      completeDelivery: jest.fn().mockResolvedValue({ id: 'del-1' } as any),
    };
    controller = new DeliveryController(mockDeliveryService as any);
  });

  it('uses req.branchContext.activeStoreId over req.user.storeId on all 6 endpoints', async () => {
    const req = makeReq('store-kp-002', 'store-kp-001', Role.OWNER);

    await controller.createDelivery({ orderId: 'o1', address: 'Alephata' } as any, req);
    expect(mockDeliveryService.createDelivery).toHaveBeenCalledWith(
      'o1',
      'Alephata',
      undefined,
      'store-kp-002',
    );

    await controller.findAll(undefined, req, undefined);
    expect(mockDeliveryService.findDeliveries).toHaveBeenCalledWith(
      'store-kp-002',
      'emp-1',
      Role.OWNER,
      undefined,
    );

    await controller.findOne('del-1', req);
    expect(mockDeliveryService.findDeliveryById).toHaveBeenCalledWith(
      'del-1',
      'store-kp-002',
      'emp-1',
      Role.OWNER,
    );

    await controller.assignDriver('del-1', { riderId: 'rider-2' } as any, req);
    expect(mockDeliveryService.assignDriver).toHaveBeenCalledWith(
      'del-1',
      'rider-2',
      undefined,
      'store-kp-002',
    );

    await controller.updateStatus('del-1', { status: 'IN_TRANSIT' } as any, req);
    expect(mockDeliveryService.updateDeliveryStatus).toHaveBeenCalledWith(
      'del-1',
      'IN_TRANSIT',
      undefined,
      'store-kp-002',
      'emp-1',
      Role.OWNER,
    );

    await controller.completeDelivery('del-1', { notes: 'Done' } as any, req);
    expect(mockDeliveryService.completeDelivery).toHaveBeenCalledWith(
      'del-1',
      undefined,
      'Done',
      undefined,
      'store-kp-002',
      'emp-1',
      Role.OWNER,
    );
  });

  it('falls back to req.user.storeId when branchContext is absent', async () => {
    const req = { user: { id: 'emp-c', storeId: 'store-kp-002', role: Role.COUNTER } };
    await controller.findAll(undefined, req, undefined);
    expect(mockDeliveryService.findDeliveries).toHaveBeenCalledWith(
      'store-kp-002',
      'emp-c',
      Role.COUNTER,
      undefined,
    );
  });

  it('BranchAuthGuard lets OWNER switch branches, rejects wildcard "all", and blocks COUNTER cross-branch', async () => {
    const prismaMock: any = {
      store: {
        findUnique: jest.fn(async ({ where }: any) =>
          where.id === 'store-kp-002'
            ? { id: 'store-kp-002', isActive: true, code: 'ALEPHATA' }
            : null,
        ),
        findFirst: jest.fn().mockResolvedValue(null),
      },
    };
    const guard = new BranchAuthGuard(prismaMock);

    const makeCtx = (req: any) =>
      ({
        switchToHttp: () => ({ getRequest: () => req }),
      }) as unknown as ExecutionContext;

    // OWNER switches to Alephata
    const ownerReq: any = {
      user: { id: 'emp-owner', storeId: 'store-kp-001', role: Role.OWNER },
      headers: { 'x-branch-id': 'store-kp-002' },
      query: {},
    };
    await expect(guard.canActivate(makeCtx(ownerReq))).resolves.toBe(true);
    expect(ownerReq.branchContext.activeStoreId).toBe('store-kp-002');

    // OWNER wildcard rejected
    const ownerAllReq: any = {
      user: { id: 'emp-owner', storeId: 'store-kp-001', role: Role.OWNER },
      headers: { 'x-branch-id': 'all' },
      query: {},
    };
    await expect(guard.canActivate(makeCtx(ownerAllReq))).rejects.toThrow(BadRequestException);

    // COUNTER cross-branch rejected
    const counterCrossReq: any = {
      user: { id: 'emp-c', storeId: 'store-kp-001', role: Role.COUNTER },
      headers: { 'x-branch-id': 'store-kp-002' },
      query: {},
    };
    await expect(guard.canActivate(makeCtx(counterCrossReq))).rejects.toThrow(ForbiddenException);
  });

  it('DeliveryService.findDeliveryById rejects empty/wildcard storeId and cross-branch delivery IDs', async () => {
    const prismaMock: any = {
      deliveryRecord: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'del-kp1',
          riderId: null,
          order: { id: 'ord-1', storeId: 'store-kp-001', items: [] },
        }),
      },
    };
    const svc = new DeliveryService(prismaMock, {} as any, {} as any);

    await expect(svc.findDeliveryById('del-kp1', '', 'emp-1', Role.OWNER)).rejects.toThrow(
      BadRequestException,
    );
    await expect(svc.findDeliveryById('del-kp1', 'all', 'emp-1', Role.OWNER)).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      svc.findDeliveryById('del-kp1', 'store-kp-002', 'emp-1', Role.OWNER),
    ).rejects.toThrow(NotFoundException);
  });
});
