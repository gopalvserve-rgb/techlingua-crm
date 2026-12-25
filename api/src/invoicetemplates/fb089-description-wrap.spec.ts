/**
 * FB-2026-089(a) (Md Alam, 24 Dec 2026 23:07 UTC, 378 s, with the invoice marked in yellow
 * highlighter) —
 *
 *   "The screenshot we have added, there is a fee description field in which the course name and
 *    course label comes, which I have marked with a yellow highlighter. You see, there is a
 *    Japanese language, then Japanese, there is its label name, it is NOT BEING PRINTED there
 *    because it is going out of the box. So here, you WRAP THE TEXT. In that field, after
 *    wrapping, the text should be written properly. Otherwise, you don't know what is written
 *    ahead."
 *
 * His screenshot is invoice INV-2026-27/0023: two fee lines, both printing the identical
 * "Japanese Language - Japanese ..." — the N5 and the N4 line, indistinguishable.
 *
 * IT IS OUR OWN REGRESSION, one day old. FB-2026-081(b)+(c) (24 Dec) started printing ONE LINE
 * PER COURSE LEVEL, which made the description long enough to overflow a column that had only
 * ever been `clip`ped. So the test that matters is the one on HIS shape: two levels of the same
 * course, which must come out as two DIFFERENT, readable descriptions.
 */
import { PdfPage } from '../pdf/pdf.util';
import { renderInvoiceTemplate } from './template-render';
import { defaultConfig } from './template-config';
import { sampleTplData } from './template-data';

describe('FB-2026-089(a) — PdfPage.wrap', () => {
  const W = 90;            // about the width of the Fee Description column on an A4 invoice
  const SIZE = 8;

  it('leaves a string that already fits on one line, untouched', () => {
    expect(PdfPage.wrap('Japanese N5', W, SIZE)).toEqual(['Japanese N5']);
  });

  it('breaks his own description into readable lines instead of ellipsing it', () => {
    const lines = PdfPage.wrap('Japanese Language - Japanese N5', W, SIZE);
    expect(lines.length).toBeGreaterThan(1);
    // nothing is lost: every word of his description still reaches the page
    expect(lines.join(' ')).toBe('Japanese Language - Japanese N5');
    expect(lines.join(' ')).not.toContain('...');
  });

  it('tells the N5 line from the N4 line — the whole point of the per-level table', () => {
    const n5 = PdfPage.wrap('Japanese Language - Japanese N5', W, SIZE).join(' ');
    const n4 = PdfPage.wrap('Japanese Language - Japanese N4', W, SIZE).join(' ');
    expect(n5).not.toBe(n4);
    expect(n5).toContain('N5');
    expect(n4).toContain('N4');
  });

  it('never exceeds maxLines, and says so with an ellipsis on the last one', () => {
    const long = 'Japanese Language Advanced Business Conversation and Kanji Writing Intensive Programme Level Four';
    const lines = PdfPage.wrap(long, W, SIZE, 2);
    expect(lines.length).toBe(2);
    expect(lines[lines.length - 1]).toMatch(/\.\.\.$/);
  });

  it('every line really fits the column it was measured for', () => {
    for (const s of ['Japanese Language - Japanese N5', 'French Language - Level A1 + A2', 'DELF exam fee']) {
      for (const ln of PdfPage.wrap(s, W, SIZE)) {
        expect(PdfPage.clip(ln, W, SIZE)).toBe(ln);   // clip is a no-op on a line that fits
      }
    }
  });

  it('a single word too long for the column is clipped, never dropped', () => {
    const lines = PdfPage.wrap('Supercalifragilisticexpialidociously-Long-Course-Name', 40, SIZE);
    expect(lines.join('')).not.toBe('');
    expect(lines[0]).toMatch(/\.\.\.$/);
  });

  it('an empty description stays one empty line rather than vanishing the row', () => {
    expect(PdfPage.wrap('', W, SIZE)).toEqual(['']);
    expect(PdfPage.wrap('   ', W, SIZE)).toEqual(['']);
  });
});

describe('FB-2026-089(a) — the invoice fee table wraps the description', () => {
  /** His invoice: two levels of one course, both long enough to overflow the column. */
  const twoLevels = () => {
    const d: any = sampleTplData();
    d.items = [
      { sno: 1, description: 'Japanese Language - Japanese N5', course: 'Japanese Language', fee_type: 'Course fee',
        hsn_sac: '999293', qty: 1, rate_minor: 2_550_000, discount_minor: 750_000, taxable_minor: 1_800_000,
        gst_pct: 0, cgst_minor: 0, sgst_minor: 0, igst_minor: 0, total_minor: 1_800_000 },
      { sno: 2, description: 'Japanese Language - Japanese N4', course: 'Japanese Language', fee_type: 'Course fee',
        hsn_sac: '999293', qty: 1, rate_minor: 2_550_000, discount_minor: 750_000, taxable_minor: 1_800_000,
        gst_pct: 0, cgst_minor: 0, sgst_minor: 0, igst_minor: 0, total_minor: 1_800_000 },
    ];
    return d;
  };

  /**
   * HIS OWN TEMPLATE, not the stock one. His invoice (the screenshot) prints S. No, Fee
   * Description, Course / Program, Fee Type, Qty, Course Fee, Discount, Amount — three columns
   * more than `defaultConfig()` switches on, which is exactly why the description had only
   * ~135pt instead of ~163pt and tipped over into the ellipsis. Reproducing the bug needs his
   * columns: on the stock seven-column template the same text happens to fit and nothing is cut.
   */
  const hisConfig = () => {
    const cfg: any = defaultConfig();
    const on = new Set(['sno', 'description', 'course', 'fee_type', 'qty', 'course_fee', 'discount', 'total']);
    cfg.columns = cfg.columns.map((c: any) => ({ ...c, visible: on.has(c.key) }));
    return cfg;
  };

  const textsOf = (data: any, cfg: any = hisConfig()) => {
    const pdf = renderInvoiceTemplate(cfg, data).toString('latin1');
    // the strings a PDF content stream shows are the (…) Tj operands
    return [...pdf.matchAll(/\((.*?)\)\s*Tj/g)].map((m) => m[1]);
  };

  it('prints N5 and N4 so both can be read — neither is cut off at "Japanese ..."', () => {
    const shown = textsOf(twoLevels()).join('\n');
    expect(shown).toContain('N5');
    expect(shown).toContain('N4');
  });

  it('does not print the SAME truncated description twice (the bug in his screenshot)', () => {
    const texts = textsOf(twoLevels());
    const desc = texts.filter((t) => t.includes('Japanese'));
    // the fixture really does put the description on the page — without this the rest is vacuous
    expect(desc.length).toBeGreaterThan(0);
    // not one piece of it is cut off with an ellipsis, which is what he photographed
    expect(desc.filter((t) => t.endsWith('...'))).toEqual([]);
  });

  it('still renders a normal invoice — the sample is unchanged in substance', () => {
    const shown = textsOf(sampleTplData(), defaultConfig()).join('\n');
    expect(shown).toContain('French Language');
    expect(shown).toMatch(/Level A1/);
    expect(shown).toContain('DELF exam fee');
  });

  it('the invoice is still one valid PDF of a sane size', () => {
    const pdf = renderInvoiceTemplate(hisConfig(), twoLevels());
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(pdf.toString('latin1')).toContain('%%EOF');
    expect(pdf.length).toBeGreaterThan(1000);
  });
});
