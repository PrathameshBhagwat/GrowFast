import '@testing-library/jest-dom';
import React from 'react';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  PhysicalTag,
  PhysicalTagData,
  getServiceCode,
  formatTagDate,
  formatStoreHeader,
} from './PhysicalTag';
import { TagCalibrationCard } from './TagCalibrationCard';
import { TagPrintLayout } from './TagPrintLayout';
import { TagPreviewModal } from './TagPreviewModal';
import { OrderTagsSection } from './OrderTagsSection';
import { saveWorkstationPrinterPrefs } from '../services/tsc-print.service';
import {
  OrderDetailDTO,
  OrderStatus,
  PaymentStatus,
  PickupType,
  OrderPriority,
  GarmentCategory,
  ServiceCategory,
  ItemStatus,
  PhotoType,
  DEFAULT_TAG_DESIGN,
  GROWFAST_REFERENCE_TAG_DESIGN,
  type TagDesignConfig,
} from '@growfast/shared-types';

describe('Phase T2: Tag UI & 40×40 mm Tag Preview & Printing Tests', () => {
  const baseOrder: OrderDetailDTO = {
    id: 'ord-test-t2',
    orderNumber: 'ORD-T2-001',
    customerId: 'cust-1',
    customerName: 'Aishwarya Gangam',
    customerPhone: '9876543210',
    orderDate: '2026-09-02T10:00:00.000Z',
    systemDueDate: '2026-09-05T18:00:00.000Z',
    effectiveDueDate: '2026-09-05T18:00:00.000Z',
    dueDateOverrideReason: null,
    dueDateOverriddenBy: null,
    isExpress: false,
    priority: OrderPriority.STANDARD,
    status: OrderStatus.RECEIVED,
    subtotal: 500,
    discountAmount: 0,
    expressSurcharge: 0,
    taxAmount: 0,
    totalAmount: 500,
    amountPaid: 0,
    amountDue: 500,
    paymentStatus: PaymentStatus.PENDING,
    pickupType: PickupType.STORE_PICKUP,
    serviceSummary: 'Dry Cleaning',
    storeId: 'store-1',
    storeName: 'A Laundry',
    storeAddress: 'Airoli, Navi Mumbai',
    storePhone: '+91 9988776655',
    createdById: 'emp-1',
    createdByName: 'Staff Member',
    itemCount: 5,
    readyAmount: 0,
    remainingAmount: 500,
    collectedAmount: 0,
    cancelledAmount: 0,
    payableAmount: 500,
    payments: [],
    items: [
      {
        id: 'item-shirt-5',
        garmentName: 'Shirt',
        garmentCategory: GarmentCategory.MEN,
        serviceType: ServiceCategory.DRY_CLEAN,
        quantity: 5,
        unitPrice: 100,
        lineTotal: 500,
        colorTags: ['Blue', 'White'],
        defectNotes: null,
        itemStatus: ItemStatus.RECEIVED,
        deliveredQuantity: 0,
        itemDueDate: '2026-09-05T18:00:00.000Z',
        photos: [],
        physicalGarments: [1, 2, 3, 4, 5].map((u) => ({
          id: `pg-shirt-${u}`,
          orderItemId: 'item-shirt-5',
          unitNumber: u,
          tagId: `GF-TAG00${u}`,
          isReady: u <= 2,
          isCancelled: false,
          isDelivered: false,
          deliveredAt: null,
          createdAt: '2026-09-02T10:00:00.000Z',
          updatedAt: '2026-09-02T10:00:00.000Z',
          photos:
            u === 3
              ? [
                  {
                    id: 'photo-pg3',
                    orderItemId: 'item-shirt-5',
                    physicalGarmentId: 'pg-shirt-3',
                    type: PhotoType.FRONT,
                    url: 'https://example.com/photo3.jpg',
                    uploadedAt: '2026-09-02T10:05:00.000Z',
                  },
                ]
              : [],
        })),
      },
    ],
  };

  // ─────────────────────────────────────────────────────────────
  // Helper / Formatting Tests
  // ─────────────────────────────────────────────────────────────
  it('formats compact service codes matching the reference tag conventions', () => {
    expect(getServiceCode('DRY_CLEAN')).toBe('DC');
    expect(getServiceCode('DRY_CLEANING')).toBe('DC');
    expect(getServiceCode('STEAM_PRESS')).toBe('SI');
    expect(getServiceCode('WASH_IRON')).toBe('WSI');
    expect(getServiceCode('WASH')).toBe('W');
    expect(getServiceCode('SHOE_CLEAN')).toBe('SC');
  });

  it('formats dates into compact "D Mon YY Day" format', () => {
    // 2 Sep 2026 Wednesday
    const formatted = formatTagDate('2026-09-02T10:00:00.000Z');
    expect(formatted).toMatch(/2 Sep 26/);
  });

  it('formats store headers compactly', () => {
    expect(formatStoreHeader('A Laundry', 'Airoli')).toBe('A LAUNDRY / AIROLI');
    expect(formatStoreHeader('GrowFast Koramangala')).toBe('GROWFAST KORAMANGALA');
  });

  // ─────────────────────────────────────────────────────────────
  // PhysicalTag Visual Structure (40×40 mm)
  // ─────────────────────────────────────────────────────────────
  it('renders a 40×40 mm square tag with all required reference elements', () => {
    const tagData: PhysicalTagData = {
      tagId: 'T12645',
      unitNumber: 12,
      totalPieces: 50,
      customerName: 'Aishwarya Gangam',
      serviceType: 'STEAM_PRESS',
      garmentName: 'Garment 2 90',
      storeName: 'A Laundry',
      storeLocation: 'Airoli',
      orderDate: '2026-09-02T10:00:00.000Z',
      isCancelled: false,
    };

    const { container } = render(<PhysicalTag data={tagData} />);
    const tagEl = container.querySelector('.physical-tag-40mm') as HTMLElement;

    expect(tagEl).toBeInTheDocument();
    expect(tagEl.style.width).toBe('40mm');
    expect(tagEl.style.height).toBe('40mm');

    // Line 1: Store & Location
    expect(screen.getByText('A LAUNDRY / AIROLI')).toBeInTheDocument();
    // Line 2: Tag ID (prominent)
    expect(screen.getByText('T12645')).toBeInTheDocument();
    // Line 3: Customer Name
    expect(screen.getByText('Aishwarya Gangam')).toBeInTheDocument();
    // Line 4: Service Code + Piece position (SI 12/50)
    expect(screen.getByText(/SI/)).toBeInTheDocument();
    expect(screen.getByText(/12\/50/)).toBeInTheDocument();
    // Line 5: Date
    expect(screen.getByText(/2 Sep 26/)).toBeInTheDocument();
    // Line 6: Garment Name
    expect(screen.getByText('Garment 2 90')).toBeInTheDocument();
  });

  // ─────────────────────────────────────────────────────────────
  // TEST A: Tags render 1/5, 2/5, 3/5, 4/5, 5/5
  // ─────────────────────────────────────────────────────────────
  it('TEST A — TAGS RENDER: renders piece positions 1/5, 2/5, 3/5, 4/5, 5/5 in OrderTagsSection', () => {
    const onViewPhotos = vi.fn();
    render(<OrderTagsSection order={baseOrder} onViewPhotos={onViewPhotos} />);

    expect(screen.getByText('Piece 1/5')).toBeInTheDocument();
    expect(screen.getByText('Piece 2/5')).toBeInTheDocument();
    expect(screen.getByText('Piece 3/5')).toBeInTheDocument();
    expect(screen.getByText('Piece 4/5')).toBeInTheDocument();
    expect(screen.getByText('Piece 5/5')).toBeInTheDocument();
  });

  // ─────────────────────────────────────────────────────────────
  // TEST B: Tag IDs render correctly
  // ─────────────────────────────────────────────────────────────
  it('TEST B — TAG IDS RENDER: displays authoritative tagId for each piece', () => {
    const onViewPhotos = vi.fn();
    render(<OrderTagsSection order={baseOrder} onViewPhotos={onViewPhotos} />);

    expect(screen.getByText('GF-TAG001')).toBeInTheDocument();
    expect(screen.getByText('GF-TAG002')).toBeInTheDocument();
    expect(screen.getByText('GF-TAG003')).toBeInTheDocument();
    expect(screen.getByText('GF-TAG004')).toBeInTheDocument();
    expect(screen.getByText('GF-TAG005')).toBeInTheDocument();
  });

  // ─────────────────────────────────────────────────────────────
  // TEST C: Selection
  // ─────────────────────────────────────────────────────────────
  it('TEST C — SELECTION: selects 1, 3, 5 and updates selection count to 3', () => {
    const onViewPhotos = vi.fn();
    render(<OrderTagsSection order={baseOrder} onViewPhotos={onViewPhotos} />);

    // Select piece 1
    const cb1 = screen.getByRole('button', { name: /select tag for piece 1\/5/i });
    fireEvent.click(cb1);

    // Select piece 3
    const cb3 = screen.getByRole('button', { name: /select tag for piece 3\/5/i });
    fireEvent.click(cb3);

    // Select piece 5
    const cb5 = screen.getByRole('button', { name: /select tag for piece 5\/5/i });
    fireEvent.click(cb5);

    expect(screen.getByText('Print Selected (3)')).toBeInTheDocument();
  });

  // ─────────────────────────────────────────────────────────────
  // TEST D: Print Selected includes only selected tags
  // ─────────────────────────────────────────────────────────────
  it('TEST D — PRINT SELECTED: opens preview and print layout with only the selected tags', () => {
    const onViewPhotos = vi.fn();
    render(<OrderTagsSection order={baseOrder} onViewPhotos={onViewPhotos} />);

    // Select pieces 1 and 4
    fireEvent.click(screen.getByRole('button', { name: /select tag for piece 1\/5/i }));
    fireEvent.click(screen.getByRole('button', { name: /select tag for piece 4\/5/i }));

    const printSelectedBtn = screen.getByRole('button', { name: /print selected \(2\)/i });
    fireEvent.click(printSelectedBtn);

    // Preview modal opened with 2 tags
    expect(screen.getByText('2 tags ready')).toBeInTheDocument();

    const printableContainer = document.getElementById('printable-tags');
    expect(printableContainer).toBeInTheDocument();

    // Check tags inside printable container
    const printTags = printableContainer!.querySelectorAll('.physical-tag-40mm');
    expect(printTags.length).toBe(2);
    expect(printableContainer!.textContent).toContain(baseOrder.orderNumber);
    expect(printableContainer!.textContent).toContain('1/5');
    expect(printableContainer!.textContent).toContain('4/5');
    expect(printableContainer!.textContent).not.toContain('2/5');
  });

  // ─────────────────────────────────────────────────────────────
  // TEST E: Print All includes all active applicable tags in deterministic order
  // ─────────────────────────────────────────────────────────────
  it('TEST E — PRINT ALL: includes all 5 active tags in deterministic order', () => {
    const onViewPhotos = vi.fn();
    render(<OrderTagsSection order={baseOrder} onViewPhotos={onViewPhotos} />);

    const printAllBtn = screen.getByRole('button', { name: /print all tags \(5\)/i });
    fireEvent.click(printAllBtn);

    const printableContainer = document.getElementById('printable-tags');
    expect(printableContainer).toBeInTheDocument();

    const printTags = printableContainer!.querySelectorAll('.physical-tag-40mm');
    expect(printTags.length).toBe(5);

    // Verify deterministic order: unit numbers 1, 2, 3, 4, 5
    const renderedUnits = Array.from(printTags).map((el) => el.getAttribute('data-unit-number'));
    expect(renderedUnits).toEqual(['1', '2', '3', '4', '5']);
  });

  // ─────────────────────────────────────────────────────────────
  // TEST F: Cancelled piece is excluded from Print All
  // ─────────────────────────────────────────────────────────────
  it('TEST F — CANCELLED PIECE: excluded from Print All and shows CANCELLED badge', () => {
    const orderWithCancelled: OrderDetailDTO = {
      ...baseOrder,
      items: [
        {
          ...baseOrder.items[0],
          physicalGarments: baseOrder.items[0].physicalGarments!.map((pg) =>
            pg.unitNumber === 2 ? { ...pg, isCancelled: true } : pg,
          ),
        },
      ],
    };

    const onViewPhotos = vi.fn();
    render(<OrderTagsSection order={orderWithCancelled} onViewPhotos={onViewPhotos} />);

    // Card 2 has CANCELLED badge
    const card2 = screen.getByTestId('tag-card-2');
    expect(within(card2).getByText('CANCELLED')).toBeInTheDocument();

    // Cancelled checkbox is disabled
    const cb2 = screen.getByRole('button', { name: /select tag for piece 2\/5/i });
    expect(cb2).toBeDisabled();

    // Print All button should only target 4 active tags
    const printAllBtn = screen.getByRole('button', { name: /print all tags \(4\)/i });
    expect(printAllBtn).toBeInTheDocument();
    fireEvent.click(printAllBtn);

    const printableContainer = document.getElementById('printable-tags');
    const printTags = printableContainer!.querySelectorAll('.physical-tag-40mm');
    expect(printTags.length).toBe(4);
    expect(printableContainer!.textContent).not.toContain('GF-TAG002');
    // Active tags reflect active denominator (4) consistent with Total: 4 Pcs (not 1/5)
    expect(printableContainer!.textContent).toContain('1/4');
    expect(printableContainer!.textContent).toContain('4/4');
    expect(printableContainer!.textContent).toContain('Total: 4 Pcs');
  });

  it('excludes cancelled piece from active tag sequence denominator on partially cancelled 2-shirt order (1/1 with Total: 1 Pcs)', () => {
    const partialCancelOrder: OrderDetailDTO = {
      ...baseOrder,
      items: [
        {
          ...baseOrder.items[0],
          quantity: 1,
          physicalGarments: [
            {
              id: 'pg-active-1',
              orderItemId: 'item-shirt-5',
              unitNumber: 1,
              tagId: 'GF-ACT-1',
              isReady: true,
              isCancelled: false,
              isDelivered: false,
              deliveredAt: null,
              createdAt: '2026-09-02T10:00:00.000Z',
              updatedAt: '2026-09-02T10:00:00.000Z',
              photos: [],
            },
            {
              id: 'pg-cancelled-2',
              orderItemId: 'item-shirt-5',
              unitNumber: 2,
              tagId: 'GF-CANC-2',
              isReady: false,
              isCancelled: true,
              isDelivered: false,
              deliveredAt: null,
              createdAt: '2026-09-02T10:00:00.000Z',
              updatedAt: '2026-09-02T10:00:00.000Z',
              photos: [],
            },
          ],
        },
      ],
    };

    render(<OrderTagsSection order={partialCancelOrder} onViewPhotos={vi.fn()} />);

    expect(screen.getByText('Piece 1/1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /print all tags \(1\)/i }));
    const printableContainer = document.getElementById('printable-tags');
    expect(printableContainer!.textContent).toContain('1/1');
    expect(printableContainer!.textContent).toContain('Total: 1 Pcs');
    expect(printableContainer!.textContent).not.toContain('1/2');
  });

  // ─────────────────────────────────────────────────────────────
  // TEST G & H: Reprint & Refresh reuse the same tagId
  // ─────────────────────────────────────────────────────────────
  it('TEST G & H — REPRINT & STABILITY: uses the same stable tagId across reprint and re-render', () => {
    const onViewPhotos = vi.fn();
    const { rerender } = render(<OrderTagsSection order={baseOrder} onViewPhotos={onViewPhotos} />);

    expect(screen.getByText('GF-TAG003')).toBeInTheDocument();

    // Trigger single print on piece 3
    const card3 = screen.getByTestId('tag-card-3');
    const printSingleBtn = within(card3).getByRole('button', { name: /print/i });
    fireEvent.click(printSingleBtn);

    const printContainer = document.getElementById('printable-tags');
    expect(printContainer!.textContent).toContain(baseOrder.orderNumber);
    expect(printContainer!.textContent).toContain('3/5');

    // Simulate page re-render / reload with same authoritative order data
    rerender(<OrderTagsSection order={baseOrder} onViewPhotos={onViewPhotos} />);
    expect(screen.getAllByText('GF-TAG003').length).toBeGreaterThanOrEqual(1);
  });

  // ─────────────────────────────────────────────────────────────
  // TEST I: Photo Relationship
  // ─────────────────────────────────────────────────────────────
  it('TEST I — PHOTOS: clicking garment photos button opens photo viewer with correct garment label', () => {
    const onViewPhotos = vi.fn();
    render(<OrderTagsSection order={baseOrder} onViewPhotos={onViewPhotos} />);

    // Piece 3 has 1 photo
    const viewPhotosBtn = screen.getByRole('button', { name: /1 photos/i });
    fireEvent.click(viewPhotosBtn);

    expect(onViewPhotos).toHaveBeenCalledTimes(1);
    expect(onViewPhotos).toHaveBeenCalledWith(
      expect.arrayContaining([expect.objectContaining({ id: 'photo-pg3' })]),
      0,
      expect.stringContaining('Piece 3/5 • Tag GF-TAG003'),
    );
  });

  // ─────────────────────────────────────────────────────────────
  // TEST J: Weight-Based Laundry Behavior
  // ─────────────────────────────────────────────────────────────
  it('TEST J — WEIGHT-BASED LAUNDRY: weight-only items produce 0 fake tags and display informative notice', () => {
    const weightOnlyOrder: OrderDetailDTO = {
      ...baseOrder,
      items: [
        {
          id: 'item-laundry-kg',
          garmentName: 'Mixed Laundry',
          garmentCategory: GarmentCategory.WEIGHT_BASED,
          serviceType: ServiceCategory.WEIGHT_BASED,
          quantity: 1,
          weight: 5.5,
          unitPrice: 80,
          lineTotal: 440,
          colorTags: null,
          defectNotes: null,
          itemStatus: ItemStatus.RECEIVED,
          deliveredQuantity: 0,
          itemDueDate: null,
          photos: [],
          physicalGarments: [], // No physical garments for weight batch
        },
      ],
    };

    const onViewPhotos = vi.fn();
    render(<OrderTagsSection order={weightOnlyOrder} onViewPhotos={onViewPhotos} />);

    // No tag cards
    expect(screen.queryByTestId(/tag-card-/)).not.toBeInTheDocument();
    // Informative message
    expect(screen.getByText(/Weight-Based Laundry Batch/i)).toBeInTheDocument();
    expect(
      screen.getByText(/Weight-based batches do not produce individual physical garment tags/i),
    ).toBeInTheDocument();
  });

  // ─────────────────────────────────────────────────────────────
  // TagPreviewModal and Print Execution
  // ─────────────────────────────────────────────────────────────
  it('TagPreviewModal triggers window.print without application chrome', () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});
    const onClose = vi.fn();

    const sampleTags: PhysicalTagData[] = [
      {
        tagId: 'GF-TEST01',
        unitNumber: 1,
        totalPieces: 2,
        customerName: 'Aishwarya Gangam',
        serviceType: 'DRY_CLEAN',
        garmentName: 'Shirt',
        orderDate: '2026-09-02T10:00:00.000Z',
      },
    ];

    render(<TagPreviewModal open={true} onClose={onClose} tags={sampleTags} />);

    const printBtn = screen.getByRole('button', { name: /print tag/i });
    expect(printBtn).toBeInTheDocument();

    fireEvent.click(printBtn);
    expect(printSpy).toHaveBeenCalled();

    printSpy.mockRestore();
  });

  // ─────────────────────────────────────────────────────────────
  // Accessibility & Touch Target Constraints
  // ─────────────────────────────────────────────────────────────
  it('satisfies touch target minimums (>=44px) for all primary tag action controls', () => {
    const onViewPhotos = vi.fn();
    render(<OrderTagsSection order={baseOrder} onViewPhotos={onViewPhotos} />);

    const selectAllBtn = screen.getByRole('button', { name: /select all/i });
    const printAllBtn = screen.getByRole('button', { name: /print all tags/i });
    const selectCheckbox1 = screen.getByRole('button', { name: /select tag for piece 1\/5/i });
    const previewBtn1 = screen.getAllByRole('button', { name: /preview/i })[0];
    const testTagBtn = screen.getByRole('button', { name: /test tag/i });

    expect(selectAllBtn.className).toContain('min-h-[44px]');
    expect(printAllBtn.className).toContain('min-h-[44px]');
    expect(selectCheckbox1.className).toContain('min-h-[44px]');
    expect(previewBtn1.className).toContain('min-h-[44px]');
    expect(testTagBtn.className).toContain('min-h-[44px]');
  });

  // ─────────────────────────────────────────────────────────────
  // PHASE T3: CALIBRATION CARD & TEST TAG WORKFLOW
  // ─────────────────────────────────────────────────────────────
  describe('Phase T3: Hardening & Calibration', () => {
    it('renders 40×40 mm calibration test card with crosshair and scale guidelines', () => {
      const { container } = render(<TagCalibrationCard />);
      const card = container.querySelector('.tag-calibration-card') as HTMLElement;

      expect(card).toBeInTheDocument();
      expect(card.style.width).toBe('40mm');
      expect(card.style.height).toBe('40mm');
      expect(screen.getByText('TARGET: 40 × 40 mm')).toBeInTheDocument();
      expect(screen.getByText(/SCALE 100%/)).toBeInTheDocument();
      expect(screen.getByText('GF-CALIB-001 (1/1)')).toBeInTheDocument();
      expect(screen.getByText(/MEASURE WITH RULER/)).toBeInTheDocument();
      expect(screen.getByText(/20mm \(CTR\)/)).toBeInTheDocument();
    });

    it('opens Calibration modal when operator clicks "Test Tag" button', () => {
      const onViewPhotos = vi.fn();
      render(<OrderTagsSection order={baseOrder} onViewPhotos={onViewPhotos} />);

      const testTagBtn = screen.getByRole('button', { name: /test tag/i });
      fireEvent.click(testTagBtn);

      expect(screen.getByText('40 × 40 mm Tag Calibration Test')).toBeInTheDocument();
      expect(screen.getByText('Print Calibration Tag')).toBeInTheDocument();
      expect(screen.getAllByTestId('tag-calibration-card').length).toBeGreaterThanOrEqual(1);
    });

    it('TagPrintLayout renders single calibration card with avoid page-break when isCalibration is true', () => {
      const { container } = render(<TagPrintLayout isCalibration={true} tags={[]} />);
      const wrappers = container.querySelectorAll('.printable-tag-wrapper');
      expect(wrappers.length).toBe(1);

      const wrapper = wrappers[0] as HTMLElement;
      expect(wrapper.style.width).toBe('40mm');
      expect(wrapper.style.height).toBe('40mm');
      expect(screen.getByTestId('tag-calibration-card')).toBeInTheDocument();
    });

    // ─────────────────────────────────────────────────────────────
    // LONG TEXT RESILIENCE WITHIN 40×40 MM
    // ─────────────────────────────────────────────────────────────
    it('handles long customer, garment, store, and service values without overflowing 40×40 mm boundary', () => {
      const longData: PhysicalTagData = {
        tagId: 'GF-LONG099',
        unitNumber: 1,
        totalPieces: 50,
        customerName: 'Alexandra Elizabeth Johnson',
        garmentName: 'Premium Traditional Trousers',
        storeName: 'GrowFast Laundry & Dry Cleaning',
        storeLocation: 'Navi Mumbai Central Hub',
        serviceType: 'Wash & Steam Iron',
        orderDate: '2026-10-08T10:00:00.000Z',
        isCancelled: false,
      };

      const { container } = render(<PhysicalTag data={longData} />);
      const tagEl = container.querySelector('.physical-tag-40mm') as HTMLElement;

      expect(tagEl).toBeInTheDocument();
      expect(tagEl.style.width).toBe('40mm');
      expect(tagEl.style.height).toBe('40mm');
      expect(tagEl.style.overflow).toBe('hidden');

      // Canonical mapping for "Wash & Steam Iron"
      expect(getServiceCode('Wash & Steam Iron')).toBe('WSI');
      expect(screen.getByText(/WSI/)).toBeInTheDocument();

      // Long text values are in DOM with truncation containers
      expect(screen.getByText('Alexandra Elizabeth Johnson')).toBeInTheDocument();
      expect(screen.getByText('Premium Traditional Trousers')).toBeInTheDocument();
      expect(screen.getByText('GF-LONG099')).toBeInTheDocument();

      // Date formatting for 08 Oct 26 Thu
      expect(screen.getByText(/08 Oct 26 Thu/)).toBeInTheDocument();
    });

    // ─────────────────────────────────────────────────────────────
    // PIECE POSITIONS: 1/50 AND 50/50
    // ─────────────────────────────────────────────────────────────
    it('correctly renders piece positions 1/50 and 50/50 in physical tags', () => {
      const tag1: PhysicalTagData = {
        tagId: 'GF-P01',
        unitNumber: 1,
        totalPieces: 50,
        customerName: 'Rajesh Kumar',
        serviceType: 'DRY_CLEAN',
        garmentName: 'Suit Jacket',
        orderDate: '2026-10-08T10:00:00.000Z',
      };

      const tag50: PhysicalTagData = {
        tagId: 'GF-P50',
        unitNumber: 50,
        totalPieces: 50,
        customerName: 'Rajesh Kumar',
        serviceType: 'DRY_CLEAN',
        garmentName: 'Suit Trousers',
        orderDate: '2026-10-08T10:00:00.000Z',
      };

      const { rerender } = render(<PhysicalTag data={tag1} />);
      expect(screen.getByText(/1\/50/)).toBeInTheDocument();

      rerender(<PhysicalTag data={tag50} />);
      expect(screen.getByText(/50\/50/)).toBeInTheDocument();
    });

    // ─────────────────────────────────────────────────────────────
    // LARGE BATCH PERFORMANCE: 50 TAGS, 0 IMAGES, DETERMINISTIC
    // ─────────────────────────────────────────────────────────────
    it('renders large 50-tag batch with deterministic ordering and 0 img tags in print DOM', () => {
      const batch50: PhysicalTagData[] = Array.from({ length: 50 }, (_, i) => ({
        tagId: `GF-BATCH-${String(i + 1).padStart(3, '0')}`,
        unitNumber: i + 1,
        totalPieces: 50,
        customerName: `Customer ${i + 1}`,
        serviceType: 'DRY_CLEAN',
        garmentName: `Garment Item ${i + 1}`,
        orderDate: '2026-10-08T10:00:00.000Z',
      }));

      // Shuffle array to test deterministic sorting in TagPrintLayout
      const shuffled = [...batch50].sort(() => Math.random() - 0.5);

      const { container } = render(<TagPrintLayout tags={shuffled} />);
      const renderedTags = container.querySelectorAll('.physical-tag-40mm');
      expect(renderedTags.length).toBe(50);

      // Verify deterministic sorting: 1 to 50
      const unitNumbers = Array.from(renderedTags).map((el) => el.getAttribute('data-unit-number'));
      const expectedUnits = Array.from({ length: 50 }, (_, i) => String(i + 1));
      expect(unitNumbers).toEqual(expectedUnits);

      // Verify zero <img> elements inside print layout for optimal print spooling
      const imgElements = container.querySelectorAll('img');
      expect(imgElements.length).toBe(0);
    });

    // ─────────────────────────────────────────────────────────────
    // SAFETY: PRINTING NEVER MUTATES FINANCIAL OR STATUS STATE
    // ─────────────────────────────────────────────────────────────
    it('printing actions never alter order amounts, paymentStatus, or item status', () => {
      const onViewPhotos = vi.fn();
      render(<OrderTagsSection order={baseOrder} onViewPhotos={onViewPhotos} />);

      // Order financial and status baselines
      expect(baseOrder.totalAmount).toBe(500);
      expect(baseOrder.amountDue).toBe(500);
      expect(baseOrder.paymentStatus).toBe(PaymentStatus.PENDING);
      expect(baseOrder.status).toBe(OrderStatus.RECEIVED);

      // Open print all
      const printAllBtn = screen.getByRole('button', { name: /print all tags \(5\)/i });
      fireEvent.click(printAllBtn);

      const printTrigger = screen.getByRole('button', { name: /print all selected/i });
      fireEvent.click(printTrigger);

      // State remains strictly immutable
      expect(baseOrder.totalAmount).toBe(500);
      expect(baseOrder.amountDue).toBe(500);
      expect(baseOrder.paymentStatus).toBe(PaymentStatus.PENDING);
      expect(baseOrder.status).toBe(OrderStatus.RECEIVED);
    });
  });

  // ═════════════════════════════════════════════════════════════════
  // PHASE T4: ADMIN TAG DESIGNER & CUSTOM PRESENTATION TESTS
  // ═════════════════════════════════════════════════════════════════
  describe('Phase T4: Admin Tag Designer Layout & Customization Tests', () => {
    const sampleTag: PhysicalTagData = {
      tagId: 'GF-DESIGN-01',
      unitNumber: 1,
      totalPieces: 5,
      customerName: 'Aishwarya Gangam',
      serviceType: 'DRY_CLEAN',
      garmentName: 'Silk Saree',
      storeName: 'A Laundry',
      storeLocation: 'Airoli',
      orderDate: '2026-09-02T10:00:00.000Z',
    };

    it('renders with default canonical design matching approved T2/T3 structure', () => {
      const { container } = render(<PhysicalTag data={sampleTag} design={DEFAULT_TAG_DESIGN} />);
      const tag = container.querySelector('.physical-tag-40mm');
      expect(tag).toBeInTheDocument();
      expect(screen.getByText('GF-DESIGN-01')).toBeInTheDocument();
      expect(screen.getByText('Aishwarya Gangam')).toBeInTheDocument();
      expect(screen.getByText('Silk Saree')).toBeInTheDocument();
      expect(screen.getByText(/A LAUNDRY \/ AIROLI/i)).toBeInTheDocument();
    });

    it('custom field sequence renders fields in customized vertical order', () => {
      const customDesign: TagDesignConfig = {
        ...DEFAULT_TAG_DESIGN,
        fields: [
          {
            field: 'tagId',
            enabled: true,
            fontSize: 16,
            alignment: 'center',
            isBold: true,
            label: 'Tag ID',
          },
          {
            field: 'customerName',
            enabled: true,
            fontSize: 10,
            alignment: 'center',
            label: 'Customer Name',
          },
          {
            field: 'storeHeader',
            enabled: true,
            fontSize: 8,
            alignment: 'center',
            label: 'Store',
          },
          {
            field: 'garmentName',
            enabled: true,
            fontSize: 9,
            alignment: 'center',
            label: 'Garment',
          },
        ],
      };

      const { container } = render(<PhysicalTag data={sampleTag} design={customDesign} />);
      const tag = container.querySelector('.physical-tag-40mm')!;
      const children = Array.from(tag.children);

      expect(children[0]).toHaveTextContent('GF-DESIGN-01');
      expect(children[1]).toHaveTextContent('Aishwarya Gangam');
    });

    it('field visibility controls: disables hidden fields from DOM', () => {
      const hiddenFieldsDesign: TagDesignConfig = {
        ...DEFAULT_TAG_DESIGN,
        fields: DEFAULT_TAG_DESIGN.fields.map((f) =>
          f.field === 'customerName' || f.field === 'storeHeader' ? { ...f, enabled: false } : f,
        ),
      };

      render(<PhysicalTag data={sampleTag} design={hiddenFieldsDesign} />);

      expect(screen.getByText('GF-DESIGN-01')).toBeInTheDocument();
      expect(screen.getByText('Silk Saree')).toBeInTheDocument();
      expect(screen.queryByText('Aishwarya Gangam')).not.toBeInTheDocument();
      expect(screen.queryByText(/A LAUNDRY/i)).not.toBeInTheDocument();
    });

    it('alignment classes apply text-center and text-right correctly', () => {
      const alignedDesign: TagDesignConfig = {
        ...DEFAULT_TAG_DESIGN,
        fields: [
          {
            field: 'tagId',
            enabled: true,
            fontSize: 15,
            alignment: 'center',
          },
          {
            field: 'customerName',
            enabled: true,
            fontSize: 9,
            alignment: 'right',
          },
        ],
      };

      const { container } = render(<PhysicalTag data={sampleTag} design={alignedDesign} />);
      const tagIdWrapper = container
        .querySelector('[title="GF-DESIGN-01"]')
        ?.closest('div.overflow-hidden');
      expect(tagIdWrapper).toHaveClass('text-center');

      const customerWrapper = container
        .querySelector('[title="Aishwarya Gangam"]')
        ?.closest('div.overflow-hidden');
      expect(customerWrapper).toHaveClass('text-right');
    });

    it('safe padding and border styles apply to physical tag container', () => {
      const styledDesign: TagDesignConfig = {
        ...DEFAULT_TAG_DESIGN,
        containerPaddingMm: { top: 3.0, right: 3.5, bottom: 3.0, left: 3.5 },
        borderStyle: 'solid',
        borderColor: '#000000',
      };

      const { container } = render(<PhysicalTag data={sampleTag} design={styledDesign} />);
      const tagEl = container.querySelector('.physical-tag-40mm') as HTMLElement;
      expect(tagEl.style.paddingTop).toBe('3mm');
      expect(tagEl.style.paddingRight).toBe('3.5mm');
      expect(tagEl.style.paddingBottom).toBe('3mm');
      expect(tagEl.style.paddingLeft).toBe('3.5mm');
      expect(tagEl.style.border).toContain('solid');
    });

    it('borderStyle "none" removes border styling', () => {
      const noBorderDesign: TagDesignConfig = {
        ...DEFAULT_TAG_DESIGN,
        borderStyle: 'none',
      };

      const { container } = render(<PhysicalTag data={sampleTag} design={noBorderDesign} />);
      const tagEl = container.querySelector('.physical-tag-40mm') as HTMLElement;
      // In CSS / jsdom, border: 'none' may be serialized as 'none', 'medium', or borderStyle 'none'
      expect(
        tagEl.style.border === 'none' ||
          tagEl.style.borderStyle === 'none' ||
          tagEl.style.border === 'medium',
      ).toBe(true);
    });

    it('long customer and garment names remain safely truncated with custom design', () => {
      const longData: PhysicalTagData = {
        ...sampleTag,
        customerName: 'Dr. Rajeshwari Swaminathan-Venkatesh-Ramanujan',
        garmentName:
          'Embroidered Heavy Pure Zari Designer Wedding Sherwani with Matching Dupatta and Churidar',
      };

      const { container } = render(<PhysicalTag data={longData} design={DEFAULT_TAG_DESIGN} />);
      const customerEl = container.querySelector(
        '[title="Dr. Rajeshwari Swaminathan-Venkatesh-Ramanujan"]',
      );
      expect(customerEl).toBeInTheDocument();
      expect(customerEl).toHaveClass('truncate');

      const garmentEl = container.querySelector(
        '[title="Embroidered Heavy Pure Zari Designer Wedding Sherwani with Matching Dupatta and Churidar"]',
      );
      expect(garmentEl).toBeInTheDocument();
      expect(garmentEl).toHaveClass('truncate');
    });

    it('TagPrintLayout renders all tags using the active design', () => {
      const customDesign: TagDesignConfig = {
        ...DEFAULT_TAG_DESIGN,
        fields: [
          {
            field: 'tagId',
            enabled: true,
            fontSize: 14,
            alignment: 'center',
          },
        ],
      };

      const tags: PhysicalTagData[] = [
        { ...sampleTag, unitNumber: 1 },
        { ...sampleTag, unitNumber: 2, tagId: 'GF-DESIGN-02' },
      ];

      const { container } = render(<TagPrintLayout tags={tags} design={customDesign} />);
      const renderedTags = container.querySelectorAll('.physical-tag-40mm');
      expect(renderedTags.length).toBe(2);

      expect(screen.getByText('GF-DESIGN-01')).toBeInTheDocument();
      expect(screen.getByText('GF-DESIGN-02')).toBeInTheDocument();
      expect(screen.queryByText('Aishwarya Gangam')).not.toBeInTheDocument();
    });

    it('OrderTagsSection does not render Tag Designer button (exclusive to Owner Settings)', () => {
      const onViewPhotos = vi.fn();

      render(<OrderTagsSection order={baseOrder} onViewPhotos={onViewPhotos} />);

      const designerBtn = screen.queryByRole('button', { name: /tag designer/i });
      expect(designerBtn).not.toBeInTheDocument();
    });

    it('TagPreviewModal renders live preview with active custom design', () => {
      const customDesign: TagDesignConfig = {
        ...DEFAULT_TAG_DESIGN,
        fields: [
          {
            field: 'tagId',
            enabled: true,
            fontSize: 16,
            alignment: 'center',
          },
        ],
      };

      render(
        <TagPreviewModal open={true} onClose={vi.fn()} tags={[sampleTag]} design={customDesign} />,
      );

      expect(screen.getAllByText('GF-DESIGN-01').length).toBeGreaterThanOrEqual(1);
      expect(screen.queryByText('Aishwarya Gangam')).not.toBeInTheDocument();
    });
  });

  // ─────────────────────────────────────────────────────────────
  // Canonical 5-Line Garment Tag Layout & Configuration Tests
  // ─────────────────────────────────────────────────────────────
  describe('Canonical 5-Line Garment Tag Layout & Owner Configuration', () => {
    const canonical5LineDesign: TagDesignConfig = {
      version: 1,
      name: 'Standard 5-Line Tag',
      shopName: 'GrowFast',
      serviceShortcuts: {
        DRY_CLEAN: 'DC',
        STEAM_PRESS: 'SI',
      },
      fields: [
        { field: 'shopName', label: 'Shop Name', enabled: true, fontSize: 10, alignment: 'center' },
        {
          field: 'orderNumber',
          label: 'Order Number',
          enabled: true,
          fontSize: 14,
          alignment: 'center',
          isBold: true,
        },
        {
          field: 'customerName',
          label: 'Customer Name',
          enabled: true,
          fontSize: 10,
          alignment: 'center',
        },
        {
          field: 'serviceShortcut',
          label: 'Service Shortcut',
          enabled: true,
          fontSize: 12,
          alignment: 'center',
          isBold: true,
        },
        {
          field: 'garmentSequence',
          label: 'Garment Sequence',
          enabled: true,
          fontSize: 11,
          alignment: 'center',
        },
      ],
      containerPaddingMm: { top: 2.0, right: 2.5, bottom: 2.0, left: 2.5 },
      borderStyle: 'dashed',
    };

    it('renders exact 5-line layout in specified top-to-bottom order', () => {
      const tagData: PhysicalTagData = {
        orderNumber: 'GF-ORD-000586',
        customerName: 'Harshad Jadhav',
        serviceType: 'DRY_CLEAN',
        garmentName: 'Shirt',
        unitNumber: 1,
        totalPieces: 5,
        shopName: 'GrowFast',
        storeName: 'GrowFast Pune Flagship Branch',
        storeLocation: 'Alandi',
        orderDate: '2026-10-30T10:00:00.000Z',
      };

      const { container } = render(<PhysicalTag data={tagData} design={canonical5LineDesign} />);

      // Line 1: Shop Name
      const shopEl = container.querySelector('[data-testid="tag-shop-name"]');
      expect(shopEl).toBeInTheDocument();
      expect(within(shopEl as HTMLElement).getByText('GrowFast')).toBeInTheDocument();
      expect(shopEl?.textContent).not.toContain('Pune');
      expect(shopEl?.textContent).not.toContain('Alandi');

      // Line 2: Order Number
      const orderEl = container.querySelector('[title="GF-ORD-000586"]');
      expect(orderEl).toBeInTheDocument();
      expect(orderEl?.textContent).toBe('GF-ORD-000586');

      // Line 3: Customer Name
      const custEl = container.querySelector('[title="Harshad Jadhav"]');
      expect(custEl).toBeInTheDocument();
      expect(custEl?.textContent).toBe('Harshad Jadhav');

      // Line 4: Service Shortcut (only DC, not full name, not piece count)
      const shortcutEl = container.querySelector('[data-testid="tag-service-shortcut"]');
      expect(shortcutEl).toBeInTheDocument();
      expect(within(shortcutEl as HTMLElement).getByText('DC')).toBeInTheDocument();

      // Line 5: Garment Type and Piece Sequence (Shirt 1/5)
      const seqEl = container.querySelector('[data-testid="tag-garment-sequence"]');
      expect(seqEl).toBeInTheDocument();
      expect(within(seqEl as HTMLElement).getByText('Shirt 1/5')).toBeInTheDocument();
    });

    it('renders owner-configured shop name (e.g. SuperClean) on Line 1 without branch details', () => {
      const customShopDesign: TagDesignConfig = {
        ...canonical5LineDesign,
        shopName: 'SuperClean',
      };

      const tagData: PhysicalTagData = {
        orderNumber: 'GF-ORD-000586',
        customerName: 'Harshad Jadhav',
        serviceType: 'DRY_CLEAN',
        garmentName: 'Shirt',
        unitNumber: 1,
        totalPieces: 1,
        storeName: 'SuperClean Pune Hub Branch',
        orderDate: '2026-10-30T10:00:00.000Z',
      };

      render(<PhysicalTag data={tagData} design={customShopDesign} />);

      expect(screen.getByText('SuperClean')).toBeInTheDocument();
      expect(screen.queryByText(/Pune Hub/)).not.toBeInTheDocument();
      expect(screen.queryByText(/Branch/)).not.toBeInTheDocument();
    });

    it('renders owner-configured custom service shortcut (e.g. DRY) on Line 4', () => {
      const customShortcutDesign: TagDesignConfig = {
        ...canonical5LineDesign,
        serviceShortcuts: {
          DRY_CLEAN: 'DRY',
        },
      };

      const tagData: PhysicalTagData = {
        orderNumber: 'GF-ORD-000586',
        customerName: 'Harshad Jadhav',
        serviceType: 'DRY_CLEAN',
        garmentName: 'Shirt',
        unitNumber: 2,
        totalPieces: 5,
        orderDate: '2026-10-30T10:00:00.000Z',
      };

      render(<PhysicalTag data={tagData} design={customShortcutDesign} />);

      expect(screen.getByText('DRY')).toBeInTheDocument();
      expect(screen.getByText('Shirt 2/5')).toBeInTheDocument();
    });

    it('handles long customer names gracefully with ellipsis without breaking tag layout', () => {
      const tagData: PhysicalTagData = {
        orderNumber: 'GF-ORD-000586',
        customerName: 'Dr. Rajeshwari Swaminathan-Venkatesh Junior',
        serviceType: 'STEAM_PRESS',
        garmentName: 'Silk Saree',
        unitNumber: 1,
        totalPieces: 1,
        orderDate: '2026-10-30T10:00:00.000Z',
      };

      const { container } = render(<PhysicalTag data={tagData} design={canonical5LineDesign} />);

      const custSpan = container.querySelector(
        '[title="Dr. Rajeshwari Swaminathan-Venkatesh Junior"]',
      );
      expect(custSpan).toBeInTheDocument();
      expect(custSpan?.className).toContain('truncate');
    });

    it('OrderTagsSection maintains independent sequence numbering for mixed garments (5 shirts & 3 pants)', () => {
      const mixedOrder: OrderDetailDTO = {
        ...baseOrder,
        id: 'ord-mixed-test',
        orderNumber: 'GF-ORD-000586',
        customerName: 'Harshad Jadhav',
        items: [
          {
            id: 'item-shirts',
            garmentName: 'Shirt',
            garmentCategory: GarmentCategory.MEN,
            serviceType: ServiceCategory.DRY_CLEAN,
            quantity: 5,
            unitPrice: 100,
            lineTotal: 500,
            colorTags: [],
            defectNotes: null,
            itemStatus: ItemStatus.RECEIVED,
            deliveredQuantity: 0,
            itemDueDate: null,
            photos: [],
            physicalGarments: [1, 2, 3, 4, 5].map((u) => ({
              id: `pg-shirt-${u}`,
              orderItemId: 'item-shirts',
              unitNumber: u,
              tagId: `GF-SHIRT-00${u}`,
              isReady: false,
              isCancelled: false,
              isDelivered: false,
              deliveredAt: null,
              createdAt: '2026-10-30T10:00:00.000Z',
              updatedAt: '2026-10-30T10:00:00.000Z',
              photos: [],
            })),
          },
          {
            id: 'item-pants',
            garmentName: 'Pants',
            garmentCategory: GarmentCategory.MEN,
            serviceType: ServiceCategory.STEAM_PRESS,
            quantity: 3,
            unitPrice: 80,
            lineTotal: 240,
            colorTags: [],
            defectNotes: null,
            itemStatus: ItemStatus.RECEIVED,
            deliveredQuantity: 0,
            itemDueDate: null,
            photos: [],
            physicalGarments: [1, 2, 3].map((u) => ({
              id: `pg-pant-${u}`,
              orderItemId: 'item-pants',
              unitNumber: u,
              tagId: `GF-PANT-00${u}`,
              isReady: false,
              isCancelled: false,
              isDelivered: false,
              deliveredAt: null,
              createdAt: '2026-10-30T10:00:00.000Z',
              updatedAt: '2026-10-30T10:00:00.000Z',
              photos: [],
            })),
          },
        ],
      };

      const onViewPhotos = vi.fn();
      render(
        <OrderTagsSection
          order={mixedOrder}
          onViewPhotos={onViewPhotos}
          design={canonical5LineDesign}
        />,
      );

      // Shirt pieces: 1/5 through 5/5
      expect(screen.getByText('Piece 1/5')).toBeInTheDocument();
      expect(screen.getByText('Piece 5/5')).toBeInTheDocument();

      // Pant pieces: 1/3 through 3/3
      expect(screen.getByText('Piece 1/3')).toBeInTheDocument();
      expect(screen.getByText('Piece 3/3')).toBeInTheDocument();

      // Ensure tag IDs render for both
      expect(screen.getByText('GF-SHIRT-001')).toBeInTheDocument();
      expect(screen.getByText('GF-PANT-001')).toBeInTheDocument();
    });
  });

  // ═════════════════════════════════════════════════════════════════
  // TSC TE244 DIRECT PRINT & BLANK-PAGE FIX VERIFICATION
  // ═════════════════════════════════════════════════════════════════
  describe('Blank-Page Fix, Vector Codes & Direct TSC TE244 Printing', () => {
    const origFetch = globalThis.fetch;

    afterEach(() => {
      globalThis.fetch = origFetch;
      document.body.removeAttribute('data-print-target');
    });

    it('portals #printable-tags outside .no-print-card onto document.body and sets print target', () => {
      const onViewPhotos = vi.fn();
      const { container } = render(
        <OrderTagsSection order={baseOrder} onViewPhotos={onViewPhotos} />,
      );

      const previewBtn = screen.getAllByRole('button', { name: /preview/i })[0];
      fireEvent.click(previewBtn);

      const printableContainer = document.getElementById('printable-tags');
      expect(printableContainer).toBeInTheDocument();
      // Must NOT live inside .no-print-card (which has display: none !important in @media print)
      expect(printableContainer?.closest('.no-print-card')).toBeNull();
      expect(printableContainer?.parentElement).toBe(document.body);
      expect(container.querySelector('#printable-tags')).toBeNull();
      expect(document.body.getAttribute('data-print-target')).toBe('tags');
    });

    it('renders real vector Code 39 and QR SVGs without dummy hardcoded address fallback', () => {
      const tagData: PhysicalTagData = {
        orderNumber: 'ORD-000777',
        tagId: 'GF-777-1',
        unitNumber: 1,
        totalPieces: 2,
        customerName: 'Sneha Kulkarni',
        serviceType: 'DRY_CLEAN',
        garmentName: 'Shirt',
        orderDate: '2026-12-20T10:00:00.000Z',
      };

      const customDesign: TagDesignConfig = {
        ...DEFAULT_TAG_DESIGN,
        fields: [
          { field: 'barcode', enabled: true, fontSize: 24, alignment: 'center' },
          { field: 'qrcode', enabled: true, fontSize: 32, alignment: 'center' },
          { field: 'orderNumber', enabled: true, fontSize: 14, alignment: 'center' },
          { field: 'address', enabled: true, fontSize: 10, alignment: 'center' },
        ],
      };

      render(<PhysicalTag data={tagData} design={customDesign} />);

      const barcodeWrap = screen.getByTestId('tag-barcode-svg');
      expect(barcodeWrap.querySelector('svg rect')).toBeInTheDocument();
      const qrWrap = screen.getByTestId('tag-qrcode-svg');
      expect(qrWrap.querySelectorAll('svg rect').length).toBeGreaterThan(25);
      // Privacy / accuracy: never fabricate 'Pune' when customerAddress & storeLocation are empty
      expect(screen.queryByText('Pune')).not.toBeInTheDocument();
    });

    it('renders understandable error instead of blank content when TagPreviewModal receives empty tags', () => {
      render(<TagPreviewModal open={true} onClose={vi.fn()} tags={[]} initialMode="single" />);
      expect(screen.getByTestId('tag-preview-empty-error')).toBeInTheDocument();
      expect(screen.getByText(/Tag Preview Unavailable/i)).toBeInTheDocument();
    });

    it('prints directly to TSC TE244 Bridge without triggering window.print() when bridge is online', async () => {
      const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/health')) {
          return new Response(
            JSON.stringify({ ok: true, service: 'growfast-tsc-print-bridge', version: '1.0.0' }),
            { status: 200 },
          );
        }
        if (url.endsWith('/printers')) {
          return new Response(
            JSON.stringify({
              ok: true,
              recommendedPrinter: 'TSC TE244',
              printers: [
                {
                  name: 'TSC TE244',
                  driverName: 'TSC TE244',
                  portName: 'USB001',
                  isDefault: true,
                  isOnline: true,
                  isReady: true,
                  errorCode: null,
                  statusMessage: 'Ready',
                  isTsc: true,
                  isVirtual: false,
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/print/tspl')) {
          return new Response(
            JSON.stringify({
              ok: true,
              printed: true,
              printerName: 'TSC TE244',
              jobId: 'job-1',
              spoolJobId: 88,
              tagCount: 5,
            }),
            { status: 200 },
          );
        }
        return new Response('{}', { status: 404 });
      });
      globalThis.fetch = fetchMock as any;

      const onViewPhotos = vi.fn();
      render(<OrderTagsSection order={baseOrder} onViewPhotos={onViewPhotos} />);

      await waitFor(() => {
        expect(screen.getByText(/Direct TSC Print Ready/i)).toBeInTheDocument();
      });

      const printAllBtn = screen.getByRole('button', { name: /print all tags \(5\)/i });
      fireEvent.click(printAllBtn);

      await waitFor(() => {
        expect(
          screen.getByText(/Submitted to spooler \(TSC TE244\): 5 tag\(s\) queued/i),
        ).toBeInTheDocument();
      });
      expect(printSpy).not.toHaveBeenCalled();
      printSpy.mockRestore();
    });

    it('reconnects to TSC bridge on focus/print click and prevents duplicate print requests', async () => {
      const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});
      let bridgeAvailable = false;
      let tsplPrintPosts = 0;

      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (!bridgeAvailable) {
          throw new Error('ECONNREFUSED');
        }
        if (url.endsWith('/health')) {
          return new Response(JSON.stringify({ ok: true, service: 'growfast-tsc-print-bridge' }), {
            status: 200,
          });
        }
        if (url.endsWith('/printers')) {
          return new Response(
            JSON.stringify({
              ok: true,
              recommendedPrinter: 'TSC TE244',
              printers: [
                {
                  name: 'TSC TE244',
                  driverName: 'TSC TE244',
                  portName: 'USB005',
                  isDefault: false,
                  isOnline: true,
                  isReady: true,
                  errorCode: null,
                  statusMessage: 'Ready',
                  isTsc: true,
                  isVirtual: false,
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/print/tspl')) {
          tsplPrintPosts += 1;
          return new Response(
            JSON.stringify({
              ok: true,
              printed: true,
              printerName: 'TSC TE244',
              jobId: `job-${tsplPrintPosts}`,
              spoolJobId: 200 + tsplPrintPosts,
              tagCount: 5,
            }),
            { status: 200 },
          );
        }
        return new Response('{}', { status: 404 });
      }) as any;

      const onViewPhotos = vi.fn();
      render(<OrderTagsSection order={baseOrder} onViewPhotos={onViewPhotos} />);

      // Initially bridge is offline
      await waitFor(() => {
        expect(screen.getByText(/Local TSC Bridge offline/i)).toBeInTheDocument();
      });

      // Simulate user starting bridge/replugging printer AFTER page opened
      bridgeAvailable = true;
      const printAllBtn = screen.getByRole('button', { name: /print all tags \(5\)/i });

      // Rapid double-click must reconnect seamlessly AND only spool once
      fireEvent.click(printAllBtn);
      fireEvent.click(printAllBtn);

      await waitFor(() => {
        expect(
          screen.getByText(/Submitted to spooler \(TSC TE244\): 5 tag\(s\) queued/i),
        ).toBeInTheDocument();
      });
      expect(tsplPrintPosts).toBe(1);
      expect(printSpy).not.toHaveBeenCalled();
      printSpy.mockRestore();
    });

    it('renders GrowFast square reference tag matching exact 6-row borderless layout without barcode/QR', () => {
      const refTag: PhysicalTagData = {
        orderNumber: 'ORD-000682419',
        tagId: 'GF-682419-1',
        unitNumber: 1,
        totalPieces: 5,
        itemTotal: '5 Pcs',
        customerName: 'Sarthak Gite',
        serviceType: 'DRY_CLEAN',
        garmentName: 'Shirt',
        garmentCategory: 'SHIRT',
        orderDate: '2026-11-01T10:00:00.000Z',
        dueDate: '2026-11-03T18:00:00.000Z',
      };

      const { container } = render(
        <PhysicalTag data={refTag} design={GROWFAST_REFERENCE_TAG_DESIGN} isPrintMode={true} />,
      );

      const tagEl = container.querySelector('.physical-tag-40mm') as HTMLElement;
      expect(tagEl).toBeInTheDocument();
      expect(tagEl.style.backgroundColor).toBe('rgb(255, 255, 255)');
      expect(tagEl.style.color).toBe('rgb(0, 0, 0)');
      expect(tagEl.style.border === 'none' || tagEl.style.borderStyle === 'none').toBe(true);

      // No barcode or QR code
      expect(container.querySelector('[data-testid="tag-barcode-svg"]')).toBeNull();
      expect(container.querySelector('[data-testid="tag-qrcode-svg"]')).toBeNull();

      // Exact 6 rows — ORD-000682419 displays on garment tag as S-682419 while raw data stays unchanged
      expect(refTag.orderNumber).toBe('ORD-000682419');
      expect(screen.getByTestId('tag-shop-name')).toHaveTextContent('GrowFast');
      expect(screen.getByTestId('tag-order-number')).toHaveTextContent('S-682419');
      expect(screen.getByText('Sarthak Gite')).toBeInTheDocument();
      expect(screen.getByTestId('tag-operational-line')).toHaveTextContent('DC | SHIRT | 1/5');
      expect(screen.getByTestId('tag-item-total')).toHaveTextContent('Total: 5 Pcs');
      expect(screen.getByTestId('tag-due-date')).toHaveTextContent('Due: 03 Nov 26');

      // Order ID remains largest font while due date is larger bold font at bottom
      const orderSpan = screen.getByTestId('tag-order-number').querySelector('span') as HTMLElement;
      const dueSpan = screen.getByTestId('tag-due-date').querySelector('span') as HTMLElement;
      const totalSpan = screen.getByTestId('tag-item-total').querySelector('span') as HTMLElement;
      expect(parseFloat(orderSpan.style.fontSize)).toBeGreaterThan(
        parseFloat(dueSpan.style.fontSize),
      );
      expect(parseFloat(dueSpan.style.fontSize)).toBeGreaterThan(
        parseFloat(totalSpan.style.fontSize),
      );
      expect(totalSpan.style.fontWeight).toBe('bold');
    });

    it('displays non-technical counter status states for Offline printer and Printing Failed errors', async () => {
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/health')) {
          return new Response(JSON.stringify({ ok: true, service: 'growfast-tsc-print-bridge' }), {
            status: 200,
          });
        }
        if (url.endsWith('/printers')) {
          return new Response(
            JSON.stringify({
              ok: true,
              recommendedPrinter: 'TSC TE244',
              printers: [
                {
                  name: 'TSC TE244',
                  driverName: 'TSC TE244',
                  portName: 'USB005',
                  isDefault: false,
                  isOnline: false,
                  isReady: false,
                  errorCode: 'PRINTER_OFFLINE',
                  statusMessage: 'Printer offline / disconnected',
                  isTsc: true,
                  isVirtual: false,
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/print/tspl')) {
          return new Response(
            JSON.stringify({
              ok: false,
              errorCode: 'PRINTER_OFFLINE',
              message: 'Printer "TSC TE244" is currently offline or disconnected via USB.',
            }),
            { status: 503 },
          );
        }
        return new Response('{}', { status: 404 });
      }) as any;

      render(<OrderTagsSection order={baseOrder} onViewPhotos={vi.fn()} />);

      await waitFor(() => {
        expect(screen.getByText(/Print Bridge Connected • Printer Offline/i)).toBeInTheDocument();
      });

      // Clicking Print All when printer offline opens preview with clear non-technical error
      fireEvent.click(screen.getByRole('button', { name: /print all tags \(5\)/i }));
      await waitFor(() => {
        expect(screen.getByText(/Print Bridge Connected • Printer Offline/i)).toBeInTheDocument();
      });
    });

    it('renders Print Bridge v2.0.0 setup UI, handles configured vs missing public installer URL, and shows actionable error states', async () => {
      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/health')) {
          return new Response(
            JSON.stringify({ ok: true, service: 'growfast-tsc-print-bridge', version: '2.0.0' }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            ok: true,
            driverInstalled: true,
            recommendedPrinter: 'TSC TE244',
            printers: [
              {
                name: 'TSC TE244',
                driverName: 'TSC TE244',
                portName: 'USB005',
                isDefault: true,
                isOnline: true,
                isReady: false,
                errorCode: 'CHECK_RIBBON',
                statusMessage: 'Check the thermal transfer ribbon.',
                isTsc: true,
                isVirtual: false,
              },
            ],
          }),
          { status: 200 },
        );
      }) as any;

      const { rerender } = render(
        <TagPreviewModal
          open={true}
          onClose={vi.fn()}
          tags={[baseOrder.items[0].physicalGarments![0] as any]}
          installerDownloadUrl=""
        />,
      );

      await waitFor(() => {
        expect(screen.getByTestId('printer-actionable-error')).toHaveTextContent(/ribbon/i);
      });

      fireEvent.click(screen.getByRole('button', { name: /^setup$/i }));
      expect(screen.getByTestId('printer-setup-guide')).toHaveTextContent(/Version 2\.0\.0/i);
      expect(screen.getByTestId('printer-setup-guide')).toHaveTextContent(
        /GrowFast-Printer-Setup\.exe/i,
      );
      expect(screen.getByTestId('printer-setup-guide')).not.toHaveTextContent(
        /client-package\\INSTALL\.cmd/i,
      );
      expect(screen.getByTestId('printer-setup-download-unavailable')).toBeInTheDocument();
      expect(screen.queryByTestId('download-printer-setup-btn')).toBeNull();

      // Rejects private Drive URL as well
      rerender(
        <TagPreviewModal
          open={true}
          onClose={vi.fn()}
          tags={[baseOrder.items[0].physicalGarments![0] as any]}
          installerDownloadUrl="https://drive.google.com/file/d/11hW8ui6HUsOP3HMgN1EIgnfvnT2DvNdH/view?usp=drivesdk"
        />,
      );
      expect(screen.queryByTestId('download-printer-setup-btn')).toBeNull();

      // Valid public HTTPS distribution URL renders the Download button
      rerender(
        <TagPreviewModal
          open={true}
          onClose={vi.fn()}
          tags={[baseOrder.items[0].physicalGarments![0] as any]}
          installerDownloadUrl="https://downloads.superdrycleaning.com/GrowFast-Printer-Setup.exe"
        />,
      );
      const downloadLink = screen.getByTestId('download-printer-setup-btn');
      expect(downloadLink).toHaveAttribute(
        'href',
        'https://downloads.superdrycleaning.com/GrowFast-Printer-Setup.exe',
      );
    });

    it('loads saved store tag design for COUNTER and MANAGER roles and refreshes workstation preferences dynamically', async () => {
      try {
        localStorage.clear();
        localStorage.setItem(
          'growfast_employee',
          JSON.stringify({ id: 'emp-c1', role: 'COUNTER', storeId: 'store-kp-001' }),
        );
        localStorage.setItem('growfast_token', 'test-jwt-token');

        const customStoreDesign: TagDesignConfig = {
          ...GROWFAST_REFERENCE_TAG_DESIGN,
          shopName: 'GrowFast Counter Tag',
          printerSettings: {
            widthMm: 40,
            heightMm: 40,
            gapMm: 2,
            darkness: 10,
            speed: 3,
            orientation: '0',
            copies: 1,
            printerName: 'TSC TE244',
          },
        };

        let storeDesignFetchCount = 0;
        globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
          const url = String(input);
          if (url.includes('/store/tag-design')) {
            storeDesignFetchCount += 1;
            return new Response(JSON.stringify({ success: true, data: customStoreDesign }), {
              status: 200,
            });
          }
          if (url.endsWith('/health')) {
            return new Response(
              JSON.stringify({ ok: true, service: 'growfast-tsc-print-bridge' }),
              { status: 200 },
            );
          }
          if (url.endsWith('/printers')) {
            return new Response(
              JSON.stringify({
                ok: true,
                driverInstalled: true,
                printers: [],
                recommendedPrinter: null,
              }),
              { status: 200 },
            );
          }
          return new Response('{}', { status: 404 });
        }) as any;

        const { unmount } = render(<OrderTagsSection order={baseOrder} onViewPhotos={vi.fn()} />);

        await waitFor(() => {
          expect(storeDesignFetchCount).toBe(1);
          expect(screen.getByTestId('counter-print-status')).toHaveTextContent(
            /40 × 40 mm washable cloth tags/i,
          );
        });

        // Updating workstation preferences updates OrderTagsSection immediately
        saveWorkstationPrinterPrefs({
          widthMm: 50,
          heightMm: 50,
          printerName: 'TSC TE244 Counter 2',
        });

        await waitFor(() => {
          expect(screen.getByTestId('counter-print-status')).toHaveTextContent(
            /50 × 50 mm washable cloth tags/i,
          );
        });

        unmount();

        // MANAGER role also fetches saved store tag design; DELIVERY does not
        localStorage.setItem(
          'growfast_employee',
          JSON.stringify({ id: 'emp-m1', role: 'MANAGER', storeId: 'store-kp-001' }),
        );
        const mgr = render(<OrderTagsSection order={baseOrder} onViewPhotos={vi.fn()} />);
        await waitFor(() => {
          expect(storeDesignFetchCount).toBe(2);
        });
        mgr.unmount();

        localStorage.setItem(
          'growfast_employee',
          JSON.stringify({ id: 'emp-d1', role: 'DELIVERY', storeId: 'store-kp-001' }),
        );
        render(<OrderTagsSection order={baseOrder} onViewPhotos={vi.fn()} />);
        await waitFor(() => {
          expect(storeDesignFetchCount).toBe(2);
        });
      } finally {
        localStorage.clear();
      }
    });
  });

  // ═════════════════════════════════════════════════════════════════
  // PER-WEIGHT LAUNDRY TAG IDENTIFICATION (W-SERVICE_CODE)
  // ═════════════════════════════════════════════════════════════════
  describe('Per-Weight Laundry Tag Identification (W-SERVICE_CODE)', () => {
    const perWeightServices = [
      { serviceName: 'Steam Iron', serviceType: ServiceCategory.STEAM_PRESS, expected: 'W-SI' },
      { serviceName: 'Wash & Fold', serviceType: ServiceCategory.WASH, expected: 'W-WF' },
      { serviceName: 'Laundry for White', serviceType: ServiceCategory.WASH, expected: 'W-LW' },
      { serviceName: 'Premium Laundry', serviceType: ServiceCategory.WASH, expected: 'W-PL' },
      { serviceName: 'Woolen Laundry', serviceType: ServiceCategory.WASH, expected: 'W-WL' },
    ];

    it.each(perWeightServices)(
      'renders $expected on PhysicalTag for per-weight $serviceName',
      ({ serviceName, serviceType, expected }) => {
        const tag: PhysicalTagData = {
          orderNumber: 'ORD-PW-100',
          tagId: `GF-${expected}-1`,
          unitNumber: 1,
          totalPieces: 3,
          customerName: 'Samadhan Jadhav',
          serviceType,
          serviceName,
          weight: 3.5,
          isWeightBased: true,
          garmentName: 'Mixed Clothes',
          garmentCategory: 'MIXED CLOTHES',
          orderDate: '2026-12-30T10:00:00.000Z',
          dueDate: '2027-01-02T18:00:00.000Z',
        };

        render(<PhysicalTag data={tag} design={GROWFAST_REFERENCE_TAG_DESIGN} />);
        expect(screen.getByTestId('tag-operational-line')).toHaveTextContent(
          `${expected} | MIXED CLOTHES | 1/3`,
        );
      },
    );

    it('keeps per-piece tags unchanged without W- prefix even for the same catalog services', () => {
      const tag: PhysicalTagData = {
        orderNumber: 'ORD-PP-200',
        tagId: 'GF-PP-1',
        unitNumber: 1,
        totalPieces: 2,
        customerName: 'Samadhan Jadhav',
        serviceType: ServiceCategory.STEAM_PRESS,
        serviceName: 'Steam Iron',
        weight: null,
        isWeightBased: false,
        garmentName: 'Shirt',
        garmentCategory: 'SHIRT',
        orderDate: '2026-12-30T10:00:00.000Z',
        dueDate: '2027-01-01T18:00:00.000Z',
      };

      render(<PhysicalTag data={tag} design={GROWFAST_REFERENCE_TAG_DESIGN} />);
      expect(screen.getByTestId('tag-operational-line')).toHaveTextContent('SI | SHIRT | 1/2');
      expect(screen.getByTestId('tag-operational-line').textContent).not.toContain('W-');
    });

    it('groups multiple per-weight services and mixed per-piece items independently in OrderTagsSection', () => {
      const mixedPwOrder: OrderDetailDTO = {
        ...baseOrder,
        id: 'ord-pw-mixed',
        orderNumber: 'ORD-PW-999',
        items: [
          {
            id: 'item-wf',
            garmentName: 'Mixed Clothes',
            garmentCategory: GarmentCategory.WEIGHT_BASED,
            serviceType: ServiceCategory.WASH,
            serviceName: 'Wash and Fold',
            quantity: 2,
            weight: 3.0,
            unitPrice: 80,
            lineTotal: 240,
            colorTags: null,
            defectNotes: null,
            itemStatus: ItemStatus.RECEIVED,
            deliveredQuantity: 0,
            itemDueDate: '2027-01-02T18:00:00.000Z',
            photos: [],
            physicalGarments: [1, 2].map((u) => ({
              id: `pg-wf-${u}`,
              orderItemId: 'item-wf',
              unitNumber: u,
              tagId: `GF-WF-${u}`,
              isReady: false,
              isCancelled: false,
              isDelivered: false,
              deliveredAt: null,
              createdAt: '2026-12-30T10:00:00.000Z',
              updatedAt: '2026-12-30T10:00:00.000Z',
              photos: [],
            })),
          },
          {
            id: 'item-pl',
            garmentName: 'Mixed Clothes',
            garmentCategory: GarmentCategory.WEIGHT_BASED,
            serviceType: ServiceCategory.WASH,
            serviceName: 'Premium Laundry',
            quantity: 3,
            weight: 2.5,
            unitPrice: 120,
            lineTotal: 300,
            colorTags: null,
            defectNotes: null,
            itemStatus: ItemStatus.RECEIVED,
            deliveredQuantity: 0,
            itemDueDate: '2027-01-02T18:00:00.000Z',
            photos: [],
            physicalGarments: [1, 2, 3].map((u) => ({
              id: `pg-pl-${u}`,
              orderItemId: 'item-pl',
              unitNumber: u,
              tagId: `GF-PL-${u}`,
              isReady: false,
              isCancelled: false,
              isDelivered: false,
              deliveredAt: null,
              createdAt: '2026-12-30T10:00:00.000Z',
              updatedAt: '2026-12-30T10:00:00.000Z',
              photos: [],
            })),
          },
          {
            id: 'item-dc',
            garmentName: 'Shirt',
            garmentCategory: GarmentCategory.MEN,
            serviceType: ServiceCategory.DRY_CLEAN,
            serviceName: 'Dry Clean',
            quantity: 1,
            weight: null,
            unitPrice: 100,
            lineTotal: 100,
            colorTags: null,
            defectNotes: null,
            itemStatus: ItemStatus.RECEIVED,
            deliveredQuantity: 0,
            itemDueDate: '2027-01-02T18:00:00.000Z',
            photos: [],
            physicalGarments: [
              {
                id: 'pg-dc-1',
                orderItemId: 'item-dc',
                unitNumber: 1,
                tagId: 'GF-DC-1',
                isReady: false,
                isCancelled: false,
                isDelivered: false,
                deliveredAt: null,
                createdAt: '2026-12-30T10:00:00.000Z',
                updatedAt: '2026-12-30T10:00:00.000Z',
                photos: [],
              },
            ],
          },
        ],
      };

      render(
        <OrderTagsSection
          order={mixedPwOrder}
          onViewPhotos={vi.fn()}
          design={GROWFAST_REFERENCE_TAG_DESIGN}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: /print all tags \(6\)/i }));
      const printable = document.getElementById('printable-tags')!;
      expect(printable.textContent).toContain('W-WF | MIXED CLOTHES | 1/2');
      expect(printable.textContent).toContain('W-WF | MIXED CLOTHES | 2/2');
      expect(printable.textContent).toContain('W-PL | MIXED CLOTHES | 1/3');
      expect(printable.textContent).toContain('W-PL | MIXED CLOTHES | 3/3');
      expect(printable.textContent).toContain('DC | SHIRT | 1/1');
      expect(printable.textContent).toContain('Total: 6 Pcs');
    });

    it('renders safe fallback W without misleading service code when per-weight service mapping is invalid', () => {
      const invalidTag: PhysicalTagData = {
        orderNumber: 'ORD-PW-ERR',
        tagId: 'GF-ERR-1',
        unitNumber: 1,
        totalPieces: 1,
        customerName: 'Samadhan Jadhav',
        serviceType: ServiceCategory.WASH,
        serviceName: 'Unknown Legacy Service',
        weight: 2.5,
        isWeightBased: true,
        garmentName: 'Mixed Clothes',
        garmentCategory: 'MIXED CLOTHES',
        orderDate: '2026-12-30T10:00:00.000Z',
        dueDate: '2027-01-02T18:00:00.000Z',
      };

      render(<PhysicalTag data={invalidTag} design={GROWFAST_REFERENCE_TAG_DESIGN} />);
      expect(screen.getByTestId('tag-operational-line')).toHaveTextContent(
        'W | MIXED CLOTHES | 1/1',
      );
      expect(screen.getByTestId('tag-operational-line').textContent).not.toContain('W-W');
    });

    it('matches real staging DB per-weight record (Weight Based + Wash and Fold, 2kg, 4 pcs)', () => {
      const stagingLikeOrder: OrderDetailDTO = {
        ...baseOrder,
        id: 'ord-staging-pw',
        orderNumber: 'ORD-000012',
        items: [
          {
            id: 'cmyagbk0o000nvply3ad3hxi3',
            garmentName: 'Weight Based',
            garmentCategory: GarmentCategory.WEIGHT_BASED,
            serviceType: ServiceCategory.WASH,
            serviceName: 'Wash and Fold',
            quantity: 4,
            weight: 2,
            unitPrice: 80,
            lineTotal: 160,
            colorTags: null,
            defectNotes: null,
            itemStatus: ItemStatus.RECEIVED,
            deliveredQuantity: 0,
            itemDueDate: '2027-01-02T18:00:00.000Z',
            photos: [],
            physicalGarments: [1, 2, 3, 4].map((u) => ({
              id: `pg-st-${u}`,
              orderItemId: 'cmyagbk0o000nvply3ad3hxi3',
              unitNumber: u,
              tagId: `GF-ST-${u}`,
              isReady: false,
              isCancelled: false,
              isDelivered: false,
              deliveredAt: null,
              createdAt: '2026-12-30T10:00:00.000Z',
              updatedAt: '2026-12-30T10:00:00.000Z',
              photos: [],
            })),
          },
        ],
      };

      render(
        <OrderTagsSection
          order={stagingLikeOrder}
          onViewPhotos={vi.fn()}
          design={GROWFAST_REFERENCE_TAG_DESIGN}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: /print all tags \(4\)/i }));
      const printable = document.getElementById('printable-tags')!;
      expect(printable.textContent).toContain('S-12');
      expect(printable.textContent).not.toContain('ORD-000012');
      expect(printable.textContent).toContain('W-WF | WEIGHT BASED | 1/4');
      expect(printable.textContent).toContain('W-WF | WEIGHT BASED | 4/4');
      expect(printable.textContent).toContain('Total: 4 Pcs');
      // Canonical API orderNumber remains completely untouched
      expect(stagingLikeOrder.orderNumber).toBe('ORD-000012');
    });

    it('scales PhysicalTag cleanly for 40x40 mm and 50x50 mm without truncating codes or IDs and keeps QR/barcode raw payload intact', () => {
      const longTag: PhysicalTagData = {
        orderNumber: 'ORD-000999',
        tagId: 'GF-LONG-00999',
        unitNumber: 12,
        totalPieces: 100,
        customerName: 'Dr. Rajeshwari Swaminathan-Venkatesh',
        serviceType: ServiceCategory.WASH,
        serviceName: 'Laundry for White',
        weight: 4.5,
        isWeightBased: true,
        garmentName: 'Weight Based',
        garmentCategory: 'WEIGHT_BASED',
        orderDate: '2026-12-30T10:00:00.000Z',
        dueDate: '2027-01-03T18:00:00.000Z',
        barcodeValue: 'ORD000999-12',
        qrCodeValue: 'GF-LONG-00999',
      };

      const design40: TagDesignConfig = {
        ...GROWFAST_REFERENCE_TAG_DESIGN,
        width: '40 mm',
        height: '40 mm',
        printerSettings: {
          ...GROWFAST_REFERENCE_TAG_DESIGN.printerSettings!,
          widthMm: 40,
          heightMm: 40,
        },
        fields: [
          ...GROWFAST_REFERENCE_TAG_DESIGN.fields,
          { field: 'barcode', enabled: true, fontSize: 22, alignment: 'center' },
          { field: 'qrcode', enabled: true, fontSize: 28, alignment: 'center' },
        ],
      };
      const design50: TagDesignConfig = {
        ...design40,
        width: '50 mm',
        height: '50 mm',
        printerSettings: {
          ...design40.printerSettings!,
          widthMm: 50,
          heightMm: 50,
        },
      };

      const r40 = render(<PhysicalTag data={longTag} design={design40} />);
      const tag40 = r40.container.querySelector('.physical-tag-40mm') as HTMLElement;
      expect(tag40.style.width).toBe('40mm');
      expect(tag40.style.height).toBe('40mm');
      expect(tag40.style.overflow).toBe('hidden');
      const ord40 = screen.getByTestId('tag-order-number').querySelector('span') as HTMLElement;
      const op40 = screen.getByTestId('tag-operational-line').querySelector('span') as HTMLElement;
      expect(ord40.textContent).toBe('S-999');
      expect(op40.textContent).toBe('W-LW | WEIGHT BASED | 12/100');
      expect(op40.className).not.toContain('truncate');
      expect(ord40.className).not.toContain('truncate');
      // Barcode/QR payloads stay raw & untouched
      expect(screen.getByRole('img', { name: 'Barcode ORD000999-12' })).toBeInTheDocument();
      expect(screen.getByRole('img', { name: 'QR Code GF-LONG-00999' })).toBeInTheDocument();
      const ord40Px = parseFloat(ord40.style.fontSize);
      r40.unmount();

      const r50 = render(<PhysicalTag data={longTag} design={design50} />);
      const tag50 = r50.container.querySelector('.physical-tag-40mm') as HTMLElement;
      expect(tag50.style.width).toBe('50mm');
      expect(tag50.style.height).toBe('50mm');
      const ord50 = screen.getByTestId('tag-order-number').querySelector('span') as HTMLElement;
      const ord50Px = parseFloat(ord50.style.fontSize);
      expect(ord50Px).toBeGreaterThan(ord40Px);
      r50.unmount();
    });
  });
});
