import {
  CancelOrderItemSelection,
  ItemStatus,
  OrderItemDTO,
  PhysicalGarmentDTO,
  ResolvedOrderItemQuantities,
  resolveOrderItemQuantities,
} from '@growfast/shared-types';

export interface OrderItemCancellationMetrics {
  item: OrderItemDTO;
  quantities: ResolvedOrderItemQuantities;
}

export interface SelectedGarmentSummary {
  id: string;
  unitNumber: number;
  tagId: string | null;
  label: string;
}

export interface CancellationConfirmationItemSummary {
  orderItemId: string;
  garmentName: string;
  serviceLabel: string;
  isWeightBased: boolean;
  weight?: number | null;
  quantityCancelled: number;
  activeQuantity: number;
  originalQuantity: number;
  deliveredQuantity: number;
  remainingCancellableQuantity: number;
  summarySentence: string;
  selectedGarments: SelectedGarmentSummary[];
}

/**
 * Formats an `ItemStatus` or physical garment state into human-readable checklist text.
 */
export function getPhysicalGarmentStatusLabel(
  pg: Pick<PhysicalGarmentDTO, 'isCancelled' | 'isDelivered' | 'isReady'>,
  itemStatus?: ItemStatus | string,
): string {
  if (pg.isCancelled || itemStatus === ItemStatus.CANCELLED) return 'Cancelled';
  if (pg.isDelivered || itemStatus === ItemStatus.DELIVERED) return 'Delivered';
  if (pg.isReady || itemStatus === ItemStatus.READY) return 'Ready';
  switch (itemStatus) {
    case ItemStatus.PROCESSING:
      return 'In Processing';
    case ItemStatus.QUALITY_CHECK:
      return 'Quality Check';
    case ItemStatus.RECEIVED:
    default:
      return 'Received';
  }
}

/**
 * Checks whether an individual physical garment can be selected for cancellation.
 * Delivered and already-cancelled garments (or lines with 0 remaining cancellable qty) are blocked.
 */
export function isGarmentEligibleForCancellation(
  pg: Pick<PhysicalGarmentDTO, 'isCancelled' | 'isDelivered'>,
  itemQuantities: Pick<ResolvedOrderItemQuantities, 'isCancelled' | 'remainingCancellableQuantity'>,
): boolean {
  if (pg.isCancelled || pg.isDelivered) return false;
  if (itemQuantities.isCancelled || itemQuantities.remainingCancellableQuantity <= 0) return false;
  return true;
}

/**
 * Clamps partial cancellation quantity into [0, remainingCancellableQuantity].
 */
export function clampCancellationQuantity(
  rawQty: number,
  remainingCancellableQuantity: number,
): number {
  if (!Number.isFinite(rawQty) || remainingCancellableQuantity <= 0) return 0;
  return Math.max(0, Math.min(Math.floor(rawQty), remainingCancellableQuantity));
}

export function buildOrderItemServiceLabel(item: OrderItemDTO): string {
  return String((item as any).serviceName || item.serviceType || 'DRY_CLEAN').replace(/_/g, ' ');
}

export function buildItemMetricsList(items: OrderItemDTO[] = []): OrderItemCancellationMetrics[] {
  return items.map((item) => ({
    item,
    quantities: resolveOrderItemQuantities(item),
  }));
}

/**
 * Builds canonical `CancelOrderItemSelection[]` payloads using stable physical garment IDs
 * (when tracked pieces exist), plus exact confirmation summaries for Step 2.
 */
export function buildCancellationSelectionPlan(params: {
  mode: 'FULL' | 'PARTIAL';
  itemMetrics: OrderItemCancellationMetrics[];
  selectedGarmentIdsByItem: Record<string, string[]>;
  selectedQuantities: Record<string, number>;
  selectedWeightItemIds: Set<string>;
}): {
  selections: CancelOrderItemSelection[];
  confirmationItems: CancellationConfirmationItemSummary[];
} {
  const { mode, itemMetrics, selectedGarmentIdsByItem, selectedQuantities, selectedWeightItemIds } =
    params;

  if (mode === 'FULL') {
    const confirmationItems: CancellationConfirmationItemSummary[] = [];
    for (const { item, quantities } of itemMetrics) {
      if (quantities.isCancelled || quantities.remainingCancellableQuantity <= 0) continue;
      const originalQuantity =
        quantities.originalQuantity ?? quantities.activeQuantity + quantities.cancelledQuantity;
      const activePgs = (item.physicalGarments || []).filter((pg) =>
        isGarmentEligibleForCancellation(pg, quantities),
      );
      confirmationItems.push({
        orderItemId: item.id,
        garmentName: item.garmentName,
        serviceLabel: buildOrderItemServiceLabel(item),
        isWeightBased: quantities.isWeightBased,
        weight: item.weight ?? null,
        quantityCancelled: quantities.remainingCancellableQuantity,
        activeQuantity: quantities.activeQuantity,
        originalQuantity,
        deliveredQuantity: quantities.deliveredQuantity,
        remainingCancellableQuantity: quantities.remainingCancellableQuantity,
        summarySentence: quantities.isWeightBased
          ? `Cancelling whole line (${item.weight ?? 0} kg) of ${item.garmentName}.`
          : `You are cancelling ${quantities.remainingCancellableQuantity} of ${quantities.activeQuantity} ${item.garmentName}.`,
        selectedGarments: activePgs.map((pg) => ({
          id: pg.id,
          unitNumber: pg.unitNumber,
          tagId: pg.tagId ?? null,
          label: `${item.garmentName} #${pg.unitNumber}`,
        })),
      });
    }
    return { selections: [], confirmationItems };
  }

  const selections: CancelOrderItemSelection[] = [];
  const confirmationItems: CancellationConfirmationItemSummary[] = [];

  for (const { item, quantities } of itemMetrics) {
    if (quantities.isCancelled || quantities.remainingCancellableQuantity <= 0) continue;
    const originalQuantity =
      quantities.originalQuantity ?? quantities.activeQuantity + quantities.cancelledQuantity;

    if (quantities.isWeightBased) {
      if (selectedWeightItemIds.has(item.id)) {
        selections.push({
          orderItemId: item.id,
          cancelEntireItem: true,
        });
        confirmationItems.push({
          orderItemId: item.id,
          garmentName: item.garmentName,
          serviceLabel: buildOrderItemServiceLabel(item),
          isWeightBased: true,
          weight: item.weight ?? null,
          quantityCancelled: quantities.activeQuantity,
          activeQuantity: quantities.activeQuantity,
          originalQuantity,
          deliveredQuantity: quantities.deliveredQuantity,
          remainingCancellableQuantity: quantities.remainingCancellableQuantity,
          summarySentence: `Cancelling whole weight-based line (${item.weight ?? 0} kg) of ${item.garmentName}.`,
          selectedGarments: [],
        });
      }
      continue;
    }

    const physicalGarments = item.physicalGarments || [];
    if (physicalGarments.length > 0) {
      const requestedIds = selectedGarmentIdsByItem[item.id] || [];
      const eligibleById = new Map<string, PhysicalGarmentDTO>();
      for (const pg of physicalGarments) {
        if (isGarmentEligibleForCancellation(pg, quantities)) {
          eligibleById.set(pg.id, pg);
        }
      }

      const validSelectedGarments: PhysicalGarmentDTO[] = [];
      const seenIds = new Set<string>();
      for (const gid of requestedIds) {
        if (seenIds.has(gid)) continue;
        const pg = eligibleById.get(gid);
        if (pg && validSelectedGarments.length < quantities.remainingCancellableQuantity) {
          seenIds.add(gid);
          validSelectedGarments.push(pg);
        }
      }

      if (validSelectedGarments.length > 0) {
        const orderedGarments = validSelectedGarments.sort(
          (a, b) => (a.unitNumber || 0) - (b.unitNumber || 0),
        );
        const garmentIds = orderedGarments.map((pg) => pg.id);
        selections.push({
          orderItemId: item.id,
          garmentIds,
        });
        confirmationItems.push({
          orderItemId: item.id,
          garmentName: item.garmentName,
          serviceLabel: buildOrderItemServiceLabel(item),
          isWeightBased: false,
          quantityCancelled: garmentIds.length,
          activeQuantity: quantities.activeQuantity,
          originalQuantity,
          deliveredQuantity: quantities.deliveredQuantity,
          remainingCancellableQuantity: quantities.remainingCancellableQuantity,
          summarySentence: `You are cancelling ${garmentIds.length} of ${quantities.activeQuantity} ${item.garmentName}.`,
          selectedGarments: orderedGarments.map((pg) => ({
            id: pg.id,
            unitNumber: pg.unitNumber,
            tagId: pg.tagId ?? null,
            label: `${item.garmentName} #${pg.unitNumber}`,
          })),
        });
      }
      continue;
    }

    // Legacy untracked piece item (no physicalGarments): stepper quantity clamped safely
    const clampedQty = clampCancellationQuantity(
      selectedQuantities[item.id] || 0,
      quantities.remainingCancellableQuantity,
    );
    if (clampedQty > 0) {
      const isWholeLine =
        clampedQty >= quantities.activeQuantity && quantities.deliveredQuantity === 0;
      selections.push(
        isWholeLine
          ? { orderItemId: item.id, cancelEntireItem: true }
          : { orderItemId: item.id, quantity: clampedQty },
      );
      confirmationItems.push({
        orderItemId: item.id,
        garmentName: item.garmentName,
        serviceLabel: buildOrderItemServiceLabel(item),
        isWeightBased: false,
        quantityCancelled: clampedQty,
        activeQuantity: quantities.activeQuantity,
        originalQuantity,
        deliveredQuantity: quantities.deliveredQuantity,
        remainingCancellableQuantity: quantities.remainingCancellableQuantity,
        summarySentence: `You are cancelling ${clampedQty} of ${quantities.activeQuantity} ${item.garmentName}.`,
        selectedGarments: [],
      });
    }
  }

  return { selections, confirmationItems };
}
