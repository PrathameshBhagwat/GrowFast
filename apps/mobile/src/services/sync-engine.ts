import { QueryClient } from '@tanstack/react-query';
import { apiClient, ApiError } from '../api/client';
import { getDraft, saveDraft, listDrafts, updateDraftSyncStatus, OrderDraft } from '../db/drafts';
import {
  getPhotosForDraft,
  getPhotosReadyForUpload,
  linkPhotosToOrder,
  updatePhotoSyncStatus,
  checkFileExists,
  deletePhoto,
  PendingPhoto,
} from '../db/photos';
import { getAuthToken } from '../storage/secure-store';
import {
  MobilePhotoRetentionRunResult,
  runAutomaticMobilePhotoCleanup,
} from './photo-retention.service';

export interface SyncEngineOptions {
  queryClient?: QueryClient;
  onAuthExpired?: () => void;
  baseDelayMs?: number;
  maxDelayMs?: number;
  runRetentionCleanup?: (options?: {
    excludeOrderIds?: ReadonlySet<string>;
  }) => Promise<MobilePhotoRetentionRunResult>;
}

export class SyncEngine {
  private activeLocks = new Set<string>();
  private activePhotoLocks = new Set<string>();
  private queryClient?: QueryClient;
  private onAuthExpired?: () => void;
  private baseDelayMs: number;
  private maxDelayMs: number;
  private runRetentionCleanup: (options?: {
    excludeOrderIds?: ReadonlySet<string>;
  }) => Promise<MobilePhotoRetentionRunResult>;

  constructor(options?: SyncEngineOptions) {
    this.queryClient = options?.queryClient;
    this.onAuthExpired = options?.onAuthExpired;
    this.baseDelayMs = options?.baseDelayMs ?? 1000;
    this.maxDelayMs = options?.maxDelayMs ?? 60000;
    this.runRetentionCleanup =
      options?.runRetentionCleanup ?? ((opts) => runAutomaticMobilePhotoCleanup(opts));
  }

  /**
   * Calculate bounded exponential backoff with jitter
   */
  public calculateBackoff(attempt: number): number {
    const exponential = this.baseDelayMs * Math.pow(2, Math.max(0, attempt));
    const capped = Math.min(this.maxDelayMs, exponential);
    const jitter = Math.floor(Math.random() * 500);
    return capped + jitter;
  }

  /**
   * Check if a draft is currently locked in an active sync process
   */
  public isLocked(clientDraftId: string): boolean {
    return this.activeLocks.has(clientDraftId);
  }

  /**
   * Synchronize a specific draft by clientDraftId
   */
  public async syncDraft(clientDraftId: string): Promise<{
    success: boolean;
    orderId?: string;
    orderNumber?: string;
    error?: string;
    statusCode?: number;
    isConflict?: boolean;
    recovered?: boolean;
    photoSync?: { uploaded: number; failed: number };
  }> {
    // 1. Concurrency control: atomically acquire lock
    if (this.activeLocks.has(clientDraftId)) {
      return { success: false, error: 'Draft is already being synchronized' };
    }
    this.activeLocks.add(clientDraftId);

    try {
      const draft = await getDraft(clientDraftId);
      if (!draft) {
        return { success: false, error: 'Draft not found' };
      }

      if (draft.syncStatus === 'SYNCED') {
        return {
          success: true,
          orderId: draft.serverOrderId || undefined,
          orderNumber: draft.serverOrderNumber || undefined,
        };
      }
      // 2. Mark SYNCING state in SQLite
      await updateDraftSyncStatus(clientDraftId, 'SYNCING');

      // 3. Verify authentication token
      const token = await getAuthToken();
      if (!token) {
        await updateDraftSyncStatus(clientDraftId, 'FAILED_RETRYABLE', {
          error: 'Authentication required. Please log in.',
          incrementRetry: true,
        });
        this.onAuthExpired?.();
        return { success: false, error: 'Authentication required' };
      }

      // 4. Pre-check idempotency recovery: check if backend already committed this draft.
      // A pre-check query for an existing draft ID is only meaningful if:
      // - The client is recovering from an interrupted sync.
      // - The draft was previously attempted and failed with a network error.
      // - The client is checking whether an ambiguous timeout already succeeded on the server.
      // For a freshly created local draft that has never touched the network, a lookup by draft ID will always return 404.
      let serverOrder: any = null;
      const isRetryOrRecovery =
        draft.retryCount > 0 ||
        Boolean(draft.lastSyncAttemptAt) ||
        draft.syncStatus === 'FAILED_RETRYABLE' ||
        draft.syncStatus === 'SYNCING';

      if (isRetryOrRecovery) {
        try {
          const existing = await apiClient.orders.getByDraftId(clientDraftId, draft.storeId);
          if (existing && existing.id) {
            serverOrder = existing;
          }
        } catch (checkErr: any) {
          // If 404 or not found, proceed to normal creation
          if (checkErr instanceof ApiError && checkErr.statusCode === 404) {
            // Expected: order does not exist on server yet
          } else if (checkErr instanceof ApiError && checkErr.statusCode === 401) {
            await updateDraftSyncStatus(clientDraftId, 'FAILED_RETRYABLE', {
              error: 'Session expired. Please log in again.',
              incrementRetry: true,
            });
            this.onAuthExpired?.();
            return { success: false, error: 'Session expired' };
          }
        }
      }

      // 4.5 Resolve customer if created offline with temporary ID
      const isTemporaryCustomerId = (id?: string | null): boolean => {
        if (!id) return true;
        const lower = id.trim().toLowerCase();
        return (
          lower === 'cust-offline-temp' ||
          lower.startsWith('temp-') ||
          lower.startsWith('cust-temp') ||
          lower.startsWith('offline-temp')
        );
      };

      const needsCustomerResolution =
        isTemporaryCustomerId(draft.payload.customerId) || isTemporaryCustomerId(draft.customerId);

      if (needsCustomerResolution) {
        let resolutionError: string | null = null;
        if (draft.customerPhone) {
          try {
            const cleanPhone = draft.customerPhone.trim();
            const searchRes = await apiClient.customers.search(cleanPhone, 1, 5, draft.storeId);
            const matched = searchRes.data?.find(
              (c) => c.phone.replace(/\D/g, '') === cleanPhone.replace(/\D/g, ''),
            );
            if (matched && matched.id) {
              draft.payload.customerId = matched.id;
              draft.customerId = matched.id;
              await updateDraftSyncStatus(clientDraftId, 'SYNCING', {
                customerId: matched.id,
                payload: draft.payload,
              });
            } else if (draft.customerName) {
              const oc = draft.offlineCustomer;
              const created = await apiClient.customers.create(
                {
                  name: (oc?.name || draft.customerName).trim(),
                  phone: cleanPhone,
                  ...(oc?.address?.trim() ? { address: oc.address.trim() } : {}),
                  ...(oc?.pincode?.trim() ? { pincode: oc.pincode.trim() } : {}),
                  // Never infer consent: strictly preserve explicit opt-ins captured offline
                  whatsappOptIn: oc?.whatsappOptIn === true,
                  whatsappMarketingOptIn: oc?.whatsappMarketingOptIn === true,
                },
                draft.storeId,
              );
              if (created && created.id) {
                draft.payload.customerId = created.id;
                draft.customerId = created.id;
                await updateDraftSyncStatus(clientDraftId, 'SYNCING', {
                  customerId: created.id,
                  payload: draft.payload,
                });
              } else {
                resolutionError = 'Failed to create customer on server';
              }
            } else {
              resolutionError = 'Customer name is missing for new customer registration';
            }
          } catch (custErr: any) {
            resolutionError = custErr.message || 'Failed to resolve customer with server';
          }
        } else {
          resolutionError = 'Customer phone number is missing for offline resolution';
        }

        // CRITICAL GUARD: Never submit order with unresolved temporary customer ID
        if (isTemporaryCustomerId(draft.payload.customerId) && !serverOrder) {
          const failMsg = `Customer resolution failed: ${resolutionError || 'Unresolved temporary customer'}`;
          await updateDraftSyncStatus(clientDraftId, 'FAILED_RETRYABLE', {
            error: failMsg,
            incrementRetry: true,
          });
          return {
            success: false,
            error: failMsg,
          };
        }
      }

      // 5. If not already recovered, submit order payload
      let isRecovered = false;
      if (!serverOrder) {
        try {
          serverOrder = await apiClient.orders.create(
            {
              ...draft.payload,
              clientDraftId,
            },
            draft.storeId,
          );
        } catch (createErr: any) {
          if (createErr instanceof ApiError) {
            // 409 Conflict: payload hash mismatch or duplicate draft conflict
            if (createErr.statusCode === 409) {
              await updateDraftSyncStatus(clientDraftId, 'CONFLICT', {
                conflict: createErr.message || 'Server reported conflict on draft submission.',
              });
              return {
                success: false,
                error: createErr.message,
                statusCode: 409,
                isConflict: true,
              };
            }

            // 401 Unauthorized
            if (createErr.statusCode === 401) {
              await updateDraftSyncStatus(clientDraftId, 'FAILED_RETRYABLE', {
                error: 'Authentication expired.',
                incrementRetry: true,
              });
              this.onAuthExpired?.();
              return {
                success: false,
                error: 'Authentication expired',
                statusCode: 401,
              };
            }

            // 400 / 403 / 422 deterministic client/domain rejection: do not probe recovery endpoint
            if (
              createErr.statusCode === 400 ||
              createErr.statusCode === 403 ||
              createErr.statusCode === 422
            ) {
              const errMsg = createErr.message || 'Order validation rejected by server.';
              await updateDraftSyncStatus(clientDraftId, 'DRAFT', {
                error: errMsg,
              });
              return {
                success: false,
                error: errMsg,
                statusCode: createErr.statusCode,
              };
            }
          }

          // In case of timeout or network glitch during POST, attempt recovery lookup!
          try {
            const recovered = await apiClient.orders.getByDraftId(clientDraftId, draft.storeId);
            if (recovered && recovered.id) {
              serverOrder = recovered;
              isRecovered = true;
            }
          } catch {
            // Recovery failed; genuine network failure
          }

          if (!serverOrder) {
            const errorMsg = createErr.message || 'Network request failed';
            await updateDraftSyncStatus(clientDraftId, 'FAILED_RETRYABLE', {
              error: errorMsg,
              incrementRetry: true,
            });
            return {
              success: false,
              error: errorMsg,
              statusCode:
                typeof createErr?.statusCode === 'number' ? createErr.statusCode : undefined,
            };
          }
        }
      } else {
        isRecovered = true;
      }

      // 6. Order successfully committed or recovered
      await updateDraftSyncStatus(clientDraftId, 'SYNCED', {
        serverOrderId: serverOrder.id,
        serverOrderNumber: serverOrder.orderNumber,
        customerId: draft.customerId || undefined,
        payload: draft.payload,
      });

      // Link any pending photos to this server order ID
      await linkPhotosToOrder(clientDraftId, serverOrder.id);

      // Upload pending draft photos against real backend order/physicalGarment IDs before reporting completion
      let photoSync: { uploaded: number; failed: number } | undefined;
      try {
        photoSync = await this.syncPhotosForDraft(clientDraftId, serverOrder.id, serverOrder);
      } catch (photoErr: any) {
        console.warn('Draft photo sync warning:', photoErr?.message || photoErr);
      }

      // Invalidate queries in TanStack Query after order & photo persistence settles
      if (this.queryClient) {
        this.queryClient.invalidateQueries({ queryKey: ['orders'] });
        this.queryClient.invalidateQueries({ queryKey: ['drafts'] });
      }

      return {
        success: true,
        orderId: serverOrder.id,
        orderNumber: serverOrder.orderNumber,
        recovered: isRecovered,
        photoSync,
      };
    } finally {
      this.activeLocks.delete(clientDraftId);
    }
  }

  /**
   * Synchronize all queued and eligible failed drafts, then run automatic
   * 10-day local photo retention cleanup for previously synced orders.
   */
  public async syncAllPending(storeId?: string): Promise<{
    processed: number;
    succeeded: number;
    failed: number;
    photoCleanup?: MobilePhotoRetentionRunResult;
  }> {
    const drafts = await listDrafts({ storeId });
    const eligible = drafts.filter(
      (d) => d.syncStatus === 'QUEUED' || d.syncStatus === 'FAILED_RETRYABLE',
    );

    let succeeded = 0;
    let failed = 0;
    const newlySyncedOrderIds = new Set<string>();

    for (const draft of eligible) {
      const result = await this.syncDraft(draft.clientDraftId);
      if (result.success) {
        succeeded++;
        if (result.orderId) {
          newlySyncedOrderIds.add(result.orderId);
        }
      } else {
        failed++;
      }
    }

    try {
      const strandedResult = await this.syncPendingOrderPhotos(storeId);
      for (const orderId of strandedResult.uploadedOrderIds) {
        newlySyncedOrderIds.add(orderId);
      }
    } catch {
      // Never block syncAllPending on stranded photo pass errors
    }

    let photoCleanup: MobilePhotoRetentionRunResult | undefined;
    try {
      photoCleanup = await this.runRetentionCleanup({
        excludeOrderIds: newlySyncedOrderIds,
      });
    } catch {
      // Never fail synchronization when local retention cleanup encounters an error
    }

    return {
      processed: eligible.length,
      succeeded,
      failed,
      photoCleanup,
    };
  }

  /**
   * Retry any still-pending/failed photos already linked to confirmed server orders
   * (including orders whose draft status already transitioned to SYNCED).
   */
  public async syncPendingOrderPhotos(storeId?: string): Promise<{
    uploaded: number;
    failed: number;
    uploadedOrderIds: string[];
  }> {
    const token = await getAuthToken();
    if (!token) {
      return { uploaded: 0, failed: 0, uploadedOrderIds: [] };
    }

    const readyPhotos = await getPhotosReadyForUpload();
    if (readyPhotos.length === 0) {
      return { uploaded: 0, failed: 0, uploadedOrderIds: [] };
    }

    const pairs = new Map<string, string>();
    for (const photo of readyPhotos) {
      if (!photo.serverOrderId || !photo.clientDraftId) continue;
      if (this.activeLocks.has(photo.clientDraftId)) continue;
      if (!pairs.has(photo.clientDraftId)) {
        pairs.set(photo.clientDraftId, photo.serverOrderId);
      }
    }

    let totalUploaded = 0;
    let totalFailed = 0;
    const uploadedOrderIds = new Set<string>();

    for (const [clientDraftId, serverOrderId] of pairs.entries()) {
      const draft = await getDraft(clientDraftId).catch(() => null);
      if (!draft || draft.syncStatus !== 'SYNCED') continue;
      if (storeId && draft.storeId && draft.storeId !== storeId) continue;
      const res = await this.syncPhotosForDraft(clientDraftId, serverOrderId);
      totalUploaded += res.uploaded;
      totalFailed += res.failed;
      if (res.uploaded > 0) {
        uploadedOrderIds.add(serverOrderId);
      }
    }

    if (totalUploaded > 0 && this.queryClient) {
      this.queryClient.invalidateQueries({ queryKey: ['orders'] });
    }

    return {
      uploaded: totalUploaded,
      failed: totalFailed,
      uploadedOrderIds: Array.from(uploadedOrderIds),
    };
  }

  /**
   * Synchronize any stranded pending/failed draft photos linked to a specific confirmed order ID.
   */
  public async syncPendingPhotosForOrder(
    serverOrderId: string,
    knownServerOrder?: any,
  ): Promise<{ uploaded: number; failed: number }> {
    const token = await getAuthToken();
    if (!token || !serverOrderId) {
      return { uploaded: 0, failed: 0 };
    }

    const readyPhotos = await getPhotosReadyForUpload();
    const draftIds = Array.from(
      new Set(
        readyPhotos
          .filter((p) => p.serverOrderId === serverOrderId && p.clientDraftId)
          .map((p) => p.clientDraftId),
      ),
    );

    if (draftIds.length === 0) {
      return { uploaded: 0, failed: 0 };
    }

    let uploaded = 0;
    let failed = 0;
    for (const draftId of draftIds) {
      if (this.activeLocks.has(draftId)) continue;
      const res = await this.syncPhotosForDraft(draftId, serverOrderId, knownServerOrder);
      uploaded += res.uploaded;
      failed += res.failed;
    }

    return { uploaded, failed };
  }

  private resolveServerTargetsForPhoto(
    photo: PendingPhoto,
    serverOrder: any,
  ): { orderItemId?: string; physicalGarmentId?: string } {
    if (!serverOrder?.items || !Array.isArray(serverOrder.items)) {
      return {
        orderItemId: photo.orderItemId || undefined,
        physicalGarmentId: undefined,
      };
    }

    // Priority 1: Direct lookup across ALL items by stable physicalGarment ID (`photo.pieceId`)
    if (photo.pieceId) {
      for (const item of serverOrder.items) {
        const directPg = item.physicalGarments?.find((pg: any) => pg.id === photo.pieceId);
        if (directPg) {
          return {
            orderItemId: item.id,
            physicalGarmentId: directPg.id,
          };
        }
      }
    }

    // Priority 2: Match orderItem by item ID, catalog ID/name, or sole-item fallback
    let matchedItem = photo.orderItemId
      ? serverOrder.items.find((it: any) => it.id === photo.orderItemId)
      : undefined;

    if (!matchedItem) {
      matchedItem = serverOrder.items.find(
        (it: any) =>
          (it.garmentCatalogId && it.garmentCatalogId === photo.garmentId) ||
          (it.garmentName &&
            (it.garmentName === photo.garmentId ||
              it.garmentName.toLowerCase() === (photo.garmentId || '').toLowerCase())),
      );
    }

    if (!matchedItem && serverOrder.items.length === 1) {
      matchedItem = serverOrder.items[0];
    }

    if (!matchedItem) {
      return {
        orderItemId: photo.orderItemId || undefined,
        physicalGarmentId: undefined,
      };
    }

    const orderItemId: string = matchedItem.id;
    const pgs = Array.isArray(matchedItem.physicalGarments) ? matchedItem.physicalGarments : [];
    const targetUnit = photo.unitNumber || 1;

    let matchedPg = photo.pieceId ? pgs.find((pg: any) => pg.id === photo.pieceId) : undefined;

    if (!matchedPg) {
      matchedPg = pgs.find((pg: any) => pg.unitNumber === targetUnit);
    }

    if (!matchedPg && photo.unitNumber == null && pgs.length === 1) {
      matchedPg = pgs[0];
    }

    if (pgs.length > 0 && !matchedPg) {
      throw new Error(
        `Could not associate photo with physical garment #${targetUnit} on order item ${orderItemId}.`,
      );
    }

    return {
      orderItemId,
      physicalGarmentId: matchedPg?.id,
    };
  }

  private async uploadPhotoWithTransientRetry(params: {
    uri: string;
    orderId: string;
    orderItemId?: string;
    photoType: string;
    physicalGarmentId?: string;
    branchStoreId?: string;
  }) {
    const isDeterministicHttpError = (err: any) =>
      err instanceof ApiError &&
      err.statusCode >= 400 &&
      err.statusCode < 500 &&
      err.statusCode !== 408 &&
      err.statusCode !== 429;

    try {
      return await apiClient.photos.upload(params);
    } catch (firstErr: any) {
      if (isDeterministicHttpError(firstErr)) {
        throw firstErr;
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
      return await apiClient.photos.upload(params);
    }
  }

  /**
   * Upload pending photos for a synced draft
   */
  public async syncPhotosForDraft(
    clientDraftId: string,
    serverOrderId: string,
    knownServerOrder?: any,
  ): Promise<{ uploaded: number; failed: number }> {
    const photos = await getPhotosForDraft(clientDraftId);
    const pendingPhotos = photos.filter(
      (p) => p.syncStatus === 'PENDING' || p.syncStatus === 'FAILED',
    );

    if (pendingPhotos.length === 0) {
      return { uploaded: 0, failed: 0 };
    }

    // Reconnection safety check: verify order is not already expired under the 10-day retention rule
    let serverOrder: any =
      knownServerOrder && Array.isArray(knownServerOrder.items) ? knownServerOrder : null;
    try {
      if (!serverOrder) {
        serverOrder = await apiClient.orders.getById(serverOrderId);
      }
      if (serverOrder && serverOrder.status === 'DELIVERED' && serverOrder.deliveredAt) {
        const deliveredDate = new Date(serverOrder.deliveredAt);
        const isExpired = Date.now() - deliveredDate.getTime() >= 10 * 24 * 60 * 60 * 1000;
        if (isExpired) {
          // Retention expired while device was offline.
          // Clean up local files and prevent upload to server.
          for (const photo of pendingPhotos) {
            await deletePhoto(photo.id);
          }
          return { uploaded: 0, failed: 0 };
        }
      }
    } catch {
      // If order lookup fails, proceed with normal upload
    }

    const fallbackDraft = !serverOrder?.storeId
      ? await getDraft(clientDraftId).catch(() => null)
      : null;
    const branchStoreId: string | undefined =
      serverOrder?.storeId || fallbackDraft?.storeId || undefined;

    let uploaded = 0;
    let failed = 0;

    for (const photo of pendingPhotos) {
      if (this.activePhotoLocks.has(photo.id)) continue;
      this.activePhotoLocks.add(photo.id);

      try {
        // Verify local file exists before attempting upload
        const exists = await checkFileExists(photo.localFileUri);
        if (!exists) {
          await updatePhotoSyncStatus(photo.id, 'FILE_MISSING', {
            error: 'Local photo file is missing on device storage.',
          });
          failed++;
          continue;
        }

        await updatePhotoSyncStatus(photo.id, 'UPLOADING');

        const { orderItemId, physicalGarmentId } = this.resolveServerTargetsForPhoto(
          photo,
          serverOrder,
        );

        const uploadResult = await this.uploadPhotoWithTransientRetry({
          uri: photo.localFileUri,
          orderId: serverOrderId,
          orderItemId,
          photoType: photo.photoType,
          physicalGarmentId,
          branchStoreId,
        });

        await updatePhotoSyncStatus(photo.id, 'UPLOADED', {
          serverPhotoId: uploadResult?.id,
        });
        uploaded++;
      } catch (err: any) {
        await updatePhotoSyncStatus(photo.id, 'FAILED', {
          error: err.message || 'Photo upload failed',
          incrementRetry: true,
        });
        failed++;
      } finally {
        this.activePhotoLocks.delete(photo.id);
      }
    }

    return { uploaded, failed };
  }
}

export const syncEngine = new SyncEngine();
