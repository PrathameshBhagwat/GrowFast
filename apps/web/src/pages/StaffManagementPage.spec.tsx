import '@testing-library/jest-dom';
import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { StaffManagementPage } from './StaffManagementPage';
import { Role, type EmployeeDTO } from '@growfast/shared-types';

let mockCurrentRole: Role = Role.OWNER;
let mockActiveBranchId = 'store-kp-001';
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
      id: 'emp-owner-001',
      name: 'Amit Jangam',
      role: mockCurrentRole,
      storeId: 'store-kp-001',
    },
    logout: vi.fn(),
  }),
}));

vi.mock('../contexts/BranchContext', () => ({
  useBranch: () => ({
    activeBranchId: mockActiveBranchId,
    isAllBranches: false,
    branches: [
      { id: 'store-kp-001', name: 'Charholi Branch', code: 'CHARHOLI' },
      { id: 'store-kp-002', name: 'Alephata Branch', code: 'ALEPHATA' },
    ],
  }),
}));

const charholiStaff: EmployeeDTO[] = [
  {
    id: 'emp-1',
    name: 'Amit Jangam',
    role: Role.OWNER,
    phone: '9820011223',
    email: 'amit@growfast.in',
    storeId: 'store-kp-001',
    storeName: 'Charholi Branch',
    isActive: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'emp-2',
    name: 'Swapnil Shinde',
    role: Role.COUNTER,
    phone: '9888123456',
    email: 'swapnil@growfast.in',
    storeId: 'store-kp-001',
    storeName: 'Charholi Branch',
    isActive: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'emp-3',
    name: 'Legacy Manager',
    role: Role.MANAGER,
    phone: '9777123456',
    email: 'manager@growfast.in',
    storeId: 'store-kp-001',
    storeName: 'Charholi Branch',
    isActive: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
  {
    id: 'emp-4',
    name: 'Legacy Delivery Rider',
    role: Role.DELIVERY,
    phone: '9666123456',
    email: 'delivery@growfast.in',
    storeId: 'store-kp-001',
    storeName: 'Charholi Branch',
    isActive: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
];

const alephatStaff: EmployeeDTO[] = [
  {
    id: 'emp-5',
    name: 'Prathamesh Bhagwat',
    role: Role.COUNTER,
    phone: '9834820606',
    email: 'prathamesh@gmail.com',
    storeId: 'store-kp-002',
    storeName: 'Alephata Branch',
    isActive: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  },
];

function mockFetchForBranch() {
  global.fetch = vi.fn().mockImplementation((url: string) => {
    if (url.includes('/employees')) {
      // Determine which branch the fetch is querying
      const isAlephata = url.includes('storeId=store-kp-002') || url.includes('store-kp-002');
      const data = isAlephata ? alephatStaff : charholiStaff;
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ success: true, data }),
      });
    }
    return Promise.reject(new Error('Unknown url'));
  });
}

describe('StaffManagementPage (Staff Roles Simplification & Management)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCurrentRole = Role.OWNER;
    mockActiveBranchId = 'store-kp-001';
    mockFetchForBranch();
  });

  it('1. Role filter dropdown contains EXACTLY All Roles, Owner and Counter options, removing Manager and Delivery', async () => {
    render(
      <MemoryRouter>
        <StaffManagementPage />
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByLabelText(/Filter by Role/i)).toBeInTheDocument());

    const filterSelect = screen.getByLabelText(/Filter by Role/i) as HTMLSelectElement;
    const options = Array.from(filterSelect.options);

    // Exactly 3 options: All Roles, Owner, Counter
    expect(options).toHaveLength(3);
    expect(options[0].value).toBe('ALL');
    expect(options[0].text).toBe('All Roles');
    expect(options[1].value).toBe(Role.OWNER);
    expect(options[1].text).toBe('Owner');
    expect(options[2].value).toBe(Role.COUNTER);
    expect(options[2].text).toBe('Counter');

    // Confirm Manager and Delivery are completely removed from filter
    const optionValues = options.map((opt) => opt.value);
    expect(optionValues).not.toContain(Role.MANAGER);
    expect(optionValues).not.toContain(Role.DELIVERY);
  });

  it('1b. Role filter defaults to All Roles and accurately filters by Owner and Counter', async () => {
    render(
      <MemoryRouter>
        <StaffManagementPage />
      </MemoryRouter>,
    );

    // Initial state: filter is ALL, shows both Amit Jangam and Swapnil Shinde
    await waitFor(() => {
      expect(screen.getByText(/Amit Jangam/i)).toBeInTheDocument();
      expect(screen.getByText(/Swapnil Shinde/i)).toBeInTheDocument();
    });

    // Switch filter to OWNER
    const filterSelect = screen.getByLabelText(/Filter by Role/i) as HTMLSelectElement;
    fireEvent.change(filterSelect, { target: { value: Role.OWNER } });

    await waitFor(() => {
      expect(screen.getByText(/Amit Jangam/i)).toBeInTheDocument();
      expect(screen.queryByText(/Swapnil Shinde/i)).not.toBeInTheDocument();
    });

    // Switch filter to COUNTER
    fireEvent.change(filterSelect, { target: { value: Role.COUNTER } });

    await waitFor(() => {
      expect(screen.getByText(/Swapnil Shinde/i)).toBeInTheDocument();
      expect(screen.queryByText(/Amit Jangam/i)).not.toBeInTheDocument();
    });

    // Search within COUNTER filter
    const searchInput = screen.getByPlaceholderText(/Search staff by name, phone, email/i);
    fireEvent.change(searchInput, { target: { value: 'Swapnil' } });

    await waitFor(() => {
      expect(screen.getByText(/Swapnil Shinde/i)).toBeInTheDocument();
    });

    // Non-matching search query yields empty result
    fireEvent.change(searchInput, { target: { value: 'NonExistent' } });
    await waitFor(() => {
      expect(screen.queryByText(/Swapnil Shinde/i)).not.toBeInTheDocument();
      expect(screen.getByText(/No Staff Accounts Found/i)).toBeInTheDocument();
    });
  });

  it('2. Add Staff Modal role dropdown displays EXACTLY two options: Owner and Counter Staff', async () => {
    render(
      <MemoryRouter>
        <StaffManagementPage />
      </MemoryRouter>,
    );

    // Wait for data load
    await waitFor(() => expect(screen.getByText(/Add Staff Member/i)).toBeInTheDocument());

    // Click Add Staff Member
    fireEvent.click(screen.getByText(/Add Staff Member/i));

    // Find the role select element
    const roleSelect = screen.getByLabelText(/Role \*/i) as HTMLSelectElement;
    expect(roleSelect).toBeInTheDocument();

    const options = Array.from(roleSelect.options);
    expect(options).toHaveLength(2);

    expect(options[0].value).toBe(Role.OWNER);
    expect(options[0].text).toBe('Owner');

    expect(options[1].value).toBe(Role.COUNTER);
    expect(options[1].text).toBe('Counter Staff');

    // Verify MANAGER and DELIVERY are completely absent
    const optionValues = options.map((opt) => opt.value);
    expect(optionValues).not.toContain(Role.MANAGER);
    expect(optionValues).not.toContain(Role.DELIVERY);
    expect(optionValues).not.toContain('MANAGER');
    expect(optionValues).not.toContain('DELIVERY');
  });

  it('3. Successfully submits new Counter Staff account with canonical role and 4-6 digit PIN', async () => {
    render(
      <MemoryRouter>
        <StaffManagementPage />
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByText(/Add Staff Member/i)).toBeInTheDocument());
    fireEvent.click(screen.getByText(/Add Staff Member/i));

    // Fill form
    fireEvent.change(screen.getByPlaceholderText(/e.g. Swapnil Shinde/i), {
      target: { value: 'New Counter Assistant' },
    });
    fireEvent.change(screen.getByPlaceholderText(/4-6 numeric digits/i), {
      target: { value: '445566' },
    });

    // Role defaults to COUNTER
    const roleSelect = screen.getByLabelText(/Role \*/i) as HTMLSelectElement;
    expect(roleSelect.value).toBe(Role.COUNTER);

    // Mock successful post response
    (global.fetch as any).mockImplementationOnce((url: string, opts: any) => {
      if (opts.method === 'POST') {
        const body = JSON.parse(opts.body);
        expect(body.role).toBe(Role.COUNTER);
        expect(body.name).toBe('New Counter Assistant');
        expect(body.pin).toBe('445566');
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              success: true,
              data: {
                id: 'emp-new-001',
                name: body.name,
                role: body.role,
                storeId: body.storeId,
                isActive: true,
              },
            }),
        });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ data: [] }) });
    });

    fireEvent.click(screen.getByRole('button', { name: /Create Staff Account/i }));

    await waitFor(() => {
      expect(screen.getAllByText(/New Counter Assistant/i).length).toBeGreaterThanOrEqual(1);
    });
  });

  it('4. Role dropdown satisfies minimum 44px interactive touch target', async () => {
    render(
      <MemoryRouter>
        <StaffManagementPage />
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByText(/Add Staff Member/i)).toBeInTheDocument());
    fireEvent.click(screen.getByText(/Add Staff Member/i));

    const roleSelect = screen.getByLabelText(/Role \*/i);
    expect(roleSelect).toHaveStyle({ minHeight: '44px' });
  });

  it('5. Branch switch triggers automatic re-fetch with correct storeId — no manual refresh needed', async () => {
    // Start at Charholi
    mockActiveBranchId = 'store-kp-001';

    const { rerender } = render(
      <MemoryRouter>
        <StaffManagementPage />
      </MemoryRouter>,
    );

    // Should show Charholi staff
    await waitFor(() => {
      expect(screen.getByText(/Amit Jangam/i)).toBeInTheDocument();
      expect(screen.getByText(/Swapnil Shinde/i)).toBeInTheDocument();
    });

    // Record how many fetch calls occurred at Charholi
    const fetchCountBefore = (global.fetch as any).mock.calls.length;

    // Simulate branch switch to Alephata (BranchContext update)
    mockActiveBranchId = 'store-kp-002';

    rerender(
      <MemoryRouter>
        <StaffManagementPage />
      </MemoryRouter>,
    );

    // After branch switch, the component should automatically fetch Alephata staff
    await waitFor(() => {
      expect(screen.getByText(/Prathamesh Bhagwat/i)).toBeInTheDocument();
    });

    // Charholi-only staff should NOT appear
    expect(screen.queryByText(/Swapnil Shinde/i)).not.toBeInTheDocument();

    // Verify an additional fetch was fired (not stale data)
    expect((global.fetch as any).mock.calls.length).toBeGreaterThan(fetchCountBefore);

    // Verify the latest fetch used the correct storeId
    const lastFetchUrl = (global.fetch as any).mock.calls.at(-1)?.[0] as string;
    expect(lastFetchUrl).toContain('storeId=store-kp-002');
  });

  it('6. Switching back and forth between branches displays correct staff each time', async () => {
    mockActiveBranchId = 'store-kp-001';

    const { rerender } = render(
      <MemoryRouter>
        <StaffManagementPage />
      </MemoryRouter>,
    );

    // Charholi staff visible
    await waitFor(() => {
      expect(screen.getByText(/Amit Jangam/i)).toBeInTheDocument();
    });

    // Switch to Alephata
    mockActiveBranchId = 'store-kp-002';
    rerender(
      <MemoryRouter>
        <StaffManagementPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/Prathamesh Bhagwat/i)).toBeInTheDocument();
      expect(screen.queryByText(/Amit Jangam/i)).not.toBeInTheDocument();
    });

    // Switch back to Charholi
    mockActiveBranchId = 'store-kp-001';
    rerender(
      <MemoryRouter>
        <StaffManagementPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/Amit Jangam/i)).toBeInTheDocument();
      expect(screen.queryByText(/Prathamesh Bhagwat/i)).not.toBeInTheDocument();
    });
  });

  it('7. API request includes correct x-store-id and x-branch-id headers for active branch', async () => {
    mockActiveBranchId = 'store-kp-002';

    render(
      <MemoryRouter>
        <StaffManagementPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/Prathamesh Bhagwat/i)).toBeInTheDocument();
    });

    // Verify the last fetch call used correct headers
    const lastCall = (global.fetch as any).mock.calls.at(-1);
    const headers = lastCall?.[1]?.headers || {};
    expect(headers['x-store-id']).toBe('store-kp-002');
    expect(headers['x-branch-id']).toBe('store-kp-002');
    expect(headers['Authorization']).toBe('Bearer mock-token');
  });
});
