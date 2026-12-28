import { decodeDriverPages } from './driver-pages.mjs';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const desktop = process.argv.includes('--desktop');
const installed =
  desktop || process.argv.includes('--installed') || process.argv.includes('--portable-driver');
const driverMode = installed || process.argv.includes('--windows-driver');
export const VERSION = '2.1.0';
export const PRODUCTION_ORIGIN = 'https://app.superdrycleaning.com';

const powershell = path.join(
  process.env.SystemRoot || 'C:\\Windows',
  'System32',
  'WindowsPowerShell',
  'v1.0',
  'powershell.exe',
);
const DEFAULT_PORT = 17440;
const DEFAULT_HOST = '127.0.0.1';
const DEDUPE_TTL_MS = 5 * 60 * 1000;
const LOG_DIR =
  process.env.GROWFAST_BRIDGE_LOG_DIR ||
  path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'GrowFast', 'PrintBridge');
const LOG_FILE = path.join(LOG_DIR, 'bridge.log');
const SELECTION_FILE = path.join(LOG_DIR, 'printer-selection.json');
const MAX_LOG_BYTES = 512 * 1024;
const USB_PORT_REGEX = /^USB\d+$/i;

function writeBridgeDiagnostic(entry) {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > MAX_LOG_BYTES) {
      const backup = `${LOG_FILE}.1`;
      if (fs.existsSync(backup)) fs.rmSync(backup, { force: true });
      fs.renameSync(LOG_FILE, backup);
    }
    // Strict allow-list of non-PII diagnostic fields (never log raw TSPL or customer/order info)
    const safeRecord = {
      ts: new Date().toISOString(),
      event: String(entry.event || 'bridge_event'),
      ok: Boolean(entry.ok),
      version: VERSION,
      mode: driverMode ? 'windows-driver' : 'tspl',
      tagCount: typeof entry.tagCount === 'number' ? entry.tagCount : undefined,
      spoolJobId: typeof entry.spoolJobId === 'number' ? entry.spoolJobId : undefined,
      errorCode: entry.errorCode ? String(entry.errorCode) : undefined,
    };
    fs.appendFileSync(LOG_FILE, `${JSON.stringify(safeRecord)}\n`, 'utf8');
  } catch {
    // Non-fatal diagnostic write error
  }
}

export function readSelectedPrinterFromDisk(selectionFile = SELECTION_FILE) {
  try {
    if (!fs.existsSync(selectionFile)) return null;
    const raw = JSON.parse(fs.readFileSync(selectionFile, 'utf8'));
    const name = typeof raw?.selectedPrinter === 'string' ? raw.selectedPrinter.trim() : '';
    return name || null;
  } catch {
    return null;
  }
}

export function isOriginAllowed(origin) {
  return origin === PRODUCTION_ORIGIN;
}

function applyCorsHeaders(req, res) {
  const origin = req.headers.origin;
  if (origin && isOriginAllowed(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Requested-With');
  // Required for HTTPS origins (https://app.superdrycleaning.com) calling http://127.0.0.1
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
}

function sendJson(req, res, statusCode, payload) {
  applyCorsHeaders(req, res);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (desktop && req.method === 'POST' && req.url === '/print/tspl') {
    console.log(
      payload.ok
        ? payload.deduplicated
          ? 'DUPLICATE'
          : payload.dryRun
            ? 'DRY_RUN'
            : 'QUEUED ' + payload.tagCount
        : 'STOP ' + payload.errorCode,
    );
  }
  res.end(JSON.stringify(payload));
}

function readJsonBody(req, maxBytes = 4 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Request payload exceeds maximum allowed size'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

/**
 * Maps Win32_Printer / MSFT_Printer fields into normalized health/readiness flags.
 * Supports any valid Windows USB printer port (USB001, USB002, USB003, USB005, etc.).
 */
export function mapWindowsPrinterInfo(raw) {
  const name = String(raw?.Name || '').trim();
  const driverName = String(raw?.DriverName || '').trim();
  const portName = String(raw?.PortName || '').trim();
  const workOffline = Boolean(raw?.WorkOffline);
  const printerStatus = Number(raw?.PrinterStatus || 0);
  const detectedError = Number(raw?.DetectedErrorState || 0);
  const extendedError = Number(raw?.ExtendedDetectedErrorState || 0);

  let errorCode = null;
  let statusMessage = 'Ready';
  let isOnline = !workOffline;

  // Win32_Printer PrinterStatus: 7 = Offline, 1 = Other, 2 = Unknown, 3 = Idle, 4 = Printing, 5 = Warmup
  if (printerStatus === 7 || workOffline) {
    isOnline = false;
    errorCode = 'PRINTER_OFFLINE';
    statusMessage = 'Printer is offline or disconnected';
  }

  // DetectedErrorState / ExtendedDetectedErrorState:
  // 4 = paper out, 5/6 = low/no toner/ribbon, 7 = door open, 8 = jam, 9 = offline.
  if (detectedError === 4 || extendedError === 4) {
    errorCode = 'PAPER_OUT';
    statusMessage = 'Printer paper/labels out';
  } else if ([5, 6].includes(detectedError) || [5, 6].includes(extendedError)) {
    errorCode = 'CHECK_RIBBON';
    statusMessage = 'Check the thermal transfer ribbon.';
  } else if (detectedError === 8 || extendedError === 8) {
    errorCode = 'PAPER_JAM';
    statusMessage = 'Label jam detected';
  } else if (detectedError === 7 || extendedError === 7) {
    errorCode = 'COVER_OPEN';
    statusMessage = 'Printer cover open';
  } else if ([9, 10, 11].includes(detectedError) || [9, 10, 11].includes(extendedError)) {
    isOnline = false;
    errorCode = 'PRINTER_OFFLINE';
    statusMessage = 'Printer offline / unreachable';
  }

  const isTsc = /\bTE[- ]?244\b/i.test(driverName);
  const isVirtual = /microsoft print to pdf|onenote|xps|fax/i.test(`${name} ${driverName}`);
  const isUsbPort = USB_PORT_REGEX.test(portName);
  const queue = Number(raw?.QueueStatus || 0);

  if (raw?.DriverInstalled === false || (!isTsc && !isVirtual)) {
    errorCode = 'DRIVER_REQUIRED';
    statusMessage =
      'Install the official Seagull Scientific TSC TE244 driver and select its queue.';
  } else if (isTsc && !isVirtual && !isUsbPort) {
    isOnline = false;
    errorCode = 'WRONG_QUEUE';
    statusMessage = `TSC TE244 must use a Windows USB port (USB001–USB005+); found "${portName || 'unknown'}".`;
  } else if (raw?.UsbPresent === false || queue & (128 | 4096)) {
    isOnline = false;
    errorCode = 'PRINTER_OFFLINE';
    statusMessage = 'Connect the TSC TE244 by USB and switch it on.';
  } else if (!errorCode && queue & (1 | 2 | 4 | 8 | 16 | 32 | 64 | 2048 | 262144 | 4194304)) {
    errorCode = 'QUEUE_ERROR';
    statusMessage = 'Check paper, ribbon and paused or blocked jobs in Windows.';
  } else if (
    !errorCode &&
    (![3, 4].includes(printerStatus) || detectedError >= 5 || extendedError >= 5)
  ) {
    errorCode = 'STATUS_UNKNOWN';
    statusMessage = 'Windows cannot confirm readiness. Check printer power and the queue.';
  }

  return {
    name,
    driverName,
    portName,
    queueStatus: queue,
    queuedJobs: Number(raw?.QueuedJobs || 0),
    isDefault: Boolean(raw?.Default),
    isOnline,
    isReady: isOnline && !errorCode && isUsbPort && isTsc && !isVirtual,
    errorCode,
    statusMessage,
    isTsc,
    isVirtual,
  };
}

/**
 * Queries installed Windows printers via Win32_Printer CIM/WMI + Get-Printer.
 */
async function listWindowsPrinters() {
  if (process.platform !== 'win32') {
    return { driverInstalled: false, printers: [] };
  }

  const psScript = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$drivers = @(Get-PrinterDriver | Where-Object Name -Match 'TE[- ]?244\\b')
$queues = @(Get-Printer)
$usb = @(Get-CimInstance Win32_PnPEntity -Filter "Present = TRUE" | Where-Object {
    ($_.DeviceID -like 'USBPRINT\\*TE*244*' -or $_.DeviceID -like 'USB\\*VID_1203*') -and $_.ConfigManagerErrorCode -eq 0
})
$printers = @(Get-CimInstance Win32_Printer | Where-Object {
    $_.DriverName -match 'TE[- ]?244\\b' -or $_.Name -match 'TE[- ]?244\\b'
} | ForEach-Object {
    $item = $_
    $queue = $queues | Where-Object Name -EQ $item.Name | Select-Object -First 1
    $port = if ($queue -and $queue.PortName) { $queue.PortName } else { $item.PortName }
    $item | Select-Object Name,DriverName,@{n='PortName';e={$port}},Default,WorkOffline,PrinterStatus,DetectedErrorState,ExtendedDetectedErrorState,
      @{n='DriverInstalled';e={$drivers.Name -contains $item.DriverName}},
      @{n='QueueStatus';e={if ($queue) {[int]$queue.PrinterStatus} else {2}}},
      @{n='QueuedJobs';e={if ($queue) {[int]$queue.JobCount} else {0}}},
      @{n='UsbPresent';e={($port -match '^USB\\d+$') -and ($usb.Count -gt 0)}}
})
@{driverInstalled=($drivers.Count -gt 0); printers=$printers} | ConvertTo-Json -Depth 4 -Compress
`.trim();

  const { stdout } = await execFileAsync(
    powershell,
    ['-NoProfile', '-NonInteractive', '-Command', psScript],
    { timeout: 8000, windowsHide: true },
  );

  const result = JSON.parse(stdout);
  const rawPrinters = Array.isArray(result.printers)
    ? result.printers
    : result.printers
      ? [result.printers]
      : [];
  return {
    driverInstalled: Boolean(result.driverInstalled),
    printers: rawPrinters.map(mapWindowsPrinterInfo),
  };
}

/**
 * Legacy TSPL RAW spooler retained only for explicit `--tspl-raw` unit test harnesses.
 * Never enabled in production Windows-driver mode.
 */
async function sendRawToWindowsSpooler() {
  throw new Error('RAW TSPL spooling is disabled in GrowFast Printing Service 2.1.0');
}

const driverMessages = {
  STOCK_MISMATCH:
    'The active Windows profile must report 40 x 40 mm, 203 dpi, portrait, 100% and one copy. No job sent.',
  DRIVER_CONTEXT: 'Windows could not open the printer driver. Check the TE244 driver.',
  DEVMODE_READ: 'Could not read the active Windows profile. No job was sent.',
  WRONG_QUEUE: 'Select a compatible TSC TE244 printer on a USB port (USB001–USB005+).',
  QUEUE_BUSY:
    'An existing job or printer warning needs attention. Check the queue before submitting.',
  SUBMISSION_UNCERTAIN:
    'Submission uncertain. Check the queue and physical labels. Do not resubmit automatically.',
};

async function sendDriverPages({ printerName, pages }) {
  if (process.platform !== 'win32') throw new Error('Windows required');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'growfast-graphics-'));
  try {
    const payload = path.join(dir, 'pages.bin');
    fs.writeFileSync(payload, pages);
    const script = fileURLToPath(new URL('./windows-driver.ps1', import.meta.url));
    let output;
    try {
      const result = await execFileAsync(
        powershell,
        [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          script,
          '-PrinterName',
          printerName,
          '-BitmapPath',
          payload,
        ],
        { windowsHide: true, timeout: 30000 },
      );
      output = result.stdout;
    } catch (error) {
      const code = /^DRIVER_ERROR=([A-Z_]+)\s*$/m.exec(error.stdout || '')?.[1];
      throw Object.assign(new Error('Driver could not submit'), {
        driverCode: Object.hasOwn(driverMessages, code) ? code : 'SUBMISSION_UNCERTAIN',
      });
    }
    const spoolJobId = Number(/^SPOOL_JOB_ID=(\d+)\s*$/m.exec(output)?.[1]);
    if (!(spoolJobId > 0)) throw new Error('Unconfirmed submission');
    return { spoolJobId };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export function createBridgeServer(options = {}) {
  const useDriver = options.useDriver ?? true;
  const mode = useDriver ? 'windows-driver' : 'tspl';
  const submitPages = options.submitPages || sendDriverPages;
  const listPrinters = options.listPrinters || listWindowsPrinters;
  const sendRaw = options.sendRaw || sendRawToWindowsSpooler;
  const getSavedPrinter =
    options.getSavedPrinter ||
    (() => readSelectedPrinterFromDisk(options.selectionFile || SELECTION_FILE));
  const isDryRun = Boolean(options.dryRun || process.argv.includes('--dry-run'));
  const recentJobs = new Map();
  const pending = new Set();
  let enumeration;
  async function inspect() {
    enumeration ??= Promise.resolve()
      .then(listPrinters)
      .finally(() => {
        enumeration = null;
      });
    const result = await enumeration;
    return Array.isArray(result)
      ? { printers: result, driverInstalled: result.some((p) => p.isTsc) }
      : result;
  }

  function pruneExpiredJobs(now) {
    for (const [key, entry] of recentJobs.entries()) {
      if (now - entry.timestamp > DEDUPE_TTL_MS) {
        recentJobs.delete(key);
      }
    }
  }

  return http.createServer(async (req, res) => {
    if (
      !/^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host || '') ||
      !/^\/[a-z/]+$/.test(req.url || '')
    ) {
      return sendJson(req, res, 400, { ok: false, errorCode: 'INVALID_REQUEST' });
    }

    res.setHeader('Cache-Control', 'no-store');
    if (
      req.method === 'POST' &&
      (!isOriginAllowed(req.headers.origin) ||
        !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || ''))
    ) {
      return sendJson(req, res, 403, { ok: false, errorCode: 'ORIGIN_OR_TYPE_REQUIRED' });
    }
    if (req.headers.origin && !isOriginAllowed(req.headers.origin)) {
      if (isEntrypoint) {
        writeBridgeDiagnostic({
          event: 'origin_blocked',
          ok: false,
          errorCode: 'ORIGIN_NOT_ALLOWED',
        });
      }
      sendJson(req, res, 403, {
        ok: false,
        errorCode: 'ORIGIN_NOT_ALLOWED',
        message: 'Origin blocked',
      });
      return;
    }

    if (req.method === 'OPTIONS') {
      applyCorsHeaders(req, res);
      res.statusCode = 204;
      res.end();
      return;
    }

    if (req.method === 'GET' && req.url === '/health') {
      sendJson(req, res, 200, {
        ok: true,
        service: 'growfast-tsc-print-bridge',
        version: VERSION,
        portable: true,
        desktop: true,
        installed: true,
        settingsSource: useDriver ? 'active-windows-profile' : 'tspl',
        printMode: mode,
        restartCount: Number(process.env.GROWFAST_RESTART_COUNT || 0),
        platform: process.platform,
        dryRun: isDryRun,
        timestamp: new Date().toISOString(),
      });
      return;
    }

    if (req.method === 'GET' && req.url === '/printers') {
      try {
        const { printers, driverInstalled } = await inspect();
        const candidates = printers.filter(
          (p) => p.isTsc && !p.isVirtual && USB_PORT_REGEX.test(p.portName || ''),
        );
        const savedPrinter = getSavedPrinter();
        const savedMatch = savedPrinter
          ? candidates.find((p) => p.name.toLowerCase() === savedPrinter.toLowerCase()) || null
          : null;
        // Auto-select ONLY when 1 compatible USB printer exists AND no different printer was previously pinned;
        // never silently switch if a saved workstation printer went offline/missing or multiple printers exist.
        let recommended = null;
        if (candidates.length === 1) {
          if (!savedPrinter || savedMatch) {
            recommended = candidates[0];
          }
        } else if (candidates.length > 1 && savedMatch) {
          recommended = savedMatch;
        }
        const selectionRequired =
          (candidates.length > 1 && !savedMatch) ||
          (Boolean(savedPrinter) && !savedMatch && candidates.length > 0);

        if (isEntrypoint)
          writeBridgeDiagnostic({
            event: 'printer_check',
            ok: Boolean(recommended?.isReady),
            errorCode:
              recommended?.errorCode ||
              (!recommended
                ? selectionRequired
                  ? 'PRINTER_SELECTION_REQUIRED'
                  : driverInstalled
                    ? 'NO_QUEUE'
                    : 'DRIVER_REQUIRED'
                : undefined),
          });
        sendJson(req, res, 200, {
          ok: true,
          printers,
          driverInstalled,
          compatibleCount: candidates.length,
          selectedPrinter: savedMatch ? savedMatch.name : savedPrinter,
          selectionRequired,
          recommendedPrinter: recommended?.name || null,
        });
      } catch {
        if (isEntrypoint)
          writeBridgeDiagnostic({
            event: 'printer_check',
            ok: false,
            errorCode: 'PRINTER_ENUMERATION_FAILED',
          });
        sendJson(req, res, 500, {
          ok: false,
          errorCode: 'PRINTER_ENUMERATION_FAILED',
          message: 'Failed to inspect Windows printers',
        });
      }
      return;
    }

    if (req.method === 'POST' && req.url === '/print/tspl') {
      let body;
      try {
        body = await readJsonBody(req, 4 * 1024 * 1024);
      } catch (err) {
        sendJson(req, res, 400, {
          ok: false,
          errorCode: 'INVALID_REQUEST',
          message: err?.message || 'Invalid JSON payload',
        });
        return;
      }

      const printerName = typeof body?.printerName === 'string' ? body.printerName.trim() : '';
      const rawTspl = typeof body?.rawTspl === 'string' ? body.rawTspl : '';
      const rawTsplBase64 =
        typeof body?.rawTsplBase64 === 'string' ? body.rawTsplBase64.trim() : '';
      const jobId = typeof body?.jobId === 'string' ? body.jobId.trim() : '';
      const jobName = 'GrowFast Garment Tags';
      const tagCount = validateJob(rawTspl, rawTsplBase64);
      if (!/^[a-zA-Z0-9_.:-]{1,128}$/.test(jobId) || !tagCount || printerName.length > 120) {
        return sendJson(req, res, 400, {
          ok: false,
          errorCode: 'INVALID_TSPL',
          message: 'Invalid tag job. Check the label settings.',
        });
      }
      if (!printerName) {
        sendJson(req, res, 400, {
          ok: false,
          errorCode: 'PRINTER_REQUIRED',
          message: 'Please select a target TSC printer before printing.',
        });
        return;
      }

      const pages = useDriver ? decodeDriverPages(rawTspl, rawTsplBase64, tagCount) : null;
      if (
        useDriver &&
        (!pages ||
          (body.copies != null && body.copies !== 1) ||
          (body.tagCount != null && body.tagCount !== tagCount))
      ) {
        if (isEntrypoint)
          writeBridgeDiagnostic({ event: 'print_rejected', ok: false, errorCode: 'LABEL_PROFILE' });
        return sendJson(req, res, 422, {
          ok: false,
          errorCode: 'LABEL_PROFILE',
          message:
            'Windows mode needs standard 40 x 40 mm bitmap tags, orientation 0 and one copy. No job sent.',
        });
      }

      const now = Date.now();
      pruneExpiredJobs(now);
      if (jobId && recentJobs.has(jobId)) {
        const prev = recentJobs.get(jobId);
        sendJson(req, res, prev.response.ok ? 200 : 409, {
          ...prev.response,
          deduplicated: true,
        });
        return;
      }

      if (pending.has(jobId) || pending.size >= 1 || recentJobs.size >= 2000) {
        return sendJson(req, res, 409, {
          ok: false,
          errorCode: 'BUSY',
          message: 'Job pending or queue busy. Check output before retrying.',
        });
      }
      pending.add(jobId);
      let submitting = false;
      try {
        const { printers } = await inspect();
        const target = printers.find((p) => p.name.toLowerCase() === printerName.toLowerCase());

        if (!target || !target.isTsc || target.isVirtual) {
          sendJson(req, res, 404, {
            ok: false,
            errorCode: 'PRINTER_NOT_FOUND',
            message: `Printer "${printerName}" is not installed on this computer. Install the TSC TE244 Windows driver or select an available printer.`,
          });
          return;
        }

        if (!USB_PORT_REGEX.test(target.portName || '')) {
          return sendJson(req, res, 409, {
            ok: false,
            errorCode: 'WRONG_QUEUE',
            message: `Expected TSC TE244 connected via USB (USB001–USB005+); found "${target.portName || 'unknown'}". No job sent.`,
          });
        }

        if (!target.isReady && isEntrypoint)
          writeBridgeDiagnostic({ event: 'printer_error', ok: false, errorCode: target.errorCode });
        if (!target.isOnline) {
          sendJson(req, res, 503, {
            ok: false,
            errorCode: 'PRINTER_OFFLINE',
            message: `Printer "${target.name}" is currently offline or disconnected via USB. Check power and USB cable.`,
          });
          return;
        }

        if (!target.isReady) {
          sendJson(req, res, 503, {
            ok: false,
            errorCode: target.errorCode,
            message: `Printer "${target.name}" reported: ${target.statusMessage}`,
          });
          return;
        }

        if (target.queuedJobs > 0 || (target.queueStatus !== 0 && useDriver)) {
          return sendJson(req, res, 409, {
            ok: false,
            errorCode: 'QUEUE_BUSY',
            message: driverMessages.QUEUE_BUSY,
          });
        }
        if (res.destroyed) return;
        submitting = true;
        const spoolResult = isDryRun
          ? { spoolJobId: Math.floor(Math.random() * 9000) + 1000, dryRun: true }
          : useDriver
            ? await submitPages({ printerName: target.name, pages })
            : await sendRaw({
                printerName: target.name,
                rawTspl,
                rawTsplBase64,
                jobName,
              });

        const responsePayload = {
          ok: true,
          printed: !isDryRun, // v1 alias for spool submission only
          submitted: !isDryRun,
          printMode: mode,
          printerAccepted: null,
          physicalOutputVerified: false,
          printerName: target.name,
          jobId: jobId || `job-${now}`,
          spoolJobId: spoolResult.spoolJobId,
          tagCount,
          dryRun: Boolean(spoolResult.dryRun),
          submittedAt: new Date().toISOString(),
        };

        if (jobId) {
          recentJobs.set(jobId, { timestamp: now, response: responsePayload });
        }

        if (isEntrypoint) {
          writeBridgeDiagnostic({
            event: 'print_dispatched',
            ok: true,
            printerName: target.name,
            tagCount,
            spoolJobId: responsePayload.spoolJobId,
          });
        }

        sendJson(req, res, 200, responsePayload);
      } catch (err) {
        const errorCode = submitting
          ? err.driverCode || 'SUBMISSION_UNCERTAIN'
          : 'PRINTER_ENUMERATION_FAILED';
        const failure = {
          ok: false,
          errorCode,
          message:
            driverMessages[errorCode] || 'Could not read the Windows print queue. No job sent.',
        };
        if (errorCode === 'SUBMISSION_UNCERTAIN')
          recentJobs.set(jobId, { timestamp: Date.now(), response: failure });
        if (isEntrypoint)
          writeBridgeDiagnostic({ event: 'print_failed', ok: false, tagCount, errorCode });
        sendJson(req, res, 503, failure);
      } finally {
        pending.delete(jobId);
      }
      return;
    }

    sendJson(req, res, 404, { ok: false, errorCode: 'NOT_FOUND', message: 'Endpoint not found' });
  });
}

const isEntrypoint =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  const server = createBridgeServer();
  // The desktop tray service owns this process. Closing its stdin pipe stops new work and
  // allows active requests to finish cleanly without replaying uncertain jobs.
  const gracefulShutdown = () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  if (desktop || installed) {
    process.stdin.once('end', gracefulShutdown);
    process.stdin.resume();
  }
  process.once('SIGTERM', gracefulShutdown);
  process.once('SIGINT', gracefulShutdown);

  server.on('error', (err) => {
    if (err?.code === 'EADDRINUSE') {
      writeBridgeDiagnostic({ event: 'duplicate_instance_exited', ok: true });
      console.error(
        'STOP. Port 17440 is already in use. The GrowFast print bridge did not start to avoid duplicate instances.',
      );
      process.exit(44);
    }
    writeBridgeDiagnostic({ event: 'bridge_listen_error', ok: false, errorCode: err?.code });
    throw err;
  });
  server.listen(DEFAULT_PORT, DEFAULT_HOST, () => {
    writeBridgeDiagnostic({ event: 'bridge_started', ok: true });
    if (desktop || installed) console.log('LISTENING');
    console.log(
      `[GrowFast Print Bridge v${VERSION}] Listening on http://${DEFAULT_HOST}:${DEFAULT_PORT} (${driverMode ? 'active Windows profile' : 'Windows-driver'})`,
    );
  });
}

// Parse the renderer's narrow TSPL bitmap/calibration dialect. Bitmap data is opaque, including embedded line breaks.
export function validateJob(text, encoded) {
  if (encoded && !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return 0;
  if (!encoded && /[^\x20-\x7e\r\n]/.test(text)) return 0;
  const bytes = encoded ? Buffer.from(encoded, 'base64') : Buffer.from(text, 'latin1');
  if (encoded && bytes.toString('base64') !== encoded) return 0;
  const data = bytes.toString('latin1');
  let pos = 0,
    count = 0,
    open = false;
  const bitmap = /BITMAP 0,0,([1-9]\d{0,2}),([1-9]\d{0,2}),0,/y;
  while (pos < data.length) {
    bitmap.lastIndex = pos;
    const match = bitmap.exec(data);
    if (match) {
      if (!open || +match[1] > 120 || +match[2] > 960) return 0;
      pos = bitmap.lastIndex + Number(match[1]) * Number(match[2]);
      if (!data.startsWith('\r\n', pos)) return 0;
      pos += 2;
      continue;
    }
    const nl = data.indexOf('\n', pos);
    const line = data.slice(pos, nl < 0 ? data.length : nl).replace(/\r$/, '');
    pos = nl < 0 ? data.length : nl + 1;
    if (!line) continue;
    if (line === 'CLS') {
      open = true;
      continue;
    }
    const print = /^PRINT ([1-9]|10),1$/.exec(line);
    if (print && open) {
      count += Number(print[1]);
      open = false;
      continue;
    }
    if (
      /^(SIZE \d{1,3}(\.\d+)? mm,\d{1,3}(\.\d+)? mm|(GAP|BLINE) \d{1,2}(\.\d+)? mm,0 mm|SET RIBBON (ON|OFF)|DENSITY ([0-9]|1[0-5])|SPEED [1-6]|DIRECTION (0|180)|REFERENCE 0,0|SET TEAR ON)$/.test(
        line,
      )
    )
      continue;
    if (
      open &&
      /^(BOX \d+(,\d+){4}|BAR \d+(,\d+){3}|(TEXT \d+,\d+,"[1-8]",0,\d,\d|BARCODE \d+,\d+,"39",\d+,1,0,1,2|QRCODE \d+,\d+,M,3,A,0),"[\x20-\x21\x23-\x7e]{0,512}")$/.test(
        line,
      )
    )
      continue;
    return 0;
  }
  return !open && count <= 2500 ? count : 0;
}
