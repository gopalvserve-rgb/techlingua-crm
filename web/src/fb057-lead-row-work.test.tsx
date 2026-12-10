/**
 * FB-2026-057 (Md Alam, 8 Dec 2026, filmed on /m/leads/all):
 *   "These are the stages — make it like a drop-down, select the stage from here … we have to go
 *    into the details of lead repeatedly … In particular, change the STATUS from here … Give the
 *    NEXT FOLLOW-UP calendar here … here time is consuming … And give the LAST CALL DISPOSITION
 *    from here — for the last call disposition we have to go inside … So change four things:
 *    stage, status, next follow-up and last call disposition. We don't need to go into details
 *    again and again, because we have a calling button here."
 *
 * All four were inside the lead sheet only. They are on the ROW now, saving through the same
 * PATCH /leads/:id/work-fields the sheet uses (gated on `lead.read`, so a counsellor needs no
 * `lead.update`), and the row click must NOT open the lead when one of them is used.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { StageRowCell, StatusRowCell, DispositionRowCell, FollowUpRowCell, stageOptionsFor, dtLocalValue, type RowWork } from './leadrowwork';

const patch = vi.fn(async () => ({}));
vi.mock('./api', () => ({ api: { patch: (...a: any[]) => (patch as any)(...a), get: vi.fn(), post: vi.fn(), del: vi.fn(), put: vi.fn() } }));
vi.mock('./refdata', () => ({ toast: vi.fn() }));

const LEAD = {
  id: 148, full_name: 'ZZTEST Row Work', pipeline_id: 2,
  stage_id: 7, stage_name: 'New Enquiry', stage_type: 'open',
  status_id: 3, status_name: 'New',
  last_call_disposition_id: null, last_call_disposition_name: null,
  next_follow_up_at: null,
};

const onChanged = vi.fn();
const work = (over: Partial<RowWork> = {}): RowWork => ({
  stages: [
    { id: 7, name: 'New Enquiry', pipeline_id: 2 },
    { id: 8, name: 'Counselling', pipeline_id: 2 },
    { id: 90, name: 'Someone Else Pipeline', pipeline_id: 9 },
  ],
  statuses: [{ id: 3, name: 'New' }, { id: 4, name: 'In Progress' }],
  dispositions: [{ id: 11, name: 'Connected' }, { id: 12, name: 'Not reachable' }],
  onChanged,
  ...over,
});

beforeEach(() => { cleanup(); patch.mockClear(); onChanged.mockClear(); });

describe('FB-2026-057 — the four working fields live on the lead row', () => {
  it('the stage is a drop-down of this lead’s own pipeline, and picking one saves it', async () => {
    render(<StageRowCell lead={LEAD} work={work()} />);
    const sel = screen.getByTestId('row-stage-148') as HTMLSelectElement;
    expect([...sel.options].map((o) => o.textContent)).toEqual(['New Enquiry', 'Counselling']);
    fireEvent.change(sel, { target: { value: '8' } });
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/leads/148/work-fields', { stage_id: 8 }));
    expect(onChanged).toHaveBeenCalled();
  });

  it('the status drop-down saves the status, and clearing it sends null', async () => {
    render(<StatusRowCell lead={LEAD} work={work()} />);
    const sel = screen.getByTestId('row-status-148') as HTMLSelectElement;
    fireEvent.change(sel, { target: { value: '4' } });
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/leads/148/work-fields', { status_id: 4 }));
    patch.mockClear();
    fireEvent.change(sel, { target: { value: '' } });
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/leads/148/work-fields', { status_id: null }));
  });

  it('the last call disposition is set from the row, through the key that also logs the activity', async () => {
    render(<DispositionRowCell lead={LEAD} work={work()} />);
    fireEvent.change(screen.getByTestId('row-disposition-148'), { target: { value: '11' } });
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/leads/148/work-fields', { call_disposition_id: 11 }));
  });

  it('the next follow-up is a calendar on the row and saves an ISO instant', async () => {
    render(<FollowUpRowCell lead={LEAD} work={work()} />);
    const inp = screen.getByTestId('row-followup-148') as HTMLInputElement;
    expect(inp.type).toBe('datetime-local');
    fireEvent.change(inp, { target: { value: '2026-12-15T11:30' } });
    await waitFor(() => expect(patch).toHaveBeenCalled());
    const body = (patch.mock.calls[0] as any[])[1] as { next_follow_up_at: string };
    expect(new Date(body.next_follow_up_at).getTime()).toBe(new Date(2026, 11, 15, 11, 30).getTime());
  });

  it('emptying the calendar box takes the follow-up off', async () => {
    const booked = { ...LEAD, next_follow_up_at: new Date(2026, 11, 15, 11, 30).toISOString() };
    render(<FollowUpRowCell lead={booked} work={work()} />);
    const inp = screen.getByTestId('row-followup-148') as HTMLInputElement;
    expect(inp.value).toBe('2026-12-15T11:30');
    fireEvent.change(inp, { target: { value: '' } });
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/leads/148/work-fields', { next_follow_up_at: null }));
  });

  it('using a control does not open the lead underneath it', () => {
    const rowClick = vi.fn();
    render(<tr onClick={rowClick}><td><StatusRowCell lead={LEAD} work={work()} /></td></tr>, {
      container: document.body.appendChild(document.createElement('tbody')),
    });
    fireEvent.click(screen.getByTestId('row-status-148'));
    expect(rowClick).not.toHaveBeenCalled();
  });

  it('picking the value it already has saves nothing', async () => {
    render(<StageRowCell lead={LEAD} work={work()} />);
    fireEvent.change(screen.getByTestId('row-stage-148'), { target: { value: '7' } });
    await Promise.resolve();
    expect(patch).not.toHaveBeenCalled();
  });

  it('a read-only row (someone else’s lead) keeps plain badges', () => {
    render(<div>
      <StageRowCell lead={LEAD} work={work({ readOnly: true })} />
      <StatusRowCell lead={LEAD} work={work({ readOnly: true })} />
      <DispositionRowCell lead={LEAD} work={work({ readOnly: true })} />
      <FollowUpRowCell lead={LEAD} work={work({ readOnly: true })} />
    </div>);
    expect(screen.queryByTestId('row-stage-148')).toBeNull();
    expect(screen.queryByTestId('row-status-148')).toBeNull();
    expect(screen.queryByTestId('row-disposition-148')).toBeNull();
    expect(screen.queryByTestId('row-followup-148')).toBeNull();
    expect(document.body.textContent).toContain('New Enquiry');
  });

  it('a lead whose pipeline has no stages loaded stays a badge rather than an empty box', () => {
    render(<StageRowCell lead={{ ...LEAD, pipeline_id: 77 }} work={work()} />);
    expect(screen.queryByTestId('row-stage-148')).toBeNull();
    expect(document.body.textContent).toContain('New Enquiry');
  });
});

describe('FB-2026-057 — the plumbing', () => {
  it('stage options are scoped to the pipeline, never across pipelines', () => {
    expect(stageOptionsFor({ pipeline_id: 2 }, work().stages).map((s) => s.id)).toEqual([7, 8]);
    expect(stageOptionsFor({ pipeline_id: 9 }, work().stages).map((s) => s.id)).toEqual([90]);
    expect(stageOptionsFor({ pipeline_id: null }, work().stages)).toEqual([]);
  });

  it('an ISO instant round-trips into the calendar box in local time', () => {
    const iso = new Date(2026, 11, 15, 9, 5).toISOString();
    expect(dtLocalValue(iso)).toBe('2026-12-15T09:05');
    expect(dtLocalValue(null)).toBe('');
    expect(dtLocalValue('not a date')).toBe('');
  });

  it('the Leads list hands its refdata to the row (so the controls are live there)', async () => {
    const RAW: Record<string, string> = (import.meta as any)
      .glob('./dyn.tsx', { query: '?raw', import: 'default', eager: true });
    const src = RAW['./dyn.tsx'];
    expect(/const rowWork: RowWork = \{/.test(src)).toBe(true);
    expect(/dispositions: \(ref\.callDispositions \?\? \[\]\)/.test(src)).toBe(true);
    // ...and the classic Leads table passes it down to leadRow
    expect(/\/\/ FB-2026-057 — the four working fields, editable on the row itself\s*\n\s*rowWork\), rowActions/.test(src)).toBe(true);
  });
});
