/**
 * FB-2026-024 (Md Alam, 30 Nov 2026) — two requests in one recording on /m/leads/all:
 *
 *  (a) "If we go to master, and tags… this tag is kept. Where does this tag lie in the lead?
 *      … This tag is not going on." — the Tags master had no home on the lead at all.
 *
 *  (b) "I don't have to give the permission of the edit to the sub-counsellor, because if you
 *      give the permission of the edit then he'll make a mistake in the number, in the name, in
 *      the source. But he has to work on temperature, priority, status, next follow up, call
 *      dispositions… remove this [Edit], let it open normally for everyone."
 *
 * So on the lead sheet the WORKING fields are live without Edit and without `lead.update`
 * (they save through PATCH /leads/:id/work-fields, which the API gates on lead.read), while
 * Name / Phone / WhatsApp / Alt. Mobile / Source stay read-only until Edit.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { LeadSheet } from './leadsheet';

// a COUNSELLOR: can see the lead, cannot edit it (no lead.update / lead.assign / lead.transfer)
let GRANTS = ['lead.read', 'master.read'];
vi.mock('./auth', () => ({ useAuth: () => ({ can: (p: string) => GRANTS.includes(p), me: { user: { id: 3, name: 'Arman Khan' } } }) }));
vi.mock('./scope', () => ({ useScope: () => ({ scope: {} }) }));

const REF = {
  branches: [], verticals: [], pipelines: [], campaigns: [], sources: [], masterSources: [],
  stages: [], users: [], courses: [], followupTypes: [], dispositions: [], budgets: [],
  statuses: [{ id: 11, name: 'New' }, { id: 12, name: 'Interested' }],
  callDispositions: [{ id: 5, name: 'Not picking up' }, { id: 6, name: 'Call back later' }],
  tags: [{ id: 41, name: 'Hot walk-in' }, { id: 42, name: 'Fake' }],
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
    id: 7, full_name: 'ZZTEST Lead', phone: '+919000000000', temperature: 'cold', priority: 'med',
    status_id: 11, status_name: 'New', stage_id: 21, stage_name: 'New Lead', score: 10,
    branch_name: 'Vikaspuri', vertical_name: 'BCL', pipeline_name: 'Admissions', campaign_name: 'BCL Webform',
    source_name: 'Webform', next_follow_up_at: null, last_call_disposition_id: null,
    stages: [{ id: 21, name: 'New Lead', sort_order: 1, stage_type: 'open' }],
    activities: [], follow_ups: [], red_flags: [], tags: [],
  };
});

const open = async () => {
  render(<LeadSheet leadId={7} onClose={() => undefined} />);
  await waitFor(() => expect(screen.getAllByText('ZZTEST Lead').length).toBeGreaterThan(0));
};

describe('FB-2026-024 (a) + FB-2026-035 (b) — the Tags master on the lead, ONE tag at a time', () => {
  // FB-2026-035 (b): Arman Khan asked for one tag per lead and Md Alam settled it in writing on
  // 3 Dec — "yes only ONE tag at a time (picking a new one replaces the old) tag" — so the chip
  // list and its × became a single picker.
  it('the Tag field offers every tag in the master, plus "no tag"', async () => {
    await open();
    const opts = Array.from(screen.getByTestId('work-tag').querySelectorAll('option')).map((o) => o.textContent);
    expect(opts).toEqual(['— no tag —', 'Hot walk-in', 'Fake']);
  });

  it('the lead with no tag sits on "no tag"', async () => {
    await open();
    expect((screen.getByTestId('work-tag') as HTMLSelectElement).value).toBe('');
  });

  it('the tag on the lead is the one selected AND a badge at the top', async () => {
    LEAD.tags = [{ id: 41, name: 'Hot walk-in' }];
    await open();
    expect((screen.getByTestId('work-tag') as HTMLSelectElement).value).toBe('41');
    expect(screen.getByTestId('head-tag-41').textContent).toContain('Hot walk-in');
  });

  it('picking a tag saves it on the lead ("this tag is not going on")', async () => {
    await open();
    fireEvent.change(screen.getByTestId('work-tag'), { target: { value: '42' } });
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/leads/7/work-fields', { tag_ids: [42] }));
  });

  it('picking a different tag REPLACES the one on the lead — it does not add a second', async () => {
    LEAD.tags = [{ id: 41, name: 'Hot walk-in' }];
    await open();
    fireEvent.change(screen.getByTestId('work-tag'), { target: { value: '42' } });
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/leads/7/work-fields', { tag_ids: [42] }));
  });

  it('"no tag" takes the tag off the lead', async () => {
    LEAD.tags = [{ id: 41, name: 'Hot walk-in' }];
    await open();
    fireEvent.change(screen.getByTestId('work-tag'), { target: { value: '' } });
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/leads/7/work-fields', { tag_ids: [] }));
  });

  it('a lead that already carries two (an older web-form lead) still shows both', async () => {
    LEAD.tags = [{ id: 41, name: 'Hot walk-in' }, { id: 42, name: 'Fake' }];
    await open();
    expect((screen.getByTestId('work-tag') as HTMLSelectElement).value).toBe('41');
    expect(screen.getByTestId('lead-tag-42').textContent).toContain('Fake');
  });

  it('with no tags in the master, the field says where to add them', async () => {
    (REF as any).tags = [];
    await open();
    expect(screen.getByTestId('lead-tags').textContent).toContain('Masters');
    (REF as any).tags = [{ id: 41, name: 'Hot walk-in' }, { id: 42, name: 'Fake' }];
  });
});

describe('FB-2026-024 (b) — a counsellor without lead.update works the lead', () => {
  it('Temperature saves straight away, with no Edit and no lead.update', async () => {
    await open();
    fireEvent.change(screen.getByTestId('work-temperature'), { target: { value: 'hot' } });
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/leads/7/work-fields', { temperature: 'hot' }));
  });

  it('Priority saves straight away', async () => {
    await open();
    fireEvent.change(screen.getByTestId('work-priority'), { target: { value: 'high' } });
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/leads/7/work-fields', { priority: 'high' }));
  });

  it('Status saves straight away', async () => {
    await open();
    fireEvent.change(screen.getByTestId('work-status_id'), { target: { value: '12' } });
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/leads/7/work-fields', { status_id: 12 }));
  });

  it('Next follow-up is a date-and-time box now, not a line of text', async () => {
    await open();
    const box = screen.getByTestId('work-next-follow-up') as HTMLInputElement;
    expect(box.type).toBe('datetime-local');
    fireEvent.change(box, { target: { value: '2026-12-05T10:30' } });
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    const body = patch.mock.calls[0][1] as any;
    // sent as an instant, and it is the LOCAL 5 Dec 10:30 the counsellor typed (no day shift)
    const sent = new Date(body.next_follow_up_at);
    expect(sent.getDate()).toBe(5);
    expect(sent.getHours()).toBe(10);
    expect(sent.getMinutes()).toBe(30);
  });

  it('a stored follow-up fills the box with the local date and time', async () => {
    LEAD.next_follow_up_at = new Date(2026, 11, 5, 10, 30).toISOString();
    await open();
    expect((screen.getByTestId('work-next-follow-up') as HTMLInputElement).value).toBe('2026-12-05T10:30');
  });

  it('the call disposition is picked here (it used to be read-only)', async () => {
    await open();
    fireEvent.change(screen.getByTestId('work-call-disposition'), { target: { value: '5' } });
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/leads/7/work-fields', { call_disposition_id: 5 }));
  });

  it('the IDENTITY fields stay read-only without lead.update — no name or phone box', async () => {
    await open();
    const sheet = screen.getAllByText('ZZTEST Lead')[0].closest('.sheet')!;
    expect(sheet.querySelectorAll('input[type="text"]').length).toBe(0);
    // and the working fields are NOT disabled, even though the identity fields are not editable
    expect((screen.getByTestId('work-temperature') as HTMLSelectElement).disabled).toBe(false);
    expect((screen.getByTestId('work-status_id') as HTMLSelectElement).disabled).toBe(false);
  });

  it('nothing goes to the full PATCH /leads/:id — only to the work-fields endpoint', async () => {
    await open();
    fireEvent.change(screen.getByTestId('work-temperature'), { target: { value: 'warm' } });
    await waitFor(() => expect(patch).toHaveBeenCalled());
    for (const c of patch.mock.calls) expect(c[0]).toBe('/leads/7/work-fields');
  });
});
