import {
  OrderDetailDTO,
  PricingItemInput,
  ExpressDeliveryOption,
  calculateOrderTotals,
  normalizeExpressDeliveryOption,
  Role,
  DeliveryStatus,
  OrderStatus,
  resolveOrderItemQuantities,
} from '@growfast/shared-types';

/**
 * Mirrors canonical backend order recalculation rules using `@growfast/shared-types`
 * so billing previews on mobile match committed order totals accurately.
 */
export function previewMobileCancellationTotals(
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

  return calculateOrderTotals(pricingInputs, {
    discountAmount,
    isExpress: true,
    expressDeliveryOption: order.expressDeliveryOption,
  });
}

export function canRoleCancelOrder(role?: string): boolean {
  if (!role) return false;
  const normalized = role.toUpperCase();
  return normalized === Role.OWNER || normalized === Role.MANAGER || normalized === Role.COUNTER;
}

export function canInitiateMobileOrderCancellation(
  order: Pick<OrderDetailDTO, 'status' | 'activeDeliveryStatus' | 'items'> | null | undefined,
  userRole?: string,
): boolean {
  if (!order) return false;
  if (!canRoleCancelOrder(userRole)) return false;
  if (order.status === OrderStatus.CANCELLED || order.status === OrderStatus.DELIVERED) {
    return false;
  }
  if (order.activeDeliveryStatus === DeliveryStatus.IN_TRANSIT) {
    return false;
  }
  return (order.items || []).some((item) => {
    const resolved = resolveOrderItemQuantities(item);
    return !resolved.isCancelled && resolved.remainingCancellableQuantity > 0;
  });
}
