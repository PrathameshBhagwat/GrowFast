import '@testing-library/jest-dom';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { DeliveryPage } from './DeliveryPage';
import { DeliveryStatus, ItemStatus, OrderStatus, Role } from '@growfast/shared-types';
import { fetchDeliveries } from '../services/delivery.api';

const mockNavigate = vi.fn();

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    token: 'mock-token',
    employee: {
      id: 'emp-1',
      name: 'Test Staff',
      role: Role.COUNTER,
      storeId: 'store-1',
    },
    logout: vi.fn(),
  }),
}));

vi.mock('../services/delivery.api', () => ({
  fetchDeliveries: vi.fn().mockResolvedValue([]),
  updateDeliveryStatus: vi.fn().mockResolvedValue({}),
  completeDelivery: vi.fn().mockResolvedValue({}),
}));

describe('DeliveryPage Back Button & Navigation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders consistent back button matching Owner Settings styling', async () => {
    render(
      <MemoryRouter initialEntries={['/deliveries']}>
        <DeliveryPage />
      </MemoryRouter>,
    );

    const backBtn = screen.getByRole('button', { name: /back to dashboard/i });
    expect(backBtn).toBeInTheDocument();
    expect(backBtn).toHaveAttribute('id', 'delivery-back-btn');

    // Matches exact styling of Owner Settings back button
    expect(backBtn).toHaveStyle({
      width: '36px',
      height: '36px',
      borderRadius: '10px',
    });

    // Contains ArrowLeft icon and touch target classes
    expect(backBtn.className).toContain('hover:text-[var(--text-primary)]');
    expect(backBtn.className).toContain('before:absolute');
  });

  it('navigates to Dashboard ("/") when clicked', async () => {
    render(
      <MemoryRouter initialEntries={['/deliveries']}>
        <DeliveryPage />
      </MemoryRouter>,
    );

    const backBtn = screen.getByRole('button', { name: /back to dashboard/i });
    fireEvent.click(backBtn);

    expect(mockNavigate).toHaveBeenCalledWith('/');
  });

  it('positions the back button to the left of the Delivery Management heading', async () => {
    render(
      <MemoryRouter initialEntries={['/deliveries']}>
        <DeliveryPage />
      </MemoryRouter>,
    );

    const backBtn = screen.getByRole('button', { name: /back to dashboard/i });
    const heading = screen.getByRole('heading', { level: 1, name: /delivery management/i });

    expect(backBtn).toBeInTheDocument();
    expect(heading).toBeInTheDocument();

    // Verify ordering in DOM: backBtn comes before heading inside header
    expect(backBtn.compareDocumentPosition(heading)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('displays CANCELLED deliveries as read-only without delivery actions or failure labels', async () => {
    vi.mocked(fetchDeliveries).mockResolvedValueOnce([
      {
        id: 'del-canc-1',
        orderId: 'ord-canc-1',
        orderNumber: 'ORD-2026-9991',
        orderStatus: OrderStatus.CANCELLED,
        customerName: 'Neha Verma',
        address: '10 Linking Road, Bandra',
        riderId: null,
        riderName: null,
        status: DeliveryStatus.CANCELLED,
        scheduledAt: null,
        completedAt: null,
        proofPhotoUrl: null,
        notes: 'Order cancelled: Customer request',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ]);

    render(
      <MemoryRouter initialEntries={['/deliveries']}>
        <DeliveryPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('ORD-2026-9991')).toBeInTheDocument();
    });

    expect(
      screen.getByText(/delivery cancelled because the order was cancelled/i),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /start delivery/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /mark delivered/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'CANCELLED' })).toBeInTheDocument();
  });

  it('excludes cancelled items and uses resolved active quantities inside the completion modal', async () => {
    vi.mocked(fetchDeliveries).mockResolvedValueOnce([
      {
        id: 'del-mixed-1',
        orderId: 'ord-mixed-1',
        orderNumber: 'ORD-2026-9992',
        orderStatus: OrderStatus.OUT_FOR_DELIVERY,
        customerName: 'Rohan Mehta',
        address: '21 Marine Drive',
        riderId: 'emp-1',
        riderName: 'Test Staff',
        status: DeliveryStatus.IN_TRANSIT,
        scheduledAt: new Date().toISOString(),
        completedAt: null,
        proofPhotoUrl: null,
        notes: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        items: [
          {
            id: 'item-canc',
            garmentName: 'Cancelled Scarf',
            garmentCategory: 'WOMEN' as any,
            serviceType: 'DRY_CLEAN' as any,
            quantity: 2,
            originalQuantity: 2,
            cancelledQuantity: 2,
            activeQuantity: 0,
            remainingCancellableQuantity: 0,
            unitPrice: 100,
            lineTotal: 0,
            colorTags: [],
            defectNotes: null,
            itemStatus: ItemStatus.CANCELLED,
            deliveredQuantity: 0,
            itemDueDate: null,
          },
          {
            id: 'item-legacy-mixed',
            garmentName: 'Kurta Set',
            garmentCategory: 'MEN' as any,
            serviceType: 'WASH_IRON' as any,
            quantity: 5,
            originalQuantity: null,
            cancelledQuantity: 1,
            activeQuantity: 4,
            remainingCancellableQuantity: 2,
            unitPrice: 150,
            lineTotal: 600,
            colorTags: [],
            defectNotes: null,
            itemStatus: ItemStatus.READY,
            deliveredQuantity: 2,
            itemDueDate: null,
            physicalGarments: [
              {
                id: 'pg-1',
                orderItemId: 'item-legacy-mixed',
                unitNumber: 1,
                isReady: true,
                isDelivered: true,
                isCancelled: false,
                createdAt: '',
                updatedAt: '',
              },
              {
                id: 'pg-2',
                orderItemId: 'item-legacy-mixed',
                unitNumber: 2,
                isReady: true,
                isDelivered: true,
                isCancelled: false,
                createdAt: '',
                updatedAt: '',
              },
              {
                id: 'pg-3',
                orderItemId: 'item-legacy-mixed',
                unitNumber: 3,
                isReady: true,
                isDelivered: false,
                isCancelled: false,
                createdAt: '',
                updatedAt: '',
              },
              {
                id: 'pg-4',
                orderItemId: 'item-legacy-mixed',
                unitNumber: 4,
                isReady: true,
                isDelivered: false,
                isCancelled: false,
                createdAt: '',
                updatedAt: '',
              },
              {
                id: 'pg-5',
                orderItemId: 'item-legacy-mixed',
                unitNumber: 5,
                isReady: false,
                isCancelled: true,
                isDelivered: false,
                createdAt: '',
                updatedAt: '',
              },
            ],
          },
        ],
      },
    ]);

    render(
      <MemoryRouter initialEntries={['/deliveries']}>
        <DeliveryPage />
      </MemoryRouter>,
    );

    const markBtn = await screen.findByRole('button', { name: /mark delivered/i });
    fireEvent.click(markBtn);

    expect(screen.getByText('Kurta Set')).toBeInTheDocument();
    expect(screen.queryByText('Cancelled Scarf')).not.toBeInTheDocument();
    expect(screen.getByText(/Original qty not recorded/i)).toBeInTheDocument();

    const qtyInput = screen.getByRole('spinbutton') as HTMLInputElement;
    expect(qtyInput.value).toBe('2');
    expect(qtyInput.max).toBe('2');
  });
});
