/**
 * FB-2026-093 (client, 26 Dec 2026, Finance & Collections › Fee Management) — "Current due and
 * total balance, both are showing equal. Current due means the upcoming amount … just the next
 * instalment. We have kept the total balance separately here." He receipts 15,000 on camera and
 * shows both columns still equal afterwards.
 *
 * His rule: an instalment falling due in the CURRENT calendar month is the Current Due; nothing
 * falling due this month means ZERO. "If the payment does not come in that month then it will show
 * zero … next month when the calendar changes, in January it will automatically add there."
 *
 * The server decides WHICH instalment counts (see the api spec). The screen's own half of the bug
 * is `groupDuesByEnrolment`: it folds every open instalment of an enrolment into one row and SUMS
 * `outstanding_minor`, which made Current Due the whole outstanding by construction — on a planned
 * enrolment exactly as much as on an unplanned one. That fold is real logic and it is what these
 * tests drive.
 */
import { describe, it, expect } from 'vitest';
import { groupDuesByEnrolment } from './paymentplans';

const RAW = (import.meta as unknown as { glob: (p: string, o: object) => Record<string, string> })
  .glob('./*.tsx', { query: '?raw', import: 'default', eager: true });
const SRC = RAW['./paymentplans.tsx']!;

/**
 * His own enrolment, SPA-003 (id 53, live): gross 41,000 · discount 11,000 · net 30,000, a 15,000
 * down payment due 27 Dec that he paid on camera, then five 3,000 instalments Jan–May 2027.
 * Balance after the receipt = 15,000. Today is in DECEMBER, so with the down payment settled
 * nothing else falls due this month.
 */
const row = (over: Record<string, unknown>) => ({
  due_id: `inst:${over.seq_no ?? 1}`, source: 'installment', enrolment_id: 53, enrolment_no: 'SPA-003',
  seq_no: 1, due_date: '2027-01-27', amount_minor: 300000, paid_minor: 0,
  outstanding_minor: 300000, current_due_minor: 0,
  balance_minor: 1500000, enrolment_paid_minor: 1500000, overdue_days: 0, bucket: 'not_due',
  ...over,
});

describe('FB-2026-093 — folding an enrolment\'s instalments keeps Current Due to this month', () => {
  it('the check itself works: the fold really does collapse five instalments into one row', () => {
    const rows = [1, 2, 3, 4, 5].map((n) => row({ seq_no: n, due_date: `2027-0${n}-27` }));
    const out = groupDuesByEnrolment(rows);
    expect(out).toHaveLength(1);
    expect(out[0].due_count).toBe(5);
  });

  it('five instalments, NONE of them this month → Current Due 0, Total Balance 15,000', () => {
    const rows = [1, 2, 3, 4, 5].map((n) => row({ seq_no: n, due_date: `2027-0${n}-27` }));
    const [g] = groupDuesByEnrolment(rows);
    expect(Number(g.current_due_minor)).toBe(0);
    // and the two columns no longer agree, which was the whole complaint
    expect(Number(g.balance_minor)).toBe(1500000);
    expect(Number(g.current_due_minor)).not.toBe(Number(g.balance_minor));
  });

  it('the one instalment that IS due this month is what Current Due shows', () => {
    const rows = [
      row({ seq_no: 1, due_date: '2026-12-27', current_due_minor: 300000 }),
      row({ seq_no: 2, due_date: '2027-01-27' }),
      row({ seq_no: 3, due_date: '2027-02-27' }),
    ];
    const [g] = groupDuesByEnrolment(rows);
    expect(Number(g.current_due_minor)).toBe(300000);
    expect(Number(g.outstanding_minor)).toBe(900000); // the whole open schedule, unchanged
  });

  it('two instalments in the same month add up — it is "this month", not "the next one"', () => {
    const rows = [
      row({ seq_no: 1, due_date: '2026-12-05', current_due_minor: 300000 }),
      row({ seq_no: 2, due_date: '2026-12-27', current_due_minor: 500000 }),
      row({ seq_no: 3, due_date: '2027-01-27' }),
    ];
    const [g] = groupDuesByEnrolment(rows);
    expect(Number(g.current_due_minor)).toBe(800000);
  });

  it('a part-paid instalment contributes only what is still owed on it', () => {
    const rows = [row({ seq_no: 1, due_date: '2026-12-27', amount_minor: 1500000, paid_minor: 1000000, outstanding_minor: 500000, current_due_minor: 500000 })];
    const [g] = groupDuesByEnrolment(rows);
    expect(Number(g.current_due_minor)).toBe(500000);
  });

  it('an enrolment with no plan folds to a Current Due of zero, balance intact', () => {
    const rows = [row({ due_id: 'enr:45', source: 'unplanned', enrolment_id: 45, enrolment_no: 'SAPFI09-002',
      due_date: null, amount_minor: 2650000, paid_minor: 0, outstanding_minor: 2650000,
      current_due_minor: 0, balance_minor: 2650000, enrolment_paid_minor: 0 })];
    const [g] = groupDuesByEnrolment(rows);
    expect(Number(g.current_due_minor)).toBe(0);
    expect(Number(g.balance_minor)).toBe(2650000);
  });

  it('two enrolments stay two rows, each with its own Current Due', () => {
    const rows = [
      row({ seq_no: 1, due_date: '2026-12-27', current_due_minor: 300000 }),
      row({ due_id: 'inst:9', enrolment_id: 61, enrolment_no: 'JP05-001', seq_no: 1,
        due_date: '2027-03-27', outstanding_minor: 700000, current_due_minor: 0, balance_minor: 700000 }),
    ];
    const out = groupDuesByEnrolment(rows);
    expect(out).toHaveLength(2);
    expect(Number(out.find((r) => r.enrolment_id === 53)!.current_due_minor)).toBe(300000);
    expect(Number(out.find((r) => r.enrolment_id === 61)!.current_due_minor)).toBe(0);
  });

  it('a row the server sent without the field is read as zero, never as the balance', () => {
    const { current_due_minor: _drop, ...bare } = row({ seq_no: 1 });
    const [g] = groupDuesByEnrolment([bare]);
    expect(Number(g.current_due_minor)).toBe(0);
  });
});

describe('FB-2026-093 — the column and the export read the new figure', () => {
  it('the Current Due cell is fed by current_due_minor, not the row\'s outstanding', () => {
    expect(SRC).toContain('const cur = Number(r.current_due_minor ?? 0);');
    expect(SRC).toContain('dues-current-');
  });

  it('a zero says which month it is about, so it reads as an answer not an empty cell', () => {
    // FB-2026-101 widened the figure to "up to this month" (arrears included), so the zero says so.
    expect(SRC).toContain('nothing due up to {istMonthShort()}');
    expect(SRC).toContain("month: 'short', timeZone: 'Asia/Kolkata'");
  });

  it('the month is read at RENDER time — never a module-level constant (the 12 Dec lesson)', () => {
    expect(SRC).toMatch(/const istMonthShort = \(\) =>/);
    expect(SRC).not.toMatch(/^const THIS_MONTH =/m);
  });

  it('the CSV export carries the same figure the column shows', () => {
    expect(SRC).toContain('current_due: (Number(r.current_due_minor ?? 0) / 100).toFixed(2),');
  });

  it('Total Balance is untouched — still the whole outstanding, with paid-to-date under it', () => {
    expect(SRC).toContain('const bal = Number(r.balance_minor ?? r.outstanding_minor);');
    expect(SRC).toContain("'Fee Plan', 'Current Due', 'Total Balance', 'Payment Status'");
  });
});
