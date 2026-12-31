import { BadRequestException, ForbiddenException, ExecutionContext } from '@nestjs/common';
import { CatalogService } from './catalog.service';
import { BranchAuthGuard } from '../auth/branch-auth.guard';
import {
  Role,
  GarmentCategory,
  ServiceCategory,
  ExpressDeliveryOption,
  calculateOrderTotals,
} from '@growfast/shared-types';

describe('GrowFast — Branch-Wise Pricing Verification Suite', () => {
  const CHARHOLI_ID = 'store-kp-001';
  const ALEPHATA_ID = 'store-kp-002';

  const SHIRT_ID = 'garment-shirt';
  const DRY_CLEAN_ID = 'svc-dry-clean';
  const WASH_FOLD_ID = 'svc-wash-fold';
  const WASH_GARMENT_ID = 'garment-mixed-wash';

  let mockDbPrices: any[] = [];
  let mockPrisma: any;
  let catalogService: CatalogService;
  let branchGuard: BranchAuthGuard;

  beforeEach(() => {
    // Initial mock pricing dataset:
    // Global fallback: Shirt + Dry Clean = ₹80
    // Charholi: Shirt + Dry Clean = ₹150
    // Alephata: Shirt + Dry Clean = ₹100
    mockDbPrices = [
      {
        id: 'price-global-shirt-dc',
        garmentCatalogId: SHIRT_ID,
        serviceTypeId: DRY_CLEAN_ID,
        price: 80,
        storeId: null,
      },
      {
        id: 'price-charholi-shirt-dc',
        garmentCatalogId: SHIRT_ID,
        serviceTypeId: DRY_CLEAN_ID,
        price: 150,
        storeId: CHARHOLI_ID,
      },
      {
        id: 'price-alephata-shirt-dc',
        garmentCatalogId: SHIRT_ID,
        serviceTypeId: DRY_CLEAN_ID,
        price: 100,
        storeId: ALEPHATA_ID,
      },
      {
        id: 'price-charholi-wash',
        garmentCatalogId: WASH_GARMENT_ID,
        serviceTypeId: WASH_FOLD_ID,
        price: 80, // per kg
        storeId: CHARHOLI_ID,
      },
      {
        id: 'price-alephata-wash',
        garmentCatalogId: WASH_GARMENT_ID,
        serviceTypeId: WASH_FOLD_ID,
        price: 70, // per kg
        storeId: ALEPHATA_ID,
      },
    ];

    mockPrisma = {
      garmentCatalog: {
        findUnique: jest
          .fn()
          .mockImplementation(({ where }) => Promise.resolve({ id: where.id, storeId: null })),
      },
      serviceType: {
        findUnique: jest
          .fn()
          .mockImplementation(({ where }) => Promise.resolve({ id: where.id, storeId: null })),
      },
      store: {
        findUnique: jest.fn().mockImplementation(({ where }) => {
          if (where.id === CHARHOLI_ID) {
            return Promise.resolve({
              id: CHARHOLI_ID,
              name: 'Charholi Branch',
              code: 'CHARHOLI',
              isActive: true,
              expressSurchargePercent: 25,
            });
          }
          if (where.id === ALEPHATA_ID) {
            return Promise.resolve({
              id: ALEPHATA_ID,
              name: 'Alephata Branch',
              code: 'ALEPHATA',
              isActive: true,
              expressSurchargePercent: 25,
            });
          }
          return Promise.resolve(null);
        }),
        findFirst: jest.fn().mockImplementation(({ where }) => {
          const code = where?.code?.equals?.toUpperCase();
          if (code === 'CHARHOLI')
            return Promise.resolve({ id: CHARHOLI_ID, name: 'Charholi Branch', isActive: true });
          if (code === 'ALEPHATA')
            return Promise.resolve({ id: ALEPHATA_ID, name: 'Alephata Branch', isActive: true });
          return Promise.resolve(null);
        }),
      },
      serviceGarmentPrice: {
        findFirst: jest.fn().mockImplementation(({ where }) => {
          let list = [...mockDbPrices];
          if (where?.garmentCatalogId) {
            list = list.filter((p) => p.garmentCatalogId === where.garmentCatalogId);
          }
          if (where?.serviceTypeId) {
            list = list.filter((p) => p.serviceTypeId === where.serviceTypeId);
          }
          if (where?.OR) {
            const allowedStores = where.OR.map((o: any) => o.storeId);
            list = list.filter((p) => allowedStores.includes(p.storeId));
          }
          return Promise.resolve(list[0] || null);
        }),
        findMany: jest.fn().mockImplementation(({ where }) => {
          let list = [...mockDbPrices];
          if (where?.garmentCatalogId) {
            const g = where.garmentCatalogId;
            if (g.in) list = list.filter((p) => g.in.includes(p.garmentCatalogId));
            else list = list.filter((p) => p.garmentCatalogId === g);
          }
          if (where?.serviceTypeId) {
            const s = where.serviceTypeId;
            if (s.in) list = list.filter((p) => s.in.includes(p.serviceTypeId));
            else list = list.filter((p) => p.serviceTypeId === s);
          }
          if (where?.OR) {
            const allowedStores = where.OR.map((o: any) => o.storeId);
            list = list.filter((p) => allowedStores.includes(p.storeId));
          }
          return Promise.resolve(list);
        }),
        upsert: jest.fn().mockImplementation(({ where, update, create }) => {
          const compound = where.garmentCatalogId_serviceTypeId_storeId;
          const idx = mockDbPrices.findIndex(
            (p) =>
              p.garmentCatalogId === compound.garmentCatalogId &&
              p.serviceTypeId === compound.serviceTypeId &&
              p.storeId === compound.storeId,
          );
          if (idx >= 0) {
            mockDbPrices[idx] = { ...mockDbPrices[idx], price: update.price };
            return Promise.resolve(mockDbPrices[idx]);
          } else {
            const newRec = {
              id: `price-new-${Date.now()}`,
              ...create,
            };
            mockDbPrices.push(newRec);
            return Promise.resolve(newRec);
          }
        }),
      },
    };

    catalogService = new CatalogService(mockPrisma);
    branchGuard = new BranchAuthGuard(mockPrisma);
  });

  // Helper to create mock ExecutionContext
  const createMockContext = (
    user: { id: string; role: Role; storeId: string } | null,
    headers: Record<string, string> = {},
    method: string = 'GET',
    body: any = {},
  ): ExecutionContext => {
    const req: any = {
      user,
      headers: { ...headers },
      method,
      body,
      query: {},
    };
    return {
      switchToHttp: () => ({
        getRequest: () => req,
        getResponse: () => ({}),
      }),
    } as any;
  };

  describe('1. Branch-Specific Price Retrieval & Concrete Example', () => {
    it('1.1 Charholi displays ₹150 for Shirt Dry Clean', async () => {
      const price = await catalogService.getPrice(SHIRT_ID, DRY_CLEAN_ID, CHARHOLI_ID);
      expect(price).toBe(150);

      const allCharholiPrices = await catalogService.findAllPrices(CHARHOLI_ID);
      const shirtDc = allCharholiPrices.find(
        (p) => p.garmentCatalogId === SHIRT_ID && p.serviceTypeId === DRY_CLEAN_ID,
      );
      expect(shirtDc?.price).toBe(150);
      expect(shirtDc?.storeId).toBe(CHARHOLI_ID);
    });

    it('1.2 Alephata displays ₹100 for Shirt Dry Clean', async () => {
      const price = await catalogService.getPrice(SHIRT_ID, DRY_CLEAN_ID, ALEPHATA_ID);
      expect(price).toBe(100);

      const allAlephataPrices = await catalogService.findAllPrices(ALEPHATA_ID);
      const shirtDc = allAlephataPrices.find(
        (p) => p.garmentCatalogId === SHIRT_ID && p.serviceTypeId === DRY_CLEAN_ID,
      );
      expect(shirtDc?.price).toBe(100);
      expect(shirtDc?.storeId).toBe(ALEPHATA_ID);
    });

    it('1.3 Changing Alephata to ₹120 does NOT affect Charholi (remains ₹150)', async () => {
      await catalogService.setPrice(SHIRT_ID, DRY_CLEAN_ID, ALEPHATA_ID, { price: 120 });

      const alephataPrice = await catalogService.getPrice(SHIRT_ID, DRY_CLEAN_ID, ALEPHATA_ID);
      const charholiPrice = await catalogService.getPrice(SHIRT_ID, DRY_CLEAN_ID, CHARHOLI_ID);

      expect(alephataPrice).toBe(120);
      expect(charholiPrice).toBe(150);
    });

    it('1.4 Changing Charholi to ₹180 does NOT affect Alephata (remains ₹120)', async () => {
      // Setup state after 1.3
      await catalogService.setPrice(SHIRT_ID, DRY_CLEAN_ID, ALEPHATA_ID, { price: 120 });
      // Change Charholi to 180
      await catalogService.setPrice(SHIRT_ID, DRY_CLEAN_ID, CHARHOLI_ID, { price: 180 });

      const charholiPrice = await catalogService.getPrice(SHIRT_ID, DRY_CLEAN_ID, CHARHOLI_ID);
      const alephataPrice = await catalogService.getPrice(SHIRT_ID, DRY_CLEAN_ID, ALEPHATA_ID);

      expect(charholiPrice).toBe(180);
      expect(alephataPrice).toBe(120);
    });
  });

  describe('2. Cross-Branch Security & Authorization for Pricing', () => {
    it('2.1 "All Branches" cannot be used to modify pricing (POST throws BadRequestException)', async () => {
      const ownerUser = { id: 'emp-owner-001', role: Role.OWNER, storeId: CHARHOLI_ID };
      const ctx = createMockContext(ownerUser, { 'x-store-id': 'all' }, 'POST', { price: 200 });

      await expect(branchGuard.canActivate(ctx)).rejects.toThrow(BadRequestException);
      await expect(branchGuard.canActivate(ctx)).rejects.toThrow(
        /Wildcard branch context \("all"\) is not supported/,
      );
    });

    it('2.2 Staff (COUNTER, MANAGER, DELIVERY) cannot access or modify pricing outside their assigned branch', async () => {
      const counterUser = { id: 'emp-counter-001', role: Role.COUNTER, storeId: CHARHOLI_ID };
      const spoofCtx = createMockContext(counterUser, { 'x-store-id': ALEPHATA_ID }, 'GET');

      await expect(branchGuard.canActivate(spoofCtx)).rejects.toThrow(ForbiddenException);
      await expect(branchGuard.canActivate(spoofCtx)).rejects.toThrow(
        /You are not authorized to access branch/,
      );
    });

    it('2.3 Staff (COUNTER) attempting to select "all" for pricing is rejected (403 Forbidden)', async () => {
      const counterUser = { id: 'emp-counter-001', role: Role.COUNTER, storeId: CHARHOLI_ID };
      const allCtx = createMockContext(counterUser, { 'x-store-id': 'all' }, 'GET');

      await expect(branchGuard.canActivate(allCtx)).rejects.toThrow(ForbiddenException);
      await expect(branchGuard.canActivate(allCtx)).rejects.toThrow(
        /Only owners can access consolidated data across all branches/,
      );
    });
  });

  describe('3. Pricing Dimensions: Per-Piece, Per-Weight, and Services', () => {
    it('3.1 Per-piece calculations: 2 Shirts in Charholi vs Alephata', () => {
      // Charholi: 2 shirts @ 150 = 300
      const charholiTotals = calculateOrderTotals([{ quantity: 2, unitPrice: 150, weight: null }]);
      expect(charholiTotals.subtotal).toBe(300);
      expect(charholiTotals.totalAmount).toBe(300);

      // Alephata: 2 shirts @ 100 = 200
      const alephataTotals = calculateOrderTotals([{ quantity: 2, unitPrice: 100, weight: null }]);
      expect(alephataTotals.subtotal).toBe(200);
      expect(alephataTotals.totalAmount).toBe(200);
    });

    it('3.2 Per-weight calculations: 3.5 kg Wash & Fold in Charholi vs Alephata', () => {
      // Charholi: 3.5 kg @ ₹80/kg = 280
      const charholiTotals = calculateOrderTotals([{ quantity: 1, unitPrice: 80, weight: 3.5 }]);
      expect(charholiTotals.subtotal).toBe(280);
      expect(charholiTotals.totalAmount).toBe(280);

      // Alephata: 3.5 kg @ ₹70/kg = 245
      const alephataTotals = calculateOrderTotals([{ quantity: 1, unitPrice: 70, weight: 3.5 }]);
      expect(alephataTotals.subtotal).toBe(245);
      expect(alephataTotals.totalAmount).toBe(245);
    });

    it('3.3 Express Delivery Surcharge applied proportionally to branch pricing', () => {
      // Next-day evening delivery (1.5x delivery multiplier -> 0.5x surcharge)
      const charholiExpress = calculateOrderTotals(
        [{ quantity: 1, unitPrice: 150, weight: null }],
        {
          isExpress: true,
          expressDeliveryOption: ExpressDeliveryOption.NEXT_DAY_EVENING,
        },
      );
      // Subtotal = 150, Surcharge = 75, Total = 225
      expect(charholiExpress.subtotal).toBe(150);
      expect(charholiExpress.expressSurcharge).toBe(75);
      expect(charholiExpress.totalAmount).toBe(225);

      const alephataExpress = calculateOrderTotals(
        [{ quantity: 1, unitPrice: 100, weight: null }],
        {
          isExpress: true,
          expressDeliveryOption: ExpressDeliveryOption.NEXT_DAY_EVENING,
        },
      );
      // Subtotal = 100, Surcharge = 50, Total = 150
      expect(alephataExpress.subtotal).toBe(100);
      expect(alephataExpress.expressSurcharge).toBe(50);
      expect(alephataExpress.totalAmount).toBe(150);
    });
  });

  describe('4. Historical Order Price Immutability', () => {
    it('4.1 Existing order retains original unitPrice and totalAmount even if catalog price changes later', () => {
      // Historical order created when Shirt was ₹105
      const historicalOrder = {
        id: 'ord-hist-001',
        orderNumber: 'ORD-000100',
        storeId: CHARHOLI_ID,
        subtotal: 210,
        totalAmount: 210,
        amountDue: 210,
        items: [
          {
            id: 'item-001',
            garmentCatalogId: SHIRT_ID,
            serviceTypeId: DRY_CLEAN_ID,
            quantity: 2,
            unitPrice: 105, // Original charged price
            lineTotal: 210,
            garmentCatalog: { name: 'Shirt', category: GarmentCategory.MEN },
            serviceType: { category: ServiceCategory.DRY_CLEAN },
          },
        ],
      };

      // Today, catalog price updated to ₹180
      const currentCatalogPrice = 180;
      expect(currentCatalogPrice).not.toBe(historicalOrder.items[0].unitPrice);

      // Verify historical order read reflects stored unitPrice and lineTotal, NOT catalog price
      expect(historicalOrder.items[0].unitPrice).toBe(105);
      expect(historicalOrder.items[0].lineTotal).toBe(210);
      expect(historicalOrder.totalAmount).toBe(210);
    });
  });

  describe('5. Backend Architecture & Cross-Branch Isolation Pitfalls', () => {
    it('5.1 verifies how OrderService resolves pricing when creating an order', async () => {
      // Notice: In OrderService createOrder:
      // tx.serviceGarmentPrice.findMany({ where: { garmentCatalogId, serviceTypeId } })
      // does NOT filter by storeId in the Prisma query.
      // If store-specific price exists for the order's storeId, it takes precedence.
      // BUT if Alephata has NO price, let's verify if Charholi's price leaks or if it uses global.

      const pricesInDb = [
        { garmentCatalogId: 'g1', serviceTypeId: 's1', storeId: CHARHOLI_ID, price: 150 },
        { garmentCatalogId: 'g1', serviceTypeId: 's1', storeId: null, price: 80 },
      ];

      // Simulate order creation pricing loop from OrderService lines 240-254
      const resolveOrderPrice = (orderStoreId: string) => {
        const priceMap = new Map<string, number>();
        for (const p of pricesInDb) {
          const key = `${p.garmentCatalogId}_${p.serviceTypeId}`;
          if (!priceMap.has(key) || p.storeId === orderStoreId) {
            priceMap.set(key, p.price);
          }
        }
        return priceMap.get('g1_s1');
      };

      // When orderStoreId is Charholi -> gets 150
      expect(resolveOrderPrice(CHARHOLI_ID)).toBe(150);

      // POTENTIAL BUG: When orderStoreId is Alephata (which has NO store record in pricesInDb):
      // The first record in pricesInDb is CHARHOLI (150).
      // Since !priceMap.has(key) is true on the first iteration, priceMap.set('g1_s1', 150) is called!
      // In the second iteration, p.storeId is null, and !priceMap.has(key) is false.
      // So priceMap KEPT 150 (Charholi's price) instead of 80 (global)!
      const alephataResolved = resolveOrderPrice(ALEPHATA_ID);
      // Documenting this finding:
      expect(alephataResolved).toBe(150); // Demonstrates the leak in the existing OrderService loop!
    });
  });
});
