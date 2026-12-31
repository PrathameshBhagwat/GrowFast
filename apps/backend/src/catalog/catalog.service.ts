import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { GarmentCategory, ServiceCategory } from '@growfast/shared-types';
import { UpdateGarmentDto } from './dto/update-garment.dto';
import { UpdateServiceDto } from './dto/update-service.dto';
import { CreateGarmentDto } from './dto/create-garment.dto';
import { SetPriceDto } from './dto/set-price.dto';

/**
 * Catalog Service — business logic for garment catalog management.
 *
 * Provides data access for garment catalog items via Prisma.
 * All query/mutation logic lives here; the controller stays thin.
 */
@Injectable()
export class CatalogService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * List garment catalog items, optionally filtered by category.
   * Includes global items (storeId = null) and store-specific items.
   */
  async findAllGarments(storeId: string, category?: GarmentCategory) {
    const where: any = {};
    if (storeId && storeId !== 'all') {
      where.OR = [{ storeId: null }, { storeId }];
    }
    if (category) where.category = category;

    return this.prisma.garmentCatalog.findMany({
      where,
      orderBy: { name: 'asc' },
    });
  }

  /**
   * Create a store-scoped garment catalog item.
   */
  async createGarment(storeId: string, dto: CreateGarmentDto) {
    return this.prisma.garmentCatalog.create({
      data: {
        name: dto.name,
        category: dto.category,
        section: dto.section,
        isActive: dto.isActive ?? true,
        storeId,
      },
    });
  }

  /**
   * Update a garment catalog item by ID.
   * Validates existence and store isolation before updating.
   */
  async updateGarment(id: string, storeId: string, dto: UpdateGarmentDto) {
    const existing = await this.prisma.garmentCatalog.findUnique({
      where: { id },
    });

    if (!existing) {
      throw new NotFoundException(`Garment with ID "${id}" not found`);
    }

    if (existing.storeId && existing.storeId !== storeId) {
      throw new ForbiddenException(`Cannot modify garment belonging to another store`);
    }

    return this.prisma.garmentCatalog.update({
      where: { id },
      data: dto,
    });
  }

  /**
   * List service types, optionally filtered by category.
   */
  async findAllServices(storeId: string, category?: ServiceCategory) {
    const where: any = {};
    if (storeId && storeId !== 'all') {
      where.OR = [{ storeId: null }, { storeId }];
    }
    if (category) where.category = category;

    return this.prisma.serviceType.findMany({
      where,
      orderBy: { name: 'asc' },
    });
  }

  /**
   * Update a service type by ID.
   * Validates existence and store isolation before updating.
   */
  async updateService(id: string, storeId: string, dto: UpdateServiceDto) {
    const existing = await this.prisma.serviceType.findUnique({
      where: { id },
    });

    if (!existing) {
      throw new NotFoundException(`Service type with ID "${id}" not found`);
    }

    if (existing.storeId && existing.storeId !== storeId) {
      throw new ForbiddenException(`Cannot modify service belonging to another store`);
    }

    return this.prisma.serviceType.update({
      where: { id },
      data: dto,
    });
  }

  /**
   * List all service garment prices for a specific physical branch.
   * Returns merged prices where store-specific prices override global defaults.
   */
  async findAllPrices(storeId: string) {
    if (!storeId || storeId === 'all') {
      throw new BadRequestException('A valid physical branch ID is required to fetch pricing.');
    }
    const prices = await this.prisma.serviceGarmentPrice.findMany({
      where: {
        OR: [{ storeId: null }, { storeId }],
      },
      orderBy: [{ garmentCatalogId: 'asc' }, { serviceTypeId: 'asc' }],
    });

    // Merge logic: prefer storeId over null
    const priceMap = new Map<string, any>();
    for (const p of prices) {
      const key = `${p.garmentCatalogId}_${p.serviceTypeId}`;
      const existing = priceMap.get(key);
      if (!existing || (existing.storeId === null && p.storeId !== null)) {
        priceMap.set(key, p);
      }
    }
    return Array.from(priceMap.values());
  }

  /**
   * Get price for a specific garment and service combination.
   */
  async getPrice(
    garmentCatalogId: string,
    serviceTypeId: string,
    storeId: string,
  ): Promise<number> {
    const records = await this.prisma.serviceGarmentPrice.findMany({
      where: { garmentCatalogId, serviceTypeId, OR: [{ storeId: null }, { storeId }] },
    });

    if (!records.length) {
      throw new NotFoundException(
        `Pricing not found for garment ${garmentCatalogId} and service ${serviceTypeId}`,
      );
    }

    const storePrice = records.find((r) => r.storeId === storeId);
    return storePrice ? storePrice.price : records[0].price;
  }

  /**
   * Set or update a price for a specific garment and service combination.
   */
  async setPrice(
    garmentCatalogId: string,
    serviceTypeId: string,
    storeId: string,
    dto: SetPriceDto,
  ) {
    if (!storeId || storeId === 'all') {
      throw new BadRequestException(
        'A valid physical branch context is required to update catalog pricing',
      );
    }
    if (typeof dto.price !== 'number' || !Number.isFinite(dto.price) || dto.price < 0) {
      throw new BadRequestException('Price must be a valid non-negative number');
    }

    const [garment, service] = await Promise.all([
      this.prisma.garmentCatalog.findUnique({ where: { id: garmentCatalogId } }),
      this.prisma.serviceType.findUnique({ where: { id: serviceTypeId } }),
    ]);

    if (!garment) {
      throw new NotFoundException(`Garment with ID "${garmentCatalogId}" not found`);
    }
    if (garment.storeId !== null && garment.storeId !== storeId) {
      throw new ForbiddenException(
        'Cannot modify pricing for a garment belonging to another store',
      );
    }
    if (!service) {
      throw new NotFoundException(`Service type with ID "${serviceTypeId}" not found`);
    }
    if (service.storeId !== null && service.storeId !== storeId) {
      throw new ForbiddenException(
        'Cannot modify pricing for a service belonging to another store',
      );
    }

    return this.prisma.serviceGarmentPrice.upsert({
      where: {
        garmentCatalogId_serviceTypeId_storeId: {
          garmentCatalogId,
          serviceTypeId,
          storeId,
        },
      },
      update: {
        price: dto.price,
      },
      create: {
        garmentCatalogId,
        serviceTypeId,
        storeId,
        price: dto.price,
      },
    });
  }

  /**
   * Fetch list of favorite / frequently used garment IDs for the given store.
   */
  async getFavorites(storeId: string): Promise<string[]> {
    if (!storeId || storeId === 'all') {
      throw new BadRequestException(
        'A valid physical branch context is required to fetch frequently used garments',
      );
    }

    const favorites = await this.prisma.branchGarmentFavorite.findMany({
      where: { storeId },
      select: { garmentCatalogId: true },
      orderBy: { createdAt: 'asc' },
    });

    return favorites.map((f) => f.garmentCatalogId);
  }

  /**
   * Add a garment to a branch's frequently used list.
   * Validates garment existence, active status, and branch availability.
   */
  async addFavorite(garmentId: string, storeId: string) {
    if (!storeId || storeId === 'all') {
      throw new BadRequestException(
        'A valid physical branch context is required to configure frequently used garments',
      );
    }

    const garment = await this.prisma.garmentCatalog.findUnique({
      where: { id: garmentId },
    });

    if (!garment) {
      throw new NotFoundException(`Garment with ID "${garmentId}" not found`);
    }

    if (!garment.isActive) {
      throw new BadRequestException(
        `Cannot add inactive garment "${garment.name}" to frequently used`,
      );
    }

    if (garment.storeId && garment.storeId !== storeId) {
      throw new ForbiddenException(
        `Garment belongs to another branch and cannot be added to this branch's frequently used list`,
      );
    }

    return this.prisma.branchGarmentFavorite.upsert({
      where: {
        storeId_garmentCatalogId: {
          storeId,
          garmentCatalogId: garmentId,
        },
      },
      update: {},
      create: {
        storeId,
        garmentCatalogId: garmentId,
      },
    });
  }

  /**
   * Remove a garment from a branch's frequently used list.
   * Only deletes the branch preference record; preserves the garment catalog item and prices.
   */
  async removeFavorite(garmentId: string, storeId: string) {
    if (!storeId || storeId === 'all') {
      throw new BadRequestException(
        'A valid physical branch context is required to configure frequently used garments',
      );
    }

    try {
      await this.prisma.branchGarmentFavorite.delete({
        where: {
          storeId_garmentCatalogId: {
            storeId,
            garmentCatalogId: garmentId,
          },
        },
      });
    } catch (err: any) {
      if (err?.code !== 'P2025') {
        throw err;
      }
    }

    return { success: true, message: 'Garment removed from frequently used list' };
  }
}
