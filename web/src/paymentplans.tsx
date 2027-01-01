/**
 * PAYMENT PLANS + FEE DUES & AGEING + AUTO REMINDERS — Phase 3 Batch 2.
 *
 * India-first throughout: ₹ (fmtINR, Indian grouping), DD-MMM-YYYY dates, IST ageing.
 * FULL list treatment on the Payment Plans list (multi-select FilterMulti filters, Export
 * with values not ids, TableCard column chooser, Refresh, bulk-delete). The Fee Dues view
 * is a derived/read-only ageing report (a "due" is cleared by collecting, not deleted), so
 * it carries every control EXCEPT bulk-delete — declared, not silently omitted.
 */
import { useMemo, useState } from 'react';
import { api, getToken } from './api';
import { useAuth } from './auth';
import { Ic } from './icons';
import { Cell, Kpis, HBars, TableCard } from './renderer';
import { toast, useFetch, useRef_, selectableUsers } from './refdata';
import { useScope } from './scope';
import { FilterMulti, EnumMulti, EnrolmentFeeSetupModal, useWaCloudChat } from './dyn';
import { PhoneActions } from './contactactions';
import { fmtINR, parseRupees } from './money';
import { ListActions, downloadObjectsCsv, useTableSelect, BulkBar, useBulkDelete } from './listtools';
import { CollectModal } from './sprint5';
import { RowMenu, RowMenuItem } from './rowactions';
import { AuditHistoryModal, CreateInvoiceModal, FeeCards, FeeLedgerModal, PLAN_WORDS, PlanResetupModal, paymentStatusCell } from './enrolmentfees';
import { DateRange, DueDateRange, navList, navRange } from './daterange';
import { askConfirm, askText } from './askdialog';

const dt = (v?: unknown) => (v ? new Date(String(v)).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
/**
 * FB-2026-093 — the month Current Due is about, named, in IST. A FUNCTION called at render time,
 * never a module-level constant: the 12 Dec blank-page lesson is about top-level work in this
 * module, and a value frozen at import would also go stale at the turn of the month in a tab that
 * was left open. `Asia/Kolkata` because the server decides "this month" in IST too, and a browser
 * anywhere else must not label the column with a different month than the figure came from.
 */
const istMonthShort = () => new Date().toLocaleDateString('en-IN', { month: 'short', timeZone: 'Asia/Kolkata' });
async function openPdf(path: string) {
  try {
    const res = await fetch(`/api${path}`, { headers: { Authorization: `Bearer ${getToken()}` } });
    if (!res.ok) throw new Error(`Could not open the PDF (${res.status}).`);
    const url = URL.createObjectURL(await res.blob());
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (e: any) { toast(e.message, true); }
}

/** Print a PDF the API streams (fetch authed blob, open, print). */
async function printPdf(path: string) {
  try {
    const res = await fetch(`/api${path}`, { headers: { Authorization: `Bearer ${getToken()}` } });
    if (!res.ok) throw new Error(`Could not open the PDF (${res.status}).`);
    const url = URL.createObjectURL(await res.blob());
    const w = window.open(url, '_blank', 'noopener');
    if (w) { try { w.addEventListener('load', () => { try { w.print(); } catch { /* blocked */ } }); } catch { /* noop */ } }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (e: any) { toast(e.message, true); }
}

/** The latest LIVE receipt for an enrolment (the list is received_at DESC), or null. */
async function latestReceipt(enrolmentId: number): Promise<any | null> {
  try { const recs = await api.get<any[]>(`/fees/receipts?enrolment_id=${enrolmentId}`); return (recs ?? [])[0] ?? null; }
  catch { return null; }
}

/**
 * dev/116 — the receipt action set for the Fee Management (dues) list. Rows here are
 * ENROLMENTS, so receipt-based actions resolve the latest receipt first (a clean toast when
 * none exists yet); Generate/Cancel Invoice work at the enrolment level. Degrades cleanly.
 */
function duesActionItems(r: any, opts: { can: (p: string) => boolean; onChanged: () => void; onLedger: () => void; onAudit: () => void; onCreateInvoice: (enrolmentId: number) => void }): Array<RowMenuItem | false> {
  const eid = Number(r.enrolment_id);
  const needReceipt = async (): Promise<any | null> => {
    const rec = await latestReceipt(eid);
    if (!rec) { toast('No receipt yet for this enrolment — collect a payment first.', true); return null; }
    return rec;
  };
  const preview = async () => { const rec = await needReceipt(); if (rec) openPdf(`/fees/receipts/${rec.id}/pdf`); };
  const print = async () => { const rec = await needReceipt(); if (rec) printPdf(`/fees/receipts/${rec.id}/pdf`); };
  /**
   * FB-2026-089(b) — the SAME Create Invoice window the enrolment row opens. He asked for it
   * "from where this invoice comes", so every button that raises an invoice from an enrolment
   * goes through it; nothing is written until Submit.
   */
  const genInvoice = () => opts.onCreateInvoice(eid);
  const emailRec = async () => {
    const rec = await needReceipt(); if (!rec) return;
    try { const res = await api.post<any>(`/fees/receipts/${rec.id}/email`);
      if (res?.skipped === 'no_email') toast('The student has no email address on file.', true);
      else if (res?.configured) toast('Receipt emailed to the student.');
      else toast('Email is not configured — the attempt was logged, no email was sent.');
    } catch (e: any) { toast(e.message, true); }
  };
  const waRec = async () => {
    const rec = await needReceipt(); if (!rec) return;
    try { const res = await api.post<any>(`/fees/receipts/${rec.id}/whatsapp`);
      if (res?.skipped === 'no_phone') toast('The student has no phone number on file.', true);
      else if (res?.configured) toast('Receipt sent on WhatsApp.');
      else toast('WhatsApp is not configured — the attempt was logged, nothing was sent.');
    } catch (e: any) { toast(e.message, true); }
  };
  const sendApproval = async () => {
    const rec = await needReceipt(); if (!rec) return;
    try { await api.post(`/fees/receipts/${rec.id}/submit-approval`); toast('Receipt sent for approval.'); opts.onChanged(); }
    catch (e: any) { toast(e.message, true); }
  };
  const cancelInvoice = async () => {
    try {
      const invs = await api.get<any[]>(`/invoices?enrolment_id=${eid}`);
      const live = (invs ?? []).filter((i) => i.status !== 'cancelled');
      const inv = live.find((i) => ['issued', 'paid'].includes(i.status)) ?? live[0];
      if (!inv) { toast('No invoice to cancel — generate one first.', true); return; }
      if (inv.status === 'draft') {
        if (!await askConfirm('Delete the draft invoice?')) return;
        await api.del(`/invoices/${inv.id}`); toast('Draft invoice deleted.'); opts.onChanged(); return;
      }
      const reason = await askText('Reason for cancelling this GST invoice?') ?? '';
      await api.post(`/invoices/${inv.id}/cancel`, { reason }); toast('Invoice cancelled (voided).'); opts.onChanged();
    } catch (e: any) { toast(e.message, true); }
  };
  return [
    { label: 'Fee ledger', icon: 'rupee', onClick: opts.onLedger },
    { label: 'Audit history', icon: 'clock', onClick: opts.onAudit },
    'divider' as const,
    { label: 'Preview receipt', icon: 'eye', onClick: () => void preview() },
    { label: 'Generate invoice', icon: 'finance', onClick: () => void genInvoice() },
    { label: 'Download PDF', icon: 'doc', onClick: () => void (async () => { const rec = await needReceipt(); if (rec) openPdf(`/fees/receipts/${rec.id}/pdf`); })() },
    { label: 'Print', icon: 'print', onClick: () => void print() },
    'divider' as const,
    { label: 'Email', icon: 'mail', onClick: () => void emailRec() },
    { label: 'WhatsApp', icon: 'wa', onClick: () => void waRec() },
    'divider' as const,
    opts.can('fee.collect') ? { label: 'Send for approval', icon: 'send', onClick: () => void sendApproval() } : false,
    { label: 'Cancel invoice', icon: 'ban', danger: true, onClick: () => void cancelInvoice() },
    // client 4 Sep — a posted payment is never deleted; it is REVERSED (reason + approval) in the ledger
    opts.can('fee.collect') ? { label: 'Reverse payment', icon: 'ban', danger: true, onClick: opts.onLedger } : false,
  ];
}
const asOpts = (vals: Array<[string, string]>) => vals.map(([id, name]) => ({ id, name }));

const PLAN_TYPE_LABEL: Record<string, string> = { full: 'Full payment', installment: 'Instalments', emi: 'Instalments', custom: 'Custom' };
// The enrolment's payment-plan INTENT code (enrolment.payment_plan) → a readable Fee Plan label.
// FB-2026-039 — one definition of that wording (PLAN_WORDS), shared with the profile and the enrolment lists.
// Read it at render time, NEVER copy it into a module-level const: enrolmentfees.tsx imports this file
// back (PlanDetailModal), and a top-level `const X = PLAN_WORDS` runs before PLAN_WORDS exists in the
// production bundle -> "Cannot access before initialization" -> the whole app is a blank page (12 Dec 2026).
const PLAN_STATUS_BADGE: Record<string, [string, string]> = {
  active: ['Active', 'b-indigo'], completed: ['Completed', 'b-green'], cancelled: ['Cancelled', 'b-gray'],
};
const INST_BADGE: Record<string, [string, string]> = {
  pending: ['Pending', 'b-gray'], partial: ['Partial', 'b-amber'], paid: ['Paid', 'b-green'],
  overdue: ['Overdue', 'b-rose'], waived: ['Waived', 'b-cyan'],
};
const BUCKET_BADGE: Record<string, [string, string]> = {
  not_due: ['Not due', 'b-gray'], b_0_30: ['0–30d', 'b-amber'], b_31_60: ['31–60d', 'b-amber'],
  b_61_90: ['61–90d', 'b-rose'], b_90_plus: ['90+d', 'b-rose'],
};

const RowBtns = ({ items }: { items: Array<[string, string, () => void]> }) => (
  <div className="rowacts">
    {items.map(([icon, title, fn]) => (
      <button className="icon-btn sm" key={title} title={title} onClick={(e) => { e.stopPropagation(); fn(); }}><Ic k={icon} /></button>
    ))}
  </div>
);

/** Client-side preview split — mirrors api/schedule.util splitEvenly (server authoritative). */
function splitPreview(total: number, n: number): number[] {
  if (n < 1) return [total];
  const base = Math.floor(total / n); let left = total - base * n;
  return Array.from({ length: n }, () => base + (left-- > 0 ? 1 : 0));
}

/* ==================================================================== */
/*  PAYMENT PLANS LIST                                                   */
/* ==================================================================== */

export function PaymentPlansScreen() {
  const { can } = useAuth();
  const ref = useRef_();
  const { scope: gScope } = useScope();
  // FB-2026-065 (re-opened) — Live Chat on the student's number, the shared handler
  const onWaCloud = useWaCloudChat();
  const [tick, setTick] = useState(0);
  const [q, setQ] = useState('');
  const [fStatus, setFStatus] = useState<string[]>([]);
  const [fType, setFType] = useState<string[]>([]);
  const [fBranches, setFBranches] = useState<number[]>(gScope.branches ?? []);
  const [fVerticals, setFVerticals] = useState<number[]>(gScope.verticals ?? []);
  const [create, setCreate] = useState(false);
  const [detail, setDetail] = useState<number | null>(null);
  // FB-2026-023: the plan row gets the SAME ⋮ menu an enrolment row has — view the
  // schedule, collect, change the plan, reset it — instead of two bare icons.
  const [collectFor, setCollectFor] = useState<number | null>(null);
  const [changeFor, setChangeFor] = useState<number | null>(null);
  const [resetFor, setResetFor] = useState<any>(null);
  const [ledgerFor, setLedgerFor] = useState<any>(null);
  const after = () => setTick((t) => t + 1);

  const qs = new URLSearchParams();
  if (q) qs.set('q', q);
  if (fStatus.length) qs.set('status', fStatus.join(','));
  if (fType.length) qs.set('plan_type', fType.join(','));
  if (fBranches.length) qs.set('branch_ids', fBranches.join(','));
  if (fVerticals.length) qs.set('vertical_ids', fVerticals.join(','));
  const key = `${qs.toString()}~${tick}`;
  const list = useFetch<any[]>(`/payment-plans?${qs.toString()}`, [key]);
  const sQs = new URLSearchParams();
  if (fBranches.length) sQs.set('branch_ids', fBranches.join(','));
  if (fVerticals.length) sQs.set('vertical_ids', fVerticals.join(','));
  const summary = useFetch<any>(`/payment-plans/summary?${sQs.toString()}`, [`${sQs.toString()}~${tick}`]);
  const rows = list.data ?? [];
  const s = summary.data;

  const ids = rows.map((r) => Number(r.id));
  const { selected, count, tableSelect, clear } = useTableSelect(ids);
  const { openBulk, bulkModal } = useBulkDelete('Payment plan', '/payment-plans/bulk-delete/impact', '/payment-plans/bulk-delete', () => { after(); clear(); }, 'ids');

  const del = async (r: any) => {
    if (!await askConfirm(`Delete the payment plan for ${r.enrolment_no}? (Only plans with no payments applied.)`)) return;
    try { await api.del(`/payment-plans/${r.id}`); toast('Plan deleted'); after(); } catch (e) { toast((e as Error).message, true); }
  };

  return (
    <>
      {can('payment_plan.create') && (
        <div className="page-actions"><button className="btn primary" onClick={() => setCreate(true)}><Ic k="plus" />New payment plan</button></div>
      )}
      <Kpis items={[
        { lab: 'Active plans', val: String(s?.active_plans ?? 0), ic: 'doc' },
        { lab: 'Scheduled', val: s ? fmtINR(s.scheduled_minor) : '—', ic: 'rupee' },
        { lab: 'Paid', val: s ? fmtINR(s.collected_minor) : '—', ic: 'rupee' },
        { lab: 'Outstanding', val: s ? fmtINR(s.outstanding_minor) : '—', ic: 'clock' },
      ]} />
      <div className="filters" style={{ marginBottom: 12 }}>
        <label className="fchip"><Ic k="search" /><input placeholder="Search enrolment / student" value={q} onChange={(e) => setQ(e.target.value)} style={{ background: 'none', border: 'none', outline: 'none', color: 'var(--text)', font: 'inherit' }} /></label>
        <FilterMulti label="Status" icon="shield" value={fStatus as any} options={asOpts([['active', 'Active'], ['completed', 'Completed'], ['cancelled', 'Cancelled']]) as any} onChange={setFStatus as any} />
        <FilterMulti label="Type" icon="grid" value={fType as any} options={asOpts([['full', 'Full'], ['installment', 'Installment'], ['emi', 'Installments'], ['custom', 'Custom']]) as any} onChange={setFType as any} />
        <FilterMulti label="Branch" icon="branch" value={fBranches} options={(ref.branches ?? []) as any} onChange={setFBranches} />
        <FilterMulti label="Vertical" icon="ops" value={fVerticals} options={(ref.verticals ?? []) as any} onChange={setFVerticals} />
      </div>
      <BulkBar count={count} entityLabel="Payment plan" onDelete={() => openBulk(selected)} onClear={clear} note="Plans with payments applied are skipped." />
      <TableCard fill title="Payment Plans" icon="rupee"
        select={can('payment_plan.delete') ? tableSelect : undefined}
        more={<ListActions onExport={() => downloadObjectsCsv('payment-plans.csv', rows.map((r) => ({
          enrolment: r.enrolment_no, student: r.student_name, course: r.course_name || '',
          type: PLAN_TYPE_LABEL[r.plan_type] || r.plan_type, frequency: r.frequency,
          installments: r.installment_count, total: (Number(r.total_minor) / 100).toFixed(2),
          paid: (Number(r.paid_minor) / 100).toFixed(2),
          outstanding: ((Number(r.scheduled_minor) - Number(r.paid_minor)) / 100).toFixed(2),
          overdue: r.overdue_count, branch: r.branch_name, vertical: r.vertical_name, status: r.status,
        })))} onRefresh={after} />}
        cols={['Enrolment', 'Student', 'Phone & Actions', 'Type', 'Installments', 'Total', 'Paid', 'Outstanding', 'Overdue', 'Branch', 'Status', 'Actions']}
        empty="No payment plans yet — build one on an enrolment to schedule installments."
        rows={rows.map((r): Cell[] => [
          { node: <b className="mono">{r.enrolment_no}</b> },
          { node: <div><b className="nm">{r.student_name}</b>{r.course_name ? <div className="sub">{r.course_name}</div> : null}</div> },
          // FB-2026-065 (re-opened 11 Dec 2026) — the number + call / copy / WhatsApp / Cloud chat
          { node: <PhoneActions phone={r.student_phone} whatsapp={r.student_whatsapp} onWaCloud={onWaCloud} />,
            sort: String(r.student_phone ?? '') },
          { b: [PLAN_TYPE_LABEL[r.plan_type] || r.plan_type, 'b-cyan'] },
          { node: <span>{r.installment_count} · {r.frequency}</span> },
          { mono: fmtINR(r.total_minor) },
          { mono: fmtINR(r.paid_minor) },
          { mono: fmtINR(Number(r.scheduled_minor) - Number(r.paid_minor)) },
          Number(r.overdue_count) > 0 ? { b: [`${r.overdue_count} overdue`, 'b-rose'] } : '—',
          r.branch_name,
          { b: PLAN_STATUS_BADGE[r.status] ?? [r.status, 'b-gray'] },
          {
            node: (
              <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }} onClick={(ev) => ev.stopPropagation()}>
                <button className="btn sm" data-testid={`plan-view-${r.id}`} onClick={() => setDetail(Number(r.id))}>
                  <Ic k="eye" />View
                </button>
                {/* FB-2026-023 — view / collect / change / reset, like the Admissions row menu. */}
                <RowMenu label="Payment plan actions" items={[
                  { label: 'View schedule', icon: 'eye', onClick: () => setDetail(Number(r.id)) },
                  { label: 'Fee Ledger', icon: 'rupee', onClick: () => setLedgerFor(planEnrolment(r)) },
                  can('fee.collect') && r.status === 'active'
                    && { label: 'Collect Payment', icon: 'rupee', onClick: () => setCollectFor(Number(r.enrolment_id)) },
                  can('payment_plan.create')
                    && { label: 'Change plan (fee setup)', icon: 'cfg', onClick: () => setChangeFor(Number(r.enrolment_id)) },
                  can('payment_plan.create') && r.status === 'active'
                    && { label: 'Reset plan (keep what is paid)', icon: 'refresh', onClick: () => setResetFor(r) },
                  can('payment_plan.delete') && 'divider',
                  can('payment_plan.delete')
                    && { label: 'Delete plan', icon: 'trash', danger: true, onClick: () => void del(r) },
                ] as Array<RowMenuItem | false>} />
              </span>
            ),
          },
        ])} />
      {/* client 30-Aug (point 4): New payment plan uses the SAME builder as Fee Management fee-setup. */}
      {create && <EnrolmentFeeSetupModal onClose={() => setCreate(false)} onSaved={() => { setCreate(false); after(); }} />}
      {detail != null && <PlanDetailModal id={detail} onClose={() => setDetail(null)} onChanged={after} />}
      {/* FB-2026-023 */}
      {collectFor != null && <CollectModal enrolmentId={collectFor} onClose={() => setCollectFor(null)} onSaved={() => { setCollectFor(null); after(); }} />}
      {changeFor != null && <EnrolmentFeeSetupModal enrolmentId={changeFor} onClose={() => setChangeFor(null)} onSaved={() => { setChangeFor(null); after(); }} />}
      {resetFor && (
        <PlanResetupModal plan={resetFor}
          enrolment={{ id: resetFor.enrolment_id, enrolment_id: resetFor.enrolment_id, enrolment_no: resetFor.enrolment_no,
            net_fee_minor: resetFor.net_fee_minor ?? resetFor.total_minor, paid_minor: resetFor.paid_minor }}
          onClose={() => setResetFor(null)} onDone={() => { setResetFor(null); after(); }} />
      )}
      {ledgerFor && <FeeLedgerModal enrolment={ledgerFor} onClose={() => setLedgerFor(null)} onChanged={after} />}
      {bulkModal}
    </>
  );
}

/* ==================================================================== */
/*  CREATE PLAN                                                          */
/* ==================================================================== */

export function PlanCreateModal({ onClose, onSaved, enrolmentId }: { onClose: () => void; onSaved: () => void; enrolmentId?: number }) {
  const enrolments = useFetch<any[]>('/enrolments?status=active');
  const [enrolment, setEnrolment] = useState(enrolmentId ? String(enrolmentId) : '');
  const [planType, setPlanType] = useState<'full' | 'installment' | 'emi' | 'custom'>('installment');
  const [frequency, setFrequency] = useState<'monthly' | 'weekly'>('monthly');
  const [num, setNum] = useState('3');
  const [down, setDown] = useState('');
  const [start, setStart] = useState(new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const list = enrolments.data ?? [];
  const chosen = list.find((e) => String(e.id) === enrolment);
  const total = chosen ? Number(chosen.net_fee_minor) : 0;

  const preview = useMemo(() => {
    if (!chosen) return [] as Array<{ amount: number; label: string }>;
    if (planType === 'full') return [{ amount: total, label: 'Full payment' }];
    const n = Math.max(1, Number(num) || 1);
    const dp = parseRupees(down) ?? 0;
    const rows: Array<{ amount: number; label: string }> = [];
    if (dp > 0) rows.push({ amount: dp, label: 'Down payment' });
    splitPreview(total - Math.min(dp, total), n).forEach((a, i) => rows.push({ amount: a, label: `Installment ${i + 1}` }));
    return rows;
  }, [chosen, planType, num, down, total]);
  const previewSum = preview.reduce((a, r) => a + r.amount, 0);

  const save = async () => {
    setErr(''); setBusy(true);
    try {
      if (!enrolment) throw new Error('Choose the enrolment to build a plan for.');
      const body: any = {
        enrolment_id: Number(enrolment), plan_type: planType,
        frequency: planType === 'full' ? 'once' : frequency,
        num_installments: planType === 'full' ? 1 : Number(num), start_date: start,
        down_payment: down || undefined, note: note || undefined,
      };
      const r = await api.post<any>('/payment-plans', body);
      toast(`Plan created — ${r.installments} installment(s) scheduled.`);
      onSaved();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="add-scrim">
      <div className="add-modal" style={{ maxWidth: 640 }}>
        <div className="ah"><h3><Ic k="rupee" />New payment plan</h3><button className="ax" onClick={onClose} aria-label="Close"><Ic k="x" /></button></div>
        <div className="abody">
          <div className="form-grid">
            <div className="fld span2">
              <label htmlFor="pp-enr">Enrolment <span className="star">*</span></label>
              <select id="pp-enr" className="ainp" value={enrolment} onChange={(e) => setEnrolment(e.target.value)} disabled={!!enrolmentId}>
                <option value="">—</option>
                {list.map((e) => <option key={e.id} value={e.id}>{e.enrolment_no} · {e.lead_name}{e.course_name ? ` · ${e.course_name}` : ''} — net {fmtINR(e.net_fee_minor)}</option>)}
              </select>
              {chosen ? <div className="fhint">The schedule totals the net fee {fmtINR(total)} exactly.</div> : null}
            </div>
            <div className="fld"><label htmlFor="pp-type">Plan type</label>
              <select id="pp-type" className="ainp" value={planType} onChange={(e) => setPlanType(e.target.value as any)}>
                <option value="full">Full payment</option><option value="installment">Installment</option>
                <option value="emi">Installments</option><option value="custom">Custom</option>
              </select></div>
            {planType !== 'full' && (
              <>
                <div className="fld"><label htmlFor="pp-freq">Frequency</label>
                  <select id="pp-freq" className="ainp" value={frequency} onChange={(e) => setFrequency(e.target.value as any)}>
                    <option value="monthly">Monthly</option><option value="weekly">Weekly</option>
                  </select></div>
                <div className="fld"><label htmlFor="pp-num">No. of installments</label><input id="pp-num" className="ainp" value={num} onChange={(e) => setNum(e.target.value)} /></div>
                <div className="fld"><label htmlFor="pp-down">Down payment (₹)</label><input id="pp-down" className="ainp" value={down} onChange={(e) => setDown(e.target.value)} placeholder="0.00" /></div>
              </>
            )}
            <div className="fld"><label htmlFor="pp-start">First due date</label><input id="pp-start" type="date" className="ainp" value={start} onChange={(e) => setStart(e.target.value)} /></div>
            <div className="fld span2"><label htmlFor="pp-note">Note</label><input id="pp-note" className="ainp" value={note} onChange={(e) => setNote(e.target.value)} /></div>
          </div>
          {chosen && (
            <div className="totals-box" style={{ marginTop: 10 }}>
              {preview.map((r, i) => <div key={i}><span>{r.label}</span><b>{fmtINR(r.amount)}</b></div>)}
              <div className="grand"><span>Total scheduled</span><b>{fmtINR(previewSum)}</b></div>
            </div>
          )}
          <div className="notice" style={{ marginTop: 10 }}><Ic k="rupee" /><div>Preview only — the server generates the authoritative schedule (installments sum EXACTLY to the net fee).</div></div>
          {err ? <div className="notice err" style={{ marginTop: 10 }}><Ic k="bolt" /><div>{err}</div></div> : null}
        </div>
        <div className="af">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy} onClick={save}><Ic k="check" />{busy ? 'Saving…' : 'Create plan'}</button>
        </div>
      </div>
    </div>
  );
}

/* ==================================================================== */
/*  PLAN DETAIL — the schedule                                           */
/* ==================================================================== */

export function PlanDetailModal({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged: () => void }) {
  const { can } = useAuth();
  const { data, reload } = useFetch<any>(`/payment-plans/${id}`);
  const pp = data;
  // Per-installment Collect (dev/115): a Collect button on every outstanding installment opens
  // the collect form prefilled with that installment's due; the payment targets it (oldest-due
  // first thereafter). After collecting we refresh the schedule + balance and the parent dues.
  const [collect, setCollect] = useState<{ enrolmentId: number; installmentId: number; amount: string } | null>(null);
  const canCollect = can('fee.collect');
  const refresh = () => { reload(); onChanged(); };
  return (
    <>
    <div className="add-scrim">
      <div className="add-modal" style={{ maxWidth: 820 }}>
        <div className="ah"><h3><Ic k="rupee" />View schedule — {pp?.enrolment_no || ''}</h3><button className="ax" onClick={onClose} aria-label="Close"><Ic k="x" /></button></div>
        <div className="abody">
          {!pp ? <div className="fhint">Loading…</div> : (
            <>
              <div className="kv-grid">
                <div><span className="kl">Student</span><span className="kvv">{pp.student_name}</span></div>
                <div><span className="kl">Course</span><span className="kvv">{pp.course_name || '—'}</span></div>
                <div><span className="kl">Type</span><span className="kvv">{PLAN_TYPE_LABEL[pp.plan_type] || pp.plan_type} · {pp.frequency}</span></div>
                <div><span className="kl">Net fee</span><span className="kvv">{fmtINR(pp.net_fee_minor)}</span></div>
              </div>
              <TableCard title="Installment schedule" icon="list"
                cols={['#', 'Due date', 'Amount', 'Paid', 'Outstanding', 'Status', 'Collect']}
                empty="No installments"
                rows={(pp.installments ?? []).map((it: any): Cell[] => ([
                  String(it.seq_no),
                  dt(it.due_date),
                  { mono: fmtINR(it.amount_minor) },
                  { mono: fmtINR(it.paid_minor) },
                  { mono: fmtINR(it.outstanding_minor) },
                  { b: INST_BADGE[it.effective_status] ?? [it.effective_status, 'b-gray'] },
                  {
                    node: (canCollect && Number(it.outstanding_minor) > 0 && it.effective_status !== 'waived')
                      ? <button className="btn sm" onClick={() => setCollect({ enrolmentId: Number(pp.enrolment_id), installmentId: Number(it.id), amount: (Number(it.outstanding_minor) / 100).toFixed(2) })}><Ic k="rupee" />Collect</button>
                      : <span className="sub">—</span>,
                  },
                ]))} />
              <div className="fhint" style={{ marginTop: 8 }}>Collect an installment above, or record a payment in Fee Receipts — either way collections apply oldest-due first. Ageing is computed in IST on the Fee Dues screen.</div>
            </>
          )}
        </div>
        <div className="af"><button className="btn" onClick={onClose}>Close</button></div>
      </div>
    </div>
    {collect && (
      <CollectModal
        enrolmentId={collect.enrolmentId}
        installmentId={collect.installmentId}
        defaultAmount={collect.amount}
        onClose={() => setCollect(null)}
        onSaved={() => { setCollect(null); refresh(); }}
      />
    )}
    </>
  );
}

/* ==================================================================== */
/*  FEE DUES & AGEING                                                    */
/* ==================================================================== */

export function FeeDuesScreen() {
  const { can } = useAuth();
  const ref = useRef_();
  const { scope: gScope } = useScope();
  // FB-2026-065 (re-opened) — Live Chat on the student's number, the shared handler
  const onWaCloud = useWaCloudChat();
  const [tick, setTick] = useState(0);
  const [q, setQ] = useState('');
  // FB-2026-031 - the Finance Dashboard's Overdue Fee card opens this list already filtered
  // to the overdue ageing buckets (go('finance','dues',{bucket:'b_0_30,...'})).
  const [fBucket, setFBucket] = useState<string[]>(() => navList('bucket'));
  const [fBranches, setFBranches] = useState<number[]>(gScope.branches ?? []);
  const [fVerticals, setFVerticals] = useState<number[]>(gScope.verticals ?? []);
  const [fCourses, setFCourses] = useState<number[]>([]);
  const [fOwners, setFOwners] = useState<number[]>([]);
  // client feedback item 3 — Trainer (batch trainer) + Status (per-course enrolment status) filters
  const [fTrainers, setFTrainers] = useState<number[]>([]);
  const [fStatus, setFStatus] = useState<string[]>([]);
  // FB-2026-096 — every active enrolment is on this list now, a settled one included, so there
  // has to be a way back to "only what is owed". Empty = show everything, which is what he asked
  // for ("all the enrolment created should be seen here").
  const [fSource, setFSource] = useState<string[]>([]);
  const statusCat = useFetch<any[]>('/students/enrolment-status-catalog', []);
  const [cfg, setCfg] = useState(false);
  // client feedback item 5 — row Actions (fee setup / edit / reminder / collect / receipt)
  const [planFor, setPlanFor] = useState<number | null>(null);       // Fee setup → create a payment plan
  const [planEditFor, setPlanEditFor] = useState<number | null>(null); // Edit → the plan schedule
  const [collectFor, setCollectFor] = useState<number | null>(null);   // Collect fee → the collect modal
  const [ledgerFor, setLedgerFor] = useState<any>(null);               // Fee ledger / Reverse payment (4 Sep)
  const [auditFor, setAuditFor] = useState<any>(null);                 // Payment-terms + level history
  // FB-2026-089(b) — Create Invoice opens the Create Invoice window, same as the enrolment row
  const [invoiceFor, setInvoiceFor] = useState<number | null>(null);
  const [range, setRange] = useState<{ from?: string; to?: string }>(navRange);
  /**
   * FB-2026-060 (client, 9 Dec 2026) - "Total fees to come tomorrow, next month, next month.
   * Overdue fees to come tomorrow ... how will we filter that fee? How will we filter that
   * student?" The range above is the COLLECTION period behind the cash cards and never touched
   * this list; this one is the instalment's own DUE DATE, and it filters the list, the ageing
   * bars and the outstanding tiles together. A card may hand it a window in the URL
   * (`due_from` / `due_to`) the way the Overdue Fee card already hands over its ageing buckets.
   */
  const [due, setDue] = useState<{ from?: string; to?: string }>(
    () => ({ from: navList('due_from')[0], to: navList('due_to')[0] }),
  );
  // FB-2026-025 (client, 27 Nov 2026) - "put the sorting option here too, like the Leads list;
  // it will be the newest-first system". Sorted on the SERVER (the row cap must keep the rows
  // the chosen order puts first), newest enrolment first by default.
  const [sort, setSort] = useState('recent');
  const after = () => setTick((t) => t + 1);

  const remind = async (r: any) => {
    try {
      const res = await api.post<any>('/fee-dues/remind', { enrolment_id: Number(r.enrolment_id) });
      if (res?.already) toast('A reminder was already sent to this student today.');
      else if (res?.skipped === 'no_outstanding') toast('Nothing outstanding — no reminder sent.');
      else if (res?.sent) toast(`Reminder queued on ${(res.channels ?? []).join(', ').toUpperCase()}.`);
      else toast('Reminder recorded — no reachable channel is configured yet.');
    } catch (e) { toast((e as Error).message, true); }
  };
  const downloadReceipt = async (r: any) => {
    try {
      const recs = await api.get<any[]>(`/fees/receipts?enrolment_id=${Number(r.enrolment_id)}`);
      const latest = (recs ?? [])[0];
      if (!latest) { toast('No receipt yet for this enrolment.', true); return; }
      openPdf(`/fees/receipts/${latest.id}/pdf`);
    } catch (e) { toast((e as Error).message, true); }
  };

  const qs = new URLSearchParams();
  if (q) qs.set('q', q);
  if (fBucket.length) qs.set('bucket', fBucket.join(','));
  if (fBranches.length) qs.set('branch_ids', fBranches.join(','));
  if (fVerticals.length) qs.set('vertical_ids', fVerticals.join(','));
  if (fCourses.length) qs.set('course_ids', fCourses.join(','));
  if (fOwners.length) qs.set('owner_ids', fOwners.join(','));
  if (fTrainers.length) qs.set('trainer_ids', fTrainers.join(','));
  if (fStatus.length) qs.set('course_status', fStatus.join(','));
  if (fSource.length) qs.set('source', fSource.join(','));
  if (due.from) qs.set('due_from', due.from);
  if (due.to) qs.set('due_to', due.to);
  qs.set('sort', sort);
  const key = `${qs.toString()}~${tick}`;
  const list = useFetch<any[]>(`/fee-dues?${qs.toString()}`, [key]);
  const sQs = new URLSearchParams();
  if (fBranches.length) sQs.set('branch_ids', fBranches.join(','));
  if (fVerticals.length) sQs.set('vertical_ids', fVerticals.join(','));
  if (due.from) sQs.set('due_from', due.from);
  if (due.to) sQs.set('due_to', due.to);
  const summary = useFetch<any>(`/fee-dues/summary?${sQs.toString()}`, [`${sQs.toString()}~${tick}`]);
  // client 31 Oct (12): one row per enrolment. The API lists each unpaid instalment; a student
  // with 3 instalments due showed 3 times.
  const rows = groupDuesByEnrolment(list.data ?? []);
  const s = summary.data;

  const owners = selectableUsers(ref.users ?? []);
  // Trainer filter offers ONLY Trainer-role users (dev/81); falls back to all if role data absent.
  const trainerOpts = (() => {
    const trs = selectableUsers(ref.users ?? []).filter((u: any) =>
      String((u as any).role_names ?? '').split(',').map((r) => r.trim().toLowerCase()).includes('trainer'));
    return trs.length ? trs : selectableUsers(ref.users ?? []);
  })();
  const statusOpts = (statusCat.data ?? []).map((s: any) => ({ id: String(s.code), name: String(s.label ?? s.code) }));
  const bucketBar = (s?.by_bucket ?? []).map((b: any) => ({
    label: `${b.label} — ${b.n}`, val: fmtINR(b.total_minor),
    pct: s && s.outstanding_minor > 0 ? Math.round((b.total_minor * 100) / s.outstanding_minor) : 0,
    color: b.bucket === 'not_due' ? 'var(--indigo)' : (b.bucket === 'b_61_90' || b.bucket === 'b_90_plus') ? 'var(--rose)' : 'var(--amber)',
  }));
  const hbar = (rowsIn: any[], color: string) => {
    const max = Math.max(1, ...rowsIn.map((r) => r.total_minor));
    return rowsIn.map((r) => ({ label: r.label, val: fmtINR(r.total_minor), pct: Math.round((r.total_minor * 100) / max), color }));
  };

  return (
    <>
      {can('payment_plan.update') && (
        <div className="page-actions"><button className="btn" onClick={() => setCfg(true)}><Ic k="bell" />Reminder settings</button></div>
      )}
      {/* client 4 Sep — collection cards for the SELECTED period (default this month) */}
      <div className="filters" style={{ marginBottom: 8 }}><DateRange value={range} onChange={setRange} idPrefix="dues-dr" /></div>
      <FeeCards range={range} tick={tick} />
      <Kpis items={[
        { lab: 'Total outstanding', val: s ? fmtINR(s.outstanding_minor) : '—', ic: 'rupee' },
        { lab: 'Defaulters (>30d)', val: String(s?.defaulters ?? 0), ic: 'flag' },
        { lab: 'Overdue dues', val: String(s?.overdue_count ?? 0), ic: 'clock' },
        { lab: 'Overdue >30d', val: s ? fmtINR(s.overdue_30_minor) : '—', ic: 'clock' },
      ]} />
      <div className="split2">
        <HBars title="Dues ageing (IST)" rows={bucketBar} empty="No outstanding dues" />
        <HBars title="Dues by branch" rows={hbar(s?.by_branch ?? [], 'var(--cyan)')} empty="No dues" />
      </div>
      <div className="filters" style={{ marginBottom: 12 }}>
        <label className="fchip"><Ic k="search" /><input placeholder="Search student / enrolment / mobile" value={q} onChange={(e) => setQ(e.target.value)} style={{ background: 'none', border: 'none', outline: 'none', color: 'var(--text)', font: 'inherit' }} /></label>
        {/* FB-2026-060 - "what is to be collected tomorrow / this month / next month" */}
        <DueDateRange value={due} onChange={setDue} />
        <FilterMulti label="Ageing" icon="clock" value={fBucket as any} options={asOpts([['not_due', 'Not due'], ['b_0_30', '0–30 days'], ['b_31_60', '31–60 days'], ['b_61_90', '61–90 days'], ['b_90_plus', '90+ days']]) as any} onChange={setFBucket as any} />
        <FilterMulti label="Branch" icon="branch" value={fBranches} options={(ref.branches ?? []) as any} onChange={setFBranches} />
        <FilterMulti label="Vertical" icon="ops" value={fVerticals} options={(ref.verticals ?? []) as any} onChange={setFVerticals} />
        <FilterMulti label="Course" icon="book" value={fCourses} options={(ref.courses ?? []) as any} onChange={setFCourses} />
        <FilterMulti label="Trainer" icon="users" value={fTrainers} options={trainerOpts as any} onChange={setFTrainers} />
        <EnumMulti label="Status" icon="flag" value={fStatus} options={statusOpts} onChange={setFStatus} />
        {/* FB-2026-096 — narrow to what is owed, or to the enrolments that are paid up. */}
        <FilterMulti label="Fee state" icon="rupee" value={fSource as any} options={asOpts([['installment', 'On a plan'], ['unplanned', 'No plan'], ['settled', 'Fully paid']]) as any} onChange={setFSource as any} />
        <FilterMulti label="Owner" icon="users" value={fOwners} options={owners as any} onChange={setFOwners} />
        {/* FB-2026-025 - the same Sort control the Leads list has. */}
        <div className="fchip" data-testid="dues-sort-control">
          <Ic k="analytics" />Sort
          <select aria-label="Sort fee dues" value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="recent">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="overdue">Most overdue first</option>
            <option value="due_date">Next due date</option>
            <option value="amount">Current due: high to low</option>
            <option value="amount_asc">Current due: low to high</option>
            <option value="student">Student (A-Z)</option>
            <option value="enrolment">Enrolment no.</option>
          </select>
        </div>
      </div>
      <TableCard fill title="Fee Management" icon="clock"
        more={<ListActions onExport={() => downloadObjectsCsv('fee-management.csv', rows.map((r) => ({
          roll_number: r.roll_no || '', enrolment: r.enrolment_no, branch: r.branch_name, vertical: r.vertical_name,
          course: r.course_name || '', level: r.level_summary || '',
          enrolment_date: dt(r.enrolment_date), next_due_date: dt(r.due_date),
          total_fee: (Number(r.total_fee_minor ?? r.amount_minor) / 100).toFixed(2),
          discount: ((Number(r.total_fee_minor ?? r.amount_minor) - Number(r.net_fee_minor ?? r.amount_minor)) / 100).toFixed(2),
          paid_to_date: (Number(r.enrolment_paid_minor ?? r.paid_minor ?? 0) / 100).toFixed(2),
          net_fee: (Number(r.net_fee_minor ?? r.amount_minor) / 100).toFixed(2),
          fee_plan: r.plan_label ?? PLAN_WORDS[r.fee_plan] ?? r.fee_plan ?? '',
          instalments_due: r.due_count ?? 1,
          // FB-2026-093 — the export has to carry the same figure the column shows, or a printed
          // sheet disagrees with the screen. FB-2026-101: that figure is now this month PLUS the
          // arrears ("if I export this data, how much amount we have to collect in the current
          // month"), and the overdue part rides along as its own column so the sheet can be worked.
          current_due: (Number(r.current_due_minor ?? 0) / 100).toFixed(2),
          overdue_included: (Number(r.past_due_minor ?? 0) / 100).toFixed(2),
          total_balance: (Number(r.balance_minor ?? r.outstanding_minor) / 100).toFixed(2),
          status: r.course_status_label || r.course_status || '',
          ageing: (BUCKET_BADGE[r.bucket]?.[0]) ?? r.bucket, days_overdue: r.overdue_days,
          student: r.student_name, trainer: r.trainer_name || '', owner: r.owner_name || '', source: r.source,
        })))} onRefresh={after} />}
        cols={['Student', 'Phone & Actions', 'Roll Number', 'Enrolment', 'Branch', 'Vertical', 'Course', 'Level', 'Enrolment Date', 'Next Due Date', 'Total Fee', 'Net Fee', 'Fee Plan', 'Current Due', 'Total Balance', 'Payment Status', 'Status', 'Ageing', 'Days overdue', 'Trainer', 'Owner', 'Actions']}
        empty="No enrolments match these filters."
        rows={rows.map((r): Cell[] => [
          { node: <div><b className="nm">{r.student_name}</b>{
            // FB-2026-096 — a settled enrolment says so, instead of claiming "Instalment 1".
            r.source === 'settled' ? <div className="sub">Fully paid</div>
            : r.source === 'unplanned' ? <div className="sub">No plan</div>
            : <div className="sub">{r.due_count > 1 ? `${r.due_count} instalments due · next #${r.seq_no}` : `Instalment ${r.seq_no}`}</div>}</div>, sort: String(r.student_name ?? '').toLowerCase() },
          // FB-2026-065 (re-opened 11 Dec 2026) — the number + call / copy / WhatsApp / Cloud chat
          { node: <PhoneActions phone={r.student_phone} whatsapp={r.student_whatsapp} onWaCloud={onWaCloud} />,
            sort: String(r.student_phone ?? '') },
          { mono: r.roll_no || '—' },
          { mono: r.enrolment_no },
          r.branch_name || '—',
          r.vertical_name || '—',
          r.course_name || '—',
          { node: r.level_summary ? <b>{r.level_summary}</b> : <span className="sub">—</span> },
          { node: <span className="mono">{dt(r.enrolment_date)}</span> },
          { node: <span className="mono">{dt(r.due_date)}</span> },
          // Total Fee shows the gross fee with the discount detail (gross − net) inline (client 30-Aug).
          { node: (() => {
              const gross = Number(r.total_fee_minor ?? r.amount_minor);
              const net = Number(r.net_fee_minor ?? r.amount_minor);
              const disc = gross - net;
              return <span><b className="mono">{fmtINR(gross)}</b>{disc > 0 ? <div className="sub" style={{ color: 'var(--good)' }}>− {fmtINR(disc)} disc</div> : null}</span>;
            })() },
          { mono: fmtINR(Number(r.net_fee_minor ?? r.amount_minor)) },
          r.plan_label ?? PLAN_WORDS[r.fee_plan] ?? r.fee_plan ?? '—',
          // FB-2026-093 (26 Dec 2026) — Current Due is what falls due in THIS calendar month, not
          // the row's whole outstanding (which on an enrolment with no plan was a second copy of
          // Total Balance). FB-2026-101 (30 Dec 2026) then added the ARREARS to it: "current month
          // and in the past month if there is a due, then they both should be added … suppose
          // someone could not give instalments in November, that amount will disappear in
          // December". So the figure is everything due up to and including this month, and the
          // cell says how much of it is already overdue — the month's own instalment and three
          // months of arrears must not read as one anonymous number. A FUTURE instalment is still
          // left out. The zero names the month, so it reads as an answer, not an empty cell.
          { node: (() => {
              const cur = Number(r.current_due_minor ?? 0);
              const past = Number(r.past_due_minor ?? 0);
              if (cur <= 0) {
                return <span data-testid={`dues-current-${r.due_id}`}><b className="mono">{fmtINR(0)}</b><div className="sub">nothing due up to {istMonthShort()}</div></span>;
              }
              return <span data-testid={`dues-current-${r.due_id}`}><b className="mono">{fmtINR(cur)}</b>{
                past > 0 ? <div className="sub" style={{ color: 'var(--bad)' }}>incl. {fmtINR(past)} overdue</div>
                  : <div className="sub">{istMonthShort()} instalment</div>}</span>;
            })(), sort: Number(r.current_due_minor ?? 0) },
          // Total Balance = enrolment-level Net − everything receipted; also show paid-to-date
          // (client 30-Aug). FB-2026-077 (16 Dec 2026): "the name of this column is due fee, you can
          // rename it as current due … and the balance column, rename it as total balance" — the
          // instalment now due is "Current Due", the whole enrolment's outstanding is "Total Balance".
          { node: (() => {
              const bal = Number(r.balance_minor ?? r.outstanding_minor);
              const paid = Number(r.enrolment_paid_minor ?? r.paid_minor ?? 0);
              return <span><b className="mono">{fmtINR(bal)}</b>{paid > 0 ? <div className="sub">paid {fmtINR(paid)}</div> : null}</span>;
            })(), sort: Number(r.balance_minor ?? r.outstanding_minor ?? 0) },
          paymentStatusCell(duesPaymentStatus(r)),
          { node: <span className="bdg b-gray">{r.course_status_label || r.course_status || '—'}</span> },
          { b: BUCKET_BADGE[r.bucket] ?? [r.bucket, 'b-gray'] },
          Number(r.overdue_days) > 0 ? String(r.overdue_days) : '—',
          r.trainer_name || '—',
          r.owner_name || '—',
          {
            node: (
              <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                <RowBtns items={[
                  ...(can('payment_plan.create') ? [['cfg', 'Fee setup (payment plan)', () => setPlanFor(Number(r.enrolment_id))] as [string, string, () => void]] : []),
                  ...(r.plan_id ? [['eye', 'View schedule', () => setPlanEditFor(Number(r.plan_id))] as [string, string, () => void]] : []),
                  ['bell', 'Send fee reminder', () => void remind(r)],
                  ...(can('fee.collect') ? [['rupee', 'Collect fee', () => setCollectFor(Number(r.enrolment_id))] as [string, string, () => void]] : []),
                ]} />
                <RowMenu label="Receipt & invoice actions" items={duesActionItems(r, { can, onChanged: after,
                  onLedger: () => setLedgerFor(duesEnrolment(r)), onAudit: () => setAuditFor(duesEnrolment(r)),
                  onCreateInvoice: (id) => setInvoiceFor(id) })} />
              </span>
            ),
          },
        ])} />
      {cfg && <ReminderConfigModal onClose={() => setCfg(false)} />}
      {planFor != null && <EnrolmentFeeSetupModal enrolmentId={planFor} onClose={() => setPlanFor(null)} onSaved={() => { setPlanFor(null); after(); }} />}
      {planEditFor != null && <PlanDetailModal id={planEditFor} onClose={() => setPlanEditFor(null)} onChanged={after} />}
      {collectFor != null && <CollectModal enrolmentId={collectFor} onClose={() => setCollectFor(null)} onSaved={() => { setCollectFor(null); after(); }} />}
      {ledgerFor && <FeeLedgerModal enrolment={ledgerFor} onClose={() => setLedgerFor(null)} onChanged={after} />}
      {auditFor && <AuditHistoryModal enrolment={auditFor} onClose={() => setAuditFor(null)} />}
      {/* FB-2026-089(b) — Create Invoice opens the window here too, not a silent create. */}
      {invoiceFor != null && <CreateInvoiceModal enrolmentId={invoiceFor} onClose={() => setInvoiceFor(null)} onCreated={after} />}
    </>
  );
}

/** client 31 Oct (12): fold the per-instalment dues of one enrolment into ONE row — the next
 *  due instalment, the total still due, and the worst ageing among them. */
export function groupDuesByEnrolment(rs: any[]): any[] {
  const by = new Map<string, any>();
  // FB-2026-025 - the ROW ORDER the server sent (the chosen Sort) is what the screen must show.
  // Grouping used to emit the enrolments in next-due-date order whatever was asked for, which is
  // what made the list look unordered. The earliest instalment is still the row shown per
  // enrolment: that is what the pass below picks, independently of where the group sits.
  const order: string[] = [];
  const seen = new Set<string>();
  for (const r of rs) {
    const k = String(r.enrolment_id);
    if (!seen.has(k)) { seen.add(k); order.push(k); }
  }
  const sorted = [...rs].sort((a, b) => String(a.due_date ?? '').localeCompare(String(b.due_date ?? '')) || Number(a.seq_no) - Number(b.seq_no));
  for (const r of sorted) {
    const k = String(r.enrolment_id);
    const g = by.get(k);
    // FB-2026-093 — this fold is the other half of "current due and total balance, both are
    // showing equal": summing every open instalment of the enrolment into `outstanding_minor`
    // makes the Current Due column the whole outstanding by construction, on a planned enrolment
    // just as much as on an unplanned one. `current_due_minor` is summed too, but each row only
    // contributes when ITS instalment falls in the current IST month OR an earlier one
    // (FB-2026-101), so the fold gives this month's instalment(s) plus the arrears and nothing
    // from the future. `past_due_minor` is folded the same way so the cell can name the arrears.
    if (!g) {
      by.set(k, {
        ...r, due_count: 1,
        outstanding_minor: Number(r.outstanding_minor ?? 0),
        current_due_minor: Number(r.current_due_minor ?? 0),
        past_due_minor: Number(r.past_due_minor ?? 0),
      });
      continue;
    }
    g.due_count += 1;
    g.outstanding_minor += Number(r.outstanding_minor ?? 0);
    g.current_due_minor = Number(g.current_due_minor ?? 0) + Number(r.current_due_minor ?? 0);
    g.past_due_minor = Number(g.past_due_minor ?? 0) + Number(r.past_due_minor ?? 0);
    if (Number(r.overdue_days ?? 0) > Number(g.overdue_days ?? 0)) { g.overdue_days = r.overdue_days; g.bucket = r.bucket; }
  }
  return order.map((k) => by.get(k)).filter(Boolean);
}

/**
 * FB-2026-028 (Md Alam, 30 Nov 2026) — "you have put the same fee ledger in the payment plan;
 * look at this, it is not working ... you should have the same fee ledger as in admission and
 * enrolment". The ⋮ menu handed the shared ledger the PLAN row, whose `id` is the plan's id, and
 * the modal reads `enrolment.id` — so it loaded receipts for the wrong record and showed
 * Received ₹0, Balance ₹0 and "No payment plan has been set up yet" on a plan with ₹30,000 paid.
 * A plan row becomes the same enrolment shape the Fee Management rows already use.
 */
function planEnrolment(r: any) {
  return {
    id: Number(r.enrolment_id), enrolment_no: r.enrolment_no, lead_name: r.student_name,
    net_fee_minor: Number(r.net_fee_minor ?? r.total_minor ?? 0), exam_fee_minor: Number(r.exam_fee_minor ?? 0),
    balance_minor: Number(r.balance_minor ?? (Number(r.scheduled_minor ?? r.total_minor ?? 0) - Number(r.paid_minor ?? 0))),
    paid_minor: Number(r.enrolment_paid_minor ?? r.paid_minor ?? 0),
    student_profile_id: r.student_id ?? r.student_profile_id ?? null,
  };
}

/** A dues row → the enrolment shape the shared fee ledger / audit modals read. */
function duesEnrolment(r: any) {
  return {
    id: Number(r.enrolment_id), enrolment_no: r.enrolment_no, lead_name: r.student_name,
    net_fee_minor: Number(r.net_fee_minor ?? r.amount_minor ?? 0), exam_fee_minor: Number(r.exam_fee_minor ?? 0),
    balance_minor: Number(r.balance_minor ?? r.outstanding_minor ?? 0), paid_minor: Number(r.enrolment_paid_minor ?? 0),
    student_profile_id: r.student_id ?? r.student_profile_id ?? null,
  };
}
/** Paid · Partial · Unpaid · Overdue · Due Soon for a dues row (client 4 Sep). */
function duesPaymentStatus(r: any): string {
  const bal = Number(r.balance_minor ?? r.outstanding_minor ?? 0);
  if (bal <= 0) return 'Paid';
  if (Number(r.overdue_days) > 0) return 'Overdue';
  const due = r.due_date ? new Date(String(r.due_date)).getTime() : NaN;
  if (Number.isFinite(due) && due - Date.now() <= 7 * 86400000) return 'Due Soon';
  return Number(r.enrolment_paid_minor ?? 0) > 0 ? 'Partial' : 'Unpaid';
}

/* ==================================================================== */
/*  AUTO-REMINDER CONFIG                                                 */
/* ==================================================================== */

export function ReminderConfigModal({ onClose }: { onClose: () => void }) {
  const { data } = useFetch<any>('/fee-reminders/config');
  const [enabled, setEnabled] = useState(true);
  const [channels, setChannels] = useState<string[]>(['whatsapp', 'sms', 'email']);
  const [dueSoon, setDueSoon] = useState('3');
  const [onDue, setOnDue] = useState(true);
  const [overdue, setOverdue] = useState('3, 7');
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);

  if (data && !loaded) {
    setEnabled(data.enabled !== false);
    setChannels(Array.isArray(data.channels) ? data.channels : ['whatsapp', 'sms', 'email']);
    setDueSoon((Array.isArray(data.due_soon_days) ? data.due_soon_days : []).join(', '));
    setOnDue(data.remind_on_due !== false);
    setOverdue((Array.isArray(data.overdue_days) ? data.overdue_days : []).join(', '));
    setLoaded(true);
  }

  const toggleCh = (c: string) => setChannels((cs) => cs.includes(c) ? cs.filter((x) => x !== c) : [...cs, c]);
  const parseDays = (v: string) => [...new Set(v.split(',').map((x) => Math.trunc(Number(x.trim()))).filter((n) => Number.isFinite(n) && n > 0))];

  const save = async () => {
    setBusy(true);
    try {
      await api.put('/fee-reminders/config', {
        enabled, channels, due_soon_days: parseDays(dueSoon), remind_on_due: onDue, overdue_days: parseDays(overdue),
      });
      toast('Reminder settings saved');
      onClose();
    } catch (e) { toast((e as Error).message, true); } finally { setBusy(false); }
  };

  return (
    <div className="add-scrim">
      <div className="add-modal" style={{ maxWidth: 560 }}>
        <div className="ah"><h3><Ic k="bell" />Auto fee-reminder settings</h3><button className="ax" onClick={onClose} aria-label="Close"><Ic k="x" /></button></div>
        <div className="abody">
          <label className="chkline" style={{ marginBottom: 10 }}><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> Enable automatic fee reminders</label>
          <div className="fld"><label>Channels</label>
            <div style={{ display: 'flex', gap: 12 }}>
              {['whatsapp', 'sms', 'email'].map((c) => (
                <label key={c} className="chkline"><input type="checkbox" checked={channels.includes(c)} onChange={() => toggleCh(c)} /> {c.toUpperCase()}</label>
              ))}
            </div>
            <div className="fhint">A channel with no credentials degrades cleanly (a skipped/failed row in the send log — no error).</div>
          </div>
          <div className="form-grid">
            <div className="fld"><label htmlFor="rc-ds">Remind days BEFORE due</label><input id="rc-ds" className="ainp" value={dueSoon} onChange={(e) => setDueSoon(e.target.value)} placeholder="3" /><div className="fhint">Comma-separated, e.g. 3, 1</div></div>
            <div className="fld"><label htmlFor="rc-od">Remind days AFTER due (overdue)</label><input id="rc-od" className="ainp" value={overdue} onChange={(e) => setOverdue(e.target.value)} placeholder="3, 7" /></div>
          </div>
          <label className="chkline"><input type="checkbox" checked={onDue} onChange={(e) => setOnDue(e.target.checked)} /> Also remind ON the due date</label>
          <div className="notice" style={{ marginTop: 10 }}><Ic k="bell" /><div>Each reminder fires at most once per installment per stage (idempotent). These stages map to the "Installment Due Soon / Due Today / Payment Overdue" automation events.</div></div>
        </div>
        <div className="af">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy} onClick={save}><Ic k="check" />{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </div>
  );
}
