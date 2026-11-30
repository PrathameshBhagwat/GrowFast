import '@testing-library/jest-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { OrderWizardPage } from './OrderWizardPage';
import { CatalogSettingsPage } from './CatalogSettingsPage';
import { BranchProvider, useBranch } from '../contexts/BranchContext';
import { Role } from '@growfast/shared-types';

let mockEmployee = {
  id: 'emp-owner-001',
  name: 'Prathamesh',
  role: Role.OWNER,
  storeId: 'store-kp-001',
};

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    token: 'test-jwt-token',
    employee: mockEmployee,
  }),
}));

const mockFetchCalls: { url: string; headers: Record<string, string> }[] = [];

describe('GrowFast — Web Branch Pricing Inspection Suite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetchCalls.length = 0;

    (global as any).fetch = vi.fn().mockImplementation(async (url: string, init?: any) => {
      mockFetchCalls.push({
        url,
        headers: init?.headers || {},
      });

      if (url.includes('/services')) {
        return {
          ok: true,
          json: async () => ({
            success: true,
            data: [{ id: 'svc-dc', name: 'Dry Clean', category: 'DRY_CLEAN', isActive: true }],
          }),
        };
      }
      if (url.includes('/garments')) {
        return {
          ok: true,
          json: async () => ({
            success: true,
            data: [{ id: 'garment-shirt', name: 'Shirt', category: 'MEN', isActive: true }],
          }),
        };
      }
      if (url.includes('/pricing')) {
        const branchHeader = init?.headers?.['x-store-id'] || init?.headers?.['x-branch-id'];
        const price = branchHeader === 'store-kp-002' ? 100 : 150;
        return {
          ok: true,
          json: async () => ({
            success: true,
            data: [
              {
                id: 'p1',
                garmentCatalogId: 'garment-shirt',
                serviceTypeId: 'svc-dc',
                price,
                storeId: branchHeader || 'store-kp-001',
              },
            ],
          }),
        };
      }
      if (url.includes('/store')) {
        return {
          ok: true,
          json: async () => ({
            success: true,
            data: { id: 'store-kp-001', expressSurchargePercent: 25 },
          }),
        };
      }
      if (url.includes('/branches')) {
        return {
          ok: true,
          json: async () => ({
            success: true,
            data: [
              { id: 'store-kp-001', name: 'Charholi Branch', code: 'CHARHOLI' },
              { id: 'store-kp-002', name: 'Alephata Branch', code: 'ALEPHATA' },
            ],
          }),
        };
      }
      return { ok: true, json: async () => ({ success: true, data: [] }) };
    });
  });

  it('verifies whether OrderWizardPage includes x-store-id when fetching /pricing', async () => {
    render(
      <MemoryRouter>
        <BranchProvider>
          <OrderWizardPage />
        </BranchProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Add Items')).toBeInTheDocument();
    });

    const pricingCall = mockFetchCalls.find((call) => call.url.includes('/pricing'));
    expect(pricingCall).toBeDefined();

    // VERIFIED FIX:
    // OrderWizardPage and CatalogSettingsPage now send x-store-id and x-branch-id
    const sentBranchHeader =
      pricingCall?.headers?.['x-store-id'] || pricingCall?.headers?.['x-branch-id'];

    expect(sentBranchHeader).toBeDefined();
    expect(sentBranchHeader).toBe('store-kp-001');
  });

  it('verifies whether CatalogSettingsPage includes x-store-id when fetching /pricing', async () => {
    render(
      <MemoryRouter>
        <BranchProvider>
          <CatalogSettingsPage />
        </BranchProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(mockFetchCalls.some((c) => c.url.includes('/pricing'))).toBe(true);
    });

    const pricingCall = mockFetchCalls.find((call) => call.url.includes('/pricing'));
    const sentBranchHeader =
      pricingCall?.headers?.['x-store-id'] || pricingCall?.headers?.['x-branch-id'];

    expect(sentBranchHeader).toBeDefined();
    expect(sentBranchHeader).toBe('store-kp-001');
  });
});
