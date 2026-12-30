/**
 * FB-2026-096 (client, 26 Dec 2026, Finance & Collections › Fee Management) — "a student converted
 * for two different verticals … both the courses are here … but in the fees management there is
 * only one enrolment fee … all the enrolment created should be seen here."
 *
 * The server now carries settled enrolments on the list (`source: 'settled'`, zero outstanding,
 * zero current due). The screen's part: say so on the row instead of claiming "Instalment 1", let
 * him narrow back to what is owed, and stop telling him there are no dues when the list is simply
 * filtered down to nothing.
 */
import { describe, it, expect } from 'vitest';
import { groupDuesByEnrolment } from './paymentplans';

const RAW = (import.meta as unknown as { glob: (p: string, o: object) => Record<string, string> })
  .glob('./*.tsx', { query: '?raw', import: 'default', eager: true });
const SRC = RAW['./paymentplans.tsx']!;

/** Abhishek Kumar as he is live: two enrolments, two verticals, both now paid up. */
const SETTLED = [
  { due_id: 'set:54', source: 'settled', enrolment_id: 54, enrolment_no: 'SAPFI09-003', seq_no: 1,
    student_name: 'abhishek kumar', vertical_id: 39, due_date: '2026-12-01',
    amount_minor: 2500000, paid_minor: 2500000, outstanding_minor: 0, current_due_minor: 0,
    enrolment_paid_minor: 2500000, balance_minor: 0, overdue_days: 0, bucket: 'not_due' },
  { due_id: 'set:55', source: 'settled', enrolment_id: 55, enrolment_no: 'SPE-003', seq_no: 1,
    student_name: 'abhishek kumar', vertical_id: 38, due_date: '2026-12-10',
    amount_minor: 1800000, paid_minor: 1800000, outstanding_minor: 0, current_due_minor: 0,
    enrolment_paid_minor: 1800000, balance_minor: 0, overdue_days: 0, bucket: 'not_due' },
];

describe('FB-2026-096 — both of a student\'s enrolments survive the per-enrolment fold', () => {
  it('the check itself works: the fold really runs over these rows', () => {
    expect(groupDuesByEnrolment(SETTLED)).toHaveLength(2);
  });

  it('two verticals stay TWO rows, each with its own enrolment number', () => {
    const out = groupDuesByEnrolment(SETTLED);
    expect(out.map((r) => r.enrolment_no).sort()).toEqual(['SAPFI09-003', 'SPE-003']);
    expect(new Set(out.map((r) => r.vertical_id)).size).toBe(2);
  });

  it('a settled row shows nothing owed, this month or at all', () => {
    for (const g of groupDuesByEnrolment(SETTLED)) {
      expect(Number(g.current_due_minor)).toBe(0);
      expect(Number(g.outstanding_minor)).toBe(0);
      expect(Number(g.balance_minor)).toBe(0);
    }
  });

  it('a settled enrolment still mixes with an owing one on the same student', () => {
    const owing = { ...SETTLED[1], due_id: 'inst:300', source: 'installment', enrolment_id: 56,
      enrolment_no: 'JP05-004', outstanding_minor: 300000, current_due_minor: 300000, balance_minor: 300000 };
    const out = groupDuesByEnrolment([...SETTLED, owing]);
    expect(out).toHaveLength(3);
    expect(Number(out.find((r) => r.enrolment_no === 'JP05-004')!.current_due_minor)).toBe(300000);
  });
});

describe('FB-2026-096 — how the settled row reads on screen', () => {
  it('says "Fully paid" rather than claiming an instalment', () => {
    expect(SRC).toContain("r.source === 'settled' ? <div className=\"sub\">Fully paid</div>");
  });

  it('offers a Fee state filter with his three cases', () => {
    expect(SRC).toContain("label=\"Fee state\"");
    expect(SRC).toContain("[['installment', 'On a plan'], ['unplanned', 'No plan'], ['settled', 'Fully paid']]");
    expect(SRC).toContain("qs.set('source', fSource.join(','))");
  });

  it('the Fee state filter starts empty — everything is shown, which is what he asked for', () => {
    expect(SRC).toContain('const [fSource, setFSource] = useState<string[]>([]);');
  });

  it('the empty message no longer claims every enrolment is paid up', () => {
    expect(SRC).not.toContain('No outstanding dues — every active enrolment is paid up.');
    expect(SRC).toContain('No enrolments match these filters.');
  });

  it('the outstanding KPI tiles are untouched — they still read the summary', () => {
    expect(SRC).toContain("{ lab: 'Total outstanding', val: s ? fmtINR(s.outstanding_minor) : '—', ic: 'rupee' }");
  });
});
