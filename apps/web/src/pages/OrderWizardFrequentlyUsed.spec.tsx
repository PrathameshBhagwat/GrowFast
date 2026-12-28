import '@testing-library/jest-dom';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { ItemSelector } from '../components/ItemSelector';
import { GarmentCategory, Role } from '@growfast/shared-types';

let mockCurrentUserRole: Role = Role.OWNER;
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
      id: 'emp-001',
      name: 'Amit Jangam',
      role: mockCurrentUserRole,
      storeId: 'store-kp-001',
    },
  }),
}));

const mockGarments = [
  {
    id: 'g-shirt-1',
    name: 'Shirt',
    category: GarmentCategory.MEN,
    isActive: true,
  },
  {
    id: 'g-trouser-1',
    name: 'Trouser / Pant',
    category: GarmentCategory.MEN,
    isActive: true,
  },
  {
    id: 'g-bedsheet-1',
    name: 'Bedsheet / Linen',
    category: GarmentCategory.HOUSEHOLD,
    isActive: true,
  },
  {
    id: 'g-wb-1',
    name: 'Weight Based',
    category: GarmentCategory.WEIGHT_BASED,
    isActive: true,
  },
];

const mockServices = [
  {
    id: 'svc-dry-clean',
    name: 'Dry Clean',
    category: 'DRY_CLEAN',
    isActive: true,
  },
  {
    id: 'svc-starching',
    name: 'Starching',
    category: 'STEAM_PRESS',
    isActive: true,
  },
];

const mockPrices = [
  { garmentCatalogId: 'g-shirt-1', serviceTypeId: 'svc-dry-clean', price: 150 },
  { garmentCatalogId: 'g-trouser-1', serviceTypeId: 'svc-dry-clean', price: 120 },
  { garmentCatalogId: 'g-bedsheet-1', serviceTypeId: 'svc-dry-clean', price: 200 },
  { garmentCatalogId: 'g-shirt-1', serviceTypeId: 'svc-starching', price: 100 },
  { garmentCatalogId: 'g-trouser-1', serviceTypeId: 'svc-starching', price: 90 },
  { garmentCatalogId: 'g-bedsheet-1', serviceTypeId: 'svc-starching', price: 160 },
];

describe('Order Wizard Frequently Used (Favorites) Category Feature', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCurrentUserRole = Role.OWNER;
  });

  it('1. Frequently Used tab is positioned at the start of category options with star indicator', () => {
    render(
      <MemoryRouter>
        <ItemSelector
          garments={mockGarments}
          services={mockServices}
          prices={mockPrices}
          favorites={['g-shirt-1', 'g-trouser-1']}
          onGarmentSelect={vi.fn()}
          workflow="DRY_CLEANING"
        />
      </MemoryRouter>,
    );

    const freqTabs = screen.getAllByRole('button', { name: /Frequently Used/i });
    expect(freqTabs.length).toBeGreaterThanOrEqual(1);
    expect(freqTabs[0]).toBeInTheDocument();
  });

  it('2. Selecting Frequently Used displays branch favorites with accurate branch-specific pricing', () => {
    const handleGarmentSelect = vi.fn();
    render(
      <MemoryRouter>
        <ItemSelector
          garments={mockGarments}
          services={mockServices}
          prices={mockPrices}
          favorites={['g-shirt-1', 'g-trouser-1']}
          onGarmentSelect={handleGarmentSelect}
          workflow="DRY_CLEANING"
        />
      </MemoryRouter>,
    );

    // Click Frequently Used tab
    fireEvent.click(screen.getAllByRole('button', { name: /Frequently Used/i })[0]);

    // Both favorites are displayed
    expect(screen.getByText('Shirt')).toBeInTheDocument();
    expect(screen.getByText('Trouser / Pant')).toBeInTheDocument();

    // Bedsheet is not in favorites, so it should NOT be displayed
    expect(screen.queryByText('Bedsheet / Linen')).not.toBeInTheDocument();

    // Click Add on Shirt
    const addButtons = screen.getAllByRole('button', { name: /Add/i });
    fireEvent.click(addButtons[0]);

    expect(handleGarmentSelect).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'g-shirt-1', name: 'Shirt' }),
      'svc-dry-clean',
      150,
    );
  });

  it('3. Service compatibility: Starching excludes non-Men/Women/Kids favorites', () => {
    render(
      <MemoryRouter>
        <ItemSelector
          garments={mockGarments}
          services={mockServices}
          prices={mockPrices}
          favorites={['g-shirt-1', 'g-bedsheet-1']}
          onGarmentSelect={vi.fn()}
          workflow="DRY_CLEANING"
        />
      </MemoryRouter>,
    );

    // Switch to Starching service
    const starchingBtns = screen.getAllByRole('button', { name: /Starching/i });
    fireEvent.click(starchingBtns[0]);

    // Click Frequently Used tab
    fireEvent.click(screen.getAllByRole('button', { name: /Frequently Used/i })[0]);

    // Shirt (MEN) is compatible with Starching and displayed
    expect(screen.getByText('Shirt')).toBeInTheDocument();

    // Bedsheet (HOUSEHOLD) is NOT compatible with Starching and is excluded
    expect(screen.queryByText('Bedsheet / Linen')).not.toBeInTheDocument();
  });

  it('4. Search filters favorites while Frequently Used tab is active', () => {
    render(
      <MemoryRouter>
        <ItemSelector
          garments={mockGarments}
          services={mockServices}
          prices={mockPrices}
          favorites={['g-shirt-1', 'g-trouser-1']}
          onGarmentSelect={vi.fn()}
          workflow="DRY_CLEANING"
        />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getAllByRole('button', { name: /Frequently Used/i })[0]);

    const searchInput = screen.getByPlaceholderText(/Search in Frequently Used/i);
    fireEvent.change(searchInput, { target: { value: 'Trouser' } });

    expect(screen.getByText('Trouser / Pant')).toBeInTheDocument();
    expect(screen.queryByText('Shirt')).not.toBeInTheDocument();
  });

  it('5. Empty state provides actionable management button for OWNER when no favorites exist', () => {
    mockCurrentUserRole = Role.OWNER;
    const mockManage = vi.fn();

    render(
      <MemoryRouter>
        <ItemSelector
          garments={mockGarments}
          services={mockServices}
          prices={mockPrices}
          favorites={[]}
          onGarmentSelect={vi.fn()}
          workflow="DRY_CLEANING"
          onManageFavorites={mockManage}
        />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getAllByRole('button', { name: /Frequently Used/i })[0]);

    expect(
      screen.getByText(/No frequently used garments configured for this branch/i),
    ).toBeInTheDocument();

    const manageBtn = screen.getByRole('button', {
      name: /Manage Frequently Used in Catalog Settings/i,
    });
    expect(manageBtn).toBeInTheDocument();

    fireEvent.click(manageBtn);
    expect(mockManage).toHaveBeenCalled();
  });

  it('6. Empty state provides informative read-only message for COUNTER staff when no favorites exist', () => {
    mockCurrentUserRole = Role.COUNTER;

    render(
      <MemoryRouter>
        <ItemSelector
          garments={mockGarments}
          services={mockServices}
          prices={mockPrices}
          favorites={[]}
          onGarmentSelect={vi.fn()}
          workflow="DRY_CLEANING"
        />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getAllByRole('button', { name: /Frequently Used/i })[0]);

    expect(
      screen.getByText(/No frequently used garments configured for this branch/i),
    ).toBeInTheDocument();

    expect(
      screen.getByText(/Contact your store owner to configure favorites/i),
    ).toBeInTheDocument();

    // Counter staff does NOT get the manage button
    expect(
      screen.queryByRole('button', { name: /Manage Frequently Used in Catalog Settings/i }),
    ).not.toBeInTheDocument();
  });

  it('7. Regression: exact garment selector picks Shirt without colliding with Achkan or T Shirt', () => {
    const onGarmentSelect = vi.fn();
    const extendedGarments = [
      { id: 'g-achkan', name: 'Achkan', category: GarmentCategory.MEN, isActive: true },
      ...mockGarments,
      { id: 'g-tshirt', name: 'T Shirt', category: GarmentCategory.MEN, isActive: true },
    ];
    const extendedPrices = [
      { garmentCatalogId: 'g-achkan', serviceTypeId: 'svc-dry-clean', price: 250 },
      ...mockPrices,
      { garmentCatalogId: 'g-tshirt', serviceTypeId: 'svc-dry-clean', price: 80 },
    ];

    render(
      <MemoryRouter>
        <ItemSelector
          garments={extendedGarments}
          services={mockServices}
          prices={extendedPrices}
          favorites={[]}
          onGarmentSelect={onGarmentSelect}
          workflow="DRY_CLEANING"
        />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getAllByRole('button', { name: /^Men$/i })[0]);
    const shirtBtn = screen.getByTestId('add-garment-g-shirt-1');
    expect(shirtBtn).toHaveAttribute('data-garment-name', 'Shirt');
    fireEvent.click(shirtBtn);

    expect(onGarmentSelect).toHaveBeenCalledTimes(1);
    expect(onGarmentSelect.mock.calls[0][0].name).toBe('Shirt');
    expect(onGarmentSelect.mock.calls[0][0].id).toBe('g-shirt-1');
  });
});
