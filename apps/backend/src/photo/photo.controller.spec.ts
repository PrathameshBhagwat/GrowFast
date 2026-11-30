import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '@growfast/shared-types';
import { PhotoController } from './photo.controller';
import { BranchAuthGuard } from '../auth/branch-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { ROLES_KEY } from '../auth/roles.decorator';

describe('PhotoController — Branch Context & Retention Cleanup Authorization', () => {
  const mockPhotoService = {
    uploadPhoto: jest.fn(),
    getOrderPhotos: jest.fn(),
    deletePhoto: jest.fn(),
    isPhotoUrlExpired: jest.fn(),
  };

  const mockCleanupService = {
    cleanupExpiredPhotos: jest.fn().mockResolvedValue({
      processedOrders: 1,
      photosExamined: 1,
      photosDeleted: 1,
      storageFilesDeleted: 1,
      storageFilesRetainedShared: 0,
      deliveryProofsCleared: 1,
      failures: 0,
      errors: [],
    }),
  };

  const mockPrisma = {
    store: {
      findUnique: jest.fn(async ({ where }: any) => {
        if (where.id === 'store-kp-001' || where.id === 'store-kp-002') {
          return { id: where.id, isActive: true, code: where.id };
        }
        return null;
      }),
      findFirst: jest.fn().mockResolvedValue(null),
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('uses req.branchContext.activeStoreId when an OWNER switches branch for manual cleanup', async () => {
    const controller = new PhotoController(mockPhotoService as any, mockCleanupService as any);
    const guard = new BranchAuthGuard(mockPrisma as any);
    const req: any = {
      user: { id: 'owner-1', role: Role.OWNER, storeId: 'store-kp-001' },
      headers: { 'x-store-id': 'store-kp-002' },
      query: {},
      body: { retentionDays: 10, batchSize: 25 },
    };

    const allowed = await guard.canActivate({
      switchToHttp: () => ({ getRequest: () => req }),
    } as any);
    expect(allowed).toBe(true);
    expect(req.branchContext.activeStoreId).toBe('store-kp-002');

    const response = await controller.triggerCleanup({ retentionDays: 10, batchSize: 25 }, req);
    expect(response.success).toBe(true);
    expect(mockCleanupService.cleanupExpiredPhotos).toHaveBeenCalledWith({
      retentionDays: 10,
      batchSize: 25,
      storeId: 'store-kp-002',
    });
  });

  it('blocks non-OWNER (MANAGER) from switching active branch on manual cleanup and blocks COUNTER role', async () => {
    const guard = new BranchAuthGuard(mockPrisma as any);
    const crossBranchReq: any = {
      user: { id: 'mgr-1', role: Role.MANAGER, storeId: 'store-kp-001' },
      headers: { 'x-store-id': 'store-kp-002' },
      query: {},
      body: {},
    };

    await expect(
      guard.canActivate({
        switchToHttp: () => ({ getRequest: () => crossBranchReq }),
      } as any),
    ).rejects.toThrow(ForbiddenException);

    // Owner cannot pass wildcard 'all' to operational cleanup mutation
    const wildcardReq: any = {
      user: { id: 'owner-1', role: Role.OWNER, storeId: 'store-kp-001' },
      headers: { 'x-store-id': 'all' },
      query: {},
      body: {},
    };
    await expect(
      guard.canActivate({
        switchToHttp: () => ({ getRequest: () => wildcardReq }),
      } as any),
    ).rejects.toThrow(BadRequestException);

    // RolesGuard permits OWNER and MANAGER while denying COUNTER
    const rolesMetadata = Reflect.getMetadata(ROLES_KEY, PhotoController.prototype.triggerCleanup);
    expect(rolesMetadata).toEqual(['OWNER', 'MANAGER']);

    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(rolesMetadata),
    } as unknown as Reflector;
    const rolesGuard = new RolesGuard(reflector);

    expect(
      rolesGuard.canActivate({
        getHandler: () => PhotoController.prototype.triggerCleanup,
        getClass: () => PhotoController,
        switchToHttp: () => ({ getRequest: () => ({ user: { role: Role.MANAGER } }) }),
      } as any),
    ).toBe(true);
    expect(() =>
      rolesGuard.canActivate({
        getHandler: () => PhotoController.prototype.triggerCleanup,
        getClass: () => PhotoController,
        switchToHttp: () => ({ getRequest: () => ({ user: { role: Role.COUNTER } }) }),
      } as any),
    ).toThrow(ForbiddenException);
  });
});
