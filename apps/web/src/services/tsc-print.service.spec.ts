import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  MAX_PRINT_PAYLOAD_BYTES,
  PRINTER_DISCOVERY_TIMEOUT_MS,
  REQUIRED_BRIDGE_VERSION,
  buildTsplCalibrationCommands,
  buildTsplTagCommands,
  checkTscBridgeHealth,
  formatPrinterBridgeError,
  getBridgeUrl,
  getUnresolvedPrintJobs,
  printTagsBatchToTscBridge,
  printTagsDirectToTscBridge,
  reconcileUnresolvedPrintJobs,
  resetTscPrintStateForTests,
  resolvePrinterSetupDownloadUrl,
  saveBridgeUrl,
  TscPrintError,
} from './tsc-print.service';
import { buildCode39SvgData, buildQrMatrix } from '../utils/tag-codes';
import { buildLinesForTag, encodeRgbaToTsplBitmapBytes } from '../utils/tag-raster';
import {
  CANONICAL_7FIELD_TAG_DESIGN,
  GROWFAST_REFERENCE_TAG_DESIGN,
  REFERENCE_TAG_DESIGN,
} from '@growfast/shared-types';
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
    localStorage.clear();
    resetTscPrintStateForTests();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    resetTscPrintStateForTests();
    localStorage.clear();
  });

  function v21HealthPayload(overrides: Record<string, unknown> = {}) {
    return {
      ok: true,
      service: 'growfast-tsc-print-bridge',
      version: REQUIRED_BRIDGE_VERSION,
      desktop: true,
      portable: true,
      installed: true,
      printMode: 'windows-driver',
      settingsSource: 'active-windows-profile',
      platform: 'win32',
      dryRun: false,
      ...overrides,
    };
  }

  function usb5PrintersPayload(overrides: Record<string, unknown> = {}) {
    return {
      ok: true,
      driverInstalled: true,
      recommendedPrinter: 'TSC TE244',
      printers: [
        {
          name: 'TSC TE244',
          driverName: 'TSC TE244',
          portName: 'USB005',
          queueStatus: 0,
          queuedJobs: 0,
          isDefault: true,
          isOnline: true,
          isReady: true,
          errorCode: null,
          statusMessage: 'Ready',
          isTsc: true,
          isVirtual: false,
          ...overrides,
        },
      ],
    };
  }

  /**
   * Deterministic jsdom Canvas 2D mock so renderTagsToTsplBinary emits real 320x320
   * 1-bit MSB-first monochrome bitmap envelopes with distinct per-tag pixel signatures.
   */
  function installDeterministicTagCanvasMock() {
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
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
        fillRect: (x: number, y: number, rw: number, rh: number) => {
          const val = String((this as any)._fill || '').includes('#000') ? 0 : 255;
          for (let py = y; py < Math.min(h, y + rh); py++) {
            for (let px = x; px < Math.min(w, x + rw); px++) {
              const i = (py * w + px) * 4;
              data[i] = val;
              data[i + 1] = val;
              data[i + 2] = val;
              data[i + 3] = 255;
            }
          }
        },
        measureText: (txt: string) => ({ width: txt.length * 10 }),
        fillText: (txt: string, _x: number, y: number) => {
          // Stamp unique deterministic black pixels encoding the text at row y so each page byte differs
          const row = Math.min(Math.max(0, Math.round(y)), h - 1);
          for (let k = 0; k < Math.min(txt.length, 32); k++) {
            const byteCol = (txt.charCodeAt(k) + k * 7) % w;
            const i = (row * w + byteCol) * 4;
            data[i] = 0;
            data[i + 1] = 0;
            data[i + 2] = 0;
            data[i + 3] = 255;
          }
        },
        getImageData: () => ({ data, width: w, height: h }),
      } as unknown as CanvasRenderingContext2D;
    } as any;

    return () => {
      HTMLCanvasElement.prototype.getContext = originalGetContext;
    };
  }

  function decodeBase64ToBytes(b64: string): Uint8Array {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function bytesToLatin1(bytes: Uint8Array): string {
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return s;
  }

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
    expect(tspl).toContain('SUPER LAUNDRY CALIBRATION');
    expect(tspl).toContain('SL-CALIB-001 (1/1)');
  });

  it('skips cancelled garments and throws TscPrintError if all selected garments are cancelled', () => {
    const cancelledOnly = sampleTags.map((t) => ({ ...t, isCancelled: true }));
    expect(() => buildTsplTagCommands(cancelledOnly)).toThrow(TscPrintError);
  });

  it('detects offline bridge gracefully without throwing', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('Failed to fetch')) as any;
    const status = await checkTscBridgeHealth('http://127.0.0.1:17440');
    expect(status.connected).toBe(false);
    expect(status.errorCode).toBe('BRIDGE_UNREACHABLE');
    expect(status.errorMessage).toMatch(/Printer Bridge Not Running/i);
    expect(status.errorMessage).toContain('2.1.0');
  });

  it('rejects direct print without POST or native fallback when raster renderer returns null', async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as any;

    await expect(
      printTagsDirectToTscBridge({
        tags: sampleTags,
        design: GROWFAST_REFERENCE_TAG_DESIGN,
      }),
    ).rejects.toMatchObject({
      errorCode: 'RASTER_UNAVAILABLE',
      uncertainOutcome: false,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('surfaces printer PAPER_OUT fault from /printers before POSTing', async () => {
    const restoreCanvas = installDeterministicTagCanvasMock();
    try {
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/health')) {
          return new Response(JSON.stringify(v21HealthPayload()), { status: 200 });
        }
        if (url.endsWith('/printers')) {
          return new Response(
            JSON.stringify(
              usb5PrintersPayload({
                isReady: false,
                errorCode: 'PAPER_OUT',
                statusMessage: 'Printer paper/labels out',
              }),
            ),
            { status: 200 },
          );
        }
        throw new Error('Unexpected POST on failed check');
      });
      globalThis.fetch = fetchMock as any;

      await expect(
        printTagsDirectToTscBridge({
          tags: sampleTags,
          design: GROWFAST_REFERENCE_TAG_DESIGN,
        }),
      ).rejects.toMatchObject({
        errorCode: 'PAPER_OUT',
        message: expect.stringMatching(/paper\/labels out/i),
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      restoreCanvas();
    }
  });

  it('sends strict 2.1.0 windows-driver bitmap JSON body and validates response', async () => {
    const restoreCanvas = installDeterministicTagCanvasMock();
    try {
      const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/health')) {
          return new Response(JSON.stringify(v21HealthPayload()), { status: 200 });
        }
        if (url.endsWith('/printers')) {
          return new Response(JSON.stringify(usb5PrintersPayload()), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            ok: true,
            printed: true,
            submitted: true,
            printMode: 'windows-driver',
            physicalOutputVerified: false,
            printerName: 'TSC TE244',
            jobId: 'job-abc',
            spoolJobId: 77,
            tagCount: 2,
            dryRun: false,
          }),
          { status: 200 },
        );
      });
      globalThis.fetch = fetchMock as any;

      const result = await printTagsDirectToTscBridge({
        tags: sampleTags,
        design: GROWFAST_REFERENCE_TAG_DESIGN,
        jobId: 'job-abc',
      });

      expect(result.submitted).toBe(true);
      expect(result.spoolJobId).toBe(77);
      expect(result.physicalOutputVerified).toBe(false);
      expect(result.summaryMessage).toContain('Submitted to Windows — Verify Labels');
      expect(result.summaryMessage).toContain('Spool ID #77');

      const postCalls = fetchMock.mock.calls.filter((c) => String(c[0]).endsWith('/print/tspl'));
      expect(postCalls.length).toBe(1);
      const body = JSON.parse(String(postCalls[0][1]?.body || '{}'));
      expect(Object.keys(body).sort()).toEqual([
        'copies',
        'jobId',
        'printerName',
        'rawTsplBase64',
        'tagCount',
      ]);
      expect(body.printerName).toBe('TSC TE244');
      expect(body.jobId).toBe('job-abc');
      expect(body.copies).toBe(1);
      expect(body.tagCount).toBe(2);
      expect(body.rawTspl).toBeUndefined();
    } finally {
      restoreCanvas();
    }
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

  it('validates public HTTPS printer setup download URL and blocks missing, non-HTTPS, and Drive links', () => {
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
        'https://drive.google.com/file/d/19RiClCCQoHrgL58YdWpnmoqSsk9H6u7C/view?usp=drivesdk',
      ),
    ).toBeNull();
    expect(
      resolvePrinterSetupDownloadUrl(
        'https://superdrycleaning.com/downloads/GrowFast-Printer-Setup.exe',
      ),
    ).toBe('https://superdrycleaning.com/downloads/GrowFast-Printer-Setup.exe');
  });

  it('uses a 15-second printer discovery timeout and surfaces BRIDGE_TIMEOUT without duplicate requests', async () => {
    expect(PRINTER_DISCOVERY_TIMEOUT_MS).toBe(15000);

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/health')) {
        return new Response(JSON.stringify(v21HealthPayload()), { status: 200 });
      }
      const abortErr = new Error('The operation was aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    });
    globalThis.fetch = fetchMock as any;

    const status = await checkTscBridgeHealth('http://127.0.0.1:17440');
    expect(status.connected).toBe(false);
    expect(status.errorCode).toBe('BRIDGE_TIMEOUT');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('surfaces DRIVER_REQUIRED, CHECK_RIBBON, QUEUE_ERROR, and WRONG_QUEUE guidance cleanly', async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/health')) {
        return new Response(JSON.stringify(v21HealthPayload()), { status: 200 });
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
    expect(driverHealth.compatible).toBe(true);
    expect(driverHealth.printerReady).toBe(false);
    expect(driverHealth.driverInstalled).toBe(false);
    expect(driverHealth.errorCode).toBe('DRIVER_REQUIRED');
    expect(driverHealth.errorMessage).toMatch(/Seagull Scientific TSC TE244/i);

    for (const [code, regex] of [
      ['CHECK_RIBBON', /Check Paper or Ribbon.*ribbon/i],
      ['QUEUE_ERROR', /print queue/i],
      ['WRONG_QUEUE', /USB001–USB005\+/i],
      ['BRIDGE_UNREACHABLE', /Printer Bridge Not Running.*2\.1\.0/i],
      ['INCOMPATIBLE_BRIDGE', /Printing Service Update Required/i],
      ['LOCAL_NETWORK_DENIED', /Local network access/i],
    ] as const) {
      expect(formatPrinterBridgeError(code)).toMatch(regex);
    }
  });

  it('clamps copies to <= 10 for v2.0.0 validateJob() compatibility', () => {
    const tspl = buildTsplTagCommands([sampleTags[0]], CANONICAL_7FIELD_TAG_DESIGN, {
      copies: 25,
    });
    expect(tspl).toContain('PRINT 10,1');
  });

  it('shortens numeric ORD-* order IDs to S-N in TSPL text & 203-DPI raster lines while keeping barcode/QR raw', () => {
    const cases: Array<[string, string]> = [
      ['ORD-0006', 'S-6'],
      ['ORD-0012', 'S-12'],
      ['ORD-0125', 'S-125'],
      ['ORD-1000', 'S-1000'],
    ];

    for (const [rawOrderNumber, expectedTagOrder] of cases) {
      const tag: PhysicalTagData = {
        orderNumber: rawOrderNumber,
        unitNumber: 1,
        totalPieces: 5,
        customerName: 'Sarthak Gite',
        serviceType: 'DRY_CLEAN',
        garmentName: 'Shirt',
        garmentCategory: 'SHIRT',
        dueDate: '2026-11-03T18:00:00.000Z',
        barcodeValue: rawOrderNumber,
        qrCodeValue: rawOrderNumber,
      };

      const lines = buildLinesForTag(tag, GROWFAST_REFERENCE_TAG_DESIGN);
      expect(lines.map((l) => l.text)).toEqual([
        'SUPER LAUNDRY',
        expectedTagOrder,
        'Sarthak Gite',
        'DC | SHIRT | 1/5',
        'Total: 5 Pcs',
        'Due: 03 Nov 26',
      ]);

      const tspl = buildTsplTagCommands([tag], REFERENCE_TAG_DESIGN);
      expect(tspl).toContain(`"${expectedTagOrder}"`);
      expect(tspl).not.toContain(`"${rawOrderNumber}"`);

      // When barcode/QR fields are enabled, machine-readable payloads remain the raw order ID
      const barcodeEnabledDesign = {
        ...CANONICAL_7FIELD_TAG_DESIGN,
        fields: [
          ...CANONICAL_7FIELD_TAG_DESIGN.fields,
          { field: 'barcode' as const, enabled: true, alignment: 'center' as const, fontSize: 20 },
          { field: 'qrcode' as const, enabled: true, alignment: 'center' as const, fontSize: 24 },
        ],
      };
      const tsplWithCodes = buildTsplTagCommands([tag], barcodeEnabledDesign);
      expect(tsplWithCodes).toContain(`"${expectedTagOrder}"`);
      expect(tsplWithCodes).toContain(`BARCODE`);
      expect(tsplWithCodes).toContain(`"${rawOrderNumber}"`);
      expect(tsplWithCodes).toContain(`QRCODE`);
    }
  });

  describe('GrowFast Printing Service v2.1.0 Multi-Page Windows Driver Protocol & USB Discovery', () => {
    function makeTags(count: number): PhysicalTagData[] {
      return Array.from({ length: count }, (_, idx) => ({
        orderNumber: 'ORD-0006',
        tagId: `GF-TAG-${idx + 1}`,
        unitNumber: idx + 1,
        totalPieces: count,
        customerName: 'Sarthak Gite',
        serviceType: 'DRY_CLEAN',
        garmentName: 'Shirt',
        garmentCategory: 'SHIRT',
        dueDate: '2026-11-03T18:00:00.000Z',
      }));
    }

    it.each([1, 2, 5, 10, 20, 50])(
      'submits %i active tag(s) in a single POST with matching counts and FIFO byte-for-byte 12,800B pages',
      async (count) => {
        const restoreCanvas = installDeterministicTagCanvasMock();
        try {
          const postBodies: Array<Record<string, any>> = [];
          globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = String(input);
            if (url.endsWith('/health')) {
              return new Response(JSON.stringify(v21HealthPayload()), { status: 200 });
            }
            if (url.endsWith('/printers')) {
              return new Response(JSON.stringify(usb5PrintersPayload()), { status: 200 });
            }
            if (url.endsWith('/print/tspl')) {
              const body = JSON.parse(String(init?.body || '{}'));
              postBodies.push(body);
              return new Response(
                JSON.stringify({
                  ok: true,
                  printed: true,
                  submitted: true,
                  printMode: 'windows-driver',
                  physicalOutputVerified: false,
                  printerName: 'TSC TE244',
                  jobId: body.jobId,
                  spoolJobId: 300 + count,
                  tagCount: body.tagCount,
                  dryRun: false,
                }),
                { status: 200 },
              );
            }
            return new Response('{}', { status: 404 });
          }) as any;

          const res = await printTagsBatchToTscBridge({
            tags: makeTags(count),
            design: GROWFAST_REFERENCE_TAG_DESIGN,
          });

          expect(res.ok).toBe(true);
          expect(res.submitted).toBe(true);
          expect(res.physicalOutputVerified).toBe(false);
          expect(res.spoolJobId).toBe(300 + count);
          expect(res.tagCount).toBe(count);
          expect(res.summaryMessage).toContain('Submitted to Windows — Verify Labels');
          expect(res.summaryMessage).toContain(`Spool ID #${300 + count}`);

          expect(postBodies.length).toBe(1);
          const payload = postBodies[0];
          expect(Object.keys(payload).sort()).toEqual([
            'copies',
            'jobId',
            'printerName',
            'rawTsplBase64',
            'tagCount',
          ]);
          expect(payload.printerName).toBe('TSC TE244');
          expect(payload.copies).toBe(1);
          expect(payload.tagCount).toBe(count);
          expect(JSON.stringify(payload)).not.toContain('Sarthak Gite');
          expect(new TextEncoder().encode(JSON.stringify(payload)).length).toBeLessThan(
            MAX_PRINT_PAYLOAD_BYTES,
          );

          const rawBytes = decodeBase64ToBytes(payload.rawTsplBase64);
          const rawTextHead = bytesToLatin1(rawBytes.subarray(0, 140));
          expect(rawTextHead).toMatch(
            /^SIZE 40 mm,40 mm\r\nGAP 2 mm,0 mm\r\nSET RIBBON ON\r\nDENSITY 10\r\nSPEED 3\r\nDIRECTION 0\r\nREFERENCE 0,0\r\nSET TEAR ON\r\n/,
          );
          const headerLen = rawTextHead.indexOf('CLS\r\nBITMAP ');
          expect(headerLen).toBeGreaterThan(0);

          let pos = headerLen;
          const prefix = 'CLS\r\nBITMAP 0,0,40,320,0,';
          const suffix = '\r\nPRINT 1,1\r\n';
          const pages: Uint8Array[] = [];
          for (let p = 0; p < count; p++) {
            expect(bytesToLatin1(rawBytes.subarray(pos, pos + prefix.length))).toBe(prefix);
            pos += prefix.length;
            const page = rawBytes.subarray(pos, pos + 12800);
            expect(page.length).toBe(12800);
            pages.push(page);
            pos += 12800;
            expect(bytesToLatin1(rawBytes.subarray(pos, pos + suffix.length))).toBe(suffix);
            pos += suffix.length;
          }
          expect(pos).toBe(rawBytes.length);

          if (count > 1) {
            expect(Buffer.from(pages[0]).equals(Buffer.from(pages[1]))).toBe(false);
          }
        } finally {
          restoreCanvas();
        }
      },
    );

    it('supports both v2.1.0 installed and v2.1.0-rc.3 migration bridges while rejecting older incompatible services', async () => {
      const restoreCanvas = installDeterministicTagCanvasMock();
      try {
        // Installed 2.1.0 without portable flag & RC3 portable bridge both remain compatible
        for (const okHealth of [
          v21HealthPayload({ version: '2.1.0', desktop: true, installed: true, portable: false }),
          v21HealthPayload({
            version: '2.1.0-rc.3',
            desktop: true,
            portable: true,
            installed: false,
          }),
        ]) {
          globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
            if (String(input).endsWith('/health'))
              return new Response(JSON.stringify(okHealth), { status: 200 });
            if (String(input).endsWith('/printers'))
              return new Response(JSON.stringify(usb5PrintersPayload({ portName: 'USB002' })), {
                status: 200,
              });
            return new Response('{}', { status: 404 });
          }) as any;
          const h = await checkTscBridgeHealth('http://127.0.0.1:17440');
          expect(h.connected).toBe(true);
          expect(h.compatible).toBe(true);
          expect(h.printerReady).toBe(true);
          expect(h.updateRecommended).toBe(okHealth.version === '2.1.0-rc.3');
        }

        const badHealthCases = [
          v21HealthPayload({ version: '2.0.0' }),
          v21HealthPayload({ version: '1.0.0', desktop: false, portable: false, installed: false }),
          v21HealthPayload({ printMode: 'tspl' }),
          v21HealthPayload({ settingsSource: 'tspl' }),
          v21HealthPayload({ desktop: false }),
          v21HealthPayload({ portable: false, installed: false }),
          v21HealthPayload({ platform: 'linux' }),
          v21HealthPayload({ dryRun: true }),
          v21HealthPayload({ service: 'other-service' }),
        ];

        for (const badHealth of badHealthCases) {
          let postCount = 0;
          globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
            if (String(input).endsWith('/print/tspl')) {
              postCount += 1;
            }
            if (String(input).endsWith('/health')) {
              return new Response(JSON.stringify(badHealth), { status: 200 });
            }
            return new Response('{}', { status: 404 });
          }) as any;

          const res = await printTagsBatchToTscBridge({
            tags: makeTags(1),
            design: GROWFAST_REFERENCE_TAG_DESIGN,
          });
          expect(res.ok).toBe(false);
          expect(postCount).toBe(0);
          expect(res.firstErrorCode).toBe(
            badHealth.dryRun === true ? 'DRY_RUN_BRIDGE' : 'INCOMPATIBLE_BRIDGE',
          );
        }
      } finally {
        restoreCanvas();
      }
    });

    it('auto-detects USB001–USB005+, enforces multi-printer explicit selection, and blocks non-USB/faulty queues', async () => {
      const restoreCanvas = installDeterministicTagCanvasMock();
      try {
        for (const usbPort of ['USB001', 'USB002', 'USB003', 'USB005']) {
          let capturedPrinter = '';
          globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
            const u = String(input);
            if (u.endsWith('/health'))
              return new Response(JSON.stringify(v21HealthPayload()), { status: 200 });
            if (u.endsWith('/printers'))
              return new Response(
                JSON.stringify({
                  ok: true,
                  driverInstalled: true,
                  recommendedPrinter: 'TSC TE244 (Copy 1)',
                  printers: [
                    usb5PrintersPayload({
                      name: 'TSC TE244 (Copy 1)',
                      portName: usbPort,
                    }).printers[0],
                  ],
                }),
                { status: 200 },
              );
            capturedPrinter = JSON.parse(String(init?.body || '{}')).printerName;
            return new Response(
              JSON.stringify({
                ok: true,
                submitted: true,
                printMode: 'windows-driver',
                printerName: capturedPrinter,
                jobId: JSON.parse(String(init?.body || '{}')).jobId,
                spoolJobId: 501,
                tagCount: 1,
                dryRun: false,
              }),
              { status: 200 },
            );
          }) as any;

          const okRes = await printTagsBatchToTscBridge({
            tags: makeTags(1),
            design: GROWFAST_REFERENCE_TAG_DESIGN,
          });
          expect(okRes.ok).toBe(true);
          expect(capturedPrinter).toBe('TSC TE244 (Copy 1)');
        }

        // Remembered workstation selection selects exact printer without silently switching
        localStorage.setItem(
          'growfast_tsc_workstation_prefs',
          JSON.stringify({ printerName: 'TSC TE244 Backroom' }),
        );
        globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
          const u = String(input);
          if (u.endsWith('/health'))
            return new Response(JSON.stringify(v21HealthPayload()), { status: 200 });
          if (u.endsWith('/printers'))
            return new Response(
              JSON.stringify({
                ok: true,
                driverInstalled: true,
                recommendedPrinter: null,
                printers: [
                  usb5PrintersPayload({ name: 'TSC TE244 Front', portName: 'USB001' }).printers[0],
                  usb5PrintersPayload({ name: 'TSC TE244 Backroom', portName: 'USB003' })
                    .printers[0],
                ],
              }),
              { status: 200 },
            );
          return new Response('{}', { status: 404 });
        }) as any;
        const pinnedHealth = await checkTscBridgeHealth('http://127.0.0.1:17440');
        expect(pinnedHealth.printerReady).toBe(true);
        expect(pinnedHealth.targetPrinter?.name).toBe('TSC TE244 Backroom');
        expect(pinnedHealth.targetPrinter?.portName).toBe('USB003');
        localStorage.removeItem('growfast_tsc_workstation_prefs');

        const scenarios: Array<{ payload: Record<string, any>; expectedCode: string }> = [
          { payload: usb5PrintersPayload({ portName: 'FILE:' }), expectedCode: 'WRONG_QUEUE' },
          { payload: usb5PrintersPayload({ queuedJobs: 2 }), expectedCode: 'QUEUE_BUSY' },
          { payload: usb5PrintersPayload({ queueStatus: 2 }), expectedCode: 'QUEUE_BUSY' },
          {
            payload: usb5PrintersPayload({ queueStatus: undefined, queuedJobs: undefined }),
            expectedCode: 'STATUS_UNKNOWN',
          },
          {
            payload: usb5PrintersPayload({ isReady: false, errorCode: 'PAPER_JAM' }),
            expectedCode: 'PAPER_JAM',
          },
          {
            payload: {
              ok: true,
              driverInstalled: true,
              printers: [
                usb5PrintersPayload({ name: 'TSC TE244 A', portName: 'USB001' }).printers[0],
                usb5PrintersPayload({ name: 'TSC TE244 B', portName: 'USB005' }).printers[0],
              ],
            },
            expectedCode: 'PRINTER_SELECTION_REQUIRED',
          },
        ];

        for (const s of scenarios) {
          let postCount = 0;
          globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
            const u = String(input);
            if (u.endsWith('/print/tspl')) postCount += 1;
            if (u.endsWith('/health'))
              return new Response(JSON.stringify(v21HealthPayload()), { status: 200 });
            if (u.endsWith('/printers'))
              return new Response(JSON.stringify(s.payload), { status: 200 });
            return new Response('{}', { status: 404 });
          }) as any;

          const res = await printTagsBatchToTscBridge({
            tags: makeTags(2),
            design: GROWFAST_REFERENCE_TAG_DESIGN,
          });
          expect(res.ok).toBe(false);
          expect(res.firstErrorCode).toBe(s.expectedCode);
          expect(postCount).toBe(0);
        }
      } finally {
        restoreCanvas();
      }
    });

    it('blocks BUSY without automatic retries and refuses uncertain timeout repeats until reconciled', async () => {
      const restoreCanvas = installDeterministicTagCanvasMock();
      try {
        let postCalls = 0;
        globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
          const u = String(input);
          if (u.endsWith('/health'))
            return new Response(JSON.stringify(v21HealthPayload()), { status: 200 });
          if (u.endsWith('/printers'))
            return new Response(JSON.stringify(usb5PrintersPayload()), { status: 200 });
          postCalls += 1;
          return new Response(
            JSON.stringify({ ok: false, errorCode: 'BUSY', message: 'Queue busy' }),
            { status: 409 },
          );
        }) as any;

        const busyRes = await printTagsBatchToTscBridge({
          tags: makeTags(2),
          design: GROWFAST_REFERENCE_TAG_DESIGN,
        });
        expect(busyRes.ok).toBe(false);
        expect(busyRes.firstErrorCode).toBe('BUSY');
        expect(busyRes.uncertainOutcome).toBe(false);
        expect(postCalls).toBe(1);
        expect(getUnresolvedPrintJobs().length).toBe(0);

        // Now simulate timeout after POST -> persists unresolved job and blocks subsequent calls
        postCalls = 0;
        globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
          const u = String(input);
          if (u.endsWith('/health'))
            return new Response(JSON.stringify(v21HealthPayload()), { status: 200 });
          if (u.endsWith('/printers'))
            return new Response(JSON.stringify(usb5PrintersPayload()), { status: 200 });
          postCalls += 1;
          const abortErr = new Error('The operation was aborted');
          abortErr.name = 'AbortError';
          throw abortErr;
        }) as any;

        const timeoutRes = await printTagsBatchToTscBridge({
          tags: makeTags(5),
          design: GROWFAST_REFERENCE_TAG_DESIGN,
          jobId: 'uncertain-timeout-1',
        });
        expect(timeoutRes.ok).toBe(false);
        expect(timeoutRes.uncertainOutcome).toBe(true);
        expect(timeoutRes.firstErrorCode).toBe('BRIDGE_TIMEOUT');
        expect(postCalls).toBe(1);
        expect(getUnresolvedPrintJobs()).toEqual([
          expect.objectContaining({
            jobId: 'uncertain-timeout-1',
            printerName: 'TSC TE244',
            tagCount: 5,
            errorCode: 'BRIDGE_TIMEOUT',
          }),
        ]);
        // Never persist customer PII in unresolved jobs
        expect(localStorage.getItem('growfast_tsc_unresolved_jobs')).not.toContain('Sarthak');
        expect(localStorage.getItem('growfast_tsc_unresolved_jobs')).not.toContain('ORD-0006');

        // Any repeat attempt fails synchronously with 0 network calls until explicit reconciliation
        const blockedRes = await printTagsBatchToTscBridge({
          tags: makeTags(5),
          design: GROWFAST_REFERENCE_TAG_DESIGN,
        });
        expect(blockedRes.ok).toBe(false);
        expect(blockedRes.firstErrorCode).toBe('SUBMISSION_UNCERTAIN');
        expect(postCalls).toBe(1);

        reconcileUnresolvedPrintJobs();
        expect(getUnresolvedPrintJobs().length).toBe(0);
      } finally {
        restoreCanvas();
      }
    });

    it('rejects dryRun POST response and malformed responses without marking success', async () => {
      const restoreCanvas = installDeterministicTagCanvasMock();
      try {
        // 1. dryRun: true inside POST response
        globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const u = String(input);
          if (u.endsWith('/health'))
            return new Response(JSON.stringify(v21HealthPayload()), { status: 200 });
          if (u.endsWith('/printers'))
            return new Response(JSON.stringify(usb5PrintersPayload()), { status: 200 });
          const body = JSON.parse(String(init?.body || '{}'));
          return new Response(
            JSON.stringify({
              ok: true,
              submitted: true,
              printMode: 'windows-driver',
              printerName: 'TSC TE244',
              jobId: body.jobId,
              spoolJobId: 91,
              tagCount: body.tagCount,
              dryRun: true,
            }),
            { status: 200 },
          );
        }) as any;

        const dryRes = await printTagsBatchToTscBridge({
          tags: makeTags(1),
          design: GROWFAST_REFERENCE_TAG_DESIGN,
        });
        expect(dryRes.ok).toBe(false);
        expect(dryRes.firstErrorCode).toBe('DRY_RUN_BRIDGE');
        expect(getUnresolvedPrintJobs().length).toBe(0);

        // 2. Malformed POST response (mismatched spoolJobId / count / jobId) marks uncertain hold
        globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
          const u = String(input);
          if (u.endsWith('/health'))
            return new Response(JSON.stringify(v21HealthPayload()), { status: 200 });
          if (u.endsWith('/printers'))
            return new Response(JSON.stringify(usb5PrintersPayload()), { status: 200 });
          return new Response(
            JSON.stringify({
              ok: true,
              submitted: true,
              printMode: 'windows-driver',
              printerName: 'TSC TE244',
              jobId: 'wrong-job-id',
              spoolJobId: 0,
              tagCount: 1,
              dryRun: false,
            }),
            { status: 200 },
          );
        }) as any;

        const badRes = await printTagsBatchToTscBridge({
          tags: makeTags(1),
          design: GROWFAST_REFERENCE_TAG_DESIGN,
          jobId: 'expected-job-id',
        });
        expect(badRes.ok).toBe(false);
        expect(badRes.uncertainOutcome).toBe(true);
        expect(badRes.firstErrorCode).toBe('MALFORMED_RESPONSE');
        expect(getUnresolvedPrintJobs().length).toBe(1);
      } finally {
        restoreCanvas();
      }
    });

    it('rejects concurrent overlapping batch calls synchronously and blocks unsupported layouts/profiles', async () => {
      const restoreCanvas = installDeterministicTagCanvasMock();
      try {
        // Unsupported fields must block before fetching (never silently drop fields)
        const withRemark = {
          ...REFERENCE_TAG_DESIGN,
          fields: REFERENCE_TAG_DESIGN.fields.map((f) =>
            f.field === 'remark' ? { ...f, enabled: true } : f,
          ),
        };
        const fetchMock = vi.fn();
        globalThis.fetch = fetchMock as any;
        const unsupportedRes = await printTagsBatchToTscBridge({
          tags: makeTags(1),
          design: withRemark,
        });
        expect(unsupportedRes.ok).toBe(false);
        expect(unsupportedRes.firstErrorCode).toBe('UNSUPPORTED_LAYOUT');
        expect(fetchMock).not.toHaveBeenCalled();

        // Wrong geometry (copies != 1 or 50x50) blocks pre-dispatch
        const badProfileRes = await printTagsBatchToTscBridge({
          tags: makeTags(1),
          design: GROWFAST_REFERENCE_TAG_DESIGN,
          settingsOverride: { copies: 2 },
        });
        expect(badProfileRes.ok).toBe(false);
        expect(badProfileRes.firstErrorCode).toBe('LABEL_PROFILE');
        expect(fetchMock).not.toHaveBeenCalled();

        // Shared synchronous lock rejects overlapping Promise.all second call immediately
        let postCalls = 0;
        globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const u = String(input);
          if (u.endsWith('/health'))
            return new Response(JSON.stringify(v21HealthPayload()), { status: 200 });
          if (u.endsWith('/printers'))
            return new Response(JSON.stringify(usb5PrintersPayload()), { status: 200 });
          postCalls += 1;
          await new Promise((r) => setTimeout(r, 10));
          const body = JSON.parse(String(init?.body || '{}'));
          return new Response(
            JSON.stringify({
              ok: true,
              submitted: true,
              printMode: 'windows-driver',
              printerName: 'TSC TE244',
              jobId: body.jobId,
              spoolJobId: 120,
              tagCount: body.tagCount,
              dryRun: false,
            }),
            { status: 200 },
          );
        }) as any;

        const [first, second] = await Promise.all([
          printTagsBatchToTscBridge({ tags: makeTags(2), design: GROWFAST_REFERENCE_TAG_DESIGN }),
          printTagsBatchToTscBridge({ tags: makeTags(2), design: GROWFAST_REFERENCE_TAG_DESIGN }),
        ]);

        expect(first.ok).toBe(true);
        expect(second.ok).toBe(false);
        expect(second.firstErrorCode).toBe('BUSY');
        expect(postCalls).toBe(1);
      } finally {
        restoreCanvas();
      }
    });

    it('keeps production bridge endpoint fixed to http://127.0.0.1:17440 even if storage was altered', () => {
      const origLoc = window.location;
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: { origin: 'https://app.superdrycleaning.com' },
      });
      try {
        localStorage.setItem('growfast_tsc_bridge_url', 'http://localhost:19999');
        expect(getBridgeUrl()).toBe('http://127.0.0.1:17440');
        expect(saveBridgeUrl('http://127.0.0.1:18888')).toBe('http://127.0.0.1:17440');
      } finally {
        Object.defineProperty(window, 'location', { configurable: true, value: origLoc });
      }
    });
  });

  it('emits W-SERVICE_CODE for all five per-weight services, uses S-prefix, keeps raw barcode/QR, and stays inside 40x40 and 50x50 mm bounds', () => {
    const perWeightTags: PhysicalTagData[] = [
      {
        ...sampleTags[0],
        tagId: 'GF-SI',
        serviceType: 'STEAM_PRESS',
        serviceName: 'Steam Iron',
        weight: 2.5,
        isWeightBased: true,
        garmentName: 'Weight Based',
        garmentCategory: 'WEIGHT_BASED',
        unitNumber: 1,
        totalPieces: 1,
      },
      {
        ...sampleTags[0],
        tagId: 'GF-WF',
        serviceType: 'WASH',
        serviceName: 'Wash and Fold',
        weight: 3.0,
        isWeightBased: true,
        garmentName: 'Weight Based',
        garmentCategory: 'WEIGHT_BASED',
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
        garmentName: 'Weight Based',
        garmentCategory: 'WEIGHT_BASED',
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
        garmentName: 'Weight Based',
        garmentCategory: 'WEIGHT_BASED',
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
        garmentName: 'Weight Based',
        garmentCategory: 'WEIGHT_BASED',
        unitNumber: 1,
        totalPieces: 1,
      },
    ];
    const pwTspl = buildTsplTagCommands(perWeightTags, CANONICAL_7FIELD_TAG_DESIGN);
    expect(pwTspl).toContain('W-SI | WEIGHT BASED | 1/1');
    expect(pwTspl).toContain('W-WF | WEIGHT BASED | 1/1');
    expect(pwTspl).toContain('W-LW | WEIGHT BASED | 1/1');
    expect(pwTspl).toContain('W-PL | WEIGHT BASED | 1/1');
    expect(pwTspl).toContain('W-WL | WEIGHT BASED | 1/1');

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
      expect(tspl).toContain('"S-12"');
      expect(tspl).not.toContain('"ORD-000012"');
      expect(tspl).toContain('W-WF | WEIGHT BASED | 100/100');
      expect(tspl).toContain('"ORD000012-1"');
      expect(tspl).toContain('"GF-000012-1"');
      const maxDots = dim * 8;
      for (const line of tspl.split(/\r?\n/)) {
        const m = /^(TEXT|BARCODE|QRCODE)\s+(\d+),(\d+),/.exec(line);
        if (m) {
          expect(Number(m[2])).toBeGreaterThanOrEqual(8);
          expect(Number(m[2])).toBeLessThan(maxDots);
          expect(Number(m[3])).toBeGreaterThanOrEqual(8);
          expect(Number(m[3])).toBeLessThan(maxDots);
        }
      }
    }
  });
});
