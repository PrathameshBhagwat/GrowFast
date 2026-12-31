import '@testing-library/jest-dom';
import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { TagDesignerPage } from './TagDesignerPage';
import { TagDesignApi } from '../services/tag-design.api';
import { Role, REFERENCE_TAG_DESIGN, type TagDesignConfig } from '@growfast/shared-types';

const mockNavigate = vi.fn();
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

let mockCurrentRole: Role = Role.OWNER;

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    token: 'mock-owner-token',
    employee: {
      id: 'emp-owner-001',
      name: 'Owner Boss',
      role: mockCurrentRole,
      storeId: 'store-1',
      storeName: 'A Laundry',
    },
    logout: vi.fn(),
  }),
}));

vi.mock('../services/tag-design.api', () => ({
  TagDesignApi: {
    getDesign: vi.fn(),
    saveDesign: vi.fn(),
    resetDesign: vi.fn(),
    getHistory: vi.fn(),
    downloadFont: vi.fn(),
  },
}));

describe('TagDesignerPage (Design Tags Specification)', { timeout: 15000 }, () => {
  const mockDesign: TagDesignConfig = {
    ...REFERENCE_TAG_DESIGN,
    name: 'Initial Store Design',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockCurrentRole = Role.OWNER;
    (TagDesignApi.getDesign as any).mockResolvedValue(mockDesign);
    (TagDesignApi.saveDesign as any).mockImplementation(async (layout: TagDesignConfig) => ({
      success: true,
      data: layout,
      message: 'Saved',
    }));
    (TagDesignApi.resetDesign as any).mockResolvedValue({
      success: true,
      data: REFERENCE_TAG_DESIGN,
      message: 'Reset',
    });
    (TagDesignApi.getHistory as any).mockResolvedValue({
      success: true,
      data: [
        {
          version: 1,
          updatedAt: '2026-10-18T10:00:00.000Z',
          updatedByName: 'Prathamesh',
          updatedByEmail: 'owner@growfast.com',
          changesSummary: 'Initial baseline canonical design.',
        },
      ],
    });
    (TagDesignApi.downloadFont as any).mockResolvedValue(undefined);
    window.print = vi.fn();
    window.confirm = vi.fn(() => true);
  });

  it('loads active design and displays controls and live preview', async () => {
    render(
      <MemoryRouter>
        <TagDesignerPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Design Tags')).toBeInTheDocument();
    });

    // General Tag Settings
    expect(screen.getByText('General Tag Settings')).toBeInTheDocument();
    expect(screen.getByLabelText('Width')).toHaveValue('1.5 in');
    expect(screen.getByLabelText('Height')).toHaveValue('1.5 in');
    expect(screen.getByLabelText('Printer')).toHaveValue('TSC TE244');
    expect(screen.getByLabelText(/Wet Strength Paper/i)).toBeInTheDocument();

    // 11 Reference Fields check
    expect(screen.getByText('BarCode')).toBeInTheDocument();
    expect(screen.getByText('QRCode')).toBeInTheDocument();
    expect(screen.getByText('Booking No.')).toBeInTheDocument();
    expect(screen.getByText('Customer')).toBeInTheDocument();
    expect(screen.getByText('Address')).toBeInTheDocument();
    expect(screen.getByText('Process')).toBeInTheDocument();
    expect(screen.getByText('Item Total')).toBeInTheDocument();
    expect(screen.getByText('Remark')).toBeInTheDocument();
    expect(screen.getByText('Colour')).toBeInTheDocument();
    expect(screen.getByText('Booking Date')).toBeInTheDocument();
    expect(screen.getByText('Due Date')).toBeInTheDocument();

    // Live preview
    expect(screen.getByText('Live Tag Preview')).toBeInTheDocument();
    expect(screen.getByText(/Preview Sample Data/i)).toBeInTheDocument();

    // Action buttons
    expect(screen.getByRole('button', { name: /save design/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /reset default/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /download font/i })).toBeInTheDocument();
  });

  it('toggles print visibility on fields', async () => {
    render(
      <MemoryRouter>
        <TagDesignerPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Design Tags')).toBeInTheDocument();
    });

    const toggleCustomerBtn = screen.getByRole('button', {
      name: /toggle print for customer/i,
    });
    expect(toggleCustomerBtn).toHaveTextContent('Print: Yes');

    fireEvent.click(toggleCustomerBtn);
    expect(toggleCustomerBtn).toHaveTextContent('Print: No');

    fireEvent.click(toggleCustomerBtn);
    expect(toggleCustomerBtn).toHaveTextContent('Print: Yes');
  });

  it('reorders fields using move up and move down buttons', async () => {
    render(
      <MemoryRouter>
        <TagDesignerPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Design Tags')).toBeInTheDocument();
    });

    // Move QRCode up (from index 1 to index 0)
    const moveUpQRCodeBtn = screen.getByRole('button', {
      name: /move qrcode up/i,
    });
    fireEvent.click(moveUpQRCodeBtn);

    // QRCode is now first
    const firstRowMoveUpBtn = screen.getByRole('button', {
      name: /move qrcode up/i,
    });
    expect(firstRowMoveUpBtn).toBeDisabled();
  });

  it('updates general settings: width, height, printer, and wet strength paper', async () => {
    render(
      <MemoryRouter>
        <TagDesignerPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Design Tags')).toBeInTheDocument();
    });

    const widthSelect = screen.getByLabelText('Width');
    fireEvent.change(widthSelect, { target: { value: '2.0 in' } });
    expect(widthSelect).toHaveValue('2.0 in');

    const printerSelect = screen.getByLabelText('Printer');
    fireEvent.change(printerSelect, { target: { value: 'Zebra ZD220 / ZD230' } });
    expect(printerSelect).toHaveValue('Zebra ZD220 / ZD230');

    const wetStrengthCheckbox = screen.getByLabelText(/Wet Strength Paper/i);
    expect(wetStrengthCheckbox).toBeChecked();
    fireEvent.click(wetStrengthCheckbox);
    expect(wetStrengthCheckbox).not.toBeChecked();

    // Verify unsaved changes badge appears
    expect(screen.getByText('Unsaved Changes')).toBeInTheDocument();
  });

  it('handles workshop prepone due date toggle and days stepper', async () => {
    render(
      <MemoryRouter>
        <TagDesignerPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Design Tags')).toBeInTheDocument();
    });

    const preponeCheckbox = screen.getByLabelText(
      /Select to bring forward\/Prepone Due Date for Workshop tags only/i,
    );
    expect(preponeCheckbox).not.toBeChecked();

    fireEvent.click(preponeCheckbox);
    expect(preponeCheckbox).toBeChecked();

    const daysInput = document.getElementById('workshop-prepone-days-input') as HTMLInputElement;
    expect(daysInput).toBeEnabled();
    fireEvent.change(daysInput, { target: { value: '2' } });
    expect(daysInput.value).toBe('2');
  });

  it('saves design when Save Design button is clicked', async () => {
    render(
      <MemoryRouter>
        <TagDesignerPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Design Tags')).toBeInTheDocument();
    });

    const saveBtn = screen.getByRole('button', { name: /save design/i });
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(TagDesignApi.saveDesign).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/saved successfully/i)).toBeInTheDocument();
    });
  });

  it('resets design back to reference default layout on confirmation', async () => {
    render(
      <MemoryRouter>
        <TagDesignerPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Design Tags')).toBeInTheDocument();
    });

    const resetBtn = screen.getByRole('button', { name: /reset default/i });
    fireEvent.click(resetBtn);

    expect(window.confirm).toHaveBeenCalled();
    await waitFor(() => {
      expect(TagDesignApi.resetDesign).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/reset to canonical reference default/i)).toBeInTheDocument();
    });
  });

  it('triggers font download when Download Font button is clicked', async () => {
    render(
      <MemoryRouter>
        <TagDesignerPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Design Tags')).toBeInTheDocument();
    });

    const downloadBtn = screen.getByRole('button', { name: /download font/i });
    fireEvent.click(downloadBtn);

    await waitFor(() => {
      expect(TagDesignApi.downloadFont).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/C39HrP36DmT\.ttf downloaded successfully/i)).toBeInTheDocument();
    });
  });

  it('opens history modal when History button is clicked', async () => {
    render(
      <MemoryRouter>
        <TagDesignerPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Design Tags')).toBeInTheDocument();
    });

    const historyBtn = screen.getByRole('button', { name: /history/i });
    fireEvent.click(historyBtn);

    await waitFor(() => {
      expect(screen.getByText(/Tag Design Change History/i)).toBeInTheDocument();
      expect(screen.getByText(/Initial baseline canonical design/i)).toBeInTheDocument();
    });
  });

  it('rejects access for non-owner employees and renders access denied card', async () => {
    mockCurrentRole = Role.COUNTER;

    render(
      <MemoryRouter>
        <TagDesignerPage />
      </MemoryRouter>,
    );

    expect(screen.getByText('Owner Access Required')).toBeInTheDocument();
    expect(
      screen.getByText(/Only authenticated Store Owners have permission/i),
    ).toBeInTheDocument();
    expect(screen.queryByText('General Tag Settings')).not.toBeInTheDocument();
  });

  it('renders LoadingState initially then smoothly transitions to loaded view without hook order violations', async () => {
    let resolveDesign: (val: any) => void;
    const delayedPromise = new Promise((resolve) => {
      resolveDesign = resolve;
    });
    (TagDesignApi.getDesign as any).mockImplementation(() => delayedPromise);

    render(
      <MemoryRouter>
        <TagDesignerPage />
      </MemoryRouter>,
    );

    // Initial loading state must be visible
    expect(screen.getByText(/Loading Design Tags\.\.\./i)).toBeInTheDocument();

    // Resolve design and transition out of loading
    resolveDesign!(mockDesign);

    await waitFor(() => {
      expect(screen.getByText('Design Tags')).toBeInTheDocument();
    });
    expect(screen.getByText('General Tag Settings')).toBeInTheDocument();
  });

  it('handles API loading failure with error message banner without crashing or violating hook order', async () => {
    (TagDesignApi.getDesign as any).mockRejectedValue(new Error('Network failure'));

    render(
      <MemoryRouter>
        <TagDesignerPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Design Tags')).toBeInTheDocument();
    });
    expect(screen.getByText(/Network failure/i)).toBeInTheDocument();
    expect(screen.getByText('General Tag Settings')).toBeInTheDocument();
  });

  it('cycles sample presets cleanly without changing hook counts or orders', async () => {
    render(
      <MemoryRouter>
        <TagDesignerPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Design Tags')).toBeInTheDocument();
    });

    const sampleSelect = screen.getByLabelText(/Sample Data Scenario:/i);
    fireEvent.change(sampleSelect, { target: { value: '1' } });

    await waitFor(() => {
      expect(screen.getByText(/Silk Saree/i)).toBeInTheDocument();
    });

    fireEvent.change(sampleSelect, { target: { value: '2' } });

    await waitFor(() => {
      expect(screen.getByText(/Silk Saree/i)).toBeInTheDocument();
    });
  });

  it('blocks Test Print Sample Tag cleanly on bridge failure without triggering window.print() fallback', async () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string) {
      if (kind !== '2d') return null;
      const w = this.width || 320;
      const h = this.height || 320;
      const data = new Uint8ClampedArray(w * h * 4);
      data.fill(255);
      return {
        imageSmoothingEnabled: false,
        fillStyle: '#ffffff',
        font: '',
        textAlign: 'center',
        textBaseline: 'top',
        fillRect: () => {},
        measureText: (txt: string) => ({ width: txt.length * 10 }),
        fillText: () => {},
        getImageData: () => ({ data, width: w, height: h }),
      } as unknown as CanvasRenderingContext2D;
    } as any;

    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('Failed to fetch')) as any;

    try {
      render(
        <MemoryRouter>
          <TagDesignerPage />
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByText('Design Tags')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('button', { name: /Test Print Sample Tag/i }));

      await waitFor(() => {
        expect(
          screen.getByText(
            /Printer Bridge Not Running — Install or open GrowFast Printing Service/i,
          ),
        ).toBeInTheDocument();
      });
      expect(printSpy).not.toHaveBeenCalled();
    } finally {
      HTMLCanvasElement.prototype.getContext = origGetContext;
      globalThis.fetch = origFetch;
      printSpy.mockRestore();
    }
  });

  it('separates PER PIECE SERVICES (editable >=44px) and PER WEIGHT SERVICES (read-only W-codes) and preserves saved custom shortcuts', async () => {
    (TagDesignApi.getDesign as any).mockResolvedValue({
      ...mockDesign,
      serviceShortcuts: {
        ...mockDesign.serviceShortcuts,
        DRY_CLEAN: 'DRY',
        'Dry Cleaning': 'DRY',
      },
    });

    render(
      <MemoryRouter>
        <TagDesignerPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('per-piece-services-section')).toBeInTheDocument();
    });

    const perPiece = screen.getByTestId('per-piece-services-section');
    const perWeight = screen.getByTestId('per-weight-services-section');

    expect(perPiece.textContent).toContain('PER PIECE SERVICES');
    expect(perPiece.textContent).toContain('Dry Cleaning');
    expect(perPiece.textContent).not.toContain('Wash and Fold');
    expect(perPiece.textContent).not.toContain('Premium Laundry');

    const dcInput = screen.getByLabelText('Shortcut for Dry Cleaning') as HTMLInputElement;
    expect(dcInput.value).toBe('DRY');
    expect(dcInput.className).toContain('min-h-[44px]');

    expect(perWeight.textContent).toContain('PER WEIGHT SERVICES');
    expect(perWeight.textContent).not.toContain('Dry Cleaning');
    expect(perWeight.querySelectorAll('input').length).toBe(0);
    expect(screen.getByTestId('per-weight-code-svc-steam-press')).toHaveTextContent('W-SI');
    expect(screen.getByTestId('per-weight-code-svc-wash-fold')).toHaveTextContent('W-WF');
    expect(screen.getByTestId('per-weight-code-svc-laundry-white')).toHaveTextContent('W-LW');
    expect(screen.getByTestId('per-weight-code-svc-laundry-premium')).toHaveTextContent('W-PL');
    expect(screen.getByTestId('per-weight-code-svc-laundry-woolen')).toHaveTextContent('W-WL');

    for (const node of screen.getAllByTestId('tag-order-number')) {
      expect(node).toHaveTextContent('S-662');
    }

    const sampleSelect = screen.getByLabelText(/Sample Data Scenario:/i);
    fireEvent.change(sampleSelect, { target: { value: '3' } });
    await waitFor(() => {
      for (const node of screen.getAllByTestId('tag-order-number')) {
        expect(node).toHaveTextContent('S-12');
      }
      for (const node of screen.getAllByTestId('tag-operational-line')) {
        expect(node).toHaveTextContent('W-WF');
      }
    });
  });
});
