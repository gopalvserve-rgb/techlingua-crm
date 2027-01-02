/**
 * INVOICES + FINANCE DASHBOARD — Phase 3 Batch 1.
 *
 * GST tax invoices raised against an enrolment/fee (or ad-hoc): seller GSTIN + state,
 * buyer GSTIN + place of supply, HSN/SAC, CGST+SGST (intra-state) or IGST (inter-state),
 * round-off, grand total, amount in words, branded PDF. India-first throughout: ₹ (fmtINR,
 * Indian grouping), GST %, HSN/SAC, GSTIN, place of supply, DD-MMM-YYYY.
 *
 * FULL list treatment on the invoices list: multi-select FilterMulti filters, Export
 * (values not ids), column chooser (TableCard fill+title), Refresh, and bulk-delete.
 */
import { useContext, useMemo, useState } from 'react';
import { api, getToken } from './api';
import { useAuth } from './auth';
import { Ic } from './icons';
import { Cell, Kpis, HBars, TableCard } from './renderer';
import { toast, useFetch, useRef_, selectableUsers } from './refdata';
import { DateRange, DR_PRESETS, fmtDMYIST, matchPreset, navRange, presetRange } from './daterange';
import { useScope } from './scope';
import { FilterMulti, EnumMulti, ScreenCtx, useWaCloudChat } from './dyn';
import { PhoneActions } from './contactactions';
import { fmtINR, parseRupees } from './money';
import { ListActions, downloadObjectsCsv, useTableSelect, BulkBar, useBulkDelete } from './listtools';
import { askConfirm, askText } from './askdialog';

const dt = (v?: unknown) => (v ? new Date(String(v)).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
async function openPdf(path: string) {
  try {
    const res = await fetch(`/api${path}`, { headers: { Authorization: `Bearer ${getToken()}` } });
    if (!res.ok) throw new Error(`Could not open the PDF (${res.status}).`);
    const url = URL.createObjectURL(await res.blob());
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (e: any) { toast(e.message, true); }
}
const asOpts = (vals: Array<[string, string]>) => vals.map(([id, name]) => ({ id, name }));

const STATUS_BADGE: Record<string, [string, string]> = {
  draft: ['Draft', 'b-gray'], issued: ['Issued', 'b-indigo'], paid: ['Paid', 'b-green'], cancelled: ['Cancelled', 'b-rose'],
};
const statusCell = (s: string): Cell => { const [l, c] = STATUS_BADGE[s] ?? [s, 'b-gray']; return { b: [l, c] }; };

const RowBtns = ({ items }: { items: Array<[string, string, () => void]> }) => (
  <div className="rowacts">
    {items.map(([icon, title, fn]) => (
      <button className="icon-btn sm" key={title} title={title} onClick={(e) => { e.stopPropagation(); fn(); }}><Ic k={icon} /></button>
    ))}
  </div>
);

/* ==================================================================== */
/*  INVOICES LIST                                                        */
/* ==================================================================== */

export function InvoicesScreen() {
  const { can } = useAuth();
  const ref = useRef_();
  const { scope: gScope } = useScope();
  // FB-2026-065 (re-opened) — Live Chat on the buyer's number, the shared handler
  const onWaCloud = useWaCloudChat();
  const [tick, setTick] = useState(0);
  const [q, setQ] = useState('');
  const [fStatus, setFStatus] = useState<string[]>([]);
  const [fSupply, setFSupply] = useState<string[]>([]);
  const [fBranches, setFBranches] = useState<number[]>(gScope.branches ?? []);
  const [fVerticals, setFVerticals] = useState<number[]>(gScope.verticals ?? []);
  // FB-2026-031 — opened from a Finance Dashboard card, this list starts on that card's period.
  const [range, setRange] = useState<{ from?: string; to?: string }>(navRange);
  const [create, setCreate] = useState(false);
  const [detail, setDetail] = useState<number | null>(null);
  const after = () => setTick((t) => t + 1);

  const qs = new URLSearchParams();
  if (q) qs.set('q', q);
  if (fStatus.length) qs.set('statuses', fStatus.join(','));
  if (fSupply.length) qs.set('supply_type', fSupply[0]);
  if (fBranches.length) qs.set('branch_ids', fBranches.join(','));
  if (fVerticals.length) qs.set('vertical_ids', fVerticals.join(','));
  if (range.from) qs.set('from', range.from);
  if (range.to) qs.set('to', range.to);
  const key = `${qs.toString()}~${tick}`;
  const list = useFetch<any[]>(`/invoices?${qs.toString()}`, [key]);
  const sQs = new URLSearchParams();
  if (fBranches.length) sQs.set('branch_ids', fBranches.join(','));
  if (fVerticals.length) sQs.set('vertical_ids', fVerticals.join(','));
  const summary = useFetch<any>(`/invoices/summary?${sQs.toString()}`, [`${sQs.toString()}~${tick}`]);
  const rows = list.data ?? [];
  const s = summary.data;

  const ids = rows.map((r) => Number(r.id));
  const { selected, count, tableSelect, clear } = useTableSelect(ids);
  const { openBulk, bulkModal } = useBulkDelete('Invoice', '/invoices/bulk-delete/impact', '/invoices/bulk-delete', () => { after(); clear(); }, 'ids');

  const del = async (r: any) => {
    if (!await askConfirm(`Delete draft invoice ${r.invoice_no || '(draft)'}?`)) return;
    try { await api.del(`/invoices/${r.id}`); toast('Invoice deleted'); after(); } catch (e) { toast((e as Error).message, true); }
  };
  const issue = async (r: any) => {
    if (!await askConfirm(`Issue this invoice? A GST invoice number will be allocated and the document is frozen.`)) return;
    try { const res = await api.post<any>(`/invoices/${r.id}/issue`); toast(`Issued ${res.invoice_no}`); after(); } catch (e) { toast((e as Error).message, true); }
  };
  const markPaid = async (r: any) => {
    try { await api.post(`/invoices/${r.id}/mark-paid`); toast('Marked paid'); after(); } catch (e) { toast((e as Error).message, true); }
  };
  const cancel = async (r: any) => {
    const reason = await askText(`Cancel ${r.invoice_no}? Enter a reason:`);
    if (reason == null) return;
    try { await api.post(`/invoices/${r.id}/cancel`, { reason }); toast('Invoice cancelled'); after(); } catch (e) { toast((e as Error).message, true); }
  };

  return (
    <>
      {can('invoice.create') && (
        <div className="page-actions"><button className="btn primary" onClick={() => setCreate(true)}><Ic k="plus" />New Fee Invoice</button></div>
      )}
      {/* Fee Invoice dashboard (dev/140 item 5) — KPI cards reconcile with the Finance dashboard
          (same gst_invoice source): Total Invoiced = Paid + Outstanding; status counts below. */}
      <Kpis cols={4} items={[
        { lab: 'Total Invoiced', val: s ? fmtINR(s.invoiced_minor) : '—', ic: 'rupee' },
        { lab: 'Paid', val: s ? fmtINR(s.paid_minor) : '—', ic: 'check' },
        { lab: 'Outstanding', val: s ? fmtINR(s.outstanding_minor) : '—', ic: 'clock' },
        { lab: 'GST charged', val: s ? fmtINR(s.gst_minor) : '—', ic: 'rupee' },
        { lab: 'Issued', val: String(s?.issued ?? 0), ic: 'doc' },
        { lab: 'Paid (count)', val: String(s?.paid ?? 0), ic: 'check' },
        { lab: 'Drafts', val: String(s?.draft ?? 0), ic: 'note' },
        { lab: 'Cancelled', val: String(s?.cancelled ?? 0), ic: 'x' },
      ]} />
      <div className="filters" style={{ marginBottom: 12 }}>
        <label className="fchip"><Ic k="search" /><input placeholder="Search invoice # / buyer / mobile" value={q} onChange={(e) => setQ(e.target.value)} style={{ background: 'none', border: 'none', outline: 'none', color: 'var(--text)', font: 'inherit' }} /></label>
        <FilterMulti label="Status" icon="shield" value={fStatus as any} options={asOpts([['draft', 'Draft'], ['issued', 'Issued'], ['paid', 'Paid'], ['cancelled', 'Cancelled']]) as any} onChange={setFStatus as any} />
        <FilterMulti label="Supply" icon="grid" value={fSupply as any} options={asOpts([['intra', 'Intra-state (CGST+SGST)'], ['inter', 'Inter-state (IGST)']]) as any} onChange={setFSupply as any} />
        <FilterMulti label="Branch" icon="branch" value={fBranches} options={(ref.branches ?? []) as any} onChange={setFBranches} />
        <FilterMulti label="Vertical" icon="ops" value={fVerticals} options={(ref.verticals ?? []) as any} onChange={setFVerticals} />
        <DateRange value={range} onChange={setRange} idPrefix="inv-dr" />
      </div>
      <BulkBar count={count} entityLabel="Invoice" onDelete={() => openBulk(selected)} onClear={clear} note="Only draft / cancelled invoices are deleted; issued & paid are skipped." />
      <TableCard fill title="Fee Invoices (GST)" icon="rupee"
        select={can('invoice.delete') ? tableSelect : undefined}
        more={<ListActions onExport={() => downloadObjectsCsv('invoices.csv', rows.map((r) => ({
          invoice_no: r.invoice_no || '(draft)', date: dt(r.invoice_date), status: r.status,
          buyer: r.buyer_name, buyer_gstin: r.buyer_gstin || '', supply: r.supply_type,
          place_of_supply: r.pos_state_name || '', branch: r.branch_name, vertical: r.vertical_name,
          taxable: (Number(r.taxable_minor) / 100).toFixed(2), cgst: (Number(r.cgst_minor) / 100).toFixed(2),
          sgst: (Number(r.sgst_minor) / 100).toFixed(2), igst: (Number(r.igst_minor) / 100).toFixed(2),
          total: (Number(r.total_minor) / 100).toFixed(2),
        })))} onRefresh={after} />}
        // FB-2027-111 (client, 2 Jan 2027) - "there is no vertical column in this, there is no
        // vertical column anywhere … supply, taxable, GST … all these are not vertical. So you
        // can show the vertical column in this. Only then you will know which is the invoice of
        // the vertical." The figure was already on every row (`vertical_name`, and the CSV export
        // has always carried it) and the Vertical filter is already beside Branch - the one thing
        // missing was the column itself, which is also what puts it in the Columns chooser.
        cols={['Invoice #', 'Date', 'Buyer', 'Phone & Actions', 'Supply', 'Taxable', 'GST', 'Total', 'Branch', 'Vertical', 'Status', 'Actions']}
        empty="No invoices yet — raise a GST tax invoice from an enrolment."
        rows={rows.map((r): Cell[] => [
          { node: <b className="mono">{r.invoice_no || 'Draft'}</b> },
          dt(r.invoice_date),
          { node: <div><b className="nm">{r.buyer_name}</b>{r.buyer_gstin ? <div className="sub mono">{r.buyer_gstin}</div> : null}</div> },
          // FB-2026-065 (re-opened 11 Dec 2026) — the number + call / copy / WhatsApp / Cloud chat.
          // The buyer's own number on the invoice first, then the enrolment's student / lead.
          { node: <PhoneActions phone={r.student_phone} whatsapp={r.student_whatsapp} onWaCloud={onWaCloud} />,
            sort: String(r.student_phone ?? '') },
          { b: [r.supply_type === 'inter' ? 'IGST' : 'CGST+SGST', r.supply_type === 'inter' ? 'b-amber' : 'b-cyan'] },
          { mono: fmtINR(r.taxable_minor) },
          { mono: fmtINR(Number(r.cgst_minor) + Number(r.sgst_minor) + Number(r.igst_minor)) },
          { mono: fmtINR(r.total_minor) },
          r.branch_name,
          // FB-2027-111 - beside its branch, because he reads them as one path (Branch > Vertical).
          r.vertical_name || '—',
          statusCell(r.status),
          {
            node: <RowBtns items={[
              ['eye', 'View', () => setDetail(Number(r.id))],
              ['doc', 'PDF', () => openPdf(`/invoices/${r.id}/pdf`)],
              ...(r.status === 'draft' && can('invoice.issue') ? [['check', 'Issue', () => void issue(r)] as [string, string, () => void]] : []),
              ...(r.status === 'issued' && can('invoice.issue') ? [['rupee', 'Mark paid', () => void markPaid(r)] as [string, string, () => void]] : []),
              ...(['issued', 'paid'].includes(r.status) && can('invoice.cancel') ? [['x', 'Cancel', () => void cancel(r)] as [string, string, () => void]] : []),
              ...(['draft', 'cancelled'].includes(r.status) && can('invoice.delete') ? [['trash', 'Delete', () => void del(r)] as [string, string, () => void]] : []),
            ]} />,
          },
        ])} />
      {create && <InvoiceCreateModal onClose={() => setCreate(false)} onSaved={() => { setCreate(false); after(); }} />}
      {detail != null && <InvoiceDetailModal id={detail} onClose={() => setDetail(null)} onChanged={after} />}
      {bulkModal}
    </>
  );
}

/* ==================================================================== */
/*  CREATE (from enrolment, or ad-hoc)                                   */
/* ==================================================================== */

export function InvoiceCreateModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const ref = useRef_();
  // Fee Invoice = the enrolment→payment flow (dev/140 item 2). Search the enrolment by
  // enrolment number / student name / phone (server-side q), then auto-pull its fields.
  const [esearch, setEsearch] = useState('');
  const enrolments = useFetch<any[]>(`/enrolments?status=active${esearch ? `&q=${encodeURIComponent(esearch)}` : ''}`, [esearch]);
  const [mode, setMode] = useState<'enrolment' | 'adhoc'>('enrolment');
  const [enrolment, setEnrolment] = useState('');
  const [branch, setBranch] = useState('');
  const [vertical, setVertical] = useState('');
  const [buyerName, setBuyerName] = useState('');
  const [buyerGstin, setBuyerGstin] = useState('');
  const [buyerAddress, setBuyerAddress] = useState('');
  const [posState, setPosState] = useState('');
  const [desc, setDesc] = useState('');
  const [hsn, setHsn] = useState('999293');
  const [amount, setAmount] = useState('');
  const [gst, setGst] = useState('18');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const list = enrolments.data ?? [];
  const chosen = list.find((e) => String(e.id) === enrolment);

  // client-side estimate (server re-computes authoritatively)
  const est = useMemo(() => {
    const taxable = mode === 'enrolment' && chosen && !amount ? Number(chosen.net_fee_minor) : (parseRupees(amount) ?? 0);
    const g = Number(gst) || 0;
    const tax = Math.round((taxable * g) / 100);
    return { taxable, tax, total: taxable + tax };
  }, [mode, chosen, amount, gst]);

  const save = async () => {
    setErr(''); setBusy(true);
    try {
      const items = (desc || amount)
        ? [{ description: desc || (chosen?.course_name ? `${chosen.course_name} — course fee` : 'Course fee'), hsn_sac: hsn || null, qty: 1, unit_price: amount || undefined, gst_pct: gst }]
        : undefined;
      const body: any = {
        buyer_name: buyerName || undefined, buyer_gstin: buyerGstin || undefined,
        buyer_address: buyerAddress || undefined, pos_state_id: posState ? Number(posState) : undefined,
        notes: notes || undefined,
        items,
      };
      if (mode === 'enrolment') {
        if (!enrolment) throw new Error('Choose the enrolment to invoice.');
        body.enrolment_id = Number(enrolment);
        // When the counsellor leaves the line blank, DON'T override items — the server auto-pulls the
        // enrolment's course-fee line AND (when set) the exam-fee line, so the invoice Total reconciles
        // to Net + Exam + Tax (dev/140 items 2 & 3). Only a custom description/amount sends a single line.
      } else {
        body.branch_id = Number(branch); body.vertical_id = Number(vertical);
        if (!branch || !vertical) throw new Error('Pick a branch and vertical.');
        if (!buyerName) throw new Error('Enter the buyer name.');
        if (!items) throw new Error('Add a line item (description + amount).');
      }
      const r = await api.post<any>('/invoices', body);
      toast(`Draft invoice created (${r.supply_type === 'inter' ? 'IGST' : 'CGST+SGST'}). Review, then Issue.`);
      onSaved();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="add-scrim">
      <div className="add-modal" style={{ maxWidth: 680 }}>
        <div className="ah"><h3><Ic k="rupee" />New Fee Invoice</h3><button className="ax" onClick={onClose} aria-label="Close"><Ic k="x" /></button></div>
        <div className="abody">
          <div className="seg" style={{ marginBottom: 12 }}>
            <button className={`seg-btn ${mode === 'enrolment' ? 'on' : ''}`} onClick={() => setMode('enrolment')}>From enrolment</button>
            <button className={`seg-btn ${mode === 'adhoc' ? 'on' : ''}`} onClick={() => setMode('adhoc')}>Ad-hoc</button>
          </div>
          <div className="form-grid">
            {mode === 'enrolment' ? (
              <div className="fld span2">
                <label htmlFor="i-enrq">Find enrolment <span className="star">*</span></label>
                <label className="fchip" style={{ marginBottom: 6 }}><Ic k="search" />
                  <input id="i-enrq" placeholder="Search by enrolment no / student name / phone" value={esearch}
                    onChange={(e) => setEsearch(e.target.value)}
                    style={{ background: 'none', border: 'none', outline: 'none', color: 'var(--text)', font: 'inherit', width: '100%' }} />
                </label>
                <select id="i-enr" className="ainp" value={enrolment} onChange={(e) => setEnrolment(e.target.value)}>
                  <option value="">— pick an enrolment —</option>
                  {list.map((e) => <option key={e.id} value={e.id}>{e.enrolment_no} · {e.lead_name}{e.course_name ? ` · ${e.course_name}` : ''} — total {fmtINR(Number(e.total_payable_minor ?? e.net_fee_minor))}</option>)}
                </select>
                {chosen ? (
                  <div className="card-lite" style={{ marginTop: 8 }}>
                    <div className="kv-grid">
                      <div><span className="kl">Student</span><span className="kvv">{chosen.lead_name}{chosen.lead_phone ? ` · ${chosen.lead_phone}` : ''}</span></div>
                      <div><span className="kl">Enrolment</span><span className="kvv mono">{chosen.enrolment_no}</span></div>
                      <div><span className="kl">Course</span><span className="kvv">{chosen.course_name ?? '—'}</span></div>
                      <div><span className="kl">Branch › Vertical</span><span className="kvv">{[chosen.branch_name, chosen.vertical_name].filter(Boolean).join(' › ') || '—'}</span></div>
                      <div><span className="kl">Fee plan</span><span className="kvv">{chosen.payment_plan ?? '—'}</span></div>
                      <div><span className="kl">Net (after discount)</span><span className="kvv mono">{fmtINR(chosen.net_fee_minor)}</span></div>
                      <div><span className="kl">Exam fee</span><span className="kvv mono">{fmtINR(chosen.exam_fee_minor ?? 0)}</span></div>
                      <div><span className="kl">Total payable</span><span className="kvv mono"><b>{fmtINR(Number(chosen.total_payable_minor ?? (Number(chosen.net_fee_minor) + Number(chosen.exam_fee_minor ?? 0))))}</b></span></div>
                      <div><span className="kl">Amount paid</span><span className="kvv mono">{fmtINR(chosen.paid_minor ?? 0)}</span></div>
                      <div><span className="kl">Balance</span><span className="kvv mono">{fmtINR(chosen.balance_minor ?? 0)}</span></div>
                    </div>
                    <div className="fhint" style={{ marginTop: 6 }}>Auto-pulled from the enrolment. The course-fee line{Number(chosen.exam_fee_minor ?? 0) > 0 ? ' and a separate exam-fee line' : ''} are added; GST is applied on top.</div>
                  </div>
                ) : <div className="fhint">Search, then pick an enrolment — the buyer, branch/vertical and fee lines are pulled from it.</div>}
              </div>
            ) : (
              <>
                <div className="fld"><label htmlFor="i-br">Branch <span className="star">*</span></label>
                  <select id="i-br" className="ainp" value={branch} onChange={(e) => setBranch(e.target.value)}><option value="">—</option>{(ref.branches ?? []).map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
                <div className="fld"><label htmlFor="i-vr">Vertical <span className="star">*</span></label>
                  <select id="i-vr" className="ainp" value={vertical} onChange={(e) => setVertical(e.target.value)}><option value="">—</option>{(ref.verticals ?? []).map((v: any) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></div>
                <div className="fld span2"><label htmlFor="i-bn">Buyer name <span className="star">*</span></label><input id="i-bn" className="ainp" value={buyerName} onChange={(e) => setBuyerName(e.target.value)} /></div>
              </>
            )}
            <div className="fld"><label htmlFor="i-bg">Buyer GSTIN</label><input id="i-bg" className="ainp" value={buyerGstin} onChange={(e) => setBuyerGstin(e.target.value)} placeholder="optional (B2B)" /></div>
            <div className="fld"><label htmlFor="i-pos">Place of supply (state)</label>
              <select id="i-pos" className="ainp" value={posState} onChange={(e) => setPosState(e.target.value)}>
                <option value="">Same as seller (intra-state)</option>
                {(ref.states ?? []).map((st: any) => <option key={st.id} value={st.id}>{st.name}</option>)}
              </select>
              <div className="fhint">A state different from the seller's makes it inter-state → IGST.</div>
            </div>
            <div className="fld span2"><label htmlFor="i-ba">Buyer address</label><input id="i-ba" className="ainp" value={buyerAddress} onChange={(e) => setBuyerAddress(e.target.value)} /></div>
            <div className="fld span2"><label htmlFor="i-de">Line description{mode === 'adhoc' ? <span className="star">*</span> : ''}</label><input id="i-de" className="ainp" value={desc} onChange={(e) => setDesc(e.target.value)} placeholder={chosen?.course_name ? `${chosen.course_name} — course fee` : 'e.g. IELTS course fee'} /></div>
            <div className="fld"><label htmlFor="i-hsn">HSN/SAC</label><input id="i-hsn" className="ainp" value={hsn} onChange={(e) => setHsn(e.target.value)} placeholder="999293" /></div>
            <div className="fld"><label htmlFor="i-am">Amount (₹){mode === 'adhoc' ? <span className="star">*</span> : ''}</label><input id="i-am" className="ainp" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={mode === 'enrolment' && chosen ? String((Number(chosen.net_fee_minor) / 100).toFixed(2)) : '0.00'} /><div className="fhint">Taxable value (GST is added on top).</div></div>
            <div className="fld"><label htmlFor="i-gst">GST %</label><input id="i-gst" className="ainp" value={gst} onChange={(e) => setGst(e.target.value)} placeholder="18" /></div>
            <div className="fld span2"><label htmlFor="i-nt">Notes</label><input id="i-nt" className="ainp" value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
          </div>
          <div className="notice" style={{ marginTop: 10 }}><Ic k="rupee" /><div>Estimated — taxable {fmtINR(est.taxable)} · GST {fmtINR(est.tax)} · <b>total {fmtINR(est.total)}</b>. The server re-computes the CGST/SGST or IGST split and round-off authoritatively.</div></div>
          {err ? <div className="notice err" style={{ marginTop: 10 }}><Ic k="bolt" /><div>{err}</div></div> : null}
        </div>
        <div className="af">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy} onClick={save}><Ic k="check" />{busy ? 'Saving…' : 'Create draft'}</button>
        </div>
      </div>
    </div>
  );
}

/* ==================================================================== */
/*  DETAIL                                                               */
/* ==================================================================== */

export function InvoiceDetailModal({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged: () => void }) {
  const { can } = useAuth();
  const { data, reload } = useFetch<any>(`/invoices/${id}`);
  const [busy, setBusy] = useState(false);
  const gi = data;
  const after = () => { reload(); onChanged(); };

  const act = async (fn: () => Promise<any>, ok: string) => {
    setBusy(true);
    try { await fn(); toast(ok); after(); } catch (e) { toast((e as Error).message, true); } finally { setBusy(false); }
  };

  return (
    <div className="add-scrim">
      <div className="add-modal" style={{ maxWidth: 760 }}>
        <div className="ah"><h3><Ic k="rupee" />Fee Invoice {gi?.invoice_no || '(draft)'}</h3><button className="ax" onClick={onClose} aria-label="Close"><Ic k="x" /></button></div>
        <div className="abody">
          {!gi ? <div className="fhint">Loading…</div> : (
            <>
              <div className="kv-grid">
                <div><span className="kl">Status</span><span className="kvv">{(STATUS_BADGE[gi.status]?.[0]) ?? gi.status}</span></div>
                <div><span className="kl">Date</span><span className="kvv">{dt(gi.invoice_date)}</span></div>
                <div><span className="kl">Supply</span><span className="kvv">{gi.supply_type === 'inter' ? 'Inter-state (IGST)' : 'Intra-state (CGST+SGST)'}</span></div>
                <div><span className="kl">Place of supply</span><span className="kvv">{gi.pos_state_name || '—'}{gi.pos_state_code ? ` (${gi.pos_state_code})` : ''}</span></div>
              </div>
              <div className="split2" style={{ marginTop: 12 }}>
                <div className="card-lite">
                  <b>Seller</b>
                  <div className="fhint">{gi.seller_legal_name || gi.branch_name}</div>
                  <div className="fhint mono">GSTIN {gi.seller_gstin || '— (set on the branch)'}</div>
                  <div className="fhint">{gi.seller_state_name || ''}</div>
                </div>
                <div className="card-lite">
                  <b>Buyer</b>
                  <div className="fhint">{gi.buyer_name}</div>
                  <div className="fhint mono">{gi.buyer_gstin ? `GSTIN ${gi.buyer_gstin}` : 'Unregistered (B2C)'}</div>
                  <div className="fhint">{gi.buyer_address || ''}</div>
                </div>
              </div>
              <TableCard title="Line items" icon="list"
                cols={['#', 'Description', 'HSN/SAC', 'Qty', 'Taxable', 'GST %', gi.supply_type === 'inter' ? 'IGST' : 'CGST', gi.supply_type === 'inter' ? '' : 'SGST', 'Total'].filter(Boolean) as string[]}
                empty="No lines"
                rows={(gi.items ?? []).map((it: any): Cell[] => ([
                  String(it.line_no),
                  it.description,
                  it.hsn_sac || '—',
                  String(it.qty),
                  { mono: fmtINR(it.taxable_minor) },
                  `${Number(it.gst_pct)}%`,
                  { mono: fmtINR(gi.supply_type === 'inter' ? it.igst_minor : it.cgst_minor) },
                  ...(gi.supply_type === 'inter' ? [] : [{ mono: fmtINR(it.sgst_minor) } as Cell]),
                  { mono: fmtINR(it.total_minor) },
                ]))} />
              <div className="totals-box" style={{ marginTop: 10 }}>
                <div><span>Taxable value</span><b>{fmtINR(gi.taxable_minor)}</b></div>
                {gi.supply_type === 'inter'
                  ? <div><span>IGST</span><b>{fmtINR(gi.igst_minor)}</b></div>
                  : <><div><span>CGST</span><b>{fmtINR(gi.cgst_minor)}</b></div><div><span>SGST</span><b>{fmtINR(gi.sgst_minor)}</b></div></>}
                {Number(gi.round_off_minor) !== 0 ? <div><span>Round off</span><b>{fmtINR(gi.round_off_minor)}</b></div> : null}
                <div className="grand"><span>Grand total</span><b>{fmtINR(gi.total_minor)}</b></div>
              </div>
              {gi.amount_in_words ? <div className="fhint" style={{ marginTop: 8 }}><b>Amount in words:</b> {gi.amount_in_words}</div> : null}
            </>
          )}
        </div>
        <div className="af">
          <button className="btn ghost" onClick={() => openPdf(`/invoices/${id}/pdf`)}><Ic k="doc" />PDF</button>
          {gi?.status === 'draft' && can('invoice.issue') ? <button className="btn primary" disabled={busy} onClick={() => act(() => api.post(`/invoices/${id}/issue`), 'Invoice issued')}><Ic k="check" />Issue</button> : null}
          {gi?.status === 'issued' && can('invoice.issue') ? <button className="btn" disabled={busy} onClick={() => act(() => api.post(`/invoices/${id}/mark-paid`), 'Marked paid')}><Ic k="rupee" />Mark paid</button> : null}
          {['issued', 'paid'].includes(gi?.status) && can('invoice.cancel') ? <button className="btn danger" disabled={busy} onClick={async () => { const reason = await askText('Cancel reason:'); if (reason != null) act(() => api.post(`/invoices/${id}/cancel`, { reason }), 'Cancelled'); }}><Ic k="x" />Cancel</button> : null}
        </div>
      </div>
    </div>
  );
}

/* ==================================================================== */
/*  FINANCE DASHBOARD                                                    */
/* ==================================================================== */

/** The ageing buckets that mean "past its due date" — everything except `not_due`
 *  (api dues.service.ts BUCKETS). The Overdue Fee card opens Fee Management on these. */
export const OVERDUE_BUCKETS = 'b_0_30,b_31_60,b_61_90,b_90_plus';

export function FinanceDashboard() {
  const { scope: gScope } = useScope();
  const ref = useRef_();
  // FB-2026-031 — every card opens its own list. `go` comes from the Shell through the screen
  // context; the component still renders bare in a unit test (no provider), so it is optional.
  const screen = useContext(ScreenCtx);
  const go = screen?.go ?? (() => {});
  // FB-2026-031 — the dashboard is "Financial overview · Selected period", so it OPENS on a
  // period (this month) instead of all time: the period cards (collection, fresh, business,
  // invoices, receipts, GST, refunds) are only meaningful against one. A card that navigated
  // here with a window in the URL wins, and "All time" is still one click away.
  const [range, setRange] = useState<{ from?: string; to?: string }>(() => {
    const nav = navRange();
    return nav.from || nav.to ? nav : presetRange('month');
  });
  // Multi-select finance filters (client crm25aug). Branch/Vertical seed from the global scope so
  // the dashboard opens honouring the top-bar scope; all selections rebuild the querystring below.
  const [fBranches, setFBranches] = useState<number[]>(gScope.branches ?? []);
  const [fVerticals, setFVerticals] = useState<number[]>(gScope.verticals ?? []);
  const [fCounsellors, setFCounsellors] = useState<number[]>([]);
  const [fCourses, setFCourses] = useState<number[]>([]);
  const [fTrainers, setFTrainers] = useState<number[]>([]);
  const [fStatuses, setFStatuses] = useState<string[]>([]);
  const [fModes, setFModes] = useState<string[]>([]);
  // Trainer options = Trainer-role users only (server-scoped), same source the Batches filter uses.
  const trainerFetch = useFetch<any[]>(`/users?role=Trainer`, []);

  const qs = new URLSearchParams();
  if (range.from) qs.set('from', range.from);
  if (range.to) qs.set('to', range.to);
  if (fBranches.length) qs.set('branch_ids', fBranches.join(','));
  if (fVerticals.length) qs.set('vertical_ids', fVerticals.join(','));
  if (fCounsellors.length) qs.set('counsellor_ids', fCounsellors.join(','));
  if (fCourses.length) qs.set('course_ids', fCourses.join(','));
  if (fTrainers.length) qs.set('trainer_ids', fTrainers.join(','));
  if (fStatuses.length) qs.set('statuses', fStatuses.join(','));
  if (fModes.length) qs.set('payment_modes', fModes.join(','));
  const rangeKey = `${qs.toString()}`;
  const { data } = useFetch<any>(`/finance/dashboard?${qs.toString()}`, [rangeKey]);
  const k = data?.kpis;
  const pct = (v: unknown) => `${(Number(v) || 0).toFixed(1)}%`;
  // Phase 3 Batch 2 — the dues/ageing feeds this dashboard from the Fee Dues service (IST buckets).
  const dues = useFetch<any>(`/fee-dues/summary?${(function(){const p=new URLSearchParams();if(fBranches.length)p.set('branch_ids',fBranches.join(','));if(fVerticals.length)p.set('vertical_ids',fVerticals.join(','));return p.toString();})()}`, [rangeKey]);
  const du = dues.data;

  // FB-2026-031 — the window every card carries into the list it opens, the header's period
  // caption, and the "All Branches" chip from his image.
  const win = { from: range.from, to: range.to };
  const preset = matchPreset(range);
  const periodLabel = preset === 'custom'
    ? `${range.from ? fmtDMYIST(range.from) : 'the beginning'} → ${range.to ? fmtDMYIST(range.to) : 'today'}`
    : (DR_PRESETS.find((p) => p.key === preset)?.label ?? 'All time');
  const branchNames = (ref.branches ?? []).filter((b: any) => fBranches.includes(Number(b.id))).map((b: any) => b.name);
  const branchChip = !branchNames.length ? 'All Branches'
    : branchNames.length <= 2 ? branchNames.join(' · ') : `${branchNames.length} branches`;

  const MODE_LABELS: Record<string, string> = { cash: 'Cash', upi: 'UPI', card: 'Card', cheque: 'Cheque', online: 'Online' };
  const modeTotal = (data?.by_mode ?? []).reduce((a: number, m: any) => a + m.total_minor, 0);
  const hbar = (rowsIn: any[], color: string) => {
    const max = Math.max(1, ...rowsIn.map((r) => r.total_minor));
    return rowsIn.map((r) => ({ label: r.label, val: fmtINR(r.total_minor), pct: Math.round((r.total_minor * 100) / max), color }));
  };

  return (
    <>
      <div className="filters" style={{ marginBottom: 12 }}>
        <FilterMulti label="Branch" icon="branch" value={fBranches} options={(ref.branches ?? []) as any} onChange={setFBranches} />
        <FilterMulti label="Vertical" icon="ops" value={fVerticals} options={(ref.verticals ?? []) as any} onChange={setFVerticals} />
        <FilterMulti label="Counsellor" icon="users" value={fCounsellors} options={selectableUsers(ref.users ?? []) as any} onChange={setFCounsellors} />
        <FilterMulti label="Course" icon="grid" value={fCourses} options={(ref.courses ?? []) as any} onChange={setFCourses} />
        <FilterMulti label="Trainer" icon="users" value={fTrainers} options={selectableUsers(trainerFetch.data ?? []) as any} onChange={setFTrainers} />
        <EnumMulti label="Status" icon="shield" value={fStatuses} options={asOpts([['active', 'Active'], ['pending_approval', 'Pending approval'], ['cancelled', 'Cancelled']]) as any} onChange={setFStatuses} />
        <EnumMulti label="Payment Mode" icon="rupee" value={fModes} options={asOpts([['cash', 'Cash'], ['upi', 'UPI'], ['card', 'Card'], ['netbanking', 'Net banking'], ['cheque', 'Cheque'], ['online', 'Online']]) as any} onChange={setFModes} />
        <DateRange value={range} onChange={setRange} idPrefix="fin-dr" />
      </div>
      {/* FB-2026-031 — the client's own card order and grouping, with the period and the
          branch chip in the header, a description under every number, and every card opening
          the list behind it ("all card must be clickable to filter their respective data"). */}
      <div className="fin-head">
        <div>
          <div className="fin-title">Finance Dashboard</div>
          <div className="fin-when">Financial overview · {periodLabel}</div>
        </div>
        <span className="bdg b-indigo" data-testid="fin-branch-chip">{branchChip}</span>
      </div>
      <Kpis cols={4} items={[
        { lab: 'Total Collection', val: k ? fmtINR(k.total_collection_minor) : '—', ic: 'rupee', tag: 'Primary',
          hint: 'Total amount received from all payment transactions during the selected period.',
          onClick: () => go('finance', 'reports', win), navLabel: 'Total Collection. Open the Collection Report for this period' },
        { lab: 'Total Fee Collected', val: k ? fmtINR(k.fee_collected_minor) : '—', ic: 'doc',
          hint: 'Fee received against the invoices and instalments of students already enrolled.',
          onClick: () => go('finance', 'collection', win), navLabel: 'Total Fee Collected. Open Fee Receipts for this period' },
        { lab: 'Fresh Collection', val: k ? fmtINR(k.fresh_collection_minor) : '—', ic: 'rupee',
          hint: 'New business collection received from fresh admissions and new enrolments (their first payment).',
          onClick: () => go('perf', 'closure', win), navLabel: 'Fresh Collection. Open the admissions behind it' },
        { lab: 'Collection Rate', val: k ? pct(k.collection_rate_pct) : '—', ic: 'check',
          hint: 'Percentage of total fee demand collected against the amount due.',
          onClick: () => go('finance', 'dues'), navLabel: 'Collection Rate. Open Fee Management' },
      ]} />

      <div className="fin-sec">Revenue &amp; Business</div>
      <Kpis cols={2} items={[
        { lab: 'Total Business Generated', val: k ? fmtINR(k.business_generated_minor) : '—', ic: 'target',
          hint: 'Value of the new admissions and enrolments approved during the selected period.',
          onClick: () => go('perf', 'closure', win), navLabel: 'Total Business Generated. Open the enrolments behind it' },
        { lab: 'Total Revenue', val: k ? fmtINR(k.total_revenue_minor) : '—', ic: 'rupee',
          hint: 'Fresh collection and fee collection together, counted once — the money actually received.',
          onClick: () => go('finance', 'revenue', win), navLabel: 'Total Revenue. Open the Revenue report' },
      ]} />

      <div className="fin-sec">Outstanding &amp; Receivables</div>
      <Kpis cols={2} items={[
        { lab: 'Total Fee to be Collected', val: k ? fmtINR(k.total_unpaid_minor) : '—', ic: 'clock',
          hint: 'Outstanding fee still pending collection on every active enrolment.',
          onClick: () => go('finance', 'dues'), navLabel: 'Total Fee to be Collected. Open Fee Management' },
        { lab: 'Overdue Fee', val: k ? fmtINR(k.overdue_fee_minor) : '—', ic: 'clock',
          hint: 'Unpaid fee that has already crossed its scheduled due date.',
          onClick: () => go('finance', 'dues', { bucket: OVERDUE_BUCKETS }),
          navLabel: 'Overdue Fee. Open Fee Management filtered to the overdue buckets' },
      ]} />

      <div className="fin-sec">Financial Transactions</div>
      <Kpis cols={4} items={[
        { lab: 'Total Invoice', val: String(k?.invoices_in_range ?? 0), ic: 'doc',
          hint: 'Fee invoices generated during the selected period.',
          onClick: () => go('finance', 'invoices', win), navLabel: 'Total Invoice. Open Fee Invoices for this period' },
        { lab: 'Total Receipts', val: String(k?.receipts_in_range ?? 0), ic: 'doc',
          hint: 'Payment receipts generated against the payments received.',
          onClick: () => go('finance', 'collection', win), navLabel: 'Total Receipts. Open Fee Receipts for this period' },
        { lab: 'GST Collected', val: k ? fmtINR(k.gst_collected_minor) : '—', ic: 'rupee',
          hint: 'GST collected through taxable invoices during the selected period.',
          onClick: () => go('finance', 'invoices', win), navLabel: 'GST Collected. Open Fee Invoices for this period' },
        { lab: 'Total Refund', val: k ? fmtINR(k.refunds_in_range_minor) : '—', ic: 'rupee',
          hint: 'Refunded to students against approved refunds during the selected period.',
          onClick: () => go('finance', 'refunds', win), navLabel: 'Total Refund. Open Refunds for this period' },
      ]} />
      <div className="split2">
        <HBars title="Collection by vertical" rows={hbar(data?.by_vertical ?? [], 'var(--indigo)')} empty="No collections in range" />
        <HBars title="Collection by branch" rows={hbar(data?.by_branch ?? [], 'var(--cyan)')} empty="No collections in range" />
      </div>
      <div className="split2">
        <HBars title="Collection by course" rows={hbar(data?.by_course ?? [], 'var(--green)')} empty="No collections in range" />
        <HBars title="Collection by mode"
          rows={(data?.by_mode ?? []).map((m: any) => ({ label: `${MODE_LABELS[m.mode] ?? m.mode} — ${m.n}`, val: fmtINR(m.total_minor), pct: modeTotal > 0 ? Math.round((m.total_minor * 100) / modeTotal) : 0, color: 'var(--amber)' }))}
          empty="No collections in range" />
      </div>
      {/* FB-2026-059 (client, 9 Dec 2026) — "finance and dashboard, recent receipt, SERIAL NUMBER,
          CHECKBOX … top dues, serial number, checkbox, serial number, fix here." A listKey is what
          makes a TableCard a main list: it brings the # column, the row checkbox and the Columns
          chooser every other list already has. */}
      <TableCard title="Recent receipts" icon="rupee" listKey="fin-recent-receipts"
        cols={['Receipt', 'Student', 'Enrolment', 'Paid Amount', 'Mode', 'Received', 'Branch']}
        empty="No receipts yet"
        rows={(data?.recent_receipts ?? []).map((r: any): Cell[] => [
          { node: <b className="mono">{r.receipt_no}</b> }, r.lead_name, { mono: r.enrolment_no },
          { mono: fmtINR(r.amount_minor) }, { b: [String(r.mode).toUpperCase(), 'b-indigo'] }, dt(r.received_at), r.branch_name,
        ])} />
      {du ? (
        <div className="split2">
          <HBars title="Dues ageing (IST)"
            rows={(du.by_bucket ?? []).map((b: any) => ({
              label: `${b.label} — ${b.n}`, val: fmtINR(b.total_minor),
              pct: du.outstanding_minor > 0 ? Math.round((b.total_minor * 100) / du.outstanding_minor) : 0,
              color: b.bucket === 'not_due' ? 'var(--indigo)' : (b.bucket === 'b_61_90' || b.bucket === 'b_90_plus') ? 'var(--rose)' : 'var(--amber)',
            }))} empty="No outstanding dues" />
          <HBars title="Dues by branch" rows={hbar(du.by_branch ?? [], 'var(--rose)')} empty="No dues" />
        </div>
      ) : null}
      {/* FB-2026-059 — the same # column and row checkbox on Top dues. */}
      <TableCard title="Top dues" icon="clock" listKey="fin-top-dues"
        cols={['Enrolment', 'Student', 'Course', 'Net fee', 'Paid', 'Balance']}
        empty="No outstanding dues"
        rows={(data?.top_dues ?? []).map((r: any): Cell[] => [
          { mono: r.enrolment_no }, r.lead_name, r.course_name ?? '—',
          { mono: fmtINR(r.net_fee_minor) }, { mono: fmtINR(r.paid_minor) }, { mono: fmtINR(r.balance_minor) },
        ])} />
    </>
  );
}
