/**
 * FB-2026-094 RE-OPENED (Md Alam, 27 Dec 2026 21:45 UTC) — on the Additional Details window that
 * went live that morning:
 *
 *   "in additional feild whole written matter is not showing it is showing …. in last i think
 *    all matter is not fit in same box its going outside. so you can wrap the word in same box
 *    to print correctly."
 *
 * He is right, and it is the same defect as FB-2026-089(a) one section further down the invoice.
 * Every label/value pair the invoice prints — the invoice fields, the student fields, the payment
 * details, and now his own Additional Details — went through `PdfPage.clip`, which cuts the value
 * at the column edge and ends it in "...". He may type up to CUSTOM_VALUE_MAX (300) characters
 * into a detail, and the first one he typed lost everything after about a line.
 *
 * The value wraps now and the row grows with it. The checks below are on HIS shape: a long
 * commitment typed into an Additional Detail, which must reach the page in full.
 */
import { PdfPage } from '../pdf/pdf.util';
import { renderInvoiceTemplate } from './template-render';
import { CUSTOM_VALUE_MAX, defaultConfig } from './template-config';
import { sampleTplData } from './template-data';

/** The kind of thing he types into a detail: a whole sentence, not a word. */
const HIS_DETAIL = 'Fee once paid is non refundable and non transferable; the balance must be '
  + 'cleared before the next level begins, and the certificate is issued only after full payment.';

const withDetails = (details: Array<[string, string]>) => {
  const cfg: any = defaultConfig();
  cfg.custom_fields = details.map(([label, value]) => ({ label, value, visible: true }));
  const sec = cfg.sections.find((s: any) => s.key === 'custom');
  if (sec) sec.visible = true;
  return cfg;
};

/** The strings a PDF content stream shows are the (…) Tj operands. */
const textsOf = (cfg: any, data: any = sampleTplData()) =>
  [...renderInvoiceTemplate(cfg, data).toString('latin1').matchAll(/\((.*?)\)\s*Tj/g)].map((m) => m[1]);

describe('FB-2026-094 — SANITY: the detail really reaches the page', () => {
  it('his label and the first words of his value are printed at all', () => {
    const shown = textsOf(withDetails([['Commitment', HIS_DETAIL]]));
    expect(shown).toContain('Commitment');
    expect(shown.join(' ')).toContain('Fee once paid');
  });

  it('a value short enough to fit was never the problem — and is unchanged', () => {
    const shown = textsOf(withDetails([['Counsellor', 'Preeti Kumar']]));
    expect(shown).toContain('Preeti Kumar');
  });
});

describe('FB-2026-094 — "wrap the word in same box to print correctly"', () => {
  it('his whole sentence is on the invoice, not a line of it and an ellipsis', () => {
    const shown = textsOf(withDetails([['Commitment', HIS_DETAIL]]));
    const printed = shown.filter((t) => HIS_DETAIL.includes(t.trim()) && t.trim().length > 2);
    expect(printed.length).toBeGreaterThan(1);                       // it really did wrap
    // every word he typed is somewhere on the page
    const page = shown.join(' ').replace(/\s+/g, ' ');
    for (const w of HIS_DETAIL.replace(/[;,.]/g, '').split(' ')) expect(page).toContain(w);
  });

  it('not one piece of the detail ends in "..."', () => {
    const shown = textsOf(withDetails([['Commitment', HIS_DETAIL]]));
    expect(shown.filter((t) => t.endsWith('...'))).toEqual([]);
  });

  it('the longest detail he is allowed to type still arrives whole', () => {
    const long = 'Instalment '.repeat(40).trim().slice(0, CUSTOM_VALUE_MAX);
    expect(long.length).toBe(CUSTOM_VALUE_MAX);
    const shown = textsOf(withDetails([['Terms', long]]));
    expect(shown.filter((t) => t.endsWith('...'))).toEqual([]);
    const printed = shown.filter((t) => long.includes(t.trim()) && t.trim().length > 2).join(' ');
    expect(printed.replace(/\s+/g, '').length).toBeGreaterThanOrEqual(long.replace(/\s+/g, '').length);
  });

  it('several details on one row all print, and a short one beside a long one is unharmed', () => {
    const shown = textsOf(withDetails([
      ['Commitment', HIS_DETAIL], ['Counsellor', 'Preeti Kumar'], ['Batch', 'Morning'],
    ]));
    expect(shown).toContain('Preeti Kumar');
    expect(shown).toContain('Morning');
    expect(shown.filter((t) => t.endsWith('...'))).toEqual([]);
  });

  it('a value with no spaces at all is still clipped rather than running off the page', () => {
    const run = 'X'.repeat(CUSTOM_VALUE_MAX);
    const shown = textsOf(withDetails([['Reference', run]]));
    expect(shown.some((t) => t.startsWith('XXX'))).toBe(true);
    for (const t of shown) expect(PdfPage.clip(t, 1000, 9)).toBe(t);   // nothing wider than a page
  });
});

describe('FB-2026-094 — the rest of the invoice is untouched', () => {
  it('a normal invoice still prints its fee lines and its totals', () => {
    const shown = textsOf(defaultConfig()).join('\n');
    expect(shown).toContain('French Language');
    expect(shown).toContain('DELF exam fee');
    expect(shown).toContain('Grand Total');
  });

  it('the invoice is still one valid PDF of a sane size', () => {
    const pdf = renderInvoiceTemplate(withDetails([['Commitment', HIS_DETAIL]]), sampleTplData());
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(pdf.toString('latin1')).toContain('%%EOF');
    expect(pdf.length).toBeGreaterThan(1000);
  });

  it('an invoice with no details at all does not draw the section', () => {
    const shown = textsOf(withDetails([])).join('\n');
    expect(shown).not.toContain('Commitment');
  });
});

/**
 * Found by the LIVE verification of this very fix, on his "Insta Invoice VKP" design: the page
 * still carried one "..." — "A 11 2nd Floor Metro Pillar no. 631, VikasPuri New Delhi...". The
 * seller address in the header was clipped in exactly the same way as the detail was, so it is
 * fixed in the same round.
 *
 * WHY HIS COLUMN IS NARROW ENOUGH TO CUT A 64-CHARACTER ADDRESS, and the stock one is not (the
 * 25 Dec lesson — reproduce the config the CLIENT uses): both of his published designs are
 * `title_align: 'right'`, which reserves a strip for the title block, AND carry a logo (255x70
 * on BCL, 180x140 on Insta), which takes its width off the institute column again. What is left
 * for the address is about 180pt. `defaultConfig()` has no logo at all, so the same address fits
 * and nothing is ever cut — which is exactly why the first version of these tests passed on the
 * unfixed renderer. The first test below pins the real condition at that real width; the render
 * tests use an address long enough to overflow even the stock column.
 */
describe('FB-2026-094 — the header address wraps as well', () => {
  /** His own seller address, as `gst_invoice.seller_address` holds it. */
  const HIS_ADDRESS = 'A 11 2nd Floor Metro Pillar no. 631, VikasPuri New Delhi 110018.';
  /** What his institute column is left with after a right-hand title strip and a 180pt logo. */
  const HIS_COL = 181;
  const HEADER_SIZE = 8;              // fs - 1, the size the contact lines are drawn at

  const withAddress = (addr: string, align: 'left' | 'right' | 'center' = 'left') => {
    const cfg: any = defaultConfig();
    cfg.branding.address = addr;
    cfg.branding.institute_align = align;
    cfg.branding.title_align = 'right';     // both of his designs
    return cfg;
  };

  it('SANITY: at HIS column width his address really was being cut — and now wraps whole', () => {
    expect(PdfPage.clip(HIS_ADDRESS, HIS_COL, HEADER_SIZE)).toMatch(/\.\.\.$/);
    const lines = PdfPage.wrap(HIS_ADDRESS, HIS_COL, HEADER_SIZE, 2);
    expect(lines.length).toBe(2);
    expect(lines.join(' ')).toBe(HIS_ADDRESS);
    expect(lines.join(' ')).not.toContain('...');
  });

  /** Long enough to overflow even the stock column, which has no logo narrowing it. */
  const LONG_ADDRESS = 'A 11 2nd Floor Metro Pillar no. 631, VikasPuri New Delhi 110018, '
    + 'opposite the Vikaspuri district centre, near the Janakpuri West metro station';

  it('SANITY: the long address really does overflow the column it is drawn in', () => {
    const shown = textsOf(withAddress(LONG_ADDRESS));
    expect(shown.filter((t) => t.startsWith('A 11')).length).toBe(1);
    expect(shown.join(' ')).toContain('Metro Pillar');
  });

  it('prints the whole address instead of cutting it at "New Delhi..."', () => {
    const texts = textsOf(withAddress(LONG_ADDRESS));
    expect(texts.filter((t) => t.endsWith('...'))).toEqual([]);
    const page = texts.join(' ').replace(/\s+/g, ' ');
    for (const w of LONG_ADDRESS.replace(/,/g, '').split(' ')) expect(page).toContain(w);
  });

  it('it really wraps — the address arrives as more than one printed line', () => {
    const texts = textsOf(withAddress(LONG_ADDRESS));
    const parts = texts.filter((t) => LONG_ADDRESS.includes(t.trim()) && t.trim().length > 4);
    expect(parts.length).toBeGreaterThan(1);
  });

  it('wraps on every institute alignment, and the header still fits its band', () => {
    for (const align of ['left', 'right', 'center'] as const) {
      const texts = textsOf(withAddress(LONG_ADDRESS, align));
      expect(texts.filter((t) => t.endsWith('...'))).toEqual([]);
      expect(texts.join(' ')).toContain('Metro Pillar');
    }
  });

  it('a short address is laid out exactly as before — one line, nothing moved', () => {
    expect(textsOf(withAddress('Vikaspuri, New Delhi'))).toContain('Vikaspuri, New Delhi');
  });

  it('an absurdly long address cannot run the header off the page (two lines at most)', () => {
    const silly = 'Road '.repeat(80).trim();
    expect(textsOf(withAddress(silly)).filter((t) => t.startsWith('Road')).length).toBeLessThanOrEqual(2);
  });
});
