import {
  DEFAULT_TAG_DESIGN,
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
  type TagDesignConfig,
  type TagFieldConfig,
  type TagPrinterSettings,
} from '@growfast/shared-types';
import type { PhysicalTagData } from '../components/PhysicalTag';

export interface TsplBinaryRenderResult {
  rawTsplBase64: string;
  previewCommandsText: string;
  widthDots: number;
  heightDots: number;
  tagCount: number;
}

const SUPPORTED_RASTER_FIELDS = new Set<string>([
  'shopName',
  'storeHeader',
  'orderNumber',
  'bookingNo',
  'customerName',
  'customer',
  'serviceShortcut',
  'garmentCategory',
  'pieceNumber',
  'garmentSequence',
  'process',
  'serviceAndPiece',
  'itemTotal',
  'dueDate',
  'garmentName',
  'tagId',
]);

/**
 * Returns enabled template fields that cannot be rendered into the 203-DPI monochrome bitmap
 * faithfully so callers block submission instead of silently dropping content.
 */
export function findUnsupportedRasterFields(design?: TagDesignConfig | null): string[] {
  const fields = design?.fields || DEFAULT_TAG_DESIGN.fields;
  const unsupported: string[] = [];
  for (const field of fields) {
    if (field.enabled && !SUPPORTED_RASTER_FIELDS.has(field.field)) {
      unsupported.push(field.label || field.field);
    }
  }
  return unsupported;
}

export interface RasterLineSpec {
  text: string;
  fontSizeDots: number;
  minFontSizeDots: number;
  fontWeight: number;
  fontFamily: string;
  align: 'left' | 'center' | 'right';
  allowWrap?: boolean;
}

function concatUint8Arrays(chunks: Uint8Array[]): Uint8Array {
  const totalLen = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function encodeAscii(str: string): Uint8Array {
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    bytes[i] = str.charCodeAt(i) & 0x7f;
  }
  return bytes;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function resolveLineFont(font?: string, fallbackFamily = 'Arial, sans-serif'): string {
  switch (font) {
    case 'Arial Black':
      return '"Arial Black", Arial, sans-serif';
    case 'Calibri':
      return 'Calibri, Arial, sans-serif';
    case 'Courier New':
      return '"Courier New", monospace';
    case 'Arial':
    case 'Inter':
    case 'Roboto':
      return 'Arial, sans-serif';
    default:
      return fallbackFamily;
  }
}

export function buildLinesForTag(
  tag: PhysicalTagData,
  design: TagDesignConfig,
  scaleFactor = 1,
): RasterLineSpec[] {
  const rawFields: TagFieldConfig[] =
    design.fields && design.fields.length > 0
      ? design.fields
      : GROWFAST_REFERENCE_TAG_DESIGN.fields;
  const hasShopHeader = rawFields.some(
    (f) => (f.field === 'shopName' || f.field === 'storeHeader') && f.enabled,
  );
  const fields: TagFieldConfig[] = hasShopHeader
    ? rawFields
    : [
        {
          field: 'shopName',
          label: 'Shop Name',
          enabled: true,
          fontSize: 10,
          alignment: 'center',
          isBold: true,
          isUppercase: true,
        },
        ...rawFields,
      ];

  // Map CSS preview sizes (at ~96 DPI / 151 px per 40 mm) cleanly to 203 DPI dots (320 dots per 40 mm)
  // scaled proportionally for 40x40 mm (1.0x) and 50x50 mm (1.25x) labels.
  const PX_TO_DOTS = (320 / 151) * Math.min(Math.max(scaleFactor, 0.85), 1.5);
  const operationalKeys = new Set(['serviceShortcut', 'garmentCategory', 'pieceNumber']);
  const rows: RasterLineSpec[] = [];

  let i = 0;
  while (i < fields.length) {
    const cfg = fields[i];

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
                customShortcuts: design.serviceShortcuts,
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
          const basePx = primary.fontSize || 11;
          rows.push({
            text: opText.toUpperCase(),
            fontSizeDots: Math.round(basePx * PX_TO_DOTS),
            minFontSizeDots: 12,
            fontWeight: 900,
            fontFamily: resolveLineFont(primary.font, '"Arial Black", Arial, sans-serif'),
            align: primary.alignment || design.align || 'center',
            allowWrap: true,
          });
        }
        i = j;
        continue;
      }
    }

    if (cfg.enabled) {
      const align = cfg.alignment || design.align || 'center';
      const displayOrder = formatTagOrderNumber(tag.orderNumber || tag.tagId || 'ORD-000000');
      const shortcut =
        tag.serviceShortcut ||
        resolveTagServiceCode({
          serviceType: tag.serviceType,
          serviceName: tag.serviceName,
          weight: tag.weight,
          isWeightBased: tag.isWeightBased,
          customShortcuts: design.serviceShortcuts,
        });
      const category = resolveGarmentCategory(tag.garmentCategory, tag.garmentName);
      const piece = tag.pieceNumber || formatPieceNumber(tag.unitNumber, tag.totalPieces);

      switch (cfg.field) {
        case 'shopName':
        case 'storeHeader': {
          const name = formatShopName(tag.shopName || design.shopName, tag.storeName);
          rows.push({
            text: (cfg.isUppercase !== false ? name.toUpperCase() : name).trim(),
            fontSizeDots: Math.round((cfg.fontSize || 10) * PX_TO_DOTS),
            minFontSizeDots: 16,
            fontWeight: 900,
            fontFamily: resolveLineFont(cfg.font, '"Arial Black", Arial, sans-serif'),
            align,
          });
          const branchLabel = resolveTagBranchName(tag.storeId, tag.storeName);
          if (branchLabel) {
            rows.push({
              text: branchLabel,
              fontSizeDots: Math.max(12, Math.round(6.5 * PX_TO_DOTS)),
              minFontSizeDots: 11,
              fontWeight: 600,
              fontFamily: 'Arial, sans-serif',
              align,
            });
          }
          break;
        }
        case 'orderNumber':
        case 'bookingNo': {
          rows.push({
            text: displayOrder.toUpperCase().trim(),
            fontSizeDots: Math.round((cfg.fontSize || 17) * PX_TO_DOTS),
            minFontSizeDots: 20,
            fontWeight: 900,
            fontFamily: resolveLineFont(cfg.font, '"Arial Black", Arial, sans-serif'),
            align,
            allowWrap: true,
          });
          break;
        }
        case 'customerName':
        case 'customer': {
          rows.push({
            text: (tag.customerName || '').trim(),
            fontSizeDots: Math.round((cfg.fontSize || 10.5) * PX_TO_DOTS),
            minFontSizeDots: 11,
            fontWeight: cfg.isBold !== false ? 700 : 500,
            fontFamily: resolveLineFont(cfg.font, 'Arial, sans-serif'),
            align,
            allowWrap: true,
          });
          break;
        }
        case 'serviceShortcut':
          rows.push({
            text: shortcut.toUpperCase(),
            fontSizeDots: Math.round((cfg.fontSize || 12) * PX_TO_DOTS),
            minFontSizeDots: 16,
            fontWeight: 900,
            fontFamily: resolveLineFont(cfg.font, '"Arial Black", Arial, sans-serif'),
            align,
          });
          break;
        case 'garmentCategory':
          rows.push({
            text: category.toUpperCase(),
            fontSizeDots: Math.round((cfg.fontSize || 11) * PX_TO_DOTS),
            minFontSizeDots: 16,
            fontWeight: 900,
            fontFamily: resolveLineFont(cfg.font, '"Arial Black", Arial, sans-serif'),
            align,
          });
          break;
        case 'pieceNumber':
          rows.push({
            text: piece,
            fontSizeDots: Math.round((cfg.fontSize || 11) * PX_TO_DOTS),
            minFontSizeDots: 16,
            fontWeight: 900,
            fontFamily: resolveLineFont(cfg.font, '"Arial Black", Arial, sans-serif'),
            align,
          });
          break;
        case 'garmentSequence':
          rows.push({
            text: formatGarmentSequence(tag.garmentName, tag.unitNumber, tag.totalPieces),
            fontSizeDots: Math.round((cfg.fontSize || 11) * PX_TO_DOTS),
            minFontSizeDots: 16,
            fontWeight: 700,
            fontFamily: resolveLineFont(cfg.font, 'Arial, sans-serif'),
            align,
          });
          break;
        case 'process':
        case 'serviceAndPiece':
          rows.push({
            text: formatGarmentTagLine({
              serviceShortcut: shortcut,
              garmentCategory: category,
              pieceNumber: piece,
            }).toUpperCase(),
            fontSizeDots: Math.round((cfg.fontSize || 11) * PX_TO_DOTS),
            minFontSizeDots: 12,
            fontWeight: 900,
            fontFamily: resolveLineFont(cfg.font, '"Arial Black", Arial, sans-serif'),
            align,
            allowWrap: true,
          });
          break;
        case 'itemTotal':
          rows.push({
            text: tag.itemTotal ? `Total: ${tag.itemTotal}` : `Total: ${tag.totalPieces} Pcs`,
            fontSizeDots: Math.round((cfg.fontSize || 10) * PX_TO_DOTS),
            minFontSizeDots: 16,
            fontWeight: 800,
            fontFamily: resolveLineFont(cfg.font, 'Arial, sans-serif'),
            align,
          });
          break;
        case 'dueDate': {
          const rawDue = tag.dueDate || tag.bookingDate || tag.orderDate;
          if (rawDue) {
            const d = new Date(rawDue);
            const targetDate =
              !isNaN(d.getTime()) &&
              design.preponeWorkshopDueDate &&
              tag.isWorkshop &&
              (design.workshopPreponeDays || 0) > 0
                ? new Date(d.getTime() - (design.workshopPreponeDays || 1) * 86400000)
                : d;
            const formattedDue = formatTagDueDate(targetDate);
            if (formattedDue) {
              rows.push({
                text: `Due: ${formattedDue}`,
                fontSizeDots: Math.round((cfg.fontSize || 12.5) * PX_TO_DOTS),
                minFontSizeDots: 18,
                fontWeight: 800,
                fontFamily: resolveLineFont(cfg.font, 'Arial, sans-serif'),
                align,
              });
            }
          }
          break;
        }
        case 'garmentName':
          rows.push({
            text: (tag.garmentName || '').toUpperCase(),
            fontSizeDots: Math.round((cfg.fontSize || 9) * PX_TO_DOTS),
            minFontSizeDots: 15,
            fontWeight: 700,
            fontFamily: resolveLineFont(cfg.font, 'Arial, sans-serif'),
            align,
          });
          break;
        case 'tagId':
          if (tag.tagId) {
            rows.push({
              text: tag.tagId,
              fontSizeDots: Math.round((cfg.fontSize || 8) * PX_TO_DOTS),
              minFontSizeDots: 14,
              fontWeight: 700,
              fontFamily: resolveLineFont(cfg.font, 'Arial, sans-serif'),
              align,
            });
          }
          break;
      }
    }
    i++;
  }

  return rows.filter((r) => Boolean(r.text));
}

function fitTextLines(
  ctx: CanvasRenderingContext2D,
  spec: RasterLineSpec,
  maxWidth: number,
): { lines: string[]; fontSizeDots: number } {
  let size = spec.fontSizeDots;
  while (size > spec.minFontSizeDots) {
    ctx.font = `${spec.fontWeight} ${size}px ${spec.fontFamily}`;
    if (ctx.measureText(spec.text).width <= maxWidth) {
      return { lines: [spec.text], fontSizeDots: size };
    }
    size -= 1;
  }

  ctx.font = `${spec.fontWeight} ${size}px ${spec.fontFamily}`;
  if (ctx.measureText(spec.text).width <= maxWidth) {
    return { lines: [spec.text], fontSizeDots: size };
  }

  // If allowWrap (e.g. very long Order ID or long customer name), split cleanly across 2 lines without dropping characters
  if (spec.allowWrap && spec.text.length > 8) {
    const mid = Math.ceil(spec.text.length / 2);
    const candidates = [
      spec.text.lastIndexOf(' ', mid + 4),
      spec.text.indexOf(' ', mid),
      spec.text.lastIndexOf('-', mid + 3),
    ].filter((idx) => idx > 2 && idx < spec.text.length - 2);

    let splitAt = mid;
    let skipSpace = false;
    if (candidates.length > 0) {
      candidates.sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid));
      const best = candidates[0];
      if (spec.text[best] === ' ') {
        splitAt = best;
        skipSpace = true;
      } else {
        splitAt = best + 1;
      }
    }

    const part1 = spec.text.slice(0, splitAt).trimEnd();
    const part2 = spec.text.slice(skipSpace ? splitAt + 1 : splitAt).trimStart();

    let wrapSize = size;
    while (wrapSize > 10) {
      ctx.font = `${spec.fontWeight} ${wrapSize}px ${spec.fontFamily}`;
      if (ctx.measureText(part1).width <= maxWidth && ctx.measureText(part2).width <= maxWidth) {
        break;
      }
      wrapSize -= 1;
    }

    return { lines: [part1, part2], fontSizeDots: wrapSize };
  }

  return { lines: [spec.text], fontSizeDots: size };
}

/**
 * Converts RGBA ImageData at native 203 DPI into packed 1-bit TSPL BITMAP bytes.
 * CRITICAL TSPL polarity: 0 = printed black thermal dot, 1 = white / blank.
 */
export function encodeRgbaToTsplBitmapBytes(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  luminanceThreshold = 155,
): Uint8Array {
  const widthBytes = Math.ceil(width / 8);
  const out = new Uint8Array(widthBytes * height);
  out.fill(0xff); // Initialize all dots + unused edge padding bits to 1 (white)

  for (let y = 0; y < height; y++) {
    const rowOutOffset = y * widthBytes;
    const rowInOffset = y * width * 4;
    for (let x = 0; x < width; x++) {
      const idx = rowInOffset + x * 4;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];
      const a = rgba[idx + 3];
      const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
      const isBlackDot = a >= 110 && luminance < luminanceThreshold;
      if (isBlackDot) {
        const byteIdx = rowOutOffset + (x >> 3);
        const bitMask = 1 << (7 - (x & 7));
        out[byteIdx] &= ~bitMask; // Clear bit to 0 for black thermal dot in TSPL
      }
    }
  }

  return out;
}

/**
 * Renders tags at exact 203 DPI (8 dots/mm) into crisp 1-bit monochrome TSPL BITMAP commands.
 * Ensures visual parity with GrowFast preview, true bold typography, and zero anti-aliasing blur.
 * Returns null if Canvas 2D is unavailable (e.g. non-browser jsdom unit tests).
 */
export function renderTagsToTsplBinary(
  tags: PhysicalTagData[],
  design: TagDesignConfig | null | undefined,
  settings: TagPrinterSettings,
): TsplBinaryRenderResult | null {
  if (typeof document === 'undefined') return null;
  const activeTags = tags.filter((t) => !t.isCancelled);
  if (activeTags.length === 0) return null;

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext ? canvas.getContext('2d') : null;
  if (!ctx) return null;

  const activeDesign = design || GROWFAST_REFERENCE_TAG_DESIGN;
  if (findUnsupportedRasterFields(activeDesign).length > 0) {
    return null;
  }

  const DOTS_PER_MM = 8; // 203 DPI
  const widthDots = Math.round(settings.widthMm * DOTS_PER_MM);
  const heightDots = Math.round(settings.heightMm * DOTS_PER_MM);
  const widthBytes = Math.ceil(widthDots / 8);

  canvas.width = widthDots;
  canvas.height = heightDots;
  ctx.imageSmoothingEnabled = false;

  const padX = Math.round((activeDesign.containerPaddingMm?.left ?? 2.0) * DOTS_PER_MM);
  const padRight = Math.round((activeDesign.containerPaddingMm?.right ?? 2.0) * DOTS_PER_MM);
  const padY = Math.round((activeDesign.containerPaddingMm?.top ?? 2.0) * DOTS_PER_MM);
  const padBottom = Math.round((activeDesign.containerPaddingMm?.bottom ?? 2.0) * DOTS_PER_MM);
  const usableWidth = Math.max(80, widthDots - padX - padRight);
  const usableHeight = Math.max(80, heightDots - padY - padBottom);

  const sensorCmd =
    settings.mediaType === 'BlackMark'
      ? `BLINE ${settings.gapMm} mm,0 mm`
      : settings.mediaType === 'Continuous'
        ? 'GAP 0 mm,0 mm'
        : `GAP ${settings.gapMm} mm,0 mm`;
  const ribbonCmd = settings.printMethod === 'DirectThermal' ? 'SET RIBBON OFF' : 'SET RIBBON ON';

  const headerStr = [
    `SIZE ${settings.widthMm} mm,${settings.heightMm} mm`,
    sensorCmd,
    ribbonCmd,
    `DENSITY ${settings.darkness}`,
    `SPEED ${settings.speed}`,
    `DIRECTION ${settings.orientation}`,
    'REFERENCE 0,0',
    'SET TEAR ON',
    '',
  ].join('\r\n');

  const chunks: Uint8Array[] = [encodeAscii(headerStr)];
  const summaryLines: string[] = [headerStr.trim()];

  for (const tag of activeTags) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, widthDots, heightDots);

    const scaleFactor = Math.min(settings.widthMm, settings.heightMm) / 40;
    const rawSpecs = buildLinesForTag(tag, activeDesign, scaleFactor);
    const fitted = rawSpecs.map((spec) => {
      const fit = fitTextLines(ctx, spec, usableWidth);
      return { spec, ...fit };
    });

    const calcTotalHeight = () =>
      fitted.reduce(
        (sum, item) => sum + item.lines.length * Math.round(item.fontSizeDots * 1.12),
        0,
      );

    // Vertically guard against bottom-edge overflow on 40x40 mm and 50x50 mm labels
    let totalTextHeight = calcTotalHeight();
    let safetyCounter = 0;
    while (totalTextHeight > usableHeight && safetyCounter < 40) {
      let reduced = false;
      for (const item of fitted) {
        if (item.fontSizeDots > 10) {
          item.fontSizeDots -= 1;
          reduced = true;
        }
      }
      if (!reduced) break;
      totalTextHeight = calcTotalHeight();
      safetyCounter += 1;
    }

    const extraSpace = Math.max(0, usableHeight - totalTextHeight);
    const rowGap = fitted.length > 1 ? extraSpace / (fitted.length - 1) : 0;

    let cursorY = padY;
    ctx.fillStyle = '#000000';
    ctx.textBaseline = 'top';

    for (let idx = 0; idx < fitted.length; idx++) {
      const item = fitted[idx];
      ctx.font = `${item.spec.fontWeight} ${item.fontSizeDots}px ${item.spec.fontFamily}`;
      ctx.textAlign = item.spec.align;
      const drawX =
        item.spec.align === 'left'
          ? padX
          : item.spec.align === 'right'
            ? widthDots - padX
            : widthDots / 2;

      for (const line of item.lines) {
        ctx.fillText(line, drawX, cursorY);
        cursorY += Math.round(item.fontSizeDots * 1.12);
      }
      if (idx < fitted.length - 1) {
        cursorY += rowGap;
      }
    }

    const imgData = ctx.getImageData(0, 0, widthDots, heightDots);
    const bitmapBytes = encodeRgbaToTsplBitmapBytes(imgData.data, widthDots, heightDots);

    chunks.push(encodeAscii(`CLS\r\nBITMAP 0,0,${widthBytes},${heightDots},0,`));
    chunks.push(bitmapBytes);
    chunks.push(encodeAscii(`\r\nPRINT ${settings.copies},1\r\n`));

    summaryLines.push(
      `CLS | BITMAP 0,0,${widthBytes},${heightDots},0 (${bitmapBytes.length} bytes) | ${rawSpecs.map((r) => r.text).join(' / ')} | PRINT ${settings.copies},1`,
    );
  }

  const combined = concatUint8Arrays(chunks);
  return {
    rawTsplBase64: uint8ToBase64(combined),
    previewCommandsText: summaryLines.join('\n'),
    widthDots,
    heightDots,
    tagCount: activeTags.length,
  };
}
