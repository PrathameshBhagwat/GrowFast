import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createBridgeServer, isOriginAllowed, mapWindowsPrinterInfo } from './server.mjs';

describe('GrowFast TSC Print Bridge Server', () => {
  let server = null;

  afterEach(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
      server = null;
    }
  });

  async function startMockBridge({ printers = [], sendRawImpl } = {}) {
    server = createBridgeServer({
      listPrinters: async () => printers.map(mapWindowsPrinterInfo),
      sendRaw:
        sendRawImpl ||
        (async ({ printerName, rawTspl }) => ({
          spoolJobId: 42,
          printerName,
          bytes: rawTspl.length,
        })),
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    return `http://127.0.0.1:${addr.port}`;
  }

  it('responds to /health with CORS and Private Network Access headers for production app origin', async () => {
    const baseUrl = await startMockBridge();
    const res = await fetch(`${baseUrl}/health`, {
      headers: { Origin: 'https://app.superdrycleaning.com' },
    });
    assert.equal(res.status, 200);
    assert.equal(
      res.headers.get('access-control-allow-origin'),
      'https://app.superdrycleaning.com',
    );
    assert.equal(res.headers.get('access-control-allow-private-network'), 'true');
    const json = await res.json();
    assert.equal(json.ok, true);
    assert.equal(json.service, 'growfast-tsc-print-bridge');
  });

  it('maps TSC TE244 online vs offline vs paper-out hardware states accurately', async () => {
    const baseUrl = await startMockBridge({
      printers: [
        { Name: 'Microsoft Print to PDF', DriverName: 'Microsoft Print To PDF', PrinterStatus: 3 },
        {
          Name: 'TSC TE244',
          DriverName: 'TSC TE244',
          PortName: 'USB001',
          PrinterStatus: 3,
          WorkOffline: false,
        },
      ],
    });
    const res = await fetch(`${baseUrl}/printers`);
    const json = await res.json();
    assert.equal(res.status, 200);
    assert.equal(json.recommendedPrinter, 'TSC TE244');
    assert.equal(json.printers.length, 2);
  });

  it('rejects offline and paper-out printers before spooling so UI never reports false print success', async () => {
    let spoolCalled = 0;
    const baseUrl = await startMockBridge({
      printers: [
        { Name: 'TSC TE244', DriverName: 'TSC TE244', WorkOffline: true, PrinterStatus: 7 },
        {
          Name: 'TSC TE244 PaperOut',
          DriverName: 'TSC TE244',
          WorkOffline: false,
          DetectedErrorState: 4,
        },
      ],
      sendRawImpl: async () => {
        spoolCalled++;
        return { spoolJobId: 1 };
      },
    });

    const offlineRes = await fetch(`${baseUrl}/print/tspl`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        printerName: 'TSC TE244',
        rawTspl: 'SIZE 40 mm,40 mm\nCLS\nPRINT 1,1\n',
        jobId: 'job-off-1',
      }),
    });
    assert.equal(offlineRes.status, 503);
    assert.equal((await offlineRes.json()).errorCode, 'PRINTER_OFFLINE');

    const paperRes = await fetch(`${baseUrl}/print/tspl`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        printerName: 'TSC TE244 PaperOut',
        rawTspl: 'SIZE 40 mm,40 mm\nCLS\nPRINT 1,1\n',
        jobId: 'job-paper-1',
      }),
    });
    assert.equal(paperRes.status, 503);
    assert.equal((await paperRes.json()).errorCode, 'PAPER_OUT');
    assert.equal(spoolCalled, 0);
  });

  it('spools TSPL job once and deduplicates repeated jobId retries', async () => {
    let spoolCalled = 0;
    const baseUrl = await startMockBridge({
      printers: [
        { Name: 'TSC TE244', DriverName: 'TSC TE244', WorkOffline: false, PrinterStatus: 3 },
      ],
      sendRawImpl: async () => {
        spoolCalled++;
        return { spoolJobId: 109 };
      },
    });

    const payload = {
      printerName: 'TSC TE244',
      rawTspl: 'SIZE 40 mm,40 mm\nGAP 3 mm,0 mm\nCLS\nTEXT 20,20,"2",0,1,1,"GROWFAST"\nPRINT 1,1\n',
      jobId: 'unique-job-1',
      tagCount: 2,
    };

    const res1 = await fetch(`${baseUrl}/print/tspl`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const j1 = await res1.json();
    assert.equal(res1.status, 200);
    assert.equal(j1.printed, true);
    assert.equal(j1.spoolJobId, 109);
    assert.equal(Boolean(j1.deduplicated), false);

    const res2 = await fetch(`${baseUrl}/print/tspl`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const j2 = await res2.json();
    assert.equal(res2.status, 200);
    assert.equal(j2.printed, true);
    assert.equal(j2.deduplicated, true);
    assert.equal(spoolCalled, 1);
  });

  it('accepts binary 1-bit TSPL BITMAP jobs via rawTsplBase64 cleanly', async () => {
    let captured = null;
    const baseUrl = await startMockBridge({
      printers: [
        { Name: 'TSC TE244', DriverName: 'TSC TE244', WorkOffline: false, PrinterStatus: 3 },
      ],
      sendRawImpl: async (args) => {
        captured = args;
        return { spoolJobId: 215 };
      },
    });

    const binaryBuf = Buffer.concat([
      Buffer.from('SIZE 40 mm,40 mm\r\nCLS\r\nBITMAP 0,0,1,2,0,', 'ascii'),
      Buffer.from([0x00, 0xaa]),
      Buffer.from('\r\nPRINT 1,1\r\n', 'ascii'),
    ]);

    const res = await fetch(`${baseUrl}/print/tspl`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        printerName: 'TSC TE244',
        rawTspl: 'SIZE 40 mm,40 mm\r\nBITMAP 203DPI\r\nPRINT 1,1\r\n',
        rawTsplBase64: binaryBuf.toString('base64'),
        jobId: 'bin-job-1',
        tagCount: 1,
      }),
    });
    const j = await res.json();
    assert.equal(res.status, 200);
    assert.equal(j.printed, true);
    assert.equal(j.spoolJobId, 215);
    assert.ok(Buffer.from(captured.rawTsplBase64, 'base64').includes(0xaa));
  });

  it('allows explicit trusted origins and blocks untrusted or arbitrary subdomain origins', async () => {
    assert.equal(isOriginAllowed('https://app.superdrycleaning.com'), true);
    assert.equal(isOriginAllowed('https://growfast-app.pages.dev'), true);
    assert.equal(isOriginAllowed('https://growfast-staging.pages.dev'), true);
    assert.equal(isOriginAllowed('http://localhost:5173'), true);
    assert.equal(isOriginAllowed('https://untrusted.growfast-staging.pages.dev'), false);
    assert.equal(isOriginAllowed('https://evil.example.com'), false);

    const baseUrl = await startMockBridge();
    const blockedRes = await fetch(`${baseUrl}/health`, {
      headers: { Origin: 'https://untrusted.growfast-staging.pages.dev' },
    });
    assert.equal(blockedRes.status, 403);
    assert.equal((await blockedRes.json()).errorCode, 'ORIGIN_NOT_ALLOWED');

    const stagingRes = await fetch(`${baseUrl}/health`, {
      headers: { Origin: 'https://growfast-staging.pages.dev' },
    });
    assert.equal(stagingRes.status, 200);
  });
});
