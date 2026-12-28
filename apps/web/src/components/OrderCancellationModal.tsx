import React, { useEffect, useMemo, useState } from 'react';
import { Modal, Button } from '@growfast/ui';
import {
  OrderDetailDTO,
  OrderItemDTO,
  CancelOrderResultDTO,
  CancelOrderItemSelection,
  OrderStatus,
  DeliveryStatus,
  PricingItemInput,
  ExpressDeliveryOption,
  resolveOrderItemQuantities,
  buildActivePricingInputs,
  calculateOrderTotals,
  calculatePendingRefundAmount,
  normalizeExpressDeliveryOption,
  roundCurrency,
} from '@growfast/shared-types';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Minus,
  Plus,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { cancelOrder, cancelOrderItemQuantity, cancelOrderItems } from '../services/order.api';

export interface OrderCancellationModalProps {
  open: boolean;
  onClose: () => void;
  order: OrderDetailDTO;
  onSuccess: (result: CancelOrderResultDTO) => void | Promise<void>;
}

type CancellationMode = 'FULL' | 'PARTIAL';
type ModalStep = 'CONFIGURE' | 'CONFIRM';

/**
 * Mirrors canonical backend order recalculation rules using `@growfast/shared-types`
 * so billing previews match committed order totals accurately.
 */
export function previewCancellationOrderTotals(
  order: Pick<
    OrderDetailDTO,
    | 'isExpress'
    | 'expressDeliveryOption'
    | 'expressSurcharge'
    | 'expressChargeSnapshot'
    | 'discountAmount'
    | 'subtotal'
  >,
  pricingInputs: PricingItemInput[],
) {
  const discountAmount = order.discountAmount ?? 0;

  if (!order.isExpress) {
    return calculateOrderTotals(pricingInputs, {
      discountAmount,
      isExpress: false,
      expressDeliveryOption: ExpressDeliveryOption.REGULAR,
    });
  }

  if (order.expressChargeSnapshot != null) {
    return calculateOrderTotals(pricingInputs, {
      discountAmount,
      isExpress: true,
      expressDeliveryOption: order.expressDeliveryOption,
      expressCharge: order.expressChargeSnapshot,
    });
  }

  const normalizedOption = normalizeExpressDeliveryOption(order.expressDeliveryOption);
  const isLegacyTier =
    normalizedOption === ExpressDeliveryOption.SAME_DAY ||
    normalizedOption === ExpressDeliveryOption.NEXT_DAY_EVENING;

  if (!isLegacyTier) {
    return calculateOrderTotals(pricingInputs, {
      discountAmount,
      isExpress: true,
      expressDeliveryOption: order.expressDeliveryOption,
      expressCharge: order.expressSurcharge ?? 0,
    });
  }

  // Legacy tier order without expressChargeSnapshot
  return calculateOrderTotals(pricingInputs, {
    discountAmount,
    isExpress: true,
    expressDeliveryOption: order.expressDeliveryOption,
  });
}

export function OrderCancellationModal({
  open,
  onClose,
  order,
  onSuccess,
}: OrderCancellationModalProps) {
  const itemMetrics = useMemo(() => {
    return (order.items || []).map((item) => ({
      item,
      quantities: resolveOrderItemQuantities(item),
    }));
  }, [order.items]);

  const totalDeliveredQuantity = useMemo(
    () => itemMetrics.reduce((sum, entry) => sum + entry.quantities.deliveredQuantity, 0),
    [itemMetrics],
  );

  const hasCancellableItems = useMemo(
    () => itemMetrics.some((entry) => entry.quantities.remainingCancellableQuantity > 0),
    [itemMetrics],
  );

  const isInTransitBlocked = order.activeDeliveryStatus === DeliveryStatus.IN_TRANSIT;
  const isTerminalOrder =
    order.status === OrderStatus.CANCELLED || order.status === OrderStatus.DELIVERED;

  const canFullCancel =
    !isTerminalOrder && !isInTransitBlocked && totalDeliveredQuantity === 0 && hasCancellableItems;

  const [mode, setMode] = useState<CancellationMode>(canFullCancel ? 'FULL' : 'PARTIAL');
  const [step, setStep] = useState<ModalStep>('CONFIGURE');
  const [selectedQuantities, setSelectedQuantities] = useState<Record<string, number>>({});
  const [selectedWeightItemIds, setSelectedWeightItemIds] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setMode(canFullCancel ? 'FULL' : 'PARTIAL');
      setStep('CONFIGURE');
      setSelectedQuantities({});
      setSelectedWeightItemIds(new Set());
      setReason('');
      setErrorMessage(null);
      setIsSubmitting(false);
    }
  }, [open, order.id, canFullCancel]);

  const selections: CancelOrderItemSelection[] = useMemo(() => {
    if (mode !== 'PARTIAL') return [];
    const list: CancelOrderItemSelection[] = [];

    for (const { item, quantities } of itemMetrics) {
      if (quantities.remainingCancellableQuantity <= 0) continue;

      if (quantities.isWeightBased) {
        if (selectedWeightItemIds.has(item.id)) {
          list.push({
            orderItemId: item.id,
            cancelEntireItem: true,
          });
        }
      } else {
        const qty = selectedQuantities[item.id] || 0;
        if (qty > 0) {
          const clamped = Math.min(qty, quantities.remainingCancellableQuantity);
          if (clamped >= quantities.activeQuantity && quantities.deliveredQuantity === 0) {
            list.push({ orderItemId: item.id, cancelEntireItem: true });
          } else {
            list.push({ orderItemId: item.id, quantity: clamped });
          }
        }
      }
    }

    return list;
  }, [mode, itemMetrics, selectedQuantities, selectedWeightItemIds]);

  const effectivePostCancelSimulation = useMemo(() => {
    if (mode === 'FULL') {
      const totals = previewCancellationOrderTotals(order, []);
      return {
        totals,
        willBecomeFullOrderCancel: true,
        activeItemsRemaining: 0,
      };
    }

    const selectionMap = new Map(selections.map((s) => [s.orderItemId, s]));
    const simulatedItems: OrderItemDTO[] = [];

    for (const { item, quantities } of itemMetrics) {
      if (quantities.isCancelled || quantities.activeQuantity <= 0) {
        continue;
      }

      const sel = selectionMap.get(item.id);
      if (!sel) {
        simulatedItems.push(item);
        continue;
      }

      if (quantities.isWeightBased || sel.cancelEntireItem) {
        continue;
      }

      const nextQty = Math.max(0, quantities.activeQuantity - (sel.quantity || 0));
      if (nextQty > 0) {
        simulatedItems.push({
          ...item,
          quantity: nextQty,
        });
      }
    }

    const pricingInputs = buildActivePricingInputs(simulatedItems);
    const totals = previewCancellationOrderTotals(order, pricingInputs);

    return {
      totals,
      willBecomeFullOrderCancel: simulatedItems.length === 0,
      activeItemsRemaining: simulatedItems.length,
    };
  }, [mode, order, itemMetrics, selections]);

  const effectivePaid = useMemo(() => {
    if (order.effectivePaid != null) return order.effectivePaid;
    return roundCurrency(
      (order.amountPaid || 0) - (order.refundAmount || 0) - (order.storeCreditAmount || 0),
    );
  }, [order.effectivePaid, order.amountPaid, order.refundAmount, order.storeCreditAmount]);

  const previewRevisedTotal = effectivePostCancelSimulation.totals.totalAmount;
  const previewPendingRefund = calculatePendingRefundAmount(previewRevisedTotal, effectivePaid);
  const previewBalanceDue = roundCurrency(Math.max(0, previewRevisedTotal - effectivePaid));
  const expressWaived =
    Boolean(order.isExpress) &&
    (order.expressSurcharge || 0) > 0 &&
    effectivePostCancelSimulation.willBecomeFullOrderCancel;

  const trimmedReason = reason.trim();
  const hasValidSelection = mode === 'FULL' ? canFullCancel : selections.length > 0;
  const canContinue =
    !isTerminalOrder &&
    !isInTransitBlocked &&
    hasCancellableItems &&
    hasValidSelection &&
    trimmedReason.length > 0 &&
    trimmedReason.length <= 500;

  const togglePieceItem = (itemId: string, maxCancellable: number) => {
    setSelectedQuantities((prev) => {
      const next = { ...prev };
      if (next[itemId] && next[itemId] > 0) {
        delete next[itemId];
      } else {
        next[itemId] = Math.min(1, maxCancellable);
      }
      return next;
    });
  };

  const adjustPieceQuantity = (itemId: string, delta: number, maxCancellable: number) => {
    setSelectedQuantities((prev) => {
      const current = prev[itemId] || 0;
      const nextVal = Math.max(0, Math.min(maxCancellable, current + delta));
      const next = { ...prev };
      if (nextVal <= 0) {
        delete next[itemId];
      } else {
        next[itemId] = nextVal;
      }
      return next;
    });
  };

  const toggleWeightItem = (itemId: string) => {
    setSelectedWeightItemIds((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) {
        next.delete(itemId);
      } else {
        next.add(itemId);
      }
      return next;
    });
  };

  const handleConfirmSubmit = async () => {
    if (isSubmitting || !canContinue) return;
    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      let result: CancelOrderResultDTO;
      if (mode === 'FULL') {
        result = await cancelOrder(order.id, { reason: trimmedReason });
      } else if (selections.length === 1) {
        const single = selections[0];
        result = await cancelOrderItemQuantity(order.id, single.orderItemId, {
          cancelEntireItem: single.cancelEntireItem,
          quantity: single.quantity,
          reason: trimmedReason,
        });
      } else {
        result = await cancelOrderItems(order.id, {
          items: selections,
          reason: trimmedReason,
        });
      }

      await onSuccess(result);
      onClose();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to complete cancellation. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!isSubmitting) onClose();
      }}
      title={step === 'CONFIGURE' ? 'Cancel Order or Items' : 'Confirm Cancellation'}
    >
      <div className="space-y-4">
        {/* Global Safeguard Banners */}
        {isInTransitBlocked && (
          <div
            role="alert"
            className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-sm flex items-start gap-2"
          >
            <ShieldAlert size={18} className="shrink-0 mt-0.5" />
            <span>
              Cancellation is blocked while an active delivery is <strong>IN_TRANSIT</strong>.
              Resolve the active delivery before cancelling items.
            </span>
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm flex items-start gap-2"
          >
            <XCircle size={18} className="shrink-0 mt-0.5" />
            <span>{errorMessage}</span>
          </div>
        )}

        {step === 'CONFIGURE' ? (
          <>
            {/* Scope Toggle */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                id="cancel-mode-full-btn"
                disabled={!canFullCancel || isSubmitting}
                onClick={() => setMode('FULL')}
                className={`py-2.5 px-3 rounded-lg border text-sm font-bold min-h-[44px] transition-colors ${
                  mode === 'FULL'
                    ? 'bg-red-50 border-red-500 text-red-800'
                    : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'
                } disabled:opacity-45 disabled:cursor-not-allowed`}
              >
                Full Order Cancellation
              </button>
              <button
                type="button"
                id="cancel-mode-partial-btn"
                disabled={
                  isTerminalOrder || isInTransitBlocked || !hasCancellableItems || isSubmitting
                }
                onClick={() => setMode('PARTIAL')}
                className={`py-2.5 px-3 rounded-lg border text-sm font-bold min-h-[44px] transition-colors ${
                  mode === 'PARTIAL'
                    ? 'bg-amber-50 border-amber-500 text-amber-900'
                    : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'
                } disabled:opacity-45 disabled:cursor-not-allowed`}
              >
                Partial Items / Quantities
              </button>
            </div>

            {totalDeliveredQuantity > 0 && (
              <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2.5 flex items-center gap-2">
                <AlertTriangle size={16} className="shrink-0" />
                <span>
                  Full-order cancellation is locked because {totalDeliveredQuantity} delivered{' '}
                  {totalDeliveredQuantity === 1 ? 'unit is' : 'units are'} protected. You may cancel
                  remaining undelivered items below.
                </span>
              </div>
            )}

            {mode === 'FULL' ? (
              <div className="p-3 rounded-lg bg-red-50/70 border border-red-200 text-sm text-red-900 space-y-1">
                <div className="font-bold">Cancel entire order {order.orderNumber}</div>
                <p className="text-xs text-red-800">
                  All active items will be cancelled and any Express surcharge will be waived.
                  Existing payment records remain preserved for audit.
                </p>
              </div>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {itemMetrics.map(({ item, quantities }) => {
                  const maxCancellable = quantities.remainingCancellableQuantity;
                  const isItemBlocked = maxCancellable <= 0;
                  const isWeight = quantities.isWeightBased;
                  const selectedPieceQty = selectedQuantities[item.id] || 0;
                  const isWeightSelected = selectedWeightItemIds.has(item.id);
                  const isChecked = isWeight ? isWeightSelected : selectedPieceQty > 0;

                  return (
                    <div
                      key={item.id}
                      id={`cancel-item-row-${item.id}`}
                      className={`p-3 rounded-lg border transition-colors ${
                        isItemBlocked
                          ? 'bg-gray-50 border-gray-200 opacity-65'
                          : isChecked
                            ? 'bg-amber-50/50 border-amber-400'
                            : 'bg-white border-gray-200'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-start gap-2.5 min-w-0 flex-1">
                          {!isItemBlocked && (
                            <input
                              type="checkbox"
                              id={`cancel-item-check-${item.id}`}
                              checked={isChecked}
                              onChange={() =>
                                isWeight
                                  ? toggleWeightItem(item.id)
                                  : togglePieceItem(item.id, maxCancellable)
                              }
                              aria-label={`Select ${item.garmentName} for cancellation`}
                              className="mt-1 w-5 h-5 accent-red-600 rounded cursor-pointer"
                            />
                          )}
                          <div className="min-w-0">
                            <div className="font-semibold text-sm text-gray-900">
                              {item.garmentName}
                              {isWeight && (
                                <span className="ml-2 text-xs font-medium text-blue-700">
                                  ({item.weight} kg @ ₹{item.unitPrice}/kg)
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-gray-500 mt-0.5">
                              {isWeight ? (
                                <span>Whole-line cancellation only</span>
                              ) : (
                                <span>
                                  Active: {quantities.activeQuantity}
                                  {quantities.deliveredQuantity > 0
                                    ? ` • Delivered: ${quantities.deliveredQuantity} (protected)`
                                    : ''}
                                  {quantities.cancelledQuantity > 0
                                    ? ` • Cancelled: ${quantities.cancelledQuantity}`
                                    : ''}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        {isItemBlocked ? (
                          <span className="px-2 py-1 text-xs font-semibold rounded-full bg-gray-200 text-gray-700">
                            {quantities.isCancelled
                              ? 'Already Cancelled'
                              : 'All Delivered (Protected)'}
                          </span>
                        ) : isWeight ? (
                          <button
                            type="button"
                            id={`cancel-weight-toggle-${item.id}`}
                            onClick={() => toggleWeightItem(item.id)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-bold border min-h-[44px] cursor-pointer ${
                              isWeightSelected
                                ? 'bg-red-600 border-red-600 text-white'
                                : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'
                            }`}
                          >
                            {isWeightSelected ? 'Cancelling Whole Line' : 'Cancel Whole Line'}
                          </button>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              id={`cancel-qty-minus-${item.id}`}
                              aria-label={`Decrease cancellation quantity for ${item.garmentName}`}
                              disabled={selectedPieceQty <= 0 || isSubmitting}
                              onClick={() => adjustPieceQuantity(item.id, -1, maxCancellable)}
                              className="w-11 h-11 rounded-lg border border-gray-300 bg-white hover:bg-gray-50 disabled:opacity-40 flex items-center justify-center cursor-pointer"
                            >
                              <Minus size={16} />
                            </button>
                            <span
                              id={`cancel-qty-val-${item.id}`}
                              className="w-8 text-center text-sm font-bold text-gray-900"
                            >
                              {selectedPieceQty}
                            </span>
                            <button
                              type="button"
                              id={`cancel-qty-plus-${item.id}`}
                              aria-label={`Increase cancellation quantity for ${item.garmentName}`}
                              disabled={selectedPieceQty >= maxCancellable || isSubmitting}
                              onClick={() => adjustPieceQuantity(item.id, 1, maxCancellable)}
                              className="w-11 h-11 rounded-lg border border-gray-300 bg-white hover:bg-gray-50 disabled:opacity-40 flex items-center justify-center cursor-pointer"
                            >
                              <Plus size={16} />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Required Reason */}
            <div>
              <label
                htmlFor="cancellation-reason-input"
                className="block text-xs font-bold text-gray-700 mb-1"
              >
                Cancellation Reason <span className="text-red-500">*</span>
              </label>
              <textarea
                id="cancellation-reason-input"
                rows={2}
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g., Customer requested cancellation before wash..."
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-red-500"
              />
              <div className="text-[11px] text-gray-500 text-right mt-0.5">
                {trimmedReason.length}/500
              </div>
            </div>
          </>
        ) : (
          <div className="space-y-3">
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-sm text-amber-900 flex items-start gap-2">
              <AlertTriangle size={18} className="shrink-0 mt-0.5 text-amber-700" />
              <div>
                <div className="font-bold">
                  {effectivePostCancelSimulation.willBecomeFullOrderCancel
                    ? `Confirm Full Cancellation of Order ${order.orderNumber}`
                    : `Confirm Partial Cancellation (${selections.length} line${selections.length === 1 ? '' : 's'})`}
                </div>
                <div className="text-xs text-amber-800 mt-1">
                  Reason: <strong>{trimmedReason}</strong>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Billing Preview (Canonical Shared Calculation) */}
        <div
          id="cancellation-financial-preview"
          className="p-3.5 rounded-xl bg-gray-50 border border-gray-200 space-y-1.5 text-sm"
        >
          <div className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-1">
            Billing Impact Preview
          </div>
          <div className="flex justify-between">
            <span className="text-gray-600">Current Total</span>
            <span className="font-semibold text-gray-900">₹{order.totalAmount}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-gray-600">Revised Subtotal</span>
            <span className="font-medium text-gray-800">
              ₹{effectivePostCancelSimulation.totals.subtotal}
            </span>
          </div>
          {order.isExpress && (
            <div className="flex justify-between">
              <span className="text-gray-600">Express Charge</span>
              <span
                className={`font-medium ${expressWaived ? 'text-green-700' : 'text-orange-700'}`}
              >
                {expressWaived
                  ? `Waived (-₹${order.expressSurcharge})`
                  : `₹${effectivePostCancelSimulation.totals.expressSurcharge} retained`}
              </span>
            </div>
          )}
          <div className="flex justify-between pt-1.5 border-t border-gray-200 font-bold">
            <span className="text-gray-900">Revised Total</span>
            <span className="text-gray-900">₹{previewRevisedTotal}</span>
          </div>
          <div className="flex justify-between text-xs text-gray-600">
            <span>Net Effective Paid</span>
            <span>₹{effectivePaid}</span>
          </div>
          {previewPendingRefund > 0 ? (
            <div className="mt-2 p-2.5 rounded-lg bg-amber-100/80 border border-amber-300 text-amber-950 text-xs font-semibold flex items-start gap-2">
              <AlertTriangle size={16} className="shrink-0 mt-0.5 text-amber-700" />
              <span>
                Excess payment of <strong>₹{previewPendingRefund}</strong> will be marked{' '}
                <strong>Refund Due — Pending</strong> (no automatic payout; Owner settles refund or
                store credit).
              </span>
            </div>
          ) : (
            <div className="flex justify-between text-xs font-semibold text-gray-700 pt-1">
              <span>Revised Amount Due</span>
              <span>₹{previewBalanceDue}</span>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex justify-end gap-2 pt-2 border-t border-gray-200">
          {step === 'CONFIRM' ? (
            <>
              <Button
                variant="outline"
                onClick={() => setStep('CONFIGURE')}
                disabled={isSubmitting}
                className="min-h-[44px]"
              >
                Back
              </Button>
              <Button
                id="confirm-cancellation-submit-btn"
                variant="danger"
                disabled={isSubmitting || !canContinue}
                onClick={handleConfirmSubmit}
                className="min-h-[44px] font-bold"
                icon={
                  isSubmitting ? (
                    <Loader2 className="animate-spin" size={16} />
                  ) : (
                    <CheckCircle2 size={16} />
                  )
                }
              >
                {isSubmitting ? 'Cancelling...' : 'Confirm Cancellation'}
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="outline"
                onClick={onClose}
                disabled={isSubmitting}
                className="min-h-[44px]"
              >
                Close
              </Button>
              <Button
                id="review-cancellation-btn"
                variant="danger"
                disabled={!canContinue || isSubmitting}
                onClick={() => setStep('CONFIRM')}
                className="min-h-[44px] font-bold"
              >
                Review Cancellation
              </Button>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
