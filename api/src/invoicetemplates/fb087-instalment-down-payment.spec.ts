import { loadInvoiceTplData, sampleTplData, type InvoiceTplData } from './template-data';
import { defaultConfig } from './template-config';
import { renderInvoiceTemplate } from './template-render';
import { DOWN_PAYMENT_LABEL, generateSchedule } from '../paymentplans/schedule.util';

/**
 * FB-2026-087 (Md Alam, 24 Dec 2026, Students › All Students → view invoice):
 * "when we have created the invoice … you are showing down payment, 20,000 paid, then another
 * down payment column came, which is unpaid. There is a big mistake there, that first it is
 * showing paid, then it is showing unpaid."
 *
 * A defect in yesterday's FB-2026-081(a) build. It PREPENDED a synthetic down-payment row above
 * the schedule, but `generateSchedule()` already writes the down payment as `installment` row #1
 * — the same fact FB-2026-039 turned into `installmentCountSql()`. So on every plan with a down
 * payment the row printed twice, the Total double-counted it (his invoice: ₹80,000 of plan
 * against a ₹60,000 invoice), every real row's `#` was pushed up by one, and the synthetic row's
 * hard-coded `paid_minor` claimed the down payment was PAID while the real row underneath said
 * unpaid.
 *
 * The first test is the one that matters: the schedule the invoice prints is exactly the
 * schedule the fee engine stored — no row invented, no amount invented, no payment invented.
 */

/** The rows `generateSchedule()` really writes for a down-payment plan, as `installment` holds them. */
const schedule = (opts: { total: number; down: number; n: number; paid?: number[] }) =>
  generateSchedule({
    plan_type: 'installment', frequency: 'monthly', total_minor: opts.total,
    down_payment_minor: opts.down, num_installments: opts.n, start_date: '2026-12-24',
  } as any).map((r, i) => ({
    seq_no: r.seq_no, label: r.label, due_date: r.due_date,
    amount_minor: r.amount_minor, paid_minor: opts.paid?.[i] ?? 0,
  }));

/**
 * A db shaped like the live one. Every SELECT the builder makes is routed by its text, so the
 * test drives the REAL loader rather than a copy of it.
 */
function fakeDb(rows: Array<Record<string, unknown>>, down = 2000000, planId = 18) {
  const calls: string[] = [];
  return {
    calls,
    one: async (sql: string) => {
      calls.push(sql);
      if (/FROM enrolment e/.test(sql)) {
        return { id: 15, enrolment_no: 'SPA-002', net_fee_minor: 6000000, exam_fee_minor: 0, branch_id: 1, vertical_id: 1,
          course_name: 'Spanish Language', level_name: 'Spanish A1, Spanish A2, Spanish B1', student_name: 'Lassi',
          phone: '+919747484264', email: 'x@example.com', father_name: null, guardian_name: null, address: '',
          roll_no: 'BCL_VKP01-034', paid_minor: 0, next_due: '2026-12-24', down_payment_minor: 2000000 };
      }
      if (/FROM fee_receipt fr/.test(sql)) return null;
      // the live row, WHOLE — `down_payment_minor` is on payment_plan whether the loader asks
      // for it or not. Returning it is what makes these tests bite: with it absent the old,
      // broken loader never built its synthetic row and every check here passed vacuously.
      if (/FROM payment_plan pp/.test(sql)) return { id: planId, start_date: '2026-12-24', down_payment_minor: down };
      return null;
    },
    query: async (sql: string) => {
      calls.push(sql);
      if (/FROM installment i/.test(sql)) return rows;
      return [];
    },
  };
}

/** His invoice: a ₹60,000 enrolment, ₹20,000 down and 5 × ₹8,000, nothing paid yet. */
const HIS_INVOICE = {
  enrolment_id: 15, invoice_no: 'INV-1', invoice_date: '2026-12-24', status: 'issued', supply_type: 'intra',
  total_minor: 6000000, taxable_minor: 6000000, discount_minor: 0, cgst_minor: 0, sgst_minor: 0, igst_minor: 0, round_off_minor: 0,
  items: [{ description: 'Spanish Language - Level Spanish A1', course_name: 'Spanish Language', fee_type: 'Course fee', qty: 1, unit_price_minor: 6000000, taxable_minor: 6000000, total_minor: 6000000 }],
};

describe('FB-2026-087 — the down payment is printed once, as the fee engine stored it', () => {
  it('SANITY: the fee engine really does write the down payment as row #1', () => {
    const rows = schedule({ total: 6000000, down: 2000000, n: 5 });
    expect(rows).toHaveLength(6);
    expect(rows[0]).toMatchObject({ seq_no: 1, label: DOWN_PAYMENT_LABEL, amount_minor: 2000000 });
    expect(rows.reduce((t, r) => t + r.amount_minor, 0)).toBe(6000000);
  });

  it('his invoice: ONE down-payment row, not two', async () => {
    const rows = schedule({ total: 6000000, down: 2000000, n: 5 });
    const data = await loadInvoiceTplData(fakeDb(rows) as any, HIS_INVOICE);
    expect(data.instalments.filter((i) => i.label === DOWN_PAYMENT_LABEL)).toHaveLength(1);
    expect(data.instalments).toHaveLength(6);
  });

  it('and the plan total reconciles to the invoice — ₹60,000, not ₹80,000', async () => {
    const rows = schedule({ total: 6000000, down: 2000000, n: 5 });
    const data = await loadInvoiceTplData(fakeDb(rows) as any, HIS_INVOICE);
    expect(data.instalments.reduce((t, i) => t + i.amount_minor, 0)).toBe(6000000);
    expect(data.sums.grand_total).toBe(6000000);
  });

  it('nothing paid stays nothing paid — the row does not claim the down payment was taken', async () => {
    const rows = schedule({ total: 6000000, down: 2000000, n: 5 });
    const data = await loadInvoiceTplData(fakeDb(rows) as any, HIS_INVOICE);
    expect(data.instalments.every((i) => i.paid_minor === 0)).toBe(true);
    expect(data.sums.amount_paid).toBe(0);
  });

  it('a down payment that WAS taken reports exactly what the schedule says, no more', async () => {
    const rows = schedule({ total: 6000000, down: 2000000, n: 5, paid: [2000000, 800000, 0, 0, 0, 0] });
    const data = await loadInvoiceTplData(fakeDb(rows) as any, HIS_INVOICE);
    expect(data.instalments[0].paid_minor).toBe(2000000);
    expect(data.instalments[1].paid_minor).toBe(800000);
    expect(data.instalments.reduce((t, i) => t + i.paid_minor, 0)).toBe(2800000);
  });

  it('the numbering runs 1..n with no gap and no "-" row', async () => {
    const rows = schedule({ total: 6000000, down: 2000000, n: 5 });
    const data = await loadInvoiceTplData(fakeDb(rows) as any, HIS_INVOICE);
    expect(data.instalments.map((i) => i.seq_no)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(data.instalments.some((i) => i.seq_no === 0)).toBe(false);
  });

  it('a plan with NO down payment is unaffected', async () => {
    const rows = schedule({ total: 4000000, down: 0, n: 4 });
    const data = await loadInvoiceTplData(fakeDb(rows, 0) as any, HIS_INVOICE);
    expect(data.instalments.some((i) => i.label === DOWN_PAYMENT_LABEL)).toBe(false);
    expect(data.instalments.map((i) => i.seq_no)).toEqual([1, 2, 3, 4]);
  });

  it('an enrolment with no plan prints no schedule at all', async () => {
    const db = fakeDb([]) as any;
    db.one = async (sql: string) => (/FROM payment_plan pp/.test(sql) ? null : { id: 15, net_fee_minor: 0, exam_fee_minor: 0, paid_minor: 0 });
    const data = await loadInvoiceTplData(db, HIS_INVOICE);
    expect(data.instalments).toEqual([]);
  });

  it('the loader no longer reads down_payment_minor off the plan at all', async () => {
    const db = fakeDb(schedule({ total: 6000000, down: 2000000, n: 5 })) as any;
    await loadInvoiceTplData(db, HIS_INVOICE);
    const planSql = db.calls.find((s: string) => /FROM payment_plan pp\n/.test(s) || /^\s*SELECT pp\.id/.test(s));
    expect(planSql).toBeTruthy();
    expect(planSql).not.toMatch(/down_payment_minor/);
  });
});

describe('FB-2026-087 — what the invoice now prints', () => {
  const on = () => {
    const cfg = defaultConfig('professional');
    cfg.sections = cfg.sections.map((s) => (s.key === 'instalments' ? { ...s, visible: true } : s));
    return cfg;
  };
  type Drawn = { x: number; y: number; text: string };
  const drawn = (buf: Buffer): Drawn[] => {
    const re = /BT \/(F\d+) ([\d.-]+) Tf [\d.-]+ [\d.-]+ [\d.-]+ rg 1 0 0 1 ([\d.-]+) ([\d.-]+) Tm \(((?:\\.|[^\\)])*)\) Tj ET/g;
    const raw = buf.toString('latin1'); const out: Drawn[] = []; let m: RegExpExecArray | null;
    while ((m = re.exec(raw))) out.push({ x: Number(m[3]), y: Number(m[4]), text: m[5].replace(/\\([()\\])/g, '$1') });
    return out;
  };

  /** his plan, as the renderer receives it after the fix */
  const hisData = (): InvoiceTplData => ({
    ...sampleTplData(),
    instalments: schedule({ total: 6000000, down: 2000000, n: 5 }).map((r) => ({ ...r, due_date: r.due_date })),
  });

  it('SANITY: the check can see the table at all', () => {
    const d = drawn(renderInvoiceTemplate(on(), hisData()));
    expect(d.some((t) => t.text.includes('INSTALMENT PLAN'))).toBe(true);
    expect(d.some((t) => t.text.includes(DOWN_PAYMENT_LABEL))).toBe(true);
  });

  it('"Down payment" is drawn exactly once', () => {
    const d = drawn(renderInvoiceTemplate(on(), hisData()));
    expect(d.filter((t) => t.text === DOWN_PAYMENT_LABEL)).toHaveLength(1);
  });

  it('the Total line reads the plan total, not the plan total plus the down payment', () => {
    const d = drawn(renderInvoiceTemplate(on(), hisData()));
    const total = d.find((t) => t.text === 'Total');
    expect(total).toBeTruthy();
    const onTotalRow = d.filter((t) => Math.abs(t.y - total!.y) < 0.5).map((t) => t.text);
    expect(onTotalRow).toContain('60,000.00');
    expect(onTotalRow).not.toContain('80,000.00');
  });

  it('no row is numbered "-" any more', () => {
    const d = drawn(renderInvoiceTemplate(on(), hisData()));
    const nums = d.filter((t) => t.text === '-' && t.x < 80);
    expect(nums).toHaveLength(0);
  });

  it('the sample preview shows the same shape the real data has', () => {
    const s = sampleTplData();
    expect(s.instalments.filter((i) => i.label === DOWN_PAYMENT_LABEL)).toHaveLength(1);
    expect(s.instalments[0].seq_no).toBe(1);
    expect(s.instalments.some((i) => i.seq_no === 0)).toBe(false);
  });
});
