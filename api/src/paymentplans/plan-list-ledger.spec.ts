import { PlanService } from './plan.service';

/**
 * FB-2026-028 — the Fee ledger opened from a Payment Plans row is the ENROLMENT's ledger.
 * The list row therefore has to carry the enrolment's own figures (exam fee, what the receipts
 * add up to, the balance) and the student profile, exactly as the Admissions & Enrolment and
 * Fee Management rows do; otherwise the modal shows Received ₹0 / Balance ₹0 on a plan that has
 * been half paid. Captures the SQL the service builds — no database needed.
 */
describe('payment plan list — the row carries the enrolment numbers the Fee ledger needs', () => {
  const run = async () => {
    let sql = '';
    const db = {
      query: async (s: string) => { sql = s; return []; },
      one: async () => null,
      tx: async (fn: any) => fn({ query: async () => ({ rows: [] }) }),
    } as any;
    const resolver = { buildScopeWhere: () => 'TRUE' } as any;
    const svc = new PlanService(db, resolver);
    await svc.list({} as any, {});
    return sql;
  };

  it('selects the enrolment id, number and net fee', async () => {
    const sql = await run();
    expect(sql).toMatch(/pp\.enrolment_id/);
    expect(sql).toMatch(/e\.enrolment_no/);
    expect(sql).toMatch(/e\.net_fee_minor/);
  });

  it('selects the enrolment exam fee, student profile, receipts paid and the balance', async () => {
    const sql = await run();
    expect(sql).toMatch(/COALESCE\(e\.exam_fee_minor, 0\) AS exam_fee_minor/);
    expect(sql).toMatch(/e\.student_profile_id/);
    expect(sql).toMatch(/AS enrolment_paid_minor/);
    expect(sql).toMatch(/AS balance_minor/);
  });

  it('the paid figure comes from live fee receipts, not from the instalments', async () => {
    const sql = await run();
    // net fee + exam fee - receipts, the same arithmetic the enrolment list uses
    expect(sql).toMatch(/\(e\.net_fee_minor \+ COALESCE\(e\.exam_fee_minor, 0\)\) - COALESCE\(fr\.paid_minor, 0\) AS balance_minor/);
    expect(sql).toMatch(/FROM fee_receipt f WHERE f\.enrolment_id = e\.id AND f\.deleted_at IS NULL/);
  });

  it('still reports what the plan itself scheduled and collected', async () => {
    const sql = await run();
    expect(sql).toMatch(/AS scheduled_minor/);
    expect(sql).toMatch(/AS paid_minor/);
    expect(sql).toMatch(/AS overdue_count/);
  });
});
