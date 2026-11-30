/**
 * Shared pricing calculation utility.
 *
 * Centralizes the calculation logic for order financial fields.
 */

import { ItemStatus, ExpressDeliveryOption } from './enums';
import type { ExpressConfigDTO } from './dto';

export interface PricingItemInput {
  quantity: number;
  unitPrice: number;
  weight?: number | null;
  isCancelled?: boolean;
  itemStatus?: ItemStatus;
}

export interface PricingTotals {
  subtotal: number;
  discountAmount: number;
  expressSurcharge: number;
  taxAmount: number;
  totalAmount: number;
}

export interface ExpressOptionResolution {
  option: ExpressDeliveryOption;
  isExpress: boolean;
  enabled: boolean;
  configuredSurchargePercent: number | null;
  isConfigured: boolean;
  reason?: string;
}

export function isValidExpressChargeAmount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

export function isValidExpressSurchargePercent(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

export function normalizeExpressDeliveryOption(
  option?: ExpressDeliveryOption | string | null,
): ExpressDeliveryOption | null {
  if (!option) return null;
  const upper = String(option).toUpperCase().trim();
  if (
    upper === ExpressDeliveryOption.SAME_DAY ||
    upper === 'SAME_DAY' ||
    upper === 'SAME-DAY' ||
    upper === 'SAME_DAY_DELIVERY'
  ) {
    return ExpressDeliveryOption.SAME_DAY;
  }
  if (
    upper === ExpressDeliveryOption.NEXT_DAY_EVENING ||
    upper === 'NEXT_DAY_EVENING' ||
    upper === 'TOMORROW_EVENING' ||
    upper === 'NEXT_DAY' ||
    upper === 'TOMORROW'
  ) {
    return ExpressDeliveryOption.NEXT_DAY_EVENING;
  }
  if (upper === ExpressDeliveryOption.REGULAR || upper === 'REGULAR' || upper === 'STANDARD') {
    return ExpressDeliveryOption.REGULAR;
  }
  return null;
}

/**
 * Resolves whether a delivery option is enabled and properly priced on the given branch config.
 * Missing percentage (`null`/`undefined`) is never treated as 0% — 0% must be explicitly configured.
 */
export function resolveExpressOptionConfig(
  option?: ExpressDeliveryOption | string | null,
  expressConfig?: Partial<ExpressConfigDTO> | null,
): ExpressOptionResolution {
  const normalized = normalizeExpressDeliveryOption(option);

  if (normalized === null || normalized === ExpressDeliveryOption.REGULAR) {
    return {
      option: ExpressDeliveryOption.REGULAR,
      isExpress: false,
      enabled: true,
      configuredSurchargePercent: 0,
      isConfigured: true,
    };
  }

  if (normalized === ExpressDeliveryOption.SAME_DAY) {
    const enabled = expressConfig?.sameDayExpressEnabled === true;
    const rawPercent = expressConfig?.sameDayExpressSurchargePercent;
    const validPercent = isValidExpressSurchargePercent(rawPercent);
    const configuredSurchargePercent = validPercent ? roundCurrency(rawPercent) : null;
    const isConfigured = enabled && validPercent;

    let reason: string | undefined;
    if (!enabled) {
      reason = 'Same-Day Express is disabled for this branch.';
    } else if (!validPercent) {
      reason = 'Same-Day Express surcharge percentage is not configured for this branch.';
    }

    return {
      option: ExpressDeliveryOption.SAME_DAY,
      isExpress: true,
      enabled,
      configuredSurchargePercent,
      isConfigured,
      reason,
    };
  }

  const enabled = expressConfig?.nextDayExpressEnabled === true;
  const rawPercent = expressConfig?.nextDayExpressSurchargePercent;
  const validPercent = isValidExpressSurchargePercent(rawPercent);
  const configuredSurchargePercent = validPercent ? roundCurrency(rawPercent) : null;
  const isConfigured = enabled && validPercent;

  let reason: string | undefined;
  if (!enabled) {
    reason = 'Next-Day Express is disabled for this branch.';
  } else if (!validPercent) {
    reason = 'Next-Day Express surcharge percentage is not configured for this branch.';
  }

  return {
    option: ExpressDeliveryOption.NEXT_DAY_EVENING,
    isExpress: true,
    enabled,
    configuredSurchargePercent,
    isConfigured,
    reason,
  };
}

export function hasAnyExpressTierConfigured(
  expressConfig?: Partial<ExpressConfigDTO> | null,
): boolean {
  return (
    resolveExpressOptionConfig(ExpressDeliveryOption.SAME_DAY, expressConfig).isConfigured ||
    resolveExpressOptionConfig(ExpressDeliveryOption.NEXT_DAY_EVENING, expressConfig).isConfigured
  );
}

/**
 * Returns the legacy express charge multiplier based on customer's requested delivery:
 * - Same-day delivery: 2× base (legacy historical orders only)
 * - Tomorrow / next-day evening delivery: 1.5× base (legacy historical orders only)
 * - Regular delivery: No express charge (0)
 */
export function getExpressMultiplier(option?: ExpressDeliveryOption | string | null): number {
  const normalized = normalizeExpressDeliveryOption(option);
  if (normalized === ExpressDeliveryOption.SAME_DAY) {
    return 2.0;
  }
  if (normalized === ExpressDeliveryOption.NEXT_DAY_EVENING) {
    return 1.5;
  }
  return 0;
}

/**
 * Canonical currency rounding helper.
 * Rounds half-up to 2 decimal places, correcting IEEE 754 binary floating-point artifacts.
 */
export function roundCurrency(val: number): number {
  return Math.round((val + 1e-9) * 100) / 100;
}

export interface CalculateOrderTotalsOptions {
  discountPercent?: number; // Kept at 0 for V1 based on user preference
  /**
   * Existing fixed order-level discount amount in INR.
   * When present, capped at the remaining active subtotal (and 0 when all items are cancelled).
   */
  discountAmount?: number;
  isExpress?: boolean;
  /**
   * Explicit flat INR Express surcharge (e.g., resolved branch charge or snapshotted historical flat fee).
   * Zero (`0`) is valid when explicitly configured.
   */
  expressCharge?: number | null;
  /**
   * Branch Express configuration object. When provided, Express surcharge percentage is resolved strictly
   * from `sameDayExpressSurchargePercent` / `nextDayExpressSurchargePercent` based on `expressDeliveryOption`.
   */
  expressConfig?: Partial<ExpressConfigDTO> | null;
  /** Explicit percentage surcharge (e.g. snapshotted order percentage or legacy percentage fallback). */
  expressSurchargePercent?: number;
  expressDeliveryOption?: ExpressDeliveryOption | string | null;
}

export function calculateOrderTotals(
  items: PricingItemInput[],
  options?: CalculateOrderTotalsOptions,
): PricingTotals {
  const activeItems = (items || []).filter(
    (item) => !item.isCancelled && item.itemStatus !== ItemStatus.CANCELLED,
  );

  let subtotal = 0;
  let hasActiveUnits = false;

  for (const item of activeItems) {
    // For weight-based items, multiplier is weight; otherwise quantity
    const isWeight = item.weight != null && item.weight > 0;
    const multiplier = isWeight ? item.weight! : item.quantity;
    if (multiplier > 0) {
      hasActiveUnits = true;
      subtotal += roundCurrency(item.unitPrice * multiplier);
    }
  }
  subtotal = roundCurrency(subtotal);

  // Full cancellation / zero active items: waive surcharge, discount, and tax cleanly to zero.
  if (activeItems.length === 0 || !hasActiveUnits) {
    return {
      subtotal: 0,
      discountAmount: 0,
      expressSurcharge: 0,
      taxAmount: 0,
      totalAmount: 0,
    };
  }

  // 1. Discount (fixed INR discountAmount capped at active subtotal; V1 default 0)
  let discountAmount = 0;
  if (
    options?.discountAmount != null &&
    Number.isFinite(options.discountAmount) &&
    options.discountAmount > 0
  ) {
    discountAmount = roundCurrency(Math.min(subtotal, options.discountAmount));
  } else {
    const discountPercent = options?.discountPercent ?? 0;
    if (discountPercent > 0) {
      discountAmount = roundCurrency((subtotal * discountPercent) / 100);
    }
  }

  const discountedSubtotal = roundCurrency(Math.max(0, subtotal - discountAmount));

  // 2. Express Surcharge
  // Priority:
  // 1) Explicit snapshotted flat INR `expressCharge` (retained partial-cancel snapshot / legacy fixed-INR snapshot)
  // 2) Branch `expressConfig` percentage (`sameDayExpressSurchargePercent` / `nextDayExpressSurchargePercent`)
  // 3) Explicit `expressSurchargePercent` (order-level percentage snapshot or legacy store percent)
  // 4) Legacy multiplier fallback (1.5× / 2.0×) for pre-migration historical orders without snapshots
  const option = options?.expressDeliveryOption;
  const normalizedOption = normalizeExpressDeliveryOption(option);
  const isRegular = normalizedOption === ExpressDeliveryOption.REGULAR;

  const multiplier = getExpressMultiplier(option);
  const isExpress = !isRegular && (multiplier > 0 || Boolean(options?.isExpress));

  let expressSurcharge = 0;
  if (isExpress) {
    if (options?.expressCharge !== undefined) {
      if (!isValidExpressChargeAmount(options.expressCharge)) {
        throw new Error('Express charge must be a finite non-negative amount');
      }
      expressSurcharge = roundCurrency(options.expressCharge);
    } else if (options?.expressConfig !== undefined) {
      if (
        normalizedOption !== ExpressDeliveryOption.SAME_DAY &&
        normalizedOption !== ExpressDeliveryOption.NEXT_DAY_EVENING
      ) {
        throw new Error(
          'Express delivery option (SAME_DAY or NEXT_DAY_EVENING) must be selected for express orders',
        );
      }
      const resolved = resolveExpressOptionConfig(normalizedOption, options.expressConfig);
      if (!resolved.isConfigured || resolved.configuredSurchargePercent == null) {
        throw new Error(resolved.reason || 'Express option is not configured for this branch');
      }
      expressSurcharge = roundCurrency(
        (discountedSubtotal * resolved.configuredSurchargePercent) / 100,
      );
    } else if (options?.expressSurchargePercent !== undefined) {
      if (!isValidExpressSurchargePercent(options.expressSurchargePercent)) {
        throw new Error('Express surcharge percentage must be a finite non-negative number');
      }
      expressSurcharge = roundCurrency(
        (discountedSubtotal * options.expressSurchargePercent) / 100,
      );
    } else if (multiplier > 0) {
      // Legacy fallback: 1.5x (0.5x surcharge) or 2.0x (1.0x surcharge)
      expressSurcharge = roundCurrency(discountedSubtotal * (multiplier - 1.0));
    } else {
      throw new Error('Express surcharge configuration must be provided for express orders');
    }
  }

  // 3. Tax (V1: GST removed per business decision — all pricing is tax-inclusive)
  const TAX_RATE = 0;
  const taxableAmount = roundCurrency(discountedSubtotal + expressSurcharge);
  const taxAmount = roundCurrency(taxableAmount * TAX_RATE);

  // 4. Total Amount
  const totalAmount = roundCurrency(discountedSubtotal + expressSurcharge + taxAmount);

  return {
    subtotal,
    discountAmount,
    expressSurcharge,
    taxAmount,
    totalAmount,
  };
}

/**
 * Pure helper to calculate excess paid amount eligible for refund/store credit
 * when order total falls below effective net paid amount.
 * Never creates a refund adjustment or mutates payment status.
 */
export function calculatePendingRefundAmount(totalAmount: number, effectivePaid: number): number {
  if (!Number.isFinite(totalAmount) || !Number.isFinite(effectivePaid)) {
    return 0;
  }
  const diff = roundCurrency(effectivePaid - totalAmount);
  return diff > 0 ? diff : 0;
}

export interface OrderItemQuantityInput {
  quantity: number;
  weight?: number | null;
  unitPrice: number;
  lineTotal: number;
  originalQuantity?: number | null;
  cancelledQuantity?: number | null;
  originalLineTotal?: number | null;
  deliveredQuantity?: number | null;
  itemStatus?: ItemStatus;
  physicalGarments?: ReadonlyArray<{
    isCancelled?: boolean | null;
    isDelivered?: boolean | null;
  }>;
}

export interface ResolvedOrderItemQuantities {
  originalQuantity: number | null;
  cancelledQuantity: number;
  activeQuantity: number;
  deliveredQuantity: number;
  remainingCancellableQuantity: number;
  isWeightBased: boolean;
  isCancelled: boolean;
}

/**
 * Resolves ordered, cancelled, active, delivered, and remaining cancellable quantities
 * across modern piece-tracked, weight-based, zero-garment legacy, and historical mixed-data records.
 * Never fabricates unknown historical `originalQuantity` values (returns `null` when unavailable).
 */
export function resolveOrderItemQuantities(
  item: OrderItemQuantityInput,
): ResolvedOrderItemQuantities {
  const isWeightBased = item.weight != null && item.weight > 0;
  const isCancelled = item.itemStatus === ItemStatus.CANCELLED;
  const hasPhysicalGarments =
    !isWeightBased && Array.isArray(item.physicalGarments) && item.physicalGarments.length > 0;

  if (hasPhysicalGarments) {
    const garments = item.physicalGarments!;
    const pgCancelledCount = garments.filter((g) => Boolean(g.isCancelled)).length;
    const pgActive = garments.filter((g) => !g.isCancelled);
    const pgActiveDeliveredCount = pgActive.filter((g) => Boolean(g.isDelivered)).length;

    const cancelledQuantity = Math.max(0, item.cancelledQuantity ?? 0, pgCancelledCount);
    const activeQuantity = isCancelled ? 0 : pgActive.length;
    const rawDelivered = Math.max(0, item.deliveredQuantity ?? 0, pgActiveDeliveredCount);
    const deliveredQuantity = Math.min(activeQuantity, rawDelivered);
    const pgUndeliveredActive = pgActive.filter((g) => !g.isDelivered).length;
    const remainingCancellableQuantity = isCancelled
      ? 0
      : Math.max(0, Math.min(pgUndeliveredActive, activeQuantity - deliveredQuantity));

    return {
      originalQuantity: item.originalQuantity ?? null,
      cancelledQuantity,
      activeQuantity,
      deliveredQuantity,
      remainingCancellableQuantity,
      isWeightBased: false,
      isCancelled: isCancelled || activeQuantity === 0,
    };
  }

  if (isWeightBased) {
    const qty = Math.max(0, item.quantity || 0);
    const deliveredQuantity = isCancelled
      ? 0
      : Math.min(qty, Math.max(0, item.deliveredQuantity ?? 0));
    const cancelledQuantity = isCancelled
      ? Math.max(qty, item.cancelledQuantity ?? 0)
      : Math.max(0, item.cancelledQuantity ?? 0);

    return {
      originalQuantity: item.originalQuantity ?? null,
      cancelledQuantity,
      activeQuantity: isCancelled ? 0 : qty,
      deliveredQuantity,
      // Weight-based items support whole-line cancellation only when not delivered or cancelled.
      remainingCancellableQuantity: isCancelled || deliveredQuantity > 0 ? 0 : 1,
      isWeightBased: true,
      isCancelled,
    };
  }

  const activeQuantity = isCancelled ? 0 : Math.max(0, item.quantity || 0);
  const deliveredQuantity = Math.min(activeQuantity, Math.max(0, item.deliveredQuantity ?? 0));
  const cancelledQuantity = isCancelled
    ? Math.max(Math.max(0, item.quantity || 0), item.cancelledQuantity ?? 0)
    : Math.max(0, item.cancelledQuantity ?? 0);

  return {
    originalQuantity: item.originalQuantity ?? null,
    cancelledQuantity,
    activeQuantity,
    deliveredQuantity,
    remainingCancellableQuantity: Math.max(0, activeQuantity - deliveredQuantity),
    isWeightBased: false,
    isCancelled,
  };
}

/**
 * Converts order items into canonical `PricingItemInput[]` covering active (non-cancelled)
 * quantities and weights safely, including legacy mixed-data items.
 */
export function buildActivePricingInputs(items: OrderItemQuantityInput[]): PricingItemInput[] {
  const inputs: PricingItemInput[] = [];
  for (const item of items || []) {
    if (item.itemStatus === ItemStatus.CANCELLED) {
      continue;
    }
    const resolved = resolveOrderItemQuantities(item);
    if (resolved.isCancelled || resolved.activeQuantity <= 0) {
      continue;
    }
    if (resolved.isWeightBased && (item.weight == null || item.weight <= 0)) {
      continue;
    }
    inputs.push({
      unitPrice: item.unitPrice,
      quantity: resolved.activeQuantity,
      weight: resolved.isWeightBased ? item.weight : null,
      itemStatus: item.itemStatus,
    });
  }
  return inputs;
}

export interface FulfillmentBreakdown {
  readyAmount: number;
  remainingAmount: number;
  collectedAmount: number;
  cancelledAmount: number;
  payableAmount: number;
}

export interface FulfillmentBreakdownItemInput {
  lineTotal: number;
  itemStatus: ItemStatus;
  originalLineTotal?: number | null;
  cancelledQuantity?: number | null;
  unitPrice?: number | null;
  weight?: number | null;
}

export function calculateFulfillmentBreakdown(
  totalAmount: number,
  effectivePaid: number,
  items: FulfillmentBreakdownItemInput[],
): FulfillmentBreakdown {
  let readyLine = 0;
  let remainingLine = 0;
  let collectedLine = 0;
  let cancelledValue = 0;

  for (const item of items || []) {
    if (item.itemStatus === ItemStatus.CANCELLED) {
      const fullCancelledVal =
        item.originalLineTotal != null ? item.originalLineTotal : item.lineTotal;
      cancelledValue += Math.max(0, fullCancelledVal);
      continue;
    }

    if (item.itemStatus === ItemStatus.READY) readyLine += item.lineTotal;
    else if (item.itemStatus === ItemStatus.DELIVERED) collectedLine += item.lineTotal;
    else remainingLine += item.lineTotal;

    // Include partial piece cancellation delta cleanly without diluting active line ratios
    if (item.originalLineTotal != null && item.originalLineTotal > item.lineTotal) {
      cancelledValue += roundCurrency(item.originalLineTotal - item.lineTotal);
    } else if (
      item.weight == null &&
      (item.cancelledQuantity ?? 0) > 0 &&
      item.unitPrice != null &&
      item.unitPrice >= 0
    ) {
      cancelledValue += roundCurrency(item.cancelledQuantity! * item.unitPrice);
    }
  }

  const cancelledAmount = roundCurrency(cancelledValue);
  const activeLine = readyLine + remainingLine + collectedLine;

  if (activeLine === 0 || totalAmount <= 0) {
    return {
      readyAmount: 0,
      remainingAmount: 0,
      collectedAmount: 0,
      cancelledAmount,
      payableAmount: 0,
    };
  }

  const readyAmount = Math.round((readyLine / activeLine) * totalAmount * 100) / 100;
  const collectedAmount = Math.round((collectedLine / activeLine) * totalAmount * 100) / 100;
  const remainingAmount = Math.round((remainingLine / activeLine) * totalAmount * 100) / 100;

  // Payable right now = ready value + already collected value - net effective paid
  let payableAmount = readyAmount + collectedAmount - effectivePaid;
  if (payableAmount < 0) {
    payableAmount = 0;
  }

  payableAmount = Math.round(payableAmount * 100) / 100;

  return { readyAmount, remainingAmount, collectedAmount, cancelledAmount, payableAmount };
}
