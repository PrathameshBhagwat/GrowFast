import {
  DEFAULT_TAG_DESIGN,
  DEFAULT_TAG_PRINTER_SETTINGS,
  GROWFAST_REFERENCE_TAG_DESIGN,
  formatGarmentSequence,
  formatGarmentTagLine,
  formatPieceNumber,
  formatShopName,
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
import { renderTagsToTsplBinary } from '../utils/tag-raster';

const BRIDGE_URL_STORAGE_KEY = 'growfast_tsc_bridge_url';
const WORKSTATION_PRINTER_PREFS_KEY = 'growfast_tsc_workstation_prefs';
export const WORKSTATION_PREFS_CHANGED_EVENT = 'growfast:workstation-printer-prefs-changed';
export const DEFAULT_TSC_BRIDGE_URL = 'http://127.0.0.1:17440';
export const PRINTER_SETUP_VERSION = '2.0.0';
export const PRINTER_SETUP_INSTALLER_FILENAME = 'GrowFast-Printer-Setup.exe';
export const PRINTER_HEALTH_TIMEOUT_MS = 3000;
export const PRINTER_DISCOVERY_TIMEOUT_MS = 15000;
export const PRINTER_PRINT_TIMEOUT_MS = 15000;
const KNOWN_PRIVATE_DRIVE_FILE_ID = '11hW8ui6HUsOP3HMgN1EIgnfvnT2DvNdH';

/**
 * Resolves the configured public HTTPS download URL for GrowFast-Printer-Setup.exe (v2.0.0).
 * Rejects empty values, non-HTTPS URLs, and known private Google Drive links.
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
    if (trimmed.includes(KNOWN_PRIVATE_DRIVE_FILE_ID)) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Maps Print Bridge v2.0.0 response error codes and connectivity failures into
 * clear, actionable guidance for counter operators.
 */
export function formatPrinterBridgeError(
  errorCode?: string | null,
  fallbackMessage?: string | null,
): string {
  switch (errorCode) {
    case 'DRIVER_REQUIRED':
      return 'TSC TE244 Windows driver is required. Install the official Seagull Scientific TSC TE244 driver, verify the "TSC TE244" printer queue exists in Windows Printers, then click Refresh.';
    case 'CHECK_RIBBON':
      return 'Thermal transfer ribbon issue detected. Inspect the TSC TE244 ribbon installation (verify ribbon is loaded and not torn/empty), close the cover, and retry.';
    case 'QUEUE_ERROR':
      return 'Windows print queue error detected. Open Windows Printers -> TSC TE244 queue, clear paused or blocked jobs, verify paper and ribbon, then retry.';
    case 'PRINTER_OFFLINE':
    case 'PRINTER_NOT_FOUND':
      return 'USB printer is unavailable or offline. Connect the TSC TE244 USB cable, power it on, verify it is installed in Windows, and click Refresh.';
    case 'PAPER_OUT':
      return 'Printer paper/labels out. Load a 40x40 mm label roll into the TSC TE244, close the cover, and retry.';
    case 'PAPER_JAM':
      return 'Label jam detected in TSC TE244. Clear the jammed label, realign the roll, and retry.';
    case 'COVER_OPEN':
      return 'TSC TE244 top cover is open. Close the cover firmly until it latches, then retry.';
    case 'STATUS_UNKNOWN':
      return 'Windows cannot confirm TSC TE244 readiness. Check printer power, USB cable, and Windows print queue.';
    case 'BRIDGE_TIMEOUT':
      return 'Printer check timed out after 15 seconds. Slower PCs may need a moment; verify GrowFastPrintBridge is running in Task Scheduler and click Refresh.';
    case 'BRIDGE_UNREACHABLE':
      return 'GrowFast PrintBridge is not running on 127.0.0.1:17440. Start or restart GrowFastPrintBridge in Windows Task Scheduler (or sign out and back in), then click Refresh.';
    case 'BUSY':
      return 'Print Bridge is busy processing active jobs. Check physical labels before retrying.';
    case 'ORIGIN_NOT_ALLOWED':
    case 'ORIGIN_OR_TYPE_REQUIRED':
      return 'This site origin is not permitted by the installed Print Bridge. Installed v2.0.0 Print Bridge accepts requests from https://app.superdrycleaning.com.';
    default:
      return (
        fallbackMessage?.trim() ||
        'Direct TSC TE244 printing failed. Verify GrowFast PrintBridge and printer connection.'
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
  isReady: boolean;
  errorCode: string | null;
  statusMessage: string;
  isTsc: boolean;
  isVirtual: boolean;
}

export interface BridgeHealthResult {
  connected: boolean;
  bridgeUrl: string;
  version?: string;
  driverInstalled?: boolean;
  printers: InstalledPrinterInfo[];
  recommendedPrinter: string | null;
  errorCode?: string;
  errorMessage?: string;
}

export interface TsplPrintResponse {
  ok: boolean;
  printed: boolean;
  printerName: string;
  jobId: string;
  spoolJobId?: number;
  tagCount: number;
  deduplicated?: boolean;
  printedAt?: string;
  renderingMode?: 'tspl-bitmap-203dpi' | 'tspl-text';
}

export class TscPrintError extends Error {
  public readonly errorCode: string;

  constructor(message: string, errorCode = 'PRINT_FAILED') {
    super(message);
    this.name = 'TscPrintError';
    this.errorCode = errorCode;
  }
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
    `TEXT ${pad + 12},${pad + 14},"2",0,1,1,"GROWFAST CALIBRATION"`,
    `TEXT ${pad + 12},${pad + 54},"3",0,1,1,"${settings.widthMm} x ${settings.heightMm} mm"`,
    `TEXT ${pad + 12},${pad + 96},"2",0,1,1,"SCALE 100% | GAP ${settings.gapMm}mm"`,
    `TEXT ${pad + 12},${pad + 134},"2",0,1,1,"GF-CALIB-001 (1/1)"`,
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
          case 'storeHeader':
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
            break;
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
        bridgeUrl: cleanBase,
        printers: [],
        recommendedPrinter: null,
        errorCode: 'BRIDGE_UNREACHABLE',
        errorMessage: `Local TSC Print Bridge responded with HTTP ${healthRes.status}. ${formatPrinterBridgeError('BRIDGE_UNREACHABLE')}`,
      };
    }

    const healthData = await healthRes.json().catch(() => ({}));
    const bridgeVersion = typeof healthData?.version === 'string' ? healthData.version : undefined;

    // PowerShell Win32_Printer CIM enumeration inside v2.0.0 runs with an 8s ceiling;
    // allow 15s on slower counter PCs without retrying or duplicating requests.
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
      const errData = await printersRes.json().catch(() => ({}));
      const errCode = typeof errData?.errorCode === 'string' ? errData.errorCode : 'QUEUE_ERROR';
      return {
        connected: true,
        bridgeUrl: cleanBase,
        version: bridgeVersion,
        printers: [],
        recommendedPrinter: null,
        errorCode: errCode,
        errorMessage: formatPrinterBridgeError(
          errCode,
          errData?.message || 'Bridge is running, but installed printer list could not be read.',
        ),
      };
    }

    const printersData = await printersRes.json();
    const printers: InstalledPrinterInfo[] = Array.isArray(printersData?.printers)
      ? printersData.printers
      : [];
    const driverInstalled =
      typeof printersData?.driverInstalled === 'boolean'
        ? printersData.driverInstalled
        : printers.some((p) => p.isTsc);
    const derivedErrorCode = !driverInstalled
      ? 'DRIVER_REQUIRED'
      : printers.length === 0
        ? 'PRINTER_NOT_FOUND'
        : undefined;

    return {
      connected: true,
      bridgeUrl: cleanBase,
      version: bridgeVersion,
      driverInstalled,
      printers,
      recommendedPrinter: printersData?.recommendedPrinter || null,
      ...(derivedErrorCode
        ? {
            errorCode: derivedErrorCode,
            errorMessage: formatPrinterBridgeError(derivedErrorCode),
          }
        : {}),
    };
  } catch (err: any) {
    const isTimeout = err?.name === 'AbortError';
    const errorCode = isTimeout ? 'BRIDGE_TIMEOUT' : 'BRIDGE_UNREACHABLE';
    return {
      connected: false,
      bridgeUrl: cleanBase,
      printers: [],
      recommendedPrinter: null,
      errorCode,
      errorMessage: isTimeout
        ? formatPrinterBridgeError('BRIDGE_TIMEOUT')
        : `TSC Print Bridge is not running at ${cleanBase}. ${formatPrinterBridgeError('BRIDGE_UNREACHABLE')}`,
    };
  } finally {
    clearTimeout(healthTimer);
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
  const { tags, isCalibration = false, design, settingsOverride, bridgeUrl } = params;
  const settings = resolveEffectivePrinterSettings(design, settingsOverride);
  const targetUrl = (bridgeUrl || getBridgeUrl()).trim().replace(/\/+$/, '');

  const rasterResult = isCalibration ? null : renderTagsToTsplBinary(tags, design, settings);

  const rawTspl = isCalibration
    ? buildTsplCalibrationCommands(settings)
    : rasterResult?.previewCommandsText || buildTsplTagCommands(tags, design, settings);

  const renderingMode: 'tspl-bitmap-203dpi' | 'tspl-text' = rasterResult?.rawTsplBase64
    ? 'tspl-bitmap-203dpi'
    : 'tspl-text';

  const printableCount = isCalibration ? 1 : tags.filter((t) => !t.isCancelled).length;
  const jobId = params.jobId || `gf-tag-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PRINTER_PRINT_TIMEOUT_MS);

  try {
    const res = await fetch(`${targetUrl}/print/tspl`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        printerName: settings.printerName || DEFAULT_TAG_PRINTER_SETTINGS.printerName,
        rawTspl,
        ...(rasterResult?.rawTsplBase64 ? { rawTsplBase64: rasterResult.rawTsplBase64 } : {}),
        jobId,
        jobName: isCalibration ? 'GrowFast Tag Calibration' : 'GrowFast Garment Tags',
        tagCount: printableCount * settings.copies,
        copies: settings.copies,
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.ok || !data?.printed) {
      const code = typeof data?.errorCode === 'string' ? data.errorCode : 'BRIDGE_PRINT_FAILED';
      throw new TscPrintError(formatPrinterBridgeError(code, data?.message), code);
    }

    return {
      ...(data as TsplPrintResponse),
      renderingMode,
    };
  } catch (err: any) {
    if (err instanceof TscPrintError) {
      throw err;
    }
    const isTimeout = err?.name === 'AbortError';
    const errorCode = isTimeout ? 'BRIDGE_TIMEOUT' : 'BRIDGE_UNREACHABLE';
    throw new TscPrintError(
      isTimeout
        ? `Timed out waiting for TSC Print Bridge at ${targetUrl}. Check the TSC TE244 queue before retrying.`
        : `Cannot reach TSC Print Bridge at ${targetUrl}. ${formatPrinterBridgeError('BRIDGE_UNREACHABLE')}`,
      errorCode,
    );
  } finally {
    clearTimeout(timer);
  }
}
