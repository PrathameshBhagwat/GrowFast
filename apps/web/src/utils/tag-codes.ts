/**
 * Pure TypeScript Barcode (Code 39) & QR Code SVG generators for thermal labels
 * and high-contrast screen/browser print preview without external font dependencies.
 */

// ISO/IEC 16388 Code 39 patterns: 9 elements (bar, space, bar, space, bar, space, bar, space, bar)
// 'n' = narrow (1 unit), 'w' = wide (2.5 units)
const CODE39_TABLE: Record<string, string> = {
  '0': 'nnnwwnwnn',
  '1': 'wnnwnnnnw',
  '2': 'nnwwnnnnw',
  '3': 'wnwwnnnnn',
  '4': 'nnnwwnnnw',
  '5': 'wnnwwnnnn',
  '6': 'nnwwwnnnn',
  '7': 'nnnwnnwnw',
  '8': 'wnnwnnwnn',
  '9': 'nnwwnnwnn',
  A: 'wnnnnwnnw',
  B: 'nnwnnwnnw',
  C: 'wnwnnwnnn',
  D: 'nnnnwwnnw',
  E: 'wnnnwwnnn',
  F: 'nnwnwwnnn',
  G: 'nnnnnwwnw',
  H: 'wnnnnwwnn',
  I: 'nnwnnwwnn',
  J: 'nnnnwwwnn',
  K: 'wnnnnnnww',
  L: 'nnwnnnnww',
  M: 'wnwnnnnwn',
  N: 'nnnnwnnww',
  O: 'wnnnwnnwn',
  P: 'nnwnwnnwn',
  Q: 'nnnnnnwww',
  R: 'wnnnnnwwn',
  S: 'nnwnnnwwn',
  T: 'nnnnwnwwn',
  U: 'wwnnnnnnw',
  V: 'nwwnnnnnw',
  W: 'wwwnnnnnn',
  X: 'nwnnwnnnw',
  Y: 'wwnnwnnnn',
  Z: 'nwwnwnnnn',
  '-': 'nwnnnnwnw',
  '.': 'wwnnnnwnn',
  ' ': 'nwwnnnwnn',
  $: 'nwnwnwnnn',
  '/': 'nwnwnnnwn',
  '+': 'nwnnnwnwn',
  '%': 'nnnwnwnwn',
  '*': 'nwnnwnwnn',
};

export interface Code39SvgData {
  normalizedValue: string;
  viewBoxWidth: number;
  viewBoxHeight: number;
  bars: Array<{ x: number; width: number }>;
}

/**
 * Computes crisp Code 39 SVG bar rectangles for any alphanumeric tag/order ID.
 */
export function buildCode39SvgData(rawValue: string): Code39SvgData {
  const sanitized = String(rawValue || 'GF')
    .toUpperCase()
    .replace(/[^0-9A-Z\-. $/+%]/g, '');
  const payload = sanitized || 'GF';
  const encoded = `*${payload}*`;

  const narrow = 1;
  const wide = 2.5;
  const gap = 1;
  const height = 28;
  const bars: Array<{ x: number; width: number }> = [];

  let x = 2; // left quiet zone
  for (let cIdx = 0; cIdx < encoded.length; cIdx++) {
    const ch = encoded[cIdx];
    const pattern = CODE39_TABLE[ch] || CODE39_TABLE['-'];
    for (let i = 0; i < pattern.length; i++) {
      const w = pattern[i] === 'w' ? wide : narrow;
      if (i % 2 === 0) {
        bars.push({ x, width: w });
      }
      x += w;
    }
    if (cIdx < encoded.length - 1) {
      x += gap;
    }
  }
  x += 2; // right quiet zone

  return {
    normalizedValue: encoded,
    viewBoxWidth: x,
    viewBoxHeight: height,
    bars,
  };
}

// ─── Minimal Spec-Compliant QR Code Generator (Versions 1..4, ECC Level M) ──

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let v = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = v;
    GF_LOG[v] = i;
    v <<= 1;
    if (v & 0x100) v ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function buildRsGenerator(ecLen: number): number[] {
  let poly = [1];
  for (let i = 0; i < ecLen; i++) {
    const factor = [1, GF_EXP[i]];
    const next = new Array(poly.length + 1).fill(0);
    for (let a = 0; a < poly.length; a++) {
      for (let b = 0; b < factor.length; b++) {
        next[a + b] ^= gfMul(poly[a], factor[b]);
      }
    }
    poly = next;
  }
  return poly;
}

function computeRsRemainder(data: number[], ecLen: number): number[] {
  const gen = buildRsGenerator(ecLen);
  const work = [...data, ...new Array(ecLen).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const coeff = work[i];
    if (coeff !== 0) {
      for (let j = 0; j < gen.length; j++) {
        work[i + j] ^= gfMul(gen[j], coeff);
      }
    }
  }
  return work.slice(data.length);
}

interface QrVersionSpec {
  version: number;
  size: number;
  maxBytes: number;
  dataCodewords: number;
  ecPerBlock: number;
  blocks: number;
  alignCoord: number | null;
}

const QR_VERSIONS_M: QrVersionSpec[] = [
  {
    version: 1,
    size: 21,
    maxBytes: 14,
    dataCodewords: 16,
    ecPerBlock: 10,
    blocks: 1,
    alignCoord: null,
  },
  {
    version: 2,
    size: 25,
    maxBytes: 26,
    dataCodewords: 28,
    ecPerBlock: 16,
    blocks: 1,
    alignCoord: 18,
  },
  {
    version: 3,
    size: 29,
    maxBytes: 42,
    dataCodewords: 44,
    ecPerBlock: 26,
    blocks: 1,
    alignCoord: 22,
  },
  {
    version: 4,
    size: 33,
    maxBytes: 62,
    dataCodewords: 64,
    ecPerBlock: 18,
    blocks: 2,
    alignCoord: 26,
  },
];

// Format info strings for Level M (00), masks 0..7 (ISO 18004 Annex C + 0x5412 XOR mask)
const FORMAT_INFO_M = [0x5412, 0x5125, 0x5e7c, 0x5b4b, 0x45f9, 0x40ce, 0x4f97, 0x4aa0];

function encodeByteCodewords(bytes: number[], spec: QrVersionSpec): number[] {
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >> i) & 1);
    }
  };

  const clipped = bytes.slice(0, spec.maxBytes);
  pushBits(0b0100, 4); // Byte mode indicator
  pushBits(clipped.length, 8);
  for (const b of clipped) {
    pushBits(b & 0xff, 8);
  }

  const maxBits = spec.dataCodewords * 8;
  const termLen = Math.min(4, maxBits - bits.length);
  pushBits(0, termLen);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let cw = 0;
    for (let j = 0; j < 8; j++) cw = (cw << 1) | bits[i + j];
    codewords.push(cw);
  }

  let padToggle = 0;
  while (codewords.length < spec.dataCodewords) {
    codewords.push(padToggle % 2 === 0 ? 0xec : 0x11);
    padToggle++;
  }

  if (spec.blocks === 1) {
    const ec = computeRsRemainder(codewords, spec.ecPerBlock);
    return [...codewords, ...ec];
  }

  // Interleave multi-block (V4-M: 2 equal blocks of 32 data + 18 EC)
  const blockSize = Math.floor(spec.dataCodewords / spec.blocks);
  const dataBlocks: number[][] = [];
  const ecBlocks: number[][] = [];
  for (let b = 0; b < spec.blocks; b++) {
    const slice = codewords.slice(b * blockSize, (b + 1) * blockSize);
    dataBlocks.push(slice);
    ecBlocks.push(computeRsRemainder(slice, spec.ecPerBlock));
  }

  const interleaved: number[] = [];
  for (let i = 0; i < blockSize; i++) {
    for (let b = 0; b < spec.blocks; b++) interleaved.push(dataBlocks[b][i]);
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (let b = 0; b < spec.blocks; b++) interleaved.push(ecBlocks[b][i]);
  }
  return interleaved;
}

export interface QrMatrixResult {
  size: number;
  modules: boolean[][];
  encodedText: string;
}

/**
 * Builds a scannable ISO/IEC 18004 QR matrix (Version 1-4, EC Level M).
 */
export function buildQrMatrix(rawValue: string): QrMatrixResult {
  const text = String(rawValue || 'GF').trim() || 'GF';
  const rawBytes = Array.from(new TextEncoder().encode(text));
  const spec =
    QR_VERSIONS_M.find((v) => rawBytes.length <= v.maxBytes) ||
    QR_VERSIONS_M[QR_VERSIONS_M.length - 1];
  const encodedText = new TextDecoder().decode(new Uint8Array(rawBytes.slice(0, spec.maxBytes)));

  const n = spec.size;
  const grid: Array<Array<boolean | null>> = Array.from({ length: n }, () =>
    Array<boolean | null>(n).fill(null),
  );
  const reserved: boolean[][] = Array.from({ length: n }, () => Array<boolean>(n).fill(false));

  const setModule = (r: number, c: number, dark: boolean, isFunc = true) => {
    if (r < 0 || r >= n || c < 0 || c >= n) return;
    grid[r][c] = dark;
    if (isFunc) reserved[r][c] = true;
  };

  const drawFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || r >= n || c < 0 || c >= n) continue;
        const inOuter = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        setModule(r, c, inBox && (inOuter || inCenter), true);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, n - 7);
  drawFinder(n - 7, 0);

  if (spec.alignCoord !== null) {
    const cr = spec.alignCoord;
    for (let dr = -2; dr <= 2; dr++) {
      for (let dc = -2; dc <= 2; dc++) {
        const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
        setModule(cr + dr, cr + dc, dark, true);
      }
    }
  }

  for (let i = 8; i < n - 8; i++) {
    setModule(6, i, i % 2 === 0, true);
    setModule(i, 6, i % 2 === 0, true);
  }

  // Dark module & reserve format info strips
  setModule(n - 8, 8, true, true);
  for (let i = 0; i < 9; i++) {
    if (!reserved[8][i]) reserved[8][i] = true;
    if (!reserved[i][8]) reserved[i][8] = true;
  }
  for (let i = 0; i < 8; i++) {
    reserved[8][n - 1 - i] = true;
    reserved[n - 1 - i][8] = true;
  }

  const allBytes = encodeByteCodewords(rawBytes, spec);
  const bitStream: number[] = [];
  for (const byte of allBytes) {
    for (let b = 7; b >= 0; b--) bitStream.push((byte >> b) & 1);
  }

  // Place data bits in standard upward/downward two-column zigzag
  let bitIdx = 0;
  let upward = true;
  for (let rightCol = n - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) rightCol--;
    for (let step = 0; step < n; step++) {
      const r = upward ? n - 1 - step : step;
      for (let offset = 0; offset < 2; offset++) {
        const c = rightCol - offset;
        if (!reserved[r][c]) {
          grid[r][c] = bitIdx < bitStream.length ? bitStream[bitIdx++] === 1 : false;
        }
      }
    }
    upward = !upward;
  }

  // Use Mask 0 (r + c) % 2 === 0 (or pick lowest penalty across masks 0..3)
  const applyMaskAndFormat = (maskId: number): boolean[][] => {
    const out = grid.map((row) => row.map((v) => Boolean(v)));
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (!reserved[r][c]) {
          const invert =
            maskId === 0
              ? (r + c) % 2 === 0
              : maskId === 1
                ? r % 2 === 0
                : maskId === 2
                  ? c % 3 === 0
                  : (r + c) % 3 === 0;
          if (invert) out[r][c] = !out[r][c];
        }
      }
    }

    const fmt = FORMAT_INFO_M[maskId];
    for (let i = 0; i <= 5; i++) {
      const bit = Boolean((fmt >> i) & 1);
      out[8][i] = bit;
      out[n - 1 - i][8] = bit;
    }
    out[8][7] = Boolean((fmt >> 6) & 1);
    out[n - 7][8] = Boolean((fmt >> 6) & 1);
    out[8][8] = Boolean((fmt >> 7) & 1);
    out[8][n - 8] = Boolean((fmt >> 7) & 1);
    out[7][8] = Boolean((fmt >> 8) & 1);
    out[8][n - 7] = Boolean((fmt >> 8) & 1);
    for (let i = 9; i <= 14; i++) {
      const bit = Boolean((fmt >> i) & 1);
      out[14 - i][8] = bit;
      out[8][n - 15 + i] = bit;
    }
    return out;
  };

  let bestMask = 0;
  let bestScore = Infinity;
  let bestModules = applyMaskAndFormat(0);

  for (let m = 0; m < 4; m++) {
    const cand = applyMaskAndFormat(m);
    let score = 0;
    for (let r = 0; r < n; r++) {
      let run = 1;
      for (let c = 1; c < n; c++) {
        if (cand[r][c] === cand[r][c - 1]) run++;
        else {
          if (run >= 5) score += run - 2;
          run = 1;
        }
      }
      if (run >= 5) score += run - 2;
    }
    if (score < bestScore) {
      bestScore = score;
      bestMask = m;
      bestModules = cand;
    }
  }
  void bestMask;

  return { size: n, modules: bestModules, encodedText };
}
