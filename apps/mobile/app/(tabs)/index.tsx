import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
  SafeAreaView,
  TextInput,
  Modal,
  Pressable,
  Platform,
  StatusBar,
  useWindowDimensions,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  OrderStatus,
  OrderSummaryDTO,
  CustomerDTO,
  ORDER_STATUS_COLORS,
  OrderEntryMode,
  OrderWorkflowType,
} from '@growfast/shared-types';

import { useAuth } from '../../src/contexts/AuthContext';
import { useBranch } from '../../src/contexts/BranchContext';
import { useTheme } from '../../src/contexts/ThemeContext';
import { useNotification } from '../../src/contexts/NotificationContext';
import { formatCustomerCode, normalizeCustomerSearchQuery } from '../../src/utils/identifiers';
import { useNetworkStatus } from '../../src/hooks/useNetworkStatus';
import { apiClient } from '../../src/api/client';
import { ConnectionBanner } from '../../src/components/ConnectionBanner';
import { BranchSelector } from '../../src/components/BranchSelector';
import { OrderWizardModal } from '../../src/components/wizard/OrderWizardModal';
import { OrderDetailModal } from '../../src/components/OrderDetailModal';
import { CustomerProfileModal } from '../../src/components/CustomerProfileModal';
import { listDrafts } from '../../src/db/drafts';
import { GrowFastLogo } from '../../src/components/GrowFastLogo';

// Safe component wrapper for Ionicons across React 18/19 type definitions
const Icon = Ionicons as unknown as React.ComponentType<{
  name: string;
  size?: number;
  color?: string;
  style?: any;
}>;

function getInitials(name?: string): string {
  if (!name) return 'CU';
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return name.slice(0, 2).toUpperCase();
}

type SearchField = 'ALL' | 'NAME' | 'PHONE' | 'ID' | 'ADDRESS' | 'INVOICE';

interface SearchFieldOption {
  key: SearchField;
  label: string;
  placeholder: string;
}

const SEARCH_FIELD_OPTIONS: SearchFieldOption[] = [
  {
    key: 'ALL',
    label: 'All Fields',
    placeholder: 'Search by WhatsApp number, name, customer ID, or invoice #...',
  },
  {
    key: 'NAME',
    label: 'Customer Name',
    placeholder: 'Search by customer name...',
  },
  {
    key: 'PHONE',
    label: 'Mobile / WhatsApp Number',
    placeholder: 'Search by 10-digit mobile or WhatsApp number...',
  },
  {
    key: 'ID',
    label: 'Customer ID',
    placeholder: 'Search by customer ID (e.g. CUS-000001)...',
  },
  {
    key: 'ADDRESS',
    label: 'Address',
    placeholder: 'Search by street address, building, or flat...',
  },
  {
    key: 'INVOICE',
    label: 'Invoice / Order Number',
    placeholder: 'Search by invoice # or order number (e.g. #GF-1001)...',
  },
];

export default function HomeScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const isCompact = screenWidth < 415;
  const isVeryNarrow = screenWidth < 340;
  const { isConnected } = useNetworkStatus();
  const { user: session, isAuthenticated, isLoading: isAuthLoading, logout } = useAuth();
  const { activeBranchId, isAllBranches, activeBranch, setActiveBranchId } = useBranch();
  const { isDark, colors, toggleTheme } = useTheme();
  const { showConfirm } = useNotification();

  // 1. Operational Screen Notice State
  const [isNoticeDismissed, setIsNoticeDismissed] = useState(false);

  // 2. Search Field Selection State
  const [selectedField, setSelectedField] = useState<SearchField>('ALL');
  const [fieldPickerVisible, setFieldPickerVisible] = useState(false);

  // 3. Search Query & Results State
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [customerResults, setCustomerResults] = useState<CustomerDTO[]>([]);
  const [orderResults, setOrderResults] = useState<OrderSummaryDTO[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerDTO | null>(null);
  const searchRequestIdRef = useRef(0);

  // 4. Today's Due Orders State
  const [dueOrders, setDueOrders] = useState<OrderSummaryDTO[]>([]);
  const [dueTotalCount, setDueTotalCount] = useState<number | null>(null);
  const [loadingDueOrders, setLoadingDueOrders] = useState(false);
  const [dueOrdersError, setDueOrdersError] = useState<string | null>(null);
  const [isDueOrdersExpanded, setIsDueOrdersExpanded] = useState(false);

  // 5. Offline Draft Count
  const [offlineDraftCount, setOfflineDraftCount] = useState(0);

  // Pull-to-refresh
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Modals State
  const [wizardVisible, setWizardVisible] = useState(false);
  const [wizardCustomer, setWizardCustomer] = useState<CustomerDTO | null>(null);
  const [wizardEntryMode, setWizardEntryMode] = useState<OrderEntryMode>('PIECES');
  const [wizardWorkflow, setWizardWorkflow] = useState<OrderWorkflowType>('LAUNDRY');
  const [customerProfileVisible, setCustomerProfileVisible] = useState(false);
  const [profileCustomer, setProfileCustomer] = useState<CustomerDTO | null>(null);
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);
  const [orderDetailVisible, setOrderDetailVisible] = useState(false);

  /**
   * Load local SQLite pending draft count.
   */
  const loadOfflineDraftCount = useCallback(async (): Promise<number> => {
    try {
      const allDrafts = await listDrafts();
      const unsynced = allDrafts.filter(
        (d) =>
          d.syncStatus === 'QUEUED' ||
          d.syncStatus === 'DRAFT' ||
          d.syncStatus === 'FAILED_RETRYABLE' ||
          d.syncStatus === 'CONFLICT',
      );
      setOfflineDraftCount(unsynced.length);
      return unsynced.length;
    } catch {
      setOfflineDraftCount(0);
      return 0;
    }
  }, []);

  // Request guards
  const isFetchingDueOrdersRef = useRef(false);

  /**
   * Load today's due orders directly from the canonical backend endpoint.
   */
  const loadDueTodayOrders = useCallback(async () => {
    if (!isAuthenticated || isAuthLoading || !session) {
      setLoadingDueOrders(false);
      setDueOrders([]);
      return;
    }

    if (isFetchingDueOrdersRef.current) {
      return;
    }
    isFetchingDueOrdersRef.current = true;

    setLoadingDueOrders(true);
    setDueOrdersError(null);

    if (!isConnected) {
      setLoadingDueOrders(false);
      setDueOrdersError('Offline: Reconnect to Wi-Fi to load today’s due orders.');
      isFetchingDueOrdersRef.current = false;
      return;
    }

    try {
      const res = await apiClient.orders.dueToday({ countOnly: false });
      const orders = res?.data || res?.orders || [];
      const total = res?.total ?? res?.count ?? orders.length;
      setDueOrders(orders);
      setDueTotalCount(total);
      setDueOrdersError(null);
    } catch (err: any) {
      const msg = err?.message || 'Could not load today’s due orders. Please retry.';
      setDueOrdersError(msg);
      setDueOrders([]);
    } finally {
      setLoadingDueOrders(false);
      isFetchingDueOrdersRef.current = false;
    }
  }, [isConnected, session, isAuthenticated, isAuthLoading]);

  /**
   * Multi-field search implementation with debouncing and stale request guards.
   */
  const executeSearch = useCallback(async (query: string, field: SearchField) => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setCustomerResults([]);
      setOrderResults([]);
      setIsSearching(false);
      setSearchError(null);
      return;
    }

    const requestId = ++searchRequestIdRef.current;
    setIsSearching(true);
    setSearchError(null);

    try {
      if (field === 'INVOICE') {
        // Search orders / invoices only
        const orderRes = await apiClient.orders.list({ search: trimmed, pageSize: 6 });
        if (requestId !== searchRequestIdRef.current) return;
        setCustomerResults([]);
        setOrderResults(orderRes?.data || []);
      } else if (field === 'ALL') {
        const normalized = normalizeCustomerSearchQuery(trimmed);
        // Search both customers and orders in parallel
        const [custRes, orderRes] = await Promise.all([
          apiClient.customers.search(normalized, 1, 5).catch(() => ({ data: [] })),
          apiClient.orders.list({ search: normalized, pageSize: 4 }).catch(() => ({ data: [] })),
        ]);
        if (requestId !== searchRequestIdRef.current) return;
        setCustomerResults(custRes?.data || []);
        setOrderResults(orderRes?.data || []);
      } else {
        // Customer fields: NAME, PHONE, ID, ADDRESS
        const normalized = normalizeCustomerSearchQuery(trimmed);
        const custRes = await apiClient.customers.search(normalized, 1, 6);
        if (requestId !== searchRequestIdRef.current) return;
        setCustomerResults(custRes?.data || []);
        setOrderResults([]);
      }
    } catch (err: any) {
      if (requestId !== searchRequestIdRef.current) return;
      setSearchError(err?.message || 'Failed to search. Please try again.');
      setCustomerResults([]);
      setOrderResults([]);
    } finally {
      if (requestId === searchRequestIdRef.current) {
        setIsSearching(false);
      }
    }
  }, []);

  // Debounced search trigger
  useEffect(() => {
    if (selectedCustomer) return;
    const timer = setTimeout(() => {
      executeSearch(searchQuery, selectedField);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery, selectedField, selectedCustomer, executeSearch]);

  // Initial load on mount
  useEffect(() => {
    if (!session || !isAuthenticated || isAuthLoading) return;
    loadOfflineDraftCount();
    loadDueTodayOrders();
  }, [
    session,
    isAuthenticated,
    isAuthLoading,
    isConnected,
    loadOfflineDraftCount,
    loadDueTodayOrders,
  ]);

  /**
   * Manual pull-to-refresh handler.
   */
  const handleRefresh = async () => {
    setIsRefreshing(true);
    await Promise.all([loadOfflineDraftCount(), loadDueTodayOrders()]);
    setIsRefreshing(false);
  };

  /**
   * Customer selection handler.
   */
  const handleSelectCustomer = (customer: CustomerDTO) => {
    setSelectedCustomer(customer);
    setCustomerResults([]);
    setOrderResults([]);
    setSearchQuery('');
  };

  /**
   * Deselect active customer.
   */
  const handleClearSelectedCustomer = () => {
    setSelectedCustomer(null);
    setSearchQuery('');
    setCustomerResults([]);
    setOrderResults([]);
  };

  useEffect(() => {
    loadDueTodayOrders();
    loadOfflineDraftCount();
  }, [activeBranchId, loadDueTodayOrders, loadOfflineDraftCount]);

  /**
   * Start New Order workflow for selected or general customer with specific entry mode and workflow.
   */
  const handleStartOrderForCustomer = (
    cust: CustomerDTO | null,
    mode: OrderEntryMode = 'PIECES',
    wf: OrderWorkflowType = 'LAUNDRY',
  ) => {
    if (isAllBranches) {
      showConfirm({
        title: 'Branch Selection Required',
        message:
          'Cannot create an order under "All Branches". Please switch to a specific branch first.',
        actions: [
          {
            label: 'Switch to Charholi',
            variant: 'primary',
            onPress: async () => {
              await setActiveBranchId('store-kp-001');
              setWizardCustomer(cust);
              setWizardEntryMode(mode);
              setWizardWorkflow(wf);
              setWizardVisible(true);
            },
          },
          {
            label: 'Switch to Alephata',
            variant: 'primary',
            onPress: async () => {
              await setActiveBranchId('store-kp-002');
              setWizardCustomer(cust);
              setWizardEntryMode(mode);
              setWizardWorkflow(wf);
              setWizardVisible(true);
            },
          },
          { label: 'Cancel', variant: 'secondary' },
        ],
      });
      return;
    }
    setWizardCustomer(cust);
    setWizardEntryMode(mode);
    setWizardWorkflow(wf);
    setWizardVisible(true);
  };

  /**
   * Open the detailed customer profile and order history modal.
   */
  const handleViewCustomerProfile = (cust: CustomerDTO) => {
    setProfileCustomer(cust);
    setCustomerProfileVisible(true);
  };

  /**
   * Sign-Out confirmation handler.
   */
  const handleSignOut = () => {
    showConfirm({
      title: 'Sign Out',
      message: 'Are you sure you want to log out of GrowFast Laundry?',
      confirmText: 'Log Out',
      cancelText: 'Cancel',
      destructive: true,
      onConfirm: async () => {
        await logout();
        router.replace('/(auth)/login');
      },
    });
  };

  const formatDate = (dateStr?: string) => {
    if (!dateStr) return '';
    try {
      const d = new Date(dateStr);
      return d.toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      });
    } catch {
      return dateStr;
    }
  };

  const staffName = session?.name || 'Prathamesh Bhagwat';
  const staffRole = (session?.role || 'OWNER').toUpperCase();
  const storeBranch = session?.storeName || 'Koregaon Park Branch';
  const currentFieldOption =
    SEARCH_FIELD_OPTIONS.find((f) => f.key === selectedField) || SEARCH_FIELD_OPTIONS[0];

  return (
    <SafeAreaView style={styles.safeArea}>
      <ConnectionBanner />
      <ScrollView
        style={[styles.container, { backgroundColor: colors.background }]}
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingTop:
              Platform.OS === 'android'
                ? Math.max(insets.top, StatusBar.currentHeight || 0, 36)
                : Math.max(insets.top, 16),
            paddingBottom: Math.max(insets.bottom, 24),
          },
        ]}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={handleRefresh}
            colors={[colors.primary]}
          />
        }
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* ==========================================
            A. HEADER
            ========================================== */}
        <View style={styles.headerContainer}>
          <View style={styles.headerTopRow}>
            {/* 1. Left: Brand Icon + Brand Name & Staff Role */}
            <View style={styles.headerLeftGroup}>
              <View
                style={[
                  styles.brandIconSquircle,
                  {
                    backgroundColor: isDark ? colors.surfaceSecondary : '#EFF6FF',
                    borderColor: isDark ? colors.border : '#DBEAFE',
                  },
                ]}
              >
                <GrowFastLogo size={26} />
              </View>
              <View style={styles.brandTextGroup}>
                <Text
                  style={[styles.brandTitleText, { color: colors.textPrimary }]}
                  numberOfLines={1}
                >
                  GrowFast <Text style={styles.brandAccentText}>Laundry</Text>
                </Text>
                <Text
                  style={[styles.userRoleLineText, { color: colors.textMuted }]}
                  numberOfLines={1}
                >
                  {staffName} • {staffRole}
                </Text>
              </View>
            </View>

            {/* 2. Right: Compact Branch Selector + Theme Toggle + Sign-Out */}
            <View style={styles.headerActionGroup}>
              <BranchSelector
                compact
                onBranchChange={() => {
                  loadDueTodayOrders();
                  loadOfflineDraftCount();
                }}
              />

              <TouchableOpacity
                style={[
                  styles.circleActionButton,
                  {
                    backgroundColor: isDark ? colors.surfaceSecondary : '#FFFFFF',
                    borderColor: colors.border,
                  },
                ]}
                onPress={toggleTheme}
                activeOpacity={0.7}
                hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                accessibilityRole="button"
                accessibilityLabel={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              >
                <Icon
                  name={isDark ? 'sunny' : 'moon-outline'}
                  size={18}
                  color={isDark ? '#FBBF24' : colors.textPrimary}
                />
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.circleActionButton,
                  {
                    backgroundColor: isDark ? colors.surfaceSecondary : '#FFFFFF',
                    borderColor: colors.border,
                  },
                ]}
                onPress={handleSignOut}
                activeOpacity={0.7}
                hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                accessibilityRole="button"
                accessibilityLabel="Sign Out"
              >
                <Icon name="log-out-outline" size={19} color={colors.textPrimary} />
              </TouchableOpacity>
            </View>
          </View>
        </View>

        {/* ==========================================
            B. COUNTER OPERATIONAL SCREEN NOTICE
            ========================================== */}
        {!isNoticeDismissed ? (
          <View
            style={[
              styles.noticeCard,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <TouchableOpacity
              style={styles.noticeDismissBtn}
              onPress={() => setIsNoticeDismissed(true)}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              accessibilityRole="button"
              accessibilityLabel="Dismiss Notice"
            >
              <Icon name="close" size={18} color={colors.textMuted} />
            </TouchableOpacity>

            <View style={styles.noticeContentRow}>
              {/* Blue Squircle Calendar Icon */}
              <View style={styles.noticeIconSquircle}>
                <Icon name="calendar-outline" size={22} color="#FFFFFF" />
              </View>

              {/* Text Group */}
              <View style={styles.noticeTextColumn}>
                <Text style={[styles.noticeTitle, { color: colors.textPrimary }]}>
                  Counter Operational Screen
                </Text>
                <Text style={[styles.noticeSubText, { color: colors.textSecondary }]}>
                  {loadingDueOrders && dueTotalCount === null
                    ? 'Checking orders requiring attention today...'
                    : dueOrdersError
                      ? 'Could not load today’s due orders. Tap to retry.'
                      : `${dueTotalCount ?? 0} orders requiring attention today.\nClick below to inspect.`}
                </Text>
              </View>

              {/* View Due Orders Pill Button */}
              <TouchableOpacity
                style={styles.noticeActionPill}
                onPress={() => {
                  if (dueOrdersError) {
                    loadDueTodayOrders();
                  } else {
                    setIsDueOrdersExpanded(true);
                  }
                }}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel="View Due Orders"
              >
                <Text style={styles.noticeActionPillText}>
                  {dueOrdersError ? 'Retry' : 'View Due Orders'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}

        {/* ==========================================
            C. MAIN SEARCH CARD: CUSTOMER / INVOICE
            ========================================== */}
        <View
          style={[
            styles.mainSearchCard,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          {/* Card Header */}
          <View style={styles.cardHeaderRow}>
            <View style={styles.cardHeaderSquircle}>
              <Icon name="person-outline" size={22} color="#FFFFFF" />
            </View>
            <View style={styles.cardHeaderTextColumn}>
              <Text style={[styles.cardHeaderTitle, { color: colors.textPrimary }]}>
                Search Customer / Invoice
              </Text>
              <Text style={[styles.cardHeaderSubtitle, { color: colors.textSecondary }]}>
                Lookup customer by name, mobile, ID, address, or search invoice #
              </Text>
            </View>
          </View>

          {/* Two Primary Action Buttons */}
          <View
            style={[
              styles.primaryActionsRow,
              isCompact && styles.primaryActionsRowCompact,
              isVeryNarrow && styles.primaryActionsRowVeryNarrow,
            ]}
          >
            {/* Find / Edit Order Button */}
            <TouchableOpacity
              style={[
                styles.secondaryActionBtn,
                {
                  backgroundColor: isDark ? colors.surfaceSecondary : '#FFFFFF',
                  borderColor: isDark ? colors.border : '#BFDBFE',
                },
                isCompact && styles.actionBtnCompact,
                isVeryNarrow && styles.actionBtnVeryNarrow,
              ]}
              onPress={() => router.push('/(tabs)/orders' as any)}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel="Find or Edit Order"
            >
              <Icon
                name="search-outline"
                size={isCompact ? 15 : 17}
                color={isDark ? '#60A5FA' : '#1765F5'}
              />
              <Text
                style={[
                  styles.secondaryActionBtnText,
                  { color: isDark ? '#60A5FA' : '#1765F5' },
                  isCompact && styles.actionBtnTextCompact,
                ]}
                numberOfLines={1}
                ellipsizeMode="tail"
                adjustsFontSizeToFit={true}
                minimumFontScale={0.75}
              >
                Find / Edit Order
              </Text>
            </TouchableOpacity>

            {/* Add New Customer Button */}
            <TouchableOpacity
              style={[
                styles.primaryActionBtn,
                isCompact && styles.actionBtnCompact,
                isVeryNarrow && styles.actionBtnVeryNarrow,
              ]}
              onPress={() => router.push('/(tabs)/customers' as any)}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel="Add New Customer"
            >
              <Icon name="add" size={isCompact ? 16 : 18} color="#FFFFFF" />
              <Text
                style={[styles.primaryActionBtnText, isCompact && styles.actionBtnTextCompact]}
                numberOfLines={1}
                ellipsizeMode="tail"
                adjustsFontSizeToFit={true}
                minimumFontScale={0.75}
              >
                Add New Customer
              </Text>
            </TouchableOpacity>
          </View>

          {/* Inner Search Box with Field Selector */}
          <View
            style={[
              styles.innerSearchBoxContainer,
              {
                backgroundColor: isDark ? colors.surfaceSecondary : '#F8FAFC',
                borderColor: colors.border,
              },
            ]}
          >
            {/* Field Selector Dropdown Pill */}
            <TouchableOpacity
              style={[
                styles.fieldSelectorPill,
                {
                  backgroundColor: isDark ? colors.surface : '#FFFFFF',
                  borderColor: colors.border,
                },
              ]}
              onPress={() => setFieldPickerVisible(true)}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel={`Filter Search Field: ${currentFieldOption.label}`}
            >
              <Text style={[styles.fieldSelectorPillText, { color: colors.textPrimary }]}>
                {currentFieldOption.label}
              </Text>
              <Icon name="chevron-down" size={14} color={colors.textSecondary} />
            </TouchableOpacity>

            {/* Search Input Row */}
            <View
              style={[
                styles.searchInputRow,
                {
                  backgroundColor: isDark ? colors.surface : '#FFFFFF',
                  borderColor: colors.border,
                },
              ]}
            >
              <Icon
                name="search-outline"
                size={19}
                color={colors.textMuted}
                style={styles.searchIconStyle}
              />
              <TextInput
                style={[styles.searchTextInput, { color: colors.textPrimary }]}
                placeholder={currentFieldOption.placeholder}
                placeholderTextColor={colors.textMuted}
                value={searchQuery}
                onChangeText={setSearchQuery}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="search"
                accessibilityLabel="Search customer or invoice"
              />
              {isSearching ? (
                <ActivityIndicator size="small" color="#1765F5" style={{ marginRight: 6 }} />
              ) : searchQuery.length > 0 ? (
                <TouchableOpacity
                  onPress={() => {
                    setSearchQuery('');
                    setCustomerResults([]);
                    setOrderResults([]);
                    setSearchError(null);
                  }}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessibilityLabel="Clear Search"
                >
                  <Icon name="close-circle" size={18} color="#94A3B8" style={{ marginRight: 6 }} />
                </TouchableOpacity>
              ) : null}
            </View>
          </View>

          {/* Selected Customer Active Banner */}
          {selectedCustomer ? (
            <View
              style={[
                styles.selectedCustomerBanner,
                {
                  backgroundColor: isDark ? colors.surfaceSecondary : '#EFF6FF',
                  borderColor: isDark ? colors.border : '#BFDBFE',
                },
              ]}
            >
              <View style={styles.selectedCustomerInfoRow}>
                <View style={styles.selectedAvatarCircle}>
                  <Text style={styles.selectedAvatarText}>
                    {getInitials(selectedCustomer.name)}
                  </Text>
                </View>
                <View style={{ flex: 1, marginLeft: 12 }}>
                  <View
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}
                  >
                    <Text
                      style={[styles.selectedCustomerName, { color: colors.textPrimary }]}
                      numberOfLines={1}
                    >
                      {selectedCustomer.name}
                    </Text>
                    {selectedCustomer.membership && selectedCustomer.membership !== 'NONE' ? (
                      <View style={styles.tierBadge}>
                        <Text style={styles.tierBadgeText}>{selectedCustomer.membership}</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={[styles.selectedCustomerPhone, { color: colors.textSecondary }]}>
                    {selectedCustomer.phone}
                  </Text>
                  {formatCustomerCode(selectedCustomer) ? (
                    <Text style={styles.selectedCustomerCode}>
                      #{formatCustomerCode(selectedCustomer)}
                    </Text>
                  ) : null}
                  {selectedCustomer.address ? (
                    <Text
                      style={[styles.selectedCustomerAddress, { color: colors.textMuted }]}
                      numberOfLines={1}
                    >
                      {selectedCustomer.address}
                    </Text>
                  ) : null}
                </View>
                <TouchableOpacity
                  onPress={handleClearSelectedCustomer}
                  style={styles.changeCustomerPill}
                  accessibilityRole="button"
                  accessibilityLabel="Change Customer"
                >
                  <Text style={styles.changeCustomerPillText}>Change</Text>
                </TouchableOpacity>
              </View>

              {/* Responsive Customer Actions: Row 1 has the two primary order actions, Row 2 has the profile action */}
              <View style={styles.customerActionButtonsContainer}>
                <View style={styles.customerOrderActionsRow}>
                  {/* 1. Create Per-Piece Order */}
                  <TouchableOpacity
                    style={styles.customerPerPieceBtn}
                    onPress={() =>
                      handleStartOrderForCustomer(selectedCustomer, 'PIECES', 'LAUNDRY')
                    }
                    activeOpacity={0.8}
                    accessibilityRole="button"
                    accessibilityLabel={`Create Per-Piece Order for ${selectedCustomer.name}`}
                  >
                    <Icon
                      name="shirt-outline"
                      size={16}
                      color="#FFFFFF"
                      style={{ marginRight: 6 }}
                    />
                    <Text style={styles.customerPerPieceBtnText} numberOfLines={1}>
                      Per-Piece Order
                    </Text>
                  </TouchableOpacity>

                  {/* 2. Create Per-Weight Order */}
                  <TouchableOpacity
                    style={styles.customerPerWeightBtn}
                    onPress={() =>
                      handleStartOrderForCustomer(selectedCustomer, 'WEIGHT', 'LAUNDRY')
                    }
                    activeOpacity={0.8}
                    accessibilityRole="button"
                    accessibilityLabel={`Create Per-Weight Order for ${selectedCustomer.name}`}
                  >
                    <Icon
                      name="scale-outline"
                      size={16}
                      color="#FFFFFF"
                      style={{ marginRight: 6 }}
                    />
                    <Text style={styles.customerPerWeightBtnText} numberOfLines={1}>
                      Per-Weight Order
                    </Text>
                  </TouchableOpacity>
                </View>

                {/* 3. View Profile Action */}
                <TouchableOpacity
                  style={styles.customerProfileBtn}
                  onPress={() => handleViewCustomerProfile(selectedCustomer)}
                  activeOpacity={0.75}
                  accessibilityRole="button"
                  accessibilityLabel={`View Profile for ${selectedCustomer.name}`}
                >
                  <Icon
                    name="person-outline"
                    size={15}
                    color="#0284C7"
                    style={{ marginRight: 6 }}
                  />
                  <Text style={styles.customerProfileBtnText} numberOfLines={1}>
                    Profile
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : null}

          {/* Dropdown Customer Results */}
          {!selectedCustomer && customerResults.length > 0 ? (
            <View style={styles.resultsContainer}>
              <Text style={[styles.resultsSectionHeader, { color: colors.textSecondary }]}>
                Customer Matches ({customerResults.length})
              </Text>
              {customerResults.map((cust) => (
                <TouchableOpacity
                  key={cust.id}
                  style={[
                    styles.resultCustomerCard,
                    {
                      backgroundColor: isDark ? colors.surfaceSecondary : '#F8FAFC',
                      borderColor: colors.border,
                    },
                  ]}
                  onPress={() => handleSelectCustomer(cust)}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel={`Select Customer ${cust.name}`}
                >
                  <View style={styles.resultAvatarCircle}>
                    <Text style={styles.resultAvatarText}>{getInitials(cust.name)}</Text>
                  </View>
                  <View style={{ flex: 1, marginLeft: 10 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Text
                        style={[styles.resultCustomerName, { color: colors.textPrimary }]}
                        numberOfLines={1}
                      >
                        {cust.name}
                      </Text>
                      {cust.membership && cust.membership !== 'NONE' ? (
                        <View style={styles.tierBadgeSmall}>
                          <Text style={styles.tierBadgeTextSmall}>{cust.membership}</Text>
                        </View>
                      ) : null}
                    </View>
                    <Text style={[styles.resultCustomerPhone, { color: colors.textSecondary }]}>
                      {cust.phone}
                    </Text>
                    {cust.address ? (
                      <Text
                        style={[styles.resultCustomerAddress, { color: colors.textMuted }]}
                        numberOfLines={1}
                      >
                        {cust.address}
                      </Text>
                    ) : null}
                  </View>
                  <View style={styles.selectCustomerPill}>
                    <Text style={styles.selectCustomerPillText}>Select</Text>
                  </View>
                </TouchableOpacity>
              ))}
            </View>
          ) : null}

          {/* Dropdown Order / Invoice Results */}
          {!selectedCustomer && orderResults.length > 0 ? (
            <View style={styles.resultsContainer}>
              <Text style={[styles.resultsSectionHeader, { color: colors.textSecondary }]}>
                Invoice / Order Matches ({orderResults.length})
              </Text>
              {orderResults.map((order) => {
                const statusColors = ORDER_STATUS_COLORS[order.status as OrderStatus] || {
                  bg: '#f1f5f9',
                  text: '#475569',
                  border: '#cbd5e1',
                };
                const orderNumDisplay = order.orderNumber.startsWith('GF-')
                  ? `#${order.orderNumber}`
                  : order.orderNumber.startsWith('#')
                    ? order.orderNumber
                    : `#GF-${order.orderNumber}`;

                return (
                  <TouchableOpacity
                    key={order.id}
                    style={[
                      styles.resultOrderCard,
                      {
                        backgroundColor: isDark ? colors.surfaceSecondary : '#F8FAFC',
                        borderColor: colors.border,
                      },
                    ]}
                    onPress={() => {
                      setActiveOrderId(order.id);
                      setOrderDetailVisible(true);
                    }}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                    accessibilityLabel={`View Order ${orderNumDisplay}`}
                  >
                    <View style={styles.orderSquircleSmall}>
                      <Icon name="shirt-outline" size={18} color="#1765F5" />
                    </View>
                    <View style={{ flex: 1, marginLeft: 10 }}>
                      <Text style={[styles.resultOrderNumber, { color: colors.textPrimary }]}>
                        {orderNumDisplay}
                      </Text>
                      <Text
                        style={[styles.resultOrderCustomer, { color: colors.textSecondary }]}
                        numberOfLines={1}
                      >
                        {order.customerName || (order as any).customer?.name || 'Customer'}
                      </Text>
                      <Text style={[styles.resultOrderMeta, { color: colors.textMuted }]}>
                        Due: {formatDate(order.effectiveDueDate || order.orderDate)} • ₹
                        {order.totalAmount.toFixed(0)}
                      </Text>
                    </View>
                    <View
                      style={[
                        styles.statusChipSmall,
                        { backgroundColor: statusColors.bg, borderColor: statusColors.border },
                      ]}
                    >
                      <Text style={[styles.statusChipTextSmall, { color: statusColors.text }]}>
                        {order.status.replace(/_/g, ' ')}
                      </Text>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
          ) : null}

          {/* Empty Search Result with Customer Creation CTA */}
          {!selectedCustomer &&
          searchQuery.trim().length >= 2 &&
          !isSearching &&
          customerResults.length === 0 &&
          orderResults.length === 0 ? (
            <View style={styles.emptySearchNoticeBox}>
              <Text style={styles.emptySearchNoticeText}>
                No customer or invoice found matching "{searchQuery}"
              </Text>
              <TouchableOpacity
                style={styles.registerCustomerCtaBtn}
                onPress={() => router.push('/(tabs)/customers' as any)}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel="Register New Customer"
              >
                <Icon
                  name="person-add-outline"
                  size={16}
                  color="#1765F5"
                  style={{ marginRight: 6 }}
                />
                <Text style={styles.registerCustomerCtaBtnText}>+ Register New Customer</Text>
              </TouchableOpacity>
            </View>
          ) : null}

          {/* Search Error State */}
          {searchError ? (
            <View style={styles.searchErrorNoticeBox}>
              <Text style={styles.searchErrorNoticeText}>⚠️ {searchError}</Text>
            </View>
          ) : null}
        </View>

        {/* ==========================================
            D. TODAY'S DUE ORDERS CARD
            ========================================== */}
        <View
          style={[
            styles.dueOrdersCard,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          {/* Header Row */}
          <View style={styles.cardHeaderRow}>
            <View style={styles.cardHeaderSquircle}>
              <Icon name="time-outline" size={22} color="#FFFFFF" />
            </View>
            <View style={styles.cardHeaderTextColumn}>
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Text style={[styles.cardHeaderTitle, { color: colors.textPrimary }]}>
                  Today's Due Orders
                </Text>
                <View style={styles.dueCountBadgePill}>
                  {loadingDueOrders && dueTotalCount === null ? (
                    <ActivityIndicator
                      size="small"
                      color="#FFFFFF"
                      style={{ transform: [{ scale: 0.7 }] }}
                    />
                  ) : (
                    <Text style={styles.dueCountBadgePillText}>
                      {dueOrdersError ? '!' : (dueTotalCount ?? 0)}
                    </Text>
                  )}
                </View>
              </View>
              <Text style={[styles.cardHeaderSubtitle, { color: colors.textSecondary }]}>
                Orders requiring attention today
              </Text>
            </View>
          </View>

          {/* Full-width Toggle / Navigation Button */}
          <TouchableOpacity
            style={styles.viewDueOrdersFullBtn}
            onPress={() => setIsDueOrdersExpanded((prev) => !prev)}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel="View Today's Due Orders"
          >
            <Icon
              name={isDueOrdersExpanded ? 'chevron-up' : 'chevron-down'}
              size={18}
              color="#FFFFFF"
            />
            <Text style={styles.viewDueOrdersFullBtnText}>
              {isDueOrdersExpanded
                ? "Hide Today's Due Orders"
                : `View Today's Due Orders ${dueTotalCount != null ? dueTotalCount : dueOrders.length > 0 ? dueOrders.length : ''}`.trim()}
            </Text>
          </TouchableOpacity>

          {/* Expanded Due Orders List */}
          {isDueOrdersExpanded ? (
            <View style={styles.expandedDueOrdersContainer}>
              {loadingDueOrders && !isRefreshing ? (
                <View style={styles.loadingDueBox}>
                  <ActivityIndicator size="small" color="#1765F5" />
                  <Text style={styles.loadingDueText}>Loading today's due orders...</Text>
                </View>
              ) : dueOrdersError ? (
                <View style={styles.errorDueBox}>
                  <Icon
                    name="alert-circle-outline"
                    size={20}
                    color="#b91c1c"
                    style={{ marginRight: 6 }}
                  />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.errorDueText}>{dueOrdersError}</Text>
                  </View>
                  <TouchableOpacity style={styles.retryDueBtn} onPress={loadDueTodayOrders}>
                    <Text style={styles.retryDueBtnText}>Retry</Text>
                  </TouchableOpacity>
                </View>
              ) : dueOrders.length === 0 ? (
                <View style={styles.emptyDueMessageBox}>
                  <Icon name="checkmark-done-circle-outline" size={36} color="#10b981" />
                  <Text style={styles.emptyDueMessageTitle}>All caught up!</Text>
                  <Text style={styles.emptyDueMessageSub}>
                    No orders are currently due today for this branch.
                  </Text>
                </View>
              ) : (
                <View style={styles.dueOrdersList}>
                  {dueOrders.map((order) => {
                    const statusColors = ORDER_STATUS_COLORS[order.status as OrderStatus] || {
                      bg: '#f1f5f9',
                      text: '#475569',
                      border: '#cbd5e1',
                    };
                    const orderNumDisplay = order.orderNumber.startsWith('GF-')
                      ? `#${order.orderNumber}`
                      : order.orderNumber.startsWith('#')
                        ? order.orderNumber
                        : `#GF-${order.orderNumber}`;

                    return (
                      <TouchableOpacity
                        key={order.id}
                        style={[
                          styles.dueOrderItemCard,
                          {
                            backgroundColor: isDark ? colors.surfaceSecondary : '#F8FAFC',
                            borderColor: colors.border,
                          },
                        ]}
                        onPress={() => {
                          setActiveOrderId(order.id);
                          setOrderDetailVisible(true);
                        }}
                        activeOpacity={0.7}
                        accessibilityRole="button"
                        accessibilityLabel={`Order ${orderNumDisplay}`}
                      >
                        <View style={styles.garmentSquircleSmall}>
                          <Icon name="shirt-outline" size={19} color={colors.primary} />
                        </View>
                        <View style={styles.dueOrderCenterColumn}>
                          <Text style={[styles.dueOrderNumberText, { color: colors.textPrimary }]}>
                            {orderNumDisplay}
                          </Text>
                          <Text
                            style={[styles.dueOrderCustomerText, { color: colors.textSecondary }]}
                            numberOfLines={1}
                          >
                            {order.customerName || (order as any).customer?.name || 'Customer'}
                          </Text>
                          <Text style={[styles.dueOrderSubText, { color: colors.textMuted }]}>
                            Due: {formatDate(order.effectiveDueDate || order.orderDate)} • ₹
                            {order.totalAmount.toFixed(0)}
                          </Text>
                        </View>
                        <View style={styles.dueOrderRightColumn}>
                          <View
                            style={[
                              styles.statusChipSmall,
                              {
                                backgroundColor: statusColors.bg,
                                borderColor: statusColors.border,
                              },
                            ]}
                          >
                            <Text
                              style={[styles.statusChipTextSmall, { color: statusColors.text }]}
                            >
                              {order.status.replace(/_/g, ' ')}
                            </Text>
                          </View>
                          <Icon name="chevron-forward" size={17} color={colors.textMuted} />
                        </View>
                      </TouchableOpacity>
                    );
                  })}

                  {/* View all in orders tab */}
                  <TouchableOpacity
                    style={styles.viewAllOrdersLink}
                    onPress={() => router.push('/(tabs)/orders' as any)}
                    accessibilityRole="button"
                    accessibilityLabel="Open Full Orders List"
                  >
                    <Text style={[styles.viewAllOrdersLinkText, { color: colors.primary }]}>
                      View All in Orders Screen →
                    </Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          ) : null}
        </View>

        {/* ==========================================
            E. BOTTOM DECORATIVE LAUNDRY ILLUSTRATION
            ========================================== */}
        <View style={styles.bottomIllustrationContainer} pointerEvents="none">
          {/* Subtle background waves */}
          <View style={styles.softWaveBackdrop} />

          {/* Left Decorative Botanical Leaves */}
          <View style={styles.leafClusterLeft}>
            <View style={[styles.leafPetal, { transform: [{ rotate: '-35deg' }] }]} />
            <View
              style={[styles.leafPetal, { transform: [{ rotate: '-10deg' }], marginTop: -10 }]}
            />
          </View>

          {/* Center Washing Machine */}
          <View style={styles.washingMachineBody}>
            {/* Top Control Panel */}
            <View style={styles.machineTopPanel}>
              <View style={styles.machineDialKnob} />
              <View style={styles.machineControlDotsGroup}>
                <View style={styles.machineDot} />
                <View style={styles.machineDot} />
                <View style={styles.machineDot} />
              </View>
            </View>

            {/* Circular Drum Door */}
            <View style={styles.machineDrumOuterCircle}>
              <View style={styles.machineDrumInnerCircle}>
                <View style={styles.waterWaveHighlight} />
              </View>
            </View>
          </View>

          {/* Right Folded Towels Stack */}
          <View style={styles.towelsStackContainer}>
            <View style={[styles.foldedTowel, { backgroundColor: '#E2E8F0' }]} />
            <View style={[styles.foldedTowel, { backgroundColor: '#DBEAFE' }]} />
            <View style={[styles.foldedTowel, { backgroundColor: '#BFDBFE' }]} />
          </View>

          {/* Right Decorative Botanical Leaves */}
          <View style={styles.leafClusterRight}>
            <View style={[styles.leafPetal, { transform: [{ rotate: '35deg' }] }]} />
            <View style={[styles.leafPetal, { transform: [{ rotate: '15deg' }], marginTop: -8 }]} />
          </View>

          {/* Subtle Dot Grid Accent */}
          <View style={styles.dotGridAccent}>
            <View style={styles.dotGridRow}>
              <View style={styles.gridDot} />
              <View style={styles.gridDot} />
              <View style={styles.gridDot} />
            </View>
            <View style={styles.dotGridRow}>
              <View style={styles.gridDot} />
              <View style={styles.gridDot} />
              <View style={styles.gridDot} />
            </View>
            <View style={styles.dotGridRow}>
              <View style={styles.gridDot} />
              <View style={styles.gridDot} />
              <View style={styles.gridDot} />
            </View>
          </View>
        </View>
      </ScrollView>

      {/* ==========================================
          MODAL: SEARCH FIELD SELECTOR
          ========================================== */}
      <Modal
        visible={fieldPickerVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setFieldPickerVisible(false)}
      >
        <Pressable style={styles.modalOverlayBackdrop} onPress={() => setFieldPickerVisible(false)}>
          <View
            style={[
              styles.fieldPickerModalCard,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <View style={styles.fieldPickerHeaderRow}>
              <Text style={[styles.fieldPickerTitle, { color: colors.textPrimary }]}>
                Search Field
              </Text>
              <TouchableOpacity
                onPress={() => setFieldPickerVisible(false)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityLabel="Close Field Picker"
              >
                <Icon name="close" size={20} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            {SEARCH_FIELD_OPTIONS.map((opt) => {
              const isSelected = opt.key === selectedField;
              return (
                <TouchableOpacity
                  key={opt.key}
                  style={[
                    styles.fieldPickerOptionRow,
                    {
                      backgroundColor: isSelected
                        ? colors.primaryBg
                        : isDark
                          ? colors.surfaceSecondary
                          : '#F8FAFC',
                      borderColor: colors.border,
                    },
                    isSelected && styles.fieldPickerOptionRowSelected,
                  ]}
                  onPress={() => {
                    setSelectedField(opt.key);
                    setFieldPickerVisible(false);
                  }}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel={`Select ${opt.label}`}
                >
                  <Text
                    style={[
                      styles.fieldPickerOptionText,
                      { color: isSelected ? colors.primary : colors.textPrimary },
                      isSelected && styles.fieldPickerOptionTextSelected,
                    ]}
                  >
                    {opt.label}
                  </Text>
                  {isSelected ? <Icon name="checkmark" size={18} color={colors.primary} /> : null}
                </TouchableOpacity>
              );
            })}
          </View>
        </Pressable>
      </Modal>

      {/* Order Wizard Modal integration */}
      <OrderWizardModal
        visible={wizardVisible}
        draft={null}
        initialCustomer={wizardCustomer}
        initialEntryMode={wizardEntryMode}
        initialWorkflow={wizardWorkflow}
        storeId={(!isAllBranches && activeBranchId) || session?.storeId || 'store-kp-001'}
        userRole={session?.role || 'COUNTER'}
        onClose={() => {
          setWizardVisible(false);
          setWizardCustomer(null);
        }}
        onOrderSavedOrSubmitted={() => {
          setWizardVisible(false);
          setWizardCustomer(null);
          loadDueTodayOrders();
          loadOfflineDraftCount();
        }}
        onViewOrderDetail={(orderId) => {
          setActiveOrderId(orderId);
          setOrderDetailVisible(true);
        }}
      />

      {/* Customer Profile Modal integration */}
      <CustomerProfileModal
        visible={customerProfileVisible}
        customer={profileCustomer}
        onClose={() => {
          setCustomerProfileVisible(false);
          setProfileCustomer(null);
        }}
        onCreatePerPieceOrder={(cust) => {
          handleStartOrderForCustomer(cust, 'PIECES', 'LAUNDRY');
        }}
        onCreatePerWeightOrder={(cust) => {
          handleStartOrderForCustomer(cust, 'WEIGHT', 'LAUNDRY');
        }}
        onReturnToSearch={() => {
          handleClearSelectedCustomer();
        }}
        onViewOrder={(orderId) => {
          setActiveOrderId(orderId);
          setOrderDetailVisible(true);
        }}
        onCustomerUpdated={(updated) => {
          setProfileCustomer(updated);
          setSelectedCustomer(updated);
        }}
      />

      {/* Order Detail Modal integration */}
      <OrderDetailModal
        visible={orderDetailVisible}
        orderId={activeOrderId}
        userRole={session?.role}
        onClose={() => {
          setOrderDetailVisible(false);
          setActiveOrderId(null);
        }}
        onOrderUpdated={() => {
          loadDueTodayOrders();
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#F0F6FF',
  },
  container: {
    flex: 1,
    backgroundColor: '#F0F6FF',
  },
  scrollContent: {
    paddingHorizontal: 16,
  },

  // ==========================================
  // A. HEADER STYLES
  // ==========================================
  headerContainer: {
    marginBottom: 16,
  },
  headerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  headerLeftGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    minWidth: 140,
  },
  brandIconSquircle: {
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    shadowColor: '#1765F5',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 3,
    elevation: 2,
  },
  brandTextGroup: {
    marginLeft: 10,
    flex: 1,
  },
  brandTitleText: {
    fontSize: 17,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  brandAccentText: {
    color: '#1765F5',
  },
  branchSubtitleText: {
    fontSize: 13,
    fontWeight: '500',
    color: '#64748B',
    marginTop: 2,
  },
  headerActionGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  circleActionButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 3,
    elevation: 1,
  },
  userRoleLineText: {
    fontSize: 11,
    fontWeight: '600',
    marginTop: 2,
  },

  // ==========================================
  // B. NOTICE CARD STYLES
  // ==========================================
  noticeCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    position: 'relative',
    shadowColor: '#1E40AF',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 8,
    elevation: 2,
  },
  noticeDismissBtn: {
    position: 'absolute',
    top: 12,
    right: 12,
    zIndex: 10,
    padding: 4,
  },
  noticeContentRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  noticeIconSquircle: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: '#1765F5',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#1765F5',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
    elevation: 2,
  },
  noticeTextColumn: {
    flex: 1,
    marginHorizontal: 12,
  },
  noticeTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F172A',
  },
  noticeSubText: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 3,
    lineHeight: 16,
  },
  noticeActionPill: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  noticeActionPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1765F5',
  },

  // ==========================================
  // C. MAIN SEARCH CARD STYLES
  // ==========================================
  mainSearchCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#E0ECFF',
    shadowColor: '#1E40AF',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.05,
    shadowRadius: 10,
    elevation: 2,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  cardHeaderSquircle: {
    width: 44,
    height: 44,
    borderRadius: 13,
    backgroundColor: '#1765F5',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#1765F5',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
    elevation: 2,
  },
  cardHeaderTextColumn: {
    marginLeft: 12,
    flex: 1,
  },
  cardHeaderTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
  },
  cardHeaderSubtitle: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
    lineHeight: 16,
  },

  // Two Primary Action Buttons
  primaryActionsRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 14,
  },
  primaryActionsRowCompact: {
    gap: 6,
  },
  primaryActionsRowVeryNarrow: {
    flexDirection: 'column',
    gap: 8,
  },
  secondaryActionBtn: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#BFDBFE',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 6,
  },
  secondaryActionBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#1765F5',
    flexShrink: 1,
    textAlign: 'center',
  },
  primaryActionBtn: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#1765F5',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 6,
    shadowColor: '#1765F5',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 2,
  },
  primaryActionBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#FFFFFF',
    flexShrink: 1,
    textAlign: 'center',
  },
  actionBtnCompact: {
    paddingHorizontal: 5,
    gap: 3,
  },
  actionBtnTextCompact: {
    fontSize: 12,
  },
  actionBtnVeryNarrow: {
    width: '100%',
    height: 44,
  },

  // Inner Search Container
  innerSearchBoxContainer: {
    marginTop: 14,
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  fieldSelectorPill: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    paddingHorizontal: 10,
    paddingVertical: 5,
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    marginBottom: 8,
  },
  fieldSelectorPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#334155',
  },
  searchInputRow: {
    height: 44,
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
  },
  searchIconStyle: {
    marginRight: 8,
  },
  searchTextInput: {
    flex: 1,
    fontSize: 13,
    color: '#0F172A',
    paddingVertical: 0,
  },

  // Selected Customer Active Banner
  selectedCustomerBanner: {
    marginTop: 12,
    backgroundColor: '#F0F9FF',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1.5,
    borderColor: '#BAE6FD',
  },
  selectedCustomerInfoRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  selectedAvatarCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#1765F5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  selectedAvatarText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  selectedCustomerName: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  selectedCustomerPhone: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 1,
  },
  selectedCustomerAddress: {
    fontSize: 11,
    color: '#94A3B8',
    marginTop: 2,
  },
  selectedCustomerCode: {
    fontSize: 11,
    color: '#0284C7',
    fontWeight: '600',
    marginTop: 1,
  },
  tierBadge: {
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  tierBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#B45309',
  },
  changeCustomerPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#BAE6FD',
  },
  changeCustomerPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0284C7',
  },
  customerActionButtonsContainer: {
    marginTop: 12,
    gap: 8,
  },
  customerOrderActionsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  customerPerPieceBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 10,
    backgroundColor: '#1765F5',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
    shadowColor: '#1765F5',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.2,
    shadowRadius: 3,
    elevation: 2,
  },
  customerPerPieceBtnText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '700',
  },
  customerPerWeightBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 10,
    backgroundColor: '#0284C7',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
    shadowColor: '#0284C7',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.2,
    shadowRadius: 3,
    elevation: 2,
  },
  customerPerWeightBtnText: {
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '700',
  },
  customerProfileBtn: {
    minHeight: 44,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#BAE6FD',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  customerProfileBtnText: {
    color: '#0284C7',
    fontSize: 13,
    fontWeight: '700',
  },

  // Results Styles
  resultsContainer: {
    marginTop: 12,
  },
  resultsSectionHeader: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#64748B',
    marginBottom: 8,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  resultCustomerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 10,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 6,
  },
  resultAvatarCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  resultAvatarText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#475569',
  },
  resultCustomerName: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#0F172A',
  },
  resultCustomerPhone: {
    fontSize: 11.5,
    color: '#64748B',
    marginTop: 1,
  },
  resultCustomerAddress: {
    fontSize: 11,
    color: '#94A3B8',
    marginTop: 1,
  },
  tierBadgeSmall: {
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
  },
  tierBadgeTextSmall: {
    fontSize: 9,
    fontWeight: '800',
    color: '#B45309',
  },
  selectCustomerPill: {
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  selectCustomerPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1765F5',
  },

  // Result Order Card
  resultOrderCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 10,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 6,
  },
  orderSquircleSmall: {
    width: 34,
    height: 34,
    borderRadius: 8,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  resultOrderNumber: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F172A',
  },
  resultOrderCustomer: {
    fontSize: 12,
    color: '#334155',
    fontWeight: '500',
    marginTop: 1,
  },
  resultOrderMeta: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 1,
  },
  statusChipSmall: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 5,
    borderWidth: 1,
  },
  statusChipTextSmall: {
    fontSize: 9.5,
    fontWeight: '700',
  },

  // Empty Search / Error State
  emptySearchNoticeBox: {
    marginTop: 12,
    padding: 14,
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  emptySearchNoticeText: {
    fontSize: 13,
    color: '#64748B',
    marginBottom: 8,
    textAlign: 'center',
  },
  registerCustomerCtaBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 14,
    backgroundColor: '#EFF6FF',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#BFDBFE',
    minHeight: 40,
  },
  registerCustomerCtaBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1765F5',
  },
  searchErrorNoticeBox: {
    marginTop: 10,
    padding: 10,
    backgroundColor: '#FEF2F2',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  searchErrorNoticeText: {
    fontSize: 12,
    color: '#B91C1C',
  },

  // ==========================================
  // D. TODAY'S DUE ORDERS CARD STYLES
  // ==========================================
  dueOrdersCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    padding: 16,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: '#E0ECFF',
    shadowColor: '#1E40AF',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.05,
    shadowRadius: 10,
    elevation: 2,
  },
  dueCountBadgePill: {
    backgroundColor: '#1765F5',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
    marginLeft: 8,
  },
  dueCountBadgePillText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  viewDueOrdersFullBtn: {
    height: 48,
    borderRadius: 12,
    backgroundColor: '#1765F5',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 14,
    shadowColor: '#1765F5',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 5,
    elevation: 2,
  },
  viewDueOrdersFullBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  expandedDueOrdersContainer: {
    marginTop: 14,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    paddingTop: 12,
  },
  dueOrdersList: {
    gap: 8,
  },
  dueOrderItemCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  garmentSquircleSmall: {
    width: 36,
    height: 36,
    borderRadius: 9,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dueOrderCenterColumn: {
    flex: 1,
    marginLeft: 10,
  },
  dueOrderNumberText: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#0F172A',
  },
  dueOrderCustomerText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#334155',
    marginTop: 1,
  },
  dueOrderSubText: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 1,
  },
  dueOrderRightColumn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  loadingDueBox: {
    paddingVertical: 18,
    alignItems: 'center',
  },
  loadingDueText: {
    marginTop: 6,
    fontSize: 12,
    color: '#64748B',
  },
  emptyDueMessageBox: {
    paddingVertical: 18,
    alignItems: 'center',
  },
  emptyDueMessageTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
    marginTop: 8,
  },
  emptyDueMessageSub: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
    textAlign: 'center',
  },
  errorDueBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF2F2',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  errorDueText: {
    fontSize: 12,
    color: '#B91C1C',
  },
  retryDueBtn: {
    backgroundColor: '#EF4444',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    marginLeft: 6,
  },
  retryDueBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  viewAllOrdersLink: {
    alignItems: 'center',
    paddingVertical: 10,
    marginTop: 4,
  },
  viewAllOrdersLinkText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#1765F5',
  },

  // ==========================================
  // E. BOTTOM DECORATIVE LAUNDRY ILLUSTRATION
  // ==========================================
  bottomIllustrationContainer: {
    marginTop: 8,
    height: 150,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    overflow: 'hidden',
  },
  softWaveBackdrop: {
    position: 'absolute',
    bottom: -20,
    left: -20,
    right: -20,
    height: 120,
    backgroundColor: '#E0ECFF',
    borderTopLeftRadius: 100,
    borderTopRightRadius: 100,
    opacity: 0.6,
  },
  leafClusterLeft: {
    position: 'absolute',
    left: 28,
    bottom: 24,
    alignItems: 'center',
  },
  leafClusterRight: {
    position: 'absolute',
    right: 28,
    bottom: 24,
    alignItems: 'center',
  },
  leafPetal: {
    width: 26,
    height: 52,
    borderRadius: 26,
    backgroundColor: '#BAE6FD',
    opacity: 0.7,
  },
  washingMachineBody: {
    width: 96,
    height: 114,
    borderRadius: 18,
    backgroundColor: '#FFFFFF',
    borderWidth: 2.5,
    borderColor: '#BFDBFE',
    alignItems: 'center',
    paddingTop: 8,
    shadowColor: '#1E40AF',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 3,
  },
  machineTopPanel: {
    width: '84%',
    height: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: 1.5,
    borderBottomColor: '#E2E8F0',
    paddingBottom: 4,
    marginBottom: 10,
  },
  machineDialKnob: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#94A3B8',
  },
  machineControlDotsGroup: {
    flexDirection: 'row',
    gap: 3,
  },
  machineDot: {
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#CBD5E1',
  },
  machineDrumOuterCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#EFF6FF',
    borderWidth: 4,
    borderColor: '#BFDBFE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  machineDrumInnerCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#1765F5',
    position: 'relative',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  waterWaveHighlight: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#38BDF8',
    opacity: 0.8,
  },
  towelsStackContainer: {
    position: 'absolute',
    right: 80,
    bottom: 24,
    gap: 3,
  },
  foldedTowel: {
    width: 42,
    height: 8,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  dotGridAccent: {
    position: 'absolute',
    right: 20,
    top: 20,
    gap: 4,
  },
  dotGridRow: {
    flexDirection: 'row',
    gap: 4,
  },
  gridDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: '#BFDBFE',
    opacity: 0.7,
  },

  // ==========================================
  // FIELD PICKER MODAL STYLES
  // ==========================================
  modalOverlayBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  fieldPickerModalCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 18,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.15,
    shadowRadius: 16,
    elevation: 6,
  },
  fieldPickerHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  fieldPickerTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
  },
  fieldPickerOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderRadius: 10,
  },
  fieldPickerOptionRowSelected: {
    backgroundColor: '#EFF6FF',
  },
  fieldPickerOptionText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#334155',
  },
  fieldPickerOptionTextSelected: {
    color: '#1765F5',
    fontWeight: '700',
  },
});
