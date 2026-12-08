import { FeeService } from './fee.service';
import { purposeOf, roomFor, skipsInstallments } from './purpose';

/**
 * FB-2026-038, re-opened by the client on 7 Dec 2026:
 *   "then how to collect exam fee there are no any option to collect exam fee, if we collect exam
 *    fee 10000 it deducts partial from planed installment so make option to collect seprat exam fee."
 *
 * Two separate defects, both proved here against the real service:
 *   1. a receipt was always applied to the instalment plan, so money taken for the exam fee marked
 *      a course-fee instalment paid;
 *   2. the collect cap was `net_fee_minor - paid` — the COURSE fee — while every screen's Due is
 *      net + exam - paid, so the exam fee was uncollectable once the course fee was settled
 *      ("already paid in full", with ₹10,000 still showing as due).
 */

/** A fake db that plays a scripted enrolment through the FOR UPDATE lock and remembers the
 *  INSERT's parameters, plus a PlanService that only records whether it was asked to apply. */
function feeSvc(enrolment: Record<string, unknown>) {
  const queries: { sql: string; params?: unknown[] }[] = [];
  const applied: { amount: number; installment: number | null }[] = [];
  const db = {
    one: async (sql: string) => {
      queries.push({ sql });
      if (/FROM organisation/.test(sql)) return { id: 1 };
      if (/FROM enrolment e/.test(sql)) return { id: 1, status: 'active', enrolment_no: 'DCH016-2026-001' };
      return null;
    },
    query: async (sql: string) => { queries.push({ sql }); return []; },
    tx: async (fn: any) => fn({
      query: async (sql: string, params: unknown[]) => {
        queries.push({ sql, params });
        if (/FOR UPDATE/.test(sql)) return { rows: [enrolment] };
        if (/RETURNING id/.test(sql)) return { rows: [{ id: 99 }] };
        return { rows: [] };
      },
    }),
  };
  const resolver = { buildScopeWhere: () => '1=1' };
  const numbering = { allocate: async () => 'RC-VP-0007' };
  const plans = {
    applyReceipt: async (_c: unknown, _rid: number, _eid: number, amount: number, inst: number | null) => {
      applied.push({ amount, installment: inst });
    },
  };
  return {
    svc: new FeeService(db as never, resolver as never, numbering as never, plans as never),
    queries, applied,
    insert: () => queries.find((q) => /INSERT INTO fee_receipt/.test(q.sql)),
  };
}

/** His own record: net ₹1,09,600 + exam ₹10,000, three receipts = ₹37,600 against the course fee. */
const POOJA = {
  id: 37, enrolment_no: 'DCH016-2026-001', net_fee_minor: 10_960_000, exam_fee_minor: 1_000_000,
  branch_id: 40, vertical_id: 38, lead_id: 55, status: 'active',
  paid_minor: 3_760_000, paid_course_minor: 3_760_000, paid_exam_minor: 0,
};

describe('the arithmetic of the two heads (pure)', () => {
  it('an absent purpose is the course fee — which is what every receipt before migration 146 was', () => {
    expect(purposeOf(undefined)).toBe('course_fee');
    expect(purposeOf('')).toBe('course_fee');
    expect(purposeOf('exam_fee')).toBe('exam_fee');
    expect(() => purposeOf('registration')).toThrow(/course fee or the exam fee/);
  });

  it('each head is capped by what IT owes, not by the enrolment total', () => {
    const f = { net_minor: 10_960_000, exam_minor: 1_000_000, paid_course_minor: 10_960_000, paid_exam_minor: 0 };
    expect(roomFor('course_fee', f).room_minor).toBe(0);        // course fee settled
    expect(roomFor('exam_fee', f).room_minor).toBe(1_000_000);  // and the exam fee is still collectable
  });

  it('a head that has somehow taken more than it owes leaves no room, never a negative one', () => {
    const f = { net_minor: 100, exam_minor: 0, paid_course_minor: 500, paid_exam_minor: 0 };
    expect(roomFor('course_fee', f).room_minor).toBe(0);
  });

  it('only the exam fee skips the instalment schedule', () => {
    expect(skipsInstallments('exam_fee')).toBe(true);
    expect(skipsInstallments('course_fee')).toBe(false);
  });
});

describe('FB-2026-038 — the exam fee is collected on its own', () => {
  it('an exam-fee payment is NOT applied to the instalments (his complaint, exactly)', async () => {
    const { svc, applied, insert } = feeSvc(POOJA);
    const r = await svc.collect({ enrolment_id: 37, amount: '10000', mode: 'cash', purpose: 'exam_fee' }, { id: 3 }, {} as never);
    expect(applied).toHaveLength(0);
    expect(r.purpose).toBe('exam_fee');
    expect(insert()!.params).toContain('exam_fee');
  });

  it('a course-fee payment still goes to the instalments, oldest due first', async () => {
    const { svc, applied, insert } = feeSvc(POOJA);
    await svc.collect({ enrolment_id: 37, amount: '9000', mode: 'cash', installment_id: 12 }, { id: 3 }, {} as never);
    expect(applied).toEqual([{ amount: 900_000, installment: 12 }]);
    expect(insert()!.params).toContain('course_fee');
  });

  it('the exam fee stays collectable after the COURSE fee is paid in full — it could not be, before', async () => {
    const paidUp = { ...POOJA, paid_minor: 10_960_000, paid_course_minor: 10_960_000 };
    const { svc } = feeSvc(paidUp);
    const r = await svc.collect({ enrolment_id: 37, amount: '10000', mode: 'cash', purpose: 'exam_fee' }, { id: 3 }, {} as never);
    expect(r.balance_minor).toBe(0);
    expect(r.fully_paid).toBe(true);
  });

  it('and a COURSE payment then says where the money that is still due actually sits', async () => {
    const paidUp = { ...POOJA, paid_minor: 10_960_000, paid_course_minor: 10_960_000 };
    const { svc } = feeSvc(paidUp);
    await expect(svc.collect({ enrolment_id: 37, amount: '10000', mode: 'cash' }, { id: 3 }, {} as never))
      .rejects.toThrow(/exam fee.*Exam fee' to collect|choose 'Exam fee'/);
  });

  it('more than the exam fee outstanding is refused, with the exam figures', async () => {
    const { svc } = feeSvc(POOJA);
    await expect(svc.collect({ enrolment_id: 37, amount: '15000', mode: 'cash', purpose: 'exam_fee' }, { id: 3 }, {} as never))
      .rejects.toThrow(/more than the exam fee outstanding/);
  });

  it('an exam-fee payment on a course that has no exam fee is refused, not silently taken', async () => {
    const { svc } = feeSvc({ ...POOJA, exam_fee_minor: 0 });
    await expect(svc.collect({ enrolment_id: 37, amount: '100', mode: 'cash', purpose: 'exam_fee' }, { id: 3 }, {} as never))
      .rejects.toThrow(/no exam fee/);
  });

  it('the course fee cannot swallow the exam fee: its cap is the course fee alone', async () => {
    const { svc } = feeSvc(POOJA);
    // course room = 1,09,600 - 37,600 = 72,000. The DUE on screen is 82,000 (it includes the exam
    // fee) — but 82,000 may not be taken as course fee, and the message says what may.
    await expect(svc.collect({ enrolment_id: 37, amount: '82000', mode: 'cash' }, { id: 3 }, {} as never))
      .rejects.toThrow(/outstanding ₹72,000\.00. Collect ₹72,000\.00 or less/);
    const ok = await svc.collect({ enrolment_id: 37, amount: '72000', mode: 'cash' }, { id: 3 }, {} as never);
    expect(ok.balance_minor).toBe(1_000_000);   // the exam fee, and nothing else, is left
    expect(ok.fully_paid).toBe(false);
  });

  it('an unknown head is a 400, not a receipt against something that does not exist', async () => {
    const { svc } = feeSvc(POOJA);
    await expect(svc.collect({ enrolment_id: 37, amount: '100', mode: 'cash', purpose: 'hostel' }, { id: 3 }, {} as never))
      .rejects.toThrow(/course fee or the exam fee/);
  });

  it('the returned balance is the whole enrolment\'s — net + exam - everything received', async () => {
    const { svc } = feeSvc(POOJA);
    const r = await svc.collect({ enrolment_id: 37, amount: '1000', mode: 'cash' }, { id: 3 }, {} as never);
    // 1,09,600 + 10,000 - 37,600 - 1,000 = 81,000
    expect(r.balance_minor).toBe(8_100_000);
  });

  it('the split is read inside the SAME lock as the insert — two clerks cannot both take the exam fee', async () => {
    const { svc, queries } = feeSvc(POOJA);
    await svc.collect({ enrolment_id: 37, amount: '10000', mode: 'cash', purpose: 'exam_fee' }, { id: 3 }, {} as never);
    const lock = queries.findIndex((q) => /FOR UPDATE/.test(q.sql));
    const insert = queries.findIndex((q) => /INSERT INTO fee_receipt/.test(q.sql));
    expect(lock).toBeGreaterThanOrEqual(0);
    expect(insert).toBeGreaterThan(lock);
    expect(queries[lock].sql).toMatch(/purpose = 'exam_fee'/);
  });
});
