import '@testing-library/jest-dom';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { OrderDetailPage, previewTotalsOnGarmentCancel } from './OrderDetailPage';
import {
  OrderStatus,
  PaymentStatus,
  ItemStatus,
  PickupType,
  Role,
  ExpressDeliveryOption,
} from '@growfast/shared-types';

let mockRole: string = 'COUNTER';
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    token: 'mock-token',
    employee: { id: 'emp-1', name: 'John Doe', role: mockRole },
  }),
}));

const mockOrderWithPhysicalGarments = {
  id: 'order-101',
  orderNumber: 'ORD-101',
  storeId: 'store-1',
  customerId: 'cust-1',
  customerName: 'Alice Green',
  customerPhone: '9876543210',
  pickupType: PickupType.STORE_PICKUP,
  status: OrderStatus.PROCESSING,
  paymentStatus: PaymentStatus.PARTIAL,
  subtotal: 100,
  taxAmount: 5,
  totalAmount: 105,
  amountPaid: 50,
  amountDue: 55,
  payableAmount: 55,
  readyAmount: 50,
  remainingAmount: 55,
  collectedAmount: 0,
  items: [
    {
      id: 'item-1',
      orderId: 'order-101',
      garmentName: 'Shirt',
      serviceType: 'Dry Clean',
      unitPrice: 50,
      quantity: 2,
      lineTotal: 100,
      itemStatus: ItemStatus.PROCESSING,
      deliveredQuantity: 0,
      physicalGarments: [
        {
          id: 'garment-1',
          orderItemId: 'item-1',
          unitNumber: 1,
          tagId: 'GF-TAG-001',
          isReady: true,
          isCancelled: false,
          photos: [],
        },
        {
          id: 'garment-2',
          orderItemId: 'item-1',
          unitNumber: 2,
          tagId: 'GF-TAG-002',
          isReady: false,
          isCancelled: false,
          photos: [],
        },
      ],
    },
  ],
};

const mockOrderWithDeliveredItem = {
  ...mockOrderWithPhysicalGarments,
  id: 'order-102',
  items: [
    {
      ...mockOrderWithPhysicalGarments.items[0],
      id: 'item-2',
      deliveredQuantity: 1,
      physicalGarments: [
        {
          id: 'garment-3',
          orderItemId: 'item-2',
          unitNumber: 1,
          isReady: false,
          isCancelled: false,
          photos: [],
        },
      ],
    },
  ],
};

const mockOrderWithCancelledGarment = {
  ...mockOrderWithPhysicalGarments,
  id: 'order-103',
  items: [
    {
      ...mockOrderWithPhysicalGarments.items[0],
      id: 'item-3',
      quantity: 1,
      physicalGarments: [
        {
          id: 'garment-4',
          orderItemId: 'item-3',
          unitNumber: 1,
          isReady: false,
          isCancelled: true,
          photos: [],
        },
        {
          id: 'garment-5',
          orderItemId: 'item-3',
          unitNumber: 2,
          isReady: false,
          isCancelled: false,
          photos: [],
        },
      ],
    },
  ],
};

const mockOrderWithLegacyItem = {
  ...mockOrderWithPhysicalGarments,
  id: 'order-104',
  items: [
    {
      id: 'item-legacy',
      orderId: 'order-104',
      garmentName: 'Blanket',
      serviceType: 'Wash & Fold',
      unitPrice: 200,
      quantity: 1,
      lineTotal: 200,
      itemStatus: ItemStatus.PROCESSING,
      deliveredQuantity: 0,
      physicalGarments: [],
    },
  ],
};

const mockPaidOrder = {
  ...mockOrderWithPhysicalGarments,
  id: 'order-paid',
  amountPaid: 105,
  amountDue: 0,
  payableAmount: 0,
  paymentStatus: PaymentStatus.PAID,
  refundAmount: 0,
  storeCreditAmount: 0,
  effectivePaid: 105,
};

const mockOrderWithAdjustments = {
  ...mockOrderWithPhysicalGarments,
  id: 'order-adj',
  amountPaid: 150,
  totalAmount: 105,
  amountDue: 0,
  paymentStatus: PaymentStatus.PAID,
  refundAmount: 30,
  storeCreditAmount: 15,
  effectivePaid: 105,
  payments: [
    {
      id: 'p1',
      amount: 150,
      mode: 'UPI',
      reference: 'UPI-123',
      createdAt: '2026-09-01T10:00:00Z',
    },
  ],
  adjustments: [
    {
      id: 'adj-1',
      orderId: 'order-adj',
      type: 'REFUND',
      amount: 30,
      reason: 'Piece cancellation',
      status: 'COMPLETED',
      reference: null,
      createdByName: 'Alice',
      createdAt: '2026-09-01T12:00:00Z',
    },
    {
      id: 'adj-2',
      orderId: 'order-adj',
      type: 'STORE_CREDIT',
      amount: 15,
      reason: 'Courtesy credit',
      status: 'COMPLETED',
      reference: null,
      createdByName: 'Alice',
      createdAt: '2026-09-01T13:00:00Z',
    },
  ],
};

const mockOrderDeliveredFinal = {
  ...mockOrderWithPhysicalGarments,
  id: 'order-delivered-final',
  status: OrderStatus.DELIVERED,
  paymentStatus: PaymentStatus.PAID,
  amountDue: 0,
  deliveredAt: '2026-09-06T18:30:00Z',
  deliveredByName: 'Ramesh Patel',
  createdByName: 'Swapnil Gandhale',
  items: [
    {
      ...mockOrderWithPhysicalGarments.items[0],
      itemStatus: ItemStatus.DELIVERED,
      deliveredQuantity: 2,
      physicalGarments: [
        {
          id: 'garment-1',
          orderItemId: 'item-1',
          unitNumber: 1,
          isReady: true,
          isCancelled: false,
          isDelivered: true,
          deliveredAt: '2026-09-06T18:30:00Z',
          photos: [],
        },
        {
          id: 'garment-2',
          orderItemId: 'item-1',
          unitNumber: 2,
          isReady: true,
          isCancelled: false,
          isDelivered: true,
          deliveredAt: '2026-09-06T18:30:00Z',
          photos: [],
        },
      ],
    },
  ],
};

const mockHomeDeliveryOrder = {
  ...mockOrderWithPhysicalGarments,
  id: 'order-home-del',
  pickupType: PickupType.HOME_DELIVERY,
};

global.fetch = vi.fn();

describe('OrderDetailPage — Phase 3D Physical Garment Add/Cancel', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    (global.fetch as any).mockImplementation(async (url: string, opts?: any) => {
      if (opts?.method === 'POST') {
        return { ok: true, json: async () => ({ success: true }) };
      }
      if (opts?.method === 'PATCH' && url.includes('/cancel')) {
        return { ok: true, json: async () => ({ success: true }) };
      }
      if (url.includes('order-102')) {
        return {
          ok: true,
          json: async () => ({ success: true, data: mockOrderWithDeliveredItem }),
        };
      }
      if (url.includes('order-103')) {
        return {
          ok: true,
          json: async () => ({ success: true, data: mockOrderWithCancelledGarment }),
        };
      }
      if (url.includes('order-104')) {
        return { ok: true, json: async () => ({ success: true, data: mockOrderWithLegacyItem }) };
      }
      if (url.includes('order-paid')) {
        return { ok: true, json: async () => ({ success: true, data: mockPaidOrder }) };
      }
      if (url.includes('order-adj')) {
        return { ok: true, json: async () => ({ success: true, data: mockOrderWithAdjustments }) };
      }
      if (url.includes('order-delivered-final')) {
        return { ok: true, json: async () => ({ success: true, data: mockOrderDeliveredFinal }) };
      }
      if (url.includes('order-home-del')) {
        return { ok: true, json: async () => ({ success: true, data: mockHomeDeliveryOrder }) };
      }
      return {
        ok: true,
        json: async () => ({ success: true, data: mockOrderWithPhysicalGarments }),
      };
    });
  });

  const renderWithRouter = (orderId: string) => {
    return render(
      <MemoryRouter initialEntries={[`/orders/${orderId}`]}>
        <Routes>
          <Route path="/orders/:orderId" element={<OrderDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );
  };

  it('1. shows "+ Add Piece" button for items backed by physical garments with >=44px touch target', async () => {
    renderWithRouter('order-101');

    await waitFor(() => {
      expect(screen.getByText('+ Add Piece')).toBeInTheDocument();
    });

    const addBtn = screen.getByText('+ Add Piece');
    expect(addBtn.className).toContain('min-h-[44px]');
  });

  it('2 & 3. clicking "+ Add Piece" calls endpoint and refreshes order', async () => {
    let addPieceCalled = false;
    (global.fetch as any).mockImplementation(async (url: string, opts?: any) => {
      if (opts?.method === 'POST' && url.includes('/garments')) {
        addPieceCalled = true;
        return { ok: true, json: async () => ({ success: true }) };
      }
      if (addPieceCalled) {
        return {
          ok: true,
          json: async () => ({
            success: true,
            data: {
              ...mockOrderWithPhysicalGarments,
              items: [
                {
                  ...mockOrderWithPhysicalGarments.items[0],
                  quantity: 3,
                  physicalGarments: [
                    ...mockOrderWithPhysicalGarments.items[0].physicalGarments,
                    {
                      id: 'garment-3',
                      orderItemId: 'item-1',
                      unitNumber: 3,
                      isReady: false,
                      isCancelled: false,
                      photos: [],
                    },
                  ],
                },
              ],
            },
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({ success: true, data: mockOrderWithPhysicalGarments }),
      };
    });

    renderWithRouter('order-101');

    await waitFor(() => {
      expect(screen.getByText('+ Add Piece')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('+ Add Piece'));

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/api/orders/order-101/items/item-1/garments'),
        expect.objectContaining({ method: 'POST' }),
      );
    });

    await waitFor(() => {
      expect(screen.getByText('Garment #3')).toBeInTheDocument();
    });
  });

  it('4 & 5 & 6. Cancel Piece button appears only on unready garments; opens confirmation dialog', async () => {
    renderWithRouter('order-101');

    await waitFor(() => {
      expect(screen.getByText('Garment #1')).toBeInTheDocument();
      expect(screen.getByText('Garment #2')).toBeInTheDocument();
    });

    // Garment 1 is ready -> NO Cancel Piece button
    // Garment 2 is NOT ready -> Cancel Piece button exists with aria-label
    const cancelBtn = screen.getByRole('button', { name: /cancel garment #2/i });
    expect(cancelBtn).toBeInTheDocument();
    expect(cancelBtn.className).toContain('min-h-[44px]');

    // Click Cancel Piece -> Modal appears
    fireEvent.click(cancelBtn);

    await waitFor(() => {
      expect(screen.getByText('Cancel Garment #2')).toBeInTheDocument();
      expect(screen.getByText(/Are you sure you want to cancel/i)).toBeInTheDocument();
    });
  });

  it('7. Delivered item does NOT show Cancel Piece control', async () => {
    renderWithRouter('order-102');

    await waitFor(() => {
      expect(screen.getByText('Garment #1')).toBeInTheDocument();
    });

    expect(screen.queryByRole('button', { name: /cancel garment/i })).not.toBeInTheDocument();
  });

  it('5. Cancelled garment is displayed in disabled history state without toggle or cancel', async () => {
    renderWithRouter('order-103');

    await waitFor(() => {
      expect(screen.getAllByText('CANCELLED').length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText('Garment #1')).toBeInTheDocument();
      expect(screen.getByText('Piece Cancelled')).toBeInTheDocument();
    });

    // Cancelled garment cannot be cancelled again
    expect(screen.queryByRole('button', { name: /cancel garment #1/i })).not.toBeInTheDocument();
    // Uncancelled garment #2 can be cancelled
    expect(screen.getByRole('button', { name: /cancel garment #2/i })).toBeInTheDocument();
  });

  it('10. Backend error during cancellation is displayed cleanly in modal', async () => {
    (global.fetch as any).mockImplementation(async (url: string, opts?: any) => {
      if (opts?.method === 'PATCH' && url.includes('/cancel')) {
        return {
          ok: false,
          json: async () => ({
            message: 'Resulting total amount cannot be less than amount paid.',
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({ success: true, data: mockOrderWithPhysicalGarments }),
      };
    });

    renderWithRouter('order-101');

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /cancel garment #2/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /cancel garment #2/i }));

    await waitFor(() => {
      expect(screen.getByText('Cancel Garment #2')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Yes, Cancel Garment'));

    await waitFor(() => {
      expect(
        screen.getByText('Resulting total amount cannot be less than amount paid.'),
      ).toBeInTheDocument();
    });
  });

  it('11. Legacy item without physical garments does NOT show Add Piece or Cancel Piece controls', async () => {
    renderWithRouter('order-104');

    await waitFor(() => {
      expect(screen.getByText('Blanket')).toBeInTheDocument();
    });

    expect(screen.queryByText('+ Add Piece')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /cancel garment/i })).not.toBeInTheDocument();
  });

  describe('Phase 3E: Financial Adjustments & Overpayment Handling', () => {
    it('shows owner-only notice and disables confirm button when COUNTER cancels piece on overpaid order', async () => {
      mockRole = 'COUNTER';
      renderWithRouter('order-paid');

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /cancel garment #2/i })).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('button', { name: /cancel garment #2/i }));

      await waitFor(() => {
        expect(screen.getByText(/Financial Adjustment Required/i)).toBeInTheDocument();
        expect(
          screen.getByText(/Only a Store Owner can authorize refunds or store credit adjustments/i),
        ).toBeInTheDocument();
      });

      const confirmBtn = screen.getByRole('button', { name: 'Yes, Cancel Garment' });
      expect(confirmBtn).toBeDisabled();
    });

    it('allows OWNER to select refund adjustment, input reason, and submit cancellation', async () => {
      mockRole = 'OWNER';
      renderWithRouter('order-paid');

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /cancel garment #2/i })).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('button', { name: /cancel garment #2/i }));

      await waitFor(() => {
        expect(screen.getByText(/Financial Adjustment Required/i)).toBeInTheDocument();
        expect(screen.getByText(/Select Adjustment Type/i)).toBeInTheDocument();
      });

      const confirmBtn = screen.getByRole('button', { name: 'Yes, Cancel Garment' });
      expect(confirmBtn).toBeDisabled();

      const reasonInput = screen.getByPlaceholderText(/Garment #2 cancelled/i);
      fireEvent.change(reasonInput, { target: { value: 'Defective piece cancellation' } });

      expect(confirmBtn).not.toBeDisabled();
      fireEvent.click(confirmBtn);

      await waitFor(() => {
        expect(global.fetch).toHaveBeenCalledWith(
          expect.stringContaining('/garments/garment-2/cancel'),
          expect.objectContaining({
            method: 'PATCH',
            headers: expect.objectContaining({
              'Content-Type': 'application/json',
            }),
            body: expect.stringContaining('"type":"REFUND"'),
          }),
        );
      });
    });

    it('renders adjustments in Payment & Adjustment History and provides Financial Adjustment button for OWNER', async () => {
      mockRole = 'OWNER';
      renderWithRouter('order-adj');

      await waitFor(() => {
        expect(screen.getByText('Payment & Adjustment History')).toBeInTheDocument();
        expect(screen.getByText('Financial Adjustments')).toBeInTheDocument();
        expect(screen.getByText('Piece cancellation')).toBeInTheDocument();
        expect(screen.getByText('Courtesy credit')).toBeInTheDocument();
      });

      const headerAdjBtn = document.getElementById('header-financial-adjustment-btn');
      expect(headerAdjBtn).toBeInTheDocument();

      fireEvent.click(headerAdjBtn!);

      await waitFor(() => {
        expect(screen.getByText('Financial Adjustment')).toBeInTheDocument();
      });
    });
  });

  describe('OrderDetailPage — Phase 4D Counter Handover & Delivered States', () => {
    it('1 & 19. Pickup button appears when eligible garments exist for STORE_PICKUP and user has COUNTER role', async () => {
      mockRole = 'COUNTER';
      renderWithRouter('order-101');

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /Counter Handover/i })).toBeInTheDocument();
        expect(screen.getByText(/1 Ready/i)).toBeInTheDocument();
      });

      // Clicking opens modal
      fireEvent.click(screen.getByRole('button', { name: /Counter Handover/i }));
      await waitFor(() => {
        expect(screen.getByText(/Counter Handover — Order #ORD-101/i)).toBeInTheDocument();
      });
    });

    it('19. OWNER sees the Counter Handover button when eligible garments exist', async () => {
      mockRole = 'OWNER';
      renderWithRouter('order-101');

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /Counter Handover/i })).toBeInTheDocument();
      });
    });

    it('20. Unauthorized roles (MANAGER, DELIVERY) do NOT see an actionable Counter Handover button', async () => {
      mockRole = 'MANAGER';
      const { unmount } = renderWithRouter('order-101');

      await waitFor(() => {
        expect(screen.getByText('ORD-101')).toBeInTheDocument();
      });
      expect(screen.queryByRole('button', { name: /Counter Handover/i })).not.toBeInTheDocument();

      unmount();

      mockRole = 'DELIVERY';
      renderWithRouter('order-101');

      await waitFor(() => {
        expect(screen.getByText('ORD-101')).toBeInTheDocument();
      });
      expect(screen.queryByRole('button', { name: /Counter Handover/i })).not.toBeInTheDocument();
    });

    it('HOME_DELIVERY orders do not show the Counter Handover button', async () => {
      mockRole = 'COUNTER';
      renderWithRouter('order-home-del');

      await waitFor(() => {
        expect(screen.getByText('ORD-101')).toBeInTheDocument();
      });
      expect(screen.queryByRole('button', { name: /Counter Handover/i })).not.toBeInTheDocument();
    });

    it('Delivered order renders order-level delivered banner with timestamp, deliveredByName, and createdByName', async () => {
      mockRole = 'COUNTER';
      renderWithRouter('order-delivered-final');

      await waitFor(() => {
        expect(screen.getByText(/Order Completely Delivered/i)).toBeInTheDocument();
        expect(screen.getByText(/Created by: Swapnil Gandhale/i)).toBeInTheDocument();
        expect(screen.getByText(/Delivered on/i)).toBeInTheDocument();
        expect(screen.getByText(/Ramesh Patel/i)).toBeInTheDocument();
      });

      // When all are delivered, Counter Handover button does not show
      expect(screen.queryByRole('button', { name: /Counter Handover/i })).not.toBeInTheDocument();
    });

    it('Renders Created By in Customer Details card for non-delivered order, with honest missing data handling', async () => {
      mockRole = 'COUNTER';
      renderWithRouter('order-101');

      await waitFor(() => {
        expect(screen.getByText('ORD-101')).toBeInTheDocument();
      });

      // mockOrderWithPhysicalGarments does not have createdByName -> displays "Not recorded" honestly
      expect(screen.getByText('Not recorded')).toBeInTheDocument();
    });

    it('Delivered physical garments show DELIVERED badge and disabled state', async () => {
      mockRole = 'COUNTER';
      renderWithRouter('order-delivered-final');

      await waitFor(() => {
        expect(screen.getByText('ORD-101')).toBeInTheDocument();
      });

      await waitFor(() => {
        const deliveredBadges = screen.getAllByText('DELIVERED');
        expect(deliveredBadges.length).toBeGreaterThanOrEqual(1);
      });
    });

    it('Clicking Print Receipt opens Customer Receipt modal', async () => {
      mockRole = 'COUNTER';
      renderWithRouter('order-delivered-final');

      await waitFor(() => {
        expect(screen.getByText('ORD-101')).toBeInTheDocument();
      });

      const printBtn = screen.getByRole('button', { name: /Print Receipt/i });
      expect(printBtn).toBeInTheDocument();
      fireEvent.click(printBtn);

      await waitFor(() => {
        expect(screen.getByText('Customer Receipt')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Standard \(A4\)/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Thermal \(80mm\)/i })).toBeInTheDocument();
      });
    });

    it('renders first photo preview and photo badge for physical garments with captured photos', async () => {
      const orderWithPhotos = {
        ...mockOrderWithPhysicalGarments,
        items: [
          {
            ...mockOrderWithPhysicalGarments.items[0],
            physicalGarments: [
              {
                id: 'garment-1',
                orderItemId: 'item-1',
                unitNumber: 1,
                isReady: true,
                isCancelled: false,
                photos: [
                  {
                    id: 'p1',
                    url: 'https://img.test/front.jpg',
                    uploadedAt: '2026-09-01T10:00:00Z',
                  },
                  {
                    id: 'p2',
                    url: 'https://img.test/back.jpg',
                    uploadedAt: '2026-09-01T11:00:00Z',
                  },
                ],
              },
            ],
          },
        ],
      };

      (global.fetch as any).mockImplementation(async (url: string) => {
        if (url.includes('/api/orders/order-photos-test')) {
          return { ok: true, json: async () => ({ data: orderWithPhotos }) };
        }
        return { ok: true, json: async () => ({}) };
      });

      renderWithRouter('order-photos-test');

      await waitFor(() => {
        expect(screen.getByText('2 photos ✓')).toBeInTheDocument();
        // Only 1 preview image shown (the first photo by uploadedAt)
        const imgs = screen.getAllByRole('img', { name: /Garment #1 - Photo/i });
        expect(imgs).toHaveLength(1);
        expect(imgs[0]).toHaveAttribute('src', 'https://img.test/front.jpg');
        // +1 badge for remaining photos
        expect(screen.getByText('+1')).toBeInTheDocument();
        // View All button to access all photos
        expect(screen.getByText('View All')).toBeInTheDocument();
      });
    });

    it('21. Print Receipt button is available in header and opens OrderReceiptModal', async () => {
      (global.fetch as any).mockImplementation(async (url: string) => {
        if (url.includes('/api/orders/order-receipt-test')) {
          return { ok: true, json: async () => ({ data: mockOrderWithPhysicalGarments }) };
        }
        return { ok: true, json: async () => ({}) };
      });

      renderWithRouter('order-receipt-test');

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /print receipt/i })).toBeInTheDocument();
      });

      // Click Print Receipt in header
      fireEvent.click(screen.getByRole('button', { name: /print receipt/i }));

      // Receipt modal should open
      await waitFor(() => {
        expect(screen.getByText('Customer Receipt')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /standard \(a4\)/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /thermal \(80mm\)/i })).toBeInTheDocument();
      });
    });

    it('22. Receipt remains accessible after page refresh with authoritative order data', async () => {
      (global.fetch as any).mockImplementation(async (url: string) => {
        if (url.includes('/api/orders/order-refreshed-test')) {
          return {
            ok: true,
            json: async () => ({
              data: {
                ...mockOrderWithPhysicalGarments,
                id: 'order-refreshed-test',
                amountPaid: 105,
                amountDue: 0,
                paymentStatus: PaymentStatus.PAID,
              },
            }),
          };
        }
        return { ok: true, json: async () => ({}) };
      });

      // Render as if page was refreshed
      renderWithRouter('order-refreshed-test');

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /print receipt/i })).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('button', { name: /print receipt/i }));

      await waitFor(() => {
        expect(screen.getByText('Customer Receipt')).toBeInTheDocument();
        expect(screen.getAllByText('PAID').length).toBeGreaterThanOrEqual(1);
      });
    });
  });

  describe('Photo Preview — First Photo Per Garment', () => {
    const makeOrderWithPhotos = (
      photos: Array<{ id: string; url: string; uploadedAt: string }>,
    ) => ({
      ...mockOrderWithPhysicalGarments,
      id: 'order-photo-test',
      items: [
        {
          ...mockOrderWithPhysicalGarments.items[0],
          quantity: 1,
          physicalGarments: [
            {
              id: 'garment-photo-1',
              orderItemId: 'item-1',
              unitNumber: 1,
              isReady: false,
              isCancelled: false,
              photos,
            },
          ],
        },
      ],
    });

    it('23. Garment with 0 photos shows Add Photo button, no preview', async () => {
      const orderNoPhotos = makeOrderWithPhotos([]);
      (global.fetch as any).mockImplementation(async () => ({
        ok: true,
        json: async () => ({ success: true, data: orderNoPhotos }),
      }));

      renderWithRouter('order-photo-test');

      await waitFor(() => {
        expect(screen.getByText('Add Photo')).toBeInTheDocument();
      });

      // No photo count badge
      expect(screen.queryByText(/photo.*✓/)).not.toBeInTheDocument();
      // No View All
      expect(screen.queryByText('View All')).not.toBeInTheDocument();
    });

    it('24. Garment with 1 photo shows single preview, no +N badge, no View All', async () => {
      const orderOnePhoto = makeOrderWithPhotos([
        {
          id: 'photo-a',
          url: 'https://r2.example.com/photo-a.jpg',
          uploadedAt: '2026-09-01T10:00:00Z',
        },
      ]);
      (global.fetch as any).mockImplementation(async () => ({
        ok: true,
        json: async () => ({ success: true, data: orderOnePhoto }),
      }));

      renderWithRouter('order-photo-test');

      await waitFor(() => {
        expect(screen.getByAltText('Garment #1 - Photo 1')).toBeInTheDocument();
      });

      // Shows "1 photo ✓"
      expect(screen.getByText(/1 photo ✓/)).toBeInTheDocument();
      // No "+N" badge (only one photo)
      expect(screen.queryByText(/^\+\d+$/)).not.toBeInTheDocument();
      // No "View All" button (only one photo)
      expect(screen.queryByText('View All')).not.toBeInTheDocument();
    });

    it('25. Garment with 2 photos shows first as preview, +1 badge, and View All', async () => {
      const orderTwoPhotos = makeOrderWithPhotos([
        {
          id: 'photo-b',
          url: 'https://r2.example.com/photo-b.jpg',
          uploadedAt: '2026-09-01T11:00:00Z',
        },
        {
          id: 'photo-a',
          url: 'https://r2.example.com/photo-a.jpg',
          uploadedAt: '2026-09-01T10:00:00Z',
        },
      ]);
      (global.fetch as any).mockImplementation(async () => ({
        ok: true,
        json: async () => ({ success: true, data: orderTwoPhotos }),
      }));

      renderWithRouter('order-photo-test');

      await waitFor(() => {
        // First photo by uploadedAt is photo-a
        expect(screen.getByAltText('Garment #1 - Photo 1')).toBeInTheDocument();
      });

      const previewImg = screen.getByAltText('Garment #1 - Photo 1');
      expect(previewImg).toHaveAttribute('src', 'https://r2.example.com/photo-a.jpg');

      // Shows "2 photos ✓"
      expect(screen.getByText(/2 photos ✓/)).toBeInTheDocument();
      // Shows "+1" badge
      expect(screen.getByText('+1')).toBeInTheDocument();
      // Shows "View All" button
      expect(screen.getByText('View All')).toBeInTheDocument();
    });

    it('26. Garment with 5+ photos shows first as preview with +4 badge', async () => {
      const photos = Array.from({ length: 5 }, (_, i) => ({
        id: `photo-${i}`,
        url: `https://r2.example.com/photo-${i}.jpg`,
        uploadedAt: `2026-09-01T1${i}:00:00Z`,
      }));
      const orderFivePhotos = makeOrderWithPhotos(photos);
      (global.fetch as any).mockImplementation(async () => ({
        ok: true,
        json: async () => ({ success: true, data: orderFivePhotos }),
      }));

      renderWithRouter('order-photo-test');

      await waitFor(() => {
        expect(screen.getByAltText('Garment #1 - Photo 1')).toBeInTheDocument();
      });

      // First photo is photo-0 (earliest by uploadedAt)
      expect(screen.getByAltText('Garment #1 - Photo 1')).toHaveAttribute(
        'src',
        'https://r2.example.com/photo-0.jpg',
      );

      // Shows "5 photos ✓"
      expect(screen.getByText(/5 photos ✓/)).toBeInTheDocument();
      // Shows "+4" badge
      expect(screen.getByText('+4')).toBeInTheDocument();
      // Shows "View All" button
      expect(screen.getByText('View All')).toBeInTheDocument();
    });

    it('27. Clicking preview opens gallery with all photos and nav controls', async () => {
      const photos = [
        {
          id: 'photo-first',
          url: 'https://r2.example.com/photo-first.jpg',
          uploadedAt: '2026-09-01T10:00:00Z',
        },
        {
          id: 'photo-second',
          url: 'https://r2.example.com/photo-second.jpg',
          uploadedAt: '2026-09-01T11:00:00Z',
        },
        {
          id: 'photo-third',
          url: 'https://r2.example.com/photo-third.jpg',
          uploadedAt: '2026-09-01T12:00:00Z',
        },
      ];
      const orderThreePhotos = makeOrderWithPhotos(photos);
      (global.fetch as any).mockImplementation(async () => ({
        ok: true,
        json: async () => ({ success: true, data: orderThreePhotos }),
      }));

      renderWithRouter('order-photo-test');

      await waitFor(() => {
        expect(screen.getByAltText('Garment #1 - Photo 1')).toBeInTheDocument();
      });

      // Click "View All" to open gallery
      fireEvent.click(screen.getByRole('button', { name: /view all 3 photos/i }));

      await waitFor(() => {
        // Gallery shows "Photo 1 of 3"
        expect(screen.getByText(/Photo 1 of 3/)).toBeInTheDocument();
        // Has navigation controls
        expect(screen.getByRole('button', { name: /next photo/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /previous photo/i })).toBeInTheDocument();
      });

      // Click Next
      fireEvent.click(screen.getByRole('button', { name: /next photo/i }));

      await waitFor(() => {
        expect(screen.getByText(/Photo 2 of 3/)).toBeInTheDocument();
      });

      // Click Next again
      fireEvent.click(screen.getByRole('button', { name: /next photo/i }));

      await waitFor(() => {
        expect(screen.getByText(/Photo 3 of 3/)).toBeInTheDocument();
      });

      // Click Previous
      fireEvent.click(screen.getByRole('button', { name: /previous photo/i }));

      await waitFor(() => {
        expect(screen.getByText(/Photo 2 of 3/)).toBeInTheDocument();
      });

      // Has thumbnail strip with 3 thumbnails
      const thumbnails = screen.getAllByRole('button', { name: /go to photo/i });
      expect(thumbnails).toHaveLength(3);

      // Click Close button
      fireEvent.click(screen.getByRole('button', { name: /close photo preview/i }));

      await waitFor(() => {
        expect(screen.queryByText(/Photo \d+ of 3/)).not.toBeInTheDocument();
      });
    });

    it('28. Clicking the preview photo directly opens the photo gallery', async () => {
      const photos = [
        {
          id: 'photo-alpha',
          url: 'https://r2.example.com/photo-alpha.jpg',
          uploadedAt: '2026-09-01T10:00:00Z',
        },
        {
          id: 'photo-beta',
          url: 'https://r2.example.com/photo-beta.jpg',
          uploadedAt: '2026-09-01T11:00:00Z',
        },
      ];
      const orderTwo = makeOrderWithPhotos(photos);
      (global.fetch as any).mockImplementation(async () => ({
        ok: true,
        json: async () => ({ success: true, data: orderTwo }),
      }));

      renderWithRouter('order-photo-test');

      await waitFor(() => {
        expect(screen.getByAltText('Garment #1 - Photo 1')).toBeInTheDocument();
      });

      // Click the preview image directly
      fireEvent.click(screen.getByAltText('Garment #1 - Photo 1'));

      await waitFor(() => {
        expect(screen.getByText(/Photo 1 of 2/)).toBeInTheDocument();
      });

      // Verify both the card preview and gallery lightbox show the first photo
      const imgs = screen.getAllByAltText('Garment #1 - Photo 1');
      expect(imgs).toHaveLength(2);
      expect(screen.getByRole('dialog', { name: /photo gallery/i })).toBeInTheDocument();
    });
  });

  describe('Phase T1: Tag System Foundation - Order Detail Piece & Tag Display', () => {
    it('renders piece positions (e.g. Piece 1/2, Piece 2/2) and tag badges (Tag: GF-TAG-001)', async () => {
      (global.fetch as any).mockImplementation(async () => ({
        ok: true,
        json: async () => ({ success: true, data: mockOrderWithPhysicalGarments }),
      }));

      renderWithRouter('order-101');

      await waitFor(() => {
        expect(screen.getAllByText('Shirt').length).toBeGreaterThanOrEqual(1);
        expect(screen.getAllByText(/Piece 1\/2/).length).toBeGreaterThanOrEqual(1);
        expect(screen.getAllByText(/Piece 2\/2/).length).toBeGreaterThanOrEqual(1);
        expect(screen.getByText('Tag: GF-TAG-001')).toBeInTheDocument();
        expect(screen.getByText('Tag: GF-TAG-002')).toBeInTheDocument();
      });
    });

    it('preserves piece position and tag badge on cancelled physical garments', async () => {
      (global.fetch as any).mockImplementation(async () => ({
        ok: true,
        json: async () => ({
          success: true,
          data: {
            ...mockOrderWithCancelledGarment,
            items: [
              {
                ...mockOrderWithCancelledGarment.items[0],
                physicalGarments: [
                  {
                    id: 'garment-c1',
                    orderItemId: 'item-3',
                    unitNumber: 1,
                    tagId: 'GF-TAG-CANCELLED',
                    isReady: false,
                    isCancelled: true,
                    photos: [],
                  },
                ],
              },
            ],
          },
        }),
      }));

      renderWithRouter('order-103');

      await waitFor(() => {
        expect(screen.getAllByText('Shirt').length).toBeGreaterThanOrEqual(1);
        expect(screen.getAllByText(/Piece 1\/1/).length).toBeGreaterThanOrEqual(1);
        expect(screen.getByText('Tag: GF-TAG-CANCELLED')).toBeInTheDocument();
        expect(screen.getAllByText('CANCELLED').length).toBeGreaterThanOrEqual(1);
      });
    });
  });

  describe('Flat-Charge Express Snapshot Refund Preview Compatibility', () => {
    it('preserves flat Express charge snapshot on garment cancellation preview instead of reverse-calculating a percentage', () => {
      const flatSnapshotOrder = {
        isExpress: true,
        expressDeliveryOption: ExpressDeliveryOption.SAME_DAY,
        expressSurcharge: 100,
        expressChargeSnapshot: 100,
        subtotal: 200,
      };

      // Cancelling 1 of 2 items leaves 1 × ₹100 garment subtotal; snapshot ₹100 stays ₹100 (total ₹200, NOT ₹150)
      const afterCancel = previewTotalsOnGarmentCancel(flatSnapshotOrder, [
        { quantity: 1, unitPrice: 100 },
      ]);
      expect(afterCancel.subtotal).toBe(100);
      expect(afterCancel.expressSurcharge).toBe(100);
      expect(afterCancel.totalAmount).toBe(200);
    });

    it('keeps legacy pre-migration historical Express calculation compatible when expressChargeSnapshot is null', () => {
      const legacyOrder = {
        isExpress: true,
        expressDeliveryOption: ExpressDeliveryOption.NEXT_DAY_EVENING,
        expressSurcharge: 100,
        expressChargeSnapshot: null,
        subtotal: 200,
      };

      const afterCancel = previewTotalsOnGarmentCancel(legacyOrder, [
        { quantity: 1, unitPrice: 100 },
      ]);
      expect(afterCancel.subtotal).toBe(100);
      expect(afterCancel.expressSurcharge).toBe(50);
      expect(afterCancel.totalAmount).toBe(150);
    });
  });
});
