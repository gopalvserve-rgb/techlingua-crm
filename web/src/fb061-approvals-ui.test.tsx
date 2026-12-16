/**
 * FB-2026-061 (Md Alam, 9 Dec 2026; chased 15 Dec "any update?") — Enrolment Approvals:
 *
 *   "First, you put the NUMBER, checkbox — put the number along with the checkbox, so that I
 *    know … this sorting is the newest first … give the FILTER option here, we will filter date
 *    wise, and put it according to the newest first, because it is 2, 4, 5, 10 — when it will be
 *    in cycles, where will we find it?"
 *
 * The queue card had no # column and no row checkbox (a TableCard only becomes a main list once
 * it is given a listKey), and the screen had only the Pending/Approved/Rejected dropdown. The
 * newest-first order itself is the server's (see api fb061-approval-queue.spec.ts).
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import { EnrolmentApprovals } from './sprint5';

vi.mock('./auth', () => ({ useAuth: () => ({ can: () => true, me: { user: { id: 3, name: 'Asha Rao' } } }) }));
vi.mock('./scope', () => ({ useScope: () => ({ scope: {} }) }));
const REF = { branches: [], verticals: [], courses: [], users: [], statuses: [], loaded: true, reload: () => undefined };
vi.mock('./refdata', async (orig) => {
  const actual = await orig<typeof import('./refdata')>();
  return { ...actual, useRef_: () => REF, toast: vi.fn() };
});

const QUEUE = [
  { id: 9, enrolment_no: 'ENR-0009', lead_name: 'Sneha', course_name: 'Spanish', net_fee_minor: 900000, step_label: 'Sale closure', status: 'pending', requested_by_name: 'Arman', requested_at: '2026-12-09T10:00:00Z' },
  { id: 4, enrolment_no: 'ENR-0004', lead_name: 'Rohit', course_name: 'French', net_fee_minor: 500000, step_label: 'Sale closure', status: 'pending', requested_by_name: 'Arman', requested_at: '2026-12-02T10:00:00Z' },
];
const asked: string[] = [];
vi.mock('./api', () => ({
  api: {
    get: (p: string) => {
      asked.push(p);
      if (p.startsWith('/enrolments/approvals')) return Promise.resolve(QUEUE);
      if (p.startsWith('/enrolments/approval-policy')) return Promise.resolve({ enabled: true, steps: [{ key: 'closure', label: 'Sale closure', enabled: true }] });
      return Promise.resolve([]);
    },
    post: vi.fn().mockResolvedValue({}), patch: vi.fn(), del: vi.fn(), put: vi.fn(),
  },
  getToken: () => 't',
}));

beforeEach(() => { cleanup(); asked.length = 0; localStorage.clear(); });
const queueCard = () => screen.getByText('Awaiting your approval').closest('.card') as HTMLElement;

describe('FB-2026-061 — the approvals queue the client asked for', () => {
  it('puts the serial number right beside the checkbox on every row', async () => {
    render(<EnrolmentApprovals />);
    await waitFor(() => expect(screen.getByText('ENR-0009')).toBeTruthy());
    const c = queueCard();
    const head = [...c.querySelectorAll('thead th')].map((n) => n.textContent?.trim());
    expect(head[0]).toBe('');                       // the select-all box
    expect(head[1]).toBe('#');                      // "put the number along with the checkbox"
    expect(c.querySelector('thead input[type="checkbox"]')).toBeTruthy();
    const rows = [...c.querySelectorAll('tbody tr')];
    expect(rows.map((r) => r.querySelectorAll('td')[1].textContent)).toEqual(['1', '2']);
    expect(rows.every((r) => r.querySelector('td input[type="checkbox"]'))).toBe(true);
  });

  it('shows a date filter beside the status dropdown and asks the server for that window', async () => {
    render(<EnrolmentApprovals />);
    await waitFor(() => expect(screen.getByText('ENR-0009')).toBeTruthy());
    expect(document.querySelector('#appr-dr-from')).toBeTruthy();
    expect(document.querySelector('#appr-dr-to')).toBeTruthy();
    asked.length = 0;
    fireEvent.change(document.querySelector('#appr-dr-from') as HTMLInputElement, { target: { value: '2026-12-05' } });
    await waitFor(() => expect(asked.some((p) => p.includes('from=2026-12-05'))).toBe(true));
    const call = asked.find((p) => p.startsWith('/enrolments/approvals'))!;
    expect(call).toContain('status=pending');
  });

  it('keeps the status filter working with the date range on top of it', async () => {
    render(<EnrolmentApprovals />);
    await waitFor(() => expect(screen.getByText('ENR-0009')).toBeTruthy());
    fireEvent.change(document.querySelector('#appr-dr-from') as HTMLInputElement, { target: { value: '2026-12-05' } });
    await waitFor(() => expect(asked.some((p) => p.includes('from=2026-12-05'))).toBe(true));
    asked.length = 0;
    fireEvent.change(screen.getByLabelText('Approval status'), { target: { value: 'approved' } });
    await waitFor(() => expect(asked.some((p) => p.includes('status=approved') && p.includes('from=2026-12-05'))).toBe(true));
  });

  it('leaves the request clean when no date is chosen — status only, no empty from/to', async () => {
    render(<EnrolmentApprovals />);
    await waitFor(() => expect(screen.getByText('ENR-0009')).toBeTruthy());
    const call = asked.find((p) => p.startsWith('/enrolments/approvals'))!;
    expect(call).toBe('/enrolments/approvals?status=pending');
  });

  it('still shows the Approve / Reject buttons on a pending row', async () => {
    render(<EnrolmentApprovals />);
    await waitFor(() => expect(screen.getByTestId('approve-9')).toBeTruthy());
    expect(screen.getByTestId('reject-9')).toBeTruthy();
  });
});
