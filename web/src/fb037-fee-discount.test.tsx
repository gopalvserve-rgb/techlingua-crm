/**
 * FB-2026-037 (b) (client, 1 Dec 2026) — the DISCOUNT on the student profile's Fee Management
 * list: "the total fees you have to show here is a discount, as it was shown here in enrollment
 * … then I got to know how much discount was given here, because it is not showing here, please
 * show it here."
 *
 * Course Enrollment printed ₹51,000 with "− ₹5,000" under it and then the net ₹46,000.
 * Fee Management printed ₹51,000 and ₹46,000 and left the ₹5,000 to be worked out in the
 * reader's head. The three money columns now read Total Fee → Discount → Net Fee.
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

describe('FB-2026-037 (b) — the discount is printed on Fee Management, not left to be worked out', () => {
  it('the money columns read Total Fee → Discount → Net Fee', async () => {
    await open();
    fireEvent.click(railBtn('Fee Management')!);
    await flush();
    const heads = [...document.querySelectorAll('.minitbl th')].map((h) => h.textContent);
    const i = heads.indexOf('Total Fee');
    expect(i).toBeGreaterThan(-1);
    expect(heads.slice(i, i + 3)).toEqual(['Total Fee', 'Discount', 'Net Fee']);
  });

  it('prints the amount taken off the fee', async () => {
    await open();
    fireEvent.click(railBtn('Fee Management')!);
    await flush();
    expect(screen.getByTestId('fee-discount-10').textContent).toContain('5,000');
    expect(screen.getByTestId('fee-discount-10').textContent).toContain('−');
  });

  it('a percentage discount also prints the percentage', async () => {
    PROFILE = profile([enrol({ discount_type: 'percent', discount_value: 10, discount_amount_minor: 510000 })]);
    await open();
    fireEvent.click(railBtn('Fee Management')!);
    await flush();
    expect(screen.getByTestId('fee-discount-10').textContent).toContain('10%');
  });

  it('no discount given → a dash, not a ₹0', async () => {
    PROFILE = profile([enrol({ discount_amount_minor: 0, discount_minor: 0, discount_type: 'none' })]);
    await open();
    fireEvent.click(railBtn('Fee Management')!);
    await flush();
    expect(screen.getByTestId('fee-discount-10').textContent).toBe('—');
  });

  it('every Fee Management row still has as many cells as the header has columns', async () => {
    await open();
    fireEvent.click(railBtn('Fee Management')!);
    await flush();
    const tbl = [...document.querySelectorAll('.minitbl')]
      .find((t) => [...t.querySelectorAll('th')].some((h) => h.textContent === 'Discount'))!;
    const heads = tbl.querySelectorAll('thead th').length;
    expect(tbl.querySelectorAll('tbody tr')[0].querySelectorAll('td').length).toBe(heads);
  });
});
