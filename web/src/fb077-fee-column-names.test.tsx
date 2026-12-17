/**
 * FB-2026-077 (client, 16 Dec 2026, Finance & Collections › Fee Management):
 *   "the name of this column is due fee, you can rename it as current due … and the balance is the
 *    column, rename it as total balance, not only balance but total balance."
 *
 * A rename only — the two numbers themselves are unchanged: "Current Due" is the instalment that is
 * due now (outstanding_minor) and "Total Balance" is the whole enrolment's outstanding (balance_minor).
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

  it('exports the CSV with the renamed headings', () => {
    expect(SRC).toMatch(/current_due: \(Number\(r\.outstanding_minor\) \/ 100\)/);
    expect(SRC).toMatch(/total_balance: \(Number\(r\.balance_minor \?\? r\.outstanding_minor\) \/ 100\)/);
  });
});
