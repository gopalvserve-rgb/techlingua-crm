/**
 * FB-2026-101 (client, 30 Dec 2026, Finance & Collections › Fee Management) — the follow-up to
 * FB-2026-093, filmed the day after it went live. He confirms that fix ("the fees management was
 * absolutely correct … nothing due in December month, this is absolutely correct") and then asks
 * for the ARREARS to be added into the same column:
 *
 *   "In the current due, current month and in the past month if there is a due, then they both
 *    should be added … suppose someone could not give instalments in November for any reason, that
 *    amount will disappear in December, because December will be shown here, November will not be
 *    shown here … past instalments, all the balance which is crossed, that and current month, both
 *    should be added and shown here … if the past is its full pay, then the current month should be
 *    shown … here in the front, past due plus current month due, you have to add both, here you
 *    have to write the line according to that."
 *
 * The server decides WHICH instalments count and publishes the arrears part as `past_due_minor`
 * (see the api spec). The screen's half is the fold — `groupDuesByEnrolment` has to SUM the new
 * column the same way it sums the other one, or a student with a November and a December
 * instalment shows only one of them — and the cell, which has to say how much of the figure is
 * already overdue rather than quietly printing a bigger anonymous number.
 */
import { describe, it, expect } from 'vitest';
import { groupDuesByEnrolment } from './paymentplans';

const RAW = (import.meta as unknown as { glob: (p: string, o: object) => Record<string, string> })
  .glob('./*.tsx', { query: '?raw', import: 'default', eager: true });
const SRC = RAW['./paymentplans.tsx']!;

/**
 * The student he describes: an instalment missed in NOVEMBER and one falling due in DECEMBER.
 * The server has already applied the month rule, so a row carries the figures it computed —
 * November's row is `past_due_minor` AND `current_due_minor` (it is "due up to this month"),
 * December's is `current_due_minor` only, a 2027 row is neither.
 */
const row = (over: Record<string, unknown>) => ({
  due_id: `inst:${over.seq_no ?? 1}`, source: 'installment', enrolment_id: 53, enrolment_no: 'SPA-003',
  seq_no: 1, due_date: '2026-12-27', amount_minor: 300000, paid_minor: 0,
  outstanding_minor: 300000, current_due_minor: 300000, past_due_minor: 0,
  balance_minor: 1500000, enrolment_paid_minor: 1500000, overdue_days: 0, bucket: 'not_due',
  ...over,
});
const november = (over: Record<string, unknown> = {}) => row({
  seq_no: 1, due_date: '2026-11-27', current_due_minor: 300000, past_due_minor: 300000,
  overdue_days: 34, bucket: 'd31_60', ...over,
});
const december = (over: Record<string, unknown> = {}) => row({
  seq_no: 2, due_date: '2026-12-27', current_due_minor: 500000, past_due_minor: 0, amount_minor: 500000,
  outstanding_minor: 500000, ...over,
});
const future = (over: Record<string, unknown> = {}) => row({
  seq_no: 3, due_date: '2027-03-27', current_due_minor: 0, past_due_minor: 0, ...over,
});

describe('FB-2026-101 — the fold adds the arrears to this month', () => {
  it('SELF-CHECK: the fold really does collapse an enrolment\'s instalments into one row', () => {
    const out = groupDuesByEnrolment([november(), december(), future()]);
    expect(out).toHaveLength(1);
    expect(out[0].due_count).toBe(3);
  });

  it('HIS CASE — a missed November plus December is ONE figure, 8,000, not 5,000', () => {
    const [g] = groupDuesByEnrolment([november(), december()]);
    expect(Number(g.current_due_minor)).toBe(800000);
    expect(Number(g.past_due_minor)).toBe(300000);
  });

  it('three months of arrears all add up — "one month, two months, three months, whatever"', () => {
    const [g] = groupDuesByEnrolment([
      november({ seq_no: 1, due_date: '2026-09-27' }),
      november({ seq_no: 2, due_date: '2026-10-27' }),
      november({ seq_no: 3, due_date: '2026-11-27' }),
      december({ seq_no: 4 }),
    ]);
    expect(Number(g.current_due_minor)).toBe(300000 * 3 + 500000);
    expect(Number(g.past_due_minor)).toBe(300000 * 3);
  });

  it('a FUTURE instalment is still left out of both figures', () => {
    const [g] = groupDuesByEnrolment([december(), future(), future({ seq_no: 4, due_date: '2027-04-27' })]);
    expect(Number(g.current_due_minor)).toBe(500000);
    expect(Number(g.past_due_minor)).toBe(0);
  });

  it('"if the past is its full pay, then the current month should be shown" — no arrears, no line', () => {
    const [g] = groupDuesByEnrolment([december()]);
    expect(Number(g.current_due_minor)).toBe(500000);
    expect(Number(g.past_due_minor)).toBe(0);
  });

  it('arrears only, nothing due this month — the figure is still the arrears, not zero', () => {
    const [g] = groupDuesByEnrolment([november(), future()]);
    expect(Number(g.current_due_minor)).toBe(300000);
    expect(Number(g.past_due_minor)).toBe(300000);
  });

  it('a row that carries no past_due_minor at all folds to 0, never NaN', () => {
    const { past_due_minor: _drop, ...bare } = december();
    const [g] = groupDuesByEnrolment([bare, december({ seq_no: 9 })]);
    expect(Number(g.past_due_minor)).toBe(0);
    expect(Number.isNaN(Number(g.past_due_minor))).toBe(false);
  });

  it('Total Balance is untouched by any of it', () => {
    const [g] = groupDuesByEnrolment([november(), december()]);
    expect(Number(g.balance_minor)).toBe(1500000);
  });

  it('two enrolments keep their own figures', () => {
    const out = groupDuesByEnrolment([
      november(), december(),
      december({ enrolment_id: 61, due_id: 'inst:61', current_due_minor: 700000, past_due_minor: 0 }),
    ]);
    expect(Number(out.find((r) => r.enrolment_id === 53)!.current_due_minor)).toBe(800000);
    expect(Number(out.find((r) => r.enrolment_id === 61)!.current_due_minor)).toBe(700000);
    expect(Number(out.find((r) => r.enrolment_id === 61)!.past_due_minor)).toBe(0);
  });
});

describe('FB-2026-101 — the cell and the export say what the figure is made of', () => {
  it('the cell reads past_due_minor, not a figure it works out itself', () => {
    expect(SRC).toContain('const past = Number(r.past_due_minor ?? 0);');
  });

  it('when arrears are included the cell SAYS so', () => {
    expect(SRC).toContain('incl. {fmtINR(past)} overdue');
  });

  it('with no arrears the cell names the month instead, so the line is never blank', () => {
    expect(SRC).toContain('{istMonthShort()} instalment');
  });

  it('the zero says "up to" the month now, because the arrears are counted in it', () => {
    expect(SRC).toContain('nothing due up to {istMonthShort()}');
    expect(SRC).not.toContain('nothing due in {istMonthShort()}');
  });

  it('the export carries the same combined figure AND the overdue part', () => {
    expect(SRC).toContain('current_due: (Number(r.current_due_minor ?? 0) / 100).toFixed(2),');
    expect(SRC).toContain('overdue_included: (Number(r.past_due_minor ?? 0) / 100).toFixed(2),');
  });

  it('the fold sums the new column (the screen half of the bug)', () => {
    expect(SRC).toContain('g.past_due_minor = Number(g.past_due_minor ?? 0) + Number(r.past_due_minor ?? 0);');
  });
});
