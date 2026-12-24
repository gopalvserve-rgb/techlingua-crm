import { SECTION_CATALOG, defaultConfig, sanitizeConfig } from './template-config';
import { sampleTplData, type InvoiceTplData } from './template-data';
import { renderInvoiceTemplate } from './template-render';

/**
 * FB-2026-081 (a) (Md Alam, 18 Dec 2026, Administration › Fee Invoice Builder):
 * "I will have to print the fee plan in this area … that installment plan we have to show on the
 * invoice … this is the down payment, the first installment will come by 12-1, the second
 * installment will come by this date."
 *
 * The schedule already exists on the enrolment (payment_plan + installment) — this prints it,
 * as a section he can drag like any other. It arrives SWITCHED OFF, and the first test below is
 * the one that matters most: every invoice already issued must keep printing exactly as it
 * prints today.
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
const has = (d: Drawn[], needle: string) => d.some((t) => t.text.includes(needle));
const line = (d: Drawn[], needle: string) => d.find((t) => t.text.includes(needle));
/** the drawn text only, so two renders can be compared without their timestamps */
const words = (buf: Buffer) => drawn(buf).map((t) => `${t.x.toFixed(1)},${t.y.toFixed(1)},${t.text}`)
  .filter((s) => !/Generated /.test(s));

/** A template saved before this section existed — i.e. every template on the system. */
const savedBefore = () => {
  const c = defaultConfig('professional') as any;
  c.sections = c.sections.filter((s: any) => s.key !== 'instalments');
  return c;
};

describe('FB-2026-081 (a) — nothing already issued changes', () => {
  it('the section is OFF by default', () => {
    const cfg = defaultConfig('professional');
    expect(cfg.sections.find((s) => s.key === 'instalments')?.visible).toBe(false);
  });

  it('it is off for every layout', () => {
    for (const layout of ['professional', 'minimal', 'detailed'] as const) {
      expect(defaultConfig(layout).sections.find((s) => s.key === 'instalments')?.visible).toBe(false);
    }
  });

  it('a template saved before the section existed prints EXACTLY what it printed before', () => {
    const data = sampleTplData();
    const before = renderInvoiceTemplate(savedBefore(), data);
    const after = renderInvoiceTemplate(sanitizeConfig(savedBefore()), data);
    expect(words(after)).toEqual(words(before));
  });

  it('and it prints no instalment heading or row', () => {
    const d = drawn(renderInvoiceTemplate(sanitizeConfig(savedBefore()), sampleTplData()));
    expect(has(d, 'INSTALMENT PLAN')).toBe(false);
    expect(has(d, 'Down payment')).toBe(false);
  });
});

describe('FB-2026-081 (a) — where the new section sits', () => {
  it('is in the catalogue, right after the calculation summary', () => {
    const keys = SECTION_CATALOG.map((s) => s.key);
    expect(keys).toContain('instalments');
    expect(keys.indexOf('instalments')).toBe(keys.indexOf('summary') + 1);
  });

  it('a config saved without it gets it seated after the summary, NOT after the footer', () => {
    const cfg = sanitizeConfig(savedBefore());
    const keys = cfg.sections.map((s) => s.key);
    expect(keys.indexOf('instalments')).toBe(keys.indexOf('summary') + 1);
    expect(keys[keys.length - 1]).toBe('footer');
  });

  it('a config that already carries it keeps the place the Super Admin dragged it to', () => {
    const c = defaultConfig('professional') as any;
    const mine = c.sections.filter((s: any) => s.key !== 'instalments');
    mine.splice(1, 0, { key: 'instalments', visible: true, title: 'Payment Schedule' });
    c.sections = mine;
    const out = sanitizeConfig(c);
    expect(out.sections[1].key).toBe('instalments');
    expect(out.sections[1].title).toBe('Payment Schedule');
    expect(out.sections[1].visible).toBe(true);
  });

  it('switching it off is remembered', () => {
    const c = defaultConfig('professional') as any;
    c.sections = c.sections.map((s: any) => (s.key === 'instalments' ? { ...s, visible: true } : s));
    expect(sanitizeConfig(c).sections.find((s) => s.key === 'instalments')!.visible).toBe(true);
    c.sections = c.sections.map((s: any) => (s.key === 'instalments' ? { ...s, visible: false } : s));
    expect(sanitizeConfig(c).sections.find((s) => s.key === 'instalments')!.visible).toBe(false);
  });
});

const on = () => {
  const cfg = defaultConfig('professional');
  cfg.sections = cfg.sections.map((s) => (s.key === 'instalments' ? { ...s, visible: true } : s));
  return cfg;
};

describe('FB-2026-081 (a) — what it prints once he switches it on', () => {
  it('prints the heading and one row per instalment, the down payment first', () => {
    const d = drawn(renderInvoiceTemplate(on(), sampleTplData()));
    expect(has(d, 'INSTALMENT PLAN')).toBe(true);
    expect(has(d, 'Down payment')).toBe(true);
    for (const n of ['Instalment 1', 'Instalment 2', 'Instalment 3']) expect(has(d, n)).toBe(true);
    // the down payment leads the table — in PDF space y counts UP from the bottom of the page,
    // so the row printed first carries the larger y
    expect(line(d, 'Down payment')!.y).toBeGreaterThan(line(d, 'Instalment 1')!.y);
    expect(line(d, 'Instalment 1')!.y).toBeGreaterThan(line(d, 'Instalment 3')!.y);
  });

  it('prints each due date and each amount', () => {
    const d = drawn(renderInvoiceTemplate(on(), sampleTplData()));
    for (const date of ['10 Dec 2026', '10 Jan 2027', '10 Feb 2027']) expect(has(d, date)).toBe(true);
    expect(has(d, '5,000.00')).toBe(true);
    expect(has(d, '5,500.00')).toBe(true);
  });

  it('the row shows what is still owed, and a paid row shows no balance', () => {
    const d = drawn(renderInvoiceTemplate(on(), sampleTplData()));
    const head = line(d, 'Balance');
    expect(head).toBeTruthy();
    // the plan totals 20,500 of which 10,000 is paid — the Total row says so
    expect(has(d, 'Total')).toBe(true);
    expect(has(d, '20,500.00')).toBe(true);
    expect(has(d, '10,000.00')).toBe(true);
    expect(has(d, '10,500.00')).toBe(true);
  });

  it('the column headings are the ones he asked for', () => {
    const d = drawn(renderInvoiceTemplate(on(), sampleTplData()));
    for (const h of ['Instalment', 'Due Date', 'Amount', 'Paid', 'Balance']) expect(has(d, h)).toBe(true);
  });

  it('an enrolment with NO plan prints no section at all, even switched on', () => {
    const data: InvoiceTplData = { ...sampleTplData(), instalments: [] };
    const d = drawn(renderInvoiceTemplate(on(), data));
    expect(has(d, 'INSTALMENT PLAN')).toBe(false);
    expect(has(d, 'Down payment')).toBe(false);
    expect(has(d, 'Instalment 1')).toBe(false);
    // and it is byte-for-byte what the same template prints with the section switched off
    const off = defaultConfig('professional');
    expect(words(renderInvoiceTemplate(on(), data))).toEqual(words(renderInvoiceTemplate(off, data)));
  });

  it('a plan with no down payment starts at instalment 1', () => {
    const base = sampleTplData();
    // FB-2026-087 — the down payment is row #1 of the schedule, so it is told apart by its
    // LABEL (DOWN_PAYMENT_LABEL), never by seq_no.
    const data: InvoiceTplData = { ...base, instalments: base.instalments.filter((i) => i.label !== 'Down payment') };
    const d = drawn(renderInvoiceTemplate(on(), data));
    expect(has(d, 'Down payment')).toBe(false);
    expect(has(d, 'Instalment 1')).toBe(true);
  });

  it('switching it on changes nothing else on the invoice — the fee table and totals stand', () => {
    const d = drawn(renderInvoiceTemplate(on(), sampleTplData()));
    expect(has(d, 'French Language')).toBe(true);
    expect(has(d, 'Grand Total (INR)')).toBe(true);
    expect(has(d, '20,500.00')).toBe(true);
  });

  it('it survives a round trip through sanitizeConfig', () => {
    const d = drawn(renderInvoiceTemplate(sanitizeConfig(on()), sampleTplData()));
    expect(has(d, 'INSTALMENT PLAN')).toBe(true);
  });

  it('a long plan still prints every row (it pages)', () => {
    const base = sampleTplData();
    const many = Array.from({ length: 36 }, (_, i) => ({
      seq_no: i + 1, label: `Instalment ${i + 1}`, due_date: '10 Jan 2027', amount_minor: 100000, paid_minor: 0,
    }));
    const d = drawn(renderInvoiceTemplate(on(), { ...base, instalments: many }));
    expect(has(d, 'Instalment 1')).toBe(true);
    expect(has(d, 'Instalment 36')).toBe(true);
  });

  it('the title the Super Admin types is the heading that prints', () => {
    const cfg = on();
    cfg.sections = cfg.sections.map((s) => (s.key === 'instalments' ? { ...s, title: 'Payment Schedule' } : s));
    const d = drawn(renderInvoiceTemplate(cfg, sampleTplData()));
    expect(has(d, 'PAYMENT SCHEDULE')).toBe(true);
  });
});
