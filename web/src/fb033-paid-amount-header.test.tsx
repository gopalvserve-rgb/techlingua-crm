/**
 * FB-2026-033 (Md Alam, 1 Dec 2026) — "this is the fee receipt, the fee receipt record, when it
 * comes in the profile or in the fee management. The paid fees here are only 'Amount' written
 * here, it is confusing. Write the paid amount to it."
 *
 * The column holding what the student actually handed over was headed just "Amount" on every
 * receipt list, next to Total Fee / Net Fee / Due Fee columns that are also amounts. It now
 * reads "Paid Amount" on all of them.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { FeeLedgerModal } from './enrolmentfees';
import { RECEIPT_COL_LABELS } from './dyn';

vi.mock('./auth', () => ({ useAuth: () => ({ can: () => true, me: { user: { id: 3, name: 'Asha Rao' } } }) }));
vi.mock('./scope', () => ({ useScope: () => ({ scope: {} }) }));
const REF = { branches: [], verticals: [], courses: [], users: [], statuses: [], loaded: true, reload: () => undefined };
vi.mock('./refdata', async (orig) => {
  const actual = await orig<typeof import('./refdata')>();
  return { ...actual, useRef_: () => REF, toast: vi.fn() };
});
const RECEIPTS = [
  { id: 9001, receipt_no: 'RCP-0001', received_at: '2026-11-10', mode: 'cash', reference: '', amount_minor: 2000000, balance_minor: 4000000 },
];
vi.mock('./api', () => ({
  api: {
    get: (p: string) => Promise.resolve(p.startsWith('/fees/receipts') ? RECEIPTS : []),
    post: vi.fn().mockResolvedValue({}), patch: vi.fn().mockResolvedValue({}), del: vi.fn(), put: vi.fn(),
  },
  getToken: () => 't',
}));

const ENROL = { id: 71, enrolment_no: 'FRCH-2026-003', lead_name: 'pawan', net_fee_minor: 6000000, exam_fee_minor: 0, balance_minor: 4000000 };
const heads = () => [...document.querySelectorAll('th')].map((t) => t.textContent?.trim());

beforeEach(() => cleanup());

describe('FB-2026-033 — the receipt amount column says Paid Amount', () => {
  it('the fee ledger (profile + Admissions) heads the column "Paid Amount", not "Amount"', async () => {
    render(<FeeLedgerModal enrolment={ENROL} onClose={() => undefined} onChanged={() => undefined} />);
    await waitFor(() => expect(screen.getByText('RCP-0001')).toBeTruthy());
    expect(heads()).toContain('Paid Amount');
    expect(heads()).not.toContain('Amount');
  });

  it("the profile's Fee Receipt Records list offers Paid Amount as its column name", () => {
    expect(RECEIPT_COL_LABELS).toContain('Paid Amount');
    expect(RECEIPT_COL_LABELS).not.toContain('Amount');
    // the other money columns on the same list are untouched, so they stay distinguishable
    // ('Due Fee' left this list with FB-2026-049 — see fb049-receipt-due-after.test.tsx)
    for (const c of ['Total Fee', 'Net Fee', 'Due After Payment']) expect(RECEIPT_COL_LABELS).toContain(c);
  });
});
