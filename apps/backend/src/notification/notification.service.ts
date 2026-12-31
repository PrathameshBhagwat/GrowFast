import {
  Injectable,
  Logger,
  Optional,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma } from '@prisma/client';
import {
  NotificationEventType,
  NotificationChannel,
  NotificationStatus,
  type NotificationDTO,
} from '@growfast/shared-types';
import {
  NotificationProvider,
  LogNotificationProvider,
  NotificationDocument,
} from './notification.provider';
import { WhatsAppNotificationProvider } from './whatsapp-notification.provider';
import { BaileysWhatsAppProvider } from './baileys-whatsapp.provider';
import { BillPdfService } from './bill-pdf.service';
import { CustomerService } from '../customer/customer.service';
import { isNotificationWorkerEnabled, normalizeWhatsAppPhone } from './notification-config.util';
import { getWhatsAppTemplateDefinition } from './templates/whatsapp-cloud-templates';

/**
 * Notification Service — C8 Foundation
 *
 * Core responsibilities:
 * 1. Record notification events in the database (always succeeds if DB is up)
 * 2. Optionally dispatch via a provider (failure is non-fatal)
 * 3. Enforce store isolation on all queries
 * 4. Never break calling business transactions on notification failure
 *
 * IMPORTANT:
 * - This service is a CONSUMER of business state. It never modifies
 *   Order, Payment, or Delivery records.
 * - Notification failures are logged and recorded, never thrown to callers
 *   of createNotificationEvent().
 */
@Injectable()
export class NotificationService {
  private readonly logger = new Logger(NotificationService.name);
  private readonly logProvider: NotificationProvider;
  private readonly whatsappProvider: NotificationProvider;

  // In-memory locks to eliminate duplicate event creation and concurrent dispatches
  private readonly activeEventCreationLocks = new Map<string, Promise<NotificationDTO | null>>();
  private readonly activeDispatchLocks = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private billPdfService?: BillPdfService,
    @Optional() private readonly customerService?: CustomerService,
  ) {
    if (!this.billPdfService) {
      this.billPdfService = new BillPdfService(this.prisma);
    }
    this.logProvider = new LogNotificationProvider();

    const providerType = process.env.WHATSAPP_PROVIDER || 'log';
    if (providerType === 'baileys') {
      this.whatsappProvider = new BaileysWhatsAppProvider();
    } else if (providerType === 'meta') {
      this.whatsappProvider = new WhatsAppNotificationProvider();
    } else {
      this.whatsappProvider = this.logProvider; // fallback to log
    }
  }

  /**
   * Mask recipient phone number for PII protection in structured logs.
   */
  private maskPhone(phone?: string | null): string {
    if (!phone) return 'N/A';
    const clean = phone.replace(/\D/g, '');
    if (clean.length <= 4) return '***';
    return `${clean.slice(0, 2)}****${clean.slice(-4)}`;
  }

  private getProvider(channel: NotificationChannel): NotificationProvider {
    // Only WHATSAPP routes to WhatsAppNotificationProvider.
    // SMS must never silently fall back to WhatsApp.
    if (channel === NotificationChannel.WHATSAPP) {
      return this.whatsappProvider;
    }
    return this.logProvider;
  }

  /**
   * Central customer WhatsApp consent verification for WHATSAPP channel dispatch.
   * Strictly separates MARKETING consent (e.g. growfast_welcome) from transactional
   * UTILITY consent (order updates). Never defaults to allowed when consent is missing,
   * false, opted out, or belongs to another store.
   */
  private async checkWhatsAppConsent(
    storeId: string,
    customerId?: string | null,
    orderId?: string | null,
    eventType?: string | null,
  ): Promise<{ allowed: boolean; reason?: string }> {
    let targetCustomerId = customerId || null;

    if (!targetCustomerId && orderId && this.prisma.order?.findUnique) {
      const order = await this.prisma.order.findUnique({
        where: { id: orderId },
        select: { storeId: true, customerId: true },
      });
      if (!order || order.storeId !== storeId) {
        return {
          allowed: false,
          reason: 'WhatsApp dispatch blocked: order not found or cross-store',
        };
      }
      targetCustomerId = order.customerId || null;
    }

    if (!targetCustomerId) {
      return {
        allowed: false,
        reason: 'WhatsApp dispatch blocked: customer consent cannot be verified without customerId',
      };
    }

    if (!this.prisma.customer?.findUnique) {
      return {
        allowed: false,
        reason: 'WhatsApp dispatch blocked: customer consent lookup unavailable',
      };
    }

    const templateDef = eventType ? getWhatsAppTemplateDefinition(eventType) : null;
    const isMarketingEvent =
      eventType === NotificationEventType.CUSTOMER_CREATED || templateDef?.category === 'MARKETING';

    const customer = await this.prisma.customer.findUnique({
      where: { id: targetCustomerId },
      select: {
        id: true,
        storeId: true,
        whatsappOptIn: true,
        whatsappOptOutAt: true,
        whatsappMarketingOptIn: true,
        whatsappMarketingOptOutAt: true,
      },
    });

    if (!customer || customer.storeId !== storeId) {
      return {
        allowed: false,
        reason: 'WhatsApp dispatch blocked: customer not found or cross-store',
      };
    }

    if (isMarketingEvent) {
      if (customer.whatsappMarketingOptIn !== true || customer.whatsappMarketingOptOutAt) {
        return {
          allowed: false,
          reason:
            'WhatsApp marketing dispatch blocked: customer has not granted active marketing consent',
        };
      }
      return { allowed: true };
    }

    if (customer.whatsappOptIn !== true || customer.whatsappOptOutAt) {
      return {
        allowed: false,
        reason: 'WhatsApp dispatch blocked: customer has not opted in',
      };
    }

    return { allowed: true };
  }

  /**
   * Determine whether a customer is eligible for the one-time CUSTOMER_CREATED
   * welcome event without consuming the deduplication key prior to explicit MARKETING consent.
   */
  async checkCustomerWelcomeEligibility(
    storeId: string,
    customerId: string,
    channel: NotificationChannel = NotificationChannel.WHATSAPP,
  ): Promise<{
    eligible: boolean;
    reason: 'ELIGIBLE' | 'MISSING_CUSTOMER' | 'NO_CONSENT' | 'ALREADY_SENT_OR_QUEUED';
    existingNotification?: any;
  }> {
    if (!customerId || !this.prisma.customer?.findUnique) {
      return { eligible: false, reason: 'MISSING_CUSTOMER' };
    }

    const customer = await this.prisma.customer.findUnique({
      where: { id: customerId },
      select: {
        id: true,
        storeId: true,
        whatsappOptIn: true,
        whatsappMarketingOptIn: true,
        whatsappMarketingOptOutAt: true,
      },
    });

    if (!customer || customer.storeId !== storeId) {
      return { eligible: false, reason: 'MISSING_CUSTOMER' };
    }

    if (
      channel === NotificationChannel.WHATSAPP &&
      (customer.whatsappMarketingOptIn !== true || Boolean(customer.whatsappMarketingOptOutAt))
    ) {
      return { eligible: false, reason: 'NO_CONSENT' };
    }

    if (this.prisma.notification?.findFirst) {
      const existing = await this.prisma.notification.findFirst({
        where: {
          storeId,
          customerId,
          eventType: NotificationEventType.CUSTOMER_CREATED,
          channel,
          status: {
            in: [NotificationStatus.CREATED, NotificationStatus.QUEUED, NotificationStatus.SENT],
          },
        },
      });
      if (existing) {
        return {
          eligible: false,
          reason: 'ALREADY_SENT_OR_QUEUED',
          existingNotification: existing,
        };
      }
    }

    return { eligible: true, reason: 'ELIGIBLE' };
  }

  /**
   * Create and record a notification event with end-to-end idempotency protection.
   *
   * This method is designed to be SAFE to call from business transactions:
   * - It catches all errors internally
   * - It never throws to the caller
   * - It returns null on failure instead of crashing the calling transaction
   * - It deduplicates duplicate requests for the same (storeId, orderId, eventType, recipient)
   *
   * @param storeId - Derived from authenticated context, NEVER from client input
   */
  async createNotificationEvent(
    storeId: string,
    eventType: NotificationEventType,
    channel: NotificationChannel,
    recipient: string,
    orderId?: string,
    customerId?: string,
    payload?: Record<string, unknown>,
  ): Promise<NotificationDTO | null> {
    const normalizedRecipient =
      channel === NotificationChannel.WHATSAPP
        ? (normalizeWhatsAppPhone(recipient) ?? recipient.trim())
        : recipient;

    const cancellationId =
      eventType === NotificationEventType.ORDER_CANCELLED && payload?.cancellationId
        ? String(payload.cancellationId)
        : '';
    const handoverKey =
      eventType === NotificationEventType.ORDER_PARTIALLY_DELIVERED &&
      typeof payload?.handoverKey === 'string'
        ? payload.handoverKey.trim()
        : '';
    const dedupeSuffix = cancellationId || handoverKey;
    const lockKey = `${storeId}:${orderId || 'no-order'}:${eventType}:${channel}:${normalizedRecipient}${
      dedupeSuffix ? `:${dedupeSuffix}` : ''
    }`;
    const inFlight = this.activeEventCreationLocks.get(lockKey);
    if (inFlight) {
      this.logger.debug(
        `[NotificationService] In-flight event creation detected for ${lockKey}. Awaiting existing promise.`,
      );
      return await inFlight;
    }

    const creationPromise = this.executeCreateNotificationEvent(
      storeId,
      eventType,
      channel,
      normalizedRecipient,
      orderId,
      customerId,
      payload,
    );

    this.activeEventCreationLocks.set(lockKey, creationPromise);
    try {
      return await creationPromise;
    } finally {
      this.activeEventCreationLocks.delete(lockKey);
    }
  }

  private async executeCreateNotificationEvent(
    storeId: string,
    eventType: NotificationEventType,
    channel: NotificationChannel,
    recipient: string,
    orderId?: string,
    customerId?: string,
    payload?: Record<string, unknown>,
  ): Promise<NotificationDTO | null> {
    try {
      // 1. Validate referenced records belong to the store
      if (eventType === NotificationEventType.CUSTOMER_CREATED) {
        if (!customerId) {
          this.logger.warn('Notification rejected: CUSTOMER_CREATED requires customerId');
          return null;
        }
        const eligibility = await this.checkCustomerWelcomeEligibility(
          storeId,
          customerId,
          channel,
        );
        if (!eligibility.eligible) {
          if (eligibility.existingNotification) {
            this.logger.log(
              `[NotificationService] Idempotent deduplication: welcome notification already exists (${eligibility.existingNotification.status}) for customer ${customerId}, id: ${eligibility.existingNotification.id}`,
            );
            return this.toDTO(eligibility.existingNotification);
          }
          this.logger.log(
            `[NotificationService] Welcome event not queued for customer ${customerId}: ${eligibility.reason}`,
          );
          return null;
        }
      } else {
        let handoverKey = '';
        if (eventType === NotificationEventType.ORDER_PARTIALLY_DELIVERED) {
          handoverKey = typeof payload?.handoverKey === 'string' ? payload.handoverKey.trim() : '';
          if (!handoverKey) {
            this.logger.warn(
              `Notification rejected: ORDER_PARTIALLY_DELIVERED requires a non-empty handoverKey`,
            );
            return null;
          }
          if (!orderId) {
            this.logger.warn(`Notification rejected: ORDER_PARTIALLY_DELIVERED requires orderId`);
            return null;
          }
        }

        if (orderId) {
          const order = await this.prisma.order.findUnique({
            where: { id: orderId },
            select: { storeId: true },
          });
          if (!order || order.storeId !== storeId) {
            this.logger.warn(`Notification rejected: order ${orderId} not found or wrong store`);
            return null;
          }

          // 1.5 Idempotency check:
          // A single order must have at most one active or successfully sent notification
          // for a given eventType and recipient (e.g. ORDER_CREATED sent only once).
          // For ORDER_CANCELLED with a distinct cancellationId, deduplicate per cancellationId.
          // For ORDER_PARTIALLY_DELIVERED with a distinct handoverKey, deduplicate per handoverKey
          // across all lifecycle states including FAILED so retries never resend the same handover.
          if (this.prisma.notification?.findFirst) {
            const cancellationId =
              eventType === NotificationEventType.ORDER_CANCELLED && payload?.cancellationId
                ? String(payload.cancellationId)
                : null;
            const eligibleStatuses =
              eventType === NotificationEventType.ORDER_PARTIALLY_DELIVERED
                ? [
                    NotificationStatus.CREATED,
                    NotificationStatus.QUEUED,
                    NotificationStatus.SENT,
                    NotificationStatus.FAILED,
                  ]
                : [NotificationStatus.CREATED, NotificationStatus.QUEUED, NotificationStatus.SENT];
            const existing = await this.prisma.notification.findFirst({
              where: {
                storeId,
                orderId,
                eventType,
                channel,
                recipient,
                ...(cancellationId
                  ? {
                      payload: {
                        path: ['cancellationId'],
                        equals: cancellationId,
                      },
                    }
                  : handoverKey
                    ? {
                        payload: {
                          path: ['handoverKey'],
                          equals: handoverKey,
                        },
                      }
                    : {}),
                status: {
                  in: eligibleStatuses,
                },
              },
            });

            if (existing) {
              this.logger.log(
                `[NotificationService] Idempotent deduplication: notification already exists (${existing.status}) for order ${orderId}, event ${eventType}, id: ${existing.id}`,
              );
              return this.toDTO(existing);
            }
          }
        }
      }

      // 2. Create the notification record
      const notification = await this.prisma.notification.create({
        data: {
          storeId,
          orderId: orderId || null,
          customerId: customerId || null,
          eventType,
          channel,
          status: NotificationStatus.CREATED,
          recipient,
          payload: payload ? (payload as Prisma.InputJsonValue) : undefined,
          retryCount: 0,
        },
      });

      this.logger.log(
        `[NotificationService] Created notification event: id=${notification.id}, order=${orderId || 'none'}, event=${eventType}, recipient=${this.maskPhone(recipient)}`,
      );

      // 3. Asynchronously trigger immediate dispatch only outside test mode AND when worker is explicitly enabled
      if (
        process.env.NODE_ENV !== 'test' &&
        isNotificationWorkerEnabled(process.env.NOTIFICATION_WORKER_ENABLED)
      ) {
        if (typeof setImmediate !== 'undefined') {
          setImmediate(() => {
            this.processNotification(notification.id).catch((err) => {
              this.logger.error(`Async dispatch error for ${notification.id}: ${err.message}`);
            });
          });
        } else {
          Promise.resolve().then(() => {
            this.processNotification(notification.id).catch((err) => {
              this.logger.error(`Async dispatch error for ${notification.id}: ${err.message}`);
            });
          });
        }
      }

      // Return the created state
      return this.toDTO(notification);
    } catch (err: any) {
      // CRITICAL: Never throw from this method — calling transactions must not break
      this.logger.error(`Failed to create notification event: ${err.message}`);
      return null;
    }
  }

  /**
   * Process a single notification (called by the background worker or immediate dispatch).
   */
  async processNotification(notificationId: string): Promise<boolean> {
    if (this.activeDispatchLocks.has(notificationId)) {
      this.logger.debug(
        `[NotificationService] Notification ${notificationId} is already in-flight. Skipping duplicate concurrent execution.`,
      );
      return false;
    }
    this.activeDispatchLocks.add(notificationId);

    try {
      const notification = await this.prisma.notification.findUnique({
        where: { id: notificationId },
      });

      if (!notification) return false;

      // Idempotency: If already successfully sent, do not duplicate
      if (notification.status === NotificationStatus.SENT) {
        return true;
      }

      // Concurrency claim: Transition CREATED to QUEUED atomically
      if (
        notification.status === NotificationStatus.CREATED &&
        this.prisma.notification?.updateMany
      ) {
        const claimResult = await this.prisma.notification.updateMany({
          where: { id: notificationId, status: NotificationStatus.CREATED },
          data: { status: NotificationStatus.QUEUED },
        });

        if (claimResult.count === 0) {
          const fresh = await this.prisma.notification.findUnique({
            where: { id: notificationId },
          });
          if (fresh?.status === NotificationStatus.SENT) return true;
          return false;
        }
      }

      // Enforce customer WhatsApp consent before generating media or calling provider
      if (notification.channel === NotificationChannel.WHATSAPP) {
        const consent = await this.checkWhatsAppConsent(
          notification.storeId,
          notification.customerId,
          notification.orderId,
          notification.eventType,
        );
        if (!consent.allowed) {
          const failureReason =
            consent.reason || 'WhatsApp dispatch blocked: customer has not opted in';
          await this.prisma.notification.update({
            where: { id: notification.id },
            data: {
              status: NotificationStatus.FAILED,
              failedAt: new Date(),
              failureReason,
              // Prevent worker auto-retry loop when consent is missing/revoked
              retryCount: Math.max(Number(notification.retryCount || 0), 99),
            },
          });
          this.logger.log(
            `[NotificationService] Skipped WHATSAPP dispatch for id=${notification.id}: ${failureReason}`,
          );
          return false;
        }
      }

      const store = this.prisma.store
        ? await this.prisma.store.findUnique({
            where: { id: notification.storeId },
            select: { name: true, address: true, phone: true },
          })
        : null;

      let payload = (notification.payload as Record<string, unknown>) || {};

      // Enrich payload from Order record when orderId is present
      if (notification.orderId) {
        try {
          const order = await this.prisma.order.findUnique({
            where: { id: notification.orderId },
            include: { customer: true, items: true },
          });
          if (order) {
            const totalPieces = (order.items || []).reduce(
              (sum: number, it: any) => sum + (it.quantity || 1),
              0,
            );
            const totalWeight = (order.items || []).reduce(
              (sum: number, it: any) => sum + (it.weight ? Number(it.weight) : 0),
              0,
            );
            const nonNullOverrides = Object.fromEntries(
              Object.entries(payload).filter(([, v]) => v !== undefined && v !== null),
            );
            payload = {
              orderNumber: order.orderNumber,
              customerName: order.customer?.name || 'Customer',
              orderDate: order.orderDate,
              deliveryDate: order.effectiveDueDate || order.systemDueDate,
              orderTotal: order.totalAmount,
              quantity: totalPieces,
              weight: totalWeight,
              amountPaid: order.amountPaid,
              balanceDue: order.amountDue,
              paymentStatus: order.paymentStatus,
              ...nonNullOverrides,
            };
          }
        } catch {
          // Non-fatal, keep existing payload
        }
      } else if (
        notification.eventType === NotificationEventType.CUSTOMER_CREATED &&
        notification.customerId &&
        !payload.customerName &&
        this.prisma.customer?.findUnique
      ) {
        try {
          const customer = await this.prisma.customer.findUnique({
            where: { id: notification.customerId },
            select: { name: true, storeId: true },
          });
          if (customer && customer.storeId === notification.storeId && customer.name) {
            payload = { ...payload, customerName: customer.name };
          }
        } catch {
          // Non-fatal, keep existing payload
        }
      }

      let document: NotificationDocument | undefined;

      // Event 1: If ORDER_CREATED, generate or retrieve the Bill PDF
      if (
        notification.eventType === NotificationEventType.ORDER_CREATED &&
        notification.orderId &&
        this.billPdfService
      ) {
        try {
          const pdfBuffer = await this.billPdfService.generateBillPdf(
            notification.orderId,
            notification.storeId,
          );
          if (pdfBuffer && pdfBuffer.length > 0) {
            const orderNumber = (payload.orderNumber as string) || notification.orderId;
            document = {
              buffer: pdfBuffer,
              fileName: `Invoice_${orderNumber}.pdf`,
              mimetype: 'application/pdf',
            };
          }
        } catch (pdfErr: any) {
          this.logger.error(
            `Failed to generate bill PDF for notification ${notification.id}: ${pdfErr.message}`,
          );
          // PDF generation failure is logged safely; notification dispatch still continues
        }
      }

      this.logger.log(
        `[NotificationService] Dispatching notification: id=${notification.id}, order=${notification.orderId || 'none'}, event=${notification.eventType}, recipient=${this.maskPhone(notification.recipient)}, attempt=${notification.retryCount + 1}`,
      );

      const provider = this.getProvider(notification.channel as NotificationChannel);
      const result = await provider.dispatch({
        id: notification.id,
        channel: notification.channel,
        recipient: notification.recipient,
        eventType: notification.eventType,
        payload,
        storeName: store?.name || 'Super Laundry and DryClean',
        document,
      });

      if (result.success) {
        const enrichedPayload = {
          ...payload,
          ...(result.externalId ? { externalId: result.externalId } : {}),
          providerName: result.providerName,
          dispatchedAt: new Date().toISOString(),
        };

        await this.prisma.notification.update({
          where: { id: notification.id },
          data: {
            status: NotificationStatus.SENT,
            sentAt: new Date(),
            ...(result.externalId ? { externalId: result.externalId } : {}),
            payload: enrichedPayload,
          },
        });

        this.logger.log(
          `[NotificationService] Notification dispatched successfully: id=${notification.id}, externalId=${result.externalId || 'N/A'}, recipient=${this.maskPhone(notification.recipient)}`,
        );
        return true;
      } else {
        const updateData: Record<string, any> = {
          status: NotificationStatus.FAILED,
          failedAt: new Date(),
          failureReason: result.failureReason || 'Provider returned failure',
        };
        if (
          result.nonRetryable ||
          (notification.channel === NotificationChannel.SMS &&
            result.providerName === this.logProvider.name)
        ) {
          // Prevent background worker from auto-retrying permanent, unconfigured SMS, or uncertain-outcome failures
          updateData.retryCount = Math.max(Number(notification.retryCount || 0) + 1, 99);
        } else {
          updateData.retryCount = { increment: 1 };
        }
        await this.prisma.notification.update({
          where: { id: notification.id },
          data: updateData,
        });

        this.logger.warn(
          `[NotificationService] Notification dispatch failed: id=${notification.id}, reason=${result.failureReason}`,
        );
        return false;
      }
    } catch (dispatchErr: any) {
      this.logger.error(
        `Notification dispatch failed for ${notificationId}: ${dispatchErr.message}`,
      );
      try {
        await this.prisma.notification.update({
          where: { id: notificationId },
          data: {
            status: NotificationStatus.FAILED,
            failedAt: new Date(),
            failureReason: dispatchErr.message || 'Dispatch exception',
            retryCount: { increment: 1 },
          },
        });
      } catch {
        // Ignore secondary update error
      }
      return false;
    } finally {
      this.activeDispatchLocks.delete(notificationId);
    }
  }

  /**
   * Find notifications for a store with optional filters.
   * Enforces store isolation.
   */
  async findNotifications(
    storeId: string,
    filters?: {
      eventType?: NotificationEventType;
      status?: NotificationStatus;
      orderId?: string;
    },
  ): Promise<NotificationDTO[]> {
    const where: any = storeId ? { storeId } : {};

    if (filters?.eventType) where.eventType = filters.eventType;
    if (filters?.status) where.status = filters.status;
    if (filters?.orderId) where.orderId = filters.orderId;

    const notifications = await this.prisma.notification.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    return notifications.map((n) => this.toDTO(n));
  }

  /**
   * Find a single notification by ID with store isolation and IDOR protection.
   */
  async findById(id: string, storeId: string): Promise<NotificationDTO> {
    const notification = await this.prisma.notification.findUnique({
      where: { id },
    });

    if (!notification) {
      throw new NotFoundException(`Notification ${id} not found`);
    }

    if (storeId && notification.storeId !== storeId) {
      throw new ForbiddenException('Access denied: cross-store notification access');
    }

    return this.toDTO(notification);
  }

  /**
   * Process incoming Meta WhatsApp Cloud API webhook events (delivery/read/fail statuses & incoming messages).
   * Stores status metadata in existing Notification.payload without duplicating records or logging PII/secrets.
   */
  async handleWhatsAppWebhook(rawPayload: unknown): Promise<{
    statusesProcessed: number;
    messagesProcessed: number;
    ignored: number;
  }> {
    let statusesProcessed = 0;
    let messagesProcessed = 0;
    let ignored = 0;

    if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
      return { statusesProcessed, messagesProcessed, ignored: 1 };
    }

    const root = rawPayload as Record<string, any>;
    if (root.object !== 'whatsapp_business_account' || !Array.isArray(root.entry)) {
      return { statusesProcessed, messagesProcessed, ignored: 1 };
    }

    const allowedStatuses = new Set(['sent', 'delivered', 'read', 'failed']);

    for (const entry of root.entry) {
      if (!entry || typeof entry !== 'object' || !Array.isArray(entry.changes)) {
        ignored++;
        continue;
      }

      for (const change of entry.changes) {
        const value = change?.value;
        if (!value || typeof value !== 'object') {
          ignored++;
          continue;
        }

        // 1. Handle delivery / read / sent / failed status updates
        if (Array.isArray(value.statuses)) {
          for (const st of value.statuses) {
            const externalId = typeof st?.id === 'string' ? st.id.trim() : '';
            const deliveryStatus = typeof st?.status === 'string' ? st.status.toLowerCase() : '';
            if (!externalId || !allowedStatuses.has(deliveryStatus)) {
              ignored++;
              continue;
            }

            const existing = this.prisma.notification?.findFirst
              ? await this.prisma.notification.findFirst({
                  where: {
                    channel: NotificationChannel.WHATSAPP,
                    OR: [
                      { externalId },
                      {
                        payload: {
                          path: ['externalId'],
                          equals: externalId,
                        },
                      },
                    ],
                  },
                })
              : null;

            if (!existing) {
              ignored++;
              this.logger.debug(
                `[WhatsAppWebhook] Unmatched status event ignored: status=${deliveryStatus}`,
              );
              continue;
            }

            const rawTs = st.timestamp != null ? String(st.timestamp) : '';
            const parsedSec = Number(rawTs);
            const eventDate =
              rawTs && !Number.isNaN(parsedSec) && parsedSec > 0
                ? new Date(parsedSec * 1000)
                : new Date();
            const timestampIso = eventDate.toISOString();

            const prevPayload =
              existing.payload && typeof existing.payload === 'object'
                ? ({ ...(existing.payload as Record<string, any>) } as Record<string, any>)
                : {};

            const history: Array<Record<string, any>> = Array.isArray(prevPayload.statusHistory)
              ? [...prevPayload.statusHistory]
              : [];

            const alreadyRecorded = history.some(
              (h) => h?.status === deliveryStatus && String(h?.rawTimestamp || '') === rawTs,
            );
            if (alreadyRecorded) {
              ignored++;
              continue;
            }

            const safeErrors = Array.isArray(st.errors)
              ? st.errors.slice(0, 3).map((e: any) => ({
                  code: typeof e?.code === 'number' ? e.code : undefined,
                  title:
                    typeof e?.title === 'string'
                      ? e.title.slice(0, 120)
                      : typeof e?.message === 'string'
                        ? e.message.slice(0, 120)
                        : 'Delivery error',
                }))
              : undefined;

            history.push({
              status: deliveryStatus,
              timestampIso,
              rawTimestamp: rawTs,
              ...(safeErrors ? { errors: safeErrors } : {}),
            });

            const updatedPayload: Record<string, any> = {
              ...prevPayload,
              deliveryStatus,
              lastWebhookStatusAt: timestampIso,
              statusHistory: history.slice(-10),
            };

            if (deliveryStatus === 'sent') updatedPayload.whatsappSentAt = timestampIso;
            if (deliveryStatus === 'delivered') updatedPayload.deliveredAt = timestampIso;
            if (deliveryStatus === 'read') updatedPayload.readAt = timestampIso;
            if (deliveryStatus === 'failed') {
              updatedPayload.whatsappFailedAt = timestampIso;
              if (safeErrors) updatedPayload.whatsappErrors = safeErrors;
            }

            const updateData: Record<string, any> = {
              payload: updatedPayload as Prisma.InputJsonValue,
            };

            if (deliveryStatus === 'failed') {
              const primaryErr = safeErrors?.[0];
              updateData.status = NotificationStatus.FAILED;
              updateData.failedAt = eventDate;
              updateData.failureReason = primaryErr
                ? `Meta error ${primaryErr.code ?? 'unknown'}: ${primaryErr.title}`
                : 'Meta webhook reported delivery failure';
              // Prevent worker auto-retry loop when Meta asynchronously fails/locks a message
              updateData.retryCount = Math.max(Number(existing.retryCount || 0), 99);
            }

            await this.prisma.notification.update({
              where: { id: existing.id },
              data: updateData,
            });

            statusesProcessed++;
            this.logger.log(
              `[WhatsAppWebhook] Recorded status=${deliveryStatus} for notification=${existing.id}`,
            );
          }
        }

        // 2. Handle incoming customer WhatsApp messages (attach metadata to latest matching notification)
        if (Array.isArray(value.messages)) {
          for (const msg of value.messages) {
            const wamid = typeof msg?.id === 'string' ? msg.id.trim() : '';
            const fromDigits = typeof msg?.from === 'string' ? msg.from.replace(/\D/g, '') : '';
            const msgType = typeof msg?.type === 'string' ? msg.type.slice(0, 32) : 'unknown';
            const inboundKeyword =
              msgType === 'text' && typeof msg?.text?.body === 'string'
                ? msg.text.body.trim().toUpperCase()
                : '';
            const isOptOutKeyword = [
              'STOP',
              'STOP ALL',
              'UNSUBSCRIBE',
              'OPT OUT',
              'OPTOUT',
            ].includes(inboundKeyword);

            if (!wamid || !fromDigits) {
              ignored++;
              continue;
            }

            const phoneSuffix = fromDigits.length > 10 ? fromDigits.slice(-10) : fromDigits;
            const latestNotif = this.prisma.notification?.findFirst
              ? await this.prisma.notification.findFirst({
                  where: {
                    channel: NotificationChannel.WHATSAPP,
                    recipient: { endsWith: phoneSuffix },
                  },
                  orderBy: { createdAt: 'desc' },
                })
              : null;

            let optOutRecorded = false;
            if (isOptOutKeyword && this.customerService) {
              try {
                const optOutResult = await this.customerService.recordWhatsAppOptOutByPhone(
                  fromDigits,
                  latestNotif?.storeId,
                  latestNotif?.customerId || undefined,
                );
                optOutRecorded = optOutResult.updated;
                this.logger.log(
                  `[WhatsAppWebhook] Processed inbound opt-out request: reason=${optOutResult.reason}`,
                );
              } catch (optOutErr: any) {
                this.logger.error(
                  `[WhatsAppWebhook] Failed to record opt-out: ${optOutErr.message}`,
                );
              }
            }

            if (!latestNotif) {
              if (optOutRecorded) {
                messagesProcessed++;
              } else {
                ignored++;
                this.logger.debug(
                  `[WhatsAppWebhook] Incoming message (${msgType}) ignored: no matching notification thread`,
                );
              }
              continue;
            }

            const prevPayload =
              latestNotif.payload && typeof latestNotif.payload === 'object'
                ? ({ ...(latestNotif.payload as Record<string, any>) } as Record<string, any>)
                : {};

            const seenIds: string[] = Array.isArray(prevPayload.inboundMessageIds)
              ? [...prevPayload.inboundMessageIds]
              : [];

            if (seenIds.includes(wamid)) {
              ignored++;
              continue;
            }

            const rawTs = msg.timestamp != null ? String(msg.timestamp) : '';
            const parsedSec = Number(rawTs);
            const receivedAt =
              rawTs && !Number.isNaN(parsedSec) && parsedSec > 0
                ? new Date(parsedSec * 1000).toISOString()
                : new Date().toISOString();

            seenIds.push(wamid);

            await this.prisma.notification.update({
              where: { id: latestNotif.id },
              data: {
                payload: {
                  ...prevPayload,
                  lastInboundMessage: {
                    id: wamid,
                    type: msgType,
                    receivedAt,
                  },
                  inboundMessageIds: seenIds.slice(-20),
                } as Prisma.InputJsonValue,
              },
            });

            messagesProcessed++;
            this.logger.log(
              `[WhatsAppWebhook] Recorded inbound message (${msgType}) on notification=${latestNotif.id}`,
            );
          }
        }
      }
    }

    return { statusesProcessed, messagesProcessed, ignored };
  }

  /**
   * Map a Prisma Notification record to the shared NotificationDTO.
   */
  private toDTO(n: any): NotificationDTO {
    return {
      id: n.id,
      storeId: n.storeId,
      orderId: n.orderId || null,
      customerId: n.customerId || null,
      eventType: n.eventType as NotificationEventType,
      channel: n.channel as NotificationChannel,
      status: n.status as NotificationStatus,
      recipient: n.recipient,
      externalId: n.externalId ?? (n.payload as any)?.externalId ?? null,
      payload: (n.payload as Record<string, unknown>) || null,
      sentAt: n.sentAt ? n.sentAt.toISOString() : null,
      failedAt: n.failedAt ? n.failedAt.toISOString() : null,
      failureReason: n.failureReason || null,
      retryCount: n.retryCount,
      createdAt: n.createdAt.toISOString(),
    };
  }
}
