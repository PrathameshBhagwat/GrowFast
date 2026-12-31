import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Logger,
  ConflictException,
  Optional,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { BusinessSequenceService } from '../prisma/business-sequence.service';
import { CatalogService } from '../catalog/catalog.service';
import { CreateOrderDto } from './dto/create-order.dto';
import { UpdateOrderItemDto } from './dto/update-order-item.dto';
import { GetOrdersQueryDto } from './dto/get-orders-query.dto';
import {
  OrderPriority,
  PaymentStatus,
  calculateOrderTotals,
  calculateFulfillmentBreakdown,
  calculatePendingRefundAmount,
  resolveOrderItemQuantities,
  buildActivePricingInputs,
  roundCurrency,
  PricingItemInput,
  deriveOrderStatus,
  ItemStatus,
  OrderStatus,
  Role,
  AdjustmentType,
  AdjustmentStatus,
  CancellationScope,
  DeliveryStatus,
  CancelGarmentRequest,
  CancelOrderResultDTO,
  OrderCancellationDTO,
  CancelledItemSnapshotDTO,
  CancelOrderItemSelection,
  NotificationEventType,
  NotificationChannel,
  PickupType,
  PhotoType,
  isPhotoRequiredForOrder,
  GarmentCategory,
  ServiceCategory,
  isServiceAllowedInWorkflow,
  isCategoryAllowedInWorkflow,
  adjustDueDateForThursday,
  getDayOfWeekInTimezone,
  calculateOrderDueDate,
  parseManualDueDateInput,
  isPastCalendarDateInTimezone,
  DueDateMode,
  ExpressDeliveryOption,
  normalizeExpressDeliveryOption,
  resolveExpressOptionConfig,
  TopUpServiceItem,
  DEFAULT_TOP_UP_SERVICES,
  isOrderOverdue,
  getOverdueDays,
  isEligibleFor90DayCleanup,
  OverdueCleanupOrderDTO,
  OverdueCleanupSummaryResponseDTO,
  ArchiveOrdersResponseDTO,
  resolveActiveDeliveryStatus,
} from '@growfast/shared-types';
import {
  ORDER_ITEM_WITH_RELATIONS_INCLUDE,
  mapDeliveryRecordToDto,
  mapOrderItemToDto,
} from './order-item.mapper';
import { ArchiveOrdersDto } from './dto/archive-orders.dto';
import { CancelOrderItemsDto, CancelOrderItemQuantityDto } from './dto/cancel-order.dto';
import { NotificationService } from '../notification/notification.service';
import { PaymentService } from '../payment/payment.service';
import { PhotoStorageService } from '../photo/photo-storage.service';
import {
  computeRemainingRetentionExpirySeconds,
  isOrderPhotoRetentionExpired,
} from '../photo/photo-retention.util';
import { OrderPickupDto } from './dto/order-pickup.dto';

@Injectable()
export class OrderService {
  private readonly logger = new Logger(OrderService.name);

  private async executePickupTransactionWithRetry<T>(
    operation: () => Promise<T>,
    maxRetries = 3,
  ): Promise<T> {
    let attempts = 0;
    while (attempts < maxRetries) {
      try {
        return await operation();
      } catch (error: any) {
        attempts++;
        if (error?.code === 'P2034' && attempts < maxRetries) {
          await new Promise((resolve) => setTimeout(resolve, Math.random() * 50 * attempts));
          continue;
        }
        throw error;
      }
    }
    throw new Error('Pickup transaction failed after maximum retries');
  }

  /**
   * Phase T1 — Tag System Foundation
   * Generates a stable, unique, machine tag identifier.
   * Format: GF-XXXXXX (e.g. GF-7K9M2P)
   * Independent of piece count, pricing, or customer data.
   */
  generateTagId(): string {
    const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
    let code = '';
    const bytes = crypto.randomBytes(6);
    for (let i = 0; i < 6; i++) {
      code += chars[bytes[i] % chars.length];
    }
    return `GF-${code}`;
  }
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalogService: CatalogService,
    private readonly notificationService: NotificationService,
    private readonly paymentService: PaymentService,
    @Optional() private readonly photoStorage?: PhotoStorageService,
    @Optional() private readonly businessSequenceService?: BusinessSequenceService,
  ) {}

  /**
   * Generates a deterministic SHA-256 fingerprint for order payload idempotency.
   */
  computeOrderPayloadHash(dto: CreateOrderDto): string {
    const normalized = {
      customerId: dto.customerId,
      isExpress: Boolean(dto.isExpress),
      expressDeliveryOption: dto.expressDeliveryOption ?? null,
      pickupType: dto.pickupType,
      notes: dto.notes?.trim() || null,
      workflow: dto.workflow ?? null,
      entryMode: dto.entryMode ?? null,
      items: (dto.items || [])
        .map((i) => ({
          garmentCatalogId: i.garmentCatalogId,
          serviceTypeId: i.serviceTypeId,
          quantity: i.quantity,
          weight: i.weight != null ? Number(i.weight) : null,
          unitPrice: i.unitPrice != null ? Number(i.unitPrice) : null,
          colorTags: [...(i.colorTags || [])].sort(),
          defectNotes: i.defectNotes?.trim() || null,
          addOnIds: [...(i.addOnIds || [])].sort(),
          pieces: (i.pieces || [])
            .map((p) => ({
              unitNumber: p.unitNumber,
              photoCount: p.photoCount ?? p.photos?.length ?? 0,
              photos: [...(p.photos || [])].sort(),
            }))
            .sort((a, b) => a.unitNumber - b.unitNumber),
        }))
        .sort((a, b) =>
          `${a.garmentCatalogId}_${a.serviceTypeId}`.localeCompare(
            `${b.garmentCatalogId}_${b.serviceTypeId}`,
          ),
        ),
    };
    return crypto.createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
  }

  async createOrder(
    dto: CreateOrderDto,
    employeeId: string,
    storeId: string,
    userRole?: Role | string,
  ) {
    const draftPayloadHash = dto.clientDraftId ? this.computeOrderPayloadHash(dto) : null;
    let isIdempotentReplay = false;

    let result: any;
    try {
      result = await this.prisma.$transaction(async (tx) => {
        // 0. Idempotency check for existing draft within authenticated store
        if (dto.clientDraftId) {
          const existingOrder = await tx.order.findUnique({
            where: {
              storeId_clientDraftId: {
                storeId,
                clientDraftId: dto.clientDraftId,
              },
            },
            include: {
              items: {
                include: {
                  garmentCatalog: true,
                  serviceType: true,
                  photos: true,
                  physicalGarments: {
                    include: { photos: true },
                    orderBy: { unitNumber: 'asc' },
                  },
                },
              },
              customer: true,
              createdBy: true,
              deliveredBy: true,
              store: true,
              payments: {
                include: { receivedBy: true },
                orderBy: { createdAt: 'desc' },
              },
              adjustments: {
                include: { createdBy: true },
                orderBy: { createdAt: 'desc' },
              },
            },
          });

          if (existingOrder) {
            if (
              existingOrder.draftPayloadHash &&
              existingOrder.draftPayloadHash !== draftPayloadHash
            ) {
              throw new ConflictException(
                `Client draft ID "${dto.clientDraftId}" has already been used with a different order payload.`,
              );
            }
            isIdempotentReplay = true;
            return this.mapToDetailDto(existingOrder);
          }
        }

        // 1. Validate customer
        const customer = await tx.customer.findUnique({
          where: { id: dto.customerId },
        });
        if (!customer) {
          throw new NotFoundException(`Customer with ID "${dto.customerId}" not found`);
        }
        if (customer.storeId !== storeId) {
          throw new ForbiddenException('Cannot create order for a customer from a different store');
        }

        const orderDate = new Date();

        // 1.5 Fetch Store config
        const store = await tx.store.findUnique({ where: { id: storeId } });
        if (!store) {
          throw new NotFoundException(`Store with ID "${storeId}" not found`);
        }
        const normalizedExpressOption = normalizeExpressDeliveryOption(dto.expressDeliveryOption);
        const isExpress =
          normalizedExpressOption === ExpressDeliveryOption.SAME_DAY ||
          normalizedExpressOption === ExpressDeliveryOption.NEXT_DAY_EVENING ||
          (Boolean(dto.isExpress) && normalizedExpressOption !== ExpressDeliveryOption.REGULAR);

        if (isExpress) {
          if (
            normalizedExpressOption !== ExpressDeliveryOption.SAME_DAY &&
            normalizedExpressOption !== ExpressDeliveryOption.NEXT_DAY_EVENING
          ) {
            throw new BadRequestException(
              'Please select a valid Express delivery option (SAME_DAY or NEXT_DAY_EVENING).',
            );
          }

          const expressResolution = resolveExpressOptionConfig(normalizedExpressOption, store);
          if (!expressResolution.enabled || !expressResolution.isConfigured) {
            throw new BadRequestException(
              expressResolution.reason || 'Express service is not configured for this store',
            );
          }

          // Validate schedule compatibility with store operations (Thursday weekly off)
          const orderDay = getDayOfWeekInTimezone(orderDate, 'Asia/Kolkata');
          if (normalizedExpressOption === ExpressDeliveryOption.SAME_DAY && orderDay === 4) {
            throw new BadRequestException(
              'Same-day express delivery is not available on Thursdays because Thursdays are store weekly off',
            );
          }
          if (
            normalizedExpressOption === ExpressDeliveryOption.NEXT_DAY_EVENING &&
            orderDay === 3
          ) {
            throw new BadRequestException(
              'Tomorrow / next-day evening express delivery is not available on Wednesdays because Thursdays are store weekly off',
            );
          }
        }

        // 2. Fetch all garments and services to validate them and get properties
        const garmentIds = [...new Set(dto.items.map((item) => item.garmentCatalogId))];
        const serviceIds = [...new Set(dto.items.map((item) => item.serviceTypeId))];

        const garments = await tx.garmentCatalog.findMany({
          where: { id: { in: garmentIds } },
        });
        const services = await tx.serviceType.findMany({
          where: { id: { in: serviceIds } },
        });

        const garmentMap = new Map(garments.map((g) => [g.id, g]));
        const serviceMap = new Map(services.map((s) => [s.id, s]));

        // 3. Fetch Branch-Specific Pricing (strictly isolated to requested store or global default)
        const prices = await tx.serviceGarmentPrice.findMany({
          where: {
            garmentCatalogId: { in: garmentIds },
            serviceTypeId: { in: serviceIds },
            OR: [{ storeId: null }, { storeId }],
          },
        });
        const storePrices = new Map<string, number>();
        const globalPrices = new Map<string, number>();
        for (const p of prices) {
          const key = `${p.garmentCatalogId}_${p.serviceTypeId}`;
          if (p.storeId === storeId) {
            storePrices.set(key, p.price);
          } else if (p.storeId == null) {
            globalPrices.set(key, p.price);
          }
        }
        const priceMap = new Map<string, number>();
        for (const [key, price] of globalPrices.entries()) {
          priceMap.set(key, price);
        }
        for (const [key, price] of storePrices.entries()) {
          priceMap.set(key, price);
        }

        // Validate items
        const orderItemsData = [];
        const serviceCounts = new Map<string, number>();
        const pricingInputs: PricingItemInput[] = [];
        let maxEstimatedDays = 0;
        let hasWeightModeItem = false;
        let hasPieceModeItem = false;

        for (const item of dto.items) {
          const garment = garmentMap.get(item.garmentCatalogId);
          const service = serviceMap.get(item.serviceTypeId);

          if (!garment) {
            throw new NotFoundException(`Garment with ID "${item.garmentCatalogId}" not found`);
          }
          if (garment.storeId !== null && garment.storeId !== storeId) {
            throw new ForbiddenException(
              `Garment "${garment.name}" does not belong to the active store`,
            );
          }
          if (!garment.isActive) {
            throw new BadRequestException(`Garment "${garment.name}" is not active`);
          }
          if (!service) {
            throw new NotFoundException(`Service type with ID "${item.serviceTypeId}" not found`);
          }
          if (service.storeId !== null && service.storeId !== storeId) {
            throw new ForbiddenException(
              `Service type "${service.name}" does not belong to the active store`,
            );
          }
          if (!service.isActive) {
            throw new BadRequestException(`Service type "${service.name}" is not active`);
          }

          const isWeightException =
            dto.workflow === 'DRY_CLEANING' && garment.category === GarmentCategory.WEIGHT_BASED;

          if (dto.workflow) {
            if (!isWeightException && !isServiceAllowedInWorkflow(service, dto.workflow)) {
              throw new BadRequestException(
                `Service "${service.name}" is not permitted in ${dto.workflow === 'DRY_CLEANING' ? 'Dry Cleaning' : 'Laundry'} workflow.`,
              );
            }
            if (!isCategoryAllowedInWorkflow(garment.category, dto.workflow)) {
              throw new BadRequestException(
                `Category "${garment.category}" is not permitted in ${dto.workflow === 'DRY_CLEANING' ? 'Dry Cleaning' : 'Laundry'} workflow.`,
              );
            }
          }

          if (dto.entryMode === 'WEIGHT') {
            if (dto.workflow === 'DRY_CLEANING') {
              throw new BadRequestException(
                'Dry Cleaning is strictly per-piece and cannot be entered per weight.',
              );
            }
          }

          // Dry Cleaning is strictly per-piece — never weight-based
          const isDryClean =
            service.category === ServiceCategory.DRY_CLEAN ||
            service.name.trim().toLowerCase() === 'dry clean';

          if (isDryClean && item.weight != null && item.weight > 0) {
            throw new BadRequestException(
              `Dry Cleaning is strictly per-piece and does not support weight-based processing.`,
            );
          }

          if (
            dto.workflow === 'DRY_CLEANING' &&
            !isWeightException &&
            item.weight != null &&
            item.weight > 0
          ) {
            throw new BadRequestException(
              `Dry Cleaning is strictly per-piece and does not support weight-based processing.`,
            );
          }

          // Per-piece exception: In DRY_CLEANING workflow or PIECES entry mode,
          // when either the garment or service has WEIGHT_BASED category but no
          // weight is provided, treat it as a per-piece order line.
          const hasWeightBasedFlag =
            garment.category === GarmentCategory.WEIGHT_BASED ||
            service.category === ServiceCategory.WEIGHT_BASED;

          const isWeightPieceException =
            hasWeightBasedFlag &&
            (dto.workflow === 'DRY_CLEANING' ||
              dto.entryMode === 'PIECES' ||
              service.category === ServiceCategory.DRY_CLEAN ||
              service.name.toLowerCase().includes('dry clean')) &&
            (item.weight == null || item.weight === undefined);

          const isWeightBased =
            !isWeightPieceException &&
            (dto.workflow !== 'DRY_CLEANING' || isWeightException) &&
            dto.entryMode !== 'PIECES' &&
            (dto.entryMode === 'WEIGHT' ||
              (item.weight != null && item.weight > 0) ||
              hasWeightBasedFlag);

          if (isWeightBased) {
            hasWeightModeItem = true;
          } else {
            hasPieceModeItem = true;
          }
          if (hasWeightModeItem && hasPieceModeItem) {
            throw new BadRequestException(
              'Cannot mix per-weight and per-piece items in the same order. Please create separate orders.',
            );
          }

          if (isWeightBased) {
            if (item.weight == null || isNaN(item.weight) || item.weight < 2.0) {
              throw new BadRequestException(
                `Weight in kg is required and minimum permitted weight is 2.00 kg for weight-based item "${garment.name}".`,
              );
            }
            if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
              throw new BadRequestException(
                `Number of garments must be a positive integer for weight-based item "${garment.name}".`,
              );
            }
          }

          if (isWeightPieceException) {
            if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
              throw new BadRequestException('Quantity must be a positive whole number of pieces.');
            }
            if (item.unitPrice !== undefined && (isNaN(item.unitPrice) || item.unitPrice <= 0)) {
              throw new BadRequestException('Price per piece must be greater than zero.');
            }
          }

          const priceKey = `${garment.id}_${service.id}`;
          let unitPrice = priceMap.get(priceKey) ?? 0;
          const isOwner = userRole === Role.OWNER;

          if (
            item.unitPrice !== undefined &&
            (typeof item.unitPrice !== 'number' ||
              !Number.isFinite(item.unitPrice) ||
              item.unitPrice <= 0)
          ) {
            throw new BadRequestException('Unit price must be a valid positive number.');
          }

          if (isWeightPieceException) {
            if (item.unitPrice !== undefined && Math.abs(item.unitPrice - unitPrice) > 0.001) {
              if (!isOwner) {
                throw new ForbiddenException(
                  'Only store owners have permission to override catalog prices.',
                );
              }
              unitPrice = item.unitPrice;
            } else if (unitPrice === 0) {
              unitPrice = 40;
            }
          } else if (isWeightBased) {
            if (unitPrice === 0) {
              const sName = service.name.toLowerCase();
              if (sName.includes('woolen')) unitPrice = 140;
              else if (sName.includes('premium')) unitPrice = 120;
              else if (sName.includes('white')) unitPrice = 110;
              else if (sName.includes('iron') || sName.includes('steam')) unitPrice = 95;
              else unitPrice = 80;
            }

            // Enforce OWNER-only pricing override on the server
            if (
              item.unitPrice !== undefined &&
              unitPrice > 0 &&
              Math.abs(item.unitPrice - unitPrice) > 0.001
            ) {
              if (!isOwner) {
                throw new ForbiddenException(
                  'Only store owners have permission to override catalog prices.',
                );
              }
              // Authorized OWNER rate update: use updated rate and persist to store-level pricing
              unitPrice = item.unitPrice;
              await tx.serviceGarmentPrice.upsert({
                where: {
                  garmentCatalogId_serviceTypeId_storeId: {
                    garmentCatalogId: garment.id,
                    serviceTypeId: service.id,
                    storeId,
                  },
                },
                update: { price: item.unitPrice },
                create: {
                  garmentCatalogId: garment.id,
                  serviceTypeId: service.id,
                  storeId,
                  price: item.unitPrice,
                },
              });
            }
          } else if (item.unitPrice !== undefined && Math.abs(item.unitPrice - unitPrice) > 0.001) {
            if (!isOwner) {
              throw new ForbiddenException(
                'Only store owners have permission to override catalog prices.',
              );
            }
            unitPrice = item.unitPrice;
          }

          // Validate and compute supported store add-ons
          const rawAddonIds: string[] =
            item.addOnIds ||
            (Array.isArray((item as any).addOns)
              ? (item as any).addOns.map((a: any) => (typeof a === 'string' ? a : a.id))
              : []);
          const addonIds: string[] = Array.from(new Set(rawAddonIds));

          let addOnsUnitPrice = 0;
          if (addonIds.length > 0) {
            const storeTopUps: TopUpServiceItem[] =
              (store.topUpServices as any) ?? DEFAULT_TOP_UP_SERVICES;
            const topUpMap = new Map<string, TopUpServiceItem>(storeTopUps.map((t) => [t.id, t]));

            for (const addonId of addonIds) {
              const matchedAddon = topUpMap.get(addonId);
              if (!matchedAddon) {
                throw new BadRequestException(
                  `Invalid or unsupported add-on "${addonId}" selected for item "${garment.name}".`,
                );
              }
              addOnsUnitPrice += matchedAddon.price;
            }
          }

          const effectiveUnitPrice = unitPrice + addOnsUnitPrice;

          const lineTotal = isWeightBased
            ? Math.round((unitPrice * item.weight! + addOnsUnitPrice) * 100) / 100
            : Math.round(effectiveUnitPrice * item.quantity * 100) / 100;

          // For summary
          serviceCounts.set(service.name, (serviceCounts.get(service.name) || 0) + item.quantity);

          const orderItemData: any = {
            ...(item.id ? { id: item.id } : {}),
            garmentCatalogId: garment.id,
            serviceTypeId: service.id,
            quantity: item.quantity,
            originalQuantity: item.quantity,
            cancelledQuantity: 0,
            weight: isWeightBased ? item.weight : null,
            // Store base rate per kg for weight-based items so flat add-ons are never multiplied by weight on edit/cancel
            unitPrice: isWeightBased ? unitPrice : effectiveUnitPrice,
            lineTotal,
            originalLineTotal: lineTotal,
            colorTags: item.colorTags || [],
            defectNotes: item.defectNotes,
          };

          // Every physical garment gets an individual PhysicalGarment record and a permanent, unique tag identity.
          // For weight-based laundry orders, item.quantity is the declared garment count.
          orderItemData.physicalGarments = {
            create: Array.from({ length: item.quantity }, (_, i) => {
              const u = i + 1;
              const matchedPiece = item.pieces?.find((p) => p.unitNumber === u);
              return {
                ...(matchedPiece?.pieceId ? { id: matchedPiece.pieceId } : {}),
                unitNumber: u,
                tagId: this.generateTagId(),
                isReady: false,
              };
            }),
          };

          orderItemsData.push(orderItemData);

          pricingInputs.push({
            unitPrice: isWeightBased
              ? Math.round((lineTotal / item.weight!) * 100) / 100
              : effectiveUnitPrice,
            quantity: item.quantity,
            weight: isWeightBased ? item.weight : null,
          });

          if (service.estimatedDays > maxEstimatedDays) {
            maxEstimatedDays = service.estimatedDays;
          }
        }

        // 3.5 Photo requirement validation
        const isWalkIn = dto.pickupType === PickupType.STORE_PICKUP;
        let totalPieces = 0;

        for (const item of dto.items) {
          totalPieces += item.quantity;
        }

        const isWeightBasedOrder =
          dto.entryMode === 'WEIGHT' ||
          (dto.entryMode !== 'PIECES' &&
            dto.workflow !== 'DRY_CLEANING' &&
            orderItemsData.some((oi) => oi.weight != null && oi.weight > 0));

        const photosRequired = isPhotoRequiredForOrder({
          isWalkIn,
          totalPieces,
          isWeightBased: isWeightBasedOrder,
        });

        if (photosRequired) {
          for (const item of dto.items) {
            const garment = garmentMap.get(item.garmentCatalogId);
            const garmentName = garment ? garment.name : item.garmentCatalogId;

            for (let u = 1; u <= item.quantity; u++) {
              const pieceData = item.pieces?.find((p) => p.unitNumber === u);
              const photoCount = pieceData?.photoCount ?? pieceData?.photos?.length ?? 0;
              if (photoCount < 1) {
                throw new BadRequestException(
                  `Photos are required for all pieces in this order. Item "${garmentName}", Piece #${u} is missing photos.`,
                );
              }
            }
          }
        }

        // Calculate Totals (canonical branch-specific percentage Express surcharges; ignores any client price)
        const expressBranchConfig = isExpress
          ? {
              sameDayExpressEnabled: Boolean((store as any).sameDayExpressEnabled),
              sameDayExpressSurchargePercent: (store as any).sameDayExpressSurchargePercent ?? null,
              nextDayExpressEnabled: Boolean((store as any).nextDayExpressEnabled),
              nextDayExpressSurchargePercent: (store as any).nextDayExpressSurchargePercent ?? null,
            }
          : undefined;
        const resolvedExpressTier = isExpress
          ? resolveExpressOptionConfig(normalizedExpressOption, expressBranchConfig)
          : null;

        const totals = calculateOrderTotals(pricingInputs, {
          isExpress,
          expressDeliveryOption: isExpress
            ? normalizedExpressOption
            : ExpressDeliveryOption.REGULAR,
          expressConfig: expressBranchConfig,
        });

        // 4. Due date placeholder (Deferred to B6)

        // 5. Generate Order Number (Sequential short business ID)
        let orderNumber: string;
        if (this.businessSequenceService) {
          orderNumber = await this.businessSequenceService.nextOrderNumber();
        } else {
          const count = await tx.order.count();
          orderNumber = `ORD-${String(count + 1).padStart(6, '0')}`;
        }

        // 6. Build summary string
        const serviceSummaryParts = [];
        for (const [name, qty] of serviceCounts.entries()) {
          serviceSummaryParts.push(`${name} × ${qty}`);
        }
        const serviceSummary = serviceSummaryParts.join(', ');

        // 7. Calculate Due Date (branch-aware canonical calculation; Thursday weekly off)
        const branchExtraDays = this.resolveBranchTurnaroundExtraDays(store as any);
        const systemDueDate = calculateOrderDueDate({
          orderDate,
          maxEstimatedDays,
          isExpress,
          expressDeliveryOption: isExpress
            ? normalizedExpressOption
            : ExpressDeliveryOption.REGULAR,
          branchExtraDays,
        });

        const dueDateMode =
          dto.dueDateMode === DueDateMode.MANUAL ? DueDateMode.MANUAL : DueDateMode.AUTO;
        let finalEffectiveDueDate = systemDueDate;
        let dueDateOverrideReason: string | null = null;
        let dueDateOverriddenBy: string | null = null;

        if (dueDateMode === DueDateMode.MANUAL) {
          if (!dto.effectiveDueDate || !dto.effectiveDueDate.trim()) {
            throw new BadRequestException(
              'A delivery date is required when manual due-date mode is selected.',
            );
          }
          const parsedManualDate = parseManualDueDateInput(dto.effectiveDueDate);
          if (isNaN(parsedManualDate.getTime())) {
            throw new BadRequestException('Invalid manual delivery date provided.');
          }
          if (isPastCalendarDateInTimezone(parsedManualDate, orderDate, 'Asia/Kolkata')) {
            throw new BadRequestException('Manual delivery date cannot be in the past.');
          }
          // Preserve exact operator-selected date (do NOT auto-shift Thursday -> Friday).
          finalEffectiveDueDate = parsedManualDate;
          dueDateOverriddenBy = employeeId;
          dueDateOverrideReason =
            dto.dueDateOverrideReason?.trim() ||
            'Manual delivery date selected during order creation';
        }

        const itemsForStatus = orderItemsData.map((_item) => ({
          status: ItemStatus.RECEIVED,
        }));
        const orderStatus = deriveOrderStatus({
          items: itemsForStatus,
          hasActiveTransitDelivery: false,
        });

        // 8. Create Order
        const order = await tx.order.create({
          data: {
            orderNumber,
            customerId: dto.customerId,
            orderDate,
            systemDueDate,
            effectiveDueDate: finalEffectiveDueDate,
            dueDateMode,
            ...(dueDateMode === DueDateMode.MANUAL
              ? {
                  dueDateOverrideReason,
                  dueDateOverriddenBy,
                }
              : {}),
            isExpress,
            expressDeliveryOption: isExpress
              ? normalizedExpressOption
              : ExpressDeliveryOption.REGULAR,
            serviceSummary,
            status: orderStatus,
            subtotal: totals.subtotal,
            discountAmount: totals.discountAmount,
            expressSurcharge: totals.expressSurcharge,
            expressChargeSnapshot: isExpress ? totals.expressSurcharge : null,
            expressSurchargePercentSnapshot: isExpress
              ? (resolvedExpressTier?.configuredSurchargePercent ?? null)
              : null,
            taxAmount: totals.taxAmount,
            totalAmount: totals.totalAmount,
            amountDue: totals.totalAmount, // Assuming no payment collected during creation in this phase
            paymentStatus: PaymentStatus.PENDING,
            pickupType: dto.pickupType,
            priority: isExpress ? OrderPriority.EXPRESS : OrderPriority.STANDARD,
            notes: dto.notes,
            clientDraftId: dto.clientDraftId || null,
            draftPayloadHash,
            createdById: employeeId,
            storeId,
            items: {
              create: orderItemsData,
            },
          },
          include: {
            items: {
              include: {
                garmentCatalog: true,
                serviceType: true,
                photos: true,
                physicalGarments: {
                  include: { photos: true },
                  orderBy: { unitNumber: 'asc' },
                },
              },
            },
            customer: true,
            createdBy: true,
          },
        });

        let hasDirectPhotos = false;
        for (const createdItem of order.items) {
          const inputItem =
            dto.items.find((i) => i.id && i.id === createdItem.id) ||
            dto.items.find(
              (i) =>
                i.garmentCatalogId === createdItem.garmentCatalogId &&
                i.serviceTypeId === createdItem.serviceTypeId,
            );
          if (!inputItem?.pieces) continue;

          if (createdItem.physicalGarments && createdItem.physicalGarments.length > 0) {
            for (const pg of createdItem.physicalGarments) {
              const pieceInput = inputItem.pieces.find((p) => p.unitNumber === pg.unitNumber);
              if (pieceInput?.photos && pieceInput.photos.length > 0) {
                hasDirectPhotos = true;
                for (const url of pieceInput.photos) {
                  await tx.orderPhoto.create({
                    data: {
                      orderId: order.id,
                      orderItemId: createdItem.id,
                      physicalGarmentId: pg.id,
                      type: PhotoType.FRONT,
                      url,
                    },
                  });
                }
              }
            }
          } else {
            // Weight-based item: attach photos directly to the order item
            for (const pieceInput of inputItem.pieces) {
              if (pieceInput?.photos && pieceInput.photos.length > 0) {
                hasDirectPhotos = true;
                for (const url of pieceInput.photos) {
                  await tx.orderPhoto.create({
                    data: {
                      orderId: order.id,
                      orderItemId: createdItem.id,
                      type: PhotoType.FRONT,
                      url,
                    },
                  });
                }
              }
            }
          }
        }

        if (hasDirectPhotos) {
          const refreshedOrder = await tx.order.findUnique({
            where: { id: order.id },
            include: {
              items: {
                include: {
                  garmentCatalog: true,
                  serviceType: true,
                  photos: true,
                  physicalGarments: {
                    include: { photos: true },
                    orderBy: { unitNumber: 'asc' },
                  },
                },
              },
              customer: true,
              createdBy: true,
            },
          });
          return this.mapToDetailDto(refreshedOrder || order);
        }

        return this.mapToDetailDto(order);
      });
    } catch (err: any) {
      if (err.code === 'P2002' && dto.clientDraftId) {
        // Unique constraint failed on (store_id, client_draft_id) due to concurrent submission
        const existingOrder = await this.prisma.order.findUnique({
          where: {
            storeId_clientDraftId: {
              storeId,
              clientDraftId: dto.clientDraftId,
            },
          },
          include: {
            items: {
              include: {
                garmentCatalog: true,
                serviceType: true,
                photos: true,
                physicalGarments: {
                  include: { photos: true },
                  orderBy: { unitNumber: 'asc' },
                },
              },
            },
            customer: true,
            createdBy: true,
            deliveredBy: true,
            store: true,
            payments: {
              include: { receivedBy: true },
              orderBy: { createdAt: 'desc' },
            },
            adjustments: {
              include: { createdBy: true },
              orderBy: { createdAt: 'desc' },
            },
          },
        });

        if (existingOrder) {
          if (
            existingOrder.draftPayloadHash &&
            existingOrder.draftPayloadHash !== draftPayloadHash
          ) {
            throw new ConflictException(
              `Client draft ID "${dto.clientDraftId}" has already been used with a different order payload.`,
            );
          }
          isIdempotentReplay = true;
          result = this.mapToDetailDto(existingOrder);
        } else {
          throw err;
        }
      } else {
        throw err;
      }
    }

    // C6: Trigger ORDER_CREATED notification outside transaction (only on new orders)
    if (
      !isIdempotentReplay &&
      result &&
      result.customerPhone &&
      this.notificationService?.createNotificationEvent
    ) {
      Promise.resolve(
        this.notificationService.createNotificationEvent(
          storeId,
          NotificationEventType.ORDER_CREATED,
          NotificationChannel.WHATSAPP,
          result.customerPhone,
          result.id,
          result.customerId,
          { orderNumber: result.orderNumber, totalAmount: result.totalAmount },
        ),
      ).catch(() => {
        // Swallow any unhandled promises just in case
      });
    }

    return await this.resolveOrderPhotoUrls(result);
  }

  async findOrderByDraftId(draftId: string, storeId: string) {
    if (!draftId || !draftId.trim() || draftId === 'undefined') {
      throw new NotFoundException(`Order with draft ID "${draftId}" not found`);
    }

    const order = await this.prisma.order.findUnique({
      where: {
        storeId_clientDraftId: {
          storeId,
          clientDraftId: draftId.trim(),
        },
      },
      include: {
        items: {
          include: ORDER_ITEM_WITH_RELATIONS_INCLUDE,
        },
        customer: true,
        createdBy: true,
        deliveredBy: true,
        cancelledBy: true,
        store: true,
        payments: {
          include: { receivedBy: true },
          orderBy: { createdAt: 'desc' },
        },
        adjustments: {
          include: { createdBy: true },
          orderBy: { createdAt: 'desc' },
        },
        cancellations: {
          include: { cancelledBy: true },
          orderBy: { createdAt: 'desc' },
        },
        deliveryRecords: {
          include: { rider: true },
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!order) {
      throw new NotFoundException(`Order with draft ID "${draftId}" not found`);
    }

    const dto = this.mapToDetailDto(order);
    return await this.resolveOrderPhotoUrls(dto);
  }

  async findOrderById(id: string, storeId?: string) {
    const detailInclude = {
      items: {
        include: ORDER_ITEM_WITH_RELATIONS_INCLUDE,
      },
      customer: true,
      createdBy: true,
      deliveredBy: true,
      cancelledBy: true,
      store: true,
      payments: {
        include: { receivedBy: true },
        orderBy: { createdAt: 'desc' as const },
      },
      adjustments: {
        include: { createdBy: true },
        orderBy: { createdAt: 'desc' as const },
      },
      cancellations: {
        include: { cancelledBy: true },
        orderBy: { createdAt: 'desc' as const },
      },
      deliveryRecords: {
        include: { rider: true },
        orderBy: { createdAt: 'desc' as const },
      },
    };

    let order = await this.prisma.order.findUnique({
      where: { id },
      include: detailInclude,
    });

    if (!order && typeof this.prisma.order.findFirst === 'function') {
      order = await this.prisma.order.findFirst({
        where: { orderNumber: id },
        include: detailInclude,
      });
    }

    if (!order) {
      throw new NotFoundException(`Order with ID "${id}" not found`);
    }

    if (storeId && order.storeId !== storeId) {
      throw new NotFoundException(`Order with ID "${id}" not found`);
    }

    const dto = this.mapToDetailDto(order);
    return await this.resolveOrderPhotoUrls(dto);
  }

  async findAllOrders(query: GetOrdersQueryDto, storeId: string) {
    const {
      customerId,
      status,
      paymentStatus,
      page = 1,
      search,
      isOverdue,
      includeArchived,
    } = query;
    const effectivePageSize = query.pageSize || query.limit || 10;
    const skip = (page - 1) * effectivePageSize;

    if (!storeId || storeId === 'all') {
      throw new BadRequestException('A valid physical branch ID is required.');
    }

    const where: any = { storeId };

    // By default, exclude archived orders unless explicitly requested
    if (!includeArchived) {
      where.isArchived = false;
    }

    if (customerId) where.customerId = customerId;
    if (status) where.status = status;
    if (paymentStatus) where.paymentStatus = paymentStatus;

    if (isOverdue === true) {
      where.effectiveDueDate = { lt: new Date() };
      where.status = { notIn: [OrderStatus.DELIVERED, OrderStatus.CANCELLED] };
    } else if (isOverdue === false) {
      // Exclude overdue orders: due date in the future or not set
      where.OR = [{ effectiveDueDate: { gte: new Date() } }, { effectiveDueDate: null }];
    }

    if (search?.trim()) {
      const s = search.trim();
      const searchConditions = [
        { orderNumber: { contains: s, mode: 'insensitive' } },
        { customer: { phone: { contains: s, mode: 'insensitive' } } },
        { customer: { name: { contains: s, mode: 'insensitive' } } },
        { customer: { customerCode: { contains: s, mode: 'insensitive' } } },
        {
          items: {
            some: {
              physicalGarments: {
                some: {
                  tagId: { contains: s, mode: 'insensitive' },
                },
              },
            },
          },
        },
      ];

      if (where.OR) {
        where.AND = [{ OR: where.OR }, { OR: searchConditions }];
        delete where.OR;
      } else {
        where.OR = searchConditions;
      }
    }

    const [orders, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        include: {
          customer: true,
          items: true,
          createdBy: true,
          archivedBy: true,
          cancelledBy: true,
          adjustments: true,
          cancellations: { select: { id: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: effectivePageSize,
      }),
      this.prisma.order.count({ where }),
    ]);

    return {
      data: orders.map((o) => this.mapToSummaryDto(o)),
      total,
      page,
      pageSize: effectivePageSize,
    };
  }

  /**
   * Counter Home Page Operational Action:
   * Returns orders due today for the authenticated store, excluding DELIVERED and CANCELLED orders.
   * Supports lightweight countOnly for fast badge calculation without fetching all order rows.
   */
  async findDueTodayOrders(
    storeId: string,
    options?: { countOnly?: boolean; date?: string; timezone?: string },
  ) {
    const timeZone = options?.timezone || 'Asia/Kolkata';
    let targetDateStr = options?.date;
    if (!targetDateStr) {
      const formatter = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      });
      targetDateStr = formatter.format(new Date());
    }

    // Determine local day boundaries in Asia/Kolkata timezone (+05:30)
    const dayStart = new Date(`${targetDateStr}T00:00:00.000+05:30`);
    const dayEnd = new Date(`${targetDateStr}T23:59:59.999+05:30`);

    if (!storeId || storeId === 'all') {
      throw new BadRequestException('A valid physical branch ID is required.');
    }

    const where: any = {
      storeId,
      effectiveDueDate: {
        gte: dayStart,
        lte: dayEnd,
      },
      status: {
        notIn: [OrderStatus.DELIVERED, OrderStatus.CANCELLED],
      },
      isArchived: false,
    };

    if (options?.countOnly) {
      const count = await this.prisma.order.count({ where });
      return { count, date: targetDateStr };
    }

    const orders = await this.prisma.order.findMany({
      where,
      include: {
        customer: true,
        items: true,
        adjustments: true,
      },
      orderBy: [{ priority: 'desc' }, { effectiveDueDate: 'asc' }, { orderNumber: 'asc' }],
    });

    return {
      data: orders.map((o) => this.mapToSummaryDto(o)),
      total: orders.length,
      date: targetDateStr,
    };
  }

  /**
   * Counter Home Page Operational Action:
   * Returns unresolved overdue orders for the authenticated store (effectiveDueDate < business day start),
   * excluding DELIVERED, CANCELLED, and ARCHIVED orders.
   * Supports countOnly for badge display.
   * Sorted by priority DESC (Express first), then effectiveDueDate DESC (recent overdue first).
   */
  async findOverdueOrders(
    storeId: string,
    options?: {
      countOnly?: boolean;
      date?: string;
      timezone?: string;
      page?: number;
      limit?: number;
    },
  ) {
    const timeZone = options?.timezone || 'Asia/Kolkata';
    let targetDateStr = options?.date;
    if (!targetDateStr) {
      const formatter = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      });
      targetDateStr = formatter.format(new Date());
    }

    const dayStart = new Date(`${targetDateStr}T00:00:00.000+05:30`);

    if (!storeId || storeId === 'all') {
      throw new BadRequestException('A valid physical branch ID is required.');
    }

    const where: any = {
      storeId,
      effectiveDueDate: {
        lt: dayStart,
      },
      status: {
        notIn: [OrderStatus.DELIVERED, OrderStatus.CANCELLED],
      },
      isArchived: false,
    };

    if (options?.countOnly) {
      const count = await this.prisma.order.count({ where });
      return { count, date: targetDateStr };
    }

    const page = options?.page || 1;
    const limit = options?.limit || 20;
    const skip = (page - 1) * limit;

    const [orders, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        include: {
          customer: true,
          items: true,
          adjustments: true,
        },
        orderBy: [{ priority: 'desc' }, { effectiveDueDate: 'desc' }, { orderNumber: 'desc' }],
        skip,
        take: limit,
      }),
      this.prisma.order.count({ where }),
    ]);

    return {
      data: orders.map((o) => this.mapToSummaryDto(o)),
      total,
      page,
      limit,
      date: targetDateStr,
    };
  }

  async updateOrderItem(
    orderId: string,
    itemId: string,
    dto: UpdateOrderItemDto,
    storeId: string,
    employeeId?: string,
  ) {
    const { oldOrderStatus } = await this.prisma.$transaction(async (tx) => {
      // 1. Validate order exists and belongs to store
      const order = await tx.order.findUnique({
        where: { id: orderId },
        include: { items: true },
      });

      if (!order) {
        throw new NotFoundException(`Order with ID "${orderId}" not found`);
      }
      if (order.storeId !== storeId) {
        throw new BadRequestException(`Order does not belong to your store`);
      }
      if (order.status === OrderStatus.CANCELLED) {
        throw new BadRequestException('Cannot modify items on a cancelled order');
      }

      // 1.5 Fetch Store config
      const store = await tx.store.findUnique({ where: { id: storeId } });
      if (!store) {
        throw new NotFoundException(`Store with ID "${storeId}" not found`);
      }
      if (
        order.isExpress &&
        (order as any).expressChargeSnapshot == null &&
        (order as any).expressSurchargePercentSnapshot == null &&
        store.expressSurchargePercent == null &&
        !normalizeExpressDeliveryOption((order as any).expressDeliveryOption)
      ) {
        throw new BadRequestException(`Express service is not configured for this store`);
      }

      // 2. Validate order item belongs to order
      const orderItem = order.items.find((item) => item.id === itemId);
      if (!orderItem) {
        throw new NotFoundException(
          `OrderItem with ID "${itemId}" not found in order "${orderId}"`,
        );
      }
      if (orderItem.itemStatus === ItemStatus.CANCELLED) {
        throw new BadRequestException('Cannot modify a cancelled order item');
      }

      // 2.5 Check if item has physical garments
      const physicalGarmentCount = await tx.physicalGarment.count({
        where: { orderItemId: itemId },
      });
      const hasPhysicalGarments = physicalGarmentCount > 0;

      if (hasPhysicalGarments && dto.itemStatus !== undefined) {
        throw new BadRequestException(
          'Item status is derived from physical garments and cannot be manually set.',
        );
      }

      if (
        hasPhysicalGarments &&
        dto.quantity !== undefined &&
        dto.quantity !== orderItem.quantity
      ) {
        throw new BadRequestException(
          'Quantity cannot be modified for items with physical garments.',
        );
      }

      // 3. Validate garment / service if updated
      if (dto.garmentCatalogId) {
        const garment = await tx.garmentCatalog.findUnique({
          where: { id: dto.garmentCatalogId },
        });
        if (!garment)
          throw new NotFoundException(`Garment with ID "${dto.garmentCatalogId}" not found`);
        if (!garment.isActive)
          throw new BadRequestException(`Garment "${garment.name}" is not active`);
      }
      if (dto.serviceTypeId) {
        const service = await tx.serviceType.findUnique({ where: { id: dto.serviceTypeId } });
        if (!service)
          throw new NotFoundException(`Service type with ID "${dto.serviceTypeId}" not found`);
        if (!service.isActive)
          throw new BadRequestException(`Service type "${service.name}" is not active`);
      }

      // 4. Validate quantities and delivery invariants
      const newQuantity = dto.quantity !== undefined ? dto.quantity : orderItem.quantity;
      const newDeliveredQuantity =
        dto.deliveredQuantity !== undefined ? dto.deliveredQuantity : orderItem.deliveredQuantity;
      const activeQuantityForValidation = Math.max(
        0,
        newQuantity - ((orderItem as any).cancelledQuantity || 0),
      );

      if (newDeliveredQuantity > activeQuantityForValidation) {
        throw new BadRequestException(
          `Delivered quantity (${newDeliveredQuantity}) cannot exceed total quantity (${activeQuantityForValidation})`,
        );
      }

      if (
        dto.deliveredQuantity !== undefined &&
        dto.deliveredQuantity < orderItem.deliveredQuantity
      ) {
        throw new BadRequestException(
          `Delivered quantity (${dto.deliveredQuantity}) cannot be less than already delivered quantity (${orderItem.deliveredQuantity})`,
        );
      }

      const isAttemptingDelivery =
        (dto.deliveredQuantity !== undefined &&
          dto.deliveredQuantity > orderItem.deliveredQuantity) ||
        (dto.itemStatus === ItemStatus.DELIVERED && orderItem.itemStatus !== ItemStatus.DELIVERED);

      if (
        hasPhysicalGarments &&
        dto.deliveredQuantity !== undefined &&
        dto.deliveredQuantity > orderItem.deliveredQuantity &&
        orderItem.itemStatus !== ItemStatus.READY &&
        orderItem.itemStatus !== ItemStatus.DELIVERED
      ) {
        throw new BadRequestException('Cannot deliver garments before they are marked ready.');
      }

      if (
        hasPhysicalGarments &&
        dto.deliveredQuantity !== undefined &&
        dto.deliveredQuantity !== orderItem.deliveredQuantity
      ) {
        throw new BadRequestException(
          'Delivered quantity for items with physical garments must be recorded through counter pickup or delivery handover.',
        );
      }

      if (!hasPhysicalGarments && isAttemptingDelivery) {
        if (
          orderItem.itemStatus !== ItemStatus.READY &&
          orderItem.itemStatus !== ItemStatus.DELIVERED
        ) {
          throw new BadRequestException('Cannot deliver garments before they are marked ready.');
        }
        if (
          dto.itemStatus === ItemStatus.DELIVERED &&
          newDeliveredQuantity < activeQuantityForValidation
        ) {
          throw new BadRequestException(
            `Delivered quantity (${newDeliveredQuantity}) must equal active quantity (${activeQuantityForValidation}) to mark item as delivered.`,
          );
        }
      }

      // 5. Calculate new line total
      const garmentCatalogId = dto.garmentCatalogId || orderItem.garmentCatalogId;
      const serviceTypeId = dto.serviceTypeId || orderItem.serviceTypeId;

      const priceRecords = await tx.serviceGarmentPrice.findMany({
        where: {
          garmentCatalogId,
          serviceTypeId,
          OR: [{ storeId: null }, { storeId }],
        },
      });
      const branchPriceRecord = priceRecords.find((p) => p.storeId === storeId);
      const globalPriceRecord = priceRecords.find((p) => p.storeId === null);
      const priceRecord = branchPriceRecord ?? globalPriceRecord ?? null;
      const unitPrice = priceRecord?.price ?? orderItem.unitPrice;

      // Dry Cleaning is strictly per-piece — never weight-based
      const targetService = await tx.serviceType.findUnique({ where: { id: serviceTypeId } });
      const isDryCleanTarget =
        targetService &&
        (targetService.category === ServiceCategory.DRY_CLEAN ||
          targetService.name.trim().toLowerCase() === 'dry clean');

      if (isDryCleanTarget) {
        if (
          dto.weight != null ||
          (dto.weight === undefined && orderItem.weight != null && orderItem.weight > 0)
        ) {
          throw new BadRequestException(
            'Dry Cleaning is strictly per-piece and does not support weight.',
          );
        }
        const targetGarment = await tx.garmentCatalog.findUnique({
          where: { id: garmentCatalogId },
        });
        if (targetGarment?.category === GarmentCategory.WEIGHT_BASED) {
          throw new BadRequestException(
            'Dry Cleaning is strictly per-piece and does not support weight-based processing.',
          );
        }
      }

      const newWeight = dto.weight !== undefined ? dto.weight : orderItem.weight;
      if (newWeight !== null && newWeight !== undefined) {
        if (isNaN(newWeight) || newWeight < 2.0) {
          throw new BadRequestException('Minimum permitted weight is 2.00 kg.');
        }
      }

      const lineTotal =
        newWeight != null
          ? Math.round(unitPrice * newWeight * 100) / 100
          : Math.round(unitPrice * newQuantity * 100) / 100;

      // 6. Update OrderItem
      const updatedItemStatus = hasPhysicalGarments
        ? orderItem.itemStatus
        : newDeliveredQuantity === activeQuantityForValidation &&
            activeQuantityForValidation > 0 &&
            orderItem.itemStatus === ItemStatus.READY
          ? ItemStatus.DELIVERED
          : dto.itemStatus !== undefined
            ? dto.itemStatus
            : orderItem.itemStatus;

      await tx.orderItem.update({
        where: { id: itemId },
        data: {
          garmentCatalogId: dto.garmentCatalogId,
          serviceTypeId: dto.serviceTypeId,
          quantity: dto.quantity,
          weight: newWeight,
          unitPrice,
          lineTotal,
          colorTags: dto.colorTags,
          defectNotes: dto.defectNotes,
          itemStatus: updatedItemStatus,
          deliveredQuantity: dto.deliveredQuantity,
        },
      });

      // 7. Recalculate Order Totals
      const updatedOrder = await tx.order.findUnique({
        where: { id: orderId },
        include: {
          items: {
            include: {
              garmentCatalog: true,
              serviceType: true,
            },
          },
          adjustments: true,
        },
      });

      const pricingInputs = updatedOrder!.items
        .filter((i: any) => i.itemStatus !== ItemStatus.CANCELLED)
        .map((i) => ({
          unitPrice: i.unitPrice,
          quantity: i.quantity,
          weight: i.weight,
        }));
      const totals = this.recalculateTotalsForOrder(updatedOrder!, store, pricingInputs, {
        retainExpressSnapshot: false,
      });

      // Check payment safety: do not allow silent reduction of total below amount already paid
      const effectivePaid =
        updatedOrder!.amountPaid -
        ((updatedOrder as any).adjustments || []).reduce((acc: number, adj: any) => {
          if (adj.status === 'COMPLETED') {
            return acc + (adj.amount || 0);
          }
          return acc;
        }, 0);

      if (totals.totalAmount < effectivePaid) {
        throw new BadRequestException(
          `Cannot reduce order item total below the amount already paid (₹${effectivePaid}). Please use the Financial Adjustment workflow (Refund/Store Credit) for adjustments.`,
        );
      }

      const itemsForStatus = updatedOrder!.items.map((i: any) => ({
        status: i.itemStatus as ItemStatus,
      }));
      const newOrderStatus = deriveOrderStatus({
        items: itemsForStatus,
        currentOrderStatus: updatedOrder!.status as OrderStatus,
        hasActiveTransitDelivery: false,
      });

      const financial = this.paymentService.calculateOrderFinancialState({
        totalAmount: totals.totalAmount,
        amountPaid: updatedOrder!.amountPaid,
        paymentStatus: updatedOrder!.paymentStatus as any,
        adjustments: (updatedOrder as any).adjustments,
      });

      const serviceTypeChanged =
        dto.serviceTypeId !== undefined && dto.serviceTypeId !== orderItem.serviceTypeId;
      const autoDueDateUpdate: { systemDueDate?: Date; effectiveDueDate?: Date } = {};
      if (serviceTypeChanged && (updatedOrder as any).dueDateMode !== DueDateMode.MANUAL) {
        const activeItems = updatedOrder!.items.filter(
          (i: any) => i.itemStatus !== ItemStatus.CANCELLED,
        );
        let maxEst = 0;
        for (const it of activeItems) {
          const est = (it as any).serviceType?.estimatedDays ?? 0;
          if (est > maxEst) maxEst = est;
        }
        const recalculatedDue = calculateOrderDueDate({
          orderDate: updatedOrder!.orderDate,
          maxEstimatedDays: maxEst,
          isExpress: updatedOrder!.isExpress,
          expressDeliveryOption:
            (updatedOrder as any).expressDeliveryOption || ExpressDeliveryOption.REGULAR,
          branchExtraDays: this.resolveBranchTurnaroundExtraDays(store as any),
        });
        autoDueDateUpdate.systemDueDate = recalculatedDue;
        autoDueDateUpdate.effectiveDueDate = recalculatedDue;
      }

      const isTransitioningToDelivered =
        isAttemptingDelivery &&
        newOrderStatus === OrderStatus.DELIVERED &&
        updatedOrder!.status !== OrderStatus.DELIVERED;

      if (isTransitioningToDelivered && financial.amountDue > 0) {
        throw new BadRequestException(
          `Cannot complete final handover: Order #${updatedOrder!.orderNumber} has an outstanding balance of ₹${financial.amountDue}. Full payment must be settled before final delivery.`,
        );
      }

      await tx.order.update({
        where: { id: orderId },
        data: {
          status: newOrderStatus,
          subtotal: totals.subtotal,
          discountAmount: totals.discountAmount,
          expressSurcharge: totals.expressSurcharge,
          ...(updatedOrder!.isExpress &&
          (updatedOrder as any).expressSurchargePercentSnapshot != null
            ? { expressChargeSnapshot: totals.expressSurcharge }
            : {}),
          taxAmount: totals.taxAmount,
          totalAmount: totals.totalAmount,
          amountDue: financial.amountDue,
          paymentStatus: financial.paymentStatus as any,
          ...(isTransitioningToDelivered
            ? {
                deliveredAt: updatedOrder!.deliveredAt ?? new Date(),
                ...(employeeId ? { deliveredById: employeeId } : {}),
              }
            : {}),
          ...autoDueDateUpdate,
        },
      });

      // 8. Return old order status
      return {
        oldOrderStatus: order.status,
      };
    });

    const updatedOrder = await this.findOrderById(orderId, storeId);

    // Phase 1 WhatsApp scope: emit ORDER_READY only when the entire order transitions to READY
    if (
      updatedOrder.status === OrderStatus.READY &&
      oldOrderStatus !== OrderStatus.READY &&
      updatedOrder.customerPhone
    ) {
      // Find all ready items to include in the payload
      const readyItems = updatedOrder.items.filter((i: any) => i.itemStatus === ItemStatus.READY);
      const remainingItems = updatedOrder.items.filter(
        (i: any) =>
          i.itemStatus !== ItemStatus.READY &&
          i.itemStatus !== ItemStatus.DELIVERED &&
          i.itemStatus !== ItemStatus.CANCELLED,
      );

      // We can also calculate current value of ready items
      const breakdown = calculateFulfillmentBreakdown(
        updatedOrder.totalAmount,
        updatedOrder.amountPaid,
        updatedOrder.items as any,
      );

      this.notificationService
        .createNotificationEvent(
          storeId,
          NotificationEventType.ORDER_READY,
          NotificationChannel.WHATSAPP,
          updatedOrder.customerPhone,
          updatedOrder.id,
          updatedOrder.customerId,
          {
            orderNumber: updatedOrder.orderNumber,
            customerName: updatedOrder.customerName,
            totalAmount: updatedOrder.totalAmount,
            amountPaid: updatedOrder.amountPaid,
            amountDue: updatedOrder.amountDue,
            readyAmount: breakdown.readyAmount,
            remainingAmount: breakdown.remainingAmount,
            readyItems: readyItems.map((i: any) => ({
              id: i.id,
              garmentName: i.garmentName,
              serviceType: i.serviceType,
              quantity: i.quantity,
            })),
            remainingItems: remainingItems.map((i: any) => ({
              id: i.id,
              garmentName: i.garmentName,
              quantity: i.quantity,
            })),
          },
        )
        .catch(() => {
          // Swallow any unhandled promises just in case
        });
    }

    // Trigger ORDER_DELIVERED when the whole order transitions to DELIVERED
    if (
      updatedOrder.status === OrderStatus.DELIVERED &&
      oldOrderStatus !== OrderStatus.DELIVERED &&
      updatedOrder.customerPhone
    ) {
      this.notificationService
        .createNotificationEvent(
          storeId,
          NotificationEventType.ORDER_DELIVERED,
          NotificationChannel.WHATSAPP,
          updatedOrder.customerPhone,
          updatedOrder.id,
          updatedOrder.customerId,
          {
            orderNumber: updatedOrder.orderNumber,
            totalAmount: updatedOrder.totalAmount,
          },
        )
        .catch(() => {
          // Swallow any unhandled promises just in case
        });
    }

    return updatedOrder;
  }

  private resolveBranchTurnaroundExtraDays(
    store?: { turnaroundExtraDays?: number | null; code?: string | null } | null,
  ): number {
    if (
      typeof store?.turnaroundExtraDays === 'number' &&
      Number.isFinite(store.turnaroundExtraDays) &&
      store.turnaroundExtraDays >= 0
    ) {
      return Math.round(store.turnaroundExtraDays);
    }
    return String(store?.code || '').toUpperCase() === 'CHARHOLI' ? 1 : 0;
  }

  // --- B6 Due Date Override & AUTO/MANUAL Mode ---
  async updateDueDate(
    orderId: string,
    effectiveDueDate: string | undefined,
    reason: string | undefined,
    employeeId: string,
    storeId: string,
    dueDateMode?: DueDateMode,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({
        where: { id: orderId },
        include: {
          items: { include: { serviceType: true } },
          store: true,
        },
      });
      if (!order) {
        throw new NotFoundException(`Order with ID "${orderId}" not found`);
      }
      if (order.storeId !== storeId) {
        throw new BadRequestException(`Order does not belong to your store`);
      }
      if (order.status === OrderStatus.CANCELLED) {
        throw new BadRequestException('Cannot update due date on a cancelled order');
      }

      if (dueDateMode === DueDateMode.AUTO) {
        const activeItems = (order.items || []).filter(
          (i: any) => i.itemStatus !== ItemStatus.CANCELLED,
        );
        let maxEst = 0;
        for (const it of activeItems) {
          const est = it.serviceType?.estimatedDays ?? 0;
          if (est > maxEst) maxEst = est;
        }
        const recalculatedDue = calculateOrderDueDate({
          orderDate: order.orderDate,
          maxEstimatedDays: maxEst,
          isExpress: order.isExpress,
          expressDeliveryOption:
            (order as any).expressDeliveryOption || ExpressDeliveryOption.REGULAR,
          branchExtraDays: this.resolveBranchTurnaroundExtraDays(order.store as any),
        });

        await tx.order.update({
          where: { id: orderId },
          data: {
            dueDateMode: DueDateMode.AUTO,
            systemDueDate: recalculatedDue,
            effectiveDueDate: recalculatedDue,
            dueDateOverrideReason: reason?.trim() || null,
            dueDateOverriddenBy: employeeId,
          },
        });
      } else {
        if (!effectiveDueDate || !effectiveDueDate.trim()) {
          throw new BadRequestException(
            'A delivery date is required when setting a manual due date.',
          );
        }
        const parsedManualDate = parseManualDueDateInput(effectiveDueDate);
        if (isNaN(parsedManualDate.getTime())) {
          throw new BadRequestException('Invalid manual delivery date provided.');
        }
        // Preserve exact operator-selected date (do NOT auto-shift Thursday -> Friday).
        await tx.order.update({
          where: { id: orderId },
          data: {
            dueDateMode: DueDateMode.MANUAL,
            effectiveDueDate: parsedManualDate,
            dueDateOverrideReason: reason?.trim() || 'Manual delivery date override',
            dueDateOverriddenBy: employeeId,
          },
        });
      }

      return await this.findOrderById(orderId);
    });
  }

  async markPhysicalGarmentReady(
    orderId: string,
    itemId: string,
    garmentId: string,
    isReady: boolean,
    storeId: string,
  ) {
    const { oldOrderStatus } = await this.prisma.$transaction(async (tx) => {
      // 1. Verify access
      const order = await tx.order.findUnique({
        where: { id: orderId },
        include: { items: true },
      });
      if (!order) throw new NotFoundException(`Order not found`);
      if (order.storeId !== storeId)
        throw new BadRequestException(`Order does not belong to your store`);
      if (order.status === OrderStatus.CANCELLED) {
        throw new BadRequestException('Cannot mark garments ready on a cancelled order.');
      }

      const orderItem = order.items.find((i) => i.id === itemId);
      if (!orderItem) throw new NotFoundException(`Item not found`);
      if (orderItem.itemStatus === ItemStatus.CANCELLED) {
        throw new BadRequestException('Cannot mark a cancelled order item as ready.');
      }
      if (orderItem.itemStatus === ItemStatus.DELIVERED) {
        throw new BadRequestException('Cannot modify readiness of a delivered order item.');
      }

      // 2. Update physical garment
      const pg = await tx.physicalGarment.findUnique({ where: { id: garmentId } });
      if (!pg || pg.orderItemId !== itemId) {
        throw new NotFoundException(`Physical garment not found`);
      }
      if (pg.isCancelled) {
        throw new BadRequestException('Cannot mark a cancelled garment as ready.');
      }
      if ((pg as any).isDelivered) {
        throw new BadRequestException('Cannot modify readiness of an already delivered garment.');
      }

      if (isReady) {
        // Enforce photo requirement before advancing garment to ready
        const allOrderGarments = await tx.physicalGarment.findMany({
          where: { orderItem: { orderId } },
        });
        const activeGarmentCount = allOrderGarments.filter((g) => !g.isCancelled).length;
        const isWalkIn = order.pickupType === PickupType.STORE_PICKUP;
        if (isWalkIn && activeGarmentCount <= 50) {
          const photoCount = await tx.orderPhoto.count({
            where: {
              orderId,
              physicalGarmentId: garmentId,
            },
          });
          if (photoCount < 1) {
            throw new BadRequestException(
              'A photo is required for this garment before it can be marked ready.',
            );
          }
        }
      }

      await tx.physicalGarment.update({
        where: { id: garmentId },
        data: { isReady },
      });

      // 3. Rollup status
      const allGarments = await tx.physicalGarment.findMany({
        where: { orderItemId: itemId },
      });
      const activeGarments = allGarments.filter((g) => !g.isCancelled);
      const allReady = activeGarments.length > 0 && activeGarments.every((g) => g.isReady);
      const anyReady = activeGarments.some((g) => g.isReady);

      let newItemStatus: ItemStatus = orderItem.itemStatus as ItemStatus;
      if (allReady) {
        newItemStatus = ItemStatus.READY;
      } else if (anyReady) {
        newItemStatus = ItemStatus.PROCESSING;
      } else {
        newItemStatus = ItemStatus.RECEIVED;
      }

      if (newItemStatus !== orderItem.itemStatus) {
        await tx.orderItem.update({
          where: { id: itemId },
          data: { itemStatus: newItemStatus },
        });

        // 4. Rollup Order Status
        const updatedItems = await tx.orderItem.findMany({ where: { orderId } });
        const itemsForStatus = updatedItems.map((i: any) => ({
          status: i.itemStatus as ItemStatus,
        }));

        const newOrderStatus = deriveOrderStatus({
          items: itemsForStatus,
          currentOrderStatus: order.status as OrderStatus,
          hasActiveTransitDelivery: false,
        });

        if (newOrderStatus !== order.status) {
          await tx.order.update({
            where: { id: orderId },
            data: { status: newOrderStatus },
          });
        }
      }

      return { oldOrderStatus: order.status };
    });

    const updatedOrder = await this.findOrderById(orderId);

    // Phase 1 WhatsApp scope: emit ORDER_READY only when the entire order transitions to READY
    if (
      updatedOrder.status === OrderStatus.READY &&
      oldOrderStatus !== OrderStatus.READY &&
      updatedOrder.customerPhone
    ) {
      const readyItems = updatedOrder.items.filter((i: any) => i.itemStatus === ItemStatus.READY);
      const remainingItems = updatedOrder.items.filter(
        (i: any) =>
          i.itemStatus !== ItemStatus.READY &&
          i.itemStatus !== ItemStatus.DELIVERED &&
          i.itemStatus !== ItemStatus.CANCELLED,
      );

      const breakdown = calculateFulfillmentBreakdown(
        updatedOrder.totalAmount,
        updatedOrder.amountPaid,
        updatedOrder.items as any,
      );

      this.notificationService
        ?.createNotificationEvent(
          storeId,
          NotificationEventType.ORDER_READY,
          NotificationChannel.WHATSAPP,
          updatedOrder.customerPhone,
          updatedOrder.id,
          updatedOrder.customerId,
          {
            orderNumber: updatedOrder.orderNumber,
            customerName: updatedOrder.customerName,
            totalAmount: updatedOrder.totalAmount,
            amountPaid: updatedOrder.amountPaid,
            amountDue: updatedOrder.amountDue,
            readyAmount: breakdown.readyAmount,
            remainingAmount: breakdown.remainingAmount,
            readyItems: readyItems.map((i: any) => ({
              id: i.id,
              garmentName: i.garmentName,
              serviceType: i.serviceType,
              quantity: i.quantity,
            })),
            remainingItems: remainingItems.map((i: any) => ({
              id: i.id,
              garmentName: i.garmentName,
              quantity: i.quantity,
            })),
          },
        )
        ?.catch?.(() => {});
    }

    return updatedOrder;
  }

  async addPhysicalGarment(orderId: string, itemId: string, storeId: string) {
    await this.prisma.$transaction(async (tx) => {
      // 1. Fetch order with store isolation and items with garments
      const order = await tx.order.findUnique({
        where: { id: orderId },
        include: {
          items: {
            include: {
              physicalGarments: true,
            },
          },
          adjustments: true,
        },
      });

      if (!order) {
        throw new NotFoundException(`Order with ID "${orderId}" not found`);
      }
      if (order.storeId !== storeId) {
        throw new NotFoundException(`Order with ID "${orderId}" not found`);
      }
      if (order.status === OrderStatus.CANCELLED) {
        throw new BadRequestException('Cannot add garment to a cancelled order');
      }
      if (order.status === OrderStatus.DELIVERED) {
        throw new BadRequestException('Cannot add garment to a delivered order');
      }

      // 2. Fetch order item
      const orderItem = order.items.find((i) => i.id === itemId);
      if (!orderItem) {
        throw new NotFoundException(
          `OrderItem with ID "${itemId}" not found in order "${orderId}"`,
        );
      }

      // 3. Confirm it is backed by physical garments
      const existingGarments = orderItem.physicalGarments || [];
      if (existingGarments.length === 0) {
        throw new BadRequestException(
          'Cannot add physical garments to a legacy item without physical garments.',
        );
      }

      if (orderItem.itemStatus === ItemStatus.DELIVERED) {
        throw new BadRequestException('Cannot add garment to an item that is already delivered.');
      }
      if (orderItem.itemStatus === ItemStatus.CANCELLED) {
        throw new BadRequestException('Cannot add garment to a cancelled item.');
      }

      // 4. Determine next unit number (max + 1, never reuse cancelled numbers)
      const maxUnitNumber = existingGarments.reduce((max, g) => Math.max(max, g.unitNumber), 0);
      const nextUnitNumber = maxUnitNumber + 1;

      // 5. Create new PhysicalGarment with a new unique tag identity
      await tx.physicalGarment.create({
        data: {
          orderItemId: itemId,
          unitNumber: nextUnitNumber,
          tagId: this.generateTagId(),
          isReady: false,
          isCancelled: false,
        },
      });

      // 6. Increment quantity and lineTotal
      const newQuantity = orderItem.quantity + 1;
      const isWeightBased = orderItem.weight != null && orderItem.weight > 0;
      const newLineTotal = isWeightBased
        ? orderItem.lineTotal
        : Number((orderItem.unitPrice * newQuantity).toFixed(2));

      // 7. Derive new itemStatus (new garment is not ready, so all active garments cannot be all ready)
      const activeGarments = existingGarments.filter((g) => !g.isCancelled);
      const anyReady = activeGarments.some((g) => g.isReady);
      const newItemStatus = anyReady ? ItemStatus.PROCESSING : ItemStatus.RECEIVED;

      await tx.orderItem.update({
        where: { id: itemId },
        data: {
          quantity: newQuantity,
          lineTotal: newLineTotal,
          itemStatus: newItemStatus,
        },
      });

      // 8. Recalculate order totals
      const store = await tx.store.findUnique({ where: { id: storeId } });
      const pricingInputs = order.items
        .filter((i: any) => i.itemStatus !== ItemStatus.CANCELLED)
        .map((i) => ({
          unitPrice: i.unitPrice,
          quantity: i.id === itemId ? newQuantity : i.quantity,
          weight: i.weight,
        }));
      const totals = this.recalculateTotalsForOrder(order, store, pricingInputs);

      const financialState = this.paymentService.calculateOrderFinancialState({
        totalAmount: totals.totalAmount,
        amountPaid: order.amountPaid,
        paymentStatus: order.paymentStatus,
        adjustments: (order as any).adjustments,
      });

      // 9. Derive canonical order status
      const itemsForStatus = order.items.map((i: any) => ({
        status: (i.id === itemId ? newItemStatus : i.itemStatus) as ItemStatus,
      }));
      const newOrderStatus = deriveOrderStatus({
        items: itemsForStatus,
        currentOrderStatus: order.status as OrderStatus,
        hasActiveTransitDelivery: false,
      });

      await tx.order.update({
        where: { id: orderId },
        data: {
          status: newOrderStatus,
          subtotal: totals.subtotal,
          discountAmount: totals.discountAmount,
          expressSurcharge: totals.expressSurcharge,
          taxAmount: totals.taxAmount,
          totalAmount: totals.totalAmount,
          amountDue: financialState.amountDue,
          paymentStatus: financialState.paymentStatus,
        },
      });
    });

    return await this.findOrderById(orderId, storeId);
  }

  async cancelPhysicalGarment(
    orderId: string,
    itemId: string,
    garmentId: string,
    storeId: string,
    employeeId?: string,
    employeeRole?: string,
    adjustmentDto?: CancelGarmentRequest['adjustment'],
  ) {
    let triggeredReady = false;
    let oldOrderStatus: OrderStatus | undefined;
    await this.prisma.$transaction(async (tx) => {
      // 1. Fetch order with store isolation and items with garments
      const order = await tx.order.findUnique({
        where: { id: orderId },
        include: {
          items: {
            include: {
              physicalGarments: true,
            },
          },
          adjustments: true,
        },
      });

      if (!order) {
        throw new NotFoundException(`Order with ID "${orderId}" not found`);
      }
      if (order.storeId !== storeId) {
        throw new NotFoundException(`Order with ID "${orderId}" not found`);
      }
      oldOrderStatus = order.status as OrderStatus;
      if (order.status === OrderStatus.CANCELLED) {
        throw new BadRequestException('Cannot cancel garment on a cancelled order');
      }
      if (order.status === OrderStatus.DELIVERED) {
        throw new BadRequestException('Cannot cancel garment on a delivered order');
      }

      // 2. Fetch order item
      const orderItem = order.items.find((i) => i.id === itemId);
      if (!orderItem) {
        throw new NotFoundException(
          `OrderItem with ID "${itemId}" not found in order "${orderId}"`,
        );
      }

      // 3. Delivered quantity check (Decision D)
      if (orderItem.deliveredQuantity > 0) {
        throw new BadRequestException(
          'Cannot cancel garment when delivered quantity is greater than 0.',
        );
      }

      // 4. Fetch garment
      const garment = orderItem.physicalGarments.find((g) => g.id === garmentId);
      if (!garment) {
        throw new NotFoundException(
          `Physical garment with ID "${garmentId}" not found in item "${itemId}"`,
        );
      }

      // 5. Already cancelled check (Decision B)
      if (garment.isCancelled) {
        throw new BadRequestException('Garment is already cancelled.');
      }

      // 6. READY garment check (Decision C)
      if (garment.isReady) {
        throw new BadRequestException('Cannot cancel a garment that is already marked ready.');
      }

      // 7. Last active garment check (Decision E)
      const activeGarments = orderItem.physicalGarments.filter((g) => !g.isCancelled);
      if (activeGarments.length <= 1) {
        throw new BadRequestException('Cannot cancel the last active garment of an item.');
      }

      // 8. Financial check (Phase 3E)
      const newQuantity = orderItem.quantity - 1;
      const isWeightBased = orderItem.weight != null && orderItem.weight > 0;
      const newLineTotal = isWeightBased
        ? orderItem.lineTotal
        : Number((orderItem.unitPrice * newQuantity).toFixed(2));

      const store = await tx.store.findUnique({ where: { id: storeId } });
      const pricingInputs = order.items
        .filter((i: any) => i.itemStatus !== ItemStatus.CANCELLED)
        .map((i) => ({
          unitPrice: i.unitPrice,
          quantity: i.id === itemId ? newQuantity : i.quantity,
          weight: i.weight,
        }));
      const totals = this.recalculateTotalsForOrder(order, store, pricingInputs);

      // Compute existing adjustments and current effective paid via authoritative PaymentService
      const currentFinancial = this.paymentService.calculateOrderFinancialState(order);
      const currentEffectivePaid = currentFinancial.effectivePaid;

      if (totals.totalAmount < currentEffectivePaid) {
        const excess = Number((currentEffectivePaid - totals.totalAmount).toFixed(2));

        if (!adjustmentDto) {
          throw new BadRequestException(
            `Cancellation requires a financial adjustment (refund or store credit) because the resulting order total (₹${totals.totalAmount}) is less than effective amount paid (₹${currentEffectivePaid}). Excess amount: ₹${excess}.`,
          );
        }

        // Only OWNER can authorize adjustments
        if (employeeRole !== Role.OWNER) {
          throw new ForbiddenException('Only store owners can authorize financial adjustments');
        }

        if (
          !adjustmentDto.amount ||
          adjustmentDto.amount <= 0 ||
          !Number.isFinite(adjustmentDto.amount)
        ) {
          throw new BadRequestException('Adjustment amount must be greater than zero');
        }

        if (Math.abs(adjustmentDto.amount - excess) > 0.01) {
          throw new BadRequestException(
            `Adjustment amount (₹${adjustmentDto.amount}) must match the required reduction amount (₹${excess})`,
          );
        }

        if (
          !adjustmentDto.reason ||
          typeof adjustmentDto.reason !== 'string' ||
          adjustmentDto.reason.trim().length === 0
        ) {
          throw new BadRequestException('Adjustment reason is required');
        }

        if (
          adjustmentDto.type !== AdjustmentType.REFUND &&
          adjustmentDto.type !== AdjustmentType.STORE_CREDIT
        ) {
          throw new BadRequestException(`Invalid adjustment type: ${adjustmentDto.type}`);
        }

        // Create adjustment atomically in same transaction
        await tx.financialAdjustment.create({
          data: {
            orderId,
            type: adjustmentDto.type,
            amount: Number(adjustmentDto.amount.toFixed(2)),
            reason: adjustmentDto.reason.trim(),
            reference: adjustmentDto.reference,
            status: AdjustmentStatus.COMPLETED,
            createdById: employeeId || order.createdById,
          },
        });
      }

      // 9. Soft-cancel the physical garment
      await tx.physicalGarment.update({
        where: { id: garmentId },
        data: { isCancelled: true },
      });

      // 10. Recompute itemStatus from remaining active garments
      const remainingActive = activeGarments.filter((g) => g.id !== garmentId);
      const allReady = remainingActive.length > 0 && remainingActive.every((g) => g.isReady);
      const anyReady = remainingActive.some((g) => g.isReady);

      let newItemStatus = orderItem.itemStatus;
      if (allReady) {
        newItemStatus = ItemStatus.READY;
      } else {
        newItemStatus = anyReady ? ItemStatus.PROCESSING : ItemStatus.RECEIVED;
      }

      if (newItemStatus === ItemStatus.READY && orderItem.itemStatus !== ItemStatus.READY) {
        triggeredReady = true;
      }

      await tx.orderItem.update({
        where: { id: itemId },
        data: {
          quantity: newQuantity,
          lineTotal: newLineTotal,
          itemStatus: newItemStatus,
        },
      });

      // 11. Recalculate order totals and derive canonical order status
      const allAdjustments = await tx.financialAdjustment.findMany({
        where: { orderId },
      });
      const updatedAdjustments =
        allAdjustments && allAdjustments.length > 0
          ? allAdjustments
          : adjustmentDto
            ? [
                ...(order.adjustments || []),
                {
                  amount: adjustmentDto.amount,
                  type: adjustmentDto.type,
                  status: AdjustmentStatus.COMPLETED,
                },
              ]
            : order.adjustments || [];

      const financialState = this.paymentService.calculateOrderFinancialState({
        totalAmount: totals.totalAmount,
        amountPaid: order.amountPaid,
        paymentStatus: order.paymentStatus,
        adjustments: updatedAdjustments,
      });

      const itemsForStatus = order.items.map((i: any) => ({
        status: (i.id === itemId ? newItemStatus : i.itemStatus) as ItemStatus,
      }));
      const newOrderStatus = deriveOrderStatus({
        items: itemsForStatus,
        currentOrderStatus: order.status as OrderStatus,
        hasActiveTransitDelivery: false,
      });

      await tx.order.update({
        where: { id: orderId },
        data: {
          status: newOrderStatus,
          subtotal: totals.subtotal,
          discountAmount: totals.discountAmount,
          expressSurcharge: totals.expressSurcharge,
          taxAmount: totals.taxAmount,
          totalAmount: totals.totalAmount,
          amountDue: financialState.amountDue,
          paymentStatus: financialState.paymentStatus,
        },
      });

      if ((tx as any).orderCancellation?.create) {
        await (tx as any).orderCancellation.create({
          data: {
            storeId: order.storeId,
            orderId: order.id,
            scope: CancellationScope.SINGLE_GARMENT,
            reason: adjustmentDto?.reason?.trim() || 'Single garment cancelled',
            cancelledById: employeeId || order.createdById,
            previousTotal: order.totalAmount,
            revisedTotal: totals.totalAmount,
            itemsSnapshot: [
              {
                orderItemId: itemId,
                quantityCancelled: 1,
                unitPrice: orderItem.unitPrice,
                amountCancelled: orderItem.unitPrice,
                garmentIds: [garmentId],
              },
            ] as any,
          },
        });
      }
    });

    const updatedOrder = await this.findOrderById(orderId, storeId);

    // If cancellation transitioned the whole order to READY, trigger canonical notification
    if (
      triggeredReady &&
      oldOrderStatus !== OrderStatus.READY &&
      updatedOrder.status === OrderStatus.READY &&
      updatedOrder.customerPhone
    ) {
      const readyItems = updatedOrder.items.filter((i: any) => i.itemStatus === ItemStatus.READY);
      const remainingItems = updatedOrder.items.filter(
        (i: any) =>
          i.itemStatus !== ItemStatus.READY &&
          i.itemStatus !== ItemStatus.DELIVERED &&
          i.itemStatus !== ItemStatus.CANCELLED,
      );

      const breakdown = calculateFulfillmentBreakdown(
        updatedOrder.totalAmount,
        updatedOrder.amountPaid,
        updatedOrder.items as any,
      );

      this.notificationService
        ?.createNotificationEvent(
          storeId,
          NotificationEventType.ORDER_READY,
          NotificationChannel.WHATSAPP,
          updatedOrder.customerPhone,
          updatedOrder.id,
          updatedOrder.customerId,
          {
            orderNumber: updatedOrder.orderNumber,
            customerName: updatedOrder.customerName,
            totalAmount: updatedOrder.totalAmount,
            amountPaid: updatedOrder.amountPaid,
            amountDue: updatedOrder.amountDue,
            readyAmount: breakdown.readyAmount,
            remainingAmount: breakdown.remainingAmount,
            readyItems: readyItems.map((i: any) => ({
              id: i.id,
              garmentName: i.garmentName,
              serviceType: i.serviceType,
              quantity: i.quantity,
            })),
            remainingItems: remainingItems.map((i: any) => ({
              id: i.id,
              garmentName: i.garmentName,
              serviceType: i.serviceType,
              quantity: i.quantity,
            })),
          },
        )
        ?.catch?.(() => {});
    }

    return updatedOrder;
  }

  async notifyPartialReady(orderId: string, storeId: string) {
    // Preserve store isolation / order existence validation, but never send partial-ready customer WhatsApp messages
    await this.findOrderById(orderId, storeId);
    throw new BadRequestException(
      'Partial-ready customer WhatsApp notifications are disabled. Customers are notified only when the entire order is ready.',
    );
  }

  /**
   * Compute a deterministic SHA-256 handover fingerprint for a committed counter pickup.
   * Uses committed orderId and sorted physical garment IDs / legacy quantity intervals
   * without timestamps or random IDs so retries match cleanly and distinct pickups differ.
   */
  private computeCounterPickupHandoverKey(
    orderId: string,
    garmentIds: string[],
    legacyIntervals: Array<{ itemId: string; from: number; to: number }>,
  ): string {
    const sortedGarments = [...garmentIds].sort();
    const sortedLegacy = [...legacyIntervals].sort((a, b) => a.itemId.localeCompare(b.itemId));

    const kind =
      sortedGarments.length > 0 && sortedLegacy.length > 0
        ? 'mixed'
        : sortedGarments.length > 0
          ? 'physical'
          : 'legacy';

    const payload =
      kind === 'physical'
        ? { kind, orderId, garmentIds: sortedGarments }
        : kind === 'legacy'
          ? { kind, orderId, legacyIntervals: sortedLegacy }
          : { kind, orderId, garmentIds: sortedGarments, legacyIntervals: sortedLegacy };

    const digest = crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
    return `pickup:${kind}:${digest}`;
  }

  /**
   * Phase 4C — Counter Pickup & Order Handover
   *
   * Atomically delivers physical garments and/or legacy items, records optional
   * payment, verifies financial settlement gates, synchronizes delivered quantities,
   * derives canonical OrderStatus, and updates delivery audit fields.
   */
  async recordPickup(orderId: string, dto: OrderPickupDto, employeeId: string, storeId: string) {
    const hasGarments = Array.isArray(dto.garmentIds) && dto.garmentIds.length > 0;
    const hasLegacy = Array.isArray(dto.legacyItems) && dto.legacyItems.length > 0;
    if (!hasGarments && !hasLegacy) {
      throw new BadRequestException(
        'At least one garment or legacy item must be selected for pickup',
      );
    }

    if (dto.payment) {
      if (dto.payment.amount <= 0 || !Number.isFinite(dto.payment.amount)) {
        throw new BadRequestException('Payment amount must be greater than zero');
      }
    }

    const {
      oldOrderStatus,
      derivedStatus,
      wasDelivered,
      customerPhone,
      customerId,
      customerName,
      orderNumber,
      totalAmount,
      handoverKey,
      handedOverItems,
      remainingItems,
      totalHandedOverCount,
      totalRemainingCount,
    } = await this.executePickupTransactionWithRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          // 1. Fetch order with items, catalog metadata, and physical garments
          const order = await tx.order.findUnique({
            where: { id: orderId },
            include: {
              items: {
                include: {
                  physicalGarments: true,
                  garmentCatalog: true,
                  serviceType: true,
                },
              },
              customer: true,
            },
          });

          if (!order) {
            throw new NotFoundException(`Order with ID "${orderId}" not found`);
          }
          if (order.storeId !== storeId) {
            throw new ForbiddenException('Cannot access orders from a different store');
          }
          if (order.status === OrderStatus.CANCELLED) {
            throw new BadRequestException('Cannot pickup items from a cancelled order');
          }

          const oldOrderStatus = order.status;
          const itemMetadataById = new Map<string, { garmentName: string; serviceType?: string }>();
          for (const item of order.items) {
            itemMetadataById.set(item.id, {
              garmentName:
                (item as any).garmentCatalog?.name?.trim() ||
                (item as any).garmentName?.trim() ||
                'Garment',
              serviceType:
                (item as any).serviceType?.name?.trim() ||
                (typeof (item as any).serviceType === 'string'
                  ? (item as any).serviceType.trim()
                  : undefined) ||
                undefined,
            });
          }

          const pickedPhysicalByItemId = new Map<string, number>();
          const deliveredGarmentIds: string[] = [];
          const pickedLegacyByItemId = new Map<string, number>();
          const legacyIntervals: Array<{ itemId: string; from: number; to: number }> = [];

          // 2. Process payment within same transaction if provided
          if (dto.payment) {
            await this.paymentService.recordPayment(
              employeeId,
              storeId,
              {
                orderId,
                amount: dto.payment.amount,
                mode: dto.payment.mode,
                reference: dto.payment.reference,
                idempotencyKey: dto.payment.idempotencyKey,
              },
              tx,
            );
          }

          // 3. Process physical garments
          if (hasGarments) {
            const requestedIds = dto.garmentIds!;
            const uniqueRequestedIds = new Set(requestedIds);
            if (requestedIds.length !== uniqueRequestedIds.size) {
              throw new BadRequestException('Duplicate garment IDs in pickup request');
            }

            // Build map of physical garments belonging to this order
            const orderGarmentMap = new Map<string, { pg: any; item: any }>();
            for (const item of order.items) {
              for (const pg of item.physicalGarments) {
                orderGarmentMap.set(pg.id, { pg, item });
              }
            }

            // Validate every garment
            for (const gid of requestedIds) {
              const entry = orderGarmentMap.get(gid);
              if (!entry) {
                throw new BadRequestException(
                  `Garment with ID "${gid}" does not belong to order "${orderId}"`,
                );
              }
              const { pg, item } = entry;
              if (item.itemStatus === ItemStatus.CANCELLED || pg.isCancelled) {
                throw new BadRequestException(`Cannot pick up cancelled garment with ID "${gid}"`);
              }
              if (!pg.isReady) {
                throw new BadRequestException(
                  `Cannot pick up garment with ID "${gid}" because it is not ready`,
                );
              }
              if (pg.isDelivered) {
                throw new BadRequestException(
                  `Garment with ID "${gid}" has already been delivered`,
                );
              }
            }

            // Concurrency-safe atomic update
            const now = new Date();
            for (const gid of requestedIds) {
              const updateResult = await tx.physicalGarment.updateMany({
                where: {
                  id: gid,
                  isDelivered: false,
                  isReady: true,
                  isCancelled: false,
                },
                data: {
                  isDelivered: true,
                  deliveredAt: now,
                },
              });

              if (updateResult.count === 0) {
                throw new BadRequestException(
                  `Garment "${gid}" was concurrently modified or already delivered`,
                );
              }

              const entry = orderGarmentMap.get(gid)!;
              pickedPhysicalByItemId.set(
                entry.item.id,
                (pickedPhysicalByItemId.get(entry.item.id) || 0) + 1,
              );
              deliveredGarmentIds.push(gid);
            }

            // Synchronize OrderItem.deliveredQuantity and itemStatus for affected items
            for (const item of order.items) {
              if (item.physicalGarments && item.physicalGarments.length > 0) {
                const updatedGarments = await tx.physicalGarment.findMany({
                  where: { orderItemId: item.id },
                });
                const activeGarments = updatedGarments.filter((g) => !g.isCancelled);
                const deliveredCount = activeGarments.filter((g) => g.isDelivered).length;

                let newItemStatus = item.itemStatus;
                if (activeGarments.length > 0 && deliveredCount === activeGarments.length) {
                  newItemStatus = ItemStatus.DELIVERED;
                }

                await tx.orderItem.update({
                  where: { id: item.id },
                  data: {
                    deliveredQuantity: deliveredCount,
                    itemStatus: newItemStatus,
                  },
                });
              }
            }
          }

          // 4. Process legacy items
          if (hasLegacy) {
            const seenLegacyItemIds = new Set<string>();
            for (const legacy of dto.legacyItems!) {
              if (seenLegacyItemIds.has(legacy.itemId)) {
                throw new BadRequestException(
                  `Duplicate legacy item ID "${legacy.itemId}" in pickup request`,
                );
              }
              seenLegacyItemIds.add(legacy.itemId);
            }

            for (const legacy of dto.legacyItems!) {
              const item = order.items.find((i) => i.id === legacy.itemId);
              if (!item) {
                throw new BadRequestException(
                  `Legacy order item "${legacy.itemId}" does not belong to order "${orderId}"`,
                );
              }
              if (item.physicalGarments && item.physicalGarments.length > 0) {
                throw new BadRequestException(
                  `Order item "${legacy.itemId}" tracks individual physical garments and cannot be picked up via legacyItems. Select specific ready garmentIds instead.`,
                );
              }
              if (item.itemStatus === ItemStatus.CANCELLED) {
                throw new BadRequestException(`Cannot pick up cancelled item "${legacy.itemId}"`);
              }
              if (item.itemStatus !== ItemStatus.READY) {
                throw new BadRequestException(
                  `Cannot pick up item "${legacy.itemId}" because it is not ready`,
                );
              }
              if (!Number.isInteger(legacy.quantity) || legacy.quantity <= 0) {
                throw new BadRequestException(
                  `Pickup quantity for item "${legacy.itemId}" must be a positive whole number`,
                );
              }
              const resolved = resolveOrderItemQuantities(item as any);
              if (resolved.isCancelled || resolved.activeQuantity <= 0) {
                throw new BadRequestException(`Cannot pick up cancelled item "${legacy.itemId}"`);
              }
              const remaining = resolved.activeQuantity - item.deliveredQuantity;
              if (legacy.quantity > remaining) {
                throw new BadRequestException(
                  `Cannot deliver ${legacy.quantity} of item "${legacy.itemId}". Only ${remaining} remaining.`,
                );
              }

              const newDelivered = item.deliveredQuantity + legacy.quantity;
              const newItemStatus =
                newDelivered === resolved.activeQuantity ? ItemStatus.DELIVERED : item.itemStatus;

              const updateRes = await tx.orderItem.updateMany({
                where: {
                  id: item.id,
                  deliveredQuantity: item.deliveredQuantity,
                },
                data: {
                  deliveredQuantity: newDelivered,
                  itemStatus: newItemStatus,
                },
              });

              if (updateRes.count === 0) {
                throw new BadRequestException(
                  `Concurrent modification detected for order item "${item.id}"`,
                );
              }

              pickedLegacyByItemId.set(
                item.id,
                (pickedLegacyByItemId.get(item.id) || 0) + legacy.quantity,
              );
              legacyIntervals.push({
                itemId: item.id,
                from: item.deliveredQuantity,
                to: newDelivered,
              });
            }
          }

          // 5. Check full order completion and financial settlement gate
          const currentOrder = await tx.order.findUnique({
            where: { id: orderId },
            include: {
              items: {
                include: {
                  physicalGarments: true,
                  garmentCatalog: true,
                  serviceType: true,
                },
              },
              adjustments: true,
            },
          });

          let allActiveItemsDelivered = true;
          const handedOverItems: Array<{
            orderItemId: string;
            garmentName: string;
            serviceType?: string;
            quantity: number;
          }> = [];
          const remainingItems: Array<{
            orderItemId: string;
            garmentName: string;
            serviceType?: string;
            quantity: number;
          }> = [];

          for (const item of currentOrder!.items) {
            if (item.itemStatus === ItemStatus.CANCELLED) {
              continue;
            }
            const meta = itemMetadataById.get(item.id);
            const garmentName =
              (item as any).garmentCatalog?.name?.trim() ||
              (item as any).garmentName?.trim() ||
              meta?.garmentName ||
              'Garment';
            const serviceType =
              (item as any).serviceType?.name?.trim() ||
              (typeof (item as any).serviceType === 'string'
                ? (item as any).serviceType.trim()
                : undefined) ||
              meta?.serviceType;

            const activeGarments = item.physicalGarments.filter((g) => !g.isCancelled);
            if (activeGarments.length > 0) {
              const allGarmentsDelivered = activeGarments.every((g) => g.isDelivered);
              if (!allGarmentsDelivered) {
                allActiveItemsDelivered = false;
              }

              const handedQty = pickedPhysicalByItemId.get(item.id) || 0;
              if (handedQty > 0) {
                handedOverItems.push({
                  orderItemId: item.id,
                  garmentName,
                  ...(serviceType ? { serviceType } : {}),
                  quantity: handedQty,
                });
              }

              const remainingQty = activeGarments.filter((g) => !g.isDelivered).length;
              if (remainingQty > 0) {
                remainingItems.push({
                  orderItemId: item.id,
                  garmentName,
                  ...(serviceType ? { serviceType } : {}),
                  quantity: remainingQty,
                });
              }
            } else {
              const resolved = resolveOrderItemQuantities(item as any);
              if (resolved.isCancelled || resolved.activeQuantity <= 0) {
                continue;
              }

              if (item.deliveredQuantity < resolved.activeQuantity) {
                allActiveItemsDelivered = false;
              }

              const handedQty = pickedLegacyByItemId.get(item.id) || 0;
              if (handedQty > 0) {
                handedOverItems.push({
                  orderItemId: item.id,
                  garmentName,
                  ...(serviceType ? { serviceType } : {}),
                  quantity: handedQty,
                });
              }

              const remainingQty = Math.max(0, resolved.activeQuantity - item.deliveredQuantity);
              if (remainingQty > 0) {
                remainingItems.push({
                  orderItemId: item.id,
                  garmentName,
                  ...(serviceType ? { serviceType } : {}),
                  quantity: remainingQty,
                });
              }
            }
          }

          const financialState = this.paymentService.calculateOrderFinancialState(currentOrder!);

          // Final settlement gate: If all active items delivered, amountDue must be 0
          if (allActiveItemsDelivered && financialState.amountDue > 0) {
            throw new BadRequestException(
              `Cannot complete final handover: Order #${currentOrder!.orderNumber} has an outstanding balance of ₹${financialState.amountDue}. Full payment must be settled before final delivery.`,
            );
          }

          // Derive canonical order status
          const itemsForStatus = currentOrder!.items.map((i) => ({
            status: i.itemStatus as ItemStatus,
          }));
          const derivedStatus = deriveOrderStatus({
            items: itemsForStatus,
            currentOrderStatus: currentOrder!.status as OrderStatus,
          });

          const orderUpdateData: any = {
            status: derivedStatus,
          };

          if (allActiveItemsDelivered && derivedStatus === OrderStatus.DELIVERED) {
            orderUpdateData.deliveredAt = new Date();
            orderUpdateData.deliveredById = employeeId;
          }

          await tx.order.update({
            where: { id: orderId },
            data: orderUpdateData,
          });

          const handoverKey =
            deliveredGarmentIds.length > 0 || legacyIntervals.length > 0
              ? this.computeCounterPickupHandoverKey(orderId, deliveredGarmentIds, legacyIntervals)
              : '';
          const totalHandedOverCount = handedOverItems.reduce(
            (sum, entry) => sum + entry.quantity,
            0,
          );
          const totalRemainingCount = remainingItems.reduce(
            (sum, entry) => sum + entry.quantity,
            0,
          );

          return {
            oldOrderStatus,
            derivedStatus,
            wasDelivered: allActiveItemsDelivered && derivedStatus === OrderStatus.DELIVERED,
            customerPhone: order.customer?.phone,
            customerId: order.customerId,
            customerName: order.customer?.name || 'Customer',
            orderNumber: currentOrder!.orderNumber,
            totalAmount: currentOrder!.totalAmount,
            handoverKey,
            handedOverItems,
            remainingItems,
            totalHandedOverCount,
            totalRemainingCount,
          };
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        },
      ),
    );

    // Outside transaction: Fetch updated order details
    const updatedOrder = await this.findOrderById(orderId, storeId);

    // Note: Post-commit notification creation is intentionally non-atomic with the pickup transaction
    // so a transient notification failure never rolls back or forces repeating a committed pickup.
    // Mutually exclusive handover events: final ORDER_DELIVERED OR partial ORDER_PARTIALLY_DELIVERED.
    if (customerPhone && this.notificationService?.createNotificationEvent) {
      if (wasDelivered && oldOrderStatus !== OrderStatus.DELIVERED) {
        try {
          await this.notificationService.createNotificationEvent(
            storeId,
            NotificationEventType.ORDER_DELIVERED,
            NotificationChannel.WHATSAPP,
            customerPhone,
            orderId,
            customerId,
            {
              orderNumber,
              totalAmount,
            },
          );
        } catch (err: any) {
          this.logger.error(
            `Post-commit ORDER_DELIVERED notification failed for orderId=${orderId}: ${err?.message || 'Unknown error'}`,
          );
        }
      } else if (
        !wasDelivered &&
        derivedStatus !== OrderStatus.DELIVERED &&
        totalHandedOverCount > 0 &&
        handoverKey
      ) {
        try {
          await this.notificationService.createNotificationEvent(
            storeId,
            NotificationEventType.ORDER_PARTIALLY_DELIVERED,
            NotificationChannel.WHATSAPP,
            customerPhone,
            orderId,
            customerId,
            {
              handoverKey,
              orderNumber,
              customerName,
              handedOverItems,
              remainingItems,
              totalHandedOverCount,
              totalRemainingCount,
            },
          );
        } catch (err: any) {
          this.logger.error(
            `Post-commit ORDER_PARTIALLY_DELIVERED notification failed for orderId=${orderId}, handoverKey=${handoverKey}: ${err?.message || 'Unknown error'}`,
          );
        }
      }
    }

    return updatedOrder;
  }

  /**
   * 90-Day Overdue Cleanup Workflow:
   * Returns orders for the authenticated store that are strictly more than 90 days overdue.
   * Excludes DELIVERED, CANCELLED, and already archived orders.
   */
  async find90DayOverdueCleanupOrders(storeId: string): Promise<OverdueCleanupSummaryResponseDTO> {
    const now = new Date();
    // Strictly more than 90 days overdue (90 * 24 hours in ms)
    const thresholdDate = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);

    if (!storeId || storeId === 'all') {
      throw new BadRequestException('A valid physical branch ID is required.');
    }

    const where: any = {
      storeId,
      effectiveDueDate: { lt: thresholdDate },
      status: { notIn: [OrderStatus.DELIVERED, OrderStatus.CANCELLED] },
      isArchived: false,
    };

    const orders = await this.prisma.order.findMany({
      where,
      include: {
        customer: true,
        items: {
          include: {
            garmentCatalog: true,
          },
        },
        payments: true,
        photos: true,
        deliveryRecords: true,
        adjustments: true,
      },
      orderBy: { effectiveDueDate: 'asc' },
    });

    const eligibleOrders: OverdueCleanupOrderDTO[] = orders
      .filter((o) => isEligibleFor90DayCleanup(o, now))
      .map((o) => {
        const financial = this.paymentService.calculateOrderFinancialState(o);
        const daysOverdue = getOverdueDays(o.effectiveDueDate, now);
        const itemCount = o.items.reduce((sum: number, it: any) => sum + (it.quantity || 0), 0);
        const itemsSummary = o.items
          .map((it: any) => `${it.garmentCatalog?.name || 'Item'} (${it.quantity})`)
          .join(', ');

        return {
          id: o.id,
          orderNumber: o.orderNumber,
          customerId: o.customerId,
          customerName: o.customer ? o.customer.name : '',
          customerPhone: o.customer ? o.customer.phone : null,
          orderDate: o.orderDate.toISOString(),
          effectiveDueDate: o.effectiveDueDate.toISOString(),
          daysOverdue,
          status: o.status as unknown as OrderStatus,
          paymentStatus: financial.paymentStatus as unknown as PaymentStatus,
          totalAmount: o.totalAmount,
          amountPaid: o.amountPaid,
          amountDue: financial.amountDue,
          itemCount,
          itemsSummary,
          hasPayments: o.payments.length > 0,
          paymentCount: o.payments.length,
          hasPhotos: o.photos.length > 0,
          photoCount: o.photos.length,
          hasDeliveryRecords: o.deliveryRecords.length > 0,
          deliveryRecordCount: o.deliveryRecords.length,
          hasAdjustments: (o.adjustments?.length || 0) > 0,
          isArchived: o.isArchived,
        };
      });

    return {
      eligibleOrders,
      totalEligibleCount: eligibleOrders.length,
      thresholdDays: 90,
      referenceDate: now.toISOString(),
    };
  }

  /**
   * 90-Day Overdue Cleanup Workflow - Archival Action:
   * Revalidates eligibility for each selected order and archives them inside a database transaction.
   * Preserves all financial, payment, photo, delivery, and audit records.
   */
  async archiveOverdueOrders(
    dto: ArchiveOrdersDto,
    storeId: string,
    employeeId: string,
    employeeRole: string,
  ): Promise<ArchiveOrdersResponseDTO> {
    if (employeeRole !== 'OWNER') {
      throw new ForbiddenException(
        'Only authorized store owners can execute overdue order cleanups.',
      );
    }

    if (!dto.orderIds || dto.orderIds.length === 0) {
      throw new BadRequestException('At least one order ID must be selected for archival.');
    }

    const uniqueOrderIds = Array.from(new Set(dto.orderIds));
    const now = new Date();

    return await this.prisma.$transaction(async (tx) => {
      // 1. Fetch orders locking them logically
      const orders = await tx.order.findMany({
        where: {
          id: { in: uniqueOrderIds },
          storeId,
        },
        include: {
          customer: true,
        },
      });

      if (orders.length !== uniqueOrderIds.length) {
        const foundIds = new Set(orders.map((o) => o.id));
        const missingIds = uniqueOrderIds.filter((id) => !foundIds.has(id));
        throw new NotFoundException(
          `One or more orders could not be found or do not belong to your store: ${missingIds.join(', ')}`,
        );
      }

      // 2. Re-validate eligibility at execution time
      for (const order of orders) {
        if (order.isArchived) {
          throw new BadRequestException(
            `Order ${order.orderNumber} is already archived. Duplicate cleanup rejected.`,
          );
        }
        if (order.status === OrderStatus.DELIVERED) {
          throw new BadRequestException(
            `Order ${order.orderNumber} is delivered and cannot be archived via overdue cleanup.`,
          );
        }
        if (order.status === OrderStatus.CANCELLED) {
          throw new BadRequestException(
            `Order ${order.orderNumber} is cancelled and cannot be archived via overdue cleanup.`,
          );
        }
        if (!isEligibleFor90DayCleanup(order, now)) {
          const days = getOverdueDays(order.effectiveDueDate, now);
          throw new BadRequestException(
            `Order ${order.orderNumber} is overdue by ${days} days, which does not meet the > 90 days overdue requirement.`,
          );
        }
      }

      // 3. Perform archival update preserving all history
      await tx.order.updateMany({
        where: {
          id: { in: uniqueOrderIds },
          storeId,
          isArchived: false,
        },
        data: {
          isArchived: true,
          archivedAt: now,
          archivedById: employeeId,
          archivedReason: dto.reason?.trim() || '90-day uncollected order cleanup',
        },
      });

      return {
        success: true,
        archivedCount: uniqueOrderIds.length,
        orderIds: uniqueOrderIds,
        message: `Successfully archived ${uniqueOrderIds.length} long-overdue order(s).`,
      };
    });
  }

  /**
   * Retrieves archived orders for authorized owner/manager historical review.
   */
  async findArchivedOrders(storeId: string, query: GetOrdersQueryDto) {
    return this.findAllOrders({ ...query, includeArchived: true }, storeId);
  }

  // --- Phase 3: Complete & Partial Order Cancellation ---

  private async executeWithRetry<T>(operation: () => Promise<T>, maxRetries = 3): Promise<T> {
    let attempts = 0;
    while (attempts < maxRetries) {
      try {
        return await operation();
      } catch (error: any) {
        attempts++;
        if (error?.code === 'P2034' && attempts < maxRetries) {
          await new Promise((resolve) => setTimeout(resolve, Math.random() * 50 * attempts));
          continue;
        }
        throw error;
      }
    }
    throw new Error('Transaction failed after maximum retries');
  }

  /**
   * Full-order cancellation:
   * Atomically cancels all active items/garments, closes eligible SCHEDULED and ASSIGNED deliveries,
   * waives Express/tax/discount via canonical pricing engine, records append-only audit history,
   * and preserves historical payment/photo records while calculating any pending refund due.
   */
  async cancelOrder(
    orderId: string,
    reason: string,
    storeId: string,
    employeeId: string,
  ): Promise<CancelOrderResultDTO> {
    const cleanReason = typeof reason === 'string' ? reason.trim() : '';
    if (!cleanReason) {
      throw new BadRequestException('Cancellation reason is required');
    }

    return this.executeCancellation({
      orderId,
      storeId,
      employeeId,
      reason: cleanReason,
      requestedScope: CancellationScope.FULL_ORDER,
    });
  }

  /**
   * Selected-item & partial-quantity cancellation:
   * Supports whole-line weight cancellation, specific piece counts, or tagged PhysicalGarment IDs.
   * Escalates to FULL_ORDER cancellation automatically when zero active items remain.
   */
  async cancelOrderItems(
    orderId: string,
    dto: Pick<CancelOrderItemsDto, 'items' | 'reason'>,
    storeId: string,
    employeeId: string,
  ): Promise<CancelOrderResultDTO> {
    const cleanReason = typeof dto?.reason === 'string' ? dto.reason.trim() : '';
    if (!cleanReason) {
      throw new BadRequestException('Cancellation reason is required');
    }

    if (!Array.isArray(dto?.items) || dto.items.length === 0) {
      throw new BadRequestException('At least one order item selection is required');
    }

    const seenItemIds = new Set<string>();
    for (const sel of dto.items) {
      if (!sel.orderItemId || typeof sel.orderItemId !== 'string') {
        throw new BadRequestException('Each cancellation selection must include orderItemId');
      }
      if (seenItemIds.has(sel.orderItemId)) {
        throw new BadRequestException(`Duplicate order item "${sel.orderItemId}" in request`);
      }
      seenItemIds.add(sel.orderItemId);

      const hasGarments = Array.isArray(sel.garmentIds) && sel.garmentIds.length > 0;
      const hasQty = sel.quantity !== undefined && sel.quantity !== null;
      const hasEntire = sel.cancelEntireItem === true;

      if (!hasGarments && !hasQty && !hasEntire) {
        throw new BadRequestException(
          `Selection for item "${sel.orderItemId}" must specify cancelEntireItem, quantity, or garmentIds`,
        );
      }

      if (hasQty) {
        if (!Number.isInteger(sel.quantity) || sel.quantity! <= 0) {
          throw new BadRequestException(
            `Cancellation quantity for item "${sel.orderItemId}" must be a positive whole integer`,
          );
        }
      }

      if (hasGarments) {
        const uniqueGarments = new Set(sel.garmentIds);
        if (uniqueGarments.size !== sel.garmentIds!.length) {
          throw new BadRequestException(
            `Duplicate garment IDs supplied for item "${sel.orderItemId}"`,
          );
        }
        if (hasQty && sel.quantity !== sel.garmentIds!.length) {
          throw new BadRequestException(
            `Quantity (${sel.quantity}) must match garmentIds count (${sel.garmentIds!.length}) for item "${sel.orderItemId}"`,
          );
        }
      }
    }

    return this.executeCancellation({
      orderId,
      storeId,
      employeeId,
      reason: cleanReason,
      requestedScope: CancellationScope.PARTIAL_ITEMS,
      selections: dto.items,
    });
  }

  /**
   * Single-item partial or whole-line cancellation convenience endpoint delegating to canonical cancelOrderItems().
   */
  async cancelOrderItemQuantity(
    orderId: string,
    itemId: string,
    dto: Pick<
      CancelOrderItemQuantityDto,
      'quantity' | 'cancelEntireItem' | 'garmentIds' | 'reason'
    >,
    storeId: string,
    employeeId: string,
  ): Promise<CancelOrderResultDTO> {
    return this.cancelOrderItems(
      orderId,
      {
        reason: dto.reason,
        items: [
          {
            orderItemId: itemId,
            cancelEntireItem: dto.cancelEntireItem,
            quantity: dto.quantity,
            garmentIds: dto.garmentIds,
          },
        ],
      },
      storeId,
      employeeId,
    );
  }

  /**
   * Retrieves append-only cancellation audit history for a specific order within the authenticated store.
   */
  async getOrderCancellations(orderId: string, storeId: string): Promise<OrderCancellationDTO[]> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { id: true, storeId: true },
    });

    if (!order || order.storeId !== storeId) {
      throw new NotFoundException(`Order with ID "${orderId}" not found`);
    }

    const records = await (this.prisma as any).orderCancellation.findMany({
      where: { orderId, storeId },
      include: { cancelledBy: true },
      orderBy: { createdAt: 'desc' },
    });

    return records.map((c: any) => this.mapCancellationToDto(c));
  }

  private async executeCancellation(params: {
    orderId: string;
    storeId: string;
    employeeId: string;
    reason: string;
    requestedScope: CancellationScope;
    selections?: CancelOrderItemSelection[];
  }): Promise<CancelOrderResultDTO> {
    const { orderId, storeId, employeeId, reason, requestedScope, selections } = params;
    const now = new Date();

    const txOutcome = await this.executeWithRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          const order = await tx.order.findUnique({
            where: { id: orderId },
            include: {
              items: {
                include: {
                  garmentCatalog: true,
                  serviceType: true,
                  physicalGarments: { orderBy: { unitNumber: 'asc' } },
                },
              },
              adjustments: true,
              deliveryRecords: true,
              customer: true,
              store: true,
            },
          });

          if (!order) {
            throw new NotFoundException(`Order with ID "${orderId}" not found`);
          }
          this.validateOrderAndDeliveryForCancellation(order, orderId, storeId);

          const plan = this.buildCancellationPlan(order, requestedScope, selections);

          const activeItemsAfter = plan.postCancelItems.filter((item) => {
            const r = resolveOrderItemQuantities(item as any);
            return !r.isCancelled && r.activeQuantity > 0;
          });
          const isFullCancellation = activeItemsAfter.length === 0;
          const effectiveScope = isFullCancellation
            ? CancellationScope.FULL_ORDER
            : CancellationScope.PARTIAL_ITEMS;

          await this.handleDeliveryStateForCancellation(
            tx,
            order.deliveryRecords || [],
            isFullCancellation,
            reason,
          );

          await this.applyItemAndGarmentCancellationUpdates(
            tx,
            plan.itemActions,
            employeeId,
            reason,
            now,
          );

          const store = order.store || (await tx.store.findUnique({ where: { id: storeId } }));

          const pricingInputs = buildActivePricingInputs(plan.postCancelItems as any);
          const totals = this.recalculateTotalsForOrder(order, store, pricingInputs);

          const newOrderStatus = deriveOrderStatus({
            items: plan.postCancelItems.map((i) => ({ status: i.itemStatus as ItemStatus })),
            currentOrderStatus: order.status as OrderStatus,
            hasActiveTransitDelivery: false,
          });

          const financialState = this.paymentService.calculateOrderFinancialState({
            totalAmount: totals.totalAmount,
            amountPaid: order.amountPaid,
            paymentStatus: order.paymentStatus,
            status: newOrderStatus,
            cancelledAt: isFullCancellation ? now : order.cancelledAt,
            cancellations: [{ id: 'pending' }],
            items: plan.postCancelItems,
            allowExcessPaid: true,
            adjustments: order.adjustments,
          });

          const pendingRefundAmount = calculatePendingRefundAmount(
            totals.totalAmount,
            financialState.effectivePaid,
          );

          const orderUpdateWhere: any = {
            id: order.id,
            storeId,
            status: order.status,
            totalAmount: order.totalAmount,
          };
          if (order.updatedAt) {
            orderUpdateWhere.updatedAt = order.updatedAt;
          }

          const orderUpdateRes = await tx.order.updateMany({
            where: orderUpdateWhere,
            data: {
              status: newOrderStatus,
              subtotal: totals.subtotal,
              discountAmount: totals.discountAmount,
              expressSurcharge: totals.expressSurcharge,
              taxAmount: totals.taxAmount,
              totalAmount: totals.totalAmount,
              amountDue: financialState.amountDue,
              paymentStatus: financialState.paymentStatus as any,
              ...(isFullCancellation
                ? {
                    cancelledAt: now,
                    cancelledById: employeeId,
                    cancellationReason: reason,
                  }
                : {}),
              ...(newOrderStatus === OrderStatus.DELIVERED && !order.deliveredAt
                ? {
                    deliveredAt: now,
                    deliveredById: employeeId,
                  }
                : {}),
            },
          });

          if (orderUpdateRes.count === 0) {
            throw new ConflictException(
              `Order "${order.orderNumber}" was modified concurrently. Please retry cancellation.`,
            );
          }

          const cancellationRecord = await (tx as any).orderCancellation.create({
            data: {
              storeId,
              orderId: order.id,
              scope: effectiveScope,
              reason,
              cancelledById: employeeId,
              previousTotal: order.totalAmount,
              revisedTotal: totals.totalAmount,
              itemsSnapshot: plan.snapshots as any,
            },
            include: { cancelledBy: true },
          });

          return {
            cancellationDto: this.mapCancellationToDto(cancellationRecord),
            previousTotal: order.totalAmount,
            revisedTotal: totals.totalAmount,
            pendingRefundAmount,
            orderNumber: order.orderNumber,
            customerId: order.customerId,
            customerPhone: order.customer?.phone || null,
            customerName: order.customer?.name || null,
            snapshots: plan.snapshots,
          };
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        },
      ),
    );

    const updatedOrder = await this.findOrderById(orderId, storeId);

    this.emitOrderCancelledNotification(storeId, txOutcome);

    return {
      order: updatedOrder as any,
      cancellation: txOutcome.cancellationDto,
      previousTotal: txOutcome.previousTotal,
      revisedTotal: txOutcome.revisedTotal,
      pendingRefundAmount: txOutcome.pendingRefundAmount,
    };
  }

  private validateOrderAndDeliveryForCancellation(order: any, orderId: string, storeId: string) {
    if (!order || order.storeId !== storeId) {
      throw new NotFoundException(`Order with ID "${orderId}" not found`);
    }
    if (order.status === OrderStatus.CANCELLED) {
      throw new BadRequestException('Order is already cancelled.');
    }
    if (order.status === OrderStatus.DELIVERED) {
      throw new BadRequestException('Cannot cancel a delivered order.');
    }

    const hasInTransitDelivery =
      order.status === OrderStatus.OUT_FOR_DELIVERY ||
      (order.deliveryRecords || []).some((d: any) => d.status === DeliveryStatus.IN_TRANSIT);
    if (hasInTransitDelivery) {
      throw new BadRequestException(
        'Cannot cancel while an active delivery is IN_TRANSIT. Resolve the delivery first.',
      );
    }
  }

  private buildCancellationPlan(
    order: any,
    requestedScope: CancellationScope,
    selections?: CancelOrderItemSelection[],
  ) {
    const items: any[] = order.items || [];

    let effectiveSelections: CancelOrderItemSelection[];
    if (requestedScope === CancellationScope.FULL_ORDER) {
      const hasDeliveredQuantities = items.some((item) => {
        const resolved = resolveOrderItemQuantities(item);
        return resolved.deliveredQuantity > 0 || item.itemStatus === ItemStatus.DELIVERED;
      });
      if (hasDeliveredQuantities) {
        throw new BadRequestException(
          'Cannot cancel the entire order because some quantities have already been delivered. Use partial item cancellation for remaining undelivered quantities.',
        );
      }

      effectiveSelections = items
        .filter((item) => {
          const r = resolveOrderItemQuantities(item);
          return !r.isCancelled && r.activeQuantity > 0;
        })
        .map((item) => ({
          orderItemId: item.id,
          cancelEntireItem: true,
        }));

      if (effectiveSelections.length === 0) {
        throw new BadRequestException('Order has no active items remaining to cancel.');
      }
    } else {
      effectiveSelections = selections || [];
    }

    const selectionMap = new Map<string, CancelOrderItemSelection>();
    for (const sel of effectiveSelections) {
      const matched = items.find((i) => i.id === sel.orderItemId);
      if (!matched) {
        throw new NotFoundException(
          `Order item "${sel.orderItemId}" not found in order "${order.id}"`,
        );
      }
      selectionMap.set(sel.orderItemId, sel);
    }

    const itemActions: Array<{
      item: any;
      garmentIdsToCancel: string[];
      cancelledNow: number;
      nextQuantity: number;
      nextLineTotal: number;
      nextCancelledQuantity: number;
      nextOriginalQuantity: number | null;
      nextOriginalLineTotal: number | null;
      nextStatus: ItemStatus;
    }> = [];
    const snapshots: CancelledItemSnapshotDTO[] = [];
    const postCancelItems: any[] = [];

    for (const item of items) {
      const sel = selectionMap.get(item.id);
      if (!sel) {
        postCancelItems.push(item);
        continue;
      }

      const resolved = resolveOrderItemQuantities(item);
      if (resolved.isCancelled || item.itemStatus === ItemStatus.CANCELLED) {
        throw new BadRequestException(
          `Order item "${item.garmentCatalog?.name || item.id}" is already cancelled.`,
        );
      }

      const hasPG = Array.isArray(item.physicalGarments) && item.physicalGarments.length > 0;
      let garmentIdsToCancel: string[] = [];
      let cancelledNow = 0;

      if (resolved.isWeightBased) {
        if (!sel.cancelEntireItem || (sel.garmentIds && sel.garmentIds.length > 0)) {
          throw new BadRequestException('Weight-based items support whole-line cancellation only.');
        }
        if (resolved.remainingCancellableQuantity === 0 || resolved.deliveredQuantity > 0) {
          throw new BadRequestException(
            `Delivered weight-based item "${item.garmentCatalog?.name || item.id}" cannot be cancelled.`,
          );
        }
        cancelledNow = resolved.activeQuantity;
        if (hasPG) {
          garmentIdsToCancel = item.physicalGarments
            .filter((g: any) => !g.isCancelled && !g.isDelivered)
            .map((g: any) => g.id);
        }
      } else {
        if (resolved.remainingCancellableQuantity <= 0) {
          throw new BadRequestException(
            `Delivered quantities cannot be cancelled for item "${item.garmentCatalog?.name || item.id}".`,
          );
        }

        if (sel.garmentIds && sel.garmentIds.length > 0) {
          if (!hasPG) {
            throw new BadRequestException(
              `Item "${item.garmentCatalog?.name || item.id}" does not have tagged physical garments; specify quantity or cancelEntireItem.`,
            );
          }
          if (new Set(sel.garmentIds).size !== sel.garmentIds.length) {
            throw new BadRequestException(
              `Duplicate garment IDs are not allowed for order item "${item.garmentCatalog?.name || item.id}".`,
            );
          }
          for (const gid of sel.garmentIds) {
            const pg = item.physicalGarments.find((g: any) => g.id === gid);
            if (!pg) {
              throw new BadRequestException(
                `Garment "${gid}" does not belong to order item "${item.id}".`,
              );
            }
            if (pg.isCancelled) {
              throw new BadRequestException(`Garment "${gid}" is already cancelled.`);
            }
            if (pg.isDelivered) {
              throw new BadRequestException(`Delivered garment "${gid}" cannot be cancelled.`);
            }
          }
          garmentIdsToCancel = [...sel.garmentIds];
          cancelledNow = garmentIdsToCancel.length;
        } else if (sel.cancelEntireItem) {
          if (resolved.deliveredQuantity > 0) {
            throw new BadRequestException(
              `Cannot cancel entire item "${item.garmentCatalog?.name || item.id}" because ${resolved.deliveredQuantity} piece(s) have already been delivered.`,
            );
          }
          cancelledNow = resolved.remainingCancellableQuantity;
          if (hasPG) {
            garmentIdsToCancel = item.physicalGarments
              .filter((g: any) => !g.isCancelled && !g.isDelivered)
              .map((g: any) => g.id);
          }
        } else {
          const requestedQty = sel.quantity ?? 0;
          if (requestedQty > resolved.remainingCancellableQuantity) {
            throw new BadRequestException(
              `Cannot cancel ${requestedQty} piece(s) of "${item.garmentCatalog?.name || item.id}". Only ${resolved.remainingCancellableQuantity} undelivered piece(s) eligible for cancellation.`,
            );
          }
          cancelledNow = requestedQty;
          if (hasPG) {
            const eligible = item.physicalGarments
              .filter((g: any) => !g.isCancelled && !g.isDelivered)
              .sort((a: any, b: any) => {
                if (Boolean(a.isReady) !== Boolean(b.isReady)) {
                  return a.isReady ? 1 : -1;
                }
                return (a.unitNumber || 0) - (b.unitNumber || 0);
              });
            garmentIdsToCancel = eligible.slice(0, requestedQty).map((g: any) => g.id);
          }
        }
      }

      const activeAfter = resolved.isWeightBased ? 0 : resolved.activeQuantity - cancelledNow;
      const isWholeLineCancelled = resolved.isWeightBased || activeAfter <= 0;

      // Preserve originalQuantity / originalLineTotal only when clean & reliable; never fabricate ambiguous legacy rows
      const canCaptureOriginal =
        item.originalQuantity != null ||
        (resolved.cancelledQuantity === 0 &&
          !item.physicalGarments?.some((g: any) => g.isCancelled));
      const nextOriginalQuantity =
        item.originalQuantity ?? (canCaptureOriginal ? resolved.activeQuantity : null);
      const nextOriginalLineTotal =
        item.originalLineTotal ?? (canCaptureOriginal ? item.lineTotal : null);

      const nextCancelledQuantity = resolved.cancelledQuantity + cancelledNow;
      const nextQuantity = isWholeLineCancelled ? 0 : activeAfter;
      const nextLineTotal = isWholeLineCancelled ? 0 : roundCurrency(item.unitPrice * activeAfter);

      const cancelledSet = new Set(garmentIdsToCancel);
      const updatedPhysicalGarments = hasPG
        ? item.physicalGarments.map((g: any) =>
            cancelledSet.has(g.id) ? { ...g, isCancelled: true } : g,
          )
        : [];

      let nextStatus: ItemStatus;
      if (isWholeLineCancelled) {
        nextStatus = ItemStatus.CANCELLED;
      } else if (hasPG) {
        const remainingPG = updatedPhysicalGarments.filter((g: any) => !g.isCancelled);
        if (
          remainingPG.length > 0 &&
          (remainingPG.every((g: any) => g.isDelivered) ||
            (activeAfter > 0 && activeAfter <= resolved.deliveredQuantity))
        ) {
          nextStatus = ItemStatus.DELIVERED;
        } else if (remainingPG.length > 0 && remainingPG.every((g: any) => g.isReady)) {
          nextStatus = ItemStatus.READY;
        } else if (
          remainingPG.some((g: any) => g.isReady) &&
          item.itemStatus === ItemStatus.RECEIVED
        ) {
          nextStatus = ItemStatus.PROCESSING;
        } else {
          nextStatus = item.itemStatus;
        }
      } else if (activeAfter === resolved.deliveredQuantity) {
        nextStatus = ItemStatus.DELIVERED;
      } else {
        nextStatus = item.itemStatus;
      }

      const amountCancelled = resolved.isWeightBased
        ? roundCurrency(item.lineTotal)
        : roundCurrency(item.unitPrice * cancelledNow);

      itemActions.push({
        item,
        garmentIdsToCancel,
        cancelledNow,
        nextQuantity,
        nextLineTotal,
        nextCancelledQuantity,
        nextOriginalQuantity,
        nextOriginalLineTotal,
        nextStatus,
      });

      snapshots.push({
        orderItemId: item.id,
        garmentName: item.garmentCatalog?.name,
        serviceType: item.serviceType?.category,
        isWeightBased: resolved.isWeightBased,
        quantityCancelled: cancelledNow,
        weightCancelled: resolved.isWeightBased ? (item.weight ?? null) : null,
        unitPrice: item.unitPrice,
        amountCancelled,
        ...(garmentIdsToCancel.length > 0 ? { garmentIds: garmentIdsToCancel } : {}),
      });

      postCancelItems.push({
        ...item,
        quantity: nextQuantity,
        lineTotal: nextLineTotal,
        cancelledQuantity: nextCancelledQuantity,
        originalQuantity: nextOriginalQuantity,
        originalLineTotal: nextOriginalLineTotal,
        itemStatus: nextStatus,
        physicalGarments: updatedPhysicalGarments,
      });
    }

    return { itemActions, snapshots, postCancelItems };
  }

  private async handleDeliveryStateForCancellation(
    tx: any,
    deliveries: any[],
    isFullCancellation: boolean,
    reason: string,
  ) {
    if (!deliveries || deliveries.length === 0 || !isFullCancellation) {
      return;
    }

    for (const d of deliveries) {
      if (d.status === DeliveryStatus.IN_TRANSIT) {
        throw new BadRequestException(
          'Cannot cancel while an active delivery is IN_TRANSIT. Resolve the delivery first.',
        );
      }
      if (d.status === DeliveryStatus.SCHEDULED || d.status === DeliveryStatus.ASSIGNED) {
        const res = await tx.deliveryRecord.updateMany({
          where: { id: d.id, status: d.status },
          data: {
            status: DeliveryStatus.CANCELLED,
            notes: d.notes
              ? `${d.notes} | Order cancelled: ${reason}`
              : `Order cancelled: ${reason}`,
          },
        });
        if (res.count === 0) {
          throw new ConflictException(
            'Delivery status changed concurrently during cancellation. Please retry.',
          );
        }
      }
    }
  }

  private async applyItemAndGarmentCancellationUpdates(
    tx: any,
    actions: Array<{
      item: any;
      garmentIdsToCancel: string[];
      nextQuantity: number;
      nextLineTotal: number;
      nextCancelledQuantity: number;
      nextOriginalQuantity: number | null;
      nextOriginalLineTotal: number | null;
      nextStatus: ItemStatus;
    }>,
    employeeId: string,
    reason: string,
    now: Date,
  ) {
    for (const act of actions) {
      for (const gid of act.garmentIdsToCancel) {
        const pgRes = await tx.physicalGarment.updateMany({
          where: {
            id: gid,
            orderItemId: act.item.id,
            isCancelled: false,
            isDelivered: false,
          },
          data: { isCancelled: true },
        });
        if (pgRes.count === 0) {
          throw new ConflictException(
            `Garment "${gid}" was concurrently modified or delivered. Please retry cancellation.`,
          );
        }
      }

      const itemUpdateRes = await tx.orderItem.updateMany({
        where: {
          id: act.item.id,
          quantity: act.item.quantity,
          cancelledQuantity: (act.item as any).cancelledQuantity ?? 0,
          deliveredQuantity: act.item.deliveredQuantity,
          itemStatus: act.item.itemStatus,
        },
        data: {
          quantity: act.nextQuantity,
          lineTotal: act.nextLineTotal,
          cancelledQuantity: act.nextCancelledQuantity,
          originalQuantity: act.nextOriginalQuantity,
          originalLineTotal: act.nextOriginalLineTotal,
          itemStatus: act.nextStatus,
          cancelledAt: now,
          cancelledById: employeeId,
          cancellationReason: reason,
        },
      });

      if (itemUpdateRes.count === 0) {
        throw new ConflictException(
          `Order item "${act.item.id}" was modified concurrently. Please retry cancellation.`,
        );
      }
    }
  }

  private emitOrderCancelledNotification(
    storeId: string,
    outcome: {
      cancellationDto: OrderCancellationDTO;
      previousTotal: number;
      revisedTotal: number;
      pendingRefundAmount: number;
      orderNumber: string;
      customerId: string;
      customerPhone: string | null;
      customerName: string | null;
      snapshots: CancelledItemSnapshotDTO[];
    },
  ) {
    // Phase 1 WhatsApp scope: cancellations must not trigger customer WhatsApp notifications.
    void storeId;
    void outcome;
  }

  private mapCancellationToDto(c: any): OrderCancellationDTO {
    return {
      id: c.id,
      storeId: c.storeId,
      orderId: c.orderId,
      scope: c.scope as CancellationScope,
      reason: c.reason,
      cancelledById: c.cancelledById,
      cancelledByName: c.cancelledBy?.name || 'Staff',
      previousTotal: c.previousTotal,
      revisedTotal: c.revisedTotal,
      itemsSnapshot: Array.isArray(c.itemsSnapshot) ? c.itemsSnapshot : [],
      createdAt: c.createdAt ? new Date(c.createdAt).toISOString() : new Date().toISOString(),
    };
  }

  // --- Helpers ---
  /**
   * Canonical order recalculation helper for edits/additions/cancellations:
   * - Preserves fixed order-level `discountAmount` capped at active subtotal (0 when all cancelled).
   * - Cancellations retain `expressChargeSnapshot` while active items remain, and waive it on full cancel.
   * - Edits on percentage-snapshotted Express orders recalculate from `expressSurchargePercentSnapshot` (never current store config).
   * - Pre-migration historical orders preserve their historical fixed-INR/percentage/multiplier rules.
   */
  private recalculateTotalsForOrder(
    order: any,
    store: any,
    pricingInputs: PricingItemInput[],
    options?: { retainExpressSnapshot?: boolean },
  ) {
    const discountAmount = order.discountAmount ?? 0;
    const retainExpressSnapshot = options?.retainExpressSnapshot ?? true;

    if (!order.isExpress) {
      return calculateOrderTotals(pricingInputs, {
        discountAmount,
        isExpress: false,
        expressDeliveryOption: ExpressDeliveryOption.REGULAR,
      });
    }

    if (retainExpressSnapshot && order.expressChargeSnapshot != null) {
      return calculateOrderTotals(pricingInputs, {
        discountAmount,
        isExpress: true,
        expressDeliveryOption: order.expressDeliveryOption,
        expressCharge: order.expressChargeSnapshot,
      });
    }

    if ((order as any).expressSurchargePercentSnapshot != null) {
      return calculateOrderTotals(pricingInputs, {
        discountAmount,
        isExpress: true,
        expressDeliveryOption: order.expressDeliveryOption,
        expressSurchargePercent: (order as any).expressSurchargePercentSnapshot,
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

    const hasLegacyRule =
      normalizeExpressDeliveryOption(order.expressDeliveryOption) ===
        ExpressDeliveryOption.SAME_DAY ||
      normalizeExpressDeliveryOption(order.expressDeliveryOption) ===
        ExpressDeliveryOption.NEXT_DAY_EVENING ||
      store?.expressSurchargePercent != null;

    if (!hasLegacyRule && (order.expressSurcharge ?? 0) >= 0) {
      return calculateOrderTotals(pricingInputs, {
        discountAmount,
        isExpress: true,
        expressDeliveryOption: order.expressDeliveryOption,
        expressCharge: order.expressSurcharge ?? 0,
      });
    }

    const normalizedLegacyOption = normalizeExpressDeliveryOption(order.expressDeliveryOption);
    const hasLegacyTierMultiplier =
      normalizedLegacyOption === ExpressDeliveryOption.SAME_DAY ||
      normalizedLegacyOption === ExpressDeliveryOption.NEXT_DAY_EVENING;

    return calculateOrderTotals(pricingInputs, {
      discountAmount,
      isExpress: true,
      expressSurchargePercent: hasLegacyTierMultiplier
        ? undefined
        : (store?.expressSurchargePercent ?? undefined),
      expressDeliveryOption: order.expressDeliveryOption,
    });
  }

  private mapToSummaryDto(order: any) {
    const financial = this.paymentService.calculateOrderFinancialState(order);

    return {
      id: order.id,
      orderNumber: order.orderNumber,
      customerId: order.customerId,
      customerCode: order.customer?.customerCode || undefined,
      customerName: order.customer ? order.customer.name : '',
      customerPhone: order.customer ? order.customer.phone : '',
      orderDate: order.orderDate.toISOString(),
      effectiveDueDate: order.effectiveDueDate.toISOString(),
      dueDateMode: ((order as any).dueDateMode as DueDateMode) || DueDateMode.AUTO,
      isExpress: order.isExpress,
      expressDeliveryOption: (order as any).expressDeliveryOption || undefined,
      priority: order.priority as unknown as OrderPriority,
      status: order.status as unknown as OrderStatus,
      subtotal: order.subtotal,
      discountAmount: order.discountAmount,
      taxAmount: order.taxAmount,
      totalAmount: order.totalAmount,
      expressSurcharge: order.expressSurcharge,
      expressChargeSnapshot: (order as any).expressChargeSnapshot ?? null,
      expressSurchargePercentSnapshot: (order as any).expressSurchargePercentSnapshot ?? null,
      amountPaid: order.amountPaid,
      refundAmount: financial.refundAmount,
      storeCreditAmount: financial.storeCreditAmount,
      effectivePaid: financial.effectivePaid,
      refundableAmount: (financial as any).refundableAmount ?? 0,
      amountDue: financial.amountDue,
      paymentStatus: financial.paymentStatus as unknown as PaymentStatus,
      pickupType: order.pickupType as unknown as PickupType,
      deliveredAt: order.deliveredAt ? order.deliveredAt.toISOString() : null,
      createdByName: order.createdBy?.name || null,
      isArchived: Boolean(order.isArchived),
      archivedAt: order.archivedAt ? order.archivedAt.toISOString() : null,
      archivedByName: order.archivedBy?.name || null,
      archivedReason: order.archivedReason || null,
      cancelledAt: order.cancelledAt ? new Date(order.cancelledAt).toISOString() : null,
      cancelledByName: order.cancelledBy?.name || null,
      cancellationReason: order.cancellationReason || null,
      isOverdue: isOrderOverdue(order),
      daysOverdue: getOverdueDays(order.effectiveDueDate),
      itemCount: order.items
        ? order.items.reduce((sum: number, item: any) => sum + (item.quantity || 0), 0)
        : 0,
      ...calculateFulfillmentBreakdown(
        order.totalAmount,
        financial.effectivePaid ?? order.amountPaid,
        order.items || [],
      ),
    };
  }

  private mapToDetailDto(order: any) {
    const summary = this.mapToSummaryDto(order);
    return {
      ...summary,
      itemCount: order.items.reduce((sum: number, item: any) => sum + item.quantity, 0),
      systemDueDate: order.systemDueDate.toISOString(),
      dueDateOverrideReason: order.dueDateOverrideReason,
      dueDateOverriddenBy: order.dueDateOverriddenBy,
      serviceSummary: order.serviceSummary,
      storeId: order.storeId,
      storeName: order.store?.name || undefined,
      storeAddress: order.store?.address || null,
      storePhone: order.store?.phone || null,
      createdById: order.createdById,
      createdByName: order.createdBy?.name || null,
      deliveredById: order.deliveredById || null,
      deliveredByName: order.deliveredBy?.name || null,
      cancelledById: order.cancelledById || null,
      clientDraftId: order.clientDraftId || null,
      activeDeliveryStatus: resolveActiveDeliveryStatus(order.deliveryRecords),
      deliveryRecords: order.deliveryRecords
        ? order.deliveryRecords.map((delivery: any) =>
            mapDeliveryRecordToDto(
              {
                ...delivery,
                order: delivery.order || {
                  orderNumber: order.orderNumber,
                  status: summary.status,
                  customer: order.customer,
                },
              },
              delivery.proofPhotoUrl ?? null,
              false,
            ),
          )
        : [],
      items: (order.items || []).map((item: any) => mapOrderItemToDto(item)),
      payments:
        order.payments?.map((p: any) => ({
          id: p.id,
          orderId: p.orderId,
          amount: p.amount,
          mode: p.mode,
          reference: p.reference,
          receivedById: p.receivedById,
          receivedByName: p.receivedBy?.name || 'Staff',
          createdAt: p.createdAt.toISOString(),
        })) || [],
      adjustments:
        order.adjustments?.map((a: any) => ({
          id: a.id,
          orderId: a.orderId,
          type: a.type,
          amount: a.amount,
          reason: a.reason,
          status: a.status,
          reference: a.reference,
          createdById: a.createdById,
          createdByName: a.createdBy?.name || 'Unknown',
          createdAt: a.createdAt.toISOString(),
          updatedAt: a.updatedAt.toISOString(),
        })) || [],
      cancellations: order.cancellations?.map((c: any) => this.mapCancellationToDto(c)) || [],
    };
  }

  /**
   * Resolve time-limited access URLs (such as presigned R2 URLs) for all photos
   * in an order response concurrently before returning to clients, while enforcing
   * 10-day post-delivery retention consistency with GET /api/orders/:orderId/photos.
   */
  private async resolveOrderPhotoUrls<
    T extends {
      status?: string | null;
      deliveredAt?: Date | string | null;
      items?: any[];
      deliveryRecords?: any[];
    },
  >(dto: T): Promise<T> {
    if (!dto || (!dto.items && !dto.deliveryRecords)) {
      return dto;
    }

    if (isOrderPhotoRetentionExpired(dto)) {
      for (const item of dto.items || []) {
        if (Array.isArray(item.photos)) {
          item.photos = [];
        }
        if (Array.isArray(item.physicalGarments)) {
          for (const pg of item.physicalGarments) {
            if (Array.isArray(pg.photos)) {
              pg.photos = [];
            }
          }
        }
      }
      for (const delivery of dto.deliveryRecords || []) {
        if (delivery) {
          delivery.proofPhotoUrl = null;
        }
      }
      return dto;
    }

    if (!this.photoStorage) {
      return dto;
    }

    const maxExpirySeconds = computeRemainingRetentionExpirySeconds(dto.deliveredAt, dto.status);
    const resolveUrl = (rawUrl: string) =>
      maxExpirySeconds !== undefined
        ? this.photoStorage!.getAccessUrl(rawUrl, maxExpirySeconds)
        : this.photoStorage!.getAccessUrl(rawUrl);

    const photoPromises: Promise<void>[] = [];

    for (const item of dto.items || []) {
      if (item.photos) {
        for (const photo of item.photos) {
          if (photo.url) {
            photoPromises.push(
              resolveUrl(photo.url).then((resolvedUrl) => {
                photo.url = resolvedUrl;
              }),
            );
          }
        }
      }
      if (item.physicalGarments) {
        for (const pg of item.physicalGarments) {
          if (pg.photos) {
            for (const photo of pg.photos) {
              if (photo.url) {
                photoPromises.push(
                  resolveUrl(photo.url).then((resolvedUrl) => {
                    photo.url = resolvedUrl;
                  }),
                );
              }
            }
          }
        }
      }
    }

    for (const delivery of dto.deliveryRecords || []) {
      if (delivery?.proofPhotoUrl) {
        photoPromises.push(
          resolveUrl(delivery.proofPhotoUrl)
            .then((resolvedUrl) => {
              delivery.proofPhotoUrl = resolvedUrl;
            })
            .catch(() => {
              delivery.proofPhotoUrl = null;
            }),
        );
      }
    }

    if (photoPromises.length > 0) {
      await Promise.all(photoPromises);
    }

    return dto;
  }
}
