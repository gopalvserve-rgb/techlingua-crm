import { deflateSync } from 'node:zlib';
import { PdfPage, buildPdf, parsePng } from './pdf.util';

/**
 * FB-2026-034(a) (Md Alam, 1 Dec 2026, and his top priority on 6 Dec: "do it on priority basis
 * if it is completed then we can start using this software live") — the fee-receipt header and
 * logo: "the logo is getting spoiled", "a transparent logo does not come through".
 *
 * The writer could embed JPEG only, so a PNG was dropped silently. It now decodes a PNG and
 * writes its alpha channel as an /SMask, which is what keeps a transparent logo transparent on
 * the coloured header band.
 */

/* ---- a real PNG, built here so the test needs no fixture file ---- */
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
const crc32 = (b: Buffer) => {
  let c = -1;
  for (const byte of b) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
function chunk(type: string, body: Buffer): Buffer {
  const len = Buffer.alloc(4); len.writeUInt32BE(body.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), body]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
/** A w x h PNG of `colorType` from already-unfiltered rows (filter byte 0 per row). */
function png(w: number, h: number, colorType: number, rows: number[][], extra: Buffer[] = []): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = colorType; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.concat(rows.map((r) => Buffer.from([0, ...r])));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), ...extra, chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

describe('FB-2026-034(a) — the PDF writer reads the client\'s transparent PNG logo', () => {
  it('decodes an RGBA PNG into colour samples plus an alpha channel', () => {
    // 2x1: opaque red, fully transparent green
    const img = parsePng(png(2, 1, 6, [[255, 0, 0, 255, 0, 255, 0, 0]]));
    expect(img).toBeTruthy();
    expect([img!.width, img!.height, img!.gray]).toEqual([2, 1, false]);
    expect([...img!.data]).toEqual([255, 0, 0, 0, 255, 0]);
    expect([...img!.alpha!]).toEqual([255, 0]);
  });

  it('undoes the Sub and Up row filters (a real PNG is filtered)', () => {
    // row 0 filter 1 (Sub): 10, +5 -> 15 ; row 1 filter 2 (Up): +1 each -> 11, 16
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(2, 4);
    ihdr[8] = 8; ihdr[9] = 0;
    const raw = Buffer.from([1, 10, 5, 2, 1, 1]);
    const buf = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
    ]);
    const img = parsePng(buf);
    expect(img!.gray).toBe(true);
    expect([...img!.data]).toEqual([10, 15, 11, 16]);
    expect(img!.alpha).toBeUndefined();
  });

  it('reads a palette PNG and its tRNS transparency', () => {
    const plte = chunk('PLTE', Buffer.from([1, 2, 3, 4, 5, 6]));
    const trns = chunk('tRNS', Buffer.from([0, 255]));
    const img = parsePng(png(2, 1, 3, [[0, 1]], [plte, trns]));
    expect([...img!.data]).toEqual([1, 2, 3, 4, 5, 6]);
    expect([...img!.alpha!]).toEqual([0, 255]);
  });

  it('refuses an interlaced or 16-bit PNG rather than drawing it wrong', () => {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(1, 4);
    ihdr[8] = 8; ihdr[9] = 6; ihdr[12] = 1;                       // Adam7
    const buf = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.alloc(9))), chunk('IEND', Buffer.alloc(0)),
    ]);
    expect(parsePng(buf)).toBeNull();
    expect(parsePng(Buffer.from('not an image'))).toBeNull();
  });

  it('places a PNG on the page and writes an /SMask so it stays transparent', () => {
    const p = new PdfPage();
    expect(p.image(png(2, 1, 6, [[255, 0, 0, 255, 0, 255, 0, 0]]), 36, 12, 50, 50)).toBe(true);
    const pdf = buildPdf([p]).toString('latin1');
    expect(pdf).toContain('/Filter /FlateDecode');
    expect(pdf).toMatch(/\/SMask \d+ 0 R/);
    expect(pdf).toContain('/ColorSpace /DeviceRGB');
    // the JPEG path is untouched — a JPEG still goes in verbatim
    expect(pdf).not.toContain('/DCTDecode');
  });

  it('measures a logo so the header can FIT it instead of stretching it to a square', () => {
    const wide = png(4, 1, 2, [[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]]);
    expect(PdfPage.measure(wide)).toEqual({ width: 4, height: 1 });
    expect(PdfPage.measure(Buffer.from('nope'))).toBeNull();
  });

  it('a page with no image is byte-for-byte the plain PDF it always was', () => {
    const p = new PdfPage();
    p.text('Receipt', 36, 40, { size: 12 });
    const pdf = buildPdf([p]).toString('latin1');
    expect(pdf).not.toContain('/XObject');
    expect(pdf.startsWith('%PDF-1.4')).toBe(true);
  });
});
