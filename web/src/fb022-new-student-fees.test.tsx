/**
 * FB-2026-022 (Md Alam, 30 Nov 2026, /m/students/all) — "this is the same new enrolment option
 * that you have given to student management. New student … this form is different. Sir, if you
 * are giving an entry for manual, that means we are making a new student. If you have given an
 * option, then you give the option to select a course. If you have given an option to select a
 * course, then you give the option of fees plan discount … you have taken the fees plan, you
 * have taken the course, you have taken the installment and down payment. This is an add new
 * student. You can do this in both ways."
 *
 * The manual New-student form had Course but no money at all: the student had to be saved and
 * then enrolled from the profile. It now carries the SAME fee control as Admissions › New
 * enrolment (useFeeConfig / FeeConfigFields / EnrolLevelPicker) and, in one click, does what
 * Enroll-in-another-course does: POST /students → POST /students/:id/enrolments → POST
 * /payment-plans. Off by default, and never offered on Edit.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act, waitFor } from '@testing-library/react';
import { StudentModal } from './dyn';

const REF = {
  branches: [{ id: 9, name: 'Vikaspuri' }],
  verticals: [{ id: 1, name: 'BCL', branch_id: 9 }],
  courses: [
    { id: 21, name: 'IELTS', meta: { branch_id: 9, vertical_id: 1, fee: '20000' } },
    { id: 22, name: 'French Language', meta: { branch_id: 9, vertical_id: 1, fee: '15000' } },
  ],
  users: [{ id: 3, name: 'Asha Rao', status: 'active' }],
  states: [], cities: [], pipelines: [], campaigns: [], sources: [], masterSources: [], stages: [],
  statuses: [], followupTypes: [], dispositions: [], budgets: [], tags: [],
  trainings: [], visitPurposes: [], walkinStatuses: [], ticketCategories: [],
  courseTypes: [], courseLevels: [], deliveryModes: [], campaignTypes: [],
  loaded: true, reload: () => undefined,
};
vi.mock('./refdata', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./refdata')>();
  return { ...actual, useRef_: () => REF, toast: vi.fn() };
});

// French Language (22) has levels; IELTS (21) has none.
const LEVELS: Record<string, any[]> = {
  '22': [{ id: 71, code: 'A1', label: 'A1 Beginner', fee_minor: 1500000 },
         { id: 72, code: 'A2', label: 'A2 Elementary', fee_minor: 1800000 }],
};
const posted: Array<{ path: string; body: any }> = [];
const post = vi.fn((path: string, body: any) => {
  posted.push({ path, body });
  if (path === '/students') return Promise.resolve({ id: 501, student_no: 'STU-0001' });
  if (/\/enrolments$/.test(path)) return Promise.resolve({ id: 900, enrolment_no: 'IELT-2026-001' });
  return Promise.resolve({ id: 1 });
});
const get = vi.fn((p: string) => {
  const m = /^\/courses\/(\d+)\/levels$/.exec(p);
  if (m) return Promise.resolve(LEVELS[m[1]] ?? []);
  return Promise.resolve([]);
});
vi.mock('./api', () => ({
  api: { get: (...a: any[]) => get(...(a as [string])), post: (...a: any[]) => post(...(a as [string, any])),
         patch: vi.fn().mockResolvedValue({ id: 501 }), del: vi.fn(), put: vi.fn() },
  getToken: () => 't',
}));

const flush = async () => { await act(async () => { await Promise.resolve(); }); };
const fldByLabel = (label: string): HTMLElement => {
  const flds = [...document.querySelectorAll('.add-modal .fld')] as HTMLElement[];
  const el = flds.find((f) => (f.querySelector('label')?.textContent ?? '').replace(/\*/g, '').trim().startsWith(label));
  if (!el) throw new Error(`no field "${label}"`);
  return el;
};
const ctl = (label: string): any => fldByLabel(label).querySelector('input, select, textarea');
const setV = (label: string, v: string) => fireEvent.change(ctl(label), { target: { value: v } });
const saveBtn = () => document.querySelector('.add-modal .af .btn.primary') as HTMLButtonElement;

/** A valid manual student on the Vikaspuri › BCL path, with the named course picked. */
const fillStudent = async (courseId = '21') => {
  setV('Student Full Name', 'ZZTEST Manual Student');
  setV('Branch', '9');
  await flush();
  setV('Vertical', '1');
  await flush();
  setV('Course', courseId);
  await flush();
};
const turnFeesOn = async () => {
  fireEvent.click(screen.getByTestId('st-fees-toggle'));
  await flush();
};

beforeEach(() => { cleanup(); post.mockClear(); get.mockClear(); posted.length = 0; });

describe('FB-2026-022 — the manual New student form closes the fees too', () => {
  it('offers the fee set-up, switched OFF, so a bare profile still saves on its own', async () => {
    render(<StudentModal onClose={() => undefined} onSaved={() => undefined} />);
    const toggle = screen.getByTestId('st-fees-toggle') as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    await fillStudent();
    fireEvent.click(saveBtn());
    await waitFor(() => expect(posted.length).toBe(1));
    expect(posted[0].path).toBe('/students');
  });

  it('asks for the course first when the fee set-up is switched on with none picked', async () => {
    render(<StudentModal onClose={() => undefined} onSaved={() => undefined} />);
    await turnFeesOn();
    expect(screen.getByTestId('st-fees-need-course')).toBeTruthy();
  });

  it('shows the discount, payment plan, instalments and down payment once a course is picked', async () => {
    render(<StudentModal onClose={() => undefined} onSaved={() => undefined} />);
    await fillStudent();
    await turnFeesOn();
    // the shared control: fee, discount, plan — the same ids Admissions › New enrolment uses
    expect(screen.getByTestId('enrol-fee')).toBeTruthy();
    expect(screen.getByTestId('enrol-plan')).toBeTruthy();
    fireEvent.change(screen.getByTestId('enrol-plan'), { target: { value: 'installment' } });
    await flush();
    expect(screen.getByTestId('enrol-count')).toBeTruthy();
    expect(screen.getByTestId('enrol-down')).toBeTruthy();
    expect(screen.getByTestId('enrol-schedule')).toBeTruthy();
  });

  it('picking a course fills the fee from the Course master', async () => {
    render(<StudentModal onClose={() => undefined} onSaved={() => undefined} />);
    await fillStudent('21');
    await turnFeesOn();
    expect((screen.getByTestId('enrol-fee') as HTMLInputElement).value).toBe('20000');
  });

  it('saves the student, enrols the course and creates the payment plan in one click', async () => {
    render(<StudentModal onClose={() => undefined} onSaved={() => undefined} />);
    await fillStudent('21');
    await turnFeesOn();
    fireEvent.change(screen.getByTestId('enrol-disc-type'), { target: { value: 'amount' } });
    fireEvent.change(screen.getByTestId('enrol-disc-value'), { target: { value: '2000' } });
    fireEvent.change(screen.getByTestId('enrol-plan'), { target: { value: 'installment' } });
    fireEvent.change(screen.getByTestId('enrol-count'), { target: { value: '3' } });
    fireEvent.change(screen.getByTestId('enrol-down'), { target: { value: '3000' } });
    await flush();
    fireEvent.click(saveBtn());
    await waitFor(() => expect(posted.length).toBe(3));

    expect(posted[0].path).toBe('/students');
    expect(posted[0].body.course_id).toBe(21);

    expect(posted[1].path).toBe('/students/501/enrolments');
    expect(posted[1].body).toMatchObject({
      course_id: 21, branch_id: 9, vertical_id: 1,
      fee_minor: 2000000, discount_type: 'amount', discount_value: 200000,
      payment_plan: 'emi_3',
    });

    expect(posted[2].path).toBe('/payment-plans');
    expect(posted[2].body).toMatchObject({
      enrolment_id: 900, plan_type: 'installment', frequency: 'monthly',
      num_installments: 3, down_payment_minor: 300000,
    });
  });

  it('a level course sends its selected levels and their summed fee', async () => {
    render(<StudentModal onClose={() => undefined} onSaved={() => undefined} />);
    await fillStudent('22');
    await turnFeesOn();
    await waitFor(() => expect(screen.getByTestId('enrol-level-A1')).toBeTruthy());
    fireEvent.click(screen.getByTestId('enrol-level-cb-A1'));
    fireEvent.click(screen.getByTestId('enrol-level-cb-A2'));
    await flush();
    fireEvent.click(saveBtn());
    await waitFor(() => expect(posted.length).toBe(3));
    expect(posted[1].body.fee_minor).toBe(3300000);          // 15,000 + 18,000
    expect(posted[1].body.levels.map((l: any) => l.code)).toEqual(['A1', 'A2']);
    expect(posted[1].body.discount_scope).toBe('overall');
  });

  it('refuses to save when the instalments do not total the net fee — nothing is written', async () => {
    render(<StudentModal onClose={() => undefined} onSaved={() => undefined} />);
    await fillStudent('21');
    await turnFeesOn();
    fireEvent.change(screen.getByTestId('enrol-plan'), { target: { value: 'custom' } });
    await flush();
    fireEvent.change(screen.getByTestId('enrol-crow-amt-0'), { target: { value: '100' } });
    await flush();
    fireEvent.click(saveBtn());
    await flush();
    expect(posted.length).toBe(0);
    expect(document.querySelector('.add-modal')!.textContent).toMatch(/instalments must total|must total/i);
  });

  it('the student is kept when the enrolment call fails — it only reports the fees were not set up', async () => {
    post.mockImplementationOnce((path: string, body: any) => { posted.push({ path, body }); return Promise.resolve({ id: 501 }); })
        .mockImplementationOnce((path: string, body: any) => { posted.push({ path, body }); return Promise.reject(new Error('no student.update')); });
    const onSaved = vi.fn();
    render(<StudentModal onClose={() => undefined} onSaved={onSaved} />);
    await fillStudent('21');
    await turnFeesOn();
    fireEvent.click(saveBtn());
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(posted.map((p) => p.path)).toEqual(['/students', '/students/501/enrolments']);
  });

  it('EDIT student never offers the fee set-up (fees live on the profile\'s Course Enrollment)', async () => {
    render(<StudentModal initial={{ id: 501, full_name: 'Old Student', branch_id: 9, vertical_id: 1, course_id: 21 }}
      onClose={() => undefined} onSaved={() => undefined} />);
    await flush();
    expect(screen.queryByTestId('st-fees-toggle')).toBeNull();
    expect(document.querySelector('.add-modal')!.textContent).not.toContain('Course fees & payment plan');
  });
});
