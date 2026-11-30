import '@testing-library/jest-dom';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { HomePage } from './HomePage';
import { OrderStatus, PickupType, MembershipTier } from '@growfast/shared-types';

let mockEmployee = {
  id: 'emp-counter-001',
  name: 'Anita Desai',
  role: 'COUNTER',
  storeId: 'store-pune-001',
  storeName: 'Pune Main Store',
};

const mockLogout = vi.fn();

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    token: 'mock-jwt-token',
    employee: mockEmployee,
    logout: mockLogout,
  }),
}));

global.fetch = vi.fn();

const mockDueOrders = [
  {
    id: 'ord-1024',
    orderNumber: 'ORD-1024',
    customerId: 'cust-001',
    customerName: 'Rahul Patil',
    customerPhone: '+919876543210',
    orderDate: '2026-10-07T10:00:00.000Z',
    effectiveDueDate: '2026-10-07T17:30:00.000Z',
    isExpress: false,
    priority: 'STANDARD',
    status: OrderStatus.READY,
    subtotal: 500,
    discountAmount: 0,
    taxAmount: 90,
    totalAmount: 590,
    amountPaid: 240,
    amountDue: 350,
    paymentStatus: 'PARTIAL',
    pickupType: PickupType.HOME_DELIVERY,
    itemCount: 4,
    readyAmount: 590,
    remainingAmount: 0,
  },
  {
    id: 'ord-1025',
    orderNumber: 'ORD-1025',
    customerId: 'cust-002',
    customerName: 'Amit Sharma',
    customerPhone: '+919811122334',
    orderDate: '2026-10-07T11:00:00.000Z',
    effectiveDueDate: '2026-10-07T19:00:00.000Z',
    isExpress: true,
    priority: 'EXPRESS',
    status: OrderStatus.PROCESSING,
    subtotal: 300,
    discountAmount: 0,
    taxAmount: 54,
    totalAmount: 354,
    amountPaid: 354,
    amountDue: 0,
    paymentStatus: 'PAID',
    pickupType: PickupType.STORE_PICKUP,
    itemCount: 2,
    readyAmount: 0,
    remainingAmount: 354,
  },
];

const mockCustomers = [
  {
    id: 'cust-001',
    name: 'Rahul Patil',
    phone: '+919876543210',
    email: 'rahul.patil@example.com',
    address: 'Flat 402, Baner Road, Pune',
    pincode: '411045',
    membership: MembershipTier.GOLD,
    discountPercent: 10,
  },
];

const renderHomePage = () => {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route
          path="/orders/:id"
          element={<div data-testid="order-detail-page">Order Detail Target</div>}
        />
        <Route
          path="/orders/new"
          element={<div data-testid="new-order-page">New Order Target</div>}
        />
        <Route
          path="/customers/:id"
          element={<div data-testid="customer-profile-page">Customer Profile Target</div>}
        />
      </Routes>
    </MemoryRouter>,
  );
};

describe('HomePage Component', () => {
  beforeEach(() => {
    vi.resetAllMocks();

    (global.fetch as any).mockImplementation(async (url: string) => {
      if (url.includes('countOnly=true')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, count: 2 }),
        };
      }
      if (url.includes('/orders/due-today')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            data: mockDueOrders,
            total: 2,
          }),
        };
      }
      if (url.includes('/customers/search')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            data: mockCustomers,
            total: 1,
            page: 1,
            pageSize: 10,
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, data: [] }),
      };
    });
  });

  it('1. Initial Load: does NOT automatically display customer list or due orders list', async () => {
    renderHomePage();

    // Initial heading and structure are present
    expect(screen.getByText('Search Customer / Invoice')).toBeInTheDocument();
    expect(screen.getByText("Today's Due Orders")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /add new customer/i })).toBeInTheDocument();

    // Customer search results must NOT be in the document initially
    expect(screen.queryByText('Rahul Patil')).not.toBeInTheDocument();
    expect(screen.queryByText('GOLD TIER')).not.toBeInTheDocument();

    // Due orders list must NOT be rendered initially
    expect(screen.queryByText('#ORD-1024')).not.toBeInTheDocument();
    expect(screen.queryByText('#ORD-1025')).not.toBeInTheDocument();
    expect(screen.queryByText("Loading today's due orders...")).not.toBeInTheDocument();

    // The primary action button is clearly visible
    const viewDueOrdersBtn = screen.getByRole('button', { name: /view today's due orders/i });
    expect(viewDueOrdersBtn).toBeInTheDocument();
  });

  it('2. Clicking "View Today\'s Due Orders" loads orders and displays them cleanly', async () => {
    renderHomePage();

    const viewDueOrdersBtn = screen.getByRole('button', { name: /view today's due orders/i });
    fireEvent.click(viewDueOrdersBtn);

    // Order items become visible after fetch
    await waitFor(() => {
      expect(screen.getByText('#ORD-1024')).toBeInTheDocument();
      expect(screen.getByText('#ORD-1025')).toBeInTheDocument();
    });

    // Check operational details
    expect(screen.getByText('Home Delivery')).toBeInTheDocument();
    expect(screen.getByText('Store Pickup')).toBeInTheDocument();
    expect(screen.getByText('READY')).toBeInTheDocument();
    expect(screen.getByText('Processing · Not Ready')).toBeInTheDocument();
    expect(screen.getByText('Balance: ₹350')).toBeInTheDocument();
    expect(screen.getByText('Paid')).toBeInTheDocument();
  });

  it('3. Clicking "View Order" on a due order navigates to /orders/:id', async () => {
    renderHomePage();

    fireEvent.click(screen.getByRole('button', { name: /view today's due orders/i }));

    await waitFor(() => {
      expect(screen.getByText('#ORD-1024')).toBeInTheDocument();
    });

    const viewOrderBtn = screen.getByRole('button', { name: /view order ord-1024/i });
    fireEvent.click(viewOrderBtn);

    await waitFor(() => {
      expect(screen.getByTestId('order-detail-page')).toBeInTheDocument();
    });
  });

  it('4. Empty State: displays friendly caught-up message when no orders are due', async () => {
    (global.fetch as any).mockImplementation(async (url: string) => {
      if (url.includes('/orders/due-today')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: [], total: 0 }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, data: [] }),
      };
    });

    renderHomePage();

    fireEvent.click(screen.getByRole('button', { name: /view today's due orders/i }));

    await waitFor(() => {
      expect(screen.getByText('No orders are due today.')).toBeInTheDocument();
      expect(screen.getByText("You're all caught up.")).toBeInTheDocument();
    });
  });

  it('5. Error State: displays error and allows retry when fetch fails', async () => {
    let shouldFail = true;
    (global.fetch as any).mockImplementation(async (url: string) => {
      if (url.includes('countOnly=true')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, count: 0 }),
        };
      }
      if (url.includes('/orders/due-today')) {
        if (shouldFail) {
          return {
            ok: false,
            status: 400,
            json: async () => ({ message: 'Unable to connect to database' }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: mockDueOrders, total: 2 }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, data: [] }),
      };
    });

    renderHomePage();

    fireEvent.click(screen.getByRole('button', { name: /view today's due orders/i }));

    await waitFor(() => {
      expect(screen.getByText("Unable to load today's due orders.")).toBeInTheDocument();
      expect(screen.getByText('Unable to connect to database')).toBeInTheDocument();
    });

    // Retry
    shouldFail = false;
    const retryBtn = screen.getByText(/try again/i);
    fireEvent.click(retryBtn);

    await waitFor(() => {
      expect(screen.getByText('#ORD-1024')).toBeInTheDocument();
    });
  });

  it('6. Customer Search: typing a query searches and displays customer results', async () => {
    renderHomePage();

    const searchInput = screen.getByLabelText(/search customer or invoice/i);
    fireEvent.change(searchInput, { target: { value: 'Rahul' } });

    await waitFor(
      () => {
        expect(screen.getByText('Rahul Patil')).toBeInTheDocument();
        expect(screen.getByText('GOLD TIER')).toBeInTheDocument();
        expect(screen.getByText('+919876543210')).toBeInTheDocument();
      },
      { timeout: 3000 },
    );
  });

  it('7. Selecting a searched customer displays order intake action seam', async () => {
    renderHomePage();

    const searchInput = screen.getByLabelText(/search customer or invoice/i);
    fireEvent.change(searchInput, { target: { value: 'Rahul' } });

    await waitFor(
      () => {
        expect(screen.getByText('Rahul Patil')).toBeInTheDocument();
      },
      { timeout: 3000 },
    );

    fireEvent.click(screen.getByText('Rahul Patil'));

    expect(screen.getByText(/active customer/i)).toBeInTheDocument();
    const newOrderBtn = screen.getByRole('button', { name: /create order for customer/i });
    expect(newOrderBtn).toBeInTheDocument();

    fireEvent.click(newOrderBtn);
    await waitFor(() => {
      expect(screen.getByTestId('new-order-page')).toBeInTheDocument();
    });
  });

  it('8. Add New Customer button opens creation modal', async () => {
    renderHomePage();

    const addCustomerBtn = screen.getByRole('button', { name: /add new customer/i });
    fireEvent.click(addCustomerBtn);

    // Modal opens
    await waitFor(() => {
      expect(screen.getByText('Create New Customer')).toBeInTheDocument();
    });
  });

  it('9. All primary action controls satisfy >= 44px touch targets', () => {
    renderHomePage();

    const addCustomerBtn = screen.getByRole('button', { name: /add new customer/i });
    const viewDueOrdersBtn = screen.getByRole('button', { name: /view today's due orders/i });

    expect(addCustomerBtn).toHaveStyle({ minHeight: '44px' });
    expect(viewDueOrdersBtn).toHaveStyle({ minHeight: '44px' });
  });

  it('10. Find / Edit Order button opens modal and navigates to order details on submit', async () => {
    (global.fetch as any).mockImplementation(async (url: string) => {
      if (url.includes('/orders/ord-1024')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: 'ord-1024', orderNumber: 'ORD-1024' }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, count: 0, data: [] }),
      };
    });

    renderHomePage();

    const findEditBtn = screen.getAllByRole('button', { name: /find \/ edit order/i })[0];
    fireEvent.click(findEditBtn);

    await waitFor(() => {
      expect(screen.getByLabelText(/order id or order number/i)).toBeInTheDocument();
    });

    const input = screen.getByLabelText(/order id or order number/i);
    fireEvent.change(input, { target: { value: 'ord-1024' } });

    const submitBtn = screen.getByRole('button', { name: /find & open order/i });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(screen.getByTestId('order-detail-page')).toBeInTheDocument();
    });
  });

  it('11. Owner Settings dropdown contains Reports item that navigates to /reports/daily-orders', async () => {
    mockEmployee = {
      id: 'emp-owner-001',
      name: 'Prathamesh Bhagwat',
      role: 'OWNER',
      storeId: 'store-pune-001',
      storeName: 'Pune Main Store',
    };

    (global.fetch as any).mockImplementation(async () => {
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, count: 0, data: [] }),
      };
    });

    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route
            path="/reports/daily-orders"
            element={<div data-testid="reports-daily-orders-page">Reports Page</div>}
          />
        </Routes>
      </MemoryRouter>,
    );

    const ownerSettingsBtn = screen.getByRole('button', { name: /owner settings/i });
    expect(ownerSettingsBtn).toBeInTheDocument();
    fireEvent.click(ownerSettingsBtn);

    const reportsMenuItem = await screen.findByRole('button', { name: /reports/i });
    expect(reportsMenuItem).toBeInTheDocument();
    fireEvent.click(reportsMenuItem);

    await waitFor(() => {
      expect(screen.getByTestId('reports-daily-orders-page')).toBeInTheDocument();
    });
  });

  it('11b. Owner Settings dropdown contains Catalog item that navigates to /owner/settings?tab=catalog for OWNER', async () => {
    mockEmployee = {
      id: 'emp-owner-001',
      name: 'Prathamesh Bhagwat',
      role: 'OWNER',
      storeId: 'store-pune-001',
      storeName: 'Pune Main Store',
    };

    (global.fetch as any).mockImplementation(async () => {
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, count: 0, data: [] }),
      };
    });

    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route
            path="/owner/settings"
            element={<div data-testid="owner-settings-page">Owner Settings Page</div>}
          />
        </Routes>
      </MemoryRouter>,
    );

    const ownerSettingsBtn = screen.getByRole('button', { name: /owner settings/i });
    expect(ownerSettingsBtn).toBeInTheDocument();
    fireEvent.click(ownerSettingsBtn);

    const catalogMenuItem = await screen.findByRole('button', { name: /catalog/i });
    expect(catalogMenuItem).toBeInTheDocument();
    fireEvent.click(catalogMenuItem);

    await waitFor(() => {
      expect(screen.getByTestId('owner-settings-page')).toBeInTheDocument();
    });
  });

  it('11c. Employee roles (COUNTER, MANAGER, DELIVERY) do not see Catalog navigation anywhere on HomePage', async () => {
    (global.fetch as any).mockImplementation(async () => {
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, count: 0, data: [] }),
      };
    });

    for (const role of ['COUNTER', 'MANAGER', 'DELIVERY']) {
      mockEmployee = {
        id: `emp-${role.toLowerCase()}-001`,
        name: 'Staff Test',
        role,
        storeId: 'store-pune-001',
        storeName: 'Pune Main Store',
      };

      const { unmount } = render(
        <MemoryRouter initialEntries={['/']}>
          <HomePage />
        </MemoryRouter>,
      );

      // Employee must NOT see Owner Settings button
      expect(screen.queryByRole('button', { name: /owner settings/i })).not.toBeInTheDocument();
      // Employee must NOT see any standalone Garment Catalog button
      expect(screen.queryByRole('button', { name: /garment catalog/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^catalog$/i })).not.toBeInTheDocument();

      unmount();
    }
  });

  it('12. Multi-Branch: Header displays OWNER active operating branch accurately', async () => {
    mockEmployee = {
      id: 'emp-owner-001',
      name: 'Amit Jangam',
      role: 'OWNER',
      storeId: 'store-kp-001',
      storeName: 'Charholi Branch',
    };

    renderHomePage();

    await waitFor(() => {
      expect(
        screen.getByText(/Amit Jangam • OWNER • Operating: Charholi Branch/i),
      ).toBeInTheDocument();
    });
  });

  it('13. Multi-Branch: Counter Operational Screen displays singular grammar for 1 order', async () => {
    (global.fetch as any).mockImplementation(async (url: string) => {
      if (url.includes('/orders/due-today') && url.includes('countOnly=true')) {
        return { ok: true, status: 200, json: async () => ({ success: true, count: 1 }) };
      }
      if (url.includes('/orders/overdue') && url.includes('countOnly=true')) {
        return { ok: true, status: 200, json: async () => ({ success: true, count: 0 }) };
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
    });

    renderHomePage();

    await waitFor(() => {
      expect(screen.getByText(/1 order requiring attention today/i)).toBeInTheDocument();
    });
  });

  it('14. Multi-Branch: Counter Operational Screen displays plural grammar for multiple orders', async () => {
    (global.fetch as any).mockImplementation(async (url: string) => {
      if (url.includes('/orders/due-today') && url.includes('countOnly=true')) {
        return { ok: true, status: 200, json: async () => ({ success: true, count: 2 }) };
      }
      if (url.includes('/orders/overdue') && url.includes('countOnly=true')) {
        return { ok: true, status: 200, json: async () => ({ success: true, count: 0 }) };
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
    });

    renderHomePage();

    await waitFor(() => {
      expect(screen.getByText(/2 orders requiring attention today/i)).toBeInTheDocument();
    });
  });

  it('15. Multi-Branch: Due-today requests include storeId query parameter and branch headers', async () => {
    const fetchCalls: { url: string; headers: Record<string, string> }[] = [];

    (global.fetch as any).mockImplementation(async (url: string, init?: any) => {
      fetchCalls.push({ url, headers: init?.headers || {} });
      if (url.includes('countOnly=true')) {
        return { ok: true, status: 200, json: async () => ({ success: true, count: 1 }) };
      }
      if (url.includes('/orders/due-today')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: mockDueOrders, total: 2 }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
    });

    renderHomePage();

    // Verify initial count query included storeId
    await waitFor(() => {
      const countReq = fetchCalls.find((c) => c.url.includes('countOnly=true'));
      expect(countReq).toBeDefined();
      expect(countReq!.url).toContain('storeId=store-kp-001');
      expect(countReq!.headers['x-branch-id']).toBe('store-kp-001');
      expect(countReq!.headers['x-store-id']).toBe('store-kp-001');
    });

    // Expand due orders list
    const viewDueOrdersBtn = screen.getByRole('button', { name: /view today's due orders/i });
    fireEvent.click(viewDueOrdersBtn);

    await waitFor(() => {
      const listReq = fetchCalls.find(
        (c) => c.url.includes('/orders/due-today') && !c.url.includes('countOnly=true'),
      );
      expect(listReq).toBeDefined();
      expect(listReq!.url).toContain('storeId=store-kp-001');
      expect(listReq!.headers['x-branch-id']).toBe('store-kp-001');
      expect(listReq!.headers['x-store-id']).toBe('store-kp-001');
    });
  });

  it('16. Multi-Branch: Renders Charholi actual database order ORD-000702 cleanly', async () => {
    const charholiOrder = {
      id: 'cmwemm4hq0002bpk4a8xswh32',
      orderNumber: 'ORD-000702',
      customerId: 'cust-charholi-01',
      customerName: 'Swapnil Gandhale',
      customerPhone: '9284850474',
      orderDate: '2026-11-13T05:00:00.000Z',
      effectiveDueDate: '2026-11-13T06:59:15.010Z',
      isExpress: true,
      priority: 'EXPRESS',
      status: OrderStatus.RECEIVED,
      subtotal: 600,
      discountAmount: 0,
      taxAmount: 0,
      totalAmount: 600,
      amountPaid: 0,
      amountDue: 600,
      paymentStatus: 'UNPAID',
      pickupType: PickupType.STORE_PICKUP,
      itemCount: 1,
      readyAmount: 0,
      remainingAmount: 600,
    };

    (global.fetch as any).mockImplementation(async (url: string) => {
      if (url.includes('countOnly=true')) {
        return { ok: true, status: 200, json: async () => ({ success: true, count: 1 }) };
      }
      if (url.includes('/orders/due-today')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: [charholiOrder], total: 1 }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
    });

    renderHomePage();

    fireEvent.click(screen.getByRole('button', { name: /view today's due orders/i }));

    await waitFor(() => {
      expect(screen.getByText('#ORD-000702')).toBeInTheDocument();
      expect(screen.getByText('Swapnil Gandhale')).toBeInTheDocument();
      expect(screen.getByText('Balance: ₹600')).toBeInTheDocument();
      expect(screen.getByText('9284850474')).toBeInTheDocument();
    });
  });

  it('17. Multi-Branch: Refresh button re-fetches with active branch storeId', async () => {
    const fetchCalls: string[] = [];

    (global.fetch as any).mockImplementation(async (url: string) => {
      fetchCalls.push(url);
      if (url.includes('countOnly=true')) {
        return { ok: true, status: 200, json: async () => ({ success: true, count: 1 }) };
      }
      if (url.includes('/orders/due-today')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: mockDueOrders, total: 2 }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
    });

    renderHomePage();

    // Expand
    fireEvent.click(screen.getByRole('button', { name: /view today's due orders/i }));

    await waitFor(() => {
      expect(screen.getByText('#ORD-1024')).toBeInTheDocument();
    });

    // Click Refresh
    const refreshBtn = screen.getByRole('button', { name: /refresh/i });
    fireEvent.click(refreshBtn);

    await waitFor(() => {
      const dueCalls = fetchCalls.filter(
        (u) => u.includes('/orders/due-today') && !u.includes('countOnly=true'),
      );
      expect(dueCalls.length).toBeGreaterThanOrEqual(2);
      expect(dueCalls[dueCalls.length - 1]).toContain('storeId=store-kp-001');
    });
  });

  it('18. Multi-Branch: Overdue Tab renders overdue orders with OVERDUE badge and days overdue', async () => {
    const overdueOrder = {
      id: 'cmwemm4hq0002bpk4a8xswh32',
      orderNumber: 'ORD-000702',
      customerId: 'cust-charholi-01',
      customerName: 'Swapnil Gandhale',
      customerPhone: '9284850474',
      orderDate: '2026-11-13T05:00:00.000Z',
      effectiveDueDate: '2026-11-13T06:59:15.010Z',
      isExpress: true,
      priority: 'EXPRESS',
      status: OrderStatus.RECEIVED,
      subtotal: 600,
      discountAmount: 0,
      taxAmount: 0,
      totalAmount: 600,
      amountPaid: 0,
      amountDue: 600,
      paymentStatus: 'UNPAID',
      pickupType: PickupType.STORE_PICKUP,
      itemCount: 1,
      readyAmount: 0,
      remainingAmount: 600,
    };

    (global.fetch as any).mockImplementation(async (url: string) => {
      if (url.includes('/orders/due-today') && url.includes('countOnly=true')) {
        return { ok: true, status: 200, json: async () => ({ success: true, count: 0 }) };
      }
      if (url.includes('/orders/overdue') && url.includes('countOnly=true')) {
        return { ok: true, status: 200, json: async () => ({ success: true, count: 1 }) };
      }
      if (url.includes('/orders/overdue')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: [overdueOrder], total: 1 }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
    });

    renderHomePage();

    // Banner should show overdue attention
    await waitFor(() => {
      expect(
        screen.getByText(/1 overdue order requiring attention. Click below to inspect #/i),
      ).toBeInTheDocument();
    });

    // Expand
    fireEvent.click(screen.getByRole('button', { name: /view today's due orders/i }));

    // Click Overdue tab
    const overdueTab = await screen.findByRole('button', { name: /overdue/i });
    fireEvent.click(overdueTab);

    await waitFor(() => {
      expect(screen.getByText('#ORD-000702')).toBeInTheDocument();
      expect(screen.getByText('Swapnil Gandhale')).toBeInTheDocument();
      expect(screen.getByText('OVERDUE')).toBeInTheDocument();
      expect(screen.getByText('Balance: ₹600')).toBeInTheDocument();
    });
  });

  it('19. Multi-Branch: Combined banner displays both due today and overdue counts', async () => {
    (global.fetch as any).mockImplementation(async (url: string) => {
      if (url.includes('/orders/due-today') && url.includes('countOnly=true')) {
        return { ok: true, status: 200, json: async () => ({ success: true, count: 2 }) };
      }
      if (url.includes('/orders/overdue') && url.includes('countOnly=true')) {
        return { ok: true, status: 200, json: async () => ({ success: true, count: 1 }) };
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
    });

    renderHomePage();

    await waitFor(() => {
      expect(
        screen.getByText(/2 orders due today • 1 overdue order requiring attention/i),
      ).toBeInTheDocument();
    });
  });

  it('20. Multi-Branch: View Due Orders button auto-opens OVERDUE tab when due today is 0 and overdue > 0', async () => {
    const overdueOrder = {
      id: 'cmwemm4hq0002bpk4a8xswh32',
      orderNumber: 'ORD-000702',
      customerId: 'cust-charholi-01',
      customerName: 'Swapnil Gandhale',
      customerPhone: '9284850474',
      orderDate: '2026-11-13T05:00:00.000Z',
      effectiveDueDate: '2026-11-13T06:59:15.010Z',
      isExpress: true,
      priority: 'EXPRESS',
      status: OrderStatus.RECEIVED,
      subtotal: 600,
      discountAmount: 0,
      taxAmount: 0,
      totalAmount: 600,
      amountPaid: 0,
      amountDue: 600,
      paymentStatus: 'UNPAID',
      pickupType: PickupType.STORE_PICKUP,
      itemCount: 1,
      readyAmount: 0,
      remainingAmount: 600,
    };

    (global.fetch as any).mockImplementation(async (url: string) => {
      if (url.includes('/orders/due-today') && url.includes('countOnly=true')) {
        return { ok: true, status: 200, json: async () => ({ success: true, count: 0 }) };
      }
      if (url.includes('/orders/overdue') && url.includes('countOnly=true')) {
        return { ok: true, status: 200, json: async () => ({ success: true, count: 1 }) };
      }
      if (url.includes('/orders/due-today')) {
        return { ok: true, status: 200, json: async () => ({ success: true, data: [], total: 0 }) };
      }
      if (url.includes('/orders/overdue')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: [overdueOrder], total: 1 }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
    });

    renderHomePage();

    // Click "View Due Orders" button in the Counter Operational Screen notice banner
    const viewAlertBtn = await screen.findByRole('button', { name: /quick inspect due orders/i });
    fireEvent.click(viewAlertBtn);

    // Overdue tab should be active and display ORD-000702 automatically
    await waitFor(() => {
      expect(screen.getByText('#ORD-000702')).toBeInTheDocument();
      expect(screen.getByText('Swapnil Gandhale')).toBeInTheDocument();
      expect(screen.getByText('OVERDUE')).toBeInTheDocument();
    });
  });
});
