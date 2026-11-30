/**
 * FB-2026-028 (Md Alam, 30 Nov 2026) — "the fee ledger you have put in the payment plan is not
 * working. You don't know how much the net fee is, how much was received, the balance ... in
 * Admissions & Enrolment it shows properly, the whole ledger. You should have the SAME fee
 * ledger in the payment plan."
 *
 * The ⋮ › Fee Ledger added for FB-2026-023 handed the shared modal the PLAN row. The modal reads
 * `enrolment.id`, which on a plan row is the PLAN's id — so it asked for the receipts of a
 * different record and showed Received ₹0, Balance ₹0 and "No payment plan has been set up yet"
 * on a plan with ₹30,000 already paid. The row is mapped to the same enrolment shape Fee
 * Management uses, and the list query carries the enrolment's own exam fee / paid / balance.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { PaymentPlansScreen } from './paymentplans';

vi.mock('./auth', () => ({ useAuth: () => ({ can: () => true, me: { user: { id: 3, name: 'Asha Rao' } } }) }));
vi.mock('./scope', () => ({ useScope: () => ({ scope: {} }) }));

const REF = {
  branches: [{ id: 9, name: 'Vikaspuri' }], verticals: [{ id: 1, name: 'BCL', branch_id: 9 }],
  courses: [], users: [], statuses: [], loaded: true, reload: () => undefined,
};
vi.mock('./refdata', async (orig) => {
  const actual = await orig<typeof import('./refdata')>();
  return { ...actual, useRef_: () => REF, toast: vi.fn() };
});

// the plan's id (500) is deliberately NOT the enrolment's id (71) — that was the whole bug
const PLANS = [
  { id: 500, enrolment_id: 71, enrolment_no: 'FRCH-2026-003', student_name: 'pawan',
    course_name: 'French Language', plan_type: 'installment', frequency: 'monthly', installment_count: 3,
    total_minor: 6000000, net_fee_minor: 6000000, exam_fee_minor: 0, scheduled_minor: 6000000,
    paid_minor: 3000000, enrolment_paid_minor: 3000000, balance_minor: 3000000,
    overdue_count: 0, branch_name: 'Vikaspuri', vertical_name: 'BCL', status: 'active', student_profile_id: 14 },
];
const RECEIPTS = [
  { id: 9001, receipt_no: 'RCP-0001', received_at: '2026-11-10', mode: 'cash', reference: '', amount_minor: 2000000, balance_minor: 4000000 },
  { id: 9002, receipt_no: 'RCP-0002', received_at: '2026-11-20', mode: 'upi', reference: 'UPI1', amount_minor: 1000000, balance_minor: 3000000 },
];

const paths: string[] = [];
const get = vi.fn((p: string) => {
  paths.push(p);
  if (p.startsWith('/payment-plans/summary')) return Promise.resolve({ active_plans: 1, scheduled_minor: 6000000, collected_minor: 3000000, outstanding_minor: 3000000 });
  if (p.startsWith('/payment-plans?enrolment_id=71')) return Promise.resolve([{ id: 500, status: 'active' }]);
  if (p.startsWith('/payment-plans')) return Promise.resolve(PLANS);
  if (p.startsWith('/fees/receipts?enrolment_id=71')) return Promise.resolve(RECEIPTS);
  return Promise.resolve([]);
});
vi.mock('./api', () => ({
  api: { get: (p: string) => get(p), post: vi.fn().mockResolvedValue({}), patch: vi.fn().mockResolvedValue({}), del: vi.fn().mockResolvedValue({}), put: vi.fn() },
  getToken: () => 't',
}));

const openLedger = async () => {
  render(<PaymentPlansScreen />);
  await waitFor(() => expect(screen.getAllByText('FRCH-2026-003').length).toBeGreaterThan(0));
  fireEvent.click(screen.getByTitle('Payment plan actions'));
  fireEvent.click(screen.getByText('Fee Ledger'));
  await screen.findByText('Fee ledger — FRCH-2026-003');
};

beforeEach(() => { cleanup(); paths.length = 0; get.mockClear(); });

describe('FB-2026-028 — Fee Ledger on a payment-plan row', () => {
  it('asks for the ENROLMENT, not the plan id', async () => {
    await openLedger();
    await waitFor(() => expect(paths.some((p) => p.startsWith('/fees/receipts?enrolment_id=71'))).toBe(true));
    // the plan's own id must never be used as an enrolment id
    expect(paths.some((p) => p.includes('enrolment_id=500'))).toBe(false);
    expect(paths.some((p) => p === '/payment-plans?enrolment_id=71')).toBe(true);
  });

  it('shows the same figures as the ledger on Admissions & Enrolment', async () => {
    await openLedger();
    expect(await screen.findByText('RCP-0001')).toBeTruthy();
    expect(screen.getByText('RCP-0002')).toBeTruthy();
    expect(screen.queryByText('No payments received yet.')).toBeNull();
    const kv = document.querySelector('.kv-grid') as HTMLElement;
    const val = (label: string) => [...kv.children].find((d) => d.querySelector('.kl')?.textContent === label)?.querySelector('.kvv')?.textContent;
    expect(val('Student')).toBe('pawan');
    expect(val('Net fee')).toMatch(/60,000/);
    expect(val('Received')).toMatch(/30,000/);   // was ₹0.00
    expect(val('Balance')).toMatch(/30,000/);    // was ₹0.00
  });

  it('the plan it finds is that enrolment\u2019s, so Re-setup plan is offered', async () => {
    await openLedger();
    expect(await screen.findByTestId('ledger-resetup')).toBeTruthy();
  });
});
