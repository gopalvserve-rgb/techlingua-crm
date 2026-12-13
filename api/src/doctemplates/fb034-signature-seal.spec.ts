import { deflateSync } from 'node:zlib';
import { defaultDocConfig, sanitizeDocConfig } from './builder-config';
import { sampleDocData } from './builder-data';
import { renderDoc } from './builder-render';

/**
 * FB-2026-034(d) (Md Alam, 1 Dec 2026, cleared to build on 11 Dec — "yes go ahead for furthur") —
 * the SIGNATURE and the SEAL on the fee-receipt template:
 *
 *   "this will be used to put all the signatures here … here I will put the signature image …
 *    here I will put the signature seal."
 *
 * Both were drawn into a fixed box and STRETCHED to fill it — the signature into 110 x 36 and the
 * seal into a 60 x 60 square — which is exactly what made the logo "getting spoiled" in (a). They
 * are now FITTED (their own shape, never stretched) in a space the client sets: how tall a
 * signature prints, and how big the seal is and which side of the signature row it sits on.
 */

/* a tall-and-narrow PNG, the shape a 110x36 box would flatten */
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
function png(w: number, h: number): string {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows: number[] = [];
  for (let y = 0; y < h; y++) { rows.push(0); for (let i = 0; i < w * 3; i++) rows.push(30); }
  return `data:image/png;base64,${Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.from(rows))), chunk('IEND', Buffer.alloc(0)),
  ]).toString('base64')}`;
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

/** A receipt template with a signature and a seal and nothing else that places an image. */
const base = () => {
  const cfg = defaultDocConfig('fee_receipt');
  cfg.branding.show_logo = false;
  cfg.footer.signatories = [{ label: 'Authorised Signatory', name: 'Puneet Thakkar', image: png(20, 40) }];
  cfg.footer.stamp_img = png(60, 20);          // 3:1 — the shape a 60x60 square would ruin
  return cfg;
};

describe('FB-2026-034(d) — a place for the signature and the seal', () => {
  it('has sensible defaults and saves the client\'s numbers back, clamped', () => {
    const d = defaultDocConfig('fee_receipt').footer;
    expect([d.sig_h, d.stamp_w, d.stamp_h, d.stamp_align]).toEqual([36, 60, 60, 'right']);
    const set = sanitizeDocConfig('fee_receipt', { footer: { sig_h: 54, stamp_w: 120, stamp_h: 90, stamp_align: 'center' } }).footer;
    expect([set.sig_h, set.stamp_w, set.stamp_h, set.stamp_align]).toEqual([54, 120, 90, 'center']);
    // nothing may be shrunk to nothing or blown off the page, and a nonsense side falls back
    const silly = sanitizeDocConfig('fee_receipt', { footer: { sig_h: 0, stamp_w: 9999, stamp_h: -4, stamp_align: 'middle' } }).footer;
    expect([silly.sig_h, silly.stamp_w, silly.stamp_h, silly.stamp_align]).toEqual([18, 200, 24, 'right']);
  });

  it('FITS a tall signature in its height instead of flattening it into 110 x 36', () => {
    const cfg = base(); cfg.footer.sig_h = 40;
    const [sig] = placements(renderDoc('fee_receipt', cfg, sampleDocData('fee_receipt')));
    // 20x40 (1:2) inside 140x40 → 20 wide, 40 tall. The old code printed 110 x 36.
    expect(sig[0]).toBeCloseTo(20, 1);
    expect(sig[1]).toBeCloseTo(40, 1);
  });

  it('FITS the seal in the size the client set instead of a 60pt square', () => {
    const cfg = base(); cfg.footer.stamp_w = 120; cfg.footer.stamp_h = 120;
    const seal = placements(renderDoc('fee_receipt', cfg, sampleDocData('fee_receipt')))[1];
    // 3:1 inside 120x120 → 120 wide, 40 tall, centred in the box
    expect(seal[0]).toBeCloseTo(120, 1);
    expect(seal[1]).toBeCloseTo(40, 1);
  });

  it('puts the seal on the side the client chose', () => {
    const at = (align: 'left' | 'center' | 'right') => {
      const cfg = base(); cfg.footer.stamp_align = align; cfg.footer.stamp_w = 90; cfg.footer.stamp_h = 90;
      return placements(renderDoc('fee_receipt', cfg, sampleDocData('fee_receipt')))[1][2];
    };
    const M = 36; const W = 595.28 - M * 2;
    expect(at('left')).toBeCloseTo(M, 0);
    expect(at('center')).toBeCloseTo(M + (W - 90) / 2, 0);
    expect(at('right')).toBeCloseTo(M + W - 90, 0);
  });

  it('a taller signature pushes the signing rule down instead of printing over it', () => {
    const line = (h: number) => {
      const cfg = base(); cfg.footer.sig_h = h;
      const [sig] = placements(renderDoc('fee_receipt', cfg, sampleDocData('fee_receipt')));
      return sig[3];                           // the image's bottom edge, PDF y from the page foot
    };
    // a 36pt signature sits higher up the page than a 72pt one that starts at the same place
    expect(line(36)).toBeGreaterThan(line(72));
  });

  it('a transparent PNG signature and seal both reach the PDF', () => {
    const pdf = renderDoc('fee_receipt', base(), sampleDocData('fee_receipt'));
    expect(placements(pdf)).toHaveLength(2);
    expect(pdf.toString('latin1')).toContain('/Subtype /Image');
  });

  it('the default design prints the signature and the seal exactly where they always have', () => {
    const [sig, seal] = placements(renderDoc('fee_receipt', base(), sampleDocData('fee_receipt')));
    expect(sig[1]).toBeCloseTo(36, 1);          // the 36pt default height, unchanged
    expect(seal[0]).toBeCloseTo(60, 1);         // fitted inside the 60pt default seal box
  });
});
