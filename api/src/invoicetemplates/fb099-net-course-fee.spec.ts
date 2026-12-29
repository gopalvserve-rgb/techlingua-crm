/**
 * FB-2026-099 (Md Alam, 28 Dec 2026 23:01 UTC, two screenshots of his own invoices):
 *
 *   "sir aap first screen shot ko dhyan se dekho if discount is level wise then calculation
 *    summary ke discount me correct aa raha hai and net course fee correct aa raha hai means
 *    total course fee - discount = net course fee
 *    but yahi agr pure enrollment pe ek hi discount diya gya hai to iska amount calculation
 *    summary me galat aa raha hai jo maine second image me highlight kiya hai total course fee
 *    and net course fee same hi aa rha hai ise check karke fix kar do aap."
 *
 * His two invoices, both printed 27 Dec:
 *   INV-2026-27/0026  MAHAK SAINI, SPA-003 — discount recorded LEVEL BY LEVEL (6,000 + 5,000)
 *                     Total Course Fee 41,000 / Discount - 11,000 / Net Course Fee 30,000  ✓
 *   INV-2026-27/0027  Abhishek Kumar, SPE-003 — ONE 5,000 discount over both levels
 *                     Total Course Fee 23,000 / Discount -  5,000 / Net Course Fee 23,000  ✗
 *                     (Grand Total 18,000 — so the invoice contradicts itself)
 *
 * WHY. "Net Course Fee" is not a row of its own: it is the `course_fee` summary key, renamed,
 * and read off the live template versions 16-19 it is ON in BOTH of his published designs.
 * That row is a sum of the LINES' taxable value. The 28 Dec FB-2026-095 fix rewrites those
 * lines for presentation — each level prints at its own fee with an empty Discount column —
 * and the rewrite set `taxable_minor` to the gross, so the row that is supposed to be the net
 * became the gross and matched Total Course Fee exactly.
 *
 * Note which config these tests use. `defaultConfig()` has `course_fee` OFF ("Course Fee",
 * visible: false), so the row he is complaining about is not even printed on the stock design
 * and a test written against it passes on the unfixed renderer — the 25 and 28 Dec trap. His
 * own summary row list is `hisSummary()` below, read off `invoice_template_version.config` on
 * the live server.
 */
import { loadInvoiceTplData } from './template-data';
import { defaultConfig, InvoiceTemplateConfig } from './template-config';
import { renderInvoiceTemplate } from './template-render';

/** His two levels, in paise (the same figures as the FB-2026-095 spec). */
const A2 = 1_050_000;
const B1 = 1_250_000;
const CUT = 500_000;          // the one 5,000 discount over both of them
const CUT_A2 = 228_260;       // what the pro-rata split put on the A2 line (2,282.60)
const CUT_B1 = 271_740;       // …and on the B1 line (2,717.40)
const EXAM = 250_000;

/**
 * The summary rows exactly as his two published designs carry them (template versions 16-19,
 * read off the live database 29 Dec). The two that matter: `course_fee` is ON and renamed
 * "Net Course Fee", and `taxable` — the row the stock design calls "Taxable Amount" — is OFF,
 * so the net cannot sneak onto his page by another name.
 */
const HIS_ROWS: Array<[string, string]> = [
  ['subtotal', 'Total Course Fee'], ['discount', 'Discount'], ['course_fee', 'Net Course Fee'],
  ['exam_fee', 'Exam Fee'], ['round_off', 'Round Off'], ['grand_total', 'Grand Total'],
  ['amount_paid', 'Amount Paid'], ['outstanding', 'Outstanding Balance'], ['down_payment', 'Down Payment'],
];
function hisConfig(): InvoiceTemplateConfig {
  const cfg = defaultConfig();
  const on = new Map(HIS_ROWS);
  cfg.summary = cfg.summary.map((r) => ({ ...r, visible: on.has(r.key), label: on.get(r.key) ?? r.label }));
  return cfg;
}

/** The invoice as `gst_invoice` + `gst_invoice_item` really hold SPE-003. */
const hisInvoice = (over: Record<string, unknown> = {}) => ({
  enrolment_id: 30, invoice_no: 'INV-2026-27/0027', invoice_date: '2026-12-27', status: 'issued',
  supply_type: 'intra', org_name: 'British College of Language',
  taxable_minor: A2 + B1 - CUT, discount_minor: CUT, cgst_minor: 0, sgst_minor: 0, igst_minor: 0,
  round_off_minor: 0, total_minor: A2 + B1 - CUT, amount_in_words: '', notes: '', terms: '',
  items: [
    { description: 'English Language — English A2', course_name: 'English Language', hsn_sac: '999293',
      qty: 1, unit_price_minor: A2, gst_pct: 0, taxable_minor: A2 - CUT_A2, cgst_minor: 0, sgst_minor: 0,
      igst_minor: 0, total_minor: A2 - CUT_A2 },
    { description: 'English Language — English B1', course_name: 'English Language', hsn_sac: '999293',
      qty: 1, unit_price_minor: B1, gst_pct: 0, taxable_minor: B1 - CUT_B1, cgst_minor: 0, sgst_minor: 0,
      igst_minor: 0, total_minor: B1 - CUT_B1 },
  ],
  ...over,
});

/**
 * A db shaped like the live one — the WHOLE enrolment row and the WHOLE `enrolment_level` rows,
 * not only the columns the loader reads (24 Dec: a fixture that omits a column tests nothing).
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
          course_name: 'English Language', level_name: 'English A2, English B1',
          student_name: 'abhishek kumar', phone: '+919634178581', email: 'abhishekkumar15dec1999@gmail.com',
          father_name: null, guardian_name: null, address: '', roll_no: 'BCL_VKP01-039', paid_minor: 1_800_000,
          next_due: null, down_payment_minor: 800_000,
        };
      }
      return null;
    },
    query: async (sql: string) => {
      if (/FROM enrolment_level el/.test(sql)) {
        return fees.map((f, i) => ({
          code: `L${i + 1}`, label: i === 0 ? 'English A2' : 'English B1', ordering: i,
          fee_minor: f, discount_minor: cuts[i] ?? 0,
        }));
      }
      return [];
    },
  };
}

const money = (m: number) => (m / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
/** every text string the generated PDF draws */
const textsOf = (buf: Buffer) => [...buf.toString('latin1').matchAll(/\((.*?)\)\s*Tj/g)].map((m) => m[1]);

describe('FB-2026-099 — Net Course Fee is the net, not the gross', () => {
  describe('the one discount over two levels (his SPE-003)', () => {
    it('course_fee is the NET, so Total Course Fee - Discount = Net Course Fee', async () => {
      const d = await loadInvoiceTplData(fakeDb(), hisInvoice());
      expect(d.sums.subtotal).toBe(A2 + B1);                 // Total Course Fee  23,000
      expect(d.sums.discount).toBe(CUT);                     // Discount           5,000
      expect(d.sums.course_fee).toBe(A2 + B1 - CUT);         // Net Course Fee    18,000
      expect((d.sums.subtotal ?? 0) - (d.sums.discount ?? 0)).toBe(d.sums.course_fee);
    });

    it('course_fee agrees with the grand total and with the stored taxable value', async () => {
      const d = await loadInvoiceTplData(fakeDb(), hisInvoice());
      expect(d.sums.course_fee).toBe(d.sums.grand_total);
      expect(d.sums.course_fee).toBe(d.sums.taxable);
    });

    it('the lines still PRINT their own fee with an empty discount (the 28 Dec fix stands)', async () => {
      const d = await loadInvoiceTplData(fakeDb(), hisInvoice());
      expect(d.items.map((i) => i.rate_minor)).toEqual([A2, B1]);
      expect(d.items.map((i) => i.discount_minor)).toEqual([0, 0]);
      expect(d.items.map((i) => i.total_minor)).toEqual([A2, B1]);
    });

    it('HIS design prints 23,000.00 / 5,000.00 / 18,000.00 and no second 23,000 under the discount', async () => {
      const d = await loadInvoiceTplData(fakeDb(), hisInvoice());
      const texts = textsOf(await renderInvoiceTemplate(hisConfig(), d));
      expect(texts).toContain('Total Course Fee');
      expect(texts).toContain('Net Course Fee');
      expect(texts).toContain(money(A2 + B1 - CUT));                  // 18,000.00 is on the page
      // 23,000.00 is printed ONCE — as Total Course Fee, not again as Net Course Fee
      expect(texts.filter((t) => t === money(A2 + B1))).toHaveLength(1);
    });

    it('the 2,282.60 / 2,717.40 split he objected to is nowhere on the page', async () => {
      const d = await loadInvoiceTplData(fakeDb(), hisInvoice());
      const texts = textsOf(await renderInvoiceTemplate(hisConfig(), d));
      expect(texts).not.toContain(money(CUT_A2));
      expect(texts).not.toContain(money(CUT_B1));
    });
  });

  describe('what must NOT change', () => {
    it('a discount recorded LEVEL BY LEVEL still nets off per level (his SPA-003, the good one)', async () => {
      // 6,000 on A2 and 5,000 on B1, which is how MAHAK SAINI's invoice is stored
      const db = fakeDb({ scope: 'level', levelCuts: [600_000, 500_000], discount: 1_100_000 });
      const gi = hisInvoice({
        taxable_minor: A2 + B1 - 1_100_000, discount_minor: 1_100_000, total_minor: A2 + B1 - 1_100_000,
        items: [
          { description: 'Spanish Language — Spanish A1', course_name: 'Spanish Language', hsn_sac: '999293',
            qty: 1, unit_price_minor: A2, gst_pct: 0, taxable_minor: A2 - 600_000, cgst_minor: 0,
            sgst_minor: 0, igst_minor: 0, total_minor: A2 - 600_000 },
          { description: 'Spanish Language — Spanish A2', course_name: 'Spanish Language', hsn_sac: '999293',
            qty: 1, unit_price_minor: B1, gst_pct: 0, taxable_minor: B1 - 500_000, cgst_minor: 0,
            sgst_minor: 0, igst_minor: 0, total_minor: B1 - 500_000 },
        ],
      });
      const d = await loadInvoiceTplData(db, gi);
      expect(d.items.map((i) => i.discount_minor)).toEqual([600_000, 500_000]);   // per level, as before
      expect(d.sums.course_fee).toBe(A2 + B1 - 1_100_000);
      expect((d.sums.subtotal ?? 0) - (d.sums.discount ?? 0)).toBe(d.sums.course_fee);
    });

    it('an enrolment with no discount at all is untouched', async () => {
      const db = fakeDb({ scope: 'overall', discount: 0 });
      const gi = hisInvoice({
        taxable_minor: A2 + B1, discount_minor: 0, total_minor: A2 + B1,
        items: hisInvoice().items.map((it, i) => ({
          ...it, taxable_minor: [A2, B1][i], total_minor: [A2, B1][i],
        })),
      });
      const d = await loadInvoiceTplData(db, gi);
      expect(d.sums.course_fee).toBe(A2 + B1);
      expect(d.sums.subtotal).toBe(A2 + B1);
    });

    it('the exam fee keeps its own row and is NOT counted into Net Course Fee', async () => {
      const gi = hisInvoice({
        taxable_minor: A2 + B1 - CUT + EXAM, total_minor: A2 + B1 - CUT + EXAM,
        items: [
          ...hisInvoice().items,
          { description: 'IELTS exam fee', course_name: 'English Language', fee_type: 'Exam fee',
            hsn_sac: '999293', qty: 1, unit_price_minor: EXAM, gst_pct: 0, taxable_minor: EXAM,
            cgst_minor: 0, sgst_minor: 0, igst_minor: 0, total_minor: EXAM },
        ],
      });
      const d = await loadInvoiceTplData(fakeDb(), gi);
      expect(d.sums.exam_fee).toBe(EXAM);
      expect(d.sums.course_fee).toBe(A2 + B1 - CUT);
      // and the documented identity holds: Course Fee + Exam Fee = Taxable Amount
      expect((d.sums.course_fee ?? 0) + (d.sums.exam_fee ?? 0)).toBe(d.sums.taxable);
    });

    it('an invoice that charges GST is left exactly as it was (the lines keep their split)', async () => {
      const gi = hisInvoice({
        items: hisInvoice().items.map((it) => ({ ...it, gst_pct: 18 })),
      });
      const d = await loadInvoiceTplData(fakeDb(), gi);
      expect(d.items.map((i) => i.discount_minor)).toEqual([CUT_A2, CUT_B1]);
      expect(d.sums.course_fee).toBe(A2 - CUT_A2 + (B1 - CUT_B1));
    });

    it('a discount typed by hand on one line is never re-presented', async () => {
      const gi = hisInvoice({
        items: hisInvoice().items.map((it, i) => (i === 0
          ? { ...it, taxable_minor: A2 - CUT, total_minor: A2 - CUT }
          : { ...it, taxable_minor: B1, total_minor: B1 })),
      });
      const d = await loadInvoiceTplData(fakeDb(), gi);
      expect(d.items[0].discount_minor).toBe(CUT);
      expect(d.sums.course_fee).toBe(A2 - CUT + B1);
    });
  });

  describe('the stock design', () => {
    it('still prints Taxable Amount as the net, and Course Fee is off there', async () => {
      const d = await loadInvoiceTplData(fakeDb(), hisInvoice());
      const cfg = defaultConfig();
      expect(cfg.summary.find((r) => r.key === 'course_fee')?.visible).toBe(false);
      const texts = textsOf(await renderInvoiceTemplate(cfg, d));
      expect(texts).toContain('Taxable Amount');
      expect(texts).toContain(money(A2 + B1 - CUT));
    });
  });
});
