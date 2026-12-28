import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBridgeServer, mapWindowsPrinterInfo, validateJob } from './server.mjs';
import { decodeDriverPages } from './driver-pages.mjs';

const settings = [
  'SIZE 40 mm,40 mm',
  'GAP 2 mm,0 mm',
  'SET RIBBON ON',
  'DENSITY 10',
  'SPEED 3',
  'DIRECTION 0',
  'REFERENCE 0,0',
  'SET TEAR ON',
  '',
].join('\r\n');
function batch(count, head = settings) {
  const pixels = Array.from({ length: count }, (_, index) => {
    const bytes = Buffer.alloc(12800, index);
    bytes.write('\r\nPRINT 8,1\r\nCLS\r\n', 200);
    return bytes;
  });
  const payload = Buffer.concat([
    Buffer.from(head),
    ...pixels.flatMap((p) => [
      Buffer.from('CLS\r\nBITMAP 0,0,40,320,0,'),
      p,
      Buffer.from('\r\nPRINT 1,1\r\n'),
    ]),
  ]);
  return { encoded: payload.toString('base64'), pixels: Buffer.concat(pixels) };
}

for (const n of [1, 2, 5, 10])
  test('Preserve all pixels and ordering for ' + n + ' tags', () => {
    const b = batch(n);
    assert.equal(validateJob('', b.encoded), n);
    assert.deepEqual(decodeDriverPages('', b.encoded, n), b.pixels);
  });

test('Discard browser media commands, including continuous and legacy settings', () => {
  for (const media of ['GAP 0', 'GAP 2', 'GAP 3', 'BLINE 2.5']) {
    const b = batch(
      2,
      settings
        .replace('GAP 2', media)
        .replace('RIBBON ON', 'RIBBON OFF')
        .replace('DENSITY 10', 'DENSITY 5')
        .replace('SPEED 3', 'SPEED 6'),
    );
    assert.equal(validateJob('', b.encoded), 2);
    assert.deepEqual(decodeDriverPages('', b.encoded, 2), b.pixels);
  }
});

test('Decline geometry conflicts, unexpected commands and truncated jobs', () => {
  for (const [a, b] of [
    ['GAP 2', 'GAP 16'],
    ['GAP 2', 'GAP 0 mm,0 mm\r\nSET CUTTER ON\r\nGAP 2'],
    ['SET TEAR ON', 'SET CUTTER ON'],
    ['DIRECTION 0', 'DIRECTION 180'],
    ['SIZE 40', 'SIZE 50'],
  ]) {
    assert.equal(decodeDriverPages('', batch(1, settings.replace(a, b)).encoded, 1), null);
  }
  assert.equal(decodeDriverPages('', batch(2).encoded.slice(0, -4), 2), null);
});

async function connect(t, submitPages, extra = {}) {
  const printer = mapWindowsPrinterInfo({
    Name: 'TSC TE244',
    DriverName: 'TSC TE244',
    PrinterStatus: 3,
    PortName: 'USB005',
    ...extra,
  });
  const server = createBridgeServer({
    listPrinters: async () => [printer],
    useDriver: true,
    submitPages,
    sendRaw: async () => assert.fail('No automatic TSPL fallback'),
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const health = await (await fetch(base + '/health')).json();
  assert.equal(health.printMode, 'windows-driver');
  assert.equal(health.settingsSource, 'active-windows-profile');
  return async (changes = {}, origin = 'https://app.superdrycleaning.com') => {
    const r = await fetch(base + '/print/tspl', {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        printerName: 'TSC TE244',
        tagCount: 2,
        copies: 1,
        rawTsplBase64: batch(2).encoded,
        jobId: 'gf-1',
        ...changes,
      }),
    });
    return { status: r.status, ...(await r.json()) };
  };
}

test('Accept a single multi-page job and avoid duplicate submission', async (t) => {
  let calls = 0;
  const send = await connect(t, async ({ pages }) => {
    calls++;
    assert.deepEqual(pages, batch(2).pixels);
    return { spoolJobId: 13 };
  });
  const first = await send();
  assert.equal(first.submitted, true);
  assert.equal(first.spoolJobId, 13);
  assert.equal(first.physicalOutputVerified, false);
  assert.equal((await send()).deduplicated, true);
  assert.equal(calls, 1);
});

test('Return explicit rejection for text, extra copies, an origin outside GrowFast and a wrong count', async (t) => {
  let calls = 0;
  const send = await connect(t, async () => {
    calls++;
  });
  assert.equal((await send({ rawTsplBase64: '', rawTspl: 'CLS\nPRINT 1,1' })).status, 422);
  assert.equal((await send({ copies: 2 })).status, 422);
  assert.equal((await send({ tagCount: 1 })).status, 422);
  assert.equal((await send({}, 'https://not-growfast.example')).status, 403);
  assert.equal(calls, 0);
});

test('Hold further requests while submitting and never replay an uncertain job', async (t) => {
  let calls = 0,
    entered,
    release;
  const started = new Promise((r) => {
    entered = r;
  });
  const wait = new Promise((r) => {
    release = r;
  });
  const send = await connect(t, async () => {
    calls++;
    entered();
    await wait;
    throw new Error('timeout');
  });
  const first = send();
  await started;
  try {
    assert.equal((await send({ jobId: 'gf-2' })).status, 409);
  } finally {
    release();
  }
  assert.equal((await first).errorCode, 'SUBMISSION_UNCERTAIN');
  assert.equal((await send()).status, 409);
  assert.equal(calls, 1);
});

test('No job with pending labels, printer error or disconnected USB', async (t) => {
  let calls = 0;
  for (const state of [
    { QueuedJobs: 1 },
    { QueueStatus: 2 },
    { DetectedErrorState: 4 },
    { UsbPresent: false },
  ]) {
    const send = await connect(
      t,
      async () => {
        calls++;
      },
      state,
    );
    assert.ok((await send()).status >= 400);
  }
  assert.equal(calls, 0);
});

test('Send only the bitmap to the Windows driver with existing Continuous preferences', async (t) => {
  const b = batch(2, settings.replace('GAP 2', 'GAP 0'));
  let calls = 0;
  const send = await connect(t, async (input) => {
    calls++;
    assert.deepEqual(input, { printerName: 'TSC TE244', pages: b.pixels });
    return { spoolJobId: 4 };
  });
  const result = await send({ rawTsplBase64: b.encoded });
  assert.equal(result.status, 200);
  assert.equal(result.physicalOutputVerified, false);
  assert.equal(calls, 1);
});
