/**
 * FB-2026-038 (Md Alam, 1 Dec 2026) — "how much has he paid so far … put a Paid Amount next to the
 * Due column", on the student profile's Course Enrollment list AND its Fee Management list, per
 * enrolment / per roll number, growing as receipts are added.
 *
 * Course Enrollment carried the figure only as a 10px grey sub-line under the balance ("paid
 * ₹37,600"); Fee Management did not carry it at all — the Collection Summary above showed one total
 * for the whole student, so with two courses there was no way to see what each one had taken. It is
 * a column of its own on both lists now, immediately before Due Fee.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, cleanup, fireEvent, act, waitFor, screen } from '@testing-library/react';
import { StudentDetailModal, ENROL_COL_LABELS } from './dyn';

vi.mock('./auth', () => ({ useAuth: () => ({ can: () => true, me: { user: { id: 3, name: 'Asha Rao' } } }) }));
vi.mock('./refdata', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./refdata')>();
  return { ...actual, toast: vi.fn() };
});

const STUDENT = { id: 33, student_no: 'STU-0033', full_name: 'ZZTEST Pooja', status: 'active', lead_id: 900 };
const ENROL = {
  id: 37, enrolment_no: 'DCH016-2026-001', status: 'active', course_status: 'active',
  student_vertical_no: 'BCL_VKP01-2026-033', branch_name: 'Vikaspuri', vertical_name: 'BCL VKP',
  course_name: 'Diploma in Chinese Language', payment_plan: 'installments',
  total_fee_minor: 13700000, discount_amount_minor: 2740000, discount_type: 'percent', discount_value: 20,
  net_fee_minor: 10960000, exam_fee_minor: 1000000, paid_minor: 3760000, outstanding_minor: 8200000,
};
const SECOND = { ...ENROL, id: 38, enrolment_no: 'JP05-2026-004', course_name: 'Japanese Language',
  net_fee_minor: 2000000, exam_fee_minor: 0, paid_minor: 500000, outstanding_minor: 1500000 };

const profile = (enrolments: any[]) => ({
  student: STUDENT, photo_url: null, siblings: [],
  academics: { current_batch: null, transfers: [], branch_transfers: [], waitlist: [],
    attendance: { summary: { total: 0, present: 0, absent: 0, late: 0, excused: 0, half_day: 0, present_pct: null }, records: [] },
    tests: [], assignments: [] },
  certificates: [], report_cards: [], vertical_ids: [],
  fees: { enrolments, receipts: [], vertical_ids: [],
    summary: { net_fee_minor: 10960000, collected_minor: 3760000, balance_minor: 8200000, receipt_count: 3 } },
});

let PROFILE: any = profile([ENROL]);
let ENROL_LIST: any[] = [ENROL];
const get = vi.fn((...a: any[]) => {
  const url = String(a[0] ?? '');
  if (url.includes('/profile')) return Promise.resolve(PROFILE);
  if (url.includes('/enrolments')) return Promise.resolve({ enrolments: ENROL_LIST });
  return Promise.resolve([]);
});
vi.mock('./api', () => ({ api: { get: (...a: any[]) => (get as any)(...a), post: vi.fn(() => Promise.resolve({})), patch: vi.fn(), del: vi.fn(), put: vi.fn() }, getToken: () => 't' }));

const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); }); };
const railBtn = (label: string) =>
  [...document.querySelectorAll('.fbp-rail button')].find((b) => b.textContent === label) as HTMLButtonElement | undefined;
const openTab = async (label: string) => {
  render(<StudentDetailModal student={STUDENT} onClose={() => undefined} onChanged={() => undefined} />);
  await waitFor(() => expect(get).toHaveBeenCalled());
  await flush();
  fireEvent.click(railBtn(label)!);
  await flush();
  await flush();
};
const tableWith = (head: string) => [...document.querySelectorAll('.minitbl')]
  .find((t) => [...t.querySelectorAll('thead th')].some((h) => h.textContent === head))!;

beforeEach(() => { cleanup(); get.mockClear(); PROFILE = profile([ENROL]); ENROL_LIST = [ENROL]; });

describe('FB-2026-038 — Paid Amount is a column next to Due, on both profile lists', () => {
  it('Fee Management heads Paid Amount immediately before Due Fee', async () => {
    await openTab('Fee Management');
    const heads = [...tableWith('Due Fee').querySelectorAll('thead th')].map((h) => h.textContent);
    const i = heads.indexOf('Paid Amount');
    expect(i).toBeGreaterThan(-1);
    expect(heads[i + 1]).toBe('Due Fee');
  });

  it('Fee Management prints what this enrolment has taken so far', async () => {
    await openTab('Fee Management');
    expect(screen.getByTestId('fee-paid-37').textContent).toContain('37,600');
  });

  it('nothing paid yet → ₹0, not a blank (a zero is the answer to "how much so far")', async () => {
    PROFILE = profile([{ ...ENROL, paid_minor: 0, outstanding_minor: 11960000 }]);
    await openTab('Fee Management');
    expect(screen.getByTestId('fee-paid-37').textContent).toContain('0');
  });

  it('two courses each show their OWN paid figure, not the student total', async () => {
    PROFILE = profile([ENROL, SECOND]);
    await openTab('Fee Management');
    expect(screen.getByTestId('fee-paid-37').textContent).toContain('37,600');
    expect(screen.getByTestId('fee-paid-38').textContent).toContain('5,000');
  });

  it('the Course Enrollment list offers it as a column, right before Due Fee', () => {
    const i = ENROL_COL_LABELS.indexOf('Paid Amount');
    expect(i).toBeGreaterThan(-1);
    expect(ENROL_COL_LABELS[i + 1]).toBe('Due Fee');
  });

  it('Course Enrollment prints it as a column and no longer as a sub-line under the balance', async () => {
    await openTab('Course Enrollment');
    expect(screen.getByTestId('enrol-paid-37').textContent).toContain('37,600');
    expect(screen.getByTestId('enrol-balance-37').textContent).not.toContain('paid');
  });

  it('every row on both lists has exactly as many cells as its header has columns', async () => {
    PROFILE = profile([ENROL, SECOND]); ENROL_LIST = [ENROL, SECOND];
    await openTab('Fee Management');
    const fm = tableWith('Paid Amount');
    for (const tr of fm.querySelectorAll('tbody tr')) expect(tr.querySelectorAll('td').length).toBe(fm.querySelectorAll('thead th').length);
    cleanup();
    await openTab('Course Enrollment');
    const ce = tableWith('Paid Amount');
    for (const tr of ce.querySelectorAll('tbody tr')) expect(tr.querySelectorAll('td').length).toBe(ce.querySelectorAll('thead th').length);
  });
});
