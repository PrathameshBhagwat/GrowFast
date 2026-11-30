import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { MockSQLiteDatabase } from './mock-sqlite';
import { setDatabaseInstance, MIGRATIONS } from '../db/sqlite';
import { saveDraft, generateUUID } from '../db/drafts';
import {
  savePhotoLocally,
  getPhotosForDraft,
  linkPhotosToOrder,
  getPhotosReadyForUpload,
  updatePhotoSyncStatus,
  setFileExistsInTest,
  checkFileExists,
  cleanupExpiredMobilePhotos,
  PendingPhoto,
} from '../db/photos';
import { SyncEngine } from '../services/sync-engine';
import { MobilePhotoRetentionManager } from '../services/photo-retention.service';
import { apiClient } from '../api/client';
import { saveAuthToken } from '../storage/secure-store';
import { ItemStatus, OrderStatus, PhotoType, PickupType } from '@growfast/shared-types';

describe('GrowFast Mobile — 10-Day Photo Retention & Managed Storage Cleanup', () => {
  let mockDb: MockSQLiteDatabase;

  beforeEach(async () => {
    mockDb = new MockSQLiteDatabase();
    setDatabaseInstance(mockDb as any);

    for (const m of MIGRATIONS) {
      await m.up(mockDb as any);
    }

    await saveAuthToken('test-valid-jwt-token');
  });

  const fixedNow = new Date('2026-10-25T12:00:00.000Z');

  // ── Test 15: Expired cached photo is removed after synchronization ────
  it('15. Expired cached photo is removed after synchronization', async () => {
    const draftId = generateUUID();
    const serverOrderId = 'server-order-expired-15';
    const fakeUri = 'file:///app_storage/growfast_photos/photo-exp-15.jpg';
    setFileExistsInTest(fakeUri, true);

    // Save photo and link to server order
    await savePhotoLocally({
      clientDraftId: draftId,
      sourceUri: fakeUri,
      photoType: PhotoType.FRONT,
    });
    await linkPhotosToOrder(draftId, serverOrderId);

    // Simulate photo was previously synced
    const photos = await getPhotosForDraft(draftId);
    assert.strictEqual(photos.length, 1);
    await updatePhotoSyncStatus(photos[0].id, 'UPLOADED', { serverPhotoId: 'srv-p1' });

    // Order delivered 15 days ago (expired under 10-day retention)
    const deliveredOrders = new Map<string, string>([[serverOrderId, '2026-10-10T12:00:00.000Z']]);

    const result = await cleanupExpiredMobilePhotos({
      deliveredOrders,
      now: fixedNow,
    });

    assert.strictEqual(result.cleanedCount, 1);
    assert.strictEqual(result.filesDeleted, 1);

    // Verify local file deleted from managed storage
    const fileStillExists = await checkFileExists(fakeUri);
    assert.strictEqual(fileStillExists, false);

    // Verify SQLite record removed
    const remainingPhotos = await getPhotosForDraft(draftId);
    assert.strictEqual(remainingPhotos.length, 0);
  });

  // ── Test 16: Active-order photos remain available ─────────────────────
  it('16. Active-order photos remain available (not expired)', async () => {
    const draftId = generateUUID();
    const serverOrderId = 'server-order-active-16';
    const fakeUri = 'file:///app_storage/growfast_photos/photo-active-16.jpg';
    setFileExistsInTest(fakeUri, true);

    await savePhotoLocally({
      clientDraftId: draftId,
      sourceUri: fakeUri,
      photoType: PhotoType.FRONT,
    });
    await linkPhotosToOrder(draftId, serverOrderId);

    // Delivered only 3 days ago (not expired)
    const deliveredOrders = new Map<string, string>([[serverOrderId, '2026-10-22T12:00:00.000Z']]);

    const result = await cleanupExpiredMobilePhotos({
      deliveredOrders,
      now: fixedNow,
    });

    assert.strictEqual(result.cleanedCount, 0);
    assert.strictEqual(result.skippedActiveCount, 1);

    // File and SQLite record preserved
    assert.strictEqual(await checkFileExists(fakeUri), true);
    const photos = await getPhotosForDraft(draftId);
    assert.strictEqual(photos.length, 1);
  });

  // ── Test 17: Offline drafts and pending uploads are handled safely ────
  it('17. Offline drafts and pending uploads are handled safely without being prematurely deleted', async () => {
    const draftId = generateUUID();
    const fakeUri = 'file:///app_storage/growfast_photos/photo-draft-17.jpg';
    setFileExistsInTest(fakeUri, true);

    // Draft created offline, serverOrderId is null
    await savePhotoLocally({
      clientDraftId: draftId,
      sourceUri: fakeUri,
      photoType: PhotoType.FRONT,
    });

    const result = await cleanupExpiredMobilePhotos({
      now: fixedNow,
    });

    assert.strictEqual(result.cleanedCount, 0);
    assert.strictEqual(result.skippedActiveCount, 1);

    // Draft photo remains available
    assert.strictEqual(await checkFileExists(fakeUri), true);
    const photos = await getPhotosForDraft(draftId);
    assert.strictEqual(photos.length, 1);
  });

  // ── Test 18: An expired photo is not uploaded again after reconnection ─
  it('18. An expired photo is not uploaded again after reconnection', async () => {
    const draftId = generateUUID();
    const serverOrderId = 'server-order-18';
    const fakeUri = 'file:///app_storage/growfast_photos/photo-reconnect-18.jpg';
    setFileExistsInTest(fakeUri, true);

    await savePhotoLocally({
      clientDraftId: draftId,
      sourceUri: fakeUri,
      photoType: PhotoType.FRONT,
    });
    await linkPhotosToOrder(draftId, serverOrderId);

    let uploadCalled = false;
    // Mock apiClient
    apiClient.orders.getById = async (orderId: string): Promise<any> => {
      assert.strictEqual(orderId, serverOrderId);
      return {
        id: serverOrderId,
        status: 'DELIVERED',
        deliveredAt: '2026-10-10T12:00:00.000Z', // 15 days ago -> expired!
      };
    };

    apiClient.photos.upload = async () => {
      uploadCalled = true;
      return { id: 'p1', url: 'http://example.com/p1.jpg' };
    };

    const syncEngine = new SyncEngine();
    const syncResult = await syncEngine.syncPhotosForDraft(draftId, serverOrderId);

    // Verify upload was NOT called because photo is expired
    assert.strictEqual(uploadCalled, false);
    assert.strictEqual(syncResult.uploaded, 0);

    // Verify photo was cleaned up from local storage upon detecting expiration
    const remainingPhotos = await getPhotosForDraft(draftId);
    assert.strictEqual(remainingPhotos.length, 0);
    assert.strictEqual(await checkFileExists(fakeUri), false);
  });

  // ── Test 19: App restart does not restore deleted managed photo ───────
  it('19. App restart does not restore a deleted managed photo from stale metadata', async () => {
    const draftId = generateUUID();
    const serverOrderId = 'server-order-19';
    const fakeUri = 'file:///app_storage/growfast_photos/photo-restart-19.jpg';
    setFileExistsInTest(fakeUri, true);

    await savePhotoLocally({
      clientDraftId: draftId,
      sourceUri: fakeUri,
      photoType: PhotoType.FRONT,
    });
    await linkPhotosToOrder(draftId, serverOrderId);

    // Run cleanup
    await cleanupExpiredMobilePhotos({
      expiredOrderIds: [serverOrderId],
      now: fixedNow,
    });

    // Simulate app restart by querying SQLite anew
    const photosAfterRestart = await getPhotosForDraft(draftId);
    assert.strictEqual(photosAfterRestart.length, 0);

    const readyForUpload = await getPhotosReadyForUpload();
    assert.strictEqual(readyForUpload.length, 0);

    assert.strictEqual(await checkFileExists(fakeUri), false);
  });

  // ── Test 20: Cleanup does not erase unrelated cached data ─────────────
  it('20. Cleanup does not erase unrelated cached data or photos of other active orders', async () => {
    const activeDraftId = generateUUID();
    const activeServerOrderId = 'server-order-active-20';
    const activeUri = 'file:///app_storage/growfast_photos/active-photo-20.jpg';
    setFileExistsInTest(activeUri, true);

    const expiredDraftId = generateUUID();
    const expiredServerOrderId = 'server-order-expired-20';
    const expiredUri = 'file:///app_storage/growfast_photos/expired-photo-20.jpg';
    setFileExistsInTest(expiredUri, true);

    // Save both photos
    await savePhotoLocally({
      clientDraftId: activeDraftId,
      sourceUri: activeUri,
    });
    await linkPhotosToOrder(activeDraftId, activeServerOrderId);

    await savePhotoLocally({
      clientDraftId: expiredDraftId,
      sourceUri: expiredUri,
    });
    await linkPhotosToOrder(expiredDraftId, expiredServerOrderId);

    // Run cleanup targeting only the expired order
    const result = await cleanupExpiredMobilePhotos({
      expiredOrderIds: [expiredServerOrderId],
      now: fixedNow,
    });

    assert.strictEqual(result.cleanedCount, 1);

    // Expired photo is gone
    assert.strictEqual(await checkFileExists(expiredUri), false);
    const expiredRemaining = await getPhotosForDraft(expiredDraftId);
    assert.strictEqual(expiredRemaining.length, 0);

    // Active photo is preserved and completely untouched
    assert.strictEqual(await checkFileExists(activeUri), true);
    const activeRemaining = await getPhotosForDraft(activeDraftId);
    assert.strictEqual(activeRemaining.length, 1);
    assert.strictEqual(activeRemaining[0].localFileUri, activeUri);
  });

  // ── Lifecycle Integration Tests (Startup, Auth & SyncEngine) ──────────

  describe('Production Lifecycle Integration (Startup, Auth & SyncEngine)', () => {
    it('21. SyncEngine.syncAllPending() automatically invokes cleanupExpiredMobilePhotos() while preserving drafts, recent orders, and partial deliveries', async () => {
      const expiredDraftId = generateUUID();
      const partialDraftId = generateUUID();
      const recentDraftId = generateUUID();
      const unsyncedDraftId = generateUUID();

      const expiredUri = 'file:///app_storage/growfast_photos/lifecycle-exp-21.jpg';
      const partialUri = 'file:///app_storage/growfast_photos/lifecycle-partial-21.jpg';
      const recentUri = 'file:///app_storage/growfast_photos/lifecycle-recent-21.jpg';
      const unsyncedUri = 'file:///app_storage/growfast_photos/lifecycle-draft-21.jpg';

      setFileExistsInTest(expiredUri, true);
      setFileExistsInTest(partialUri, true);
      setFileExistsInTest(recentUri, true);
      setFileExistsInTest(unsyncedUri, true);

      await savePhotoLocally({ clientDraftId: expiredDraftId, sourceUri: expiredUri });
      await linkPhotosToOrder(expiredDraftId, 'srv-ord-expired-21');

      await savePhotoLocally({ clientDraftId: partialDraftId, sourceUri: partialUri });
      await linkPhotosToOrder(partialDraftId, 'srv-ord-partial-21');

      await savePhotoLocally({ clientDraftId: recentDraftId, sourceUri: recentUri });
      await linkPhotosToOrder(recentDraftId, 'srv-ord-recent-21');

      // Unsynced offline draft (no serverOrderId)
      await savePhotoLocally({ clientDraftId: unsyncedDraftId, sourceUri: unsyncedUri });

      const cleanupCalls: number[] = [];
      const fixedNow = new Date('2026-10-25T12:00:00.000Z');
      const manager = new MobilePhotoRetentionManager({
        fetchOrder: async (orderId: string): Promise<any> => {
          if (orderId === 'srv-ord-expired-21') {
            return {
              id: orderId,
              status: OrderStatus.DELIVERED,
              deliveredAt: '2026-10-10T12:00:00.000Z',
              items: [{ itemStatus: ItemStatus.DELIVERED }],
            };
          }
          if (orderId === 'srv-ord-partial-21') {
            // Even if an old timestamp exists, partial undelivered item prevents cleanup
            return {
              id: orderId,
              status: OrderStatus.DELIVERED,
              deliveredAt: '2026-10-10T12:00:00.000Z',
              items: [{ itemStatus: ItemStatus.DELIVERED }, { itemStatus: ItemStatus.PROCESSING }],
            };
          }
          return {
            id: orderId,
            status: OrderStatus.DELIVERED,
            deliveredAt: '2026-10-22T12:00:00.000Z', // 3 days ago
            items: [{ itemStatus: ItemStatus.DELIVERED }],
          };
        },
        runCleanup: async (opts) => {
          cleanupCalls.push(1);
          return await cleanupExpiredMobilePhotos({ ...opts, now: fixedNow });
        },
      });

      const engine = new SyncEngine({
        runRetentionCleanup: (opts) => manager.run({ ...opts, now: fixedNow }),
      });

      const syncSummary = await engine.syncAllPending();

      assert.strictEqual(cleanupCalls.length, 1, 'cleanupExpiredMobilePhotos must be invoked');
      assert.strictEqual(syncSummary.photoCleanup?.cleanedCount, 1);
      assert.strictEqual(syncSummary.photoCleanup?.filesDeleted, 1);

      // Expired order local file and SQLite record deleted
      assert.strictEqual(await checkFileExists(expiredUri), false);
      assert.strictEqual((await getPhotosForDraft(expiredDraftId)).length, 0);

      // Partial delivery, recent delivered order, and unsynced draft all preserved
      assert.strictEqual(await checkFileExists(partialUri), true);
      assert.strictEqual((await getPhotosForDraft(partialDraftId)).length, 1);

      assert.strictEqual(await checkFileExists(recentUri), true);
      assert.strictEqual((await getPhotosForDraft(recentDraftId)).length, 1);

      assert.strictEqual(await checkFileExists(unsyncedUri), true);
      assert.strictEqual((await getPhotosForDraft(unsyncedDraftId)).length, 1);
    });

    it('22. Offline/failed order verification never deletes local files and never blocks SyncEngine or app startup', async () => {
      const draftId = generateUUID();
      const serverOrderId = 'srv-ord-unconfirmed-22';
      const uri = 'file:///app_storage/growfast_photos/lifecycle-offline-22.jpg';
      setFileExistsInTest(uri, true);

      await savePhotoLocally({ clientDraftId: draftId, sourceUri: uri });
      await linkPhotosToOrder(draftId, serverOrderId);

      const manager = new MobilePhotoRetentionManager({
        fetchOrder: async () => {
          throw new Error('Network unreachable');
        },
      });
      const engine = new SyncEngine({
        runRetentionCleanup: (opts) => manager.run(opts),
      });

      const syncSummary = await engine.syncAllPending();
      assert.strictEqual(syncSummary.failed, 0);
      assert.strictEqual(syncSummary.photoCleanup?.lookupFailures, 1);
      assert.strictEqual(syncSummary.photoCleanup?.cleanedCount, 0);
      assert.strictEqual(await checkFileExists(uri), true);
      assert.strictEqual((await getPhotosForDraft(draftId)).length, 1);
    });

    it('23. Concurrent automatic cleanup runs are single-flight guarded against overlapping executions', async () => {
      const draftId = generateUUID();
      const uri = 'file:///app_storage/growfast_photos/lifecycle-conc-23.jpg';
      setFileExistsInTest(uri, true);

      await savePhotoLocally({ clientDraftId: draftId, sourceUri: uri });
      await linkPhotosToOrder(draftId, 'srv-ord-conc-23');

      let fetchStarts = 0;
      let releaseFetch!: () => void;
      const gate = new Promise<void>((resolve) => {
        releaseFetch = resolve;
      });

      const manager = new MobilePhotoRetentionManager({
        fetchOrder: async (): Promise<any> => {
          fetchStarts++;
          await gate;
          return {
            id: 'srv-ord-conc-23',
            status: OrderStatus.DELIVERED,
            deliveredAt: '2026-10-10T12:00:00.000Z',
            items: [{ itemStatus: ItemStatus.DELIVERED }],
          };
        },
      });

      const fixedNow = new Date('2026-10-25T12:00:00.000Z');
      const p1 = manager.run({ now: fixedNow });
      // Allow p1 to await fetchOrder, then fire p2 concurrently
      await new Promise((r) => setTimeout(r, 15));
      const p2 = manager.run({ now: fixedNow });

      releaseFetch();
      const [res1, res2] = await Promise.all([p1, p2]);

      assert.strictEqual(fetchStarts, 1);
      assert.strictEqual(res1.cleanedCount, 1);
      assert.strictEqual(res2.skippedConcurrent, true);
      assert.strictEqual(res2.cleanedCount, 0);
    });

    it('24. Mobile app startup (_layout.tsx) and authentication (AuthContext.tsx) wire runAutomaticMobilePhotoCleanup non-blockingly', () => {
      const layoutSrc = fs.readFileSync(path.resolve(__dirname, '../../app/_layout.tsx'), 'utf8');
      const authSrc = fs.readFileSync(
        path.resolve(__dirname, '../contexts/AuthContext.tsx'),
        'utf8',
      );

      assert.match(layoutSrc, /runAutomaticMobilePhotoCleanup/);
      assert.match(
        layoutSrc,
        /await getDatabase\(\);[\s\S]*?runAutomaticMobilePhotoCleanup\(\)\.catch/,
      );
      assert.match(authSrc, /runAutomaticMobilePhotoCleanup/);
    });
  });
});
