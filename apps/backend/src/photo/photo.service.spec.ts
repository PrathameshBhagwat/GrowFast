import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException, BadRequestException } from '@nestjs/common';
import { PhotoService } from './photo.service';
import { PhotoStorageService } from './photo-storage.service';
import { PrismaService } from '../prisma/prisma.service';
import { PhotoType } from '@growfast/shared-types';

// ── Mock PrismaService ──────────────────────────────────────────────

const mockPrismaService = {
  order: {
    findUnique: jest.fn(),
  },
  orderItem: {
    findUnique: jest.fn(),
  },
  orderPhoto: {
    create: jest.fn(),
    findMany: jest.fn(),
    findUnique: jest.fn(),
    count: jest.fn(),
    delete: jest.fn(),
  },
  physicalGarment: {
    findUnique: jest.fn(),
    count: jest.fn(),
  },
  deliveryRecord: {
    count: jest.fn(),
  },
};

// ── Mock PhotoStorageService ────────────────────────────────────────

const mockStorageService = {
  store: jest.fn(),
  getAccessUrl: jest.fn(),
  delete: jest.fn(),
};

// ── Test helpers ────────────────────────────────────────────────────

function createMockFile(overrides?: Partial<Express.Multer.File>): Express.Multer.File {
  return {
    fieldname: 'file',
    originalname: 'test-photo.jpg',
    encoding: '7bit',
    mimetype: 'image/jpeg',
    size: 1024 * 100, // 100KB
    buffer: Buffer.from('fake-image-data'),
    destination: '',
    filename: '',
    path: '',
    stream: null as any,
    ...overrides,
  };
}

const MOCK_STORE_ID = 'store-001';
const MOCK_ORDER = { id: 'order-001', storeId: MOCK_STORE_ID };
const MOCK_ORDER_ITEM = { id: 'item-001', orderId: 'order-001' };
const MOCK_ORDER_ITEM_WRONG_ORDER = { id: 'item-002', orderId: 'order-999' };

const MOCK_STORED_URL = 'uploads/photos/order-00/front_mock-uuid.jpg';

const MOCK_PHOTO_RECORD = {
  id: 'photo-001',
  orderId: 'order-001',
  orderItemId: null,
  type: 'FRONT',
  url: MOCK_STORED_URL,
  uploadedAt: new Date('2026-08-25T10:00:00Z'),
};

// ────────────────────────────────────────────────────────────────────

describe('PhotoService', () => {
  let service: PhotoService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PhotoService,
        { provide: PrismaService, useValue: mockPrismaService },
        { provide: PhotoStorageService, useValue: mockStorageService },
      ],
    }).compile();

    service = module.get<PhotoService>(PhotoService);
    jest.clearAllMocks();
    mockStorageService.getAccessUrl.mockImplementation(async (url: string) => url);
  });

  // ── VALIDATION TESTS ──────────────────────────────────────────────

  describe('Validation', () => {
    it('should accept a valid photo upload', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue(MOCK_ORDER);
      mockStorageService.store.mockResolvedValue(MOCK_STORED_URL);
      mockPrismaService.orderPhoto.create.mockResolvedValue(MOCK_PHOTO_RECORD);

      const result = await service.uploadPhoto(
        { orderId: 'order-001', type: PhotoType.FRONT },
        createMockFile(),
        MOCK_STORE_ID,
      );

      expect(result).toBeDefined();
      expect(result.id).toBe('photo-001');
      expect(result.type).toBe('FRONT');
      expect(mockStorageService.store).toHaveBeenCalledTimes(1);
      expect(mockPrismaService.orderPhoto.create).toHaveBeenCalledTimes(1);
    });

    it('should reject unsupported MIME type', async () => {
      await expect(
        service.uploadPhoto(
          { orderId: 'order-001', type: PhotoType.FRONT },
          createMockFile({ mimetype: 'application/pdf' }),
          MOCK_STORE_ID,
        ),
      ).rejects.toThrow(BadRequestException);

      expect(mockStorageService.store).not.toHaveBeenCalled();
      expect(mockPrismaService.orderPhoto.create).not.toHaveBeenCalled();
    });

    it('should reject oversized photo', async () => {
      await expect(
        service.uploadPhoto(
          { orderId: 'order-001', type: PhotoType.FRONT },
          createMockFile({ size: 50 * 1024 * 1024 }), // 50MB
          MOCK_STORE_ID,
        ),
      ).rejects.toThrow(BadRequestException);

      expect(mockStorageService.store).not.toHaveBeenCalled();
    });

    it('should reject when no file is provided', async () => {
      await expect(
        service.uploadPhoto(
          { orderId: 'order-001', type: PhotoType.FRONT },
          null as any,
          MOCK_STORE_ID,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject unsupported file extension', async () => {
      await expect(
        service.uploadPhoto(
          { orderId: 'order-001', type: PhotoType.FRONT },
          createMockFile({ originalname: 'test.gif', mimetype: 'image/jpeg' }),
          MOCK_STORE_ID,
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  // ── ASSOCIATION TESTS ─────────────────────────────────────────────

  describe('Association', () => {
    it('should accept valid orderId', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue(MOCK_ORDER);
      mockStorageService.store.mockResolvedValue(MOCK_STORED_URL);
      mockPrismaService.orderPhoto.create.mockResolvedValue(MOCK_PHOTO_RECORD);

      const result = await service.uploadPhoto(
        { orderId: 'order-001', type: PhotoType.FRONT },
        createMockFile(),
        MOCK_STORE_ID,
      );

      expect(result).toBeDefined();
      expect(mockPrismaService.order.findUnique).toHaveBeenCalledWith({
        where: { id: 'order-001' },
        select: { id: true, storeId: true, status: true },
      });
    });

    it('should reject photo upload when order is CANCELLED', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue({
        id: 'order-001',
        storeId: MOCK_STORE_ID,
        status: 'CANCELLED',
      });

      await expect(
        service.uploadPhoto(
          { orderId: 'order-001', type: PhotoType.FRONT },
          createMockFile(),
          MOCK_STORE_ID,
        ),
      ).rejects.toThrow(BadRequestException);

      expect(mockStorageService.store).not.toHaveBeenCalled();
    });

    it('should reject photo upload when orderItem is CANCELLED', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue({
        id: 'order-001',
        storeId: MOCK_STORE_ID,
        status: 'PROCESSING',
      });
      mockPrismaService.orderItem.findUnique.mockResolvedValue({
        id: 'item-001',
        orderId: 'order-001',
        itemStatus: 'CANCELLED',
      });

      await expect(
        service.uploadPhoto(
          { orderId: 'order-001', orderItemId: 'item-001', type: PhotoType.FRONT },
          createMockFile(),
          MOCK_STORE_ID,
        ),
      ).rejects.toThrow(BadRequestException);

      expect(mockStorageService.store).not.toHaveBeenCalled();
    });

    it('should reject photo upload when physicalGarment is cancelled', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue({
        id: 'order-001',
        storeId: MOCK_STORE_ID,
        status: 'PROCESSING',
      });
      mockPrismaService.orderItem.findUnique.mockResolvedValue({
        id: 'item-001',
        orderId: 'order-001',
        itemStatus: 'PROCESSING',
      });
      mockPrismaService.physicalGarment.findUnique.mockResolvedValue({
        id: 'pg-1',
        orderItemId: 'item-001',
        isCancelled: true,
        orderItem: {
          orderId: 'order-001',
          itemStatus: 'PROCESSING',
          order: { storeId: MOCK_STORE_ID },
        },
      });

      await expect(
        service.uploadPhoto(
          {
            orderId: 'order-001',
            orderItemId: 'item-001',
            physicalGarmentId: 'pg-1',
            type: PhotoType.FRONT,
          },
          createMockFile(),
          MOCK_STORE_ID,
        ),
      ).rejects.toThrow(BadRequestException);

      expect(mockStorageService.store).not.toHaveBeenCalled();
    });

    it('should reject missing order', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue(null);

      await expect(
        service.uploadPhoto(
          { orderId: 'order-nonexistent', type: PhotoType.FRONT },
          createMockFile(),
          MOCK_STORE_ID,
        ),
      ).rejects.toThrow(NotFoundException);

      expect(mockStorageService.store).not.toHaveBeenCalled();
    });

    it('should accept valid orderItemId belonging to the order', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue(MOCK_ORDER);
      mockPrismaService.orderItem.findUnique.mockResolvedValue(MOCK_ORDER_ITEM);
      mockStorageService.store.mockResolvedValue(MOCK_STORED_URL);
      mockPrismaService.orderPhoto.create.mockResolvedValue({
        ...MOCK_PHOTO_RECORD,
        orderItemId: 'item-001',
      });

      const result = await service.uploadPhoto(
        { orderId: 'order-001', orderItemId: 'item-001', type: PhotoType.DAMAGE },
        createMockFile(),
        MOCK_STORE_ID,
      );

      expect(result).toBeDefined();
    });

    it('should reject missing order item', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue(MOCK_ORDER);
      mockPrismaService.orderItem.findUnique.mockResolvedValue(null);

      await expect(
        service.uploadPhoto(
          { orderId: 'order-001', orderItemId: 'item-nonexistent', type: PhotoType.FRONT },
          createMockFile(),
          MOCK_STORE_ID,
        ),
      ).rejects.toThrow(NotFoundException);

      expect(mockStorageService.store).not.toHaveBeenCalled();
    });

    it('should reject order item belonging to a different order', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue(MOCK_ORDER);
      mockPrismaService.orderItem.findUnique.mockResolvedValue(MOCK_ORDER_ITEM_WRONG_ORDER);

      await expect(
        service.uploadPhoto(
          { orderId: 'order-001', orderItemId: 'item-002', type: PhotoType.FRONT },
          createMockFile(),
          MOCK_STORE_ID,
        ),
      ).rejects.toThrow(BadRequestException);

      expect(mockStorageService.store).not.toHaveBeenCalled();
    });

    it('should accept valid physicalGarmentId belonging to the order and store', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue(MOCK_ORDER);
      mockPrismaService.physicalGarment.findUnique.mockResolvedValue({
        id: 'garment-001',
        orderItemId: 'item-001',
        orderItem: { orderId: 'order-001', order: { storeId: MOCK_STORE_ID } },
      });
      mockStorageService.store.mockResolvedValue(MOCK_STORED_URL);
      mockPrismaService.orderPhoto.create.mockResolvedValue(MOCK_PHOTO_RECORD);

      const result = await service.uploadPhoto(
        { orderId: 'order-001', physicalGarmentId: 'garment-001', type: PhotoType.FRONT },
        createMockFile(),
        MOCK_STORE_ID,
      );
      expect(result).toBeDefined();
    });

    it('should reject physicalGarmentId belonging to a different store', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue(MOCK_ORDER);
      mockPrismaService.physicalGarment.findUnique.mockResolvedValue({
        id: 'garment-002',
        orderItemId: 'item-001',
        orderItem: { orderId: 'order-001', order: { storeId: 'store-wrong' } },
      });

      await expect(
        service.uploadPhoto(
          { orderId: 'order-001', physicalGarmentId: 'garment-002', type: PhotoType.FRONT },
          createMockFile(),
          MOCK_STORE_ID,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject physicalGarmentId belonging to a different order', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue(MOCK_ORDER);
      mockPrismaService.physicalGarment.findUnique.mockResolvedValue({
        id: 'garment-003',
        orderItemId: 'item-002',
        orderItem: { orderId: 'order-999', order: { storeId: MOCK_STORE_ID } },
      });

      await expect(
        service.uploadPhoto(
          { orderId: 'order-001', physicalGarmentId: 'garment-003', type: PhotoType.FRONT },
          createMockFile(),
          MOCK_STORE_ID,
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  // ── PERSISTENCE / FAILURE CONSISTENCY TESTS ───────────────────────

  describe('Failure Consistency', () => {
    it('should create OrderPhoto metadata on successful storage', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue(MOCK_ORDER);
      mockStorageService.store.mockResolvedValue(MOCK_STORED_URL);
      mockPrismaService.orderPhoto.create.mockResolvedValue(MOCK_PHOTO_RECORD);

      await service.uploadPhoto(
        { orderId: 'order-001', type: PhotoType.FRONT },
        createMockFile(),
        MOCK_STORE_ID,
      );

      expect(mockPrismaService.orderPhoto.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          orderId: 'order-001',
          orderItemId: null,
          type: PhotoType.FRONT,
          url: MOCK_STORED_URL,
        }),
      });
    });

    it('should NOT create metadata when storage fails', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue(MOCK_ORDER);
      mockStorageService.store.mockRejectedValue(new Error('Storage write failed'));

      await expect(
        service.uploadPhoto(
          { orderId: 'order-001', type: PhotoType.FRONT },
          createMockFile(),
          MOCK_STORE_ID,
        ),
      ).rejects.toThrow(BadRequestException);

      expect(mockPrismaService.orderPhoto.create).not.toHaveBeenCalled();
    });

    it('should attempt storage cleanup when DB persistence fails', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue(MOCK_ORDER);
      mockStorageService.store.mockResolvedValue(MOCK_STORED_URL);
      mockPrismaService.orderPhoto.create.mockRejectedValue(new Error('DB write failed'));
      mockStorageService.delete.mockResolvedValue(undefined);

      await expect(
        service.uploadPhoto(
          { orderId: 'order-001', type: PhotoType.FRONT },
          createMockFile(),
          MOCK_STORE_ID,
        ),
      ).rejects.toThrow(BadRequestException);

      // Should have attempted cleanup
      expect(mockStorageService.delete).toHaveBeenCalledWith(MOCK_STORED_URL);
    });

    it('should still throw when both DB and cleanup fail', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue(MOCK_ORDER);
      mockStorageService.store.mockResolvedValue(MOCK_STORED_URL);
      mockPrismaService.orderPhoto.create.mockRejectedValue(new Error('DB write failed'));
      mockStorageService.delete.mockRejectedValue(new Error('Cleanup failed'));

      await expect(
        service.uploadPhoto(
          { orderId: 'order-001', type: PhotoType.FRONT },
          createMockFile(),
          MOCK_STORE_ID,
        ),
      ).rejects.toThrow(BadRequestException);

      // Cleanup was attempted even though it failed
      expect(mockStorageService.delete).toHaveBeenCalledWith(MOCK_STORED_URL);
    });
  });

  // ── RETRIEVAL TESTS ───────────────────────────────────────────────

  describe('Retrieval', () => {
    it('should return photos for the requested order', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue(MOCK_ORDER);
      mockPrismaService.orderPhoto.findMany.mockResolvedValue([
        MOCK_PHOTO_RECORD,
        { ...MOCK_PHOTO_RECORD, id: 'photo-002', type: 'BACK' },
      ]);
      mockStorageService.getAccessUrl.mockImplementation(async (url: string) => url);

      const result = await service.getOrderPhotos('order-001', MOCK_STORE_ID);

      expect(result).toHaveLength(2);
      expect(result[0].id).toBe('photo-001');
      expect(result[1].id).toBe('photo-002');
      expect(mockPrismaService.orderPhoto.findMany).toHaveBeenCalledWith({
        where: { orderId: 'order-001' },
        orderBy: { uploadedAt: 'desc' },
      });
    });

    it('should return empty array when order has no photos', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue(MOCK_ORDER);
      mockPrismaService.orderPhoto.findMany.mockResolvedValue([]);
      mockStorageService.getAccessUrl.mockImplementation(async (url: string) => url);

      const result = await service.getOrderPhotos('order-001', MOCK_STORE_ID);

      expect(result).toHaveLength(0);
    });

    it('should reject retrieval for non-existent order', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue(null);

      await expect(service.getOrderPhotos('order-nonexistent', MOCK_STORE_ID)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should only return photos belonging to the requested order', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue(MOCK_ORDER);
      mockPrismaService.orderPhoto.findMany.mockResolvedValue([MOCK_PHOTO_RECORD]);
      mockStorageService.getAccessUrl.mockImplementation(async (url: string) => url);

      await service.getOrderPhotos('order-001', MOCK_STORE_ID);

      // Verify the query filters by orderId
      expect(mockPrismaService.orderPhoto.findMany).toHaveBeenCalledWith({
        where: { orderId: 'order-001' },
        orderBy: { uploadedAt: 'desc' },
      });
    });
  });

  // ── STORE SCOPING TESTS ───────────────────────────────────────────

  describe('Store Scoping', () => {
    it('should allow upload when storeId matches the order', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue(MOCK_ORDER);
      mockStorageService.store.mockResolvedValue(MOCK_STORED_URL);
      mockPrismaService.orderPhoto.create.mockResolvedValue(MOCK_PHOTO_RECORD);

      const result = await service.uploadPhoto(
        { orderId: 'order-001', type: PhotoType.FRONT },
        createMockFile(),
        MOCK_STORE_ID,
      );

      expect(result).toBeDefined();
      expect(result.id).toBe('photo-001');
    });

    it('should reject upload when storeId does not match the order', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue({
        ...MOCK_ORDER,
        storeId: 'store-other',
      });

      await expect(
        service.uploadPhoto(
          { orderId: 'order-001', type: PhotoType.FRONT },
          createMockFile(),
          MOCK_STORE_ID,
        ),
      ).rejects.toThrow(NotFoundException);

      expect(mockStorageService.store).not.toHaveBeenCalled();
    });

    it('should allow retrieval when storeId matches the order', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue(MOCK_ORDER);
      mockPrismaService.orderPhoto.findMany.mockResolvedValue([MOCK_PHOTO_RECORD]);
      mockStorageService.getAccessUrl.mockImplementation(async (url: string) => url);

      const result = await service.getOrderPhotos('order-001', MOCK_STORE_ID);

      expect(result).toHaveLength(1);
    });

    it('should reject retrieval when storeId does not match the order', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue({
        ...MOCK_ORDER,
        storeId: 'store-other',
      });

      await expect(service.getOrderPhotos('order-001', MOCK_STORE_ID)).rejects.toThrow(
        NotFoundException,
      );

      expect(mockPrismaService.orderPhoto.findMany).not.toHaveBeenCalled();
    });
  });

  // ── SECURITY TESTS ────────────────────────────────────────────────

  describe('Security', () => {
    it('should generate unpredictable, tenant-safe object keys', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue(MOCK_ORDER);
      mockStorageService.store.mockResolvedValue(MOCK_STORED_URL);
      mockPrismaService.orderPhoto.create.mockResolvedValue(MOCK_PHOTO_RECORD);

      await service.uploadPhoto(
        { orderId: 'order-001', type: PhotoType.FRONT },
        createMockFile(),
        MOCK_STORE_ID,
      );

      // Verify the key passed to storage is tenant-safe with storeId and orderId
      const storeCall = mockStorageService.store.mock.calls[0];
      const key = storeCall[0] as string;

      expect(key).not.toBe('order-001/front.jpg');
      expect(key).toMatch(/^stores\/store-001\/orders\/order-001\/front_[a-f0-9-]+\.jpg$/);
    });

    it('should generate tenant-safe keys for physical garments', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue(MOCK_ORDER);
      mockPrismaService.physicalGarment.findUnique.mockResolvedValue({
        id: 'garment-123',
        orderItemId: 'item-001',
        orderItem: { orderId: 'order-001', order: { storeId: MOCK_STORE_ID } },
      });
      mockStorageService.store.mockResolvedValue(MOCK_STORED_URL);
      mockPrismaService.orderPhoto.create.mockResolvedValue(MOCK_PHOTO_RECORD);

      await service.uploadPhoto(
        { orderId: 'order-001', physicalGarmentId: 'garment-123', type: PhotoType.STAIN },
        createMockFile(),
        MOCK_STORE_ID,
      );

      const key = mockStorageService.store.mock.calls[0][0] as string;
      expect(key).toMatch(
        /^stores\/store-001\/orders\/order-001\/garments\/garment-123\/stain_[a-f0-9-]+\.jpg$/,
      );
    });

    it('should generate tenant-safe keys for delivery proof photos', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue(MOCK_ORDER);
      mockStorageService.store.mockResolvedValue(MOCK_STORED_URL);
      mockPrismaService.orderPhoto.create.mockResolvedValue(MOCK_PHOTO_RECORD);

      await service.uploadPhoto(
        { orderId: 'order-001', type: PhotoType.DELIVERY_PROOF },
        createMockFile(),
        MOCK_STORE_ID,
      );

      const key = mockStorageService.store.mock.calls[0][0] as string;
      expect(key).toMatch(
        /^stores\/store-001\/orders\/order-001\/delivery\/delivery_proof_[a-f0-9-]+\.jpg$/,
      );
    });

    it('supports multiple photos per garment independently without overwriting', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue(MOCK_ORDER);
      mockPrismaService.physicalGarment.findUnique.mockResolvedValue({
        id: 'garment-123',
        orderItemId: 'item-001',
        orderItem: { orderId: 'order-001', order: { storeId: MOCK_STORE_ID } },
      });
      mockStorageService.store.mockResolvedValue(MOCK_STORED_URL);
      mockPrismaService.orderPhoto.create
        .mockResolvedValueOnce({ ...MOCK_PHOTO_RECORD, id: 'photo-1', type: 'FRONT' })
        .mockResolvedValueOnce({ ...MOCK_PHOTO_RECORD, id: 'photo-2', type: 'BACK' });

      const photo1 = await service.uploadPhoto(
        { orderId: 'order-001', physicalGarmentId: 'garment-123', type: PhotoType.FRONT },
        createMockFile(),
        MOCK_STORE_ID,
      );
      const photo2 = await service.uploadPhoto(
        { orderId: 'order-001', physicalGarmentId: 'garment-123', type: PhotoType.BACK },
        createMockFile(),
        MOCK_STORE_ID,
      );

      expect(photo1.id).toBe('photo-1');
      expect(photo2.id).toBe('photo-2');
      expect(mockStorageService.store).toHaveBeenCalledTimes(2);
      expect(mockPrismaService.orderPhoto.create).toHaveBeenCalledTimes(2);

      const key1 = mockStorageService.store.mock.calls[0][0] as string;
      const key2 = mockStorageService.store.mock.calls[1][0] as string;
      expect(key1).not.toBe(key2);
    });

    it('should not expose storage credentials in the response', async () => {
      mockPrismaService.order.findUnique.mockResolvedValue(MOCK_ORDER);
      mockStorageService.store.mockResolvedValue(MOCK_STORED_URL);
      mockPrismaService.orderPhoto.create.mockResolvedValue(MOCK_PHOTO_RECORD);

      const result = await service.uploadPhoto(
        { orderId: 'order-001', type: PhotoType.FRONT },
        createMockFile(),
        MOCK_STORE_ID,
      );

      // Response should contain the DTO fields, no credentials
      expect(result).toHaveProperty('id');
      expect(result).toHaveProperty('url');
      expect(result).toHaveProperty('type');
      expect(result).toHaveProperty('uploadedAt');
      expect(result).not.toHaveProperty('accessKey');
      expect(result).not.toHaveProperty('secret');
      expect(result).not.toHaveProperty('bucket');
    });
  });

  // ── DELETE PHOTO TESTS ────────────────────────────────────────────

  describe('Photo Deletion & Readiness Safety', () => {
    it('deletes only the selected photo and removes unshared storage object', async () => {
      mockPrismaService.orderPhoto.findUnique.mockResolvedValue({
        id: 'photo-del-1',
        orderId: 'order-001',
        orderItemId: 'item-001',
        physicalGarmentId: 'pg-1',
        url: MOCK_STORED_URL,
        order: {
          id: 'order-001',
          storeId: MOCK_STORE_ID,
          status: 'PROCESSING',
          pickupType: 'STORE_PICKUP',
          deliveredAt: null,
          items: [{ itemStatus: 'PROCESSING' }],
        },
        orderItem: { id: 'item-001', itemStatus: 'PROCESSING' },
        physicalGarment: { id: 'pg-1', isReady: false, isCancelled: false, isDelivered: false },
      });
      mockPrismaService.orderPhoto.count.mockResolvedValueOnce(0); // not shared with other OrderPhoto
      mockPrismaService.deliveryRecord.count.mockResolvedValueOnce(0);
      mockPrismaService.orderPhoto.delete.mockResolvedValue({ id: 'photo-del-1' });

      const result = await service.deletePhoto('photo-del-1', MOCK_STORE_ID);

      expect(result).toEqual({
        deletedId: 'photo-del-1',
        orderId: 'order-001',
        orderItemId: 'item-001',
        physicalGarmentId: 'pg-1',
      });
      expect(mockPrismaService.orderPhoto.delete).toHaveBeenCalledWith({
        where: { id: 'photo-del-1' },
      });
      expect(mockStorageService.delete).toHaveBeenCalledWith(MOCK_STORED_URL);
    });

    it('preserves storage file when URL is still referenced by another OrderPhoto', async () => {
      mockPrismaService.orderPhoto.findUnique.mockResolvedValue({
        id: 'photo-del-2',
        orderId: 'order-001',
        orderItemId: 'item-001',
        physicalGarmentId: 'pg-1',
        url: MOCK_STORED_URL,
        order: {
          id: 'order-001',
          storeId: MOCK_STORE_ID,
          status: 'RECEIVED',
          pickupType: 'STORE_PICKUP',
          deliveredAt: null,
          items: [{ itemStatus: 'RECEIVED' }],
        },
        orderItem: { id: 'item-001', itemStatus: 'RECEIVED' },
        physicalGarment: { id: 'pg-1', isReady: false, isCancelled: false, isDelivered: false },
      });
      mockPrismaService.orderPhoto.count.mockResolvedValueOnce(1);
      mockPrismaService.deliveryRecord.count.mockResolvedValueOnce(0);
      mockPrismaService.orderPhoto.delete.mockResolvedValue({ id: 'photo-del-2' });

      await service.deletePhoto('photo-del-2', MOCK_STORE_ID);

      expect(mockPrismaService.orderPhoto.delete).toHaveBeenCalledTimes(1);
      expect(mockStorageService.delete).not.toHaveBeenCalled();
    });

    it('enforces branch isolation on deletePhoto', async () => {
      mockPrismaService.orderPhoto.findUnique.mockResolvedValue({
        id: 'photo-other-branch',
        orderId: 'order-999',
        orderItemId: 'item-999',
        physicalGarmentId: 'pg-999',
        url: MOCK_STORED_URL,
        order: {
          id: 'order-999',
          storeId: 'other-store-999',
          status: 'RECEIVED',
          pickupType: 'STORE_PICKUP',
          deliveredAt: null,
          items: [{ itemStatus: 'RECEIVED' }],
        },
        orderItem: null,
        physicalGarment: null,
      });

      await expect(service.deletePhoto('photo-other-branch', MOCK_STORE_ID)).rejects.toThrow(
        NotFoundException,
      );
      expect(mockPrismaService.orderPhoto.delete).not.toHaveBeenCalled();
    });

    it('blocks deleting the last photo on an already-Ready walk-in garment (while allowing Replace)', async () => {
      mockPrismaService.orderPhoto.findUnique.mockResolvedValue({
        id: 'photo-ready-only',
        orderId: 'order-001',
        orderItemId: 'item-001',
        physicalGarmentId: 'pg-ready-1',
        url: MOCK_STORED_URL,
        order: {
          id: 'order-001',
          storeId: MOCK_STORE_ID,
          status: 'READY',
          pickupType: 'STORE_PICKUP',
          deliveredAt: null,
          items: [{ itemStatus: 'READY' }],
        },
        orderItem: { id: 'item-001', itemStatus: 'READY' },
        physicalGarment: {
          id: 'pg-ready-1',
          isReady: true,
          isCancelled: false,
          isDelivered: false,
        },
      });
      mockPrismaService.physicalGarment.count.mockResolvedValueOnce(2);
      mockPrismaService.orderPhoto.count.mockResolvedValueOnce(0); // 0 remaining after delete

      await expect(service.deletePhoto('photo-ready-only', MOCK_STORE_ID)).rejects.toThrow(
        BadRequestException,
      );
      expect(mockPrismaService.orderPhoto.delete).not.toHaveBeenCalled();

      // Now simulate Replace: replacement photo already uploaded, so remaining count === 1
      mockPrismaService.orderPhoto.findUnique.mockResolvedValue({
        id: 'photo-ready-only',
        orderId: 'order-001',
        orderItemId: 'item-001',
        physicalGarmentId: 'pg-ready-1',
        url: MOCK_STORED_URL,
        order: {
          id: 'order-001',
          storeId: MOCK_STORE_ID,
          status: 'READY',
          pickupType: 'STORE_PICKUP',
          deliveredAt: null,
          items: [{ itemStatus: 'READY' }],
        },
        orderItem: { id: 'item-001', itemStatus: 'READY' },
        physicalGarment: {
          id: 'pg-ready-1',
          isReady: true,
          isCancelled: false,
          isDelivered: false,
        },
      });
      mockPrismaService.physicalGarment.count.mockResolvedValueOnce(2);
      mockPrismaService.orderPhoto.count
        .mockResolvedValueOnce(1) // 1 replacement photo remains for pg-ready-1
        .mockResolvedValueOnce(0); // url is not shared
      mockPrismaService.deliveryRecord.count.mockResolvedValueOnce(0);
      mockPrismaService.orderPhoto.delete.mockResolvedValue({ id: 'photo-ready-only' });

      const replaceCleanup = await service.deletePhoto('photo-ready-only', MOCK_STORE_ID);
      expect(replaceCleanup.deletedId).toBe('photo-ready-only');
    });

    it('blocks deleting photos on cancelled or delivered orders', async () => {
      mockPrismaService.orderPhoto.findUnique.mockResolvedValueOnce({
        id: 'photo-cancelled',
        orderId: 'order-001',
        orderItemId: 'item-001',
        physicalGarmentId: 'pg-1',
        url: MOCK_STORED_URL,
        order: {
          id: 'order-001',
          storeId: MOCK_STORE_ID,
          status: 'CANCELLED',
          pickupType: 'STORE_PICKUP',
          deliveredAt: null,
          items: [{ itemStatus: 'CANCELLED' }],
        },
        orderItem: null,
        physicalGarment: null,
      });

      await expect(service.deletePhoto('photo-cancelled', MOCK_STORE_ID)).rejects.toThrow(
        BadRequestException,
      );

      mockPrismaService.orderPhoto.findUnique.mockResolvedValueOnce({
        id: 'photo-delivered',
        orderId: 'order-001',
        orderItemId: 'item-001',
        physicalGarmentId: 'pg-1',
        url: MOCK_STORED_URL,
        order: {
          id: 'order-001',
          storeId: MOCK_STORE_ID,
          status: 'DELIVERED',
          pickupType: 'STORE_PICKUP',
          deliveredAt: new Date('2026-11-27T10:00:00Z'),
          items: [{ itemStatus: 'DELIVERED' }],
        },
        orderItem: null,
        physicalGarment: null,
      });

      await expect(service.deletePhoto('photo-delivered', MOCK_STORE_ID)).rejects.toThrow(
        BadRequestException,
      );
    });
  });
});
