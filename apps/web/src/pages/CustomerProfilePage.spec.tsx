import '@testing-library/jest-dom';
import { render, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { CustomerProfilePage } from './CustomerProfilePage';
import { MembershipTier, type CustomerDTO } from '@growfast/shared-types';

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    token: 'mock-jwt-token',
    employee: { id: 'emp-1', name: 'Counter Staff', role: 'COUNTER', storeId: 'store-kp-001' },
    logout: vi.fn(),
  }),
}));

vi.mock('../components/CustomerOrderHistory', () => ({
  CustomerOrderHistory: () => <div data-testid="mock-customer-order-history" />,
}));

vi.mock('../components/ThemeToggle', () => ({
  ThemeToggle: () => <div data-testid="mock-theme-toggle" />,
}));

global.fetch = vi.fn();

const renderProfilePage = (customerId = 'cust-consent-1') =>
  render(
    <MemoryRouter initialEntries={[`/customers/${customerId}`]}>
      <Routes>
        <Route path="/customers/:customerId" element={<CustomerProfilePage />} />
      </Routes>
    </MemoryRouter>,
  );

const buildCustomer = (overrides?: Partial<CustomerDTO>): CustomerDTO => ({
  id: 'cust-consent-1',
  customerCode: 'CUS-000101',
  name: 'Kavita Deshmukh',
  phone: '+919876543210',
  email: null,
  address: '10 FC Road, Pune',
  pincode: '411004',
  membership: MembershipTier.NONE,
  discountPercent: 0,
  preferences: null,
  registrationSource: 'WALK_IN',
  whatsappOptIn: false,
  whatsappOptInAt: null,
  whatsappOptOutAt: null,
  storeId: 'store-kp-001',
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  ...overrides,
});

describe('CustomerProfilePage WhatsApp Consent Display', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('displays Opted In badge and formatted opt-in timestamp when whatsappOptIn is true', async () => {
    const optInIso = '2026-12-15T10:30:00.000Z';
    const expectedDate = new Date(optInIso).toLocaleDateString('en-IN', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });

    (global.fetch as any).mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        success: true,
        data: buildCustomer({
          whatsappOptIn: true,
          whatsappOptInAt: optInIso,
          whatsappOptOutAt: null,
        }),
      }),
    });

    renderProfilePage();

    await waitFor(() => {
      expect(screen.getByTestId('whatsapp-consent-status')).toHaveTextContent('Opted In');
    });
    expect(screen.getByTestId('whatsapp-marketing-consent-status')).toHaveTextContent(
      'Not Opted In',
    );
    expect(screen.getByText(`Opted in on ${expectedDate}`)).toBeInTheDocument();
    expect(screen.queryByText(/Opted out on/i)).not.toBeInTheDocument();
  });

  it('displays Not Opted In badge and formatted opt-out timestamp when whatsappOptIn is false', async () => {
    const optOutIso = '2026-12-20T14:15:00.000Z';
    const expectedDate = new Date(optOutIso).toLocaleDateString('en-IN', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });

    (global.fetch as any).mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        success: true,
        data: buildCustomer({
          whatsappOptIn: false,
          whatsappOptInAt: null,
          whatsappOptOutAt: optOutIso,
        }),
      }),
    });

    renderProfilePage();

    await waitFor(() => {
      expect(screen.getByTestId('whatsapp-consent-status')).toHaveTextContent('Not Opted In');
    });
    expect(screen.getByText(`Opted out on ${expectedDate}`)).toBeInTheDocument();
    expect(screen.queryByText(/Opted in on/i)).not.toBeInTheDocument();
  });

  it('renders cleanly without crashing when consent timestamps are missing or null', async () => {
    (global.fetch as any).mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        success: true,
        data: buildCustomer({
          whatsappOptIn: true,
          whatsappOptInAt: undefined,
          whatsappOptOutAt: undefined,
        }),
      }),
    });

    renderProfilePage();

    await waitFor(() => {
      expect(screen.getByTestId('whatsapp-consent-status')).toHaveTextContent('Opted In');
    });
    expect(screen.queryByText(/Opted in on/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Opted out on/i)).not.toBeInTheDocument();
  });
});
