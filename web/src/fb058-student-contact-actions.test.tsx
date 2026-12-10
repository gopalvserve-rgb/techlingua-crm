/**
 * FB-2026-058 (Md Alam, 8 Dec 2026, filmed on /m/students/all):
 *   "As soon as this lead is here, the call option has been made, the copy option, the WhatsApp
 *    option and the WhatsApp cloud option — one, two, three, four. These four options are here …
 *    In ERP it should be here. Suppose we have to message a student, or copy his number, or
 *    WhatsApp him through the Cloud API or through the web … there is no option here. Ideally it
 *    should be here … where you feel that the number is below."
 *
 * The lead row has had these since dev/142 (+ FB-2026-006 c for the Cloud button). The student
 * list row and the student profile get the SAME control — ContactQuickActions — rather than a
 * second copy of it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, act } from '@testing-library/react';
import { StudentDetailModal } from './dyn';

vi.mock('./auth', () => ({ useAuth: () => ({ can: () => true, me: { user: { id: 3, name: 'Asha Rao' } } }) }));

const STUDENT = { id: 33, student_no: 'STU-0033', full_name: 'ZZTEST Sachi Nishad', status: 'active' };
let PROFILE: any;
const get = vi.fn((...a: any[]) => {
  const url = String(a[0] ?? '');
  if (url.includes('/profile')) return Promise.resolve(PROFILE);
  return Promise.resolve([]);
});
vi.mock('./api', () => ({ api: { get: (...a: any[]) => (get as any)(...a), post: vi.fn(), patch: vi.fn(), del: vi.fn(), put: vi.fn() } }));

const profile = (over: any = {}) => ({
  student: { ...STUDENT, phone: '+919810000011', whatsapp_phone: '+919810000012', ...over },
  photo_url: null, siblings: [], vertical_ids: [],
  academics: { current_batch: null, transfers: [], branch_transfers: [], waitlist: [],
    attendance: { summary: { total: 0, present: 0, absent: 0, late: 0, excused: 0, half_day: 0, present_pct: null }, records: [] },
    tests: [], assignments: [] },
  certificates: [], report_cards: [],
  fees: { enrolments: [], receipts: [], vertical_ids: [], summary: { net_fee_minor: 0, collected_minor: 0, balance_minor: 0, receipt_count: 0 } },
});

const openContact = async () => {
  render(<StudentDetailModal student={STUDENT} onClose={() => undefined} onChanged={() => undefined} />);
  await waitFor(() => expect(get).toHaveBeenCalled());
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  const tab = [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Contact');
  expect(tab, 'the profile has a Contact tab').toBeTruthy();
  await act(async () => { (tab as HTMLButtonElement).click(); });
};

beforeEach(() => { cleanup(); get.mockClear(); PROFILE = profile(); });

describe("FB-2026-058 — the student's number carries the lead's quick actions", () => {
  it('the profile shows call, copy and WhatsApp beside the primary mobile', async () => {
    await openContact();
    const box = screen.getByTestId('stu-phone-acts');
    expect(box.textContent).toContain('+919810000011');
    expect(box.querySelector('[data-testid="contact-quick-actions"]'), 'the shared control').toBeTruthy();
    expect(box.querySelector('a[href="tel:+919810000011"]'), 'call').toBeTruthy();
    expect(box.querySelector('[aria-label="Copy number"]'), 'copy').toBeTruthy();
    // WhatsApp Web goes to the student's WhatsApp number when there is one
    expect(box.querySelector('a[href="https://wa.me/919810000012"]'), 'WhatsApp web').toBeTruthy();
  });

  it('a student with no WhatsApp number still gets WhatsApp on the primary mobile', async () => {
    PROFILE = profile({ whatsapp_phone: null });
    await openContact();
    const box = screen.getByTestId('stu-phone-acts');
    expect(box.querySelector('a[href="https://wa.me/919810000011"]')).toBeTruthy();
  });

  it('opened with no Shell around it, the profile does not fall over looking for the inbox', async () => {
    // (the WhatsApp Cloud button needs the app's navigation; without it the other three stand)
    await openContact();
    expect(screen.getByTestId('stu-phone-acts')).toBeTruthy();
    expect(document.querySelector('[data-testid="cqa-wa-cloud"]')).toBeNull();
  });
});

describe('FB-2026-058 — the student LIST row', () => {
  const RAW: Record<string, string> = (import.meta as any)
    .glob('./dyn.tsx', { query: '?raw', import: 'default', eager: true });
  const src = RAW['./dyn.tsx'];

  it('puts the same control beside the phone column, with the Cloud API chat', () => {
    // the student directory row renders ContactQuickActions with the student's WhatsApp number
    expect(/<ContactQuickActions phone=\{st\.phone\} whatsapp=\{st\.whatsapp_phone\}/.test(src)).toBe(true);
    // ...and the Cloud button lands on the Live Chat inbox for that number, as the lead row does
    expect(/go\('engage', 'inbox', \{ phone: String\(st\.whatsapp_phone \|\| st\.phone \|\| ''\) \}\)/.test(src)).toBe(true);
  });

  it('nobody wrote a second copy of the control — it is the lead row’s own component', () => {
    expect(/from '\.\/contactactions'/.test(src)).toBe(true);
  });
});
