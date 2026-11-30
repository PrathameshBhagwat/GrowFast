import '@testing-library/jest-dom';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { OrderCancellationModal, previewCancellationOrderTotals } from './OrderCancellationModal';
import * as orderApi from '../services/order.api';
import {
  OrderDetailDTO,
  OrderStatus,
  PaymentStatus,
  ItemStatus,
  PickupType,
  OrderPriority,
  DeliveryStatus,
  ExpressDeliveryOption,
  CancellationScope,
} from '@growfast/shared-types';

const baseOrder: OrderDetailDTO = {
  id: 'order-cancel-ui-1',
  orderNumber: 'ORD-C-101',
  customerId: 'cust-1',
  customerName: 'Aarti Verma',
  customerPhone: '9876543210',
  orderDate: '2026-11-20T10:00:00Z',
  effectiveDueDate: '2026-11-22T18:00:00Z',
  systemDueDate: '2026-11-22T18:00:00Z',
  dueDateOverrideReason: null,
  dueDateOverriddenBy: null,
  serviceSummary: null,
  isExpress: false,
  expressDeliveryOption: ExpressDeliveryOption.REGULAR,
  expressSurcharge: 0,
  expressChargeSnapshot: null,
  priority: OrderPriority.STANDARD,
  status: OrderStatus.PROCESSING,
  subtotal: 500,
  discountAmount: 0,
  taxAmount: 0,
  totalAmount: 500,
  amountPaid: 300,
  effectivePaid: 300,
  refundAmount: 0,
  storeCreditAmount: 0,
  amountDue: 200,
  payableAmount: 200,
  readyAmount: 0,
  remainingAmount: 200,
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
      id: 'item-piece-1',
      garmentName: 'Shirt',
      garmentCategory: 'TOPS' as any,
      serviceType: 'DRY_CLEAN' as any,
      quantity: 3,
      unitPrice: 100,
      lineTotal: 300,
      colorTags: null,
      defectNotes: null,
      itemStatus: ItemStatus.PROCESSING,
      deliveredQuantity: 0,
      cancelledQuantity: 0,
      itemDueDate: null,
      physicalGarments: [],
    },
    {
      id: 'item-weight-2',
      garmentName: 'Wash & Fold Bag',
      garmentCategory: 'HOUSEHOLD' as any,
      serviceType: 'LAUNDRY' as any,
      quantity: 5,
      weight: 2,
      unitPrice: 100,
      lineTotal: 200,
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

describe('OrderCancellationModal', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('requires a reason before reviewing full-order cancellation and submits cancelOrder', async () => {
    const cancelSpy = vi.spyOn(orderApi, 'cancelOrder').mockResolvedValue({
      order: { ...baseOrder, status: OrderStatus.CANCELLED, totalAmount: 0 },
      cancellation: {
        id: 'canc-1',
        storeId: 'store-1',
        orderId: baseOrder.id,
        scope: CancellationScope.FULL_ORDER,
        reason: 'Customer requested cancellation',
        cancelledById: 'emp-1',
        cancelledByName: 'Counter Staff',
        previousTotal: 500,
        revisedTotal: 0,
        itemsSnapshot: [],
        createdAt: '2026-11-27T10:00:00Z',
      },
      previousTotal: 500,
      revisedTotal: 0,
      pendingRefundAmount: 300,
    });
    const onSuccess = vi.fn();
    const onClose = vi.fn();

    render(
      <OrderCancellationModal
        open={true}
        onClose={onClose}
        order={baseOrder}
        onSuccess={onSuccess}
      />,
    );

    const reviewBtn = screen.getByRole('button', { name: /Review Cancellation/i });
    expect(reviewBtn).toBeDisabled();

    // Shows excess payment pending refund preview in FULL mode (paid 300, revised total 0 -> pending refund 300)
    const preview = document.getElementById('cancellation-financial-preview');
    expect(preview).toHaveTextContent(/Refund Due — Pending/i);
    expect(preview).toHaveTextContent(/₹300/);

    const reasonInput = screen.getByPlaceholderText(
      /e\.g\., Customer requested cancellation before wash/i,
    );
    fireEvent.change(reasonInput, { target: { value: '  Customer requested cancellation  ' } });
    expect(reviewBtn).not.toBeDisabled();

    fireEvent.click(reviewBtn);

    const confirmBtn = screen.getByRole('button', { name: /Confirm Cancellation/i });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(cancelSpy).toHaveBeenCalledWith(baseOrder.id, {
        reason: 'Customer requested cancellation',
      });
      expect(onSuccess).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it('supports partial piece quantity stepper and weight-based whole-line toggle', async () => {
    const cancelItemsSpy = vi.spyOn(orderApi, 'cancelOrderItems').mockResolvedValue({
      order: { ...baseOrder, totalAmount: 200 },
      cancellation: {
        id: 'canc-2',
        storeId: 'store-1',
        orderId: baseOrder.id,
        scope: CancellationScope.PARTIAL_ITEMS,
        reason: 'Damaged garment removed',
        cancelledById: 'emp-1',
        cancelledByName: 'Counter Staff',
        previousTotal: 500,
        revisedTotal: 200,
        itemsSnapshot: [],
        createdAt: '2026-11-27T10:00:00Z',
      },
      previousTotal: 500,
      revisedTotal: 200,
      pendingRefundAmount: 100,
    });

    render(
      <OrderCancellationModal
        open={true}
        onClose={vi.fn()}
        order={baseOrder}
        onSuccess={vi.fn()}
      />,
    );

    // Switch to PARTIAL mode
    fireEvent.click(screen.getByRole('button', { name: /Partial Items \/ Quantities/i }));

    // Increment Shirt piece cancel quantity once (1 of 3)
    const increaseShirtBtn = screen.getByLabelText('Increase cancellation quantity for Shirt');
    fireEvent.click(increaseShirtBtn);

    // Toggle whole-line cancellation for weight-based item
    const weightCheckbox = screen.getByLabelText('Select Wash & Fold Bag for cancellation');
    fireEvent.click(weightCheckbox);

    // Revised total should be 200 (2 remaining shirts * 100), so with 300 paid -> pending refund 100
    const preview = document.getElementById('cancellation-financial-preview');
    expect(preview).toHaveTextContent(/Refund Due — Pending/i);
    expect(preview).toHaveTextContent(/₹100/);

    fireEvent.change(
      screen.getByPlaceholderText(/e\.g\., Customer requested cancellation before wash/i),
      { target: { value: 'Damaged garment removed' } },
    );
    fireEvent.click(screen.getByRole('button', { name: /Review Cancellation/i }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm Cancellation/i }));

    await waitFor(() => {
      expect(cancelItemsSpy).toHaveBeenCalledWith(baseOrder.id, {
        items: [
          { orderItemId: 'item-piece-1', quantity: 1 },
          { orderItemId: 'item-weight-2', cancelEntireItem: true },
        ],
        reason: 'Damaged garment removed',
      });
    });
  });

  it('calls single-item endpoint when only one partial item selection is made', async () => {
    const cancelQtySpy = vi.spyOn(orderApi, 'cancelOrderItemQuantity').mockResolvedValue({
      order: { ...baseOrder, totalAmount: 400 },
      cancellation: {
        id: 'canc-3',
        storeId: 'store-1',
        orderId: baseOrder.id,
        scope: CancellationScope.PARTIAL_ITEMS,
        reason: 'Only 2 needed',
        cancelledById: 'emp-1',
        cancelledByName: 'Counter Staff',
        previousTotal: 500,
        revisedTotal: 400,
        itemsSnapshot: [],
        createdAt: '2026-11-27T10:00:00Z',
      },
      previousTotal: 500,
      revisedTotal: 400,
      pendingRefundAmount: 0,
    });

    render(
      <OrderCancellationModal
        open={true}
        onClose={vi.fn()}
        order={baseOrder}
        onSuccess={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Partial Items \/ Quantities/i }));
    fireEvent.click(screen.getByLabelText('Increase cancellation quantity for Shirt'));
    fireEvent.change(
      screen.getByPlaceholderText(/e\.g\., Customer requested cancellation before wash/i),
      { target: { value: 'Only 2 needed' } },
    );
    fireEvent.click(screen.getByRole('button', { name: /Review Cancellation/i }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm Cancellation/i }));

    await waitFor(() => {
      expect(cancelQtySpy).toHaveBeenCalledWith(baseOrder.id, 'item-piece-1', {
        cancelEntireItem: undefined,
        quantity: 1,
        reason: 'Only 2 needed',
      });
    });
  });

  it('blocks cancellation when active delivery is IN_TRANSIT', () => {
    const inTransitOrder: OrderDetailDTO = {
      ...baseOrder,
      activeDeliveryStatus: DeliveryStatus.IN_TRANSIT,
    };

    render(
      <OrderCancellationModal
        open={true}
        onClose={vi.fn()}
        order={inTransitOrder}
        onSuccess={vi.fn()}
      />,
    );

    expect(screen.getByRole('alert')).toHaveTextContent(/IN_TRANSIT/i);
    fireEvent.change(
      screen.getByPlaceholderText(/e\.g\., Customer requested cancellation before wash/i),
      { target: { value: 'Trying anyway' } },
    );
    expect(screen.getByRole('button', { name: /Review Cancellation/i })).toBeDisabled();
  });

  it('retains flat express charge on partial cancellation and waives it on full cancellation', () => {
    const expressOrder: OrderDetailDTO = {
      ...baseOrder,
      isExpress: true,
      expressDeliveryOption: ExpressDeliveryOption.SAME_DAY,
      expressSurcharge: 100,
      expressChargeSnapshot: 100,
      totalAmount: 600,
    };

    const partialTotals = previewCancellationOrderTotals(expressOrder, [
      { unitPrice: 100, quantity: 2, weight: null },
    ]);
    expect(partialTotals.subtotal).toBe(200);
    expect(partialTotals.expressSurcharge).toBe(100);
    expect(partialTotals.totalAmount).toBe(300);

    const fullTotals = previewCancellationOrderTotals(expressOrder, []);
    expect(fullTotals.subtotal).toBe(0);
    expect(fullTotals.expressSurcharge).toBe(0);
    expect(fullTotals.totalAmount).toBe(0);
  });
});
