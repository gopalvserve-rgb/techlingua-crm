/**
 * FB-2026-039 (client, 1 Dec 2026; chased again 11 Dec "still this is pending") —
 *   "here the payment plan is showing four installments … the down payment is also counting the
 *    installments … the installment should be three, the first payment is the down payment …
 *    if we have taken the down payment and set up, then the number of installments created
 *    after that should be shown."
 *
 * The cause is structural: generateSchedule() writes the down payment as the plan's FIRST
 * `installment` row (there is no flag column on that table — the row's label is the marker), so
 * every list that counted rows added the down payment in. These tests pin the two halves:
 *
 *  (1) the down payment really is a row, labelled with DOWN_PAYMENT_LABEL and nothing else is;
 *  (2) installmentCountSql() — the single count the Admissions & Enrolment / Sale Closure /
 *      Master Directory plan label, the Fee Management plan label and the Payment Plans
 *      "Installments" column all now use — excludes exactly that row.
 */
import { DOWN_PAYMENT_LABEL, generateSchedule, installmentCountSql } from './schedule.util';

describe('FB-2026-039 — the down payment is not one of the instalments', () => {
  it('a down payment + 3 instalments is 4 rows, of which ONE is the down payment', () => {
    const rows = generateSchedule({
      plan_type: 'installment', total_minor: 4000000, down_payment_minor: 1000000,
      num_installments: 3, frequency: 'monthly', start_date: '2026-12-01',
    });
    expect(rows).toHaveLength(4);
    expect(rows.filter((r) => r.label === DOWN_PAYMENT_LABEL)).toHaveLength(1);
    // the client's own reading of the ledger: "down payment, 1 of 3, 2 of 3, 3 of 3"
    expect(rows.map((r) => r.label)).toEqual([
      DOWN_PAYMENT_LABEL, 'Installment 1 of 3', 'Installment 2 of 3', 'Installment 3 of 3',
    ]);
    // the down payment is row #1 and it still sums to the fee
    expect(rows[0].seq_no).toBe(1);
    expect(rows.reduce((a, r) => a + r.amount_minor, 0)).toBe(4000000);
  });

  it('with no down payment every row is an instalment', () => {
    const rows = generateSchedule({
      plan_type: 'installment', total_minor: 3000000, num_installments: 3,
      frequency: 'monthly', start_date: '2026-12-01',
    });
    expect(rows).toHaveLength(3);
    expect(rows.some((r) => r.label === DOWN_PAYMENT_LABEL)).toBe(false);
  });

  it('the shared count excludes the down-payment row, and only that row', () => {
    const sql = installmentCountSql('cp');
    expect(sql).toContain('FROM installment ci');
    expect(sql).toContain('ci.plan_id = cp.id');
    // the label the generator actually writes — not a second, drifting copy of the string
    expect(sql).toContain(`ci.label IS DISTINCT FROM '${DOWN_PAYMENT_LABEL}'`);
    // IS DISTINCT FROM, not <>, so a legacy row with a NULL label still counts as an instalment
    expect(sql).not.toContain('ci.label <>');
  });

  it('takes the caller\'s aliases, so one definition serves every list', () => {
    expect(installmentCountSql('pp', 'i')).toContain('FROM installment i');
    expect(installmentCountSql('pp', 'i')).toContain('i.plan_id = pp.id');
  });
});
