import {
  Controller,
  Post,
  Get,
  Param,
  Query,
  Body,
  UseGuards,
  Request,
  Patch,
  BadRequestException,
} from '@nestjs/common';
import { OrderService } from './order.service';
import { CreateOrderDto } from './dto/create-order.dto';
import { GetOrdersQueryDto } from './dto/get-orders-query.dto';
import { UpdateOrderItemDto } from './dto/update-order-item.dto';
import { UpdateDueDateDto } from './dto/update-due-date.dto';
import { OrderPickupDto } from './dto/order-pickup.dto';
import { ArchiveOrdersDto } from './dto/archive-orders.dto';
import {
  CancelOrderDto,
  CancelOrderItemsDto,
  CancelOrderItemQuantityDto,
} from './dto/cancel-order.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { BranchAuthGuard } from '../auth/branch-auth.guard';

@Controller('orders')
@UseGuards(JwtAuthGuard, BranchAuthGuard, RolesGuard)
export class OrderController {
  constructor(private readonly orderService: OrderService) {}

  @Post()
  @Roles('OWNER', 'MANAGER', 'COUNTER')
  async createOrder(@Body() dto: CreateOrderDto, @Request() req: any) {
    const employeeId = req.branchContext?.employeeId || req.user?.id;
    const storeId = req.branchContext?.activeStoreId || req.user?.storeId;
    const userRole = req.branchContext?.employeeRole || req.user?.role;
    const order = await this.orderService.createOrder(dto, employeeId, storeId, userRole);
    return {
      success: true,
      data: order,
    };
  }

  @Get()
  async findAll(@Query() query: GetOrdersQueryDto, @Request() req: any) {
    const storeId = req.branchContext?.activeStoreId || req.user?.storeId;
    const result = await this.orderService.findAllOrders(query, storeId);
    return {
      success: true,
      ...result,
    };
  }

  @Get('due-today')
  @Roles('OWNER', 'MANAGER', 'COUNTER', 'DELIVERY')
  async getDueToday(
    @Request() req: any,
    @Query('countOnly') countOnly?: string,
    @Query('date') date?: string,
    @Query('timezone') timezone?: string,
    @Query('storeId') queryStoreId?: string,
  ) {
    const storeId = req.branchContext?.activeStoreId || req.user?.storeId || queryStoreId;
    if (!storeId || storeId === 'all') {
      throw new BadRequestException('A valid physical branch ID is required to query due orders.');
    }
    const isCountOnly = countOnly === 'true' || countOnly === '1';
    const result = await this.orderService.findDueTodayOrders(storeId, {
      countOnly: isCountOnly,
      date,
      timezone,
    });
    return {
      success: true,
      ...result,
    };
  }

  @Get('overdue')
  @Roles('OWNER', 'MANAGER', 'COUNTER', 'DELIVERY')
  async getOverdue(
    @Request() req: any,
    @Query('countOnly') countOnly?: string,
    @Query('date') date?: string,
    @Query('timezone') timezone?: string,
    @Query('storeId') queryStoreId?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const storeId = req.branchContext?.activeStoreId || req.user?.storeId || queryStoreId;
    if (!storeId || storeId === 'all') {
      throw new BadRequestException(
        'A valid physical branch ID is required to query overdue orders.',
      );
    }
    const isCountOnly = countOnly === 'true' || countOnly === '1';
    const parsedPage = page ? parseInt(page, 10) : undefined;
    const parsedLimit = limit ? parseInt(limit, 10) : undefined;
    const result = await this.orderService.findOverdueOrders(storeId, {
      countOnly: isCountOnly,
      date,
      timezone,
      page: parsedPage,
      limit: parsedLimit,
    });
    return {
      success: true,
      ...result,
    };
  }

  @Get('cleanup/eligible')
  @Roles('OWNER')
  async getCleanupEligibleOrders(@Request() req: any) {
    const storeId = req.branchContext?.activeStoreId || req.user?.storeId;
    const result = await this.orderService.find90DayOverdueCleanupOrders(storeId);
    return {
      success: true,
      data: result,
    };
  }

  @Post('cleanup/archive')
  @Roles('OWNER')
  async archiveOverdueOrders(@Body() dto: ArchiveOrdersDto, @Request() req: any) {
    const storeId = req.branchContext?.activeStoreId || req.user?.storeId;
    const employeeId = req.branchContext?.employeeId || req.user?.id;
    const employeeRole = req.branchContext?.employeeRole || req.user?.role;
    const result = await this.orderService.archiveOverdueOrders(
      dto,
      storeId,
      employeeId,
      employeeRole,
    );
    return result;
  }

  @Get('archived')
  @Roles('OWNER', 'MANAGER')
  async getArchivedOrders(@Query() query: GetOrdersQueryDto, @Request() req: any) {
    const storeId = req.branchContext?.activeStoreId || req.user?.storeId;
    const result = await this.orderService.findArchivedOrders(storeId, query);
    return {
      success: true,
      ...result,
    };
  }

  @Get('by-draft/:draftId')
  async findByDraftId(@Param('draftId') draftId: string, @Request() req: any) {
    const storeId = req.branchContext?.activeStoreId || req.user?.storeId;
    const order = await this.orderService.findOrderByDraftId(draftId, storeId);
    return {
      success: true,
      data: order,
    };
  }

  @Get(':id')
  async findOne(@Param('id') id: string, @Request() req: any) {
    const storeId = req.branchContext?.activeStoreId || req.user?.storeId;
    const order = await this.orderService.findOrderById(id, storeId);
    return {
      success: true,
      data: order,
    };
  }

  @Patch(':orderId/items/:itemId')
  @Roles('OWNER', 'COUNTER')
  async updateOrderItem(
    @Param('orderId') orderId: string,
    @Param('itemId') itemId: string,
    @Body() dto: UpdateOrderItemDto,
    @Request() req: any,
  ) {
    const storeId = req.branchContext?.activeStoreId || req.user?.storeId;
    const employeeId = req.branchContext?.employeeId || req.user?.id;
    const order = await this.orderService.updateOrderItem(
      orderId,
      itemId,
      dto,
      storeId,
      employeeId,
    );
    return {
      success: true,
      data: order,
    };
  }

  @Patch(':orderId/items/:itemId/garments/:garmentId/ready')
  @Roles('OWNER', 'COUNTER')
  async markGarmentReady(
    @Param('orderId') orderId: string,
    @Param('itemId') itemId: string,
    @Param('garmentId') garmentId: string,
    @Body('isReady') isReady: boolean,
    @Request() req: any,
  ) {
    const storeId = req.branchContext?.activeStoreId || req.user?.storeId;
    const order = await this.orderService.markPhysicalGarmentReady(
      orderId,
      itemId,
      garmentId,
      isReady,
      storeId,
    );
    return {
      success: true,
      data: order,
    };
  }

  @Post(':orderId/items/:itemId/garments')
  @Roles('OWNER', 'COUNTER')
  async addPhysicalGarment(
    @Param('orderId') orderId: string,
    @Param('itemId') itemId: string,
    @Request() req: any,
  ) {
    const storeId = req.branchContext?.activeStoreId || req.user?.storeId;
    const order = await this.orderService.addPhysicalGarment(orderId, itemId, storeId);
    return {
      success: true,
      data: order,
    };
  }

  @Patch(':orderId/items/:itemId/garments/:garmentId/cancel')
  @Roles('OWNER', 'COUNTER')
  async cancelPhysicalGarment(
    @Param('orderId') orderId: string,
    @Param('itemId') itemId: string,
    @Param('garmentId') garmentId: string,
    @Request() req: any,
    @Body() body?: any,
  ) {
    const storeId = req.branchContext?.activeStoreId || req.user?.storeId;
    const employeeId = req.branchContext?.employeeId || req.user?.id;
    const employeeRole = req.branchContext?.employeeRole || req.user?.role;
    const order = await this.orderService.cancelPhysicalGarment(
      orderId,
      itemId,
      garmentId,
      storeId,
      employeeId,
      employeeRole,
      body?.adjustment,
    );
    return {
      success: true,
      data: order,
    };
  }

  @Patch(':id/due-date')
  @Roles('OWNER', 'MANAGER')
  async updateDueDate(@Param('id') id: string, @Body() dto: UpdateDueDateDto, @Request() req: any) {
    const employeeId = req.branchContext?.employeeId || req.user?.id;
    const storeId = req.branchContext?.activeStoreId || req.user?.storeId;
    const order = await this.orderService.updateDueDate(
      id,
      dto.effectiveDueDate,
      dto.reason,
      employeeId,
      storeId,
      dto.dueDateMode,
    );
    return {
      success: true,
      data: order,
    };
  }

  @Post(':id/notify-partial-ready')
  @Roles('OWNER', 'COUNTER')
  async notifyPartialReady(@Param('id') id: string, @Request() req: any) {
    const storeId = req.branchContext?.activeStoreId || req.user?.storeId;
    return this.orderService.notifyPartialReady(id, storeId);
  }

  @Post(':orderId/cancel')
  @Roles('OWNER', 'MANAGER', 'COUNTER')
  async cancelOrder(
    @Param('orderId') orderId: string,
    @Body() dto: CancelOrderDto,
    @Request() req: any,
  ) {
    if (dto.orderId && dto.orderId !== orderId) {
      throw new BadRequestException('Order ID in body does not match route parameter.');
    }
    const storeId = req.branchContext?.activeStoreId || req.user?.storeId;
    const employeeId = req.branchContext?.employeeId || req.user?.id;
    const result = await this.orderService.cancelOrder(orderId, dto.reason, storeId, employeeId);
    return {
      success: true,
      data: result,
    };
  }

  @Post(':orderId/cancel-items')
  @Roles('OWNER', 'MANAGER', 'COUNTER')
  async cancelOrderItems(
    @Param('orderId') orderId: string,
    @Body() dto: CancelOrderItemsDto,
    @Request() req: any,
  ) {
    if (dto.orderId && dto.orderId !== orderId) {
      throw new BadRequestException('Order ID in body does not match route parameter.');
    }
    const storeId = req.branchContext?.activeStoreId || req.user?.storeId;
    const employeeId = req.branchContext?.employeeId || req.user?.id;
    const result = await this.orderService.cancelOrderItems(orderId, dto, storeId, employeeId);
    return {
      success: true,
      data: result,
    };
  }

  @Post(':orderId/items/:itemId/cancel')
  @Roles('OWNER', 'MANAGER', 'COUNTER')
  async cancelOrderItemQuantity(
    @Param('orderId') orderId: string,
    @Param('itemId') itemId: string,
    @Body() dto: CancelOrderItemQuantityDto,
    @Request() req: any,
  ) {
    if (dto.orderId && dto.orderId !== orderId) {
      throw new BadRequestException('Order ID in body does not match route parameter.');
    }
    if (dto.orderItemId && dto.orderItemId !== itemId) {
      throw new BadRequestException('Order item ID in body does not match route parameter.');
    }
    const storeId = req.branchContext?.activeStoreId || req.user?.storeId;
    const employeeId = req.branchContext?.employeeId || req.user?.id;
    const result = await this.orderService.cancelOrderItemQuantity(
      orderId,
      itemId,
      dto,
      storeId,
      employeeId,
    );
    return {
      success: true,
      data: result,
    };
  }

  @Get(':orderId/cancellations')
  @Roles('OWNER', 'MANAGER', 'COUNTER')
  async getOrderCancellations(@Param('orderId') orderId: string, @Request() req: any) {
    const storeId = req.branchContext?.activeStoreId || req.user?.storeId;
    const history = await this.orderService.getOrderCancellations(orderId, storeId);
    return {
      success: true,
      data: history,
    };
  }

  @Post(':orderId/pickup')
  @Roles('OWNER', 'COUNTER')
  async recordPickup(
    @Param('orderId') orderId: string,
    @Body() dto: OrderPickupDto,
    @Request() req: any,
  ) {
    const employeeId = req.branchContext?.employeeId || req.user?.id;
    const storeId = req.branchContext?.activeStoreId || req.user?.storeId;
    const order = await this.orderService.recordPickup(orderId, dto, employeeId, storeId);
    return {
      success: true,
      data: order,
    };
  }
}
