/**
 * FB-2026-077 (client, 16 Dec 2026, Finance & Collections › Fee Management):
 *   "the name of this column is due fee, you can rename it as current due … and the balance is the
 *    column, rename it as total balance, not only balance but total balance."
 *
 * A rename only — the two numbers themselves were unchanged at the time: "Current Due" was the row's
 * own outstanding (outstanding_minor) and "Total Balance" the whole enrolment's (balance_minor).
 * FB-2026-093 (26 Dec 2026) then changed WHAT Current Due means — this month's instalment
 * (current_due_minor), zero when nothing falls due this month. These tests are about the NAMES.
 */
import { describe, it, expect } from 'vitest';

const RAW = (import.meta as unknown as { glob: (p: string, o: object) => Record<string, string> })
  .glob('./*.tsx', { query: '?raw', import: 'default', eager: true });
const SRC = RAW['./paymentplans.tsx'];

describe('FB-2026-077 — the Fee Management column names', () => {
  it('reads "Current Due" and "Total Balance" in the Fee Management table header', () => {
    expect(SRC).toContain("'Fee Plan', 'Current Due', 'Total Balance', 'Payment Status'");
  });

  it('has no "Due Fee" or bare "Balance" column left on that header', () => {
    const cols = /cols=\{\['Student', 'Phone & Actions'[^\]]*\]\}/.exec(SRC!)?.[0] ?? '';
    expect(cols).not.toContain("'Due Fee'");
    expect(cols).not.toContain("'Balance'");
  });

  it('uses the same words in the Sort control, so the screen reads as one', () => {
    expect(SRC).toContain('Current due: high to low');
    expect(SRC).toContain('Current due: low to high');
    expect(SRC).not.toContain('Due fee: high to low');
  });

  it('exports the CSV under the renamed headings', () => {
    // FB-2026-093 (26 Dec 2026) changed WHICH figure `current_due` carries — this month's
    // instalment (`current_due_minor`) instead of the row's whole outstanding. The heading is what
    // FB-077 is about, and it is unchanged; the export must simply agree with the column.
    expect(SRC).toMatch(/current_due: \(Number\(r\.current_due_minor \?\? 0\) \/ 100\)/);
    expect(SRC).toMatch(/total_balance: \(Number\(r\.balance_minor \?\? r\.outstanding_minor\) \/ 100\)/);
  });
});
