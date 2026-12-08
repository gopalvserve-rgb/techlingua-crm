/**
 * FB-2026-049 (Md Alam, 6 Dec 2026), the fourth time he has asked (FB-018 b, FB-038, FB-047, this) —
 * "once this receipt has been made, against this receipt, if there is such an 8,500 balance, then
 * there is such an 8,500 balance, this will be LOCKED … I have changed the old receipt's outstanding,
 * the new receipt's outstanding — the old one has also changed, this is a glitch. This is causing
 * problems in accounting. RC0073 — the current balance shown AT THAT TIME should be shown."
 *
 * The profile's Fee Receipt Records list printed `outstanding_minor` — the enrolment's balance
 * TODAY — identically on every row. The printed receipt and the standalone Fee Collection screen
 * ("Due After Payment") have shown the as-at figure since 5 Nov; the list now shows it too, from
 * the same arithmetic, next to today's Due Fee.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, cleanup, fireEvent, act, waitFor, screen } from '@testing-library/react';
import { StudentDetailModal, RECEIPT_COL_LABELS, ENROL_COL_LABELS } from './dyn';

vi.mock('./auth', () => ({ useAuth: () => ({ can: () => true, me: { user: { id: 3, name: 'Asha Rao' } } }) }));
vi.mock('./refdata', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./refdata')>();
  return { ...actual, toast: vi.fn() };
});

const STUDENT = { id: 33, student_no: 'STU-0033', full_name: 'ZZTEST Pooja', status: 'active', lead_id: 900 };
const base = {
  enrolment_id: 37, enrolment_no: 'DCH016-2026-001', mode: 'cash', reference: '',
  branch_name: 'Vikaspuri', vertical_name: 'BCL VKP', course_name: 'Diploma in Chinese Language',
  student_vertical_no: 'BCL_VKP01-2026-033', payment_plan: 'installments', net_fee_minor: 10960000,
  exam_fee_minor: 1000000, total_payable_minor: 11960000, total_fee_minor: 13700000,
  outstanding_minor: 8200000, course_status: 'active',
};
// The server now sends balance_after_minor per receipt (attachBalanceAfter) — Pooja's three.
const RECEIPTS = [
  { ...base, id: 45, receipt_no: 'RC-0072', amount_minor: 900000, received_at: '2026-12-07T02:31:58.529+05:30', paid_as_at_minor: 3760000, balance_after_minor: 8200000 },
  { ...base, id: 44, receipt_no: 'RC-0071', amount_minor: 900000, received_at: '2026-12-04T13:42:00.259+05:30', paid_as_at_minor: 2860000, balance_after_minor: 9100000 },
  { ...base, id: 43, receipt_no: 'RC-0070', amount_minor: 1960000, received_at: '2026-12-04T13:34:12.749+05:30', paid_as_at_minor: 1960000, balance_after_minor: 10000000 },
];

let RECS: any[] = RECEIPTS;
const profile = () => ({
  student: STUDENT, photo_url: null, siblings: [],
  academics: { current_batch: null, transfers: [], branch_transfers: [], waitlist: [],
    attendance: { summary: { total: 0, present: 0, absent: 0, late: 0, excused: 0, half_day: 0, present_pct: null }, records: [] },
    tests: [], assignments: [] },
  certificates: [], report_cards: [], vertical_ids: [],
  fees: { enrolments: [], receipts: RECS, vertical_ids: [],
    summary: { net_fee_minor: 10960000, collected_minor: 3760000, balance_minor: 8200000, receipt_count: 3 } },
});
const get = vi.fn((...a: any[]) => (String(a[0] ?? '').includes('/profile') ? Promise.resolve(profile()) : Promise.resolve([])));
vi.mock('./api', () => ({ api: { get: (...a: any[]) => (get as any)(...a), post: vi.fn(() => Promise.resolve({})), patch: vi.fn(), del: vi.fn(), put: vi.fn() }, getToken: () => 't' }));

const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); }); };
const railBtn = (label: string) =>
  [...document.querySelectorAll('.fbp-rail button')].find((b) => b.textContent === label) as HTMLButtonElement | undefined;
const openFees = async () => {
  render(<StudentDetailModal student={STUDENT} onClose={() => undefined} onChanged={() => undefined} />);
  await waitFor(() => expect(get).toHaveBeenCalled());
  await flush();
  fireEvent.click(railBtn('Fee Management')!);
  await flush();
};
const tableWith = (head: string) => [...document.querySelectorAll('.minitbl')]
  .find((t) => [...t.querySelectorAll('thead th')].some((h) => h.textContent === head))!;

beforeEach(() => { cleanup(); get.mockClear(); RECS = RECEIPTS; });

describe('FB-2026-049 — the receipt row shows the balance AS AT that receipt, locked', () => {
  it('the list offers "Due After Payment" right after Paid Amount', () => {
    const i = RECEIPT_COL_LABELS.indexOf('Paid Amount');
    expect(RECEIPT_COL_LABELS[i + 1]).toBe('Due After Payment');
  });

  it('each receipt prints its OWN balance — the three are different', async () => {
    await openFees();
    expect(screen.getByTestId('receipt-due-after-43').textContent).toContain('1,00,000');
    expect(screen.getByTestId('receipt-due-after-44').textContent).toContain('91,000');
    expect(screen.getByTestId('receipt-due-after-45').textContent).toContain('82,000');
  });

  // FB-2026-049, re-opened 7 Dec: "is any required column now 'due Fee' why we should not remove
  // this?" — today's balance was the same number on every row of the same course, which is what
  // made the receipts look wrong to begin with. It is off the receipts list and stays on the two
  // lists where it is one number per row.
  it("today's Due Fee is NOT on the receipts list any more — only the locked Due After Payment", async () => {
    await openFees();
    const tbl = tableWith('Due After Payment');
    const heads = [...tbl.querySelectorAll('thead th')].map((h) => h.textContent);
    expect(heads).not.toContain('Due Fee');
    expect(heads.filter((h) => h === 'Due After Payment')).toHaveLength(1);
    expect(RECEIPT_COL_LABELS).not.toContain('Due Fee');
  });

  it('Due Fee stays on Course Enrollment / Fee Management, where it is one number per course', () => {
    expect(ENROL_COL_LABELS).toContain('Due Fee');
  });

  it('an overpaid receipt reads ₹0 and never a minus (the server sends the raw figure)', async () => {
    RECS = [{ ...base, id: 99, receipt_no: 'RC-0099', amount_minor: 13000000, received_at: '2026-12-07', paid_as_at_minor: 13000000, balance_after_minor: -1040000 }];
    await openFees();
    const t = screen.getByTestId('receipt-due-after-99').textContent ?? '';
    expect(t).not.toContain('-');
    expect(t).not.toContain('−');
    expect(t).toContain('0');
  });

  it('a row the server could not work a balance out for shows a dash, not ₹0', async () => {
    RECS = [{ ...base, id: 98, receipt_no: 'RC-0098', amount_minor: 100000, received_at: '2026-12-07', balance_after_minor: null }];
    await openFees();
    expect(screen.getByTestId('receipt-due-after-98').textContent).toBe('—');
  });

  it('the header and every row stay the same width', async () => {
    await openFees();
    const tbl = tableWith('Due After Payment');
    for (const tr of tbl.querySelectorAll('tbody tr')) expect(tr.querySelectorAll('td').length).toBe(tbl.querySelectorAll('thead th').length);
  });
});
