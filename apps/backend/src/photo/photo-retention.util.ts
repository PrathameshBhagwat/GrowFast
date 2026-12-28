import { ItemStatus, OrderStatus } from '@growfast/shared-types';
import { PhotoStorageService } from './photo-storage.service';

export const DEFAULT_PHOTO_RETENTION_DAYS = 10;
export const PHOTO_RETENTION_MS = DEFAULT_PHOTO_RETENTION_DAYS * 24 * 60 * 60 * 1000;

export interface RetentionOrderLike {
  deliveredAt?: Date | string | null;
  status?: string | null;
  items?: Array<{ itemStatus?: string | null; status?: string | null }>;
}

/**
 * Canonical 10-day post-delivery photo retention evaluator (UTC consistent).
 *
 * Rules:
 * - Order status must be DELIVERED with a valid deliveredAt timestamp.
 * - Partially delivered orders (any non-cancelled item not DELIVERED) NEVER expire.
 * - Elapsed time in UTC must be >= retentionDays * 24 hours.
 */
export function isOrderPhotoRetentionExpired(
  order: RetentionOrderLike | null | undefined,
  retentionDays: number = DEFAULT_PHOTO_RETENTION_DAYS,
  now: Date = new Date(),
): boolean {
  if (!order || !order.deliveredAt || order.status !== OrderStatus.DELIVERED) {
    return false;
  }

  const deliveredDate = new Date(order.deliveredAt);
  if (isNaN(deliveredDate.getTime())) {
    return false;
  }

  if (order.items && order.items.length > 0) {
    const hasUndelivered = order.items.some((item) => {
      const status = item.itemStatus ?? item.status;
      return status !== ItemStatus.DELIVERED && status !== ItemStatus.CANCELLED;
    });
    if (hasUndelivered) {
      return false;
    }
  }

  const retentionMs = retentionDays * 24 * 60 * 60 * 1000;
  return now.getTime() - deliveredDate.getTime() >= retentionMs;
}

/**
 * Clamp presigned URL expiry (seconds, [60..3600]) so signed URLs cannot
 * materially outlive the 10-day post-delivery retention deadline.
 */
export function computeRemainingRetentionExpirySeconds(
  deliveredAt?: Date | string | null,
  status?: string | null,
  retentionDays: number = DEFAULT_PHOTO_RETENTION_DAYS,
  now: Date = new Date(),
): number | undefined {
  if (!deliveredAt || status !== OrderStatus.DELIVERED) {
    return undefined;
  }

  const deliveredTime = new Date(deliveredAt).getTime();
  if (isNaN(deliveredTime)) {
    return undefined;
  }

  const retentionEndMs = deliveredTime + retentionDays * 24 * 60 * 60 * 1000;
  const remainingSeconds = Math.floor((retentionEndMs - now.getTime()) / 1000);
  return Math.min(3600, Math.max(60, remainingSeconds));
}

/**
 * Resolve a stored reference to its provider-managed storage key when the
 * storage abstraction supports key resolution, or fall back safely ONLY for
 * relative non-HTTP paths (never blindly stripping query params on URLs).
 */
export function resolveManagedStorageKey(
  storage: Pick<PhotoStorageService, 'resolveObjectKey'> | null | undefined,
  storedRef?: string | null,
): string | null {
  const trimmed = storedRef?.trim();
  if (!trimmed) return null;

  if (storage && typeof storage.resolveObjectKey === 'function') {
    return storage.resolveObjectKey(trimmed);
  }

  if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('/')) {
    return null;
  }

  return trimmed;
}
