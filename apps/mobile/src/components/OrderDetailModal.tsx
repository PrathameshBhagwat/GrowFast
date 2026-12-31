import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Modal,
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  SafeAreaView,
  Platform,
  Image,
} from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import {
  OrderDetailDTO,
  PaymentDTO,
  PaymentSummaryDTO,
  deriveOrderStatus,
  OrderStatus,
  PaymentStatus,
  ItemStatus,
  NotificationDTO,
  PhotoType,
  OrderPhotoDTO,
  Role,
  DeliveryStatus,
  AdjustmentType,
  resolveOrderItemQuantities,
  calculatePendingRefundAmount,
} from '@growfast/shared-types';
import { apiClient } from '../api/client';
import { syncEngine } from '../services/sync-engine';
import { PaymentHistoryView } from './PaymentHistoryView';
import { PaymentCollectionModal } from './PaymentCollectionModal';
import { MarkAsDeliveredModal } from './MarkAsDeliveredModal';
import { OrderCancellationModal } from './OrderCancellationModal';
import { FinancialAdjustmentModal } from './FinancialAdjustmentModal';
import { useTheme } from '../contexts/ThemeContext';
import { useNotification } from '../contexts/NotificationContext';
import { NotificationOutlet } from './NotificationHost';
import { useGarmentPhotoActions } from '../hooks/useGarmentPhotos';
import { GarmentPhotoCapture } from './GarmentPhotoCapture';
import { formatCustomerCode } from '../utils/identifiers';
import {
  canInitiateMobileOrderCancellation,
  canRoleCancelOrder,
} from '../utils/cancellation-preview';
import {
  mergeOrderPhotos,
  getItemPhotos as resolveItemPhotos,
  getStrictGarmentPhotos,
  isGarmentPhotoRequiredForOrder,
  resolveApiPhotoUrl,
} from '../utils/garment-photos';

const IonIcon: React.FC<{
  name: string;
  size?: number;
  color?: string;
  style?: any;
}> = (props) => {
  try {
    if (Ionicons) {
      const Component = Ionicons as any;
      return <Component {...props} />;
    }
  } catch {
    // fallback
  }
  return <View style={[{ width: props.size || 18, height: props.size || 18 }, props.style]} />;
};

const MciIcon: React.FC<{
  name: string;
  size?: number;
  color?: string;
  style?: any;
}> = (props) => {
  try {
    if (MaterialCommunityIcons) {
      const Component = MaterialCommunityIcons as any;
      return <Component {...props} />;
    }
  } catch {
    // fallback
  }
  return <View style={[{ width: props.size || 18, height: props.size || 18 }, props.style]} />;
};

interface OrderDetailModalProps {
  visible: boolean;
  orderId: string | null;
  onClose: () => void;
  onOrderUpdated?: () => void;
  userRole?: string;
}

type OrderTab = 'ITEMS' | 'PHOTOS' | 'HISTORY';

export function OrderDetailModal({
  visible,
  orderId,
  onClose,
  onOrderUpdated,
  userRole,
}: OrderDetailModalProps) {
  const { colors, isDark } = useTheme();
  const { showSuccess, showInfo, showWarning, showFromError, showConfirm } = useNotification();
  const [order, setOrder] = useState<OrderDetailDTO | null>(null);
  const [payments, setPayments] = useState<PaymentDTO[]>([]);
  const [summary, setSummary] = useState<PaymentSummaryDTO | null>(null);
  const [orderPhotos, setOrderPhotos] = useState<any[]>([]);
  const [selectedPhotoUrl, setSelectedPhotoUrl] = useState<string | null>(null);
  const [lightboxPhotos, setLightboxPhotos] = useState<string[]>([]);
  const [lightboxIndex, setLightboxIndex] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // Active tab matching target redesign: Items, Photos, History
  const [activeTab, setActiveTab] = useState<OrderTab>('ITEMS');

  // Collapsible items state (default: all expanded)
  const [collapsedItemIds, setCollapsedItemIds] = useState<Record<string, boolean>>({});

  // Sub-modals
  const [paymentModalVisible, setPaymentModalVisible] = useState<boolean>(false);
  const [markDeliveredVisible, setMarkDeliveredVisible] = useState<boolean>(false);
  const [cancellationModalVisible, setCancellationModalVisible] = useState<boolean>(false);
  const [adjustmentModalVisible, setAdjustmentModalVisible] = useState<boolean>(false);
  const [notifications, setNotifications] = useState<NotificationDTO[]>([]);
  const [loadingNotifications, setLoadingNotifications] = useState<boolean>(false);

  // Loading state for readiness toggle operations
  const [operatingGarmentId, setOperatingGarmentId] = useState<string | null>(null);
  const inFlightReadyGarmentsRef = useRef<Set<string>>(new Set());

  const fetchOrderData = useCallback(async () => {
    if (!orderId) return;
    setError(null);

    try {
      // Recover any stranded pending/failed draft photos for this order before reading server state
      await syncEngine.syncPendingPhotosForOrder(orderId).catch(() => {});

      const [orderData, paymentsData, summaryData, notifsRes, photosRes] = await Promise.all([
        apiClient.orders.getById(orderId),
        apiClient.payments.getOrderPayments(orderId).catch(() => []),
        apiClient.payments.getSummary(orderId).catch(() => null),
        apiClient.notifications.list({ orderId }).catch(() => ({ success: true, data: [] })),
        apiClient.photos.getByOrder(orderId).catch(() => []),
      ]);

      setOrder(orderData);
      setPayments(paymentsData);
      setSummary(summaryData);
      setNotifications(notifsRes?.data || []);
      setOrderPhotos(mergeOrderPhotos(orderData, Array.isArray(photosRes) ? photosRes : []));
    } catch (err: any) {
      setError(err.message || 'Failed to load order details from server.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [orderId]);

  useEffect(() => {
    if (visible && orderId) {
      setLoading(true);
      fetchOrderData();
    } else {
      setOrder(null);
      setPayments([]);
      setSummary(null);
      setOrderPhotos([]);
    }
  }, [visible, orderId, fetchOrderData]);

  const handleRefresh = () => {
    setRefreshing(true);
    fetchOrderData();
  };

  const handlePaymentSuccess = () => {
    fetchOrderData();
    onOrderUpdated?.();
  };

  const handleToggleGarmentReady = async (
    itemId: string,
    garmentId: string,
    currentReady: boolean,
  ) => {
    if (!order || inFlightReadyGarmentsRef.current.has(garmentId)) return;
    inFlightReadyGarmentsRef.current.add(garmentId);
    setOperatingGarmentId(garmentId);

    try {
      const updatedOrder = await apiClient.orders.markGarmentReady(
        order.id,
        itemId,
        garmentId,
        !currentReady,
      );
      setOrder(updatedOrder);
      setOrderPhotos((prev) => mergeOrderPhotos(updatedOrder, prev));
      onOrderUpdated?.();
    } catch (err: any) {
      showFromError(err, 'Action Failed');
    } finally {
      inFlightReadyGarmentsRef.current.delete(garmentId);
      setOperatingGarmentId(null);
    }
  };

  const resolvePhotoUrl = (url: string): string => {
    return resolveApiPhotoUrl(url, apiClient.getBaseUrl());
  };

  const openLightbox = (photoUrls: string[], initialIndex: number = 0) => {
    if (!photoUrls || photoUrls.length === 0) return;
    const resolvedUrls = photoUrls.map((u) => resolvePhotoUrl(u));
    setLightboxPhotos(resolvedUrls);
    const validIndex = Math.max(0, Math.min(initialIndex, resolvedUrls.length - 1));
    setLightboxIndex(validIndex);
    setSelectedPhotoUrl(resolvedUrls[validIndex]);
  };

  const handleNextPhoto = () => {
    if (lightboxIndex < lightboxPhotos.length - 1) {
      const nextIdx = lightboxIndex + 1;
      setLightboxIndex(nextIdx);
      setSelectedPhotoUrl(lightboxPhotos[nextIdx]);
    }
  };

  const handlePrevPhoto = () => {
    if (lightboxIndex > 0) {
      const prevIdx = lightboxIndex - 1;
      setLightboxIndex(prevIdx);
      setSelectedPhotoUrl(lightboxPhotos[prevIdx]);
    }
  };

  const handleViewInPhotosTab = () => {
    setSelectedPhotoUrl(null);
    setLightboxPhotos([]);
    setActiveTab('PHOTOS');
  };

  const toggleItemExpanded = (itemId: string) => {
    setCollapsedItemIds((prev) => ({
      ...prev,
      [itemId]: !prev[itemId],
    }));
  };

  const getItemPhotos = (item: any): any[] => {
    return resolveItemPhotos(item, order, orderPhotos);
  };

  const getGarmentPhotos = (garmentId: string, _item?: any, g?: any): any[] => {
    return getStrictGarmentPhotos(garmentId, order, orderPhotos, g);
  };

  const photoController = useGarmentPhotoActions({
    onSuccess: async (result, target, action) => {
      if (action === 'ADD' && result.photo) {
        const added = result.photo as any;
        setOrderPhotos((prev) =>
          mergeOrderPhotos(order, [
            ...prev,
            {
              ...added,
              orderItemId:
                added.orderItemId ??
                (target.mode === 'SERVER' ? (target.orderItemId ?? null) : null),
              physicalGarmentId:
                added.physicalGarmentId ??
                (target.mode === 'SERVER' ? (target.physicalGarmentId ?? null) : null),
              type: (added.type as PhotoType) || PhotoType.FRONT,
              uploadedAt: added.uploadedAt || new Date().toISOString(),
            },
          ]),
        );
        showSuccess(
          'Photo Uploaded',
          target.garmentName
            ? `Photo attached to ${target.garmentName}.`
            : 'Garment photo attached successfully.',
        );
      } else if (action === 'REPLACE' && result.photo) {
        const replaced = result.photo as any;
        const deletedId = result.deletedPhotoId;
        setOrder((prevOrder) => {
          if (!prevOrder) return prevOrder;
          return {
            ...prevOrder,
            items: prevOrder.items.map((it) => ({
              ...it,
              photos: it.photos?.filter((p) => p.id !== deletedId),
              physicalGarments: it.physicalGarments?.map((pg) => ({
                ...pg,
                photos: pg.photos?.filter((p) => p.id !== deletedId),
              })),
            })),
          };
        });
        setOrderPhotos((prev) =>
          mergeOrderPhotos(undefined, [
            ...prev.filter((p) => p.id !== deletedId),
            {
              ...replaced,
              orderItemId:
                replaced.orderItemId ??
                (target.mode === 'SERVER' ? (target.orderItemId ?? null) : null),
              physicalGarmentId:
                replaced.physicalGarmentId ??
                (target.mode === 'SERVER' ? (target.physicalGarmentId ?? null) : null),
              type: (replaced.type as PhotoType) || PhotoType.FRONT,
              uploadedAt: replaced.uploadedAt || new Date().toISOString(),
            },
          ]),
        );
        showSuccess('Photo Replaced', `Updated photo for ${target.garmentName}.`);
      } else if (action === 'DELETE' && result.deletedPhotoId) {
        const deletedId = result.deletedPhotoId;
        setOrder((prevOrder) => {
          if (!prevOrder) return prevOrder;
          return {
            ...prevOrder,
            items: prevOrder.items.map((it) => ({
              ...it,
              photos: it.photos?.filter((p) => p.id !== deletedId),
              physicalGarments: it.physicalGarments?.map((pg) => ({
                ...pg,
                photos: pg.photos?.filter((p) => p.id !== deletedId),
              })),
            })),
          };
        });
        setOrderPhotos((prev) => prev.filter((p) => p.id !== deletedId));
        showSuccess('Photo Deleted', `Removed photo for ${target.garmentName}.`);
      }

      await fetchOrderData();
      onOrderUpdated?.();
    },
  });

  // Derive canonical status using shared contract
  const derivedStatus: OrderStatus = order
    ? deriveOrderStatus({
        items: order.items.map((item) => ({
          status: item.itemStatus,
        })),
        currentOrderStatus: order.status,
      })
    : OrderStatus.RECEIVED;

  const effectiveTotal = summary ? summary.totalAmount : order ? order.totalAmount : 0;
  const effectivePaid = summary ? summary.amountPaid : order ? order.amountPaid : 0;
  const effectiveDue = summary ? summary.amountDue : order ? order.amountDue : 0;
  const netEffectivePaid =
    summary?.effectivePaid ??
    order?.effectivePaid ??
    Math.max(0, effectivePaid - (order?.refundAmount || 0) - (order?.storeCreditAmount || 0));
  const pendingRefundAmount =
    summary?.refundableAmount ??
    (order ? calculatePendingRefundAmount(effectiveTotal, netEffectivePaid) : 0);

  const isOrderCancelled = derivedStatus === OrderStatus.CANCELLED;
  const isOrderDelivered = derivedStatus === OrderStatus.DELIVERED;
  const isOrderLocked = isOrderCancelled || isOrderDelivered;
  const normalizedRole = userRole?.toUpperCase();
  const isOwner = normalizedRole === Role.OWNER;
  const isAuthorizedToCancel = canRoleCancelOrder(userRole);
  const isInTransitCancelBlocked = order?.activeDeliveryStatus === DeliveryStatus.IN_TRANSIT;
  const hasCancellableItems =
    order?.items?.some((item) => {
      const resolved = resolveOrderItemQuantities(item);
      return !resolved.isCancelled && resolved.remainingCancellableQuantity > 0;
    }) ?? false;
  const canCancelOrderOrItems = canInitiateMobileOrderCancellation(order, userRole);

  const getStatusBadgeStyle = (status: OrderStatus) => {
    switch (status) {
      case OrderStatus.DELIVERED:
        return { label: 'Delivered', dot: '#15803d', pillText: '#15803d' };
      case OrderStatus.READY:
        return { label: 'Ready', dot: '#15803d', pillText: '#15803d' };
      case OrderStatus.OUT_FOR_DELIVERY:
        return { label: 'Out for Delivery', dot: '#6d28d9', pillText: '#6d28d9' };
      case OrderStatus.CANCELLED:
        return { label: 'Cancelled', dot: '#dc2626', pillText: '#dc2626' };
      case OrderStatus.PROCESSING:
      case OrderStatus.RECEIVED:
      default:
        return { label: 'In Process', dot: '#1e69f5', pillText: '#1e3a8a' };
    }
  };

  const statusBadge = getStatusBadgeStyle(derivedStatus);

  const getRelativeDueText = (dueDateStr?: string) => {
    if (!dueDateStr) return '';
    if (derivedStatus === OrderStatus.DELIVERED) return '(Delivered)';
    if (derivedStatus === OrderStatus.CANCELLED) return '(Cancelled)';
    try {
      const now = new Date();
      now.setHours(0, 0, 0, 0);
      const due = new Date(dueDateStr);
      due.setHours(0, 0, 0, 0);
      const diffTime = due.getTime() - now.getTime();
      const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));
      if (diffDays === 0) return '(Today)';
      if (diffDays === 1) return '(Tomorrow)';
      if (diffDays > 1) return `(${diffDays} days left)`;
      if (diffDays === -1) return '(1 day overdue)';
      return `(${Math.abs(diffDays)} days overdue)`;
    } catch {
      return '';
    }
  };

  const formatDateTime = (dateStr: string) => {
    try {
      const d = new Date(dateStr);
      const day = d.getDate();
      const monthNames = [
        'Jan',
        'Feb',
        'Mar',
        'Apr',
        'May',
        'Jun',
        'Jul',
        'Aug',
        'Sep',
        'Oct',
        'Nov',
        'Dec',
      ];
      let hours = d.getHours();
      const minutes = d.getMinutes().toString().padStart(2, '0');
      const ampm = hours >= 12 ? 'PM' : 'AM';
      hours = hours % 12 || 12;
      return `${day} ${monthNames[d.getMonth()]} ${d.getFullYear()}, ${hours}:${minutes} ${ampm}`;
    } catch {
      return '24 Oct 2026, 10:30 AM';
    }
  };

  const formatDateOnly = (dateStr: string) => {
    try {
      const d = new Date(dateStr);
      const day = d.getDate();
      const monthNames = [
        'Jan',
        'Feb',
        'Mar',
        'Apr',
        'May',
        'Jun',
        'Jul',
        'Aug',
        'Sep',
        'Oct',
        'Nov',
        'Dec',
      ];
      return `${day} ${monthNames[d.getMonth()]} ${d.getFullYear()}`;
    } catch {
      return '27 Oct 2026';
    }
  };

  const orderNumDisplay = order?.orderNumber.startsWith('#')
    ? order.orderNumber
    : order?.orderNumber.startsWith('GF-')
      ? `#${order.orderNumber}`
      : `#GF-${order?.orderNumber || '1024'}`;

  const handleCopyOrderNumber = () => {
    showInfo('Order Number Ready', `${orderNumDisplay} selected.`);
  };

  const getGarmentVectorIcon = (garmentName: string, isWeight?: boolean) => {
    if (isWeight) {
      return 'scale-bathroom';
    }
    const nameLower = (garmentName || '').toLowerCase();
    if (
      nameLower.includes('bag') ||
      nameLower.includes('backpack') ||
      nameLower.includes('purse') ||
      nameLower.includes('tote')
    ) {
      return 'bag-personal-outline';
    }
    if (
      nameLower.includes('shoe') ||
      nameLower.includes('sneaker') ||
      nameLower.includes('boot') ||
      nameLower.includes('footwear')
    ) {
      return 'shoe-sneaker';
    }
    if (
      nameLower.includes('bed') ||
      nameLower.includes('sheet') ||
      nameLower.includes('blanket') ||
      nameLower.includes('quilt') ||
      nameLower.includes('curtain') ||
      nameLower.includes('comforter') ||
      nameLower.includes('linen')
    ) {
      return 'bed-outline';
    }
    if (
      nameLower.includes('suit') ||
      nameLower.includes('blazer') ||
      nameLower.includes('coat') ||
      nameLower.includes('jacket') ||
      nameLower.includes('tuxedo')
    ) {
      return 'tie';
    }
    if (
      nameLower.includes('pant') ||
      nameLower.includes('trouser') ||
      nameLower.includes('jean') ||
      nameLower.includes('short')
    ) {
      return 'hanger';
    }
    if (
      nameLower.includes('saree') ||
      nameLower.includes('sari') ||
      nameLower.includes('dress') ||
      nameLower.includes('kurta') ||
      nameLower.includes('skirt') ||
      nameLower.includes('gown')
    ) {
      return 'hanger';
    }
    return 'tshirt-crew-outline';
  };

  const totalGarments = order?.items
    ? order.items.reduce(
        (s, it) => s + (it.physicalGarments?.filter((g) => !g.isCancelled).length || 0),
        0,
      )
    : 0;
  const readyGarments = order?.items
    ? order.items.reduce(
        (s, it) =>
          s +
          (it.physicalGarments?.filter(
            (g) =>
              !g.isCancelled && (Boolean(g.isReady) || Boolean(g.isDelivered) || isOrderDelivered),
          ).length || 0),
        0,
      )
    : 0;

  return (
    <Modal visible={visible} animationType="slide" transparent={false} onRequestClose={onClose}>
      <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.surface }]}>
        <View style={[styles.container, { backgroundColor: colors.background }]}>
          {/* Header Bar matching Reference: Arrow Back, Order Details, Three Dots */}
          <View
            style={[
              styles.header,
              { backgroundColor: colors.surface, borderBottomColor: colors.border },
            ]}
          >
            <TouchableOpacity
              onPress={onClose}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              style={styles.headerIconBtn}
              accessible={true}
              accessibilityLabel="Navigate Back"
            >
              <IonIcon name="arrow-back" size={24} color={colors.textPrimary} />
            </TouchableOpacity>

            <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>Order Details</Text>

            <TouchableOpacity
              onPress={() => {
                const actions: Array<{
                  label: string;
                  variant?: 'primary' | 'secondary' | 'destructive';
                  onPress?: () => void;
                }> = [{ label: 'Refresh', variant: 'secondary', onPress: handleRefresh }];

                if (!isOrderCancelled && effectiveDue > 0) {
                  actions.push({
                    label: 'Collect Payment',
                    variant: 'primary',
                    onPress: () => setPaymentModalVisible(true),
                  });
                }

                if (canCancelOrderOrItems) {
                  actions.push({
                    label: 'Cancel Order / Items',
                    variant: 'destructive',
                    onPress: () => setCancellationModalVisible(true),
                  });
                }

                if (isOwner && pendingRefundAmount > 0) {
                  actions.push({
                    label: 'Record Refund / Credit',
                    variant: 'primary',
                    onPress: () => setAdjustmentModalVisible(true),
                  });
                }

                actions.push({ label: 'Close', variant: 'secondary' });

                showConfirm({
                  title: 'Order Actions',
                  message: 'Select an action for this order:',
                  actions,
                });
              }}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              style={styles.headerIconBtn}
              accessible={true}
              accessibilityLabel="Order Options Menu"
            >
              <IonIcon name="ellipsis-vertical" size={22} color={colors.textPrimary} />
            </TouchableOpacity>
          </View>

          {loading ? (
            <View style={styles.centerBox}>
              <ActivityIndicator size="large" color={colors.primary} />
              <Text style={[styles.centerText, { color: colors.textSecondary }]}>
                Loading order details...
              </Text>
            </View>
          ) : error ? (
            <View style={styles.centerBox}>
              <IonIcon name="alert-circle" size={40} color={colors.error} />
              <Text style={styles.errorText}>{error}</Text>
              <TouchableOpacity
                style={[styles.retryBtn, { backgroundColor: colors.primary }]}
                onPress={fetchOrderData}
              >
                <Text style={styles.retryBtnText}>Retry</Text>
              </TouchableOpacity>
            </View>
          ) : order ? (
            <View style={{ flex: 1, justifyContent: 'space-between' }}>
              <ScrollView
                contentContainerStyle={styles.scrollContent}
                showsVerticalScrollIndicator={false}
              >
                {/* Unified Order Information Card matching Target Design */}
                <View
                  style={[
                    styles.unifiedOrderCard,
                    { backgroundColor: colors.surface, borderColor: colors.border },
                  ]}
                >
                  {/* Top Royal Blue Banner */}
                  <View style={styles.topBlueBanner}>
                    <View style={styles.orderNumberGroup}>
                      <Text style={styles.orderNumBannerLabel}>Order Number</Text>
                      <View style={styles.orderNumRow}>
                        <Text style={styles.orderNumBannerValue}>{orderNumDisplay}</Text>
                        <TouchableOpacity
                          onPress={handleCopyOrderNumber}
                          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                          style={styles.copyBtn}
                          accessible={true}
                          accessibilityLabel="Copy Order Number"
                        >
                          <IonIcon name="copy-outline" size={17} color="#FFFFFF" />
                        </TouchableOpacity>
                      </View>
                    </View>

                    {/* Subtle Vertical Divider */}
                    <View style={styles.bannerDivider} />

                    {/* Status Pill with Dot */}
                    <View style={styles.bannerStatusPill}>
                      <View style={[styles.statusDot, { backgroundColor: statusBadge.dot }]} />
                      <Text style={[styles.bannerStatusPillText, { color: statusBadge.pillText }]}>
                        {statusBadge.label}
                      </Text>
                    </View>
                  </View>

                  {/* Card Content Surface (Customer Info & Date Grid) */}
                  <View style={styles.cardContentBody}>
                    {/* Customer Row */}
                    <TouchableOpacity
                      style={styles.customerRow}
                      activeOpacity={0.7}
                      onPress={() => {
                        const codeLabel = formatCustomerCode({
                          customerCode: order.customerCode,
                          id: order.customerId,
                        });
                        showInfo(
                          order.customerName || 'Customer Details',
                          `Phone: ${order.customerPhone ? `+91 ${order.customerPhone.replace(/^\+?91/, '')}` : 'Not provided'}${codeLabel ? ` • ID: ${codeLabel}` : ''}`,
                        );
                      }}
                      accessible={true}
                      accessibilityLabel="View Customer Details"
                    >
                      <View
                        style={[
                          styles.customerAvatarCircle,
                          { backgroundColor: isDark ? colors.surfaceSecondary : '#DDEBFF' },
                        ]}
                      >
                        <Text style={[styles.customerAvatarText, { color: '#1E69F5' }]}>
                          {order.customerName
                            ? order.customerName
                                .trim()
                                .split(/\s+/)
                                .slice(0, 2)
                                .map((p) => p[0]?.toUpperCase())
                                .join('')
                            : 'CU'}
                        </Text>
                      </View>

                      <View style={styles.customerMetaColumn}>
                        <Text
                          style={[styles.customerName, { color: colors.textPrimary }]}
                          numberOfLines={1}
                          ellipsizeMode="tail"
                        >
                          {order.customerName}
                        </Text>
                        <View style={styles.customerDetailRow}>
                          <IonIcon
                            name="call"
                            size={13}
                            color={colors.textSecondary}
                            style={{ marginRight: 5 }}
                          />
                          <Text
                            style={[styles.customerDetailText, { color: colors.textSecondary }]}
                            numberOfLines={1}
                            ellipsizeMode="tail"
                          >
                            +91{' '}
                            {order.customerPhone ? order.customerPhone.replace(/^\+?91/, '') : ''}
                          </Text>
                        </View>
                        <View style={styles.customerDetailRow}>
                          <IonIcon
                            name="card-outline"
                            size={13}
                            color={colors.textSecondary}
                            style={{ marginRight: 5 }}
                          />
                          <Text
                            style={[styles.customerDetailText, { color: colors.textSecondary }]}
                            numberOfLines={1}
                            ellipsizeMode="tail"
                          >
                            {formatCustomerCode({
                              customerCode: order.customerCode,
                              id: order.customerId,
                            })
                              ? `ID: ${formatCustomerCode({
                                  customerCode: order.customerCode,
                                  id: order.customerId,
                                })}`
                              : 'Registered Customer'}
                          </Text>
                        </View>
                      </View>

                      <IonIcon name="chevron-forward" size={18} color={colors.textMuted} />
                    </TouchableOpacity>

                    {/* Dates Grid (Created On & Due Date side-by-side) */}
                    <View style={styles.datesGrid}>
                      <View
                        style={[
                          styles.dateBox,
                          {
                            backgroundColor: isDark ? colors.surfaceSecondary : '#F8FAFC',
                            borderColor: colors.border,
                          },
                        ]}
                      >
                        <View style={styles.dateLabelRow}>
                          <View
                            style={[
                              styles.calendarIconSquare,
                              { backgroundColor: isDark ? colors.surface : '#EBF3FF' },
                            ]}
                          >
                            <IonIcon name="calendar-outline" size={14} color="#1E69F5" />
                          </View>
                          <Text style={[styles.dateBoxLabel, { color: colors.textSecondary }]}>
                            Created On
                          </Text>
                        </View>
                        <Text style={[styles.dateBoxValue, { color: colors.textPrimary }]}>
                          {formatDateTime(order.orderDate)}
                        </Text>
                        <Text
                          style={[styles.dateBoxSubtext, { color: colors.textSecondary }]}
                          testID="mobile-order-created-by"
                        >
                          {order.createdByName
                            ? `by ${order.createdByName}`
                            : 'Creator: Not recorded'}
                        </Text>
                      </View>

                      <View
                        style={[
                          styles.dateBox,
                          {
                            backgroundColor: isDark ? colors.surfaceSecondary : '#F8FAFC',
                            borderColor: colors.border,
                          },
                        ]}
                      >
                        <View style={styles.dateLabelRow}>
                          <View
                            style={[
                              styles.calendarIconSquare,
                              { backgroundColor: isDark ? colors.surface : '#EBF3FF' },
                            ]}
                          >
                            <IonIcon name="calendar-outline" size={14} color="#1E69F5" />
                          </View>
                          <Text style={[styles.dateBoxLabel, { color: colors.textSecondary }]}>
                            Due Date
                          </Text>
                        </View>
                        <Text style={[styles.dateBoxValue, { color: colors.textPrimary }]}>
                          {formatDateOnly(order.effectiveDueDate)}
                        </Text>
                        <Text
                          style={{
                            fontSize: 10,
                            fontWeight: '700',
                            color: order.dueDateMode === 'MANUAL' ? '#B45309' : '#1E69F5',
                            marginTop: 2,
                          }}
                        >
                          {order.dueDateMode === 'MANUAL' ? 'MANUAL' : 'AUTO'}
                        </Text>
                        <Text
                          style={[
                            styles.dateBoxDueStatus,
                            {
                              color:
                                derivedStatus === OrderStatus.DELIVERED
                                  ? '#15803d'
                                  : derivedStatus === OrderStatus.CANCELLED
                                    ? colors.textMuted
                                    : getRelativeDueText(order.effectiveDueDate).includes('overdue')
                                      ? colors.error
                                      : '#1E69F5',
                            },
                          ]}
                        >
                          {getRelativeDueText(order.effectiveDueDate)}
                        </Text>
                      </View>
                    </View>
                  </View>
                </View>

                {/* Order Cancelled Banner */}
                {isOrderCancelled ? (
                  <View style={styles.cancelledBanner}>
                    <IonIcon
                      name="close-circle"
                      size={20}
                      color="#B91C1C"
                      style={{ marginTop: 1 }}
                    />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.cancelledBannerTitle}>Order Cancelled</Text>
                      <Text style={styles.cancelledBannerBody}>
                        {order.cancellationReason
                          ? `Reason: ${order.cancellationReason}`
                          : order.cancellations && order.cancellations[0]?.reason
                            ? `Reason: ${order.cancellations[0].reason}`
                            : 'This order has been cancelled and locked.'}
                      </Text>
                      {order.cancelledAt ? (
                        <Text style={styles.cancelledBannerMeta}>
                          {formatDateTime(order.cancelledAt)}
                        </Text>
                      ) : null}
                    </View>
                  </View>
                ) : null}

                {/* IN_TRANSIT Delivery Cancellation Block Banner */}
                {isAuthorizedToCancel &&
                hasCancellableItems &&
                isInTransitCancelBlocked &&
                !isOrderLocked ? (
                  <View style={styles.warningBanner}>
                    <IonIcon name="warning" size={18} color="#B45309" style={{ marginTop: 1 }} />
                    <Text style={styles.warningBannerText}>
                      Cancellation is disabled while an active delivery is IN_TRANSIT. Resolve the
                      active delivery before cancelling items.
                    </Text>
                  </View>
                ) : null}

                {/* Segmented Tabs Control matching Target Design */}
                <View style={styles.tabBar}>
                  <TouchableOpacity
                    style={[
                      styles.tabItem,
                      activeTab === 'ITEMS'
                        ? styles.tabItemActive
                        : [
                            styles.tabItemInactive,
                            { backgroundColor: colors.surface, borderColor: colors.border },
                          ],
                    ]}
                    onPress={() => setActiveTab('ITEMS')}
                    activeOpacity={0.7}
                    accessible={true}
                    accessibilityLabel={`Items Tab (${order.items.length})`}
                  >
                    <MciIcon
                      name="layers-outline"
                      size={16}
                      color={activeTab === 'ITEMS' ? '#FFFFFF' : colors.textSecondary}
                    />
                    <Text
                      style={[
                        styles.tabItemText,
                        activeTab === 'ITEMS'
                          ? styles.tabItemTextActive
                          : { color: colors.textSecondary },
                      ]}
                    >
                      Items ({order.items.length})
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.tabItem,
                      activeTab === 'PHOTOS'
                        ? styles.tabItemActive
                        : [
                            styles.tabItemInactive,
                            { backgroundColor: colors.surface, borderColor: colors.border },
                          ],
                    ]}
                    onPress={() => setActiveTab('PHOTOS')}
                    activeOpacity={0.7}
                    accessible={true}
                    accessibilityLabel={`Photos Tab (${orderPhotos.length})`}
                  >
                    <IonIcon
                      name="image-outline"
                      size={16}
                      color={activeTab === 'PHOTOS' ? '#FFFFFF' : colors.textSecondary}
                    />
                    <Text
                      style={[
                        styles.tabItemText,
                        activeTab === 'PHOTOS'
                          ? styles.tabItemTextActive
                          : { color: colors.textSecondary },
                      ]}
                    >
                      Photos ({orderPhotos.length})
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.tabItem,
                      activeTab === 'HISTORY'
                        ? styles.tabItemActive
                        : [
                            styles.tabItemInactive,
                            { backgroundColor: colors.surface, borderColor: colors.border },
                          ],
                    ]}
                    onPress={() => setActiveTab('HISTORY')}
                    activeOpacity={0.7}
                    accessible={true}
                    accessibilityLabel="History Tab"
                  >
                    <IonIcon
                      name="time-outline"
                      size={16}
                      color={activeTab === 'HISTORY' ? '#FFFFFF' : colors.textSecondary}
                    />
                    <Text
                      style={[
                        styles.tabItemText,
                        activeTab === 'HISTORY'
                          ? styles.tabItemTextActive
                          : { color: colors.textSecondary },
                      ]}
                    >
                      History
                    </Text>
                  </TouchableOpacity>
                </View>

                {/* Tab Content 1: Items */}
                {activeTab === 'ITEMS' ? (
                  <View style={styles.itemsListContainer}>
                    {order.items.map((item) => {
                      const quantities = resolveOrderItemQuantities(item);
                      const isWeight = quantities.isWeightBased;
                      const isItemCancelled = quantities.isCancelled;
                      const isPartiallyCancelled =
                        !isItemCancelled && quantities.cancelledQuantity > 0;
                      const itemPhotos = getItemPhotos(item);
                      const maxThumbnails = 3;
                      const visibleThumbnails = itemPhotos.slice(0, maxThumbnails);
                      const extraPhotosCount = Math.max(0, itemPhotos.length - maxThumbnails);
                      const isExpanded = !collapsedItemIds[item.id];
                      const iconName = getGarmentVectorIcon(item.garmentName, isWeight);

                      return (
                        <View
                          key={item.id}
                          style={[
                            styles.itemRowCard,
                            {
                              backgroundColor: isItemCancelled
                                ? isDark
                                  ? 'rgba(220,38,38,0.08)'
                                  : '#FEF2F2'
                                : colors.surface,
                              borderColor: isItemCancelled ? '#FECACA' : colors.border,
                              opacity: isItemCancelled ? 0.78 : 1,
                            },
                          ]}
                        >
                          <TouchableOpacity
                            style={styles.itemMainRow}
                            onPress={() => toggleItemExpanded(item.id)}
                            activeOpacity={0.7}
                            accessible={true}
                            accessibilityLabel={`${item.garmentName}, tap to ${isExpanded ? 'collapse' : 'expand'}`}
                          >
                            <View
                              style={[
                                styles.garmentIconBox,
                                {
                                  backgroundColor: isItemCancelled
                                    ? '#FEE2E2'
                                    : isDark
                                      ? colors.surfaceSecondary
                                      : '#EBF3FF',
                                },
                              ]}
                            >
                              <MciIcon
                                name={iconName}
                                size={22}
                                color={isItemCancelled ? '#DC2626' : '#1E69F5'}
                              />
                            </View>

                            <View style={{ flex: 1, paddingHorizontal: 12 }}>
                              <View
                                style={{
                                  flexDirection: 'row',
                                  alignItems: 'center',
                                  gap: 6,
                                  flexWrap: 'wrap',
                                }}
                              >
                                <Text
                                  style={[
                                    styles.itemGarmentName,
                                    {
                                      color: isItemCancelled ? '#991B1B' : colors.textPrimary,
                                      textDecorationLine: isItemCancelled ? 'line-through' : 'none',
                                    },
                                  ]}
                                >
                                  {item.garmentName}
                                </Text>
                                {isItemCancelled ? (
                                  <View style={styles.itemCancelledBadge}>
                                    <Text style={styles.itemCancelledBadgeText}>CANCELLED</Text>
                                  </View>
                                ) : isPartiallyCancelled ? (
                                  <View style={styles.itemPartialCancelBadge}>
                                    <Text style={styles.itemPartialCancelBadgeText}>
                                      PARTIAL CANCEL
                                    </Text>
                                  </View>
                                ) : null}
                              </View>
                              <Text
                                style={[styles.itemServiceName, { color: colors.textSecondary }]}
                              >
                                {(
                                  (item as any).serviceName ||
                                  item.serviceType ||
                                  'DRY_CLEAN'
                                ).toUpperCase()}{' '}
                                •{' '}
                                {isWeight
                                  ? `${item.weight} kg (${item.quantity} pcs in bag)`
                                  : isItemCancelled
                                    ? `Cancelled (${quantities.cancelledQuantity} pc${quantities.cancelledQuantity > 1 ? 's' : ''})`
                                    : isPartiallyCancelled
                                      ? `${quantities.activeQuantity} active • ${quantities.cancelledQuantity} cancelled`
                                      : `${quantities.activeQuantity} pc${quantities.activeQuantity > 1 ? 's' : ''}`}
                              </Text>
                            </View>

                            <View style={styles.itemPriceChevronGroup}>
                              <Text
                                style={[
                                  styles.itemPrice,
                                  {
                                    color: isItemCancelled ? '#DC2626' : colors.textPrimary,
                                    textDecorationLine: isItemCancelled ? 'line-through' : 'none',
                                  },
                                ]}
                              >
                                ₹ {item.lineTotal.toFixed(0)}
                              </Text>
                              <IonIcon
                                name={isExpanded ? 'chevron-up' : 'chevron-down'}
                                size={18}
                                color={colors.textSecondary}
                              />
                            </View>
                          </TouchableOpacity>

                          {/* Expanded Photo Preview Strip */}
                          {isExpanded && (
                            <View
                              style={[
                                styles.itemPhotoStripContainer,
                                { borderTopColor: colors.border },
                              ]}
                            >
                              {itemPhotos.length > 0 ? (
                                <View style={styles.photoStripWithViewAllRow}>
                                  <View style={styles.itemThumbnailsRow}>
                                    {visibleThumbnails.map((photo, phIdx) => {
                                      const fullUrl = resolvePhotoUrl(photo.url);
                                      return (
                                        <TouchableOpacity
                                          key={photo.id || phIdx}
                                          style={[
                                            styles.compactThumbBtn,
                                            { borderColor: colors.border },
                                          ]}
                                          onPress={() =>
                                            openLightbox(
                                              itemPhotos.map((p) => p.url),
                                              phIdx,
                                            )
                                          }
                                          accessible={true}
                                          accessibilityLabel={`View photo ${phIdx + 1} for ${item.garmentName}`}
                                          activeOpacity={0.8}
                                        >
                                          <Image
                                            source={{ uri: fullUrl }}
                                            style={styles.compactThumbImage}
                                            resizeMode="cover"
                                          />
                                        </TouchableOpacity>
                                      );
                                    })}

                                    {extraPhotosCount > 0 ? (
                                      <TouchableOpacity
                                        style={styles.compactExtraBadgeBtn}
                                        onPress={() =>
                                          openLightbox(
                                            itemPhotos.map((p) => p.url),
                                            maxThumbnails,
                                          )
                                        }
                                        accessible={true}
                                        accessibilityLabel={`View ${extraPhotosCount} more photos`}
                                        activeOpacity={0.8}
                                      >
                                        <Text style={styles.compactExtraBadgeText}>
                                          +{extraPhotosCount}
                                        </Text>
                                      </TouchableOpacity>
                                    ) : null}
                                  </View>

                                  <TouchableOpacity
                                    style={styles.compactViewAllLink}
                                    onPress={() => setActiveTab('PHOTOS')}
                                    accessible={true}
                                    accessibilityLabel="Manage garment photos in Photos tab"
                                  >
                                    <Text style={[styles.compactViewAllText, { color: '#1E69F5' }]}>
                                      {itemPhotos.length} photo{itemPhotos.length > 1 ? 's' : ''} •
                                      Manage in Photos →
                                    </Text>
                                  </TouchableOpacity>
                                </View>
                              ) : item.physicalGarments && item.physicalGarments.length > 0 ? (
                                <View style={styles.noPhotosRow}>
                                  <Text style={[styles.noPhotosLabel, { color: colors.textMuted }]}>
                                    {isItemCancelled || isOrderLocked
                                      ? 'Photos locked'
                                      : 'Attach per-garment photos in Checklist below or Photos tab'}
                                  </Text>
                                </View>
                              ) : !isItemCancelled && !isOrderLocked ? (
                                <GarmentPhotoCapture
                                  target={{
                                    mode: 'SERVER',
                                    orderId: order.id,
                                    orderItemId: item.id,
                                    garmentName: item.garmentName,
                                    branchStoreId: order.storeId,
                                    photoType: PhotoType.FRONT,
                                  }}
                                  photos={[]}
                                  controller={photoController}
                                  displayName={item.garmentName}
                                  compact={true}
                                  hideHeader={true}
                                  resolveImageUri={resolvePhotoUrl}
                                  onPreviewPhotos={openLightbox}
                                />
                              ) : (
                                <View style={styles.noPhotosRow}>
                                  <Text style={[styles.noPhotosLabel, { color: colors.textMuted }]}>
                                    Photos locked
                                  </Text>
                                </View>
                              )}
                            </View>
                          )}
                        </View>
                      );
                    })}

                    {/* Garment Readiness Checklist Card matching Target Design */}
                    {order.items.some(
                      (i) => i.physicalGarments && i.physicalGarments.length > 0,
                    ) ? (
                      <View
                        style={[
                          styles.garmentChecklistCard,
                          { backgroundColor: colors.surface, borderColor: colors.border },
                        ]}
                      >
                        <View style={styles.checklistHeaderRow}>
                          <View style={styles.checklistTitleGroup}>
                            <IonIcon name="checkbox" size={20} color="#1E69F5" />
                            <Text style={[styles.checklistTitle, { color: colors.textPrimary }]}>
                              Garment Readiness Checklist
                            </Text>
                          </View>
                          <View
                            style={[
                              styles.checklistBadgePill,
                              {
                                backgroundColor:
                                  isOrderCancelled || totalGarments === 0
                                    ? '#FEE2E2'
                                    : readyGarments === totalGarments
                                      ? '#DCFCE7'
                                      : '#EBF3FF',
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.checklistBadgeText,
                                {
                                  color:
                                    isOrderCancelled || totalGarments === 0
                                      ? '#B91C1C'
                                      : readyGarments === totalGarments
                                        ? '#15803D'
                                        : '#1E69F5',
                                },
                              ]}
                            >
                              {isOrderCancelled || totalGarments === 0
                                ? 'Cancelled'
                                : `${readyGarments} / ${totalGarments} Ready`}
                            </Text>
                          </View>
                        </View>

                        {(() => {
                          const garmentPhotoRequired = isGarmentPhotoRequiredForOrder(order);
                          return order.items.map((item) =>
                            item.physicalGarments?.map((g) => {
                              const pgPhotos = getGarmentPhotos(g.id, item, g);
                              const hasValidPhoto = pgPhotos.length > 0;
                              const isPgCancelled =
                                Boolean(g.isCancelled) ||
                                item.itemStatus === ItemStatus.CANCELLED ||
                                isOrderCancelled;
                              const needsPhotoBeforeReady =
                                garmentPhotoRequired &&
                                !isPgCancelled &&
                                !isOrderLocked &&
                                !Boolean(g.isDelivered) &&
                                !Boolean(g.isReady) &&
                                !hasValidPhoto;
                              const isOperatingThisGarment = operatingGarmentId === g.id;
                              const isToggleDisabled =
                                isPgCancelled ||
                                isOrderLocked ||
                                Boolean(g.isDelivered) ||
                                isOperatingThisGarment;
                              const garmentLabel = `${item.garmentName} #${g.unitNumber}`;
                              const garmentTarget = {
                                mode: 'SERVER' as const,
                                orderId: order.id,
                                orderItemId: item.id,
                                physicalGarmentId: g.id,
                                garmentName: garmentLabel,
                                unitNumber: g.unitNumber,
                                tagId: g.tagId || null,
                                branchStoreId: order.storeId,
                                photoType: PhotoType.FRONT,
                              };

                              return (
                                <View
                                  key={g.id}
                                  style={[
                                    styles.garmentCheckBlock,
                                    {
                                      borderBottomColor: colors.border,
                                      opacity: isPgCancelled ? 0.65 : 1,
                                    },
                                  ]}
                                >
                                  <TouchableOpacity
                                    style={styles.garmentCheckRowInner}
                                    onPress={() => {
                                      if (needsPhotoBeforeReady) {
                                        showWarning(
                                          `Photo Required for ${garmentLabel}`,
                                          `Add a photo for ${garmentLabel} below before marking it Ready.`,
                                        );
                                        return;
                                      }
                                      handleToggleGarmentReady(item.id, g.id, g.isReady);
                                    }}
                                    disabled={isToggleDisabled}
                                    activeOpacity={0.7}
                                    accessible={true}
                                    accessibilityLabel={`Toggle readiness for ${garmentLabel}`}
                                  >
                                    {isOperatingThisGarment ? (
                                      <ActivityIndicator size="small" color="#1E69F5" />
                                    ) : isPgCancelled ? (
                                      <IonIcon name="close-circle" size={22} color="#DC2626" />
                                    ) : Boolean(g.isReady) ||
                                      Boolean(g.isDelivered) ||
                                      isOrderDelivered ? (
                                      <IonIcon name="checkmark-circle" size={22} color="#10B981" />
                                    ) : (
                                      <IonIcon
                                        name="square-outline"
                                        size={22}
                                        color={needsPhotoBeforeReady ? '#D97706' : '#94A3B8'}
                                      />
                                    )}

                                    <View style={{ flex: 1 }}>
                                      <Text
                                        style={[
                                          styles.garmentCheckText,
                                          {
                                            color: isPgCancelled ? '#991B1B' : colors.textPrimary,
                                            textDecorationLine: isPgCancelled
                                              ? 'line-through'
                                              : 'none',
                                          },
                                        ]}
                                        numberOfLines={1}
                                        ellipsizeMode="tail"
                                      >
                                        {garmentLabel} {g.tagId ? `(Tag: ${g.tagId})` : ''}
                                      </Text>
                                      {!isPgCancelled && !g.isDelivered && !isOrderDelivered ? (
                                        needsPhotoBeforeReady ? (
                                          <Text style={styles.missingPhotoHintText}>
                                            Photo missing for {garmentLabel}
                                          </Text>
                                        ) : hasValidPhoto ? (
                                          <Text style={styles.hasPhotoHintText}>
                                            {pgPhotos.length} garment photo
                                            {pgPhotos.length > 1 ? 's' : ''} ✓
                                          </Text>
                                        ) : null
                                      ) : null}
                                    </View>

                                    <View
                                      style={[
                                        styles.garmentStatusPill,
                                        isPgCancelled
                                          ? styles.statusPillCancelled
                                          : Boolean(g.isDelivered) || isOrderDelivered
                                            ? styles.statusPillDelivered
                                            : g.isReady
                                              ? styles.statusPillReady
                                              : styles.statusPillWaiting,
                                      ]}
                                    >
                                      <Text
                                        style={[
                                          styles.garmentStatusLabel,
                                          isPgCancelled
                                            ? styles.statusCancelled
                                            : Boolean(g.isDelivered) || isOrderDelivered
                                              ? styles.statusDelivered
                                              : g.isReady
                                                ? styles.statusReady
                                                : styles.statusWaiting,
                                        ]}
                                      >
                                        {isPgCancelled
                                          ? 'Cancelled'
                                          : Boolean(g.isDelivered) || isOrderDelivered
                                            ? 'Delivered'
                                            : g.isReady
                                              ? 'Ready'
                                              : 'In Processing'}
                                      </Text>
                                    </View>
                                  </TouchableOpacity>

                                  {!isPgCancelled && !g.isDelivered && !isOrderLocked ? (
                                    <GarmentPhotoCapture
                                      target={garmentTarget}
                                      photos={pgPhotos}
                                      controller={photoController}
                                      displayName={garmentLabel}
                                      tagId={g.tagId || null}
                                      compact={true}
                                      hideHeader={true}
                                      resolveImageUri={resolvePhotoUrl}
                                      onPreviewPhotos={openLightbox}
                                    />
                                  ) : hasValidPhoto ? (
                                    <GarmentPhotoCapture
                                      target={garmentTarget}
                                      photos={pgPhotos}
                                      controller={photoController}
                                      displayName={garmentLabel}
                                      tagId={g.tagId || null}
                                      disabled={true}
                                      compact={true}
                                      hideHeader={true}
                                      resolveImageUri={resolvePhotoUrl}
                                      onPreviewPhotos={openLightbox}
                                    />
                                  ) : null}
                                </View>
                              );
                            }),
                          );
                        })()}
                      </View>
                    ) : null}

                    {/* Payment Summary Card matching Target Design */}
                    <View
                      style={[
                        styles.paymentSummaryCard,
                        { backgroundColor: colors.surface, borderColor: colors.border },
                      ]}
                    >
                      <View style={styles.paymentSummaryHeaderRow}>
                        <IonIcon name="card" size={18} color="#1E69F5" />
                        <Text style={[styles.paymentSummaryTitle, { color: colors.textPrimary }]}>
                          Payment Summary
                        </Text>
                      </View>

                      <View style={styles.summaryRow}>
                        <Text style={[styles.summaryLabel, { color: colors.textSecondary }]}>
                          {isOrderCancelled ||
                          (order.cancellations && order.cancellations.length > 0)
                            ? 'Revised Order Total'
                            : 'Total Amount'}
                        </Text>
                        <Text style={[styles.summaryVal, { color: colors.textPrimary }]}>
                          ₹ {effectiveTotal.toFixed(2)}
                        </Text>
                      </View>

                      <View style={styles.summaryRow}>
                        <Text style={[styles.summaryLabel, { color: colors.textSecondary }]}>
                          Amount Paid
                        </Text>
                        <Text style={[styles.summaryVal, { color: '#16A34A' }]}>
                          ₹ {effectivePaid.toFixed(2)}
                        </Text>
                      </View>

                      {(order.refundAmount || 0) > 0 ? (
                        <View style={styles.summaryRow}>
                          <Text style={[styles.summaryLabel, { color: colors.textSecondary }]}>
                            Refunded
                          </Text>
                          <Text style={[styles.summaryVal, { color: '#D97706' }]}>
                            -₹ {(order.refundAmount || 0).toFixed(2)}
                          </Text>
                        </View>
                      ) : null}

                      {(order.storeCreditAmount || 0) > 0 ? (
                        <View style={styles.summaryRow}>
                          <Text style={[styles.summaryLabel, { color: colors.textSecondary }]}>
                            Store Credit Issued
                          </Text>
                          <Text style={[styles.summaryVal, { color: '#1E69F5' }]}>
                            -₹ {(order.storeCreditAmount || 0).toFixed(2)}
                          </Text>
                        </View>
                      ) : null}

                      {/* Highlighted Balance Due Box with Left Blue Accent Bar */}
                      <View
                        style={[
                          styles.balanceDueHighlightBox,
                          {
                            backgroundColor: isDark ? colors.surfaceSecondary : '#F0F6FF',
                            borderColor: isDark ? colors.border : '#DBEAFE',
                          },
                        ]}
                      >
                        <View style={styles.balanceDueLeftGroup}>
                          <View style={styles.balanceDueBlueBar} />
                          <Text
                            style={[
                              styles.summaryDueLabel,
                              { color: isDark ? colors.textPrimary : '#1E3A8A' },
                            ]}
                          >
                            Balance Due
                          </Text>
                        </View>
                        <Text style={[styles.summaryDueVal, { color: '#1E69F5' }]}>
                          ₹ {effectiveDue.toFixed(2)}
                        </Text>
                      </View>

                      {pendingRefundAmount > 0 ? (
                        <View style={styles.pendingRefundCard}>
                          <View style={styles.pendingRefundHeader}>
                            <IonIcon name="alert-circle" size={18} color="#B45309" />
                            <Text style={styles.pendingRefundTitle}>
                              Refund Due — Pending: ₹{pendingRefundAmount.toFixed(2)}
                            </Text>
                          </View>
                          <Text style={styles.pendingRefundSub}>
                            {isOwner
                              ? 'Excess paid after cancellation awaits Owner settlement as a refund or store credit.'
                              : 'Refunds are not processed automatically. Only a Store Owner can authorize refunds or store credit adjustments.'}
                          </Text>
                          {isOwner ? (
                            <TouchableOpacity
                              onPress={() => setAdjustmentModalVisible(true)}
                              style={styles.adjustmentBtn}
                              accessible={true}
                              accessibilityLabel="Record Refund or Store Credit"
                            >
                              <Text style={styles.adjustmentBtnText}>
                                Financial Adjustment (₹{pendingRefundAmount.toFixed(2)})
                              </Text>
                            </TouchableOpacity>
                          ) : null}
                        </View>
                      ) : null}
                    </View>

                    {canCancelOrderOrItems ? (
                      <TouchableOpacity
                        onPress={() => setCancellationModalVisible(true)}
                        style={styles.cancelOrderOutlineBtn}
                        accessible={true}
                        accessibilityLabel="Cancel Order or Items"
                      >
                        <IonIcon name="close-circle-outline" size={18} color="#DC2626" />
                        <Text style={styles.cancelOrderOutlineBtnText}>Cancel Order / Items</Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                ) : activeTab === 'PHOTOS' ? (
                  /* Tab Content 2: Photos (One slot per physical garment) */
                  <View
                    style={[
                      styles.photosTabContainer,
                      { backgroundColor: colors.surface, borderColor: colors.border },
                    ]}
                  >
                    <View style={styles.photosTabHeaderRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.photosTabTitle, { color: colors.textPrimary }]}>
                          Garment Photos
                        </Text>
                        <Text style={[styles.photosTabSubtitle, { color: colors.textSecondary }]}>
                          {orderPhotos.length} photo(s) recorded across physical garments
                        </Text>
                      </View>
                    </View>

                    {(() => {
                      const garmentPhotoRequired = isGarmentPhotoRequiredForOrder(order);
                      const renderedPhotoIds = new Set<string>();
                      const slots: React.ReactNode[] = [];

                      for (const item of order.items) {
                        const isItemCancelled =
                          item.itemStatus === ItemStatus.CANCELLED || isOrderCancelled;
                        const pgs = item.physicalGarments || [];

                        if (pgs.length > 0) {
                          for (const g of pgs) {
                            const pgPhotos = getGarmentPhotos(g.id, item, g);
                            pgPhotos.forEach((p) => {
                              if (p.id) renderedPhotoIds.add(p.id);
                            });
                            const isPgCancelled = Boolean(g.isCancelled) || isItemCancelled;
                            const isSlotDisabled =
                              isPgCancelled || isOrderLocked || Boolean(g.isDelivered);
                            const label = `${item.garmentName} #${g.unitNumber}`;
                            const needsPhoto =
                              garmentPhotoRequired &&
                              !isSlotDisabled &&
                              !g.isReady &&
                              pgPhotos.length === 0;

                            slots.push(
                              <GarmentPhotoCapture
                                key={g.id}
                                target={{
                                  mode: 'SERVER',
                                  orderId: order.id,
                                  orderItemId: item.id,
                                  physicalGarmentId: g.id,
                                  garmentName: label,
                                  unitNumber: g.unitNumber,
                                  tagId: g.tagId || null,
                                  branchStoreId: order.storeId,
                                  photoType: PhotoType.FRONT,
                                }}
                                photos={pgPhotos}
                                controller={photoController}
                                displayName={label}
                                tagId={g.tagId || null}
                                statusLabel={
                                  isPgCancelled
                                    ? 'Cancelled'
                                    : g.isDelivered || isOrderDelivered
                                      ? 'Delivered'
                                      : needsPhoto
                                        ? '⚠️ Photo required'
                                        : pgPhotos.length > 0
                                          ? `✓ ${pgPhotos.length} photo${pgPhotos.length > 1 ? 's' : ''}`
                                          : 'Optional'
                                }
                                statusTone={
                                  needsPhoto
                                    ? 'warning'
                                    : pgPhotos.length > 0
                                      ? 'success'
                                      : 'neutral'
                                }
                                disabled={isSlotDisabled}
                                resolveImageUri={resolvePhotoUrl}
                                onPreviewPhotos={openLightbox}
                              />,
                            );
                          }
                        } else {
                          const directItemPhotos = getItemPhotos(item);
                          directItemPhotos.forEach((p) => {
                            if (p.id) renderedPhotoIds.add(p.id);
                          });
                          slots.push(
                            <GarmentPhotoCapture
                              key={`item-${item.id}`}
                              target={{
                                mode: 'SERVER',
                                orderId: order.id,
                                orderItemId: item.id,
                                garmentName: item.garmentName,
                                branchStoreId: order.storeId,
                                photoType: PhotoType.FRONT,
                              }}
                              photos={directItemPhotos}
                              controller={photoController}
                              displayName={item.garmentName}
                              disabled={isItemCancelled || isOrderLocked}
                              resolveImageUri={resolvePhotoUrl}
                              onPreviewPhotos={openLightbox}
                            />,
                          );
                        }
                      }

                      const otherOrderPhotos = orderPhotos.filter(
                        (p) => p.id && !renderedPhotoIds.has(p.id),
                      );

                      return (
                        <>
                          {slots}

                          {otherOrderPhotos.length > 0 ? (
                            <View style={{ marginTop: 14 }}>
                              <Text
                                style={[
                                  styles.photosTabSubtitle,
                                  {
                                    color: colors.textSecondary,
                                    marginBottom: 8,
                                    fontWeight: '700',
                                  },
                                ]}
                              >
                                Other Order / Delivery Photos ({otherOrderPhotos.length})
                              </Text>
                              <View style={styles.photoGrid}>
                                {otherOrderPhotos.map((photo, idx) => {
                                  const fullUrl = resolvePhotoUrl(photo.url);
                                  return (
                                    <TouchableOpacity
                                      key={photo.id || idx}
                                      style={[
                                        styles.photoCard,
                                        {
                                          backgroundColor: colors.surfaceSecondary,
                                          borderColor: colors.border,
                                        },
                                      ]}
                                      onPress={() =>
                                        openLightbox(
                                          otherOrderPhotos.map((p) => p.url),
                                          idx,
                                        )
                                      }
                                      activeOpacity={0.8}
                                      accessible={true}
                                      accessibilityLabel={`View Order Photo ${idx + 1}`}
                                    >
                                      <Image
                                        source={{ uri: fullUrl }}
                                        style={styles.photoImage}
                                        resizeMode="cover"
                                      />
                                      <View style={styles.photoCardOverlay}>
                                        <Text style={styles.photoCardBadge}>
                                          {photo.type || 'PHOTO'}
                                        </Text>
                                        {!isOrderLocked && photo.id ? (
                                          <TouchableOpacity
                                            onPress={() =>
                                              photoController.confirmAndDeletePhoto(
                                                {
                                                  mode: 'SERVER',
                                                  orderId: order.id,
                                                  orderItemId: photo.orderItemId || undefined,
                                                  garmentName: photo.type || 'Order Photo',
                                                  branchStoreId: order.storeId,
                                                },
                                                photo.id,
                                                photo.type || 'Order Photo',
                                              )
                                            }
                                            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                                            accessible={true}
                                            accessibilityLabel={`Delete order photo ${idx + 1}`}
                                          >
                                            <IonIcon
                                              name="trash-outline"
                                              size={16}
                                              color="#FCA5A5"
                                            />
                                          </TouchableOpacity>
                                        ) : (
                                          <Text style={styles.photoCardIdx}>#{idx + 1}</Text>
                                        )}
                                      </View>
                                    </TouchableOpacity>
                                  );
                                })}
                              </View>
                            </View>
                          ) : null}

                          {slots.length === 0 && otherOrderPhotos.length === 0 ? (
                            <View
                              style={[
                                styles.emptyPhotosContainer,
                                {
                                  backgroundColor: colors.surfaceSecondary,
                                  borderColor: colors.border,
                                },
                              ]}
                            >
                              <IonIcon
                                name="camera-outline"
                                size={40}
                                color={colors.textMuted}
                                style={{ marginBottom: 8 }}
                              />
                              <Text style={[styles.emptyPhotosText, { color: colors.textPrimary }]}>
                                No garments or photos recorded for this order yet.
                              </Text>
                            </View>
                          ) : null}
                        </>
                      );
                    })()}
                  </View>
                ) : (
                  /* Tab Content 3: History */
                  <View style={styles.historyTabContainer}>
                    <PaymentHistoryView
                      payments={payments}
                      totalAmount={effectiveTotal}
                      amountPaid={effectivePaid}
                      amountDue={effectiveDue}
                    />

                    {/* Cancellation History */}
                    {(order.cancellations && order.cancellations.length > 0) || isOrderCancelled ? (
                      <View
                        style={[
                          styles.notificationHistorySection,
                          { backgroundColor: colors.surface, borderColor: colors.border },
                        ]}
                      >
                        <Text
                          style={[styles.notificationHistoryTitle, { color: colors.textPrimary }]}
                        >
                          Cancellation History
                        </Text>
                        {order.cancellations && order.cancellations.length > 0 ? (
                          order.cancellations.map((c) => (
                            <View key={c.id} style={styles.cancellationHistoryCard}>
                              <View style={styles.notificationHeader}>
                                <View style={styles.cancelScopeBadge}>
                                  <Text style={styles.cancelScopeBadgeText}>
                                    {c.scope === 'FULL_ORDER' ? 'FULL ORDER' : 'PARTIAL'}
                                  </Text>
                                </View>
                                <Text style={styles.cancelBillChange}>
                                  Bill: ₹{c.previousTotal.toFixed(0)} → ₹{c.revisedTotal.toFixed(0)}
                                </Text>
                              </View>
                              <Text style={styles.cancelHistoryReason}>{c.reason}</Text>
                              <Text style={styles.cancelHistoryMeta}>
                                Cancelled by {c.cancelledByName} • {formatDateTime(c.createdAt)}
                              </Text>
                              {c.itemsSnapshot && c.itemsSnapshot.length > 0 ? (
                                <View style={styles.cancelSnapshotList}>
                                  {c.itemsSnapshot.map((snap, idx) => (
                                    <View
                                      key={`${c.id}-${snap.orderItemId}-${idx}`}
                                      style={styles.cancelSnapshotRow}
                                    >
                                      <Text style={styles.cancelSnapshotText}>
                                        {snap.garmentName || 'Item'}
                                        {snap.serviceType ? ` (${snap.serviceType})` : ''} — Qty:{' '}
                                        {snap.quantityCancelled}
                                      </Text>
                                      <Text style={styles.cancelSnapshotAmount}>
                                        -₹{snap.amountCancelled.toFixed(0)}
                                      </Text>
                                    </View>
                                  ))}
                                </View>
                              ) : null}
                            </View>
                          ))
                        ) : (
                          <Text style={[styles.noNotificationsText, { color: colors.textMuted }]}>
                            Order cancelled.
                          </Text>
                        )}
                      </View>
                    ) : null}

                    {/* Financial Adjustments History */}
                    {order.adjustments && order.adjustments.length > 0 ? (
                      <View
                        style={[
                          styles.notificationHistorySection,
                          { backgroundColor: colors.surface, borderColor: colors.border },
                        ]}
                      >
                        <Text
                          style={[styles.notificationHistoryTitle, { color: colors.textPrimary }]}
                        >
                          Financial Adjustments
                        </Text>
                        {order.adjustments.map((adj) => (
                          <View
                            key={adj.id}
                            style={[
                              styles.notificationCard,
                              {
                                backgroundColor: colors.surfaceSecondary,
                                borderColor: colors.border,
                              },
                            ]}
                          >
                            <View style={styles.notificationHeader}>
                              <Text style={[styles.notifEventText, { color: colors.textPrimary }]}>
                                {adj.type === AdjustmentType.REFUND ? 'REFUND' : 'STORE CREDIT'} — ₹
                                {adj.amount.toFixed(2)}
                              </Text>
                              <View style={[styles.notifStatusBadge, styles.notifSent]}>
                                <Text style={styles.notifStatusText}>{adj.status}</Text>
                              </View>
                            </View>
                            <Text
                              style={[styles.notifRecipientText, { color: colors.textSecondary }]}
                            >
                              {adj.reason}
                              {adj.reference ? ` • Ref: ${adj.reference}` : ''}
                            </Text>
                            <Text style={[styles.notifDateText, { color: colors.textMuted }]}>
                              By {adj.createdByName} • {formatDateTime(adj.createdAt)}
                            </Text>
                          </View>
                        ))}
                      </View>
                    ) : null}

                    {/* Notification Dispatch History */}
                    <View
                      style={[
                        styles.notificationHistorySection,
                        { backgroundColor: colors.surface, borderColor: colors.border },
                      ]}
                    >
                      <Text
                        style={[styles.notificationHistoryTitle, { color: colors.textPrimary }]}
                      >
                        Customer Notifications
                      </Text>
                      {notifications.length > 0 ? (
                        notifications.map((notif) => (
                          <View
                            key={notif.id}
                            style={[
                              styles.notificationCard,
                              {
                                backgroundColor: colors.surfaceSecondary,
                                borderColor: colors.border,
                              },
                            ]}
                          >
                            <View style={styles.notificationHeader}>
                              <Text style={[styles.notifEventText, { color: colors.textPrimary }]}>
                                {notif.eventType.replace(/_/g, ' ')}
                              </Text>
                              <View
                                style={[
                                  styles.notifStatusBadge,
                                  notif.status === 'SENT' ? styles.notifSent : styles.notifPending,
                                ]}
                              >
                                <Text style={styles.notifStatusText}>{notif.status}</Text>
                              </View>
                            </View>
                            <View style={styles.notifRecipientRow}>
                              <IonIcon
                                name="phone-portrait-outline"
                                size={13}
                                color={colors.textSecondary}
                                style={{ marginRight: 4 }}
                              />
                              <Text
                                style={[styles.notifRecipientText, { color: colors.textSecondary }]}
                              >
                                {notif.recipient} via {notif.channel}
                              </Text>
                            </View>
                            <Text style={[styles.notifDateText, { color: colors.textMuted }]}>
                              {new Date(notif.createdAt).toLocaleDateString('en-IN', {
                                day: '2-digit',
                                month: 'short',
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </Text>
                          </View>
                        ))
                      ) : (
                        <Text style={[styles.noNotificationsText, { color: colors.textMuted }]}>
                          No notifications recorded for this order yet.
                        </Text>
                      )}
                    </View>
                  </View>
                )}
              </ScrollView>

              {/* Fixed Bottom Action Bar matching Target Design */}
              <View
                style={[
                  styles.bottomBar,
                  { backgroundColor: colors.surface, borderTopColor: colors.border },
                ]}
              >
                {isOrderCancelled ? (
                  <>
                    <View
                      style={[styles.primaryActionBtn, styles.cancelledOrderBtn]}
                      accessible={true}
                      accessibilityLabel="Order Cancelled"
                    >
                      <IonIcon name="close-circle" size={18} color="#B91C1C" />
                      <Text style={styles.cancelledOrderBtnText}>Order Cancelled</Text>
                    </View>
                    {isOwner && pendingRefundAmount > 0 ? (
                      <TouchableOpacity
                        style={[styles.primaryActionBtn, { backgroundColor: '#D97706' }]}
                        onPress={() => setAdjustmentModalVisible(true)}
                        activeOpacity={0.8}
                        accessible={true}
                        accessibilityLabel="Process Refund or Store Credit"
                      >
                        <IonIcon name="wallet-outline" size={18} color="#FFFFFF" />
                        <Text style={styles.primaryActionBtnText}>
                          Settle ₹{pendingRefundAmount.toFixed(0)}
                        </Text>
                      </TouchableOpacity>
                    ) : null}
                  </>
                ) : (
                  <>
                    {effectiveDue > 0 ? (
                      <TouchableOpacity
                        style={[styles.primaryActionBtn, { backgroundColor: '#1E69F5' }]}
                        onPress={() => setPaymentModalVisible(true)}
                        activeOpacity={0.8}
                        accessible={true}
                        accessibilityLabel={`Collect Payment ₹${effectiveDue.toFixed(0)}`}
                      >
                        <IonIcon name="card-outline" size={18} color="#FFFFFF" />
                        <Text style={styles.primaryActionBtnText}>
                          Collect Payment (₹{effectiveDue.toFixed(0)})
                        </Text>
                      </TouchableOpacity>
                    ) : isOrderDelivered ? (
                      isOwner && pendingRefundAmount > 0 ? (
                        <TouchableOpacity
                          style={[styles.primaryActionBtn, { backgroundColor: '#D97706' }]}
                          onPress={() => setAdjustmentModalVisible(true)}
                          activeOpacity={0.8}
                          accessible={true}
                          accessibilityLabel="Settle Pending Refund"
                        >
                          <IonIcon name="wallet-outline" size={18} color="#FFFFFF" />
                          <Text style={styles.primaryActionBtnText}>
                            Settle ₹{pendingRefundAmount.toFixed(0)}
                          </Text>
                        </TouchableOpacity>
                      ) : (
                        <View
                          style={[styles.primaryActionBtn, styles.completedOrderBtn]}
                          accessible={true}
                          accessibilityLabel="Order Delivered and Paid"
                        >
                          <IonIcon name="checkmark-circle" size={18} color="#15803D" />
                          <Text style={styles.completedOrderBtnText}>Order Completed</Text>
                        </View>
                      )
                    ) : (
                      <TouchableOpacity
                        style={[styles.primaryActionBtn, { backgroundColor: '#1E69F5' }]}
                        onPress={() => setMarkDeliveredVisible(true)}
                        activeOpacity={0.8}
                        accessible={true}
                        accessibilityLabel="Mark Order as Delivered"
                      >
                        <IonIcon name="checkmark-done-outline" size={18} color="#FFFFFF" />
                        <Text style={styles.primaryActionBtnText}>Mark as Delivered</Text>
                      </TouchableOpacity>
                    )}
                  </>
                )}
              </View>
            </View>
          ) : null}

          {/* Payment Collection Sub-Modal */}
          {order ? (
            <PaymentCollectionModal
              visible={paymentModalVisible}
              orderId={order.id}
              orderNumber={order.orderNumber}
              customerName={order.customerName}
              amountDue={effectiveDue}
              totalAmount={effectiveTotal}
              onClose={() => setPaymentModalVisible(false)}
              onPaymentSuccess={() => {
                handlePaymentSuccess();
              }}
            />
          ) : null}

          {/* Mark as Delivered Sub-Modal */}
          <MarkAsDeliveredModal
            visible={markDeliveredVisible}
            order={order}
            onClose={() => setMarkDeliveredVisible(false)}
            onDeliveredSuccess={() => {
              fetchOrderData();
              onOrderUpdated?.();
            }}
          />

          {/* Order Cancellation Sub-Modal */}
          <OrderCancellationModal
            visible={cancellationModalVisible}
            order={order}
            orderPhotos={orderPhotos}
            onClose={() => setCancellationModalVisible(false)}
            onSuccess={() => {
              fetchOrderData();
              onOrderUpdated?.();
            }}
          />

          {/* Financial Adjustment Sub-Modal (Owner only) */}
          <FinancialAdjustmentModal
            visible={adjustmentModalVisible}
            order={order}
            onClose={() => setAdjustmentModalVisible(false)}
            onSuccess={() => {
              fetchOrderData();
              onOrderUpdated?.();
            }}
          />

          {/* Photo Lightbox Modal */}
          {selectedPhotoUrl ? (
            <Modal visible={true} transparent={true} animationType="fade">
              <View style={styles.lightboxBackdrop}>
                <View style={styles.lightboxHeader}>
                  <Text style={styles.lightboxTitle}>
                    {lightboxPhotos.length > 1
                      ? `Photo ${lightboxIndex + 1} of ${lightboxPhotos.length}`
                      : 'Photo Preview'}
                  </Text>
                  <TouchableOpacity
                    style={styles.lightboxCloseBtn}
                    onPress={() => {
                      setSelectedPhotoUrl(null);
                      setLightboxPhotos([]);
                    }}
                    accessible={true}
                    accessibilityLabel="Close photo preview"
                  >
                    <IonIcon name="close" size={18} color="#FFFFFF" style={{ marginRight: 4 }} />
                    <Text style={styles.lightboxCloseText}>Close</Text>
                  </TouchableOpacity>
                </View>

                <View style={styles.lightboxImageContainer}>
                  <Image
                    source={{ uri: selectedPhotoUrl }}
                    style={styles.lightboxImage}
                    resizeMode="contain"
                  />
                </View>

                <View style={styles.lightboxFooter}>
                  {lightboxPhotos.length > 1 ? (
                    <View style={styles.lightboxNavRow}>
                      <TouchableOpacity
                        style={[
                          styles.lightboxNavBtn,
                          lightboxIndex === 0 && styles.lightboxNavBtnDisabled,
                        ]}
                        onPress={handlePrevPhoto}
                        disabled={lightboxIndex === 0}
                        accessible={true}
                        accessibilityLabel="Previous Photo"
                      >
                        <IonIcon
                          name="chevron-back"
                          size={16}
                          color="#FFFFFF"
                          style={{ marginRight: 2 }}
                        />
                        <Text style={styles.lightboxNavBtnText}>Previous</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[
                          styles.lightboxNavBtn,
                          lightboxIndex === lightboxPhotos.length - 1 &&
                            styles.lightboxNavBtnDisabled,
                        ]}
                        onPress={handleNextPhoto}
                        disabled={lightboxIndex === lightboxPhotos.length - 1}
                        accessible={true}
                        accessibilityLabel="Next Photo"
                      >
                        <Text style={styles.lightboxNavBtnText}>Next</Text>
                        <IonIcon
                          name="chevron-forward"
                          size={16}
                          color="#FFFFFF"
                          style={{ marginLeft: 2 }}
                        />
                      </TouchableOpacity>
                    </View>
                  ) : null}

                  <TouchableOpacity
                    style={styles.lightboxTabSwitchBtn}
                    onPress={handleViewInPhotosTab}
                    accessible={true}
                    accessibilityLabel="Go to Photos Tab"
                  >
                    <Text style={styles.lightboxTabSwitchText}>
                      Open Complete Photos Tab ({orderPhotos.length}) →
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            </Modal>
          ) : null}
        </View>
      </SafeAreaView>
      <NotificationOutlet enabled={visible} />
    </Modal>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#ffffff',
  },
  container: {
    flex: 1,
    backgroundColor: '#f8fafc',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 12,
    backgroundColor: '#ffffff',
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  headerIconBtn: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0f172a',
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 24,
  },
  unifiedOrderCard: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    overflow: 'hidden',
    marginBottom: 14,
  },
  topBlueBanner: {
    backgroundColor: '#1E69F5',
    paddingHorizontal: 16,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  orderNumberGroup: {
    flex: 1,
  },
  orderNumBannerLabel: {
    fontSize: 11,
    color: 'rgba(255, 255, 255, 0.82)',
    fontWeight: '500',
    marginBottom: 2,
  },
  orderNumRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  orderNumBannerValue: {
    fontSize: 18,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: 0.3,
  },
  copyBtn: {
    marginLeft: 6,
    padding: 4,
  },
  bannerDivider: {
    width: 1,
    height: 32,
    backgroundColor: 'rgba(255, 255, 255, 0.25)',
    marginHorizontal: 12,
  },
  bannerStatusPill: {
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  bannerStatusPillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  cardContentBody: {
    padding: 14,
  },
  customerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingBottom: 12,
  },
  customerAvatarCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#DDEBFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  customerAvatarText: {
    fontSize: 16,
    fontWeight: '800',
    color: '#1E69F5',
  },
  customerMetaColumn: {
    flex: 1,
    paddingHorizontal: 12,
  },
  customerName: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0f172a',
    marginBottom: 2,
  },
  customerDetailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 2,
  },
  customerDetailText: {
    fontSize: 12,
    color: '#475569',
  },
  datesGrid: {
    flexDirection: 'row',
    gap: 10,
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
    paddingTop: 12,
  },
  dateBox: {
    flex: 1,
    backgroundColor: '#f8fafc',
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#f1f5f9',
  },
  dateLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  calendarIconSquare: {
    width: 24,
    height: 24,
    borderRadius: 6,
    backgroundColor: '#ebf3ff',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 6,
  },
  dateBoxLabel: {
    fontSize: 11,
    color: '#64748b',
    fontWeight: '500',
  },
  dateBoxValue: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0f172a',
    marginTop: 4,
  },
  dateBoxSubtext: {
    fontSize: 11,
    color: '#64748b',
    fontWeight: '500',
    marginTop: 2,
  },
  dateBoxDueStatus: {
    fontSize: 11,
    fontWeight: '600',
    marginTop: 2,
  },
  tabBar: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 14,
  },
  tabItem: {
    flex: 1,
    height: 40,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  tabItemActive: {
    backgroundColor: '#1E69F5',
    borderWidth: 1,
    borderColor: '#1E69F5',
  },
  tabItemInactive: {
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  tabItemText: {
    fontSize: 13,
    fontWeight: '600',
  },
  tabItemTextActive: {
    color: '#ffffff',
    fontWeight: '700',
  },
  itemsListContainer: {
    gap: 10,
  },
  itemRowCard: {
    backgroundColor: '#ffffff',
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  itemMainRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  garmentIconBox: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#ebf3ff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemGarmentName: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0f172a',
  },
  itemServiceName: {
    fontSize: 12,
    color: '#64748b',
    marginTop: 2,
  },
  itemPriceChevronGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  itemPrice: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0f172a',
  },
  itemPhotoStripContainer: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
  },
  photoStripWithViewAllRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  itemThumbnailsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  compactThumbBtn: {
    width: 54,
    height: 54,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    overflow: 'hidden',
    backgroundColor: '#f8fafc',
  },
  compactThumbImage: {
    width: '100%',
    height: '100%',
  },
  compactExtraBadgeBtn: {
    width: 54,
    height: 54,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#94a3b8',
    backgroundColor: '#e2e8f0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  compactExtraBadgeText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1e293b',
  },
  compactViewAllLink: {
    minHeight: 44,
    justifyContent: 'center',
    paddingLeft: 6,
  },
  compactViewAllText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#1e69f5',
  },
  noPhotosRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  noPhotosLabel: {
    fontSize: 12,
    color: '#94a3b8',
    fontStyle: 'italic',
  },
  garmentChecklistCard: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    marginTop: 4,
  },
  checklistHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  checklistTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  checklistTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0f172a',
  },
  checklistBadgePill: {
    backgroundColor: '#ebf3ff',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  checklistBadgeText: {
    fontSize: 12,
    fontWeight: '700',
  },
  garmentCheckText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: '#1e293b',
  },
  missingPhotoHintText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#b45309',
    marginTop: 2,
  },
  hasPhotoHintText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#15803d',
    marginTop: 2,
  },
  garmentStatusPill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  statusPillDelivered: {
    backgroundColor: '#dcfce7',
  },
  statusPillReady: {
    backgroundColor: '#dcfce7',
  },
  statusPillWaiting: {
    backgroundColor: '#fef3c7',
  },
  statusPillCancelled: {
    backgroundColor: '#fee2e2',
  },
  garmentStatusLabel: {
    fontSize: 11,
    fontWeight: '700',
  },
  statusDelivered: {
    color: '#15803d',
  },
  statusReady: {
    color: '#15803d',
  },
  statusWaiting: {
    color: '#b45309',
  },
  statusCancelled: {
    color: '#b91c1c',
  },
  paymentSummaryCard: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    marginTop: 4,
    gap: 8,
  },
  paymentSummaryHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 6,
  },
  paymentSummaryTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0f172a',
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  summaryLabel: {
    fontSize: 13,
    color: '#64748b',
  },
  summaryVal: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0f172a',
  },
  balanceDueHighlightBox: {
    backgroundColor: '#f0f6ff',
    borderColor: '#dbeafe',
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 8,
  },
  balanceDueLeftGroup: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  balanceDueBlueBar: {
    width: 4,
    height: 22,
    borderRadius: 2,
    backgroundColor: '#1E69F5',
    marginRight: 10,
  },
  summaryDueLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: '#1e3a8a',
  },
  summaryDueVal: {
    fontSize: 17,
    fontWeight: '800',
    color: '#1e69f5',
  },
  photosTabContainer: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  photosTabHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  photosTabTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0f172a',
  },
  photosTabSubtitle: {
    fontSize: 12,
    color: '#64748b',
    marginTop: 2,
  },
  emptyPhotosContainer: {
    backgroundColor: '#f8fafc',
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: '#e2e8f0',
    borderStyle: 'dashed',
    padding: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyPhotosText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#334155',
    marginBottom: 4,
  },
  photoGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  photoCard: {
    width: '30%',
    aspectRatio: 1,
    borderRadius: 10,
    backgroundColor: '#f1f5f9',
    overflow: 'hidden',
    position: 'relative',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  photoImage: {
    width: '100%',
    height: '100%',
  },
  photoCardOverlay: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: 'rgba(15, 23, 42, 0.7)',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  photoCardBadge: {
    fontSize: 9,
    color: '#ffffff',
    fontWeight: '700',
  },
  photoCardIdx: {
    fontSize: 9,
    color: '#93c5fd',
    fontWeight: '700',
  },
  lightboxBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.94)',
    justifyContent: 'space-between',
    paddingVertical: 40,
    paddingHorizontal: 16,
  },
  lightboxHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingTop: Platform.OS === 'android' ? 20 : 10,
    zIndex: 10,
  },
  lightboxTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#ffffff',
  },
  lightboxCloseBtn: {
    minWidth: 44,
    minHeight: 44,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    borderRadius: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  lightboxCloseText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
  },
  lightboxImageContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 12,
  },
  lightboxImage: {
    width: '100%',
    height: '100%',
  },
  lightboxFooter: {
    gap: 12,
    alignItems: 'center',
    paddingBottom: 10,
  },
  lightboxNavRow: {
    flexDirection: 'row',
    gap: 16,
    justifyContent: 'center',
  },
  lightboxNavBtn: {
    minHeight: 44,
    minWidth: 100,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  lightboxNavBtnDisabled: {
    opacity: 0.3,
  },
  lightboxNavBtnText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
  },
  lightboxTabSwitchBtn: {
    minHeight: 44,
    paddingHorizontal: 20,
    paddingVertical: 10,
    backgroundColor: '#1E69F5',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lightboxTabSwitchText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700',
  },
  historyTabContainer: {
    gap: 16,
  },
  notificationHistorySection: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    marginTop: 8,
  },
  notificationHistoryTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0f172a',
    marginBottom: 10,
  },
  notificationCard: {
    backgroundColor: '#f8fafc',
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    marginBottom: 8,
  },
  notificationHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  notifEventText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1e293b',
  },
  notifStatusBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  notifSent: {
    backgroundColor: '#dcfce7',
  },
  notifPending: {
    backgroundColor: '#fef3c7',
  },
  notifStatusText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#15803d',
  },
  notifRecipientRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 2,
  },
  notifRecipientText: {
    fontSize: 12,
    color: '#475569',
  },
  notifDateText: {
    fontSize: 10,
    color: '#94a3b8',
    marginTop: 4,
  },
  noNotificationsText: {
    fontSize: 12,
    color: '#94a3b8',
    fontStyle: 'italic',
    paddingVertical: 6,
  },
  bottomBar: {
    flexDirection: 'row',
    backgroundColor: '#ffffff',
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: Platform.OS === 'ios' ? 24 : 12,
    borderTopWidth: 1,
    borderTopColor: '#f1f5f9',
    gap: 12,
  },
  primaryActionBtn: {
    flex: 1.5,
    height: 48,
    borderRadius: 12,
    backgroundColor: '#1E69F5',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    shadowColor: '#1E69F5',
    shadowOpacity: 0.25,
    shadowOffset: { width: 0, height: 4 },
    shadowRadius: 8,
    elevation: 3,
  },
  primaryActionBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#ffffff',
  },
  completedOrderBtn: {
    backgroundColor: '#DCFCE7',
    borderWidth: 1.5,
    borderColor: '#86EFAC',
    shadowOpacity: 0,
    elevation: 0,
  },
  completedOrderBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#15803D',
  },
  cancelledOrderBtn: {
    backgroundColor: '#FEE2E2',
    borderWidth: 1.5,
    borderColor: '#FCA5A5',
    shadowOpacity: 0,
    elevation: 0,
  },
  cancelledOrderBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#B91C1C',
  },
  cancelledBanner: {
    flexDirection: 'row',
    gap: 10,
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    marginBottom: 14,
  },
  cancelledBannerTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#991B1B',
    marginBottom: 2,
  },
  cancelledBannerBody: {
    fontSize: 12,
    color: '#7F1D1D',
    fontWeight: '600',
  },
  cancelledBannerMeta: {
    fontSize: 11,
    color: '#B91C1C',
    marginTop: 2,
  },
  warningBanner: {
    flexDirection: 'row',
    gap: 8,
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
    borderWidth: 1,
    borderRadius: 14,
    padding: 12,
    marginBottom: 14,
  },
  warningBannerText: {
    flex: 1,
    fontSize: 12,
    color: '#92400E',
    fontWeight: '600',
  },
  itemCancelledBadge: {
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  itemCancelledBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#B91C1C',
  },
  itemPartialCancelBadge: {
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  itemPartialCancelBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#92400E',
  },
  pendingRefundCard: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FCD34D',
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    marginTop: 8,
    gap: 6,
  },
  pendingRefundHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  pendingRefundTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#92400E',
  },
  pendingRefundSub: {
    fontSize: 12,
    color: '#78350F',
  },
  adjustmentBtn: {
    backgroundColor: '#D97706',
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    alignItems: 'center',
    marginTop: 4,
  },
  adjustmentBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  cancelOrderOutlineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 46,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: '#FCA5A5',
    backgroundColor: '#FEF2F2',
    marginTop: 8,
  },
  cancelOrderOutlineBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#DC2626',
  },
  cancellationHistoryCard: {
    backgroundColor: '#FEF2F2',
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: '#FECACA',
    marginBottom: 8,
    gap: 4,
  },
  cancelScopeBadge: {
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  cancelScopeBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#991B1B',
  },
  cancelBillChange: {
    fontSize: 12,
    fontWeight: '700',
    color: '#374151',
  },
  cancelHistoryReason: {
    fontSize: 13,
    fontWeight: '700',
    color: '#111827',
  },
  cancelHistoryMeta: {
    fontSize: 11,
    color: '#6B7280',
  },
  cancelSnapshotList: {
    borderTopWidth: 1,
    borderTopColor: '#FECACA',
    paddingTop: 6,
    marginTop: 4,
    gap: 3,
  },
  cancelSnapshotRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  cancelSnapshotText: {
    fontSize: 12,
    color: '#374151',
    flex: 1,
    paddingRight: 8,
  },
  cancelSnapshotAmount: {
    fontSize: 12,
    fontWeight: '700',
    color: '#B91C1C',
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 30,
  },
  centerText: {
    fontSize: 13,
    color: '#64748b',
    marginTop: 10,
  },
  errorText: {
    fontSize: 14,
    color: '#b91c1c',
    textAlign: 'center',
    marginTop: 10,
    marginBottom: 12,
  },
  retryBtn: {
    backgroundColor: '#1E69F5',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
  },
  retryBtnText: {
    color: '#ffffff',
    fontWeight: '600',
  },
  garmentCheckBlock: {
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  garmentCheckRowInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 44,
  },
});
