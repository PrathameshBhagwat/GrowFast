import '@testing-library/jest-dom';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { CatalogSettingsPage } from './CatalogSettingsPage';
import { Role, GarmentCategory } from '@growfast/shared-types';

let mockEmployee = {
  id: 'emp-owner-001',
  name: 'Prathamesh',
  role: Role.OWNER,
  storeId: 'store-kp-001',
};

let mockBranchState: {
  branches: { id: string; name: string; code: string }[];
  activeBranchId: string;
  activeBranch: { id: string; name: string; code: string } | null;
  isAllBranches: boolean;
  canSwitchBranch: boolean;
  isLoading: boolean;
  error: string | null;
  setActiveBranchId: any;
  refreshBranches: any;
} = {
  branches: [
    { id: 'store-kp-001', name: 'Charholi Branch', code: 'CHARHOLI' },
    { id: 'store-kp-002', name: 'Alephata Branch', code: 'ALEPHATA' },
  ],
  activeBranchId: 'store-kp-001',
  activeBranch: { id: 'store-kp-001', name: 'Charholi Branch', code: 'CHARHOLI' },
  isAllBranches: false,
  canSwitchBranch: true,
  isLoading: false,
  error: null,
  setActiveBranchId: vi.fn(),
  refreshBranches: vi.fn(),
};

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    token: 'valid-jwt-token',
    employee: mockEmployee,
  }),
}));

vi.mock('../contexts/BranchContext', () => ({
  useBranch: () => mockBranchState,
  BranchProvider: ({ children }: any) => <>{children}</>,
  ALL_BRANCHES_ID: 'all',
}));

const mockServices = [
  { id: 'svc-dc', name: 'Dry Cleaning', isActive: true },
  { id: 'svc-sp', name: 'Steam Pressing', isActive: true },
];

const mockGarments = [
  { id: 'g1', name: 'Formal Shirt', category: GarmentCategory.MEN, isActive: true },
  { id: 'g2', name: 'Jeans', category: GarmentCategory.MEN, isActive: true },
  { id: 'g3', name: 'Silk Saree', category: GarmentCategory.WOMEN, isActive: true },
];

const mockPrices = [
  { garmentCatalogId: 'g1', serviceTypeId: 'svc-dc', price: 105 },
  { garmentCatalogId: 'g1', serviceTypeId: 'svc-sp', price: 30 },
  { garmentCatalogId: 'g2', serviceTypeId: 'svc-dc', price: 110 },
];

const mockTopUpServices = [
  { id: 'addon-starch', name: 'Starching', price: 30, description: 'Crisp finish' },
  { id: 'addon-stain', name: 'Stain Treatment', price: 50, description: 'Spot removal' },
];

global.fetch = vi.fn();

describe('CatalogSettingsPage', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockEmployee = {
      id: 'emp-owner-001',
      name: 'Prathamesh',
      role: Role.OWNER,
      storeId: 'store-kp-001',
    };
    mockBranchState = {
      branches: [
        { id: 'store-kp-001', name: 'Charholi Branch', code: 'CHARHOLI' },
        { id: 'store-kp-002', name: 'Alephata Branch', code: 'ALEPHATA' },
      ],
      activeBranchId: 'store-kp-001',
      activeBranch: { id: 'store-kp-001', name: 'Charholi Branch', code: 'CHARHOLI' },
      isAllBranches: false,
      canSwitchBranch: true,
      isLoading: false,
      error: null,
      setActiveBranchId: vi.fn(),
      refreshBranches: vi.fn(),
    };

    (global.fetch as any).mockImplementation(async (url: string, init?: any) => {
      if (url.includes('/services')) {
        return { ok: true, json: async () => ({ success: true, data: mockServices }) };
      }
      if (url.includes('/garments')) {
        if (init?.method === 'POST') {
          const body = JSON.parse(init.body || '{}');
          return {
            ok: true,
            json: async () => ({
              success: true,
              data: { id: 'g-new-123', name: body.name, category: body.category },
            }),
          };
        }
        return { ok: true, json: async () => ({ success: true, data: mockGarments }) };
      }
      if (url.includes('/pricing')) {
        if (init?.method === 'POST') {
          return { ok: true, json: async () => ({ success: true, data: { id: 'p-new' } }) };
        }
        return { ok: true, json: async () => ({ success: true, data: mockPrices }) };
      }
      if (url.includes('/store/top-up-services')) {
        return { ok: true, json: async () => ({ success: true, data: mockTopUpServices }) };
      }
      if (url.includes('/store/config')) {
        if (init?.method === 'PATCH') {
          const body = JSON.parse(init.body || '{}');
          return { ok: true, json: async () => ({ success: true, ...body }) };
        }
        return {
          ok: true,
          json: async () => ({ success: true, topUpServices: mockTopUpServices }),
        };
      }
      return { ok: true, json: async () => ({ success: true, data: [] }) };
    });
  });

  const renderComponent = (props?: { onBack?: () => void; initialEntries?: string[] }) => {
    return render(
      <MemoryRouter initialEntries={props?.initialEntries || ['/catalog']}>
        <CatalogSettingsPage onBack={props?.onBack} />
      </MemoryRouter>,
    );
  };

  it('renders service bar, category bar, search, and garment tiles for OWNER', async () => {
    renderComponent();

    await waitFor(() => {
      expect(screen.getAllByText('Dry Cleaning').length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText('Steam Pressing')).toBeInTheDocument();
      expect(screen.getByText('Men')).toBeInTheDocument();
      expect(screen.getByText('Women')).toBeInTheDocument();
      expect(screen.getByText('Formal Shirt')).toBeInTheDocument();
      expect(screen.getByText('Jeans')).toBeInTheDocument();
      expect(screen.getByText('₹105')).toBeInTheDocument();
      expect(screen.getByText('₹110')).toBeInTheDocument();
    });

    // Verify Owner has Add Garment button and tabs
    expect(screen.getByText('Add Garment')).toBeInTheDocument();
    expect(screen.getByText('Catalog View')).toBeInTheDocument();
    expect(screen.getByText('Service Pricing')).toBeInTheDocument();
  });

  it('updates price badge when switching active service', async () => {
    renderComponent();

    await waitFor(() => {
      expect(screen.getByText('Formal Shirt')).toBeInTheDocument();
      expect(screen.getByText('₹105')).toBeInTheDocument();
    });

    // Click "Steam Pressing" service
    fireEvent.click(screen.getByText('Steam Pressing'));

    await waitFor(() => {
      // Formal Shirt price for Steam Pressing is 30
      expect(screen.getByText('₹30')).toBeInTheDocument();
      // Jeans has no Steam Pressing price configured
      expect(screen.getByText('No Price')).toBeInTheDocument();
    });
  });

  it('filters garments when switching category tab', async () => {
    renderComponent();

    await waitFor(() => {
      expect(screen.getByText('Formal Shirt')).toBeInTheDocument();
    });

    // Switch to Women category
    fireEvent.click(screen.getByText('Women'));

    await waitFor(() => {
      expect(screen.getByText('Silk Saree')).toBeInTheDocument();
      expect(screen.queryByText('Formal Shirt')).not.toBeInTheDocument();
    });
  });

  it('filters garments via search input', async () => {
    renderComponent();

    await waitFor(() => {
      expect(screen.getByText('Formal Shirt')).toBeInTheDocument();
      expect(screen.getByText('Jeans')).toBeInTheDocument();
    });

    const searchInput = screen.getByPlaceholderText(/Search in Men/i);
    fireEvent.change(searchInput, { target: { value: 'Jeans' } });

    await waitFor(() => {
      expect(screen.getByText('Jeans')).toBeInTheDocument();
      expect(screen.queryByText('Formal Shirt')).not.toBeInTheDocument();
    });
  });

  it('restricts COUNTER role with Access Denied when attempting to access Catalog', async () => {
    mockEmployee = {
      id: 'emp-counter-001',
      name: 'Swapnil',
      role: Role.COUNTER,
      storeId: 'store-kp-001',
    };

    renderComponent();

    expect(screen.getByText('Access Denied')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Catalog settings and management are exclusively accessible to Store Owners.',
      ),
    ).toBeInTheDocument();

    // Counter cannot see garments, Add Garment button, or Service Pricing tab
    expect(screen.queryByText('Formal Shirt')).not.toBeInTheDocument();
    expect(screen.queryByText('Add Garment')).not.toBeInTheDocument();
    expect(screen.queryByText('Service Pricing')).not.toBeInTheDocument();
  });

  it('renders Add New Garment modal matching Stitch design layout with optional pricing for OWNER', async () => {
    renderComponent();

    await waitFor(() => {
      expect(screen.getByText('Add Garment')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Add Garment'));

    await waitFor(() => {
      expect(screen.getByText('Add New Garment')).toBeInTheDocument();
      expect(screen.getByText('QUICK CREATE')).toBeInTheDocument();
      expect(screen.getByText('GARMENT DETAILS')).toBeInTheDocument();
      expect(screen.getByText('SERVICE PRICING (OPTIONAL)')).toBeInTheDocument();
      expect(
        screen.getByText(/You can set standard prices now or configure them later/i),
      ).toBeInTheDocument();
      expect(screen.getByText('Prices can be edited anytime from catalog')).toBeInTheDocument();
      expect(screen.getByText('Create Garment')).toBeInTheDocument();
      expect(screen.getByText('Cancel')).toBeInTheDocument();
    });
  });

  it('successfully creates garment when all prices are empty', async () => {
    renderComponent();

    await waitFor(() => {
      expect(screen.getByText('Add Garment')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Add Garment'));

    await waitFor(() => {
      expect(screen.getByPlaceholderText(/e\.g\. Silk Blazer/i)).toBeInTheDocument();
    });

    const nameInput = screen.getByPlaceholderText(/e\.g\. Silk Blazer/i);
    fireEvent.change(nameInput, { target: { value: 'Linen Kurta' } });

    const createBtn = screen.getByText('Create Garment');
    fireEvent.click(createBtn);

    await waitFor(() => {
      // Modal closes upon successful creation
      expect(screen.queryByText('Add New Garment')).not.toBeInTheDocument();
    });

    // Verify POST /garments was called with correct payload
    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining('/garments'),
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"name":"Linen Kurta"'),
      }),
    );
  });

  it('saves optional service prices when entered during garment creation', async () => {
    renderComponent();

    await waitFor(() => {
      expect(screen.getByText('Add Garment')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Add Garment'));

    await waitFor(() => {
      expect(screen.getByPlaceholderText(/e\.g\. Silk Blazer/i)).toBeInTheDocument();
    });

    const nameInput = screen.getByPlaceholderText(/e\.g\. Silk Blazer/i);
    fireEvent.change(nameInput, { target: { value: 'Sherwani Set' } });

    // Enter price for Dry Cleaning
    const priceInputs = screen.getAllByPlaceholderText('—');
    expect(priceInputs.length).toBeGreaterThan(0);
    fireEvent.change(priceInputs[0], { target: { value: '250' } });

    const createBtn = screen.getByText('Create Garment');
    fireEvent.click(createBtn);

    await waitFor(() => {
      expect(screen.queryByText('Add New Garment')).not.toBeInTheDocument();
    });

    // Verify POST /pricing was called for the entered price
    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining('/pricing/g-new-123/'),
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ price: 250 }),
      }),
    );
  });

  it('sorts garments in outer catalog view matching Create Order sort options', async () => {
    renderComponent();

    await waitFor(() => {
      expect(screen.getByText('Formal Shirt')).toBeInTheDocument();
      expect(screen.getByText('Jeans')).toBeInTheDocument();
    });

    const sortSelect = screen.getByLabelText('Sort garments');
    expect(sortSelect).toBeInTheDocument();

    // Verify all 4 options matching Create Order are present
    expect(screen.getByRole('option', { name: 'Name (A to Z)' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Name (Z to A)' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Price (Low to High)' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Price (High to Low)' })).toBeInTheDocument();

    // Change to Name (Z to A)
    fireEvent.change(sortSelect, { target: { value: 'name-desc' } });

    await waitFor(() => {
      const headings = screen
        .getAllByRole('heading', { level: 3 })
        .filter((h) => h.textContent === 'Formal Shirt' || h.textContent === 'Jeans');
      const names = headings.map((el) => el.textContent?.trim());
      expect(names).toEqual(['Jeans', 'Formal Shirt']);
    });

    // Change to Price (High to Low) -> Jeans is 110, Formal Shirt is 105
    fireEvent.change(sortSelect, { target: { value: 'price-desc' } });

    await waitFor(() => {
      const headings = screen
        .getAllByRole('heading', { level: 3 })
        .filter((h) => h.textContent === 'Formal Shirt' || h.textContent === 'Jeans');
      const names = headings.map((el) => el.textContent?.trim());
      expect(names).toEqual(['Jeans', 'Formal Shirt']);
    });

    // Change to Price (Low to High) -> Formal Shirt is 105, Jeans is 110
    fireEvent.change(sortSelect, { target: { value: 'price-asc' } });

    await waitFor(() => {
      const headings = screen
        .getAllByRole('heading', { level: 3 })
        .filter((h) => h.textContent === 'Formal Shirt' || h.textContent === 'Jeans');
      const names = headings.map((el) => el.textContent?.trim());
      expect(names).toEqual(['Formal Shirt', 'Jeans']);
    });
  });

  it('renders all matching garments without pagination controls or Showing footer', async () => {
    // Generate 30 garments to exceed what was previously 24 items per page
    const manyGarments = Array.from({ length: 30 }, (_, i) => ({
      id: `g-bulk-${i + 1}`,
      name: `Garment Bulk ${String(i + 1).padStart(2, '0')}`,
      category: GarmentCategory.MEN,
      isActive: true,
    }));

    (global.fetch as any).mockImplementation(async (url: string) => {
      if (url.includes('/services')) {
        return { ok: true, json: async () => ({ success: true, data: mockServices }) };
      }
      if (url.includes('/garments')) {
        return { ok: true, json: async () => ({ success: true, data: manyGarments }) };
      }
      if (url.includes('/pricing')) {
        return { ok: true, json: async () => ({ success: true, data: [] }) };
      }
      return { ok: true, json: async () => ({ success: true, data: [] }) };
    });

    renderComponent();

    // Verify all 30 garments are rendered in the DOM
    await waitFor(() => {
      expect(screen.getByText('Garment Bulk 01')).toBeInTheDocument();
      expect(screen.getByText('Garment Bulk 30')).toBeInTheDocument();
    });

    // Ensure no pagination buttons (Previous, Next, or page numbers) or "Showing 1–" footer exist
    expect(screen.queryByRole('button', { name: /previous/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /next/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/showing 1–/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/showing \d+–\d+/i)).not.toBeInTheDocument();
  }, 15000);

  it('renders Top Up Services tab for OWNER and displays configurable add-on services', async () => {
    renderComponent();

    await waitFor(() => {
      expect(screen.getByText('Top Up Services')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Top Up Services'));

    await waitFor(() => {
      expect(screen.getByText('Top Up & Add-on Services')).toBeInTheDocument();
      expect(screen.getByText('Configurable Rates')).toBeInTheDocument();
      expect(screen.getByDisplayValue('Starching')).toBeInTheDocument();
      expect(screen.getByDisplayValue('Stain Treatment')).toBeInTheDocument();
      expect(screen.getByDisplayValue('30')).toBeInTheDocument();
      expect(screen.getByDisplayValue('50')).toBeInTheDocument();
    });
  });

  it('allows OWNER to edit top up service price and save successfully', async () => {
    renderComponent();

    await waitFor(() => {
      expect(screen.getByText('Top Up Services')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('Top Up Services'));

    await waitFor(() => {
      expect(screen.getByDisplayValue('Starching')).toBeInTheDocument();
    });

    const starchPriceInput = screen.getByDisplayValue('30');
    fireEvent.change(starchPriceInput, { target: { value: '45' } });

    const saveButton = screen.getByText('Save Changes');
    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(
        screen.getByText('Top up services updated and saved successfully.'),
      ).toBeInTheDocument();
    });

    // Verify fetch was called with PATCH and updated payload
    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining('/store/config'),
      expect.objectContaining({
        method: 'PATCH',
        body: expect.stringContaining('"price":45'),
      }),
    );
  });

  describe('Branch handling & crash prevention', () => {
    it('renders branch name for active branch without "branches is not defined" ReferenceError', async () => {
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Formal Shirt')).toBeInTheDocument();
      });

      expect(screen.getByText(/Charholi Branch/i)).toBeInTheDocument();
    });

    it('handles branch loading state gracefully without crashing', async () => {
      mockBranchState.isLoading = true;
      mockBranchState.activeBranch = null;

      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Formal Shirt')).toBeInTheDocument();
      });

      expect(screen.getByText(/Loading branch.../i)).toBeInTheDocument();
    });

    it('handles empty branch state gracefully with fallback', async () => {
      mockBranchState.branches = [];
      mockBranchState.activeBranch = null;
      mockBranchState.activeBranchId = '';

      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Formal Shirt')).toBeInTheDocument();
      });

      expect(screen.getByText(/Active Branch/i)).toBeInTheDocument();
    });
  });

  describe('Role-based pricing and catalog restrictions', () => {
    it('strictly blocks COUNTER from viewing or managing catalog and displays Access Denied UI', async () => {
      mockEmployee = {
        id: 'emp-counter-001',
        name: 'Swapnil Shinde',
        role: Role.COUNTER,
        storeId: 'store-kp-001',
      };
      const onBackMock = vi.fn();
      renderComponent({ onBack: onBackMock, initialEntries: ['/catalog'] });

      // Access Denied header is displayed
      expect(screen.getByText('Access Denied')).toBeInTheDocument();
      expect(
        screen.getByText(
          'Catalog settings and management are exclusively accessible to Store Owners.',
        ),
      ).toBeInTheDocument();

      // COUNTER cannot view catalog garments
      expect(screen.queryByText('Formal Shirt')).not.toBeInTheDocument();
      expect(screen.queryByText('Jeans')).not.toBeInTheDocument();

      // COUNTER cannot see "Add Garment" button
      expect(screen.queryByRole('button', { name: /add garment/i })).not.toBeInTheDocument();

      // COUNTER cannot see Edit buttons on garment cards
      expect(screen.queryByTitle('Edit garment')).not.toBeInTheDocument();

      // COUNTER cannot see Service Pricing or Top Up Services tabs
      expect(screen.queryByText('Service Pricing')).not.toBeInTheDocument();
      expect(screen.queryByText('Top Up Services')).not.toBeInTheDocument();

      // COUNTER has a clearly visible Return to Dashboard button
      const returnBtn = screen.getByRole('button', { name: /return to dashboard/i });
      expect(returnBtn).toBeInTheDocument();

      // Clicking Return to Dashboard invokes the navigation / back handler
      fireEvent.click(returnBtn);
      expect(onBackMock).toHaveBeenCalledTimes(1);
    });

    it('strictly blocks MANAGER and DELIVERY roles from accessing catalog settings', async () => {
      for (const role of [Role.MANAGER, Role.DELIVERY]) {
        mockEmployee = {
          id: `emp-${role.toLowerCase()}-001`,
          name: 'Employee Test',
          role: role as Role,
          storeId: 'store-kp-001',
        };
        const { unmount } = renderComponent({ initialEntries: ['/catalog'] });

        expect(screen.getByText('Access Denied')).toBeInTheDocument();
        expect(screen.queryByText('Formal Shirt')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /add garment/i })).not.toBeInTheDocument();
        unmount();
      }
    });

    it('allows OWNER to access Catalog, see Add Garment, Edit controls, Service Pricing, and Top Up Services', async () => {
      mockEmployee = {
        id: 'emp-owner-001',
        name: 'Prathamesh',
        role: Role.OWNER,
        storeId: 'store-kp-001',
      };
      renderComponent({ initialEntries: ['/catalog'] });

      await waitFor(() => {
        expect(screen.getByText('Formal Shirt')).toBeInTheDocument();
      });

      // OWNER sees Add Garment button
      expect(screen.getByRole('button', { name: /add garment/i })).toBeInTheDocument();

      // OWNER sees Service Pricing tab
      expect(screen.getByText('Service Pricing')).toBeInTheDocument();

      // OWNER sees Top Up Services tab
      expect(screen.getByText('Top Up Services')).toBeInTheDocument();

      // OWNER sees Express Service tab
      expect(screen.getByText('Express Service')).toBeInTheDocument();
    });
  });

  describe('Express Service Configuration (Same Day & Next Day Percentage per Branch)', () => {
    it('loads branch-specific Express percentages, helper explanations, and illustrative preview', async () => {
      (global.fetch as any).mockImplementation(async (url: string, init?: any) => {
        const branchHeader = init?.headers?.['x-branch-id'];
        if (url.includes('/services')) {
          return { ok: true, json: async () => ({ success: true, data: mockServices }) };
        }
        if (url.includes('/garments')) {
          return { ok: true, json: async () => ({ success: true, data: mockGarments }) };
        }
        if (url.includes('/pricing')) {
          return { ok: true, json: async () => ({ success: true, data: mockPrices }) };
        }
        if (url.includes('/store/top-up-services')) {
          return { ok: true, json: async () => ({ success: true, data: mockTopUpServices }) };
        }
        if (url.includes('/store/config')) {
          if (branchHeader === 'store-kp-002') {
            return {
              ok: true,
              json: async () => ({
                id: 'store-kp-002',
                name: 'Alephata Branch',
                sameDayExpressEnabled: true,
                sameDayExpressSurchargePercent: 75,
                nextDayExpressEnabled: false,
                nextDayExpressSurchargePercent: null,
                topUpServices: mockTopUpServices,
              }),
            };
          }
          return {
            ok: true,
            json: async () => ({
              id: 'store-kp-001',
              name: 'Charholi Branch',
              sameDayExpressEnabled: true,
              sameDayExpressSurchargePercent: 100,
              nextDayExpressEnabled: true,
              nextDayExpressSurchargePercent: 50,
              topUpServices: mockTopUpServices,
            }),
          };
        }
        return { ok: true, json: async () => ({ success: true, data: [] }) };
      });

      const { rerender } = renderComponent();
      const expressTab = await screen.findByText('Express Service');
      fireEvent.click(expressTab);

      await waitFor(() => {
        expect(screen.getByText('SAME DAY EXPRESS')).toBeInTheDocument();
        expect(screen.getByText('NEXT DAY EXPRESS')).toBeInTheDocument();
        expect(screen.getAllByText('Additional Charge (%)').length).toBe(2);
        expect(
          screen.getByText(/100% additional charge = 2× normal service price\./i),
        ).toBeInTheDocument();
        expect(
          screen.getByText(/50% additional charge = 1\.5× normal service price\./i),
        ).toBeInTheDocument();
        expect(screen.getByLabelText('Same Day Express Percentage')).toHaveValue(100);
        expect(screen.getByLabelText('Next Day Express Percentage')).toHaveValue(50);
        expect(screen.getByText('₹1,000')).toBeInTheDocument();
        expect(screen.getByText('₹750')).toBeInTheDocument();
      });

      // Switch active branch to Alephata and verify reload clears stale Charholi values
      mockBranchState = {
        ...mockBranchState,
        activeBranchId: 'store-kp-002',
        activeBranch: { id: 'store-kp-002', name: 'Alephata Branch', code: 'ALEPHATA' },
      };

      rerender(
        <MemoryRouter initialEntries={['/catalog']}>
          <CatalogSettingsPage />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByLabelText('Same Day Express Percentage')).toHaveValue(75);
        expect(screen.getByLabelText('Next Day Express Percentage')).toHaveValue(null);
        expect(screen.getByRole('switch', { name: /Enable Next Day Express/i })).toHaveAttribute(
          'aria-checked',
          'false',
        );
      });
    });

    it('validates invalid or missing percentages before enabling and supports explicit 0%', async () => {
      (global.fetch as any).mockImplementation(async (url: string, init?: any) => {
        if (url.includes('/services')) {
          return { ok: true, json: async () => ({ success: true, data: mockServices }) };
        }
        if (url.includes('/garments')) {
          return { ok: true, json: async () => ({ success: true, data: mockGarments }) };
        }
        if (url.includes('/pricing')) {
          return { ok: true, json: async () => ({ success: true, data: mockPrices }) };
        }
        if (url.includes('/store/top-up-services')) {
          return { ok: true, json: async () => ({ success: true, data: mockTopUpServices }) };
        }
        if (url.includes('/store/config')) {
          if (init?.method === 'PATCH') {
            const body = JSON.parse(init.body || '{}');
            return {
              ok: true,
              json: async () => ({
                id: 'store-kp-001',
                name: 'Charholi Branch',
                sameDayExpressEnabled: body.sameDayExpressEnabled ?? false,
                sameDayExpressSurchargePercent: body.sameDayExpressSurchargePercent ?? null,
                nextDayExpressEnabled: body.nextDayExpressEnabled ?? false,
                nextDayExpressSurchargePercent: body.nextDayExpressSurchargePercent ?? null,
                topUpServices: mockTopUpServices,
              }),
            };
          }
          return {
            ok: true,
            json: async () => ({
              id: 'store-kp-001',
              name: 'Charholi Branch',
              sameDayExpressEnabled: false,
              sameDayExpressSurchargePercent: null,
              nextDayExpressEnabled: false,
              nextDayExpressSurchargePercent: null,
              topUpServices: mockTopUpServices,
            }),
          };
        }
        return { ok: true, json: async () => ({ success: true, data: [] }) };
      });

      renderComponent();
      fireEvent.click(await screen.findByText('Express Service'));

      await waitFor(() => {
        expect(screen.getByText('SAME DAY EXPRESS')).toBeInTheDocument();
      });

      // Enable Same Day Express WITHOUT entering a percentage -> validation error
      fireEvent.click(screen.getByRole('switch', { name: /Enable Same Day Express/i }));
      fireEvent.click(screen.getByRole('button', { name: /Save Same Day Express/i }));

      await waitFor(() => {
        expect(
          screen.getByText(
            /Please enter a valid non-negative surcharge percentage before enabling Same Day Express/i,
          ),
        ).toBeInTheDocument();
      });

      // Negative percentage -> validation error
      fireEvent.change(screen.getByLabelText('Same Day Express Percentage'), {
        target: { value: '-50' },
      });
      fireEvent.click(screen.getByRole('button', { name: /Save Same Day Express/i }));
      await waitFor(() => {
        expect(
          screen.getByText(
            /Same Day Express surcharge percentage must be a finite non-negative number/i,
          ),
        ).toBeInTheDocument();
      });

      // Explicitly configured 0% -> succeeds and PATCHes only Same Day Express
      fireEvent.change(screen.getByLabelText('Same Day Express Percentage'), {
        target: { value: '0' },
      });
      fireEvent.click(screen.getByRole('button', { name: /Save Same Day Express/i }));

      await waitFor(() => {
        expect(
          screen.getByText(/Same Day Express enabled for Charholi Branch \(\+0%\)/i),
        ).toBeInTheDocument();
      });

      expect(global.fetch).toHaveBeenCalledWith(
        expect.stringContaining('/store/config'),
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({ sameDayExpressEnabled: true, sameDayExpressSurchargePercent: 0 }),
        }),
      );
    });
  });
});
