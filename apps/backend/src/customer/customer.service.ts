import {
  Injectable,
  BadRequestException,
  ConflictException,
  NotFoundException,
  Optional,
  Inject,
  Logger,
  forwardRef,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { BusinessSequenceService } from '../prisma/business-sequence.service';
import { NotificationService } from '../notification/notification.service';
import { normalizeWhatsAppPhone } from '../notification/notification-config.util';
import type {
  CustomerDTO,
  CreateCustomerRequest,
  UpdateCustomerRequest,
  PaginatedResponse,
} from '@growfast/shared-types';
import {
  MembershipTier,
  NotificationChannel,
  NotificationEventType,
  Role,
} from '@growfast/shared-types';

@Injectable()
export class CustomerService {
  private readonly logger = new Logger(CustomerService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly businessSequenceService?: BusinessSequenceService,
    @Optional()
    @Inject(forwardRef(() => NotificationService))
    private readonly notificationService?: NotificationService,
  ) {}

  /**
   * Create a new customer record.
   * Performs server-side validation, normalization, duplicate check, and persistence.
   * Uses WhatsApp Number as the primary contact number (stored in phone column).
   * Binds customer to the authorized active branch (storeId).
   */
  async createCustomer(dto: CreateCustomerRequest, storeIdInput?: string): Promise<CustomerDTO> {
    if (!dto) {
      throw new BadRequestException('Customer creation payload is required.');
    }

    // ── 1. Validate Name ───────────────────────────────────────────────
    const name = dto.name?.trim();
    if (!name) {
      throw new BadRequestException('Customer name cannot be empty.');
    }

    // ── 2. Validate WhatsApp Number ────────────────────────────────────
    const phone = dto.phone?.trim();
    if (!phone) {
      throw new BadRequestException('Customer WhatsApp number is required.');
    }

    // Conservative phone validation: 10-15 digits, allowing optional leading +
    const cleanPhoneDigits = phone.replace(/[\s\-()]/g, '');
    if (!/^\+?[0-9]{10,15}$/.test(cleanPhoneDigits)) {
      throw new BadRequestException('Invalid WhatsApp number format. Must contain 10-15 digits.');
    }

    // ── 3. Validate Pincode (Optional) ────────────────────────────────
    const pincode = dto.pincode?.trim() || null;
    if (pincode && !/^[A-Za-z0-9\s\-]{3,10}$/.test(pincode)) {
      throw new BadRequestException('Invalid pincode format.');
    }

    // ── 4. Validate Membership Tier (Optional) ────────────────────────
    let membership = MembershipTier.NONE;
    if (dto.membership) {
      if (!Object.values(MembershipTier).includes(dto.membership as MembershipTier)) {
        throw new BadRequestException(
          `Invalid membership tier. Allowed values: ${Object.values(MembershipTier).join(', ')}`,
        );
      }
      membership = dto.membership as MembershipTier;
    }

    // ── 5. Validate Discount Percent (Optional) ───────────────────────
    let discountPercent = 0;
    if (dto.discountPercent !== undefined && dto.discountPercent !== null) {
      if (
        typeof dto.discountPercent !== 'number' ||
        isNaN(dto.discountPercent) ||
        dto.discountPercent < 0 ||
        dto.discountPercent > 100
      ) {
        throw new BadRequestException('Discount percent must be a number between 0 and 100.');
      }
      discountPercent = dto.discountPercent;
    }

    // ── 5.5 Validate WhatsApp Consent (Optional, must never be inferred from phone) ──
    if (dto.whatsappOptIn !== undefined && typeof dto.whatsappOptIn !== 'boolean') {
      throw new BadRequestException('whatsappOptIn must be a boolean value.');
    }
    if (
      dto.whatsappMarketingOptIn !== undefined &&
      typeof dto.whatsappMarketingOptIn !== 'boolean'
    ) {
      throw new BadRequestException('whatsappMarketingOptIn must be a boolean value.');
    }
    const consentTimestamp = new Date();
    const whatsappOptIn = dto.whatsappOptIn === true;
    const whatsappOptInAt = whatsappOptIn ? consentTimestamp : null;
    const whatsappOptOutAt = null;
    const whatsappMarketingOptIn = dto.whatsappMarketingOptIn === true;
    const whatsappMarketingOptInAt = whatsappMarketingOptIn ? consentTimestamp : null;
    const whatsappMarketingOptOutAt = null;

    // ── 6. Duplicate Contact Check within active branch ────────────────
    const storeId = storeIdInput || dto.storeId || 'store-kp-001';
    const existing = await this.prisma.customer.findUnique({
      where: {
        storeId_phone: {
          storeId,
          phone: cleanPhoneDigits,
        },
      },
    });

    if (existing) {
      throw new ConflictException(
        `Customer with phone number '${cleanPhoneDigits}' already exists in this branch.`,
      );
    }

    // Check equivalent phone format variants (e.g. 9876543210 vs +919876543210)
    const phoneDigitsOnly = cleanPhoneDigits.replace(/\D/g, '');
    const phoneLast10 = phoneDigitsOnly.length > 10 ? phoneDigitsOnly.slice(-10) : phoneDigitsOnly;
    const canonicalVariants = Array.from(
      new Set([
        cleanPhoneDigits,
        phoneDigitsOnly,
        phoneLast10,
        `0${phoneLast10}`,
        `91${phoneLast10}`,
        `+91${phoneLast10}`,
        `+${phoneDigitsOnly}`,
      ]),
    ).filter((v) => v && v !== cleanPhoneDigits);

    if (canonicalVariants.length > 0 && typeof this.prisma.customer.findFirst === 'function') {
      const variantMatch = await this.prisma.customer.findFirst({
        where: {
          storeId,
          phone: { in: canonicalVariants },
        },
      });
      if (variantMatch) {
        throw new ConflictException(
          `Customer with phone number '${cleanPhoneDigits}' already exists in this branch (matched '${variantMatch.phone}').`,
        );
      }
    }

    // ── 7. Generate Business ID & Persistence ─────────────────────────
    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        let customerCode: string | undefined;
        if (this.businessSequenceService) {
          customerCode = await this.businessSequenceService.nextCustomerCode();
        } else {
          const count = await this.prisma.customer.count();
          customerCode = `CUS-${String(count + attempt).padStart(6, '0')}`;
        }

        const customer = await this.prisma.customer.create({
          data: {
            name,
            phone: cleanPhoneDigits,
            customerCode,
            email: null,
            address: dto.address?.trim() || null,
            pincode,
            membership,
            discountPercent,
            preferences: undefined,
            registrationSource: 'WALK_IN',
            whatsappOptIn,
            whatsappOptInAt,
            whatsappOptOutAt,
            whatsappMarketingOptIn,
            whatsappMarketingOptInAt,
            whatsappMarketingOptOutAt,
            ...(whatsappMarketingOptIn
              ? {
                  whatsappMarketingConsentHistory: [
                    {
                      action: 'OPT_IN',
                      source: 'CREATE',
                      at: consentTimestamp.toISOString(),
                      note: 'Explicit marketing consent granted during customer creation',
                    },
                  ],
                }
              : {}),
            storeId,
          },
        });

        // Trigger one-time CUSTOMER_CREATED welcome notification ONLY when explicit MARKETING consent
        // was granted and a valid WhatsApp phone exists. Transactional consent alone is NOT sufficient.
        if (
          customer.whatsappMarketingOptIn === true &&
          normalizeWhatsAppPhone(customer.phone) &&
          this.notificationService?.createNotificationEvent
        ) {
          try {
            Promise.resolve(
              this.notificationService.createNotificationEvent(
                storeId,
                NotificationEventType.CUSTOMER_CREATED,
                NotificationChannel.WHATSAPP,
                customer.phone,
                undefined,
                customer.id,
                { customerName: customer.name },
              ),
            ).catch((err: any) => {
              this.logger.error(
                `Post-create CUSTOMER_CREATED welcome notification failed for customerId=${customer.id}: ${err?.message || 'Unknown error'}`,
              );
            });
          } catch (err: any) {
            this.logger.error(
              `Post-create CUSTOMER_CREATED welcome notification threw synchronously for customerId=${customer.id}: ${err?.message || 'Unknown error'}`,
            );
          }
        }

        return this.mapToDTO(customer);
      } catch (err: any) {
        if (err.code === 'P2002') {
          const rawTarget = err?.meta?.target;
          const targets = Array.isArray(rawTarget)
            ? rawTarget.map((t: unknown) => String(t).toLowerCase())
            : [String(rawTarget ?? '').toLowerCase()];
          const isCustomerCodeCollision = targets.some(
            (t) => t.includes('customer_code') || t.includes('customercode'),
          );

          if (isCustomerCodeCollision && attempt < maxAttempts) {
            continue;
          }

          if (isCustomerCodeCollision) {
            throw new ConflictException(
              'Unable to allocate a unique customer code right now. Please try again.',
            );
          }

          throw new ConflictException(
            `Customer with phone number '${cleanPhoneDigits}' already exists.`,
          );
        }
        throw err;
      }
    }

    throw new ConflictException(
      'Unable to allocate a unique customer code right now. Please try again.',
    );
  }

  /**
   * Search customers with support for:
   * - Branch isolation (storeId)
   * - Phone (exact and partial match)
   * - Name (case-insensitive partial match)
   * - Customer ID (exact match)
   * - Pagination (page, pageSize)
   */
  async searchCustomers(
    query?: string,
    pageInput: number | string = 1,
    pageSizeInput: number | string = 10,
    storeId?: string,
  ): Promise<PaginatedResponse<CustomerDTO>> {
    const page = typeof pageInput === 'number' ? pageInput : parseInt(String(pageInput), 10);
    const pageSize =
      typeof pageSizeInput === 'number' ? pageSizeInput : parseInt(String(pageSizeInput), 10);

    if (isNaN(page) || page < 1) {
      throw new BadRequestException('Page must be a positive integer starting from 1.');
    }

    if (isNaN(pageSize) || pageSize < 1) {
      throw new BadRequestException('Page size must be a positive integer starting from 1.');
    }

    const safePageSize = Math.min(pageSize, 100); // Max page size limit
    const skip = (page - 1) * safePageSize;

    const trimmedQuery = query?.trim();

    let whereClause: any = {};
    if (storeId && storeId !== 'all') {
      whereClause.storeId = storeId;
    } else if (storeId === 'all') {
      throw new BadRequestException(
        'Wildcard branch "all" is not supported. Please select a physical branch.',
      );
    }

    if (trimmedQuery) {
      const normalizedQuery =
        trimmedQuery.startsWith('#') && trimmedQuery.length > 1
          ? trimmedQuery.slice(1).trim()
          : trimmedQuery;
      whereClause = {
        ...whereClause,
        OR: [
          { phone: { contains: normalizedQuery, mode: 'insensitive' } },
          { name: { contains: normalizedQuery, mode: 'insensitive' } },
          { customerCode: { contains: normalizedQuery, mode: 'insensitive' } },
          { id: { equals: normalizedQuery } },
        ],
      };
    }

    const [customers, total] = await Promise.all([
      this.prisma.customer.findMany({
        where: whereClause,
        skip,
        take: safePageSize,
        orderBy: { name: 'asc' },
      }),
      this.prisma.customer.count({ where: whereClause }),
    ]);

    const data: CustomerDTO[] = customers.map((c: any) => this.mapToDTO(c));

    return {
      success: true,
      data,
      total,
      page,
      pageSize: safePageSize,
    };
  }

  /**
   * Get a single customer by technical ID or business customerCode with branch isolation check.
   */
  async getCustomerById(
    id: string,
    storeId?: string,
    userRole?: string,
  ): Promise<CustomerDTO | null> {
    let customer = await this.prisma.customer.findUnique({
      where: { id },
    });

    if (!customer && typeof this.prisma.customer.findFirst === 'function') {
      customer = await this.prisma.customer.findFirst({
        where: { customerCode: id },
      });
    }

    if (!customer) {
      return null;
    }

    // Branch isolation check: non-owners are strictly confined to their branch
    const isOwner = userRole === 'OWNER' || userRole === Role.OWNER;
    if (!isOwner && storeId && storeId !== 'all' && customer.storeId !== storeId) {
      return null;
    }

    return this.mapToDTO(customer);
  }

  /**
   * Update an existing customer record by ID or customerCode with branch isolation check.
   * Performs partial validation, duplicate phone checking (excluding self), and persistence.
   */
  async updateCustomer(
    id: string,
    dto: UpdateCustomerRequest,
    storeId?: string,
    _userRole?: string,
  ): Promise<CustomerDTO> {
    if (!id || !id.trim()) {
      throw new BadRequestException('Customer ID is required for update.');
    }

    let existingCustomer = await this.prisma.customer.findUnique({
      where: { id },
    });

    if (!existingCustomer && typeof this.prisma.customer.findFirst === 'function') {
      existingCustomer = await this.prisma.customer.findFirst({
        where: { customerCode: id },
      });
    }

    if (!existingCustomer) {
      throw new NotFoundException(`Customer with ID '${id}' not found.`);
    }

    // Branch isolation check: cannot update customers from another branch
    if (storeId && storeId !== 'all' && existingCustomer.storeId !== storeId) {
      throw new NotFoundException(`Customer with ID '${id}' not found in active branch.`);
    }

    if (!dto) {
      return this.mapToDTO(existingCustomer);
    }

    const updateData: any = {};

    // ── 1. Validate Name ───────────────────────────────────────────────
    if (dto.name !== undefined) {
      const name = dto.name.trim();
      if (!name) {
        throw new BadRequestException('Customer name cannot be empty.');
      }
      updateData.name = name;
    }

    // ── 2. Validate WhatsApp Number ───────────────────────────────────
    if (dto.phone !== undefined) {
      const phone = dto.phone.trim();
      if (!phone) {
        throw new BadRequestException('Customer WhatsApp number cannot be empty.');
      }

      const cleanPhoneDigits = phone.replace(/[\s\-()]/g, '');
      if (!/^\+?[0-9]{10,15}$/.test(cleanPhoneDigits)) {
        throw new BadRequestException('Invalid WhatsApp number format. Must contain 10-15 digits.');
      }

      // Duplicate contact check if phone number is changing within the branch
      if (cleanPhoneDigits !== existingCustomer.phone) {
        const phoneConflict = await this.prisma.customer.findUnique({
          where: {
            storeId_phone: {
              storeId: existingCustomer.storeId,
              phone: cleanPhoneDigits,
            },
          },
        });

        if (phoneConflict) {
          throw new ConflictException(
            `Customer with phone number '${cleanPhoneDigits}' already exists.`,
          );
        }

        const phoneDigitsOnly = cleanPhoneDigits.replace(/\D/g, '');
        const phoneLast10 =
          phoneDigitsOnly.length > 10 ? phoneDigitsOnly.slice(-10) : phoneDigitsOnly;
        const canonicalVariants = Array.from(
          new Set([
            cleanPhoneDigits,
            phoneDigitsOnly,
            phoneLast10,
            `0${phoneLast10}`,
            `91${phoneLast10}`,
            `+91${phoneLast10}`,
            `+${phoneDigitsOnly}`,
          ]),
        ).filter((v) => v && v !== cleanPhoneDigits);

        if (canonicalVariants.length > 0 && typeof this.prisma.customer.findFirst === 'function') {
          const variantConflict = await this.prisma.customer.findFirst({
            where: {
              storeId: existingCustomer.storeId,
              phone: { in: canonicalVariants },
              id: { not: existingCustomer.id },
            },
          });
          if (variantConflict) {
            throw new ConflictException(
              `Customer with phone number '${cleanPhoneDigits}' already exists in this branch (matched '${variantConflict.phone}').`,
            );
          }
        }
      }
      updateData.phone = cleanPhoneDigits;
    }

    // ── 3. Validate Email (Optional) ───────────────────────────────────
    if (dto.email !== undefined) {
      const email = dto.email ? dto.email.trim() : null;
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new BadRequestException('Invalid email address format.');
      }
      updateData.email = email;
    }

    // ── 4. Validate Address (Optional) ────────────────────────────────
    if (dto.address !== undefined) {
      updateData.address = dto.address ? dto.address.trim() : null;
    }

    // ── 5. Validate Pincode (Optional) ────────────────────────────────
    if (dto.pincode !== undefined) {
      const pincode = dto.pincode ? dto.pincode.trim() : null;
      if (pincode && !/^[A-Za-z0-9\s\-]{3,10}$/.test(pincode)) {
        throw new BadRequestException('Invalid pincode format.');
      }
      updateData.pincode = pincode;
    }

    // ── 6. Validate Membership Tier (Optional) ────────────────────────
    if (dto.membership !== undefined) {
      if (!Object.values(MembershipTier).includes(dto.membership as MembershipTier)) {
        throw new BadRequestException(
          `Invalid membership tier. Allowed values: ${Object.values(MembershipTier).join(', ')}`,
        );
      }
      updateData.membership = dto.membership;
    }

    // ── 7. Validate Discount Percent (Optional) ───────────────────────
    if (dto.discountPercent !== undefined) {
      if (
        typeof dto.discountPercent !== 'number' ||
        isNaN(dto.discountPercent) ||
        dto.discountPercent < 0 ||
        dto.discountPercent > 100
      ) {
        throw new BadRequestException('Discount percent must be a number between 0 and 100.');
      }
      updateData.discountPercent = dto.discountPercent;
    }

    // ── 8. Validate & Update WhatsApp Consent (Optional) ─────────────
    if (dto.whatsappOptIn !== undefined && typeof dto.whatsappOptIn !== 'boolean') {
      throw new BadRequestException('whatsappOptIn must be a boolean value.');
    }
    if (
      dto.whatsappMarketingOptIn !== undefined &&
      typeof dto.whatsappMarketingOptIn !== 'boolean'
    ) {
      throw new BadRequestException('whatsappMarketingOptIn must be a boolean value.');
    }

    const phoneChanged =
      updateData.phone !== undefined && updateData.phone !== existingCustomer.phone;
    const existingMarketingHistory = Array.isArray(existingCustomer.whatsappMarketingConsentHistory)
      ? [...existingCustomer.whatsappMarketingConsentHistory]
      : [];
    const appendMarketingHistory = (
      action: 'OPT_IN' | 'OPT_OUT' | 'PHONE_RESET' | 'WEBHOOK_STOP',
      source: 'CREATE' | 'EDIT' | 'WEBHOOK',
      at: Date,
      note: string,
    ) => {
      existingMarketingHistory.push({
        action,
        source,
        at: at.toISOString(),
        customerId: existingCustomer.id,
        note,
      });
      updateData.whatsappMarketingConsentHistory = existingMarketingHistory.slice(-50);
    };

    if (phoneChanged) {
      const now = new Date();
      // Changing phone number resets prior consent unless fresh explicit consent is supplied
      if (dto.whatsappOptIn === true) {
        updateData.whatsappOptIn = true;
        updateData.whatsappOptInAt = now;
        updateData.whatsappOptOutAt = null;
      } else {
        updateData.whatsappOptIn = false;
        updateData.whatsappOptInAt = null;
        updateData.whatsappOptOutAt = now;
      }
      if (dto.whatsappMarketingOptIn === true) {
        updateData.whatsappMarketingOptIn = true;
        updateData.whatsappMarketingOptInAt = now;
        updateData.whatsappMarketingOptOutAt = null;
        appendMarketingHistory(
          'OPT_IN',
          'EDIT',
          now,
          'Fresh marketing consent granted with phone number update',
        );
      } else {
        updateData.whatsappMarketingOptIn = false;
        updateData.whatsappMarketingOptInAt = null;
        updateData.whatsappMarketingOptOutAt = now;
        if (existingCustomer.whatsappMarketingOptIn) {
          appendMarketingHistory(
            'PHONE_RESET',
            'EDIT',
            now,
            'Marketing consent reset due to phone number change',
          );
        }
      }
    } else {
      if (dto.whatsappOptIn === true) {
        const now = new Date();
        updateData.whatsappOptIn = true;
        updateData.whatsappOptInAt =
          existingCustomer.whatsappOptIn && existingCustomer.whatsappOptInAt
            ? existingCustomer.whatsappOptInAt
            : now;
        updateData.whatsappOptOutAt = null;
      } else if (dto.whatsappOptIn === false) {
        updateData.whatsappOptIn = false;
        updateData.whatsappOptOutAt =
          !existingCustomer.whatsappOptIn && existingCustomer.whatsappOptOutAt
            ? existingCustomer.whatsappOptOutAt
            : new Date();
      }

      if (dto.whatsappMarketingOptIn === true) {
        const now = new Date();
        const wasOptedIn = Boolean(existingCustomer.whatsappMarketingOptIn);
        updateData.whatsappMarketingOptIn = true;
        updateData.whatsappMarketingOptInAt =
          wasOptedIn && existingCustomer.whatsappMarketingOptInAt
            ? existingCustomer.whatsappMarketingOptInAt
            : now;
        updateData.whatsappMarketingOptOutAt = null;
        if (!wasOptedIn) {
          appendMarketingHistory(
            'OPT_IN',
            'EDIT',
            now,
            'Explicit marketing consent granted via customer edit',
          );
        }
      } else if (dto.whatsappMarketingOptIn === false) {
        const now = new Date();
        const wasOptedIn = Boolean(existingCustomer.whatsappMarketingOptIn);
        updateData.whatsappMarketingOptIn = false;
        updateData.whatsappMarketingOptOutAt =
          !wasOptedIn && existingCustomer.whatsappMarketingOptOutAt
            ? existingCustomer.whatsappMarketingOptOutAt
            : now;
        if (wasOptedIn) {
          appendMarketingHistory(
            'OPT_OUT',
            'EDIT',
            now,
            'Marketing consent revoked via customer edit',
          );
        }
      }
    }

    try {
      const updatedCustomer = await this.prisma.customer.update({
        where: { id: existingCustomer.id },
        data: updateData,
      });

      return this.mapToDTO(updatedCustomer);
    } catch (err: any) {
      if (err.code === 'P2002') {
        throw new ConflictException(
          `Customer with phone number '${updateData.phone || 'provided'}' already exists.`,
        );
      }
      throw err;
    }
  }

  /**
   * Map Prisma customer model to shared CustomerDTO contract.
   */
  private mapToDTO(c: any): CustomerDTO {
    return {
      id: c.id,
      customerCode: c.customerCode || `CUS-${c.id.slice(-6).toUpperCase()}`,
      name: c.name,
      phone: c.phone,
      email: c.email ?? null,
      address: c.address ?? null,
      pincode: c.pincode ?? null,
      membership: (c.membership as MembershipTier) || MembershipTier.NONE,
      discountPercent: c.discountPercent ?? 0,
      preferences: c.preferences && typeof c.preferences === 'object' ? c.preferences : null,
      registrationSource: c.registrationSource ?? 'WALK_IN',
      whatsappOptIn: Boolean(c.whatsappOptIn),
      whatsappOptInAt: c.whatsappOptInAt
        ? c.whatsappOptInAt instanceof Date
          ? c.whatsappOptInAt.toISOString()
          : String(c.whatsappOptInAt)
        : null,
      whatsappOptOutAt: c.whatsappOptOutAt
        ? c.whatsappOptOutAt instanceof Date
          ? c.whatsappOptOutAt.toISOString()
          : String(c.whatsappOptOutAt)
        : null,
      whatsappMarketingOptIn: Boolean(c.whatsappMarketingOptIn),
      whatsappMarketingOptInAt: c.whatsappMarketingOptInAt
        ? c.whatsappMarketingOptInAt instanceof Date
          ? c.whatsappMarketingOptInAt.toISOString()
          : String(c.whatsappMarketingOptInAt)
        : null,
      whatsappMarketingOptOutAt: c.whatsappMarketingOptOutAt
        ? c.whatsappMarketingOptOutAt instanceof Date
          ? c.whatsappMarketingOptOutAt.toISOString()
          : String(c.whatsappMarketingOptOutAt)
        : null,
      whatsappMarketingConsentHistory: Array.isArray(c.whatsappMarketingConsentHistory)
        ? c.whatsappMarketingConsentHistory
        : null,
      storeId: c.storeId || 'store-kp-001',
      createdAt: c.createdAt instanceof Date ? c.createdAt.toISOString() : String(c.createdAt),
      updatedAt: c.updatedAt instanceof Date ? c.updatedAt.toISOString() : String(c.updatedAt),
    };
  }

  /**
   * Developer A-owned seam for recording a customer WhatsApp opt-out (e.g. inbound STOP webhook).
   * Respects store isolation and refuses ambiguous cross-store updates when store context is missing.
   */
  async recordWhatsAppOptOutByPhone(
    rawPhone: string,
    storeId?: string,
    customerId?: string,
  ): Promise<{
    updated: boolean;
    customerId?: string;
    storeId?: string;
    reason: 'OPTED_OUT' | 'ALREADY_OPTED_OUT' | 'INVALID_PHONE' | 'NOT_FOUND' | 'AMBIGUOUS_MATCH';
  }> {
    const digits = (rawPhone || '').replace(/\D/g, '');
    if (!digits || digits.length < 10 || digits.length > 15) {
      return { updated: false, reason: 'INVALID_PHONE' };
    }

    const last10 = digits.length > 10 ? digits.slice(-10) : digits;
    const phoneVariants = Array.from(
      new Set([
        rawPhone.trim(),
        digits,
        last10,
        `0${last10}`,
        `91${last10}`,
        `+91${last10}`,
        `+${digits}`,
      ]),
    ).filter(Boolean);

    let target: any = null;

    if (customerId) {
      const byId = await this.prisma.customer.findUnique({ where: { id: customerId } });
      if (byId && (!storeId || byId.storeId === storeId)) {
        target = byId;
      }
    }

    if (!target) {
      const matches = await this.prisma.customer.findMany({
        where: {
          ...(storeId ? { storeId } : {}),
          phone: { in: phoneVariants },
        },
        take: 2,
      });

      if (matches.length === 0) {
        return { updated: false, reason: 'NOT_FOUND' };
      }
      if (matches.length > 1) {
        return { updated: false, reason: 'AMBIGUOUS_MATCH' };
      }
      target = matches[0];
    }

    const alreadyTransactionalOptOut = target.whatsappOptIn === false && target.whatsappOptOutAt;
    const alreadyMarketingOptOut =
      !target.whatsappMarketingOptIn && target.whatsappMarketingOptOutAt;

    if (
      alreadyTransactionalOptOut &&
      (alreadyMarketingOptOut || target.whatsappMarketingOptIn === undefined)
    ) {
      return {
        updated: false,
        customerId: target.id,
        storeId: target.storeId,
        reason: 'ALREADY_OPTED_OUT',
      };
    }

    const now = new Date();
    const history = Array.isArray(target.whatsappMarketingConsentHistory)
      ? [...target.whatsappMarketingConsentHistory]
      : [];
    const updatePayload: Record<string, any> = {};

    if (!alreadyTransactionalOptOut) {
      updatePayload.whatsappOptIn = false;
      updatePayload.whatsappOptOutAt = now;
    }

    if (target.whatsappMarketingOptIn === true) {
      updatePayload.whatsappMarketingOptIn = false;
      updatePayload.whatsappMarketingOptOutAt = now;
      history.push({
        action: 'WEBHOOK_STOP',
        source: 'WEBHOOK',
        at: now.toISOString(),
        customerId: target.id,
        note: 'Marketing consent revoked via inbound WhatsApp opt-out keyword',
      });
      updatePayload.whatsappMarketingConsentHistory = history.slice(-50);
    }

    if (Object.keys(updatePayload).length === 0) {
      return {
        updated: false,
        customerId: target.id,
        storeId: target.storeId,
        reason: 'ALREADY_OPTED_OUT',
      };
    }

    const updated = await this.prisma.customer.update({
      where: { id: target.id },
      data: updatePayload,
    });

    return {
      updated: true,
      customerId: updated.id,
      storeId: updated.storeId,
      reason: 'OPTED_OUT',
    };
  }
}
