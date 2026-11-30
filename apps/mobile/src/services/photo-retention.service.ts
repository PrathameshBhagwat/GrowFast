import { ItemStatus, OrderDetailDTO, OrderStatus } from '@growfast/shared-types';
import { apiClient } from '../api/client';
import { getDraft } from '../db/drafts';
import {
  cleanupExpiredMobilePhotos,
  getSyncedPendingPhotos,
  MobilePhotoCleanupResult,
  PendingPhoto,
} from '../db/photos';
import { getAuthToken } from '../storage/secure-store';

export const DEFAULT_MOBILE_PHOTO_RETENTION_DAYS = 10;

export interface MobilePhotoRetentionRunResult extends MobilePhotoCleanupResult {
  skippedConcurrent: boolean;
  skippedUnauthenticated: boolean;
  lookupFailures: number;
}

export interface PhotoRetentionDeps {
  getAuthToken: () => Promise<string | null>;
  getSyncedPhotos: () => Promise<PendingPhoto[]>;
  getDraftStoreId: (clientDraftId: string) => Promise<string | undefined>;
  fetchOrder: (serverOrderId: string, branchStoreId?: string) => Promise<OrderDetailDTO | null>;
  runCleanup: (options: {
    retentionDays?: number;
    now?: Date;
    deliveredOrders: Map<string, string | Date | null>;
  }) => Promise<MobilePhotoCleanupResult>;
}

const defaultDeps: PhotoRetentionDeps = {
  getAuthToken: () => getAuthToken(),
  getSyncedPhotos: () => getSyncedPendingPhotos(),
  getDraftStoreId: async (clientDraftId: string) => {
    try {
      const draft = await getDraft(clientDraftId);
      return draft?.storeId || undefined;
    } catch {
      return undefined;
    }
  },
  fetchOrder: (serverOrderId: string, branchStoreId?: string) =>
    apiClient.orders.getById(serverOrderId, branchStoreId),
  runCleanup: (options) => cleanupExpiredMobilePhotos(options),
};

function isOrderFullyDeliveredAndExpired(
  order: Pick<OrderDetailDTO, 'status' | 'deliveredAt' | 'items'> | null | undefined,
  retentionDays: number,
  now: Date,
): boolean {
  if (!order || order.status !== OrderStatus.DELIVERED || !order.deliveredAt) {
    return false;
  }

  const deliveredDate = new Date(order.deliveredAt);
  if (isNaN(deliveredDate.getTime())) {
    return false;
  }

  if (Array.isArray(order.items) && order.items.length > 0) {
    const hasUndelivered = order.items.some(
      (item: any) =>
        item.itemStatus !== ItemStatus.DELIVERED && item.itemStatus !== ItemStatus.CANCELLED,
    );
    if (hasUndelivered) {
      return false;
    }
  }

  const retentionMs = retentionDays * 24 * 60 * 60 * 1000;
  return now.getTime() - deliveredDate.getTime() >= retentionMs;
}

/**
 * Coordinates safe, single-flight automatic cleanup of cached mobile local photos
 * on app startup, auth restoration, and synchronization without risking unsynced
 * offline drafts or active-order photos.
 */
export class MobilePhotoRetentionManager {
  private readonly deps: PhotoRetentionDeps;
  private isRunning = false;

  constructor(deps: Partial<PhotoRetentionDeps> = {}) {
    this.deps = { ...defaultDeps, ...deps };
  }

  async run(options?: {
    retentionDays?: number;
    now?: Date;
    excludeOrderIds?: ReadonlySet<string>;
  }): Promise<MobilePhotoRetentionRunResult> {
    if (this.isRunning) {
      return {
        examined: 0,
        cleanedCount: 0,
        filesDeleted: 0,
        skippedActiveCount: 0,
        skippedConcurrent: true,
        skippedUnauthenticated: false,
        lookupFailures: 0,
      };
    }

    this.isRunning = true;
    try {
      const retentionDays = options?.retentionDays ?? DEFAULT_MOBILE_PHOTO_RETENTION_DAYS;
      const now = options?.now ?? new Date();

      const syncedPhotos = await this.deps.getSyncedPhotos();
      const candidatePhotos = options?.excludeOrderIds?.size
        ? syncedPhotos.filter(
            (p) => p.serverOrderId && !options.excludeOrderIds!.has(p.serverOrderId),
          )
        : syncedPhotos;

      if (candidatePhotos.length === 0) {
        return {
          examined: 0,
          cleanedCount: 0,
          filesDeleted: 0,
          skippedActiveCount: 0,
          skippedConcurrent: false,
          skippedUnauthenticated: false,
          lookupFailures: 0,
        };
      }

      const token = await this.deps.getAuthToken();
      if (!token) {
        return {
          examined: candidatePhotos.length,
          cleanedCount: 0,
          filesDeleted: 0,
          skippedActiveCount: candidatePhotos.length,
          skippedConcurrent: false,
          skippedUnauthenticated: true,
          lookupFailures: 0,
        };
      }

      // Deduplicate order lookups while resolving originating draft branch context
      const orderToDraftId = new Map<string, string>();
      for (const photo of candidatePhotos) {
        if (photo.serverOrderId && !orderToDraftId.has(photo.serverOrderId)) {
          orderToDraftId.set(photo.serverOrderId, photo.clientDraftId);
        }
      }

      const deliveredOrders = new Map<string, string | Date | null>();
      let lookupFailures = 0;

      for (const [serverOrderId, clientDraftId] of orderToDraftId.entries()) {
        try {
          const branchStoreId = clientDraftId
            ? await this.deps.getDraftStoreId(clientDraftId)
            : undefined;
          const order = await this.deps.fetchOrder(serverOrderId, branchStoreId);
          if (order && isOrderFullyDeliveredAndExpired(order, retentionDays, now)) {
            deliveredOrders.set(serverOrderId, order.deliveredAt ?? null);
          }
        } catch {
          // Network/API errors leave order unconfirmed so local files are never deleted prematurely
          lookupFailures++;
        }
      }

      const cleanupRes = await this.deps.runCleanup({
        retentionDays,
        now,
        deliveredOrders,
      });

      return {
        ...cleanupRes,
        skippedConcurrent: false,
        skippedUnauthenticated: false,
        lookupFailures,
      };
    } catch (err: any) {
      console.warn('[PhotoRetention] Automatic local photo cleanup skipped:', err?.message || err);
      return {
        examined: 0,
        cleanedCount: 0,
        filesDeleted: 0,
        skippedActiveCount: 0,
        skippedConcurrent: false,
        skippedUnauthenticated: false,
        lookupFailures: 1,
      };
    } finally {
      this.isRunning = false;
    }
  }
}

export const mobilePhotoRetentionManager = new MobilePhotoRetentionManager();

export async function runAutomaticMobilePhotoCleanup(options?: {
  retentionDays?: number;
  now?: Date;
  excludeOrderIds?: ReadonlySet<string>;
}): Promise<MobilePhotoRetentionRunResult> {
  return await mobilePhotoRetentionManager.run(options);
}
