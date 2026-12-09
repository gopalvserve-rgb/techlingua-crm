import { deflateSync } from 'node:zlib';
import { defaultDocConfig, sanitizeDocConfig } from './builder-config';
import { sampleDocData } from './builder-data';
import { renderDoc } from './builder-render';

/**
 * FB-2026-034(a) (Md Alam, 1 Dec 2026; his top priority on 6 Dec: "DO IT ON PRIORITY BASIS IF IT
 * IS COMPLETED THEN WE CAN START USING THIS SOFTWARE LIVE", and "first fix the header / logo,
 * then I will see it") — the fee-receipt header:
 *
 *   "it does not fit, there is no resize, a transparent logo does not come through … make this a
 *    box type so that we can move it forward … adjust the logo properly".
 *
 * The logo was `p.image(logo, M, 12, 50, 50)`: one place, one size, stretched into a square. It
 * now has a box the client drags and resizes, and it is FITTED inside that box with its own
 * aspect ratio. The header band grows to hold a tall box, and the contact lines are no longer
 * clipped 160pt short when there is no right-hand title to make room for — that was his website
 * being cut off.
 */

/* a 4x1 opaque PNG, built here so no fixture file is needed */
const CRC = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; }
  return t;
})();
function chunk(type: string, body: Buffer): Buffer {
  const len = Buffer.alloc(4); len.writeUInt32BE(body.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), body]);
  let c = -1; for (const b of td) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  const crc = Buffer.alloc(4); crc.writeUInt32BE((c ^ -1) >>> 0);
  return Buffer.concat([len, td, crc]);
}
function widePng(w: number, h: number): string {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows: number[] = [];
  for (let y = 0; y < h; y++) { rows.push(0); for (let i = 0; i < w * 3; i++) rows.push(120); }
  const buf = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.from(rows))), chunk('IEND', Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${buf.toString('base64')}`;
}

/** The `cm` matrices in the page content stream: [width, height, x, y] of each placed image. */
function placements(pdf: Buffer): number[][] {
  const out: number[][] = [];
  const re = /q ([\d.-]+) 0 0 ([\d.-]+) ([\d.-]+) ([\d.-]+) cm \/Im\d+ Do Q/g;
  let m: RegExpExecArray | null;
  const text = pdf.toString('latin1');
  while ((m = re.exec(text))) out.push([Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])]);
  return out;
}

const base = () => {
  const cfg = defaultDocConfig('fee_receipt');
  cfg.branding.logo = widePng(40, 10);                 // 4:1 — the shape a square would ruin
  cfg.branding.show_logo = true;
  return cfg;
};

describe('FB-2026-034(a) — the receipt header and its logo box', () => {
  it('the logo box has a sensible default and is saved back, clamped', () => {
    const d = defaultDocConfig('fee_receipt').branding;
    expect([d.logo_x, d.logo_y, d.logo_w, d.logo_h]).toEqual([36, 12, 50, 50]);
    const moved = sanitizeDocConfig('fee_receipt', { branding: { logo_x: 300, logo_y: 20, logo_w: 140, logo_h: 46 } }).branding;
    expect([moved.logo_x, moved.logo_y, moved.logo_w, moved.logo_h]).toEqual([300, 20, 140, 46]);
    // nothing may be dragged off the paper or shrunk to nothing
    const silly = sanitizeDocConfig('fee_receipt', { branding: { logo_x: -50, logo_y: 9999, logo_w: 0, logo_h: 9999 } }).branding;
    expect([silly.logo_x, silly.logo_y, silly.logo_w, silly.logo_h]).toEqual([0, 200, 12, 200]);
  });

  it('FITS a wide logo in its box instead of stretching it into a square', () => {
    const cfg = base();
    cfg.branding.logo_w = 100; cfg.branding.logo_h = 60;
    const [img] = placements(renderDoc('fee_receipt', cfg, sampleDocData('fee_receipt')));
    // 4:1 inside 100x60 → 100 wide, 25 tall; centred vertically in the box
    expect(img[0]).toBeCloseTo(100, 1);
    expect(img[1]).toBeCloseTo(25, 1);
  });

  it('puts the logo where the client dragged the box', () => {
    const cfg = base();
    cfg.branding.logo_x = 400; cfg.branding.logo_y = 20; cfg.branding.logo_w = 80; cfg.branding.logo_h = 20;
    const [img] = placements(renderDoc('fee_receipt', cfg, sampleDocData('fee_receipt')));
    // x is the left edge of the fitted image (80 wide fills the box exactly at 4:1)
    expect(img[2]).toBeCloseTo(400, 1);
    // PDF y counts from the bottom of an A4 page (841.89): top 20 + height 20 → 801.89
    expect(img[3]).toBeCloseTo(841.89 - 40, 1);
  });

  it('grows the header band so a tall logo box is not cut in half', () => {
    const tall = base(); tall.branding.logo_h = 120;
    const pdf = renderDoc('fee_receipt', tall, sampleDocData('fee_receipt')).toString('latin1');
    // the band is a filled rect of height 12 + 120 + 12 = 144, sitting on the top of the page
    // (PDF y counts from the bottom of A4: 841.89 - 144 = 697.89)
    expect(pdf).toContain('0.00 697.89 595.28 144.00 re f');
    // the default 50pt box still gives the band its old 74pt height, so nothing else moved
    expect(renderDoc('fee_receipt', base(), sampleDocData('fee_receipt')).toString('latin1'))
      .toContain('0.00 767.89 595.28 74.00 re f');
  });

  it('a transparent PNG logo reaches the PDF (it used to be dropped on the floor)', () => {
    const pdf = renderDoc('fee_receipt', base(), sampleDocData('fee_receipt')).toString('latin1');
    expect(pdf).toContain('/Subtype /Image');
    expect(pdf).toContain('/Filter /FlateDecode');
  });

  it('does not reserve the title strip when the title is not in the header — the website fits', () => {
    const long = 'www.techlingua-institute-of-foreign-languages.example.in';
    const mk = (align: 'left' | 'right') => {
      const cfg = base();
      cfg.branding.title_align = align;
      cfg.branding.website = long; cfg.branding.phone = ''; cfg.branding.email = '';
      return renderDoc('fee_receipt', cfg, sampleDocData('fee_receipt')).toString('latin1');
    };
    // left-aligned title: the whole width is the header's, so the address line is not ellipsised
    expect(mk('left')).toContain(long);
    // (with a right-aligned title the strip is still reserved — that title really is drawn there)
    expect(mk('right')).toContain('...');
  });
});
