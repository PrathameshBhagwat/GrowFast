import { BadRequestException, ConflictException } from '@nestjs/common';
import { DeliveryStatus, ItemStatus, OrderStatus } from '@growfast/shared-types';
import { ReportService } from '../report/report.service';
import { CustomerService } from '../customer/customer.service';
import { DeliveryService } from '../delivery/delivery.service';

describe('Stage 3B + 3C — Production Readiness Regression Tests', () => {
  describe('ReportService hardening', () => {
    const makeReportService = () => {
      const mockPrisma: any = {
        order: {
          findMany: jest.fn().mockResolvedValue([]),
          count: jest.fn().mockResolvedValue(0),
        },
      };
      const mockPayment: any = {
        calculateOrderFinancialState: jest.fn().mockReturnValue({
          effectivePaid: 0,
          amountDue: 0,
          paymentStatus: 'PENDING',
        }),
      };
      return {
        service: new ReportService(mockPrisma, mockPayment),
        mockPrisma,
      };
    };

    it('rejects invalid timezone with BadRequestException instead of throwing RangeError (HTTP 500)', async () => {
      const { service } = makeReportService();
      await expect(
        service.getDailyOrdersReport('store-kp-001', { timezone: 'Invalid/Zone_XYZ' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('enforces isArchived: false and clamps non-export pageSize to 100', async () => {
      const { service, mockPrisma } = makeReportService();
      await service.getDailyOrdersReport('store-kp-001', {
        startDate: '2026-12-01',
        endDate: '2026-12-31',
        pageSize: 99999,
      });

      const firstCallArg = mockPrisma.order.findMany.mock.calls[0][0];
      expect(firstCallArg.where.storeId).toBe('store-kp-001');
      expect(firstCallArg.where.isArchived).toBe(false);
      expect(firstCallArg.take).toBe(100);
    });
  });

  describe('CustomerService phone-variant deduplication & safe opt-out', () => {
    const makeCustomerService = () => {
      const mockPrisma: any = {
        customer: {
          findUnique: jest.fn().mockResolvedValue(null),
          findFirst: jest.fn().mockResolvedValue(null),
          findMany: jest.fn().mockResolvedValue([]),
          count: jest.fn().mockResolvedValue(0),
          create: jest.fn(),
          update: jest.fn(),
        },
      };
      const mockNotifications: any = {
        createNotification: jest.fn(),
      };
      return {
        service: new CustomerService(mockPrisma, mockNotifications),
        mockPrisma,
      };
    };

    it('rejects duplicate customer in same branch when phone differs only by +91 country code', async () => {
      const { service, mockPrisma } = makeCustomerService();
      mockPrisma.customer.findUnique.mockResolvedValue(null);
      mockPrisma.customer.findFirst.mockResolvedValue({
        id: 'cust-existing',
        storeId: 'store-kp-001',
        phone: '9876543210',
      });

      await expect(
        service.createCustomer(
          {
            name: 'Duplicate Test',
            phone: '+919876543210',
          },
          'store-kp-001',
        ),
      ).rejects.toThrow(ConflictException);
      expect(mockPrisma.customer.create).not.toHaveBeenCalled();
    });

    it('rejects updating customer phone to a +91 variant already owned by another customer in the branch', async () => {
      const { service, mockPrisma } = makeCustomerService();
      mockPrisma.customer.findUnique
        .mockResolvedValueOnce({
          id: 'cust-2',
          storeId: 'store-kp-001',
          phone: '9111111111',
          name: 'Second',
          whatsappOptIn: false,
          whatsappMarketingOptIn: false,
        })
        .mockResolvedValueOnce(null);
      mockPrisma.customer.findFirst.mockResolvedValue({
        id: 'cust-1',
        storeId: 'store-kp-001',
        phone: '+919876543210',
      });

      await expect(
        service.updateCustomer('cust-2', { phone: '9876543210' }, 'store-kp-001'),
      ).rejects.toThrow(ConflictException);
      expect(mockPrisma.customer.update).not.toHaveBeenCalled();
    });

    it('does not execute an empty prisma.customer.update when opt-out fields are already set', async () => {
      const { service, mockPrisma } = makeCustomerService();
      mockPrisma.customer.findMany.mockResolvedValue([
        {
          id: 'cust-opted-out',
          storeId: 'store-kp-001',
          phone: '+919876543210',
          whatsappOptIn: false,
          whatsappOptOutAt: new Date('2026-12-01T00:00:00Z'),
          whatsappMarketingOptIn: false,
          whatsappMarketingOptOutAt: new Date('2026-12-01T00:00:00Z'),
        },
      ]);

      const result = await service.recordWhatsAppOptOutByPhone('+919876543210', 'store-kp-001');
      expect(result.updated).toBe(false);
      expect(result.reason).toBe('ALREADY_OPTED_OUT');
      expect(mockPrisma.customer.update).not.toHaveBeenCalled();
    });
  });

  describe('DeliveryService integrity guards', () => {
    const makeDeliveryService = (txOverrides: any = {}) => {
      const mockTx: any = {
        order: {
          findUnique: jest.fn(),
        },
        deliveryRecord: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn(),
        },
        physicalGarment: {
          updateMany: jest.fn(),
        },
        ...txOverrides,
      };
      const mockPrisma: any = {
        $transaction: jest.fn(async (fn: any) => fn(mockTx)),
      };
      const mockNotification: any = {};
      const mockPayment: any = {};
      return {
        service: new DeliveryService(mockPrisma, mockNotification, mockPayment),
        mockTx,
      };
    };

    it('rejects creating a delivery for an already DELIVERED order', async () => {
      const { service, mockTx } = makeDeliveryService();
      mockTx.order.findUnique.mockResolvedValue({
        id: 'ord-done',
        storeId: 'store-kp-001',
        status: OrderStatus.DELIVERED,
      });

      await expect(
        service.createDelivery('ord-done', '123 Main St', undefined, 'store-kp-001'),
      ).rejects.toThrow(BadRequestException);
      expect(mockTx.deliveryRecord.create).not.toHaveBeenCalled();
    });

    it('rejects creating a duplicate active delivery for the same order', async () => {
      const { service, mockTx } = makeDeliveryService();
      mockTx.order.findUnique.mockResolvedValue({
        id: 'ord-ready',
        storeId: 'store-kp-001',
        status: OrderStatus.READY,
      });
      mockTx.deliveryRecord.findFirst.mockResolvedValue({
        id: 'del-existing',
        status: DeliveryStatus.SCHEDULED,
      });

      await expect(
        service.createDelivery('ord-ready', '123 Main St', undefined, 'store-kp-001'),
      ).rejects.toThrow(ConflictException);
      expect(mockTx.deliveryRecord.create).not.toHaveBeenCalled();
    });

    it('refuses to mark unready physical garments as delivered during syncPhysicalGarmentsDelivered', async () => {
      const { service, mockTx } = makeDeliveryService();
      const item = {
        id: 'item-1',
        physicalGarments: [
          { id: 'pg-1', unitNumber: 1, isCancelled: false, isDelivered: false, isReady: true },
          { id: 'pg-2', unitNumber: 2, isCancelled: false, isDelivered: false, isReady: false },
        ],
      };

      await expect(
        (service as any).syncPhysicalGarmentsDelivered(mockTx, item, 2, new Date()),
      ).rejects.toThrow(BadRequestException);
      expect(mockTx.physicalGarment.updateMany).not.toHaveBeenCalled();
    });

    it('marks only ready physical garments as delivered when count matches ready supply', async () => {
      const { service, mockTx } = makeDeliveryService();
      mockTx.physicalGarment.updateMany.mockResolvedValue({ count: 1 });
      const item = {
        id: 'item-1',
        physicalGarments: [
          { id: 'pg-1', unitNumber: 1, isCancelled: false, isDelivered: false, isReady: true },
          { id: 'pg-2', unitNumber: 2, isCancelled: false, isDelivered: false, isReady: false },
        ],
      };

      await (service as any).syncPhysicalGarmentsDelivered(mockTx, item, 1, new Date());
      expect(mockTx.physicalGarment.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: { in: ['pg-1'] } }),
        }),
      );
      expect(ItemStatus.READY).toBe('READY');
    });
  });
});
