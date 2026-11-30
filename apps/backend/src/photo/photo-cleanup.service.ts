import { Injectable, Logger, OnModuleInit, OnApplicationShutdown } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { PhotoStorageService } from './photo-storage.service';
import { OrderStatus } from '@growfast/shared-types';
import {
  DEFAULT_PHOTO_RETENTION_DAYS as SHARED_DEFAULT_RETENTION_DAYS,
  isOrderPhotoRetentionExpired,
  resolveManagedStorageKey,
} from './photo-retention.util';

export interface PhotoCleanupOptions {
  retentionDays?: number;
  batchSize?: number;
  now?: Date;
  storeId?: string;
}

export interface PhotoCleanupResult {
  processedOrders: number;
  photosExamined: number;
  photosDeleted: number;
  storageFilesDeleted: number;
  storageFilesRetainedShared: number;
  deliveryProofsCleared?: number;
  failures: number;
  errors: string[];
}

export const DEFAULT_PHOTO_RETENTION_DAYS = SHARED_DEFAULT_RETENTION_DAYS;
export const DEFAULT_CLEANUP_BATCH_SIZE = 50;
export const DEFAULT_CLEANUP_INTERVAL_MS = 60 * 60 * 1000; // 1 hour

/**
 * PhotoCleanupService — automatic scheduled deletion of order photos and delivery
 * proof photos 10 days post-delivery.
 *
 * Business Rules:
 * - Order must be FULLY delivered (order.status === DELIVERED and order.deliveredAt != null).
 * - Photos must be retained for 10 full days post-delivery:
 *   now >= order.deliveredAt + 10 days (in UTC).
 * - Partial delivery rule: Photos for orders with remaining undelivered garments are NEVER deleted.
 * - Object key comparison resolves raw keys vs signed URLs via PhotoStorageService.
 * - Files shared across multiple active/remaining records are preserved until the last reference expires.
 * - Transient storage errors abort DB deletion so the next run can retry safely.
 */
@Injectable()
export class PhotoCleanupService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(PhotoCleanupService.name);
  private startupTimer: NodeJS.Timeout | null = null;
  private timer: NodeJS.Timeout | null = null;
  private isRunning = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: PhotoStorageService,
  ) {}

  onModuleInit(): void {
    const disabled =
      process.env.PHOTO_CLEANUP_DISABLED === 'true' || process.env.NODE_ENV === 'test';
    if (disabled) {
      this.logger.log('Photo automatic cleanup timer disabled by configuration/environment');
      return;
    }

    const intervalMs = parseInt(
      process.env.PHOTO_RETENTION_CLEANUP_INTERVAL_MS || `${DEFAULT_CLEANUP_INTERVAL_MS}`,
      10,
    );

    this.logger.log(
      `Initializing photo cleanup schedule with interval ${intervalMs}ms (${intervalMs / 60000} minutes)`,
    );

    // Initial delayed run after startup (30 seconds)
    this.startupTimer = setTimeout(() => {
      this.startupTimer = null;
      this.cleanupExpiredPhotos().catch((err) => {
        this.logger.error(
          'Error during initial photo cleanup run',
          err instanceof Error ? err.stack : undefined,
        );
      });
    }, 30000);
    this.startupTimer.unref?.();

    // Recurring interval
    this.timer = setInterval(() => {
      this.cleanupExpiredPhotos().catch((err) => {
        this.logger.error(
          'Error during scheduled photo cleanup run',
          err instanceof Error ? err.stack : undefined,
        );
      });
    }, intervalMs);
    this.timer.unref?.();
  }

  onApplicationShutdown(): void {
    if (this.startupTimer) {
      clearTimeout(this.startupTimer);
      this.startupTimer = null;
      this.logger.log('Photo cleanup startup timeout cleared on application shutdown');
    }
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
      this.logger.log('Photo cleanup timer cleared on application shutdown');
    }
  }

  /**
   * Determine whether an order's photos have reached expiration eligibility.
   *
   * @param order - Order object with deliveredAt, status, and items
   * @param retentionDays - Days after delivery photos should be retained (default: 10)
   * @param now - Reference timestamp (default: current UTC date)
   */
  isOrderPhotoExpired(
    order: {
      deliveredAt?: Date | string | null;
      status?: string | null;
      items?: Array<{ itemStatus: string }>;
    },
    retentionDays: number = DEFAULT_PHOTO_RETENTION_DAYS,
    now: Date = new Date(),
  ): boolean {
    return isOrderPhotoRetentionExpired(order, retentionDays, now);
  }

  private referencesSameAsset(
    candidateRef: string | null | undefined,
    targetRef: string,
    targetManagedKey: string | null,
  ): boolean {
    const trimmedCandidate = candidateRef?.trim();
    if (!trimmedCandidate) return false;
    if (trimmedCandidate === targetRef.trim()) return true;
    if (!targetManagedKey) return false;

    const candidateKey = resolveManagedStorageKey(this.storage, trimmedCandidate);
    return candidateKey !== null && candidateKey === targetManagedKey;
  }

  private async hasOtherAssetReferences(params: {
    rawRef: string;
    managedKey: string | null;
    excludePhotoId?: string;
    excludeDeliveryId?: string;
    currentOrderId: string;
    cutoffDate: Date;
  }): Promise<boolean> {
    const { rawRef, managedKey, excludePhotoId, excludeDeliveryId, currentOrderId, cutoffDate } =
      params;

    const orderPhotoUrlFilters: any[] = [{ url: rawRef }];
    const deliveryProofFilters: any[] = [{ proofPhotoUrl: rawRef }];
    if (managedKey) {
      if (managedKey !== rawRef) {
        orderPhotoUrlFilters.push({ url: managedKey });
        deliveryProofFilters.push({ proofPhotoUrl: managedKey });
      }
      orderPhotoUrlFilters.push({ url: { contains: managedKey } });
      deliveryProofFilters.push({ proofPhotoUrl: { contains: managedKey } });
    }

    // 1. Check remaining OrderPhoto records (excluding current photo ID if cleaning OrderPhoto)
    if (typeof (this.prisma.orderPhoto as any).findMany === 'function') {
      const photoCandidates = await (this.prisma.orderPhoto as any).findMany({
        where: {
          ...(excludePhotoId ? { id: { not: excludePhotoId } } : {}),
          OR: orderPhotoUrlFilters,
        },
        select: { id: true, url: true },
      });
      if (Array.isArray(photoCandidates)) {
        if (photoCandidates.some((p: any) => this.referencesSameAsset(p.url, rawRef, managedKey))) {
          return true;
        }
      } else {
        const count = await this.prisma.orderPhoto.count({
          where: {
            url: rawRef,
            ...(excludePhotoId ? { id: { not: excludePhotoId } } : {}),
          },
        });
        if (count > 0) return true;
      }
    } else {
      const count = await this.prisma.orderPhoto.count({
        where: {
          url: rawRef,
          ...(excludePhotoId ? { id: { not: excludePhotoId } } : {}),
        },
      });
      if (count > 0) return true;
    }

    // 2. Check other DeliveryRecord proof references (active/non-expired or other pending orders)
    if (typeof (this.prisma.deliveryRecord as any).findMany === 'function') {
      const deliveryCandidates = await (this.prisma.deliveryRecord as any).findMany({
        where: {
          ...(excludeDeliveryId ? { id: { not: excludeDeliveryId } } : {}),
          ...(excludePhotoId ? { orderId: { not: currentOrderId } } : {}),
          proofPhotoUrl: { not: null },
          AND: [{ OR: deliveryProofFilters }],
        },
        select: { id: true, orderId: true, proofPhotoUrl: true },
      });
      if (Array.isArray(deliveryCandidates)) {
        if (
          deliveryCandidates.some((dr: any) =>
            this.referencesSameAsset(dr.proofPhotoUrl, rawRef, managedKey),
          )
        ) {
          return true;
        }
      } else {
        const count = await this.prisma.deliveryRecord.count({
          where: {
            proofPhotoUrl: rawRef,
            ...(excludeDeliveryId ? { id: { not: excludeDeliveryId } } : {}),
            order: {
              OR: [
                { status: { not: OrderStatus.DELIVERED } },
                { deliveredAt: null },
                { deliveredAt: { gt: cutoffDate } },
              ],
            },
          },
        });
        if (count > 0) return true;
      }
    } else {
      const count = await this.prisma.deliveryRecord.count({
        where: {
          proofPhotoUrl: rawRef,
          ...(excludeDeliveryId ? { id: { not: excludeDeliveryId } } : {}),
          order: {
            OR: [
              { status: { not: OrderStatus.DELIVERED } },
              { deliveredAt: null },
              { deliveredAt: { gt: cutoffDate } },
            ],
          },
        },
      });
      if (count > 0) return true;
    }

    return false;
  }

  /**
   * Run the photo cleanup process across eligible expired orders.
   * Safe to call repeatedly and concurrently (guarded by in-memory lock and pg advisory lock).
   */
  async cleanupExpiredPhotos(options?: PhotoCleanupOptions): Promise<PhotoCleanupResult> {
    const result: PhotoCleanupResult = {
      processedOrders: 0,
      photosExamined: 0,
      photosDeleted: 0,
      storageFilesDeleted: 0,
      storageFilesRetainedShared: 0,
      deliveryProofsCleared: 0,
      failures: 0,
      errors: [],
    };

    if (this.isRunning) {
      this.logger.warn('Photo cleanup is already running locally; skipping concurrent execution');
      return result;
    }

    // Distributed multi-instance coordination via PostgreSQL advisory lock
    const ADVISORY_LOCK_ID = 84729103;
    let hasDbAdvisoryLock = false;

    try {
      if (typeof (this.prisma as any).$queryRawUnsafe === 'function') {
        const lockRes = await (this.prisma as any).$queryRawUnsafe(
          `SELECT pg_try_advisory_lock(${ADVISORY_LOCK_ID}) as locked`,
        );
        if (lockRes && lockRes[0] && lockRes[0].locked === false) {
          this.logger.warn(
            'Another backend replica is currently running photo retention cleanup (pg advisory lock active); skipping',
          );
          return result;
        }
        if (lockRes && lockRes[0] && lockRes[0].locked === true) {
          hasDbAdvisoryLock = true;
        }
      }
    } catch {
      // Non-Postgres fallback or unit-test environments without raw SQL mocks
    }

    this.isRunning = true;
    try {
      const retentionDays = options?.retentionDays ?? DEFAULT_PHOTO_RETENTION_DAYS;
      const batchSize = options?.batchSize ?? DEFAULT_CLEANUP_BATCH_SIZE;
      const now = options?.now ?? new Date();

      const cutoffDate = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000);

      this.logger.log(
        `Starting photo cleanup run. Cutoff delivery date: ${cutoffDate.toISOString()} (retention: ${retentionDays} days)`,
      );

      // Find delivered orders past the retention cutoff that have photos OR delivery proof photos
      const eligibleOrders = await this.prisma.order.findMany({
        where: {
          status: OrderStatus.DELIVERED,
          deliveredAt: {
            not: null,
            lte: cutoffDate,
          },
          OR: [
            { photos: { some: {} } },
            { deliveryRecords: { some: { proofPhotoUrl: { not: null } } } },
          ],
          ...(options?.storeId ? { storeId: options.storeId } : {}),
        },
        include: {
          photos: true,
          items: {
            select: { itemStatus: true },
          },
          deliveryRecords: {
            select: { id: true, proofPhotoUrl: true },
          },
        },
        orderBy: { deliveredAt: 'asc' },
        take: batchSize,
      });

      result.processedOrders = eligibleOrders.length;

      for (const order of eligibleOrders) {
        // Enforce partial-delivery check
        if (!this.isOrderPhotoExpired(order, retentionDays, now)) {
          continue;
        }

        const orderDeliveryRecords = order.deliveryRecords || [];

        // 1. Clean OrderPhoto records (and matching delivery proof URLs resolved cleanly)
        for (const photo of order.photos || []) {
          result.photosExamined++;

          try {
            const managedKey = resolveManagedStorageKey(this.storage, photo.url);
            const isShared = await this.hasOtherAssetReferences({
              rawRef: photo.url,
              managedKey,
              excludePhotoId: photo.id,
              currentOrderId: order.id,
              cutoffDate,
            });

            if (!isShared && (managedKey !== null || !photo.url.startsWith('http'))) {
              const deleteTarget = managedKey ?? photo.url;
              try {
                await this.storage.delete(deleteTarget);
                result.storageFilesDeleted++;
              } catch (storageError) {
                // Keep DB metadata intact so the next cleanup run can retry safely
                this.logger.error(
                  `Storage deletion failed for photo ${photo.id} (${photo.url}); keeping metadata for retry`,
                  storageError instanceof Error ? storageError.stack : undefined,
                );
                result.failures++;
                result.errors.push(`Storage deletion failed for ${photo.id}`);
                continue;
              }
            } else {
              result.storageFilesRetainedShared++;
              this.logger.log(
                `Photo ${photo.id} storage file retained (${isShared ? 'shared reference' : 'external URL'}): ${photo.url}`,
              );
            }

            // Remove database metadata record
            await this.prisma.orderPhoto.delete({
              where: { id: photo.id },
            });
            result.photosDeleted++;

            // Clean up proofPhotoUrl references on this order matching the same underlying asset
            const matchingDeliveries = orderDeliveryRecords.filter((dr) =>
              this.referencesSameAsset(dr.proofPhotoUrl, photo.url, managedKey),
            );
            for (const dr of matchingDeliveries) {
              await this.prisma.deliveryRecord.update({
                where: { id: dr.id },
                data: { proofPhotoUrl: null },
              });
              dr.proofPhotoUrl = null;
              result.deliveryProofsCleared = (result.deliveryProofsCleared || 0) + 1;
            }
          } catch (itemErr: any) {
            result.failures++;
            const msg = `Failed to process photo cleanup for photo ${photo.id}: ${itemErr.message}`;
            result.errors.push(msg);
            this.logger.error(msg, itemErr.stack);
          }
        }

        // 2. Clean remaining expired DeliveryRecord.proofPhotoUrl references (including proof-only orders)
        for (const dr of orderDeliveryRecords) {
          if (!dr.proofPhotoUrl) continue;

          result.photosExamined++;
          try {
            const proofRef = dr.proofPhotoUrl;
            const managedKey = resolveManagedStorageKey(this.storage, proofRef);
            const isShared = await this.hasOtherAssetReferences({
              rawRef: proofRef,
              managedKey,
              excludeDeliveryId: dr.id,
              currentOrderId: order.id,
              cutoffDate,
            });

            if (managedKey !== null) {
              if (!isShared) {
                try {
                  await this.storage.delete(managedKey);
                  result.storageFilesDeleted++;
                } catch (storageError) {
                  // Keep proofPhotoUrl intact in DB so the next cleanup run retries safely
                  this.logger.error(
                    `Storage deletion failed for delivery proof ${dr.id} (${proofRef}); keeping DB reference for retry`,
                    storageError instanceof Error ? storageError.stack : undefined,
                  );
                  result.failures++;
                  result.errors.push(`Storage deletion failed for delivery ${dr.id}`);
                  continue;
                }
              } else {
                result.storageFilesRetainedShared++;
                this.logger.log(
                  `Delivery proof ${dr.id} storage file retained because asset is still referenced elsewhere (${managedKey})`,
                );
              }
            } else {
              // External/public URL not hosted inside our managed bucket/upload dir:
              // never call storage delete on unmanaged domains; safely clear expired DB pointer.
              this.logger.log(
                `Clearing unmanaged/external expired delivery proof URL on delivery ${dr.id}: ${proofRef}`,
              );
            }

            await this.prisma.deliveryRecord.update({
              where: { id: dr.id },
              data: { proofPhotoUrl: null },
            });
            dr.proofPhotoUrl = null;
            result.photosDeleted++;
            result.deliveryProofsCleared = (result.deliveryProofsCleared || 0) + 1;
          } catch (drErr: any) {
            result.failures++;
            const msg = `Failed to process proof photo cleanup for delivery ${dr.id}: ${drErr.message}`;
            result.errors.push(msg);
            this.logger.error(msg, drErr.stack);
          }
        }
      }

      this.logger.log(
        `Photo cleanup completed: ${result.processedOrders} orders processed, ${result.photosDeleted} records cleaned (${result.storageFilesDeleted} storage files deleted, ${result.storageFilesRetainedShared} retained/shared, ${result.deliveryProofsCleared || 0} delivery proofs cleared, ${result.failures} failures)`,
      );

      return result;
    } finally {
      if (hasDbAdvisoryLock) {
        try {
          await (this.prisma as any).$queryRawUnsafe(
            `SELECT pg_advisory_unlock(${ADVISORY_LOCK_ID})`,
          );
        } catch {
          // Best-effort unlock
        }
      }
      this.isRunning = false;
    }
  }
}
