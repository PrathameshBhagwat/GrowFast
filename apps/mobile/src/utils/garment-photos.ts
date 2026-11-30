import {
  CreateOrderItemRequest,
  CreateOrderPieceRequest,
  GarmentCatalogDTO,
  isPhotoRequiredForOrder,
  OrderDetailDTO,
  OrderItemDTO,
  OrderPhotoDTO,
  PickupType,
} from '@growfast/shared-types';
import type { PendingPhoto } from '../db/photos';

/**
 * Normalizes order photos from multiple backend shapes (`GET /orders/:id/photos`,
 * `item.photos`, and `physicalGarment.photos`) without dropping `physicalGarmentId`.
 */
export function mergeOrderPhotos(
  order: Pick<OrderDetailDTO, 'items'> | null | undefined,
  flatOrderPhotos: OrderPhotoDTO[] = [],
): OrderPhotoDTO[] {
  const photosMap = new Map<string, OrderPhotoDTO>();

  const upsert = (
    photo: any,
    patch?: { orderItemId?: string | null; physicalGarmentId?: string | null },
  ) => {
    if (!photo) return;
    const key = photo.id || photo.url;
    if (!key) return;
    const existing = photosMap.get(key);
    const resolvedOrderItemId =
      patch?.orderItemId !== undefined
        ? patch.orderItemId
        : photo.orderItemId !== undefined
          ? photo.orderItemId
          : (existing?.orderItemId ?? null);
    const resolvedPhysicalGarmentId =
      patch?.physicalGarmentId !== undefined
        ? patch.physicalGarmentId
        : photo.physicalGarmentId !== undefined
          ? photo.physicalGarmentId
          : (existing?.physicalGarmentId ?? null);

    photosMap.set(key, {
      ...(existing || {}),
      ...photo,
      orderItemId: resolvedOrderItemId ?? null,
      physicalGarmentId: resolvedPhysicalGarmentId ?? null,
    });
  };

  if (Array.isArray(flatOrderPhotos)) {
    for (const p of flatOrderPhotos) {
      upsert(p);
    }
  }

  if (order && Array.isArray(order.items)) {
    for (const item of order.items) {
      if (Array.isArray(item.photos)) {
        for (const p of item.photos) {
          upsert(p, {
            orderItemId: p?.orderItemId ?? item.id,
            physicalGarmentId: p?.physicalGarmentId ?? undefined,
          });
        }
      }
      if (Array.isArray(item.physicalGarments)) {
        for (const pg of item.physicalGarments) {
          if (Array.isArray(pg.photos)) {
            for (const p of pg.photos) {
              upsert(p, {
                orderItemId: p?.orderItemId ?? item.id,
                physicalGarmentId: pg.id,
              });
            }
          }
        }
      }
    }
  }

  return Array.from(photosMap.values());
}

/**
 * Returns ALL photos associated with a line item (direct item photos, child physical
 * garment photos, and order-level fallback on single-item orders) for item-level browsing.
 * Do NOT use this for per-garment readiness checks.
 */
export function getItemPhotos(
  item: Pick<OrderItemDTO, 'id' | 'photos' | 'physicalGarments'>,
  order?: Pick<OrderDetailDTO, 'items'> | null,
  orderPhotos: OrderPhotoDTO[] = [],
): OrderPhotoDTO[] {
  const seen = new Set<string>();
  const result: OrderPhotoDTO[] = [];

  const addPhoto = (p: any) => {
    if (!p) return;
    const key = p.id || p.url;
    if (key && !seen.has(key)) {
      seen.add(key);
      result.push(p);
    }
  };

  if (Array.isArray(item.photos)) {
    item.photos.forEach(addPhoto);
  }

  if (Array.isArray(item.physicalGarments)) {
    const pgIds = new Set(item.physicalGarments.map((pg) => pg.id));
    item.physicalGarments.forEach((pg) => {
      if (Array.isArray(pg.photos)) {
        pg.photos.forEach(addPhoto);
      }
    });
    orderPhotos.forEach((p) => {
      if (p.physicalGarmentId && pgIds.has(p.physicalGarmentId)) {
        addPhoto(p);
      }
    });
  }

  orderPhotos.forEach((p) => {
    if (p.orderItemId === item.id) {
      addPhoto(p);
    }
  });

  if (order && Array.isArray(order.items) && order.items.length === 1) {
    orderPhotos.forEach((p) => {
      if (!p.orderItemId && !p.physicalGarmentId) {
        addPhoto(p);
      }
    });
  }

  return result;
}

/**
 * Strictly resolves photos associated with a specific `PhysicalGarment` (`physicalGarmentId`).
 * Never falls back to sibling garments, item-level photos, or order-level photos, so the
 * readiness UI matches the backend validation contract 1:1.
 */
export function getStrictGarmentPhotos(
  garmentId: string,
  order?: Pick<OrderDetailDTO, 'items'> | null,
  orderPhotos: OrderPhotoDTO[] = [],
  directGarment?: { id: string; photos?: OrderPhotoDTO[] } | null,
): OrderPhotoDTO[] {
  if (!garmentId) return [];

  const seen = new Set<string>();
  const result: OrderPhotoDTO[] = [];

  const addPhoto = (p: any) => {
    if (!p) return;
    if (p.physicalGarmentId && p.physicalGarmentId !== garmentId) {
      return;
    }
    const key = p.id || p.url;
    if (key && !seen.has(key)) {
      seen.add(key);
      result.push(p);
    }
  };

  if (directGarment && directGarment.id === garmentId && Array.isArray(directGarment.photos)) {
    directGarment.photos.forEach(addPhoto);
  }

  if (order && Array.isArray(order.items)) {
    for (const it of order.items) {
      if (Array.isArray(it.physicalGarments)) {
        const pg = it.physicalGarments.find((candidate) => candidate.id === garmentId);
        if (pg && Array.isArray(pg.photos)) {
          pg.photos.forEach(addPhoto);
        }
      }
    }
  }

  if (Array.isArray(orderPhotos)) {
    for (const p of orderPhotos) {
      if (p.physicalGarmentId === garmentId) {
        addPhoto(p);
      }
    }
  }

  return result;
}

/**
 * Computes whether walk-in garment photo enforcement applies to individual garments
 * on this order using the canonical shared `@growfast/shared-types` contract.
 */
export function isGarmentPhotoRequiredForOrder(
  order?: Pick<OrderDetailDTO, 'pickupType' | 'items'> | null,
): boolean {
  if (!order) return false;
  const activeGarmentCount = (order.items || []).reduce((sum, item) => {
    if (Array.isArray(item.physicalGarments) && item.physicalGarments.length > 0) {
      return sum + item.physicalGarments.filter((g) => !g.isCancelled).length;
    }
    return sum + Math.max(0, item.quantity || 0);
  }, 0);

  return isPhotoRequiredForOrder({
    isWalkIn: order.pickupType === PickupType.STORE_PICKUP,
    totalPieces: activeGarmentCount,
  });
}

/**
 * Aligns piece slots sequentially (`unitNumber: 1..quantity`) without reusing a slot from a
 * mismatched explicit `unitNumber` or generating synthetic non-UUID IDs.
 */
export function alignPieceSlotsForQuantity(
  existingPieces: CreateOrderPieceRequest[] | undefined,
  quantity: number,
  createId: () => string,
): CreateOrderPieceRequest[] {
  const pieceCount = Math.max(1, quantity || 1);
  const sourcePieces = Array.isArray(existingPieces) ? existingPieces : [];
  const usedIds = new Set<string>();

  return Array.from({ length: pieceCount }, (_, idx) => {
    const unitNumber = idx + 1;
    const byUnit = sourcePieces.find((p) => p.unitNumber === unitNumber);
    const byIndex =
      !byUnit && sourcePieces[idx] && sourcePieces[idx].unitNumber == null
        ? sourcePieces[idx]
        : undefined;
    const matched = byUnit || byIndex;
    const candidateId =
      matched?.pieceId && !usedIds.has(matched.pieceId) ? matched.pieceId : createId();
    usedIds.add(candidateId);

    return {
      ...matched,
      pieceId: candidateId,
      unitNumber,
      photoCount: matched?.photoCount ?? 0,
    };
  });
}

/**
 * Ensures an order draft line item always carries stable `id` and sequential `pieces`
 * slots (`pieceId` + `unitNumber`) across cart creation, editing, quantity scaling,
 * and SQLite draft restore without inventing fake server PhysicalGarment rows.
 */
export function ensureItemPieceSlots(
  item: CreateOrderItemRequest,
  createId: () => string,
): CreateOrderItemRequest & { id: string; pieces: CreateOrderPieceRequest[] } {
  const normalizedPieces = alignPieceSlotsForQuantity(item.pieces, item.quantity || 1, createId);

  return {
    ...item,
    id: item.id || createId(),
    pieces: normalizedPieces,
  };
}

/**
 * Strictly resolves draft `PendingPhoto` records belonging to one specific draft piece slot.
 * Never assigns a photo tagged with another `pieceId` or another `orderItemId` simply because
 * both items share a garment catalog entry or name.
 */
export function getStrictDraftPiecePhotos(
  photos: PendingPhoto[],
  target: {
    garmentCatalogId: string;
    orderItemId?: string | null;
    pieceId?: string | null;
    unitNumber: number;
    totalPiecesInItem?: number;
  },
): PendingPhoto[] {
  if (!Array.isArray(photos) || photos.length === 0) return [];
  const totalPieces = target.totalPiecesInItem ?? 1;

  return photos.filter((p) => {
    if (p.pieceId) {
      return Boolean(target.pieceId && p.pieceId === target.pieceId);
    }

    if (p.orderItemId) {
      if (!target.orderItemId || p.orderItemId !== target.orderItemId) {
        return false;
      }
      return p.unitNumber === target.unitNumber || (totalPieces === 1 && p.unitNumber == null);
    }

    if (p.garmentId === target.garmentCatalogId) {
      if (p.unitNumber === target.unitNumber) return true;
      if (totalPieces === 1 && (p.unitNumber == null || p.unitNumber === 1)) {
        return true;
      }
    }

    return false;
  });
}

/**
 * Lists physical garment piece labels missing required walk-in photos in a draft order.
 */
export function findMissingDraftPiecePhotos(
  items: CreateOrderItemRequest[],
  garments: Pick<GarmentCatalogDTO, 'id' | 'name'>[],
  photos: PendingPhoto[],
): string[] {
  const missingPieces: string[] = [];

  for (const item of items) {
    const garment = garments.find((g) => g.id === item.garmentCatalogId);
    const name = garment?.name || 'Garment';
    const pieceCount = Math.max(1, item.quantity || 1);

    for (let u = 1; u <= pieceCount; u++) {
      const piece = item.pieces?.find((p) => p.unitNumber === u);
      const count = getStrictDraftPiecePhotos(photos, {
        garmentCatalogId: item.garmentCatalogId,
        orderItemId: item.id,
        pieceId: piece?.pieceId,
        unitNumber: u,
        totalPiecesInItem: pieceCount,
      }).length;

      if (count === 0) {
        missingPieces.push(pieceCount > 1 ? `• ${name} — Piece #${u}` : `• ${name}`);
      }
    }
  }

  return missingPieces;
}

/**
 * Resolves a stored or signed relative photo path against the active API base URL.
 */
export function resolveApiPhotoUrl(url: string, baseUrl: string): string {
  if (!url) return '';
  if (
    url.startsWith('http://') ||
    url.startsWith('https://') ||
    url.startsWith('file://') ||
    url.startsWith('data:')
  ) {
    return url;
  }
  const base = (baseUrl || '').replace(/\/+$/, '');
  const cleanPath = url.startsWith('/') ? url : `/${url}`;
  return `${base}${cleanPath}`;
}
