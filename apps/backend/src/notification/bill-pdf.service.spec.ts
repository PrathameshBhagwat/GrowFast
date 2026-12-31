import { BillPdfService, BillOrderData } from './bill-pdf.service';
import { PrismaService } from '../prisma/prisma.service';
import { OrderStatus, PaymentStatus } from '@growfast/shared-types';

describe('BillPdfService', () => {
  let service: BillPdfService;
  let mockPrisma: any;

  const mockOrderData: BillOrderData = {
    orderNumber: 'ORD-000010',
    orderDate: '2026-12-30T14:30:38.872Z',
    effectiveDueDate: '2027-01-02T14:30:38.872Z',
    status: OrderStatus.RECEIVED,
    pickupType: 'STORE_PICKUP',
    isExpress: true,
    expressDeliveryOption: 'SAME_DAY',
    expressSurcharge: 50,
    customerName: 'Samadhan Jadhav',
    customerCode: 'CUS-000013',
    customerPhone: '9876543210',
    createdByName: 'Staff Alice',
    deliveredByName: 'Rider Bob',
    items: [
      {
        id: 'item-1',
        garmentName: 'Shirt',
        serviceType: 'Dry Clean',
        quantity: 2,
        weight: null,
        unitPrice: 105,
        lineTotal: 210,
      },
      {
        id: 'item-2',
        garmentName: 'Pants',
        serviceType: 'Dry Clean',
        quantity: 2,
        weight: null,
        unitPrice: 105,
        lineTotal: 210,
      },
    ],
    subtotal: 420,
    discountAmount: 20,
    taxAmount: 10,
    totalAmount: 460,
    amountPaid: 200,
    refundAmount: 50,
    storeCreditAmount: 25,
    effectivePaid: 125,
    amountDue: 335,
    paymentStatus: PaymentStatus.PARTIAL,
    paymentMode: 'UPI',
    payments: [
      {
        id: 'pay-1',
        mode: 'UPI',
        amount: 200,
        reference: 'UPI-REF-123',
        createdAt: '2026-12-30T14:31:00.000Z',
      },
    ],
    adjustments: [
      {
        id: 'adj-1',
        type: 'REFUND',
        amount: 50,
        reason: 'Overcharge correction',
        createdAt: '2026-12-30T14:32:00.000Z',
      },
    ],
    storeName: 'Charholi Branch',
    storeAddress: '123 Market St, Pune',
    storePhone: '+91 9876543210',
  };

  beforeEach(() => {
    delete process.env.WHATSAPP_PROVIDER;
    mockPrisma = {
      order: {
        findUnique: jest.fn(),
      },
    };
    service = new BillPdfService(mockPrisma as unknown as PrismaService);
  });

  afterEach(() => {
    delete process.env.WHATSAPP_PROVIDER;
    jest.restoreAllMocks();
  });

  describe('generateBillHtml (OrderReceipt.tsx parity)', () => {
    it('renders Super Laundry branding, embedded PNG logo, store/customer details, and exact OrderReceipt sections', () => {
      const html = service.generateBillHtml(mockOrderData);

      expect(html).toContain('data:image/png;base64,');
      expect(html).toContain('SUPER LAUNDRY');
      expect(html).toContain('and DryClean Services');
      expect(html).toContain('Charholi Branch');
      expect(html).toContain('123 Market St, Pune');
      expect(html).toContain('#ORD-000010');
      expect(html).toContain('Samadhan Jadhav');
      expect(html).toContain('CUS-000013');
      expect(html).toContain('Staff Alice');
      expect(html).toContain('Rider Bob');
      expect(html).toContain('Order Items (4 Pieces)');
      expect(html).toContain('Shirt');
      expect(html).toContain('Pants');
      expect(html).toContain('SAME-DAY EXPRESS (2×)');
      expect(html).toContain('₹420.00');
      expect(html).toContain('-₹20.00');
      expect(html).toContain('+₹50.00');
      expect(html).toContain('+₹10.00');
      expect(html).toContain('₹460.00');
      expect(html).toContain('Effective Paid');
      expect(html).toContain('₹125.00');
      expect(html).toContain('₹335.00');
      expect(html).toContain('PARTIAL');
      expect(html).toContain('Payment Transactions');
      expect(html).toContain('UPI-REF-123');
      expect(html).toContain('Adjustments &amp; Refunds');
      expect(html).toContain('Overcharge correction');
      expect(html).toContain('Handover Status');
      expect(html).toContain('Garment collection notice:');
      expect(html).toContain('Stain removal notice:');
      expect(html).toContain('Thank you for choosing Super Laundry and DryClean!');
      expect(html).toContain(
        'Please present this receipt at the counter when collecting your garments.',
      );
      expect(html).toContain('Printed on ');
    });

    it('renders partial handover and complete delivery status banners accurately', () => {
      const partialHtml = service.generateBillHtml({
        ...mockOrderData,
        status: OrderStatus.PROCESSING,
        items: [
          {
            ...mockOrderData.items[0],
            deliveredQuantity: 1,
          },
        ],
      });
      expect(partialHtml).toContain('PARTIAL HANDOVER IN PROGRESS');
      expect(partialHtml).toContain('1 of 2 pieces collected.');
      expect(partialHtml).toContain('(1 of 2 delivered)');

      const doneHtml = service.generateBillHtml({
        ...mockOrderData,
        status: OrderStatus.DELIVERED,
        amountDue: 0,
        deliveredAt: '2027-01-02T16:00:00.000Z',
        deliveredByName: 'Rider Bob',
      });
      expect(doneHtml).toContain('ORDER COMPLETELY DELIVERED');
      expect(doneHtml).toContain('Delivered by: Rider Bob');
    });
  });

  describe('renderPdfFromOrderData', () => {
    it('renders a styled A4 PDF via Playwright Chromium (not the plain-text fallback)', async () => {
      const buffer = await service.renderPdfFromOrderData(mockOrderData);
      expect(Buffer.isBuffer(buffer)).toBe(true);
      expect(buffer.subarray(0, 4).toString('utf-8')).toBe('%PDF');
      // Styled Chromium PDF with embedded PNG logo is vastly larger than the ~1.2 KB fallback PDF
      expect(buffer.length).toBeGreaterThan(15000);
      expect(mockPrisma.order.findUnique).not.toHaveBeenCalled();
    }, 30000);

    it('refuses to silently fall back to the simplified receipt when WHATSAPP_PROVIDER=meta and Chromium fails', async () => {
      process.env.WHATSAPP_PROVIDER = 'meta';
      const playwrightCore = await import('playwright-core');
      jest.spyOn(playwrightCore.chromium, 'launch').mockRejectedValueOnce(new Error('No chromium'));

      await expect(service.renderPdfFromOrderData(mockOrderData)).rejects.toThrow(
        /Invoice PDF rendering unavailable/,
      );
    });
  });

  describe('fetchOrderData', () => {
    it('fetches authoritative payments, adjustments, status, and delivery metadata', async () => {
      mockPrisma.order.findUnique.mockResolvedValue({
        id: 'order-123',
        orderNumber: 'ORD-000010',
        orderDate: new Date('2026-12-30T14:30:38.872Z'),
        systemDueDate: new Date('2027-01-02T14:30:38.872Z'),
        effectiveDueDate: new Date('2027-01-02T14:30:38.872Z'),
        status: OrderStatus.RECEIVED,
        pickupType: 'STORE_PICKUP',
        isExpress: false,
        expressDeliveryOption: null,
        expressSurcharge: 0,
        subtotal: 420,
        discountAmount: 20,
        taxAmount: 0,
        totalAmount: 400,
        amountPaid: 200,
        amountDue: 250,
        paymentStatus: 'PARTIAL',
        customer: { name: 'Samadhan Jadhav', customerCode: 'CUS-000013', phone: '9876543210' },
        createdBy: { name: 'Alice' },
        deliveredBy: null,
        store: { name: 'Charholi Branch', address: 'Main Street', phone: '123' },
        payments: [
          { id: 'p-1', mode: 'UPI', amount: 200, reference: 'REF-1', createdAt: new Date() },
        ],
        adjustments: [
          {
            id: 'a-1',
            type: 'REFUND',
            status: 'COMPLETED',
            amount: 50,
            reason: 'Adj',
            createdAt: new Date(),
          },
          {
            id: 'a-void',
            type: 'STORE_CREDIT',
            status: 'VOIDED',
            amount: 75,
            reason: 'Voided credit',
            createdAt: new Date(),
          },
        ],
        items: [
          {
            id: 'it-1',
            quantity: 2,
            unitPrice: 105,
            lineTotal: 210,
            itemStatus: 'READY',
            deliveredQuantity: 0,
            garmentCatalog: { name: 'Shirt' },
            serviceType: { name: 'Dry Clean' },
            physicalGarments: [],
          },
        ],
      });

      const result = await service.fetchOrderData('order-123', 'store-kp-001');
      expect(result).not.toBeNull();
      expect(result?.orderNumber).toBe('ORD-000010');
      expect(result?.refundAmount).toBe(50);
      expect(result?.storeCreditAmount).toBe(0);
      expect(result?.effectivePaid).toBe(150);
      expect(result?.payments).toHaveLength(1);
      expect(result?.adjustments).toHaveLength(1);
      expect(result?.status).toBe(OrderStatus.RECEIVED);
      expect(result?.items[0].garmentName).toBe('Shirt');
    });

    it('returns null if order does not exist', async () => {
      mockPrisma.order.findUnique.mockResolvedValue(null);
      const result = await service.fetchOrderData('order-unknown');
      expect(result).toBeNull();
    });
  });
});
