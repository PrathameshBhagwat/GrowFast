import React, { useEffect, useMemo, useState } from 'react';
import {
  Modal,
  View,
  Text,
  Image,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  SafeAreaView,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  OrderDetailDTO,
  OrderItemDTO,
  OrderPhotoDTO,
  CancelOrderResultDTO,
  OrderStatus,
  DeliveryStatus,
  buildActivePricingInputs,
  calculatePendingRefundAmount,
  roundCurrency,
} from '@growfast/shared-types';
import { apiClient } from '../api/client';
import { useTheme } from '../contexts/ThemeContext';
import { useNotification } from '../contexts/NotificationContext';
import { NotificationOutlet } from './NotificationHost';
import { previewMobileCancellationTotals } from '../utils/cancellation-preview';
import { getStrictGarmentPhotos, resolveApiPhotoUrl } from '../utils/garment-photos';
import {
  buildCancellationSelectionPlan,
  buildItemMetricsList,
  buildOrderItemServiceLabel,
  clampCancellationQuantity,
  getPhysicalGarmentStatusLabel,
  isGarmentEligibleForCancellation,
} from '../utils/cancellation-selection';

export { previewMobileCancellationTotals };

const IonIcon = Ionicons as unknown as React.ComponentType<{
  name: string;
  size?: number;
  color?: string;
  style?: any;
}>;

export interface OrderCancellationModalProps {
  visible: boolean;
  order: OrderDetailDTO | null;
  orderPhotos?: OrderPhotoDTO[];
  onClose: () => void;
  onSuccess: (result: CancelOrderResultDTO) => void | Promise<void>;
}

type CancellationMode = 'FULL' | 'PARTIAL';
type ModalStep = 'CONFIGURE' | 'CONFIRM';

export function OrderCancellationModal({
  visible,
  order,
  orderPhotos = [],
  onClose,
  onSuccess,
}: OrderCancellationModalProps) {
  const { colors, isDark } = useTheme();
  const { showSuccess } = useNotification();

  const resolveThumbUrl = (url: string): string => {
    return resolveApiPhotoUrl(url, apiClient.getBaseUrl());
  };

  const itemMetrics = useMemo(() => buildItemMetricsList(order?.items || []), [order?.items]);

  const totalDeliveredQuantity = useMemo(
    () => itemMetrics.reduce((sum, entry) => sum + entry.quantities.deliveredQuantity, 0),
    [itemMetrics],
  );

  const hasCancellableItems = useMemo(
    () => itemMetrics.some((entry) => entry.quantities.remainingCancellableQuantity > 0),
    [itemMetrics],
  );

  const isInTransitBlocked = order?.activeDeliveryStatus === DeliveryStatus.IN_TRANSIT;
  const isTerminalOrder =
    order?.status === OrderStatus.CANCELLED || order?.status === OrderStatus.DELIVERED;

  const canFullCancel =
    Boolean(order) &&
    !isTerminalOrder &&
    !isInTransitBlocked &&
    totalDeliveredQuantity === 0 &&
    hasCancellableItems;

  const [mode, setMode] = useState<CancellationMode>(canFullCancel ? 'FULL' : 'PARTIAL');
  const [step, setStep] = useState<ModalStep>('CONFIGURE');
  const [selectedGarmentIdsByItem, setSelectedGarmentIdsByItem] = useState<
    Record<string, string[]>
  >({});
  const [selectedQuantities, setSelectedQuantities] = useState<Record<string, number>>({});
  const [selectedWeightItemIds, setSelectedWeightItemIds] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (visible && order) {
      setMode(canFullCancel ? 'FULL' : 'PARTIAL');
      setStep('CONFIGURE');
      setSelectedGarmentIdsByItem({});
      setSelectedQuantities({});
      setSelectedWeightItemIds(new Set());
      setReason('');
      setErrorMessage(null);
      setIsSubmitting(false);
    }
  }, [visible, order?.id, canFullCancel]);

  const { selections, confirmationItems } = useMemo(
    () =>
      buildCancellationSelectionPlan({
        mode,
        itemMetrics,
        selectedGarmentIdsByItem,
        selectedQuantities,
        selectedWeightItemIds,
      }),
    [mode, itemMetrics, selectedGarmentIdsByItem, selectedQuantities, selectedWeightItemIds],
  );

  const effectivePostCancelSimulation = useMemo(() => {
    if (!order) {
      return {
        totals: { subtotal: 0, discountAmount: 0, expressSurcharge: 0, totalAmount: 0 },
        willBecomeFullOrderCancel: false,
        activeItemsRemaining: 0,
      };
    }

    if (mode === 'FULL') {
      const totals = previewMobileCancellationTotals(order, []);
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

      const selectedIdSet = sel.garmentIds ? new Set(sel.garmentIds) : null;
      const cancelledCount = sel.garmentIds ? sel.garmentIds.length : sel.quantity || 0;
      const nextQty = Math.max(0, quantities.activeQuantity - cancelledCount);
      if (nextQty > 0) {
        let simulatedPhysicalGarments = item.physicalGarments;
        if (Array.isArray(item.physicalGarments) && item.physicalGarments.length > 0) {
          if (selectedIdSet) {
            simulatedPhysicalGarments = item.physicalGarments.map((pg) =>
              selectedIdSet.has(pg.id) ? { ...pg, isCancelled: true } : pg,
            );
          } else {
            let remainingToMark = cancelledCount;
            simulatedPhysicalGarments = item.physicalGarments.map((pg) => {
              if (!pg.isCancelled && !pg.isDelivered && remainingToMark > 0) {
                remainingToMark -= 1;
                return { ...pg, isCancelled: true };
              }
              return pg;
            });
          }
        }
        simulatedItems.push({
          ...item,
          quantity: nextQty,
          cancelledQuantity: (item.cancelledQuantity || 0) + cancelledCount,
          physicalGarments: simulatedPhysicalGarments,
        });
      }
    }

    const pricingInputs = buildActivePricingInputs(simulatedItems);
    const totals = previewMobileCancellationTotals(order, pricingInputs);

    return {
      totals,
      willBecomeFullOrderCancel: simulatedItems.length === 0,
      activeItemsRemaining: simulatedItems.length,
    };
  }, [mode, order, itemMetrics, selections]);

  const effectivePaid = useMemo(() => {
    if (!order) return 0;
    if (order.effectivePaid != null) return order.effectivePaid;
    return roundCurrency(
      (order.amountPaid || 0) - (order.refundAmount || 0) - (order.storeCreditAmount || 0),
    );
  }, [order]);

  const previewRevisedTotal = effectivePostCancelSimulation.totals.totalAmount;
  const previewPendingRefund = calculatePendingRefundAmount(previewRevisedTotal, effectivePaid);
  const previewBalanceDue = roundCurrency(Math.max(0, previewRevisedTotal - effectivePaid));
  const expressWaived =
    Boolean(order?.isExpress) &&
    (order?.expressSurcharge || 0) > 0 &&
    effectivePostCancelSimulation.willBecomeFullOrderCancel;

  const trimmedReason = reason.trim();
  const hasValidSelection = mode === 'FULL' ? canFullCancel : selections.length > 0;
  const canContinue =
    Boolean(order) &&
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
      const nextVal = clampCancellationQuantity(current + delta, maxCancellable);
      const next = { ...prev };
      if (nextVal <= 0) {
        delete next[itemId];
      } else {
        next[itemId] = nextVal;
      }
      return next;
    });
  };

  const togglePhysicalGarment = (itemId: string, garmentId: string, maxCancellable: number) => {
    setSelectedGarmentIdsByItem((prev) => {
      const current = prev[itemId] || [];
      const exists = current.includes(garmentId);
      let nextList: string[];
      if (exists) {
        nextList = current.filter((id) => id !== garmentId);
      } else if (current.length >= maxCancellable) {
        return prev;
      } else {
        nextList = [...current, garmentId];
      }

      const next = { ...prev };
      if (nextList.length === 0) {
        delete next[itemId];
      } else {
        next[itemId] = nextList;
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
    if (!order || isSubmitting || !canContinue) return;
    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      let result: CancelOrderResultDTO;
      if (mode === 'FULL') {
        result = await apiClient.orders.cancelOrder(order.id, {
          reason: trimmedReason,
        });
      } else if (selections.length === 1) {
        const single = selections[0];
        result = await apiClient.orders.cancelOrderItemQuantity(order.id, single.orderItemId, {
          cancelEntireItem: single.cancelEntireItem,
          quantity: single.quantity,
          garmentIds: single.garmentIds,
          reason: trimmedReason,
        });
      } else {
        result = await apiClient.orders.cancelOrderItems(order.id, {
          items: selections,
          reason: trimmedReason,
        });
      }

      showSuccess(
        effectivePostCancelSimulation.willBecomeFullOrderCancel
          ? 'Order Cancelled'
          : 'Cancellation Applied',
        result.pendingRefundAmount > 0
          ? `Order updated. Pending refund: ₹${result.pendingRefundAmount.toFixed(2)}.`
          : `Revised bill total: ₹${result.revisedTotal.toFixed(2)}.`,
      );
      await onSuccess(result);
      onClose();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to complete cancellation. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!order) return null;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent={false}
      onRequestClose={() => {
        if (!isSubmitting) onClose();
      }}
    >
      <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.surface }]}>
        <KeyboardAvoidingView
          style={[styles.container, { backgroundColor: colors.background }]}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          {/* Header */}
          <View
            style={[
              styles.header,
              { backgroundColor: colors.surface, borderBottomColor: colors.border },
            ]}
          >
            <TouchableOpacity
              onPress={() => {
                if (!isSubmitting) onClose();
              }}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              style={styles.headerBtn}
              disabled={isSubmitting}
              accessible={true}
              accessibilityLabel="Close cancellation modal"
            >
              <IonIcon name="close" size={24} color={colors.textPrimary} />
            </TouchableOpacity>
            <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>
              {step === 'CONFIGURE' ? 'Cancel Order / Items' : 'Confirm Cancellation'}
            </Text>
            <View style={styles.headerBtn} />
          </View>

          <ScrollView
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
          >
            {/* IN_TRANSIT Block Alert */}
            {isInTransitBlocked ? (
              <View style={styles.errorBanner}>
                <IonIcon name="shield-outline" size={20} color="#B91C1C" style={{ marginTop: 2 }} />
                <Text style={styles.errorBannerText}>
                  Cancellation is blocked while an active delivery is IN_TRANSIT. Resolve the active
                  delivery before cancelling items.
                </Text>
              </View>
            ) : null}

            {/* API Error */}
            {errorMessage ? (
              <View style={styles.errorBanner}>
                <IonIcon name="alert-circle" size={20} color="#B91C1C" style={{ marginTop: 2 }} />
                <Text style={styles.errorBannerText}>{errorMessage}</Text>
              </View>
            ) : null}

            {step === 'CONFIGURE' ? (
              <View style={styles.sectionGap}>
                {/* Mode Toggle */}
                <View style={styles.modeGrid}>
                  <TouchableOpacity
                    onPress={() => {
                      if (canFullCancel) setMode('FULL');
                    }}
                    disabled={!canFullCancel}
                    style={[
                      styles.modeBtn,
                      {
                        borderColor: mode === 'FULL' ? '#DC2626' : colors.border,
                        backgroundColor:
                          mode === 'FULL'
                            ? isDark
                              ? 'rgba(220,38,38,0.16)'
                              : '#FEF2F2'
                            : colors.surface,
                        opacity: !canFullCancel ? 0.45 : 1,
                      },
                    ]}
                    accessible={true}
                    accessibilityLabel="Cancel Full Order"
                  >
                    <Text
                      style={[
                        styles.modeBtnTitle,
                        { color: mode === 'FULL' ? '#B91C1C' : colors.textPrimary },
                      ]}
                    >
                      Cancel Full Order
                    </Text>
                    <Text style={[styles.modeBtnSub, { color: colors.textSecondary }]}>
                      {totalDeliveredQuantity > 0
                        ? 'Unavailable: items already delivered'
                        : 'Cancels all active items'}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => setMode('PARTIAL')}
                    style={[
                      styles.modeBtn,
                      {
                        borderColor: mode === 'PARTIAL' ? '#1E69F5' : colors.border,
                        backgroundColor:
                          mode === 'PARTIAL'
                            ? isDark
                              ? 'rgba(30,105,245,0.16)'
                              : '#EFF6FF'
                            : colors.surface,
                      },
                    ]}
                    accessible={true}
                    accessibilityLabel="Cancel Specific Items"
                  >
                    <Text
                      style={[
                        styles.modeBtnTitle,
                        { color: mode === 'PARTIAL' ? '#1D4ED8' : colors.textPrimary },
                      ]}
                    >
                      Cancel Specific Items
                    </Text>
                    <Text style={[styles.modeBtnSub, { color: colors.textSecondary }]}>
                      Select lines or piece quantities
                    </Text>
                  </TouchableOpacity>
                </View>

                {/* Partial Selection List */}
                {mode === 'PARTIAL' ? (
                  <View style={styles.itemsGroup}>
                    <Text style={[styles.sectionLabel, { color: colors.textPrimary }]}>
                      Select items or quantities to cancel
                    </Text>

                    {itemMetrics.map(({ item, quantities }) => {
                      const canCancelLine =
                        !quantities.isCancelled && quantities.remainingCancellableQuantity > 0;
                      const physicalGarments = item.physicalGarments || [];
                      const hasPhysicalGarments =
                        !quantities.isWeightBased && physicalGarments.length > 0;
                      const selectedGarmentIds = selectedGarmentIdsByItem[item.id] || [];
                      const selectedQty = hasPhysicalGarments
                        ? selectedGarmentIds.length
                        : selectedQuantities[item.id] || 0;
                      const isWeightSelected = selectedWeightItemIds.has(item.id);
                      const isChecked = quantities.isWeightBased
                        ? isWeightSelected
                        : selectedQty > 0;
                      const originalQuantity =
                        quantities.originalQuantity ??
                        quantities.activeQuantity + quantities.cancelledQuantity;
                      const serviceLabel = buildOrderItemServiceLabel(item);

                      return (
                        <View
                          key={item.id}
                          style={[
                            styles.itemCard,
                            {
                              backgroundColor: colors.surface,
                              borderColor: isChecked ? '#F87171' : colors.border,
                              opacity: canCancelLine ? 1 : 0.65,
                            },
                          ]}
                        >
                          <View style={styles.itemHeaderRow}>
                            <View style={{ flex: 1 }}>
                              <View style={styles.itemTitleRow}>
                                <Text style={[styles.itemName, { color: colors.textPrimary }]}>
                                  {item.garmentName}
                                </Text>
                                <View
                                  style={[
                                    styles.serviceBadge,
                                    { backgroundColor: colors.surfaceSecondary },
                                  ]}
                                >
                                  <Text
                                    style={[
                                      styles.serviceBadgeText,
                                      { color: colors.textSecondary },
                                    ]}
                                  >
                                    {serviceLabel}
                                  </Text>
                                </View>
                                {quantities.isWeightBased ? (
                                  <View style={styles.weightBadge}>
                                    <Text style={styles.weightBadgeText}>Whole-line only</Text>
                                  </View>
                                ) : null}
                                {quantities.isCancelled ? (
                                  <View style={styles.cancelledBadge}>
                                    <Text style={styles.cancelledBadgeText}>Cancelled</Text>
                                  </View>
                                ) : null}
                              </View>
                              <Text style={[styles.itemSubText, { color: colors.textSecondary }]}>
                                {quantities.isWeightBased
                                  ? `${item.weight} kg • Line ₹${item.lineTotal.toFixed(0)} • Delivered: ${quantities.deliveredQuantity} • Cancellable: ${quantities.remainingCancellableQuantity}`
                                  : `Original: ${originalQuantity} • Active: ${quantities.activeQuantity} • Delivered: ${quantities.deliveredQuantity} • Remaining cancellable: ${quantities.remainingCancellableQuantity} (₹${item.unitPrice}/pc)`}
                              </Text>
                              {quantities.cancelledQuantity > 0 && !quantities.isCancelled ? (
                                <Text style={styles.partialCancelNote}>
                                  Already cancelled: {quantities.cancelledQuantity}
                                </Text>
                              ) : null}
                            </View>

                            {canCancelLine ? (
                              quantities.isWeightBased ? (
                                <TouchableOpacity
                                  onPress={() => toggleWeightItem(item.id)}
                                  style={[
                                    styles.toggleLineBtn,
                                    isWeightSelected
                                      ? styles.toggleLineBtnActive
                                      : {
                                          borderColor: colors.border,
                                          backgroundColor: colors.surfaceSecondary,
                                        },
                                  ]}
                                  accessible={true}
                                  accessibilityLabel={`Cancel ${item.garmentName}`}
                                >
                                  <Text
                                    style={[
                                      styles.toggleLineBtnText,
                                      {
                                        color: isWeightSelected ? '#FFFFFF' : colors.textPrimary,
                                      },
                                    ]}
                                  >
                                    {isWeightSelected ? 'Selected' : 'Select'}
                                  </Text>
                                </TouchableOpacity>
                              ) : hasPhysicalGarments ? (
                                <View
                                  style={[
                                    styles.selectedGarmentCountPill,
                                    {
                                      backgroundColor:
                                        selectedQty > 0 ? '#FEF2F2' : colors.surfaceSecondary,
                                      borderColor: selectedQty > 0 ? '#FCA5A5' : colors.border,
                                    },
                                  ]}
                                >
                                  <Text
                                    style={[
                                      styles.selectedGarmentCountText,
                                      { color: selectedQty > 0 ? '#B91C1C' : colors.textSecondary },
                                    ]}
                                  >
                                    {selectedQty}/{quantities.remainingCancellableQuantity} selected
                                  </Text>
                                </View>
                              ) : (
                                <View style={styles.stepperRow}>
                                  <TouchableOpacity
                                    onPress={() =>
                                      adjustPieceQuantity(
                                        item.id,
                                        -1,
                                        quantities.remainingCancellableQuantity,
                                      )
                                    }
                                    disabled={selectedQty <= 0}
                                    style={[
                                      styles.stepperBtn,
                                      {
                                        borderColor: colors.border,
                                        backgroundColor: colors.surfaceSecondary,
                                        opacity: selectedQty <= 0 ? 0.4 : 1,
                                      },
                                    ]}
                                    accessible={true}
                                    accessibilityLabel={`Decrease cancel quantity for ${item.garmentName}`}
                                  >
                                    <IonIcon name="remove" size={18} color={colors.textPrimary} />
                                  </TouchableOpacity>
                                  <TouchableOpacity
                                    onPress={() =>
                                      togglePieceItem(
                                        item.id,
                                        quantities.remainingCancellableQuantity,
                                      )
                                    }
                                    style={styles.stepperValueBox}
                                  >
                                    <Text
                                      style={[styles.stepperValue, { color: colors.textPrimary }]}
                                    >
                                      {selectedQty}
                                    </Text>
                                  </TouchableOpacity>
                                  <TouchableOpacity
                                    onPress={() =>
                                      adjustPieceQuantity(
                                        item.id,
                                        1,
                                        quantities.remainingCancellableQuantity,
                                      )
                                    }
                                    disabled={
                                      selectedQty >= quantities.remainingCancellableQuantity
                                    }
                                    style={[
                                      styles.stepperBtn,
                                      {
                                        borderColor: colors.border,
                                        backgroundColor: colors.surfaceSecondary,
                                        opacity:
                                          selectedQty >= quantities.remainingCancellableQuantity
                                            ? 0.4
                                            : 1,
                                      },
                                    ]}
                                    accessible={true}
                                    accessibilityLabel={`Increase cancel quantity for ${item.garmentName}`}
                                  >
                                    <IonIcon name="add" size={18} color={colors.textPrimary} />
                                  </TouchableOpacity>
                                </View>
                              )
                            ) : (
                              <Text style={[styles.lockedText, { color: colors.textMuted }]}>
                                {quantities.isCancelled
                                  ? 'Cancelled'
                                  : quantities.deliveredQuantity > 0
                                    ? 'Delivered'
                                    : 'Locked'}
                              </Text>
                            )}
                          </View>

                          {!quantities.isWeightBased && selectedQty > 0 ? (
                            <Text style={styles.selectionSentenceText}>
                              You are cancelling {selectedQty} of {quantities.activeQuantity}{' '}
                              {item.garmentName}.
                            </Text>
                          ) : null}

                          {hasPhysicalGarments ? (
                            <View style={styles.garmentRowsList}>
                              {physicalGarments.map((pg) => {
                                const isEligible = isGarmentEligibleForCancellation(pg, quantities);
                                const isPgSelected = selectedGarmentIds.includes(pg.id);
                                const pgStatusLabel = getPhysicalGarmentStatusLabel(
                                  pg,
                                  item.itemStatus,
                                );
                                const pgPhotos = getStrictGarmentPhotos(
                                  pg.id,
                                  order,
                                  orderPhotos,
                                  pg,
                                );
                                const thumbUrl = pgPhotos[0]?.url
                                  ? resolveThumbUrl(pgPhotos[0].url)
                                  : '';
                                const pieceLabel = `${item.garmentName} #${pg.unitNumber}`;

                                return (
                                  <TouchableOpacity
                                    key={pg.id}
                                    onPress={() =>
                                      togglePhysicalGarment(
                                        item.id,
                                        pg.id,
                                        quantities.remainingCancellableQuantity,
                                      )
                                    }
                                    disabled={!isEligible || !canCancelLine}
                                    activeOpacity={0.75}
                                    style={[
                                      styles.garmentOptionRow,
                                      {
                                        borderColor: isPgSelected ? '#DC2626' : colors.border,
                                        backgroundColor: isPgSelected
                                          ? isDark
                                            ? 'rgba(220,38,38,0.16)'
                                            : '#FEF2F2'
                                          : colors.surfaceSecondary,
                                        opacity: isEligible ? 1 : 0.55,
                                      },
                                    ]}
                                    accessible={true}
                                    accessibilityRole="checkbox"
                                    accessibilityState={{
                                      checked: isPgSelected,
                                      disabled: !isEligible || !canCancelLine,
                                    }}
                                    accessibilityLabel={`Select ${pieceLabel}${pg.tagId ? ` Tag ${pg.tagId}` : ''} (${pgStatusLabel})`}
                                  >
                                    {pg.isCancelled ? (
                                      <IonIcon name="close-circle" size={20} color="#DC2626" />
                                    ) : pg.isDelivered ? (
                                      <IonIcon name="lock-closed" size={18} color="#15803D" />
                                    ) : (
                                      <IonIcon
                                        name={isPgSelected ? 'checkbox' : 'square-outline'}
                                        size={20}
                                        color={isPgSelected ? '#DC2626' : '#64748B'}
                                      />
                                    )}

                                    {thumbUrl ? (
                                      <Image
                                        source={{ uri: thumbUrl }}
                                        style={styles.garmentOptionThumb}
                                        resizeMode="cover"
                                      />
                                    ) : null}

                                    <View style={{ flex: 1 }}>
                                      <Text
                                        style={[
                                          styles.garmentOptionName,
                                          { color: colors.textPrimary },
                                        ]}
                                      >
                                        {pieceLabel}
                                      </Text>
                                      <View style={styles.garmentOptionMetaRow}>
                                        {pg.tagId ? (
                                          <Text style={styles.garmentOptionTag}>
                                            Tag: {pg.tagId}
                                          </Text>
                                        ) : null}
                                        <Text
                                          style={[
                                            styles.garmentOptionStatus,
                                            {
                                              color: pg.isCancelled
                                                ? '#B91C1C'
                                                : pg.isDelivered
                                                  ? '#15803D'
                                                  : colors.textSecondary,
                                            },
                                          ]}
                                        >
                                          Status: {pgStatusLabel}
                                        </Text>
                                      </View>
                                    </View>
                                  </TouchableOpacity>
                                );
                              })}
                            </View>
                          ) : null}
                        </View>
                      );
                    })}
                  </View>
                ) : null}

                {/* Reason Input */}
                <View>
                  <Text style={[styles.sectionLabel, { color: colors.textPrimary }]}>
                    Cancellation Reason *
                  </Text>
                  <TextInput
                    value={reason}
                    onChangeText={setReason}
                    maxLength={500}
                    multiline
                    numberOfLines={3}
                    placeholder="e.g., Customer requested cancellation, duplicate entry, or item unavailable..."
                    placeholderTextColor={colors.textMuted}
                    style={[
                      styles.reasonInput,
                      {
                        backgroundColor: colors.surface,
                        borderColor: colors.border,
                        color: colors.textPrimary,
                      },
                    ]}
                  />
                  <Text style={[styles.charCounter, { color: colors.textMuted }]}>
                    {trimmedReason.length}/500
                  </Text>
                </View>

                {/* Live Billing Preview Card */}
                <View
                  style={[
                    styles.previewCard,
                    {
                      backgroundColor: isDark ? colors.surfaceSecondary : '#F8FAFC',
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <Text style={[styles.previewTitle, { color: colors.textPrimary }]}>
                    Billing Impact Preview
                  </Text>
                  <View style={styles.previewRow}>
                    <Text style={[styles.previewLabel, { color: colors.textSecondary }]}>
                      Current Order Total
                    </Text>
                    <Text style={[styles.previewVal, { color: colors.textPrimary }]}>
                      ₹{order.totalAmount.toFixed(2)}
                    </Text>
                  </View>
                  <View style={styles.previewRow}>
                    <Text style={[styles.previewLabel, { color: colors.textSecondary }]}>
                      Revised Order Total
                    </Text>
                    <Text style={[styles.previewVal, { color: '#DC2626' }]}>
                      ₹{previewRevisedTotal.toFixed(2)}
                    </Text>
                  </View>
                  <View style={styles.previewRow}>
                    <Text style={[styles.previewLabel, { color: colors.textSecondary }]}>
                      Effective Paid
                    </Text>
                    <Text style={[styles.previewVal, { color: '#16A34A' }]}>
                      ₹{effectivePaid.toFixed(2)}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.previewRow,
                      styles.previewDivider,
                      { borderTopColor: colors.border },
                    ]}
                  >
                    <Text style={[styles.previewBoldLabel, { color: colors.textPrimary }]}>
                      Revised Balance Due
                    </Text>
                    <Text style={[styles.previewBoldVal, { color: '#1E69F5' }]}>
                      ₹{previewBalanceDue.toFixed(2)}
                    </Text>
                  </View>

                  {expressWaived ? (
                    <View style={styles.infoNote}>
                      <IonIcon name="information-circle-outline" size={16} color="#1D4ED8" />
                      <Text style={styles.infoNoteText}>
                        Express charge waived because the entire order is cancelled.
                      </Text>
                    </View>
                  ) : order.isExpress &&
                    (order.expressSurcharge || 0) > 0 &&
                    !effectivePostCancelSimulation.willBecomeFullOrderCancel ? (
                    <View style={styles.infoNote}>
                      <IonIcon name="information-circle-outline" size={16} color="#1D4ED8" />
                      <Text style={styles.infoNoteText}>
                        Order-level express surcharge is retained while active items remain.
                      </Text>
                    </View>
                  ) : null}

                  {previewPendingRefund > 0 ? (
                    <View style={styles.warningNote}>
                      <IonIcon name="warning-outline" size={16} color="#B45309" />
                      <Text style={styles.warningNoteText}>
                        Refund Due — Pending: ₹{previewPendingRefund.toFixed(2)}. Refunds are not
                        auto-disbursed; an Owner must process refund or store credit separately.
                      </Text>
                    </View>
                  ) : null}
                </View>
              </View>
            ) : (
              /* Step 2: Confirm */
              <View style={styles.sectionGap}>
                <View style={styles.confirmAlertBox}>
                  <View style={styles.confirmTitleRow}>
                    <IonIcon name="alert-circle" size={20} color="#B91C1C" />
                    <Text style={styles.confirmTitleText}>
                      Confirm{' '}
                      {effectivePostCancelSimulation.willBecomeFullOrderCancel
                        ? 'Full Order'
                        : 'Partial Order'}{' '}
                      Cancellation
                    </Text>
                  </View>
                  <Text style={styles.confirmDetailText}>
                    Order: {order.orderNumber} ({order.customerName})
                  </Text>
                  <Text style={styles.confirmDetailText}>Reason: {trimmedReason}</Text>
                </View>

                <View
                  style={[
                    styles.previewCard,
                    { backgroundColor: colors.surface, borderColor: colors.border },
                  ]}
                >
                  <Text style={[styles.previewTitle, { color: colors.textPrimary }]}>
                    Selected Garments & Quantities
                  </Text>
                  {confirmationItems.map((conf) => (
                    <View
                      key={conf.orderItemId}
                      style={[styles.confirmItemBlock, { borderBottomColor: colors.border }]}
                    >
                      <View style={styles.previewRow}>
                        <Text style={[styles.confirmItemName, { color: colors.textPrimary }]}>
                          {conf.garmentName} ({conf.serviceLabel})
                        </Text>
                        <Text style={styles.confirmQtyBadge}>
                          Quantity: {conf.quantityCancelled}
                        </Text>
                      </View>
                      <Text style={[styles.confirmItemSummary, { color: colors.textSecondary }]}>
                        {conf.summarySentence}
                      </Text>
                      {!conf.isWeightBased ? (
                        <Text
                          style={[
                            styles.confirmItemSummary,
                            { color: colors.textMuted, fontSize: 12 },
                          ]}
                        >
                          Original: {conf.originalQuantity} • Delivered: {conf.deliveredQuantity} •
                          Remaining cancellable: {conf.remainingCancellableQuantity} • Selected:{' '}
                          {conf.quantityCancelled}
                        </Text>
                      ) : null}
                      {conf.selectedGarments.length > 0 ? (
                        <View style={styles.confirmGarmentTagsList}>
                          {conf.selectedGarments.map((sg) => (
                            <View key={sg.id} style={styles.confirmGarmentChip}>
                              <Text style={styles.confirmGarmentChipText}>
                                {sg.label}
                                {sg.tagId ? ` • Tag: ${sg.tagId}` : ''}
                              </Text>
                            </View>
                          ))}
                        </View>
                      ) : null}
                    </View>
                  ))}
                </View>

                <View
                  style={[
                    styles.previewCard,
                    { backgroundColor: colors.surface, borderColor: colors.border },
                  ]}
                >
                  <View style={styles.previewRow}>
                    <Text style={[styles.previewLabel, { color: colors.textSecondary }]}>
                      Original Bill
                    </Text>
                    <Text style={[styles.previewVal, { color: colors.textPrimary }]}>
                      ₹{order.totalAmount.toFixed(2)}
                    </Text>
                  </View>
                  <View style={styles.previewRow}>
                    <Text style={[styles.previewLabel, { color: colors.textSecondary }]}>
                      Revised Bill
                    </Text>
                    <Text style={[styles.previewVal, { color: '#DC2626' }]}>
                      ₹{previewRevisedTotal.toFixed(2)}
                    </Text>
                  </View>
                  <View style={styles.previewRow}>
                    <Text style={[styles.previewLabel, { color: colors.textSecondary }]}>
                      Revised Balance Due
                    </Text>
                    <Text style={[styles.previewVal, { color: '#1E69F5' }]}>
                      ₹{previewBalanceDue.toFixed(2)}
                    </Text>
                  </View>
                  {previewPendingRefund > 0 ? (
                    <View style={styles.previewRow}>
                      <Text style={[styles.previewBoldLabel, { color: '#B45309' }]}>
                        Refund Due — Pending
                      </Text>
                      <Text style={[styles.previewBoldVal, { color: '#B45309' }]}>
                        ₹{previewPendingRefund.toFixed(2)}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </View>
            )}
          </ScrollView>

          {/* Footer Actions */}
          <View
            style={[
              styles.footerBar,
              { backgroundColor: colors.surface, borderTopColor: colors.border },
            ]}
          >
            {step === 'CONFIGURE' ? (
              <>
                <TouchableOpacity
                  onPress={onClose}
                  style={[styles.secondaryBtn, { borderColor: colors.border }]}
                  disabled={isSubmitting}
                >
                  <Text style={[styles.secondaryBtnText, { color: colors.textPrimary }]}>
                    Close
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => {
                    setErrorMessage(null);
                    setStep('CONFIRM');
                  }}
                  disabled={!canContinue}
                  style={[styles.dangerBtn, { opacity: canContinue ? 1 : 0.45 }]}
                  accessible={true}
                  accessibilityLabel="Review Cancellation"
                >
                  <Text style={styles.dangerBtnText}>Review Cancellation</Text>
                </TouchableOpacity>
              </>
            ) : (
              <>
                <TouchableOpacity
                  onPress={() => setStep('CONFIGURE')}
                  style={[styles.secondaryBtn, { borderColor: colors.border }]}
                  disabled={isSubmitting}
                >
                  <Text style={[styles.secondaryBtnText, { color: colors.textPrimary }]}>Back</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={handleConfirmSubmit}
                  disabled={isSubmitting}
                  style={[styles.dangerBtn, { opacity: isSubmitting ? 0.6 : 1 }]}
                  accessible={true}
                  accessibilityLabel="Confirm Cancel Order"
                >
                  {isSubmitting ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.dangerBtnText}>Confirm Cancellation</Text>
                  )}
                </TouchableOpacity>
              </>
            )}
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
      <NotificationOutlet enabled={visible} />
    </Modal>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  headerBtn: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: { fontSize: 17, fontWeight: '800' },
  scrollContent: { padding: 16, paddingBottom: 32 },
  sectionGap: { gap: 16 },
  errorBanner: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  errorBannerText: { flex: 1, fontSize: 13, color: '#B91C1C', fontWeight: '600' },
  modeGrid: { flexDirection: 'row', gap: 10 },
  modeBtn: {
    flex: 1,
    borderWidth: 1.5,
    borderRadius: 12,
    padding: 12,
    minHeight: 72,
    justifyContent: 'center',
  },
  modeBtnTitle: { fontSize: 14, fontWeight: '800', marginBottom: 4 },
  modeBtnSub: { fontSize: 11, fontWeight: '500' },
  itemsGroup: { gap: 10 },
  sectionLabel: { fontSize: 13, fontWeight: '700', marginBottom: 6 },
  itemCard: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  itemHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  itemTitleRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  itemName: { fontSize: 14, fontWeight: '700' },
  weightBadge: {
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  weightBadgeText: { fontSize: 10, fontWeight: '700', color: '#92400E' },
  cancelledBadge: {
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  cancelledBadgeText: { fontSize: 10, fontWeight: '700', color: '#B91C1C' },
  itemSubText: { fontSize: 12, marginTop: 3 },
  partialCancelNote: { fontSize: 11, color: '#DC2626', fontWeight: '600', marginTop: 2 },
  serviceBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  serviceBadgeText: { fontSize: 10, fontWeight: '700' },
  selectedGarmentCountPill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
  },
  selectedGarmentCountText: { fontSize: 11, fontWeight: '700' },
  selectionSentenceText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#B91C1C',
    marginTop: 8,
  },
  garmentRowsList: {
    marginTop: 10,
    gap: 8,
  },
  garmentOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 10,
    paddingVertical: 10,
    minHeight: 48,
    borderRadius: 10,
    borderWidth: 1,
  },
  garmentOptionThumb: {
    width: 36,
    height: 36,
    borderRadius: 6,
    backgroundColor: '#E2E8F0',
  },
  garmentOptionName: {
    fontSize: 13,
    fontWeight: '700',
  },
  garmentOptionMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 2,
  },
  garmentOptionTag: {
    fontSize: 11,
    fontWeight: '700',
    color: '#1D4ED8',
  },
  garmentOptionStatus: {
    fontSize: 11,
    fontWeight: '600',
  },
  confirmItemBlock: {
    borderBottomWidth: 1,
    paddingBottom: 8,
    marginBottom: 4,
    gap: 4,
  },
  confirmItemName: {
    fontSize: 13,
    fontWeight: '700',
    flex: 1,
  },
  confirmQtyBadge: {
    fontSize: 12,
    fontWeight: '800',
    color: '#DC2626',
  },
  confirmItemSummary: {
    fontSize: 12,
    fontWeight: '500',
  },
  confirmGarmentTagsList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 2,
  },
  confirmGarmentChip: {
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  confirmGarmentChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#991B1B',
  },
  toggleLineBtn: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toggleLineBtnActive: {
    backgroundColor: '#DC2626',
    borderColor: '#DC2626',
  },
  toggleLineBtnText: { fontSize: 12, fontWeight: '700' },
  stepperRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stepperBtn: {
    width: 44,
    height: 44,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperValueBox: { minWidth: 28, alignItems: 'center', justifyContent: 'center' },
  stepperValue: { fontSize: 15, fontWeight: '800' },
  lockedText: { fontSize: 12, fontWeight: '600' },
  reasonInput: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    minHeight: 86,
    textAlignVertical: 'top',
    fontSize: 14,
  },
  charCounter: { fontSize: 11, textAlign: 'right', marginTop: 4 },
  previewCard: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    gap: 8,
  },
  previewTitle: { fontSize: 14, fontWeight: '800', marginBottom: 2 },
  previewRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  previewLabel: { fontSize: 13 },
  previewVal: { fontSize: 14, fontWeight: '700' },
  previewDivider: { borderTopWidth: 1, paddingTop: 8, marginTop: 4 },
  previewBoldLabel: { fontSize: 14, fontWeight: '800' },
  previewBoldVal: { fontSize: 15, fontWeight: '800' },
  infoNote: {
    flexDirection: 'row',
    gap: 6,
    backgroundColor: '#EFF6FF',
    borderRadius: 8,
    padding: 8,
    marginTop: 4,
  },
  infoNoteText: { flex: 1, fontSize: 12, color: '#1E40AF' },
  warningNote: {
    flexDirection: 'row',
    gap: 6,
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    marginTop: 4,
  },
  warningNoteText: { flex: 1, fontSize: 12, color: '#92400E', fontWeight: '600' },
  confirmAlertBox: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    gap: 6,
  },
  confirmTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  confirmTitleText: { fontSize: 15, fontWeight: '800', color: '#991B1B' },
  confirmDetailText: { fontSize: 13, color: '#7F1D1D' },
  footerBar: {
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: Platform.OS === 'ios' ? 24 : 12,
    borderTopWidth: 1,
  },
  secondaryBtn: {
    flex: 1,
    height: 48,
    borderRadius: 12,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: { fontSize: 14, fontWeight: '700' },
  dangerBtn: {
    flex: 1.5,
    height: 48,
    borderRadius: 12,
    backgroundColor: '#DC2626',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dangerBtnText: { fontSize: 14, fontWeight: '700', color: '#FFFFFF' },
});
