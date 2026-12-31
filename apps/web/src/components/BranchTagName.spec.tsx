import React from 'react';
import { describe, it, expect } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { GROWFAST_REFERENCE_TAG_DESIGN } from '@growfast/shared-types';
import { PhysicalTag, type PhysicalTagData } from './PhysicalTag';
import { buildLinesForTag } from '../utils/tag-raster';

function makeTag(overrides: Partial<PhysicalTagData>): PhysicalTagData {
  return {
    orderNumber: 'ORD-000012',
    tagId: 'GF-ABC123',
    unitNumber: 1,
    totalPieces: 3,
    pieceNumber: '1/3',
    customerName: 'Samadhan Jadhav',
    serviceType: 'DRY_CLEAN',
    garmentName: 'Shirt',
    garmentCategory: 'SHIRT',
    shopName: 'Super Laundry',
    dueDate: '2027-01-03T18:00:00.000Z',
    ...overrides,
  };
}

describe('Laundry Tag Branch Name Below Brand (Charoli / Alephata)', () => {
  it('renders "Charoli" directly below brand name for store-kp-001', () => {
    render(
      <PhysicalTag
        data={makeTag({ storeId: 'store-kp-001', storeName: 'Charholi Branch' })}
        design={GROWFAST_REFERENCE_TAG_DESIGN}
      />,
    );

    const shopBlock = screen.getByTestId('tag-shop-name');
    const branchEl = screen.getByTestId('tag-branch-name');
    expect(shopBlock).toHaveTextContent('Super Laundry');
    expect(branchEl).toHaveTextContent('Charoli');
    // Branch element must be inside the shop header immediately after the brand span
    expect(shopBlock.contains(branchEl)).toBe(true);
    expect(shopBlock.children[1]).toBe(branchEl);
    // Secondary compact font size (< brand font size)
    expect(parseFloat(branchEl.style.fontSize)).toBeLessThan(10);
  });

  it('renders "Alephata" directly below brand name for store-kp-002', () => {
    render(
      <PhysicalTag
        data={makeTag({ storeId: 'store-kp-002', storeName: 'Alephata Branch' })}
        design={GROWFAST_REFERENCE_TAG_DESIGN}
      />,
    );

    const shopBlock = screen.getByTestId('tag-shop-name');
    const branchEl = screen.getByTestId('tag-branch-name');
    expect(branchEl).toHaveTextContent('Alephata');
    expect(shopBlock.contains(branchEl)).toBe(true);
    expect(shopBlock.children[1]).toBe(branchEl);
  });

  it('does not hardcode or render a branch name when store context is absent', () => {
    render(
      <PhysicalTag
        data={makeTag({ storeId: undefined, storeName: undefined })}
        design={GROWFAST_REFERENCE_TAG_DESIGN}
      />,
    );
    expect(screen.queryByTestId('tag-branch-name')).toBeNull();
  });

  it('emits Charoli and Alephata directly after SUPER LAUNDRY in 203-DPI thermal raster lines', () => {
    const charoliLines = buildLinesForTag(
      makeTag({ storeId: 'store-kp-001', storeName: 'Charholi Branch' }),
      GROWFAST_REFERENCE_TAG_DESIGN,
      1,
    );
    expect(charoliLines[0].text).toBe('SUPER LAUNDRY');
    expect(charoliLines[1].text).toBe('Charoli');
    expect(charoliLines[1].fontSizeDots).toBeLessThan(charoliLines[0].fontSizeDots);

    const alephataLines = buildLinesForTag(
      makeTag({ storeId: 'store-kp-002', storeName: 'Alephata Branch' }),
      GROWFAST_REFERENCE_TAG_DESIGN,
      1,
    );
    expect(alephataLines[0].text).toBe('SUPER LAUNDRY');
    expect(alephataLines[1].text).toBe('Alephata');
    expect(alephataLines[1].fontSizeDots).toBeLessThan(alephataLines[0].fontSizeDots);

    const noBranchLines = buildLinesForTag(
      makeTag({ storeId: undefined, storeName: undefined }),
      GROWFAST_REFERENCE_TAG_DESIGN,
      1,
    );
    expect(noBranchLines[0].text).toBe('SUPER LAUNDRY');
    expect(noBranchLines[1].text).not.toBe('Charoli');
    expect(noBranchLines[1].text).not.toBe('Alephata');
  });

  it('preserves barcode and QR rendering when branch name is shown', () => {
    const designWithCodes = {
      ...GROWFAST_REFERENCE_TAG_DESIGN,
      fields: [
        ...GROWFAST_REFERENCE_TAG_DESIGN.fields,
        {
          field: 'barcode' as const,
          label: 'Barcode',
          enabled: true,
          fontSize: 24,
          alignment: 'center' as const,
        },
        {
          field: 'qrcode' as const,
          label: 'QR Code',
          enabled: true,
          fontSize: 32,
          alignment: 'center' as const,
        },
      ],
    };
    render(
      <PhysicalTag
        data={makeTag({
          storeId: 'store-kp-001',
          barcodeValue: 'GF-ABC123',
          qrCodeValue: 'GF-ABC123',
        })}
        design={designWithCodes}
      />,
    );
    expect(screen.getByTestId('tag-branch-name')).toHaveTextContent('Charoli');
    expect(screen.getByTestId('tag-barcode-svg')).toBeInTheDocument();
    expect(screen.getByTestId('tag-qrcode-svg')).toBeInTheDocument();
  });
});
