/** Lead detail / edit slide-in sheet — ported 1:1 from the prototype's renderLead(). */
import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { LeadCallsTab } from './calls';
import { useAuth } from './auth';
import { Ic, checkS } from './icons';
import { AddMasterModal } from './mastermodal';
import { AddModal, dedupeSources } from './forms';
import { fetchLeadCfDefs, coerceCf, displayCf, CfDef } from './customfields';
import { adInfoOf, adInfoRows } from './adinfo';
import { prettyCourse } from './customcourse';
import { PhoneInput } from './phonefield';
import { copyToClipboard } from './contactactions';
import { Avatar, TempBadge } from './renderer';
import { DuplicatePanel } from './mergemodal';
import { LeadTransferModal, ReassignScopeFilters, UserScope } from './leadtransfer';
import { ConvertStudentModal } from './convertstudent';
import { toast, useRef_, Named, selectableUsers } from './refdata';
import { leadNotes, leadEvents, isSystemRecord } from './leadhistory';

interface Stage { id: number; name: string; sort_order: number; stage_type: string }
interface Activity {
  id: number; type: string; from_value: any; to_value: any; note: string | null;
  occurred_at: string; actor_name: string | null;
  // FB-2026-055 — the server resolves the NAME behind a row that stored only an id
  // (a disposition, and the stage moves the Start Calling queue writes).
  to_name?: string | null; from_name?: string | null;
}

const fmtDT = (s?: string | null) => (s ? new Date(s).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');

/**
 * FB-2026-055 (client, 8 Dec 2026) — "there is no clarity in this activity … 'Dispositions are
 * logged' — what are the dispositions? … Dispositions are not connected to connected. What has
 * he done? Only then we will know, otherwise any user will keep changing anything and nobody
 * knows what is going on here … From new, status in progress from new — this is where it should
 * come … All the activities that are being logged should be clear: it should be mentioned WHAT
 * activities have happened."
 *
 * So every row that is a CHANGE now names the field and both values — "Status: New → In
 * Progress", "Stage: New Enquiry → Meeting", "Call disposition: — → Connected" — and the
 * "Lead details updated" row lists each field it touched with its before and after instead of
 * a row of column names. The names come off the row (the server resolves an id-only row).
 */
const changeLine = (field: string, from?: string | null, to?: string | null) =>
  `${field}: ${from && from !== '' ? from : '—'} → ${to && to !== '' ? to : '—'}`;

/** The lead's own columns in the client's words, for the field_change row. */
const FIELD_LABELS: Record<string, string> = {
  full_name: 'Name', phone: 'Phone', whatsapp_phone: 'WhatsApp', alt_phone: 'Alt. mobile',
  email: 'Email', course_id: 'Course interest', course_text: 'Course (as received)',
  budget_id: 'Budget', source_id: 'Source', temperature: 'Temperature', priority: 'Priority',
  next_follow_up_at: 'Next follow-up', tag_ids: 'Tag', score: 'Score', team_id: 'Team',
  city_id: 'City', state_id: 'State', occupation: 'Occupation', qualification: 'Qualification',
  dob: 'Date of birth', gender: 'Gender', address: 'Address', pincode: 'Pincode',
  notes: 'Notes', lost_reason: 'Lost reason', paused: 'Paused',
};
const fieldLabel = (k: string) => FIELD_LABELS[k] ?? k.replace(/_id$/, '').replace(/_/g, ' ');

const ISO_DT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
/** A value as the client would read it: a date as a date, a blank as a dash, a list as a count. */
export function fieldValueText(v: unknown): string {
  if (v == null || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (Array.isArray(v)) return v.length ? `${v.length} selected` : 'none';
  const s = String(v);
  if (ISO_DT.test(s)) return fmtDT(s);
  return s;
}

/** One "Field: before → after" per field the save touched (`{ key: { from, to } }`). */
export function fieldChangeLines(to: unknown): string[] {
  const obj = (to ?? {}) as Record<string, any>;
  return Object.keys(obj).map((k) => {
    const v = obj[k];
    return v && typeof v === 'object' && ('from' in v || 'to' in v)
      ? changeLine(fieldLabel(k), fieldValueText(v.from), fieldValueText(v.to))
      : `${fieldLabel(k)}: ${fieldValueText(v)}`;
  });
}

export function activityTitle(a: Activity, sourceName?: string): { tt: string; td: string } {
  // the name the row carries, else the one the server resolved from its id. The convert and
  // enrolment paths write a stage row as { stage_id, stage } rather than { id, name }, so that
  // shape is read too (FB-2026-055, found on the live rows).
  const toName = (a.to_value?.name ?? a.to_value?.stage ?? a.to_name ?? null) as string | null;
  const fromName = (a.from_value?.name ?? a.from_value?.stage ?? a.from_name ?? null) as string | null;
  switch (a.type) {
    case 'create': return { tt: `Lead captured${sourceName ? ` from ${sourceName}` : ''}`, td: a.note || 'Lead created' };
    // FB-2026-055 — was "Stage moved → Hot" / "From New Enquiry" on two lines, and empty on a
    // row the Start Calling queue wrote (ids only). One line, both ends named.
    case 'stage_change': return { tt: changeLine('Stage', fromName, toName), td: a.note || 'Stage changed' };
    case 'status_change': return { tt: changeLine('Status', fromName, toName), td: a.note || 'Status changed' };
    /**
     * FB-2026-027 — "the lead counsellor changes, but there is no history in the activities …
     * Lead counsellor changed by Md Alam — what did he change? WHICH counsellor? the whole
     * history should come here." It used to read "Lead assigned · Lead Counsellor change",
     * naming nobody. The names are written onto the row (see leads.service.ts) and the remark
     * typed in the Reassign box is the row's own `note`; older rows that carry only ids still
     * render their old wording.
     */
    case 'assign': {
      const toName = a.to_value?.name as string | undefined;
      const fromName = a.from_value?.name as string | undefined;
      if (!a.to_value?.owner_id) {
        return { tt: fromName ? `Lead Counsellor cleared — was ${fromName}` : 'Lead Counsellor cleared', td: a.note || 'Lead Counsellor change' };
      }
      const tt = toName ? `Lead Counsellor → ${toName}` : 'Lead assigned';
      const td = fromName ? `From ${fromName}` : a.from_value?.owner_id ? 'Reassigned' : 'First assignment';
      return { tt, td: a.note ? `${td} · ${a.note}` : td };
    }
    // dev/133 BUG FIX #8 — a task and a follow-up share the follow_up table; the timeline label
    // must reflect the REAL type. The activity carries `kind` ('task' | 'follow_up') written at
    // create/update time — a task now reads "Task …", not "Follow-up …".
    case 'follow_up': {
      const noun = a.to_value?.kind === 'task' ? 'Task' : 'Follow-up';
      return { tt: a.to_value?.action === 'completed' ? `${noun} completed` : a.to_value?.action === 'scheduled' ? `${noun} scheduled · ${fmtDT(a.to_value?.scheduled_at)}` : `${noun} updated`, td: a.note || '' };
    }
    // FB-2026-050 — a fee receipt / enrolment / refund sentence is also stored as type='note'.
    // On the timeline it is a RECORD of something that happened, not a note somebody added.
    case 'note': return { tt: a.note || 'Note', td: isSystemRecord(a) ? 'Record' : 'Note added' };
    // FB-2026-055 — this used to print the raw column names ("next_follow_up_at, priority").
    case 'field_change': {
      const lines = fieldChangeLines(a.to_value);
      return { tt: lines.length ? lines.join(' · ') : 'Lead details updated', td: a.note || 'Lead details updated' };
    }
    // Start Calling (§4.1): the outcome an agent logged while working a handed-out batch.
    // FB-2026-055 — "Dispositions are logged. What are the dispositions?": the row named
    // nothing, because it stored only the disposition's id. It names it now, and says what it
    // replaced; the client's own remark stays underneath it.
    case 'disposition': {
      const batch = a.to_value?.handout_id
        ? `Start Calling batch #${a.to_value.handout_id}${a.to_value.position ? ` · lead ${a.to_value.position}` : ''}`
        : null;
      const tt = toName || fromName
        ? changeLine('Call disposition', fromName, toName)
        : (a.note ? `Call outcome — ${a.note}` : 'Call outcome logged');
      const td = [a.note && toName ? a.note : null, batch].filter(Boolean).join(' · ');
      return { tt, td: td || 'Call outcome' };
    }
    case 'merge': return {
      tt: a.to_value?.reopened ? 'Duplicate merged & lead re-opened' : 'Duplicate merged',
      td: a.note || `Merged from ${a.to_value?.channel ?? 'another lead'}`,
    };
    case 'red_flag': return {
      tt: a.to_value?.action === 'cleared' ? 'Red flag cleared' : 'Red flag raised',
      td: a.note || 'Red flag',
    };
    default: return { tt: a.type, td: a.note || '' };
  }
}

type LeadTab = 'activity' | 'notes' | 'redflag' | 'calls' | 'whatsapp' | 'email';

/**
 * History › WhatsApp / Email (client, Oct 2026) — every message sent to this lead on one channel,
 * read from the durable send log (GET /messages?lead_id=&channel=). Read-only; a user without
 * message.read simply sees the empty state.
 */
function LeadMessagesTab({ leadId, channel }: { leadId: number; channel: 'whatsapp' | 'email' }) {
  const [rows, setRows] = useState<any[] | null>(null);
  useEffect(() => {
    let live = true;
    setRows(null);
    api.get<any[]>(`/messages?lead_id=${leadId}&channel=${channel}&limit=200`)
      .then((r) => { if (live) setRows(r ?? []); })
      .catch(() => { if (live) setRows([]); });
    return () => { live = false; };
  }, [leadId, channel]);
  const label = channel === 'email' ? 'email' : 'WhatsApp message';
  if (rows === null) return <div className="empty-note">Loading…</div>;
  if (!rows.length) return <div className="empty-note">No {label}s sent to this lead yet</div>;
  return (
    <div className="tl" data-testid={`lead-${channel}-log`}>
      {rows.map((m) => (
        <div className="tl-item" key={m.id}>
          <div className="tt"><Ic k={channel === 'email' ? 'mail' : 'wa'} w={2} /> {m.subject || m.template_name || (channel === 'email' ? 'Email' : 'WhatsApp message')}
            {' '}<span className={`bdg ${m.status === 'failed' ? 'b-rose' : ['delivered', 'read', 'sent'].includes(m.status) ? 'b-green' : 'b-gray'}`}>{m.status}</span></div>
          {m.body && <div className="td" style={{ whiteSpace: 'pre-wrap' }}>{String(m.body).replace(/<[^>]+>/g, ' ').trim().slice(0, 400)}</div>}
          <div className="td">{[m.to_addr, m.user_name ? `by ${m.user_name}` : null, m.error].filter(Boolean).join(' · ')}</div>
          <div className="tm">{fmtDT(m.sent_at || m.created_at)}</div>
        </div>
      ))}
    </div>
  );
}

export function LeadSheet({ leadId: openLeadId, mode: initialMode = 'view', initialTab, onClose, onChanged }: { leadId: number; mode?: 'view' | 'edit'; initialTab?: LeadTab; onClose: () => void; onChanged?: () => void }) {
  const { can } = useAuth();
  // FB-2026-041 — WHICH lead this sheet is showing. It starts as the one that was opened, but the
  // Duplicates panel can send the sheet to the lead this one duplicates ("if you want to see about
  // this lead, then click on 267 lead, go there and see its status"), so it is state, not the prop.
  const [leadId, setLeadId] = useState(openLeadId);
  useEffect(() => { setLeadId(openLeadId); }, [openLeadId]);
  const ref = useRef_();
  const [lead, setLead] = useState<any>(null);
  const [tab, setTab] = useState<LeadTab>(initialTab ?? 'activity');
  // dev/84 item 1 — the lead sheet opens READ-ONLY (view) or editable (edit). View shows
  // every field display-only with no Save; an Edit button flips to edit mode (lead.update).
  const [mode, setMode] = useState<'view' | 'edit'>(initialMode);
  const [saved, setSaved] = useState<string | null>(null);
  const [edits, setEdits] = useState<Record<string, unknown>>({});
  const [noteText, setNoteText] = useState('');
  const [busy, setBusy] = useState(false);
  const [masterAdd, setMasterAdd] = useState<{ type: string; k: string } | null>(null);
  const [courseAdd, setCourseAdd] = useState(false);
  const [reassign, setReassign] = useState(false); // UAT-R3 #23 reassign-owner modal
  const [transfer, setTransfer] = useState(false); // Jul 2026 — transfer to another Branch/Vertical/Campaign
  const [redFlag, setRedFlag] = useState(false);   // Aug 2026 — red-flag remark dialog
  const [convert, setConvert] = useState(false);   // Phase 2 — convert this lead to a student
  const [rfText, setRfText] = useState('');        // Red Flag tab — continue the conversation
  const [rfList, setRfList] = useState<any[] | null>(null); // Red Flag conversation (GET /leads/:id/red-flags)
  // FB-2026-024 — which WORKING field is saving right now (they save one at a time, no Save button)
  const [working, setWorking] = useState<string | null>(null);
  const canFlag = can('lead.flag');
  const [extra, setExtra] = useState<Record<string, Named[]>>({});
  const [cfDefs, setCfDefs] = useState<CfDef[]>([]); // lead custom-field definitions (Aug 2026)
  // client 10 Nov 2026 — Path, the Facebook ad details and Custom fields sit behind a
  // "More details" toggle (closed in view mode, opened automatically for editing).
  const [moreOpen, setMoreOpen] = useState(initialMode === 'edit');
  useEffect(() => { if (mode === 'edit') setMoreOpen(true); }, [mode]);
  const historyRef = useRef<HTMLDivElement>(null);

  const load = () => api.get<any>(`/leads/${leadId}`).then(setLead).catch((e) => { toast(e.message, true); onClose(); });
  const loadRedFlags = () => api.get<any[]>(`/leads/${leadId}/red-flags`).then(setRfList).catch(() => setRfList([]));
  useEffect(() => { load(); /* eslint-disable-line react-hooks/exhaustive-deps */ }, [leadId]);
  useEffect(() => { setMode(initialMode); }, [leadId, initialMode]);
  // dev/142 — a Note quick-action can deep-link the sheet straight to the Notes tab.
  useEffect(() => { if (initialTab) setTab(initialTab); }, [leadId, initialTab]);
  useEffect(() => { let live = true; fetchLeadCfDefs().then((d) => { if (live) setCfDefs(d); }); return () => { live = false; }; }, []);
  useEffect(() => { if (tab === 'redflag') loadRedFlags(); /* eslint-disable-line react-hooks/exhaustive-deps */ }, [tab, leadId]);

  if (!lead) return (
    <div className="modal-scrim">
      <div className="sheet">
        <div className="sheet-head" style={{ borderBottom: 'none' }}>
          <button className="x" onClick={onClose}><Ic k="x" /></button>
        </div>
        <div className="empty-note" style={{ marginTop: '36vh' }}>Loading lead…</div>
      </div>
    </div>
  );

  const stages: Stage[] = lead.stages || [];
  const curIdx = stages.findIndex((s) => Number(s.id) === Number(lead.stage_id));
  const editing = mode === 'edit';           // dev/84 item 1 — edit vs read-only view
  const canEditLead = can('lead.update');
  const canUpdate = editing && canEditLead;  // every field/save keys off this → disabled in view

  // FB-2026-035 (Arman Khan, 1 Dec 2026) — "the stage of the new enquiry is not changing …
  // it is not dropping down here". Stage is a WORKING field like Temperature / Priority /
  // Status / Next follow-up / Call disposition (FB-2026-024): it saves the moment it changes,
  // through PATCH /leads/:id/work-fields, so a counsellor who may SEE the lead can move it
  // without being handed `lead.update` — and the stepper above is no longer a row that says
  // "tap to update" and does nothing. The server still refuses a stage outside the lead's own
  // pipeline and logs the move exactly as before.
  const setStage = async (s: Stage) => {
    if (Number(s.id) === Number(lead.stage_id)) return;
    await saveWork({ stage_id: s.id }, `Stage “${s.name}”`);
  };

  const saveEdits = async () => {
    // dev/95 item 5 — Branch/Vertical/Pipeline are edited via the SAME re-parent path the
    // Transfer flow uses (the app cascade is Branch › Vertical › Pipeline › Campaign): when a
    // new Campaign is picked the lead is transferred (owner kept); the remaining fields save
    // through the normal PATCH. branch/vertical/pipeline never go to PATCH (they are not lead
    // columns) — a Campaign choice carries the whole path.
    const { branch_id, vertical_id, pipeline_id, campaign_id, ...rest } = edits as Record<string, unknown>;
    void branch_id; void vertical_id; void pipeline_id;
    const reparent = campaign_id != null && Number(campaign_id) !== Number(lead.campaign_id);
    if (!Object.keys(rest).length && !reparent) { onClose(); return; }
    setBusy(true);
    try {
      if (reparent) await api.post(`/leads/${lead.id}/transfer`, { campaign_id: Number(campaign_id), owner_mode: 'keep' });
      if (Object.keys(rest).length) await api.patch(`/leads/${lead.id}`, rest);
      setEdits({});
      setSaved('Changes saved & logged');
      await load(); onChanged?.();
    } catch (e: any) { toast(e.message, true); } finally { setBusy(false); }
  };

  // FB-2026-024 (client, 30 Nov 2026) — the lead's WORKING fields (Temperature, Priority,
  // Status, Next follow-up, Call disposition, Tags) are editable WITHOUT clicking Edit and
  // without `lead.update`: "I don't have to give the permission of the edit to the
  // sub-counsellor … but he has to work on temperature, priority, status, next follow up,
  // call dispositions". Each one saves the moment it changes (PATCH /leads/:id/work-fields,
  // gated on lead.read) — the identity fields (name, phone, source, path) still need Edit.
  const saveWork = async (patch: Record<string, unknown>, what: string) => {
    setWorking(what);
    try {
      await api.patch(`/leads/${lead.id}/work-fields`, patch);
      setSaved(`${what} saved & logged`);
      await load(); onChanged?.();
    } catch (e: any) { toast(e.message, true); } finally { setWorking(null); }
  };

  const addNote = async () => {
    if (!noteText.trim()) return;
    try {
      await api.post(`/leads/${lead.id}/notes`, { note: noteText.trim() });
      setNoteText('');
      await load();
    } catch (e: any) { toast(e.message, true); }
  };

  const addRedFlag = async () => {
    if (!rfText.trim()) return;
    try {
      await api.post(`/leads/${lead.id}/red-flag`, { remark: rfText.trim() });
      setRfText('');
      toast('Red flag raised');
      await Promise.all([load(), loadRedFlags()]); onChanged?.();
    } catch (e: any) { toast(e.message, true); }
  };
  const clearRedFlag = async () => {
    try {
      await api.post(`/leads/${lead.id}/red-flag/clear`, {});
      toast('Red flag cleared');
      await Promise.all([load(), loadRedFlags()]); onChanged?.();
    } catch (e: any) { toast(e.message, true); }
  };

  const ed = (k: string) => (edits[k] !== undefined ? edits[k] : lead[k]) as any;
  /** Master-bound select options + any value just added via ＋ Master (pre-reload). */
  const withExtra = (k: string, opts: Named[]) =>
    [...opts, ...(extra[k] ?? []).filter((e) => !opts.some((o) => Number(o.id) === Number(e.id)))];
  /** Course options FILTERED to the lead's Branch > Vertical path (client refinement, dev/80):
   *  only courses under the lead's vertical show — the same rule the enrol/convert selectors use
   *  (m_course.meta.vertical_id === the lead's vertical). LEGACY SAFETY: if the lead already has a
   *  course stored that is out-of-path (a value saved before this filter, or a re-parented lead),
   *  that course is still shown so a saved value is never silently dropped. */
  const courseOpts = (): Named[] => {
    const all = withExtra('course_id', ref.courses);
    const vid = lead.vertical_id;
    let list = vid != null
      ? all.filter((c: any) => String((c.meta as any)?.vertical_id ?? '') === String(vid))
      : all;
    const cur = ed('course_id');
    if (cur != null && !list.some((c: any) => Number(c.id) === Number(cur))) {
      const kept = all.find((c: any) => Number(c.id) === Number(cur));
      if (kept) list = [kept, ...list];
    }
    return list;
  };
  /** ＋ Master link on master-bound lead fields — hidden without master.create.
   *  Course opens the full Courses-screen form (all fields), not the generic name/code modal. */
  const mlink = (type: string, k: string) => (canUpdate && can('master.create')
    ? <a className="mlink" onClick={() => (type === 'course' ? setCourseAdd(true) : setMasterAdd({ type, k }))}>＋ Master</a> : null);
  const sel = (k: string, opts: Array<{ id: number; name: string }>, allowEmpty = true) => (
    <select value={ed(k) ?? ''} disabled={!canUpdate}
      onChange={(e) => setEdits((x) => ({ ...x, [k]: e.target.value ? Number(e.target.value) : null }))}>
      {allowEmpty && <option value="">—</option>}
      {opts.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
    </select>
  );

  /** FB-2026-024 — a WORKING-field select: always live (no Edit mode, no `lead.update`) and
   *  saved the moment it changes. Reads the saved lead, never the `edits` draft. */
  const wsel = (k: string, opts: Array<{ id: number; name: string }>, what: string, allowEmpty = true) => (
    <select data-testid={`work-${k}`} value={(lead[k] as any) ?? ''} disabled={!!working || busy}
      onChange={(e) => saveWork({ [k]: e.target.value ? Number(e.target.value) : null }, what)}>
      {allowEmpty && <option value="">—</option>}
      {opts.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
    </select>
  );
  /** A stored timestamp as the local value a <input type="datetime-local"> wants. Built from
   *  the LOCAL parts (never toISOString, which would shift an IST evening to the day before). */
  const dtLocal = (s?: string | null) => {
    if (!s) return '';
    const d = new Date(s);
    if (Number.isNaN(d.getTime())) return '';
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  };
  // FB-2026-024 (a) — the Tags master (Masters › Tags) finally has a home on the lead.
  const tagIds: number[] = ((lead.tags as any[]) ?? []).map((t: any) => Number(t.id));
  const tagName = (id: number) => ((lead.tags as any[]) ?? []).find((t: any) => Number(t.id) === id)?.name
    ?? ref.tags.find((t) => Number(t.id) === id)?.name ?? `Tag #${id}`;

  // dev/95 item 5 — editable Branch › Vertical › Pipeline › Campaign (re-parent) in the edit
  // form. Only offered in edit mode with lead.transfer; the strict cascade mirrors the Transfer
  // modal. Children reset (null) when a parent changes; a saved Campaign drives the re-parent.
  const canReparent = editing && can('lead.transfer');
  const rp = (k: string) => (edits[k] !== undefined ? edits[k] : lead[k]) as any;
  const setRp = (k: string, v: number | null) => setEdits((x) => {
    const nx: Record<string, unknown> = { ...x, [k]: v };
    if (k === 'branch_id') { nx.vertical_id = null; nx.pipeline_id = null; nx.campaign_id = null; }
    if (k === 'vertical_id') { nx.pipeline_id = null; nx.campaign_id = null; }
    if (k === 'pipeline_id') { nx.campaign_id = null; }
    return nx;
  });
  const rpsel = (label: string, k: string, opts: Array<{ id: number; name: string }>, disabled?: boolean) => (
    <div className="f"><label>{label}</label><div className="iv">
      <select value={rp(k) ?? ''} disabled={!canReparent || disabled}
        onChange={(e) => setRp(k, e.target.value ? Number(e.target.value) : null)}>
        <option value="">{disabled ? 'Pick the parent first…' : 'Select…'}</option>
        {opts.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select>
    </div></div>
  );

  // FB-2026-050 — "the notes is only comment and remarks": typed notes and typed reassign
  // remarks, never the sentences our own services write (fee receipts, enrolments, refunds).
  const notes = leadNotes(lead.activities as Activity[]);
  const events = leadEvents(lead.activities as Activity[]);
  // Call dispositions (leads-list "Log call disposition" + Start Calling outcomes) surface as
  // call notes on the Calls tab, not only on the Activity timeline.
  const callNotes = (lead.activities as Activity[]).filter((a) => a.type === 'disposition');
  const dispName = (a: Activity) => {
    const cd = a.to_value?.call_disposition_id, d = a.to_value?.disposition_id;
    return (cd && ref.callDispositions?.find((x) => Number(x.id) === Number(cd))?.name)
      || (d && ref.dispositions?.find((x) => Number(x.id) === Number(d))?.name) || 'Call outcome';
  };

  return (
    <div className="modal-scrim">
      <div className="sheet">
        <div className="sheet-head">
          <Avatar name={lead.full_name} size="lg" />
          <div>
            <div className="nm">{lead.full_name}</div>
            <div className="mt">{lead.course_name || 'Course TBD'} · <span className="mono">{lead.phone}</span></div>
            <div style={{ marginTop: 7, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <TempBadge temperature={lead.temperature} score={lead.score} />
              <span className="bdg b-indigo">{lead.vertical_name}{lead.vertical_deleted ? ' (deleted)' : ''} · {lead.pipeline_name}{lead.pipeline_deleted ? ' (deleted)' : ''}</span>
              {lead.is_duplicate && <span className="bdg b-rose">Duplicate</span>}
              {/* dev/95 item 1 — returning student (alumni) flag. */}
              {lead.is_existing_student
                ? <span className="bdg b-green" title={`Returning student${lead.existing_student_name ? ' — ' + lead.existing_student_name : ''}${lead.existing_student_no ? ' (' + lead.existing_student_no + ')' : ''}`}>Existing student</span>
                : null}
              {/* Sprint 3 — a breached SLA and an escalation flag are visible on the sheet */}
              {lead.sla_breached ? <span className="bdg b-rose" title="SLA breached">SLA breached</span> : null}
              {lead.is_flagged && !lead.sla_breached
                ? <span className="bdg b-amber" title={lead.flag_reason || 'Flagged'}>{lead.flag_reason || 'Flagged'}</span>
                : null}
              {lead.is_red_flagged
                ? <span className="bdg b-red" title="Red flagged"><Ic k="flag" w={2} /> Red flag</span>
                : null}
              {/* FB-2026-024 (a) — the lead's Tags, so they are visible the moment the lead opens
                  (they are added / removed on the Tags field under Lead details). */}
              {((lead.tags as any[]) ?? []).map((t: any) => (
                <span className="bdg b-indigo" key={`hdr-tag-${t.id}`} data-testid={`head-tag-${t.id}`} title="Tag">{t.name}</span>
              ))}
            </div>
          </div>
          <button className="x" onClick={onClose}><Ic k="x" /></button>
        </div>
        <div className="sheet-act">
          <a className="qa call" href={`tel:${lead.phone}`}><Ic k="calls" />Call</a>
          <a className="qa wa" href={`https://wa.me/${String(lead.whatsapp_phone || lead.phone).replace(/[^\d]/g, '')}`} target="_blank" rel="noreferrer"><Ic k="wa" />WhatsApp</a>
          {/* dev/142 — Copy the phone number to the clipboard (graceful fallback + "Copied"). */}
          <button className="qa" onClick={async () => { const raw = String(lead.phone ?? '').trim(); if (!raw) { toast('No phone on this lead', true); return; } const ok = await copyToClipboard(raw); toast(ok ? 'Copied' : 'Copy failed', !ok); }}><Ic k="copy" />Copy</button>
          <a className="qa" href={lead.email ? `mailto:${lead.email}` : undefined} onClick={(e) => { if (!lead.email) { e.preventDefault(); toast('No email on this lead', true); } }}><Ic k="mail" />Email</a>
          {/* dev/84 item 1 — in VIEW mode the only control is Edit (read-only otherwise). */}
          {!editing && canEditLead && <button className="qa" onClick={() => setMode('edit')}><Ic k="pencil" />Edit</button>}
          {/* dev/142 — Note is a header quick-action alongside Call/Copy/WhatsApp; opens the Notes tab (edit mode surfaces the add-note input). */}
          {/* client 10 Nov 2026 — Note no longer switches the whole lead into edit mode. */}
          <button className="qa" onClick={() => { setTab('notes'); setTimeout(() => historyRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30); }}><Ic k="note" />Note</button>
          {/* UAT-R3 #23 — reassign the lead's owner to another (active, in-scope) user.
            * FB-2026-056 — "if any counsellor wants to reassign the lead to another user, he is
            * not able to do it … until he gives permission [update] … if he updates, then he will
            * edit the ENTIRE lead". The permission already existed and he had already TICKED it:
            * the live Counsellor role holds lead.assign + lead.transfer and NOT lead.update. The
            * button was simply gated on `editing`, and the only way into edit mode is the Edit
            * button, which needs `lead.update` — so Reassign/Transfer were unreachable for exactly
            * the role they are meant for. Both now show on their OWN permission, in view mode too;
            * the endpoints behind them are already gated on lead.assign / lead.transfer, so this
            * grants nothing new — it just stops hiding a button from the person allowed to use it.
            */}
          {can('lead.assign') && <button className="qa" onClick={() => setReassign(true)}><Ic k="users" />Reassign</button>}
          {/* Jul 2026 — transfer the lead to another Branch / Vertical / Campaign (re-parents its path). */}
          {can('lead.transfer') && <button className="qa" onClick={() => setTransfer(true)}><Ic k="swap" />Transfer</button>}
          {/* Aug 2026 — RED FLAG: type a remark; records a red-flag entry + timeline + flag state. */}
          {canFlag && <button className="qa" onClick={() => setRedFlag(true)}
            style={lead.is_red_flagged ? { color: 'var(--red)' } : undefined}>
            <Ic k="flag" />{lead.is_red_flagged ? 'Red flag' : 'Red flag'}</button>}
          {/* Phase 2 — convert this lead to a STUDENT (creates the student record + marks the lead WON). */}
          {editing && can('student.create') && <button className="qa" onClick={() => setConvert(true)}><Ic k="students" />Convert to Student</button>}
        </div>
        <div className="sheet-body">
          <div className="sheet-sec">
            <h5>{stages.length ? 'Pipeline stage — tap to update' : 'Pipeline stage'}</h5>
            <div className="stepper">
              {stages.map((s, i) => (
                <span key={s.id} style={{ display: 'contents' }}>
                  <div className={`step ${i < curIdx ? 'done' : i === curIdx ? 'active' : ''}`} onClick={() => setStage(s)}>
                    <div className="sd">{i < curIdx ? '✓' : i + 1}</div>
                    <div className="sl">{s.name}</div>
                  </div>
                  {i < stages.length - 1 && <div className={`step-line ${i < curIdx ? 'done' : ''}`} />}
                </span>
              ))}
            </div>
            {saved && <div className="toast">{checkS}{saved}</div>}
          </div>
          {/* Sprint 3 — WHY is this lead Hot? The score breakdown is stored on the lead,
              so the answer is the rules that actually fired, not a guess. */}
          {Array.isArray(lead.score_breakdown) && lead.score_breakdown.length > 0 && (
            <div className="sheet-sec">
              <h5>Lead score — {lead.score} / 100 · {String(lead.temperature ?? 'unscored').replace(/^./, (c: string) => c.toUpperCase())}</h5>
              <div className="hbars">
                {lead.score_breakdown.map((b: any, i: number) => (
                  <div className="hbar" key={i}>
                    <div className="top">
                      <span>{b.name}</span>
                      <b style={{ color: Number(b.points) >= 0 ? 'var(--success)' : 'var(--danger)' }}>
                        {Number(b.points) > 0 ? '+' : ''}{b.points}
                      </b>
                    </div>
                    <div className="track">
                      <div className="fill" style={{
                        width: `${Math.min(100, Math.abs(Number(b.points)))}%`,
                        background: Number(b.points) >= 0 ? 'var(--success)' : 'var(--danger)',
                      }} />
                    </div>
                  </div>
                ))}
              </div>
              <div className="empty-note" style={{ marginTop: 8, textAlign: 'left' }}>
                Rules are configured under Marketing &amp; Lead Management &rsaquo; Lead Scoring.
              </div>
            </div>
          )}
          <div className="sheet-sec">
            <h5>Lead details</h5>
            <div className="kv">
              {/* dev/117 item 1 — Lead Name (full_name) is EDITABLE on the edit form (was
                  header-only / read-only). View mode stays read-only. Persists via PATCH. */}
              <div className="f"><label>Name</label><div className="iv">
                {canUpdate
                  ? <input type="text" value={String(ed('full_name') ?? '')}
                      onChange={(e) => setEdits((x) => ({ ...x, full_name: e.target.value }))} />
                  : <span>{lead.full_name}</span>}
              </div></div>
              <div className="f"><label>Lead Counsellor</label><div className="iv">
                {editing && ref.users.length && can('lead.assign') ? sel('owner_id', selectableUsers(ref.users, ed('owner_id') ?? lead.owner_id)) : <span>{lead.owner_name || 'Unassigned'}</span>}
              </div></div>
              <div className="f"><label>Phone</label>
                {canUpdate
                  ? <PhoneInput value={String(ed('phone') ?? '')} onChange={(v) => setEdits((x) => ({ ...x, phone: v }))} />
                  : <div className="iv"><span className="mono">{lead.phone}</span></div>}
              </div>
              {/* DEF-S2-03 — WhatsApp Number is a stored contact field, editable here */}
              <div className="f"><label>WhatsApp</label>
                {canUpdate
                  ? <PhoneInput value={String(ed('whatsapp_phone') ?? '')} onChange={(v) => setEdits((x) => ({ ...x, whatsapp_phone: v }))} />
                  : <div className="iv"><span className="mono">{lead.whatsapp_phone || '—'}</span></div>}
              </div>
              {/* FB-2026-045 (Md Alam, 4 Dec 2026) — "where is the email ID showing in this? …
                  you have not made a field of email ID in the front". The Add Lead form asks for
                  an Email ID and Lead Scoring gives +5 for "Email captured", but the address was
                  only ever reachable as the Email button's mailto link. It is a field now, beside
                  the phone numbers, and editable on Edit like the rest of the contact details. */}
              <div className="f"><label>Email</label>
                {canUpdate
                  ? <div className="iv"><input type="email" value={String(ed('email') ?? '')} data-testid="lead-email-input"
                      placeholder="name@example.com"
                      onChange={(e) => setEdits((x) => ({ ...x, email: e.target.value }))} /></div>
                  : <div className="iv" data-testid="lead-email">
                      {lead.email ? <a href={`mailto:${lead.email}`}>{lead.email}</a> : <span>—</span>}
                    </div>}
              </div>
              {/* UAT-R3 #18 — Alternate Mobile Number is a stored contact field (lead.alt_phone), shown + editable here beside the primary mobile / WhatsApp. */}
              <div className="f"><label>Alt. Mobile</label>
                {canUpdate
                  ? <PhoneInput value={String(ed('alt_phone') ?? '')} onChange={(v) => setEdits((x) => ({ ...x, alt_phone: v }))} />
                  : <div className="iv"><span className="mono">{lead.alt_phone || '—'}</span></div>}
              </div>
              {/* dev/117 item 1 — Source is the lead's Source-master value, EDITABLE here on the
                  edit form (was read-only). View mode + no options fall back to the read-only name. */}
              <div className="f"><label>Source</label><div className="iv">
                {canUpdate && (ref.sources.length || extra['source_id']?.length)
                  // only THIS lead's campaign's sources + org-wide ones (Oct 2026) — a source of
                  // another campaign would put the lead on the wrong path
                  ? sel('source_id', withExtra('source_id', dedupeSources(ref.sources.filter((s: any) =>
                      s.campaign_id == null || Number(s.campaign_id) === Number(lead.campaign_id)
                      || Number(s.id) === Number(lead.source_id)), lead)), false)
                  : <span>{lead.source_name}{lead.source_deleted ? ' (deleted)' : ''}</span>}
              </div></div>
              <div className="f"><label>Course interest{mlink('course', 'course_id')}</label><div className="iv">
                {ref.courses.length || extra['course_id']?.length ? sel('course_id', courseOpts()) : <span>{lead.course_name || '—'}</span>}
              </div>
                {(() => { // client update #3 — course fee auto-fetched from the Course master
                  const cid = ed('course_id');
                  const course: any = cid != null ? withExtra('course_id', ref.courses).find((c) => Number(c.id) === Number(cid)) : null;
                  const fee = course?.meta?.fee;
                  return fee != null && fee !== ''
                    ? <div style={{ fontSize: 11, color: 'var(--success)', marginTop: 3 }}>Course fee: ₹{fee}</div>
                    : null;
                })()}
                {/* client 10 Nov 2026 — what Facebook / the import sent, when no master course matches */}
                {lead.course_text && ed('course_id') == null && (
                  <div data-testid="course-text-hint" style={{ fontSize: 11, color: 'var(--amber)', marginTop: 3 }}
                    title="Add this as a Custom name of a course in Course Management and the lead links to it automatically">
                    Lead said: <b>{prettyCourse(lead.course_text)}</b> — not in the Course master yet
                  </div>
                )}
              </div>
              <div className="f"><label>Budget{mlink('budget', 'budget_id')}</label><div className="iv">
                {ref.budgets.length || extra['budget_id']?.length ? sel('budget_id', withExtra('budget_id', ref.budgets)) : <span>—</span>}
              </div></div>
              {/* FB-2026-024 (b) — Temperature / Priority / Status / Next follow-up / Call
                  disposition are the counsellor's DAILY fields: live without Edit, saved on
                  change. The identity fields above still need Edit (lead.update). */}
              <div className="f"><label>Temperature</label><div className="iv">
                <select data-testid="work-temperature" value={lead.temperature ?? ''} disabled={!!working || busy}
                  onChange={(e) => saveWork({ temperature: e.target.value || null }, 'Temperature')}>
                  <option value="">—</option><option value="hot">Hot</option><option value="warm">Warm</option><option value="cold">Cold</option>
                </select>
              </div></div>
              <div className="f"><label>Priority</label><div className="iv">
                <select data-testid="work-priority" value={lead.priority ?? 'med'} disabled={!!working || busy}
                  onChange={(e) => saveWork({ priority: e.target.value }, 'Priority')}>
                  <option value="low">Low</option><option value="med">Medium</option><option value="high">High</option>
                </select>
              </div></div>
              {/* dev/95 item 5 — Stage editable in the edit form (in addition to the stepper).
                  Changing it moves the lead and triggers the auto-status rule (lost→Lost).
                  FB-2026-035: it no longer waits for Edit + `lead.update` — it is a working
                  field, live and saved on change like the five around it. */}
              <div className="f"><label>Stage</label><div className="iv">
                {stages.length
                  ? <select data-testid="work-stage_id" value={lead.stage_id ?? ''} disabled={!!working || busy}
                      onChange={(e) => { const sid = Number(e.target.value); const s = stages.find((x) => Number(x.id) === sid); if (s) setStage(s); }}>
                      {stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  : <span>{lead.stage_name || '—'}</span>}
              </div></div>
              <div className="f"><label>Status{mlink('status', 'status_id')}</label><div className="iv">
                {ref.statuses.length || extra['status_id']?.length
                  ? wsel('status_id', withExtra('status_id', ref.statuses), 'Status', false)
                  : <span>{lead.status_name || '—'}</span>}
              </div></div>
              {/* FB-2026-024 (b) — Next follow-up was display-only here; a counsellor has to be
                  able to push it without the Edit permission. */}
              <div className="f"><label>Next follow-up</label><div className="iv">
                <input type="datetime-local" data-testid="work-next-follow-up" disabled={!!working || busy}
                  value={dtLocal(lead.next_follow_up_at)}
                  onChange={(e) => saveWork({ next_follow_up_at: e.target.value ? new Date(e.target.value).toISOString() : null }, 'Next follow-up')} />
              </div></div>
              {/* Calling CRM (dev/139) — the lead's last call disposition. FB-2026-024 (b): it is
                  now set from here too (it was read-only, settable only from the Start Calling
                  queue or the leads-list control, both of which need lead.update). */}
              <div className="f"><label>Last call disposition</label><div className="iv">
                {ref.callDispositions?.length
                  ? <select data-testid="work-call-disposition" value={lead.last_call_disposition_id ?? ''} disabled={!!working || busy}
                      onChange={(e) => saveWork({ call_disposition_id: e.target.value ? Number(e.target.value) : null }, 'Call outcome')}>
                      <option value="">—</option>
                      {ref.callDispositions.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                    </select>
                  : <span>{lead.last_call_disposition_name || '—'}</span>}
                {lead.last_call_disposition_at
                  ? <span style={{ marginLeft: 8, fontSize: 11, color: 'var(--muted)' }}>{fmtDT(lead.last_call_disposition_at)}</span>
                  : null}
              </div></div>
              {/* FB-2026-024 (a) — TAGS. The values added in Masters › Tags live HERE on the lead.
                  FB-2026-035 (b) — ONE tag at a time: Arman asked for it and Md Alam settled it on
                  3 Dec ("yes only ONE tag at a time (picking a new one replaces the old) tag"), so
                  this is a single picker, not a chip list — choosing a tag replaces whatever was on
                  the lead, "— no tag —" takes it off. Saved straight away. The server keeps the same
                  rule, so a lead that came in from a web form with two tags is down to one as soon
                  as a tag is picked here. */}
              <div className="f s2" data-testid="lead-tags"><label>Tag</label><div className="iv"
                style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                {ref.tags.length === 0
                  ? <span style={{ fontSize: 11, color: 'var(--muted)' }}>
                      Add the tags you want under Administration &rsaquo; Masters &rsaquo; Tags first.
                    </span>
                  : <select data-testid="work-tag" value={tagIds[0] ?? ''} disabled={!!working || busy}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        saveWork({ tag_ids: v ? [v] : [] }, 'Tag');
                      }}>
                      <option value="">— no tag —</option>
                      {ref.tags.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                    </select>}
                {/* a lead that already carries more than one (an older web-form lead) still shows
                    them, so nothing is hidden; picking above replaces the lot. */}
                {tagIds.slice(1).map((id) => (
                  <span className="bdg b-indigo" key={id} data-testid={`lead-tag-${id}`}>{tagName(id)}</span>
                ))}
              </div></div>
            </div>
          </div>
          {/* client 10 Nov 2026 — MORE DETAILS: everything extra (path, Facebook ad, custom fields)
              opens from this one toggle; Close / Edit follow at the END of it. */}
          <div className="sheet-sec" data-testid="lead-more-details">
            <button type="button" className="more-toggle" data-testid="more-details-toggle" aria-expanded={moreOpen}
              onClick={() => setMoreOpen((o) => !o)}>
              <span className="mt-chev" style={{ transform: moreOpen ? 'rotate(90deg)' : undefined }}><Ic k="chev" /></span>
              <span className="mt-t">More details</span>
              <span className="mt-s">Path{adInfoOf(lead) ? ' · Facebook ad' : ''}{cfDefs.length ? ' · Custom fields' : ''}{lead.is_existing_student ? ' · Returning student' : ''}</span>
            </button>
            {moreOpen && (<>
            <div className="kv" style={{ marginTop: 12 }}>
              {/* dev/95 item 5 — Branch & Vertical are EDITABLE here (re-parent). Editing them
                  walks the strict Branch › Vertical › Pipeline › Campaign cascade and moves the
                  lead on Save (keeps owner). Without edit + lead.transfer, the path is read-only. */}
              {canReparent ? (
                <>
                  {rpsel('Branch', 'branch_id', ref.branches)}
                  {rpsel('Vertical', 'vertical_id', ref.verticals.filter((v: any) => !rp('branch_id') || Number(v.branch_id) === Number(rp('branch_id'))), !rp('branch_id'))}
                  {rpsel('Pipeline', 'pipeline_id', ref.pipelines.filter((p: any) => !rp('vertical_id') || Number(p.vertical_id) === Number(rp('vertical_id'))), !rp('vertical_id'))}
                  {rpsel('Campaign', 'campaign_id', ref.campaigns.filter((c: any) => !rp('pipeline_id') || Number(c.pipeline_id) === Number(rp('pipeline_id'))), !rp('pipeline_id'))}
                  <div className="f s2"><div className="empty-note" style={{ fontSize: 11, textAlign: 'left', padding: 0 }}>
                    Changing Branch / Vertical re-parents the lead. Pick down to a Campaign, then Save to move it (owner kept).
                  </div></div>
                </>
              ) : (
                <div className="f s2"><label>Path</label><div className="iv">
                  <span>
                    {lead.branch_name}{lead.branch_deleted ? ' (deleted)' : ''} › {lead.vertical_name}{lead.vertical_deleted ? ' (deleted)' : ''} › {lead.pipeline_name}{lead.pipeline_deleted ? ' (deleted)' : ''} › {lead.campaign_name}{lead.campaign_deleted ? ' (deleted)' : ''}
                  </span>
                </div></div>
              )}
              {/* dev/95 item 1 — returning student reference (link to the matched student profile). */}
              {lead.is_existing_student && (
                <div className="f s2"><label>Returning student</label><div className="iv">
                  <span className="bdg b-green" title="This contact matches an existing student">Existing student</span>
                  <span style={{ marginLeft: 8 }}>{lead.existing_student_name || `Student #${lead.existing_student_id}`}{lead.existing_student_no ? ` · ${lead.existing_student_no}` : ''}</span>
                </div></div>
              )}
              {/* client 6 Nov 2026 — the Facebook / Instagram ad this lead came from (read-only). */}
              {adInfoRows(adInfoOf(lead)).map(([label, value]) => (
                <div className="f" key={label} data-testid={`adinfo-${label}`}><label>{label}</label><div className="iv">
                  <span>{value}</span>
                </div></div>
              ))}
            </div>
          {cfDefs.length > 0 && (() => {
            // Custom fields (client, Aug 2026): each definition renders here, prefilled from
            // lead.custom_fields; edits merge back into the custom_fields JSONB on Save.
            const bag = (): Record<string, unknown> => ((edits.custom_fields as any) ?? lead.custom_fields ?? {}) as Record<string, unknown>;
            const cur = (k: string) => bag()[k];
            const setCf = (k: string, type: CfDef['data_type'], value: unknown) => {
              const coerced = coerceCf(type, value);
              setEdits((x) => {
                const base: Record<string, unknown> = { ...((x.custom_fields as any) ?? lead.custom_fields ?? {}) };
                if (coerced === undefined) delete base[k]; else base[k] = coerced;
                return { ...x, custom_fields: base };
              });
            };
            return (
              <div data-testid="lead-custom-fields" style={{ marginTop: 16 }}>
                <h5>Custom fields</h5>
                <div className="kv">
                  {cfDefs.map((d) => (
                    <div className="f" key={d.field_key}>
                      <label>{d.label}{d.required ? <> <span className="star">*</span></> : null}</label>
                      <div className="iv">
                        {!canUpdate ? <span>{displayCf(d, cur(d.field_key))}</span>
                          : d.data_type === 'bool' ? (
                            <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12.5 }}>
                              <input type="checkbox" checked={cur(d.field_key) === true || cur(d.field_key) === '1' || cur(d.field_key) === 'true'}
                                onChange={(e) => setCf(d.field_key, d.data_type, e.target.checked ? '1' : '')} /> Yes
                            </label>
                          ) : (d.data_type === 'select' || d.data_type === 'multiselect') ? (
                            <select value={String(cur(d.field_key) ?? '')} onChange={(e) => setCf(d.field_key, d.data_type, e.target.value)}>
                              <option value="">—</option>
                              {(d.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
                            </select>
                          ) : d.data_type === 'number' ? (
                            <input type="number" value={String(cur(d.field_key) ?? '')} onChange={(e) => setCf(d.field_key, d.data_type, e.target.value)} />
                          ) : d.data_type === 'date' ? (
                            <input type="date" value={String(cur(d.field_key) ?? '')} onChange={(e) => setCf(d.field_key, d.data_type, e.target.value)} />
                          ) : (
                            <input type="text" value={String(cur(d.field_key) ?? '')} onChange={(e) => setCf(d.field_key, d.data_type, e.target.value)} />
                          )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}
            </>)}
          </div>
          {/* client Oct 2026 — the lead DETAILS are their own section and END here with Close / Edit
              (Save in edit mode); History follows as a separate section below. */}
          <div className="sheet-sec" data-testid="lead-details-actions" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 0 }}>
            <button className="btn ghost" onClick={onClose}>Close</button>
            {/* dev/84 item 1 — no Save in view mode; an Edit button flips to editable. */}
            {!editing && canEditLead && <button className="btn primary" onClick={() => setMode('edit')}><Ic k="pencil" />Edit</button>}
            {editing && <button className="btn primary" onClick={saveEdits} disabled={busy || !canUpdate}>{checkS}Save changes</button>}
          </div>
          {/* FB-2026-041 (client, 2 Dec) — the duplicate's reference is a LINK: it swaps this sheet
              over to that lead. It was already written as a link but nothing was ever passed for it
              to do, so clicking it did nothing — "first make it a clickable". */}
          <DuplicatePanel leadId={lead.id} onChanged={() => { load(); onChanged?.(); }}
            onOpenLead={(id) => { setLeadId(id); setMode('view'); setTab('activity'); setEdits({}); setMoreOpen(false); }} />
          <div className="sheet-sec lead-history" data-testid="lead-history" ref={historyRef}>
            <h5>History <span className="sub" style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 500 }}>· notes and red flags can be added without editing the lead</span></h5>
            <div className="seltabs">
              {([['activity', 'Activity'], ['notes', 'Notes'], ['redflag', 'Red Flag'], ['calls', 'Calls'], ['whatsapp', 'WhatsApp'], ['email', 'Email']] as const).map(([t, lbl]) => (
                <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
                  {t === 'redflag' && lead.is_red_flagged ? <span style={{ color: 'var(--red)', marginRight: 4 }}>●</span> : null}{lbl}
                </button>
              ))}
            </div>
            {tab === 'activity' && (
              <div className="tl">
                {events.length === 0 && <div className="empty-note">No activity yet</div>}
                {events.map((a) => {
                  const { tt, td } = activityTitle(a, lead.source_name);
                  return (
                    <div className="tl-item" key={a.id}>
                      <div className="tt">{tt}</div>
                      <div className="td">{td}{a.actor_name ? ` · by ${a.actor_name}` : ''}</div>
                      <div className="tm">{fmtDT(a.occurred_at)}</div>
                    </div>
                  );
                })}
              </div>
            )}
            {tab === 'notes' && (
              <>
                {/* client 10 Nov 2026 — anyone who can see the lead adds notes, without edit mode */}
                {<div className="kv"><div className="f s2"><label>Add note</label>
                  <div className="iv">
                    <input placeholder="Type a note…" value={noteText}
                      onChange={(e) => setNoteText(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') addNote(); }} />
                    <button className="bdg b-indigo" onClick={addNote} style={{ cursor: 'pointer' }}>Save</button>
                  </div>
                </div></div>}
                <div className="tl" style={{ marginTop: 14 }}>
                  {notes.length === 0 && <div className="empty-note">No notes yet</div>}
                  {notes.map((a) => (
                    <div className="tl-item" key={a.id}>
                      <div className="tt">{a.note}</div>
                      <div className="td">{a.actor_name || ''}</div>
                      <div className="tm">{fmtDT(a.occurred_at)}</div>
                    </div>
                  ))}
                </div>
              </>
            )}
            {tab === 'redflag' && (
              <>
                {canFlag && (
                  <div className="kv"><div className="f s2"><label>Add a red-flag remark</label>
                    <div className="iv">
                      <input placeholder="Why is this lead red-flagged…" value={rfText}
                        onChange={(e) => setRfText(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') addRedFlag(); }} />
                      <button className="bdg b-red" onClick={addRedFlag} style={{ cursor: 'pointer' }}>Flag</button>
                      {lead.is_red_flagged && (
                        <button className="bdg b-gray" onClick={clearRedFlag} style={{ cursor: 'pointer' }} title="Clear the red-flag state (keeps the history)">Clear flag</button>
                      )}
                    </div>
                  </div></div>
                )}
                <div className="tl" style={{ marginTop: 14 }}>
                  {((rfList ?? lead.red_flags) ?? []).length === 0 && <div className="empty-note">No red flags on this lead</div>}
                  {((rfList ?? lead.red_flags) ?? []).map((r: any) => (
                    <div className="tl-item" key={r.id}>
                      <div className="tt" style={{ color: 'var(--red)' }}><Ic k="flag" w={2} /> {r.remark}</div>
                      <div className="td">{r.created_by_name || 'Unknown'}</div>
                      <div className="tm">{fmtDT(r.created_at)}</div>
                    </div>
                  ))}
                </div>
              </>
            )}
            {tab === 'calls' && (
              <>
                {/* client Oct 2026 — EVERY call disposition logged on this lead is recorded here. */}
                <h4 style={{ margin: '0 0 10px' }}>Call disposition log</h4>
                <div className="tl" style={{ marginBottom: 18 }}>
                  {callNotes.length === 0 && <div className="empty-note">No call dispositions logged yet</div>}
                  {callNotes.map((a) => (
                    <div className="tl-item" key={a.id}>
                      <div className="tt"><Ic k="calls" w={2} /> {dispName(a)}</div>
                      {a.note && <div className="td" style={{ whiteSpace: 'pre-wrap' }}>{a.note}</div>}
                      <div className="td">{a.actor_name || ''}</div>
                      <div className="tm">{fmtDT(a.occurred_at)}</div>
                    </div>
                  ))}
                </div>
                <LeadCallsTab leadId={Number(lead.id)} phone={lead.phone} />
              </>
            )}
            {tab === 'whatsapp' && <LeadMessagesTab leadId={Number(lead.id)} channel="whatsapp" />}
            {tab === 'email' && <LeadMessagesTab leadId={Number(lead.id)} channel="email" />}
          </div>
        </div>
      </div>
      {masterAdd && (
        <AddMasterModal type={masterAdd.type} onClose={() => setMasterAdd(null)}
          onCreated={(row) => {
            setExtra((x) => ({ ...x, [masterAdd.k]: [...(x[masterAdd.k] ?? []), row] }));
            setEdits((x) => ({ ...x, [masterAdd.k]: Number(row.id) })); // auto-select the new value
            ref.reload();
          }} />
      )}
      {courseAdd && (
        <AddModal formKey="students.courses" onClose={() => setCourseAdd(false)}
          onSavedRow={(row) => {
            setExtra((x) => ({ ...x, course_id: [...(x.course_id ?? []), row] }));
            setEdits((x) => ({ ...x, course_id: Number(row.id) })); // auto-select + fee hint re-renders from meta.fee
            ref.reload();
          }} />
      )}
      {transfer && (
        <LeadTransferModal leadId={Number(lead.id)} leadName={lead.full_name}
          onClose={() => setTransfer(false)}
          onDone={() => { setTransfer(false); load(); onChanged?.(); }} />
      )}
      {reassign && (
        <ReassignModal lead={lead} users={ref.users}
          onClose={() => setReassign(false)}
          onDone={() => { setReassign(false); load(); onChanged?.(); }} />
      )}
      {redFlag && (
        <RedFlagModal leadId={Number(lead.id)} leadName={lead.full_name} flagged={!!lead.is_red_flagged}
          onClose={() => setRedFlag(false)}
          onDone={() => { setRedFlag(false); setTab('redflag'); load(); onChanged?.(); }} />
      )}
      {convert && (
        <ConvertStudentModal leadId={Number(lead.id)} leadName={lead.full_name}
          onClose={() => setConvert(false)}
          onDone={() => { setConvert(false); load(); onChanged?.(); }} />
      )}
    </div>
  );
}

/**
 * UAT-R3 #23 — Reassign a lead's OWNER. Only ACTIVE, in-scope users are offered
 * (selectableUsers filters deactivated users, keeping the current owner visible); the
 * current owner is not re-offered. Posts to /leads/:id/reassign (gated on `lead.assign`,
 * writes an 'assign' activity + audit). The "Assignment history" panel reads the lead's
 * timeline via GET /leads/:id/activities — the previously-unreachable duplicate endpoint,
 * now wired (route-reachability census 23 -> 22).
 */
function ReassignModal({ lead, users, onClose, onDone }:
  { lead: any; users: Named[]; onClose: () => void; onDone: () => void }) {
  const [ownerId, setOwnerId] = useState<number | undefined>(undefined);
  // FB-2026-027 — "there should be an option of notes … you can put any notes that you want to
  // re-assign … the same notes that came here (in the activities)".
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<Activity[] | null>(null);
  /**
   * FB-2026-067 (Arman Khan, 11 Dec 2026) — "if you are clicking on Reassign, then the user is not
   * showing it … suppose I have 40-50 users … apply such a filtration here, that the user should
   * select branch-wise or vertical-wise … like we have done in the TRANSFER option. Just put two,
   * branch and vertical."
   *
   * The same pair the Transfer dialog has (ReassignScopeFilters, shared from leadtransfer.tsx).
   * The narrowing is done by the SERVER (`GET /users?branch_id=&vertical_id=`, an EXISTS over the
   * user's active assignments), never by the single branch id on the cached reference row — a
   * counsellor assigned to two branches has to be findable under both. With no branch chosen the
   * dialog offers the whole in-scope list exactly as before.
   */
  const [uscope, setUscope] = useState<UserScope>({});
  const [scoped, setScoped] = useState<Named[] | null>(null);
  useEffect(() => {
    if (!uscope.branch) { setScoped(null); return; }
    let dead = false;
    const p = new URLSearchParams({ branch_id: String(uscope.branch) });
    if (uscope.vertical) p.set('vertical_id', String(uscope.vertical));
    api.get<Named[]>(`/users?${p.toString()}`)
      .then((rows) => { if (!dead) setScoped(rows ?? []); })
      .catch(() => { if (!dead) setScoped([]); });
    return () => { dead = true; };
  }, [uscope.branch, uscope.vertical]);
  const options = selectableUsers(scoped ?? users, lead.owner_id).filter((u) => Number(u.id) !== Number(lead.owner_id));
  useEffect(() => {
    api.get<Activity[]>(`/leads/${lead.id}/activities`)
      .then((rows) => setHistory((rows ?? []).filter((a) => a.type === 'assign')))
      .catch(() => setHistory([]));
  }, [lead.id]);
  const submit = async () => {
    if (!ownerId) return toast('Pick a user to reassign this lead to', true);
    setBusy(true);
    try {
      await api.post(`/leads/${lead.id}/reassign`, { owner_id: ownerId, note: note.trim() || undefined });
      toast('Lead reassigned');
      onDone();
    } catch (e: any) { toast(e.message, true); } finally { setBusy(false); }
  };
  const nameOfUser = (id: any) => users.find((u) => Number(u.id) === Number(id))?.name;
  return (
    <div className="add-scrim">
      <div className="add-modal" style={{ maxWidth: 460 }}>
        <div className="ah"><h3><Ic k="users" />Reassign Lead Counsellor</h3><button className="ax" onClick={onClose}><Ic k="x" /></button></div>
        <div className="abody">
          <div className="fld">
            <label>Current Lead Counsellor</label>
            <div className="ainp" style={{ color: 'var(--text-dim)', background: 'var(--surface-3)' }}>{lead.owner_name || 'Unassigned'}</div>
          </div>
          {/* FB-2026-067 — Branch + Vertical, the pair the Transfer dialog has. */}
          <ReassignScopeFilters value={uscope} onChange={(v) => { setUscope(v); setOwnerId(undefined); }} />
          <div className="fld">
            <label>Reassign to <span className="star">*</span><span className="fhint">active users in your scope</span></label>
            <select className="ainp" aria-label="Reassign to" value={ownerId ?? ''} onChange={(e) => setOwnerId(e.target.value ? Number(e.target.value) : undefined)}>
              <option value="">{options.length ? 'Select a user…' : uscope.branch ? 'No users in this branch / vertical' : 'Select a user…'}</option>
              {options.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </div>
          {/* FB-2026-027 — the reason for the hand-over, saved onto the lead's Activities row. */}
          <div className="fld">
            <label htmlFor="reassign-note">Notes <span className="fhint">why this lead is moving — shown in the lead&apos;s Activities</span></label>
            <textarea id="reassign-note" className="ainp" rows={3} data-testid="reassign-note"
              placeholder="e.g. Shifting to the Vikaspuri counsellor — student walked in there"
              value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          {history && history.length > 0 && (
            <div className="fld">
              <label>Assignment history</label>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12, color: 'var(--text-muted)' }}>
                {history.slice(0, 5).map((a) => (
                  <div key={a.id}>
                    {fmtDT(a.occurred_at)} — {a.to_value?.owner_id
                      ? `${a.from_value?.name || nameOfUser(a.from_value?.owner_id) ? `from ${a.from_value?.name ?? nameOfUser(a.from_value?.owner_id)} ` : ''}to ${a.to_value?.name ?? nameOfUser(a.to_value.owner_id) ?? `#${a.to_value.owner_id}`}`
                      : 'Lead Counsellor cleared'}
                    {a.actor_name ? ` (by ${a.actor_name})` : ''}
                    {/* FB-2026-027 — the remark typed when the lead was handed over. */}
                    {a.note ? <div style={{ fontStyle: 'italic' }}>&ldquo;{a.note}&rdquo;</div> : null}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
        <div className="af">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={submit} disabled={busy || !ownerId}><Ic k="check" />Reassign</button>
        </div>
      </div>
    </div>
  );
}

/**
 * RED FLAG dialog (client request, Aug 2026) — type a remark and submit. Records a red-flag
 * entry on the lead (who, when, remark), sets the lead's red-flagged state, and writes a
 * `red_flag` activity so it shows on the main timeline too. Shared by the lead sheet's Red
 * Flag button and the Leads-list row action. A lead can be flagged multiple times (each is a
 * conversation entry) — the running thread lives in the sheet's "Red Flag" tab.
 */
export function RedFlagModal({ leadId, leadName, flagged, onClose, onDone }:
  { leadId: number; leadName?: string; flagged?: boolean; onClose: () => void; onDone: () => void }) {
  const [remark, setRemark] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!remark.trim()) return toast('Type a remark for the red flag', true);
    setBusy(true);
    try {
      await api.post(`/leads/${leadId}/red-flag`, { remark: remark.trim() });
      toast('Red flag raised');
      onDone();
    } catch (e: any) { toast(e.message, true); } finally { setBusy(false); }
  };
  return (
    <div className="add-scrim" style={{ zIndex: 300 }}>
      <div className="add-modal" style={{ width: 440 }}>
        <div className="ah"><h3 style={{ color: 'var(--red)' }}><Ic k="flag" />Red flag lead</h3>
          <button className="ax" onClick={onClose}><Ic k="x" /></button></div>
        <div className="abody">
          <div className="fld">
            <label>Lead</label>
            <div className="ainp" style={{ color: 'var(--text-dim)', background: 'var(--surface-3)' }}>{leadName || `#${leadId}`}{flagged ? ' · already red-flagged' : ''}</div>
          </div>
          <div className="fld">
            <label>Remark <span className="star">*</span><span className="fhint">why is this lead red-flagged</span></label>
            <textarea className="ainp" rows={3} aria-label="Red flag remark" value={remark}
              onChange={(e) => setRemark(e.target.value)} placeholder="Type a remark…" />
          </div>
        </div>
        <div className="af">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={submit} disabled={busy || !remark.trim()}
            style={{ background: 'var(--red)', borderColor: 'var(--red)' }}><Ic k="flag" />Red flag</button>
        </div>
      </div>
    </div>
  );
}

/**
 * Notes-only popup for the contact quick-action Note icon — adds a note and lists the lead's
 * notes without opening the full lead sheet in edit mode.
 */
export function LeadNotesModal({ leadId, onClose, onChanged }: { leadId: number; onClose: () => void; onChanged?: () => void }) {
  const { can } = useAuth();
  const [lead, setLead] = useState<any>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const load = async () => {
    try { setLead(await api.get<any>(`/leads/${leadId}`)); } catch (e: any) { toast(e.message, true); }
  };
  useEffect(() => { load(); /* eslint-disable-line react-hooks/exhaustive-deps */ }, [leadId]);
  // FB-2026-050 — the same split as the lead sheet's Notes tab.
  const notes = leadNotes((lead?.activities ?? []) as Activity[]);
  const save = async () => {
    if (!text.trim()) return;
    setBusy(true);
    try {
      await api.post(`/leads/${leadId}/notes`, { note: text.trim() });
      setText(''); toast('Note added');
      await load(); onChanged?.();
    } catch (e: any) { toast(e.message, true); } finally { setBusy(false); }
  };
  return (
    <div className="add-scrim" style={{ zIndex: 300 }} onClick={onClose}>
      <div className="add-modal" style={{ width: 460 }} onClick={(e) => e.stopPropagation()}>
        <div className="ah"><h3><Ic k="note" />Notes{lead?.full_name ? ` — ${lead.full_name}` : ''}</h3>
          <button className="ax" onClick={onClose}><Ic k="x" /></button></div>
        <div className="abody">
          {can('lead.update') && (
            <div className="fld">
              <label>Add note</label>
              <textarea className="ainp" rows={3} autoFocus aria-label="Note" value={text}
                onChange={(e) => setText(e.target.value)} placeholder="Type a note…"
                onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) save(); }} />
            </div>
          )}
          <div className="tl" style={{ maxHeight: 280, overflowY: 'auto' }}>
            {!lead && <div className="empty-note">Loading…</div>}
            {lead && notes.length === 0 && <div className="empty-note">No notes yet</div>}
            {notes.map((a) => (
              <div className="tl-item" key={a.id}>
                <div className="tt" style={{ whiteSpace: 'pre-wrap' }}>{a.note}</div>
                <div className="td">{a.actor_name || ''}</div>
                <div className="tm">{fmtDT(a.occurred_at)}</div>
              </div>
            ))}
          </div>
        </div>
        <div className="af">
          <button className="btn" onClick={onClose}>Close</button>
          {can('lead.update') && <button className="btn primary" onClick={save} disabled={busy || !text.trim()}><Ic k="check" />Save note</button>}
        </div>
      </div>
    </div>
  );
}
