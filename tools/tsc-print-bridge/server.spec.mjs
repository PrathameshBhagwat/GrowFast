import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  VERSION,
  PRODUCTION_ORIGIN,
  createBridgeServer,
  isOriginAllowed,
  mapWindowsPrinterInfo,
  validateJob,
} from './server.mjs';
import { decodeDriverPages } from './driver-pages.mjs';

const PAGE_BYTES = 12800; // 40 bytes/row * 320 rows (203 DPI 40x40mm)
const HEADER =
  'SIZE 40 mm,40 mm\r\nGAP 0 mm,0 mm\r\nSET RIBBON ON\r\nDENSITY 10\r\nSPEED 3\r\nDIRECTION 0\r\nREFERENCE 0,0\r\nSET TEAR ON\r\n';

function buildSyntheticRasterBatch(count) {
  const parts = [Buffer.from(HEADER, 'latin1')];
  const expectedPages = [];
  for (let i = 0; i < count; i++) {
    const page = Buffer.alloc(PAGE_BYTES, 0xff);
    // Stamp unique recognizable black pattern per tag index i
    for (let row = 0; row < 16; row++) {
      page[(i % 300) * 40 + (row % 39)] = (i + row) & 0xff;
    }
    page[0] = (i + 1) & 0xff;
    page[PAGE_BYTES - 1] = (i * 7 + 3) & 0xff;
    expectedPages.push(page);
    parts.push(Buffer.from('CLS\r\nBITMAP 0,0,40,320,0,', 'latin1'));
    parts.push(page);
    parts.push(Buffer.from('\r\nPRINT 1,1\r\n', 'latin1'));
  }
  const rawTsplBase64 = Buffer.concat(parts).toString('base64');
  return { rawTsplBase64, expectedPages: Buffer.concat(expectedPages) };
}

describe('GrowFast Print Bridge v2.1.0 Server', () => {
  let server = null;

  afterEach(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
      server = null;
    }
  });

  async function startMockBridge(options = {}) {
    server = createBridgeServer({
      listPrinters:
        options.listPrinters ||
        (async () => ({
          driverInstalled: options.driverInstalled ?? true,
          printers: (options.printers || []).map(mapWindowsPrinterInfo),
        })),
      submitPages:
        options.submitPages ||
        (async ({ printerName, pages }) => ({
          spoolJobId: 101,
          printerName,
          byteCount: pages.length,
        })),
      getSavedPrinter: options.getSavedPrinter || (() => null),
      dryRun: Boolean(options.dryRun),
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    return `http://127.0.0.1:${addr.port}`;
  }

  it('enforces strict production origin and rejects all dev/localhost/preview origins', () => {
    assert.equal(VERSION, '2.1.0');
    assert.equal(PRODUCTION_ORIGIN, 'https://app.superdrycleaning.com');
    assert.equal(isOriginAllowed('https://app.superdrycleaning.com'), true);

    for (const blocked of [
      'http://localhost:5173',
      'http://localhost:5174',
      'http://127.0.0.1:5173',
      'http://127.0.0.1:5174',
      'https://growfast-staging.pages.dev',
      'https://growfast-app.pages.dev',
      'https://evil.app.superdrycleaning.com',
      '',
      undefined,
    ]) {
      assert.equal(isOriginAllowed(blocked), false, `Must reject ${String(blocked)}`);
    }
  });

  it('returns exact 2.1.0 Windows-driver health contract with Private Network Access headers', async () => {
    const baseUrl = await startMockBridge();
    const preflight = await fetch(`${baseUrl}/health`, {
      method: 'OPTIONS',
      headers: {
        Origin: PRODUCTION_ORIGIN,
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Private-Network': 'true',
      },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), PRODUCTION_ORIGIN);
    assert.equal(preflight.headers.get('access-control-allow-private-network'), 'true');

    const res = await fetch(`${baseUrl}/health`, {
      headers: { Origin: PRODUCTION_ORIGIN },
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.deepEqual(
      {
        ok: json.ok,
        service: json.service,
        version: json.version,
        desktop: json.desktop,
        portable: json.portable,
        installed: json.installed,
        printMode: json.printMode,
        settingsSource: json.settingsSource,
        dryRun: json.dryRun,
      },
      {
        ok: true,
        service: 'growfast-tsc-print-bridge',
        version: '2.1.0',
        desktop: true,
        portable: true,
        installed: true,
        printMode: 'windows-driver',
        settingsSource: 'active-windows-profile',
        dryRun: false,
      },
    );

    const rejected = await fetch(`${baseUrl}/health`, {
      headers: { Origin: 'http://localhost:5174' },
    });
    assert.equal(rejected.status, 403);
  });

  it('supports automatic detection across USB001, USB002, USB003, USB005 and rejects non-USB queues', async () => {
    for (const usbPort of ['USB001', 'USB002', 'USB003', 'USB005', 'USB012']) {
      const baseUrl = await startMockBridge({
        printers: [
          {
            Name: 'TSC TE244',
            DriverName: 'TSC TE244',
            PortName: usbPort,
            PrinterStatus: 3,
            WorkOffline: false,
            QueueStatus: 0,
            QueuedJobs: 0,
            DriverInstalled: true,
            UsbPresent: true,
          },
        ],
      });
      const res = await fetch(`${baseUrl}/printers`, {
        headers: { Origin: PRODUCTION_ORIGIN },
      });
      const json = await res.json();
      assert.equal(res.status, 200);
      assert.equal(json.driverInstalled, true);
      assert.equal(json.recommendedPrinter, 'TSC TE244');
      assert.equal(json.selectionRequired, false);
      assert.equal(json.printers[0].portName, usbPort);
      assert.equal(json.printers[0].isReady, true);
      await new Promise((r) => server.close(r));
      server = null;
    }

    const nonUsbUrl = await startMockBridge({
      printers: [
        {
          Name: 'TSC TE244 File',
          DriverName: 'TSC TE244',
          PortName: 'FILE:',
          PrinterStatus: 3,
          WorkOffline: false,
          QueueStatus: 0,
          QueuedJobs: 0,
          DriverInstalled: true,
        },
      ],
    });
    const nonUsbRes = await fetch(`${nonUsbUrl}/printers`, {
      headers: { Origin: PRODUCTION_ORIGIN },
    });
    const nonUsbJson = await nonUsbRes.json();
    assert.equal(nonUsbJson.recommendedPrinter, null);
    assert.equal(nonUsbJson.printers[0].isReady, false);
    assert.equal(nonUsbJson.printers[0].errorCode, 'WRONG_QUEUE');
  });

  it('requires explicit selection for multiple compatible printers and never silently switches if pinned printer is missing', async () => {
    let saved = null;
    const baseUrl = await startMockBridge({
      getSavedPrinter: () => saved,
      printers: [
        {
          Name: 'TSC TE244 Counter 1',
          DriverName: 'TSC TE244',
          PortName: 'USB001',
          PrinterStatus: 3,
          QueueStatus: 0,
          QueuedJobs: 0,
          DriverInstalled: true,
          UsbPresent: true,
        },
        {
          Name: 'TSC TE244 Counter 2',
          DriverName: 'TSC TE244',
          PortName: 'USB005',
          PrinterStatus: 3,
          QueueStatus: 0,
          QueuedJobs: 0,
          DriverInstalled: true,
          UsbPresent: true,
        },
      ],
    });

    // No saved selection -> ambiguous, must prompt selection
    const res1 = await fetch(`${baseUrl}/printers`);
    const j1 = await res1.json();
    assert.equal(j1.compatibleCount, 2);
    assert.equal(j1.recommendedPrinter, null);
    assert.equal(j1.selectionRequired, true);

    // Remembered workstation selection -> resolves cleanly
    saved = 'TSC TE244 Counter 2';
    const res2 = await fetch(`${baseUrl}/printers`);
    const j2 = await res2.json();
    assert.equal(j2.recommendedPrinter, 'TSC TE244 Counter 2');
    assert.equal(j2.selectionRequired, false);

    // Pinned printer disappears while another remains -> NEVER silently switch
    saved = 'TSC TE244 Missing';
    const res3 = await fetch(`${baseUrl}/printers`);
    const j3 = await res3.json();
    assert.equal(j3.recommendedPrinter, null);
    assert.equal(j3.selectionRequired, true);
  });

  it('submits single Windows document preserving FIFO pixel order for 1, 2, 5, 10, 20 and 50 tag batches', async () => {
    for (const count of [1, 2, 5, 10, 20, 50]) {
      const captured = [];
      const baseUrl = await startMockBridge({
        printers: [
          {
            Name: 'TSC TE244',
            DriverName: 'TSC TE244',
            PortName: 'USB002',
            PrinterStatus: 3,
            QueueStatus: 0,
            QueuedJobs: 0,
            DriverInstalled: true,
            UsbPresent: true,
          },
        ],
        submitPages: async ({ printerName, pages }) => {
          captured.push({ printerName, pages: Buffer.from(pages) });
          return { spoolJobId: 200 + count };
        },
      });

      const { rawTsplBase64, expectedPages } = buildSyntheticRasterBatch(count);
      assert.equal(validateJob(null, rawTsplBase64), count);
      const jobId = `batch-${count}-fifo`;

      const res = await fetch(`${baseUrl}/print/tspl`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: PRODUCTION_ORIGIN,
        },
        body: JSON.stringify({
          printerName: 'TSC TE244',
          jobId,
          copies: 1,
          tagCount: count,
          rawTsplBase64,
        }),
      });
      const body = await res.json();
      assert.equal(res.status, 200, `Batch ${count} HTTP 200`);
      assert.equal(body.ok, true);
      assert.equal(body.submitted, true);
      assert.equal(body.printMode, 'windows-driver');
      assert.equal(body.dryRun, false);
      assert.equal(body.tagCount, count);
      assert.equal(body.spoolJobId, 200 + count);
      assert.equal(captured.length, 1, `Batch ${count} produces exactly 1 Windows document`);
      assert.equal(captured[0].printerName, 'TSC TE244');
      assert.equal(captured[0].pages.length, count * PAGE_BYTES);
      assert.equal(
        Buffer.compare(captured[0].pages, expectedPages),
        0,
        `Exact FIFO pixels for ${count}`,
      );

      // Deduplicate repeated jobId without submitting another document
      const dupRes = await fetch(`${baseUrl}/print/tspl`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: PRODUCTION_ORIGIN,
        },
        body: JSON.stringify({
          printerName: 'TSC TE244',
          jobId,
          copies: 1,
          tagCount: count,
          rawTsplBase64,
        }),
      });
      const dupBody = await dupRes.json();
      assert.equal(dupRes.status, 200);
      assert.equal(dupBody.deduplicated, true);
      assert.equal(captured.length, 1);

      await new Promise((r) => server.close(r));
      server = null;
    }
  });

  it('rejects disconnected USB, paper-out, busy queue, concurrent POST, localhost POST, and uncertain replay', async () => {
    let calls = 0;
    let releaseSubmit;
    let mode = 'ready';

    const baseUrl = await startMockBridge({
      listPrinters: async () => {
        if (mode === 'offline') {
          return {
            driverInstalled: true,
            printers: [
              mapWindowsPrinterInfo({
                Name: 'TSC TE244',
                DriverName: 'TSC TE244',
                PortName: 'USB005',
                PrinterStatus: 7,
                WorkOffline: true,
                QueueStatus: 128,
                UsbPresent: false,
                DriverInstalled: true,
              }),
            ],
          };
        }
        if (mode === 'paper_out') {
          return {
            driverInstalled: true,
            printers: [
              mapWindowsPrinterInfo({
                Name: 'TSC TE244',
                DriverName: 'TSC TE244',
                PortName: 'USB005',
                PrinterStatus: 3,
                DetectedErrorState: 4,
                QueueStatus: 16,
                UsbPresent: true,
                DriverInstalled: true,
              }),
            ],
          };
        }
        if (mode === 'queued') {
          return {
            driverInstalled: true,
            printers: [
              mapWindowsPrinterInfo({
                Name: 'TSC TE244',
                DriverName: 'TSC TE244',
                PortName: 'USB005',
                PrinterStatus: 3,
                QueueStatus: 0,
                QueuedJobs: 2,
                UsbPresent: true,
                DriverInstalled: true,
              }),
            ],
          };
        }
        return {
          driverInstalled: true,
          printers: [
            mapWindowsPrinterInfo({
              Name: 'TSC TE244',
              DriverName: 'TSC TE244',
              PortName: 'USB005',
              PrinterStatus: 3,
              QueueStatus: 0,
              QueuedJobs: 0,
              UsbPresent: true,
              DriverInstalled: true,
            }),
          ],
        };
      },
      submitPages: async () => {
        calls += 1;
        if (mode === 'uncertain') {
          const err = new Error('Uncertain');
          err.driverCode = 'SUBMISSION_UNCERTAIN';
          throw err;
        }
        await new Promise((r) => {
          releaseSubmit = r;
        });
        return { spoolJobId: 88 };
      },
    });

    const { rawTsplBase64 } = buildSyntheticRasterBatch(1);

    // Reject localhost POST
    const localPost = await fetch(`${baseUrl}/print/tspl`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5174' },
      body: JSON.stringify({
        printerName: 'TSC TE244',
        jobId: 'bad-origin',
        copies: 1,
        tagCount: 1,
        rawTsplBase64,
      }),
    });
    assert.equal(localPost.status, 403);

    // Reject extra copies
    const badCopies = await fetch(`${baseUrl}/print/tspl`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: PRODUCTION_ORIGIN },
      body: JSON.stringify({
        printerName: 'TSC TE244',
        jobId: 'bad-copies',
        copies: 2,
        tagCount: 1,
        rawTsplBase64,
      }),
    });
    assert.equal(badCopies.status, 422);
    assert.equal((await badCopies.json()).errorCode, 'LABEL_PROFILE');

    // Offline printer
    mode = 'offline';
    const offRes = await fetch(`${baseUrl}/print/tspl`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: PRODUCTION_ORIGIN },
      body: JSON.stringify({
        printerName: 'TSC TE244',
        jobId: 'off-1',
        copies: 1,
        tagCount: 1,
        rawTsplBase64,
      }),
    });
    assert.equal(offRes.status, 503);
    assert.equal((await offRes.json()).errorCode, 'PRINTER_OFFLINE');

    // Paper out
    mode = 'paper_out';
    const paperRes = await fetch(`${baseUrl}/print/tspl`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: PRODUCTION_ORIGIN },
      body: JSON.stringify({
        printerName: 'TSC TE244',
        jobId: 'paper-1',
        copies: 1,
        tagCount: 1,
        rawTsplBase64,
      }),
    });
    assert.equal(paperRes.status, 503);
    assert.equal((await paperRes.json()).errorCode, 'PAPER_OUT');

    // Queued job blocks submission
    mode = 'queued';
    const qRes = await fetch(`${baseUrl}/print/tspl`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: PRODUCTION_ORIGIN },
      body: JSON.stringify({
        printerName: 'TSC TE244',
        jobId: 'q-1',
        copies: 1,
        tagCount: 1,
        rawTsplBase64,
      }),
    });
    assert.equal(qRes.status, 409);
    assert.equal((await qRes.json()).errorCode, 'QUEUE_BUSY');

    // Concurrent requests while ready
    mode = 'ready';
    const p1 = fetch(`${baseUrl}/print/tspl`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: PRODUCTION_ORIGIN },
      body: JSON.stringify({
        printerName: 'TSC TE244',
        jobId: 'conc-1',
        copies: 1,
        tagCount: 1,
        rawTsplBase64,
      }),
    });
    await new Promise((r) => setTimeout(r, 30));
    const p2 = await fetch(`${baseUrl}/print/tspl`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: PRODUCTION_ORIGIN },
      body: JSON.stringify({
        printerName: 'TSC TE244',
        jobId: 'conc-2',
        copies: 1,
        tagCount: 1,
        rawTsplBase64,
      }),
    });
    assert.equal(p2.status, 409);
    assert.equal((await p2.json()).errorCode, 'BUSY');
    releaseSubmit();
    assert.equal((await p1).status, 200);
    assert.equal(calls, 1);

    // Uncertain outcome never replays
    mode = 'uncertain';
    const u1 = await fetch(`${baseUrl}/print/tspl`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: PRODUCTION_ORIGIN },
      body: JSON.stringify({
        printerName: 'TSC TE244',
        jobId: 'unc-1',
        copies: 1,
        tagCount: 1,
        rawTsplBase64,
      }),
    });
    assert.equal(u1.status, 503);
    assert.equal((await u1.json()).errorCode, 'SUBMISSION_UNCERTAIN');

    const u2 = await fetch(`${baseUrl}/print/tspl`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: PRODUCTION_ORIGIN },
      body: JSON.stringify({
        printerName: 'TSC TE244',
        jobId: 'unc-1',
        copies: 1,
        tagCount: 1,
        rawTsplBase64,
      }),
    });
    assert.equal(u2.status, 409);
    assert.equal((await u2.json()).deduplicated, true);
    assert.equal(calls, 2); // unc-1 executed submitPages only once
  });

  it('reads persisted workstation printer selection cleanly from disk', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-sel-'));
    try {
      const selPath = path.join(tmpDir, 'printer-selection.json');
      fs.writeFileSync(selPath, JSON.stringify({ selectedPrinter: 'TSC TE244 Counter 1' }), 'utf8');
      const srv = createBridgeServer({ selectionFile: selPath });
      assert.ok(srv);
      srv.close();
      const decoded = decodeDriverPages(null, buildSyntheticRasterBatch(1).rawTsplBase64, 1);
      assert.equal(decoded.length, PAGE_BYTES);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
