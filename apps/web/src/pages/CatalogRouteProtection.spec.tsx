import '@testing-library/jest-dom';
import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { ProtectedRoute } from '../components/ProtectedRoute';
import { CatalogSettingsPage } from './CatalogSettingsPage';
import { MasterDataPage } from './MasterDataPage';
import { Role } from '@growfast/shared-types';

vi.mock('./CatalogSettingsPage', () => ({
  CatalogSettingsPage: () => (
    <div data-testid="catalog-settings-page">Garment Catalog Master View</div>
  ),
}));

vi.mock('./MasterDataPage', () => ({
  MasterDataPage: () => <div data-testid="master-data-page">Master Data Page Content</div>,
}));

let mockEmployee: any = {
  id: 'emp-owner-001',
  name: 'Prathamesh',
  role: Role.OWNER,
  storeId: 'store-kp-001',
};

let mockIsAuthenticated = true;
let mockIsLoading = false;

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    token: 'valid-token',
    employee: mockEmployee,
    isAuthenticated: mockIsAuthenticated,
    isLoading: mockIsLoading,
    login: vi.fn(),
    logout: vi.fn(),
  }),
}));

describe('Catalog Route Protection via ProtectedRoute', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsAuthenticated = true;
    mockIsLoading = false;
    mockEmployee = {
      id: 'emp-owner-001',
      name: 'Prathamesh',
      role: Role.OWNER,
      storeId: 'store-kp-001',
    };
  });

  describe('1. Direct URL Route Protection (/catalog)', () => {
    it('allows OWNER to access /catalog route and renders Catalog page', () => {
      mockEmployee = {
        id: 'emp-owner-001',
        name: 'Prathamesh',
        role: Role.OWNER,
        storeId: 'store-kp-001',
      };

      render(
        <MemoryRouter initialEntries={['/catalog']}>
          <Routes>
            <Route
              path="/catalog"
              element={
                <ProtectedRoute allowedRoles={[Role.OWNER]}>
                  <CatalogSettingsPage />
                </ProtectedRoute>
              }
            />
          </Routes>
        </MemoryRouter>,
      );

      expect(screen.getByTestId('catalog-settings-page')).toBeInTheDocument();
      expect(screen.queryByText('Access Denied')).not.toBeInTheDocument();
    });

    it('blocks COUNTER from accessing /catalog route and displays Access Denied screen', () => {
      mockEmployee = {
        id: 'emp-counter-001',
        name: 'Swapnil Shinde',
        role: Role.COUNTER,
        storeId: 'store-kp-001',
      };

      render(
        <MemoryRouter initialEntries={['/catalog']}>
          <Routes>
            <Route
              path="/catalog"
              element={
                <ProtectedRoute allowedRoles={[Role.OWNER]}>
                  <CatalogSettingsPage />
                </ProtectedRoute>
              }
            />
          </Routes>
        </MemoryRouter>,
      );

      expect(screen.getByText('Access Denied')).toBeInTheDocument();
      expect(screen.queryByTestId('catalog-settings-page')).not.toBeInTheDocument();
    });

    it('blocks MANAGER from accessing /catalog route and displays Access Denied screen', () => {
      mockEmployee = {
        id: 'emp-mgr-001',
        name: 'Store Manager',
        role: Role.MANAGER,
        storeId: 'store-kp-001',
      };

      render(
        <MemoryRouter initialEntries={['/catalog']}>
          <Routes>
            <Route
              path="/catalog"
              element={
                <ProtectedRoute allowedRoles={[Role.OWNER]}>
                  <CatalogSettingsPage />
                </ProtectedRoute>
              }
            />
          </Routes>
        </MemoryRouter>,
      );

      expect(screen.getByText('Access Denied')).toBeInTheDocument();
      expect(screen.queryByTestId('catalog-settings-page')).not.toBeInTheDocument();
    });

    it('blocks DELIVERY from accessing /catalog route and displays Access Denied screen', () => {
      mockEmployee = {
        id: 'emp-del-001',
        name: 'Delivery Rider',
        role: Role.DELIVERY,
        storeId: 'store-kp-001',
      };

      render(
        <MemoryRouter initialEntries={['/catalog']}>
          <Routes>
            <Route
              path="/catalog"
              element={
                <ProtectedRoute allowedRoles={[Role.OWNER]}>
                  <CatalogSettingsPage />
                </ProtectedRoute>
              }
            />
          </Routes>
        </MemoryRouter>,
      );

      expect(screen.getByText('Access Denied')).toBeInTheDocument();
      expect(screen.queryByTestId('catalog-settings-page')).not.toBeInTheDocument();
    });
  });

  describe('2. Direct URL Route Protection (/master-data)', () => {
    it('allows OWNER to access /master-data route', () => {
      mockEmployee = {
        id: 'emp-owner-001',
        name: 'Prathamesh',
        role: Role.OWNER,
        storeId: 'store-kp-001',
      };

      render(
        <MemoryRouter initialEntries={['/master-data']}>
          <Routes>
            <Route
              path="/master-data"
              element={
                <ProtectedRoute allowedRoles={[Role.OWNER]}>
                  <MasterDataPage />
                </ProtectedRoute>
              }
            />
          </Routes>
        </MemoryRouter>,
      );

      expect(screen.getByTestId('master-data-page')).toBeInTheDocument();
      expect(screen.queryByText('Access Denied')).not.toBeInTheDocument();
    });

    it('blocks non-owner roles from accessing /master-data route and displays Access Denied', () => {
      for (const role of [Role.COUNTER, Role.MANAGER, Role.DELIVERY]) {
        mockEmployee = {
          id: `emp-${role.toLowerCase()}-001`,
          name: 'Staff Test',
          role: role as Role,
          storeId: 'store-kp-001',
        };

        const { unmount } = render(
          <MemoryRouter initialEntries={['/master-data']}>
            <Routes>
              <Route
                path="/master-data"
                element={
                  <ProtectedRoute allowedRoles={[Role.OWNER]}>
                    <MasterDataPage />
                  </ProtectedRoute>
                }
              />
            </Routes>
          </MemoryRouter>,
        );

        expect(screen.getByText('Access Denied')).toBeInTheDocument();
        expect(screen.queryByTestId('master-data-page')).not.toBeInTheDocument();
        unmount();
      }
    });
  });
});
