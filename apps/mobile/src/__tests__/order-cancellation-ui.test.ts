import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  OrderDetailDTO,
  OrderStatus,
  PaymentStatus,
  ItemStatus,
  PickupType,
  OrderPriority,
  DeliveryStatus,
  ExpressDeliveryOption,
  Role,
  resolveOrderItemQuantities,
  calculatePendingRefundAmount,
  buildActivePricingInputs,
} from '@growfast/shared-types';
import {
  previewMobileCancellationTotals,
  canRoleCancelOrder,
  canInitiateMobileOrderCancellation,
} from '../utils/cancellation-preview';
import {
  buildCancellationSelectionPlan,
  buildItemMetricsList,
  clampCancellationQuantity,
  getPhysicalGarmentStatusLabel,
  isGarmentEligibleForCancellation,
} from '../utils/cancellation-selection';
import { getStrictGarmentPhotos } from '../utils/garment-photos';

const sampleOrder: OrderDetailDTO = {
  id: 'mob-order-1',
  orderNumber: 'ORD-M-101',
  customerId: 'cust-1',
  customerName: 'Neha Singh',
  customerPhone: '9876543210',
  orderDate: '2026-11-20T10:00:00Z',
  effectiveDueDate: '2026-11-22T18:00:00Z',
  systemDueDate: '2026-11-22T18:00:00Z',
  dueDateOverrideReason: null,
  dueDateOverriddenBy: null,
  serviceSummary: null,
  isExpress: true,
  expressDeliveryOption: ExpressDeliveryOption.SAME_DAY,
  expressSurcharge: 120,
  expressChargeSnapshot: 120,
  priority: OrderPriority.EXPRESS,
  status: OrderStatus.PROCESSING,
  subtotal: 400,
  discountAmount: 0,
  taxAmount: 0,
  totalAmount: 520,
  amountPaid: 450,
  effectivePaid: 450,
  refundAmount: 0,
  storeCreditAmount: 0,
  amountDue: 70,
  payableAmount: 70,
  readyAmount: 0,
  remainingAmount: 70,
  collectedAmount: 0,
  cancelledAmount: 0,
  paymentStatus: PaymentStatus.PARTIAL,
  pickupType: PickupType.STORE_PICKUP,
  activeDeliveryStatus: null,
  itemCount: 2,
  storeId: 'store-1',
  createdById: 'emp-1',
  createdByName: 'Counter Staff',
  payments: [],
  items: [
    {
      id: 'item-1',
      garmentName: 'Shirt',
      garmentCategory: 'TOPS' as any,
      serviceType: 'DRY_CLEAN' as any,
      quantity: 3,
      unitPrice: 100,
      lineTotal: 300,
      colorTags: null,
      defectNotes: null,
      itemStatus: ItemStatus.PROCESSING,
      deliveredQuantity: 1,
      cancelledQuantity: 0,
      itemDueDate: null,
      physicalGarments: [],
    },
    {
      id: 'item-2',
      garmentName: 'Weight Bag',
      garmentCategory: 'HOUSEHOLD' as any,
      serviceType: 'LAUNDRY' as any,
      quantity: 2,
      weight: 1,
      unitPrice: 100,
      lineTotal: 100,
      colorTags: null,
      defectNotes: null,
      itemStatus: ItemStatus.PROCESSING,
      deliveredQuantity: 0,
      cancelledQuantity: 0,
      itemDueDate: null,
      physicalGarments: [],
    },
  ],
};

describe('Mobile Order Cancellation Logic & Contracts', () => {
  it('enforces delivered quantity protection when resolving cancellable pieces', () => {
    const pieceQty = resolveOrderItemQuantities(sampleOrder.items[0]);
    assert.equal(pieceQty.activeQuantity, 3);
    assert.equal(pieceQty.deliveredQuantity, 1);
    assert.equal(pieceQty.remainingCancellableQuantity, 2);
    assert.equal(pieceQty.isWeightBased, false);

    const weightQty = resolveOrderItemQuantities(sampleOrder.items[1]);
    assert.equal(weightQty.isWeightBased, true);
    assert.equal(weightQty.remainingCancellableQuantity, 1);
  });

  it('retains express charge while active items remain and waives on full cancel', () => {
    // Cancel 1 Shirt (leaving 2 Shirts) + Weight Bag
    const partialInputs = buildActivePricingInputs([
      { ...sampleOrder.items[0], quantity: 2 },
      sampleOrder.items[1],
    ]);
    const partialTotals = previewMobileCancellationTotals(sampleOrder, partialInputs);
    assert.equal(partialTotals.subtotal, 300);
    assert.equal(partialTotals.expressSurcharge, 120);
    assert.equal(partialTotals.totalAmount, 420);

    // 450 paid vs 420 revised total -> 30 pending refund
    assert.equal(calculatePendingRefundAmount(partialTotals.totalAmount, 450), 30);

    // Full cancel -> 0 subtotal, 0 express, 450 pending refund
    const fullTotals = previewMobileCancellationTotals(sampleOrder, []);
    assert.equal(fullTotals.subtotal, 0);
    assert.equal(fullTotals.expressSurcharge, 0);
    assert.equal(fullTotals.totalAmount, 0);
    assert.equal(calculatePendingRefundAmount(fullTotals.totalAmount, 450), 450);
  });

  it('restricts cancellation authorization to OWNER, MANAGER, and COUNTER', () => {
    assert.equal(canRoleCancelOrder(Role.OWNER), true);
    assert.equal(canRoleCancelOrder(Role.MANAGER), true);
    assert.equal(canRoleCancelOrder(Role.COUNTER), true);
    assert.equal(canRoleCancelOrder(Role.DELIVERY), false);
    assert.equal(canRoleCancelOrder(undefined), false);
  });

  it('detects IN_TRANSIT delivery block and terminal states consistently', () => {
    assert.equal(canInitiateMobileOrderCancellation(sampleOrder, Role.COUNTER), true);
    assert.equal(canInitiateMobileOrderCancellation(sampleOrder, Role.DELIVERY), false);

    const blocked = {
      ...sampleOrder,
      activeDeliveryStatus: DeliveryStatus.IN_TRANSIT,
    };
    assert.equal(canInitiateMobileOrderCancellation(blocked, Role.OWNER), false);

    const cancelledOrder = {
      ...sampleOrder,
      status: OrderStatus.CANCELLED,
    };
    assert.equal(canInitiateMobileOrderCancellation(cancelledOrder, Role.OWNER), false);
  });

  // =========================================================================
  // BUG 2 REGRESSION — PRECISE PHYSICAL GARMENT CANCELLATION SELECTION
  // =========================================================================
  describe('Precise Physical Garment Identification & Selection', () => {
    const trackedPantsOrder: OrderDetailDTO = {
      ...sampleOrder,
      id: 'ord-pants-cancel',
      orderNumber: 'ORD-P-202',
      items: [
        {
          id: 'item-pants-dc',
          garmentName: 'Pants',
          garmentCategory: 'MEN' as any,
          serviceType: 'DRY_CLEAN' as any,
          quantity: 2,
          originalQuantity: 2,
          unitPrice: 150,
          lineTotal: 300,
          colorTags: null,
          defectNotes: null,
          itemStatus: ItemStatus.PROCESSING,
          deliveredQuantity: 0,
          cancelledQuantity: 0,
          itemDueDate: null,
          physicalGarments: [
            {
              id: 'pg-pants-1',
              orderItemId: 'item-pants-dc',
              unitNumber: 1,
              tagId: 'GF-Z123',
              isReady: false,
              isCancelled: false,
              isDelivered: false,
              createdAt: '2026-11-28T09:00:00Z',
              updatedAt: '2026-11-28T09:00:00Z',
              photos: [
                {
                  id: 'ph-p1',
                  orderItemId: 'item-pants-dc',
                  physicalGarmentId: 'pg-pants-1',
                  type: 'FRONT' as any,
                  url: '/pants-1.jpg',
                  uploadedAt: '2026-11-28T09:00:00Z',
                },
              ],
            },
            {
              id: 'pg-pants-2',
              orderItemId: 'item-pants-dc',
              unitNumber: 2,
              tagId: 'GF-L456',
              isReady: true,
              isCancelled: false,
              isDelivered: false,
              createdAt: '2026-11-28T09:00:00Z',
              updatedAt: '2026-11-28T09:00:00Z',
            },
          ],
        },
        {
          id: 'item-pants-wash',
          garmentName: 'Pants',
          garmentCategory: 'MEN' as any,
          serviceType: 'WASH' as any,
          quantity: 1,
          originalQuantity: 1,
          unitPrice: 80,
          lineTotal: 80,
          colorTags: null,
          defectNotes: null,
          itemStatus: ItemStatus.PROCESSING,
          deliveredQuantity: 0,
          cancelledQuantity: 0,
          itemDueDate: null,
          physicalGarments: [
            {
              id: 'pg-pants-wash-1',
              orderItemId: 'item-pants-wash',
              unitNumber: 1,
              tagId: 'GF-W999',
              isReady: false,
              isCancelled: false,
              isDelivered: false,
              createdAt: '2026-11-28T09:00:00Z',
              updatedAt: '2026-11-28T09:00:00Z',
            },
          ],
        },
      ],
    };

    it('distinguishes multiple Pants lines and individual physical garments by tag, number, status, and thumbnail', () => {
      const metrics = buildItemMetricsList(trackedPantsOrder.items);
      assert.equal(metrics.length, 2);
      const pg1 = metrics[0].item.physicalGarments![0];
      const pg2 = metrics[0].item.physicalGarments![1];

      assert.equal(getPhysicalGarmentStatusLabel(pg1, metrics[0].item.itemStatus), 'In Processing');
      assert.equal(getPhysicalGarmentStatusLabel(pg2, metrics[0].item.itemStatus), 'Ready');
      assert.equal(getStrictGarmentPhotos(pg1.id, trackedPantsOrder).length, 1);
      assert.equal(getStrictGarmentPhotos(pg2.id, trackedPantsOrder).length, 0);
      assert.notEqual(pg1.tagId, pg2.tagId);
    });

    it('selecting Pants #1 or Pants #2 uses stable backend physicalGarmentId without selecting sibling garments', () => {
      const metrics = buildItemMetricsList(trackedPantsOrder.items);

      // Select only Pants #2 (pg-pants-2), even when another Pants line exists
      const plan = buildCancellationSelectionPlan({
        mode: 'PARTIAL',
        itemMetrics: metrics,
        selectedGarmentIdsByItem: { 'item-pants-dc': ['pg-pants-2'] },
        selectedQuantities: {},
        selectedWeightItemIds: new Set(),
      });

      assert.equal(plan.selections.length, 1);
      assert.deepEqual(plan.selections[0], {
        orderItemId: 'item-pants-dc',
        garmentIds: ['pg-pants-2'],
      });

      assert.equal(plan.confirmationItems.length, 1);
      const conf = plan.confirmationItems[0];
      assert.equal(conf.summarySentence, 'You are cancelling 1 of 2 Pants.');
      assert.equal(conf.originalQuantity, 2);
      assert.equal(conf.deliveredQuantity, 0);
      assert.equal(conf.remainingCancellableQuantity, 2);
      assert.equal(conf.quantityCancelled, 1);
      assert.deepEqual(conf.selectedGarments, [
        { id: 'pg-pants-2', unitNumber: 2, tagId: 'GF-L456', label: 'Pants #2' },
      ]);
    });

    it('tracks selection strictly by stable pg.id rather than array index', () => {
      const reorderedOrder: OrderDetailDTO = {
        ...trackedPantsOrder,
        items: [
          {
            ...trackedPantsOrder.items[0],
            physicalGarments: [...trackedPantsOrder.items[0].physicalGarments!].reverse(),
          },
        ],
      };

      const plan = buildCancellationSelectionPlan({
        mode: 'PARTIAL',
        itemMetrics: buildItemMetricsList(reorderedOrder.items),
        selectedGarmentIdsByItem: { 'item-pants-dc': ['pg-pants-2'] },
        selectedQuantities: {},
        selectedWeightItemIds: new Set(),
      });

      assert.deepEqual(plan.selections[0].garmentIds, ['pg-pants-2']);
      assert.equal(plan.confirmationItems[0].selectedGarments[0].tagId, 'GF-L456');
    });

    it('excludes delivered and already-cancelled garments from selection eligibility and submission', () => {
      const mixedOrder: OrderDetailDTO = {
        ...trackedPantsOrder,
        items: [
          {
            ...trackedPantsOrder.items[0],
            quantity: 2,
            deliveredQuantity: 1,
            cancelledQuantity: 1,
            physicalGarments: [
              {
                id: 'pg-delivered',
                orderItemId: 'item-pants-dc',
                unitNumber: 1,
                tagId: 'GF-DEL1',
                isReady: true,
                isDelivered: true,
                isCancelled: false,
                createdAt: '2026-11-28T09:00:00Z',
                updatedAt: '2026-11-28T09:00:00Z',
              },
              {
                id: 'pg-cancelled',
                orderItemId: 'item-pants-dc',
                unitNumber: 2,
                tagId: 'GF-CAN2',
                isReady: false,
                isDelivered: false,
                isCancelled: true,
                createdAt: '2026-11-28T09:00:00Z',
                updatedAt: '2026-11-28T09:00:00Z',
              },
              {
                id: 'pg-open',
                orderItemId: 'item-pants-dc',
                unitNumber: 3,
                tagId: 'GF-OPEN3',
                isReady: false,
                isDelivered: false,
                isCancelled: false,
                createdAt: '2026-11-28T09:00:00Z',
                updatedAt: '2026-11-28T09:00:00Z',
              },
            ],
          },
        ],
      };

      const metrics = buildItemMetricsList(mixedOrder.items);
      const pgs = metrics[0].item.physicalGarments!;
      assert.equal(isGarmentEligibleForCancellation(pgs[0], metrics[0].quantities), false);
      assert.equal(isGarmentEligibleForCancellation(pgs[1], metrics[0].quantities), false);
      assert.equal(isGarmentEligibleForCancellation(pgs[2], metrics[0].quantities), true);

      // Even if tampered IDs for delivered/cancelled garments are passed, plan filters them out
      const plan = buildCancellationSelectionPlan({
        mode: 'PARTIAL',
        itemMetrics: metrics,
        selectedGarmentIdsByItem: {
          'item-pants-dc': ['pg-delivered', 'pg-cancelled', 'pg-open'],
        },
        selectedQuantities: {},
        selectedWeightItemIds: new Set(),
      });

      assert.deepEqual(plan.selections, [
        { orderItemId: 'item-pants-dc', garmentIds: ['pg-open'] },
      ]);
    });

    it('clamps legacy partial quantity bounds and keeps weight-based lines whole-line only', () => {
      assert.equal(clampCancellationQuantity(-3, 2), 0);
      assert.equal(clampCancellationQuantity(5, 2), 2);
      assert.equal(clampCancellationQuantity(NaN, 2), 0);
      assert.equal(clampCancellationQuantity(1, 2), 1);

      const plan = buildCancellationSelectionPlan({
        mode: 'PARTIAL',
        itemMetrics: buildItemMetricsList(sampleOrder.items),
        selectedGarmentIdsByItem: {},
        selectedQuantities: { 'item-1': 9 }, // remainingCancellableQuantity = 2
        selectedWeightItemIds: new Set(['item-2']),
      });

      assert.deepEqual(plan.selections, [
        { orderItemId: 'item-1', quantity: 2 },
        { orderItemId: 'item-2', cancelEntireItem: true },
      ]);
      assert.equal(plan.confirmationItems[0].summarySentence, 'You are cancelling 2 of 3 Shirt.');
      assert.equal(plan.confirmationItems[1].isWeightBased, true);
    });

    it('recalculates billing preview for tracked physical garments only when selected piece is marked cancelled', () => {
      const regularTrackedOrder: OrderDetailDTO = {
        ...trackedPantsOrder,
        isExpress: false,
        expressDeliveryOption: ExpressDeliveryOption.REGULAR,
        expressSurcharge: 0,
        expressChargeSnapshot: null,
        subtotal: 380,
        totalAmount: 380,
        amountPaid: 0,
        effectivePaid: 0,
        amountDue: 380,
        payableAmount: 380,
        remainingAmount: 380,
      };

      const item = regularTrackedOrder.items[0];
      const washItem = regularTrackedOrder.items[1];

      // Without marking physicalGarments[i].isCancelled, buildActivePricingInputs still counts 2 active garments
      const staleInputs = buildActivePricingInputs([
        { ...item, quantity: 1, cancelledQuantity: 1 },
        washItem,
      ]);
      const staleTotals = previewMobileCancellationTotals(regularTrackedOrder, staleInputs);
      assert.equal(staleTotals.subtotal, 380);

      // Marking pg-pants-2 isCancelled: true reduces active count to 1 Pants DC (₹150) + 1 Pants Wash (₹80) = ₹230
      const updatedInputs = buildActivePricingInputs([
        {
          ...item,
          quantity: 1,
          cancelledQuantity: 1,
          physicalGarments: item.physicalGarments!.map((pg) =>
            pg.id === 'pg-pants-2' ? { ...pg, isCancelled: true } : pg,
          ),
        },
        washItem,
      ]);
      const updatedTotals = previewMobileCancellationTotals(regularTrackedOrder, updatedInputs);
      assert.equal(updatedTotals.subtotal, 230);
      assert.equal(updatedTotals.totalAmount, 230);
    });
  });
});
