/**
 * FB-2026-095 / FB-2026-090 (Md Alam, 27 Dec 2026 21:37 + 21:53 UTC) — his answer to the one
 * question the 27 Dec round asked him:
 *
 *   FB-2026-095: "if single discount for whole level then there are no any need to distribute
 *                 and ratio of discount to level wise. single discount shows in 'Calculation
 *                 summary' discount field only you can check and see invoice builder where is
 *                 this"
 *   FB-2026-090: "maine iska jawab FB-2026-095 ke reply me diya hai thik waise hi isme bhi kar de"
 *                 ("I have answered this in FB-095's reply — do the same here.")
 *
 * His SPE-003: ONE ₹5,000 discount over Spanish A2 (₹10,500) and Spanish B1 (₹12,500), with
 * nothing recorded against either level. The invoice spread it by fee and printed ₹2,282.60 and
 * ₹2,717.40 — two figures that match nothing in his Level History.
 *
 * What he asked for, and what these tests pin:
 *   · the level lines print at their OWN fee, with an empty Discount column;
 *   · the ₹5,000 appears ONCE, in the calculation summary's Discount row;
 *   · not one figure of the invoice moves — taxable, tax and grand total to the paise.
 *
 * And what must NOT change: a discount he really did record level by level keeps printing per
 * level (that is the FB-2026-090 fix of 26 Dec), a discount someone typed on a line by hand is
 * left alone, and nothing is re-presented on an invoice that charges GST, because a line's tax
 * is computed on its discounted value.
 */
import { isApportionedOverallDiscount, loadInvoiceTplData } from './template-data';
import { defaultConfig } from './template-config';
import { renderInvoiceTemplate } from './template-render';

/** His two levels, in paise. */
const A2 = 1_050_000;
const B1 = 1_250_000;
const CUT = 500_000;          // the one ₹5,000 discount
const CUT_A2 = 228_260;       // what the pro-rata split put on the A2 line (₹2,282.60)
const CUT_B1 = 271_740;       // …and on the B1 line (₹2,717.40)

/** The invoice as `gst_invoice` + `gst_invoice_item` really hold it after the 24 Dec level build. */
const hisInvoice = (over: Partial<Record<string, unknown>> = {}) => ({
  enrolment_id: 30, invoice_no: 'INV-2026-27/0031', invoice_date: '2026-12-27', status: 'issued',
  supply_type: 'intra', org_name: 'British College of Language',
  taxable_minor: A2 + B1 - CUT, discount_minor: CUT, cgst_minor: 0, sgst_minor: 0, igst_minor: 0,
  round_off_minor: 0, total_minor: A2 + B1 - CUT, amount_in_words: '', notes: '', terms: '',
  items: [
    { description: 'Spanish Language — Spanish A2', course_name: 'Spanish Language', hsn_sac: '999293',
      qty: 1, unit_price_minor: A2, gst_pct: 0, taxable_minor: A2 - CUT_A2, cgst_minor: 0, sgst_minor: 0,
      igst_minor: 0, total_minor: A2 - CUT_A2 },
    { description: 'Spanish Language — Spanish B1', course_name: 'Spanish Language', hsn_sac: '999293',
      qty: 1, unit_price_minor: B1, gst_pct: 0, taxable_minor: B1 - CUT_B1, cgst_minor: 0, sgst_minor: 0,
      igst_minor: 0, total_minor: B1 - CUT_B1 },
  ],
  ...over,
});

/**
 * A db shaped like the live one — the whole enrolment row and the whole `enrolment_level` rows,
 * not just the columns the new loader reads (24 Dec: a fixture that omits a column tests nothing).
 */
function fakeDb(opts: { scope?: string; levelCuts?: number[]; levelFees?: number[]; discount?: number } = {}) {
  const fees = opts.levelFees ?? [A2, B1];
  const cuts = opts.levelCuts ?? [0, 0];
  return {
    one: async (sql: string) => {
      if (/FROM enrolment e/.test(sql)) {
        return {
          id: 30, enrolment_no: 'SPE-003', net_fee_minor: fees.reduce((a, b) => a + b, 0) - (opts.discount ?? CUT),
          exam_fee_minor: 0, branch_id: 40, vertical_id: 38,
          discount_minor: opts.discount ?? CUT, discount_scope: opts.scope ?? 'level',
          course_name: 'Spanish Language', level_name: 'Spanish A2, Spanish B1',
          student_name: 'Abhishek Kumar', phone: '+919000000000', email: '', father_name: null,
          guardian_name: null, address: '', roll_no: 'BCL_VKP01-040', paid_minor: 0,
          next_due: null, down_payment_minor: null,
        };
      }
      if (/FROM fee_receipt fr/.test(sql)) return null;
      if (/FROM payment_plan pp/.test(sql)) return null;
      return null;
    },
    query: async (sql: string) => {
      if (/FROM enrolment_level el/.test(sql)) {
        // the live row, WHOLE: a level carries its code, its label, its fee AND its discount
        return fees.map((f, i) => ({
          code: `L${i + 1}`, label: i === 0 ? 'Spanish A2' : 'Spanish B1', ordering: i,
          fee_minor: f, discount_minor: cuts[i] ?? 0,
        }));
      }
      if (/FROM installment i/.test(sql)) return [];
      return [];
    },
  };
}

/** His own template: S. No, Fee Description, Course / Program, Fee Type, Qty, Course Fee, Discount, Amount. */
const hisConfig = () => {
  const cfg: any = defaultConfig();
  const on = new Set(['sno', 'description', 'course', 'fee_type', 'qty', 'course_fee', 'discount', 'total']);
  cfg.columns = cfg.columns.map((c: any) => ({ ...c, visible: on.has(c.key) }));
  return cfg;
};
const textsOf = (data: any, cfg: any = hisConfig()) =>
  [...renderInvoiceTemplate(cfg, data).toString('latin1').matchAll(/\((.*?)\)\s*Tj/g)].map((m) => m[1]);

describe('FB-2026-095 — SANITY: the fixture really is the invoice he objected to', () => {
  it('the stored lines carry the two pro-rata figures he could not place', () => {
    const items = hisInvoice().items;
    expect(items[0].unit_price_minor - items[0].taxable_minor).toBe(CUT_A2);
    expect(items[1].unit_price_minor - items[1].taxable_minor).toBe(CUT_B1);
    // …and they really are one ₹5,000 between them
    expect(CUT_A2 + CUT_B1).toBe(CUT);
  });

  it('₹2,282.60 and ₹2,717.40 are what the OLD presentation printed', async () => {
    const data = await loadInvoiceTplData(fakeDb() as any, hisInvoice());
    // the loader has fixed them to 0 — so build the old shape by hand and prove the renderer
    // would have shown them, or the "not printed" checks below would pass on an empty page
    const old: any = { ...data, items: data.items.map((it, i) => ({ ...it, discount_minor: i === 0 ? CUT_A2 : CUT_B1 })) };
    const shown = textsOf(old).join('\n');
    expect(shown).toContain('2,282.60');
    expect(shown).toContain('2,717.40');
  });
});

describe('FB-2026-095 — isApportionedOverallDiscount', () => {
  const line = (fee: number, cut: number) => ({ rate_minor: fee, qty: 1, discount_minor: cut, gst_pct: 0 });

  it('recognises his own invoice', () => {
    expect(isApportionedOverallDiscount([line(A2, CUT_A2), line(B1, CUT_B1)], [A2, B1], CUT)).toBe(true);
  });

  it('leaves a discount somebody typed on one line by hand alone', () => {
    expect(isApportionedOverallDiscount([line(A2, 100_000), line(B1, 400_000)], [A2, B1], CUT)).toBe(false);
  });

  it('leaves per-level discounts alone (equal cuts are not the fee-weighted split)', () => {
    expect(isApportionedOverallDiscount([line(A2, 250_000), line(B1, 250_000)], [A2, B1], CUT)).toBe(false);
  });

  it('never touches an invoice that charges GST', () => {
    const taxed = [{ ...line(A2, CUT_A2), gst_pct: 18 }, { ...line(B1, CUT_B1), gst_pct: 18 }];
    expect(isApportionedOverallDiscount(taxed, [A2, B1], CUT)).toBe(false);
  });

  it('needs at least two levels — one line is the lumped case, already fixed on 26 Dec', () => {
    expect(isApportionedOverallDiscount([line(A2, CUT)], [A2], CUT)).toBe(false);
  });

  it('does nothing where there is no discount at all', () => {
    expect(isApportionedOverallDiscount([line(A2, 0), line(B1, 0)], [A2, B1], 0)).toBe(false);
  });

  it('will not fire when the lines are not the level fees (the enrolment changed since)', () => {
    expect(isApportionedOverallDiscount([line(A2, CUT_A2), line(B1, CUT_B1)], [B1, A2], CUT)).toBe(false);
  });

  it('an exam-fee line after the levels is fine; one carrying its own discount is not', () => {
    const levels = [line(A2, CUT_A2), line(B1, CUT_B1)];
    expect(isApportionedOverallDiscount([...levels, line(300_000, 0)], [A2, B1], CUT)).toBe(true);
    expect(isApportionedOverallDiscount([...levels, line(300_000, 5_000)], [A2, B1], CUT)).toBe(false);
  });
});

describe('FB-2026-095 — his invoice, through the real loader', () => {
  it('prints each level at its own fee with no discount on the line', async () => {
    const d = await loadInvoiceTplData(fakeDb() as any, hisInvoice());
    expect(d.items.map((i) => i.rate_minor)).toEqual([A2, B1]);
    expect(d.items.map((i) => i.discount_minor)).toEqual([0, 0]);
    expect(d.items.map((i) => i.taxable_minor)).toEqual([A2, B1]);
    expect(d.items.map((i) => i.total_minor)).toEqual([A2, B1]);
  });

  it('the one discount is in the calculation summary, and only there', async () => {
    const d = await loadInvoiceTplData(fakeDb() as any, hisInvoice());
    expect(d.sums.discount).toBe(CUT);
    expect(d.sums.subtotal).toBe(A2 + B1);
    // Subtotal − Discount = Taxable Amount, straight down the summary
    expect(Number(d.sums.subtotal) - Number(d.sums.discount)).toBe(d.sums.taxable);
  });

  it('not one figure of the invoice moves', async () => {
    const d = await loadInvoiceTplData(fakeDb() as any, hisInvoice());
    expect(d.sums.taxable).toBe(A2 + B1 - CUT);
    expect(d.sums.grand_total).toBe(A2 + B1 - CUT);
    expect(d.sums.cgst).toBe(0);
    expect(d.sums.sgst).toBe(0);
    expect(d.sums.round_off).toBe(0);
  });

  it('on the page: neither 2,282.60 nor 2,717.40, and the ₹5,000 printed once', async () => {
    const d = await loadInvoiceTplData(fakeDb() as any, hisInvoice());
    const texts = textsOf(d);
    expect(texts.join('\n')).toContain('10,500.00');     // the fixture really reached the page
    expect(texts).not.toContain('2,282.60');
    expect(texts).not.toContain('2,717.40');
    // the summary prints it as the one deduction it is: "Discount   - 5,000.00"
    expect(texts.filter((t) => t === '- 5,000.00')).toHaveLength(1);
    expect(texts.join('\n')).toContain('18,000.00');     // the grand total is untouched
  });

  it('both levels are still named, one line each', async () => {
    const d = await loadInvoiceTplData(fakeDb() as any, hisInvoice());
    const shown = textsOf(d).join('\n');
    expect(shown).toContain('A2');
    expect(shown).toContain('B1');
  });
});

describe('FB-2026-095 — what must NOT change', () => {
  it('a discount he really did record level by level still prints per level', async () => {
    // ₹2,500 on each level, discount_scope 'level', the rows adding up to the enrolment's discount
    const inv: any = hisInvoice();
    inv.items[0].taxable_minor = A2 - 250_000; inv.items[0].total_minor = A2 - 250_000;
    inv.items[1].taxable_minor = B1 - 250_000; inv.items[1].total_minor = B1 - 250_000;
    const d = await loadInvoiceTplData(fakeDb({ scope: 'level', levelCuts: [250_000, 250_000] }) as any, inv);
    expect(d.items.map((i) => i.discount_minor)).toEqual([250_000, 250_000]);
  });

  it('an invoice that charges GST is left exactly as it is', async () => {
    const inv: any = hisInvoice();
    inv.items = inv.items.map((it: any) => ({ ...it, gst_pct: 18 }));
    const d = await loadInvoiceTplData(fakeDb() as any, inv);
    expect(d.items.map((i) => i.discount_minor)).toEqual([CUT_A2, CUT_B1]);
  });

  it('an enrolment with no levels at all is untouched (the 26 Dec lumped-line fix)', async () => {
    const inv: any = hisInvoice();
    inv.items = [{ description: 'SAP S/4HANA FICO — course fee', course_name: 'SAP', qty: 1,
      unit_price_minor: 3_150_000, gst_pct: 0, taxable_minor: 2_500_000, total_minor: 2_500_000 }];
    inv.discount_minor = 650_000; inv.taxable_minor = 2_500_000; inv.total_minor = 2_500_000;
    const d = await loadInvoiceTplData(fakeDb({ levelFees: [], levelCuts: [] }) as any, inv);
    expect(d.items[0].rate_minor).toBe(3_150_000);
    expect(d.items[0].discount_minor).toBe(650_000);
  });
});
