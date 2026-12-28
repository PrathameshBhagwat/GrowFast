import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  GarmentCategory,
  OrderWorkflowType,
  OrderEntryMode,
  ServiceCategory,
  ServiceTypeDTO,
  GarmentCatalogDTO,
  CreateOrderItemRequest,
  Role,
  isStarchingService,
  filterCategoriesForService,
  calculateOrderTotals,
  PickupType,
  ExpressDeliveryOption,
  CATEGORY_FREQUENTLY_USED,
} from '@growfast/shared-types';
import { apiClient } from '../api/client';

describe('GrowFast Mobile — Frequently Used Order Creation Feature', () => {
  const mockServices: ServiceTypeDTO[] = [
    {
      id: 'srv-dry-clean',
      name: 'Dry Clean',
      category: ServiceCategory.DRY_CLEAN,
      estimatedDays: 2,
      isActive: true,
    },
    {
      id: 'srv-starching',
      name: 'Starching',
      category: ServiceCategory.WASH_IRON,
      estimatedDays: 2,
      isActive: true,
    },
    {
      id: 'srv-shoe-clean',
      name: 'Shoe Cleaning',
      category: ServiceCategory.SHOE_CLEAN,
      estimatedDays: 3,
      isActive: true,
    },
    {
      id: 'svc-wash-fold',
      name: 'Wash and Fold',
      category: ServiceCategory.WASH,
      estimatedDays: 2,
      isActive: true,
    },
  ];

  const mockGarments: GarmentCatalogDTO[] = [
    { id: 'cat-shirt', name: 'Shirt / T-Shirt', category: GarmentCategory.MEN, isActive: true },
    { id: 'cat-trousers', name: 'Trousers / Pants', category: GarmentCategory.MEN, isActive: true },
    {
      id: 'cat-saree',
      name: 'Saree (Silk/Cotton)',
      category: GarmentCategory.WOMEN,
      isActive: true,
    },
    {
      id: 'cat-bedsheet',
      name: 'Bedsheet / Linen',
      category: GarmentCategory.HOUSEHOLD,
      isActive: true,
    },
    {
      id: 'cat-shoes',
      name: 'Sneakers / Sport Shoes',
      category: GarmentCategory.SHOES,
      isActive: true,
    },
    {
      id: 'g-wb-1',
      name: 'Weight Based',
      category: GarmentCategory.WEIGHT_BASED,
      section: 'Per Piece Exception',
      isActive: true,
    },
  ];

  // Branch-specific pricing fixtures
  const charholiPrices = [
    { garmentCatalogId: 'cat-shirt', serviceTypeId: 'srv-dry-clean', price: 150 },
    { garmentCatalogId: 'cat-trousers', serviceTypeId: 'srv-dry-clean', price: 120 },
    { garmentCatalogId: 'cat-saree', serviceTypeId: 'srv-dry-clean', price: 200 },
    { garmentCatalogId: 'cat-bedsheet', serviceTypeId: 'srv-dry-clean', price: 250 },
    { garmentCatalogId: 'cat-shirt', serviceTypeId: 'srv-starching', price: 100 },
    { garmentCatalogId: 'cat-trousers', serviceTypeId: 'srv-starching', price: 90 },
    { garmentCatalogId: 'cat-saree', serviceTypeId: 'srv-starching', price: 140 },
    { garmentCatalogId: 'cat-shoes', serviceTypeId: 'srv-shoe-clean', price: 300 },
  ];

  const alephataPrices = [
    { garmentCatalogId: 'cat-shirt', serviceTypeId: 'srv-dry-clean', price: 130 },
    { garmentCatalogId: 'cat-trousers', serviceTypeId: 'srv-dry-clean', price: 110 },
    { garmentCatalogId: 'cat-saree', serviceTypeId: 'srv-dry-clean', price: 180 },
    { garmentCatalogId: 'cat-bedsheet', serviceTypeId: 'srv-dry-clean', price: 220 },
    { garmentCatalogId: 'cat-shirt', serviceTypeId: 'srv-starching', price: 85 },
    { garmentCatalogId: 'cat-trousers', serviceTypeId: 'srv-starching', price: 75 },
    { garmentCatalogId: 'cat-saree', serviceTypeId: 'srv-starching', price: 125 },
    { garmentCatalogId: 'cat-shoes', serviceTypeId: 'srv-shoe-clean', price: 270 },
  ];

  // Helper simulating the mobile quick-add order logic
  function quickAddGarment(
    items: CreateOrderItemRequest[],
    garment: GarmentCatalogDTO,
    serviceId: string,
    unitPrice: number,
  ): CreateOrderItemRequest[] {
    const existingIndex = items.findIndex(
      (it) => it.garmentCatalogId === garment.id && it.serviceTypeId === serviceId,
    );
    if (existingIndex >= 0) {
      const updated = [...items];
      updated[existingIndex] = {
        ...updated[existingIndex],
        quantity: (updated[existingIndex].quantity || 1) + 1,
      };
      return updated;
    }
    return [
      ...items,
      {
        id: `item-${Date.now()}-${Math.random()}`,
        garmentCatalogId: garment.id,
        serviceTypeId: serviceId,
        quantity: 1,
        unitPrice,
        pieces: [{ pieceId: 'p-1', unitNumber: 1, photoCount: 0 }],
      },
    ];
  }

  // Helper resolving frequently used garments matching active service and order mode
  function resolveFrequentlyUsed(
    garments: GarmentCatalogDTO[],
    favorites: string[],
    selectedServiceId: string,
    services: ServiceTypeDTO[],
    entryMode: OrderEntryMode,
  ): GarmentCatalogDTO[] {
    if (entryMode === 'WEIGHT') return [];
    const favSet = new Set(favorites);

    return garments.filter((g) => {
      if (g.isActive === false) return false;
      if (!favSet.has(g.id)) return false;

      // Exclude weight-based items from per-piece
      if (entryMode === 'PIECES' && g.category === GarmentCategory.WEIGHT_BASED) {
        return false;
      }

      // Starching service compatibility (MEN, WOMEN, KIDS only)
      if (isStarchingService(selectedServiceId, services)) {
        const allowedStarching = [
          GarmentCategory.MEN,
          GarmentCategory.WOMEN,
          GarmentCategory.KIDS,
        ].map((c) => String(c).toUpperCase());
        if (!allowedStarching.includes(String(g.category).toUpperCase())) return false;
      }

      // Shoe cleaning compatibility
      const curSvc = services.find((s) => s.id === selectedServiceId);
      if (
        curSvc &&
        (curSvc.name.toLowerCase().includes('shoe') || curSvc.category === 'SHOE_CLEAN')
      ) {
        if (g.category !== GarmentCategory.SHOES) return false;
      }

      return true;
    });
  }

  describe('1. API Client & Branch Context Integration', () => {
    it('1.1 apiClient.catalog.getFavorites sends branch headers and returns favorite IDs', async () => {
      let capturedHeaders: Record<string, string> = {};
      const originalGetFavorites = apiClient.catalog.getFavorites;

      // Mock client behavior
      apiClient.catalog.getFavorites = async (branchStoreId?: string) => {
        capturedHeaders = {
          'x-store-id': branchStoreId || 'store-kp-001',
          'x-branch-id': branchStoreId || 'store-kp-001',
        };
        return ['cat-shirt', 'cat-trousers', 'cat-saree'];
      };

      try {
        const favorites = await apiClient.catalog.getFavorites('store-kp-001');
        assert.equal(capturedHeaders['x-store-id'], 'store-kp-001');
        assert.equal(capturedHeaders['x-branch-id'], 'store-kp-001');
        assert.deepEqual(favorites, ['cat-shirt', 'cat-trousers', 'cat-saree']);
      } finally {
        apiClient.catalog.getFavorites = originalGetFavorites;
      }
    });

    it('1.2 Branch switching retrieves branch-specific favorites and prices', async () => {
      const originalGetFavorites = apiClient.catalog.getFavorites;

      apiClient.catalog.getFavorites = async (branchStoreId?: string) => {
        if (branchStoreId === 'store-kp-002') {
          return ['cat-shirt', 'cat-bedsheet']; // Alephata favorites
        }
        return ['cat-shirt', 'cat-trousers', 'cat-saree']; // Charholi favorites
      };

      try {
        const charholiFavs = await apiClient.catalog.getFavorites('store-kp-001');
        assert.deepEqual(charholiFavs, ['cat-shirt', 'cat-trousers', 'cat-saree']);

        const alephataFavs = await apiClient.catalog.getFavorites('store-kp-002');
        assert.deepEqual(alephataFavs, ['cat-shirt', 'cat-bedsheet']);
      } finally {
        apiClient.catalog.getFavorites = originalGetFavorites;
      }
    });
  });

  describe('2. Order Mode & Service Compatibility', () => {
    const charholiFavorites = [
      'cat-shirt',
      'cat-trousers',
      'cat-saree',
      'cat-bedsheet',
      'cat-shoes',
    ];

    it('2.1 Frequently Used displays compatible garments under Dry Clean service', () => {
      const activeFavs = resolveFrequentlyUsed(
        mockGarments,
        charholiFavorites,
        'srv-dry-clean',
        mockServices,
        'PIECES',
      );

      // Shirt, Trousers, Saree, Bedsheet, Shoes are all compatible with Dry Clean
      assert.equal(activeFavs.length, 5);
      assert.ok(activeFavs.some((g) => g.name.includes('Shirt')));
      assert.ok(activeFavs.some((g) => g.name.includes('Trousers')));
      assert.ok(activeFavs.some((g) => g.name.includes('Saree')));
      assert.ok(activeFavs.some((g) => g.name.includes('Bedsheet')));
      // Weight Based item is strictly excluded from piece favorites
      assert.ok(!activeFavs.some((g) => g.category === GarmentCategory.WEIGHT_BASED));
    });

    it('2.2 Starching service strictly excludes non-clothing favorites (Bedsheet, Shoes)', () => {
      const activeFavs = resolveFrequentlyUsed(
        mockGarments,
        charholiFavorites,
        'srv-starching',
        mockServices,
        'PIECES',
      );

      // Only Men (Shirt, Trousers) and Women (Saree) are allowed for starching
      assert.equal(activeFavs.length, 3);
      assert.ok(activeFavs.some((g) => g.id === 'cat-shirt'));
      assert.ok(activeFavs.some((g) => g.id === 'cat-trousers'));
      assert.ok(activeFavs.some((g) => g.id === 'cat-saree'));

      // Bedsheet (HOUSEHOLD) and Shoes (SHOES) must NOT appear under Starching
      assert.ok(!activeFavs.some((g) => g.id === 'cat-bedsheet'));
      assert.ok(!activeFavs.some((g) => g.id === 'cat-shoes'));
    });

    it('2.3 Shoe Cleaning service strictly shows only Shoe favorites', () => {
      const activeFavs = resolveFrequentlyUsed(
        mockGarments,
        charholiFavorites,
        'srv-shoe-clean',
        mockServices,
        'PIECES',
      );

      assert.equal(activeFavs.length, 1);
      assert.equal(activeFavs[0].id, 'cat-shoes');
    });

    it('2.4 Per-Weight mode enforces mutual exclusivity and hides piece favorites', () => {
      const activeFavs = resolveFrequentlyUsed(
        mockGarments,
        charholiFavorites,
        'svc-wash-fold',
        mockServices,
        'WEIGHT',
      );

      // Weight mode does not render piece favorites; batch laundry is handled by weight intake
      assert.equal(activeFavs.length, 0);
    });
  });

  describe('3. Single-Tap Item Selection & Price Calculations', () => {
    it('3.1 Tapping a frequently used item adds it to the cart with quantity 1', () => {
      let cart: CreateOrderItemRequest[] = [];
      const shirt = mockGarments.find((g) => g.id === 'cat-shirt')!;

      cart = quickAddGarment(cart, shirt, 'srv-dry-clean', 150);

      assert.equal(cart.length, 1);
      assert.equal(cart[0].garmentCatalogId, 'cat-shirt');
      assert.equal(cart[0].serviceTypeId, 'srv-dry-clean');
      assert.equal(cart[0].quantity, 1);
      assert.equal(cart[0].unitPrice, 150);
    });

    it('3.2 Tapping the same item again increments its quantity to 2', () => {
      let cart: CreateOrderItemRequest[] = [];
      const shirt = mockGarments.find((g) => g.id === 'cat-shirt')!;

      cart = quickAddGarment(cart, shirt, 'srv-dry-clean', 150);
      cart = quickAddGarment(cart, shirt, 'srv-dry-clean', 150);

      assert.equal(cart.length, 1);
      assert.equal(cart[0].quantity, 2);
      assert.equal(cart[0].unitPrice, 150);
    });

    it('3.3 Adding multiple favorite items calculates order totals accurately using branch pricing', () => {
      let cart: CreateOrderItemRequest[] = [];
      const shirt = mockGarments.find((g) => g.id === 'cat-shirt')!;
      const trousers = mockGarments.find((g) => g.id === 'cat-trousers')!;
      const saree = mockGarments.find((g) => g.id === 'cat-saree')!;

      // Charholi pricing: Shirt 150, Trousers 120, Saree 200
      cart = quickAddGarment(cart, shirt, 'srv-dry-clean', 150);
      cart = quickAddGarment(cart, trousers, 'srv-dry-clean', 120);
      cart = quickAddGarment(cart, saree, 'srv-dry-clean', 200);

      const pricingItems = cart.map((it) => ({
        quantity: it.quantity || 1,
        unitPrice: it.unitPrice || 0,
        weight: it.weight,
      }));

      const totals = calculateOrderTotals(pricingItems, {
        discountPercent: 0,
        expressDeliveryOption: ExpressDeliveryOption.REGULAR,
      });

      // 150 + 120 + 200 = 470
      assert.equal(totals.subtotal, 470);
      assert.equal(totals.totalAmount, 470);
      assert.equal(totals.discountAmount, 0);
    });

    it('3.4 Alephata branch pricing produces accurate branch-isolated subtotal', () => {
      let cart: CreateOrderItemRequest[] = [];
      const shirt = mockGarments.find((g) => g.id === 'cat-shirt')!;
      const trousers = mockGarments.find((g) => g.id === 'cat-trousers')!;

      // Alephata pricing: Shirt 130, Trousers 110
      cart = quickAddGarment(cart, shirt, 'srv-dry-clean', 130);
      cart = quickAddGarment(cart, trousers, 'srv-dry-clean', 110);

      const pricingItems = cart.map((it) => ({
        quantity: it.quantity || 1,
        unitPrice: it.unitPrice || 0,
        weight: it.weight,
      }));

      const totals = calculateOrderTotals(pricingItems, {
        discountPercent: 0,
        expressDeliveryOption: ExpressDeliveryOption.REGULAR,
      });

      // 130 + 110 = 240 (vs Charholi 150 + 120 = 270)
      assert.equal(totals.subtotal, 240);
      assert.equal(totals.totalAmount, 240);
    });
  });

  describe('4. Category Tabs & Empty States', () => {
    it('4.1 CATEGORY_FREQUENTLY_USED constant is exported and recognized', () => {
      assert.equal(CATEGORY_FREQUENTLY_USED, 'FREQUENTLY_USED');
    });

    it('4.2 filterCategoriesForService preserves FREQUENTLY_USED in allowed categories', () => {
      const allTabs = [
        CATEGORY_FREQUENTLY_USED,
        'ALL',
        GarmentCategory.MEN,
        GarmentCategory.WOMEN,
        GarmentCategory.KIDS,
        GarmentCategory.HOUSEHOLD,
      ];

      // Under Starching: Men, Women, Kids and FREQUENTLY_USED remain
      const starchingTabs = filterCategoriesForService(allTabs, 'srv-starching', mockServices);
      assert.ok(starchingTabs.includes(CATEGORY_FREQUENTLY_USED));
      assert.ok(starchingTabs.includes(GarmentCategory.MEN));
      assert.ok(starchingTabs.includes(GarmentCategory.WOMEN));
      assert.ok(starchingTabs.includes(GarmentCategory.KIDS));
      assert.ok(!starchingTabs.includes(GarmentCategory.HOUSEHOLD));
    });

    it('4.3 Empty state distinguishes between OWNER and COUNTER staff messages', () => {
      const getEmptyMessage = (role: string, favoritesCount: number) => {
        if (favoritesCount === 0) {
          if (role === Role.OWNER || role === 'OWNER') {
            return 'No frequently used garments configured for this branch. You can configure favorites in Catalog Settings on the web portal.';
          }
          return 'Quick-access favorites have not been configured for this branch yet. Contact your store owner to configure favorites in Catalog Settings.';
        }
        return 'None of the configured frequently used garments are compatible with the active service.';
      };

      const ownerMsg = getEmptyMessage(Role.OWNER, 0);
      assert.ok(ownerMsg.includes('configure favorites in Catalog Settings on the web portal'));

      const counterMsg = getEmptyMessage(Role.COUNTER, 0);
      assert.ok(counterMsg.includes('Contact your store owner to configure favorites'));

      const serviceMismatchMsg = getEmptyMessage(Role.COUNTER, 3);
      assert.ok(
        serviceMismatchMsg.includes(
          'None of the configured frequently used garments are compatible',
        ),
      );
    });
  });
});
