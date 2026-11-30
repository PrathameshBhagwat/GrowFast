import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Query,
  Body,
  UseGuards,
  Req,
} from '@nestjs/common';
import { CatalogService } from './catalog.service';
import { GetGarmentsQueryDto } from './dto/get-garments-query.dto';
import { UpdateGarmentDto } from './dto/update-garment.dto';
import { CreateGarmentDto } from './dto/create-garment.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { BranchAuthGuard } from '../auth/branch-auth.guard';

/**
 * Catalog Controller — thin HTTP layer for garment catalog endpoints.
 *
 * GET  /api/garments       — List garments (all authenticated roles)
 * PATCH /api/garments/:id  — Update garment (OWNER only)
 */
@Controller('garments')
@UseGuards(JwtAuthGuard, BranchAuthGuard, RolesGuard)
export class CatalogController {
  constructor(private readonly catalogService: CatalogService) {}

  /**
   * GET /api/garments?category=MEN
   * Returns the garment catalog, optionally filtered by category.
   * Accessible to all authenticated employees.
   */
  @Get()
  async findAll(@Req() req: any, @Query() query: GetGarmentsQueryDto) {
    const storeId = req.branchContext?.activeStoreId || req.user.storeId;
    const garments = await this.catalogService.findAllGarments(storeId, query.category);
    return {
      success: true,
      data: garments,
    };
  }

  /**
   * POST /api/garments
   * Create a new garment. OWNER role required.
   */
  @Post()
  @Roles('OWNER')
  async create(@Req() req: any, @Body() dto: CreateGarmentDto) {
    const storeId = req.branchContext?.activeStoreId || req.user.storeId;
    const garment = await this.catalogService.createGarment(storeId, dto);
    return {
      success: true,
      data: garment,
    };
  }

  /**
   * PATCH /api/garments/:id
   * Update a garment catalog item. OWNER role required.
   */
  @Patch(':id')
  @Roles('OWNER')
  async update(@Req() req: any, @Param('id') id: string, @Body() dto: UpdateGarmentDto) {
    const storeId = req.branchContext?.activeStoreId || req.user.storeId;
    const garment = await this.catalogService.updateGarment(id, storeId, dto);
    return {
      success: true,
      data: garment,
    };
  }

  /**
   * GET /api/garments/favorites
   * Fetch frequently used garment IDs for the active branch.
   * Accessible to all authenticated employees (OWNER, COUNTER).
   */
  @Get('favorites')
  async getFavorites(@Req() req: any) {
    const storeId = req.branchContext?.activeStoreId || req.user.storeId;
    const favorites = await this.catalogService.getFavorites(storeId);
    return {
      success: true,
      data: favorites,
    };
  }

  /**
   * POST /api/garments/favorites/:garmentId
   * Add a garment to active branch's frequently used list.
   * OWNER role required.
   */
  @Post('favorites/:garmentId')
  @Roles('OWNER')
  async addFavorite(@Req() req: any, @Param('garmentId') garmentId: string) {
    const storeId = req.branchContext?.activeStoreId || req.user.storeId;
    const result = await this.catalogService.addFavorite(garmentId, storeId);
    return {
      success: true,
      message: 'Garment added to frequently used list',
      data: result,
    };
  }

  /**
   * DELETE /api/garments/favorites/:garmentId
   * Remove a garment from active branch's frequently used list.
   * OWNER role required.
   */
  @Delete('favorites/:garmentId')
  @Roles('OWNER')
  async removeFavorite(@Req() req: any, @Param('garmentId') garmentId: string) {
    const storeId = req.branchContext?.activeStoreId || req.user.storeId;
    const result = await this.catalogService.removeFavorite(garmentId, storeId);
    return result;
  }
}
