import {
  DEFAULT_TAG_DESIGN,
  DEFAULT_TAG_PRINTER_SETTINGS,
  GROWFAST_REFERENCE_TAG_DESIGN,
  formatGarmentSequence,
  formatGarmentTagLine,
  formatPieceNumber,
  formatShopName,
  resolveTagBranchName,
  formatTagDueDate,
  formatTagOrderNumber,
  resolveGarmentCategory,
  resolveTagServiceCode,
  resolveTagDimensionsMm,
  sanitizePrinterSettings,
  type TagDesignConfig,
  type TagFieldConfig,
  type TagPrinterSettings,
} from '@growfast/shared-types';
import type { PhysicalTagData } from '../components/PhysicalTag';
import { findUnsupportedRasterFields, renderTagsToTsplBinary } from '../utils/tag-raster';

const BRIDGE_URL_STORAGE_KEY = 'growfast_tsc_bridge_url';
const WORKSTATION_PRINTER_PREFS_KEY = 'growfast_tsc_workstation_prefs';
const UNRESOLVED_JOBS_STORAGE_KEY = 'growfast_tsc_unresolved_jobs';
export const WORKSTATION_PREFS_CHANGED_EVENT = 'growfast:workstation-printer-prefs-changed';
export const TSC_PRINT_STATE_CHANGED_EVENT = 'growfast:tsc-print-state-changed';
export const PRODUCTION_WEB_ORIGIN = 'https://app.superdrycleaning.com';
export const DEFAULT_TSC_BRIDGE_URL = 'http://127.0.0.1:17440';
export const REQUIRED_BRIDGE_VERSION = '2.1.0';
export const SUPPORTED_BRIDGE_VERSIONS = new Set(['2.1.0', '2.1.0-rc.3']);
export const REQUIRED_BRIDGE_SERVICE = 'growfast-tsc-print-bridge';
export const REQUIRED_PRINTER_NAME = 'TSC TE244';
export const VALID_USB_PORT_REGEX = /^USB\d+$/i;
export const PRINTER_SETUP_VERSION = '2.1.0';
export const PRINTER_SETUP_INSTALLER_FILENAME = 'GrowFast-Printer-Setup.exe';
export const PRINTER_HEALTH_TIMEOUT_MS = 3000;
export const PRINTER_DISCOVERY_TIMEOUT_MS = 15000;
export const PRINTER_PRINT_TIMEOUT_MS = 45000;
export const MAX_PRINT_PAYLOAD_BYTES = 4 * 1024 * 1024;
const KNOWN_PRIVATE_DRIVE_FILE_IDS = [
  '11hW8ui6HUsOP3HMgN1EIgnfvnT2DvNdH',
  '19RiClCCQoHrgL58YdWpnmoqSsk9H6u7C',
];

function isValidUsbPort(portName?: string | null): boolean {
  return VALID_USB_PORT_REGEX.test(String(portName || '').trim());
}

function isCompatibleUsbTscPrinter(p: InstalledPrinterInfo): boolean {
  return (
    Boolean(p) &&
    p.isVirtual !== true &&
    p.isTsc === true &&
    /\bte[- ]?244\b/i.test(`${p.name || ''} ${p.driverName || ''}`) &&
    isValidUsbPort(p.portName)
  );
}

/**
 * Resolves an explicitly supplied public HTTPS artifact URL when configured.
 * Leaves the link unavailable when absent, non-HTTPS, or pointing to Google Drive.
 */
export function resolvePrinterSetupDownloadUrl(
  rawUrl: string | undefined = import.meta.env.VITE_PRINTER_SETUP_URL,
): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') {
      return null;
    }
    if (
      parsed.hostname.toLowerCase() === 'drive.google.com' ||
      KNOWN_PRIVATE_DRIVE_FILE_IDS.some((id) => trimmed.includes(id))
    ) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Maps GrowFast Printing Service v2.1.0 response error codes and connectivity
 * failures into clear, actionable guidance for counter operators.
 */
export function formatPrinterBridgeError(
  errorCode?: string | null,
  fallbackMessage?: string | null,
): string {
  switch (errorCode) {
    case 'INCOMPATIBLE_BRIDGE':
      return (
        fallbackMessage?.trim() ||
        `Printing Service Update Required — Close any older bridge on 127.0.0.1:17440 and install GrowFast Printer Setup ${REQUIRED_BRIDGE_VERSION}.`
      );
    case 'DRY_RUN_BRIDGE':
      return 'GrowFast Printing Service is running in dry-run mode (dryRun=true). Live printing is blocked; restart the service without dry-run mode.';
    case 'LOCAL_NETWORK_DENIED':
      return 'Browser blocked local network access to 127.0.0.1:17440. Allow Local network access for this site in Chrome/Edge site permissions, ensure GrowFast Printing Service v2.1.0 is running, and click Refresh.';
    case 'WRONG_QUEUE':
      return (
        fallbackMessage?.trim() ||
        'Select a compatible TSC TE244 printer on a USB port (USB001–USB005+). Keep existing Windows printer settings unchanged.'
      );
    case 'AMBIGUOUS_PRINTER':
    case 'PRINTER_SELECTION_REQUIRED':
      return (
        fallbackMessage?.trim() ||
        'Multiple compatible TSC TE244 printers found (or your saved counter printer is missing). Open Label Setup or GrowFast Printing Service in the System Tray to select your counter printer.'
      );
    case 'QUEUE_BUSY':
    case 'BUSY':
      return 'Printer Busy — Pending Windows print job or printer status warning needs attention. Check the Windows queue and physical labels before retrying.';
    case 'LABEL_PROFILE':
      return 'Windows driver mode requires 40 × 40 mm portrait geometry, orientation 0°, and 1 copy per submission. Keep existing driver settings intact.';
    case 'STOCK_MISMATCH':
      return 'The active Windows printer profile must report 40 × 40 mm, 203 dpi, Portrait, 100%, and 1 copy. Check Printing Preferences on TSC TE244 without resetting.';
    case 'DEVMODE_READ':
      return 'Could not read the active Windows printer profile (DEVMODE). Confirm Windows permissions and TSC TE244 availability; no job was sent.';
    case 'DRIVER_CONTEXT':
      return 'Windows could not open the TSC TE244 driver context. Verify the Seagull Scientific TSC TE244 driver is installed and USB is connected.';
    case 'DRIVER_REQUIRED':
      return 'Printer Driver Required — Install the official Seagull Scientific TSC TE244 Windows driver, connect the printer via USB, and click Refresh.';
    case 'CHECK_RIBBON':
      return 'Check Paper or Ribbon — Thermal transfer ribbon issue detected. Inspect TSC TE244 ribbon loading, close the cover, and click Refresh.';
    case 'QUEUE_ERROR':
      return 'Windows print queue error detected. Open Windows Printers -> TSC TE244 queue, inspect stalled jobs, verify paper and ribbon, then click Refresh.';
    case 'PRINTER_OFFLINE':
    case 'PRINTER_NOT_FOUND':
      return 'Printer Offline — TSC TE244 via USB is unavailable or disconnected. Connect the USB cable, power it on, verify Windows status, and click Refresh.';
    case 'PAPER_OUT':
      return 'Check Paper or Ribbon — Printer paper/labels out. Inspect the 40×40 mm roll in TSC TE244, close the cover, check alignment, and retry.';
    case 'PAPER_JAM':
      return 'Check Paper or Ribbon — Label jam detected in TSC TE244. Clear any jammed label, verify a steady green light, and inspect alignment before retrying.';
    case 'COVER_OPEN':
      return 'Check Paper or Ribbon — TSC TE244 top cover is open. Close the cover firmly until it latches, confirm green status, then click Refresh.';
    case 'STATUS_UNKNOWN':
      return (
        fallbackMessage?.trim() ||
        'Windows cannot confirm TSC TE244 readiness. Check printer power, USB connection, and the Windows print queue.'
      );
    case 'BRIDGE_TIMEOUT':
      return 'Timed out communicating with GrowFast Printing Service on 127.0.0.1:17440. Check the Windows queue and physical labels if a submission was already sent.';
    case 'BRIDGE_UNREACHABLE':
      return 'Printer Bridge Not Running — Install or open GrowFast Printing Service v2.1.0 (GrowFast-Printer-Setup.exe), allow browser Local network access if prompted, then click Refresh.';
    case 'ORIGIN_NOT_ALLOWED':
    case 'ORIGIN_OR_TYPE_REQUIRED':
      return 'This website origin is not permitted by GrowFast Printing Service. Production desktop bridge accepts https://app.superdrycleaning.com.';
    case 'UNSUPPORTED_LAYOUT':
      return (
        fallbackMessage?.trim() ||
        'Selected tag layout contains fields not supported by the 40×40 mm Windows bitmap renderer. Disable unsupported fields in Tag Designer before printing.'
      );
    case 'RASTER_UNAVAILABLE':
      return '203-DPI monochrome bitmap rendering is unavailable for this tag batch. Submission blocked to avoid text or fallback drift.';
    case 'PAYLOAD_TOO_LARGE':
      return 'Rendered tag batch exceeds the 4 MiB bridge payload limit. Select fewer tags per submission.';
    case 'SUBMISSION_UNCERTAIN':
      return (
        fallbackMessage?.trim() ||
        'Print submission outcome is uncertain. Check the Windows TSC TE244 queue and physical labels before clearing this hold.'
      );
    case 'MALFORMED_RESPONSE':
      return 'GrowFast Printing Service returned an incomplete or unexpected response. Check the Windows TSC TE244 queue and physical labels before continuing.';
    default:
      return (
        fallbackMessage?.trim() ||
        'Direct TSC TE244 printing failed. Check GrowFast Printing Service and the Windows queue.'
      );
  }
}

export interface InstalledPrinterInfo {
  name: string;
  driverName: string;
  portName: string;
  queueStatus?: number;
  queuedJobs?: number;
  isDefault: boolean;
  isOnline: boolean;
  isBusy?: boolean;
  isReady: boolean;
  errorCode: string | null;
  statusMessage: string;
  isTsc: boolean;
  isVirtual: boolean;
}

export interface BridgeHealthResult {
  connected: boolean;
  compatible?: boolean;
  printerReady?: boolean;
  updateRecommended?: boolean;
  selectionRequired?: boolean;
  bridgeUrl: string;
  version?: string;
  desktop?: boolean;
  portable?: boolean;
  installed?: boolean;
  printMode?: string;
  settingsSource?: string;
  platform?: string;
  dryRun?: boolean;
  driverInstalled?: boolean;
  printers: InstalledPrinterInfo[];
  recommendedPrinter: string | null;
  targetPrinter?: InstalledPrinterInfo | null;
  errorCode?: string;
  errorMessage?: string;
}

export interface TsplPrintResponse {
  ok: boolean;
  printed?: boolean;
  submitted: boolean;
  printMode: 'windows-driver';
  printerAccepted?: boolean | null;
  physicalOutputVerified?: boolean;
  printerName: string;
  jobId: string;
  spoolJobId: number;
  tagCount: number;
  dryRun: boolean;
  deduplicated?: boolean;
  submittedAt?: string;
  renderingMode?: 'tspl-bitmap-203dpi' | 'tspl-calibration';
  summaryMessage: string;
}

export interface UnresolvedPrintJob {
  jobId: string;
  printerName: string;
  tagCount: number;
  createdAt: string;
  errorCode: string;
}

export class TscPrintError extends Error {
  public readonly errorCode: string;
  public readonly uncertainOutcome: boolean;

  constructor(message: string, errorCode = 'PRINT_FAILED', uncertainOutcome = false) {
    super(message);
    this.name = 'TscPrintError';
    this.errorCode = errorCode;
    this.uncertainOutcome = uncertainOutcome;
  }
}

export interface BatchPrintResult {
  ok: boolean;
  partialSuccess: boolean;
  submitted: boolean;
  deduplicated?: boolean;
  printerName: string;
  jobId: string;
  spoolJobId?: number;
  tagCount: number;
  totalTags: number;
  succeededCount: number;
  failedCount: number;
  skippedCount: number;
  printMode?: string;
  dryRun?: boolean;
  physicalOutputVerified?: boolean;
  firstErrorCode?: string;
  firstErrorMessage?: string;
  uncertainOutcome?: boolean;
  summaryMessage: string;
}

import type { TagPrintMethod, TagMediaType } from '@growfast/shared-types';

export interface WorkstationPrinterPrefs {
  bridgeUrl: string;
  printerName?: string;
  copies?: number;
  gapMm?: number;
  darkness?: number;
  speed?: number;
  orientation?: '0' | '180';
  widthMm?: number;
  heightMm?: number;
  printMethod?: TagPrintMethod;
  mediaType?: TagMediaType;
}

export function getBridgeUrl(): string {
  if (typeof window !== 'undefined' && window.location?.origin === PRODUCTION_WEB_ORIGIN) {
    return DEFAULT_TSC_BRIDGE_URL;
  }
  try {
    const saved = localStorage.getItem(BRIDGE_URL_STORAGE_KEY)?.trim();
    if (saved && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(saved)) {
      return saved.replace(/\/+$/, '');
    }
  } catch {
    // Ignore storage read errors
  }
  return DEFAULT_TSC_BRIDGE_URL;
}

export function saveBridgeUrl(url: string): string {
  if (typeof window !== 'undefined' && window.location?.origin === PRODUCTION_WEB_ORIGIN) {
    return DEFAULT_TSC_BRIDGE_URL;
  }
  const clean = (url || DEFAULT_TSC_BRIDGE_URL).trim().replace(/\/+$/, '');
  try {
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(clean)) {
      localStorage.setItem(BRIDGE_URL_STORAGE_KEY, clean);
    }
  } catch {
    // Ignore storage write errors
  }
  return clean;
}

export function getWorkstationPrinterPrefs(): WorkstationPrinterPrefs {
  try {
    const raw = localStorage.getItem(WORKSTATION_PRINTER_PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        bridgeUrl: getBridgeUrl(),
        ...parsed,
      };
    }
  } catch {
    // Ignore corrupt prefs
  }
  return { bridgeUrl: getBridgeUrl() };
}

export function saveWorkstationPrinterPrefs(prefs: Partial<WorkstationPrinterPrefs>): void {
  try {
    const current = getWorkstationPrinterPrefs();
    const next = { ...current, ...prefs };
    if (next.bridgeUrl) {
      saveBridgeUrl(next.bridgeUrl);
    }
    const serializedNext = JSON.stringify(next);
    const serializedCurrent = localStorage.getItem(WORKSTATION_PRINTER_PREFS_KEY);
    localStorage.setItem(WORKSTATION_PRINTER_PREFS_KEY, serializedNext);
    if (typeof window !== 'undefined' && serializedCurrent !== serializedNext) {
      window.dispatchEvent(new CustomEvent(WORKSTATION_PREFS_CHANGED_EVENT, { detail: next }));
    }
  } catch {
    // Ignore storage write errors
  }
}

export function resolveEffectivePrinterSettings(
  design?: TagDesignConfig | null,
  overrides?: Partial<TagPrinterSettings> | null,
): TagPrinterSettings {
  const baseDesign = design || GROWFAST_REFERENCE_TAG_DESIGN;
  const dims = resolveTagDimensionsMm(baseDesign);
  return sanitizePrinterSettings(
    {
      ...baseDesign.printerSettings,
      widthMm: baseDesign.printerSettings?.widthMm ?? dims.widthMm,
      heightMm: baseDesign.printerSettings?.heightMm ?? dims.heightMm,
      printerName: baseDesign.printerSettings?.printerName ?? baseDesign.printer,
      ...overrides,
    },
    {
      width: baseDesign.width,
      height: baseDesign.height,
      printer: baseDesign.printer,
      wetStrengthPaper: baseDesign.wetStrengthPaper,
    },
  );
}

/**
 * Sanitizes text for TSPL-EZ quoted strings (ASCII-safe printable, escaping double quotes).
 */
export function escapeTsplText(text?: string | number | null, maxLen = 36): string {
  const clean = String(text ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/"/g, "'")
    .replace(/[^\x20-\x7E]/g, '')
    .trim();
  if (clean.length <= maxLen) return clean;
  return clean.slice(0, maxLen);
}

function getTsplDateText(dateInput?: string | Date): string {
  if (!dateInput) return '';
  const d = new Date(dateInput);
  if (isNaN(d.getTime())) return '';
  const months = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const day = String(d.getDate()).padStart(2, '0');
  const month = months[d.getMonth()];
  const year = String(d.getFullYear()).slice(-2);
  return `${day} ${month} ${year} ${days[d.getDay()]}`;
}

function computeAlignedX(
  textLen: number,
  charDots: number,
  widthDots: number,
  marginDots: number,
  alignment?: string,
): number {
  const estWidth = textLen * charDots;
  if (alignment === 'right') {
    return Math.max(marginDots, widthDots - marginDots - estWidth);
  }
  if (alignment === 'left') {
    return marginDots;
  }
  return Math.max(marginDots, Math.floor((widthDots - estWidth) / 2));
}

function resolveTsplMediaAndRibbonLines(settings: TagPrinterSettings): string[] {
  const sensorLine =
    settings.mediaType === 'BlackMark'
      ? `BLINE ${settings.gapMm} mm,0 mm`
      : settings.mediaType === 'Continuous'
        ? 'GAP 0 mm,0 mm'
        : `GAP ${settings.gapMm} mm,0 mm`;
  const ribbonLine = settings.printMethod === 'DirectThermal' ? 'SET RIBBON OFF' : 'SET RIBBON ON';
  return [sensorLine, ribbonLine];
}

/**
 * Generates native TSPL-EZ commands for the TSC TE244 (203 DPI = 8 dots/mm).
 */
export function buildTsplCalibrationCommands(settings: TagPrinterSettings): string {
  const DOTS_PER_MM = 8;
  const wDots = Math.round(settings.widthMm * DOTS_PER_MM);
  const hDots = Math.round(settings.heightMm * DOTS_PER_MM);
  const pad = Math.round(2 * DOTS_PER_MM);
  const midX = Math.round(wDots / 2);
  const midY = Math.round(hDots / 2);

  return [
    `SIZE ${settings.widthMm} mm,${settings.heightMm} mm`,
    ...resolveTsplMediaAndRibbonLines(settings),
    `DENSITY ${settings.darkness}`,
    `SPEED ${settings.speed}`,
    `DIRECTION ${settings.orientation}`,
    'REFERENCE 0,0',
    'SET TEAR ON',
    'CLS',
    `BOX ${pad},${pad},${wDots - pad},${hDots - pad},3`,
    `BAR ${midX - 16},${midY},32,2`,
    `BAR ${midX},${midY - 16},2,32`,
    `TEXT ${pad + 12},${pad + 14},"2",0,1,1,"SUPER LAUNDRY CALIBRATION"`,
    `TEXT ${pad + 12},${pad + 54},"3",0,1,1,"${settings.widthMm} x ${settings.heightMm} mm"`,
    `TEXT ${pad + 12},${pad + 96},"2",0,1,1,"SCALE 100% | GAP ${settings.gapMm}mm"`,
    `TEXT ${pad + 12},${pad + 134},"2",0,1,1,"SL-CALIB-001 (1/1)"`,
    `TEXT ${pad + 12},${hDots - pad - 32},"1",0,1,1,"MEASURE WITH RULER"`,
    `PRINT ${settings.copies},1`,
  ].join('\r\n');
}

/**
 * Generates native TSPL-EZ commands for one or more PhysicalTagData entries.
 * Respects tag dimensions, gap, darkness, speed, orientation, copies, and enabled fields.
 */
export function buildTsplTagCommands(
  tags: PhysicalTagData[],
  design?: TagDesignConfig | null,
  settingsOverride?: Partial<TagPrinterSettings> | null,
): string {
  if (!tags || tags.length === 0) {
    throw new TscPrintError('No garment tags selected for printing.', 'EMPTY_TAGS');
  }

  const activeDesign = design || GROWFAST_REFERENCE_TAG_DESIGN;
  const settings = resolveEffectivePrinterSettings(activeDesign, settingsOverride);

  const DOTS_PER_MM = 8; // TSC TE244 = 203 DPI
  const widthDots = Math.round(settings.widthMm * DOTS_PER_MM);
  const heightDots = Math.round(settings.heightMm * DOTS_PER_MM);
  const marginX = Math.round((activeDesign.containerPaddingMm?.left || 2.5) * DOTS_PER_MM);
  const marginY = Math.round((activeDesign.containerPaddingMm?.top || 2.0) * DOTS_PER_MM);

  const header = [
    `SIZE ${settings.widthMm} mm,${settings.heightMm} mm`,
    ...resolveTsplMediaAndRibbonLines(settings),
    `DENSITY ${settings.darkness}`,
    `SPEED ${settings.speed}`,
    `DIRECTION ${settings.orientation}`,
    'REFERENCE 0,0',
    'SET TEAR ON',
  ];

  const blocks: string[] = [...header];

  for (const tag of tags) {
    if (tag.isCancelled) continue;

    const lines: string[] = ['CLS'];
    const fields =
      activeDesign.fields && activeDesign.fields.length > 0
        ? activeDesign.fields
        : DEFAULT_TAG_DESIGN.fields;

    const operationalKeys = new Set(['serviceShortcut', 'garmentCategory', 'pieceNumber']);
    const renderedRows: Array<
      | { kind: 'text'; text: string; font: string; scaleX: number; scaleY: number; align: string }
      | { kind: 'barcode'; value: string; align: string }
      | { kind: 'qrcode'; value: string }
    > = [];

    let i = 0;
    while (i < fields.length) {
      const cfg: TagFieldConfig = fields[i];
      if (operationalKeys.has(cfg.field)) {
        const group: TagFieldConfig[] = [];
        let j = i;
        while (j < fields.length && operationalKeys.has(fields[j].field)) {
          group.push(fields[j]);
          j++;
        }
        if (group.length > 1) {
          const shortcutCfg = group.find((f) => f.field === 'serviceShortcut' && f.enabled);
          const categoryCfg = group.find((f) => f.field === 'garmentCategory' && f.enabled);
          const pieceCfg = group.find((f) => f.field === 'pieceNumber' && f.enabled);
          const opText = formatGarmentTagLine({
            serviceShortcut: shortcutCfg
              ? tag.serviceShortcut ||
                resolveTagServiceCode({
                  serviceType: tag.serviceType,
                  serviceName: tag.serviceName,
                  weight: tag.weight,
                  isWeightBased: tag.isWeightBased,
                  customShortcuts: activeDesign.serviceShortcuts,
                })
              : undefined,
            garmentCategory: categoryCfg
              ? resolveGarmentCategory(tag.garmentCategory, tag.garmentName)
              : undefined,
            pieceNumber: pieceCfg
              ? tag.pieceNumber || formatPieceNumber(tag.unitNumber, tag.totalPieces)
              : undefined,
          });
          if (opText) {
            const primary = categoryCfg || shortcutCfg || pieceCfg || group[0];
            renderedRows.push({
              kind: 'text',
              text: escapeTsplText(opText.toUpperCase(), 34),
              font: '2',
              scaleX: 1,
              scaleY: 1,
              align: primary.alignment || activeDesign.align || 'center',
            });
          }
          i = j;
          continue;
        }
      }

      if (cfg.enabled) {
        const align = cfg.alignment || activeDesign.align || 'center';
        const displayOrder = formatTagOrderNumber(tag.orderNumber || tag.tagId || 'GF-TAG');
        const shortcut =
          tag.serviceShortcut ||
          resolveTagServiceCode({
            serviceType: tag.serviceType,
            serviceName: tag.serviceName,
            weight: tag.weight,
            isWeightBased: tag.isWeightBased,
            customShortcuts: activeDesign.serviceShortcuts,
          });
        const category = resolveGarmentCategory(tag.garmentCategory, tag.garmentName);
        const piece = tag.pieceNumber || formatPieceNumber(tag.unitNumber, tag.totalPieces);

        switch (cfg.field) {
          case 'barcode':
            renderedRows.push({
              kind: 'barcode',
              value: escapeTsplText(tag.barcodeValue || tag.tagId || tag.orderNumber || 'GF', 20),
              align,
            });
            break;
          case 'qrcode':
            renderedRows.push({
              kind: 'qrcode',
              value: escapeTsplText(tag.qrCodeValue || tag.tagId || tag.orderNumber || 'GF', 48),
            });
            break;
          case 'shopName':
          case 'storeHeader': {
            renderedRows.push({
              kind: 'text',
              text: escapeTsplText(
                formatShopName(tag.shopName || activeDesign.shopName, tag.storeName).toUpperCase(),
                24,
              ),
              font: '2',
              scaleX: 1,
              scaleY: 1,
              align,
            });
            const branchLabel = resolveTagBranchName(tag.storeId, tag.storeName);
            if (branchLabel) {
              renderedRows.push({
                kind: 'text',
                text: escapeTsplText(branchLabel, 20),
                font: '1',
                scaleX: 1,
                scaleY: 1,
                align,
              });
            }
            break;
          }
          case 'orderNumber':
          case 'bookingNo': {
            const ordText = escapeTsplText(displayOrder.toUpperCase(), 24);
            const usableWidthDots = Math.max(80, widthDots - marginX * 2);
            const ordFont =
              ordText.length * 24 <= usableWidthDots
                ? '4'
                : ordText.length * 16 <= usableWidthDots
                  ? '3'
                  : ordText.length * 12 <= usableWidthDots
                    ? '2'
                    : '1';
            renderedRows.push({
              kind: 'text',
              text: ordText,
              font: ordFont,
              scaleX: 1,
              scaleY: 1,
              align,
            });
            break;
          }
          case 'customerName':
          case 'customer':
            renderedRows.push({
              kind: 'text',
              text: escapeTsplText(tag.customerName, 24),
              font: '2',
              scaleX: 1,
              scaleY: 1,
              align,
            });
            break;
          case 'serviceShortcut':
            renderedRows.push({
              kind: 'text',
              text: escapeTsplText(shortcut, 10),
              font: '2',
              scaleX: 1,
              scaleY: 1,
              align,
            });
            break;
          case 'garmentCategory':
            renderedRows.push({
              kind: 'text',
              text: escapeTsplText(category, 20),
              font: '2',
              scaleX: 1,
              scaleY: 1,
              align,
            });
            break;
          case 'pieceNumber':
            renderedRows.push({
              kind: 'text',
              text: escapeTsplText(piece, 12),
              font: '2',
              scaleX: 1,
              scaleY: 1,
              align,
            });
            break;
          case 'garmentSequence':
            renderedRows.push({
              kind: 'text',
              text: escapeTsplText(
                formatGarmentSequence(tag.garmentName, tag.unitNumber, tag.totalPieces),
                24,
              ),
              font: '2',
              scaleX: 1,
              scaleY: 1,
              align,
            });
            break;
          case 'process':
          case 'serviceAndPiece':
            renderedRows.push({
              kind: 'text',
              text: escapeTsplText(
                formatGarmentTagLine({
                  serviceShortcut: shortcut,
                  garmentCategory: category,
                  pieceNumber: piece,
                }),
                26,
              ),
              font: '2',
              scaleX: 1,
              scaleY: 1,
              align,
            });
            break;
          case 'dueDate': {
            const rawDue = tag.dueDate || tag.orderDate;
            if (rawDue) {
              const d = new Date(rawDue);
              const preponed =
                !isNaN(d.getTime()) &&
                activeDesign.preponeWorkshopDueDate &&
                tag.isWorkshop &&
                (activeDesign.workshopPreponeDays || 0) > 0
                  ? new Date(d.getTime() - (activeDesign.workshopPreponeDays || 1) * 86400000)
                  : d;
              const formattedDue = formatTagDueDate(preponed);
              if (formattedDue) {
                renderedRows.push({
                  kind: 'text',
                  text: escapeTsplText(`Due: ${formattedDue}`, 22),
                  font: '3',
                  scaleX: 1,
                  scaleY: 1,
                  align,
                });
              }
            }
            break;
          }
          case 'bookingDate':
          case 'date': {
            const formatted = getTsplDateText(tag.bookingDate || tag.orderDate);
            if (formatted) {
              renderedRows.push({
                kind: 'text',
                text: escapeTsplText(formatted, 22),
                font: '1',
                scaleX: 1,
                scaleY: 1,
                align,
              });
            }
            break;
          }
          case 'garmentName':
            renderedRows.push({
              kind: 'text',
              text: escapeTsplText(tag.garmentName, 24),
              font: '2',
              scaleX: 1,
              scaleY: 1,
              align,
            });
            break;
          case 'tagId':
            if (tag.tagId) {
              renderedRows.push({
                kind: 'text',
                text: escapeTsplText(tag.tagId, 20),
                font: '1',
                scaleX: 1,
                scaleY: 1,
                align,
              });
            }
            break;
          case 'itemTotal':
            renderedRows.push({
              kind: 'text',
              text: escapeTsplText(
                tag.itemTotal ? `Total: ${tag.itemTotal}` : `Total: ${tag.totalPieces} Pcs`,
                22,
              ),
              font: '2',
              scaleX: 1,
              scaleY: 1,
              align,
            });
            break;
          case 'address':
            if (tag.customerAddress || tag.storeLocation) {
              renderedRows.push({
                kind: 'text',
                text: escapeTsplText(tag.customerAddress || tag.storeLocation, 24),
                font: '1',
                scaleX: 1,
                scaleY: 1,
                align,
              });
            }
            break;
          case 'remark':
            if (tag.remarks) {
              renderedRows.push({
                kind: 'text',
                text: escapeTsplText(tag.remarks, 24),
                font: '1',
                scaleX: 1,
                scaleY: 1,
                align,
              });
            }
            break;
          case 'colour':
            if (tag.colour) {
              renderedRows.push({
                kind: 'text',
                text: escapeTsplText(tag.colour, 20),
                font: '1',
                scaleX: 1,
                scaleY: 1,
                align,
              });
            }
            break;
        }
      }
      i++;
    }

    // Distribute vertical Y coordinates cleanly with balanced spacing inside usable height
    const usableHeight = Math.max(80, heightDots - marginY * 2);
    const getRowHeight = (row: (typeof renderedRows)[number]) => {
      if (row.kind === 'barcode') return 52;
      if (row.kind === 'qrcode') return 76;
      if (row.font === '4') return 38;
      if (row.font === '3') return 30;
      if (row.font === '2') return 24;
      return 18;
    };
    const totalContentHeight = renderedRows.reduce((sum, row) => sum + getRowHeight(row), 0);
    const scaleFactor = totalContentHeight > usableHeight ? usableHeight / totalContentHeight : 1;
    const extraSpace = Math.max(0, usableHeight - totalContentHeight * scaleFactor);
    const gapStep =
      renderedRows.length > 1 ? Math.floor(extraSpace / (renderedRows.length - 1)) : 0;
    let cursorY = marginY;

    for (let rIdx = 0; rIdx < renderedRows.length; rIdx++) {
      const row = renderedRows[rIdx];
      const baseH = getRowHeight(row);
      if (row.kind === 'barcode') {
        const barHeight = Math.max(
          24,
          Math.round((settings.heightMm >= 48 ? 48 : 40) * scaleFactor),
        );
        const maxBarWidth = Math.max(120, widthDots - marginX * 2);
        const bX = Math.max(marginX, Math.floor((widthDots - Math.min(maxBarWidth, 200)) / 2));
        lines.push(`BARCODE ${bX},${cursorY},"39",${barHeight},1,0,1,2,"${row.value}"`);
      } else if (row.kind === 'qrcode') {
        const qrCell = settings.widthMm >= 48 && scaleFactor >= 0.9 ? 3 : 2;
        const estimatedQrDots = 25 * qrCell;
        const qX = Math.max(marginX, Math.floor((widthDots - estimatedQrDots) / 2));
        lines.push(`QRCODE ${qX},${cursorY},M,${qrCell},A,0,"${row.value}"`);
      } else {
        const charDots = row.font === '4' ? 24 : row.font === '3' ? 16 : row.font === '2' ? 12 : 8;
        const maxChars = Math.max(8, Math.floor((widthDots - marginX * 2) / charDots));
        const fittedFont =
          row.text.length > maxChars && row.font !== '1'
            ? row.text.length * 12 <= widthDots - marginX * 2
              ? '2'
              : '1'
            : row.font;
        const effectiveCharDots =
          fittedFont === '4' ? 24 : fittedFont === '3' ? 16 : fittedFont === '2' ? 12 : 8;
        const tX = computeAlignedX(
          row.text.length,
          effectiveCharDots,
          widthDots,
          marginX,
          row.align,
        );
        lines.push(
          `TEXT ${tX},${cursorY},"${fittedFont}",0,${row.scaleX},${row.scaleY},"${row.text}"`,
        );
      }
      cursorY += Math.round(baseH * scaleFactor) + (rIdx < renderedRows.length - 1 ? gapStep : 0);
    }

    lines.push(`PRINT ${settings.copies},1`);
    blocks.push(lines.join('\r\n'));
  }

  if (blocks.length === header.length) {
    throw new TscPrintError(
      'All selected garment tags are cancelled and cannot be printed.',
      'CANCELLED_ONLY',
    );
  }

  return blocks.join('\r\n') + '\r\n';
}

function notifyPrintStateChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(TSC_PRINT_STATE_CHANGED_EVENT));
  }
}

export function getUnresolvedPrintJobs(): UnresolvedPrintJob[] {
  try {
    const raw = localStorage.getItem(UNRESOLVED_JOBS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is UnresolvedPrintJob =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof item.jobId === 'string' &&
        typeof item.printerName === 'string' &&
        typeof item.tagCount === 'number',
    );
  } catch {
    return [];
  }
}

export function hasUnresolvedPrintJobs(): boolean {
  return getUnresolvedPrintJobs().length > 0;
}

function recordUnresolvedPrintJob(job: UnresolvedPrintJob): void {
  try {
    const existing = getUnresolvedPrintJobs().filter((item) => item.jobId !== job.jobId);
    const next = [...existing.slice(-19), job];
    localStorage.setItem(UNRESOLVED_JOBS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage failure cleanly
  }
  notifyPrintStateChanged();
}

/**
 * Clears persisted unresolved uncertain job IDs ONLY after the operator explicitly confirms
 * checking the Windows queue and physical labels.
 */
export function reconcileUnresolvedPrintJobs(): void {
  try {
    localStorage.removeItem(UNRESOLVED_JOBS_STORAGE_KEY);
  } catch {
    // Ignore storage failure
  }
  notifyPrintStateChanged();
}

let activeSubmissionLock = false;

export function isPrintSubmissionLocked(): boolean {
  return activeSubmissionLock;
}

/**
 * Test-only state reset helper so isolated specs do not leak in-flight or persisted holds.
 */
export function resetTscPrintStateForTests(): void {
  activeSubmissionLock = false;
  reconcileUnresolvedPrintJobs();
}

function generateNonPiiJobId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    globalThis.crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return `gf-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
}

function classifyNetworkPermissionError(
  err: unknown,
): 'BRIDGE_TIMEOUT' | 'LOCAL_NETWORK_DENIED' | 'BRIDGE_UNREACHABLE' {
  const errObj = err as { name?: string; message?: string } | null;
  if (errObj?.name === 'AbortError') {
    return 'BRIDGE_TIMEOUT';
  }
  const msg = String(errObj?.message || '');
  if (
    errObj?.name === 'NotAllowedError' ||
    errObj?.name === 'SecurityError' ||
    /local network|private network|permission denied|blocked by cors/i.test(msg)
  ) {
    return 'LOCAL_NETWORK_DENIED';
  }
  return 'BRIDGE_UNREACHABLE';
}

function isPlainRecord(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

const PRE_SPOOL_CONFIRMED_CODES = new Set([
  'INVALID_REQUEST',
  'INVALID_TSPL',
  'PRINTER_REQUIRED',
  'ORIGIN_OR_TYPE_REQUIRED',
  'ORIGIN_NOT_ALLOWED',
  'LABEL_PROFILE',
  'PRINTER_NOT_FOUND',
  'WRONG_QUEUE',
  'AMBIGUOUS_PRINTER',
  'PRINTER_OFFLINE',
  'PAPER_OUT',
  'PAPER_JAM',
  'COVER_OPEN',
  'CHECK_RIBBON',
  'QUEUE_ERROR',
  'DRIVER_REQUIRED',
  'BUSY',
  'QUEUE_BUSY',
  'STOCK_MISMATCH',
  'DEVMODE_READ',
  'DRIVER_CONTEXT',
  'PRINTER_ENUMERATION_FAILED',
]);

export async function checkTscBridgeHealth(
  bridgeUrl = getBridgeUrl(),
): Promise<BridgeHealthResult> {
  const cleanBase = (bridgeUrl || DEFAULT_TSC_BRIDGE_URL).trim().replace(/\/+$/, '');
  const healthController = new AbortController();
  const healthTimer = setTimeout(() => healthController.abort(), PRINTER_HEALTH_TIMEOUT_MS);

  try {
    const healthRes = await fetch(`${cleanBase}/health`, {
      method: 'GET',
      signal: healthController.signal,
    });
    clearTimeout(healthTimer);
    if (!healthRes.ok) {
      return {
        connected: false,
        compatible: false,
        printerReady: false,
        bridgeUrl: cleanBase,
        printers: [],
        recommendedPrinter: null,
        errorCode: 'BRIDGE_UNREACHABLE',
        errorMessage: formatPrinterBridgeError(
          'BRIDGE_UNREACHABLE',
          `Local bridge responded with HTTP ${healthRes.status}. ${formatPrinterBridgeError('BRIDGE_UNREACHABLE')}`,
        ),
      };
    }

    const healthData = await healthRes.json().catch(() => null);
    if (!isPlainRecord(healthData)) {
      return {
        connected: false,
        compatible: false,
        printerReady: false,
        bridgeUrl: cleanBase,
        printers: [],
        recommendedPrinter: null,
        errorCode: 'MALFORMED_RESPONSE',
        errorMessage: formatPrinterBridgeError('MALFORMED_RESPONSE'),
      };
    }

    const bridgeVersion = typeof healthData.version === 'string' ? healthData.version : undefined;
    const isDryRunBridge = healthData.dryRun === true;
    const hasServiceMode =
      healthData.desktop === true &&
      (healthData.installed === true || healthData.portable === true);
    const isCompatibleHealth =
      healthData.ok === true &&
      healthData.service === REQUIRED_BRIDGE_SERVICE &&
      Boolean(bridgeVersion && SUPPORTED_BRIDGE_VERSIONS.has(bridgeVersion)) &&
      hasServiceMode &&
      healthData.printMode === 'windows-driver' &&
      healthData.settingsSource === 'active-windows-profile' &&
      healthData.platform === 'win32' &&
      healthData.dryRun === false;

    if (isDryRunBridge && healthData.service === REQUIRED_BRIDGE_SERVICE) {
      return {
        connected: false,
        compatible: false,
        printerReady: false,
        bridgeUrl: cleanBase,
        version: bridgeVersion,
        desktop: healthData.desktop === true,
        portable: healthData.portable === true,
        installed: healthData.installed === true,
        printMode: typeof healthData.printMode === 'string' ? healthData.printMode : undefined,
        settingsSource:
          typeof healthData.settingsSource === 'string' ? healthData.settingsSource : undefined,
        platform: typeof healthData.platform === 'string' ? healthData.platform : undefined,
        dryRun: true,
        printers: [],
        recommendedPrinter: null,
        errorCode: 'DRY_RUN_BRIDGE',
        errorMessage: formatPrinterBridgeError('DRY_RUN_BRIDGE'),
      };
    }

    if (!isCompatibleHealth) {
      const detail = `Printing Service Update Required — Service on ${cleanBase} reported incompatible capabilities (version=${String(healthData.version ?? 'unknown')}, printMode=${String(healthData.printMode ?? 'unknown')}). Close it and install GrowFast Printer Setup ${REQUIRED_BRIDGE_VERSION}.`;
      return {
        connected: false,
        compatible: false,
        printerReady: false,
        bridgeUrl: cleanBase,
        version: bridgeVersion,
        desktop: healthData.desktop === true,
        portable: healthData.portable === true,
        installed: healthData.installed === true,
        printMode: typeof healthData.printMode === 'string' ? healthData.printMode : undefined,
        settingsSource:
          typeof healthData.settingsSource === 'string' ? healthData.settingsSource : undefined,
        platform: typeof healthData.platform === 'string' ? healthData.platform : undefined,
        dryRun: typeof healthData.dryRun === 'boolean' ? healthData.dryRun : undefined,
        printers: [],
        recommendedPrinter: null,
        errorCode: 'INCOMPATIBLE_BRIDGE',
        errorMessage: formatPrinterBridgeError('INCOMPATIBLE_BRIDGE', detail),
      };
    }

    const printersController = new AbortController();
    const printersTimer = setTimeout(
      () => printersController.abort(),
      PRINTER_DISCOVERY_TIMEOUT_MS,
    );
    let printersRes: Response;
    try {
      printersRes = await fetch(`${cleanBase}/printers`, {
        method: 'GET',
        signal: printersController.signal,
      });
    } finally {
      clearTimeout(printersTimer);
    }

    if (!printersRes.ok) {
      const errData = await printersRes.json().catch(() => null);
      const errCode =
        isPlainRecord(errData) && typeof errData.errorCode === 'string'
          ? errData.errorCode
          : 'QUEUE_ERROR';
      return {
        connected: true,
        compatible: true,
        printerReady: false,
        bridgeUrl: cleanBase,
        version: bridgeVersion,
        desktop: true,
        portable: true,
        printMode: 'windows-driver',
        settingsSource: 'active-windows-profile',
        platform: 'win32',
        dryRun: false,
        printers: [],
        recommendedPrinter: null,
        targetPrinter: null,
        errorCode: errCode,
        errorMessage: formatPrinterBridgeError(
          errCode,
          (isPlainRecord(errData) ? errData.message : undefined) ||
            'Bridge is running, but Windows printer readiness could not be inspected.',
        ),
      };
    }

    const printersData = await printersRes.json().catch(() => null);
    if (
      !isPlainRecord(printersData) ||
      printersData.ok !== true ||
      !Array.isArray(printersData.printers)
    ) {
      return {
        connected: true,
        compatible: true,
        printerReady: false,
        bridgeUrl: cleanBase,
        version: bridgeVersion,
        desktop: true,
        portable: true,
        printMode: 'windows-driver',
        settingsSource: 'active-windows-profile',
        platform: 'win32',
        dryRun: false,
        printers: [],
        recommendedPrinter: null,
        targetPrinter: null,
        errorCode: 'MALFORMED_RESPONSE',
        errorMessage: formatPrinterBridgeError('MALFORMED_RESPONSE'),
      };
    }

    const printers: InstalledPrinterInfo[] = printersData.printers;
    const driverInstalled = printersData.driverInstalled === true;

    const tscNonVirtual = printers.filter(
      (p) =>
        isPlainRecord(p) &&
        p.isVirtual !== true &&
        p.isTsc === true &&
        /\bte[- ]?244\b/i.test(`${p.name || ''} ${p.driverName || ''}`),
    );
    const compatibleUsbPrinters = tscNonVirtual.filter(isCompatibleUsbTscPrinter);
    const prefs = getWorkstationPrinterPrefs();
    const savedName = typeof prefs.printerName === 'string' ? prefs.printerName.trim() : '';
    const bridgeSuggestedName =
      typeof printersData.recommendedPrinter === 'string'
        ? printersData.recommendedPrinter.trim()
        : '';

    let targetPrinter: InstalledPrinterInfo | null = null;
    let derivedErrorCode: string | undefined;
    let derivedErrorMessage: string | undefined;
    let selectionRequired = false;

    if (!driverInstalled) {
      derivedErrorCode = 'DRIVER_REQUIRED';
      derivedErrorMessage = formatPrinterBridgeError('DRIVER_REQUIRED');
    } else if (tscNonVirtual.length === 0) {
      derivedErrorCode = 'PRINTER_NOT_FOUND';
      derivedErrorMessage = formatPrinterBridgeError('PRINTER_NOT_FOUND');
    } else if (compatibleUsbPrinters.length === 0) {
      // Found TE244 queue(s) bound to non-USB ports (e.g. FILE:, LPT1:, WSD)
      const firstPort = String(tscNonVirtual[0].portName || '').trim();
      derivedErrorCode = 'WRONG_QUEUE';
      derivedErrorMessage = formatPrinterBridgeError(
        'WRONG_QUEUE',
        `Expected a compatible TSC TE244 on a USB port (found "${firstPort || 'unknown'}"). Leave Windows printer settings unchanged and verify USB connection.`,
      );
    } else {
      // Resolution order preserving strict no-silent-switch semantics:
      // 1. Saved workstation selection (if present and not default placeholder or explicitly chosen)
      // 2. Bridge-recommended selection when exactly 1 or tray-pinned matches
      // 3. Automatic single-printer match when 1 compatible USB printer exists
      // 4. Multiple compatible printers -> require explicit workstation selection
      const savedMatch = savedName
        ? compatibleUsbPrinters.find((p) => p.name.trim().toLowerCase() === savedName.toLowerCase())
        : undefined;
      const bridgeMatch = bridgeSuggestedName
        ? compatibleUsbPrinters.find(
            (p) => p.name.trim().toLowerCase() === bridgeSuggestedName.toLowerCase(),
          )
        : undefined;

      if (savedMatch) {
        targetPrinter = savedMatch;
      } else if (
        savedName &&
        savedName.toLowerCase() !== REQUIRED_PRINTER_NAME.toLowerCase() &&
        !bridgeMatch
      ) {
        selectionRequired = true;
        derivedErrorCode = 'PRINTER_SELECTION_REQUIRED';
        derivedErrorMessage = formatPrinterBridgeError(
          'PRINTER_SELECTION_REQUIRED',
          `Saved counter printer "${savedName}" is unavailable. Confirm which compatible TSC TE244 printer to use before printing.`,
        );
      } else if (bridgeMatch) {
        targetPrinter = bridgeMatch;
      } else if (compatibleUsbPrinters.length === 1) {
        targetPrinter = compatibleUsbPrinters[0];
      } else {
        selectionRequired = true;
        derivedErrorCode = 'PRINTER_SELECTION_REQUIRED';
        derivedErrorMessage = formatPrinterBridgeError(
          'PRINTER_SELECTION_REQUIRED',
          `Multiple compatible USB TSC TE244 printers detected (${compatibleUsbPrinters.map((p) => `${p.name} on ${p.portName}`).join(', ')}). Select your counter printer before printing.`,
        );
      }
    }

    if (targetPrinter) {
      const port = String(targetPrinter.portName || '')
        .trim()
        .toUpperCase();
      const hasValidQueueNumbers =
        typeof targetPrinter.queueStatus === 'number' &&
        Number.isFinite(targetPrinter.queueStatus) &&
        typeof targetPrinter.queuedJobs === 'number' &&
        Number.isFinite(targetPrinter.queuedJobs);

      if (targetPrinter.isVirtual === true || targetPrinter.isTsc !== true) {
        derivedErrorCode = 'WRONG_QUEUE';
        derivedErrorMessage = formatPrinterBridgeError('WRONG_QUEUE');
      } else if (!isValidUsbPort(port)) {
        derivedErrorCode = 'WRONG_QUEUE';
        derivedErrorMessage = formatPrinterBridgeError(
          'WRONG_QUEUE',
          `Expected compatible TSC TE244 on a USB port (found ${port || 'unknown'}). Leave Windows printer settings unchanged and verify USB connection.`,
        );
      } else if (targetPrinter.isOnline !== true) {
        derivedErrorCode = targetPrinter.errorCode || 'PRINTER_OFFLINE';
        derivedErrorMessage = formatPrinterBridgeError(
          derivedErrorCode,
          targetPrinter.statusMessage,
        );
      } else if (targetPrinter.errorCode) {
        derivedErrorCode = targetPrinter.errorCode;
        derivedErrorMessage = formatPrinterBridgeError(
          derivedErrorCode,
          targetPrinter.statusMessage,
        );
      } else if (!hasValidQueueNumbers) {
        derivedErrorCode = 'STATUS_UNKNOWN';
        derivedErrorMessage = formatPrinterBridgeError(
          'STATUS_UNKNOWN',
          'Incomplete or stale Windows queue status reported. Click Refresh before printing.',
        );
      } else if (targetPrinter.queueStatus !== 0 || targetPrinter.queuedJobs !== 0) {
        derivedErrorCode = 'QUEUE_BUSY';
        derivedErrorMessage = formatPrinterBridgeError(
          'QUEUE_BUSY',
          `Printer Busy — Pending Windows queue activity (queueStatus=${targetPrinter.queueStatus}, queuedJobs=${targetPrinter.queuedJobs}). Check the queue before printing.`,
        );
      } else if (targetPrinter.isReady !== true) {
        derivedErrorCode = 'STATUS_UNKNOWN';
        derivedErrorMessage = formatPrinterBridgeError(
          'STATUS_UNKNOWN',
          targetPrinter.statusMessage,
        );
      }
    }

    const printerReady = !derivedErrorCode && Boolean(targetPrinter);

    return {
      connected: true,
      compatible: true,
      printerReady,
      updateRecommended: bridgeVersion === '2.1.0-rc.3',
      selectionRequired,
      bridgeUrl: cleanBase,
      version: bridgeVersion,
      desktop: healthData.desktop === true,
      portable: healthData.portable === true,
      installed: healthData.installed === true,
      printMode: 'windows-driver',
      settingsSource: 'active-windows-profile',
      platform: 'win32',
      dryRun: false,
      driverInstalled,
      printers,
      recommendedPrinter: printerReady && targetPrinter ? targetPrinter.name : null,
      targetPrinter,
      ...(derivedErrorCode
        ? {
            errorCode: derivedErrorCode,
            errorMessage: derivedErrorMessage,
          }
        : {}),
    };
  } catch (err: unknown) {
    const errorCode = classifyNetworkPermissionError(err);
    return {
      connected: false,
      compatible: undefined,
      printerReady: false,
      bridgeUrl: cleanBase,
      printers: [],
      recommendedPrinter: null,
      targetPrinter: null,
      errorCode,
      errorMessage: formatPrinterBridgeError(errorCode),
    };
  } finally {
    clearTimeout(healthTimer);
  }
}

interface PreparedDriverRequest {
  jobId: string;
  printerName: string;
  tagCount: number;
  bodyObj: Record<string, unknown>;
  bodyJson: string;
  renderingMode: 'tspl-bitmap-203dpi' | 'tspl-calibration';
}

function prepareDriverRequest(params: {
  tags: PhysicalTagData[];
  isCalibration?: boolean;
  design?: TagDesignConfig | null;
  settingsOverride?: Partial<TagPrinterSettings> | null;
  jobId?: string;
}): PreparedDriverRequest {
  const { tags, isCalibration = false, design, settingsOverride } = params;
  const activeDesign = design || GROWFAST_REFERENCE_TAG_DESIGN;
  const settings = resolveEffectivePrinterSettings(activeDesign, settingsOverride);
  const targetPrinterName = settings.printerName?.trim() || REQUIRED_PRINTER_NAME;

  if (settings.widthMm !== 40 || settings.heightMm !== 40) {
    throw new TscPrintError(
      formatPrinterBridgeError(
        'LABEL_PROFILE',
        `Windows driver mode requires 40 × 40 mm labels (configured ${settings.widthMm} × ${settings.heightMm} mm).`,
      ),
      'LABEL_PROFILE',
      false,
    );
  }
  if (settings.orientation !== '0') {
    throw new TscPrintError(
      formatPrinterBridgeError(
        'LABEL_PROFILE',
        'Windows driver mode requires Orientation 0° (Portrait).',
      ),
      'LABEL_PROFILE',
      false,
    );
  }
  if (settings.copies !== 1) {
    throw new TscPrintError(
      formatPrinterBridgeError(
        'LABEL_PROFILE',
        'Windows driver mode requires 1 copy per deliberate submission.',
      ),
      'LABEL_PROFILE',
      false,
    );
  }

  let bodyObj: Record<string, unknown>;
  let tagCount: number;
  let renderingMode: 'tspl-bitmap-203dpi' | 'tspl-calibration';
  const jobId =
    params.jobId && /^[a-zA-Z0-9_.:-]{1,128}$/.test(params.jobId)
      ? params.jobId
      : generateNonPiiJobId();

  if (isCalibration) {
    tagCount = 1;
    renderingMode = 'tspl-calibration';
    const rawTspl = buildTsplCalibrationCommands(settings);
    bodyObj = {
      printerName: targetPrinterName,
      jobId,
      tagCount: 1,
      copies: 1,
      rawTspl,
    };
  } else {
    if (!tags || tags.length === 0) {
      throw new TscPrintError('No garment tags selected for printing.', 'EMPTY_TAGS', false);
    }
    const activeTags = tags.filter((t) => !t.isCancelled);
    if (activeTags.length === 0) {
      throw new TscPrintError(
        'All selected garment tags are cancelled and cannot be printed.',
        'CANCELLED_ONLY',
        false,
      );
    }

    const unsupportedFields = findUnsupportedRasterFields(activeDesign);
    if (unsupportedFields.length > 0) {
      throw new TscPrintError(
        formatPrinterBridgeError(
          'UNSUPPORTED_LAYOUT',
          `Cannot print layout faithfully: fields (${unsupportedFields.join(', ')}) are not supported by the 40×40 mm 203-DPI bitmap renderer.`,
        ),
        'UNSUPPORTED_LAYOUT',
        false,
      );
    }

    const raster = renderTagsToTsplBinary(activeTags, activeDesign, settings);
    if (!raster || !raster.rawTsplBase64 || raster.widthDots !== 320 || raster.heightDots !== 320) {
      throw new TscPrintError(
        formatPrinterBridgeError('RASTER_UNAVAILABLE'),
        'RASTER_UNAVAILABLE',
        false,
      );
    }

    tagCount = activeTags.length;
    renderingMode = 'tspl-bitmap-203dpi';
    bodyObj = {
      printerName: targetPrinterName,
      jobId,
      tagCount,
      copies: 1,
      rawTsplBase64: raster.rawTsplBase64,
    };
  }

  const bodyJson = JSON.stringify(bodyObj);
  const bodyBytes = new TextEncoder().encode(bodyJson).length;
  if (bodyBytes >= MAX_PRINT_PAYLOAD_BYTES) {
    throw new TscPrintError(
      formatPrinterBridgeError('PAYLOAD_TOO_LARGE'),
      'PAYLOAD_TOO_LARGE',
      false,
    );
  }

  return {
    jobId,
    printerName: targetPrinterName,
    tagCount,
    bodyObj,
    bodyJson,
    renderingMode,
  };
}

function buildSubmissionSummary(res: {
  deduplicated?: boolean;
  spoolJobId: number;
  tagCount: number;
  printerName: string;
}): string {
  if (res.deduplicated) {
    return `Submitted to Windows — Verify Labels (Spool ID #${res.spoolJobId}, deduplicated response — no new submission for ${res.tagCount} tag(s) on ${res.printerName}).`;
  }
  return `Submitted to Windows — Verify Labels (Spool ID #${res.spoolJobId}, ${res.tagCount} tag(s) for ${res.printerName}).`;
}

/**
 * Core single-flight submission entrypoint for GrowFast Printing Service v2.1.0.
 * - Acquires synchronous module lock before any await to stop double-clicks/cross-view collisions.
 * - Blocks all submissions whenever any unresolved uncertain job awaits operator reconciliation.
 * - Verifies /health and /printers immediately before POST /print/tspl.
 * - Dispatches exactly ONE POST per deliberate action with ZERO automatic retries.
 */
async function executeDriverSubmission(params: {
  tags: PhysicalTagData[];
  isCalibration?: boolean;
  design?: TagDesignConfig | null;
  settingsOverride?: Partial<TagPrinterSettings> | null;
  bridgeUrl?: string;
  jobId?: string;
}): Promise<TsplPrintResponse> {
  if (activeSubmissionLock) {
    throw new TscPrintError(formatPrinterBridgeError('BUSY'), 'BUSY', false);
  }

  const unresolved = getUnresolvedPrintJobs();
  if (unresolved.length > 0) {
    throw new TscPrintError(
      formatPrinterBridgeError(
        'SUBMISSION_UNCERTAIN',
        `Previous submission ${unresolved[unresolved.length - 1].jobId} has an uncertain outcome. Check the Windows TSC TE244 queue and physical labels, then clear the hold before submitting again.`,
      ),
      'SUBMISSION_UNCERTAIN',
      true,
    );
  }

  const prepared = prepareDriverRequest(params);
  const targetUrl = (params.bridgeUrl || getBridgeUrl()).trim().replace(/\/+$/, '');

  // Acquire synchronous single-flight lock BEFORE the first await
  activeSubmissionLock = true;
  notifyPrintStateChanged();

  try {
    const preflight = await checkTscBridgeHealth(targetUrl);
    if (!preflight.connected || !preflight.compatible || !preflight.printerReady) {
      throw new TscPrintError(
        preflight.errorMessage ||
          formatPrinterBridgeError(preflight.errorCode || 'BRIDGE_UNREACHABLE'),
        preflight.errorCode || 'BRIDGE_UNREACHABLE',
        false,
      );
    }

    const resolvedPrinterName = preflight.targetPrinter?.name || prepared.printerName;
    const finalBodyJson =
      resolvedPrinterName === prepared.printerName
        ? prepared.bodyJson
        : JSON.stringify({ ...prepared.bodyObj, printerName: resolvedPrinterName });

    if (new TextEncoder().encode(finalBodyJson).length >= MAX_PRINT_PAYLOAD_BYTES) {
      throw new TscPrintError(
        formatPrinterBridgeError('PAYLOAD_TOO_LARGE'),
        'PAYLOAD_TOO_LARGE',
        false,
      );
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PRINTER_PRINT_TIMEOUT_MS);

    let res: Response;
    try {
      res = await fetch(`${targetUrl}/print/tspl`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: finalBodyJson,
      });
    } catch (err: unknown) {
      const errCode =
        (err as { name?: string } | null)?.name === 'AbortError'
          ? 'BRIDGE_TIMEOUT'
          : 'SUBMISSION_UNCERTAIN';
      recordUnresolvedPrintJob({
        jobId: prepared.jobId,
        printerName: resolvedPrinterName,
        tagCount: prepared.tagCount,
        createdAt: new Date().toISOString(),
        errorCode: errCode,
      });
      throw new TscPrintError(
        formatPrinterBridgeError(
          errCode,
          `Connection interrupted or timed out after sending job ${prepared.jobId}. Check the Windows TSC TE244 queue and physical labels before retrying.`,
        ),
        errCode,
        true,
      );
    } finally {
      clearTimeout(timer);
    }

    let rawData: unknown;
    try {
      rawData = await res.json();
    } catch {
      recordUnresolvedPrintJob({
        jobId: prepared.jobId,
        printerName: resolvedPrinterName,
        tagCount: prepared.tagCount,
        createdAt: new Date().toISOString(),
        errorCode: 'MALFORMED_RESPONSE',
      });
      throw new TscPrintError(
        formatPrinterBridgeError('MALFORMED_RESPONSE'),
        'MALFORMED_RESPONSE',
        true,
      );
    }

    if (!isPlainRecord(rawData)) {
      recordUnresolvedPrintJob({
        jobId: prepared.jobId,
        printerName: resolvedPrinterName,
        tagCount: prepared.tagCount,
        createdAt: new Date().toISOString(),
        errorCode: 'MALFORMED_RESPONSE',
      });
      throw new TscPrintError(
        formatPrinterBridgeError('MALFORMED_RESPONSE'),
        'MALFORMED_RESPONSE',
        true,
      );
    }

    if (!res.ok || rawData.ok !== true) {
      const code =
        typeof rawData.errorCode === 'string'
          ? rawData.errorCode
          : res.status === 409
            ? 'BUSY'
            : 'SUBMISSION_UNCERTAIN';

      const isConfirmedPreSpool =
        PRE_SPOOL_CONFIRMED_CODES.has(code) && rawData.uncertainOutcome !== true;

      if (!isConfirmedPreSpool) {
        recordUnresolvedPrintJob({
          jobId: prepared.jobId,
          printerName: resolvedPrinterName,
          tagCount: prepared.tagCount,
          createdAt: new Date().toISOString(),
          errorCode: code,
        });
      }

      throw new TscPrintError(
        formatPrinterBridgeError(
          code,
          typeof rawData.message === 'string' ? rawData.message : null,
        ),
        code,
        !isConfirmedPreSpool,
      );
    }

    if (rawData.dryRun === true) {
      throw new TscPrintError(formatPrinterBridgeError('DRY_RUN_BRIDGE'), 'DRY_RUN_BRIDGE', false);
    }

    const spoolJobId = rawData.spoolJobId;
    const validResponse =
      rawData.submitted === true &&
      typeof spoolJobId === 'number' &&
      Number.isInteger(spoolJobId) &&
      spoolJobId > 0 &&
      rawData.printMode === 'windows-driver' &&
      rawData.dryRun === false &&
      rawData.jobId === prepared.jobId &&
      typeof rawData.printerName === 'string' &&
      rawData.printerName.trim().toLowerCase() === resolvedPrinterName.toLowerCase() &&
      rawData.tagCount === prepared.tagCount;

    if (!validResponse) {
      recordUnresolvedPrintJob({
        jobId: prepared.jobId,
        printerName: resolvedPrinterName,
        tagCount: prepared.tagCount,
        createdAt: new Date().toISOString(),
        errorCode: 'MALFORMED_RESPONSE',
      });
      throw new TscPrintError(
        formatPrinterBridgeError('MALFORMED_RESPONSE'),
        'MALFORMED_RESPONSE',
        true,
      );
    }

    const deduplicated = rawData.deduplicated === true;
    const summaryMessage = buildSubmissionSummary({
      deduplicated,
      spoolJobId,
      tagCount: prepared.tagCount,
      printerName: rawData.printerName,
    });

    return {
      ok: true,
      printed: Boolean(rawData.printed),
      submitted: true,
      printMode: 'windows-driver',
      printerAccepted: null,
      physicalOutputVerified: false,
      printerName: rawData.printerName,
      jobId: prepared.jobId,
      spoolJobId,
      tagCount: prepared.tagCount,
      dryRun: false,
      deduplicated,
      submittedAt: typeof rawData.submittedAt === 'string' ? rawData.submittedAt : undefined,
      renderingMode: prepared.renderingMode,
      summaryMessage,
    };
  } finally {
    activeSubmissionLock = false;
    notifyPrintStateChanged();
  }
}

export async function printTagsDirectToTscBridge(params: {
  tags: PhysicalTagData[];
  isCalibration?: boolean;
  design?: TagDesignConfig | null;
  settingsOverride?: Partial<TagPrinterSettings> | null;
  bridgeUrl?: string;
  jobId?: string;
}): Promise<TsplPrintResponse> {
  return executeDriverSubmission(params);
}

/**
 * Submits all selected active garments in FIFO order as ONE immutable multi-page
 * Windows-driver job (`1 POST /print/tspl`). Never emits N requests or automatic retries.
 */
export async function printTagsBatchToTscBridge(params: {
  tags: PhysicalTagData[];
  isCalibration?: boolean;
  design?: TagDesignConfig | null;
  settingsOverride?: Partial<TagPrinterSettings> | null;
  bridgeUrl?: string;
  jobId?: string;
}): Promise<BatchPrintResult> {
  try {
    const res = await executeDriverSubmission(params);
    return {
      ok: true,
      partialSuccess: false,
      submitted: true,
      deduplicated: res.deduplicated,
      printerName: res.printerName,
      jobId: res.jobId,
      spoolJobId: res.spoolJobId,
      tagCount: res.tagCount,
      totalTags: res.tagCount,
      succeededCount: res.tagCount,
      failedCount: 0,
      skippedCount: 0,
      printMode: res.printMode,
      dryRun: false,
      physicalOutputVerified: false,
      summaryMessage: res.summaryMessage,
    };
  } catch (err: unknown) {
    const errCode = err instanceof TscPrintError ? err.errorCode : 'SUBMISSION_UNCERTAIN';
    const errMsg =
      err instanceof Error && err.message ? err.message : formatPrinterBridgeError(errCode);
    const uncertain = err instanceof TscPrintError ? err.uncertainOutcome : true;
    const activeCount = params.isCalibration
      ? 1
      : (params.tags || []).filter((t) => !t.isCancelled).length;

    return {
      ok: false,
      partialSuccess: false,
      submitted: false,
      printerName: REQUIRED_PRINTER_NAME,
      jobId: '',
      tagCount: activeCount,
      totalTags: activeCount,
      succeededCount: 0,
      failedCount: activeCount,
      skippedCount: 0,
      firstErrorCode: errCode,
      firstErrorMessage: errMsg,
      uncertainOutcome: uncertain,
      summaryMessage: errMsg,
    };
  }
}
