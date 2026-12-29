import { Injectable, NotFoundException, BadRequestException, StreamableFile } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { UpdateStoreConfigDto } from './dto/update-store-config.dto';
import { UpdateTagDesignDto } from './dto/update-tag-design.dto';
import {
  TagTemplateDTO,
  REFERENCE_TAG_DESIGN,
  sanitizeTagDesign,
  DEFAULT_TOP_UP_SERVICES,
  TopUpServiceItem,
  TagDesignAuditEntry,
  Role,
  StoreConfigDTO,
  isValidExpressSurchargePercent,
  roundCurrency,
} from '@growfast/shared-types';
import * as fs from 'fs';
import * as path from 'path';

const STORE_CONFIG_SELECT = {
  id: true,
  name: true,
  code: true,
  expressSurchargePercent: true,
  sameDayExpressEnabled: true,
  sameDayExpressSurchargePercent: true,
  nextDayExpressEnabled: true,
  nextDayExpressSurchargePercent: true,
  turnaroundExtraDays: true,
  topUpServices: true,
} as const;

@Injectable()
export class StoreService {
  constructor(private prisma: PrismaService) {}

  private mapStoreConfig(store: any): StoreConfigDTO {
    return {
      id: store.id,
      name: store.name,
      code: store.code ?? null,
      expressSurchargePercent: store.expressSurchargePercent ?? null,
      sameDayExpressEnabled: Boolean(store.sameDayExpressEnabled),
      sameDayExpressSurchargePercent: store.sameDayExpressSurchargePercent ?? null,
      nextDayExpressEnabled: Boolean(store.nextDayExpressEnabled),
      nextDayExpressSurchargePercent: store.nextDayExpressSurchargePercent ?? null,
      turnaroundExtraDays:
        typeof store.turnaroundExtraDays === 'number'
          ? store.turnaroundExtraDays
          : String(store.code || '').toUpperCase() === 'CHARHOLI'
            ? 1
            : 0,
      topUpServices: (store.topUpServices as any) ?? DEFAULT_TOP_UP_SERVICES,
    };
  }

  private normalizeExpressPercentInput(value: number | null, label: string): number | null {
    if (value === null) return null;
    if (!isValidExpressSurchargePercent(value)) {
      throw new BadRequestException(
        `${label} surcharge percentage must be a finite non-negative number.`,
      );
    }
    return roundCurrency(value);
  }

  /**
   * Retrieves branches accessible to the authenticated user.
   * - OWNER: returns all branches with branch metadata and order/customer/staff counts.
   * - Other roles: returns only their assigned branch.
   */
  async getBranches(currentUser: any) {
    const isOwner = currentUser?.role === Role.OWNER;
    const where: any = isOwner ? {} : { id: currentUser?.storeId };

    const stores = await this.prisma.store.findMany({
      where,
      select: {
        id: true,
        name: true,
        code: true,
        address: true,
        phone: true,
        email: true,
        isActive: true,
        expressSurchargePercent: true,
        sameDayExpressEnabled: true,
        sameDayExpressSurchargePercent: true,
        nextDayExpressEnabled: true,
        nextDayExpressSurchargePercent: true,
        turnaroundExtraDays: true,
        createdAt: true,
        _count: {
          select: {
            orders: true,
            customers: true,
            employees: true,
          },
        },
      },
      orderBy: { name: 'asc' },
    });

    return stores.map((s) => ({
      id: s.id,
      name: s.name,
      code: s.code,
      address: s.address,
      phone: s.phone,
      email: s.email,
      isActive: s.isActive,
      expressSurchargePercent: s.expressSurchargePercent,
      sameDayExpressEnabled: Boolean(s.sameDayExpressEnabled),
      sameDayExpressSurchargePercent: s.sameDayExpressSurchargePercent ?? null,
      nextDayExpressEnabled: Boolean(s.nextDayExpressEnabled),
      nextDayExpressSurchargePercent: s.nextDayExpressSurchargePercent ?? null,
      turnaroundExtraDays:
        typeof s.turnaroundExtraDays === 'number'
          ? s.turnaroundExtraDays
          : String(s.code || '').toUpperCase() === 'CHARHOLI'
            ? 1
            : 0,
      ordersCount: s._count.orders,
      customersCount: s._count.customers,
      employeesCount: s._count.employees,
      createdAt: s.createdAt.toISOString(),
    }));
  }

  async getStoreConfig(storeId: string): Promise<StoreConfigDTO> {
    const store = await this.prisma.store.findUnique({
      where: { id: storeId },
      select: STORE_CONFIG_SELECT,
    });

    if (!store) {
      throw new NotFoundException(`Store with ID ${storeId} not found`);
    }

    return this.mapStoreConfig(store);
  }

  async updateStoreConfig(
    storeId: string,
    updateStoreConfigDto: UpdateStoreConfigDto,
  ): Promise<StoreConfigDTO> {
    const store = await this.prisma.store.findUnique({
      where: { id: storeId },
    });

    if (!store) {
      throw new NotFoundException(`Store with ID ${storeId} not found`);
    }

    const data: any = {};
    if (updateStoreConfigDto.expressSurchargePercent !== undefined) {
      data.expressSurchargePercent = updateStoreConfigDto.expressSurchargePercent;
    }

    if (updateStoreConfigDto.sameDayExpressSurchargePercent !== undefined) {
      data.sameDayExpressSurchargePercent = this.normalizeExpressPercentInput(
        updateStoreConfigDto.sameDayExpressSurchargePercent,
        'Same-Day Express',
      );
    }
    if (updateStoreConfigDto.sameDayExpressEnabled !== undefined) {
      if (typeof updateStoreConfigDto.sameDayExpressEnabled !== 'boolean') {
        throw new BadRequestException('sameDayExpressEnabled must be a boolean.');
      }
      data.sameDayExpressEnabled = updateStoreConfigDto.sameDayExpressEnabled;
    }

    if (updateStoreConfigDto.nextDayExpressSurchargePercent !== undefined) {
      data.nextDayExpressSurchargePercent = this.normalizeExpressPercentInput(
        updateStoreConfigDto.nextDayExpressSurchargePercent,
        'Next-Day Express',
      );
    }
    if (updateStoreConfigDto.nextDayExpressEnabled !== undefined) {
      if (typeof updateStoreConfigDto.nextDayExpressEnabled !== 'boolean') {
        throw new BadRequestException('nextDayExpressEnabled must be a boolean.');
      }
      data.nextDayExpressEnabled = updateStoreConfigDto.nextDayExpressEnabled;
    }

    const effectiveSameDayEnabled =
      data.sameDayExpressEnabled ?? Boolean((store as any).sameDayExpressEnabled);
    const effectiveSameDayPercent =
      data.sameDayExpressSurchargePercent !== undefined
        ? data.sameDayExpressSurchargePercent
        : ((store as any).sameDayExpressSurchargePercent ?? null);
    if (effectiveSameDayEnabled && !isValidExpressSurchargePercent(effectiveSameDayPercent)) {
      throw new BadRequestException(
        'Same-Day Express requires a valid non-negative surcharge percentage before enabling.',
      );
    }

    const effectiveNextDayEnabled =
      data.nextDayExpressEnabled ?? Boolean((store as any).nextDayExpressEnabled);
    const effectiveNextDayPercent =
      data.nextDayExpressSurchargePercent !== undefined
        ? data.nextDayExpressSurchargePercent
        : ((store as any).nextDayExpressSurchargePercent ?? null);
    if (effectiveNextDayEnabled && !isValidExpressSurchargePercent(effectiveNextDayPercent)) {
      throw new BadRequestException(
        'Next-Day Express requires a valid non-negative surcharge percentage before enabling.',
      );
    }

    if (updateStoreConfigDto.turnaroundExtraDays !== undefined) {
      const days = updateStoreConfigDto.turnaroundExtraDays;
      if (!Number.isInteger(days) || days < 0 || days > 30) {
        throw new BadRequestException(
          'turnaroundExtraDays must be an integer between 0 and 30.',
        );
      }
      data.turnaroundExtraDays = days;
    }

    if (updateStoreConfigDto.topUpServices !== undefined) {
      if (!Array.isArray(updateStoreConfigDto.topUpServices)) {
        throw new BadRequestException('Top up services must be an array');
      }

      const validated: TopUpServiceItem[] = [];
      for (const item of updateStoreConfigDto.topUpServices) {
        if (!item || typeof item.name !== 'string' || item.name.trim().length === 0) {
          throw new BadRequestException('Each top up service must have a valid name');
        }
        if (typeof item.price !== 'number' || isNaN(item.price) || item.price < 0) {
          throw new BadRequestException(
            `Invalid price for top up service "${item.name}". Price must be a non-negative number.`,
          );
        }
        validated.push({
          id: item.id || `addon-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
          name: item.name.trim(),
          price: Number(item.price.toFixed(2)),
          description: item.description ? String(item.description).trim() : undefined,
        });
      }
      data.topUpServices = validated;
    }

    const updated = await this.prisma.store.update({
      where: { id: storeId },
      data,
      select: STORE_CONFIG_SELECT,
    });

    return this.mapStoreConfig(updated);
  }

  async getTagDesign(storeId: string): Promise<TagTemplateDTO> {
    const store = await this.prisma.store.findUnique({
      where: { id: storeId },
    });

    if (!store) {
      throw new NotFoundException(`Store with ID ${storeId} not found`);
    }

    const template = await this.prisma.tagTemplate.findFirst({
      where: { storeId, isActive: true },
      orderBy: { version: 'desc' },
    });

    if (template) {
      return {
        id: template.id,
        storeId: template.storeId,
        name: template.name,
        version: template.version,
        isActive: template.isActive,
        layout: sanitizeTagDesign(template.layout as any),
        createdAt: template.createdAt.toISOString(),
        updatedAt: template.updatedAt.toISOString(),
      };
    }

    return {
      id: 'default',
      storeId,
      name: REFERENCE_TAG_DESIGN.name,
      version: 1,
      isActive: true,
      layout: REFERENCE_TAG_DESIGN,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  }

  async updateTagDesign(
    storeId: string,
    dto: UpdateTagDesignDto,
    user?: any,
  ): Promise<TagTemplateDTO> {
    const store = await this.prisma.store.findUnique({
      where: { id: storeId },
    });

    if (!store) {
      throw new NotFoundException(`Store with ID ${storeId} not found`);
    }

    if (dto.layout) {
      if (dto.layout.shopName !== undefined) {
        if (typeof dto.layout.shopName !== 'string' || dto.layout.shopName.trim().length === 0) {
          throw new BadRequestException('Shop name cannot be empty');
        }
        if (dto.layout.shopName.trim().length > 50) {
          throw new BadRequestException('Shop name cannot exceed 50 characters');
        }
      }

      if (dto.layout.serviceShortcuts !== undefined) {
        if (
          typeof dto.layout.serviceShortcuts !== 'object' ||
          dto.layout.serviceShortcuts === null
        ) {
          throw new BadRequestException('serviceShortcuts must be an object');
        }
        for (const [service, shortcut] of Object.entries(dto.layout.serviceShortcuts)) {
          if (typeof shortcut !== 'string' || shortcut.trim().length === 0) {
            throw new BadRequestException(`Shortcut for service "${service}" cannot be empty`);
          }
          const clean = shortcut.trim().toUpperCase();
          if (clean.length < 1 || clean.length > 6) {
            throw new BadRequestException(
              `Shortcut "${clean}" for service "${service}" must be between 1 and 6 characters`,
            );
          }
          if (!/^[A-Z0-9\-\/\+]+$/i.test(clean)) {
            throw new BadRequestException(
              `Shortcut "${clean}" contains invalid characters. Use alphanumeric, hyphen, plus, or slash.`,
            );
          }
        }
      }
    }

    const sanitizedLayout = sanitizeTagDesign(dto.layout);

    const latest = await this.prisma.tagTemplate.findFirst({
      where: { storeId },
      orderBy: { version: 'desc' },
    });
    const nextVersion = (latest?.version || 0) + 1;

    const now = new Date().toISOString();
    const updaterInfo = user
      ? { id: user.id, name: user.name || 'Owner', email: user.email || null }
      : { id: 'owner', name: 'Owner', email: null };

    sanitizedLayout.lastUpdatedBy = updaterInfo;
    sanitizedLayout.lastUpdatedAt = now;

    // Create immutable audit entry
    const newAuditEntry: TagDesignAuditEntry = {
      version: nextVersion,
      updatedAt: now,
      updatedById: updaterInfo.id,
      updatedByName: updaterInfo.name,
      updatedByEmail: updaterInfo.email,
      changesSummary: `Updated tag design to version ${nextVersion} (dimensions: ${sanitizedLayout.width || '1.5 in'} × ${sanitizedLayout.height || '1.5 in'}, printer: ${sanitizedLayout.printer || 'TSC TE244'})`,
    };

    const previousAudits: TagDesignAuditEntry[] = Array.isArray(
      (latest?.layout as any)?.auditHistory,
    )
      ? (latest!.layout as any).auditHistory
      : [];
    sanitizedLayout.auditHistory = [newAuditEntry, ...previousAudits].slice(0, 50);

    // Save atomically: deactivate old active templates and insert new active version in a transaction
    const created = await this.prisma.$transaction(async (tx) => {
      await tx.tagTemplate.updateMany({
        where: { storeId, isActive: true },
        data: { isActive: false },
      });

      return await tx.tagTemplate.create({
        data: {
          storeId,
          name: dto.name?.trim() || sanitizedLayout.name || 'Standard 1.5×1.5 in Tag',
          version: nextVersion,
          isActive: true,
          layout: sanitizedLayout as any,
        },
      });
    });

    return {
      id: created.id,
      storeId: created.storeId,
      name: created.name,
      version: created.version,
      isActive: created.isActive,
      layout: sanitizedLayout,
      createdAt: created.createdAt.toISOString(),
      updatedAt: created.updatedAt.toISOString(),
    };
  }

  async resetTagDesign(storeId: string, user?: any): Promise<TagTemplateDTO> {
    const store = await this.prisma.store.findUnique({
      where: { id: storeId },
    });

    if (!store) {
      throw new NotFoundException(`Store with ID ${storeId} not found`);
    }

    const defaultLayout = { ...REFERENCE_TAG_DESIGN };
    const now = new Date().toISOString();
    const updaterInfo = user
      ? { id: user.id, name: user.name || 'Owner', email: user.email || null }
      : { id: 'owner', name: 'Owner', email: null };

    defaultLayout.lastUpdatedBy = updaterInfo;
    defaultLayout.lastUpdatedAt = now;

    const latest = await this.prisma.tagTemplate.findFirst({
      where: { storeId },
      orderBy: { version: 'desc' },
    });
    const nextVersion = (latest?.version || 0) + 1;

    const newAuditEntry: TagDesignAuditEntry = {
      version: nextVersion,
      updatedAt: now,
      updatedById: updaterInfo.id,
      updatedByName: updaterInfo.name,
      updatedByEmail: updaterInfo.email,
      changesSummary: `Reset tag design layout back to canonical reference default`,
    };

    const previousAudits: TagDesignAuditEntry[] = Array.isArray(
      (latest?.layout as any)?.auditHistory,
    )
      ? (latest!.layout as any).auditHistory
      : [];
    defaultLayout.auditHistory = [newAuditEntry, ...previousAudits].slice(0, 50);

    const created = await this.prisma.$transaction(async (tx) => {
      await tx.tagTemplate.updateMany({
        where: { storeId, isActive: true },
        data: { isActive: false },
      });

      return await tx.tagTemplate.create({
        data: {
          storeId,
          name: REFERENCE_TAG_DESIGN.name,
          version: nextVersion,
          isActive: true,
          layout: defaultLayout as any,
        },
      });
    });

    return {
      id: created.id,
      storeId: created.storeId,
      name: created.name,
      version: created.version,
      isActive: created.isActive,
      layout: defaultLayout,
      createdAt: created.createdAt.toISOString(),
      updatedAt: created.updatedAt.toISOString(),
    };
  }

  async getTagDesignHistory(storeId: string) {
    const templates = await this.prisma.tagTemplate.findMany({
      where: { storeId },
      orderBy: { version: 'desc' },
      take: 20,
    });

    return templates.map((t) => {
      const layout = t.layout as any;
      return {
        id: t.id,
        version: t.version,
        name: t.name,
        isActive: t.isActive,
        updatedAt: t.updatedAt.toISOString(),
        updatedBy: layout?.lastUpdatedBy || { name: 'Owner' },
        width: layout?.width || '1.5 in',
        height: layout?.height || '1.5 in',
        printer: layout?.printer || 'TSC TE244',
        fieldsCount: layout?.fields?.length || 0,
        enabledFieldsCount: (layout?.fields || []).filter((f: any) => f.enabled).length,
      };
    });
  }

  getFontFile(fileName: string): StreamableFile {
    const safeName = path.basename(fileName);
    const fontPath = path.resolve(__dirname, '../../assets/fonts', safeName);

    if (fs.existsSync(fontPath)) {
      const fileStream = fs.createReadStream(fontPath);
      return new StreamableFile(fileStream);
    }

    // Fallback: minimal valid TTF buffer
    const buf = Buffer.alloc(1024);
    buf.writeUInt32BE(0x00010000, 0);
    return new StreamableFile(buf);
  }
}
