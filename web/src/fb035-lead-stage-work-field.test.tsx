/**
 * FB-2026-035 (Arman Khan — the client's COUNSELLOR, not Md Alam — 1 Dec 2026, /m/leads/all):
 *
 *   "Temperature has become priority, status has become, disposition has become fall off.
 *    But this new enquiry is not happening — the stage of the new enquiry is not changing.
 *    There is a glitch in this stage. It is not dropping down. It is not dropping down here."
 *
 * "New Enquiry" is the first stage of his pipeline. The five fields FB-2026-024 opened on
 * 1 Dec went live for him; Stage did not, because `stage_id` was never in the work-fields
 * whitelist and the control fell back to flat text whenever the user lacked `lead.update` —
 * while the stepper above it still said "tap to update" and did nothing. Stage is now a
 * working field like the rest: a real dropdown, saved the moment it changes, through
 * PATCH /leads/:id/work-fields.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { LeadSheet } from './leadsheet';

// a COUNSELLOR: can see the lead, cannot edit it (no lead.update)
let GRANTS = ['lead.read', 'master.read'];
vi.mock('./auth', () => ({ useAuth: () => ({ can: (p: string) => GRANTS.includes(p), me: { user: { id: 3, name: 'Arman Khan' } } }) }));
vi.mock('./scope', () => ({ useScope: () => ({ scope: {} }) }));

const REF = {
  branches: [], verticals: [], pipelines: [], campaigns: [], sources: [], masterSources: [],
  stages: [], users: [], courses: [], followupTypes: [], dispositions: [], budgets: [],
  statuses: [{ id: 11, name: 'New' }],
  callDispositions: [], tags: [],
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

const STAGES = [
  { id: 21, name: 'New Enquiry', sort_order: 1, stage_type: 'open' },
  { id: 22, name: 'Contacted', sort_order: 2, stage_type: 'open' },
  { id: 23, name: 'Enrolled', sort_order: 3, stage_type: 'won' },
];

beforeEach(() => {
  cleanup();
  patch.mockClear();
  GRANTS = ['lead.read', 'master.read'];
  LEAD = {
    id: 7, full_name: 'ZZTEST Lead', phone: '+919000000000', temperature: 'cold', priority: 'med',
    status_id: 11, status_name: 'New', stage_id: 21, stage_name: 'New Enquiry', score: 10,
    branch_name: 'Vikaspuri', vertical_name: 'BCL', pipeline_name: 'Admissions', campaign_name: 'BCL Webform',
    source_name: 'Webform', next_follow_up_at: null, last_call_disposition_id: null,
    stages: STAGES, activities: [], follow_ups: [], red_flags: [], tags: [],
  };
});

const open = async () => {
  render(<LeadSheet leadId={7} onClose={() => undefined} />);
  await waitFor(() => expect(screen.getAllByText('ZZTEST Lead').length).toBeGreaterThan(0));
};

describe('FB-2026-035 (a) — the Stage box opens and changes the stage', () => {
  it('Stage is a real dropdown for a counsellor without lead.update ("it is not dropping down")', async () => {
    await open();
    const box = screen.getByTestId('work-stage_id') as HTMLSelectElement;
    expect(box.tagName).toBe('SELECT');
    expect(box.disabled).toBe(false);
    expect([...box.options].map((o) => o.text)).toEqual(['New Enquiry', 'Contacted', 'Enrolled']);
    expect(box.value).toBe('21');
  });

  it('picking a stage saves it straight away, through the working-fields endpoint', async () => {
    await open();
    fireEvent.change(screen.getByTestId('work-stage_id'), { target: { value: '22' } });
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/leads/7/work-fields', { stage_id: 22 }));
  });

  it('it never goes through the full lead PATCH, which needs lead.update', async () => {
    await open();
    fireEvent.change(screen.getByTestId('work-stage_id'), { target: { value: '23' } });
    await waitFor(() => expect(patch).toHaveBeenCalled());
    for (const c of patch.mock.calls) expect(c[0]).toBe('/leads/7/work-fields');
  });

  it('picking the stage it is already on saves nothing', async () => {
    await open();
    fireEvent.change(screen.getByTestId('work-stage_id'), { target: { value: '21' } });
    await new Promise((r) => setTimeout(r, 20));
    expect(patch).not.toHaveBeenCalled();
  });

  it('the stepper above it is no longer a row that says "tap to update" and does nothing', async () => {
    await open();
    expect(screen.getByText('Pipeline stage — tap to update')).toBeTruthy();
    fireEvent.click(screen.getByText('Contacted', { selector: '.sl' }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/leads/7/work-fields', { stage_id: 22 }));
  });

  it('a lead whose pipeline has no stages still shows its stage name, not an empty box', async () => {
    LEAD.stages = [];
    await open();
    expect(screen.queryByTestId('work-stage_id')).toBeNull();
    expect(screen.getAllByText('New Enquiry').length).toBeGreaterThan(0);
  });

  it('a user WITH lead.update gets the same live box (nothing regressed for them)', async () => {
    GRANTS = ['lead.read', 'lead.update', 'master.read'];
    await open();
    fireEvent.change(screen.getByTestId('work-stage_id'), { target: { value: '22' } });
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/leads/7/work-fields', { stage_id: 22 }));
  });
});
