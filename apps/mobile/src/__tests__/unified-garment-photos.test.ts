import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  GarmentCategory,
  ItemStatus,
  OrderDetailDTO,
  OrderPhotoDTO,
  PhotoType,
  PickupType,
  ServiceCategory,
} from '@growfast/shared-types';
import { MockSQLiteDatabase } from './mock-sqlite';
import { setDatabaseInstance, MIGRATIONS } from '../db/sqlite';
import { saveDraft, generateUUID } from '../db/drafts';
import {
  savePhotoLocally,
  getPhotosForDraft,
  deletePhoto as deleteDraftPhotoRow,
} from '../db/photos';
import {
  GarmentPhotoService,
  GarmentPhotoTarget,
  buildGarmentSlotKey,
  validateImageAsset,
  PHOTO_MAX_FILE_SIZE_BYTES,
} from '../services/garment-photo.service';
import { SyncEngine } from '../services/sync-engine';
import { apiClient } from '../api/client';
import {
  ensureItemPieceSlots,
  findMissingDraftPiecePhotos,
  getStrictDraftPiecePhotos,
  getStrictGarmentPhotos,
  isGarmentPhotoRequiredForOrder,
  mergeOrderPhotos,
  resolveApiPhotoUrl,
} from '../utils/garment-photos';

describe('GrowFast Mobile — Unified Garment Photo Service & Cleanup Tests', () => {
  let mockDb: MockSQLiteDatabase;

  beforeEach(async () => {
    mockDb = new MockSQLiteDatabase();
    setDatabaseInstance(mockDb as any);
    for (const m of MIGRATIONS) {
      await m.up(mockDb as any);
    }
  });

  // =========================================================================
  // 1. ORDER CREATION (DRAFT MODE) & PIECE ASSOCIATION
  // =========================================================================
  describe('1. Order Creation Photo Flow', () => {
    it('1.1 One garment photo saves cleanly via unified service and survives draft retrieval', async () => {
      const draftId = generateUUID();
      await saveDraft({
        clientDraftId: draftId,
        storeId: 'store-1',
        customerId: 'cust-1',
        customerName: 'Aditi',
        customerPhone: '9876543210',
        workflowType: 'DRY_CLEANING',
        pickupType: PickupType.STORE_PICKUP,
        isExpress: false,
        notes: null,
        payload: {
          customerId: 'cust-1',
          pickupType: PickupType.STORE_PICKUP,
          isExpress: false,
          items: [],
        },
      });

      const normalizedItem = ensureItemPieceSlots(
        {
          garmentCatalogId: 'cat-pants',
          serviceTypeId: 'svc-dry-clean',
          quantity: 1,
          unitPrice: 120,
        },
        generateUUID,
      );

      const service = new GarmentPhotoService({
        saveDraftPhoto: savePhotoLocally,
        deleteDraftPhoto: deleteDraftPhotoRow,
      });

      const target: GarmentPhotoTarget = {
        mode: 'DRAFT',
        clientDraftId: draftId,
        garmentCatalogId: normalizedItem.garmentCatalogId,
        garmentName: 'Pants',
        orderItemId: normalizedItem.id,
        pieceId: normalizedItem.pieces[0].pieceId,
        unitNumber: 1,
      };

      const res = await service.uploadCapturedAsset(target, {
        uri: 'file:///tmp/pants-1.jpg',
        fileName: 'pants-1.jpg',
        mimeType: 'image/jpeg',
        fileSize: 204800,
      });

      assert.equal(res.status, 'SUCCESS');
      const stored = await getPhotosForDraft(draftId);
      assert.equal(stored.length, 1);
      assert.equal(stored[0].pieceId, normalizedItem.pieces[0].pieceId);
      assert.equal(stored[0].orderItemId, normalizedItem.id);
      assert.equal(stored[0].unitNumber, 1);

      const resolved = getStrictDraftPiecePhotos(stored, {
        garmentCatalogId: 'cat-pants',
        orderItemId: normalizedItem.id,
        pieceId: normalizedItem.pieces[0].pieceId,
        unitNumber: 1,
        totalPiecesInItem: 1,
      });
      assert.equal(resolved.length, 1);
      assert.equal(
        findMissingDraftPiecePhotos([normalizedItem], [{ id: 'cat-pants', name: 'Pants' }], stored)
          .length,
        0,
      );
    });

    it('1.2 Multiple physical garments (including N>2 and duplicate garment line items) isolate strictly by pieceId', async () => {
      const draftId = generateUUID();
      const dryCleanPants = ensureItemPieceSlots(
        {
          garmentCatalogId: 'cat-pants',
          serviceTypeId: 'svc-dry-clean',
          quantity: 3,
          unitPrice: 120,
        },
        generateUUID,
      );
      const steamIronPants = ensureItemPieceSlots(
        {
          garmentCatalogId: 'cat-pants',
          serviceTypeId: 'svc-steam-iron',
          quantity: 1,
          unitPrice: 50,
        },
        generateUUID,
      );

      const service = new GarmentPhotoService({
        saveDraftPhoto: savePhotoLocally,
        deleteDraftPhoto: deleteDraftPhotoRow,
      });

      // Attach only to Piece #2 of Dry Clean Pants (3-piece order)
      const p2 = dryCleanPants.pieces[1];
      const res = await service.uploadCapturedAsset(
        {
          mode: 'DRAFT',
          clientDraftId: draftId,
          garmentCatalogId: 'cat-pants',
          garmentName: 'Pants #2',
          orderItemId: dryCleanPants.id,
          pieceId: p2.pieceId,
          unitNumber: 2,
        },
        { uri: 'file:///tmp/pants-piece2.jpg', mimeType: 'image/jpeg', fileSize: 1024 },
      );

      assert.equal(res.status, 'SUCCESS');
      const stored = await getPhotosForDraft(draftId);

      assert.equal(
        getStrictDraftPiecePhotos(stored, {
          garmentCatalogId: 'cat-pants',
          orderItemId: dryCleanPants.id,
          pieceId: dryCleanPants.pieces[0].pieceId,
          unitNumber: 1,
          totalPiecesInItem: 3,
        }).length,
        0,
        'Piece #1 must remain empty when only Piece #2 has a photo',
      );
      assert.equal(
        getStrictDraftPiecePhotos(stored, {
          garmentCatalogId: 'cat-pants',
          orderItemId: dryCleanPants.id,
          pieceId: p2.pieceId,
          unitNumber: 2,
          totalPiecesInItem: 3,
        }).length,
        1,
        'Piece #2 receives its own photo',
      );
      assert.equal(
        getStrictDraftPiecePhotos(stored, {
          garmentCatalogId: 'cat-pants',
          orderItemId: steamIronPants.id,
          pieceId: steamIronPants.pieces[0].pieceId,
          unitNumber: 1,
          totalPiecesInItem: 1,
        }).length,
        0,
        'Sibling order item with identical garmentCatalogId must NOT inherit Dry Clean Pants photo',
      );

      const missing = findMissingDraftPiecePhotos(
        [dryCleanPants, steamIronPants],
        [{ id: 'cat-pants', name: 'Pants' }],
        stored,
      );
      assert.equal(missing.length, 3);
      assert.ok(missing.some((m) => m.includes('Piece #1')));
      assert.ok(missing.some((m) => m.includes('Piece #3')));
      assert.ok(!missing.some((m) => m.includes('Piece #2')));
    });

    it('1.3 Failed uploads never create false photo-success state', async () => {
      const target: GarmentPhotoTarget = {
        mode: 'SERVER',
        orderId: 'ord-fail-1',
        orderItemId: 'item-1',
        physicalGarmentId: 'pg-1',
        garmentName: 'Suit #1',
      };

      const service = new GarmentPhotoService({
        serverPhotosApi: {
          upload: async () => {
            throw new Error('503 Service Unavailable');
          },
          delete: async (photoId) => ({ deletedId: photoId, orderId: 'ord-fail-1' }),
        },
      });

      const outcome = await service.uploadCapturedAsset(target, {
        uri: 'file:///tmp/suit.jpg',
        mimeType: 'image/jpeg',
        fileSize: 5000,
      });

      assert.equal(outcome.status, 'ERROR');
      if (outcome.status === 'ERROR') {
        assert.match(outcome.error.message, /503 Service Unavailable/);
        assert.equal(outcome.error.retryable, true);
        assert.equal(outcome.error.failedAction, 'ADD');
      }
      assert.equal(service.isSlotBusy(buildGarmentSlotKey(target)), false);
    });
  });

  // =========================================================================
  // 2. ORDER DETAILS — ADD, REPLACE, DELETE & REFRESH PERSISTENCE
  // =========================================================================
  describe('2. Order Details Replace, Delete & Persistence', () => {
    it('2.1 Replace updates ONLY the selected garment photo and deletes old association after upload', async () => {
      const uploads: Array<{ physicalGarmentId?: string; uri: string }> = [];
      const deletes: Array<{ photoId: string; branchStoreId?: string }> = [];
      let uploadSeq = 0;

      const serverState: OrderPhotoDTO[] = [
        {
          id: 'photo-pg1-old',
          orderItemId: 'item-pants',
          physicalGarmentId: 'pg-pants-1',
          type: PhotoType.FRONT,
          url: '/api/photos/pg1-old.jpg',
          uploadedAt: '2026-11-28T10:00:00Z',
        },
        {
          id: 'photo-pg2-keep',
          orderItemId: 'item-pants',
          physicalGarmentId: 'pg-pants-2',
          type: PhotoType.FRONT,
          url: '/api/photos/pg2-keep.jpg',
          uploadedAt: '2026-11-28T10:01:00Z',
        },
      ];

      const service = new GarmentPhotoService({
        serverPhotosApi: {
          upload: async (params) => {
            uploads.push({ physicalGarmentId: params.physicalGarmentId, uri: params.uri });
            uploadSeq++;
            const created: OrderPhotoDTO = {
              id: `photo-new-${uploadSeq}`,
              orderItemId: params.orderItemId || null,
              physicalGarmentId: params.physicalGarmentId || null,
              type: PhotoType.FRONT,
              url: '/api/photos/pg1-new.jpg',
              uploadedAt: '2026-11-28T10:05:00Z',
            };
            serverState.push(created);
            return created as any;
          },
          delete: async (photoId, branchStoreId) => {
            deletes.push({ photoId, branchStoreId });
            const idx = serverState.findIndex((p) => p.id === photoId);
            if (idx >= 0) serverState.splice(idx, 1);
            return { deletedId: photoId, orderId: 'ord-1', physicalGarmentId: 'pg-pants-1' };
          },
        },
      });

      const pg1Target: GarmentPhotoTarget = {
        mode: 'SERVER',
        orderId: 'ord-1',
        orderItemId: 'item-pants',
        physicalGarmentId: 'pg-pants-1',
        garmentName: 'Pants #1',
        branchStoreId: 'branch-a',
      };

      const replaceRes = await service.replaceWithCapturedAsset(pg1Target, 'photo-pg1-old', {
        uri: 'file:///tmp/pg1-new.jpg',
        mimeType: 'image/jpeg',
        fileSize: 2048,
      });

      assert.equal(replaceRes.status, 'SUCCESS');
      assert.deepEqual(uploads, [
        { physicalGarmentId: 'pg-pants-1', uri: 'file:///tmp/pg1-new.jpg' },
      ]);
      assert.deepEqual(deletes, [{ photoId: 'photo-pg1-old', branchStoreId: 'branch-a' }]);

      // Re-fetch persisted state
      const refreshed = mergeOrderPhotos(null, serverState);
      const pg1Photos = getStrictGarmentPhotos('pg-pants-1', null, refreshed);
      const pg2Photos = getStrictGarmentPhotos('pg-pants-2', null, refreshed);

      assert.equal(pg1Photos.length, 1);
      assert.equal(pg1Photos[0].id, 'photo-new-1');
      assert.equal(pg2Photos.length, 1, 'Sibling garment photo must remain untouched');
      assert.equal(pg2Photos[0].id, 'photo-pg2-keep');
    });

    it('2.2 Failed replace preserves the previous photo and allows safe retry', async () => {
      let shouldFailUpload = true;
      const deletes: string[] = [];

      const service = new GarmentPhotoService({
        serverPhotosApi: {
          upload: async (params) => {
            if (shouldFailUpload) throw new Error('Network timeout');
            return {
              id: 'photo-new-retry',
              orderItemId: params.orderItemId || null,
              physicalGarmentId: params.physicalGarmentId || null,
              type: PhotoType.FRONT,
              url: '/api/photos/new-retry.jpg',
              uploadedAt: '2026-11-28T10:10:00Z',
            };
          },
          delete: async (photoId) => {
            deletes.push(photoId);
            return { deletedId: photoId, orderId: 'ord-1' };
          },
        },
      });

      const target: GarmentPhotoTarget = {
        mode: 'SERVER',
        orderId: 'ord-1',
        orderItemId: 'item-1',
        physicalGarmentId: 'pg-1',
        garmentName: 'Pants #1',
      };

      const failRes = await service.replaceWithCapturedAsset(target, 'photo-existing', {
        uri: 'file:///tmp/replacement.jpg',
        mimeType: 'image/jpeg',
        fileSize: 4096,
      });
      assert.equal(failRes.status, 'ERROR');
      assert.equal(deletes.length, 0, 'Existing photo must NOT be deleted when upload fails');

      shouldFailUpload = false;
      const retryRes = await service.retrySlot(target);
      assert.equal(retryRes.status, 'SUCCESS');
      assert.deepEqual(deletes, ['photo-existing']);
    });

    it('2.3 Delete affects ONLY the selected garment photo and readiness reflects missing state', async () => {
      const serverPhotos: OrderPhotoDTO[] = [
        {
          id: 'p-1',
          orderItemId: 'item-1',
          physicalGarmentId: 'pg-1',
          type: PhotoType.FRONT,
          url: '/p1.jpg',
          uploadedAt: '2026-11-28T09:00:00Z',
        },
        {
          id: 'p-2',
          orderItemId: 'item-1',
          physicalGarmentId: 'pg-2',
          type: PhotoType.FRONT,
          url: '/p2.jpg',
          uploadedAt: '2026-11-28T09:00:00Z',
        },
      ];

      const order: Pick<OrderDetailDTO, 'pickupType' | 'items'> = {
        pickupType: PickupType.STORE_PICKUP,
        items: [
          {
            id: 'item-1',
            garmentCatalogId: 'cat-pants',
            garmentName: 'Pants',
            garmentCategory: GarmentCategory.MEN,
            serviceTypeId: 'svc-dry-clean',
            serviceType: ServiceCategory.DRY_CLEAN,
            quantity: 2,
            originalQuantity: 2,
            cancelledQuantity: 0,
            unitPrice: 120,
            lineTotal: 240,
            colorTags: null,
            defectNotes: null,
            itemStatus: ItemStatus.PROCESSING,
            deliveredQuantity: 0,
            itemDueDate: null,
            physicalGarments: [
              {
                id: 'pg-1',
                orderItemId: 'item-1',
                unitNumber: 1,
                tagId: 'TAG-1',
                isReady: false,
                createdAt: '2026-11-28T09:00:00Z',
                updatedAt: '2026-11-28T09:00:00Z',
              },
              {
                id: 'pg-2',
                orderItemId: 'item-1',
                unitNumber: 2,
                tagId: 'TAG-2',
                isReady: false,
                createdAt: '2026-11-28T09:00:00Z',
                updatedAt: '2026-11-28T09:00:00Z',
              },
            ],
          },
        ],
      };

      const service = new GarmentPhotoService({
        serverPhotosApi: {
          upload: async () => {
            throw new Error('Unused');
          },
          delete: async (photoId) => {
            const idx = serverPhotos.findIndex((p) => p.id === photoId);
            if (idx >= 0) serverPhotos.splice(idx, 1);
            return { deletedId: photoId, orderId: 'ord-1', physicalGarmentId: 'pg-1' };
          },
        },
      });

      assert.equal(isGarmentPhotoRequiredForOrder(order), true);
      assert.equal(getStrictGarmentPhotos('pg-1', order, serverPhotos).length, 1);

      const delRes = await service.deleteTargetPhoto(
        {
          mode: 'SERVER',
          orderId: 'ord-1',
          orderItemId: 'item-1',
          physicalGarmentId: 'pg-1',
          garmentName: 'Pants #1',
        },
        'p-1',
      );
      assert.equal(delRes.status, 'SUCCESS');

      const refreshed = mergeOrderPhotos(order, serverPhotos);
      assert.equal(getStrictGarmentPhotos('pg-1', order, refreshed).length, 0);
      assert.equal(getStrictGarmentPhotos('pg-2', order, refreshed).length, 1);
    });
  });

  // =========================================================================
  // 3. CONCURRENCY, PERMISSION DENIAL, VALIDATION & UX LOCKS
  // =========================================================================
  describe('3. Concurrency, Double-Tap, Validation & UX Safety', () => {
    it('3.1 Double-tap on the same garment slot is blocked while concurrent uploads for different garments succeed independently', async () => {
      const uploadCalls: string[] = [];
      let releasePg1!: () => void;
      const pg1Gate = new Promise<void>((resolve) => {
        releasePg1 = resolve;
      });

      const service = new GarmentPhotoService({
        serverPhotosApi: {
          upload: async (params) => {
            uploadCalls.push(params.physicalGarmentId!);
            if (params.physicalGarmentId === 'pg-1') {
              await pg1Gate;
            }
            return {
              id: `photo-${params.physicalGarmentId}`,
              orderItemId: params.orderItemId || null,
              physicalGarmentId: params.physicalGarmentId || null,
              type: PhotoType.FRONT,
              url: `/photos/${params.physicalGarmentId}.jpg`,
              uploadedAt: '2026-11-28T11:00:00Z',
            };
          },
          delete: async (photoId) => ({ deletedId: photoId, orderId: 'ord-concurrent' }),
        },
      });

      const targetPg1: GarmentPhotoTarget = {
        mode: 'SERVER',
        orderId: 'ord-concurrent',
        orderItemId: 'item-1',
        physicalGarmentId: 'pg-1',
        garmentName: 'Pants #1',
      };
      const targetPg2: GarmentPhotoTarget = {
        mode: 'SERVER',
        orderId: 'ord-concurrent',
        orderItemId: 'item-1',
        physicalGarmentId: 'pg-2',
        garmentName: 'Pants #2',
      };

      const asset1 = { uri: 'file:///p1.jpg', mimeType: 'image/jpeg', fileSize: 1000 };
      const asset2 = { uri: 'file:///p2.jpg', mimeType: 'image/jpeg', fileSize: 1000 };

      const firstPg1Promise = service.uploadCapturedAsset(targetPg1, asset1);
      // Double-tap on pg-1 while upload is in-flight
      const duplicatePg1Res = await service.uploadCapturedAsset(targetPg1, asset1);
      // Concurrent upload on pg-2 must succeed without waiting for or overwriting pg-1
      const pg2Res = await service.uploadCapturedAsset(targetPg2, asset2);

      assert.equal(duplicatePg1Res.status, 'IGNORED_BUSY');
      assert.equal(pg2Res.status, 'SUCCESS');
      assert.equal(service.isSlotBusy(buildGarmentSlotKey(targetPg1)), true);
      assert.equal(service.isSlotBusy(buildGarmentSlotKey(targetPg2)), false);

      releasePg1();
      const firstPg1Res = await firstPg1Promise;
      assert.equal(firstPg1Res.status, 'SUCCESS');
      assert.deepEqual(uploadCalls, ['pg-1', 'pg-2']);
      assert.equal(service.isSlotBusy(buildGarmentSlotKey(targetPg1)), false);
    });

    it('3.2 Handles permission denial, picker cancellation, oversized files, and bad formats cleanly without leaving busy lock', async () => {
      const target: GarmentPhotoTarget = {
        mode: 'SERVER',
        orderId: 'ord-ux',
        orderItemId: 'item-1',
        physicalGarmentId: 'pg-1',
        garmentName: 'Long Luxury Silk Designer Saree With Intricate Embroidery #1',
      };

      const deniedService = new GarmentPhotoService({
        picker: {
          requestCameraPermissionsAsync: async () => ({ granted: false }),
          requestMediaLibraryPermissionsAsync: async () => ({ granted: false }),
          launchCameraAsync: async () => ({ canceled: true }),
          launchImageLibraryAsync: async () => ({ canceled: true }),
        },
      });
      const deniedRes = await deniedService.pickAndAdd(target, 'CAMERA');
      assert.equal(deniedRes.status, 'PERMISSION_DENIED');
      assert.equal(deniedService.isSlotBusy(buildGarmentSlotKey(target)), false);

      const canceledService = new GarmentPhotoService({
        picker: {
          requestCameraPermissionsAsync: async () => ({ granted: true }),
          requestMediaLibraryPermissionsAsync: async () => ({ granted: true }),
          launchCameraAsync: async () => ({ canceled: true, assets: [] }),
          launchImageLibraryAsync: async () => ({ canceled: true, assets: [] }),
        },
      });
      const cancelRes = await canceledService.pickAndAdd(target, 'CAMERA');
      assert.equal(cancelRes.status, 'CANCELED');
      assert.equal(canceledService.isSlotBusy(buildGarmentSlotKey(target)), false);

      assert.equal(validateImageAsset({ uri: '' }).valid, false);
      assert.equal(
        validateImageAsset({
          uri: 'file:///huge.jpg',
          fileSize: PHOTO_MAX_FILE_SIZE_BYTES + 1,
        }).valid,
        false,
      );
      assert.equal(
        validateImageAsset({
          uri: 'file:///malware.exe',
          mimeType: 'application/octet-stream',
        }).valid,
        false,
      );
      assert.equal(
        validateImageAsset({
          uri: 'file:///valid.jpg',
          mimeType: 'image/jpeg',
          fileSize: 512000,
        }).valid,
        true,
      );
    });

    it('3.3 Verifies redundant ImagePicker capture code was consolidated out of Order Creation & Order Details screens', () => {
      const rootDir = path.resolve(__dirname, '..');
      const consolidatedFiles = [
        'components/OrderDetailModal.tsx',
        'components/PhotoQueueView.tsx',
        'components/DeliveryCompletionModal.tsx',
        'components/wizard/CatalogGridStep.tsx',
        'components/wizard/ItemDetailsModal.tsx',
        'components/wizard/OrderItemsReviewStep.tsx',
      ];

      for (const rel of consolidatedFiles) {
        const content = fs.readFileSync(path.join(rootDir, rel), 'utf8');
        assert.equal(
          content.includes('expo-image-picker'),
          false,
          `${rel} must not directly import expo-image-picker; use shared garment-photo.service`,
        );
      }

      const garmentPhotoCaptureSource = fs.readFileSync(
        path.join(rootDir, 'components/GarmentPhotoCapture.tsx'),
        'utf8',
      );
      assert.ok(garmentPhotoCaptureSource.includes('minHeight: 44'));
      assert.ok(garmentPhotoCaptureSource.includes('Replace'));
      assert.ok(garmentPhotoCaptureSource.includes('Delete'));
      assert.ok(garmentPhotoCaptureSource.includes('Add Photo'));
      assert.ok(garmentPhotoCaptureSource.includes('In draft • Uploads on submit'));
    });

    it('3.4 SyncEngine uploads draft photos with exact physicalGarmentId & branchStoreId before completing order sync', async () => {
      const draftId = generateUUID();
      const itemId = generateUUID();
      const pg1Id = generateUUID();
      const pg2Id = generateUUID();

      await saveDraft({
        clientDraftId: draftId,
        storeId: 'store-sync-branch',
        customerId: 'cust-1',
        customerName: 'Rohan',
        customerPhone: '9876500001',
        workflowType: 'DRY_CLEANING',
        pickupType: PickupType.STORE_PICKUP,
        isExpress: false,
        notes: null,
        payload: {
          customerId: 'cust-1',
          pickupType: PickupType.STORE_PICKUP,
          isExpress: false,
          items: [
            {
              id: itemId,
              garmentCatalogId: 'cat-pants',
              serviceTypeId: 'svc-dry-clean',
              quantity: 2,
              unitPrice: 150,
              pieces: [
                { pieceId: pg1Id, unitNumber: 1, photoCount: 1 },
                { pieceId: pg2Id, unitNumber: 2, photoCount: 1 },
              ],
            },
          ],
        },
      });

      await savePhotoLocally({
        clientDraftId: draftId,
        sourceUri: 'file:///tmp/pants-sync-1.jpg',
        garmentId: 'cat-pants',
        orderItemId: itemId,
        pieceId: pg1Id,
        unitNumber: 1,
        photoType: PhotoType.FRONT,
      });
      await savePhotoLocally({
        clientDraftId: draftId,
        sourceUri: 'file:///tmp/pants-sync-2.jpg',
        garmentId: 'cat-pants',
        orderItemId: itemId,
        pieceId: pg2Id,
        unitNumber: 2,
        photoType: PhotoType.FRONT,
      });

      const originalCreateOrder = apiClient.orders.create;
      const originalPhotoUpload = apiClient.photos.upload;
      const originalGetToken = require('../storage/secure-store').getAuthToken;

      const uploadedCalls: Array<{
        orderId: string;
        orderItemId?: string;
        physicalGarmentId?: string;
        branchStoreId?: string;
      }> = [];

      // Stub token, order creation, and photo upload cleanly
      const secureStore = require('../storage/secure-store');
      await secureStore.saveAuthToken('mock-token');

      apiClient.orders.create = async () =>
        ({
          id: 'srv-ord-sync-1',
          orderNumber: 'ORD-SYNC-001',
          storeId: 'store-sync-branch',
          status: 'RECEIVED',
          items: [
            {
              id: itemId,
              physicalGarments: [
                { id: pg1Id, unitNumber: 1 },
                { id: pg2Id, unitNumber: 2 },
              ],
            },
          ],
        }) as any;

      let seq = 0;
      apiClient.photos.upload = async (params) => {
        seq++;
        uploadedCalls.push({
          orderId: params.orderId,
          orderItemId: params.orderItemId,
          physicalGarmentId: params.physicalGarmentId,
          branchStoreId: params.branchStoreId,
        });
        return {
          id: `srv-photo-${seq}`,
          url: `/api/photos/local/p-${seq}.jpg?sig=abc`,
          orderItemId: params.orderItemId ?? null,
          physicalGarmentId: params.physicalGarmentId ?? null,
        };
      };

      try {
        const engine = new SyncEngine();
        const res = await engine.syncDraft(draftId);
        assert.equal(res.success, true);
        assert.deepEqual(res.photoSync, { uploaded: 2, failed: 0 });
        assert.deepEqual(uploadedCalls, [
          {
            orderId: 'srv-ord-sync-1',
            orderItemId: itemId,
            physicalGarmentId: pg1Id,
            branchStoreId: 'store-sync-branch',
          },
          {
            orderId: 'srv-ord-sync-1',
            orderItemId: itemId,
            physicalGarmentId: pg2Id,
            branchStoreId: 'store-sync-branch',
          },
        ]);

        const draftPhotosAfterSync = await getPhotosForDraft(draftId);
        assert.ok(draftPhotosAfterSync.every((p) => p.syncStatus === 'UPLOADED'));
        assert.equal(
          resolveApiPhotoUrl('/api/photos/local/x.jpg?sig=1', 'http://localhost:3000/'),
          'http://localhost:3000/api/photos/local/x.jpg?sig=1',
        );
      } finally {
        apiClient.orders.create = originalCreateOrder;
        apiClient.photos.upload = originalPhotoUpload;
        await secureStore.removeAuthToken();
        void originalGetToken;
      }
    });
  });
});
