import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  PRINTER_DISCOVERY_TIMEOUT_MS,
  buildTsplCalibrationCommands,
  buildTsplTagCommands,
  checkTscBridgeHealth,
  formatPrinterBridgeError,
  printTagsDirectToTscBridge,
  resolvePrinterSetupDownloadUrl,
  TscPrintError,
} from './tsc-print.service';
import { buildCode39SvgData, buildQrMatrix } from '../utils/tag-codes';
import { encodeRgbaToTsplBitmapBytes } from '../utils/tag-raster';
import { CANONICAL_7FIELD_TAG_DESIGN, REFERENCE_TAG_DESIGN } from '@growfast/shared-types';
import type { PhysicalTagData } from '../components/PhysicalTag';

describe('TSPL-EZ Print Job Generation, Vector Codes & Direct Bridge Client', () => {
  const sampleTags: PhysicalTagData[] = [
    {
      orderNumber: 'GF-000101',
      tagId: 'GF-TAG-101',
      unitNumber: 1,
      totalPieces: 2,
      customerName: 'Asha Patil',
      serviceType: 'DRY_CLEAN',
      garmentName: 'Shirt',
      garmentCategory: 'SHIRT',
      orderDate: '2026-12-20T10:00:00.000Z',
      dueDate: '2026-12-22T18:00:00.000Z',
    },
    {
      orderNumber: 'GF-000101',
      tagId: 'GF-TAG-102',
      unitNumber: 2,
      totalPieces: 2,
      customerName: 'Asha Patil',
      serviceType: 'DRY_CLEAN',
      garmentName: 'Shirt',
      garmentCategory: 'SHIRT',
      orderDate: '2026-12-20T10:00:00.000Z',
      dueDate: '2026-12-22T18:00:00.000Z',
    },
  ];

  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('generates valid Code 39 bars with start/stop asterisks and quiet zones', () => {
    const code = buildCode39SvgData('gf-tag-01!');
    expect(code.normalizedValue).toBe('*GF-TAG-01*');
    expect(code.bars.length).toBeGreaterThan(20);
    expect(code.viewBoxWidth).toBeGreaterThan(50);
  });

  it('generates spec-compliant scannable QR matrix with finder patterns', () => {
    const qr = buildQrMatrix('GF-TAG-101');
    expect(qr.size).toBe(21);
    expect(qr.modules.length).toBe(21);
    // Top-left 7x7 finder corners must be dark
    expect(qr.modules[0][0]).toBe(true);
    expect(qr.modules[6][6]).toBe(true);
    expect(qr.modules[3][3]).toBe(true);
    // Dark module fixed at (4*version + 9, 8) = (13, 8)
    expect(qr.modules[13][8]).toBe(true);
  });

  it('generates TSPL-EZ commands with calibrated TSC TE244 dimensions, gap, darkness, speed, orientation, and copies', () => {
    const tspl = buildTsplTagCommands(sampleTags, CANONICAL_7FIELD_TAG_DESIGN, {
      widthMm: 40,
      heightMm: 40,
      gapMm: 3,
      darkness: 12,
      speed: 3,
      orientation: '180',
      copies: 2,
      printerName: 'TSC TE244',
    });

    expect(tspl).toContain('SIZE 40 mm,40 mm');
    expect(tspl).toContain('GAP 3 mm,0 mm');
    expect(tspl).toContain('SET RIBBON ON');
    expect(tspl).toContain('DENSITY 12');
    expect(tspl).toContain('SPEED 3');
    expect(tspl).toContain('DIRECTION 180');
    expect(tspl).toContain('GF-000101');
    expect(tspl).toContain('Asha Patil');
    expect(tspl).toContain('DC | SHIRT | 1/2');
    expect(tspl).toContain('DC | SHIRT | 2/2');
    expect(tspl.match(/PRINT 2,1/g)?.length).toBe(2);
  });

  it('supports ThermalTransfer vs DirectThermal ribbon and Gap/BlackMark/Continuous sensors', () => {
    const gapRibbon = buildTsplTagCommands([sampleTags[0]], undefined, {
      widthMm: 40,
      heightMm: 40,
      gapMm: 2,
      printMethod: 'ThermalTransfer',
      mediaType: 'Gap',
    });
    expect(gapRibbon).toContain('GAP 2 mm,0 mm');
    expect(gapRibbon).toContain('SET RIBBON ON');

    const blackMarkDirect = buildTsplTagCommands([sampleTags[0]], undefined, {
      widthMm: 40,
      heightMm: 40,
      gapMm: 2,
      printMethod: 'DirectThermal',
      mediaType: 'BlackMark',
    });
    expect(blackMarkDirect).toContain('BLINE 2 mm,0 mm');
    expect(blackMarkDirect).toContain('SET RIBBON OFF');
  });

  it('emits native TSPL BARCODE and QRCODE commands when enabled in template', () => {
    const withCodes = {
      ...REFERENCE_TAG_DESIGN,
      fields: REFERENCE_TAG_DESIGN.fields.map((f) =>
        f.field === 'barcode' || f.field === 'qrcode' ? { ...f, enabled: true } : f,
      ),
    };
    const tspl = buildTsplTagCommands([sampleTags[0]], withCodes);
    expect(tspl).toContain('BARCODE ');
    expect(tspl).toContain('"39"');
    expect(tspl).toContain('QRCODE ');
    expect(tspl).toContain('GF-TAG-101');
  });

  it('builds exact calibration TSPL commands', () => {
    const tspl = buildTsplCalibrationCommands({
      widthMm: 50,
      heightMm: 50,
      gapMm: 3,
      darkness: 10,
      speed: 4,
      orientation: '0',
      copies: 1,
      printerName: 'TSC TE244',
    });
    expect(tspl).toContain('SIZE 50 mm,50 mm');
    expect(tspl).toContain('BOX ');
    expect(tspl).toContain('GROWFAST CALIBRATION');
    expect(tspl).toContain('GF-CALIB-001 (1/1)');
  });

  it('skips cancelled garments and throws TscPrintError if all selected garments are cancelled', () => {
    const cancelledOnly = sampleTags.map((t) => ({ ...t, isCancelled: true }));
    expect(() => buildTsplTagCommands(cancelledOnly)).toThrow(TscPrintError);
  });

  it('detects offline bridge gracefully without throwing', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('Failed to fetch')) as any;
    const status = await checkTscBridgeHealth('http://127.0.0.1:17440');
    expect(status.connected).toBe(false);
    expect(status.errorMessage).toContain('not running');
  });

  it('surfaces printer offline / paper out errors instead of falsely marking printed', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => ({
        ok: false,
        errorCode: 'PAPER_OUT',
        message: 'Printer "TSC TE244" reported: Printer paper/labels out',
      }),
    }) as any;

    await expect(
      printTagsDirectToTscBridge({
        tags: sampleTags,
        design: CANONICAL_7FIELD_TAG_DESIGN,
      }),
    ).rejects.toThrow(/paper\/labels out/i);
  });

  it('sends TSPL payload directly to bridge and confirms print success', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        printed: true,
        printerName: 'TSC TE244',
        jobId: 'job-abc',
        spoolJobId: 77,
        tagCount: 2,
      }),
    });
    globalThis.fetch = fetchMock as any;

    const result = await printTagsDirectToTscBridge({
      tags: sampleTags,
      design: CANONICAL_7FIELD_TAG_DESIGN,
      jobId: 'job-abc',
    });

    expect(result.printed).toBe(true);
    expect(result.spoolJobId).toBe(77);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://127.0.0.1:17440/print/tspl');
    const body = JSON.parse(init.body);
    expect(body.printerName).toBe('TSC TE244');
    expect(body.jobId).toBe('job-abc');
    expect(body.rawTspl).toContain('DC | SHIRT | 1/2');
  });

  it('encodes 1-bit TSPL BITMAP bytes with TSPL polarity (0=black, 1=white) and white edge padding', () => {
    // 10 pixels wide x 1 row tall -> 2 bytes per row (6 padding bits on right edge must stay 1=white)
    // Pixels 0, 7, 8 = black (0), remaining pixels = white (1)
    const rgba = new Uint8ClampedArray(10 * 4);
    for (let x = 0; x < 10; x++) {
      const isBlack = x === 0 || x === 7 || x === 8;
      const v = isBlack ? 0 : 255;
      rgba[x * 4] = v;
      rgba[x * 4 + 1] = v;
      rgba[x * 4 + 2] = v;
      rgba[x * 4 + 3] = 255;
    }
    const packed = encodeRgbaToTsplBitmapBytes(rgba, 10, 1);
    expect(packed.length).toBe(2);
    // Byte 0: bits 7 (x=0) and 0 (x=7) cleared -> 0b01111110 = 0x7E
    expect(packed[0]).toBe(0x7e);
    // Byte 1: bit 7 (x=8) cleared, x=9 white (bit 6 = 1), padding bits 5..0 white (1) -> 0b01111111 = 0x7F
    expect(packed[1]).toBe(0x7f);
  });

  it('validates public HTTPS printer setup download URL and blocks missing, non-HTTPS, and private Drive links', () => {
    expect(resolvePrinterSetupDownloadUrl(undefined)).toBeNull();
    expect(resolvePrinterSetupDownloadUrl('')).toBeNull();
    expect(resolvePrinterSetupDownloadUrl('http://app.superdrycleaning.com/setup.exe')).toBeNull();
    expect(
      resolvePrinterSetupDownloadUrl(
        'https://drive.google.com/file/d/11hW8ui6HUsOP3HMgN1EIgnfvnT2DvNdH/view?usp=drivesdk',
      ),
    ).toBeNull();
    expect(
      resolvePrinterSetupDownloadUrl(
        'https://downloads.superdrycleaning.com/GrowFast-Printer-Setup.exe',
      ),
    ).toBe('https://downloads.superdrycleaning.com/GrowFast-Printer-Setup.exe');
  });

  it('uses a 15-second printer discovery timeout and surfaces BRIDGE_TIMEOUT without duplicate requests', async () => {
    expect(PRINTER_DISCOVERY_TIMEOUT_MS).toBe(15000);

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/health')) {
        return new Response(
          JSON.stringify({ ok: true, service: 'growfast-tsc-print-bridge', version: '2.0.0' }),
          { status: 200 },
        );
      }
      const abortErr = new Error('The operation was aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    });
    globalThis.fetch = fetchMock as any;

    const status = await checkTscBridgeHealth('http://127.0.0.1:17440');
    expect(status.connected).toBe(false);
    expect(status.errorCode).toBe('BRIDGE_TIMEOUT');
    expect(status.errorMessage).toMatch(/15 seconds/i);
    // Exactly 1 /health + 1 /printers call (no retry loops or duplicate requests)
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('surfaces Print Bridge v2.0.0 DRIVER_REQUIRED, CHECK_RIBBON, QUEUE_ERROR, and BRIDGE_UNREACHABLE guidance', async () => {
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
          driverInstalled: false,
          printers: [],
          recommendedPrinter: null,
        }),
        { status: 200 },
      );
    }) as any;

    const driverHealth = await checkTscBridgeHealth('http://127.0.0.1:17440');
    expect(driverHealth.connected).toBe(true);
    expect(driverHealth.driverInstalled).toBe(false);
    expect(driverHealth.errorCode).toBe('DRIVER_REQUIRED');
    expect(driverHealth.errorMessage).toMatch(/Seagull Scientific TSC TE244 driver/i);

    for (const [code, regex] of [
      ['CHECK_RIBBON', /ribbon/i],
      ['QUEUE_ERROR', /print queue/i],
      ['BRIDGE_UNREACHABLE', /GrowFastPrintBridge/i],
    ] as const) {
      expect(formatPrinterBridgeError(code)).toMatch(regex);
    }

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => ({
        ok: false,
        errorCode: 'CHECK_RIBBON',
        message: 'Check the thermal transfer ribbon.',
      }),
    }) as any;

    await expect(
      printTagsDirectToTscBridge({
        tags: sampleTags,
        design: CANONICAL_7FIELD_TAG_DESIGN,
      }),
    ).rejects.toThrow(/ribbon/i);
  });

  it('clamps copies to <= 10 for v2.0.0 validateJob() compatibility', () => {
    const tspl = buildTsplTagCommands([sampleTags[0]], CANONICAL_7FIELD_TAG_DESIGN, {
      copies: 25,
    });
    expect(tspl).toContain('PRINT 10,1');
  });

  it('emits W-SERVICE_CODE for all five per-weight services in TSPL while keeping per-piece unchanged and codes intact', () => {
    const perWeightTags: PhysicalTagData[] = [
      {
        ...sampleTags[0],
        tagId: 'GF-SI',
        serviceType: 'STEAM_PRESS',
        serviceName: 'Steam Iron',
        weight: 2.5,
        isWeightBased: true,
        garmentName: 'Mixed',
        garmentCategory: 'MIXED',
        unitNumber: 1,
        totalPieces: 1,
      },
      {
        ...sampleTags[0],
        tagId: 'GF-WF',
        serviceType: 'WASH',
        serviceName: 'Wash & Fold',
        weight: 3.0,
        isWeightBased: true,
        garmentName: 'Mixed',
        garmentCategory: 'MIXED',
        unitNumber: 1,
        totalPieces: 1,
      },
      {
        ...sampleTags[0],
        tagId: 'GF-LW',
        serviceType: 'WASH',
        serviceName: 'Laundry for White',
        weight: 2.0,
        isWeightBased: true,
        garmentName: 'Mixed',
        garmentCategory: 'MIXED',
        unitNumber: 1,
        totalPieces: 1,
      },
      {
        ...sampleTags[0],
        tagId: 'GF-PL',
        serviceType: 'WASH',
        serviceName: 'Premium Laundry',
        weight: 4.0,
        isWeightBased: true,
        garmentName: 'Mixed',
        garmentCategory: 'MIXED',
        unitNumber: 1,
        totalPieces: 1,
      },
      {
        ...sampleTags[0],
        tagId: 'GF-WL',
        serviceType: 'WASH',
        serviceName: 'Woolen Laundry',
        weight: 2.2,
        isWeightBased: true,
        garmentName: 'Mixed',
        garmentCategory: 'MIXED',
        unitNumber: 1,
        totalPieces: 1,
      },
    ];

    const tspl = buildTsplTagCommands(perWeightTags, CANONICAL_7FIELD_TAG_DESIGN);
    expect(tspl).toContain('W-SI | MIXED | 1/1');
    expect(tspl).toContain('W-WF | MIXED | 1/1');
    expect(tspl).toContain('W-LW | MIXED | 1/1');
    expect(tspl).toContain('W-PL | MIXED | 1/1');
    expect(tspl).toContain('W-WL | MIXED | 1/1');

    // Per-piece remains unchanged (no W- prefix)
    const perPieceTspl = buildTsplTagCommands([sampleTags[0]], CANONICAL_7FIELD_TAG_DESIGN);
    expect(perPieceTspl).toContain('DC | SHIRT | 1/2');
    expect(perPieceTspl).not.toContain('W-DC');

    // Native QR and Barcode remain intact on per-weight tags
    const withCodes = {
      ...REFERENCE_TAG_DESIGN,
      fields: REFERENCE_TAG_DESIGN.fields.map((f) =>
        f.field === 'barcode' || f.field === 'qrcode' ? { ...f, enabled: true } : f,
      ),
    };
    const pwWithCodes = buildTsplTagCommands([perWeightTags[1]], withCodes);
    expect(pwWithCodes).toContain('W-WF | MIXED | 1/1');
    expect(pwWithCodes).toContain('BARCODE ');
    expect(pwWithCodes).toContain('QRCODE ');
    expect(pwWithCodes).toContain('GF-WF');

    // Invalid/missing service mapping emits safe W (never W-W)
    const invalidPwTspl = buildTsplTagCommands(
      [
        {
          ...sampleTags[0],
          tagId: 'GF-UNK',
          serviceType: 'WASH',
          serviceName: 'Invalid Service',
          weight: 2.5,
          isWeightBased: true,
          garmentName: 'Mixed',
          garmentCategory: 'MIXED',
          unitNumber: 1,
          totalPieces: 1,
        },
      ],
      CANONICAL_7FIELD_TAG_DESIGN,
    );
    expect(invalidPwTspl).toContain('W | MIXED | 1/1');
    expect(invalidPwTspl).not.toContain('W-W');
  });

  it('uses S-prefix for ORD-* order IDs on garment tags, keeps barcode/QR raw, and keeps all TSPL coordinates inside 40x40 and 50x50 mm bounds', () => {
    const withCodes = {
      ...REFERENCE_TAG_DESIGN,
      fields: [
        { field: 'shopName' as const, enabled: true, fontSize: 10, alignment: 'center' as const },
        {
          field: 'orderNumber' as const,
          enabled: true,
          fontSize: 17,
          alignment: 'center' as const,
        },
        {
          field: 'customerName' as const,
          enabled: true,
          fontSize: 10,
          alignment: 'center' as const,
        },
        {
          field: 'serviceShortcut' as const,
          enabled: true,
          fontSize: 11,
          alignment: 'center' as const,
        },
        {
          field: 'garmentCategory' as const,
          enabled: true,
          fontSize: 11,
          alignment: 'center' as const,
        },
        {
          field: 'pieceNumber' as const,
          enabled: true,
          fontSize: 11,
          alignment: 'center' as const,
        },
        { field: 'barcode' as const, enabled: true, fontSize: 22, alignment: 'center' as const },
        { field: 'qrcode' as const, enabled: true, fontSize: 28, alignment: 'center' as const },
        { field: 'dueDate' as const, enabled: true, fontSize: 12, alignment: 'center' as const },
      ],
    };

    const tag: PhysicalTagData = {
      orderNumber: 'ORD-000012',
      tagId: 'GF-000012-1',
      unitNumber: 100,
      totalPieces: 100,
      customerName: 'Dr. Rajeshwari Swaminathan',
      serviceType: 'WASH',
      serviceName: 'Wash and Fold',
      weight: 3.5,
      isWeightBased: true,
      garmentName: 'Weight Based',
      garmentCategory: 'WEIGHT_BASED',
      orderDate: '2026-12-30T10:00:00.000Z',
      dueDate: '2027-01-02T18:00:00.000Z',
      barcodeValue: 'ORD000012-1',
      qrCodeValue: 'GF-000012-1',
    };

    for (const dim of [40, 50] as const) {
      const tspl = buildTsplTagCommands([tag], withCodes, {
        widthMm: dim,
        heightMm: dim,
        gapMm: 2,
      });
      expect(tspl).toContain(`SIZE ${dim} mm,${dim} mm`);
      expect(tspl).toContain('"S-12"');
      expect(tspl).not.toContain('"ORD-000012"');
      expect(tspl).toContain('W-WF | WEIGHT BASED | 100/100');
      // Barcode & QR raw payloads preserved
      expect(tspl).toContain('"ORD000012-1"');
      expect(tspl).toContain('"GF-000012-1"');

      const maxDots = dim * 8;
      for (const line of tspl.split(/\r?\n/)) {
        const m = /^(TEXT|BARCODE|QRCODE)\s+(\d+),(\d+),/.exec(line);
        if (m) {
          const x = Number(m[2]);
          const y = Number(m[3]);
          expect(x).toBeGreaterThanOrEqual(8);
          expect(x).toBeLessThan(maxDots);
          expect(y).toBeGreaterThanOrEqual(8);
          expect(y).toBeLessThan(maxDots);
        }
      }
    }
  });
});
