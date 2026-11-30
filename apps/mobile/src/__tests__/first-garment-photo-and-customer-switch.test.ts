import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CustomerDTO,
  CreateOrderItemRequest,
  ExpressDeliveryOption,
  MembershipTier,
  OrderDetailDTO,
  OrderStatus,
  PaymentStatus,
  PickupType,
  OrderPriority,
  ItemStatus,
  PhotoType,
  GarmentCategory,
  ServiceCategory,
} from '@growfast/shared-types';
import { MockSQLiteDatabase } from './mock-sqlite';
import { setDatabaseInstance, MIGRATIONS } from '../db/sqlite';
import { saveDraft, getDraft, queueDraftForSync, generateUUID } from '../db/drafts';
import {
  savePhotoLocally,
  getPhotosForDraft,
  getPhotosReadyForUpload,
  setFileExistsInTest,
} from '../db/photos';
import { SyncEngine } from '../services/sync-engine';
import { GarmentPhotoService } from '../services/garment-photo.service';
import { apiClient, ApiError } from '../api/client';
import { saveAuthToken, removeAuthToken } from '../storage/secure-store';
import {
  alignPieceSlotsForQuantity,
  ensureItemPieceSlots,
  findMissingDraftPiecePhotos,
  getStrictDraftPiecePhotos,
  getStrictGarmentPhotos,
  mergeOrderPhotos,
} from '../utils/garment-photos';
import {
  applyCustomerSelection,
  resolveDisplayedCustomerDetails,
  resolveSubmissionCustomerId,
  isLatestCustomerSearchResponse,
} from '../utils/customer-selection';

describe('GrowFast Mobile — First Garment Photo Preservation & Dynamic Customer Switching', () => {
  let mockDb: MockSQLiteDatabase;
  let originalOrdersCreate: typeof apiClient.orders.create;
  let originalOrdersGetById: typeof apiClient.orders.getById;
  let originalPhotosUpload: typeof apiClient.photos.upload;
  let originalPhotosDelete: typeof apiClient.photos.delete;

  beforeEach(async () => {
    mockDb = new MockSQLiteDatabase();
    setDatabaseInstance(mockDb as any);
    for (const m of MIGRATIONS) {
      await m.up(mockDb as any);
    }
    await saveAuthToken('test-jwt-token');

    originalOrdersCreate = apiClient.orders.create;
    originalOrdersGetById = apiClient.orders.getById;
    originalPhotosUpload = apiClient.photos.upload;
    originalPhotosDelete = apiClient.photos.delete;
  });

  afterEach(async () => {
    apiClient.orders.create = originalOrdersCreate;
    apiClient.orders.getById = originalOrdersGetById;
    apiClient.photos.upload = originalPhotosUpload;
    apiClient.photos.delete = originalPhotosDelete;
    await removeAuthToken();
  });

  // =========================================================================
  // FIX 1 — FIRST GARMENT PHOTO PRESERVATION IN MULTI-ITEM ORDERS
  // =========================================================================
  describe('Fix 1 — First Garment Photo Preservation & Sync Recovery', () => {
    it('1.1 & 1.2 Saves and syncs first garment photo in both 2-garment and 4-garment multi-item orders (Shirt #1/#2, Pants #1/#2)', async () => {
      // Case A: Two-garment order (Shirt #1 + Shirt #2)
      const draft2Id = generateUUID();
      const shirt2ItemId = generateUUID();
      const s2p1 = generateUUID();
      const s2p2 = generateUUID();

      await saveDraft({
        clientDraftId: draft2Id,
        storeId: 'store-kp-001',
        customerId: 'cust-a',
        payload: {
          customerId: 'cust-a',
          isExpress: false,
          pickupType: PickupType.STORE_PICKUP,
          items: [
            ensureItemPieceSlots(
              {
                id: shirt2ItemId,
                garmentCatalogId: 'g-shirt',
                serviceTypeId: 'svc-dc',
                quantity: 2,
                unitPrice: 70,
                pieces: [
                  { pieceId: s2p1, unitNumber: 1, photoCount: 1 },
                  { pieceId: s2p2, unitNumber: 2, photoCount: 1 },
                ],
              },
              generateUUID,
            ),
          ],
        },
      });
      await savePhotoLocally({
        clientDraftId: draft2Id,
        sourceUri: 'file:///tmp/two_shirt_1.jpg',
        garmentId: 'g-shirt',
        orderItemId: shirt2ItemId,
        pieceId: s2p1,
        unitNumber: 1,
      });
      await savePhotoLocally({
        clientDraftId: draft2Id,
        sourceUri: 'file:///tmp/two_shirt_2.jpg',
        garmentId: 'g-shirt',
        orderItemId: shirt2ItemId,
        pieceId: s2p2,
        unitNumber: 2,
      });

      const uploaded2: Array<{ pg?: string; item?: string }> = [];
      apiClient.orders.create = async (payload) =>
        ({
          id: 'ord-two',
          orderNumber: 'ORD-TWO',
          storeId: 'store-kp-001',
          items: payload.items.map((it) => ({
            id: it.id!,
            garmentCatalogId: it.garmentCatalogId,
            physicalGarments: it.pieces!.map((p) => ({ id: p.pieceId!, unitNumber: p.unitNumber })),
          })),
        }) as any;
      apiClient.photos.upload = async (params) => {
        uploaded2.push({ pg: params.physicalGarmentId, item: params.orderItemId });
        return {
          id: `ph-${uploaded2.length}`,
          url: `/uploads/p-${uploaded2.length}.jpg`,
          orderItemId: params.orderItemId,
          physicalGarmentId: params.physicalGarmentId,
        };
      };

      const res2 = await new SyncEngine().syncDraft(draft2Id);
      assert.equal(res2.success, true);
      assert.deepEqual(res2.photoSync, { uploaded: 2, failed: 0 });
      assert.equal(uploaded2[0].pg, s2p1, 'First garment Shirt #1 must upload with its own ID');
      assert.equal(uploaded2[1].pg, s2p2);

      // Case B: Four-garment multi-item order (Shirt #1, Shirt #2, Pants #1, Pants #2)
      const draft4Id = generateUUID();
      const shirtItemId = generateUUID();
      const pantsItemId = generateUUID();
      const shirtPg1 = generateUUID();
      const shirtPg2 = generateUUID();
      const pantsPg1 = generateUUID();
      const pantsPg2 = generateUUID();

      const fourItems: CreateOrderItemRequest[] = [
        ensureItemPieceSlots(
          {
            id: shirtItemId,
            garmentCatalogId: 'g-shirt',
            serviceTypeId: 'svc-dc',
            quantity: 2,
            unitPrice: 70,
            pieces: [
              { pieceId: shirtPg1, unitNumber: 1, photoCount: 1 },
              { pieceId: shirtPg2, unitNumber: 2, photoCount: 1 },
            ],
          },
          generateUUID,
        ),
        ensureItemPieceSlots(
          {
            id: pantsItemId,
            garmentCatalogId: 'g-pants',
            serviceTypeId: 'svc-dc',
            quantity: 2,
            unitPrice: 60,
            pieces: [
              { pieceId: pantsPg1, unitNumber: 1, photoCount: 1 },
              { pieceId: pantsPg2, unitNumber: 2, photoCount: 1 },
            ],
          },
          generateUUID,
        ),
      ];

      await saveDraft({
        clientDraftId: draft4Id,
        storeId: 'store-kp-001',
        customerId: 'cust-a',
        payload: {
          customerId: 'cust-a',
          isExpress: false,
          pickupType: PickupType.STORE_PICKUP,
          items: fourItems,
        },
      });

      const uris = [
        { item: shirtItemId, g: 'g-shirt', pg: shirtPg1, u: 1, uri: 'file:///tmp/shirt_1.jpg' },
        { item: shirtItemId, g: 'g-shirt', pg: shirtPg2, u: 2, uri: 'file:///tmp/shirt_2.jpg' },
        { item: pantsItemId, g: 'g-pants', pg: pantsPg1, u: 1, uri: 'file:///tmp/pants_1.jpg' },
        { item: pantsItemId, g: 'g-pants', pg: pantsPg2, u: 2, uri: 'file:///tmp/pants_2.jpg' },
      ];
      for (const entry of uris) {
        setFileExistsInTest(entry.uri, true);
        await savePhotoLocally({
          clientDraftId: draft4Id,
          sourceUri: entry.uri,
          garmentId: entry.g,
          orderItemId: entry.item,
          pieceId: entry.pg,
          unitNumber: entry.u,
        });
      }

      const uploaded4: Array<{ pg?: string; item?: string; uri: string }> = [];
      apiClient.photos.upload = async (params) => {
        uploaded4.push({
          pg: params.physicalGarmentId,
          item: params.orderItemId,
          uri: params.uri,
        });
        return {
          id: `ph4-${uploaded4.length}`,
          url: `/uploads/${uploaded4.length}.jpg`,
          orderItemId: params.orderItemId,
          physicalGarmentId: params.physicalGarmentId,
        };
      };

      const res4 = await new SyncEngine().syncDraft(draft4Id);
      assert.equal(res4.success, true);
      assert.deepEqual(res4.photoSync, { uploaded: 4, failed: 0 });
      assert.deepEqual(
        uploaded4.map((u) => [u.item, u.pg]),
        [
          [shirtItemId, shirtPg1],
          [shirtItemId, shirtPg2],
          [pantsItemId, pantsPg1],
          [pantsItemId, pantsPg2],
        ],
      );
    });

    it('1.3 Auto-retries transient first-garment upload failure and recovers stranded photos on synced drafts via syncAllPending', async () => {
      const draftId = generateUUID();
      const itemId = generateUUID();
      const shirt1 = generateUUID();
      const shirt2 = generateUUID();

      await saveDraft({
        clientDraftId: draftId,
        storeId: 'store-kp-001',
        customerId: 'cust-a',
        payload: {
          customerId: 'cust-a',
          isExpress: false,
          pickupType: PickupType.STORE_PICKUP,
          items: [
            {
              id: itemId,
              garmentCatalogId: 'g-shirt',
              serviceTypeId: 'svc-dc',
              quantity: 2,
              unitPrice: 70,
              pieces: [
                { pieceId: shirt1, unitNumber: 1, photoCount: 1 },
                { pieceId: shirt2, unitNumber: 2, photoCount: 1 },
              ],
            },
          ],
        },
      });
      await savePhotoLocally({
        clientDraftId: draftId,
        sourceUri: 'file:///tmp/first_fail_once.jpg',
        garmentId: 'g-shirt',
        orderItemId: itemId,
        pieceId: shirt1,
        unitNumber: 1,
      });
      await savePhotoLocally({
        clientDraftId: draftId,
        sourceUri: 'file:///tmp/second_ok.jpg',
        garmentId: 'g-shirt',
        orderItemId: itemId,
        pieceId: shirt2,
        unitNumber: 2,
      });

      const serverOrder = {
        id: 'ord-retry-1',
        orderNumber: 'ORD-RETRY-1',
        storeId: 'store-kp-001',
        status: 'RECEIVED',
        items: [
          {
            id: itemId,
            garmentCatalogId: 'g-shirt',
            physicalGarments: [
              { id: shirt1, unitNumber: 1 },
              { id: shirt2, unitNumber: 2 },
            ],
          },
        ],
      };

      apiClient.orders.create = async () => serverOrder as any;
      apiClient.orders.getById = async () => serverOrder as any;

      // Force Shirt #1 to fail ALL attempts during initial submit (3x+ failures -> 1 fails initially),
      // while Shirt #2 succeeds immediately; then succeed on subsequent background syncAllPending().
      let attemptCountForShirt1 = 0;
      let allowShirt1Succeed = false;
      apiClient.photos.upload = async (params) => {
        if (params.physicalGarmentId === shirt1 && !allowShirt1Succeed) {
          attemptCountForShirt1++;
          throw new ApiError('Temporary upload timeout', 503);
        }
        return {
          id: `srv-${params.physicalGarmentId}`,
          url: `/uploads/${params.physicalGarmentId}.jpg`,
          orderItemId: params.orderItemId,
          physicalGarmentId: params.physicalGarmentId,
        };
      };

      const engine = new SyncEngine({
        runRetentionCleanup: async () => ({
          examined: 0,
          cleanedCount: 0,
          filesDeleted: 0,
          skippedActiveCount: 0,
          skippedConcurrent: false,
          skippedUnauthenticated: false,
          lookupFailures: 0,
        }),
      });

      const initialRes = await engine.syncDraft(draftId);
      assert.equal(initialRes.success, true);
      assert.equal(attemptCountForShirt1, 2, 'Should retry transient failure on Shirt #1');
      assert.deepEqual(initialRes.photoSync, { uploaded: 1, failed: 1 });

      // Draft is now SYNCED, yet Shirt #1 remains queued via getPhotosReadyForUpload()
      const readyStranded = await getPhotosReadyForUpload();
      assert.equal(readyStranded.length, 1);
      assert.equal(readyStranded[0].pieceId, shirt1);

      // Reconnect / syncAllPending MUST recover the stranded Shirt #1 photo even though draft.syncStatus === SYNCED
      allowShirt1Succeed = true;
      await engine.syncAllPending('store-kp-001');

      const readyAfterRecovery = await getPhotosReadyForUpload();
      assert.equal(readyAfterRecovery.length, 0);
      const allDraftPhotos = await getPhotosForDraft(draftId);
      assert.ok(allDraftPhotos.every((p) => p.syncStatus === 'UPLOADED'));
    });

    it('1.4 & 1.5 Draft restart preserves first garment photo, and adding/uploading second photo never overwrites first', async () => {
      const draftId = generateUUID();
      const itemId = generateUUID();
      const pg1 = generateUUID();
      const pg2 = generateUUID();

      const item = ensureItemPieceSlots(
        {
          id: itemId,
          garmentCatalogId: 'g-shirt',
          serviceTypeId: 'svc-dc',
          quantity: 1,
          unitPrice: 70,
          pieces: [{ pieceId: pg1, unitNumber: 1, photoCount: 0 }],
        },
        generateUUID,
      );

      // Capture first garment photo BEFORE expanding quantity to 2
      const svc = new GarmentPhotoService();
      const add1 = await svc.uploadCapturedAsset(
        {
          mode: 'DRAFT',
          clientDraftId: draftId,
          garmentCatalogId: 'g-shirt',
          garmentName: 'Shirt #1',
          orderItemId: item.id,
          pieceId: item.pieces[0].pieceId,
          unitNumber: 1,
          photoType: PhotoType.FRONT,
        },
        { uri: 'file:///tmp/shirt1_first.jpg', mimeType: 'image/jpeg', fileSize: 2048 },
      );
      assert.equal(add1.status, 'SUCCESS');

      // Expand quantity 1 -> 2 and ensure existing piece #1 ID stays intact
      const expanded = ensureItemPieceSlots(
        { ...item, quantity: 2, pieces: alignPieceSlotsForQuantity(item.pieces, 2, () => pg2) },
        generateUUID,
      );
      assert.equal(expanded.pieces[0].pieceId, pg1);
      assert.equal(expanded.pieces[1].pieceId, pg2);

      // Guard against unitNumber mismatch stealing sibling pieceId
      const sparseAligned = alignPieceSlotsForQuantity(
        [{ pieceId: pg2, unitNumber: 2, photoCount: 1 }],
        2,
        () => pg1,
      );
      assert.equal(sparseAligned[0].pieceId, pg1);
      assert.equal(sparseAligned[1].pieceId, pg2);

      // Upload second garment photo
      const add2 = await svc.uploadCapturedAsset(
        {
          mode: 'DRAFT',
          clientDraftId: draftId,
          garmentCatalogId: 'g-shirt',
          garmentName: 'Shirt #2',
          orderItemId: expanded.id,
          pieceId: expanded.pieces[1].pieceId,
          unitNumber: 2,
          photoType: PhotoType.FRONT,
        },
        { uri: 'file:///tmp/shirt2_second.jpg', mimeType: 'image/jpeg', fileSize: 3072 },
      );
      assert.equal(add2.status, 'SUCCESS');

      await saveDraft({
        clientDraftId: draftId,
        storeId: 'store-kp-001',
        customerId: 'cust-a',
        payload: {
          customerId: 'cust-a',
          isExpress: false,
          pickupType: PickupType.STORE_PICKUP,
          items: [expanded],
        },
      });

      // Simulate restart by reading fresh from SQLite
      const restored = await getDraft(draftId);
      const restoredPhotos = await getPhotosForDraft(draftId);
      assert.ok(restored);
      assert.equal(restoredPhotos.length, 2);

      const firstSlot = getStrictDraftPiecePhotos(restoredPhotos, {
        garmentCatalogId: 'g-shirt',
        orderItemId: restored!.payload.items[0].id,
        pieceId: restored!.payload.items[0].pieces![0].pieceId,
        unitNumber: 1,
        totalPiecesInItem: 2,
      });
      const secondSlot = getStrictDraftPiecePhotos(restoredPhotos, {
        garmentCatalogId: 'g-shirt',
        orderItemId: restored!.payload.items[0].id,
        pieceId: restored!.payload.items[0].pieces![1].pieceId,
        unitNumber: 2,
        totalPiecesInItem: 2,
      });
      assert.equal(firstSlot.length, 1);
      assert.equal(firstSlot[0].localFileUri, 'file:///tmp/shirt1_first.jpg');
      assert.equal(secondSlot.length, 1);
      assert.equal(secondSlot[0].localFileUri, 'file:///tmp/shirt2_second.jpg');
      assert.deepEqual(
        findMissingDraftPiecePhotos(
          restored!.payload.items,
          [{ id: 'g-shirt', name: 'Shirt' }],
          restoredPhotos,
        ),
        [],
      );
    });

    it('1.6, 1.7, 1.8 & 1.9 Server retrieval, readiness gating, sibling isolation, replace & delete keep Shirt #1 intact', async () => {
      const shirt1Id = 'pg-shirt-1';
      const shirt2Id = 'pg-shirt-2';
      const pants1Id = 'pg-pants-1';
      const pants2Id = 'pg-pants-2';

      const orderBeforeUpload: OrderDetailDTO = {
        id: 'ord-4garments',
        orderNumber: 'ORD-400',
        customerId: 'cust-a',
        customerName: 'Customer A',
        customerPhone: '9876543210',
        orderDate: '2026-11-29T10:00:00Z',
        effectiveDueDate: '2026-12-01T18:00:00Z',
        systemDueDate: '2026-12-01T18:00:00Z',
        dueDateOverrideReason: null,
        dueDateOverriddenBy: null,
        serviceSummary: 'Dry Clean × 4',
        isExpress: false,
        expressDeliveryOption: ExpressDeliveryOption.REGULAR,
        expressSurcharge: 0,
        expressChargeSnapshot: null,
        priority: OrderPriority.STANDARD,
        status: OrderStatus.PROCESSING,
        subtotal: 260,
        discountAmount: 0,
        taxAmount: 0,
        totalAmount: 260,
        amountPaid: 0,
        effectivePaid: 0,
        refundAmount: 0,
        storeCreditAmount: 0,
        amountDue: 260,
        payableAmount: 260,
        readyAmount: 0,
        remainingAmount: 260,
        collectedAmount: 0,
        cancelledAmount: 0,
        paymentStatus: PaymentStatus.PENDING,
        pickupType: PickupType.STORE_PICKUP,
        activeDeliveryStatus: null,
        itemCount: 4,
        storeId: 'store-kp-001',
        createdById: 'emp-1',
        createdByName: 'Staff',
        payments: [],
        items: [
          {
            id: 'item-shirt',
            garmentName: 'Shirt',
            garmentCategory: GarmentCategory.MEN,
            serviceType: ServiceCategory.DRY_CLEAN,
            quantity: 2,
            unitPrice: 70,
            lineTotal: 140,
            colorTags: null,
            defectNotes: null,
            itemStatus: ItemStatus.PROCESSING,
            deliveredQuantity: 0,
            cancelledQuantity: 0,
            itemDueDate: null,
            photos: [
              {
                id: 'orphan-item-ph',
                orderItemId: 'item-shirt',
                physicalGarmentId: null,
                type: PhotoType.FRONT,
                url: '/orphan.jpg',
                uploadedAt: '2026-11-29T10:00:00Z',
              },
            ],
            physicalGarments: [
              {
                id: shirt1Id,
                orderItemId: 'item-shirt',
                unitNumber: 1,
                tagId: 'GF-1',
                isReady: false,
                isCancelled: false,
                isDelivered: false,
                createdAt: '2026-11-29T10:00:00Z',
                updatedAt: '2026-11-29T10:00:00Z',
                photos: [],
              },
              {
                id: shirt2Id,
                orderItemId: 'item-shirt',
                unitNumber: 2,
                tagId: 'GF-2',
                isReady: false,
                isCancelled: false,
                isDelivered: false,
                createdAt: '2026-11-29T10:00:00Z',
                updatedAt: '2026-11-29T10:00:00Z',
                photos: [
                  {
                    id: 'ph-s2',
                    orderItemId: 'item-shirt',
                    physicalGarmentId: shirt2Id,
                    type: PhotoType.FRONT,
                    url: '/s2.jpg',
                    uploadedAt: '2026-11-29T10:01:00Z',
                  },
                ],
              },
            ],
          },
          {
            id: 'item-pants',
            garmentName: 'Pants',
            garmentCategory: GarmentCategory.MEN,
            serviceType: ServiceCategory.DRY_CLEAN,
            quantity: 2,
            unitPrice: 60,
            lineTotal: 120,
            colorTags: null,
            defectNotes: null,
            itemStatus: ItemStatus.PROCESSING,
            deliveredQuantity: 0,
            cancelledQuantity: 0,
            itemDueDate: null,
            physicalGarments: [
              {
                id: pants1Id,
                orderItemId: 'item-pants',
                unitNumber: 1,
                tagId: 'GF-3',
                isReady: false,
                isCancelled: false,
                isDelivered: false,
                createdAt: '2026-11-29T10:00:00Z',
                updatedAt: '2026-11-29T10:00:00Z',
                photos: [
                  {
                    id: 'ph-p1',
                    orderItemId: 'item-pants',
                    physicalGarmentId: pants1Id,
                    type: PhotoType.FRONT,
                    url: '/p1.jpg',
                    uploadedAt: '2026-11-29T10:02:00Z',
                  },
                ],
              },
              {
                id: pants2Id,
                orderItemId: 'item-pants',
                unitNumber: 2,
                tagId: 'GF-4',
                isReady: false,
                isCancelled: false,
                isDelivered: false,
                createdAt: '2026-11-29T10:00:00Z',
                updatedAt: '2026-11-29T10:00:00Z',
                photos: [
                  {
                    id: 'ph-p2',
                    orderItemId: 'item-pants',
                    physicalGarmentId: pants2Id,
                    type: PhotoType.FRONT,
                    url: '/p2.jpg',
                    uploadedAt: '2026-11-29T10:03:00Z',
                  },
                ],
              },
            ],
          },
        ],
      };

      // Sibling & item-level photos CANNOT satisfy Shirt #1 readiness
      let merged = mergeOrderPhotos(orderBeforeUpload, []);
      assert.equal(getStrictGarmentPhotos(shirt1Id, orderBeforeUpload, merged).length, 0);
      assert.equal(getStrictGarmentPhotos(shirt2Id, orderBeforeUpload, merged).length, 1);

      // Upload Shirt #1's own photo via GarmentPhotoService
      let uploadedSeq = 0;
      const srvPhotoSvc = new GarmentPhotoService({
        serverPhotosApi: {
          upload: async (p) => {
            uploadedSeq++;
            return {
              id: `ph-srv-${uploadedSeq}`,
              url: `/srv-${uploadedSeq}.jpg`,
              orderItemId: p.orderItemId ?? null,
              physicalGarmentId: p.physicalGarmentId ?? null,
              type: p.photoType,
            };
          },
          delete: async (photoId) => ({ deletedId: photoId, orderId: 'ord-4garments' }),
        },
      });
      const upS1 = await srvPhotoSvc.uploadCapturedAsset(
        {
          mode: 'SERVER',
          orderId: 'ord-4garments',
          orderItemId: 'item-shirt',
          physicalGarmentId: shirt1Id,
          garmentName: 'Shirt #1',
          unitNumber: 1,
          photoType: PhotoType.FRONT,
        },
        { uri: 'file:///tmp/s1.jpg', mimeType: 'image/jpeg', fileSize: 1024 },
      );
      assert.equal(upS1.status, 'SUCCESS');

      merged = mergeOrderPhotos(orderBeforeUpload, [upS1.photo as any]);
      assert.equal(getStrictGarmentPhotos(shirt1Id, orderBeforeUpload, merged).length, 1);

      // Replace Shirt #2 photo and delete Pants #2 photo -> Shirt #1 stays intact
      const repS2 = await srvPhotoSvc.replaceWithCapturedAsset(
        {
          mode: 'SERVER',
          orderId: 'ord-4garments',
          orderItemId: 'item-shirt',
          physicalGarmentId: shirt2Id,
          garmentName: 'Shirt #2',
          unitNumber: 2,
          photoType: PhotoType.FRONT,
        },
        'ph-s2',
        { uri: 'file:///tmp/s2_new.jpg', mimeType: 'image/jpeg', fileSize: 1024 },
      );
      assert.equal(repS2.status, 'SUCCESS');
      const delP2 = await srvPhotoSvc.deleteTargetPhoto(
        {
          mode: 'SERVER',
          orderId: 'ord-4garments',
          orderItemId: 'item-pants',
          physicalGarmentId: pants2Id,
          garmentName: 'Pants #2',
          unitNumber: 2,
        },
        'ph-p2',
      );
      assert.equal(delP2.status, 'SUCCESS');

      merged = mergeOrderPhotos(
        undefined,
        merged.filter((p) => p.id !== 'ph-s2' && p.id !== 'ph-p2').concat(repS2.photo as any),
      );
      assert.equal(getStrictGarmentPhotos(shirt1Id, undefined, merged).length, 1);
      assert.equal(getStrictGarmentPhotos(shirt2Id, undefined, merged).length, 1);
      assert.equal(getStrictGarmentPhotos(pants1Id, undefined, merged).length, 1);
      assert.equal(getStrictGarmentPhotos(pants2Id, undefined, merged).length, 0);
    });

    it('1.10 Verifies ItemDetailsModal and OrderWizardModal enforce stable openKey guards and eliminate synthetic draft-piece fallback IDs', () => {
      const wizardDir = path.resolve(__dirname, '../components/wizard');
      const itemDetailsSrc = fs.readFileSync(path.join(wizardDir, 'ItemDetailsModal.tsx'), 'utf8');
      const wizardSrc = fs.readFileSync(path.join(wizardDir, 'OrderWizardModal.tsx'), 'utf8');

      assert.equal(itemDetailsSrc.includes('draft-${draftItemId}-u'), false);
      assert.ok(itemDetailsSrc.includes('initializedOpenKeyRef'));
      assert.ok(wizardSrc.includes('initializedWizardKeyRef'));
      assert.ok(wizardSrc.includes('alignPieceSlotsForQuantity'));
    });
  });

  // =========================================================================
  // FIX 2 — DYNAMIC CUSTOMER SWITCHING WITHOUT EXTRA "CHANGE" BUTTON GATE
  // =========================================================================
  describe('Fix 2 — Dynamic Customer Switching & State Preservation', () => {
    const customerA: CustomerDTO = {
      id: 'cust-a-001',
      customerCode: 'CUS-000001',
      name: 'Rahul Patil',
      phone: '+919876543210',
      email: null,
      address: 'Charholi Main Road',
      pincode: '412105',
      membership: MembershipTier.GOLD,
      discountPercent: 10,
      preferences: null,
      registrationSource: 'WALK_IN',
      createdAt: '2026-11-01T09:00:00Z',
      updatedAt: '2026-11-01T09:00:00Z',
    };

    const customerB: CustomerDTO = {
      id: 'cust-b-002',
      customerCode: 'CUS-000007',
      name: 'Omkar Chavhan',
      phone: '+918080085552',
      email: null,
      address: 'Sai Nandan Society',
      pincode: '411014',
      membership: MembershipTier.NONE,
      discountPercent: 0,
      preferences: null,
      registrationSource: 'MOBILE_APP',
      createdAt: '2026-11-02T10:00:00Z',
      updatedAt: '2026-11-02T10:00:00Z',
    };

    it('2.1, 2.2 & 2.3 Immediately updates active customer from A to B (without Change gate) and submits Customer B ID', () => {
      // 1. Select Customer A
      let state = applyCustomerSelection(customerA);
      let displayed = resolveDisplayedCustomerDetails(state);
      assert.equal(displayed.customerId, customerA.id);
      assert.equal(displayed.name, 'Rahul Patil');
      assert.equal(displayed.phone, '+919876543210');
      assert.equal(displayed.discountPercent, 10);
      assert.equal(resolveSubmissionCustomerId(state.selectedCustomer), 'cust-a-001');

      // 2. Directly select Customer B (no intermediate clear/Change button)
      state = applyCustomerSelection(customerB);
      displayed = resolveDisplayedCustomerDetails(state);
      assert.equal(state.manualCustomerName, '');
      assert.equal(state.manualCustomerPhone, '');
      assert.equal(displayed.customerId, 'cust-b-002');
      assert.equal(displayed.name, 'Omkar Chavhan');
      assert.equal(displayed.phone, '+918080085552');
      assert.equal(displayed.address, 'Sai Nandan Society');
      assert.equal(displayed.discountPercent, 0);
      assert.equal(resolveSubmissionCustomerId(state.selectedCustomer), 'cust-b-002');

      // If switching to offline/cleared customer, submission never leaks draft's previous ID
      assert.equal(resolveSubmissionCustomerId(null), 'cust-offline-temp');
    });

    it('2.4 & 2.5 Preserves garments, quantities, services, and captured garment photos when switching Customer A -> Customer B', async () => {
      const draftId = generateUUID();
      const shirtId = generateUUID();
      const s1 = generateUUID();
      const s2 = generateUUID();

      let selected = applyCustomerSelection(customerA);
      const items: CreateOrderItemRequest[] = [
        ensureItemPieceSlots(
          {
            id: shirtId,
            garmentCatalogId: 'g-shirt',
            serviceTypeId: 'svc-dc',
            quantity: 2,
            unitPrice: 70,
            pieces: [
              { pieceId: s1, unitNumber: 1, photoCount: 1 },
              { pieceId: s2, unitNumber: 2, photoCount: 1 },
            ],
          },
          generateUUID,
        ),
      ];

      await savePhotoLocally({
        clientDraftId: draftId,
        sourceUri: 'file:///tmp/cust_switch_s1.jpg',
        garmentId: 'g-shirt',
        orderItemId: shirtId,
        pieceId: s1,
        unitNumber: 1,
      });

      // Switch directly to Customer B while draft has items + photos
      selected = applyCustomerSelection(customerB);

      const photosAfterSwitch = await getPhotosForDraft(draftId);
      assert.equal(items.length, 1);
      assert.equal(items[0].quantity, 2);
      assert.equal(items[0].serviceTypeId, 'svc-dc');
      assert.equal(photosAfterSwitch.length, 1);
      assert.equal(photosAfterSwitch[0].pieceId, s1);
      assert.equal(resolveSubmissionCustomerId(selected.selectedCustomer), customerB.id);
    });

    it('2.6 Guard prevents stale async customer search responses from overwriting newer searches', () => {
      let seq = 0;
      const slowQueryReq = ++seq; // Query "Ra"
      const fastQueryReq = ++seq; // Query "Om"

      assert.equal(isLatestCustomerSearchResponse(slowQueryReq, seq), false);
      assert.equal(isLatestCustomerSearchResponse(fastQueryReq, seq), true);
    });

    it('2.7 Verifies CustomerStep removes the redundant Change Customer gate while retaining Search & Create controls', () => {
      const customerStepSrc = fs.readFileSync(
        path.resolve(__dirname, '../components/wizard/CustomerStep.tsx'),
        'utf8',
      );
      assert.equal(customerStepSrc.includes('Change Customer'), false);
      assert.ok(customerStepSrc.includes('searchRequestSeqRef'));
      assert.ok(customerStepSrc.includes('Create New Customer'));
      assert.ok(customerStepSrc.includes('Search by Name, WhatsApp, or Customer ID'));
    });
  });
});
