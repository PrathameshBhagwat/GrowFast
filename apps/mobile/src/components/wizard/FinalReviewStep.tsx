import React, { useMemo, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  TextInput,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  Modal,
  Platform,
} from 'react-native';
import {
  CreateOrderItemRequest,
  CustomerDTO,
  OrderWorkflowType,
  PickupType,
  ExpressDeliveryOption,
  DueDateMode,
  ServiceTypeDTO,
  GarmentCatalogDTO,
  calculateOrderTotals,
  isPhotoRequiredForOrder,
  getDayOfWeekInTimezone,
  calculateOrderDueDate,
  getCalendarDateKeyInTimezone,
  isThursdayInTimezone,
  isPastCalendarDateInTimezone,
  parseManualDueDateInput,
  resolveExpressOptionConfig,
  hasAnyExpressTierConfigured,
  StoreConfigDTO,
} from '@growfast/shared-types';
import { PendingPhoto } from '../../db/photos';
import { findMissingDraftPiecePhotos } from '../../utils/garment-photos';
import { WizardIcon } from './WizardIcon';
import { useNotification } from '../../contexts/NotificationContext';
import { formatCustomerCode } from '../../utils/identifiers';

export interface FinalReviewStepProps {
  clientDraftId: string;
  customer: CustomerDTO | null;
  manualCustomerName: string;
  manualCustomerPhone: string;
  workflow: OrderWorkflowType;
  pickupType: PickupType;
  onPickupTypeChange: (type: PickupType) => void;
  expressOption: ExpressDeliveryOption;
  onExpressOptionChange: (option: ExpressDeliveryOption) => void;
  dueDateMode?: DueDateMode;
  onDueDateModeChange?: (mode: DueDateMode) => void;
  manualDueDate?: string;
  onManualDueDateChange?: (dateKey: string) => void;
  branchName?: string;
  items: CreateOrderItemRequest[];
  garments: GarmentCatalogDTO[];
  services: ServiceTypeDTO[];
  notes: string;
  onNotesChange: (notes: string) => void;
  photos: PendingPhoto[];
  isConnected: boolean;
  storeConfig?: Partial<StoreConfigDTO> | null;
  onSaveDraft: () => Promise<void>;
  onSubmitOrder: () => Promise<{
    success: boolean;
    orderId?: string;
    orderNumber?: string;
    isConflict?: boolean;
    error?: string;
    statusCode?: number;
    photoSync?: { uploaded: number; failed: number };
  }>;
  onOrderSuccess: (order: { orderId: string; orderNumber: string }) => void;
  onPhotosUpdated?: () => void;
  onNavigateToCart?: () => void;
  onNavigateToCustomer?: () => void;
}

export function FinalReviewStep({
  clientDraftId,
  customer,
  manualCustomerName,
  manualCustomerPhone,
  workflow,
  pickupType,
  onPickupTypeChange,
  expressOption,
  onExpressOptionChange,
  dueDateMode = DueDateMode.AUTO,
  onDueDateModeChange,
  manualDueDate = '',
  onManualDueDateChange,
  branchName,
  items,
  garments,
  services,
  notes,
  onNotesChange,
  photos,
  isConnected,
  storeConfig,
  onSaveDraft,
  onSubmitOrder,
  onOrderSuccess,
  onPhotosUpdated,
  onNavigateToCart,
  onNavigateToCustomer,
}: FinalReviewStepProps) {
  const { showSuccess, showWarning, showInfo, showFromError, showConfirm } = useNotification();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Day of week in Asia/Kolkata timezone
  const currentDayOfWeek = useMemo(() => {
    return getDayOfWeekInTimezone(new Date(), 'Asia/Kolkata');
  }, []);
  const isThursday = currentDayOfWeek === 4;
  const isWednesday = currentDayOfWeek === 3;
  const nextDayResolution = useMemo(
    () => resolveExpressOptionConfig(ExpressDeliveryOption.NEXT_DAY_EVENING, storeConfig),
    [storeConfig],
  );
  const sameDayResolution = useMemo(
    () => resolveExpressOptionConfig(ExpressDeliveryOption.SAME_DAY, storeConfig),
    [storeConfig],
  );
  const isExpressConfigured = useMemo(
    () => hasAnyExpressTierConfigured(storeConfig),
    [storeConfig],
  );
  const nextDayDisabled = !nextDayResolution.isConfigured || isWednesday;
  const sameDayDisabled = !sameDayResolution.isConfigured || isThursday;
  const customerCodeBadge = formatCustomerCode(customer);

  // Pricing calculations
  const isExpress = expressOption !== ExpressDeliveryOption.REGULAR;
  const activeExpressResolution =
    expressOption === ExpressDeliveryOption.SAME_DAY
      ? sameDayResolution
      : expressOption === ExpressDeliveryOption.NEXT_DAY_EVENING
        ? nextDayResolution
        : null;
  const pricingItems = useMemo(() => {
    return items.map((it) => ({
      quantity: it.quantity || 1,
      unitPrice: it.unitPrice || 0,
      weight: it.weight ?? null,
    }));
  }, [items]);

  const discountPercent = customer?.discountPercent || 0;

  const pricingTotals = useMemo(() => {
    if (pricingItems.length === 0) {
      return { subtotal: 0, discountAmount: 0, expressSurcharge: 0, taxAmount: 0, totalAmount: 0 };
    }
    if (isExpress && activeExpressResolution?.isConfigured) {
      try {
        return calculateOrderTotals(pricingItems, {
          isExpress: true,
          expressDeliveryOption: expressOption,
          expressConfig: storeConfig,
          discountPercent,
        });
      } catch {
        // Safe fallback if branch config temporarily unsettled
      }
    }
    return calculateOrderTotals(pricingItems, {
      isExpress: false,
      expressDeliveryOption: ExpressDeliveryOption.REGULAR,
      discountPercent,
    });
  }, [
    pricingItems,
    isExpress,
    activeExpressResolution,
    expressOption,
    storeConfig,
    discountPercent,
  ]);

  // Branch-aware canonical turnaround and due-date preview
  const todayDateKey = useMemo(() => getCalendarDateKeyInTimezone(new Date(), 'Asia/Kolkata'), []);
  const [datePickerVisible, setDatePickerVisible] = useState(false);
  const [pickerYear, setPickerYear] = useState(() => Number(todayDateKey.slice(0, 4)));
  const [pickerMonth, setPickerMonth] = useState(() => Number(todayDateKey.slice(5, 7)) - 1);

  const branchExtraDays = useMemo(() => {
    if (
      typeof storeConfig?.turnaroundExtraDays === 'number' &&
      Number.isFinite(storeConfig.turnaroundExtraDays) &&
      storeConfig.turnaroundExtraDays >= 0
    ) {
      return Math.round(storeConfig.turnaroundExtraDays);
    }
    const code = String(storeConfig?.code || '').toUpperCase();
    return code === 'CHARHOLI' ? 1 : 0;
  }, [storeConfig?.turnaroundExtraDays, storeConfig?.code]);

  const autoDueDateObj = useMemo(() => {
    let maxDays = 0;
    for (const it of items) {
      const s = services.find((svc) => svc.id === it.serviceTypeId);
      if (s?.estimatedDays && s.estimatedDays > maxDays) {
        maxDays = s.estimatedDays;
      }
    }
    return calculateOrderDueDate({
      orderDate: new Date(),
      maxEstimatedDays: maxDays,
      isExpress,
      expressDeliveryOption: expressOption,
      branchExtraDays,
    });
  }, [items, services, isExpress, expressOption, branchExtraDays]);

  const autoDateKey = useMemo(
    () => getCalendarDateKeyInTimezone(autoDueDateObj, 'Asia/Kolkata'),
    [autoDueDateObj],
  );

  const estimatedDueDate = useMemo(() => {
    return autoDueDateObj.toLocaleDateString('en-IN', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'Asia/Kolkata',
    });
  }, [autoDueDateObj]);

  const isManualThursdayWarning = useMemo(() => {
    if (dueDateMode !== DueDateMode.MANUAL || !manualDueDate) return false;
    return isThursdayInTimezone(parseManualDueDateInput(manualDueDate), 'Asia/Kolkata');
  }, [dueDateMode, manualDueDate]);

  const calendarDays = useMemo(() => {
    const firstDay = new Date(Date.UTC(pickerYear, pickerMonth, 1));
    const startWeekday = firstDay.getUTCDay();
    const daysInMonth = new Date(Date.UTC(pickerYear, pickerMonth + 1, 0)).getUTCDate();
    const cells: { key: string; day: number | null; disabled: boolean }[] = [];
    for (let i = 0; i < startWeekday; i++) {
      cells.push({ key: `blank-${i}`, day: null, disabled: true });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const mStr = String(pickerMonth + 1).padStart(2, '0');
      const dStr = String(d).padStart(2, '0');
      const key = `${pickerYear}-${mStr}-${dStr}`;
      cells.push({
        key,
        day: d,
        disabled: isPastCalendarDateInTimezone(
          parseManualDueDateInput(key),
          new Date(),
          'Asia/Kolkata',
        ),
      });
    }
    return cells;
  }, [pickerYear, pickerMonth]);

  const openDatePicker = () => {
    const anchorKey = manualDueDate || autoDateKey || todayDateKey;
    setPickerYear(Number(anchorKey.slice(0, 4)));
    setPickerMonth(Number(anchorKey.slice(5, 7)) - 1);
    setDatePickerVisible(true);
  };

  // Photo requirement validation
  const totalPieces = items.reduce((acc, it) => acc + (it.quantity || 1), 0);
  const isWeightBased = items.some((it) => it.weight != null && it.weight > 0);
  const photoRequired = isPhotoRequiredForOrder({
    isWalkIn: pickupType === PickupType.STORE_PICKUP,
    totalPieces,
    isWeightBased,
  });

  const displayName = customer?.name || manualCustomerName || 'Walk-in Customer';
  const displayPhone = customer?.phone || manualCustomerPhone || 'No phone provided';
  const displayAddress = customer?.address || null;

  const handleSaveLocalDraft = async () => {
    setIsSaving(true);
    try {
      await onSaveDraft();
      showSuccess('Draft Saved', 'Your order draft is safely stored in local device storage.');
    } catch (err: any) {
      showFromError(err, 'Save Failed');
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmSubmit = async () => {
    if (isSubmitting) return;
    if (items.length === 0) {
      showWarning('Validation Error', 'Cannot submit an order with zero items.');
      return;
    }

    if (expressOption !== ExpressDeliveryOption.REGULAR && !activeExpressResolution?.isConfigured) {
      showWarning(
        'Express Not Configured',
        activeExpressResolution?.reason ||
          'The selected Express tier is not enabled for this branch. Select Regular Turnaround or ask an Owner to configure Express in Settings.',
      );
      return;
    }

    if (photoRequired) {
      const missingPieces = findMissingDraftPiecePhotos(items, garments, photos);

      if (missingPieces.length > 0) {
        showConfirm({
          title: 'Intake Photos Required',
          message: `Store walk-in policy requires intake photos for each physical piece (≤50 pieces).\n\nMissing photos:\n${missingPieces.join('\n')}`,
          confirmText: 'Go to Cart',
          cancelText: 'Stay Here',
          onConfirm: () => {
            onNavigateToCart?.();
          },
        });
        return;
      }
    }

    setIsSubmitting(true);
    try {
      const result = await onSubmitOrder();
      if (result.success && result.orderId) {
        if (result.photoSync && result.photoSync.failed > 0) {
          showWarning(
            'Photo Upload Pending',
            `Order ${result.orderNumber || ''} was created, but ${result.photoSync.failed} garment photo(s) could not upload yet. They remain saved safely on this device and will retry automatically.`,
          );
        }
        onOrderSuccess({
          orderId: result.orderId,
          orderNumber: result.orderNumber || result.orderId,
        });
      } else if (result.isConflict) {
        showWarning(
          'Order Conflict',
          result.error || 'Server reported a conflict with existing records.',
        );
      } else {
        if (!isConnected) {
          showInfo(
            'Order Queued Offline',
            'Your order has been queued locally and will sync automatically when connection returns.',
          );
          onOrderSuccess({
            orderId: 'offline-queued',
            orderNumber: 'QUEUED',
          });
        } else {
          const errMsg = result.error || 'Failed to submit order to server.';
          if (errMsg.includes('missing photos') || errMsg.includes('Photos are required')) {
            showConfirm({
              title: 'Photo Validation Error',
              message: errMsg,
              confirmText: 'Go to Cart',
              cancelText: 'Cancel',
              onConfirm: () => {
                onNavigateToCart?.();
              },
            });
          } else {
            showFromError(
              { message: errMsg, statusCode: result.statusCode },
              'Order Submission Error',
            );
          }
        }
      }
    } catch (err: any) {
      showFromError(err, 'Submission Failed');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.scrollContent}>
      {/* Offline Status Callout if applicable */}
      {!isConnected ? (
        <View style={styles.offlineNotice}>
          <Text style={styles.offlineNoticeTitle}>Device is Offline</Text>
          <Text style={styles.offlineNoticeText}>
            Submitting will queue this order in your local SQLite queue. It will synchronize
            automatically and receive an official server order number when you reconnect.
          </Text>
        </View>
      ) : null}

      {/* ── 1. CUSTOMER CARD (Screenshot 4) ── */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <View style={styles.cardHeaderLeft}>
            <View style={styles.iconCircleBlue}>
              <WizardIcon name="person-outline" size={18} color="#0866F5" fallbackText="👤" />
            </View>
            <Text style={styles.cardTitle}>Customer</Text>
          </View>
          {onNavigateToCustomer ? (
            <TouchableOpacity
              style={styles.editBtn}
              onPress={onNavigateToCustomer}
              accessible={true}
              accessibilityRole="button"
              accessibilityLabel="Edit Customer"
            >
              <WizardIcon name="create-outline" size={16} color="#0866F5" fallbackText="✏️" />
              <Text style={styles.editBtnText}>Edit</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        <View style={styles.customerNameRow}>
          <Text style={[styles.customerName, { marginBottom: 0 }]}>{displayName}</Text>
          {customerCodeBadge ? (
            <View style={styles.customerCodePill}>
              <Text style={styles.customerCodePillText}>{customerCodeBadge}</Text>
            </View>
          ) : null}
        </View>

        <View style={styles.customerDetailRow}>
          <WizardIcon name="call" size={14} color="#647894" fallbackText="📞" />
          <Text style={styles.customerDetailText}>{displayPhone}</Text>
        </View>

        {displayAddress ? (
          <View style={styles.customerDetailRow}>
            <WizardIcon name="location-sharp" size={14} color="#647894" fallbackText="📍" />
            <Text style={styles.customerDetailText}>{displayAddress}</Text>
          </View>
        ) : null}
      </View>

      {/* ── 2. PICKUP & TURNAROUND CARD (Screenshot 4) ── */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <View style={styles.cardHeaderLeft}>
            <View style={styles.iconCircleBlue}>
              <WizardIcon name="cube-outline" size={18} color="#0866F5" fallbackText="📦" />
            </View>
            <View>
              <Text style={styles.cardTitle}>Pickup & Turnaround</Text>
              <Text style={styles.cardSubtitle}>Choose pickup method and delivery speed</Text>
            </View>
          </View>
        </View>

        {/* Fulfillment Method */}
        <Text style={styles.subsectionLabel}>Fulfillment Method</Text>
        <View style={styles.fulfillmentRow}>
          <TouchableOpacity
            style={styles.fulfillmentCardActive}
            onPress={() => onPickupTypeChange(PickupType.STORE_PICKUP)}
            accessible={true}
            accessibilityRole="radio"
            accessibilityState={{ selected: true }}
            accessibilityLabel="Store Counter Pickup"
          >
            <View style={styles.fulfillmentLeft}>
              <WizardIcon name="business-outline" size={18} color="#0866F5" fallbackText="🏪" />
              <Text style={styles.fulfillmentText}>Store Counter Pickup</Text>
            </View>
            <View style={styles.radioOuterActive}>
              <View style={styles.radioInnerDot} />
            </View>
          </TouchableOpacity>
        </View>

        {/* Turnaround Speed & Surcharge */}
        <Text style={[styles.subsectionLabel, { marginTop: 16 }]}>
          Turnaround Speed & Surcharge
        </Text>

        {!isExpressConfigured ? (
          <View style={styles.expressUnconfiguredNotice} testID="express-unconfigured-notice">
            <Text style={styles.expressUnconfiguredTitle}>
              Express Unavailable on Selected Branch
            </Text>
            <Text style={styles.expressUnconfiguredText}>
              Express delivery is not configured for this branch yet. Choose Regular Turnaround, or
              ask an Owner to configure Express in Store Settings.
            </Text>
          </View>
        ) : null}

        {/* Regular Turnaround */}
        <TouchableOpacity
          style={[
            styles.turnaroundOption,
            expressOption === ExpressDeliveryOption.REGULAR && styles.turnaroundOptionActive,
          ]}
          onPress={() => onExpressOptionChange(ExpressDeliveryOption.REGULAR)}
          accessible={true}
          accessibilityRole="radio"
          accessibilityState={{ selected: expressOption === ExpressDeliveryOption.REGULAR }}
          accessibilityLabel="Regular delivery speed"
        >
          <View style={styles.turnaroundLeftCol}>
            <View style={styles.turnaroundIconBox}>
              <WizardIcon name="time-outline" size={18} color="#0866F5" fallbackText="⏱" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.turnaroundTitle}>Regular Turnaround</Text>
              <Text style={styles.turnaroundSubtitle}>Standard turnaround (48-72 hours)</Text>
            </View>
          </View>
          <View style={styles.turnaroundRightCol}>
            <Text style={styles.turnaroundMultiplierActive}>₹0.00</Text>
            <View
              style={[
                styles.radioOuter,
                expressOption === ExpressDeliveryOption.REGULAR
                  ? styles.radioOuterActive
                  : styles.radioOuterInactive,
              ]}
            >
              {expressOption === ExpressDeliveryOption.REGULAR && (
                <View style={styles.radioInnerDot} />
              )}
            </View>
          </View>
        </TouchableOpacity>

        {/* Next Day Express */}
        <TouchableOpacity
          style={[
            styles.turnaroundOption,
            expressOption === ExpressDeliveryOption.NEXT_DAY_EVENING &&
              styles.turnaroundOptionActive,
            nextDayDisabled && styles.turnaroundOptionDisabled,
          ]}
          onPress={() => {
            if (!nextDayResolution.isConfigured) {
              showWarning(
                'Next Day Express Unavailable',
                nextDayResolution.reason ||
                  'Next Day Express is not enabled for this branch. Ask an Owner to configure Express in Settings.',
              );
              return;
            }
            if (isWednesday) {
              showWarning(
                'Schedule Restriction',
                'Next Day Express is unavailable on Wednesdays because Thursdays are store weekly off.',
              );
              return;
            }
            onExpressOptionChange(ExpressDeliveryOption.NEXT_DAY_EVENING);
          }}
          accessible={true}
          accessibilityRole="radio"
          accessibilityState={{
            selected: expressOption === ExpressDeliveryOption.NEXT_DAY_EVENING,
            disabled: nextDayDisabled,
          }}
          accessibilityLabel="Next Day Express"
        >
          <View style={styles.turnaroundLeftCol}>
            <View style={styles.turnaroundIconBox}>
              <WizardIcon name="flash" size={18} color="#F59E0B" fallbackText="⚡" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.turnaroundTitle, nextDayDisabled && { color: '#94A3B8' }]}>
                Next Day Express
              </Text>
              <Text style={styles.turnaroundSubtitle}>
                {!nextDayResolution.isConfigured
                  ? nextDayResolution.reason || 'Disabled for this branch'
                  : isWednesday
                    ? 'Unavailable on Wednesdays (Thursday store weekly off)'
                    : 'Delivered next eligible calendar day'}
              </Text>
            </View>
          </View>
          <View style={styles.turnaroundRightCol}>
            <Text
              style={[
                styles.turnaroundMultiplier,
                expressOption === ExpressDeliveryOption.NEXT_DAY_EVENING &&
                  styles.turnaroundMultiplierActive,
                nextDayDisabled && { color: '#94A3B8' },
              ]}
            >
              {isWednesday
                ? 'Wed Off'
                : !nextDayResolution.isConfigured ||
                    nextDayResolution.configuredSurchargePercent == null
                  ? 'Disabled'
                  : nextDayResolution.configuredSurchargePercent === 0
                    ? 'Free (0%)'
                    : `+${nextDayResolution.configuredSurchargePercent}%`}
            </Text>
            <View
              style={[
                styles.radioOuter,
                expressOption === ExpressDeliveryOption.NEXT_DAY_EVENING
                  ? styles.radioOuterActive
                  : styles.radioOuterInactive,
              ]}
            >
              {expressOption === ExpressDeliveryOption.NEXT_DAY_EVENING && (
                <View style={styles.radioInnerDot} />
              )}
            </View>
          </View>
        </TouchableOpacity>

        {/* Same Day Express */}
        <TouchableOpacity
          style={[
            styles.turnaroundOption,
            expressOption === ExpressDeliveryOption.SAME_DAY && styles.turnaroundOptionActive,
            sameDayDisabled && styles.turnaroundOptionDisabled,
          ]}
          onPress={() => {
            if (!sameDayResolution.isConfigured) {
              showWarning(
                'Same Day Express Unavailable',
                sameDayResolution.reason ||
                  'Same Day Express is not enabled for this branch. Ask an Owner to configure Express in Settings.',
              );
              return;
            }
            if (isThursday) {
              showWarning(
                'Schedule Restriction',
                'Same Day Express is unavailable on Thursdays because the workshop is closed for weekly off.',
              );
              return;
            }
            onExpressOptionChange(ExpressDeliveryOption.SAME_DAY);
          }}
          accessible={true}
          accessibilityRole="radio"
          accessibilityState={{
            selected: expressOption === ExpressDeliveryOption.SAME_DAY,
            disabled: sameDayDisabled,
          }}
          accessibilityLabel="Same Day Express"
        >
          <View style={styles.turnaroundLeftCol}>
            <View style={styles.turnaroundIconBox}>
              <WizardIcon name="flame" size={18} color="#EF4444" fallbackText="🔥" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.turnaroundTitle, sameDayDisabled && { color: '#94A3B8' }]}>
                Same Day Express
              </Text>
              <Text style={styles.turnaroundSubtitle}>
                {!sameDayResolution.isConfigured
                  ? sameDayResolution.reason || 'Disabled for this branch'
                  : isThursday
                    ? 'Unavailable on Thursdays (Store weekly off)'
                    : 'Delivered on same eligible calendar day'}
              </Text>
            </View>
          </View>
          <View style={styles.turnaroundRightCol}>
            <Text
              style={[
                styles.turnaroundMultiplier,
                expressOption === ExpressDeliveryOption.SAME_DAY &&
                  styles.turnaroundMultiplierActive,
                sameDayDisabled && { color: '#94A3B8' },
              ]}
            >
              {isThursday
                ? 'Thu Off'
                : !sameDayResolution.isConfigured ||
                    sameDayResolution.configuredSurchargePercent == null
                  ? 'Disabled'
                  : sameDayResolution.configuredSurchargePercent === 0
                    ? 'Free (0%)'
                    : `+${sameDayResolution.configuredSurchargePercent}%`}
            </Text>
            <View
              style={[
                styles.radioOuter,
                expressOption === ExpressDeliveryOption.SAME_DAY
                  ? styles.radioOuterActive
                  : styles.radioOuterInactive,
              ]}
            >
              {expressOption === ExpressDeliveryOption.SAME_DAY && (
                <View style={styles.radioInnerDot} />
              )}
            </View>
          </View>
        </TouchableOpacity>

        {/* Expected Delivery Date (Automatic vs Manual + Branch-Aware) */}
        <View style={[styles.dueDateCard, { flexDirection: 'column', alignItems: 'stretch' }]}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 10,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <View style={styles.dueDateIconCircle}>
                <WizardIcon name="calendar-outline" size={20} color="#0866F5" fallbackText="📅" />
              </View>
              <Text style={[styles.dueDateLabel, { marginLeft: 10 }]}>Expected Delivery Date</Text>
            </View>
            {branchName || storeConfig?.name ? (
              <Text style={{ fontSize: 11, color: '#647894', fontWeight: '600' }}>
                {branchName || storeConfig?.name}
              </Text>
            ) : null}
          </View>

          <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
            <TouchableOpacity
              onPress={() => onDueDateModeChange?.(DueDateMode.AUTO)}
              accessibilityRole="radio"
              accessibilityState={{ checked: dueDateMode === DueDateMode.AUTO }}
              style={{
                flex: 1,
                minHeight: 44,
                borderRadius: 10,
                borderWidth: 1.5,
                borderColor: dueDateMode === DueDateMode.AUTO ? '#0866F5' : '#CBD5E1',
                backgroundColor: dueDateMode === DueDateMode.AUTO ? '#EFF6FF' : '#FFFFFF',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: '700',
                  color: dueDateMode === DueDateMode.AUTO ? '#0866F5' : '#475569',
                }}
              >
                Automatic
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => {
                onDueDateModeChange?.(DueDateMode.MANUAL);
                if (!manualDueDate) onManualDueDateChange?.(autoDateKey);
              }}
              accessibilityRole="radio"
              accessibilityState={{ checked: dueDateMode === DueDateMode.MANUAL }}
              style={{
                flex: 1,
                minHeight: 44,
                borderRadius: 10,
                borderWidth: 1.5,
                borderColor: dueDateMode === DueDateMode.MANUAL ? '#0866F5' : '#CBD5E1',
                backgroundColor: dueDateMode === DueDateMode.MANUAL ? '#EFF6FF' : '#FFFFFF',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: '700',
                  color: dueDateMode === DueDateMode.MANUAL ? '#0866F5' : '#475569',
                }}
              >
                Set Manually
              </Text>
            </TouchableOpacity>
          </View>

          {dueDateMode === DueDateMode.AUTO ? (
            <View>
              <Text style={styles.dueDateValue}>{estimatedDueDate}</Text>
              <Text style={styles.dueDateNote}>
                Automatically calculated
                {!isExpress && branchExtraDays > 0
                  ? ` (+${branchExtraDays} day branch turnaround)`
                  : ''}
                . Final confirmation by server.
              </Text>
            </View>
          ) : (
            <View>
              <TouchableOpacity
                onPress={openDatePicker}
                accessibilityRole="button"
                accessibilityLabel="Select promised delivery date"
                style={{
                  minHeight: 44,
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: '#94A3B8',
                  backgroundColor: '#FFFFFF',
                  paddingHorizontal: 12,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <Text style={{ fontSize: 14, fontWeight: '700', color: '#101F3D' }}>
                  {manualDueDate
                    ? parseManualDueDateInput(manualDueDate).toLocaleDateString('en-IN', {
                        weekday: 'short',
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                        timeZone: 'Asia/Kolkata',
                      })
                    : 'Tap to choose date'}
                </Text>
                <Text style={{ fontSize: 12, fontWeight: '600', color: '#0866F5' }}>Change</Text>
              </TouchableOpacity>
              <Text style={[styles.dueDateNote, { marginTop: 6 }]}>
                Manual promised delivery date (overrides automatic calculation).
              </Text>
              {isManualThursdayWarning ? (
                <View
                  style={{
                    marginTop: 8,
                    padding: 8,
                    borderRadius: 8,
                    backgroundColor: '#FEF3C7',
                    borderWidth: 1,
                    borderColor: '#F59E0B',
                  }}
                >
                  <Text style={{ fontSize: 12, color: '#92400E', fontWeight: '600' }}>
                    Warning: Selected date falls on Thursday (branch weekly off day). Your exact
                    date will be preserved.
                  </Text>
                </View>
              ) : null}
            </View>
          )}
        </View>

        {/* Cross-platform Calendar Date Picker Modal (Android, iOS, Web) */}
        <Modal
          visible={datePickerVisible}
          transparent
          animationType="fade"
          onRequestClose={() => setDatePickerVisible(false)}
        >
          <View
            style={{
              flex: 1,
              backgroundColor: 'rgba(15,23,42,0.55)',
              justifyContent: 'center',
              padding: 20,
            }}
          >
            <View
              style={{
                backgroundColor: '#FFFFFF',
                borderRadius: 16,
                padding: 16,
              }}
            >
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: 12,
                }}
              >
                <TouchableOpacity
                  onPress={() => {
                    if (pickerMonth === 0) {
                      setPickerYear((y) => y - 1);
                      setPickerMonth(11);
                    } else {
                      setPickerMonth((m) => m - 1);
                    }
                  }}
                  style={{
                    minWidth: 44,
                    minHeight: 44,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Text style={{ fontSize: 18, fontWeight: '700', color: '#0866F5' }}>‹</Text>
                </TouchableOpacity>
                <Text style={{ fontSize: 16, fontWeight: '700', color: '#101F3D' }}>
                  {new Date(Date.UTC(pickerYear, pickerMonth, 1)).toLocaleDateString('en-IN', {
                    month: 'long',
                    year: 'numeric',
                    timeZone: 'UTC',
                  })}
                </Text>
                <TouchableOpacity
                  onPress={() => {
                    if (pickerMonth === 11) {
                      setPickerYear((y) => y + 1);
                      setPickerMonth(0);
                    } else {
                      setPickerMonth((m) => m + 1);
                    }
                  }}
                  style={{
                    minWidth: 44,
                    minHeight: 44,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Text style={{ fontSize: 18, fontWeight: '700', color: '#0866F5' }}>›</Text>
                </TouchableOpacity>
              </View>

              <View style={{ flexDirection: 'row', marginBottom: 6 }}>
                {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
                  <Text
                    key={i}
                    style={{
                      flex: 1,
                      textAlign: 'center',
                      fontSize: 12,
                      fontWeight: '700',
                      color: i === 4 ? '#B45309' : '#647894',
                    }}
                  >
                    {d}
                  </Text>
                ))}
              </View>

              <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
                {calendarDays.map((cell) => {
                  const isSelected = cell.key === manualDueDate;
                  return (
                    <TouchableOpacity
                      key={cell.key}
                      disabled={cell.disabled || cell.day === null}
                      onPress={() => {
                        onManualDueDateChange?.(cell.key);
                        setDatePickerVisible(false);
                      }}
                      style={{
                        width: '14.28%',
                        minHeight: 44,
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderRadius: 8,
                        backgroundColor: isSelected ? '#0866F5' : 'transparent',
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 14,
                          fontWeight: isSelected ? '700' : '500',
                          color:
                            cell.day === null
                              ? 'transparent'
                              : isSelected
                                ? '#FFFFFF'
                                : cell.disabled
                                  ? '#CBD5E1'
                                  : '#101F3D',
                        }}
                      >
                        {cell.day ?? ''}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <TouchableOpacity
                onPress={() => setDatePickerVisible(false)}
                style={{
                  marginTop: 12,
                  minHeight: 44,
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: '#CBD5E1',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Text style={{ fontSize: 14, fontWeight: '600', color: '#475569' }}>Cancel</Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>
      </View>

      {/* ── 3. SPECIAL INSTRUCTIONS CARD (Screenshot 4) ── */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <View style={styles.cardHeaderLeft}>
            <View style={styles.iconCircleBlue}>
              <WizardIcon
                name="document-text-outline"
                size={18}
                color="#0866F5"
                fallbackText="📝"
              />
            </View>
            <View>
              <Text style={styles.cardTitle}>Special Instructions</Text>
              <Text style={styles.cardSubtitle}>Add any garment care notes for this order</Text>
            </View>
          </View>
        </View>

        <View style={styles.notesInputContainer}>
          <WizardIcon name="create-outline" size={18} color="#94A3B8" fallbackText="✏️" />
          <TextInput
            style={styles.notesTextInput}
            placeholder="Add garment care notes (optional)"
            placeholderTextColor="#94A3B8"
            value={notes}
            onChangeText={onNotesChange}
            multiline
            numberOfLines={2}
          />
        </View>
      </View>

      {/* ── 4. ORDER SUMMARY CARD (Screenshot 4) ── */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <View style={styles.cardHeaderLeft}>
            <View style={styles.iconCircleBlue}>
              <WizardIcon name="receipt-outline" size={18} color="#0866F5" fallbackText="🧾" />
            </View>
            <Text style={styles.cardTitle}>Order Summary</Text>
          </View>
          <Text style={styles.summaryItemCount}>{totalPieces} items</Text>
        </View>

        <View style={styles.priceRow}>
          <Text style={styles.priceLabel}>Items Subtotal ({totalPieces} pcs)</Text>
          <Text style={styles.priceValue}>₹{pricingTotals.subtotal.toFixed(2)}</Text>
        </View>

        {pricingTotals.discountAmount > 0 ? (
          <View style={styles.priceRow}>
            <Text style={styles.priceLabel}>Customer Discount ({discountPercent}%)</Text>
            <Text style={styles.discountValue}>-₹{pricingTotals.discountAmount.toFixed(2)}</Text>
          </View>
        ) : null}

        {isExpress ? (
          <View style={styles.priceRow}>
            <Text style={styles.priceLabel}>
              {expressOption === ExpressDeliveryOption.SAME_DAY
                ? `Same Day Express${sameDayResolution.configuredSurchargePercent != null ? ` (+${sameDayResolution.configuredSurchargePercent}%)` : ''}`
                : `Next Day Express${nextDayResolution.configuredSurchargePercent != null ? ` (+${nextDayResolution.configuredSurchargePercent}%)` : ''}`}
            </Text>
            <Text style={styles.surchargeValue}>
              {pricingTotals.expressSurcharge === 0
                ? '₹0.00 (Free)'
                : `+₹${pricingTotals.expressSurcharge.toFixed(2)}`}
            </Text>
          </View>
        ) : null}

        <View style={styles.priceRow}>
          <Text style={styles.priceLabel}>GST (18% Applicable Tax)</Text>
          <Text style={styles.priceValue}>₹{pricingTotals.taxAmount.toFixed(2)}</Text>
        </View>

        <View style={styles.summaryDivider} />

        <View style={[styles.priceRow, { alignItems: 'baseline', marginTop: 4 }]}>
          <Text style={styles.totalLabel}>Estimated Total</Text>
          <Text style={styles.totalValue}>₹{pricingTotals.totalAmount.toFixed(2)}</Text>
        </View>

        <Text style={styles.provisionalDisclaimer}>
          Final taxes and total confirmed when order is saved.
        </Text>
      </View>

      {/* ── 5. FINAL ACTION BUTTONS (Screenshot 4) ── */}
      <View style={styles.actionsContainer}>
        {/* Primary Action Button */}
        <TouchableOpacity
          style={styles.submitOrderBtn}
          onPress={handleConfirmSubmit}
          disabled={isSubmitting}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Confirm and Create Order"
        >
          {isSubmitting ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Text style={styles.submitOrderBtnText}>
              ✓ Confirm & Create Order · ₹{pricingTotals.totalAmount.toFixed(2)}
            </Text>
          )}
        </TouchableOpacity>

        {/* Secondary Action Button */}
        <TouchableOpacity
          style={styles.saveDraftBtn}
          onPress={handleSaveLocalDraft}
          disabled={isSaving || isSubmitting}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Save as Offline Draft"
        >
          {isSaving ? (
            <ActivityIndicator color="#0866F5" />
          ) : (
            <View style={styles.saveDraftBtnRow}>
              <WizardIcon name="save-outline" size={18} color="#0866F5" fallbackText="💾" />
              <Text style={styles.saveDraftBtnText}>Save as Offline Draft</Text>
            </View>
          )}
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 40,
  },
  offlineNotice: {
    backgroundColor: '#FFF7ED',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#FED7AA',
    marginBottom: 14,
  },
  offlineNoticeTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#C2410C',
    marginBottom: 4,
  },
  offlineNoticeText: {
    fontSize: 12,
    color: '#9A3412',
    lineHeight: 18,
  },
  customerNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 8,
  },
  customerCodePill: {
    backgroundColor: '#E8F1FF',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  customerCodePillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#1D4ED8',
    letterSpacing: 0.3,
  },
  expressUnconfiguredNotice: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 12,
    padding: 12,
    marginBottom: 10,
  },
  expressUnconfiguredTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#92400E',
    marginBottom: 2,
  },
  expressUnconfiguredText: {
    fontSize: 12,
    lineHeight: 17,
    color: '#B45309',
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#DCE5F0',
    marginBottom: 14,
    ...Platform.select({
      web: {
        boxShadow: '0 2px 8px rgba(8, 102, 245, 0.04)',
      },
      default: {
        shadowColor: '#0866F5',
        shadowOpacity: 0.04,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 2 },
        elevation: 2,
      },
    }),
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  cardHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  iconCircleBlue: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#EDF5FF',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#101F3D',
  },
  cardSubtitle: {
    fontSize: 12,
    color: '#647894',
    marginTop: 2,
  },
  editBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  editBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0866F5',
  },
  customerName: {
    fontSize: 16,
    fontWeight: '700',
    color: '#101F3D',
    marginBottom: 4,
  },
  customerDetailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
  },
  customerDetailText: {
    fontSize: 13,
    color: '#647894',
    fontWeight: '500',
  },
  subsectionLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#101F3D',
    marginBottom: 8,
  },
  fulfillmentRow: {
    marginBottom: 4,
  },
  fulfillmentCardActive: {
    backgroundColor: '#F0F7FF',
    borderWidth: 1.5,
    borderColor: '#0866F5',
    borderRadius: 12,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  fulfillmentLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  fulfillmentText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#101F3D',
  },
  radioOuter: {
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioOuterActive: {
    borderWidth: 2,
    borderColor: '#0866F5',
    backgroundColor: '#FFFFFF',
  },
  radioOuterInactive: {
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
  },
  radioInnerDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#0866F5',
  },
  turnaroundOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#DCE5F0',
    backgroundColor: '#FFFFFF',
    marginBottom: 8,
  },
  turnaroundOptionActive: {
    borderColor: '#0866F5',
    borderWidth: 1.5,
    backgroundColor: '#F0F7FF',
  },
  turnaroundOptionDisabled: {
    opacity: 0.5,
  },
  turnaroundLeftCol: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 10,
  },
  turnaroundIconBox: {
    width: 28,
    alignItems: 'center',
    marginRight: 8,
  },
  turnaroundTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#101F3D',
  },
  turnaroundSubtitle: {
    fontSize: 11,
    color: '#647894',
    marginTop: 2,
  },
  turnaroundRightCol: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  turnaroundMultiplier: {
    fontSize: 12,
    fontWeight: '600',
    color: '#647894',
  },
  turnaroundMultiplierActive: {
    color: '#0866F5',
    fontWeight: '700',
  },
  dueDateCard: {
    backgroundColor: '#EDF5FF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#BFDBFE',
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 6,
  },
  dueDateIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#DBEAFE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dueDateLabel: {
    fontSize: 11,
    color: '#647894',
    fontWeight: '500',
  },
  dueDateValue: {
    fontSize: 15,
    fontWeight: '700',
    color: '#101F3D',
    marginTop: 2,
  },
  dueDateNote: {
    fontSize: 11,
    color: '#647894',
    marginTop: 2,
  },
  notesInputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#DCE5F0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: '#F8FAFC',
    marginTop: 6,
  },
  notesTextInput: {
    flex: 1,
    fontSize: 13,
    color: '#101F3D',
    marginLeft: 8,
    paddingVertical: 2,
  },
  summaryItemCount: {
    fontSize: 13,
    color: '#647894',
    fontWeight: '500',
  },
  priceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 5,
  },
  priceLabel: {
    fontSize: 13.5,
    color: '#101F3D',
  },
  priceValue: {
    fontSize: 14,
    fontWeight: '600',
    color: '#101F3D',
  },
  discountValue: {
    fontSize: 14,
    fontWeight: '600',
    color: '#16A34A',
  },
  surchargeValue: {
    fontSize: 14,
    fontWeight: '600',
    color: '#EA580C',
  },
  summaryDivider: {
    height: 1,
    backgroundColor: '#EDF2F7',
    marginVertical: 10,
  },
  totalLabel: {
    fontSize: 16,
    fontWeight: '700',
    color: '#101F3D',
  },
  totalValue: {
    fontSize: 20,
    fontWeight: '800',
    color: '#0866F5',
  },
  provisionalDisclaimer: {
    fontSize: 11,
    color: '#647894',
    marginTop: 6,
  },
  actionsContainer: {
    marginTop: 10,
    gap: 10,
  },
  submitOrderBtn: {
    backgroundColor: '#0866F5',
    minHeight: 52,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    ...Platform.select({
      web: {
        boxShadow: '0 4px 12px rgba(8, 102, 245, 0.25)',
      },
      default: {
        shadowColor: '#0866F5',
        shadowOpacity: 0.25,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 3 },
        elevation: 4,
      },
    }),
  },
  submitOrderBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
  saveDraftBtn: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#0866F5',
    minHeight: 50,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveDraftBtnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  saveDraftBtnText: {
    color: '#0866F5',
    fontSize: 15,
    fontWeight: '700',
  },
});
