import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Modal, View, Text, TouchableOpacity, StyleSheet, Platform, StatusBar } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  CustomerDTO,
  CreateOrderItemRequest,
  CreateOrderRequest,
  OrderWorkflowType,
  OrderEntryMode,
  PickupType,
  ExpressDeliveryOption,
  DueDateMode,
  GarmentCatalogDTO,
  ServiceTypeDTO,
  GarmentCategory,
  ServiceCategory,
  Role,
  resolveCatalogSelectionOnWorkflowChange,
  resolveCatalogSelectionOnServiceSelect,
  resolveCatalogSelectionOnCategoryChange,
  isItemCompatibleWithWorkflow,
  calculateOrderTotals,
  isDryCleanService,
  isWeightBasedCategory,
  resolveExpressOptionConfig,
  getDayOfWeekInTimezone,
  isPastCalendarDateInTimezone,
  parseManualDueDateInput,
  StoreConfigDTO,
} from '@growfast/shared-types';
import { useNetworkStatus } from '../../hooks/useNetworkStatus';
import { OrderDraft, saveDraft, queueDraftForSync, generateUUID } from '../../db/drafts';
import { getPhotosForDraft, PendingPhoto, deletePhoto } from '../../db/photos';
import { syncEngine } from '../../services/sync-engine';
import { apiClient } from '../../api/client';
import { useTheme } from '../../contexts/ThemeContext';
import { useNotification } from '../../contexts/NotificationContext';
import { useBranch } from '../../contexts/BranchContext';
import { NotificationOutlet } from '../NotificationHost';
import {
  alignPieceSlotsForQuantity,
  ensureItemPieceSlots,
  getStrictDraftPiecePhotos,
} from '../../utils/garment-photos';
import {
  applyCustomerSelection,
  clearCustomerSelection,
  resolveSubmissionCustomerId,
} from '../../utils/customer-selection';

// Modular Screen Components
import { CustomerStep } from './CustomerStep';
import { ServiceCategoryStep } from './ServiceCategoryStep';
import { isWeightBasedPricing } from '../../services/catalog-rules';
import { CatalogGridStep } from './CatalogGridStep';
import { ItemDetailsModal } from './ItemDetailsModal';
import { PieceExceptionModal } from './PieceExceptionModal';
import { OrderItemsReviewStep } from './OrderItemsReviewStep';
import { FinalReviewStep } from './FinalReviewStep';
import { OrderCreatedStep } from './OrderCreatedStep';
import { GrowFastLogo } from '../GrowFastLogo';
import { WizardProgressBar } from './WizardProgressBar';
import { WizardIcon } from './WizardIcon';

export type WizardStep =
  | 'CUSTOMER' // Screen 3 (Dev C)
  | 'SERVICE_CATEGORY' // Screen 4 (Dev B)
  | 'CATALOG_GRID' // Screen 5 (Dev B)
  | 'ITEMS_REVIEW' // Screen 7 (Dev B)
  | 'FINAL_REVIEW' // Screen 8 (Dev B)
  | 'ORDER_CREATED'; // Screen 9 (Dev B)

const STEPS: { key: WizardStep; label: string }[] = [
  { key: 'CUSTOMER', label: 'Customer' },
  { key: 'SERVICE_CATEGORY', label: 'Services' },
  { key: 'CATALOG_GRID', label: 'Catalog' },
  { key: 'ITEMS_REVIEW', label: 'Cart' },
  { key: 'FINAL_REVIEW', label: 'Review' },
  { key: 'ORDER_CREATED', label: 'Confirmed' },
];

// Offline Fallback Seed Catalog
const FALLBACK_GARMENTS: GarmentCatalogDTO[] = [
  { id: 'cat-shirt', name: 'Shirt / T-Shirt', category: GarmentCategory.MEN, isActive: true },
  { id: 'cat-trousers', name: 'Trousers / Pants', category: GarmentCategory.MEN, isActive: true },
  { id: 'cat-suit', name: '2-Piece Suit', category: GarmentCategory.MEN, isActive: true },
  { id: 'cat-kurta', name: 'Kurta / Pyjama', category: GarmentCategory.MEN, isActive: true },
  { id: 'cat-saree', name: 'Saree (Silk/Cotton)', category: GarmentCategory.WOMEN, isActive: true },
  { id: 'cat-dress', name: 'Dress / Gown', category: GarmentCategory.WOMEN, isActive: true },
  {
    id: 'cat-kids-frock',
    name: 'Kids Frock / Shorts',
    category: GarmentCategory.KIDS,
    isActive: true,
  },
  {
    id: 'cat-bedsheet',
    name: 'Bedsheet / Linen',
    category: GarmentCategory.HOUSEHOLD,
    isActive: true,
  },
  {
    id: 'cat-blanket',
    name: 'Blanket / Quilt',
    category: GarmentCategory.HOUSEHOLD,
    isActive: true,
  },
  {
    id: 'cat-shoes',
    name: 'Sneakers / Sport Shoes',
    category: GarmentCategory.SHOES,
    isActive: true,
  },
  {
    id: 'cat-special-suit',
    name: 'Designer Suit / Blazer',
    category: GarmentCategory.SPECIAL,
    isActive: true,
  },
  {
    id: 'cat-bag',
    name: 'Bag / Backpack',
    category: GarmentCategory.OTHERS,
    isActive: true,
  },
  {
    id: 'g-wb-1',
    name: 'Weight Based',
    category: GarmentCategory.WEIGHT_BASED,
    section: 'Per Piece Exception',
    isActive: true,
  },
  {
    id: 'cat-kg-wash',
    name: 'Wash & Fold (Per Kg)',
    category: GarmentCategory.WEIGHT_BASED,
    isActive: true,
  },
  {
    id: 'cat-kg-iron',
    name: 'Wash & Iron (Per Kg)',
    category: GarmentCategory.WEIGHT_BASED,
    isActive: true,
  },
];

const FALLBACK_SERVICES: ServiceTypeDTO[] = [
  {
    id: 'svc-wash-iron',
    name: 'Steam Iron',
    category: ServiceCategory.WASH_IRON,
    estimatedDays: 1,
    isActive: true,
  },
  {
    id: 'svc-wash-fold',
    name: 'Wash and Fold',
    category: ServiceCategory.WASH,
    estimatedDays: 2,
    isActive: true,
  },
  {
    id: 'svc-laundry-white',
    name: 'Laundry for White',
    category: ServiceCategory.WASH,
    estimatedDays: 2,
    isActive: true,
  },
  {
    id: 'svc-laundry-premium',
    name: 'Premium Laundry',
    category: ServiceCategory.WASH,
    estimatedDays: 3,
    isActive: true,
  },
  {
    id: 'svc-laundry-woolen',
    name: 'Woolen Laundry',
    category: ServiceCategory.WASH,
    estimatedDays: 3,
    isActive: true,
  },
  {
    id: 'srv-wash-iron',
    name: 'Starching',
    category: ServiceCategory.WASH_IRON,
    estimatedDays: 2,
    isActive: true,
  },
  {
    id: 'srv-dry-clean',
    name: 'Dry Clean',
    category: ServiceCategory.DRY_CLEAN,
    estimatedDays: 3,
    isActive: true,
  },
  {
    id: 'srv-shoe-clean',
    name: 'Shoe Cleaning',
    category: ServiceCategory.SHOE_CLEAN,
    estimatedDays: 3,
    isActive: true,
  },
];

const FALLBACK_PRICES = [
  { garmentCatalogId: 'cat-shirt', serviceTypeId: 'srv-wash-iron', price: 40 },
  { garmentCatalogId: 'cat-shirt', serviceTypeId: 'srv-dry-clean', price: 80 },
  { garmentCatalogId: 'cat-shirt', serviceTypeId: 'srv-steam-press', price: 25 },
  { garmentCatalogId: 'cat-trousers', serviceTypeId: 'srv-wash-iron', price: 50 },
  { garmentCatalogId: 'cat-trousers', serviceTypeId: 'srv-dry-clean', price: 90 },
  { garmentCatalogId: 'cat-suit', serviceTypeId: 'srv-dry-clean', price: 250 },
  { garmentCatalogId: 'cat-saree', serviceTypeId: 'srv-dry-clean', price: 180 },
  { garmentCatalogId: 'cat-saree', serviceTypeId: 'srv-wash-iron', price: 100 },
  { garmentCatalogId: 'cat-kids-frock', serviceTypeId: 'srv-wash-iron', price: 35 },
  { garmentCatalogId: 'cat-kids-frock', serviceTypeId: 'srv-dry-clean', price: 60 },
  { garmentCatalogId: 'cat-bedsheet', serviceTypeId: 'srv-wash-iron', price: 90 },
  { garmentCatalogId: 'cat-blanket', serviceTypeId: 'srv-dry-clean', price: 200 },
  { garmentCatalogId: 'cat-shoes', serviceTypeId: 'srv-shoe-clean', price: 150 },
  { garmentCatalogId: 'cat-special-suit', serviceTypeId: 'srv-dry-clean', price: 300 },
  { garmentCatalogId: 'cat-bag', serviceTypeId: 'srv-dry-clean', price: 120 },
  { garmentCatalogId: 'cat-kg-wash', serviceTypeId: 'svc-wash-fold', price: 80 },
  { garmentCatalogId: 'cat-kg-iron', serviceTypeId: 'svc-wash-iron', price: 95 },
  { garmentCatalogId: 'g-wb-1', serviceTypeId: 'svc-wash-iron', price: 95 },
  { garmentCatalogId: 'g-wb-1', serviceTypeId: 'svc-wash-fold', price: 80 },
  { garmentCatalogId: 'g-wb-1', serviceTypeId: 'svc-laundry-white', price: 110 },
  { garmentCatalogId: 'g-wb-1', serviceTypeId: 'svc-laundry-premium', price: 120 },
  { garmentCatalogId: 'g-wb-1', serviceTypeId: 'svc-laundry-woolen', price: 140 },
  { garmentCatalogId: 'g-wb-1', serviceTypeId: 'srv-wash-iron', price: 95 },
  { garmentCatalogId: 'g-wb-1', serviceTypeId: 'srv-dry-clean', price: 40 },
];

interface OrderWizardModalProps {
  visible: boolean;
  draft: OrderDraft | null;
  initialCustomer?: CustomerDTO | null;
  initialEntryMode?: OrderEntryMode;
  initialWorkflow?: OrderWorkflowType;
  storeId: string;
  userRole?: string;
  onClose: () => void;
  onOrderSavedOrSubmitted: () => void;
  onViewOrderDetail?: (orderId: string) => void;
}

export function OrderWizardModal({
  visible,
  draft,
  initialCustomer,
  initialEntryMode = 'PIECES',
  initialWorkflow = 'LAUNDRY',
  storeId,
  userRole,
  onClose,
  onOrderSavedOrSubmitted,
  onViewOrderDetail,
}: OrderWizardModalProps) {
  const { colors, isDark } = useTheme();
  const { showWarning, showConfirm } = useNotification();
  const { branches } = useBranch();
  const { isConnected } = useNetworkStatus();
  const canModifyPrice = userRole === Role.OWNER || userRole === Role.MANAGER;
  const storeConfigRequestIdRef = useRef(0);
  const initializedWizardKeyRef = useRef<string | null>(null);
  const activeDraftIdRef = useRef<string>('');

  // Safe Area insets (respects Android status bar, cutouts, notches, and navigation bar)
  const insets = useSafeAreaInsets();
  const topInset = Math.max(
    insets.top,
    Platform.OS === 'android' ? StatusBar.currentHeight || 0 : 0,
  );

  // Wizard Navigation
  const [currentStepIndex, setCurrentStepIndex] = useState(0);

  // Form State
  const [clientDraftId, setClientDraftId] = useState('');
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerDTO | null>(null);
  const [manualCustomerName, setManualCustomerName] = useState('');
  const [manualCustomerPhone, setManualCustomerPhone] = useState('');
  const [manualCustomerAddress, setManualCustomerAddress] = useState('');
  const [manualCustomerPincode, setManualCustomerPincode] = useState('');
  const [manualWhatsappOptIn, setManualWhatsappOptIn] = useState(false);
  const [manualWhatsappMarketingOptIn, setManualWhatsappMarketingOptIn] = useState(false);
  const [workflow, setWorkflow] = useState<OrderWorkflowType>('LAUNDRY');
  const [entryMode, setEntryMode] = useState<OrderEntryMode>('PIECES');
  const [selectedServiceId, setSelectedServiceId] = useState('srv-wash-iron');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [items, setItems] = useState<CreateOrderItemRequest[]>([]);
  const [pickupType, setPickupType] = useState<PickupType>(PickupType.STORE_PICKUP);
  const [expressOption, setExpressOption] = useState<ExpressDeliveryOption>(
    ExpressDeliveryOption.REGULAR,
  );
  const [dueDateMode, setDueDateMode] = useState<DueDateMode>(DueDateMode.AUTO);
  const [manualDueDate, setManualDueDate] = useState<string>('');
  const [notes, setNotes] = useState('');
  const [photos, setPhotos] = useState<PendingPhoto[]>([]);
  const [storeConfig, setStoreConfig] = useState<Partial<StoreConfigDTO> | null>(null);

  // Catalog Data
  const [garments, setGarments] = useState<GarmentCatalogDTO[]>(FALLBACK_GARMENTS);
  const [services, setServices] = useState<ServiceTypeDTO[]>(FALLBACK_SERVICES);
  const [prices, setPrices] = useState<any[]>(FALLBACK_PRICES);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [isLoadingCatalog, setIsLoadingCatalog] = useState(false);

  // Item Details Modal State (Screen 6)
  const [itemConfigModalVisible, setItemConfigModalVisible] = useState(false);
  const [configuringGarment, setConfiguringGarment] = useState<GarmentCatalogDTO | null>(null);
  const [configuringExistingIndex, setConfiguringExistingIndex] = useState<number | undefined>(
    undefined,
  );
  const [configuringInitialItem, setConfiguringInitialItem] =
    useState<CreateOrderItemRequest | null>(null);

  // Piece Weight Exception Modal State
  const [pieceExceptionModalVisible, setPieceExceptionModalVisible] = useState(false);
  const [pieceExceptionGarment, setPieceExceptionGarment] = useState<GarmentCatalogDTO | null>(
    null,
  );
  const [pieceExceptionPrice, setPieceExceptionPrice] = useState<number>(40);
  const [pieceExceptionExistingIndex, setPieceExceptionExistingIndex] = useState<
    number | undefined
  >(undefined);
  const [pieceExceptionInitialItem, setPieceExceptionInitialItem] =
    useState<CreateOrderItemRequest | null>(null);

  // Confirmed Order State (Screen 9)
  const isSubmittingOrderRef = useRef(false);
  const [confirmedOrder, setConfirmedOrder] = useState<{
    orderId: string;
    orderNumber: string;
    isOfflineQueued?: boolean;
  } | null>(null);

  // Fetch catalog & branch-scoped store config (clears stale config immediately on branch change)
  useEffect(() => {
    if (!visible) return;
    setStoreConfig(null);
    const reqId = ++storeConfigRequestIdRef.current;

    if (isConnected) {
      const hasCatalog = garments !== FALLBACK_GARMENTS && garments.length > 0;
      if (!hasCatalog) {
        setIsLoadingCatalog(true);
      }
      Promise.all([
        apiClient.catalog.getGarments().catch(() => FALLBACK_GARMENTS),
        apiClient.catalog.getServices().catch(() => FALLBACK_SERVICES),
        apiClient.catalog.getPricing().catch(() => FALLBACK_PRICES),
        apiClient.catalog.getFavorites(storeId).catch(() => []),
        apiClient.store.getConfig(storeId).catch(() => null),
      ])
        .then(([gRes, sRes, pRes, favRes, cfgRes]) => {
          if (reqId !== storeConfigRequestIdRef.current) return;
          if (gRes && gRes.length > 0) setGarments(gRes);
          if (sRes && sRes.length > 0) setServices(sRes);
          if (pRes && pRes.length > 0) setPrices(pRes);
          if (Array.isArray(favRes)) setFavorites(favRes);
          setStoreConfig(cfgRes);
        })
        .finally(() => setIsLoadingCatalog(false));
    } else {
      const cachedBranch = branches.find((b) => b.id === storeId);
      if (cachedBranch) {
        setStoreConfig({
          id: cachedBranch.id,
          name: cachedBranch.name,
          expressSurchargePercent: cachedBranch.expressSurchargePercent,
          sameDayExpressEnabled: cachedBranch.sameDayExpressEnabled,
          sameDayExpressSurchargePercent: cachedBranch.sameDayExpressSurchargePercent,
          nextDayExpressEnabled: cachedBranch.nextDayExpressEnabled,
          nextDayExpressSurchargePercent: cachedBranch.nextDayExpressSurchargePercent,
          topUpServices: [],
        });
      }
    }
  }, [visible, isConnected, storeId, branches]);

  // Ensure unavailable Express selection (e.g. draft resumed on another branch or Thursday off) resets cleanly
  useEffect(() => {
    if (!visible || !storeConfig || expressOption === ExpressDeliveryOption.REGULAR) return;

    const currentDay = getDayOfWeekInTimezone(new Date(), 'Asia/Kolkata');
    const resolution = resolveExpressOptionConfig(expressOption, storeConfig);
    const blockedByDay =
      (expressOption === ExpressDeliveryOption.SAME_DAY && currentDay === 4) ||
      (expressOption === ExpressDeliveryOption.NEXT_DAY_EVENING && currentDay === 3);

    if (!resolution.isConfigured || blockedByDay) {
      setExpressOption(ExpressDeliveryOption.REGULAR);
      showWarning(
        'Express Option Updated',
        blockedByDay
          ? 'The previously selected Express option is unavailable today due to store weekly off. Switched to Regular.'
          : resolution.reason ||
              'The previously selected Express option is not enabled on this branch. Switched to Regular.',
      );
    }
  }, [visible, storeConfig, expressOption, showWarning]);

  // Initialize or restore state ONLY when modal opens or the target draft changes.
  // Parent re-renders updating initialCustomer object identity while open must never reset cart/photos.
  useEffect(() => {
    if (!visible) {
      initializedWizardKeyRef.current = null;
      return;
    }

    const wizardOpenKey = draft
      ? `draft:${draft.clientDraftId}`
      : `new:${initialCustomer?.id || ''}:${initialEntryMode || 'PIECES'}:${initialWorkflow || ''}`;

    if (initializedWizardKeyRef.current === wizardOpenKey) {
      return;
    }
    initializedWizardKeyRef.current = wizardOpenKey;

    if (draft) {
      activeDraftIdRef.current = draft.clientDraftId;
      setClientDraftId(draft.clientDraftId);
      setManualCustomerName(draft.customerName || '');
      setManualCustomerPhone(draft.customerPhone || '');
      setManualCustomerAddress(draft.offlineCustomer?.address || '');
      setManualCustomerPincode(draft.offlineCustomer?.pincode || '');
      setManualWhatsappOptIn(draft.offlineCustomer?.whatsappOptIn === true);
      setManualWhatsappMarketingOptIn(draft.offlineCustomer?.whatsappMarketingOptIn === true);
      if (draft.customerId && draft.customerId !== 'cust-offline-temp') {
        setSelectedCustomer({
          id: draft.customerId,
          name: draft.customerName || '',
          phone: draft.customerPhone || '',
          email: null,
          address: null,
          pincode: null,
          membership: 'NONE' as any,
          discountPercent: 0,
          preferences: null,
          registrationSource: 'MOBILE_APP',
          createdAt: draft.createdAt,
          updatedAt: draft.updatedAt,
        });
      } else {
        setSelectedCustomer(null);
      }

      const restoredItems = (draft.payload?.items || []).map((it) =>
        ensureItemPieceSlots(it, generateUUID),
      );
      const rawWorkflow =
        (draft.payload?.workflow as OrderWorkflowType | undefined) ||
        (draft.workflowType as OrderWorkflowType | undefined) ||
        'LAUNDRY';
      const hasDryCleanItems = restoredItems.some(
        (it) =>
          it.serviceTypeId === 'svc-dry-clean' ||
          it.serviceTypeId === 'srv-dry-clean' ||
          isDryCleanService(it.serviceTypeId, services),
      );
      setWorkflow(hasDryCleanItems ? 'DRY_CLEANING' : rawWorkflow);
      // Force STORE_PICKUP while Home Delivery is temporarily not offered to prevent stale drafts from silently submitting home delivery
      setPickupType(PickupType.STORE_PICKUP);
      setExpressOption(
        draft.payload?.expressDeliveryOption ||
          (draft.isExpress ? ExpressDeliveryOption.SAME_DAY : ExpressDeliveryOption.REGULAR),
      );
      setDueDateMode(draft.payload?.dueDateMode || DueDateMode.AUTO);
      setManualDueDate(draft.payload?.effectiveDueDate || '');
      setNotes(draft.notes || '');
      setItems(restoredItems);
      const targetDraftId = draft.clientDraftId;
      getPhotosForDraft(targetDraftId).then((loaded) => {
        if (activeDraftIdRef.current === targetDraftId) {
          setPhotos(loaded);
        }
      });
      setConfirmedOrder(null);
      setCurrentStepIndex(draft.payload?.items && draft.payload.items.length > 0 ? 3 : 0);
    } else {
      // Fresh draft
      const newDraftId = generateUUID();
      activeDraftIdRef.current = newDraftId;
      setClientDraftId(newDraftId);
      if (initialCustomer) {
        const applied = applyCustomerSelection(initialCustomer);
        setSelectedCustomer(applied.selectedCustomer);
        setManualCustomerName(applied.manualCustomerName);
        setManualCustomerPhone(applied.manualCustomerPhone);
        setManualCustomerAddress('');
        setManualCustomerPincode('');
        setManualWhatsappOptIn(false);
        setManualWhatsappMarketingOptIn(false);
        setCurrentStepIndex(1);
      } else {
        setSelectedCustomer(null);
        setManualCustomerName('');
        setManualCustomerPhone('');
        setManualCustomerAddress('');
        setManualCustomerPincode('');
        setManualWhatsappOptIn(false);
        setManualWhatsappMarketingOptIn(false);
        setCurrentStepIndex(0);
      }
      const targetMode = initialEntryMode || 'PIECES';
      const targetWorkflow =
        initialWorkflow || (targetMode === 'PIECES' ? 'DRY_CLEANING' : 'LAUNDRY');
      setWorkflow(targetWorkflow);
      setEntryMode(targetMode);
      if (targetWorkflow === 'DRY_CLEANING') {
        setSelectedCategory('ALL');
        const dryCleanSvc = services.find(
          (s) =>
            s.category === ServiceCategory.DRY_CLEAN ||
            s.id === 'srv-dry-clean' ||
            s.id === 'svc-dry-clean',
        );
        setSelectedServiceId(dryCleanSvc ? dryCleanSvc.id : 'svc-dry-clean');
      } else if (targetMode === 'WEIGHT') {
        setSelectedCategory(GarmentCategory.WEIGHT_BASED);
        const weightSvc = services.find(
          (s) =>
            s.id === 'svc-wash-iron' ||
            s.id === 'srv-wash-iron' ||
            s.name.toLowerCase().includes('steam iron'),
        );
        setSelectedServiceId(weightSvc ? weightSvc.id : 'svc-wash-iron');
      } else {
        setSelectedCategory('ALL');
        const pieceSvc = services.find(
          (s) =>
            s.id === 'svc-dry-clean' ||
            s.id === 'srv-dry-clean' ||
            isDryCleanService(s.id, services),
        );
        const resolvedPieceId = pieceSvc ? pieceSvc.id : 'svc-dry-clean';
        setSelectedServiceId(resolvedPieceId);
        if (
          resolvedPieceId === 'svc-dry-clean' ||
          resolvedPieceId === 'srv-dry-clean' ||
          isDryCleanService(resolvedPieceId, services)
        ) {
          setWorkflow('DRY_CLEANING');
        }
      }
      setItems([]);
      setPickupType(PickupType.STORE_PICKUP);
      setExpressOption(ExpressDeliveryOption.REGULAR);
      setDueDateMode(DueDateMode.AUTO);
      setManualDueDate('');
      setNotes('');
      setPhotos([]);
      setConfirmedOrder(null);
    }
  }, [visible, draft, initialCustomer, initialEntryMode, initialWorkflow, services]);

  const handleSelectWizardCustomer = useCallback((customer: CustomerDTO) => {
    const applied = applyCustomerSelection(customer);
    setManualCustomerName(applied.manualCustomerName);
    setManualCustomerPhone(applied.manualCustomerPhone);
    setManualCustomerAddress(applied.manualCustomerAddress);
    setManualCustomerPincode(applied.manualCustomerPincode);
    setManualWhatsappOptIn(applied.manualWhatsappOptIn);
    setManualWhatsappMarketingOptIn(applied.manualWhatsappMarketingOptIn);
    setSelectedCustomer(applied.selectedCustomer);
  }, []);

  const handleClearWizardCustomer = useCallback(() => {
    const cleared = clearCustomerSelection();
    setSelectedCustomer(cleared.selectedCustomer);
    setManualCustomerName(cleared.manualCustomerName);
    setManualCustomerPhone(cleared.manualCustomerPhone);
    setManualCustomerAddress(cleared.manualCustomerAddress);
    setManualCustomerPincode(cleared.manualCustomerPincode);
    setManualWhatsappOptIn(cleared.manualWhatsappOptIn);
    setManualWhatsappMarketingOptIn(cleared.manualWhatsappMarketingOptIn);
  }, []);

  const refreshPhotos = useCallback(async () => {
    if (clientDraftId) {
      const targetDraftId = clientDraftId;
      const updated = await getPhotosForDraft(targetDraftId);
      if (activeDraftIdRef.current === targetDraftId) {
        setPhotos(updated);
      }
    }
  }, [clientDraftId]);

  // Build canonical CreateOrderRequest payload
  const buildOrderPayload = (freshPhotos?: PendingPhoto[]): CreateOrderRequest => {
    const isExpress = expressOption !== ExpressDeliveryOption.REGULAR;
    const photoList = freshPhotos || photos;
    return {
      clientDraftId,
      customerId: resolveSubmissionCustomerId(selectedCustomer),
      isExpress,
      expressDeliveryOption: expressOption,
      dueDateMode,
      ...(dueDateMode === DueDateMode.MANUAL && manualDueDate
        ? {
            effectiveDueDate: manualDueDate,
            dueDateOverrideReason: 'Manual delivery date selected during order creation',
          }
        : {}),
      pickupType,
      workflow,
      entryMode,
      notes: notes.trim() || undefined,
      items: items.map((rawItem) => {
        const normalized = ensureItemPieceSlots(rawItem, generateUUID);
        const pieceCount = normalized.pieces.length;
        const pieces = normalized.pieces.map((piece) => {
          const piecePhotos = getStrictDraftPiecePhotos(photoList, {
            garmentCatalogId: normalized.garmentCatalogId,
            orderItemId: normalized.id,
            pieceId: piece.pieceId,
            unitNumber: piece.unitNumber,
            totalPiecesInItem: pieceCount,
          });
          return {
            pieceId: piece.pieceId,
            unitNumber: piece.unitNumber,
            photoCount: piecePhotos.length,
          };
        });

        return {
          ...normalized,
          pieces,
        };
      }),
    };
  };

  // Persist draft to SQLite
  const persistDraftToStorage = async (statusOverride?: 'DRAFT' | 'QUEUED') => {
    let freshPhotos = photos;
    if (clientDraftId) {
      try {
        freshPhotos = await getPhotosForDraft(clientDraftId);
        setPhotos(freshPhotos);
      } catch {}
    }
    const payload = buildOrderPayload(freshPhotos);
    const custName = selectedCustomer?.name || manualCustomerName.trim() || null;
    const custPhone = selectedCustomer?.phone || manualCustomerPhone.trim() || null;
    const offlineCustomer =
      !selectedCustomer && custName && custPhone
        ? {
            name: custName,
            phone: custPhone,
            ...(manualCustomerAddress.trim() ? { address: manualCustomerAddress.trim() } : {}),
            ...(manualCustomerPincode.trim() ? { pincode: manualCustomerPincode.trim() } : {}),
            whatsappOptIn: manualWhatsappOptIn === true,
            whatsappMarketingOptIn: manualWhatsappMarketingOptIn === true,
          }
        : null;

    await saveDraft({
      clientDraftId,
      storeId,
      customerId: selectedCustomer?.id || null,
      customerName: custName,
      customerPhone: custPhone,
      offlineCustomer,
      workflowType: workflow,
      pickupType,
      isExpress: expressOption !== ExpressDeliveryOption.REGULAR,
      notes: notes.trim() || null,
      payload,
    });
  };

  // Step Validation
  const validateStep = (stepIdx: number): boolean => {
    if (stepIdx === 0) {
      // Screen 3: Customer step
      if (!selectedCustomer && !manualCustomerName.trim()) {
        showWarning(
          'Customer Required',
          'Please select an existing customer or enter customer details.',
        );
        return false;
      }
      if (
        !selectedCustomer &&
        (!manualCustomerPhone.trim() || manualCustomerPhone.replace(/\D/g, '').length < 10)
      ) {
        showWarning('Phone Required', 'Please provide a valid 10-digit mobile number.');
        return false;
      }
    } else if (stepIdx === 2 || stepIdx === 3) {
      // Catalog & Items Review step
      if (items.length === 0) {
        showWarning('Items Required', 'Please add at least one garment or laundry item.');
        return false;
      }
    }
    return true;
  };

  const handleNext = async () => {
    if (!validateStep(currentStepIndex)) return;

    try {
      await persistDraftToStorage();
    } catch (err: any) {
      console.warn('Draft auto-save notice:', err.message);
    }

    if (currentStepIndex < STEPS.length - 1) {
      setCurrentStepIndex(currentStepIndex + 1);
    }
  };

  const handleBack = async () => {
    try {
      await persistDraftToStorage();
    } catch (err: any) {
      console.warn('Draft auto-save notice:', err.message);
    }

    if (currentStepIndex > 0) {
      setCurrentStepIndex(currentStepIndex - 1);
    } else {
      onClose();
    }
  };

  // Delete item from cart and clean up associated draft photos safely
  const handleRemoveCartItem = async (index: number) => {
    const removedItem = items[index];
    if (!removedItem) return;

    const remainingItems = items.filter((_, idx) => idx !== index);
    setItems(remainingItems);

    if (clientDraftId) {
      const removedPieces = removedItem.pieces || [];
      const pieceIds = new Set(removedPieces.map((p) => p.pieceId).filter(Boolean));

      // Photos matching this item's specific piece IDs or order item ID
      // Or if no other items share this garmentCatalogId, delete photos with that garmentId
      const stillHasGarment = remainingItems.some(
        (it) => it.garmentCatalogId === removedItem.garmentCatalogId,
      );

      const photosToDelete = photos.filter((p) => {
        if (p.pieceId && pieceIds.has(p.pieceId)) return true;
        if (removedItem.id && p.orderItemId === removedItem.id) return true;
        if (!stillHasGarment && p.garmentId === removedItem.garmentCatalogId) return true;
        return false;
      });

      for (const p of photosToDelete) {
        await deletePhoto(p.id).catch(() => {});
      }
      await refreshPhotos();
    }
  };

  // Direct quantity update from review / cart screen
  const handleUpdateItemQuantity = async (index: number, newQty: number) => {
    if (index < 0 || index >= items.length) return;
    if (newQty <= 0) {
      await handleRemoveCartItem(index);
      return;
    }
    const updated = [...items];
    const target = { ...updated[index] };
    const oldQty = target.quantity || 1;
    target.quantity = newQty;

    const currentPieces = target.pieces || [];
    if (newQty < oldQty) {
      // Find dropped pieces
      const droppedPieces = currentPieces.slice(newQty);
      for (const dp of droppedPieces) {
        const dpPhotos = getStrictDraftPiecePhotos(photos, {
          garmentCatalogId: target.garmentCatalogId,
          orderItemId: target.id,
          pieceId: dp.pieceId,
          unitNumber: dp.unitNumber,
          totalPiecesInItem: oldQty,
        });
        for (const p of dpPhotos) {
          await deletePhoto(p.id).catch(() => {});
        }
      }
      target.pieces = currentPieces.slice(0, newQty);
      await refreshPhotos();
    } else if (newQty > oldQty) {
      // Expanding quantity: preserve existing pieces and align 1..newQty with stable pieceIds
      target.pieces = alignPieceSlotsForQuantity(currentPieces, newQty, generateUUID);
    }
    updated[index] = target;
    setItems(updated);
  };

  // Open Piece Exception Modal (Strictly Per-Piece Exception for Weight-Based Category)
  const handleOpenPieceException = (
    garment: GarmentCatalogDTO,
    serviceId: string,
    unitPrice: number,
    existingIndex?: number,
  ) => {
    setPieceExceptionGarment(garment);
    setPieceExceptionPrice(unitPrice > 0 ? unitPrice : 40);
    setPieceExceptionExistingIndex(existingIndex);
    setPieceExceptionInitialItem(existingIndex != null ? items[existingIndex] : null);
    setPieceExceptionModalVisible(true);
  };

  // Confirm Piece Exception Modal
  const handleConfirmPieceException = (data: {
    garment: GarmentCatalogDTO;
    serviceId: string;
    unitPrice: number;
    quantity: number;
    defectNotes?: string;
    brand?: string;
    existingItemIndex?: number;
  }) => {
    const validQty = Math.max(1, Math.round(data.quantity || 1));
    const validPrice = Math.max(0, data.unitPrice || 0);

    const existingIndex =
      data.existingItemIndex != null
        ? data.existingItemIndex
        : items.findIndex(
            (it) =>
              it.garmentCatalogId === data.garment.id &&
              it.serviceTypeId === data.serviceId &&
              it.weight == null,
          );

    const combinedNotes = data.defectNotes
      ? `${data.defectNotes}${data.brand ? ` (Brand: ${data.brand})` : ''}`
      : data.brand
        ? `Brand: ${data.brand}`
        : undefined;

    if (existingIndex >= 0) {
      setItems((prev) => {
        const updated = [...prev];
        const existing = updated[existingIndex];
        if (!existing) return prev;
        updated[existingIndex] = ensureItemPieceSlots(
          {
            ...existing,
            quantity: validQty,
            unitPrice: validPrice,
            weight: undefined,
            defectNotes: combinedNotes,
          },
          generateUUID,
        );
        return updated;
      });
    } else {
      const newItem = ensureItemPieceSlots(
        {
          id: generateUUID(),
          garmentCatalogId: data.garment.id,
          serviceTypeId: data.serviceId,
          quantity: validQty,
          unitPrice: validPrice,
          weight: undefined,
          defectNotes: combinedNotes,
        },
        generateUUID,
      );
      setItems((prev) => [...prev, newItem]);
    }

    setPieceExceptionModalVisible(false);
    setPieceExceptionGarment(null);
    setPieceExceptionInitialItem(null);
    setPieceExceptionExistingIndex(undefined);
  };

  // Quick add item from catalog
  const handleQuickAddItem = (garment: GarmentCatalogDTO, serviceId: string, unitPrice: number) => {
    const isWeightGarment =
      garment.category === GarmentCategory.WEIGHT_BASED || isWeightBasedCategory(garment.category);
    if (entryMode === 'PIECES' && isWeightGarment) {
      handleOpenPieceException(garment, serviceId, unitPrice);
      return;
    }

    const existingIndex = items.findIndex(
      (it) => it.garmentCatalogId === garment.id && it.serviceTypeId === serviceId,
    );

    if (existingIndex >= 0) {
      handleUpdateItemQuantity(existingIndex, (items[existingIndex].quantity || 1) + 1);
    } else {
      const newItem: CreateOrderItemRequest = {
        id: generateUUID(),
        garmentCatalogId: garment.id,
        serviceTypeId: serviceId,
        quantity: 1,
        unitPrice,
        pieces: [{ pieceId: generateUUID(), unitNumber: 1, photoCount: 0 }],
      };
      setItems([...items, newItem]);
    }
  };

  // Quick decrement item from catalog
  const handleQuickDecrementItem = (garmentId: string) => {
    const existingIndex = items.findIndex((it) => it.garmentCatalogId === garmentId);
    if (existingIndex >= 0) {
      handleUpdateItemQuantity(existingIndex, (items[existingIndex].quantity || 1) - 1);
    }
  };

  // Open item configuration modal (Screen 6)
  const handleOpenItemConfig = (garment: GarmentCatalogDTO, existingIndex?: number) => {
    const isWeightGarment =
      garment.category === GarmentCategory.WEIGHT_BASED || isWeightBasedCategory(garment.category);
    if (entryMode === 'PIECES' && isWeightGarment) {
      const item = existingIndex != null ? items[existingIndex] : null;
      const rate = item?.unitPrice ?? 40;
      handleOpenPieceException(garment, selectedServiceId, rate, existingIndex);
      return;
    }

    setConfiguringGarment(garment);
    setConfiguringExistingIndex(existingIndex);
    setConfiguringInitialItem(existingIndex != null ? items[existingIndex] : null);
    setItemConfigModalVisible(true);
  };

  // Save item from ItemDetailsModal
  const handleSaveConfiguredItem = (item: CreateOrderItemRequest, existingIndex?: number) => {
    const safeItem = ensureItemPieceSlots(item, generateUUID);

    if (existingIndex != null && existingIndex >= 0) {
      setItems((prev) => {
        const updated = [...prev];
        updated[existingIndex] = safeItem;
        return updated;
      });
    } else {
      setItems((prev) => [...prev, safeItem]);
    }
    refreshPhotos();
  };

  // Order Mode switch handler: reconciles entryMode, workflow, service, category, and safely handles incompatible items
  const handleEntryModeChange = (newMode: OrderEntryMode) => {
    if (newMode === entryMode) return;

    // Check for incompatible items in current cart:
    // In WEIGHT mode, items without weight are incompatible.
    // In PIECES mode, items with weight are incompatible.
    const incompatible = items.filter((item) => {
      const isItemWeight = Boolean(
        (item.weight != null && item.weight > 0) ||
        item.garmentCatalogId === 'g-wb-1' ||
        item.garmentCatalogId === 'cat-kg-wash',
      );
      return newMode === 'WEIGHT' ? !isItemWeight : isItemWeight;
    });

    const executeModeSwitch = () => {
      setEntryMode(newMode);
      if (newMode === 'WEIGHT') {
        setWorkflow('LAUNDRY');
        const firstWeightSvc = services.find(
          (s) =>
            s.id === 'svc-wash-iron' ||
            s.id === 'srv-wash-iron' ||
            s.name.toLowerCase().includes('steam iron'),
        );
        setSelectedServiceId(firstWeightSvc?.id || 'svc-wash-iron');
        setSelectedCategory(GarmentCategory.WEIGHT_BASED);
      } else {
        // Per-Piece mode: select first per-piece service (Dry Clean)
        const firstPieceSvc = services.find(
          (s) =>
            s.id === 'svc-dry-clean' ||
            s.id === 'srv-dry-clean' ||
            isDryCleanService(s.id, services),
        );
        const targetSvcId = firstPieceSvc?.id || 'svc-dry-clean';
        setSelectedServiceId(targetSvcId);
        setSelectedCategory('ALL');
        setWorkflow('DRY_CLEANING');
      }

      if (incompatible.length > 0) {
        setItems((prev) =>
          prev.filter((item) => {
            const isItemWeight = Boolean(
              (item.weight != null && item.weight > 0) ||
              item.garmentCatalogId === 'g-wb-1' ||
              item.garmentCatalogId === 'cat-kg-wash',
            );
            return newMode === 'WEIGHT' ? isItemWeight : !isItemWeight;
          }),
        );
      }
    };

    if (incompatible.length > 0) {
      showConfirm({
        title: 'Switch Order Mode',
        message: `Switching to ${newMode === 'WEIGHT' ? 'Per-Weight' : 'Per-Piece'} will remove ${incompatible.length} incompatible item(s) from your order. Continue?`,
        confirmText: 'Switch & Remove',
        destructive: true,
        onConfirm: executeModeSwitch,
      });
    } else {
      executeModeSwitch();
    }
  };

  // Workflow switch handler: reconciles service, category, and handles incompatible items
  const handleWorkflowChange = (newWorkflow: OrderWorkflowType) => {
    if (newWorkflow === workflow) return;

    const incompatible = items.filter(
      (item) => !isItemCompatibleWithWorkflow(item, newWorkflow, services),
    );

    const executeWorkflowSwitch = () => {
      const resolved = resolveCatalogSelectionOnWorkflowChange(
        newWorkflow,
        selectedServiceId,
        selectedCategory,
        services,
      );
      setWorkflow(newWorkflow);
      setSelectedServiceId(resolved.serviceId);
      setSelectedCategory(String(resolved.category));

      if (incompatible.length > 0) {
        setItems((prev) =>
          prev.filter((item) => isItemCompatibleWithWorkflow(item, newWorkflow, services)),
        );
      }
    };

    if (incompatible.length > 0) {
      showConfirm({
        title: 'Switch Processing Track',
        message: `Switching to ${newWorkflow === 'DRY_CLEANING' ? 'Dry Cleaning' : 'Laundry'} will remove ${incompatible.length} incompatible item(s) from your order. Continue?`,
        confirmText: 'Switch & Remove',
        destructive: true,
        onConfirm: executeWorkflowSwitch,
      });
    } else {
      executeWorkflowSwitch();
    }
  };

  // Service selection handler: enforces service selection rules and reconciles category/entryMode
  const handleSelectService = (newServiceId: string) => {
    setSelectedServiceId(newServiceId);
    const svc = services.find((s) => s.id === newServiceId);
    if (svc) {
      if (entryMode === 'WEIGHT') {
        setWorkflow('LAUNDRY');
        setSelectedCategory(GarmentCategory.WEIGHT_BASED);
      } else {
        const isDc = isDryCleanService(svc.id, services);
        const targetWorkflow: OrderWorkflowType = isDc ? 'DRY_CLEANING' : 'LAUNDRY';
        setWorkflow(targetWorkflow);
        const resolved = resolveCatalogSelectionOnServiceSelect(
          newServiceId,
          selectedCategory,
          services,
          targetWorkflow,
        );
        if (resolved.category) {
          setSelectedCategory(String(resolved.category));
        }
      }
    }
  };

  // Category selection handler: updates category and reconciles service constraints
  const handleSelectCategory = (newCat: string) => {
    const resolvedServiceId = resolveCatalogSelectionOnCategoryChange(
      newCat,
      selectedServiceId,
      services,
      workflow,
    );
    setSelectedCategory(newCat);
    if (resolvedServiceId !== selectedServiceId) {
      setSelectedServiceId(resolvedServiceId);
    }
  };

  // Submit order to server
  const handleSubmitOrder = async () => {
    if (isSubmittingOrderRef.current) {
      return { success: false, error: 'Order submission already in progress' };
    }
    if (dueDateMode === DueDateMode.MANUAL) {
      if (!manualDueDate) {
        return { success: false, error: 'Please select a promised delivery date.' };
      }
      if (
        isPastCalendarDateInTimezone(
          parseManualDueDateInput(manualDueDate),
          new Date(),
          'Asia/Kolkata',
        )
      ) {
        return { success: false, error: 'Manual delivery date cannot be in the past.' };
      }
    }
    isSubmittingOrderRef.current = true;
    try {
      await persistDraftToStorage('QUEUED');
      await queueDraftForSync(clientDraftId);

      if (isConnected) {
        const syncResult = await syncEngine.syncDraft(clientDraftId);
        if (syncResult.success) {
          onOrderSavedOrSubmitted();
          return {
            success: true,
            orderId: syncResult.orderId,
            orderNumber: syncResult.orderNumber,
            photoSync: syncResult.photoSync,
          };
        } else if (syncResult.isConflict) {
          return {
            success: false,
            isConflict: true,
            error: syncResult.error,
          };
        } else {
          return {
            success: false,
            error: syncResult.error || 'Server rejected order submission.',
            statusCode: syncResult.statusCode,
          };
        }
      } else {
        onOrderSavedOrSubmitted();
        return {
          success: false,
          error: 'Order queued offline in local storage.',
        };
      }
    } finally {
      isSubmittingOrderRef.current = false;
    }
  };

  // Handle successful order creation (Screen 9)
  const handleOrderCreatedSuccess = (order: { orderId: string; orderNumber: string }) => {
    setConfirmedOrder({
      orderId: order.orderId,
      orderNumber: order.orderNumber,
      isOfflineQueued: order.orderId === 'offline-queued',
    });
    setCurrentStepIndex(5); // Jump directly to Screen 9 (ORDER_CREATED)
  };

  // Create another order reset
  const handleCreateAnotherOrder = () => {
    const newDraftId = generateUUID();
    activeDraftIdRef.current = newDraftId;
    initializedWizardKeyRef.current = `new:${newDraftId}`;
    setClientDraftId(newDraftId);
    const cleared = clearCustomerSelection();
    setSelectedCustomer(cleared.selectedCustomer);
    setManualCustomerName(cleared.manualCustomerName);
    setManualCustomerPhone(cleared.manualCustomerPhone);
    setManualCustomerAddress(cleared.manualCustomerAddress);
    setManualCustomerPincode(cleared.manualCustomerPincode);
    setManualWhatsappOptIn(cleared.manualWhatsappOptIn);
    setManualWhatsappMarketingOptIn(cleared.manualWhatsappMarketingOptIn);
    setWorkflow('LAUNDRY');
    setEntryMode('PIECES');
    setSelectedServiceId(services[0]?.id || 'srv-wash-iron');
    setSelectedCategory('ALL');
    setItems([]);
    setPickupType(PickupType.STORE_PICKUP);
    setExpressOption(ExpressDeliveryOption.REGULAR);
    setDueDateMode(DueDateMode.AUTO);
    setManualDueDate('');
    setNotes('');
    setPhotos([]);
    setConfirmedOrder(null);
    setCurrentStepIndex(0);
  };

  const isExpress = expressOption !== ExpressDeliveryOption.REGULAR;
  // Authoritative backend/web pricing does not auto-apply customer.discountPercent;
  // keep mobile wizard preview aligned so checkout never quotes a lower total than the server bills.
  const discountPercent = 0;

  const orderTotals = useMemo(() => {
    if (items.length === 0) {
      return { subtotal: 0, discountAmount: 0, expressSurcharge: 0, taxAmount: 0, totalAmount: 0 };
    }
    const pricingItems = items.map((it) => ({
      quantity: it.quantity || 1,
      unitPrice: it.unitPrice || 0,
      weight: it.weight ?? null,
    }));
    const resolution = resolveExpressOptionConfig(expressOption, storeConfig);
    if (isExpress && resolution.isConfigured) {
      try {
        return calculateOrderTotals(pricingItems, {
          isExpress: true,
          expressDeliveryOption: expressOption,
          expressConfig: storeConfig,
          discountPercent,
        });
      } catch {
        // Fallback safely
      }
    }
    return calculateOrderTotals(pricingItems, {
      isExpress: false,
      expressDeliveryOption: ExpressDeliveryOption.REGULAR,
      discountPercent,
    });
  }, [items, isExpress, storeConfig, expressOption, discountPercent]);

  const itemsSummaryList = useMemo(() => {
    return items.map((it) => {
      const g = garments.find((gar) => gar.id === it.garmentCatalogId);
      const s = services.find((svc) => svc.id === it.serviceTypeId);
      const mult = it.weight && it.weight > 0 ? it.weight : it.quantity || 1;
      return {
        garmentName: g?.name || 'Garment Item',
        serviceName: s?.name || 'Service',
        quantity: it.quantity || 1,
        weight: it.weight ?? null,
        unitPrice: it.unitPrice || 0,
        lineTotal: (it.unitPrice || 0) * mult,
      };
    });
  }, [items, garments, services]);

  const currentStep = STEPS[currentStepIndex];

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen">
      <View
        style={[
          styles.safeContainer,
          { paddingTop: topInset, paddingBottom: insets.bottom, backgroundColor: colors.surface },
        ]}
      >
        {/* Header Bar */}
        <View
          style={[
            styles.header,
            { backgroundColor: colors.surface, borderBottomColor: colors.border },
          ]}
        >
          {currentStepIndex !== 5 ? (
            <TouchableOpacity
              style={styles.headerBackBtn}
              onPress={handleBack}
              accessible={true}
              accessibilityLabel="Go back or cancel"
            >
              <View style={styles.headerBackRow}>
                <WizardIcon name="chevron-back" size={20} color={colors.primary} fallbackText="‹" />
                <Text style={[styles.headerBackText, { color: colors.primary }]}>
                  {currentStepIndex === 0 ? 'Cancel' : 'Back'}
                </Text>
              </View>
            </TouchableOpacity>
          ) : (
            <View style={{ width: 80 }} />
          )}

          <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>
            {currentStepIndex === 5
              ? 'Order Confirmation'
              : currentStepIndex === 4
                ? 'Review Order'
                : draft
                  ? 'Edit Order Draft'
                  : 'New Mobile Order'}
          </Text>

          <View style={styles.headerRightSpacer}>
            <GrowFastLogo size={32} />
          </View>
        </View>

        {/* 5-Step Progress Indicator (Customer -> Services -> Catalog -> Cart -> Review) */}
        {currentStepIndex !== 5 && (
          <WizardProgressBar
            currentStepIndex={currentStepIndex}
            steps={STEPS.slice(0, 5)}
            onStepPress={(targetIdx) => {
              if (targetIdx < currentStepIndex) {
                setCurrentStepIndex(targetIdx);
              }
            }}
          />
        )}

        {/* Step Body Component */}
        <View style={[styles.body, { backgroundColor: colors.background }]}>
          {/* STEP 0: Customer (Screen 3 - Dev C) */}
          {currentStepIndex === 0 && (
            <View style={{ flex: 1 }}>
              <CustomerStep
                selectedCustomer={selectedCustomer}
                onSelectCustomer={handleSelectWizardCustomer}
                onClearCustomer={handleClearWizardCustomer}
                manualCustomerName={manualCustomerName}
                manualCustomerPhone={manualCustomerPhone}
                onChangeManualDetails={(name, phone, extras) => {
                  setSelectedCustomer(null);
                  setManualCustomerName(name);
                  setManualCustomerPhone(phone);
                  setManualCustomerAddress(extras?.address || '');
                  setManualCustomerPincode(extras?.pincode || '');
                  setManualWhatsappOptIn(extras?.whatsappOptIn === true);
                  setManualWhatsappMarketingOptIn(extras?.whatsappMarketingOptIn === true);
                }}
                isConnected={isConnected}
              />
              <View
                style={[
                  styles.customerFooter,
                  { backgroundColor: colors.surface, borderTopColor: colors.border },
                ]}
              >
                <TouchableOpacity
                  style={[
                    styles.customerNextBtn,
                    { backgroundColor: colors.primary },
                    !selectedCustomer && !manualCustomerPhone && styles.customerNextBtnDisabled,
                  ]}
                  onPress={handleNext}
                  disabled={!selectedCustomer && !manualCustomerPhone}
                  accessible={true}
                  accessibilityLabel="Proceed to Services"
                >
                  <Text style={styles.customerNextBtnText}>Continue to Services →</Text>
                </TouchableOpacity>

                {items.length > 0 &&
                (selectedCustomer || manualCustomerPhone.replace(/\D/g, '').length >= 10) ? (
                  <TouchableOpacity
                    style={[styles.customerReviewShortcutBtn, { borderColor: colors.primary }]}
                    onPress={async () => {
                      if (!validateStep(0)) return;
                      try {
                        await persistDraftToStorage();
                      } catch {}
                      setCurrentStepIndex(4);
                    }}
                    accessible={true}
                    accessibilityRole="button"
                    accessibilityLabel="Return to Review Order"
                  >
                    <Text style={[styles.customerReviewShortcutText, { color: colors.primary }]}>
                      Back to Review Order →
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            </View>
          )}

          {/* STEP 1: Service & Category Selection (Screen 4 - Dev B) */}
          {currentStepIndex === 1 && (
            <ServiceCategoryStep
              workflow={workflow}
              onWorkflowChange={handleWorkflowChange}
              selectedServiceId={selectedServiceId}
              onSelectService={handleSelectService}
              selectedCategory={selectedCategory}
              onSelectCategory={handleSelectCategory}
              services={services}
              garments={garments}
              isLoadingServices={isLoadingCatalog}
              cartItemCount={items.length}
              onContinue={handleNext}
              entryMode={entryMode}
              onEntryModeChange={handleEntryModeChange}
            />
          )}

          {/* STEP 2: Garment Catalog Grid (Screen 5 - Dev B) */}
          {currentStepIndex === 2 && (
            <CatalogGridStep
              workflow={workflow}
              entryMode={entryMode}
              garments={garments}
              services={services}
              prices={prices}
              favorites={favorites}
              userRole={userRole}
              selectedServiceId={selectedServiceId}
              selectedCategory={selectedCategory}
              onCategoryChange={handleSelectCategory}
              items={items}
              onOpenItemConfig={handleOpenItemConfig}
              onOpenPieceException={handleOpenPieceException}
              onQuickAddItem={handleQuickAddItem}
              onQuickDecrementItem={handleQuickDecrementItem}
              onAddWeightItem={(weightItem) => {
                const safeItem = ensureItemPieceSlots(weightItem, generateUUID);
                setItems((prev) => [...prev, safeItem]);
              }}
              onRemoveItem={handleRemoveCartItem}
              onProceedToReview={() => setCurrentStepIndex(3)}
              onBackToService={() => setCurrentStepIndex(1)}
              isLoadingCatalog={isLoadingCatalog}
              clientDraftId={clientDraftId}
              photos={photos}
              onRefreshPhotos={refreshPhotos}
            />
          )}

          {/* STEP 3: Order Items Review & Line Totals (Screen 7 - Dev B) */}
          {currentStepIndex === 3 && (
            <OrderItemsReviewStep
              clientDraftId={clientDraftId}
              items={items}
              garments={garments}
              services={services}
              photos={photos}
              onEditItem={(idx) => {
                const it = items[idx];
                const g = garments.find((item) => item.id === it.garmentCatalogId) || {
                  id: it.garmentCatalogId,
                  name: 'Garment Item',
                  category: it.weight ? GarmentCategory.WEIGHT_BASED : GarmentCategory.MEN,
                  isActive: true,
                };
                handleOpenItemConfig(g, idx);
              }}
              onRemoveItem={handleRemoveCartItem}
              onAddMoreItems={() => setCurrentStepIndex(2)}
              onContinueToFinalReview={handleNext}
              onUpdateItemQuantity={handleUpdateItemQuantity}
              onPhotosUpdated={refreshPhotos}
            />
          )}

          {/* STEP 4: Final Order Review (Screen 8 - Dev B) */}
          {currentStepIndex === 4 && (
            <FinalReviewStep
              clientDraftId={clientDraftId}
              customer={selectedCustomer}
              manualCustomerName={manualCustomerName}
              manualCustomerPhone={manualCustomerPhone}
              workflow={workflow}
              pickupType={pickupType}
              onPickupTypeChange={setPickupType}
              expressOption={expressOption}
              onExpressOptionChange={setExpressOption}
              dueDateMode={dueDateMode}
              onDueDateModeChange={setDueDateMode}
              manualDueDate={manualDueDate}
              onManualDueDateChange={setManualDueDate}
              branchName={
                branches.find((b) => b.id === storeId)?.name || storeConfig?.name || undefined
              }
              items={items}
              garments={garments}
              services={services}
              notes={notes}
              onNotesChange={setNotes}
              photos={photos}
              isConnected={isConnected}
              storeConfig={storeConfig}
              onSaveDraft={persistDraftToStorage}
              onSubmitOrder={handleSubmitOrder}
              onOrderSuccess={handleOrderCreatedSuccess}
              onPhotosUpdated={refreshPhotos}
              onNavigateToCart={() => setCurrentStepIndex(3)}
              onNavigateToCustomer={() => setCurrentStepIndex(0)}
            />
          )}

          {/* STEP 5: Order Created & Confirmed (Screen 9 - Dev B) */}
          {currentStepIndex === 5 && confirmedOrder ? (
            <OrderCreatedStep
              orderId={confirmedOrder.orderId}
              orderNumber={confirmedOrder.orderNumber}
              isOfflineQueued={Boolean(confirmedOrder.isOfflineQueued)}
              totalPieces={items.reduce((s, it) => s + (it.quantity || 1), 0)}
              totalAmount={orderTotals.totalAmount}
              subtotal={orderTotals.subtotal}
              discountAmount={orderTotals.discountAmount}
              expressSurcharge={orderTotals.expressSurcharge}
              taxAmount={orderTotals.taxAmount}
              customerName={selectedCustomer?.name || manualCustomerName}
              customerPhone={selectedCustomer?.phone || manualCustomerPhone}
              customerAddress={selectedCustomer?.address}
              itemsList={itemsSummaryList}
              paymentStatus="PENDING"
              amountDue={orderTotals.totalAmount}
              onViewOrder={(orderId) => {
                onClose();
                onViewOrderDetail?.(orderId);
              }}
              onCreateAnotherOrder={handleCreateAnotherOrder}
              onDone={() => {
                onClose();
                onOrderSavedOrSubmitted();
              }}
            />
          ) : null}
        </View>

        {/* Modal: Item Details, Defect Notes & Photos (Screen 6 - Dev B) */}
        {configuringGarment ? (
          <ItemDetailsModal
            visible={itemConfigModalVisible}
            clientDraftId={clientDraftId}
            garment={configuringGarment}
            service={services.find((s) => s.id === selectedServiceId) || services[0] || null}
            unitPrice={
              prices.find(
                (p) =>
                  (p.garmentCatalogId === configuringGarment.id ||
                    p.garmentId === configuringGarment.id) &&
                  (p.serviceTypeId === selectedServiceId || p.serviceId === selectedServiceId),
              )?.price || 50
            }
            existingItemIndex={configuringExistingIndex}
            initialItem={configuringInitialItem}
            canModifyPrice={canModifyPrice}
            onSaveItem={handleSaveConfiguredItem}
            onClose={() => {
              setItemConfigModalVisible(false);
              setConfiguringGarment(null);
              setConfiguringExistingIndex(undefined);
              setConfiguringInitialItem(null);
            }}
            onPhotosUpdated={refreshPhotos}
          />
        ) : null}

        {/* Modal: Piece Weight Exception Modal */}
        <PieceExceptionModal
          visible={pieceExceptionModalVisible}
          garment={pieceExceptionGarment}
          service={services.find((s) => s.id === selectedServiceId) || services[0] || null}
          unitPrice={pieceExceptionPrice}
          existingItemIndex={pieceExceptionExistingIndex}
          initialItem={pieceExceptionInitialItem}
          canModifyPrice={canModifyPrice}
          onConfirm={handleConfirmPieceException}
          onClose={() => {
            setPieceExceptionModalVisible(false);
            setPieceExceptionGarment(null);
            setPieceExceptionInitialItem(null);
            setPieceExceptionExistingIndex(undefined);
          }}
        />
        <NotificationOutlet enabled={visible} />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    backgroundColor: '#ffffff',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    backgroundColor: '#ffffff',
  },
  headerBackBtn: {
    paddingVertical: 6,
    paddingHorizontal: 4,
    minHeight: 44,
    justifyContent: 'center',
  },
  headerBackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  headerBackText: {
    color: '#0866F5',
    fontSize: 16,
    fontWeight: '600',
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#101F3D',
    textAlign: 'center',
  },
  headerRightSpacer: {
    width: 60,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  body: {
    flex: 1,
    backgroundColor: '#f8fafc',
  },
  customerFooter: {
    padding: 16,
    backgroundColor: '#ffffff',
    borderTopWidth: 1,
    borderTopColor: '#e2e8f0',
  },
  customerNextBtn: {
    backgroundColor: '#0866F5',
    minHeight: 50,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  customerNextBtnDisabled: {
    backgroundColor: '#BFDBFE',
  },
  customerNextBtnText: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '700',
  },
  customerReviewShortcutBtn: {
    marginTop: 8,
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
  },
  customerReviewShortcutText: {
    fontSize: 14,
    fontWeight: '700',
  },
});
