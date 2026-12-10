/**
 * FB-2026-057 (Md Alam, 8 Dec 2026) — work the lead FROM THE ROW.
 *   "These are the stages — make it like a drop-down, select the stage from here … we have to go
 *    into the details of lead repeatedly … In particular, change the STATUS from here … Give the
 *    NEXT FOLLOW-UP calendar here … here time is consuming … And give the LAST CALL DISPOSITION
 *    from here — for the last call disposition we have to go inside … So change four things:
 *    stage, status, next follow-up and last call disposition. We don't need to go into details
 *    again and again, because we have a calling button here."
 *
 * The four controls already exist INSIDE the lead sheet (FB-2026-024 / FB-2026-035) and all four
 * save through the one endpoint a counsellor may use without `lead.update`:
 * PATCH /leads/:id/work-fields (gated on `lead.read`). These are the same four fields, on the
 * row, so the list itself becomes the working screen — same endpoint, same server rules, same
 * activity log, nothing new on the server.
 *
 * Each control keeps the badge colours FB-2026-052 gave the stage and the status, stops the click
 * from opening the lead sheet underneath it, and locks itself while it saves. A stage is offered
 * only from the lead's OWN pipeline — which is what the server enforces anyway.
 */
import { useState } from 'react';
import { api } from './api';
import { toast } from './refdata';
import { stageBadgeClass, statusBadgeClass } from './stagecolors';

export type Named = { id: number; name: string; [k: string]: unknown };

/** The row's refdata + a "the list has changed" callback, passed down from the Leads screen. */
export type RowWork = {
  stages: Named[];
  statuses: Named[];
  dispositions: Named[];
  onChanged: () => void;
  /** a row that must stay read-only (someone else's lead, found through lead.search) */
  readOnly?: boolean;
};

/** PATCH one working field of one lead, with a toast either way. */
export async function saveRowWork(id: number, patch: Record<string, unknown>, what: string): Promise<boolean> {
  try {
    await api.patch(`/leads/${id}/work-fields`, patch);
    toast(`${what} saved`);
    return true;
  } catch (e: unknown) {
    toast((e as Error)?.message ?? `${what} could not be saved`, true);
    return false;
  }
}

/** Shared skin: a select that still looks like the badge it replaces. */
function RowSelect(props: {
  testid: string; title: string; badgeClass: string; value: string;
  options: Array<{ v: string; label: string }>; blank?: string;
  onPick: (v: string) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <select data-testid={props.testid} title={props.title} disabled={busy}
      className={`bdg ${props.badgeClass}`}
      style={{ border: 'none', cursor: busy ? 'progress' : 'pointer', appearance: 'none', fontFamily: 'inherit', maxWidth: 150 }}
      value={props.value}
      onClick={(e) => e.stopPropagation()}
      onChange={async (e) => {
        e.stopPropagation();
        const v = e.target.value;
        setBusy(true);
        try { await props.onPick(v); } finally { setBusy(false); }
      }}>
      {props.blank ? <option value="">{props.blank}</option> : null}
      {props.options.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
    </select>
  );
}

/** Only the stages of this lead's own pipeline (the server refuses any other). */
export function stageOptionsFor(lead: { pipeline_id?: unknown }, stages: Named[]): Named[] {
  const pid = lead?.pipeline_id == null ? null : Number(lead.pipeline_id);
  if (pid == null) return [];
  return stages.filter((s) => Number(s.pipeline_id) === pid);
}

export function StageRowCell({ lead, work }: { lead: any; work: RowWork }) {
  const cls = stageBadgeClass(lead.stage_name, lead.stage_type);
  const opts = stageOptionsFor(lead, work.stages);
  if (work.readOnly || !opts.length) return <span className={`bdg ${cls}`}>{lead.stage_name || '—'}</span>;
  return (
    <RowSelect testid={`row-stage-${lead.id}`} title="Move this lead to another stage" badgeClass={cls}
      value={lead.stage_id == null ? '' : String(lead.stage_id)}
      options={opts.map((s) => ({ v: String(s.id), label: String(s.name) }))}
      onPick={async (v) => {
        if (!v || Number(v) === Number(lead.stage_id)) return;
        if (await saveRowWork(Number(lead.id), { stage_id: Number(v) }, 'Stage')) work.onChanged();
      }} />
  );
}

export function StatusRowCell({ lead, work }: { lead: any; work: RowWork }) {
  const cls = statusBadgeClass(lead.status_name);
  if (work.readOnly || !work.statuses.length) return <span className={`bdg ${cls}`}>{lead.status_name || '—'}</span>;
  return (
    <RowSelect testid={`row-status-${lead.id}`} title="Set the lead status" badgeClass={cls} blank="—"
      value={lead.status_id == null ? '' : String(lead.status_id)}
      options={work.statuses.map((s) => ({ v: String(s.id), label: String(s.name) }))}
      onPick={async (v) => {
        if (Number(v || 0) === Number(lead.status_id ?? 0)) return;
        if (await saveRowWork(Number(lead.id), { status_id: v ? Number(v) : null }, 'Status')) work.onChanged();
      }} />
  );
}

export function DispositionRowCell({ lead, work }: { lead: any; work: RowWork }) {
  if (work.readOnly || !work.dispositions.length) {
    return <span className={lead.last_call_disposition_name ? 'bdg b-cyan' : undefined}>{lead.last_call_disposition_name || '—'}</span>;
  }
  return (
    <RowSelect testid={`row-disposition-${lead.id}`} title="Log the outcome of the last call" badgeClass="b-cyan" blank="—"
      value={lead.last_call_disposition_id == null ? '' : String(lead.last_call_disposition_id)}
      options={work.dispositions.map((d) => ({ v: String(d.id), label: String(d.name) }))}
      onPick={async (v) => {
        if (Number(v || 0) === Number(lead.last_call_disposition_id ?? 0)) return;
        // the same key the lead sheet sends — it also writes the 'disposition' activity row
        if (await saveRowWork(Number(lead.id), { call_disposition_id: v ? Number(v) : null }, 'Call outcome')) work.onChanged();
      }} />
  );
}

/** datetime-local wants "YYYY-MM-DDTHH:mm" in LOCAL time, which is what the lead sheet uses too. */
export function dtLocalValue(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function FollowUpRowCell({ lead, work, overdue }: { lead: any; work: RowWork; overdue?: boolean }) {
  const [busy, setBusy] = useState(false);
  if (work.readOnly) {
    return <span className="mono sub" style={overdue ? { color: 'var(--danger)' } : undefined}>
      {dtLocalValue(lead.next_follow_up_at).replace('T', ' ') || '—'}</span>;
  }
  return (
    <input type="datetime-local" data-testid={`row-followup-${lead.id}`} disabled={busy}
      title="Next follow-up for this lead" className="mono"
      style={{ fontSize: 11, padding: '2px 4px', maxWidth: 170, color: overdue ? 'var(--danger)' : undefined }}
      value={dtLocalValue(lead.next_follow_up_at)}
      onClick={(e) => e.stopPropagation()}
      onChange={async (e) => {
        e.stopPropagation();
        const v = e.target.value;
        setBusy(true);
        try {
          const iso = v ? new Date(v).toISOString() : null;
          if (await saveRowWork(Number(lead.id), { next_follow_up_at: iso }, 'Next follow-up')) work.onChanged();
        } finally { setBusy(false); }
      }} />
  );
}
