import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const DEFAULT_PORT = Number(process.env.GROWFAST_PRINT_BRIDGE_PORT || 17440);
const DEFAULT_HOST = '127.0.0.1';
const DEDUPE_TTL_MS = 5 * 60 * 1000;
const LOG_DIR =
  process.env.GROWFAST_BRIDGE_LOG_DIR ||
  path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'GrowFast', 'PrintBridge');
const LOG_FILE = path.join(LOG_DIR, 'bridge.log');
const MAX_LOG_BYTES = 512 * 1024;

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
      origin: entry.origin ? String(entry.origin) : null,
      printerName: entry.printerName ? String(entry.printerName) : null,
      tagCount: typeof entry.tagCount === 'number' ? entry.tagCount : undefined,
      jobId: entry.jobId ? String(entry.jobId) : undefined,
      spoolJobId: typeof entry.spoolJobId === 'number' ? entry.spoolJobId : undefined,
      errorCode: entry.errorCode ? String(entry.errorCode) : undefined,
    };
    fs.appendFileSync(LOG_FILE, `${JSON.stringify(safeRecord)}\n`, 'utf8');
  } catch {
    // Non-fatal diagnostic write error
  }
}

const ALLOWED_ORIGINS = new Set([
  'https://app.superdrycleaning.com',
  'https://growfast-app.pages.dev',
  'https://growfast-staging.pages.dev',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
  ...String(process.env.GROWFAST_ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
]);

export function isOriginAllowed(origin) {
  if (!origin) return true;
  if (ALLOWED_ORIGINS.has(origin)) return true;
  if (/^http:\/\/(localhost|127\.0\.0\.1):\d+$/i.test(origin)) return true;
  return false;
}

function applyCorsHeaders(req, res) {
  const origin = req.headers.origin;
  if (origin && isOriginAllowed(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  } else if (!origin) {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Requested-With');
  // Required for HTTPS origins (e.g. https://app.superdrycleaning.com) calling http://127.0.0.1
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
}

function sendJson(req, res, statusCode, payload) {
  applyCorsHeaders(req, res);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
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
 * Maps Win32_Printer fields into normalized health/readiness flags.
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
  // 4 = No Paper / Paper Out, 5 = Low Paper (detectedError=3) or Jam, etc.
  if (detectedError === 4 || extendedError === 4 || extendedError === 5) {
    errorCode = 'PAPER_OUT';
    statusMessage = 'Printer paper/labels out';
  } else if (detectedError === 8 || extendedError === 8) {
    errorCode = 'PAPER_JAM';
    statusMessage = 'Label jam detected';
  } else if (detectedError === 7 || extendedError === 7) {
    errorCode = 'COVER_OPEN';
    statusMessage = 'Printer cover open';
  } else if (detectedError === 11 || detectedError === 10 || extendedError === 11) {
    isOnline = false;
    errorCode = 'PRINTER_OFFLINE';
    statusMessage = 'Printer offline / unreachable';
  }

  const isTsc = /tsc|te244|te-244|tspl/i.test(`${name} ${driverName}`);
  const isVirtual = /microsoft print to pdf|onenote|xps|fax/i.test(`${name} ${driverName}`);

  return {
    name,
    driverName,
    portName,
    isDefault: Boolean(raw?.Default),
    isOnline,
    isReady: isOnline && !errorCode,
    errorCode,
    statusMessage,
    isTsc,
    isVirtual,
  };
}

/**
 * Queries installed Windows printers via Win32_Printer CIM/WMI.
 */
async function listWindowsPrinters() {
  if (process.platform !== 'win32') {
    return [];
  }

  const psScript = `
$printers = Get-CimInstance -ClassName Win32_Printer -ErrorAction SilentlyContinue |
  Select-Object Name, DriverName, PortName, Default, WorkOffline, PrinterStatus, DetectedErrorState, ExtendedDetectedErrorState
if ($null -eq $printers) { '[]' } else { $printers | ConvertTo-Json -Compress }
`.trim();

  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', psScript],
    { timeout: 8000, windowsHide: true },
  );

  const trimmed = (stdout || '').trim();
  if (!trimmed) return [];
  const parsed = JSON.parse(trimmed);
  const arr = Array.isArray(parsed) ? parsed : [parsed];
  return arr.map(mapWindowsPrinterInfo).filter((p) => Boolean(p.name));
}

/**
 * Sends raw TSPL-EZ bytes directly to the Windows print spooler via winspool.drv RAW datatype.
 * Zero browser dialog and zero Windows GDI scaling/resampling.
 */
async function sendRawToWindowsSpooler({ printerName, rawTspl, rawTsplBase64, jobName }) {
  if (process.platform !== 'win32') {
    throw new Error('Windows RAW spooler is only supported on Windows');
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'growfast-tspl-'));
  const tsplPath = path.join(tempDir, 'job.tspl');
  const psPath = path.join(tempDir, 'raw-print.ps1');

  try {
    const payloadBuffer = rawTsplBase64
      ? Buffer.from(rawTsplBase64, 'base64')
      : Buffer.from(rawTspl, 'latin1');
    fs.writeFileSync(tsplPath, payloadBuffer);

    const psCode = `
param(
  [Parameter(Mandatory=$true)][string]$PrinterName,
  [Parameter(Mandatory=$true)][string]$PayloadPath,
  [Parameter(Mandatory=$true)][string]$DocName
)

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public class RawSpoolerHelper {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public class DOCINFOW {
        [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
        [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
        [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
    }

    [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern bool OpenPrinter(string src, out IntPtr hPrinter, IntPtr pd);

    [DllImport("winspool.drv", SetLastError = true)]
    public static extern bool ClosePrinter(IntPtr hPrinter);

    [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern int StartDocPrinter(IntPtr hPrinter, int level, [In] DOCINFOW di);

    [DllImport("winspool.drv", SetLastError = true)]
    public static extern bool EndDocPrinter(IntPtr hPrinter);

    [DllImport("winspool.drv", SetLastError = true)]
    public static extern bool StartPagePrinter(IntPtr hPrinter);

    [DllImport("winspool.drv", SetLastError = true)]
    public static extern bool EndPagePrinter(IntPtr hPrinter);

    [DllImport("winspool.drv", SetLastError = true)]
    public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);

    public static int SendBytes(string printerName, string docName, byte[] bytes) {
        IntPtr hPrinter = IntPtr.Zero;
        if (!OpenPrinter(printerName, out hPrinter, IntPtr.Zero)) {
            throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
        }
        try {
            var di = new DOCINFOW { pDocName = docName, pDataType = "RAW" };
            int jobId = StartDocPrinter(hPrinter, 1, di);
            if (jobId == 0) {
                throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
            }
            try {
                if (!StartPagePrinter(hPrinter)) {
                    throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
                }
                IntPtr unmanagedBytes = Marshal.AllocCoTaskMem(bytes.Length);
                try {
                    Marshal.Copy(bytes, 0, unmanagedBytes, bytes.Length);
                    int written = 0;
                    if (!WritePrinter(hPrinter, unmanagedBytes, bytes.Length, out written) || written != bytes.Length) {
                        throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
                    }
                } finally {
                    Marshal.FreeCoTaskMem(unmanagedBytes);
                    EndPagePrinter(hPrinter);
                }
            } finally {
                EndDocPrinter(hPrinter);
            }
            return jobId;
        } finally {
            ClosePrinter(hPrinter);
        }
    }
}
"@

$bytes = [System.IO.File]::ReadAllBytes($PayloadPath)
$spoolJobId = [RawSpoolerHelper]::SendBytes($PrinterName, $DocName, $bytes)
Write-Output ("SPOOL_JOB_ID=" + $spoolJobId)
`;
    fs.writeFileSync(psPath, psCode, 'utf8');

    const { stdout, stderr } = await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        psPath,
        '-PrinterName',
        printerName,
        '-PayloadPath',
        tsplPath,
        '-DocName',
        jobName || 'GrowFast Garment Tags',
      ],
      { timeout: 15000, windowsHide: true },
    );

    const match = /SPOOL_JOB_ID=(\d+)/.exec(stdout || '');
    if (!match) {
      throw new Error(stderr?.trim() || 'Windows spooler did not return a print job ID');
    }
    return { spoolJobId: Number(match[1]) };
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

export function createBridgeServer(options = {}) {
  const listPrinters = options.listPrinters || listWindowsPrinters;
  const sendRaw = options.sendRaw || sendRawToWindowsSpooler;
  const isDryRun = Boolean(options.dryRun || process.argv.includes('--dry-run'));
  const recentJobs = new Map();

  function pruneExpiredJobs(now) {
    for (const [key, entry] of recentJobs.entries()) {
      if (now - entry.timestamp > DEDUPE_TTL_MS) {
        recentJobs.delete(key);
      }
    }
  }

  return http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);

    if (req.headers.origin && !isOriginAllowed(req.headers.origin)) {
      if (isEntrypoint) {
        writeBridgeDiagnostic({
          event: 'origin_blocked',
          ok: false,
          origin: req.headers.origin,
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

    if (req.method === 'GET' && reqUrl.pathname === '/health') {
      sendJson(req, res, 200, {
        ok: true,
        service: 'growfast-tsc-print-bridge',
        version: '1.0.0',
        platform: process.platform,
        dryRun: isDryRun,
        timestamp: new Date().toISOString(),
      });
      return;
    }

    if (req.method === 'GET' && reqUrl.pathname === '/printers') {
      try {
        const printers = await listPrinters();
        const recommended =
          printers.find((p) => p.isTsc && p.isOnline) ||
          printers.find((p) => p.isTsc) ||
          printers.find((p) => !p.isVirtual && p.isOnline) ||
          null;
        sendJson(req, res, 200, {
          ok: true,
          printers,
          recommendedPrinter: recommended?.name || null,
        });
      } catch (err) {
        sendJson(req, res, 500, {
          ok: false,
          errorCode: 'PRINTER_ENUMERATION_FAILED',
          message: err?.message || 'Failed to inspect Windows printers',
        });
      }
      return;
    }

    if (req.method === 'POST' && reqUrl.pathname === '/print/tspl') {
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
      const jobName =
        typeof body?.jobName === 'string' ? body.jobName.trim() : 'GrowFast Garment Tags';
      const tagCount = Number(body?.tagCount || 0);

      if (!printerName) {
        sendJson(req, res, 400, {
          ok: false,
          errorCode: 'PRINTER_REQUIRED',
          message: 'Please select a target TSC printer before printing.',
        });
        return;
      }

      const decodedTextHeader = rawTsplBase64
        ? Buffer.from(rawTsplBase64, 'base64').subarray(0, 512).toString('latin1')
        : rawTspl;
      if (
        (!rawTspl.trim() && !rawTsplBase64) ||
        !/\b(PRINT|GAPDETECT|AUTODETECT|BLINEDETECT)\b/i.test(`${rawTspl}\n${decodedTextHeader}`)
      ) {
        sendJson(req, res, 400, {
          ok: false,
          errorCode: 'INVALID_TSPL',
          message:
            'TSPL command payload is empty or missing a valid PRINT or calibration instruction.',
        });
        return;
      }

      const now = Date.now();
      pruneExpiredJobs(now);
      if (jobId && recentJobs.has(jobId)) {
        const prev = recentJobs.get(jobId);
        sendJson(req, res, 200, {
          ...prev.response,
          deduplicated: true,
        });
        return;
      }

      try {
        const printers = await listPrinters();
        const target = printers.find((p) => p.name.toLowerCase() === printerName.toLowerCase());

        if (!target) {
          sendJson(req, res, 404, {
            ok: false,
            errorCode: 'PRINTER_NOT_FOUND',
            message: `Printer "${printerName}" is not installed on this computer. Install the TSC TE244 Windows driver or select an available printer.`,
          });
          return;
        }

        if (!target.isOnline) {
          sendJson(req, res, 503, {
            ok: false,
            errorCode: 'PRINTER_OFFLINE',
            message: `Printer "${target.name}" is currently offline or disconnected via USB. Check power and USB cable.`,
          });
          return;
        }

        if (target.errorCode) {
          sendJson(req, res, 503, {
            ok: false,
            errorCode: target.errorCode,
            message: `Printer "${target.name}" reported: ${target.statusMessage}`,
          });
          return;
        }

        const spoolResult = isDryRun
          ? { spoolJobId: Math.floor(Math.random() * 9000) + 1000, dryRun: true }
          : await sendRaw({
              printerName: target.name,
              rawTspl,
              rawTsplBase64,
              jobName,
            });

        const responsePayload = {
          ok: true,
          printed: true,
          printerName: target.name,
          jobId: jobId || `job-${now}`,
          spoolJobId: spoolResult.spoolJobId,
          tagCount,
          dryRun: Boolean(spoolResult.dryRun),
          printedAt: new Date().toISOString(),
        };

        if (jobId) {
          recentJobs.set(jobId, { timestamp: now, response: responsePayload });
        }

        if (isEntrypoint) {
          writeBridgeDiagnostic({
            event: 'print_dispatched',
            ok: true,
            origin: req.headers.origin,
            printerName: target.name,
            tagCount,
            jobId: responsePayload.jobId,
            spoolJobId: responsePayload.spoolJobId,
          });
        }

        sendJson(req, res, 200, responsePayload);
      } catch (err) {
        if (isEntrypoint) {
          writeBridgeDiagnostic({
            event: 'print_failed',
            ok: false,
            origin: req.headers.origin,
            printerName,
            tagCount,
            jobId,
            errorCode: 'PRINT_FAILED',
          });
        }
        sendJson(req, res, 500, {
          ok: false,
          errorCode: 'PRINT_FAILED',
          message: err?.message || `Failed to spool TSPL job to "${printerName}".`,
        });
      }
      return;
    }

    sendJson(req, res, 404, { ok: false, errorCode: 'NOT_FOUND', message: 'Endpoint not found' });
  });
}

const isEntrypoint =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  path.resolve(process.argv[1]) ===
    path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));

if (isEntrypoint) {
  const server = createBridgeServer();
  server.on('error', (err) => {
    if (err?.code === 'EADDRINUSE') {
      writeBridgeDiagnostic({ event: 'duplicate_instance_exited', ok: true });
      console.log(
        `[GrowFast TSC Print Bridge] Existing instance detected on ${DEFAULT_HOST}:${DEFAULT_PORT}; exiting cleanly.`,
      );
      process.exit(0);
    }
    writeBridgeDiagnostic({ event: 'bridge_listen_error', ok: false, errorCode: err?.code });
    throw err;
  });
  server.listen(DEFAULT_PORT, DEFAULT_HOST, () => {
    writeBridgeDiagnostic({ event: 'bridge_started', ok: true });
    console.log(
      `[GrowFast TSC Print Bridge] Listening on http://${DEFAULT_HOST}:${DEFAULT_PORT} (TSPL-EZ RAW Windows Spooler)`,
    );
  });
}
