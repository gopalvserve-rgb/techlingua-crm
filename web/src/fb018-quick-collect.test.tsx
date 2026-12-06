/**
 * FB-2026-018 (a) — the student profile's header "Collect payment" button.
 *
 * The client on 3 Dec 2026: "if you have given 'collect Payment' tab in upper
 * row then this should be functional to collect the payment". The header button only ran
 * `setTab('fees')` — it moved you to a tab and left you to find the ₹ icon on the right row.
 * It now opens the payment dialog itself: straight away when exactly one course still owes
 * money, through a small picker when several do, and it says so when nothing is due.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act, waitFor } from '@testing-library/react';
import { StudentDetailModal } from './dyn';

vi.mock('./auth', () => ({ useAuth: () => ({ can: () => true, me: { user: { id: 3, name: 'Asha Rao' } } }) }));

const toast = vi.fn();
vi.mock('./refdata', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./refdata')>();
  return { ...actual, toast: (...a: any[]) => (toast as any)(...a) };
});

const STUDENT = { id: 1, student_no: 'STU-0001', full_name: 'ZZTEST Bhargav', status: 'active',
  lead_id: 525, branch_name: 'Vikaspuri', vertical_name: 'BCL VKP', admission_date: '2026-07-01' };

const enrol = (over: any) => ({
  id: 10, enrolment_no: 'JP05-2026-001', status: 'active', course_status: 'active',
  student_vertical_no: 'BCL_VKP01-2026-024', branch_name: 'Vikaspuri', vertical_name: 'BCL VKP',
  course_name: 'Japanese Language', level_summary: 'Japanese N5', payment_plan: 'emi_3',
  total_fee_minor: 5100000, net_fee_minor: 4600000, discount_amount_minor: 500000,
  discount_type: 'amount', discount_value: 5000, outstanding_minor: 2000000, ...over,
});

const profile = (enrolments: any[]) => ({
  student: STUDENT, photo_url: null, siblings: [],
  academics: { current_batch: null, transfers: [], branch_transfers: [], waitlist: [],
    attendance: { summary: { total: 0, present: 0, absent: 0, late: 0, excused: 0, half_day: 0, present_pct: null }, records: [] },
    tests: [], assignments: [] },
  certificates: [], report_cards: [], vertical_ids: [],
  fees: { enrolments, receipts: [], vertical_ids: [],
    summary: { net_fee_minor: 4600000, collected_minor: 2600000, balance_minor: 2000000, receipt_count: 2 } },
});

let PROFILE: any = profile([enrol({})]);
const get = vi.fn((...a: any[]) => {
  const url = String(a[0] ?? '');
  if (url.includes('/profile')) return Promise.resolve(PROFILE);
  return Promise.resolve([]);
});
vi.mock('./api', () => ({ api: { get: (...a: any[]) => (get as any)(...a), post: vi.fn(() => Promise.resolve({})), patch: vi.fn(), del: vi.fn(), put: vi.fn() } }));

const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };
const railBtn = (label: string) =>
  [...document.querySelectorAll('.fbp-rail button')].find((b) => b.textContent === label) as HTMLButtonElement | undefined;

const open = async () => {
  render(<StudentDetailModal student={STUDENT} onClose={() => undefined} onChanged={() => undefined} />);
  await waitFor(() => expect(get).toHaveBeenCalled());
  await flush();
};

beforeEach(() => { cleanup(); get.mockClear(); toast.mockClear(); PROFILE = profile([enrol({})]); });

describe('FB-2026-018 (a) — the header "Collect payment" button actually collects', () => {
  it('one course owing → the payment dialog opens straight away, on the Fee Management tab', async () => {
    await open();
    fireEvent.click(screen.getByTestId('stu-quick-collect'));
    await flush();
    expect(railBtn('Fee Management')!.className).toContain('on');
    expect(screen.getByText('Record a payment')).toBeTruthy();
    expect(toast).not.toHaveBeenCalled();
  });

  it('the dialog opens with the outstanding balance already filled in', async () => {
    await open();
    fireEvent.click(screen.getByTestId('stu-quick-collect'));
    await flush();
    const amt = document.querySelector('#c-amount') as HTMLInputElement;
    expect(amt).toBeTruthy();
    expect(amt.value).toBe('20000.00');
  });

  it('several courses owing → a picker naming each course and its balance', async () => {
    PROFILE = profile([enrol({}), enrol({ id: 11, enrolment_no: 'FR01-2026-009', course_name: 'French Language', outstanding_minor: 1500000 })]);
    await open();
    fireEvent.click(screen.getByTestId('stu-quick-collect'));
    await flush();
    expect(screen.getByText('Collect payment — which course?')).toBeTruthy();
    expect(screen.getByTestId('collect-pick-row-10')).toBeTruthy();
    expect(screen.getByTestId('collect-pick-row-11')).toBeTruthy();
    // picking one opens the payment dialog on THAT enrolment
    fireEvent.click(screen.getByTestId('collect-pick-11'));
    await flush();
    expect(screen.queryByText('Collect payment — which course?')).toBeNull();
    expect((document.querySelector('#c-amount') as HTMLInputElement).value).toBe('15000.00');
  });

  it('nothing outstanding → it says so instead of opening an empty dialog', async () => {
    PROFILE = profile([enrol({ outstanding_minor: 0 })]);
    await open();
    fireEvent.click(screen.getByTestId('stu-quick-collect'));
    await flush();
    expect(screen.queryByText('Record a payment')).toBeNull();
    expect(toast).toHaveBeenCalledWith('Nothing to collect — every course fee for this student is fully paid.', true);
  });

  it('no enrolment at all → it says that, in different words', async () => {
    PROFILE = profile([]);
    await open();
    fireEvent.click(screen.getByTestId('stu-quick-collect'));
    await flush();
    expect(toast).toHaveBeenCalledWith('This student is not linked to an enrolment yet, so there is no fee to collect.', true);
  });

  it('a cancelled course is never offered, even with money still on it', async () => {
    PROFILE = profile([enrol({ course_status: 'cancelled' }), enrol({ id: 12, status: 'cancelled' })]);
    await open();
    fireEvent.click(screen.getByTestId('stu-quick-collect'));
    await flush();
    expect(screen.queryByText('Record a payment')).toBeNull();
    expect(toast).toHaveBeenCalledWith('Nothing to collect — every course fee for this student is fully paid.', true);
  });
});
