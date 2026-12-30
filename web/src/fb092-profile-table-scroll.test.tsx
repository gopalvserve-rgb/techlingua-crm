/**
 * FB-2026-092 (client, 26 Dec 2026, Student Management → a student's profile window) — he opens
 * MAHAK SAINI (VP001-0045), goes to Course Enrollment, drags the table right, and the LEFT TAB
 * RAIL goes with it:
 *
 *   "If the whole thing goes, all the scrolls are there. So this whole area is missing … I don't
 *    understand which section is there or which section is not there. So this area should be in
 *    the table. This should be scrolled … This whole screen is scrolled. This whole table, this
 *    table is only."
 *
 * and, on the Actions column:
 *
 *   "After scrolling, it only comes at the very last. You make it so that it comes here … or do
 *    it in two lines, action in two lines."
 *
 * Why the WHOLE window moved: the profile window's `.abody` is `overflow-y:auto`, and CSS turns
 * the other axis of an `auto` overflow into `auto` as well — so `.abody` was the horizontal
 * scrollport for a table that is wider than it, and the rail and header scrolled out of view.
 * The table now has its own `.mini-scroll` box (the `.tbl-scroll` treatment the main lists got in
 * the 3 Dec FB-2026-009/043 round), and the eight Actions buttons wrap instead of running on one
 * `white-space:nowrap` line, which is what made that column most of the table's width.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, cleanup, fireEvent, act, waitFor, screen } from '@testing-library/react';
import { StudentDetailModal } from './dyn';
// `./styles.css?raw` comes back EMPTY under this vitest config (CSS processing is off) — read the
// file itself, exactly as fb009-page-scroll.test.tsx and fb076 do.
// @ts-ignore node is available in the vitest (node) environment; the web tsconfig has no @types/node
import { readFileSync } from 'node:fs';
declare const __dirname: string;

vi.mock('./auth', () => ({ useAuth: () => ({ can: () => true, me: { user: { id: 3, name: 'Asha Rao' } } }) }));
vi.mock('./refdata', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./refdata')>();
  return { ...actual, toast: vi.fn() };
});

const STUDENT = { id: 45, student_no: 'VP001-0045', full_name: 'ZZTEST Mahak', status: 'active', lead_id: 900 };
const ENROL = {
  id: 37, enrolment_no: 'DCH016-2026-001', status: 'active', course_status: 'active',
  student_vertical_no: 'VP001-2026-045', branch_name: 'Vikaspuri', vertical_name: 'BCL VKP',
  course_name: 'Diploma in Chinese Language', payment_plan: 'installments', level_summary: 'HSK 1, HSK 2',
  total_fee_minor: 13700000, discount_amount_minor: 2740000, discount_type: 'percent', discount_value: 20,
  net_fee_minor: 10960000, exam_fee_minor: 1000000, paid_minor: 3760000, outstanding_minor: 8200000,
};
const RECEIPT = {
  id: 71, receipt_no: 'RCP-2026-0071', enrolment_id: 37, course_name: 'Diploma in Chinese Language',
  amount_minor: 1500000, mode: 'cash', received_at: '2026-12-20T06:00:00.000Z', status: 'active',
};

const profile = () => ({
  student: STUDENT, photo_url: null, siblings: [],
  academics: { current_batch: null, transfers: [], branch_transfers: [], waitlist: [],
    attendance: { summary: { total: 0, present: 0, absent: 0, late: 0, excused: 0, half_day: 0, present_pct: null }, records: [] },
    tests: [], assignments: [] },
  certificates: [], report_cards: [], vertical_ids: [],
  fees: { enrolments: [ENROL], receipts: [RECEIPT], vertical_ids: [],
    summary: { net_fee_minor: 10960000, collected_minor: 3760000, balance_minor: 8200000, receipt_count: 3 } },
});

const get = vi.fn((...a: any[]) => {
  const url = String(a[0] ?? '');
  if (url.includes('/profile')) return Promise.resolve(profile());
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
  await flush();
};
const tableWith = (head: string) => [...document.querySelectorAll('.minitbl')]
  .find((t) => [...t.querySelectorAll('thead th')].some((h) => h.textContent === head))!;

const css = () => String(readFileSync(`${__dirname}/styles.css`));

beforeEach(() => { cleanup(); get.mockClear(); });

describe('FB-2026-092 — the TABLE scrolls sideways, not the student window', () => {
  it('the check itself works: the Course Enrollment tab really does render its table', async () => {
    await openTab('Course Enrollment');
    expect(tableWith('Enrolment Number')).toBeTruthy();
    expect(screen.getByTestId('enrol-row-37')).toBeTruthy();
    expect(document.querySelector('.fbp-rail')).toBeTruthy();
  });

  it('the Course Enrollment table sits inside its own horizontal scroll box', async () => {
    await openTab('Course Enrollment');
    const box = tableWith('Enrolment Number').parentElement!;
    expect(box.className).toContain('mini-scroll');
  });

  it('that box does NOT contain the tab rail or the window header — they cannot scroll away', async () => {
    await openTab('Course Enrollment');
    const box = tableWith('Enrolment Number').closest('.mini-scroll')!;
    expect(box.querySelector('.fbp-rail')).toBeNull();
    expect(box.querySelector('.fbp-head')).toBeNull();
    // and the rail is still a sibling branch of the table's own column
    expect(document.querySelector('.fbp-body > .fbp-rail')).toBeTruthy();
    expect(document.querySelector('.fbp-main')!.contains(box)).toBe(true);
  });

  it('Fee Management — the other wide profile list — is boxed the same way', async () => {
    await openTab('Fee Management');
    const t = tableWith('Receipt');
    expect(t).toBeTruthy();
    expect(t.closest('.mini-scroll')).toBeTruthy();
  });

  it('the stylesheet gives that box the sideways scroll (and nothing else)', () => {
    expect(css()).toContain('.mini-scroll{overflow-x:auto;max-width:100%}');
  });
});

describe('FB-2026-092 — the Actions column is in reach', () => {
  it('the eight buttons are a wrapping group, not one nowrap run', async () => {
    await openTab('Course Enrollment');
    const acts = screen.getByTestId('enrol-acts-37');
    expect(acts.className).toContain('enrol-acts');
    // the inline `white-space: nowrap` is what pinned them to a single line
    expect(acts.getAttribute('style') ?? '').not.toContain('nowrap');
  });

  it('the stylesheet lets them wrap onto a second line and caps the column', () => {
    const rule = css().split('\n').find((l) => l.startsWith('.minitbl td .enrol-acts{'))!;
    expect(rule).toBeTruthy();
    expect(rule).toContain('flex-wrap:wrap');
    expect(rule).toContain('max-width:220px');
  });

  it('every Actions button he named is still there and still wired', async () => {
    await openTab('Course Enrollment');
    for (const id of ['enrol-view-37', 'enrol-edit-37', 'enrol-addlevel-37', 'enrol-assignbatch-37',
      'enrol-status-37', 'enrol-xfer-37']) expect(screen.getByTestId(id)).toBeTruthy();
    const acts = screen.getByTestId('enrol-acts-37');
    expect([...acts.querySelectorAll('button')].map((b) => b.textContent)).toContain('History');
  });

  it('the row still has exactly as many cells as the header has columns', async () => {
    await openTab('Course Enrollment');
    const t = tableWith('Enrolment Number');
    for (const tr of t.querySelectorAll('tbody tr')) {
      expect(tr.querySelectorAll('td').length).toBe(t.querySelectorAll('thead th').length);
    }
  });
});
