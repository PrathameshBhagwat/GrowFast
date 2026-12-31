import '@testing-library/jest-dom';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { CustomerEditModal } from './CustomerEditModal';
import { MembershipTier, type CustomerDTO } from '@growfast/shared-types';

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    token: 'mock-jwt-token',
    employee: { id: 'emp-1', name: 'Counter Staff', role: 'COUNTER', storeId: 'store-kp-001' },
    logout: vi.fn(),
  }),
}));

global.fetch = vi.fn();

const baseCustomer: CustomerDTO = {
  id: 'cust-edit-1',
  name: 'Anita Kulkarni',
  phone: '9876543210',
  email: null,
  address: '12 MG Road',
  pincode: '411001',
  membership: MembershipTier.NONE,
  discountPercent: 0,
  preferences: null,
  registrationSource: 'WALK_IN',
  storeId: 'store-kp-001',
  whatsappOptIn: true,
  whatsappOptInAt: '2026-12-01T10:00:00.000Z',
  whatsappOptOutAt: null,
  whatsappMarketingOptIn: true,
  whatsappMarketingOptInAt: '2026-12-01T10:00:00.000Z',
  whatsappMarketingOptOutAt: null,
  createdAt: '2026-12-01T09:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
};

describe('CustomerEditModal WhatsApp Consent', () => {
  const mockOnClose = vi.fn();
  const mockOnSuccess = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reflects saved whatsappOptIn state and submits opt-out when unchecked', async () => {
    (global.fetch as any).mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        success: true,
        data: { ...baseCustomer, whatsappOptIn: false },
      }),
    });

    render(
      <CustomerEditModal
        open={true}
        customer={baseCustomer}
        onClose={mockOnClose}
        onSuccess={mockOnSuccess}
      />,
    );

    const consentCheckbox = screen.getByLabelText(
      /i agree to receive whatsapp order updates and notifications\./i,
    ) as HTMLInputElement;
    expect(consentCheckbox).toBeChecked();
    expect(consentCheckbox.closest('label')).toHaveStyle({ minHeight: '44px' });

    fireEvent.click(consentCheckbox);
    expect(consentCheckbox).not.toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/customers/cust-edit-1'),
        expect.objectContaining({
          method: 'PATCH',
          body: expect.stringContaining('"whatsappOptIn":false'),
        }),
      );
      expect(mockOnSuccess).toHaveBeenCalled();
    });
  });

  it('resets consent checkbox to false when phone number is changed until explicitly re-checked', async () => {
    render(
      <CustomerEditModal
        open={true}
        customer={baseCustomer}
        onClose={mockOnClose}
        onSuccess={mockOnSuccess}
      />,
    );

    const consentCheckbox = screen.getByLabelText(
      /i agree to receive whatsapp order updates and notifications\./i,
    ) as HTMLInputElement;
    const marketingCheckbox = screen.getByLabelText(
      /i agree to receive promotional offers, discounts and welcome messages from super laundry and dryclean on whatsapp\. i can opt out anytime\./i,
    ) as HTMLInputElement;
    expect(consentCheckbox).toBeChecked();
    expect(marketingCheckbox).toBeChecked();
    expect(consentCheckbox.closest('label')).toHaveStyle({ minHeight: '44px' });
    expect(marketingCheckbox.closest('label')).toHaveStyle({ minHeight: '44px' });

    fireEvent.change(screen.getByLabelText(/whatsapp number \*/i), {
      target: { value: '9876501234' },
    });

    expect(consentCheckbox).not.toBeChecked();
    expect(marketingCheckbox).not.toBeChecked();
  });
});
