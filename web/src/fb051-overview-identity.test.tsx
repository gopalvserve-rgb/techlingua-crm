/**
 * FB-2026-051 (client, 7 Dec 2026, filmed on a student he had just converted):
 *   "the admission date should be shown. When the student has been converted, that is the
 *    admission date … See, here it is shown in the course, Spanish language … but it is not
 *    showing there … Neither is the course shown nor is its level shown … At the time of convert
 *    to a student we have selected this certificate, but it did not come here."
 *
 * The profile's Identity block had no Course Level and no Course Type row at all, and its Course /
 * Admission Date rows printed student columns that conversion had left empty. The server now fills
 * them in at conversion and falls back to the live enrolment for older records; these are the rows.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, act } from '@testing-library/react';
import { StudentDetailModal } from './dyn';

vi.mock('./auth', () => ({ useAuth: () => ({ can: () => true, me: { user: { id: 3, name: 'Asha Rao' } } }) }));

const STUDENT = { id: 33, student_no: 'STU-0033', full_name: 'ZZTEST Sachi Nishad', status: 'active', lead_id: 525 };

const full = (over: any = {}) => ({
  ...STUDENT, customer_no: 'VKP01-2026-024', gender: 'female', nationality: 'Indian',
  registration_date: null, admission_date: '2026-12-07', admission_date_source: 'converted',
  branch_name: 'Vikaspuri', vertical_name: 'BCL VKP', owner_name: 'Arman Khan',
  course_name: 'Spanish Language', course_level_summary: 'A1, A2', course_type: 'Certificate',
  training_mode_effective: 'Offline', ...over,
});

let PROFILE: any;
const get = vi.fn((...a: any[]) => {
  const url = String(a[0] ?? '');
  if (url.includes('/profile')) return Promise.resolve(PROFILE);
  return Promise.resolve([]);
});
vi.mock('./api', () => ({ api: { get: (...a: any[]) => (get as any)(...a), post: vi.fn(), patch: vi.fn(), del: vi.fn(), put: vi.fn() } }));

const profile = (over: any = {}) => ({
  student: full(over), photo_url: null, siblings: [], vertical_ids: [],
  academics: { current_batch: null, transfers: [], branch_transfers: [], waitlist: [],
    attendance: { summary: { total: 0, present: 0, absent: 0, late: 0, excused: 0, half_day: 0, present_pct: null }, records: [] },
    tests: [], assignments: [] },
  certificates: [], report_cards: [],
  fees: { enrolments: [], receipts: [], vertical_ids: [], summary: { net_fee_minor: 0, collected_minor: 0, balance_minor: 0, receipt_count: 0 } },
});

const open = async () => {
  render(<StudentDetailModal student={STUDENT} onClose={() => undefined} onChanged={() => undefined} />);
  await waitFor(() => expect(get).toHaveBeenCalled());
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
};

beforeEach(() => { cleanup(); get.mockClear(); PROFILE = profile(); });

describe('FB-2026-051 — the Overview prints what the enrolment knows', () => {
  it('shows the course, its levels, its type and the training mode', async () => {
    await open();
    expect(screen.getByTestId('stu-course').textContent).toBe('Spanish Language');
    expect(screen.getByTestId('stu-course-level').textContent).toBe('A1, A2');
    expect(screen.getByTestId('stu-course-type').textContent).toBe('Certificate');
    expect(screen.getByTestId('stu-training-mode').textContent).toBe('Offline');
    // and the rows are labelled, so he can find them where he was looking
    for (const label of ['Course Level', 'Course Type', 'Training Mode', 'Admission Date']) {
      expect(document.body.textContent).toContain(label);
    }
  });

  it('an admission date that came from the conversion says so', async () => {
    await open();
    const t = screen.getByTestId('stu-admission-date').textContent ?? '';
    expect(t).toContain('07');
    expect(t).toContain('date converted to student');
  });

  it('a date somebody typed is printed plainly, with no note', async () => {
    PROFILE = profile({ admission_date: '2026-11-02', admission_date_source: 'recorded' });
    await open();
    expect(screen.getByTestId('stu-admission-date').textContent).not.toContain('converted');
  });

  it('nothing on the record prints a dash, not a blank cell', async () => {
    PROFILE = profile({ course_name: null, course_level_summary: null, course_type: null, training_mode_effective: null, training_mode: null });
    await open();
    expect(screen.getByTestId('stu-course').textContent).toBe('—');
    expect(screen.getByTestId('stu-course-level').textContent).toBe('—');
    expect(screen.getByTestId('stu-course-type').textContent).toBe('—');
    expect(screen.getByTestId('stu-training-mode').textContent).toBe('—');
  });
});

/**
 * RE-OPENED (client, 9 Dec 2026): "rename Registration Date to Lead Date and fill the enquiry
 * date." The box was never filled in by anybody; it is the day the enquiry arrived.
 */
describe('FB-2026-051 re-opened — the Lead Date row', () => {
  it('is called Lead Date, not Registration Date', async () => {
    PROFILE = profile({ registration_date: '2026-11-20', registration_date_source: 'lead' });
    await open();
    expect(document.body.textContent).toContain('Lead Date');
    expect(document.body.textContent).not.toContain('Registration Date');
  });

  it('prints the enquiry date and says where it came from', async () => {
    PROFILE = profile({ registration_date: '2026-11-20', registration_date_source: 'lead' });
    await open();
    const t = screen.getByTestId('stu-lead-date').textContent ?? '';
    expect(t).toContain('20');
    expect(t).toContain('enquiry date');
  });

  it('a date somebody typed is printed plainly, with no note', async () => {
    PROFILE = profile({ registration_date: '2026-10-01', registration_date_source: 'recorded' });
    await open();
    expect(screen.getByTestId('stu-lead-date').textContent).not.toContain('enquiry date');
  });

  it('no lead and nothing typed still prints a dash', async () => {
    PROFILE = profile({ registration_date: null, registration_date_source: null });
    await open();
    expect(screen.getByTestId('stu-lead-date').textContent).toContain('—');
  });
});
