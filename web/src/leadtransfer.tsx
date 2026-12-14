import { useState } from 'react';
import { api } from './api';
import { Ic } from './icons';
import { toast, useRef_ } from './refdata';
import { UserPicker } from './userpicker';
import { ConfirmModal } from './rowactions';

/* ==========================================================================
 * LEAD TRANSFER + BULK ACTIONS (client request, Jul 2026)
 * A lead can be TRANSFERRED to another Branch › Vertical › (Pipeline) › Campaign
 * (strict cascade); its denormalised path is re-parented server-side. Owner behaviour
 * is a choice: keep the owner, or hand to the target campaign's distribution.
 * The Leads list can multi-select and apply a bulk Transfer / Reassign / Pause / Resume.
 * ======================================================================== */

/** Branch › Vertical › (Pipeline) › Campaign strict cascade + owner behaviour, shared by
 *  the single and bulk transfer dialogs. Emits campaign_id + owner_mode. */
type OwnerMode = 'keep' | 'distribute' | 'manual';
export type TransferValue = { branch?: number; vertical?: number; pipeline?: number; campaign?: number; owner_mode: OwnerMode; owner_id?: number };

function TransferTargetPicker({ value, onChange }: {
  value: TransferValue;
  onChange: (v: TransferValue) => void;
}) {
  const ref = useRef_();
  const [t, setT] = useState<{ branch?: number; vertical?: number; pipeline?: number; campaign?: number }>({});
  // A branch change invalidates a manually-picked counsellor (the list is branch-scoped).
  const push = (next: typeof t) => {
    setT(next);
    const ownerId = next.branch === t.branch ? value.owner_id : undefined;
    onChange({ ...next, owner_mode: value.owner_mode, owner_id: ownerId });
  };
  const sel = (label: string, icon: string, cur: number | undefined, list: Array<{ id: number; name: string }>, on: (v?: number) => void, disabled?: boolean) => (
    <div className="fld"><label>{label}</label>
      <select value={cur ?? ''} disabled={disabled} onChange={(e) => on(e.target.value ? Number(e.target.value) : undefined)}>
        <option value="">{disabled ? 'Pick the parent first…' : 'Select…'}</option>
        {list.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select>
    </div>
  );
  return (
    <>
      {sel('Branch', 'branch', t.branch, ref.branches, (v) => push({ branch: v }))}
      {sel('Vertical', 'grid', t.vertical, ref.verticals.filter((v) => !t.branch || Number(v.branch_id) === t.branch), (v) => push({ branch: t.branch, vertical: v }), !t.branch)}
      {sel('Pipeline', 'list', t.pipeline, ref.pipelines.filter((p) => !t.vertical || Number(p.vertical_id) === t.vertical), (v) => push({ branch: t.branch, vertical: t.vertical, pipeline: v }), !t.vertical)}
      {sel('Campaign', 'bolt', t.campaign, ref.campaigns.filter((c) => !t.pipeline || Number(c.pipeline_id) === t.pipeline), (v) => push({ ...t, campaign: v }), !t.pipeline)}
      <div className="fld"><label>Lead Counsellor after transfer</label>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <label className="qc-src"><input type="radio" name="owner_mode" checked={value.owner_mode === 'keep'}
            onChange={() => onChange({ ...t, owner_mode: 'keep', owner_id: undefined })} /> Keep the current Lead Counsellor</label>
          <label className="qc-src"><input type="radio" name="owner_mode" checked={value.owner_mode === 'distribute'}
            onChange={() => onChange({ ...t, owner_mode: 'distribute', owner_id: undefined })} /> Assign via the target campaign's distribution (round-robin)</label>
          {/* client Sep-1: assign a counsellor MANUALLY — the list is scoped to the target branch. */}
          <label className="qc-src"><input type="radio" name="owner_mode" checked={value.owner_mode === 'manual'}
            onChange={() => onChange({ ...t, owner_mode: 'manual' })} /> Assign a Lead Counsellor manually</label>
          {value.owner_mode === 'manual' && (
            <div style={{ paddingLeft: 22 }}>
              {t.branch ? (
                <UserPicker value={value.owner_id ? [value.owner_id] : []} onChange={(ids) => onChange({ ...t, owner_mode: 'manual', owner_id: ids[0] })}
                  multiple={false} branchId={t.branch} placeholder="Search a counsellor in this branch…" />
              ) : <div className="empty-note" style={{ fontSize: 12, textAlign: 'left', padding: 0 }}>Pick the target Branch first — counsellors are shown for that branch.</div>}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

/**
 * FB-2026-067 (Arman Khan, 11 Dec 2026) — the Branch + Vertical pair above a REASSIGN dialog's
 * user box:
 *
 *   "if you are clicking on Reassign, then the user is not showing it … suppose I have 40-50
 *    users, 40-50 users will show it here. So apply such a filtration here, that the user should
 *    select branch-wise or vertical-wise … 10 users have access to Delhi branch, rest have access
 *    to Mumbai … find any user, select that particular branch, then select vertical, then the
 *    user will see it … like we have done in this, look, in the transfer option … just put two,
 *    branch and vertical."
 *
 * The same two selects, read from the same reference data and cascading the same way as
 * `TransferTargetPicker` above — Vertical waits for its Branch — so Reassign behaves like the
 * Transfer dialog he is comparing it to. The narrowing is applied SERVER-SIDE
 * (`GET /users?branch_id=&vertical_id=`), which is what makes it right for a user assigned to
 * more than one branch; picking a Branch again clears the Vertical and the chosen user, because
 * neither is necessarily inside the new one.
 */
export type UserScope = { branch?: number; vertical?: number };

export function ReassignScopeFilters({ value, onChange }: { value: UserScope; onChange: (v: UserScope) => void }) {
  const ref = useRef_();
  const verticals = ref.verticals.filter((v) => !value.branch || Number(v.branch_id) === value.branch);
  return (
    <div className="form-grid">
      <div className="fld">
        <label>Branch <span className="fhint">narrows the users offered below</span></label>
        <select className="ainp" aria-label="Filter by branch" data-testid="reassign-branch" value={value.branch ?? ''}
          onChange={(e) => onChange({ branch: e.target.value ? Number(e.target.value) : undefined })}>
          <option value="">All branches</option>
          {ref.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
      </div>
      <div className="fld">
        <label>Vertical</label>
        <select className="ainp" aria-label="Filter by vertical" data-testid="reassign-vertical" disabled={!value.branch}
          value={value.vertical ?? ''}
          onChange={(e) => onChange({ branch: value.branch, vertical: e.target.value ? Number(e.target.value) : undefined })}>
          <option value="">{value.branch ? 'All verticals in this branch' : 'Pick a branch first…'}</option>
          {verticals.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
        </select>
      </div>
    </div>
  );
}

/** Single-lead transfer modal. */
export function LeadTransferModal({ leadId, leadName, onDone, onClose }: { leadId: number; leadName?: string; onDone: () => void; onClose: () => void }) {
  const [v, setV] = useState<TransferValue>({ owner_mode: 'keep' });
  const [busy, setBusy] = useState(false);
  const manualIncomplete = v.owner_mode === 'manual' && !v.owner_id;
  const go = async () => {
    if (!v.campaign || manualIncomplete) return;
    setBusy(true);
    try {
      await api.post(`/leads/${leadId}/transfer`, { campaign_id: v.campaign, owner_mode: v.owner_mode, owner_id: v.owner_id });
      toast(`Lead transferred${v.owner_mode === 'distribute' ? ' and reassigned' : v.owner_mode === 'manual' ? ' and assigned' : ''}`);
      onDone(); onClose();
    } catch (e: any) { toast(e.message, true); } finally { setBusy(false); }
  };
  return (
    <div className="add-scrim" style={{ zIndex: 300 }}>
      <div className="add-modal" style={{ width: 480 }}>
        <div className="ah"><h3><Ic k="swap" />Transfer lead{leadName ? ` — ${leadName}` : ''}</h3><button className="ax" onClick={onClose}><Ic k="x" /></button></div>
        <div className="abody">
          <div className="empty-note" style={{ fontSize: 12, padding: '2px 2px 10px', textAlign: 'left' }}>
            Move this lead to another Branch / Vertical / Campaign. Its full path is re-parented and the change is recorded on the lead's timeline.
          </div>
          <TransferTargetPicker value={v} onChange={setV} />
        </div>
        <div className="af">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || !v.campaign || manualIncomplete} onClick={go}><Ic k="check" />Transfer</button>
        </div>
      </div>
    </div>
  );
}

/** Bulk transfer modal (N selected leads). */
export function BulkTransferModal({ ids, onDone, onClose }: { ids: number[]; onDone: () => void; onClose: () => void }) {
  const [v, setV] = useState<TransferValue>({ owner_mode: 'keep' });
  const [busy, setBusy] = useState(false);
  const manualIncomplete = v.owner_mode === 'manual' && !v.owner_id;
  const go = async () => {
    if (!v.campaign || manualIncomplete) return;
    setBusy(true);
    try {
      const r = await api.post<{ transferred: number; skipped: number }>(`/leads/bulk/transfer`, { lead_ids: ids, campaign_id: v.campaign, owner_mode: v.owner_mode, owner_id: v.owner_id });
      toast(`${r.transferred} lead${r.transferred === 1 ? '' : 's'} transferred${r.skipped ? ` · ${r.skipped} skipped (out of scope)` : ''}`);
      onDone(); onClose();
    } catch (e: any) { toast(e.message, true); } finally { setBusy(false); }
  };
  return (
    <div className="add-scrim" style={{ zIndex: 300 }}>
      <div className="add-modal" style={{ width: 480 }}>
        <div className="ah"><h3><Ic k="swap" />Transfer {ids.length} lead{ids.length === 1 ? '' : 's'}</h3><button className="ax" onClick={onClose}><Ic k="x" /></button></div>
        <div className="abody">
          <div className="empty-note" style={{ fontSize: 12, padding: '2px 2px 10px', textAlign: 'left' }}>
            Transfer the <b>{ids.length}</b> selected lead{ids.length === 1 ? '' : 's'} to one Branch / Vertical / Campaign. Leads outside your scope are skipped.
          </div>
          <TransferTargetPicker value={v} onChange={setV} />
        </div>
        <div className="af">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || !v.campaign || manualIncomplete} onClick={go}><Ic k="check" />Transfer all</button>
        </div>
      </div>
    </div>
  );
}

/** Bulk reassign modal (N selected leads → one active, in-scope user). */
export function BulkReassignModal({ ids, onDone, onClose }: { ids: number[]; onDone: () => void; onClose: () => void }) {
  const [to, setTo] = useState<number[]>([]);
  // FB-2026-027 — the same Notes box as the single Reassign dialog; it lands on every moved
  // lead's Activities row, next to who moved it and from which counsellor to which.
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  // FB-2026-067 — Branch + Vertical narrow the user list, as on the Transfer dialog.
  const [uscope, setUscope] = useState<UserScope>({});
  const target = to[0];
  const go = async () => {
    if (!target) return;
    setBusy(true);
    try {
      const r = await api.post<{ reassigned: number; skipped: number; already: number }>(`/leads/bulk/reassign`, { lead_ids: ids, to_user_id: Number(target), note: note.trim() || undefined });
      toast(`${r.reassigned} lead${r.reassigned === 1 ? '' : 's'} reassigned${r.already ? ` · ${r.already} already owned` : ''}${r.skipped ? ` · ${r.skipped} skipped` : ''}`);
      onDone(); onClose();
    } catch (e: any) { toast(e.message, true); } finally { setBusy(false); }
  };
  return (
    <div className="add-scrim" style={{ zIndex: 300 }}>
      <div className="add-modal" style={{ width: 460 }}>
        <div className="ah"><h3><Ic k="users" />Reassign {ids.length} lead{ids.length === 1 ? '' : 's'}</h3><button className="ax" onClick={onClose}><Ic k="x" /></button></div>
        <div className="abody">
          <div className="empty-note" style={{ fontSize: 12, padding: '2px 2px 10px', textAlign: 'left' }}>
            Reassign the <b>{ids.length}</b> selected lead{ids.length === 1 ? '' : 's'} to one user. Only active, in-scope users are offered; out-of-scope leads are skipped.
          </div>
          <ReassignScopeFilters value={uscope} onChange={(v) => { setUscope(v); setTo([]); }} />
          <div className="fld"><label>Reassign to</label>
            <UserPicker value={to} onChange={setTo} multiple={false} branchId={uscope.branch} verticalId={uscope.vertical}
              placeholder={uscope.branch ? 'Search a user in this branch…' : 'Search a user…'} />
          </div>
          <div className="fld"><label htmlFor="bulk-reassign-note">Notes <span className="fhint">why these leads are moving — shown in each lead&apos;s Activities</span></label>
            <textarea id="bulk-reassign-note" className="ainp" rows={3} data-testid="bulk-reassign-note"
              placeholder="e.g. Counsellor on leave — covering until Monday"
              value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        </div>
        <div className="af">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || !target} onClick={go}><Ic k="check" />Reassign all</button>
        </div>
      </div>
    </div>
  );
}

/** Bulk pause / resume confirm (N selected leads). */
export function BulkPauseModal({ ids, action, onDone, onClose }: { ids: number[]; action: 'pause' | 'resume'; onDone: () => void; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const r = await api.post<Record<string, number>>(`/leads/bulk/${action}`, { lead_ids: ids });
      const n = r[action === 'pause' ? 'paused' : 'resumed'] ?? 0;
      toast(`${n} lead${n === 1 ? '' : 's'} ${action === 'pause' ? 'paused' : 'resumed'}${r.already ? ` · ${r.already} already ${action === 'pause' ? 'paused' : 'active'}` : ''}${r.skipped ? ` · ${r.skipped} skipped` : ''}`);
      onDone(); onClose();
    } catch (e: any) { toast(e.message, true); } finally { setBusy(false); }
  };
  return (
    <ConfirmModal
      title={`${action === 'pause' ? 'Pause' : 'Resume'} ${ids.length} lead${ids.length === 1 ? '' : 's'}`}
      body={action === 'pause'
        ? <>Paused leads are <b>parked</b>: they are excluded from lead hand-out / distribution and from the SLA &amp; escalation sweeps until resumed. They are not deleted or deactivated.</>
        : <>Resume the selected leads — they return to distribution and the SLA / escalation sweeps.</>}
      confirmLabel={action === 'pause' ? 'Pause leads' : 'Resume leads'}
      busy={busy} onConfirm={go} onClose={onClose} />
  );
}

