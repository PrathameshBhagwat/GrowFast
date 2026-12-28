import { Test, TestingModule } from '@nestjs/testing';
import { CatalogService } from './catalog.service';
import { CatalogController } from './catalog.controller';
import { PrismaService } from '../prisma/prisma.service';
import { NotFoundException, ForbiddenException, BadRequestException } from '@nestjs/common';
import { GarmentCategory, Role } from '@growfast/shared-types';

describe('BranchGarmentFavorites (Multi-Branch Frequently Used)', () => {
  let catalogService: CatalogService;
  let catalogController: CatalogController;
  let prisma: any;

  const mockCharholiStoreId = 'store-kp-001';
  const mockAlephataStoreId = 'store-kp-002';

  const mockGarments = [
    {
      id: 'g-shirt-1',
      name: 'Shirt',
      category: GarmentCategory.MEN,
      isActive: true,
      storeId: null, // global
    },
    {
      id: 'g-trouser-1',
      name: 'Trouser / Pant',
      category: GarmentCategory.MEN,
      isActive: true,
      storeId: null,
    },
    {
      id: 'g-saree-1',
      name: 'Saree',
      category: GarmentCategory.WOMEN,
      isActive: true,
      storeId: null,
    },
    {
      id: 'g-inactive-1',
      name: 'Old Garment',
      category: GarmentCategory.MEN,
      isActive: false,
      storeId: null,
    },
    {
      id: 'g-alephata-only',
      name: 'Alephata Special Kurta',
      category: GarmentCategory.MEN,
      isActive: true,
      storeId: mockAlephataStoreId,
    },
  ];

  // In-memory table for favorites during tests
  let favoritesStore: Array<{
    id: string;
    storeId: string;
    garmentCatalogId: string;
    createdAt: Date;
    updatedAt: Date;
  }> = [];

  beforeEach(async () => {
    favoritesStore = [];

    prisma = {
      garmentCatalog: {
        findUnique: jest.fn().mockImplementation(({ where }: any) => {
          const g = mockGarments.find((item) => item.id === where.id);
          return Promise.resolve(g ? { ...g } : null);
        }),
      },
      branchGarmentFavorite: {
        findMany: jest.fn().mockImplementation(({ where }: any) => {
          const filtered = favoritesStore.filter((f) => f.storeId === where.storeId);
          return Promise.resolve(filtered.map((f) => ({ garmentCatalogId: f.garmentCatalogId })));
        }),
        upsert: jest.fn().mockImplementation(({ where, create }: any) => {
          const existingIdx = favoritesStore.findIndex(
            (f) =>
              f.storeId === where.storeId_garmentCatalogId.storeId &&
              f.garmentCatalogId === where.storeId_garmentCatalogId.garmentCatalogId,
          );
          if (existingIdx >= 0) {
            return Promise.resolve(favoritesStore[existingIdx]);
          }
          const newRec = {
            id: `fav-${Date.now()}-${Math.random()}`,
            storeId: create.storeId,
            garmentCatalogId: create.garmentCatalogId,
            createdAt: new Date(),
            updatedAt: new Date(),
          };
          favoritesStore.push(newRec);
          return Promise.resolve(newRec);
        }),
        delete: jest.fn().mockImplementation(({ where }: any) => {
          const idx = favoritesStore.findIndex(
            (f) =>
              f.storeId === where.storeId_garmentCatalogId.storeId &&
              f.garmentCatalogId === where.storeId_garmentCatalogId.garmentCatalogId,
          );
          if (idx === -1) {
            const err: any = new Error('Record not found');
            err.code = 'P2025';
            throw err;
          }
          const removed = favoritesStore.splice(idx, 1)[0];
          return Promise.resolve(removed);
        }),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [CatalogController],
      providers: [
        CatalogService,
        {
          provide: PrismaService,
          useValue: prisma,
        },
      ],
    }).compile();

    catalogService = module.get<CatalogService>(CatalogService);
    catalogController = module.get<CatalogController>(CatalogController);
  });

  describe('1. Owner management of Frequently Used items (Charholi)', () => {
    it('1.1 Owner can add Shirt to Charholi favorites', async () => {
      const result = await catalogService.addFavorite('g-shirt-1', mockCharholiStoreId);
      expect(result).toBeDefined();
      expect(result.garmentCatalogId).toBe('g-shirt-1');
      expect(result.storeId).toBe(mockCharholiStoreId);

      const charholiFavorites = await catalogService.getFavorites(mockCharholiStoreId);
      expect(charholiFavorites).toEqual(['g-shirt-1']);
    });

    it('1.2 Owner can add Trouser to Charholi favorites without duplicating Shirt', async () => {
      await catalogService.addFavorite('g-shirt-1', mockCharholiStoreId);
      await catalogService.addFavorite('g-trouser-1', mockCharholiStoreId);

      const charholiFavorites = await catalogService.getFavorites(mockCharholiStoreId);
      expect(charholiFavorites).toContain('g-shirt-1');
      expect(charholiFavorites).toContain('g-trouser-1');
      expect(charholiFavorites.length).toBe(2);
    });

    it('1.3 Owner can remove Shirt from Charholi favorites while preserving Trouser and catalog item', async () => {
      await catalogService.addFavorite('g-shirt-1', mockCharholiStoreId);
      await catalogService.addFavorite('g-trouser-1', mockCharholiStoreId);

      const deleteRes = await catalogService.removeFavorite('g-shirt-1', mockCharholiStoreId);
      expect(deleteRes.success).toBe(true);

      const charholiFavorites = await catalogService.getFavorites(mockCharholiStoreId);
      expect(charholiFavorites).toEqual(['g-trouser-1']);

      // Ensure the actual garment catalog item was NOT deleted
      const garment = await prisma.garmentCatalog.findUnique({ where: { id: 'g-shirt-1' } });
      expect(garment).not.toBeNull();
      expect(garment.name).toBe('Shirt');
    });
  });

  describe('2. Branch isolation between Charholi and Alephata', () => {
    it('2.1 Marking Shirt as favorite in Charholi does NOT mark it in Alephata', async () => {
      await catalogService.addFavorite('g-shirt-1', mockCharholiStoreId);

      const charholiFavs = await catalogService.getFavorites(mockCharholiStoreId);
      const alephataFavs = await catalogService.getFavorites(mockAlephataStoreId);

      expect(charholiFavs).toContain('g-shirt-1');
      expect(alephataFavs).not.toContain('g-shirt-1');
      expect(alephataFavs).toEqual([]);
    });

    it('2.2 Independent favorites lists: Charholi has [Shirt, Trouser], Alephata has [Saree]', async () => {
      await catalogService.addFavorite('g-shirt-1', mockCharholiStoreId);
      await catalogService.addFavorite('g-trouser-1', mockCharholiStoreId);

      await catalogService.addFavorite('g-saree-1', mockAlephataStoreId);

      const charholiFavs = await catalogService.getFavorites(mockCharholiStoreId);
      const alephataFavs = await catalogService.getFavorites(mockAlephataStoreId);

      expect(charholiFavs).toEqual(['g-shirt-1', 'g-trouser-1']);
      expect(alephataFavs).toEqual(['g-saree-1']);
    });

    it('2.3 Switching branch context via controller resolves correct branch favorites', async () => {
      await catalogService.addFavorite('g-shirt-1', mockCharholiStoreId);
      await catalogService.addFavorite('g-saree-1', mockAlephataStoreId);

      const charholiReq = {
        user: { role: Role.OWNER, storeId: mockCharholiStoreId },
        branchContext: { activeStoreId: mockCharholiStoreId },
      };
      const alephataReq = {
        user: { role: Role.OWNER, storeId: mockCharholiStoreId },
        branchContext: { activeStoreId: mockAlephataStoreId },
      };

      const charholiRes = await catalogController.getFavorites(charholiReq);
      const alephataRes = await catalogController.getFavorites(alephataReq);

      expect(charholiRes.data).toEqual(['g-shirt-1']);
      expect(alephataRes.data).toEqual(['g-saree-1']);
    });
  });

  describe('3. Validation & Security', () => {
    it('3.1 Rejects adding non-existent garment with 404 NotFoundException', async () => {
      await expect(
        catalogService.addFavorite('g-does-not-exist', mockCharholiStoreId),
      ).rejects.toThrow(NotFoundException);
    });

    it('3.2 Rejects adding inactive garment with 400 BadRequestException', async () => {
      await expect(catalogService.addFavorite('g-inactive-1', mockCharholiStoreId)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('3.3 Rejects adding another branch-scoped garment with 403 ForbiddenException', async () => {
      await expect(
        catalogService.addFavorite('g-alephata-only', mockCharholiStoreId),
      ).rejects.toThrow(ForbiddenException);
    });

    it('3.4 Rejects wildcard "all" store context with 400 BadRequestException', async () => {
      await expect(catalogService.getFavorites('all')).rejects.toThrow(BadRequestException);
      await expect(catalogService.addFavorite('g-shirt-1', 'all')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('3.5 Removing an already removed or non-existent favorite succeeds gracefully without error', async () => {
      const result = await catalogService.removeFavorite('g-shirt-1', mockCharholiStoreId);
      expect(result.success).toBe(true);
    });
  });
});
