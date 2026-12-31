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
          if (order.status === OrderStatus.DELIVERED) {
            throw new BadRequestException('Cannot create delivery for an already delivered order');
          }
          const existingActive = await tx.deliveryRecord.findFirst?.({
            where: {
              orderId,
              status: {
                in: [DeliveryStatus.SCHEDULED, DeliveryStatus.ASSIGNED, DeliveryStatus.IN_TRANSIT],
              },
            },
            select: { id: true, status: true },
          });
          if (existingActive) {
            throw new ConflictException(
              `Order already has an active delivery record (${existingActive.status}). Complete or cancel it before creating another.`,
            );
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
    if (!storeId || storeId === 'all') {
      throw new BadRequestException('A valid physical branch context is required');
    }
    if (delivery.order.storeId !== storeId) {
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

    // Phase 1 WhatsApp scope: out-for-delivery transit updates must not send customer WhatsApp notifications.
    void newStatus;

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
      .filter((pg: any) => !pg.isCancelled && !pg.isDelivered && Boolean(pg.isReady))
      .sort((a: any, b: any) => (a.unitNumber ?? 0) - (b.unitNumber ?? 0))
      .slice(0, quantityDeliveredNow);

    if (candidates.length < quantityDeliveredNow) {
      throw new BadRequestException(
        `Cannot deliver ${quantityDeliveredNow} garment(s) for item "${item.id}": only ${candidates.length} ready garment(s) available.`,
      );
    }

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

  private extractItemDisplayMeta(
    item: any,
    fallback?: { garmentName: string; serviceType?: string },
  ): { garmentName: string; serviceType?: string } {
    const garmentName =
      item?.garmentCatalog?.name?.trim() ||
      item?.garmentName?.trim() ||
      fallback?.garmentName ||
      'Garment';
    const serviceType =
      item?.serviceType?.name?.trim() ||
      (typeof item?.serviceType === 'string' ? item.serviceType.trim() : undefined) ||
      item?.serviceType?.category?.trim() ||
      fallback?.serviceType;

    return {
      garmentName,
      ...(serviceType ? { serviceType } : {}),
    };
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
    const completionResult = await this.executeWithRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          const delivery = await tx.deliveryRecord.findUnique({
            where: { id: deliveryId },
            include: {
              order: {
                include: {
                  customer: true,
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
          const itemMetadataById = new Map<string, { garmentName: string; serviceType?: string }>();
          for (const item of order.items) {
            itemMetadataById.set(item.id, this.extractItemDisplayMeta(item));
          }
          const handedByItemId = new Map<string, number>();

          // Update quantities
          if (deliveredItems && deliveredItems.length > 0) {
            // Partial Delivery (Specific quantities provided) — aggregate duplicate itemIds first
            const requestedByItemId = new Map<string, number>();
            for (const inputItem of deliveredItems) {
              if (!Number.isFinite(inputItem.quantity) || inputItem.quantity <= 0) {
                throw new BadRequestException(
                  `Delivery quantity for item "${inputItem.itemId}" must be greater than zero.`,
                );
              }
              requestedByItemId.set(
                inputItem.itemId,
                (requestedByItemId.get(inputItem.itemId) || 0) + inputItem.quantity,
              );
            }

            for (const [itemId, quantity] of requestedByItemId.entries()) {
              const currentItem = order.items.find((i) => i.id === itemId);
              if (!currentItem) {
                throw new BadRequestException(
                  `Order item "${itemId}" does not belong to this order.`,
                );
              }
              if (currentItem.itemStatus === ItemStatus.CANCELLED) {
                throw new BadRequestException(`Cannot deliver cancelled item "${itemId}".`);
              }

              const resolved = resolveOrderItemQuantities(currentItem as any);
              if (resolved.isCancelled || resolved.activeQuantity <= 0) {
                throw new BadRequestException(`Cannot deliver cancelled item "${itemId}".`);
              }
              const newDelivered = currentItem.deliveredQuantity + quantity;
              if (newDelivered > resolved.activeQuantity) {
                throw new BadRequestException(
                  `Cannot deliver ${quantity} for item "${itemId}". Delivered total would be ${newDelivered} which exceeds active quantity ${resolved.activeQuantity}.`,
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

              await this.syncPhysicalGarmentsDelivered(tx, currentItem, quantity, now);
              handedByItemId.set(currentItem.id, quantity);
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
              handedByItemId.set(item.id, (handedByItemId.get(item.id) || 0) + deliveredNow);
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
            include: {
              items: { include: ORDER_ITEM_DELIVERY_INCLUDE },
              adjustments: true,
              customer: true,
            },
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

          // Return the final delivery record alongside canonical order status transition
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

          // Aggregate handed-over and remaining active items from the updated order state
          const handedOverItems: Array<{
            orderItemId: string;
            garmentName: string;
            serviceType?: string;
            quantity: number;
          }> = [];
          const remainingItems: Array<{
            orderItemId: string;
            garmentName: string;
            serviceType?: string;
            quantity: number;
          }> = [];

          for (const item of updatedOrder!.items) {
            if (item.itemStatus === ItemStatus.CANCELLED) {
              continue;
            }
            const resolved = resolveOrderItemQuantities(item as any);
            if (resolved.isCancelled || resolved.activeQuantity <= 0) {
              continue;
            }

            const { garmentName, serviceType } = this.extractItemDisplayMeta(
              item,
              itemMetadataById.get(item.id),
            );

            const handedQty = handedByItemId.get(item.id) || 0;
            if (handedQty > 0) {
              handedOverItems.push({
                orderItemId: item.id,
                garmentName,
                ...(serviceType ? { serviceType } : {}),
                quantity: handedQty,
              });
            }

            const remainingQty = Math.max(0, resolved.activeQuantity - resolved.deliveredQuantity);
            if (remainingQty > 0) {
              remainingItems.push({
                orderItemId: item.id,
                garmentName,
                ...(serviceType ? { serviceType } : {}),
                quantity: remainingQty,
              });
            }
          }

          const totalHandedOverCount = handedOverItems.reduce(
            (sum, entry) => sum + entry.quantity,
            0,
          );
          const totalRemainingCount = remainingItems.reduce(
            (sum, entry) => sum + entry.quantity,
            0,
          );

          const customer = hydratedDelivery?.order?.customer?.phone
            ? hydratedDelivery.order.customer
            : updatedOrder?.customer?.phone
              ? updatedOrder.customer
              : (order as any).customer?.phone
                ? (order as any).customer
                : hydratedDelivery?.order?.customer ||
                  updatedOrder?.customer ||
                  (order as any).customer;

          return {
            dto: await this.mapToDto(hydratedDelivery!),
            orderId: order.id,
            orderNumber: updatedOrder!.orderNumber,
            customerId: customer?.id ?? (order as any).customerId,
            customerName: customer?.name || 'Customer',
            customerPhone: customer?.phone as string | undefined,
            oldOrderStatus: updatedOrder!.status as OrderStatus,
            derivedStatus,
            handoverKey: `delivery:${deliveryId}`,
            handedOverItems,
            remainingItems,
            totalHandedOverCount,
            totalRemainingCount,
          };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    );

    // Note: Post-commit notification creation is intentionally non-atomic with the delivery transaction
    // so a transient notification failure never rolls back a committed delivery (a later transactional
    // outbox can address crash-window durability). Mutually exclusive events: ORDER_DELIVERED OR ORDER_PARTIALLY_DELIVERED.
    const isCompleteTransition =
      completionResult.derivedStatus === OrderStatus.DELIVERED &&
      completionResult.oldOrderStatus !== OrderStatus.DELIVERED;
    const isPartialHandover =
      completionResult.derivedStatus !== OrderStatus.DELIVERED &&
      completionResult.totalHandedOverCount > 0 &&
      completionResult.totalRemainingCount > 0;

    if (
      (isCompleteTransition || isPartialHandover) &&
      this.notificationService?.createNotificationEvent
    ) {
      let customerPhone = completionResult.customerPhone;
      let customerId = completionResult.customerId;
      let customerName = completionResult.customerName;
      let orderNumber = completionResult.orderNumber;

      if (!customerPhone && typeof this.prisma.order?.findUnique === 'function') {
        const orderRecord = await this.prisma.order.findUnique({
          where: { id: completionResult.orderId },
          include: { customer: true },
        });
        if (orderRecord) {
          customerPhone = orderRecord.customer?.phone ?? undefined;
          customerId = orderRecord.customer?.id ?? customerId;
          customerName = orderRecord.customer?.name || customerName;
          orderNumber = orderRecord.orderNumber || orderNumber;
        }
      }

      if (customerPhone) {
        if (isCompleteTransition) {
          try {
            await this.notificationService.createNotificationEvent(
              storeId,
              NotificationEventType.ORDER_DELIVERED,
              NotificationChannel.WHATSAPP,
              customerPhone,
              completionResult.orderId,
              customerId,
              { orderNumber },
            );
          } catch (err: any) {
            this.logger.error(
              `Post-commit ORDER_DELIVERED notification failed for orderId=${completionResult.orderId}, deliveryId=${deliveryId}: ${err instanceof Error ? err.message : 'Unknown error'}`,
            );
          }
        } else if (isPartialHandover) {
          try {
            await this.notificationService.createNotificationEvent(
              storeId,
              NotificationEventType.ORDER_PARTIALLY_DELIVERED,
              NotificationChannel.WHATSAPP,
              customerPhone,
              completionResult.orderId,
              customerId,
              {
                handoverKey: completionResult.handoverKey,
                deliveryId,
                orderNumber,
                customerName,
                handedOverItems: completionResult.handedOverItems,
                remainingItems: completionResult.remainingItems,
                totalHandedOverCount: completionResult.totalHandedOverCount,
                totalRemainingCount: completionResult.totalRemainingCount,
              },
            );
          } catch (err: any) {
            this.logger.error(
              `Post-commit ORDER_PARTIALLY_DELIVERED notification failed for orderId=${completionResult.orderId}, deliveryId=${deliveryId}, handoverKey=${completionResult.handoverKey}: ${err instanceof Error ? err.message : 'Unknown error'}`,
            );
          }
        }
      }
    }

    return completionResult.dto;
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
