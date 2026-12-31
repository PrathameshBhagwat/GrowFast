import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { CustomerService } from './customer.service';
import { PrismaService } from '../prisma/prisma.service';
import { BusinessSequenceService } from '../prisma/business-sequence.service';
import { MembershipTier } from '@growfast/shared-types';

describe('CustomerService', () => {
  let service: CustomerService;

  const mockPrismaService = {
    customer: {
      findMany: jest.fn(),
      count: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
  };

  const mockCustomers = [
    {
      id: 'cust-001',
      name: 'Rahul Sharma',
      phone: '9876543210',
      email: 'rahul@example.com',
      address: '123 Main St, Pune',
      pincode: '411001',
      membership: 'GOLD',
      discountPercent: 10,
      preferences: { fragrance: 'lavender' },
      registrationSource: 'WALK_IN',
      storeId: 'store-kp-001',
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    },
    {
      id: 'cust-002',
      name: 'Priya Patel',
      phone: '9876500000',
      email: 'priya@example.com',
      address: '456 MG Road, Pune',
      pincode: '411002',
      membership: 'SILVER',
      discountPercent: 5,
      preferences: null,
      registrationSource: 'PHONE',
      storeId: 'store-kp-001',
      createdAt: new Date('2026-01-02T00:00:00.000Z'),
      updatedAt: new Date('2026-01-02T00:00:00.000Z'),
    },
  ];

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [CustomerService, { provide: PrismaService, useValue: mockPrismaService }],
    }).compile();

    service = module.get<CustomerService>(CustomerService);
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('createCustomer', () => {
    it('1. should create a customer with valid required fields', async () => {
      mockPrismaService.customer.findUnique.mockResolvedValue(null);
      mockPrismaService.customer.create.mockResolvedValue({
        id: 'cust-100',
        name: 'Aarav Kumar',
        phone: '9876512345',
        email: null,
        address: null,
        pincode: null,
        membership: 'NONE',
        discountPercent: 0,
        preferences: null,
        registrationSource: 'WALK_IN',
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const result = await service.createCustomer({
        name: '  Aarav Kumar  ',
        phone: '  9876512345  ',
      });

      expect(result).toBeDefined();
      expect(result.name).toBe('Aarav Kumar');
      expect(result.phone).toBe('9876512345');
      expect(result.membership).toBe(MembershipTier.NONE);
      expect(mockPrismaService.customer.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            name: 'Aarav Kumar',
            phone: '9876512345',
            registrationSource: 'WALK_IN',
          }),
        }),
      );
    });

    it('2. should throw BadRequestException if name is missing or empty', async () => {
      await expect(service.createCustomer({ name: '   ', phone: '9876512345' })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('3. should throw BadRequestException if phone is missing or empty', async () => {
      await expect(service.createCustomer({ name: 'Aarav Kumar', phone: '   ' })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('4. should throw BadRequestException if phone format is invalid', async () => {
      await expect(service.createCustomer({ name: 'Aarav Kumar', phone: '123' })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('5. should throw ConflictException if phone/WhatsApp number already exists', async () => {
      mockPrismaService.customer.findUnique.mockResolvedValue(mockCustomers[0]);

      await expect(
        service.createCustomer({
          name: 'New Person',
          phone: '9876543210',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('6. should create customer with name, WhatsApp number, and address', async () => {
      mockPrismaService.customer.findUnique.mockResolvedValue(null);
      mockPrismaService.customer.create.mockResolvedValue({
        id: 'cust-101',
        name: 'Neha Gupta',
        phone: '9876543211',
        email: null,
        address: '101 Lotus Colony',
        pincode: '411038',
        membership: 'GOLD',
        discountPercent: 10,
        preferences: null,
        registrationSource: 'WALK_IN',
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const result = await service.createCustomer({
        name: 'Neha Gupta',
        phone: '9876543211',
        address: '101 Lotus Colony',
        pincode: '411038',
        membership: MembershipTier.GOLD,
        discountPercent: 10,
      });

      expect(result.id).toBe('cust-101');
      expect(result.name).toBe('Neha Gupta');
      expect(result.phone).toBe('9876543211');
      expect(result.address).toBe('101 Lotus Colony');
      expect(result.membership).toBe(MembershipTier.GOLD);
      expect(result.registrationSource).toBe('WALK_IN');
      expect(mockPrismaService.customer.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            name: 'Neha Gupta',
            phone: '9876543211',
            email: null,
            address: '101 Lotus Colony',
            registrationSource: 'WALK_IN',
          }),
        }),
      );
    });

    it('7. should verify email is not required during customer creation', async () => {
      mockPrismaService.customer.findUnique.mockResolvedValue(null);
      mockPrismaService.customer.create.mockResolvedValue({
        id: 'cust-102',
        name: 'No Email Customer',
        phone: '9876599999',
        email: null,
        address: null,
        pincode: null,
        membership: 'NONE',
        discountPercent: 0,
        preferences: null,
        registrationSource: 'WALK_IN',
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const result = await service.createCustomer({
        name: 'No Email Customer',
        phone: '9876599999',
      });

      expect(result.email).toBeNull();
      expect(mockPrismaService.customer.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            email: null,
          }),
        }),
      );
    });

    it('8. should throw BadRequestException for invalid membership tier', async () => {
      await expect(
        service.createCustomer({
          name: 'Test',
          phone: '9876512345',
          membership: 'INVALID_TIER' as any,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('9. should handle Prisma unique constraint P2002 error gracefully', async () => {
      mockPrismaService.customer.findUnique.mockResolvedValue(null);
      const prismaError: any = new Error('Unique constraint failed');
      prismaError.code = 'P2002';
      mockPrismaService.customer.create.mockRejectedValue(prismaError);

      await expect(
        service.createCustomer({
          name: 'Duplicate Test',
          phone: '9876512345',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('10. should throw BadRequestException for invalid discount percent', async () => {
      await expect(
        service.createCustomer({
          name: 'Discount Test',
          phone: '9876512345',
          discountPercent: 150,
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.createCustomer({
          name: 'Discount Test',
          phone: '9876512345',
          discountPercent: -5,
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('searchCustomers', () => {
    it('1. should search by exact phone number', async () => {
      mockPrismaService.customer.findMany.mockResolvedValue([mockCustomers[0]]);
      mockPrismaService.customer.count.mockResolvedValue(1);

      const result = await service.searchCustomers('9876543210', 1, 10);

      expect(result.success).toBe(true);
      expect(result.total).toBe(1);
      expect(result.data).toHaveLength(1);
      expect(result.data[0].phone).toBe('9876543210');
      expect(result.data[0].name).toBe('Rahul Sharma');
      expect(mockPrismaService.customer.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            OR: [
              { phone: { contains: '9876543210', mode: 'insensitive' } },
              { name: { contains: '9876543210', mode: 'insensitive' } },
              { customerCode: { contains: '9876543210', mode: 'insensitive' } },
              { id: { equals: '9876543210' } },
            ],
          },
        }),
      );
    });

    it('2. should search by partial phone number', async () => {
      mockPrismaService.customer.findMany.mockResolvedValue(mockCustomers);
      mockPrismaService.customer.count.mockResolvedValue(2);

      const result = await service.searchCustomers('98765', 1, 10);

      expect(result.success).toBe(true);
      expect(result.total).toBe(2);
      expect(result.data).toHaveLength(2);
    });

    it('3. should search by case-insensitive partial name', async () => {
      mockPrismaService.customer.findMany.mockResolvedValue([mockCustomers[0]]);
      mockPrismaService.customer.count.mockResolvedValue(1);

      const result = await service.searchCustomers('rahul', 1, 10);

      expect(result.success).toBe(true);
      expect(result.data[0].name).toBe('Rahul Sharma');
      expect(mockPrismaService.customer.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            OR: [
              { phone: { contains: 'rahul', mode: 'insensitive' } },
              { name: { contains: 'rahul', mode: 'insensitive' } },
              { customerCode: { contains: 'rahul', mode: 'insensitive' } },
              { id: { equals: 'rahul' } },
            ],
          },
        }),
      );
    });

    it('4. should search by customer business code or ID', async () => {
      mockPrismaService.customer.findMany.mockResolvedValue([mockCustomers[1]]);
      mockPrismaService.customer.count.mockResolvedValue(1);

      const result = await service.searchCustomers('CUS-000002', 1, 10);

      expect(result.success).toBe(true);
      expect(result.data[0].id).toBe('cust-002');
    });

    it('5. should handle pagination skip/take correctly', async () => {
      mockPrismaService.customer.findMany.mockResolvedValue([mockCustomers[1]]);
      mockPrismaService.customer.count.mockResolvedValue(2);

      const result = await service.searchCustomers('', 2, 1);

      expect(result.success).toBe(true);
      expect(result.page).toBe(2);
      expect(result.pageSize).toBe(1);
      expect(mockPrismaService.customer.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          skip: 1,
          take: 1,
        }),
      );
    });

    it('6. should return empty list when no customers match', async () => {
      mockPrismaService.customer.findMany.mockResolvedValue([]);
      mockPrismaService.customer.count.mockResolvedValue(0);

      const result = await service.searchCustomers('nonexistent', 1, 10);

      expect(result.success).toBe(true);
      expect(result.total).toBe(0);
      expect(result.data).toEqual([]);
    });

    it('7. should return correct total count', async () => {
      mockPrismaService.customer.findMany.mockResolvedValue(mockCustomers);
      mockPrismaService.customer.count.mockResolvedValue(100);

      const result = await service.searchCustomers('', 1, 2);

      expect(result.total).toBe(100);
      expect(result.page).toBe(1);
      expect(result.pageSize).toBe(2);
    });

    it('8. should throw BadRequestException for invalid pagination parameters', async () => {
      await expect(service.searchCustomers('', 0, 10)).rejects.toThrow(BadRequestException);
      await expect(service.searchCustomers('', -1, 10)).rejects.toThrow(BadRequestException);
      await expect(service.searchCustomers('', 1, 0)).rejects.toThrow(BadRequestException);
      await expect(service.searchCustomers('', 'abc', 10)).rejects.toThrow(BadRequestException);
    });
  });

  describe('getCustomerById', () => {
    it('should return mapped CustomerDTO for valid ID', async () => {
      mockPrismaService.customer.findUnique.mockResolvedValue(mockCustomers[0]);

      const result = await service.getCustomerById('cust-001');

      expect(result).not.toBeNull();
      expect(result?.id).toBe('cust-001');
      expect(result?.membership).toBe(MembershipTier.GOLD);
    });

    it('should return null for non-existent ID', async () => {
      mockPrismaService.customer.findUnique.mockResolvedValue(null);

      const result = await service.getCustomerById('cust-999');

      expect(result).toBeNull();
    });
  });

  describe('updateCustomer', () => {
    it('1. should perform valid partial update and return mapped CustomerDTO', async () => {
      mockPrismaService.customer.findUnique.mockResolvedValue(mockCustomers[0]);
      mockPrismaService.customer.update.mockResolvedValue({
        ...mockCustomers[0],
        name: 'Rahul Updated',
        discountPercent: 15,
      });

      const result = await service.updateCustomer('cust-001', {
        name: 'Rahul Updated',
        discountPercent: 15,
      });

      expect(result.name).toBe('Rahul Updated');
      expect(result.discountPercent).toBe(15);
      expect(mockPrismaService.customer.update).toHaveBeenCalledWith({
        where: { id: 'cust-001' },
        data: expect.objectContaining({
          name: 'Rahul Updated',
          discountPercent: 15,
        }),
      });
    });

    it('2. should throw NotFoundException when updating non-existent customer', async () => {
      mockPrismaService.customer.findUnique.mockResolvedValue(null);

      await expect(service.updateCustomer('cust-999', { name: 'Test' })).rejects.toThrow(
        NotFoundException,
      );
    });

    it('3. should allow retaining current customer phone number without conflict', async () => {
      mockPrismaService.customer.findUnique.mockResolvedValue(mockCustomers[0]);
      mockPrismaService.customer.update.mockResolvedValue(mockCustomers[0]);

      const result = await service.updateCustomer('cust-001', {
        phone: '9876543210',
      });

      expect(result.phone).toBe('9876543210');
      expect(mockPrismaService.customer.findUnique).toHaveBeenCalledTimes(1);
    });

    it('4. should throw ConflictException when updating to phone belonging to another customer', async () => {
      mockPrismaService.customer.findUnique
        .mockResolvedValueOnce(mockCustomers[0]) // existing customer to update
        .mockResolvedValueOnce(mockCustomers[1]); // existing conflict customer

      await expect(service.updateCustomer('cust-001', { phone: '9876500000' })).rejects.toThrow(
        ConflictException,
      );
    });

    it('5. should throw BadRequestException for invalid phone format', async () => {
      mockPrismaService.customer.findUnique.mockResolvedValue(mockCustomers[0]);

      await expect(service.updateCustomer('cust-001', { phone: '123' })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('6. should throw BadRequestException for invalid email format', async () => {
      mockPrismaService.customer.findUnique.mockResolvedValue(mockCustomers[0]);

      await expect(service.updateCustomer('cust-001', { email: 'bad-email' })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('7. should throw BadRequestException for invalid discount percentage', async () => {
      mockPrismaService.customer.findUnique.mockResolvedValue(mockCustomers[0]);

      await expect(service.updateCustomer('cust-001', { discountPercent: 200 })).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('Customer Business Code Resilience & Search Normalization', () => {
    it('retries customer_code P2002 collision and succeeds with next sequence code', async () => {
      const mockSeqService = {
        nextCustomerCode: jest
          .fn()
          .mockResolvedValueOnce('CUS-000001')
          .mockResolvedValueOnce('CUS-000006'),
      };

      const moduleWithSeq: TestingModule = await Test.createTestingModule({
        providers: [
          CustomerService,
          { provide: PrismaService, useValue: mockPrismaService },
          { provide: BusinessSequenceService, useValue: mockSeqService },
        ],
      }).compile();
      const seqCustomerService = moduleWithSeq.get<CustomerService>(CustomerService);

      mockPrismaService.customer.findUnique.mockResolvedValue(null);
      mockPrismaService.customer.create
        .mockRejectedValueOnce({
          code: 'P2002',
          meta: { target: ['customer_code'] },
        })
        .mockResolvedValueOnce({
          ...mockCustomers[0],
          id: 'cust-new-6',
          customerCode: 'CUS-000006',
          name: 'Neha Verma',
          phone: '9911223344',
        });

      const created = await seqCustomerService.createCustomer({
        name: 'Neha Verma',
        phone: '9911223344',
      });

      expect(created.customerCode).toBe('CUS-000006');
      expect(mockSeqService.nextCustomerCode).toHaveBeenCalledTimes(2);
      expect(mockPrismaService.customer.create).toHaveBeenCalledTimes(2);
    });

    it('normalizes #CUS- prefixed queries when searching customers', async () => {
      mockPrismaService.customer.findMany.mockResolvedValue([
        { ...mockCustomers[0], customerCode: 'CUS-000001' },
      ]);
      mockPrismaService.customer.count.mockResolvedValue(1);

      await service.searchCustomers('#CUS-000001', 1, 20);

      expect(mockPrismaService.customer.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            OR: expect.arrayContaining([
              { customerCode: { contains: 'CUS-000001', mode: 'insensitive' } },
            ]),
          }),
        }),
      );
    });

    it('updates customer using canonical internal id even when looked up by business customerCode', async () => {
      mockPrismaService.customer.findUnique
        .mockResolvedValueOnce(null) // initial lookup by ID returns null
        .mockResolvedValueOnce(null);
      mockPrismaService.customer.findFirst.mockResolvedValueOnce({
        ...mockCustomers[0],
        id: 'cm-internal-cuid-1',
        customerCode: 'CUS-000001',
      });
      mockPrismaService.customer.update.mockResolvedValue({
        ...mockCustomers[0],
        id: 'cm-internal-cuid-1',
        customerCode: 'CUS-000001',
        name: 'Rahul Updated',
      });

      const updated = await service.updateCustomer('CUS-000001', { name: 'Rahul Updated' });

      expect(updated.name).toBe('Rahul Updated');
      expect(mockPrismaService.customer.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'cm-internal-cuid-1' },
        }),
      );
    });
  });

  describe('WhatsApp Consent & Opt-Out Lifecycle (Phase 2B)', () => {
    beforeEach(() => {
      mockPrismaService.customer.findUnique.mockReset();
      mockPrismaService.customer.findFirst.mockReset();
      mockPrismaService.customer.findMany.mockReset();
      mockPrismaService.customer.create.mockReset();
      mockPrismaService.customer.update.mockReset();
    });

    it('defaults whatsappOptIn to false and timestamps to null even when phone is supplied', async () => {
      mockPrismaService.customer.findUnique.mockResolvedValueOnce(null);
      mockPrismaService.customer.create.mockImplementationOnce(async ({ data }: any) => ({
        ...mockCustomers[0],
        ...data,
        id: 'cust-wa-default',
      }));

      const created = await service.createCustomer({
        name: 'Default Consent User',
        phone: '9876500001',
      });

      expect(mockPrismaService.customer.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            whatsappOptIn: false,
            whatsappOptInAt: null,
            whatsappOptOutAt: null,
          }),
        }),
      );
      expect(created.whatsappOptIn).toBe(false);
      expect(created.whatsappOptInAt).toBeNull();
      expect(created.whatsappOptOutAt).toBeNull();
    });

    it('records whatsappOptIn=true and whatsappOptInAt when explicit consent is provided at create', async () => {
      mockPrismaService.customer.findUnique.mockResolvedValueOnce(null);
      mockPrismaService.customer.create.mockImplementationOnce(async ({ data }: any) => ({
        ...mockCustomers[0],
        ...data,
        id: 'cust-wa-optin',
      }));

      const created = await service.createCustomer({
        name: 'Explicit Opt-In User',
        phone: '9876500002',
        whatsappOptIn: true,
      });

      expect(mockPrismaService.customer.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            whatsappOptIn: true,
            whatsappOptOutAt: null,
          }),
        }),
      );
      expect(created.whatsappOptIn).toBe(true);
      expect(created.whatsappOptInAt).toBeTruthy();
      expect(created.whatsappOptOutAt).toBeNull();
    });

    it('preserves existing consent when unrelated fields are updated without whatsappOptIn', async () => {
      const optedInAt = new Date('2026-11-01T10:00:00.000Z');
      mockPrismaService.customer.findUnique.mockResolvedValueOnce({
        ...mockCustomers[0],
        whatsappOptIn: true,
        whatsappOptInAt: optedInAt,
        whatsappOptOutAt: null,
      });
      mockPrismaService.customer.update.mockImplementationOnce(async ({ data }: any) => ({
        ...mockCustomers[0],
        whatsappOptIn: true,
        whatsappOptInAt: optedInAt,
        whatsappOptOutAt: null,
        ...data,
      }));

      const updated = await service.updateCustomer('cust-001', { address: 'New Address Line' });

      const updateArg = mockPrismaService.customer.update.mock.calls[0][0].data;
      expect(updateArg.whatsappOptIn).toBeUndefined();
      expect(updateArg.whatsappOptInAt).toBeUndefined();
      expect(updateArg.whatsappOptOutAt).toBeUndefined();
      expect(updated.whatsappOptIn).toBe(true);
    });

    it('resets consent to false and clears whatsappOptInAt when phone changes without fresh opt-in', async () => {
      const optedInAt = new Date('2026-11-01T10:00:00.000Z');
      mockPrismaService.customer.findUnique
        .mockResolvedValueOnce({
          ...mockCustomers[0],
          phone: '9876543210',
          whatsappOptIn: true,
          whatsappOptInAt: optedInAt,
          whatsappOptOutAt: null,
        })
        .mockResolvedValueOnce(null);
      mockPrismaService.customer.update.mockImplementationOnce(async ({ data }: any) => ({
        ...mockCustomers[0],
        ...data,
      }));

      const updated = await service.updateCustomer('cust-001', { phone: '9876599999' });

      expect(mockPrismaService.customer.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            phone: '9876599999',
            whatsappOptIn: false,
            whatsappOptInAt: null,
            whatsappOptOutAt: expect.any(Date),
          }),
        }),
      );
      expect(updated.whatsappOptIn).toBe(false);
      expect(updated.whatsappOptInAt).toBeNull();
    });

    it('accepts fresh explicit opt-in alongside a phone number change', async () => {
      mockPrismaService.customer.findUnique
        .mockResolvedValueOnce({
          ...mockCustomers[0],
          phone: '9876543210',
          whatsappOptIn: true,
          whatsappOptInAt: new Date('2026-11-01T10:00:00.000Z'),
          whatsappOptOutAt: null,
        })
        .mockResolvedValueOnce(null);
      mockPrismaService.customer.update.mockImplementationOnce(async ({ data }: any) => ({
        ...mockCustomers[0],
        ...data,
      }));

      const updated = await service.updateCustomer('cust-001', {
        phone: '9876588888',
        whatsappOptIn: true,
      });

      expect(updated.whatsappOptIn).toBe(true);
      expect(updated.whatsappOptInAt).toBeTruthy();
      expect(updated.whatsappOptOutAt).toBeNull();
    });

    it('records store-scoped webhook opt-out via recordWhatsAppOptOutByPhone', async () => {
      mockPrismaService.customer.findUnique.mockResolvedValueOnce({
        ...mockCustomers[0],
        id: 'cust-001',
        storeId: 'store-kp-001',
        whatsappOptIn: true,
      });
      mockPrismaService.customer.update.mockResolvedValueOnce({
        ...mockCustomers[0],
        whatsappOptIn: false,
      });

      const result = await service.recordWhatsAppOptOutByPhone(
        '+919876543210',
        'store-kp-001',
        'cust-001',
      );

      expect(result).toEqual({
        updated: true,
        customerId: 'cust-001',
        storeId: 'store-kp-001',
        reason: 'OPTED_OUT',
      });
      expect(mockPrismaService.customer.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'cust-001' },
          data: expect.objectContaining({
            whatsappOptIn: false,
            whatsappOptOutAt: expect.any(Date),
          }),
        }),
      );
    });

    it('refuses cross-store ambiguous opt-out when storeId is omitted and multiple stores match', async () => {
      mockPrismaService.customer.findMany.mockResolvedValueOnce([
        { id: 'cust-s1', storeId: 'store-kp-001', phone: '9876543210', whatsappOptIn: true },
        { id: 'cust-s2', storeId: 'store-kp-002', phone: '9876543210', whatsappOptIn: true },
      ]);

      const result = await service.recordWhatsAppOptOutByPhone('+919876543210');

      expect(result).toEqual({
        updated: false,
        reason: 'AMBIGUOUS_MATCH',
      });
      expect(mockPrismaService.customer.update).not.toHaveBeenCalled();
    });

    it('matches standard 10-digit, +91-prefixed, 91-prefixed, and leading-zero phone numbers with store isolation in recordWhatsAppOptOutByPhone', async () => {
      // 1. Standard 10-digit input
      mockPrismaService.customer.findMany.mockResolvedValueOnce([
        {
          id: 'cust-10digit',
          storeId: 'store-kp-001',
          phone: '9876543210',
          whatsappOptIn: true,
          whatsappOptOutAt: null,
        },
      ]);
      mockPrismaService.customer.update.mockResolvedValueOnce({
        id: 'cust-10digit',
        storeId: 'store-kp-001',
        whatsappOptIn: false,
      });

      const res10 = await service.recordWhatsAppOptOutByPhone('9876543210', 'store-kp-001');
      expect(res10).toEqual({
        updated: true,
        customerId: 'cust-10digit',
        storeId: 'store-kp-001',
        reason: 'OPTED_OUT',
      });
      expect(mockPrismaService.customer.findMany).toHaveBeenCalledWith({
        where: {
          storeId: 'store-kp-001',
          phone: {
            in: expect.arrayContaining([
              '9876543210',
              '09876543210',
              '919876543210',
              '+919876543210',
            ]),
          },
        },
        take: 2,
      });

      // 2. +91-prefixed input matching a legacy leading-zero stored record in the same store
      mockPrismaService.customer.findMany.mockResolvedValueOnce([
        {
          id: 'cust-leading0',
          storeId: 'store-kp-002',
          phone: '09876500001',
          whatsappOptIn: true,
          whatsappOptOutAt: null,
        },
      ]);
      mockPrismaService.customer.update.mockResolvedValueOnce({
        id: 'cust-leading0',
        storeId: 'store-kp-002',
        whatsappOptIn: false,
      });

      const resPlus91 = await service.recordWhatsAppOptOutByPhone('+919876500001', 'store-kp-002');
      expect(resPlus91).toEqual({
        updated: true,
        customerId: 'cust-leading0',
        storeId: 'store-kp-002',
        reason: 'OPTED_OUT',
      });

      // 3. 91-prefixed input matching leading-zero record without storeId (single match)
      mockPrismaService.customer.findMany.mockResolvedValueOnce([
        {
          id: 'cust-91-to-0',
          storeId: 'store-kp-001',
          phone: '09876511111',
          whatsappOptIn: true,
          whatsappOptOutAt: null,
        },
      ]);
      mockPrismaService.customer.update.mockResolvedValueOnce({
        id: 'cust-91-to-0',
        storeId: 'store-kp-001',
        whatsappOptIn: false,
      });

      const res91 = await service.recordWhatsAppOptOutByPhone('919876511111');
      expect(res91).toEqual({
        updated: true,
        customerId: 'cust-91-to-0',
        storeId: 'store-kp-001',
        reason: 'OPTED_OUT',
      });
      expect(mockPrismaService.customer.findMany).toHaveBeenLastCalledWith({
        where: {
          phone: {
            in: expect.arrayContaining([
              '919876511111',
              '9876511111',
              '09876511111',
              '+919876511111',
            ]),
          },
        },
        take: 2,
      });

      // 4. Direct leading-zero input
      mockPrismaService.customer.findMany.mockResolvedValueOnce([
        {
          id: 'cust-0input',
          storeId: 'store-kp-001',
          phone: '09876522222',
          whatsappOptIn: true,
          whatsappOptOutAt: null,
        },
      ]);
      mockPrismaService.customer.update.mockResolvedValueOnce({
        id: 'cust-0input',
        storeId: 'store-kp-001',
        whatsappOptIn: false,
      });

      const resLeading0 = await service.recordWhatsAppOptOutByPhone('09876522222', 'store-kp-001');
      expect(resLeading0).toEqual({
        updated: true,
        customerId: 'cust-0input',
        storeId: 'store-kp-001',
        reason: 'OPTED_OUT',
      });
    });

    it('enforces store isolation when matching by customerId and falls back cleanly on store mismatch', async () => {
      mockPrismaService.customer.findUnique.mockResolvedValueOnce({
        id: 'cust-other-store',
        storeId: 'store-kp-002',
        phone: '9876543210',
        whatsappOptIn: true,
        whatsappOptOutAt: null,
      });
      mockPrismaService.customer.findMany.mockResolvedValueOnce([]);

      const result = await service.recordWhatsAppOptOutByPhone(
        '+919876543210',
        'store-kp-001',
        'cust-other-store',
      );

      expect(result).toEqual({
        updated: false,
        reason: 'NOT_FOUND',
      });
      expect(mockPrismaService.customer.update).not.toHaveBeenCalled();
    });
  });

  describe('CUSTOMER_CREATED welcome notification trigger', () => {
    let notifServiceMock: { createNotificationEvent: jest.Mock };
    let wiredService: CustomerService;

    beforeEach(() => {
      notifServiceMock = {
        createNotificationEvent: jest.fn().mockResolvedValue({ id: 'notif-welcome-1' }),
      };
      wiredService = new CustomerService(
        mockPrismaService as unknown as PrismaService,
        undefined,
        notifServiceMock as any,
      );
      jest.clearAllMocks();
    });

    it('triggers CUSTOMER_CREATED welcome notification ONLY when explicit whatsappMarketingOptIn is true', async () => {
      mockPrismaService.customer.findUnique.mockResolvedValue(null);
      mockPrismaService.customer.count.mockResolvedValue(0);
      mockPrismaService.customer.create.mockResolvedValue({
        id: 'cust-w-1',
        name: 'Kiran Rao',
        phone: '9876543210',
        customerCode: 'CUS-000001',
        email: null,
        address: null,
        pincode: null,
        membership: 'NONE',
        discountPercent: 0,
        preferences: null,
        registrationSource: 'WALK_IN',
        whatsappOptIn: false,
        whatsappOptInAt: null,
        whatsappOptOutAt: null,
        whatsappMarketingOptIn: true,
        whatsappMarketingOptInAt: new Date(),
        whatsappMarketingOptOutAt: null,
        whatsappMarketingConsentHistory: [
          { action: 'OPT_IN', source: 'CREATE', at: new Date().toISOString() },
        ],
        storeId: 'store-kp-001',
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const created = await wiredService.createCustomer(
        {
          name: 'Kiran Rao',
          phone: '9876543210',
          whatsappOptIn: false,
          whatsappMarketingOptIn: true,
        },
        'store-kp-001',
      );
      await new Promise(setImmediate);

      expect(created.id).toBe('cust-w-1');
      expect(created.whatsappMarketingOptIn).toBe(true);
      expect(notifServiceMock.createNotificationEvent).toHaveBeenCalledTimes(1);
      expect(notifServiceMock.createNotificationEvent).toHaveBeenCalledWith(
        'store-kp-001',
        'CUSTOMER_CREATED',
        'WHATSAPP',
        '9876543210',
        undefined,
        'cust-w-1',
        { customerName: 'Kiran Rao' },
      );
    });

    it('does NOT trigger welcome notification when only transactional whatsappOptIn is true (no marketing consent)', async () => {
      mockPrismaService.customer.findUnique.mockResolvedValue(null);
      mockPrismaService.customer.count.mockResolvedValue(0);
      mockPrismaService.customer.create.mockResolvedValue({
        id: 'cust-w-tx-only',
        name: 'Tx Only User',
        phone: '9876543219',
        customerCode: 'CUS-000010',
        email: null,
        address: null,
        pincode: null,
        membership: 'NONE',
        discountPercent: 0,
        preferences: null,
        registrationSource: 'WALK_IN',
        whatsappOptIn: true,
        whatsappOptInAt: new Date(),
        whatsappOptOutAt: null,
        whatsappMarketingOptIn: false,
        whatsappMarketingOptInAt: null,
        whatsappMarketingOptOutAt: null,
        storeId: 'store-kp-001',
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const created = await wiredService.createCustomer(
        { name: 'Tx Only User', phone: '9876543219', whatsappOptIn: true },
        'store-kp-001',
      );
      await new Promise(setImmediate);

      expect(created.whatsappOptIn).toBe(true);
      expect(created.whatsappMarketingOptIn).toBe(false);
      expect(notifServiceMock.createNotificationEvent).not.toHaveBeenCalled();
    });

    it('does NOT trigger welcome notification when whatsappOptIn is false or omitted', async () => {
      mockPrismaService.customer.findUnique.mockResolvedValue(null);
      mockPrismaService.customer.count.mockResolvedValue(0);
      mockPrismaService.customer.create.mockResolvedValue({
        id: 'cust-w-2',
        name: 'No Consent',
        phone: '9876501111',
        customerCode: 'CUS-000002',
        email: null,
        address: null,
        pincode: null,
        membership: 'NONE',
        discountPercent: 0,
        preferences: null,
        registrationSource: 'WALK_IN',
        whatsappOptIn: false,
        whatsappOptInAt: null,
        whatsappOptOutAt: null,
        storeId: 'store-kp-001',
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      await wiredService.createCustomer(
        { name: 'No Consent', phone: '9876501111' },
        'store-kp-001',
      );
      await new Promise(setImmediate);

      expect(notifServiceMock.createNotificationEvent).not.toHaveBeenCalled();
    });

    it('does NOT trigger welcome notification on ordinary profile updates', async () => {
      mockPrismaService.customer.findUnique.mockResolvedValue({
        id: 'cust-w-3',
        name: 'Existing User',
        phone: '9876502222',
        customerCode: 'CUS-000003',
        email: null,
        address: 'Old Addr',
        pincode: null,
        membership: 'NONE',
        discountPercent: 0,
        preferences: null,
        registrationSource: 'WALK_IN',
        whatsappOptIn: true,
        whatsappOptInAt: new Date(),
        whatsappOptOutAt: null,
        storeId: 'store-kp-001',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      mockPrismaService.customer.update.mockResolvedValue({
        id: 'cust-w-3',
        name: 'Existing User',
        phone: '9876502222',
        customerCode: 'CUS-000003',
        email: null,
        address: 'New Addr',
        pincode: null,
        membership: 'NONE',
        discountPercent: 0,
        preferences: null,
        registrationSource: 'WALK_IN',
        whatsappOptIn: true,
        whatsappOptInAt: new Date(),
        whatsappOptOutAt: null,
        storeId: 'store-kp-001',
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      await wiredService.updateCustomer('cust-w-3', { address: 'New Addr' }, 'store-kp-001');
      await new Promise(setImmediate);

      expect(notifServiceMock.createNotificationEvent).not.toHaveBeenCalled();
    });

    it('succeeds customer creation even when notification creation fails', async () => {
      mockPrismaService.customer.findUnique.mockResolvedValue(null);
      mockPrismaService.customer.count.mockResolvedValue(0);
      mockPrismaService.customer.create.mockResolvedValue({
        id: 'cust-w-4',
        name: 'Resilient User',
        phone: '9876503333',
        customerCode: 'CUS-000004',
        email: null,
        address: null,
        pincode: null,
        membership: 'NONE',
        discountPercent: 0,
        preferences: null,
        registrationSource: 'WALK_IN',
        whatsappOptIn: true,
        whatsappOptInAt: new Date(),
        whatsappOptOutAt: null,
        storeId: 'store-kp-001',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      notifServiceMock.createNotificationEvent.mockRejectedValueOnce(new Error('DB down'));

      const created = await wiredService.createCustomer(
        {
          name: 'Resilient User',
          phone: '9876503333',
          whatsappOptIn: true,
          whatsappMarketingOptIn: true,
        },
        'store-kp-001',
      );
      await new Promise(setImmediate);

      expect(created.id).toBe('cust-w-4');
    });

    it('revokes marketing consent immediately and preserves history on STOP opt-out', async () => {
      mockPrismaService.customer.findMany.mockResolvedValueOnce([
        {
          id: 'cust-mkt-stop',
          storeId: 'store-kp-001',
          phone: '9876543210',
          whatsappOptIn: true,
          whatsappOptOutAt: null,
          whatsappMarketingOptIn: true,
          whatsappMarketingOptOutAt: null,
          whatsappMarketingConsentHistory: [],
        },
      ]);
      mockPrismaService.customer.update.mockResolvedValueOnce({
        id: 'cust-mkt-stop',
        storeId: 'store-kp-001',
        whatsappOptIn: false,
        whatsappMarketingOptIn: false,
      });

      const res = await wiredService.recordWhatsAppOptOutByPhone('+919876543210', 'store-kp-001');
      expect(res.updated).toBe(true);
      expect(res.reason).toBe('OPTED_OUT');
      expect(mockPrismaService.customer.update).toHaveBeenCalledWith({
        where: { id: 'cust-mkt-stop' },
        data: expect.objectContaining({
          whatsappOptIn: false,
          whatsappOptOutAt: expect.any(Date),
          whatsappMarketingOptIn: false,
          whatsappMarketingOptOutAt: expect.any(Date),
          whatsappMarketingConsentHistory: expect.arrayContaining([
            expect.objectContaining({ action: 'WEBHOOK_STOP', source: 'WEBHOOK' }),
          ]),
        }),
      });
    });

    it('resets marketing consent on phone change without fresh explicit opt-in', async () => {
      mockPrismaService.customer.findUnique
        .mockResolvedValueOnce({
          id: 'cust-mkt-reset',
          name: 'Reset User',
          phone: '9876504444',
          storeId: 'store-kp-001',
          whatsappOptIn: true,
          whatsappOptInAt: new Date(),
          whatsappOptOutAt: null,
          whatsappMarketingOptIn: true,
          whatsappMarketingOptInAt: new Date(),
          whatsappMarketingOptOutAt: null,
          whatsappMarketingConsentHistory: [],
        })
        .mockResolvedValueOnce(null);
      mockPrismaService.customer.update.mockImplementationOnce(async ({ data }: any) => ({
        id: 'cust-mkt-reset',
        name: 'Reset User',
        phone: data.phone,
        customerCode: 'CUS-000011',
        email: null,
        address: null,
        pincode: null,
        membership: 'NONE',
        discountPercent: 0,
        preferences: null,
        registrationSource: 'WALK_IN',
        storeId: 'store-kp-001',
        createdAt: new Date(),
        updatedAt: new Date(),
        ...data,
      }));

      const updated = await wiredService.updateCustomer(
        'cust-mkt-reset',
        { phone: '9876505555' },
        'store-kp-001',
      );
      expect(updated.whatsappOptIn).toBe(false);
      expect(updated.whatsappMarketingOptIn).toBe(false);
      expect(updated.whatsappMarketingOptInAt).toBeNull();
      expect(updated.whatsappMarketingOptOutAt).toBeTruthy();
      expect(updated.whatsappMarketingConsentHistory).toEqual(
        expect.arrayContaining([expect.objectContaining({ action: 'PHONE_RESET' })]),
      );
    });
  });
});
