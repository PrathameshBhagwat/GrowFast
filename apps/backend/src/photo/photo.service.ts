import { Injectable, Logger, NotFoundException, BadRequestException } from '@nestjs/common';
import * as crypto from 'crypto';
import * as path from 'path';
import { PrismaService } from '../prisma/prisma.service';
import { PhotoStorageService } from './photo-storage.service';
import { UploadPhotoDto } from './dto/upload-photo.dto';
import {
  PHOTO_MAX_FILE_SIZE,
  PHOTO_ALLOWED_MIME_TYPES,
  PHOTO_ALLOWED_EXTENSIONS,
} from './photo.constants';
import {
  DEFAULT_PHOTO_RETENTION_DAYS,
  computeRemainingRetentionExpirySeconds,
  isOrderPhotoRetentionExpired as checkOrderPhotoRetentionExpired,
} from './photo-retention.util';
import {
  isPhotoRequiredForOrder,
  OrderStatus,
  PickupType,
  type OrderPhotoDTO,
} from '@growfast/shared-types';

/**
 * PhotoService — core business logic for photo upload and retrieval.
 *
 * Responsibilities:
 * - Validate upload requests (order existence, item ownership, file type/size)
 * - Generate secure, unpredictable object keys
 * - Delegate storage to PhotoStorageService abstraction
 * - Persist OrderPhoto metadata in PostgreSQL via Prisma
 * - Handle failure consistency (storage ↔ database)
 * - Retrieve and map photos to OrderPhotoDTO
 */
@Injectable()
export class PhotoService {
  private readonly logger = new Logger(PhotoService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: PhotoStorageService,
  ) {}

  /**
   * Upload a photo: validate → generate key → store → persist metadata.
   *
   * Failure consistency:
   * - Validation fails → nothing stored, nothing persisted
   * - Storage fails → no metadata created
   * - Storage succeeds, DB fails → attempt storage cleanup, throw error
   */
  async uploadPhoto(
    dto: UploadPhotoDto,
    file: Express.Multer.File,
    storeId: string,
  ): Promise<OrderPhotoDTO> {
    // ── 1. Validate file ──────────────────────────────────────────
    this.validateFile(file);

    // ── 2. Validate order exists and belongs to the user's store ─
    const order = await this.prisma.order.findUnique({
      where: { id: dto.orderId },
      select: { id: true, storeId: true, status: true },
    });

    if (!order || (storeId && order.storeId !== storeId)) {
      throw new NotFoundException('Order not found');
    }

    if (order.status === 'CANCELLED') {
      throw new BadRequestException('Cannot upload photos to a cancelled order');
    }

    // ── 3. Validate order item (if provided) ──────────────────────
    if (dto.orderItemId) {
      const orderItem = await this.prisma.orderItem.findUnique({
        where: { id: dto.orderItemId },
        select: { id: true, orderId: true, itemStatus: true },
      });

      if (!orderItem) {
        throw new NotFoundException('Order item not found');
      }

      if (orderItem.orderId !== dto.orderId) {
        throw new BadRequestException('Order item does not belong to the specified order');
      }

      if (orderItem.itemStatus === 'CANCELLED') {
        throw new BadRequestException('Cannot upload photos to a cancelled order item');
      }
    }

    // ── 3.5 Validate physical garment (if provided) ───────────────
    if (dto.physicalGarmentId) {
      const garment = await this.prisma.physicalGarment.findUnique({
        where: { id: dto.physicalGarmentId },
        select: {
          id: true,
          orderItemId: true,
          isCancelled: true,
          orderItem: {
            select: { orderId: true, itemStatus: true, order: { select: { storeId: true } } },
          },
        },
      });

      if (!garment) {
        throw new NotFoundException('Physical garment not found');
      }

      if (garment.isCancelled || garment.orderItem?.itemStatus === 'CANCELLED') {
        throw new BadRequestException('Cannot upload photos to a cancelled garment');
      }

      if (
        garment.orderItem.orderId !== dto.orderId ||
        garment.orderItem.order.storeId !== storeId
      ) {
        throw new BadRequestException(
          'Physical garment does not belong to the specified order or store',
        );
      }

      if (dto.orderItemId && garment.orderItemId !== dto.orderItemId) {
        throw new BadRequestException(
          'Physical garment does not belong to the specified order item',
        );
      }
    }

    // ── 4. Generate secure object key ─────────────────────────────
    const extension = this.extractExtension(file.originalname, file.mimetype);
    const objectKey = this.generateObjectKey(
      storeId,
      dto.orderId,
      dto.type,
      extension,
      dto.physicalGarmentId,
    );

    // ── 5. Store file ─────────────────────────────────────────────
    let storedUrl: string;
    try {
      storedUrl = await this.storage.store(objectKey, file.buffer, file.mimetype);
    } catch (error) {
      this.logger.error('Photo storage failed', error instanceof Error ? error.stack : undefined);
      throw new BadRequestException('Failed to store photo');
    }

    // ── 6. Persist metadata ───────────────────────────────────────
    try {
      const photo = await this.prisma.orderPhoto.create({
        data: {
          orderId: dto.orderId,
          orderItemId: dto.orderItemId || null,
          physicalGarmentId: dto.physicalGarmentId || null,
          type: dto.type,
          url: storedUrl,
        },
      });

      const resultDto = this.mapToDto(photo);
      resultDto.url = await this.storage.getAccessUrl(photo.url);
      return resultDto;
    } catch (error) {
      // Storage succeeded but DB failed — attempt cleanup
      this.logger.error(
        'Photo metadata persistence failed, attempting storage cleanup',
        error instanceof Error ? error.stack : undefined,
      );

      try {
        await this.storage.delete(storedUrl);
        this.logger.log(`Cleaned up orphaned storage object: ${objectKey}`);
      } catch (cleanupError) {
        this.logger.warn(
          `Failed to clean up orphaned storage object: ${objectKey}`,
          cleanupError instanceof Error ? cleanupError.stack : undefined,
        );
      }

      throw new BadRequestException('Failed to save photo metadata');
    }
  }

  /**
   * Retrieve all photos for a given order.
   * If the order has been delivered for 10 full days or more,
   * photos are expired under the 10-day retention rule and are not returned.
   */
  async getOrderPhotos(orderId: string, storeId: string): Promise<OrderPhotoDTO[]> {
    // Verify order exists and belongs to the user's store
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        storeId: true,
        status: true,
        deliveredAt: true,
        items: { select: { itemStatus: true } },
      },
    });

    if (!order || (storeId && order.storeId !== storeId)) {
      throw new NotFoundException('Order not found');
    }

    // 10-day retention gatekeeping: if order was delivered >= 10 days ago, photos cannot be fetched
    if (this.isOrderPhotoRetentionExpired(order)) {
      return [];
    }

    const photos = await this.prisma.orderPhoto.findMany({
      where: { orderId },
      orderBy: { uploadedAt: 'desc' },
    });

    const maxExpirySeconds = computeRemainingRetentionExpirySeconds(
      order.deliveredAt,
      order.status,
    );

    // Map to DTOs with access URLs
    const dtos: OrderPhotoDTO[] = [];
    for (const photo of photos) {
      const dto = this.mapToDto(photo);
      dto.url =
        maxExpirySeconds !== undefined
          ? await this.storage.getAccessUrl(photo.url, maxExpirySeconds)
          : await this.storage.getAccessUrl(photo.url);
      dtos.push(dto);
    }

    return dtos;
  }

  /**
   * Delete a specific OrderPhoto after enforcing store isolation, lifecycle locks,
   * and walk-in garment readiness integrity.
   *
   * Storage object is removed only after DB deletion and only when no other record shares it.
   */
  async deletePhoto(
    photoId: string,
    storeId: string,
  ): Promise<{
    deletedId: string;
    orderId: string;
    orderItemId: string | null;
    physicalGarmentId: string | null;
  }> {
    if (!photoId || !photoId.trim()) {
      throw new BadRequestException('Photo ID is required');
    }

    const photo = await (this.prisma.orderPhoto as any).findUnique({
      where: { id: photoId },
      include: {
        order: {
          select: {
            id: true,
            storeId: true,
            status: true,
            pickupType: true,
            deliveredAt: true,
            items: { select: { itemStatus: true } },
          },
        },
        orderItem: {
          select: {
            id: true,
            itemStatus: true,
          },
        },
        physicalGarment: {
          select: {
            id: true,
            isReady: true,
            isCancelled: true,
            isDelivered: true,
          },
        },
      },
    });

    if (!photo || !photo.order || (storeId && photo.order.storeId !== storeId)) {
      throw new NotFoundException('Photo not found');
    }

    if (photo.order.status === OrderStatus.CANCELLED) {
      throw new BadRequestException('Cannot delete photos on a cancelled order');
    }

    if (
      photo.order.status === OrderStatus.DELIVERED ||
      this.isOrderPhotoRetentionExpired(photo.order)
    ) {
      throw new BadRequestException('Cannot delete photos on a delivered order');
    }

    if (
      photo.orderItem?.itemStatus === 'CANCELLED' ||
      photo.orderItem?.itemStatus === 'DELIVERED'
    ) {
      throw new BadRequestException('Cannot delete photos on a cancelled or delivered order item');
    }

    if (photo.physicalGarment?.isCancelled || photo.physicalGarment?.isDelivered) {
      throw new BadRequestException('Cannot delete photos on a cancelled or delivered garment');
    }

    if (photo.physicalGarmentId && photo.physicalGarment?.isReady) {
      const activeGarmentCount = await (this.prisma.physicalGarment as any).count({
        where: {
          orderItem: { orderId: photo.orderId },
          isCancelled: false,
        },
      });
      const remainingGarmentPhotos = await (this.prisma.orderPhoto as any).count({
        where: {
          orderId: photo.orderId,
          physicalGarmentId: photo.physicalGarmentId,
          id: { not: photoId },
        },
      });
      const requiresPhoto = isPhotoRequiredForOrder({
        isWalkIn: photo.order.pickupType === PickupType.STORE_PICKUP,
        totalPieces: activeGarmentCount,
      });
      if (requiresPhoto && remainingGarmentPhotos < 1) {
        throw new BadRequestException(
          'Cannot delete the only photo of a garment that is marked Ready. Unmark Ready or replace the photo instead.',
        );
      }
    }

    const otherPhotoCount =
      typeof (this.prisma.orderPhoto as any).count === 'function'
        ? await (this.prisma.orderPhoto as any).count({
            where: {
              url: photo.url,
              id: { not: photoId },
            },
          })
        : 0;

    const otherDeliveryCount =
      typeof (this.prisma as any).deliveryRecord?.count === 'function'
        ? await (this.prisma as any).deliveryRecord.count({
            where: {
              proofPhotoUrl: photo.url,
            },
          })
        : 0;

    await (this.prisma.orderPhoto as any).delete({
      where: { id: photoId },
    });

    if (otherPhotoCount === 0 && otherDeliveryCount === 0) {
      try {
        await this.storage.delete(photo.url);
      } catch (cleanupError) {
        this.logger.warn(
          `Deleted DB photo record ${photoId}, but storage cleanup failed for ${photo.url}`,
          cleanupError instanceof Error ? cleanupError.stack : undefined,
        );
      }
    }

    return {
      deletedId: photo.id,
      orderId: photo.orderId,
      orderItemId: photo.orderItemId || null,
      physicalGarmentId: photo.physicalGarmentId || null,
    };
  }

  /**
   * Check if a stored photo URL belongs to an order whose retention has expired.
   * Used for direct local file download gatekeeping.
   */
  async isPhotoUrlExpired(urlPath: string, now: Date = new Date()): Promise<boolean> {
    const photo = await this.prisma.orderPhoto.findFirst({
      where: {
        url: {
          contains: urlPath,
        },
      },
      include: {
        order: {
          select: {
            status: true,
            deliveredAt: true,
            items: { select: { itemStatus: true } },
          },
        },
      },
    });

    if (photo && photo.order) {
      return this.isOrderPhotoRetentionExpired(photo.order, now);
    }

    if (typeof (this.prisma as any).deliveryRecord?.findFirst === 'function') {
      const delivery = await (this.prisma as any).deliveryRecord.findFirst({
        where: {
          proofPhotoUrl: {
            contains: urlPath,
          },
        },
        include: {
          order: {
            select: {
              status: true,
              deliveredAt: true,
              items: { select: { itemStatus: true } },
            },
          },
        },
      });
      if (delivery?.order) {
        return this.isOrderPhotoRetentionExpired(delivery.order, now);
      }
    }

    return false;
  }

  /**
   * Check if an order's photos have expired under the 10-day retention rule.
   */
  isOrderPhotoRetentionExpired(
    order: {
      status?: string | null;
      deliveredAt?: Date | string | null;
      items?: Array<{ itemStatus: string }>;
    },
    now: Date = new Date(),
  ): boolean {
    return checkOrderPhotoRetentionExpired(order, DEFAULT_PHOTO_RETENTION_DAYS, now);
  }

  // ── Private helpers ───────────────────────────────────────────────

  /**
   * Validate file MIME type, extension, and size.
   * Does NOT trust only the client-provided MIME type —
   * also checks the file extension.
   */
  private validateFile(file: Express.Multer.File): void {
    if (!file || !file.buffer) {
      throw new BadRequestException('No file provided');
    }

    // Validate size
    if (file.size > PHOTO_MAX_FILE_SIZE) {
      throw new BadRequestException(
        `File size exceeds maximum allowed size of ${PHOTO_MAX_FILE_SIZE} bytes`,
      );
    }

    // Validate MIME type
    const mimeTypes: readonly string[] = PHOTO_ALLOWED_MIME_TYPES;
    if (!mimeTypes.includes(file.mimetype)) {
      throw new BadRequestException(
        `Unsupported file type: ${file.mimetype}. Allowed types: ${PHOTO_ALLOWED_MIME_TYPES.join(', ')}`,
      );
    }

    // Validate extension
    const ext = path.extname(file.originalname).toLowerCase();
    const extensions: readonly string[] = PHOTO_ALLOWED_EXTENSIONS;
    if (ext && !extensions.includes(ext)) {
      throw new BadRequestException(
        `Unsupported file extension: ${ext}. Allowed extensions: ${PHOTO_ALLOWED_EXTENSIONS.join(', ')}`,
      );
    }
  }

  /**
   * Generate a deterministic, tenant-safe, unpredictable object key.
   *
   * Formats:
   * - Garment piece photo: stores/{storeId}/orders/{orderId}/garments/{physicalGarmentId}/{type}_{uuid}.{ext}
   * - Delivery proof photo: stores/{storeId}/orders/{orderId}/delivery/{type}_{uuid}.{ext}
   * - Order photo: stores/{storeId}/orders/{orderId}/{type}_{uuid}.{ext}
   */
  generateObjectKey(
    storeId: string,
    orderId: string,
    type: string,
    extension: string,
    physicalGarmentId?: string | null,
  ): string {
    const photoId = crypto.randomUUID();
    const safeExt = extension.startsWith('.') ? extension : `.${extension}`;

    if (physicalGarmentId) {
      return `stores/${storeId}/orders/${orderId}/garments/${physicalGarmentId}/${type.toLowerCase()}_${photoId}${safeExt}`;
    }

    if (type === 'DELIVERY_PROOF') {
      return `stores/${storeId}/orders/${orderId}/delivery/${type.toLowerCase()}_${photoId}${safeExt}`;
    }

    return `stores/${storeId}/orders/${orderId}/${type.toLowerCase()}_${photoId}${safeExt}`;
  }

  /**
   * Extract file extension from original filename or derive from MIME type.
   */
  private extractExtension(originalname: string, mimeType: string): string {
    const ext = path.extname(originalname).toLowerCase();
    if (ext) return ext;

    // Fallback: derive from MIME type
    const mimeToExt: Record<string, string> = {
      'image/jpeg': '.jpg',
      'image/png': '.png',
      'image/webp': '.webp',
      'image/heic': '.heic',
      'image/heif': '.heif',
    };
    return mimeToExt[mimeType] || '.jpg';
  }

  /**
   * Map a Prisma OrderPhoto record to the shared OrderPhotoDTO.
   */
  private mapToDto(photo: {
    id: string;
    orderId: string;
    orderItemId: string | null;
    physicalGarmentId?: string | null;
    type: string;
    url: string;
    uploadedAt: Date;
  }): OrderPhotoDTO {
    return {
      id: photo.id,
      orderItemId: photo.orderItemId || null,
      physicalGarmentId: photo.physicalGarmentId || null,
      type: photo.type as any,
      url: photo.url,
      uploadedAt: photo.uploadedAt.toISOString(),
    };
  }
}
