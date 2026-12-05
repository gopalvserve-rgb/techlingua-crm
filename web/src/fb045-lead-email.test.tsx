/**
 * FB-2026-045 (Md Alam, 4 Dec 2026, /m/leads/all, 114 s) — the lead's EMAIL ADDRESS was captured
 * everywhere and shown nowhere. In his words:
 *
 *   "Sir, in this entire system, where is the email ID showing in this? … the email ID is not in
 *    the column, or is it in the lead detail? … You have not made a field of email ID in the
 *    front? … We have to see a particular lead email. Suppose I have to see Sachin. Where should
 *    I look? What is the email ID? … the email is captured here."
 *
 * He is right on every count. The Add Lead form asks for an Email ID, the API stores it and even
 * searches on it, and Lead Scoring awards +5 for "Email captured" — but the address itself was
 * only ever visible as the browser's status-bar `mailto:` when the mouse rested on the Email
 * button ("look at the left bottom corner, the email ID is showing").
 *
 * So: an Email FIELD in Lead details on the lead sheet (read-only in view, editable on Edit like
 * the other contact details), and an Email COLUMN on the leads table, which the Columns button
 * can hide for anyone who does not want it.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { LeadSheet } from './leadsheet';

let GRANTS = ['lead.read', 'master.read'];
vi.mock('./auth', () => ({ useAuth: () => ({ can: (p: string) => GRANTS.includes(p), me: { user: { id: 3, name: 'Arman Khan' } } }) }));
vi.mock('./scope', () => ({ useScope: () => ({ scope: {} }) }));

const REF = {
  branches: [], verticals: [], pipelines: [], campaigns: [], sources: [], masterSources: [],
  stages: [], users: [], courses: [], followupTypes: [], dispositions: [], budgets: [],
  statuses: [{ id: 11, name: 'New' }], callDispositions: [], tags: [],
  trainings: [], visitPurposes: [], walkinStatuses: [], ticketCategories: [],
  courseTypes: [], courseLevels: [], deliveryModes: [], campaignTypes: [], states: [], cities: [],
  loaded: true, reload: () => undefined,
};
vi.mock('./refdata', async (orig) => {
  const actual = await orig<typeof import('./refdata')>();
  return { ...actual, useRef_: () => REF, toast: vi.fn() };
});

let LEAD: any;
const patch = vi.fn().mockResolvedValue({});
vi.mock('./api', () => ({
  api: {
    get: (p: string) => {
      if (/^\/leads\/\d+$/.test(p)) return Promise.resolve(LEAD);
      if (/\/duplicates$/.test(p)) return Promise.resolve({ duplicate_of: null, duplicates: [], merged: [], merges: [] });
      return Promise.resolve([]);
    },
    post: vi.fn().mockResolvedValue({}), patch: (p: string, b: any) => patch(p, b),
    del: vi.fn().mockResolvedValue({}), put: vi.fn(),
  },
  getToken: () => 't',
}));
vi.mock('./customfields', async (orig) => {
  const actual = await orig<typeof import('./customfields')>();
  return { ...actual, fetchLeadCfDefs: () => Promise.resolve([]) };
});

beforeEach(() => {
  cleanup();
  patch.mockClear();
  GRANTS = ['lead.read', 'master.read'];
  LEAD = {
    id: 7, full_name: 'ZZTEST Lead', phone: '+919000000000', email: 'zztest@example.com',
    temperature: 'cold', priority: 'med', status_id: 11, status_name: 'New', score: 10,
    branch_name: 'Vikaspuri', vertical_name: 'BCL', pipeline_name: 'Admissions',
    source_name: 'Webform', next_follow_up_at: null, last_call_disposition_id: null,
    stages: [], activities: [], follow_ups: [], red_flags: [], tags: [],
  };
});

const open = async () => {
  render(<LeadSheet leadId={7} onClose={() => undefined} />);
  await waitFor(() => expect(screen.getAllByText('ZZTEST Lead').length).toBeGreaterThan(0));
};

describe('FB-2026-045 — "where is the email ID showing in this?"', () => {
  it('the lead sheet shows the email address in Lead details', async () => {
    await open();
    expect(screen.getByTestId('lead-email').textContent).toContain('zztest@example.com');
  });

  it('it is a mail link, so clicking it writes to the lead', async () => {
    await open();
    const a = screen.getByTestId('lead-email').querySelector('a');
    expect(a?.getAttribute('href')).toBe('mailto:zztest@example.com');
  });

  it('a lead with no email reads "—", not an empty box', async () => {
    LEAD.email = null;
    await open();
    expect(screen.getByTestId('lead-email').textContent).toBe('—');
  });

  it('a counsellor without lead.update sees it but cannot type in it', async () => {
    await open();
    expect(screen.queryByTestId('lead-email-input')).toBeNull();
  });

  it('on Edit it is a box, and what is typed goes to the server with the rest', async () => {
    GRANTS = ['lead.read', 'lead.update', 'master.read'];
    await open();
    fireEvent.click(screen.getAllByRole('button', { name: /^Edit$/ })[0]);
    const box = await screen.findByTestId('lead-email-input');
    expect((box as HTMLInputElement).value).toBe('zztest@example.com');
    fireEvent.change(box, { target: { value: 'new@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: /Save changes/ }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/leads/7', expect.objectContaining({ email: 'new@example.com' })));
  });
});
