import {
  DeliveryRecordDTO,
  DeliveryStatus,
  GarmentCategory,
  ItemStatus,
  OrderItemDTO,
  OrderPhotoDTO,
  OrderStatus,
  PhotoType,
  PhysicalGarmentDTO,
  ServiceCategory,
  resolveOrderItemQuantities,
} from '@growfast/shared-types';

/**
 * Full Prisma item relation tree used by OrderService detail views.
 */
export const ORDER_ITEM_WITH_RELATIONS_INCLUDE = {
  garmentCatalog: true,
  serviceType: true,
  cancelledBy: true,
  photos: true,
  physicalGarments: {
    include: { photos: true },
    orderBy: { unitNumber: 'asc' as const },
  },
} as const;

/**
 * Prisma item relation tree needed by DeliveryService to expose canonical
 * piece/quantity/cancellation details on delivery records and completion views.
 */
export const ORDER_ITEM_DELIVERY_INCLUDE = {
  garmentCatalog: true,
  serviceType: true,
  cancelledBy: true,
  physicalGarments: {
    orderBy: { unitNumber: 'asc' as const },
  },
} as const;

function toIso(value: Date | string | null | undefined): string {
  if (!value) return '';
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toOptionalIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapOrderPhotoToDto(photo: any): OrderPhotoDTO {
  return {
    id: photo.id,
    orderItemId: photo.orderItemId,
    physicalGarmentId: photo.physicalGarmentId ?? null,
    type: photo.type as PhotoType,
    url: photo.url,
    uploadedAt: toIso(photo.uploadedAt),
  };
}

function mapPhysicalGarmentToDto(pg: any): PhysicalGarmentDTO {
  return {
    id: pg.id,
    orderItemId: pg.orderItemId,
    unitNumber: pg.unitNumber,
    tagId: pg.tagId || null,
    isReady: Boolean(pg.isReady),
    isCancelled: pg.isCancelled ?? false,
    isDelivered: pg.isDelivered ?? false,
    deliveredAt: toOptionalIso(pg.deliveredAt),
    createdAt: toIso(pg.createdAt),
    updatedAt: toIso(pg.updatedAt),
    ...(pg.photos ? { photos: pg.photos.map(mapOrderPhotoToDto) } : {}),
  };
}

/**
 * Maps a Prisma OrderItem (or hydrated item mock) to the canonical `OrderItemDTO`,
 * resolving active, delivered, cancelled, and remaining cancellable quantities via
 * `resolveOrderItemQuantities()` without inventing missing legacy `originalQuantity`.
 */
export function mapOrderItemToDto(item: any): OrderItemDTO {
  const resolved = resolveOrderItemQuantities(item);
  const serviceName =
    typeof item.serviceType?.name === 'string' && item.serviceType.name.trim()
      ? item.serviceType.name.trim()
      : typeof item.serviceName === 'string' && item.serviceName.trim()
        ? item.serviceName.trim()
        : undefined;

  return {
    id: item.id,
    ...(item.orderId !== undefined ? { orderId: item.orderId } : {}),
    garmentCatalogId: item.garmentCatalogId,
    ...(item.serviceTypeId !== undefined ? { serviceTypeId: item.serviceTypeId } : {}),
    garmentName: item.garmentCatalog?.name || item.garmentName || '',
    garmentCategory: (item.garmentCatalog?.category ??
      item.garmentCategory ??
      GarmentCategory.OTHERS) as GarmentCategory,
    serviceType: (item.serviceType?.category ??
      item.serviceType ??
      ServiceCategory.WASH) as ServiceCategory,
    ...(serviceName ? { serviceName } : {}),
    quantity: item.quantity,
    originalQuantity: resolved.originalQuantity,
    cancelledQuantity: resolved.cancelledQuantity,
    activeQuantity: resolved.activeQuantity,
    remainingCancellableQuantity: resolved.remainingCancellableQuantity,
    weight: item.weight ?? null,
    unitPrice: item.unitPrice,
    lineTotal: item.lineTotal,
    originalLineTotal: item.originalLineTotal ?? null,
    colorTags: item.colorTags ?? null,
    defectNotes: item.defectNotes ?? null,
    itemStatus: item.itemStatus as ItemStatus,
    deliveredQuantity: resolved.deliveredQuantity,
    itemDueDate: toOptionalIso(item.itemDueDate),
    cancelledAt: toOptionalIso(item.cancelledAt),
    cancelledById: item.cancelledById || null,
    cancelledByName: item.cancelledBy?.name || item.cancelledByName || null,
    cancellationReason: item.cancellationReason || null,
    ...(item.photos ? { photos: item.photos.map(mapOrderPhotoToDto) } : {}),
    ...(item.physicalGarments
      ? { physicalGarments: item.physicalGarments.map(mapPhysicalGarmentToDto) }
      : {}),
  };
}

/**
 * Maps a Prisma DeliveryRecord (with optional hydrated `order` and `rider`) into `DeliveryRecordDTO`.
 */
export function mapDeliveryRecordToDto(
  delivery: any,
  resolvedProofPhotoUrl: string | null = delivery.proofPhotoUrl ?? null,
  includeItems = true,
): DeliveryRecordDTO {
  return {
    id: delivery.id,
    orderId: delivery.orderId,
    orderNumber: delivery.order?.orderNumber || '',
    ...(delivery.order?.status ? { orderStatus: delivery.order.status as OrderStatus } : {}),
    customerName: delivery.order?.customer?.name || '',
    address: delivery.address,
    riderId: delivery.riderId,
    riderName: delivery.rider?.name || null,
    status: delivery.status as DeliveryStatus,
    scheduledAt: toOptionalIso(delivery.scheduledAt),
    completedAt: toOptionalIso(delivery.completedAt),
    proofPhotoUrl: resolvedProofPhotoUrl,
    notes: delivery.notes ?? null,
    ...(includeItems && delivery.order?.items
      ? { items: delivery.order.items.map((item: any) => mapOrderItemToDto(item)) }
      : {}),
    createdAt: toIso(delivery.createdAt),
    updatedAt: toIso(delivery.updatedAt),
  };
}
