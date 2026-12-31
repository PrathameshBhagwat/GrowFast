import { Test, TestingModule } from '@nestjs/testing';
import { OrderController } from './order.controller';
import { OrderService } from './order.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../auth/roles.decorator';

const mockOrderService = {
  createOrder: jest.fn(),
  findAllOrders: jest.fn(),
  findOrderById: jest.fn(),
  updateOrderItem: jest.fn(),
  updateDueDate: jest.fn(),
  notifyPartialReady: jest.fn(),
  addPhysicalGarment: jest.fn(),
  cancelPhysicalGarment: jest.fn(),
  recordPickup: jest.fn(),
  findDueTodayOrders: jest.fn(),
  find90DayOverdueCleanupOrders: jest.fn(),
  archiveOverdueOrders: jest.fn(),
  findArchivedOrders: jest.fn(),
  cancelOrder: jest.fn(),
  cancelOrderItems: jest.fn(),
  cancelOrderItemQuantity: jest.fn(),
  getOrderCancellations: jest.fn(),
};

describe('OrderController', () => {
  let controller: OrderController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [OrderController],
      providers: [{ provide: OrderService, useValue: mockOrderService }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: jest.fn(() => true) })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: jest.fn(() => true) })
      .compile();

    controller = module.get<OrderController>(OrderController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('findAll', () => {
    it('should call OrderService.findAllOrders with storeId and return success', async () => {
      mockOrderService.findAllOrders.mockResolvedValue({ data: [], total: 0 });
      const req = { user: { storeId: 'store1' } };
      const query = {};
      const response = await controller.findAll(query, req);
      expect(mockOrderService.findAllOrders).toHaveBeenCalledWith(query, 'store1');
      expect(response).toEqual({ success: true, data: [], total: 0 });
    });
  });

  describe('findOne', () => {
    it('should call OrderService.findOrderById with storeId and return success', async () => {
      mockOrderService.findOrderById.mockResolvedValue({ id: 'order1' });
      const req = { user: { storeId: 'store1' } };
      const response = await controller.findOne('order1', req);
      expect(mockOrderService.findOrderById).toHaveBeenCalledWith('order1', 'store1');
      expect(response).toEqual({ success: true, data: { id: 'order1' } });
    });
  });

  describe('updateOrderItem', () => {
    it('should call OrderService.updateOrderItem and return success', async () => {
      const mockResult = { id: 'order1' };
      mockOrderService.updateOrderItem.mockResolvedValue(mockResult);

      const req = { user: { id: 'emp-1', storeId: 'store1' } };
      const dto = { quantity: 2 };

      const response = await controller.updateOrderItem('order1', 'item1', dto as any, req);

      expect(mockOrderService.updateOrderItem).toHaveBeenCalledWith(
        'order1',
        'item1',
        dto,
        'store1',
        'emp-1',
      );
      expect(response).toEqual({
        success: true,
        data: mockResult,
      });
    });

    it('should enforce OWNER and COUNTER roles and reject MANAGER', () => {
      const reflector = new Reflector();
      const roles = reflector.get<string[]>(ROLES_KEY, OrderController.prototype.updateOrderItem);
      expect(roles).toEqual(['OWNER', 'COUNTER']);
      expect(roles).toContain('OWNER');
      expect(roles).toContain('COUNTER');
      expect(roles).not.toContain('MANAGER');
    });
  });

  describe('updateDueDate', () => {
    it('should call OrderService.updateDueDate with storeId and return success', async () => {
      mockOrderService.updateDueDate = jest.fn().mockResolvedValue({ id: 'order1' });
      const req = { user: { id: 'emp1', storeId: 'store1' } };
      const dto = { effectiveDueDate: '2026-09-01T10:00:00Z', reason: 'Test' };
      const response = await controller.updateDueDate('order1', dto, req);
      expect(mockOrderService.updateDueDate).toHaveBeenCalledWith(
        'order1',
        '2026-09-01T10:00:00Z',
        'Test',
        'emp1',
        'store1',
        undefined,
      );
      expect(response).toEqual({ success: true, data: { id: 'order1' } });
    });
  });

  describe('notifyPartialReady', () => {
    it('should call OrderService.notifyPartialReady with storeId and return result', async () => {
      const mockResult = { success: true, message: 'Readiness notification queued successfully' };
      mockOrderService.notifyPartialReady = jest.fn().mockResolvedValue(mockResult);
      const req = { user: { storeId: 'store1' } };

      const response = await controller.notifyPartialReady('order1', req);

      expect(mockOrderService.notifyPartialReady).toHaveBeenCalledWith('order1', 'store1');
      expect(response).toEqual(mockResult);
    });
  });

  describe('addPhysicalGarment', () => {
    it('should call OrderService.addPhysicalGarment and return success', async () => {
      const mockResult = { id: 'order1' };
      mockOrderService.addPhysicalGarment = jest.fn().mockResolvedValue(mockResult);
      const req = { user: { storeId: 'store1' } };

      const response = await controller.addPhysicalGarment('order1', 'item1', req);

      expect(mockOrderService.addPhysicalGarment).toHaveBeenCalledWith('order1', 'item1', 'store1');
      expect(response).toEqual({ success: true, data: mockResult });
    });

    it('should enforce OWNER and COUNTER roles and reject MANAGER', () => {
      const reflector = new Reflector();
      const roles = reflector.get<string[]>(
        ROLES_KEY,
        OrderController.prototype.addPhysicalGarment,
      );
      expect(roles).toEqual(['OWNER', 'COUNTER']);
      expect(roles).toContain('OWNER');
      expect(roles).toContain('COUNTER');
      expect(roles).not.toContain('MANAGER');
    });
  });

  describe('cancelPhysicalGarment', () => {
    it('should call OrderService.cancelPhysicalGarment with user context and adjustment and return success', async () => {
      const mockResult = { id: 'order1' };
      mockOrderService.cancelPhysicalGarment = jest.fn().mockResolvedValue(mockResult);
      const req = { user: { id: 'emp1', storeId: 'store1', role: 'OWNER' } };
      const body = {
        adjustment: {
          type: 'REFUND',
          amount: 295,
          reason: 'Customer cancelled piece',
        },
      };

      const response = await controller.cancelPhysicalGarment('order1', 'item1', 'g1', req, body);

      expect(mockOrderService.cancelPhysicalGarment).toHaveBeenCalledWith(
        'order1',
        'item1',
        'g1',
        'store1',
        'emp1',
        'OWNER',
        body.adjustment,
      );
      expect(response).toEqual({ success: true, data: mockResult });
    });

    it('should enforce OWNER and COUNTER roles and reject MANAGER', () => {
      const reflector = new Reflector();
      const roles = reflector.get<string[]>(
        ROLES_KEY,
        OrderController.prototype.cancelPhysicalGarment,
      );
      expect(roles).toEqual(['OWNER', 'COUNTER']);
      expect(roles).toContain('OWNER');
      expect(roles).toContain('COUNTER');
      expect(roles).not.toContain('MANAGER');
    });
  });

  describe('recordPickup', () => {
    it('should call OrderService.recordPickup and return success', async () => {
      const mockResult = { id: 'order1', status: 'DELIVERED' };
      mockOrderService.recordPickup = jest.fn().mockResolvedValue(mockResult);
      const req = { user: { id: 'emp1', storeId: 'store1' } };
      const dto = { garmentIds: ['g1', 'g2'] };

      const response = await controller.recordPickup('order1', dto as any, req);

      expect(mockOrderService.recordPickup).toHaveBeenCalledWith('order1', dto, 'emp1', 'store1');
      expect(response).toEqual({ success: true, data: mockResult });
    });

    it('should enforce OWNER and COUNTER roles and reject other roles', () => {
      const reflector = new Reflector();
      const roles = reflector.get<string[]>(ROLES_KEY, OrderController.prototype.recordPickup);
      expect(roles).toEqual(['OWNER', 'COUNTER']);
      expect(roles).toContain('OWNER');
      expect(roles).toContain('COUNTER');
      expect(roles).not.toContain('MANAGER');
      expect(roles).not.toContain('DELIVERY');
    });
  });

  describe('getDueToday', () => {
    it('should call OrderService.findDueTodayOrders with storeId and options', async () => {
      mockOrderService.findDueTodayOrders.mockResolvedValue({ data: [], total: 0 });
      const req = { user: { storeId: 'store-101' } };
      const response = await controller.getDueToday(req, 'false', '2026-10-07', 'Asia/Kolkata');

      expect(mockOrderService.findDueTodayOrders).toHaveBeenCalledWith('store-101', {
        countOnly: false,
        date: '2026-10-07',
        timezone: 'Asia/Kolkata',
      });
      expect(response).toEqual({ success: true, data: [], total: 0 });
    });

    it('should pass countOnly true when requested', async () => {
      mockOrderService.findDueTodayOrders.mockResolvedValue({ count: 5 });
      const req = { user: { storeId: 'store-101' } };
      const response = await controller.getDueToday(req, 'true');

      expect(mockOrderService.findDueTodayOrders).toHaveBeenCalledWith('store-101', {
        countOnly: true,
        date: undefined,
        timezone: undefined,
      });
      expect(response).toEqual({ success: true, count: 5 });
    });

    it('should enforce OWNER, MANAGER, COUNTER, and DELIVERY roles', () => {
      const reflector = new Reflector();
      const roles = reflector.get<string[]>(ROLES_KEY, OrderController.prototype.getDueToday);
      expect(roles).toEqual(['OWNER', 'MANAGER', 'COUNTER', 'DELIVERY']);
    });
  });

  describe('90-Day Overdue Cleanup Controller Endpoints', () => {
    it('getCleanupEligibleOrders calls OrderService.find90DayOverdueCleanupOrders and enforces OWNER role', async () => {
      mockOrderService.find90DayOverdueCleanupOrders.mockResolvedValueOnce({
        eligibleOrders: [],
        totalEligibleCount: 0,
        thresholdDays: 90,
      });

      const req = { user: { storeId: 'store-1', id: 'emp-1', role: 'OWNER' } };
      const res = await controller.getCleanupEligibleOrders(req);

      expect(mockOrderService.find90DayOverdueCleanupOrders).toHaveBeenCalledWith('store-1');
      expect(res.success).toBe(true);
      expect(res.data.totalEligibleCount).toBe(0);

      const reflector = new Reflector();
      const roles = reflector.get<string[]>(
        ROLES_KEY,
        OrderController.prototype.getCleanupEligibleOrders,
      );
      expect(roles).toEqual(['OWNER']);
    });

    it('archiveOverdueOrders calls OrderService.archiveOverdueOrders and enforces OWNER role', async () => {
      mockOrderService.archiveOverdueOrders.mockResolvedValueOnce({
        success: true,
        archivedCount: 2,
        orderIds: ['ord-1', 'ord-2'],
        message: 'Archived 2 orders',
      });

      const req = { user: { storeId: 'store-1', id: 'owner-1', role: 'OWNER' } };
      const dto = { orderIds: ['ord-1', 'ord-2'], reason: 'Cleanup' };
      const res = await controller.archiveOverdueOrders(dto, req);

      expect(mockOrderService.archiveOverdueOrders).toHaveBeenCalledWith(
        dto,
        'store-1',
        'owner-1',
        'OWNER',
      );
      expect(res.success).toBe(true);
      expect(res.archivedCount).toBe(2);

      const reflector = new Reflector();
      const roles = reflector.get<string[]>(
        ROLES_KEY,
        OrderController.prototype.archiveOverdueOrders,
      );
      expect(roles).toEqual(['OWNER']);
    });

    it('getArchivedOrders calls OrderService.findArchivedOrders and enforces OWNER, MANAGER roles', async () => {
      mockOrderService.findArchivedOrders.mockResolvedValueOnce({
        data: [],
        total: 0,
      });

      const req = { user: { storeId: 'store-1', role: 'OWNER' } };
      const query = { page: 1 };
      const res = await controller.getArchivedOrders(query, req);

      expect(mockOrderService.findArchivedOrders).toHaveBeenCalledWith('store-1', query);
      expect(res.success).toBe(true);

      const reflector = new Reflector();
      const roles = reflector.get<string[]>(ROLES_KEY, OrderController.prototype.getArchivedOrders);
      expect(roles).toEqual(['OWNER', 'MANAGER']);
    });
  });

  describe('Phase 3: Cancellation Controller Endpoints & Role Guards', () => {
    it('POST :orderId/cancel delegates cleanly with branch context and enforces OWNER, MANAGER, COUNTER (rejects DELIVERY)', async () => {
      const mockResult = { previousTotal: 500, revisedTotal: 0, pendingRefundAmount: 0 };
      mockOrderService.cancelOrder.mockResolvedValueOnce(mockResult);

      const req = {
        user: { id: 'emp-mgr', storeId: 'store-1', role: 'MANAGER' },
        branchContext: { employeeId: 'emp-mgr', activeStoreId: 'store-1', employeeRole: 'MANAGER' },
      };
      const res = await controller.cancelOrder('ord-1', { reason: 'Customer cancelled' }, req);

      expect(mockOrderService.cancelOrder).toHaveBeenCalledWith(
        'ord-1',
        'Customer cancelled',
        'store-1',
        'emp-mgr',
      );
      expect(res).toEqual({ success: true, data: mockResult });

      const reflector = new Reflector();
      const roles = reflector.get<string[]>(ROLES_KEY, OrderController.prototype.cancelOrder);
      expect(roles).toEqual(['OWNER', 'MANAGER', 'COUNTER']);
      expect(roles).not.toContain('DELIVERY');
    });

    it('POST :orderId/cancel rejects mismatched body orderId', async () => {
      const req = { user: { id: 'emp-1', storeId: 'store-1', role: 'OWNER' } };
      await expect(
        controller.cancelOrder('ord-1', { orderId: 'ord-other', reason: 'Mismatch' }, req),
      ).rejects.toThrow('Order ID in body does not match route parameter.');
    });

    it('POST :orderId/cancel-items delegates to OrderService.cancelOrderItems and enforces roles', async () => {
      const mockResult = { previousTotal: 500, revisedTotal: 200, pendingRefundAmount: 100 };
      mockOrderService.cancelOrderItems.mockResolvedValueOnce(mockResult);

      const req = { user: { id: 'emp-c', storeId: 'store-1', role: 'COUNTER' } };
      const dto = {
        items: [{ orderItemId: 'item-1', quantity: 2 }],
        reason: 'Partial cancellation',
      };
      const res = await controller.cancelOrderItems('ord-1', dto, req);

      expect(mockOrderService.cancelOrderItems).toHaveBeenCalledWith(
        'ord-1',
        dto,
        'store-1',
        'emp-c',
      );
      expect(res).toEqual({ success: true, data: mockResult });

      const reflector = new Reflector();
      const roles = reflector.get<string[]>(ROLES_KEY, OrderController.prototype.cancelOrderItems);
      expect(roles).toEqual(['OWNER', 'MANAGER', 'COUNTER']);
    });

    it('POST :orderId/items/:itemId/cancel delegates to cancelOrderItemQuantity and rejects mismatched IDs', async () => {
      const mockResult = { previousTotal: 500, revisedTotal: 300, pendingRefundAmount: 0 };
      mockOrderService.cancelOrderItemQuantity.mockResolvedValueOnce(mockResult);

      const req = { user: { id: 'emp-o', storeId: 'store-1', role: 'OWNER' } };
      const dto = { quantity: 1, reason: 'Cancel one item' };
      const res = await controller.cancelOrderItemQuantity('ord-1', 'item-1', dto, req);

      expect(mockOrderService.cancelOrderItemQuantity).toHaveBeenCalledWith(
        'ord-1',
        'item-1',
        dto,
        'store-1',
        'emp-o',
      );
      expect(res).toEqual({ success: true, data: mockResult });

      await expect(
        controller.cancelOrderItemQuantity(
          'ord-1',
          'item-1',
          { orderItemId: 'item-other', quantity: 1, reason: 'Bad' },
          req,
        ),
      ).rejects.toThrow('Order item ID in body does not match route parameter.');
    });

    it('GET :orderId/cancellations enforces store context and OWNER, MANAGER, COUNTER roles', async () => {
      const mockHistory = [{ id: 'canc-1', orderId: 'ord-1' }];
      mockOrderService.getOrderCancellations.mockResolvedValueOnce(mockHistory);

      const req = { user: { id: 'emp-1', storeId: 'store-1', role: 'COUNTER' } };
      const res = await controller.getOrderCancellations('ord-1', req);

      expect(mockOrderService.getOrderCancellations).toHaveBeenCalledWith('ord-1', 'store-1');
      expect(res).toEqual({ success: true, data: mockHistory });

      const reflector = new Reflector();
      const roles = reflector.get<string[]>(
        ROLES_KEY,
        OrderController.prototype.getOrderCancellations,
      );
      expect(roles).toEqual(['OWNER', 'MANAGER', 'COUNTER']);
    });
  });
});
