// Decode only GrowFast's native one-bit garment raster. Never scan opaque pixels
// for line endings and never interpret any TSPL as a Windows command.
const pageBytes = 40 * 320;
const start = 'CLS\r\nBITMAP 0,0,40,320,0,';
const end = '\r\nPRINT 1,1\r\n';
// These headers can come from saved browser preferences. Validate the grammar,
// then discard media, ribbon, darkness, speed and tear instructions entirely.
// Seagull owns those settings. Geometry, layout, page count and copies still matter.
const header =
  /^SIZE 40 mm,40 mm\r\n(?:GAP|BLINE) (?:15|(?:[0-9]|1[0-4])(?:\.[0-9])?) mm,0 mm\r\nSET RIBBON (?:ON|OFF)\r\nDENSITY (?:[0-9]|1[0-5])\r\nSPEED [1-6]\r\nDIRECTION 0\r\nREFERENCE 0,0\r\nSET TEAR ON\r\n/;

export function decodeDriverPages(text, encoded, count) {
  const data = encoded ? Buffer.from(encoded, 'base64') : Buffer.from(text, 'latin1');
  const prefix = header.exec(data.toString('latin1', 0, 160));
  if (!prefix) return null;
  let pos = prefix[0].length;
  if (!encoded) {
    // The existing calibration request is a native TSPL drawing, not a bitmap.
    // Match only the known calibration template and draw a fixed driver test sheet.
    const gap =
      /^TEXT 28,112,"2",0,1,1,"SCALE 100% \| GAP (15|(?:[0-9]|1[0-4])(?:\.[0-9])?)mm"\r$/m.exec(
        text,
      );
    if (!gap) return null;
    const calibration = [
      'CLS',
      'BOX 16,16,304,304,3',
      'BAR 144,160,32,2',
      'BAR 160,144,2,32',
      'TEXT 28,30,"2",0,1,1,"GROWFAST CALIBRATION"',
      'TEXT 28,70,"3",0,1,1,"40 x 40 mm"',
      `TEXT 28,112,"2",0,1,1,"SCALE 100% | GAP ${gap[1]}mm"`,
      'TEXT 28,150,"2",0,1,1,"GF-CALIB-001 (1/1)"',
      'TEXT 28,272,"1",0,1,1,"MEASURE WITH RULER"',
      'PRINT 1,1',
    ].join('\r\n');
    return count === 1 && text.slice(pos).trimEnd() === calibration ? calibrationPage() : null;
  }
  if (data.length - pos !== count * (start.length + pageBytes + end.length)) return null;
  const pages = [];
  for (let i = 0; i < count; i++) {
    if (data.indexOf(start, pos) !== pos) return null;
    pos += start.length;
    pages.push(data.subarray(pos, pos + pageBytes));
    pos += pageBytes;
    if (data.indexOf(end, pos) !== pos) return null;
    pos += end.length;
  }
  return Buffer.concat(pages);
}

function calibrationPage() {
  const page = Buffer.alloc(pageBytes, 255);
  function bar(x, y, w, h) {
    for (let j = y; j < y + h; j++)
      for (let i = x; i < x + w; i++) page[j * 40 + (i >> 3)] &= ~(128 >> (i % 8));
  }
  // 36 mm frame at a 2 mm inset and crosshair at 20 mm.
  bar(16, 16, 288, 2);
  bar(16, 302, 288, 2);
  bar(16, 16, 2, 288);
  bar(302, 16, 2, 288);
  bar(144, 159, 32, 2);
  bar(159, 144, 2, 32);
  const glyphs = {
    G: [14, 17, 16, 23, 17, 17, 14],
    F: [31, 16, 16, 30, 16, 16, 16],
    '-': [0, 0, 0, 31, 0, 0, 0],
    C: [14, 17, 16, 16, 16, 17, 14],
    A: [14, 17, 17, 31, 17, 17, 17],
    L: [16, 16, 16, 16, 16, 16, 31],
    I: [31, 4, 4, 4, 4, 4, 31],
    B: [30, 17, 17, 30, 17, 17, 30],
    0: [14, 17, 17, 17, 17, 17, 14],
    1: [4, 12, 4, 4, 4, 4, 14],
  };
  [...'GF-CALIB-001'].forEach((ch, k) =>
    glyphs[ch].forEach((row, y) => {
      for (let x = 0; x < 5; x++) if (row & (16 >> x)) bar(54 + k * 18 + x * 3, 68 + y * 3, 3, 3);
    }),
  );
  return page;
}
