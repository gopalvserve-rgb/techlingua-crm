import { defaultConfig, sanitizeConfig } from './template-config';
import { sampleTplData } from './template-data';
import { renderInvoiceTemplate } from './template-render';

/**
 * FB-2026-079 (Md Alam, 16 Dec 2026, Administration › Fee Invoice Builder) — and the re-open of
 * FB-2026-078 the next night: "DO IT NOW".
 *
 *   "look at this, this is cutting, this is cutting … if I bring it to the center, then look at
 *    how it is OVERRIDING, look at this, it came up, it should come down … this British college
 *    language is cut, it has gone out, give the option to set it … like [the fee receipt builder]
 *    have made their own, so that people can do a big left, right, wherever they want … this
 *    portion and this portion alignment, make it an option to adjust."
 *
 * Two faults and one request, all in the header block of `template-render.ts`:
 *  1. the title block was drawn across the WHOLE page width at the institute block's own y,
 *     whatever its alignment — so "Title position = Centre" printed FEE INVOICE and the invoice
 *     number straight over "British College of Langu...";
 *  2. the institute name and contact lines were clipped at a fixed 58% of the width even when no
 *     title shared the row, which is the name being cut off;
 *  3. he asks for the institute details to have a left / centre / right of their own, as the
 *     title already has.
 */

/** Every drawn string with the x / y the writer placed it at (PDF y counts up from the bottom). */
type Drawn = { x: number; y: number; size: number; text: string };
function drawn(buf: Buffer): Drawn[] {
  const raw = buf.toString('latin1');
  const re = /BT \/F\d+ ([\d.-]+) Tf [\d.-]+ [\d.-]+ [\d.-]+ rg 1 0 0 1 ([\d.-]+) ([\d.-]+) Tm \(((?:\\.|[^\\)])*)\) Tj ET/g;
  const out: Drawn[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    out.push({ size: Number(m[1]), x: Number(m[2]), y: Number(m[3]), text: m[4].replace(/\\([()\\])/g, '$1') });
  }
  return out;
}
const find = (d: Drawn[], needle: string) => d.find((t) => t.text.includes(needle));

const LONG = 'British College of Language';
const base = (align: 'left' | 'right' | 'center') => {
  const cfg = defaultConfig('professional');
  cfg.branding.title = 'FEE INVOICE';
  cfg.branding.institute_name = LONG;
  cfg.branding.title_align = align;
  return cfg;
};

describe('FB-2026-079 — the invoice header no longer overlaps, and it aligns', () => {
  it('a CENTRED title prints BELOW the institute name, not on top of it', () => {
    const d = drawn(renderInvoiceTemplate(base('center'), sampleTplData('intra')));
    const name = find(d, LONG)!;
    const title = find(d, 'FEE INVOICE')!;
    expect(name).toBeDefined();
    // PDF y counts up from the bottom of the page, so "lower down the page" is a SMALLER y
    expect(title.y).toBeLessThan(name.y - 20);
    // and it really is centred across the page, not hugging the left margin
    expect(title.x).toBeGreaterThan(200);
  });

  it('a LEFT title also prints below the institute block', () => {
    const d = drawn(renderInvoiceTemplate(base('left'), sampleTplData('intra')));
    expect(find(d, 'FEE INVOICE')!.y).toBeLessThan(find(d, LONG)!.y - 20);
  });

  it('a RIGHT title still shares the top row — nothing moved for the existing templates', () => {
    const d = drawn(renderInvoiceTemplate(base('right'), sampleTplData('intra')));
    const name = find(d, LONG)!;
    const title = find(d, 'FEE INVOICE')!;
    expect(title.y).toBeCloseTo(name.y, 0);
    expect(title.x).toBeGreaterThan(name.x + 200);     // over on the right-hand side
  });

  it('the institute name is no longer cut off when no title shares the row', () => {
    const longer = 'British College of Language and Foreign Studies, Vikaspuri';
    for (const align of ['left', 'center'] as const) {
      const cfg = base(align); cfg.branding.institute_name = longer;
      const d = drawn(renderInvoiceTemplate(cfg, sampleTplData('intra')));
      expect(find(d, 'British College')!.text).toBe(longer);
    }
    // with the title in the right-hand strip the name gives way to it, but only by what the
    // title block actually needs — see the next test
    const right = base('right'); right.branding.institute_name = longer;
    expect(find(drawn(renderInvoiceTemplate(right, sampleTplData('intra'))), 'British College')!.text)
      .toMatch(/\.\.\.$/);
  });

  it('with the title on the right, the strip it takes is only as wide as the title needs', () => {
    // his own template: Title position = Right, and "British College of Language" was still cut
    const cfg = base('right');
    const d = drawn(renderInvoiceTemplate(cfg, sampleTplData('intra')));
    expect(find(d, 'British College')!.text).toBe(LONG);     // no ellipsis any more
    // a longer title claims more of the row — the strip grows with its contents instead of
    // being a flat 42% whatever is in it
    const wide = base('right'); wide.branding.title = 'PROFORMA TAX INVOICE CUM RECEIPT';
    const dw = drawn(renderInvoiceTemplate(wide, sampleTplData('intra')));
    const stripLeft = (dd: Drawn[], t: string) => find(dd, t)!.x;
    expect(stripLeft(dw, 'PROFORMA')).toBeLessThan(stripLeft(d, 'FEE INVOICE'));
    // and it never reaches back over the institute name
    expect(stripLeft(dw, 'PROFORMA')).toBeGreaterThan(find(dw, 'British College')!.x);
  });

  it('"Institute details position" moves the name and its contact lines', () => {
    const at = (iAlign: 'left' | 'center' | 'right') => {
      const cfg = base('left'); cfg.branding.institute_align = iAlign;
      return drawn(renderInvoiceTemplate(cfg, sampleTplData('intra')));
    };
    const left = find(at('left'), LONG)!;
    const centre = find(at('center'), LONG)!;
    const right = find(at('right'), LONG)!;
    expect(centre.x).toBeGreaterThan(left.x + 40);
    expect(right.x).toBeGreaterThan(centre.x + 40);
    // the address line follows the name, it does not stay behind on the left
    const addr = at('right').find((t) => t.text.includes('Vikaspuri') && t.size < 12);
    expect(addr && addr.x).toBeGreaterThan(left.x + 40);
  });

  it('the new setting defaults to Left and only accepts the three positions', () => {
    expect(defaultConfig('professional').branding.institute_align).toBe('left');
    expect(sanitizeConfig({ branding: { institute_align: 'center' } }).branding.institute_align).toBe('center');
    expect(sanitizeConfig({ branding: { institute_align: 'diagonal' } }).branding.institute_align).toBe('left');
  });
});
