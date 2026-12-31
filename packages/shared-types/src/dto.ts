/**
 * API DTO contracts — shared between backend and frontend.
 * Backend uses these as response shapes; frontend uses them for type-safe API calls.
 */

import {
  Role,
  OrderStatus,
  PaymentStatus,
  PaymentMode,
  PickupType,
  OrderPriority,
  GarmentCategory,
  ServiceCategory,
  ItemStatus,
  PhotoType,
  MembershipTier,
  DeliveryStatus,
  NotificationEventType,
  NotificationChannel,
  NotificationStatus,
  AdjustmentType,
  AdjustmentStatus,
  ExpressDeliveryOption,
  DueDateMode,
  CancellationScope,
} from './enums';
import type { OrderWorkflowType, OrderEntryMode, TopUpServiceItem } from './catalog';

// ─── Auth DTOs ──────────────────────────────────────────────────────

export interface LoginRequest {
  employeeId: string;
  pin: string;
}

export interface LoginResponse {
  accessToken: string;
  employee: EmployeeSummary;
}

export interface EmployeeSummary {
  id: string;
  name: string;
  role: Role;
  storeId: string;
  storeName: string;
}

export interface ExpressConfigDTO {
  sameDayExpressEnabled: boolean;
  sameDayExpressSurchargePercent: number | null;
  nextDayExpressEnabled: boolean;
  nextDayExpressSurchargePercent: number | null;
}

export interface StoreConfigDTO extends ExpressConfigDTO {
  id: string;
  name: string;
  code?: string | null;
  expressSurchargePercent: number | null;
  turnaroundExtraDays?: number;
  topUpServices: TopUpServiceItem[];
}

export interface UpdateStoreConfigRequest {
  expressSurchargePercent?: number | null;
  sameDayExpressEnabled?: boolean;
  sameDayExpressSurchargePercent?: number | null;
  nextDayExpressEnabled?: boolean;
  nextDayExpressSurchargePercent?: number | null;
  turnaroundExtraDays?: number;
  topUpServices?: TopUpServiceItem[];
}

export interface BranchDTO extends ExpressConfigDTO {
  id: string;
  name: string;
  code: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  isActive: boolean;
  expressSurchargePercent: number | null;
  turnaroundExtraDays?: number;
  ordersCount?: number;
  customersCount?: number;
  employeesCount?: number;
  createdAt?: string;
}

export interface EmployeeDTO {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  role: Role;
  storeId: string;
  storeName: string;
  isActive: boolean;
  isDeleted?: boolean;
  deletedAt?: string | null;
  photoUrl?: string | null;
  passportPhotoUrl?: string | null;
  aadhaarFrontUrl?: string | null;
  aadhaarBackUrl?: string | null;
  currentAddress?: string | null;
  permanentAddress?: string | null;
  sameAsCurrentAddress?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateEmployeeRequest {
  name: string;
  phone?: string;
  email?: string;
  pin: string;
  role: Role;
  storeId?: string;
  storeName?: string;
  photoUrl?: string | null;
  passportPhotoUrl?: string | null;
  aadhaarFrontUrl?: string | null;
  aadhaarBackUrl?: string | null;
  currentAddress?: string | null;
  permanentAddress?: string | null;
  sameAsCurrentAddress?: boolean;
}

export interface UpdateEmployeeRequest {
  name?: string;
  phone?: string | null;
  email?: string | null;
  role?: Role;
  isActive?: boolean;
  pin?: string;
  storeId?: string;
  storeName?: string;
  photoUrl?: string | null;
  passportPhotoUrl?: string | null;
  aadhaarFrontUrl?: string | null;
  aadhaarBackUrl?: string | null;
  currentAddress?: string | null;
  permanentAddress?: string | null;
  sameAsCurrentAddress?: boolean;
}

// ─── Customer DTOs ──────────────────────────────────────────────────

export interface CustomerDTO {
  id: string;
  customerCode?: string;
  name: string;
  phone: string;
  email: string | null;
  address: string | null;
  pincode: string | null;
  membership: MembershipTier;
  discountPercent: number;
  preferences: Record<string, string> | null;
  registrationSource: string;
  whatsappOptIn?: boolean;
  whatsappOptInAt?: string | null;
  whatsappOptOutAt?: string | null;
  whatsappMarketingOptIn?: boolean;
  whatsappMarketingOptInAt?: string | null;
  whatsappMarketingOptOutAt?: string | null;
  whatsappMarketingConsentHistory?: Array<{
    action: 'OPT_IN' | 'OPT_OUT' | 'PHONE_RESET' | 'WEBHOOK_STOP';
    source: 'CREATE' | 'EDIT' | 'WEBHOOK';
    at: string;
    customerId?: string;
    note?: string;
  }> | null;
  storeId?: string;
  storeName?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateCustomerRequest {
  name: string;
  phone: string; // Primary contact WhatsApp number
  address?: string;
  pincode?: string;
  membership?: MembershipTier;
  discountPercent?: number;
  whatsappOptIn?: boolean;
  whatsappMarketingOptIn?: boolean;
  storeId?: string;
  storeName?: string;
}

export interface UpdateCustomerRequest {
  name?: string;
  phone?: string; // Primary contact WhatsApp number
  email?: string | null;
  address?: string | null;
  pincode?: string | null;
  membership?: MembershipTier;
  discountPercent?: number;
  whatsappOptIn?: boolean;
  whatsappMarketingOptIn?: boolean;
}

// ─── Order DTOs ─────────────────────────────────────────────────────

export interface OrderSummaryDTO {
  id: string;
  orderNumber: string;
  customerId: string;
  customerCode?: string;
  customerName: string;
  customerPhone: string;
  orderDate: string;
  effectiveDueDate: string;
  dueDateMode?: DueDateMode;
  isExpress: boolean;
  expressDeliveryOption?: ExpressDeliveryOption;
  priority: OrderPriority;
  status: OrderStatus;
  subtotal: number;
  discountAmount: number;
  expressSurcharge?: number;
  expressChargeSnapshot?: number | null;
  expressSurchargePercentSnapshot?: number | null;
  taxAmount: number;
  totalAmount: number;
  amountPaid: number;
  amountDue: number;
  refundAmount?: number;
  storeCreditAmount?: number;
  effectivePaid?: number;
  refundableAmount?: number;
  paymentStatus: PaymentStatus;
  pickupType: PickupType;
  deliveredAt?: string | null;
  itemCount: number;
  readyAmount: number;
  remainingAmount: number;
  collectedAmount: number;
  cancelledAmount: number;
  payableAmount: number;
  createdByName?: string | null;
  isArchived?: boolean;
  archivedAt?: string | null;
  archivedByName?: string | null;
  archivedReason?: string | null;
  cancelledAt?: string | null;
  cancelledByName?: string | null;
  cancellationReason?: string | null;
  isOverdue?: boolean;
  daysOverdue?: number;
}

export interface OrderDetailDTO extends OrderSummaryDTO {
  systemDueDate: string;
  dueDateOverrideReason: string | null;
  dueDateOverriddenBy: string | null;
  serviceSummary: string | null;
  storeId: string;
  storeName?: string;
  storeAddress?: string | null;
  storePhone?: string | null;
  createdById: string;
  createdByName?: string | null;
  deliveredById?: string | null;
  deliveredByName?: string | null;
  cancelledById?: string | null;
  clientDraftId?: string | null;
  activeDeliveryStatus?: DeliveryStatus | null;
  deliveryRecords?: DeliveryRecordDTO[];
  items: OrderItemDTO[];
  payments: PaymentDTO[];
  adjustments?: FinancialAdjustmentDTO[];
  cancellations?: OrderCancellationDTO[];
}

export interface OrderItemDTO {
  id: string;
  orderId?: string;
  garmentCatalogId?: string;
  serviceTypeId?: string;
  garmentName: string;
  garmentCategory: GarmentCategory;
  serviceType: ServiceCategory;
  serviceName?: string;
  quantity: number;
  originalQuantity?: number | null;
  cancelledQuantity?: number;
  activeQuantity?: number;
  remainingCancellableQuantity?: number;
  weight?: number | null;
  unitPrice: number;
  lineTotal: number;
  originalLineTotal?: number | null;
  colorTags: string[] | null;
  defectNotes: string | null;
  itemStatus: ItemStatus;
  deliveredQuantity: number;
  itemDueDate: string | null;
  cancelledAt?: string | null;
  cancelledById?: string | null;
  cancelledByName?: string | null;
  cancellationReason?: string | null;
  photos?: OrderPhotoDTO[];
  physicalGarments?: PhysicalGarmentDTO[];
}

export interface PhysicalGarmentDTO {
  id: string;
  orderItemId: string;
  unitNumber: number;
  tagId?: string | null;
  isReady: boolean;
  isCancelled?: boolean;
  isDelivered?: boolean;
  deliveredAt?: string | null;
  createdAt: string;
  updatedAt: string;
  photos?: OrderPhotoDTO[];
}

export interface CreateOrderRequest {
  clientDraftId?: string;
  customerId: string;
  isExpress: boolean;
  expressDeliveryOption?: ExpressDeliveryOption;
  pickupType: PickupType;
  items: CreateOrderItemRequest[];
  notes?: string;
  workflow?: OrderWorkflowType;
  entryMode?: OrderEntryMode;
  dueDateMode?: DueDateMode;
  effectiveDueDate?: string;
  dueDateOverrideReason?: string;
}

export interface CreateOrderPieceRequest {
  pieceId?: string;
  unitNumber: number;
  photoCount?: number;
  photos?: string[];
}

export interface CreateOrderItemRequest {
  id?: string;
  garmentCatalogId: string;
  serviceTypeId: string;
  quantity: number;
  weight?: number;
  unitPrice?: number;
  colorTags?: string[];
  defectNotes?: string;
  pieces?: CreateOrderPieceRequest[];
  addOnIds?: string[];
}

export interface UpdateDueDateRequest {
  effectiveDueDate?: string;
  reason?: string;
  dueDateMode?: DueDateMode;
}

export interface UpdateOrderItemRequest {
  garmentCatalogId?: string;
  serviceTypeId?: string;
  quantity?: number;
  weight?: number | null;
  colorTags?: string[];
  defectNotes?: string | null;
  itemStatus?: ItemStatus;
  deliveredQuantity?: number;
}

export interface OrderPickupRequest {
  garmentIds?: string[];
  legacyItems?: {
    itemId: string;
    quantity: number;
  }[];
  payment?: {
    amount: number;
    mode: PaymentMode;
    reference?: string;
    idempotencyKey?: string;
  };
  notes?: string;
}

// ─── Overdue Cleanup DTOs ──────────────────────────────────────────

export interface OverdueCleanupOrderDTO {
  id: string;
  orderNumber: string;
  customerId: string;
  customerName: string;
  customerPhone?: string | null;
  orderDate: string;
  effectiveDueDate: string;
  daysOverdue: number;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  totalAmount: number;
  amountPaid: number;
  amountDue: number;
  itemCount: number;
  itemsSummary?: string;
  hasPayments: boolean;
  paymentCount: number;
  hasPhotos: boolean;
  photoCount: number;
  hasDeliveryRecords: boolean;
  deliveryRecordCount: number;
  hasAdjustments: boolean;
  isArchived: boolean;
}

export interface OverdueCleanupSummaryResponseDTO {
  eligibleOrders: OverdueCleanupOrderDTO[];
  totalEligibleCount: number;
  thresholdDays: number;
  referenceDate: string;
}

export interface ArchiveOrdersRequest {
  orderIds: string[];
  reason?: string;
}

export interface ArchiveOrdersResponseDTO {
  success: boolean;
  archivedCount: number;
  orderIds: string[];
  message: string;
}

// ─── Payment DTOs ───────────────────────────────────────────────────

export interface PaymentDTO {
  id: string;
  orderId: string;
  amount: number;
  mode: PaymentMode;
  reference: string | null;
  receivedById: string;
  receivedByName: string;
  createdAt: string;
  idempotencyKey?: string | null;
}

export interface RecordPaymentRequest {
  orderId: string;
  amount: number;
  mode: PaymentMode;
  reference?: string;
  idempotencyKey?: string;
}

export interface PaymentSummaryDTO {
  orderId: string;
  totalAmount: number;
  amountPaid: number;
  refundAmount?: number;
  storeCreditAmount?: number;
  effectivePaid?: number;
  /** Excess paid over revised order total awaiting OWNER settlement (never auto-disbursed). */
  refundableAmount?: number;
  amountDue: number;
  paymentStatus: PaymentStatus;
  paymentCount: number;
  adjustmentCount?: number;
  isConsistent: boolean;
}

// ─── Financial Adjustment DTOs ──────────────────────────────────────

export interface FinancialAdjustmentDTO {
  id: string;
  orderId: string;
  type: AdjustmentType;
  amount: number;
  reason: string;
  status: AdjustmentStatus;
  reference: string | null;
  createdById: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateAdjustmentRequest {
  orderId: string;
  type: AdjustmentType;
  amount: number;
  reason: string;
  reference?: string;
}

export interface CancelGarmentRequest {
  reason?: string;
  adjustment?: {
    type: AdjustmentType;
    amount: number;
    reason: string;
    reference?: string;
  };
}

// ─── Order Cancellation DTOs ────────────────────────────────────────

export interface CancelOrderRequest {
  orderId: string;
  reason: string;
}

export interface CancelOrderItemSelection {
  orderItemId: string;
  /** Whole-line cancellation when true (required for weight-based items). */
  cancelEntireItem?: boolean;
  /** Positive integer piece quantity to cancel for partial piece-quantity cancellation. */
  quantity?: number;
  /** Optional specific physical garment IDs when cancelling tagged pieces individually. */
  garmentIds?: string[];
}

export interface CancelOrderItemsRequest {
  orderId: string;
  items: CancelOrderItemSelection[];
  reason: string;
}

export interface CancelOrderItemQuantityRequest {
  orderId: string;
  orderItemId: string;
  quantity: number;
  reason: string;
}

export interface CancelledItemSnapshotDTO {
  orderItemId: string;
  garmentName?: string;
  serviceType?: ServiceCategory;
  isWeightBased?: boolean;
  quantityCancelled: number;
  weightCancelled?: number | null;
  unitPrice: number;
  amountCancelled: number;
  garmentIds?: string[];
}

export interface OrderCancellationDTO {
  id: string;
  storeId: string;
  orderId: string;
  scope: CancellationScope;
  reason: string;
  cancelledById: string;
  cancelledByName: string;
  previousTotal: number;
  revisedTotal: number;
  itemsSnapshot: CancelledItemSnapshotDTO[];
  createdAt: string;
}

export interface CancelOrderResultDTO {
  order: OrderDetailDTO;
  cancellation: OrderCancellationDTO;
  previousTotal: number;
  revisedTotal: number;
  pendingRefundAmount: number;
}

// ─── Catalog DTOs ───────────────────────────────────────────────────

export interface GarmentCatalogDTO {
  id: string;
  name: string;
  category: GarmentCategory;
  isActive: boolean;
  section?: string | null;
  description?: string | null;
}

export interface UpdateGarmentRequest {
  name?: string;
  category?: GarmentCategory;
  isActive?: boolean;
  section?: string | null;
  description?: string | null;
}

export interface ServiceTypeDTO {
  id: string;
  name: string;
  category: ServiceCategory;
  estimatedDays: number;
  isActive: boolean;
}

// ─── Photo DTOs ─────────────────────────────────────────────────────

export interface OrderPhotoDTO {
  id: string;
  orderItemId: string | null;
  physicalGarmentId: string | null;
  type: PhotoType;
  url: string;
  uploadedAt: string;
}

// ─── Delivery DTOs ──────────────────────────────────────────────────

export interface DeliveryRecordDTO {
  id: string;
  orderId: string;
  orderNumber: string;
  orderStatus?: OrderStatus;
  customerName: string;
  address: string;
  riderId: string | null;
  riderName: string | null;
  status: DeliveryStatus;
  scheduledAt: string | null;
  completedAt: string | null;
  proofPhotoUrl: string | null;
  notes: string | null;
  items?: OrderItemDTO[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateDeliveryRequest {
  orderId: string;
  address: string;
  scheduledAt?: string;
}

export interface AssignDriverRequest {
  riderId: string;
  scheduledAt?: string;
}

export interface UpdateDeliveryStatusRequest {
  status: DeliveryStatus;
  notes?: string;
}

export interface DeliveredItemRequest {
  itemId: string;
  quantity: number;
}

export interface CompleteDeliveryRequest {
  proofPhotoUrl?: string;
  notes?: string;
  deliveredItems?: DeliveredItemRequest[];
}

// ─── Dashboard DTOs ─────────────────────────────────────────────────

export interface DashboardPeriod {
  startDate: string;
  endDate: string;
}

export interface DashboardOverview {
  totalOrders: number;
  totalItems: number;
  totalCustomers: number;
}

export interface DashboardOrderMetrics {
  received: number;
  sorting: number;
  processing: number;
  drying: number;
  ironing: number;
  qualityCheck: number;
  packed: number;
  ready: number;
  outForDelivery: number;
  delivered: number;
  cancelled: number;
  overdue: number;
  dueToday: number;
  dueTomorrow?: number;
}

export interface DashboardFinancialMetrics {
  totalOrderValue: number;
  amountPaid: number;
  amountDue: number;
  paidOrders: number;
  partialOrders: number;
  pendingOrders: number;
  // Step 1 additions:
  bookedOrderValue?: number;
  collections?: number;
  refunds?: number;
  netCollections?: number;
  outstandingBalance?: number;
  collectionCount?: number;
  refundCount?: number;
  pendingRefunds?: number;
  pendingRefundCount?: number;
}

export interface MetricComparison {
  current: number;
  previous: number;
  absoluteChange: number;
  percentageChange: number | null;
}

export interface DashboardComparisonDTO {
  previousPeriod: DashboardPeriod;
  bookedOrderValue: MetricComparison;
  collections: MetricComparison;
  netCollections: MetricComparison;
  totalOrders: MetricComparison;
}

export interface DashboardTrendPoint {
  date: string;
  bookedOrderValue: number;
  orderCount: number;
  collections: number;
  refunds: number;
  netCollections: number;
}

export interface DashboardTrendsDTO {
  interval: 'daily' | 'weekly';
  points: DashboardTrendPoint[];
}

export interface DashboardServiceBreakdown {
  serviceName: string;
  serviceCategory: string;
  itemCount: number;
  totalAmount: number;
}

export interface DashboardCategoryBreakdown {
  category: string;
  itemCount: number;
  totalAmount: number;
}

export interface DashboardActionOrder {
  id: string;
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  totalAmount: number;
  amountPaid: number;
  amountDue: number;
  status: OrderStatus;
  effectiveDueDate: string;
  orderDate: string;
  itemCount: number;
}

export interface DashboardActionQueuesDTO {
  overdue: {
    count: number;
    items: DashboardActionOrder[];
  };
  dueToday: {
    count: number;
    items: DashboardActionOrder[];
  };
  dueTomorrow: {
    count: number;
    items: DashboardActionOrder[];
  };
  pendingPayment: {
    count: number;
    totalAmountDue: number;
    items: DashboardActionOrder[];
  };
  readyForPickup?: {
    count: number;
    items: DashboardActionOrder[];
  };
}

export interface DashboardDeliveryMetrics {
  scheduled: number;
  assigned: number;
  inTransit: number;
  completed: number;
  failed: number;
  cancelled?: number;
}

export interface DashboardCustomerMetrics {
  total: number;
  newInPeriod: number;
}

export interface DashboardReadyOrder {
  id: string;
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  totalAmount: number;
  amountPaid: number;
  amountDue: number;
  readyItems: { garmentName: string; quantity: number }[];
  remainingItems: { garmentName: string; quantity: number }[];
}

export interface DashboardRecentOrder {
  id: string;
  orderNumber: string;
  customerName: string;
  itemCount: number;
  totalAmount: number;
  amountPaid: number;
  amountDue: number;
  status: OrderStatus;
  paymentStatus: string;
  orderDate: string;
}

export interface DashboardActivity {
  id: string;
  eventType: string;
  orderId?: string | null;
  orderNumber: string | null;
  message: string;
  createdAt: string;
}

export interface DashboardSummaryDTO {
  period: DashboardPeriod;
  overview: DashboardOverview;
  orders: DashboardOrderMetrics;
  financial: DashboardFinancialMetrics;
  delivery: DashboardDeliveryMetrics;
  customers: DashboardCustomerMetrics;
  readyOrders: DashboardReadyOrder[];
  recentOrders: DashboardRecentOrder[];
  recentActivity: DashboardActivity[];
  trends?: DashboardTrendsDTO;
  comparison?: DashboardComparisonDTO;
  serviceBreakdown?: DashboardServiceBreakdown[];
  categoryBreakdown?: DashboardCategoryBreakdown[];
  actionQueues?: DashboardActionQueuesDTO;
}

export interface ApiResponse<T> {
  success: boolean;
  data: T;
  message?: string;
}

export interface PaginatedResponse<T> {
  success: boolean;
  data: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ApiError {
  success: false;
  message: string;
  statusCode: number;
  errors?: Record<string, string[]>;
}

// ─── Notification DTOs ──────────────────────────────────────────────

export interface NotificationDTO {
  id: string;
  storeId: string;
  orderId: string | null;
  customerId: string | null;
  eventType: NotificationEventType;
  channel: NotificationChannel;
  status: NotificationStatus;
  recipient: string;
  externalId?: string | null;
  payload: Record<string, unknown> | null;
  sentAt: string | null;
  failedAt: string | null;
  failureReason: string | null;
  retryCount: number;
  createdAt: string;
}

export interface CreateNotificationRequest {
  orderId?: string;
  customerId?: string;
  eventType: NotificationEventType;
  channel: NotificationChannel;
  recipient: string;
  payload?: Record<string, unknown>;
}

// ─── Daily Orders Report DTOs ────────────────────────────────────────

export interface DailyOrderReportRowDTO {
  id: string;
  orderNumber: string;
  orderDate: string;
  formattedOrderDate: string;
  customerCode: string;
  customerName: string;
  customerAddress: string;
  customerPhone: string;
  dueDate: string;
  formattedDueDate: string;
  pieces: number;
  weight: number | null;
  grossAmount: number;
  discount: number;
  netAmount: number;
  advance: number;
  balance: number;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  orderTypeSummary?: string;
  createdByName?: string;
  createdById?: string;
}

export interface DailyOrdersReportSummaryDTO {
  totalOrders: number;
  totalPieces: number;
  totalWeight: number;
  totalGrossAmount: number;
  totalDiscount: number;
  totalNetAmount: number;
  totalAdvance: number;
  totalBalance: number;
}

export interface DailyOrdersReportResponseDTO {
  success: boolean;
  data: DailyOrderReportRowDTO[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  summary: DailyOrdersReportSummaryDTO;
}

export interface DailyOrdersReportQueryDTO {
  startDate?: string;
  endDate?: string;
  timezone?: string;
  customerId?: string;
  orderNumber?: string;
  orderType?: string;
  userId?: string;
  hasDiscount?: 'all' | 'with' | 'without' | string;
  filterBy?: string;
  page?: number;
  pageSize?: number;
  export?: boolean;
}
