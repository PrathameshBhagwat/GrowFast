import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  deriveOrderStatus,
  isOrderOverdue,
  getOverdueDays,
  isEligibleFor90DayCleanup,
  resolveActiveDeliveryStatus,
} from './order-status';
import {
  OrderStatus,
  ItemStatus,
  CancellationScope,
  NotificationEventType,
  DeliveryStatus,
} from './enums';
import type {
  CancelOrderRequest,
  CancelOrderItemsRequest,
  CancelOrderItemQuantityRequest,
  OrderCancellationDTO,
  CancelOrderResultDTO,
  PaymentSummaryDTO,
  OrderDetailDTO,
} from './dto';

describe('OrderStatus & Overdue Business Rules', () => {
  const FIXED_NOW = new Date('2026-11-03T12:00:00.000Z');

  describe('deriveOrderStatus', () => {
    it('returns RECEIVED for empty items', () => {
      assert.strictEqual(deriveOrderStatus({ items: [] }), OrderStatus.RECEIVED);
    });

    it('returns CANCELLED when all items are cancelled', () => {
      assert.strictEqual(
        deriveOrderStatus({
          items: [{ status: ItemStatus.CANCELLED }, { status: ItemStatus.CANCELLED }],
        }),
        OrderStatus.CANCELLED,
      );
    });

    it('returns DELIVERED when all non-cancelled items are DELIVERED', () => {
      assert.strictEqual(
        deriveOrderStatus({
          items: [
            { status: ItemStatus.DELIVERED },
            { status: ItemStatus.DELIVERED },
            { status: ItemStatus.CANCELLED },
          ],
        }),
        OrderStatus.DELIVERED,
      );
    });

    it('returns READY when lowest progress is READY and no transit delivery', () => {
      assert.strictEqual(
        deriveOrderStatus({
          items: [{ status: ItemStatus.READY }, { status: ItemStatus.DELIVERED }],
        }),
        OrderStatus.READY,
      );
    });

    it('returns PROCESSING when lowest progress is PROCESSING', () => {
      assert.strictEqual(
        deriveOrderStatus({
          items: [{ status: ItemStatus.READY }, { status: ItemStatus.PROCESSING }],
        }),
        OrderStatus.PROCESSING,
      );
    });

    it('returns OUT_FOR_DELIVERY when hasActiveTransitDelivery is true and lowest active item is READY', () => {
      assert.strictEqual(
        deriveOrderStatus({
          items: [{ status: ItemStatus.READY }, { status: ItemStatus.DELIVERED }],
          hasActiveTransitDelivery: true,
        }),
        OrderStatus.OUT_FOR_DELIVERY,
      );
    });

    it('does NOT return OUT_FOR_DELIVERY when active items are still RECEIVED, PROCESSING, or QUALITY_CHECK', () => {
      assert.strictEqual(
        deriveOrderStatus({
          items: [{ status: ItemStatus.RECEIVED }, { status: ItemStatus.READY }],
          hasActiveTransitDelivery: true,
        }),
        OrderStatus.RECEIVED,
      );
      assert.strictEqual(
        deriveOrderStatus({
          items: [{ status: ItemStatus.PROCESSING }, { status: ItemStatus.READY }],
          hasActiveTransitDelivery: true,
        }),
        OrderStatus.PROCESSING,
      );
      assert.strictEqual(
        deriveOrderStatus({
          items: [{ status: ItemStatus.QUALITY_CHECK }, { status: ItemStatus.READY }],
          hasActiveTransitDelivery: true,
        }),
        OrderStatus.QUALITY_CHECK,
      );
    });
  });

  describe('isOrderOverdue', () => {
    it('returns true when a processing order is past its due date', () => {
      const pastDue = new Date(FIXED_NOW.getTime() - 24 * 60 * 60 * 1000); // 1 day ago
      assert.strictEqual(
        isOrderOverdue(
          { effectiveDueDate: pastDue.toISOString(), status: OrderStatus.PROCESSING },
          FIXED_NOW,
        ),
        true,
      );
    });

    it('returns true when a ready order is past its due date', () => {
      const pastDue = new Date(FIXED_NOW.getTime() - 5 * 24 * 60 * 60 * 1000); // 5 days ago
      assert.strictEqual(
        isOrderOverdue(
          { effectiveDueDate: pastDue.toISOString(), status: OrderStatus.READY },
          FIXED_NOW,
        ),
        true,
      );
    });

    it('returns false when order is DELIVERED, even if past due date', () => {
      const pastDue = new Date(FIXED_NOW.getTime() - 10 * 24 * 60 * 60 * 1000);
      assert.strictEqual(
        isOrderOverdue(
          { effectiveDueDate: pastDue.toISOString(), status: OrderStatus.DELIVERED },
          FIXED_NOW,
        ),
        false,
      );
    });

    it('returns false when order is CANCELLED, even if past due date', () => {
      const pastDue = new Date(FIXED_NOW.getTime() - 10 * 24 * 60 * 60 * 1000);
      assert.strictEqual(
        isOrderOverdue(
          { effectiveDueDate: pastDue.toISOString(), status: OrderStatus.CANCELLED },
          FIXED_NOW,
        ),
        false,
      );
    });

    it('returns false when order has no due date', () => {
      assert.strictEqual(
        isOrderOverdue({ effectiveDueDate: null, status: OrderStatus.PROCESSING }, FIXED_NOW),
        false,
      );
      assert.strictEqual(
        isOrderOverdue({ effectiveDueDate: undefined, status: OrderStatus.READY }, FIXED_NOW),
        false,
      );
    });

    it('returns false when order due date is in the future (not yet due)', () => {
      const futureDue = new Date(FIXED_NOW.getTime() + 2 * 24 * 60 * 60 * 1000);
      assert.strictEqual(
        isOrderOverdue(
          { effectiveDueDate: futureDue.toISOString(), status: OrderStatus.PROCESSING },
          FIXED_NOW,
        ),
        false,
      );
    });
  });

  describe('getOverdueDays', () => {
    it('returns 0 for future or identical due dates', () => {
      const futureDue = new Date(FIXED_NOW.getTime() + 10000);
      assert.strictEqual(getOverdueDays(futureDue, FIXED_NOW), 0);
      assert.strictEqual(getOverdueDays(FIXED_NOW, FIXED_NOW), 0);
    });

    it('calculates whole elapsed days correctly', () => {
      const pastDue5Days = new Date(FIXED_NOW.getTime() - 5 * 24 * 60 * 60 * 1000);
      assert.strictEqual(getOverdueDays(pastDue5Days, FIXED_NOW), 5);

      const pastDue90Days = new Date(FIXED_NOW.getTime() - 90 * 24 * 60 * 60 * 1000);
      assert.strictEqual(getOverdueDays(pastDue90Days, FIXED_NOW), 90);

      const pastDue95Days = new Date(FIXED_NOW.getTime() - 95 * 24 * 60 * 60 * 1000);
      assert.strictEqual(getOverdueDays(pastDue95Days, FIXED_NOW), 95);
    });
  });

  describe('isEligibleFor90DayCleanup', () => {
    it('order overdue by 89 days is NOT eligible', () => {
      const due89Days = new Date(FIXED_NOW.getTime() - 89 * 24 * 60 * 60 * 1000);
      assert.strictEqual(
        isEligibleFor90DayCleanup(
          { effectiveDueDate: due89Days.toISOString(), status: OrderStatus.READY },
          FIXED_NOW,
        ),
        false,
      );
    });

    it('order overdue by exactly 90 days is NOT eligible (strictly more than 90 days required)', () => {
      const due90Days = new Date(FIXED_NOW.getTime() - 90 * 24 * 60 * 60 * 1000);
      assert.strictEqual(
        isEligibleFor90DayCleanup(
          { effectiveDueDate: due90Days.toISOString(), status: OrderStatus.READY },
          FIXED_NOW,
        ),
        false,
      );
    });

    it('order overdue by 91 days IS eligible', () => {
      const due91Days = new Date(FIXED_NOW.getTime() - 91 * 24 * 60 * 60 * 1000);
      assert.strictEqual(
        isEligibleFor90DayCleanup(
          { effectiveDueDate: due91Days.toISOString(), status: OrderStatus.READY },
          FIXED_NOW,
        ),
        true,
      );
    });

    it('order overdue by 120 days IS eligible', () => {
      const due120Days = new Date(FIXED_NOW.getTime() - 120 * 24 * 60 * 60 * 1000);
      assert.strictEqual(
        isEligibleFor90DayCleanup(
          { effectiveDueDate: due120Days.toISOString(), status: OrderStatus.PROCESSING },
          FIXED_NOW,
        ),
        true,
      );
    });

    it('order creation date does not determine cleanup eligibility (created 100 days ago, due 10 days ago)', () => {
      const due10Days = new Date(FIXED_NOW.getTime() - 10 * 24 * 60 * 60 * 1000);
      assert.strictEqual(
        isEligibleFor90DayCleanup(
          { effectiveDueDate: due10Days.toISOString(), status: OrderStatus.READY },
          FIXED_NOW,
        ),
        false,
      );
    });

    it('delivered orders are excluded from 90-day cleanup even if overdue by > 90 days', () => {
      const due100Days = new Date(FIXED_NOW.getTime() - 100 * 24 * 60 * 60 * 1000);
      assert.strictEqual(
        isEligibleFor90DayCleanup(
          { effectiveDueDate: due100Days.toISOString(), status: OrderStatus.DELIVERED },
          FIXED_NOW,
        ),
        false,
      );
    });

    it('cancelled orders are excluded from 90-day cleanup', () => {
      const due100Days = new Date(FIXED_NOW.getTime() - 100 * 24 * 60 * 60 * 1000);
      assert.strictEqual(
        isEligibleFor90DayCleanup(
          { effectiveDueDate: due100Days.toISOString(), status: OrderStatus.CANCELLED },
          FIXED_NOW,
        ),
        false,
      );
    });

    it('already archived orders are excluded from 90-day cleanup', () => {
      const due100Days = new Date(FIXED_NOW.getTime() - 100 * 24 * 60 * 60 * 1000);
      assert.strictEqual(
        isEligibleFor90DayCleanup(
          {
            effectiveDueDate: due100Days.toISOString(),
            status: OrderStatus.READY,
            isArchived: true,
          },
          FIXED_NOW,
        ),
        false,
      );
    });

    it('orders without due dates are excluded from 90-day cleanup', () => {
      assert.strictEqual(
        isEligibleFor90DayCleanup({ effectiveDueDate: null, status: OrderStatus.READY }, FIXED_NOW),
        false,
      );
    });
  });

  describe('Phase 2: Cancellation Enum & Shared Contract Verification', () => {
    it('CancellationScope matches canonical Prisma enum values', () => {
      assert.deepStrictEqual(Object.values(CancellationScope).sort(), [
        'FULL_ORDER',
        'PARTIAL_ITEMS',
        'SINGLE_GARMENT',
      ]);
      assert.strictEqual(CancellationScope.FULL_ORDER, 'FULL_ORDER');
      assert.strictEqual(CancellationScope.PARTIAL_ITEMS, 'PARTIAL_ITEMS');
      assert.strictEqual(CancellationScope.SINGLE_GARMENT, 'SINGLE_GARMENT');
    });

    it('NotificationEventType includes ORDER_CANCELLED in sync with Prisma', () => {
      assert.strictEqual(NotificationEventType.ORDER_CANCELLED, 'ORDER_CANCELLED');
    });

    it('NotificationEventType includes all Phase 2 WhatsApp events alongside legacy values', () => {
      assert.strictEqual(NotificationEventType.CUSTOMER_CREATED, 'CUSTOMER_CREATED');
      assert.strictEqual(NotificationEventType.ORDER_CREATED, 'ORDER_CREATED');
      assert.strictEqual(NotificationEventType.ORDER_READY, 'ORDER_READY');
      assert.strictEqual(
        NotificationEventType.ORDER_PARTIALLY_DELIVERED,
        'ORDER_PARTIALLY_DELIVERED',
      );
      assert.strictEqual(NotificationEventType.ORDER_DELIVERED, 'ORDER_DELIVERED');
      assert.strictEqual(NotificationEventType.ORDER_OUT_FOR_DELIVERY, 'ORDER_OUT_FOR_DELIVERY');
      assert.strictEqual(NotificationEventType.PAYMENT_RECEIVED, 'PAYMENT_RECEIVED');
      assert.strictEqual(NotificationEventType.ORDER_CANCELLED, 'ORDER_CANCELLED');
    });

    it('deriveOrderStatus handles mixed active, ready, delivered, and cancelled items', () => {
      assert.strictEqual(
        deriveOrderStatus({
          items: [{ status: ItemStatus.CANCELLED }, { status: ItemStatus.READY }],
        }),
        OrderStatus.READY,
      );
      assert.strictEqual(
        deriveOrderStatus({
          items: [{ status: ItemStatus.DELIVERED }, { status: ItemStatus.CANCELLED }],
        }),
        OrderStatus.DELIVERED,
      );
      assert.strictEqual(
        deriveOrderStatus({
          items: [{ status: ItemStatus.CANCELLED }],
        }),
        OrderStatus.CANCELLED,
      );
    });

    it('cancellation request and audit contracts compile with nullable legacy history fields', () => {
      const fullReq: CancelOrderRequest = {
        orderId: 'ord-1',
        reason: 'Customer requested cancellation before processing',
      };
      const partialReq: CancelOrderItemsRequest = {
        orderId: 'ord-1',
        items: [
          { orderItemId: 'item-1', quantity: 2 },
          { orderItemId: 'item-2', cancelEntireItem: true },
        ],
        reason: 'Cancelling 2 of 5 shirts and 1 weight line',
      };
      const qtyReq: CancelOrderItemQuantityRequest = {
        orderId: 'ord-1',
        orderItemId: 'item-1',
        quantity: 2,
        reason: 'Partial quantity cancellation',
      };
      const auditEntry: OrderCancellationDTO = {
        id: 'canc-1',
        storeId: 'store-kp-001',
        orderId: 'ord-1',
        scope: CancellationScope.PARTIAL_ITEMS,
        reason: partialReq.reason,
        cancelledById: 'emp-1',
        cancelledByName: 'Counter Staff',
        previousTotal: 1000,
        revisedTotal: 600,
        itemsSnapshot: [
          {
            orderItemId: 'item-1',
            garmentName: 'Shirt',
            quantityCancelled: 2,
            unitPrice: 200,
            amountCancelled: 400,
          },
        ],
        createdAt: '2026-11-27T01:00:00.000Z',
      };
      const summary: PaymentSummaryDTO = {
        orderId: 'ord-1',
        totalAmount: 600,
        amountPaid: 800,
        refundAmount: 0,
        storeCreditAmount: 0,
        effectivePaid: 800,
        refundableAmount: 200,
        amountDue: 0,
        paymentStatus: 'PAID' as any,
        paymentCount: 1,
        isConsistent: true,
      };
      const legacyDetail: Partial<OrderDetailDTO> = {
        id: 'ord-1',
        cancellations: [auditEntry],
        items: [
          {
            id: 'item-legacy',
            garmentName: 'Kurta',
            garmentCategory: 'MEN' as any,
            serviceType: 'WASH_IRON' as any,
            quantity: 5,
            originalQuantity: null,
            cancelledQuantity: 1,
            originalLineTotal: null,
            unitPrice: 200,
            lineTotal: 1000,
            colorTags: [],
            defectNotes: null,
            itemStatus: ItemStatus.DELIVERED,
            deliveredQuantity: 4,
            itemDueDate: null,
          },
        ],
      };
      const result: CancelOrderResultDTO = {
        order: legacyDetail as OrderDetailDTO,
        cancellation: auditEntry,
        previousTotal: 1000,
        revisedTotal: 600,
        pendingRefundAmount: 200,
      };

      assert.strictEqual(fullReq.orderId, 'ord-1');
      assert.strictEqual(qtyReq.quantity, 2);
      assert.strictEqual(summary.refundableAmount, 200);
      assert.strictEqual(legacyDetail.items?.[0]?.originalQuantity, null);
      assert.strictEqual(result.pendingRefundAmount, 200);
    });

    it('includes CANCELLED in DeliveryStatus without breaking existing values', () => {
      assert.deepStrictEqual(Object.values(DeliveryStatus).sort(), [
        'ASSIGNED',
        'CANCELLED',
        'COMPLETED',
        'FAILED',
        'IN_TRANSIT',
        'SCHEDULED',
      ]);
    });

    it('resolveActiveDeliveryStatus returns null for empty records and enforces priority order', () => {
      assert.strictEqual(resolveActiveDeliveryStatus(undefined), null);
      assert.strictEqual(resolveActiveDeliveryStatus([]), null);

      assert.strictEqual(
        resolveActiveDeliveryStatus([
          { status: DeliveryStatus.CANCELLED },
          { status: DeliveryStatus.FAILED },
          { status: DeliveryStatus.ASSIGNED },
          { status: DeliveryStatus.IN_TRANSIT },
        ]),
        DeliveryStatus.IN_TRANSIT,
      );

      assert.strictEqual(
        resolveActiveDeliveryStatus([
          { status: DeliveryStatus.CANCELLED },
          { status: DeliveryStatus.SCHEDULED },
          { status: DeliveryStatus.ASSIGNED },
        ]),
        DeliveryStatus.ASSIGNED,
      );

      assert.strictEqual(
        resolveActiveDeliveryStatus([
          { status: DeliveryStatus.CANCELLED },
          { status: DeliveryStatus.FAILED },
        ]),
        DeliveryStatus.FAILED,
      );

      assert.strictEqual(
        resolveActiveDeliveryStatus([{ status: DeliveryStatus.CANCELLED }]),
        DeliveryStatus.CANCELLED,
      );
    });
  });
});
