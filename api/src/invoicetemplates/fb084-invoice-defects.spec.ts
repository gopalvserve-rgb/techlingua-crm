import { SUMMARY_CATALOG, defaultConfig, sanitizeConfig } from './template-config';
import { sampleTplData } from './template-data';
import { itemDescription, pageSize, renderInvoiceTemplate } from './template-render';
import { textWidth } from '../pdf/pdf.util';

/**
 * FB-2026-084 (Md Alam, 20 Dec 2026 22:35 UTC, 201 s, Administration › Fee Invoice Builder) — five
 * defects on the screen he is testing, in his own words:
 *
 *  (a) "when this fee type column has an exam fee in the table, then the exam fee should not come
 *      here again. The DESCRIPTION should come here … the course fee has come here … the course
 *      fee has come here too";
 *  (b) "the column has increased, so it has come out. It is coming in PRINT";
 *  (c) "this is the calculation summary … the exam fee is not coming … the exam fee has already
 *      been put in … the exam fee SHOULD come";
 *  (d) "now let's do this in the CENTRE … it's going right" — on what shipped on 18 Dec;
 *  (e) "this invoice number … look at this, it is not working … this is the invoice date … if it
 *      is off, no one is going from both of them … it is due date".
 *
 * These assertions are geometric and textual on purpose: where things land on the printed page,
 * and what is on it, is the whole of what he reported.
 */

type Drawn = { x: number; y: number; size: number; text: string; font: string };
function drawn(buf: Buffer): Drawn[] {
  const raw = buf.toString('latin1');
  const re = /BT \/(F\d+) ([\d.-]+) Tf [\d.-]+ [\d.-]+ [\d.-]+ rg 1 0 0 1 ([\d.-]+) ([\d.-]+) Tm \(((?:\\.|[^\\)])*)\) Tj ET/g;
  const out: Drawn[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    out.push({ font: m[1], size: Number(m[2]), x: Number(m[3]), y: Number(m[4]), text: m[5].replace(/\\([()\\])/g, '$1') });
  }
  return out;
}
const fontOf = (f: string) => (f === 'F2' ? 'Helvetica-Bold' : 'Helvetica') as 'Helvetica' | 'Helvetica-Bold';
const rightEdge = (t: Drawn) => t.x + textWidth(t.text, t.size, fontOf(t.font));
const has = (d: Drawn[], needle: string) => d.some((t) => t.text.includes(needle));

/** His own template: S.No, Fee Description, Course / Program, Fee Type, Qty, Course Fee, Discount, Amount. */
const HIS_COLUMNS = new Set(['sno', 'description', 'course', 'fee_type', 'qty', 'course_fee', 'discount', 'total']);
function hisConfig() {
  const cfg = defaultConfig('professional');
  cfg.branding.title = 'FEE INVOICE';
  cfg.branding.institute_name = 'British College of Language';
  cfg.columns = cfg.columns.map((c) => ({ ...c, visible: HIS_COLUMNS.has(c.key) }));
  return cfg;
}

describe('FB-2026-084 (a) — the Fee Description stops repeating the Fee Type', () => {
  it('a real invoice line, "<course> - exam fee", prints as the course once the Fee Type column is on', () => {
    // this is literally what invoice.service.ts writes, and what the live invoices hold
    expect(itemDescription('French Language — exam fee', 'Exam fee', 'French Language', '')).toBe('French Language');
    expect(itemDescription('Diploma in Chinese Language — course fee', 'Course fee', 'Diploma in Chinese Language', ''))
      .toBe('Diploma in Chinese Language');
  });

  it('when nothing but the course name is left, the LEVEL is what the description says', () => {
    expect(itemDescription('French Language — course fee', 'Course fee', 'French Language', 'A1, A2'))
      .toBe('French Language - Level A1, A2');
  });

  it('a description that is NOT a repeat is left exactly as it was typed', () => {
    expect(itemDescription('French Language - Level A1 + A2', 'Course fee', 'French Language', 'A1, A2'))
      .toBe('French Language - Level A1 + A2');
    expect(itemDescription('Exam fee', 'Exam fee', '', '')).toBe('Exam fee'); // nothing left: keep it
    expect(itemDescription('Hostel deposit', 'Other', 'French Language', '')).toBe('Hostel deposit');
  });

  it('on the page: "DELF exam fee" loses the repeat, and WITHOUT the Fee Type column it keeps it', () => {
    const on = drawn(renderInvoiceTemplate(hisConfig(), sampleTplData('intra')));
    expect(has(on, 'DELF exam fee')).toBe(false);
    expect(has(on, 'DELF')).toBe(true);

    const cfg = hisConfig();
    cfg.columns = cfg.columns.map((c) => (c.key === 'fee_type' ? { ...c, visible: false } : c));
    expect(has(drawn(renderInvoiceTemplate(cfg, sampleTplData('intra'))), 'DELF exam fee')).toBe(true);
  });
});

describe('FB-2026-084 (b) — nothing on the fee table leaves the page', () => {
  const overflow = (cfg: ReturnType<typeof defaultConfig>) => {
    const buf = renderInvoiceTemplate(cfg, sampleTplData('intra'));
    const { w: PW } = pageSize(cfg);
    return drawn(buf).filter((t) => rightEdge(t) > PW - cfg.page.margin + 0.01).map((t) => t.text);
  };

  it('his eight columns fit the paper', () => {
    expect(overflow(hisConfig())).toEqual([]);
  });

  it('all fourteen columns switched on still fit the paper', () => {
    const cfg = hisConfig();
    cfg.columns = cfg.columns.map((c) => ({ ...c, visible: true }));
    expect(overflow(cfg)).toEqual([]);
  });

  it('landscape and Letter fit too', () => {
    for (const page of [{ size: 'A4', orientation: 'landscape' }, { size: 'Letter', orientation: 'portrait' }] as const) {
      const cfg = hisConfig();
      cfg.columns = cfg.columns.map((c) => ({ ...c, visible: true }));
      cfg.page = { ...cfg.page, ...page };
      expect(overflow(cfg)).toEqual([]);
    }
  });
});

describe('FB-2026-084 (c) — the exam fee reaches the calculation summary', () => {
  it('"Exam Fee" is a summary row of its own, directly under Course Fee', () => {
    const keys = SUMMARY_CATALOG.map((s) => s.key);
    expect(keys).toContain('exam_fee');
    expect(keys.indexOf('exam_fee')).toBe(keys.indexOf('course_fee') + 1);
  });

  it('a template saved BEFORE this change gains the row in that same place, not at the bottom', () => {
    // exactly the summary his published "BCL Invoice VKP" holds today (read-only, 22 Dec)
    const saved = SUMMARY_CATALOG.filter((s) => s.key !== 'exam_fee')
      .map((s) => ({ key: s.key, label: s.key === 'additional_charges' ? 'Exam Fee' : s.label, visible: true }));
    const out = sanitizeConfig({ summary: saved }).summary.map((s) => s.key);
    expect(out.indexOf('exam_fee')).toBe(out.indexOf('course_fee') + 1);
    expect(out[out.length - 1]).toBe('down_payment');
    expect(out).toHaveLength(SUMMARY_CATALOG.length);
  });

  it('the exam fee prints, beside the course fee, and the two add up to the taxable amount', () => {
    const cfg = hisConfig();
    cfg.summary = cfg.summary.map((s) => ({ ...s, visible: ['subtotal', 'course_fee', 'exam_fee', 'taxable', 'grand_total'].includes(s.key) }));
    const data = sampleTplData('intra');
    const d = drawn(renderInvoiceTemplate(cfg, data));
    expect(has(d, 'Exam Fee')).toBe(true);
    expect(has(d, '2,118.64')).toBe(true);                               // the exam line's taxable value
    expect(Number(data.sums.course_fee) + Number(data.sums.exam_fee)).toBe(Number(data.sums.taxable));
  });

  it('an invoice with no exam fee does not print an empty row for it', () => {
    const cfg = hisConfig();
    const data = sampleTplData('intra');
    data.sums.exam_fee = null;
    expect(has(drawn(renderInvoiceTemplate(cfg, data)), 'Exam Fee')).toBe(false);
  });
});

describe('FB-2026-084 (d) — Institute details = Centre centres on the PAGE', () => {
  const nameCentre = (iAlign: 'left' | 'center' | 'right', tAlign: 'left' | 'center' | 'right') => {
    const cfg = hisConfig();
    cfg.branding.institute_align = iAlign;
    cfg.branding.title_align = tAlign;
    const t = drawn(renderInvoiceTemplate(cfg, sampleTplData('intra'))).find((x) => x.text.includes('British College'))!;
    return t.x + textWidth(t.text, t.size, fontOf(t.font)) / 2;
  };

  it('with the title on the RIGHT — the case he recorded — the block is on the middle of the paper', () => {
    const { w: PW } = pageSize(hisConfig());
    // it used to land ~60pt left of centre: centred in what was left over beside the title strip
    expect(nameCentre('center', 'right')).toBeCloseTo(PW / 2, 1);
  });

  it('and with the title left or centred, where there is no strip at all', () => {
    const { w: PW } = pageSize(hisConfig());
    expect(nameCentre('center', 'left')).toBeCloseTo(PW / 2, 1);
    expect(nameCentre('center', 'center')).toBeCloseTo(PW / 2, 1);
  });

  it('left and right are not disturbed: left stays left of centre, right stays right of it', () => {
    const { w: PW } = pageSize(hisConfig());
    expect(nameCentre('left', 'right')).toBeLessThan(PW / 2);
    expect(nameCentre('right', 'right')).toBeGreaterThan(PW / 2);
  });

  it('a centred block never runs under the right-hand title', () => {
    const cfg = hisConfig();
    cfg.branding.institute_align = 'center';
    cfg.branding.institute_name = 'British College of Language and Vocational Studies';
    const d = drawn(renderInvoiceTemplate(cfg, sampleTplData('intra')));
    const title = d.find((t) => t.text === 'FEE INVOICE')!;
    const name = d.find((t) => t.text.includes('British College'))!;
    expect(rightEdge(name)).toBeLessThanOrEqual(title.x);
  });
});

describe('FB-2026-084 (e) — the Invoice No / Invoice Date / Due Date switches really switch', () => {
  const off = (...keys: string[]) => {
    const cfg = hisConfig();
    cfg.invoice_fields = cfg.invoice_fields.map((f) => (keys.includes(f.key) ? { ...f, visible: false } : f));
    return drawn(renderInvoiceTemplate(cfg, sampleTplData('intra')));
  };

  it('Invoice No. off removes it from the header as well — it used to print regardless', () => {
    expect(has(off(), 'INV/2026-27/0042')).toBe(true);
    expect(has(off('invoice_number'), 'INV/2026-27/0042')).toBe(false);
  });

  it('Invoice Date off removes it from the header and the grid both', () => {
    const cfg = hisConfig();
    // the sample's payment date is the same day, so take the Payment details out of the way first
    cfg.sections = cfg.sections.map((s) => (s.key === 'payment' ? { ...s, visible: false } : s));
    expect(has(drawn(renderInvoiceTemplate(cfg, sampleTplData('intra'))), '10 Nov 2026')).toBe(true);
    cfg.invoice_fields = cfg.invoice_fields.map((f) => (f.key === 'invoice_date' ? { ...f, visible: false } : f));
    expect(has(drawn(renderInvoiceTemplate(cfg, sampleTplData('intra'))), '10 Nov 2026')).toBe(false);
  });

  it('Due Date off removes it (it already did, and still does)', () => {
    expect(has(off(), '10 Dec 2026')).toBe(true);
    expect(has(off('due_date'), '10 Dec 2026')).toBe(false);
  });

  it('what the header prints, the Invoice information grid does not print a second time', () => {
    const d = drawn(renderInvoiceTemplate(hisConfig(), sampleTplData('intra')));
    expect(d.filter((t) => t.text === 'INV/2026-27/0042')).toHaveLength(1);
    expect(d.filter((t) => t.text === 'Invoice Date')).toHaveLength(0);
    expect(d.filter((t) => t.text === '10 Nov 2026')).toHaveLength(2);            // the header + the payment date
  });

  it('with the header section hidden, the grid carries the number and the date instead', () => {
    const cfg = hisConfig();
    cfg.sections = cfg.sections.map((s) => (s.key === 'header' ? { ...s, visible: false } : s));
    const d = drawn(renderInvoiceTemplate(cfg, sampleTplData('intra')));
    expect(has(d, 'INV/2026-27/0042')).toBe(true);
    expect(d.filter((t) => t.text === 'Invoice Date')).toHaveLength(1);
  });
});
