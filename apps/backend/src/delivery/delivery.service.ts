import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  ConflictException,
  Optional,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  DeliveryStatus,
  ItemStatus,
  OrderStatus,
  deriveOrderStatus,
  resolveOrderItemQuantities,
  Role,
  NotificationEventType,
  NotificationChannel,
} from '@growfast/shared-types';
import { NotificationService } from '../notification/notification.service';
import { PaymentService } from '../payment/payment.service';
import { PhotoStorageService } from '../photo/photo-storage.service';
import {
  DEFAULT_PHOTO_RETENTION_DAYS,
  computeRemainingRetentionExpirySeconds,
  isOrderPhotoRetentionExpired,
} from '../photo/photo-retention.util';
import { ORDER_ITEM_DELIVERY_INCLUDE, mapDeliveryRecordToDto } from '../order/order-item.mapper';

/**
 * Delivery State Machine — valid transitions.
 *
 * SCHEDULED  → ASSIGNED    (manager assigns driver)
 * SCHEDULED  → CANCELLED   (system closes scheduled delivery on full order cancellation)
 * ASSIGNED   → IN_TRANSIT  (driver starts delivery)
 * ASSIGNED   → FAILED      (driver cannot deliver)
 * ASSIGNED   → CANCELLED   (system closes assigned delivery on full order cancellation)
 * IN_TRANSIT → COMPLETED   (driver marks delivered — handled via completeDelivery)
 * IN_TRANSIT → FAILED      (delivery failed en route)
 * FAILED     → SCHEDULED   (reschedule for retry)
 * COMPLETED  → []          (terminal)
 * CANCELLED  → []          (terminal)
 */
const VALID_TRANSITIONS: Record<string, string[]> = {
  [DeliveryStatus.SCHEDULED]: [DeliveryStatus.ASSIGNED, DeliveryStatus.CANCELLED],
  [DeliveryStatus.ASSIGNED]: [
    DeliveryStatus.IN_TRANSIT,
    DeliveryStatus.FAILED,
    DeliveryStatus.CANCELLED,
  ],
  [DeliveryStatus.IN_TRANSIT]: [DeliveryStatus.COMPLETED, DeliveryStatus.FAILED],
  [DeliveryStatus.FAILED]: [DeliveryStatus.SCHEDULED],
  [DeliveryStatus.COMPLETED]: [],
  [DeliveryStatus.CANCELLED]: [],
};

@Injectable()
export class DeliveryService {
  private readonly logger = new Logger(DeliveryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationService: NotificationService,
    private readonly paymentService: PaymentService,
    @Optional() private readonly photoStorage?: PhotoStorageService,
  ) {}

  private async executeWithRetry<T>(operation: () => Promise<T>, maxRetries = 3): Promise<T> {
    let attempts = 0;
    while (attempts < maxRetries) {
      try {
        return await operation();
      } catch (error: any) {
        attempts++;
        if (error?.code === 'P2034' && attempts < maxRetries) {
          await new Promise((resolve) => setTimeout(resolve, Math.random() * 50 * attempts));
          continue;
        }
        throw error;
      }
    }
    throw new Error('Transaction failed after maximum retries');
  }

  /**
   * Create a new delivery record for an order.
   * Only OWNER, MANAGER, COUNTER can create.
   */
  async createDelivery(
    orderId: string,
    address: string,
    scheduledAt: string | undefined,
    storeId: string,
  ) {
    return this.executeWithRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          // Validate order exists and belongs to store
          const order = await tx.order.findUnique({
            where: { id: orderId },
            include: { customer: true },
          });
          if (!order) {
            throw new NotFoundException(`Order with ID "${orderId}" not found`);
          }
          if (order.storeId !== storeId) {
            throw new NotFoundException(`Order with ID "${orderId}" not found`);
          }
          if (order.status === OrderStatus.CANCELLED) {
            throw new BadRequestException('Cannot create delivery for a cancelled order');
          }

          const delivery = await tx.deliveryRecord.create({
            data: {
              orderId,
              address,
              status: DeliveryStatus.SCHEDULED,
              scheduledAt: scheduledAt ? new Date(scheduledAt) : null,
            },
            include: {
              order: {
                include: {
                  customer: true,
                  items: { include: ORDER_ITEM_DELIVERY_INCLUDE },
                },
              },
              rider: true,
            },
          });

          return await this.mapToDto(delivery);
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    );
  }

  /**
   * Assign a delivery driver. Validates the driver belongs to the same store.
   * Transition: SCHEDULED → ASSIGNED
   */
  async assignDriver(
    deliveryId: string,
    riderId: string,
    scheduledAt: string | undefined,
    storeId: string,
  ) {
    return this.executeWithRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          const delivery = await tx.deliveryRecord.findUnique({
            where: { id: deliveryId },
            include: { order: true },
          });

          if (!delivery) {
            throw new NotFoundException(`Delivery with ID "${deliveryId}" not found`);
          }
          if (delivery.order.storeId !== storeId) {
            throw new NotFoundException(`Delivery with ID "${deliveryId}" not found`);
          }
          if (delivery.order.status === OrderStatus.CANCELLED) {
            throw new BadRequestException('Cannot assign driver to a cancelled order');
          }

          if (delivery.status !== DeliveryStatus.SCHEDULED) {
            throw new BadRequestException(
              `Cannot assign driver: delivery is in "${delivery.status}" state, expected "SCHEDULED"`,
            );
          }

          // Validate rider exists, belongs to same store, and has DELIVERY role
          const rider = await tx.employee.findUnique({ where: { id: riderId } });
          if (!rider) {
            throw new NotFoundException(`Employee with ID "${riderId}" not found`);
          }
          if (rider.storeId !== storeId) {
            throw new BadRequestException(`Driver does not belong to this store`);
          }
          if (rider.role !== Role.DELIVERY) {
            throw new BadRequestException(
              `Employee "${rider.name}" does not have the DELIVERY role`,
            );
          }
          if (!rider.isActive) {
            throw new BadRequestException(`Driver "${rider.name}" is not active`);
          }

          const assignResult = await tx.deliveryRecord.updateMany({
            where: {
              id: deliveryId,
              status: DeliveryStatus.SCHEDULED,
            },
            data: {
              riderId,
              status: DeliveryStatus.ASSIGNED,
              scheduledAt: scheduledAt ? new Date(scheduledAt) : delivery.scheduledAt,
            },
          });

          if (assignResult.count === 0) {
            throw new ConflictException(
              `Delivery "${deliveryId}" was modified concurrently during assignment. Please retry.`,
            );
          }

          const updated = await tx.deliveryRecord.findUnique({
            where: { id: deliveryId },
            include: {
              order: {
                include: {
                  customer: true,
                  items: { include: ORDER_ITEM_DELIVERY_INCLUDE },
                },
              },
              rider: true,
            },
          });

          return await this.mapToDto(updated!);
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    );
  }

  /**
   * List deliveries for a store.
   * DELIVERY role users only see their own assignments.
   */
  async findDeliveries(
    storeId: string,
    employeeId: string,
    employeeRole: string,
    filters?: { status?: string; orderId?: string },
  ) {
    if (!storeId || storeId === 'all') {
      throw new BadRequestException('A valid physical branch ID is required.');
    }
    const where: any = {
      order: { storeId },
    };

    // DELIVERY role: only see own deliveries
    if (employeeRole === Role.DELIVERY) {
      where.riderId = employeeId;
    }

    if (filters?.status) {
      where.status = filters.status;
    }

    if (filters?.orderId) {
      where.orderId = filters.orderId;
    }

    const deliveries = await this.prisma.deliveryRecord.findMany({
      where,
      include: {
        order: {
          include: {
            customer: true,
            items: { include: ORDER_ITEM_DELIVERY_INCLUDE },
          },
        },
        rider: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    return Promise.all(deliveries.map((d) => this.mapToDto(d)));
  }

  /**
   * Get a single delivery by ID with store isolation and driver ownership.
   */
  async findDeliveryById(
    deliveryId: string,
    storeId: string,
    employeeId: string,
    employeeRole: string,
  ) {
    const delivery = await this.prisma.deliveryRecord.findUnique({
      where: { id: deliveryId },
      include: {
        order: {
          include: {
            customer: true,
            items: { include: ORDER_ITEM_DELIVERY_INCLUDE },
          },
        },
        rider: true,
      },
    });

    if (!delivery) {
      throw new NotFoundException(`Delivery with ID "${deliveryId}" not found`);
    }
    if (storeId && delivery.order.storeId !== storeId) {
      throw new NotFoundException(`Delivery with ID "${deliveryId}" not found`);
    }

    // DELIVERY role: can only see own deliveries
    if (employeeRole === Role.DELIVERY && delivery.riderId !== employeeId) {
      throw new ForbiddenException(`You can only view your own deliveries`);
    }

    return await this.mapToDto(delivery);
  }

  /**
   * Update delivery status with state machine validation.
   * DELIVERY role can only update their own deliveries.
   */
  async updateDeliveryStatus(
    deliveryId: string,
    newStatus: DeliveryStatus,
    notes: string | undefined,
    storeId: string,
    employeeId: string,
    employeeRole: string,
  ) {
    const updated = await this.executeWithRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          const delivery = await tx.deliveryRecord.findUnique({
            where: { id: deliveryId },
            include: {
              order: {
                include: {
                  items: { include: ORDER_ITEM_DELIVERY_INCLUDE },
                },
              },
            },
          });

          if (!delivery) {
            throw new NotFoundException(`Delivery with ID "${deliveryId}" not found`);
          }
          if (delivery.order.storeId !== storeId) {
            throw new NotFoundException(`Delivery with ID "${deliveryId}" not found`);
          }

          if (delivery.status === DeliveryStatus.CANCELLED) {
            throw new BadRequestException('Cannot update status of a cancelled delivery');
          }

          if (
            delivery.order.status === OrderStatus.CANCELLED &&
            newStatus !== DeliveryStatus.CANCELLED
          ) {
            throw new BadRequestException(
              'Cannot advance or reschedule delivery for a cancelled order',
            );
          }

          if (
            newStatus === DeliveryStatus.CANCELLED &&
            delivery.order.status !== OrderStatus.CANCELLED
          ) {
            throw new BadRequestException('Use order cancellation to cancel a delivery.');
          }

          // DELIVERY role: can only update own deliveries and cannot cancel deliveries
          if (employeeRole === Role.DELIVERY && delivery.riderId !== employeeId) {
            throw new ForbiddenException(`You can only update your own deliveries`);
          }
          if (employeeRole === Role.DELIVERY && newStatus === DeliveryStatus.CANCELLED) {
            throw new ForbiddenException('Delivery drivers cannot cancel deliveries');
          }

          // State machine validation
          const allowed = VALID_TRANSITIONS[delivery.status] || [];
          if (!allowed.includes(newStatus)) {
            throw new BadRequestException(
              `Invalid status transition from "${delivery.status}" to "${newStatus}"`,
            );
          }

          // Cannot complete via this endpoint — use completeDelivery instead
          if (newStatus === DeliveryStatus.COMPLETED) {
            throw new BadRequestException(
              `Use the complete delivery endpoint to mark a delivery as completed`,
            );
          }

          const updateData: any = {
            status: newStatus,
          };
          if (notes !== undefined) {
            updateData.notes = notes;
          }
          // When rescheduling from FAILED, clear rider
          if (newStatus === DeliveryStatus.SCHEDULED) {
            updateData.riderId = null;
          }

          const updateResult = await tx.deliveryRecord.updateMany({
            where: {
              id: deliveryId,
              status: delivery.status,
            },
            data: updateData,
          });

          if (updateResult.count === 0) {
            throw new ConflictException(
              `Delivery "${deliveryId}" status changed concurrently. Please retry.`,
            );
          }

          // If transitioning to IN_TRANSIT, update order status with OCC
          if (newStatus === DeliveryStatus.IN_TRANSIT) {
            const order = delivery.order;
            const itemsForStatus = order.items.map((i) => ({
              status: i.itemStatus as ItemStatus,
            }));
            const derivedStatus = deriveOrderStatus({
              items: itemsForStatus,
              currentOrderStatus: order.status as OrderStatus,
              hasActiveTransitDelivery: true,
            });
            const orderUpdateRes = await tx.order.updateMany({
              where: {
                id: order.id,
                status: order.status,
              },
              data: { status: derivedStatus },
            });
            if (orderUpdateRes.count === 0) {
              throw new ConflictException(
                `Order "${order.id}" status changed concurrently while starting delivery. Please retry.`,
              );
            }
          }

          const updatedDelivery = await tx.deliveryRecord.findUnique({
            where: { id: deliveryId },
            include: {
              order: {
                include: {
                  customer: true,
                  items: { include: ORDER_ITEM_DELIVERY_INCLUDE },
                },
              },
              rider: true,
            },
          });

          return await this.mapToDto(updatedDelivery!);
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    );

    // C6: Trigger ORDER_OUT_FOR_DELIVERY notification outside transaction
    if (newStatus === DeliveryStatus.IN_TRANSIT) {
      const order = await this.prisma.order.findUnique({
        where: { id: updated.orderId },
        include: { customer: true },
      });
      if (order && order.customer?.phone) {
        this.notificationService
          .createNotificationEvent(
            storeId,
            NotificationEventType.ORDER_OUT_FOR_DELIVERY,
            NotificationChannel.SMS,
            order.customer.phone,
            order.id,
            order.customer.id,
            { orderNumber: order.orderNumber, riderName: updated.riderName },
          )
          .catch(() => {});
      }
    }

    return updated;
  }

  private async syncPhysicalGarmentsDelivered(
    tx: any,
    item: any,
    quantityDeliveredNow: number,
    now: Date,
  ) {
    if (
      quantityDeliveredNow <= 0 ||
      !Array.isArray(item.physicalGarments) ||
      item.physicalGarments.length === 0 ||
      typeof tx?.physicalGarment?.updateMany !== 'function'
    ) {
      return;
    }

    const candidates = [...item.physicalGarments]
      .filter((pg: any) => !pg.isCancelled && !pg.isDelivered)
      .sort((a: any, b: any) => {
        if (Boolean(a.isReady) !== Boolean(b.isReady)) return a.isReady ? -1 : 1;
        return (a.unitNumber ?? 0) - (b.unitNumber ?? 0);
      })
      .slice(0, quantityDeliveredNow);

    const ids = candidates.map((pg: any) => pg.id);
    if (ids.length === 0) {
      return;
    }

    const pgRes = await tx.physicalGarment.updateMany({
      where: {
        id: { in: ids },
        isCancelled: false,
        isDelivered: false,
      },
      data: {
        isDelivered: true,
        deliveredAt: now,
      },
    });

    if (pgRes.count !== ids.length) {
      throw new ConflictException(
        `Garment delivery state changed concurrently for order item "${item.id}". Please retry.`,
      );
    }
  }

  /**
   * Complete a delivery: apply delivered quantities (partial or full) and recalculate order status.
   */
  async completeDelivery(
    deliveryId: string,
    proofPhotoUrl: string | undefined,
    notes: string | undefined,
    deliveredItems: { itemId: string; quantity: number }[] | undefined,
    storeId: string,
    employeeId: string,
    employeeRole: string,
  ) {
    const finalDelivery = await this.executeWithRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          const delivery = await tx.deliveryRecord.findUnique({
            where: { id: deliveryId },
            include: {
              order: {
                include: {
                  items: { include: ORDER_ITEM_DELIVERY_INCLUDE },
                },
              },
            },
          });

          if (!delivery) {
            throw new NotFoundException(`Delivery with ID "${deliveryId}" not found`);
          }
          if (delivery.order.storeId !== storeId) {
            throw new NotFoundException(`Delivery with ID "${deliveryId}" not found`);
          }
          if (delivery.order.status === OrderStatus.CANCELLED) {
            throw new BadRequestException('Cannot complete delivery for a cancelled order');
          }

          // DELIVERY role: can only complete own deliveries
          if (employeeRole === Role.DELIVERY && delivery.riderId !== employeeId) {
            throw new ForbiddenException(`You can only complete your own deliveries`);
          }

          // Must be IN_TRANSIT to complete
          if (delivery.status !== DeliveryStatus.IN_TRANSIT) {
            throw new BadRequestException(
              `Cannot complete delivery: status is "${delivery.status}", expected "IN_TRANSIT"`,
            );
          }

          const order = delivery.order;
          const now = new Date();

          // Update quantities
          if (deliveredItems && deliveredItems.length > 0) {
            // Partial Delivery (Specific quantities provided)
            for (const inputItem of deliveredItems) {
              const currentItem = order.items.find((i) => i.id === inputItem.itemId);
              if (!currentItem) {
                throw new BadRequestException(
                  `Order item "${inputItem.itemId}" does not belong to this order.`,
                );
              }
              if (currentItem.itemStatus === ItemStatus.CANCELLED) {
                throw new BadRequestException(
                  `Cannot deliver cancelled item "${inputItem.itemId}".`,
                );
              }

              const resolved = resolveOrderItemQuantities(currentItem as any);
              if (resolved.isCancelled || resolved.activeQuantity <= 0) {
                throw new BadRequestException(
                  `Cannot deliver cancelled item "${inputItem.itemId}".`,
                );
              }
              const newDelivered = currentItem.deliveredQuantity + inputItem.quantity;
              if (newDelivered > resolved.activeQuantity) {
                throw new BadRequestException(
                  `Cannot deliver ${inputItem.quantity} for item "${inputItem.itemId}". Delivered total would be ${newDelivered} which exceeds active quantity ${resolved.activeQuantity}.`,
                );
              }

              const updateResult = await tx.orderItem.updateMany({
                where: {
                  id: currentItem.id,
                  itemStatus: { not: ItemStatus.CANCELLED },
                  quantity: currentItem.quantity,
                  cancelledQuantity: currentItem.cancelledQuantity ?? 0,
                  deliveredQuantity: currentItem.deliveredQuantity, // OCC lock
                },
                data: {
                  deliveredQuantity: newDelivered,
                  itemStatus:
                    newDelivered === resolved.activeQuantity
                      ? ItemStatus.DELIVERED
                      : currentItem.itemStatus,
                },
              });

              if (updateResult.count === 0) {
                throw new ConflictException(
                  `Concurrent modification detected for order item "${currentItem.id}". Please try again.`,
                );
              }

              await this.syncPhysicalGarmentsDelivered(tx, currentItem, inputItem.quantity, now);
            }
          } else {
            // Full Delivery Fallback: Deliver all remaining active quantities
            for (const item of order.items) {
              if (item.itemStatus === ItemStatus.CANCELLED) continue;
              const resolved = resolveOrderItemQuantities(item as any);
              if (resolved.isCancelled || resolved.activeQuantity <= 0) continue;
              const deliveredNow = resolved.activeQuantity - resolved.deliveredQuantity;
              if (deliveredNow <= 0) continue;

              const updateResult = await tx.orderItem.updateMany({
                where: {
                  id: item.id,
                  itemStatus: { not: ItemStatus.CANCELLED },
                  quantity: item.quantity,
                  cancelledQuantity: item.cancelledQuantity ?? 0,
                  deliveredQuantity: item.deliveredQuantity, // OCC lock
                },
                data: {
                  deliveredQuantity: resolved.activeQuantity,
                  itemStatus: ItemStatus.DELIVERED,
                },
              });

              if (updateResult.count === 0) {
                throw new ConflictException(
                  `Concurrent modification detected for order item "${item.id}". Please try again.`,
                );
              }

              await this.syncPhysicalGarmentsDelivered(tx, item, deliveredNow, now);
            }
          }

          const normalizedProofPhotoUrl =
            proofPhotoUrl && typeof this.photoStorage?.resolveObjectKey === 'function'
              ? this.photoStorage.resolveObjectKey(proofPhotoUrl) || proofPhotoUrl
              : proofPhotoUrl || null;

          // Mark delivery as COMPLETED using OCC on status
          const deliveryUpdateResult = await tx.deliveryRecord.updateMany({
            where: {
              id: deliveryId,
              status: DeliveryStatus.IN_TRANSIT,
            },
            data: {
              status: DeliveryStatus.COMPLETED,
              completedAt: new Date(),
              proofPhotoUrl: normalizedProofPhotoUrl,
              notes: notes !== undefined ? notes : delivery.notes,
            },
          });

          if (deliveryUpdateResult.count === 0) {
            throw new BadRequestException(
              `Delivery "${deliveryId}" is already completed or concurrently modified.`,
            );
          }

          // Re-fetch items after update and derive order status
          const updatedOrder = await tx.order.findUnique({
            where: { id: order.id },
            include: { items: true, adjustments: true },
          });

          // Check if there are other active (non-completed) deliveries for this order
          const activeDeliveries = await tx.deliveryRecord.count({
            where: {
              orderId: order.id,
              status: DeliveryStatus.IN_TRANSIT,
              id: { not: deliveryId },
            },
          });

          const itemsForStatus = updatedOrder!.items.map((i) => ({
            status: i.itemStatus as ItemStatus,
          }));
          const derivedStatus = deriveOrderStatus({
            items: itemsForStatus,
            currentOrderStatus: updatedOrder!.status as OrderStatus,
            hasActiveTransitDelivery: activeDeliveries > 0,
          });

          if (derivedStatus === OrderStatus.DELIVERED) {
            const financialState = this.paymentService.calculateOrderFinancialState(updatedOrder!);
            if (financialState.amountDue > 0) {
              throw new BadRequestException(
                `Cannot complete delivery: Order #${updatedOrder!.orderNumber} has an outstanding balance of ₹${financialState.amountDue}. Full payment must be settled before final delivery.`,
              );
            }
          }

          const orderUpdateData: any = { status: derivedStatus };
          if (derivedStatus === OrderStatus.DELIVERED) {
            orderUpdateData.deliveredAt = new Date();
            orderUpdateData.deliveredById = employeeId;
          }

          const orderUpdateRes = await tx.order.updateMany({
            where: {
              id: order.id,
              status: updatedOrder!.status,
            },
            data: orderUpdateData,
          });

          if (orderUpdateRes.count === 0) {
            throw new ConflictException(
              `Order "${order.id}" was modified concurrently while completing delivery. Please retry.`,
            );
          }

          // Return the final delivery record
          const hydratedDelivery = await tx.deliveryRecord.findUnique({
            where: { id: deliveryId },
            include: {
              order: {
                include: {
                  customer: true,
                  items: { include: ORDER_ITEM_DELIVERY_INCLUDE },
                },
              },
              rider: true,
            },
          });

          return await this.mapToDto(hydratedDelivery!);
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    );

    // C6: Trigger ORDER_DELIVERED notification outside transaction
    const order = await this.prisma.order.findUnique({
      where: { id: finalDelivery.orderId },
      include: { customer: true },
    });
    if (order && order.customer?.phone) {
      this.notificationService
        .createNotificationEvent(
          storeId,
          NotificationEventType.ORDER_DELIVERED,
          NotificationChannel.SMS,
          order.customer.phone,
          order.id,
          order.customer.id,
          { orderNumber: order.orderNumber },
        )
        .catch(() => {});
    }

    return finalDelivery;
  }

  /**
   * Map Prisma DeliveryRecord to shared DTO.
   *
   * Resolves proofPhotoUrl through PhotoStorageService.getAccessUrl()
   * so R2 object keys are converted to time-limited presigned URLs.
   * Legacy http/https URLs pass through unchanged.
   */
  private async mapToDto(delivery: any) {
    let resolvedProofPhotoUrl: string | null = delivery.proofPhotoUrl || null;

    // 10-day retention gatekeeping: respect canonical Order full-delivery rule when order is present,
    // and fall back to completedAt only when order metadata is omitted.
    const isExpiredByOrder = delivery.order
      ? isOrderPhotoRetentionExpired(delivery.order)
      : Boolean(
          delivery.status === DeliveryStatus.COMPLETED &&
          delivery.completedAt &&
          !isNaN(new Date(delivery.completedAt).getTime()) &&
          Date.now() - new Date(delivery.completedAt).getTime() >=
            DEFAULT_PHOTO_RETENTION_DAYS * 24 * 60 * 60 * 1000,
        );

    if (isExpiredByOrder) {
      resolvedProofPhotoUrl = null;
    }

    const deliveryOrderDeliveredAt = delivery.order?.deliveredAt || delivery.completedAt;

    if (resolvedProofPhotoUrl && this.photoStorage) {
      try {
        const effectiveStatus =
          delivery.order?.status ||
          (delivery.status === DeliveryStatus.COMPLETED ? OrderStatus.DELIVERED : undefined);
        const maxExpirySeconds = computeRemainingRetentionExpirySeconds(
          deliveryOrderDeliveredAt,
          effectiveStatus,
        );
        resolvedProofPhotoUrl =
          maxExpirySeconds !== undefined
            ? await this.photoStorage.getAccessUrl(resolvedProofPhotoUrl, maxExpirySeconds)
            : await this.photoStorage.getAccessUrl(resolvedProofPhotoUrl);
      } catch (error) {
        this.logger.error(
          `Failed to resolve proof photo URL for delivery ${delivery.id}`,
          error instanceof Error ? error.stack : undefined,
        );
        // Do not expose raw R2 key to API consumers on failure
        resolvedProofPhotoUrl = null;
      }
    }

    return mapDeliveryRecordToDto(delivery, resolvedProofPhotoUrl, true);
  }
}
