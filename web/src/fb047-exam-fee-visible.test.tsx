/**
 * FB-2026-047 (Md Alam, 6 Dec 2026) — "due fees 82,000 … one receipt is not counting in this …
 * the amount of money that is left in this is 72,000 … fix it, check it and see where the problem is."
 *
 * Checked on his own record (student 33, Pooja, DCH016-2026-001): total 1,37,000, discount 27,400,
 * NET 1,09,600, exam fee 10,000, three receipts totalling 37,600. 1,09,600 − 37,600 = 72,000, the
 * number he expected; the screen said 82,000 because the Due is net + EXAM − paid and the ₹10,000
 * exam fee was printed nowhere on the row. No receipt was missing and the Due was right — the row
 * simply could not be checked. The exam fee is now a column on all three lists, and it is named
 * under the Due itself so the figure is accounted for without opening anything.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, cleanup, fireEvent, act, waitFor, screen } from '@testing-library/react';
import { StudentDetailModal, ENROL_COL_LABELS, RECEIPT_COL_LABELS } from './dyn';

vi.mock('./auth', () => ({ useAuth: () => ({ can: () => true, me: { user: { id: 3, name: 'Asha Rao' } } }) }));
vi.mock('./refdata', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./refdata')>();
  return { ...actual, toast: vi.fn() };
});

const STUDENT = { id: 33, student_no: 'STU-0033', full_name: 'ZZTEST Pooja', status: 'active', lead_id: 900 };

// Pooja's real figures, in paise.
const ENROL = {
  id: 37, enrolment_no: 'DCH016-2026-001', status: 'active', course_status: 'active',
  student_vertical_no: 'BCL_VKP01-2026-033', branch_name: 'Vikaspuri', vertical_name: 'BCL VKP',
  course_name: 'Diploma in Chinese Language', level_summary: null, payment_plan: 'installments',
  total_fee_minor: 13700000, discount_amount_minor: 2740000, discount_type: 'percent', discount_value: 20,
  net_fee_minor: 10960000, exam_fee_minor: 1000000, total_payable_minor: 11960000,
  paid_minor: 3760000, outstanding_minor: 8200000,
};
const RECEIPT = {
  id: 45, receipt_no: 'RC-0072', amount_minor: 900000, mode: 'cash', reference: '',
  received_at: '2026-12-07T02:31:58.529+05:30', enrolment_id: 37, enrolment_no: 'DCH016-2026-001',
  branch_name: 'Vikaspuri', vertical_name: 'BCL VKP', course_name: 'Diploma in Chinese Language',
  student_vertical_no: 'BCL_VKP01-2026-033', payment_plan: 'installments', net_fee_minor: 10960000,
  exam_fee_minor: 1000000, total_payable_minor: 11960000, total_fee_minor: 13700000,
  outstanding_minor: 8200000, balance_after_minor: 8200000, paid_as_at_minor: 3760000, course_status: 'active',
};

const profile = (over: any = {}) => ({
  student: STUDENT, photo_url: null, siblings: [],
  academics: { current_batch: null, transfers: [], branch_transfers: [], waitlist: [],
    attendance: { summary: { total: 0, present: 0, absent: 0, late: 0, excused: 0, half_day: 0, present_pct: null }, records: [] },
    tests: [], assignments: [] },
  certificates: [], report_cards: [], vertical_ids: [],
  fees: { enrolments: [{ ...ENROL, ...over }], receipts: [{ ...RECEIPT, ...over }], vertical_ids: [],
    summary: { net_fee_minor: 10960000, collected_minor: 3760000, balance_minor: 8200000, receipt_count: 3 } },
});

let PROFILE: any = profile();
const get = vi.fn((...a: any[]) => {
  const url = String(a[0] ?? '');
  if (url.includes('/profile')) return Promise.resolve(PROFILE);
  if (url.includes('/enrolments')) return Promise.resolve({ enrolments: [ENROL] });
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
};
const tableWith = (head: string) => [...document.querySelectorAll('.minitbl')]
  .find((t) => [...t.querySelectorAll('thead th')].some((h) => h.textContent === head))!;

beforeEach(() => { cleanup(); get.mockClear(); PROFILE = profile(); });

describe('FB-2026-047 — the exam fee is on the row, so Net + Exam − Paid = Due can be checked', () => {
  it('Fee Management heads an Exam Fee column right after Net Fee', async () => {
    await openTab('Fee Management');
    const heads = [...tableWith('Due Fee').querySelectorAll('thead th')].map((h) => h.textContent);
    expect(heads.slice(heads.indexOf('Net Fee'), heads.indexOf('Net Fee') + 2)).toEqual(['Net Fee', 'Exam Fee']);
  });

  it('Fee Management prints the ₹10,000 that was missing from his row', async () => {
    await openTab('Fee Management');
    expect(screen.getByTestId('fee-exam-37').textContent).toContain('10,000');
    // and says so under the Due itself, which is the figure he could not account for
    expect(screen.getByTestId('fee-due-exam-note-37').textContent).toContain('10,000');
    expect(screen.getByTestId('fee-due-37').textContent).toContain('82,000');
  });

  it('no exam fee → a dash and no note, not a ₹0', async () => {
    PROFILE = profile({ exam_fee_minor: 0 });
    await openTab('Fee Management');
    expect(screen.getByTestId('fee-exam-37').textContent).toBe('—');
    expect(document.querySelector('[data-testid="fee-due-exam-note-37"]')).toBeNull();
  });

  it('the Fee Receipt Records list offers Exam Fee as a column', () => {
    const i = RECEIPT_COL_LABELS.indexOf('Net Fee');
    expect(RECEIPT_COL_LABELS.slice(i, i + 2)).toEqual(['Net Fee', 'Exam Fee']);
  });

  it('the Course Enrollment list offers Exam Fee between Net Fee and Fee Plan', () => {
    const i = ENROL_COL_LABELS.indexOf('Net Fee');
    expect(ENROL_COL_LABELS.slice(i, i + 3)).toEqual(['Net Fee', 'Exam Fee', 'Fee Plan']);
  });

  it('every Fee Management row still has exactly as many cells as the header has columns', async () => {
    await openTab('Fee Management');
    const tbl = tableWith('Exam Fee');
    expect(tbl.querySelectorAll('tbody tr')[0].querySelectorAll('td').length).toBe(tbl.querySelectorAll('thead th').length);
  });

  it('the Fee Receipt Records header and its rows stay the same width', async () => {
    await openTab('Fee Management');
    const tbl = tableWith('Receipt');
    expect(tbl.querySelectorAll('tbody tr')[0].querySelectorAll('td').length).toBe(tbl.querySelectorAll('thead th').length);
  });
});
