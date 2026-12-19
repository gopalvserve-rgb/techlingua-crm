import { defaultConfig, sanitizeConfig } from './template-config';
import { sampleTplData } from './template-data';
import { renderInvoiceTemplate } from './template-render';

/**
 * FB-2026-081 (Md Alam, 18 Dec 2026, Administration › Fee Invoice Builder) — filed the morning
 * after FB-2026-079 shipped the institute alignment:
 *
 *   "this is not working properly, the institute name — if we do the institute details in the
 *    RIGHT, then see how it works, it should not be in the right. Then see how it works, we are
 *    doing it in the CENTRE, then see how it is RUNNING DOWN, then you have to fix it. And then
 *    in the receipt, the size of the logo — you have given the option to increase or decrease,
 *    you have to put that option, because the size of the logo is very small, we have to increase
 *    the size of the logo."
 *
 * His frames show the two faults exactly:
 *  · RIGHT — the logo stayed at the LEFT-hand end of the institute column (it was drawn into a
 *    110pt box at the column's own x) while the text was right-aligned in a box that still
 *    STARTED at that x, so the address and the GSTIN printed underneath the logo;
 *  · CENTRE — the logo, the name and up to four contact lines were stacked inside a header band
 *    fixed at 96pt, so the block ran out of the band and down the white page.
 * And the request: the logo gets a size of its own, as the fee-receipt builder's already has.
 *
 * These assertions are geometric on purpose — where things land on the page is the only thing he
 * was complaining about.
 */

type Drawn = { x: number; y: number; size: number; text: string };
function drawn(buf: Buffer): Drawn[] {
  const raw = buf.toString('latin1');
  const re = /BT \/F\d+ ([\d.-]+) Tf [\d.-]+ [\d.-]+ [\d.-]+ rg 1 0 0 1 ([\d.-]+) ([\d.-]+) Tm \(((?:\\.|[^\\)])*)\) Tj ET/g;
  const out: Drawn[] = []; let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) out.push({ size: Number(m[1]), x: Number(m[2]), y: Number(m[3]), text: m[4].replace(/\\([()\\])/g, '$1') });
  return out;
}
const find = (d: Drawn[], needle: string) => d.find((t) => t.text.includes(needle));

/** Every image the writer placed, as x / y / w / h in page points. */
function images(buf: Buffer): Array<{ x: number; y: number; w: number; h: number }> {
  const raw = buf.toString('latin1');
  const re = /q ([\d.-]+) 0 0 ([\d.-]+) ([\d.-]+) ([\d.-]+) cm \/Im\d+ Do Q/g;
  const out: Array<{ x: number; y: number; w: number; h: number }> = []; let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) out.push({ w: Number(m[1]), h: Number(m[2]), x: Number(m[3]), y: Number(m[4]) });
  return out;
}

const NAME = 'British College of Language';
// a 96x32 landscape mark, which is the shape of his own BCL logo
const LOGO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAAAgCAIAAABiouoDAAAATklEQVR4nO3QMQ0AIBDAwFfCjH8VyMIBKx0uqYDm5qytR/P9IB4gQIAAAQoHCBAgQIDCAQIECBCgcIAAAQIEKBwgQIAAAQoHCBAgQIDCXYphqLW6x/nwAAAAAElFTkSuQmCC';

const base = (iAlign: 'left' | 'right' | 'center', withLogo = true) => {
  const cfg = defaultConfig('professional');
  cfg.branding.title = 'FEE INVOICE';
  cfg.branding.institute_name = NAME;
  cfg.branding.institute_align = iAlign;
  cfg.branding.show_logo = withLogo;
  cfg.branding.logo = withLogo ? LOGO : '';
  return cfg;
};

describe('FB-2026-081 — the institute block and the logo stop colliding', () => {
  it('the logo really is drawn (otherwise the rest of this file proves nothing)', () => {
    expect(images(renderInvoiceTemplate(base('left'), sampleTplData('intra'))).length).toBeGreaterThan(0);
  });

  it('RIGHT puts the logo at the RIGHT-hand end of the column, not over the text', () => {
    const buf = renderInvoiceTemplate(base('right'), sampleTplData('intra'));
    const logo = images(buf)[0];
    const name = find(drawn(buf), 'British College')!;
    // the logo now sits to the RIGHT of where the institute text begins
    expect(logo.x).toBeGreaterThan(name.x);
  });

  it('LEFT is unchanged — logo on the left, text beside it', () => {
    const buf = renderInvoiceTemplate(base('left'), sampleTplData('intra'));
    const logo = images(buf)[0];
    const name = find(drawn(buf), 'British College')!;
    expect(logo.x).toBeLessThan(name.x);
    expect(name.x).toBeGreaterThanOrEqual(logo.x + logo.w);
  });

  it('CENTRE keeps the whole block inside the header band — nothing runs down the page', () => {
    const cfg = base('center');
    // the worst case he can build: a tagline, an address, contacts AND a GSTIN under the logo
    cfg.branding.tagline = 'Learn a language, change your life';
    cfg.branding.address = 'A-11, 2nd Floor, Metro Pillar no. 631, Vikaspuri, New Delhi 110018';
    cfg.branding.phone = '+91 11 4000 0000'; cfg.branding.email = 'info@bcl.example';
    cfg.branding.website = 'www.bcl.example'; cfg.branding.gstin = '07ABCDE1234F1Z5';
    const buf = renderInvoiceTemplate(cfg, sampleTplData('intra'));
    const d = drawn(buf);
    const gst = find(d, 'GSTIN:')!;
    expect(gst).toBeDefined();
    // the band is the first filled rectangle on the page: "x y w h re f"
    const band = /([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+) re f/.exec(buf.toString('latin1'))!;
    const bandBottom = Number(band[2]);        // PDF y of the band's lower edge
    // every institute line, the last one included, is still ON the band
    expect(gst.y).toBeGreaterThan(bandBottom);
    // and the logo does not sit on top of the name (PDF y counts up from the bottom)
    const logo = images(buf)[0];
    const name = find(d, 'British College')!;
    expect(name.y).toBeLessThan(logo.y);
  });

  it('CENTRE with a short block does not blow the band up either', () => {
    const buf = renderInvoiceTemplate(base('center'), sampleTplData('intra'));
    const band = /([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+) re f/.exec(buf.toString('latin1'))!;
    // 96pt was the old fixed band; a short block must not shrink below it, nor run away
    expect(Number(band[4])).toBeGreaterThanOrEqual(96);
    expect(Number(band[4])).toBeLessThan(260);
  });

  it('the logo box is the template own setting, and bigger numbers really draw bigger', () => {
    const small = base('left'); small.branding.logo_w = 60; small.branding.logo_h = 30;
    const big = base('left'); big.branding.logo_w = 240; big.branding.logo_h = 120;
    const a = images(renderInvoiceTemplate(small, sampleTplData('intra')))[0];
    const b = images(renderInvoiceTemplate(big, sampleTplData('intra')))[0];
    expect(b.w).toBeGreaterThan(a.w * 1.5);
    expect(b.h).toBeGreaterThan(a.h * 1.5);
    // fitted, never stretched: the aspect ratio is the image's own in both
    expect(a.w / a.h).toBeCloseTo(b.w / b.h, 2);
  });

  it('the default logo box is the 110 x 52 every existing invoice already printed with', () => {
    const d = defaultConfig('professional');
    expect(d.branding.logo_w).toBe(110);
    expect(d.branding.logo_h).toBe(52);
    // and a saved template from before this change gets exactly those
    const old = sanitizeConfig({ branding: { institute_name: NAME } });
    expect(old.branding.logo_w).toBe(110);
    expect(old.branding.logo_h).toBe(52);
  });

  it('the logo box is clamped to something that can still be printed', () => {
    const s = sanitizeConfig({ branding: { logo_w: 9000, logo_h: -5 } });
    expect(s.branding.logo_w).toBeLessThanOrEqual(320);
    expect(s.branding.logo_h).toBeGreaterThanOrEqual(18);
  });
});
