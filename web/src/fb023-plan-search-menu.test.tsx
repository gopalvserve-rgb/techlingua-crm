/**
 * FB-2026-023 (client, 27 Nov 2026) — Admissions & Enrolment › Payment Plans.
 *
 * 1. "New enrollment has search and it works fine. Payment Plans › New plan is a drop-down —
 *    there are 10, 15, 20 students now; if there are thousands how many drops will we do?
 *    And there will be two people of the same name. This portion should also be of search."
 *    → the enrolment picker is a type-to-search box that asks the SERVER (enrolment number,
 *      student name or phone), not a <select> of every active enrolment.
 *
 * 2. "In front of it this option should be of 3 dots, like here — view, collect, change, reset."
 *    → the plan row carries the same ⋮ menu an enrolment row does.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import { EnrolmentFeeSetupModal } from './dyn';
import { PaymentPlansScreen } from './paymentplans';

let CAN: (p: string) => boolean = () => true;
vi.mock('./auth', () => ({ useAuth: () => ({ can: (p: string) => CAN(p), me: { user: { id: 3, name: 'Asha Rao' } } }) }));
vi.mock('./scope', () => ({ useScope: () => ({ scope: {} }) }));

const REF = {
  branches: [{ id: 9, name: 'Vikaspuri' }], verticals: [{ id: 1, name: 'BCL', branch_id: 9 }],
  courses: [], users: [], statuses: [], loaded: true, reload: () => undefined,
};
vi.mock('./refdata', async (orig) => {
  const actual = await orig<typeof import('./refdata')>();
  return { ...actual, useRef_: () => REF, toast: vi.fn() };
});

const ENROLMENTS = [
  { id: 71, enrolment_no: 'ENR-2026/0071', lead_name: 'Ajit Singh', phone: '9811111111',
    branch_name: 'Vikaspuri', vertical_name: 'BCL', course_name: 'IELTS', net_fee_minor: 4500000 },
  { id: 72, enrolment_no: 'ENR-2026/0072', lead_name: 'Ajit Kumar', phone: '9822222222',
    branch_name: 'Vikaspuri', vertical_name: 'BCL', course_name: 'Spoken English', net_fee_minor: 2500000 },
];

const PLANS = [
  { id: 500, enrolment_id: 71, enrolment_no: 'ENR-2026/0071', student_name: 'Ajit Singh',
    course_name: 'IELTS', plan_type: 'installment', frequency: 'monthly', installment_count: 3,
    total_minor: 4500000, net_fee_minor: 4500000, scheduled_minor: 4500000, paid_minor: 1500000,
    overdue_count: 0, branch_name: 'Vikaspuri', vertical_name: 'BCL', status: 'active' },
];

const paths: string[] = [];
const get = vi.fn((p: string) => {
  paths.push(p);
  if (p.startsWith('/enrolments')) return Promise.resolve(ENROLMENTS);
  if (p.startsWith('/payment-plans/summary')) {
    return Promise.resolve({ active_plans: 1, scheduled_minor: 4500000, collected_minor: 1500000, outstanding_minor: 3000000 });
  }
  if (p.startsWith('/payment-plans')) return Promise.resolve(PLANS);
  return Promise.resolve([]);
});
vi.mock('./api', () => ({
  api: {
    get: (p: string) => get(p),
    post: vi.fn().mockResolvedValue({}), patch: vi.fn().mockResolvedValue({}),
    del: vi.fn().mockResolvedValue({}), put: vi.fn(),
  },
  getToken: () => 't',
}));

beforeEach(() => { cleanup(); CAN = () => true; paths.length = 0; get.mockClear(); });

describe('FB-2026-023 (1) — New payment plan: the enrolment picker is SEARCHABLE', () => {
  it('is a search box, not a drop-down of every enrolment', async () => {
    render(<EnrolmentFeeSetupModal onClose={() => undefined} onSaved={() => undefined} />);
    const box = await screen.findByTestId('enrol-pick-search');
    expect((box as HTMLInputElement).placeholder).toMatch(/enrolment number \/ student name \/ phone/i);
    // the old behaviour — one GET that pulls the whole active list up front — is gone
    expect(paths.some((p) => p === '/enrolments?status=active')).toBe(false);
    expect(document.querySelector('select#fs-enr')).toBeNull();
    // the label still points at a real control
    expect(document.querySelector('label[for="fs-enr"]')).toBeTruthy();
    expect((box as HTMLInputElement).id).toBe('fs-enr');
  });

  it('typing asks the SERVER to search, so thousands of students never have to be scrolled', async () => {
    render(<EnrolmentFeeSetupModal onClose={() => undefined} onSaved={() => undefined} />);
    const box = await screen.findByTestId('enrol-pick-search');
    fireEvent.change(box, { target: { value: 'Ajit' } });
    await waitFor(() => expect(paths.some((p) => p.startsWith('/enrolments?status=active&q=Ajit'))).toBe(true),
      { timeout: 2000 });
    // two people of the same first name are told apart by enrolment no + course
    const hit = await screen.findByTestId('enrol-pick-71');
    expect(hit.textContent).toMatch(/ENR-2026\/0071/);
    expect(hit.textContent).toMatch(/IELTS/);
    expect(screen.getByTestId('enrol-pick-72').textContent).toMatch(/Spoken English/);
  });

  it('one character does not fire a search; picking one shows it with a Change button', async () => {
    render(<EnrolmentFeeSetupModal onClose={() => undefined} onSaved={() => undefined} />);
    const box = await screen.findByTestId('enrol-pick-search');
    fireEvent.change(box, { target: { value: 'A' } });
    await waitFor(() => expect(screen.getByText(/at least 2 characters/i)).toBeTruthy());
    expect(paths.some((p) => p.includes('&q=A&'))).toBe(false);

    fireEvent.change(box, { target: { value: 'Ajit' } });
    fireEvent.click(await screen.findByTestId('enrol-pick-71'));
    const picked = await screen.findByTestId('enrol-picked');
    expect(picked.textContent).toMatch(/ENR-2026\/0071/);
    expect(within(picked).getByTestId('enrol-pick-change')).toBeTruthy();
    // and it loaded THAT enrolment
    await waitFor(() => expect(paths.some((p) => p === '/enrolments/71')).toBe(true));
  });
});

describe('FB-2026-023 (2) — a plan row has the ⋮ menu: view, collect, change, reset', () => {
  const openMenu = async () => {
    render(<PaymentPlansScreen />);
    await waitFor(() => expect(screen.getAllByText('ENR-2026/0071').length).toBeGreaterThan(0));
    fireEvent.click(screen.getByTitle('Payment plan actions'));
    return screen.getByTestId('rowmenu-pop');
  };

  it('offers every action the client listed', async () => {
    const pop = await openMenu();
    const labels = [...pop.querySelectorAll('[role="menuitem"]')].map((b) => b.textContent);
    expect(labels).toContain('View schedule');
    expect(labels).toContain('Collect Payment');
    expect(labels).toContain('Change plan (fee setup)');
    expect(labels).toContain('Reset plan (keep what is paid)');
    expect(labels).toContain('Delete plan');
  });

  it('Collect Payment opens the collect window already on THAT enrolment', async () => {
    const pop = await openMenu();
    fireEvent.click(within(pop).getByText('Collect Payment'));
    // the collect window opens with the plan's own enrolment chosen — no re-picking
    const sel = await waitFor(() => document.querySelector('.add-scrim select, .add-modal select') as HTMLSelectElement);
    await waitFor(() => expect(
      [...document.querySelectorAll('.add-modal select')].some((s) => (s as HTMLSelectElement).value === '71'),
    ).toBe(true));
    expect(sel).toBeTruthy();
  });

  it('Reset plan keeps what is paid — it says so before anything is saved', async () => {
    const pop = await openMenu();
    fireEvent.click(within(pop).getByText('Reset plan (keep what is paid)'));
    expect(await screen.findByText(/Re-setup plan/)).toBeTruthy();
    expect(screen.getByText(/stays exactly as received/i)).toBeTruthy();
  });

  it('a user who cannot collect or change plans only sees what they may do', async () => {
    CAN = (p: string) => p === 'payment_plan.read';
    const pop = await openMenu();
    const labels = [...pop.querySelectorAll('[role="menuitem"]')].map((b) => b.textContent);
    expect(labels).toContain('View schedule');
    expect(labels).not.toContain('Collect Payment');
    expect(labels).not.toContain('Change plan (fee setup)');
    expect(labels).not.toContain('Reset plan (keep what is paid)');
    expect(labels).not.toContain('Delete plan');
  });
});
