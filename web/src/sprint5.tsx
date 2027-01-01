/**
 * SPRINT 5 — CONVERSION & MONEY-LITE.
 *
 * Performance & Conversion › Quotations · Sale Closure · Monthly Targets ·
 * Counsellor Performance, and Finance & Collections › Fee Collection (LITE).
 *
 * Every screen reuses the prototype's existing blocks (card, tbl, add-modal, form-grid,
 * kpi-strip, hbars) — no new visual language, per the project's design rule.
 *
 * WHAT THESE SCREENS DELIBERATELY DO NOT DO (Phase 3, and they SAY so on the face of the
 * screen rather than leaving the client to discover it):
 *   · no GST tax invoice — a quotation shows tax as a number, that is all;
 *   · no Razorpay capture — an "online" payment is one the client reconciled by hand;
 *   · no dues/ageing, no installment schedule, no refunds.
 */
import { useContext, useEffect, useMemo, useState } from 'react';
import { DonutChart, LineChart } from './charts';
import { CustomCourseName, CustomCourseOption, coursePayload, isCustomCourse, realCourseId } from './customcourse';
import { api, getToken } from './api';
import { useAuth } from './auth';
import { Ic } from './icons';
import { Cell, HBars, Kpis, TableCard } from './renderer';
import { toast, useFetch, useRef_, selectableUsers } from './refdata';
import { LeadLookup, MasterQuickAdd } from './forms';
import {
  DiscountType, LineDraft, computeTotals, fmtINR, minorToInput, parseRupees,
} from './money';
import { CONVERSION_LABEL_COUNSELLOR } from './metrics';
import { DateRange, fmtDateTimeIST, presetRange, istDay, navRange, navList } from './daterange';
import { RowMenu, RowMenuItem } from './rowactions';
import { EnrolLevelPicker, FeeConfigFields, FilterMulti, LevelSelection, ScreenCtx, feePlanBody, useFeeConfig, useWaCloudChat } from './dyn';
import { PhoneActions } from './contactactions';
import { EnrolmentActions, FeeCards, PAYMENT_STATUSES, ReversePaymentModal, enrolmentCells, enrolmentColumns } from './enrolmentfees';
import { useScope } from './scope';
import { askConfirm, askText } from './askdialog';
import { BulkBar, ListActions, downloadObjectsCsv, useBulkDelete, useTableSelect } from './listtools';

/* ==================================================================== */
/*  shared bits                                                          */
/* ==================================================================== */

/** A blank line inside a confirm-dialog message. */
const NUM_NL2 = '\n\n';

const RowBtns = ({ items }: { items: Array<[string, string, () => void]> }) => (
  <div className="rowacts">
    {items.map(([icon, title, fn]) => (
      <button className="icon-btn sm" key={title} title={title}
        onClick={(e) => { e.stopPropagation(); fn(); }}>
        <Ic k={icon} />
      </button>
    ))}
  </div>
);

const badge = (k: string): Cell => {
  const map: Record<string, [string, string]> = {
    draft: ['Draft', 'b-gray'], sent: ['Sent', 'b-indigo'], accepted: ['Accepted', 'b-green'],
    rejected: ['Rejected', 'b-rose'], expired: ['Expired', 'b-amber'],
    active: ['Active', 'b-green'], pending_approval: ['Awaiting approval', 'b-amber'],
    cancelled: ['Cancelled', 'b-gray'], pending: ['Pending', 'b-amber'], approved: ['Approved', 'b-green'],
  };
  const [label, cls] = map[k] ?? [k, 'b-gray'];
  return { b: [label, cls] };
};

const dt = (v: unknown) => (v ? new Date(String(v)).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

/** Open a PDF the API streams. The route is permission-guarded server-side. */
async function openPdf(path: string) {
  try {
    const res = await fetch(`/api${path}`, { headers: { Authorization: `Bearer ${getToken()}` } });
    if (!res.ok) throw new Error(`Could not open the PDF (${res.status}).`);
    const url = URL.createObjectURL(await res.blob());
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (e: any) { toast(e.message, true); }
}

/** Print a PDF the API streams: fetch the authed blob, open it, and ask the browser to print. */
async function printPdf(path: string) {
  try {
    const res = await fetch(`/api${path}`, { headers: { Authorization: `Bearer ${getToken()}` } });
    if (!res.ok) throw new Error(`Could not open the PDF (${res.status}).`);
    const url = URL.createObjectURL(await res.blob());
    const w = window.open(url, '_blank', 'noopener');
    if (w) { try { w.addEventListener('load', () => { try { w.print(); } catch { /* pop-up print blocked */ } }); } catch { /* noop */ } }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (e: any) { toast(e.message, true); }
}

/**
 * dev/116 — the full receipt action set, shared by the Fee Receipt Records list AND the
 * Fee Management (dues) list. `r` must carry: id, receipt_no, enrolment_id, and (for the
 * invoice-aware labels) invoice_id / invoice_status / approval_status when the list provides
 * them. Each action wires an existing capability and DEGRADES CLEANLY.
 */
export function receiptActionItems(r: any, opts: {
  can: (p: string) => boolean;
  onPreview?: () => void;
  onEditPayment?: () => void;
  /** client 4 Sep — a posted payment is REVERSED (reason + approval), never deleted */
  onReverse?: () => void;
  onChanged?: () => void;
}): Array<RowMenuItem | false> {
  if (r.reversal_status === 'reversed') {
    return [{ label: 'Download PDF', icon: 'doc', onClick: () => openPdf(`/fees/receipts/${r.id}/pdf`) }];
  }
  const decideReversal = async (approve: boolean) => {
    try {
      if (approve) await api.post(`/fees/receipts/${r.id}/reverse/approve`, {});
      else {
        const remarks = await askText('Why is this reversal rejected?') ?? '';
        if (!remarks.trim()) return;
        await api.post(`/fees/receipts/${r.id}/reverse/reject`, { remarks });
      }
      toast(approve ? `Payment ${r.receipt_no} reversed.` : 'Reversal request rejected — the payment stands.');
      opts.onChanged?.();
    } catch (e: any) { toast(e.message, true); }
  };
  const genInvoice = async () => {
    try {
      const res = await api.post<any>('/invoices/generate', { receipt_id: r.id });
      if (res?.existing) toast(`Invoice ${res.invoice_no ?? ''} already exists — opening.`);
      else if (res?.issued) toast(`Invoice ${res.invoice_no} generated.`);
      else toast('Draft invoice created — set the vertical GSTIN to issue it.');
      openPdf(`/invoices/${res.id}/pdf`);
      opts.onChanged?.();
    } catch (e: any) { toast(e.message, true); }
  };
  const emailRec = async () => {
    try {
      const res = await api.post<any>(`/fees/receipts/${r.id}/email`);
      if (res?.skipped === 'no_email') toast('The student has no email address on file.', true);
      else if (res?.configured) toast('Receipt emailed to the student.');
      else toast('Email is not configured — the attempt was logged, no email was sent.');
    } catch (e: any) { toast(e.message, true); }
  };
  const waRec = async () => {
    try {
      const res = await api.post<any>(`/fees/receipts/${r.id}/whatsapp`);
      if (res?.skipped === 'no_phone') toast('The student has no phone number on file.', true);
      else if (res?.configured) toast('Receipt sent on WhatsApp.');
      else toast('WhatsApp is not configured — the attempt was logged, nothing was sent.');
    } catch (e: any) { toast(e.message, true); }
  };
  const sendApproval = async () => {
    try { await api.post(`/fees/receipts/${r.id}/submit-approval`); toast('Receipt sent for approval.'); opts.onChanged?.(); }
    catch (e: any) { toast(e.message, true); }
  };
  const approveRec = async () => {
    try { await api.post(`/fees/receipts/${r.id}/approve`); toast('Receipt approved.'); opts.onChanged?.(); }
    catch (e: any) { toast(e.message, true); }
  };
  const rejectRec = async () => {
    const remarks = await askText('Reason for sending this receipt back?') ?? '';
    if (!remarks.trim()) return;
    try { await api.post(`/fees/receipts/${r.id}/reject`, { remarks }); toast('Receipt sent back.'); opts.onChanged?.(); }
    catch (e: any) { toast(e.message, true); }
  };
  const cancelInvoice = async () => {
    if (!r.invoice_id) { toast('No invoice yet — generate one first.', true); return; }
    if (r.invoice_status === 'draft') {
      if (!await askConfirm('Delete the draft invoice?')) return;
      try { await api.del(`/invoices/${r.invoice_id}`); toast('Draft invoice deleted.'); opts.onChanged?.(); }
      catch (e: any) { toast(e.message, true); }
      return;
    }
    const reason = await askText('Reason for cancelling this GST invoice?') ?? '';
    try { await api.post(`/invoices/${r.invoice_id}/cancel`, { reason }); toast('Invoice cancelled (voided).'); opts.onChanged?.(); }
    catch (e: any) { toast(e.message, true); }
  };

  const pending = r.approval_status === 'pending_approval';
  const hasInvoice = !!r.invoice_id && r.invoice_status && r.invoice_status !== 'cancelled';
  return [
    opts.onPreview ? { label: 'Preview', icon: 'eye', onClick: opts.onPreview } : false,
    { label: hasInvoice ? 'Open invoice' : 'Generate invoice', icon: 'finance', onClick: () => void genInvoice() },
    { label: 'Download PDF', icon: 'doc', onClick: () => openPdf(`/fees/receipts/${r.id}/pdf`) },
    { label: 'Print', icon: 'print', onClick: () => printPdf(`/fees/receipts/${r.id}/pdf`) },
    'divider' as const,
    { label: 'Email', icon: 'mail', onClick: () => void emailRec() },
    { label: 'WhatsApp', icon: 'wa', onClick: () => void waRec() },
    'divider' as const,
    pending && opts.can('enrolment.approve') ? { label: 'Approve', icon: 'check', onClick: () => void approveRec() } : false,
    pending && opts.can('enrolment.approve') ? { label: 'Reject (send back)', icon: 'ban', danger: true, onClick: () => void rejectRec() } : false,
    !pending && opts.can('fee.collect') ? { label: 'Send for approval', icon: 'send', onClick: () => void sendApproval() } : false,
    hasInvoice ? { label: 'Cancel invoice', icon: 'ban', danger: true, onClick: () => void cancelInvoice() } : false,
    'divider' as const,
    opts.onEditPayment && opts.can('fee.collect') ? { label: 'Edit reference / note', icon: 'pencil', onClick: opts.onEditPayment } : false,
    r.reversal_status === 'requested' && opts.can('fee.reverse') ? { label: 'Approve reversal', icon: 'check', onClick: () => void decideReversal(true) } : false,
    r.reversal_status === 'requested' && opts.can('fee.reverse') ? { label: 'Reject reversal', icon: 'x', onClick: () => void decideReversal(false) } : false,
    r.reversal_status !== 'requested' && opts.onReverse && opts.can('fee.collect') ? { label: 'Reverse payment', icon: 'ban', danger: true, onClick: opts.onReverse } : false,
  ];
}

/** The amber note that keeps a Phase-1 screen honest about a Phase-3 gap. */
const PhaseNote = ({ children }: { children: React.ReactNode }) => (
  <div className="notice" style={{ marginBottom: 12 }}>
    <Ic k="bolt" /><div>{children}</div>
  </div>
);

/* ==================================================================== */
/*  QUOTATIONS                                                           */
/* ==================================================================== */

interface Quote {
  id: number; quote_no: string; version: number; status: string; valid_until: string | null;
  subtotal_minor: number; discount_minor: number; tax_minor: number; total_minor: number;
  created_at: string; lead_id: number; lead_name: string; lead_phone: string;
  branch_name: string; vertical_name: string; owner_name: string | null;
  course_names: string | null; item_count: number;
}

const emptyLine = (): LineDraft => ({
  course_id: null, description: '', qty: '1', unit_price: '',
  discount_type: 'amount', discount_value: '', tax_pct: '',
});

/**
 * A quotation form is opened in one of three modes. DEF-S16-01 existed because only two
 * of them had a door: `revise` was implemented end-to-end in the API and never rendered.
 */
export type QuoteMode = 'create' | 'edit' | 'revise';

/**
 * THE QUOTATION BUILDER.
 *
 * The totals under the lines are computed by `money.ts`, which mirrors the API's rules
 * exactly — and the API recomputes everything anyway, so a drift here can only ever show
 * a preview that the save corrects. `money.test.ts` pins both to the same example.
 */
export function QuotationModal({ initial, leadId, mode = 'edit', onClose, onSaved }: {
  initial?: any; leadId?: number; mode?: QuoteMode; onClose: () => void; onSaved?: () => void;
}) {
  const revising = mode === 'revise';
  const ref = useRef_();
  const [lead, setLead] = useState<number | undefined>(initial?.lead_id ?? leadId);
  const [leadLabel, setLeadLabel] = useState<string>(initial?.lead_name ?? '');
  const [validUntil, setValidUntil] = useState<string>(initial?.valid_until ? String(initial.valid_until).slice(0, 10) : '');
  const [notes, setNotes] = useState<string>(initial?.notes ?? '');
  const [terms, setTerms] = useState<string>(initial?.terms ?? '');
  // 27aug Batch C item 8 — Quotation follows Branch>Vertical (from lead) > Course > Course Level
  // (if available) > Payment plan, matching the Sales Closer / enrolment flow.
  const qMeta = useFetch<any>('/enrolments/meta');
  const [plan, setPlan] = useState<string>(initial?.payment_plan ?? '');
  const [levelCache, setLevelCache] = useState<Record<string, any[]>>({});
  const loadLevels = (cid: string) => {
    if (!cid || levelCache[cid]) return;
    api.get<any[]>(`/courses/${cid}/levels`).then((rows) => setLevelCache((m) => ({ ...m, [cid]: rows ?? [] }))).catch(() => setLevelCache((m) => ({ ...m, [cid]: [] })));
  };
  const [lines, setLines] = useState<LineDraft[]>(
    initial?.items?.length
      ? initial.items.map((i: any) => ({
        course_id: i.course_id ?? null, description: i.description, qty: String(i.qty),
        unit_price: minorToInput(i.unit_price_minor),
        discount_type: i.discount_type as DiscountType,
        discount_value: i.discount_type === 'percent' ? String(Number(i.discount_value)) : minorToInput(i.discount_minor),
        tax_pct: Number(i.tax_pct) ? String(Number(i.tax_pct)) : '',
      }))
      : [emptyLine()],
  );
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  // Item 8 — preload course levels for any pre-filled lines so the Level picker shows on edit/revise.
  useEffect(() => { for (const l of lines) if (l.course_id) loadLevels(String(l.course_id)); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const totals = useMemo(() => computeTotals(lines), [lines]);
  const setLine = (i: number, patch: Partial<LineDraft>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  /** Picking a course fills the description and the rate from the Course master — the
   *  same `meta.fee` the lead sheet's fee auto-fetch reads. Both stay editable: a
   *  quotation that cannot deviate from the list price is not a quotation. */
  const pickCourse = (i: number, courseId: string) => {
    const c = ref.courses.find((x) => String(x.id) === courseId);
    const fee = (c?.meta as any)?.fee;
    if (courseId) loadLevels(courseId);
    setLine(i, {
      course_id: courseId ? Number(courseId) : null,
      description: c?.name ?? lines[i].description,
      unit_price: fee !== undefined && fee !== null && fee !== '' ? String(fee) : lines[i].unit_price,
    });
  };
  // Item 8 — picking a Course Level sets the line rate to the level fee and tags the description.
  const pickLevel = (i: number, levelId: string) => {
    const cid = String(lines[i].course_id ?? '');
    const lv = (levelCache[cid] ?? []).find((x: any) => String(x.id) === levelId);
    const baseName = (ref.courses.find((x) => String(x.id) === cid)?.name) ?? lines[i].description;
    if (lv) setLine(i, { unit_price: minorToInput(Number(lv.fee_minor ?? 0)), description: `${baseName} — ${lv.label || lv.code}` });
    else setLine(i, { description: baseName });
  };

  const save = async () => {
    setErr(''); setBusy(true);
    try {
      const body = {
        lead_id: lead,
        valid_until: validUntil || null,
        payment_plan: plan || null,
        notes: notes || null,
        terms: terms || null,
        items: lines.map((l) => ({
          course_id: l.course_id ?? null,
          description: l.description,
          qty: Number(l.qty || 1),
          unit_price: l.unit_price || '0',
          discount_type: l.discount_type,
          discount_value: l.discount_value || '0',
          tax_pct: l.tax_pct || '0',
        })),
      };
      /**
       * DEF-S16-01. Three verbs, one form — because a revision IS the quotation form,
       * with the parent's numbers already in it. The API decides what each one means:
       *   revise -> POST /revise  : a NEW version; v1 survives byte-identically.
       *   edit   -> PATCH /:id    : drafts only; the API refuses a sent quote.
       *   create -> POST          : a new quotation, a new number.
       * `lead_id` is deliberately NOT sent when revising — `revise()` inherits the
       * parent's lead and path and never re-derives them from a client payload, so a
       * revision cannot be moved to a different customer.
       */
      const r = revising
        ? await api.post(`/quotations/${initial.id}/revise`, { ...body, lead_id: undefined })
        : initial?.id
          ? await api.patch(`/quotations/${initial.id}`, body)
          : await api.post('/quotations', body);
      toast(revising
        ? `Revision ${(r as any)?.quote_no ?? ''} created as a draft`
        : initial?.id ? 'Quotation updated' : `Quotation ${(r as any)?.quote_no ?? ''} created`);
      onSaved?.(); onClose();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="add-scrim">
      <div className="add-modal" style={{ maxWidth: 940 }}>
        <div className="ah">
          <h3>
            <Ic k={revising ? 'refresh' : initial?.id ? 'pencil' : 'plus'} />
            {revising ? `Revise ${initial.quote_no}` : initial?.id ? `Edit ${initial.quote_no}` : 'New quotation'}
          </h3>
          <button className="ax" onClick={onClose} aria-label="Close"><Ic k="x" /></button>
        </div>
        <div className="abody">
          <div className="form-grid">
            <div className="fld span2">
              <label htmlFor="q-lead">Lead <span className="star">*</span></label>
              {revising
                ? <input id="q-lead" className="ainp" value={leadLabel} readOnly disabled />
                : <LeadLookup inputId="q-lead" value={leadLabel} onPick={(id, label) => { setLead(id); setLeadLabel(label); }} />}
              <div className="fhint">
                {revising
                  ? 'A revision stays with its own quotation’s lead — the same customer, a new version. Quote somebody else and it is a new quotation, not a revision.'
                  : 'The branch, vertical, pipeline and campaign are taken from the lead — a quotation cannot contradict its own lead’s path.'}
              </div>
            </div>
            <div className="fld">
              <label htmlFor="q-valid">Valid until</label>
              <input id="q-valid" className="ainp" type="date" value={validUntil}
                onChange={(e) => setValidUntil(e.target.value)} />
              <div className="fhint">After this date a sent quotation expires by itself.</div>
            </div>
            <div className="fld">
              <label htmlFor="q-plan">Payment plan</label>
              <select id="q-plan" className="ainp" value={plan} onChange={(e) => setPlan(e.target.value)} data-testid="quote-plan">
                <option value="">—</option>
                {(qMeta.data?.payment_plans ?? [{ key: 'full', label: 'Full payment' }]).map((p: any) => (
                  <option key={p.key} value={p.key}>{p.label}</option>
                ))}
              </select>
              <div className="fhint">The payment terms proposed to the customer (matches the Sales Closer).</div>
            </div>
            <div className="fld">
              <label htmlFor="q-number">Number</label>
              <input id="q-number" className="ainp"
                value={revising ? `${String(initial.quote_no).replace(/-R\d+$/, '')}-R…` : initial?.quote_no ?? 'Allocated on save'}
                readOnly disabled />
              <div className="fhint">
                {revising
                  ? `${initial.quote_no} keeps its number and its record. The revision is the same number with the next -R suffix, allocated on save.`
                  : 'From the numbering series for this branch / vertical.'}
              </div>
            </div>
          </div>

          {/* ---------------- LINE ITEMS ---------------- */}
          <div className="card" style={{ marginTop: 12 }}>
            <div className="card-head">
              <h3><Ic k="list" />Line items</h3>
              <button className="btn ghost sm" onClick={() => setLines((l) => [...l, emptyLine()])}>
                <Ic k="plus" />Add line
              </button>
            </div>
            <div className="card-pad">
              {lines.map((l, i) => (
                <div key={i} style={{ borderTop: i ? '1px solid var(--line)' : 'none', paddingTop: i ? 12 : 0, marginTop: i ? 12 : 0 }}>
                  <div className="form-grid">
                    <div className="fld">
                      <label htmlFor={`q-course-${i}`}>Course</label><MasterQuickAdd type="course" onAdded={(row) => setLine(i, { course_id: Number(row.id) })} />
                      <select id={`q-course-${i}`} className="ainp" value={l.course_id ?? ''}
                        onChange={(e) => pickCourse(i, e.target.value)}>
                        <option value="">Custom line (no course)</option>
                        {ref.courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                      <div className="fhint">Fills the description and the rate from the Course master. Both stay editable.</div>
                    </div>
                    {l.course_id && (levelCache[String(l.course_id)]?.length ?? 0) > 0 && (
                      <div className="fld">
                        <label htmlFor={`q-level-${i}`}>Course Level</label>
                        <select id={`q-level-${i}`} className="ainp" defaultValue="" onChange={(e) => pickLevel(i, e.target.value)} data-testid={`quote-level-${i}`}>
                          <option value="">— Whole course —</option>
                          {(levelCache[String(l.course_id)] ?? []).map((lv: any) => <option key={lv.id} value={lv.id}>{lv.label || lv.code}{lv.fee_minor != null ? ` · ${fmtINR(Number(lv.fee_minor))}` : ''}</option>)}
                        </select>
                        <div className="fhint">Optional — sets the rate to that level.</div>
                      </div>
                    )}
                    <div className="fld">
                      <label htmlFor={`q-desc-${i}`}>Description <span className="star">*</span></label>
                      <input id={`q-desc-${i}`} className="ainp" value={l.description}
                        onChange={(e) => setLine(i, { description: e.target.value })}
                        placeholder="What the customer is paying for" />
                    </div>
                    <div className="fld">
                      <label htmlFor={`q-qty-${i}`}>Qty</label>
                      <input id={`q-qty-${i}`} className="ainp" type="number" min={1} value={l.qty}
                        onChange={(e) => setLine(i, { qty: e.target.value })} />
                    </div>
                    <div className="fld">
                      <label htmlFor={`q-rate-${i}`}>Rate (₹) <span className="star">*</span></label>
                      <input id={`q-rate-${i}`} className="ainp" value={l.unit_price}
                        onChange={(e) => setLine(i, { unit_price: e.target.value })} placeholder="0.00" />
                    </div>
                    <div className="fld">
                      <label htmlFor={`q-dtype-${i}`}>Discount type</label>
                      <select id={`q-dtype-${i}`} className="ainp" value={l.discount_type}
                        onChange={(e) => setLine(i, { discount_type: e.target.value as DiscountType })}>
                        <option value="amount">Amount (₹)</option>
                        <option value="percent">Percent (%)</option>
                      </select>
                    </div>
                    <div className="fld">
                      <label htmlFor={`q-dval-${i}`}>Discount</label>
                      <input id={`q-dval-${i}`} className="ainp" value={l.discount_value}
                        onChange={(e) => setLine(i, { discount_value: e.target.value })}
                        placeholder={l.discount_type === 'percent' ? '10' : '0.00'} />
                    </div>
                    <div className="fld">
                      <label htmlFor={`q-tax-${i}`}>Tax %</label>
                      <input id={`q-tax-${i}`} className="ainp" value={l.tax_pct}
                        onChange={(e) => setLine(i, { tax_pct: e.target.value })} placeholder="0" />
                      <div className="fhint">Shown on the quotation. The GST tax invoice is raised after enrolment (Finance › Fee Invoices).</div>
                    </div>
                    <div className="fld">
                      <label htmlFor={`q-linetotal-${i}`}>Line total</label>
                      <input id={`q-linetotal-${i}`} className="ainp mono" value={fmtINR(totals.lines[i]?.total_minor ?? 0)} readOnly disabled />
                      {lines.length > 1 && (
                        <button className="btn ghost sm" style={{ marginTop: 6 }}
                          onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>
                          <Ic k="trash" />Remove line
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* ---------------- TOTALS ---------------- */}
          <div className="card" style={{ marginTop: 12 }}>
            <div className="card-pad">
              <div style={{ maxWidth: 320, marginLeft: 'auto' }}>
                {([
                  ['Subtotal', totals.subtotal_minor, false],
                  ['Discount', -totals.discount_minor, false],
                  ['Tax', totals.tax_minor, false],
                  ['Total', totals.total_minor, true],
                ] as Array<[string, number, boolean]>).map(([lab, val, strong]) => (
                  <div key={lab} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', borderTop: strong ? '1px solid var(--line)' : undefined, marginTop: strong ? 6 : 0, paddingTop: strong ? 8 : 4 }}>
                    <span className={strong ? '' : 'sub'} style={strong ? { fontWeight: 600 } : undefined}>{lab}</span>
                    <span className="mono" style={strong ? { fontWeight: 700 } : undefined}>{fmtINR(val)}</span>
                  </div>
                ))}
              </div>
              <div className="fhint" style={{ marginTop: 8 }}>
                Discount is applied before tax, per line, rounded to the paisa — so the Amount column always adds up to the Total.
              </div>
            </div>
          </div>

          {/* ---------------- NOTES ---------------- */}
          <div className="form-grid" style={{ marginTop: 12 }}>
            <div className="fld span2">
              <label htmlFor="q-notes">Notes</label>
              <textarea id="q-notes" className="ainp" rows={2} value={notes}
                onChange={(e) => setNotes(e.target.value)} placeholder="Anything the customer should read on the quotation" />
            </div>
            <div className="fld span2">
              <label htmlFor="q-terms">Terms</label>
              <textarea id="q-terms" className="ainp" rows={2} value={terms}
                onChange={(e) => setTerms(e.target.value)} placeholder="e.g. 50% on enrolment, balance before the second module" />
            </div>
          </div>

          {totals.error ? <div className="notice err" style={{ marginTop: 10 }}><Ic k="bolt" /><div>{totals.error}</div></div> : null}
          {err ? <div className="notice err" style={{ marginTop: 10 }}><Ic k="bolt" /><div>{err}</div></div> : null}
        </div>
        <div className="af">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy} onClick={save}>
            {/* The verb matters: a revision does not "save changes" to the sent quote —
              * it leaves that quote exactly as the customer received it and creates the
              * next version alongside it. Saying "Save changes" here would describe the
              * one thing the API refuses to do. */}
            <Ic k="check" />{busy ? 'Saving…' : revising ? 'Create revision' : initial?.id ? 'Save changes' : 'Save quotation'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Send a quotation through the SPRINT-4 channels. Degrades cleanly and VISIBLY. */
export function SendQuoteModal({ quote, onClose, onSent }: { quote: any; onClose: () => void; onSent: () => void }) {
  const templates = useFetch<any[]>('/templates');
  const [channel, setChannel] = useState('email');
  const [templateId, setTemplateId] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ sent: boolean; reason?: string | null } | null>(null);

  const opts = (templates.data ?? []).filter((t) => t.channel === channel);

  const send = async () => {
    setBusy(true); setResult(null);
    try {
      const r = await api.post<{ sent: boolean; reason?: string | null }>(`/quotations/${quote.id}/send`, {
        channel, template_id: templateId ? Number(templateId) : undefined,
      });
      setResult(r);
      if (r.sent) { toast(`Quotation sent by ${channel}`); onSent(); }
    } catch (e) { setResult({ sent: false, reason: (e as Error).message }); } finally { setBusy(false); }
  };

  return (
    <div className="add-scrim">
      <div className="add-modal" style={{ maxWidth: 560 }}>
        <div className="ah">
          <h3><Ic k="send" />Send {quote.quote_no}</h3>
          <button className="ax" onClick={onClose} aria-label="Close"><Ic k="x" /></button>
        </div>
        <div className="abody">
          <div className="form-grid">
            <div className="fld">
              <label htmlFor="sq-channel">Channel</label>
              <select id="sq-channel" className="ainp" value={channel}
                onChange={(e) => { setChannel(e.target.value); setTemplateId(''); }}>
                <option value="email">Email</option>
                <option value="whatsapp">WhatsApp</option>
                <option value="sms">SMS</option>
              </select>
            </div>
            <div className="fld">
              <label htmlFor="sq-tpl">Template</label>
              <select id="sq-tpl" className="ainp" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
                <option value="">Default quotation message</option>
                {opts.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
              <div className="fhint">Uses your Message Templates, so merge variables and the send log behave as everywhere else.</div>
            </div>
          </div>
          {result && (
            <div className={`notice ${result.sent ? '' : 'err'}`} style={{ marginTop: 10 }}>
              <Ic k={result.sent ? 'check' : 'bolt'} />
              <div>
                {result.sent
                  ? `Sent by ${channel}. It is on the Send Log with its delivery status.`
                  : <>Not sent. <b>{result.reason}</b></>}
              </div>
            </div>
          )}
        </div>
        <div className="af">
          <button className="btn" onClick={onClose}>Close</button>
          <button className="btn primary" disabled={busy} onClick={send}>
            <Ic k="send" />{busy ? 'Sending…' : 'Send'}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * "MARK AS SENT" — the offline despatch.
 *
 * THE LIVE SMOKE FOUND THE HOLE THIS FILLS: with no SMTP and no WhatsApp configured —
 * which is this client's system today — `Send` always fails, so a quotation could never
 * leave DRAFT, never be accepted, and never become an enrolment. The whole conversion
 * flow was blocked by a missing credential, which the project's own rule forbids.
 *
 * It is also just true to life: a counsellor prints the PDF and hands it across the desk.
 */
function MarkSentModal({ quote, onClose, onDone }: { quote: any; onClose: () => void; onDone: () => void }) {
  const [how, setHow] = useState('handed_over');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const go = async () => {
    setBusy(true); setErr('');
    try { await api.post(`/quotations/${quote.id}/mark-sent`, { how }); toast('Marked as sent'); onDone(); onClose(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="add-scrim">
      <div className="add-modal" style={{ maxWidth: 520 }}>
        <div className="ah">
          <h3><Ic k="check" />Mark {quote.quote_no} as sent</h3>
          <button className="ax" onClick={onClose} aria-label="Close"><Ic k="x" /></button>
        </div>
        <div className="abody">
          <div className="form-grid">
            <div className="fld span2">
              <label htmlFor="ms-how">How did it reach the customer? <span className="star">*</span></label>
              <select id="ms-how" className="ainp" value={how} onChange={(e) => setHow(e.target.value)}>
                <option value="handed_over">I handed it over in person</option>
                <option value="emailed">I emailed it myself</option>
                <option value="whatsapp">I sent it on WhatsApp myself</option>
                <option value="other">Some other way</option>
              </select>
              <div className="fhint">
                Recorded on the lead's timeline. Use <b>Send</b> instead if you want the CRM to despatch it
                and track delivery — that needs the channel configured in Settings.
              </div>
            </div>
          </div>
          {err ? <div className="notice err" style={{ marginTop: 10 }}><Ic k="bolt" /><div>{err}</div></div> : null}
        </div>
        <div className="af">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy} onClick={go}><Ic k="check" />{busy ? 'Saving…' : 'Mark as sent'}</button>
        </div>
      </div>
    </div>
  );
}

/** The quotation sheet — lines, totals, revisions, and every action it can take. */
function QuoteDetail({ id, openEdit, onClose, onChanged, onEnrol }: {
  id: number; openEdit?: QuoteMode; onClose: () => void; onChanged: () => void; onEnrol: (prefill: any) => void;
}) {
  const { data, reload } = useFetch<any>(`/quotations/${id}`);
  const { can } = useAuth();
  const [send, setSend] = useState(false);
  const [markSent, setMarkSent] = useState(false);
  // FB-2026-103 — the list's row-level Edit / Revise opens this window straight on the form.
  // It is the SAME form the Edit button below opens, and it is opened from here rather than from
  // the row so the form still gets the full quotation (the list row has no line items).
  const [edit, setEdit] = useState<QuoteMode | null>(openEdit ?? null);
  const [busy, setBusy] = useState(false);
  const q = data;
  if (!q) return null;

  const act = async (path: string, msg: string) => {
    setBusy(true);
    try { await api.post(`/quotations/${id}/${path}`, {}); toast(msg); reload(); onChanged(); }
    catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };

  const convert = async () => {
    try {
      const prefill = await api.get<any>(`/quotations/${id}/convert-preview`);
      onEnrol(prefill);
    } catch (e) { toast((e as Error).message); }
  };

  return (
    <div className="add-scrim">
      <div className="add-modal" style={{ maxWidth: 860 }}>
        <div className="ah">
          <h3><Ic k="doc" />{q.quote_no}{q.version > 1 ? ` · Revision ${q.version}` : ''}</h3>
          <button className="ax" onClick={onClose} aria-label="Close"><Ic k="x" /></button>
        </div>
        <div className="abody">
          <div className="kpi-strip">
            {([['Status', ''], ['Lead', q.lead_name], ['Valid until', dt(q.valid_until)], ['Total', fmtINR(q.total_minor)]] as Array<[string, string]>)
              .map(([lab, val], i) => (
                <div className="card kpi" key={lab}>
                  <div className="lab">{lab}</div>
                  <div className="val" style={{ fontSize: i === 0 ? 14 : undefined }}>
                    {i === 0 ? <span className={`bdg ${(badge(q.status) as any).b[1]}`}>{(badge(q.status) as any).b[0]}</span> : val}
                  </div>
                </div>
              ))}
          </div>

          <TableCard
            title="Line items" icon="list"
            cols={['#', 'Description', 'Qty', 'Rate', 'Discount', 'Tax', 'Amount']}
            rows={(q.items ?? []).map((i: any): Cell[] => [
              String(i.line_no),
              { node: <div><b>{i.description}</b>{i.course_name ? <div className="sub">{i.course_name}</div> : null}</div> },
              String(i.qty),
              { mono: fmtINR(i.unit_price_minor) },
              { mono: Number(i.discount_minor) ? `${i.discount_type === 'percent' ? `${Number(i.discount_value)}% · ` : ''}${fmtINR(i.discount_minor)}` : '—' },
              { mono: Number(i.tax_pct) ? `${Number(i.tax_pct)}% · ${fmtINR(i.tax_minor)}` : '—' },
              { mono: fmtINR(i.total_minor) },
            ])}
          />

          <div className="card" style={{ marginTop: 12 }}>
            <div className="card-pad">
              <div style={{ maxWidth: 300, marginLeft: 'auto' }}>
                {([['Subtotal', q.subtotal_minor], ['Discount', -q.discount_minor], ['Tax', q.tax_minor]] as Array<[string, number]>)
                  .map(([lab, v]) => (
                    <div key={lab} style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0' }}>
                      <span className="sub">{lab}</span><span className="mono">{fmtINR(v)}</span>
                    </div>
                  ))}
                <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid var(--line)', marginTop: 6, paddingTop: 8, fontWeight: 700 }}>
                  <span>Total</span><span className="mono">{fmtINR(q.total_minor)}</span>
                </div>
              </div>
            </div>
          </div>

          {(q.versions ?? []).length > 1 && (
            <TableCard
              title="Revisions" icon="refresh" cols={['Version', 'Number', 'Status', 'Total', 'Created', '']}
              rows={(q.versions ?? []).map((v: any): Cell[] => [
                `v${v.version}`, { mono: v.quote_no }, badge(v.status), { mono: fmtINR(v.total_minor) }, dt(v.created_at),
                v.is_current ? { b: ['Current', 'b-green'] } : '',
              ])}
            />
          )}

          {q.notes ? <div className="card" style={{ marginTop: 12 }}><div className="card-pad"><div className="sub">Notes</div><div>{q.notes}</div></div></div> : null}
          {q.terms ? <div className="card" style={{ marginTop: 12 }}><div className="card-pad"><div className="sub">Terms</div><div>{q.terms}</div></div></div> : null}

          {q.status === 'accepted' && (
            <div className="notice" style={{ marginTop: 12 }}><Ic k="doc" /><div>
              <b>Convert to enrolment</b> creates the sale-closure record this quotation becomes. Raise the
              <b> GST tax invoice</b> (HSN/SAC, CGST/SGST/IGST, place of supply) from that enrolment in Finance › Fee Invoices.
            </div></div>
          )}
        </div>
        <div className="af">
          <button className="btn" onClick={onClose}>Close</button>
          <button className="btn ghost" onClick={() => openPdf(`/quotations/${id}/pdf`)}><Ic k="doc" />PDF</button>
          {q.status === 'draft' && can('quotation.update') && (
            <button className="btn ghost" onClick={() => setEdit('edit')}><Ic k="pencil" />Edit</button>
          )}
          {/*
            * DEF-S16-01 — THE DOOR.
            *
            * `revise()` has been complete and correct in the API since Sprint 5 and
            * nothing in `web/src` ever called it. The API refuses to edit a sent quote
            * with the words "create a revision instead" — and there was no Revise button
            * to press, so a sent quotation whose price had to change was a DEAD END: the
            * counsellor's only exits were Accept, Reject, or build a new quotation from
            * scratch, which takes a new number and breaks the version chain that is the
            * whole point of the feature. Renegotiating a price is the normal case.
            *
            * `quotation.create` is the permission because a revision IS a creation — it
            * is what the API's own @RequirePermission on POST /:id/revise asks for, and
            * these two must not drift (a button that 403s is worse than no button).
            *
            * `route-reachability.spec.ts` now fails the build if any route loses its
            * caller, so this class of defect cannot ship silently again.
            */}
          {q.status === 'sent' && can('quotation.create') && (
            <button className="btn ghost" disabled={busy} onClick={() => setEdit('revise')}>
              <Ic k="refresh" />Revise
            </button>
          )}
          {['draft', 'sent'].includes(q.status) && can('quotation.send') && (
            <button className="btn ghost" onClick={() => setSend(true)}><Ic k="send" />Send</button>
          )}
          {q.status === 'draft' && can('quotation.send') && (
            <button className="btn ghost" onClick={() => setMarkSent(true)}><Ic k="check" />Mark as sent</button>
          )}
          {q.status === 'sent' && can('quotation.update') && (
            <>
              <button className="btn ghost" disabled={busy} onClick={() => void act('reject', 'Marked rejected')}><Ic k="x" />Rejected</button>
              <button className="btn primary" disabled={busy} onClick={() => void act('accept', 'Marked accepted')}><Ic k="check" />Accepted</button>
            </>
          )}
          {q.status === 'accepted' && can('enrolment.create') && (
            <button className="btn primary" onClick={() => void convert()}><Ic k="check" />Convert to enrolment</button>
          )}
        </div>
      </div>
      {send && <SendQuoteModal quote={q} onClose={() => setSend(false)} onSent={() => { reload(); onChanged(); }} />}
      {markSent && <MarkSentModal quote={q} onClose={() => setMarkSent(false)} onDone={() => { reload(); onChanged(); }} />}
      {edit && (
        <QuotationModal initial={q} mode={edit} onClose={() => setEdit(null)}
          onSaved={() => { reload(); onChanged(); }} />
      )}
    </div>
  );
}

/**
 * QUOTATIONS — the list.
 *
 * FB-2026-103 (client, 30 Dec 2026): "in quotation, give serial number and check box option and
 * give action option in which you can delete, view, edit, etc. … here you can filter date, date
 * wise, search, number and check box option." So this list now carries the same treatment every
 * other money list has: the serial column and the tick boxes (`select`), a bulk delete, row
 * actions (View / Edit or Revise / PDF / Delete), and its OWN filter bar — search, status,
 * branch, vertical and a date window, all applied by the SERVER.
 *
 * `perf/quotes` was in AUTO_FILTER_SCREENS, which is why it looked as if it had a search and a
 * date filter already: the generic bar sifts the rows that are on the page, so a date or a
 * number could only find what the first 200 rows happened to contain. It is out of that Set now
 * (a screen with its own filters is never listed there) — `autofilter.tsx` says so at the top.
 */
export function Quotations() {
  const { can } = useAuth();
  const ref = useRef_();
  const { scope: gScope } = useScope();
  const [tick, setTick] = useState(0);
  const [q, setQ] = useState('');
  const [fStatus, setFStatus] = useState<string[]>([]);
  const [fBranches, setFBranches] = useState<number[]>(gScope.branches ?? []);
  const [fVerticals, setFVerticals] = useState<number[]>(gScope.verticals ?? []);
  const [range, setRange] = useState<{ from?: string; to?: string }>(navRange);
  const [modal, setModal] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const [openEdit, setOpenEdit] = useState<QuoteMode | undefined>(undefined);
  const [enrolPrefill, setEnrolPrefill] = useState<any>(null);

  const qs = new URLSearchParams();
  if (q) qs.set('q', q);
  if (fStatus.length) qs.set('statuses', fStatus.join(','));
  if (fBranches.length) qs.set('branch_ids', fBranches.join(','));
  if (fVerticals.length) qs.set('vertical_ids', fVerticals.join(','));
  if (range.from) qs.set('from', range.from);
  if (range.to) qs.set('to', range.to);
  const anyFilter = Boolean(q || fStatus.length || fBranches.length || fVerticals.length || range.from || range.to);
  const key = `${qs.toString()}~${tick}`;
  const { data } = useFetch<Quote[]>(`/quotations?${qs.toString()}`, [key]);
  const summary = useFetch<any>('/quotations/summary', [key]);
  const rows = data ?? [];
  const s = summary.data;

  const bump = () => { setTick((t) => t + 1); summary.reload(); };

  const ids = rows.map((r) => Number(r.id));
  const { selected, count, tableSelect, clear } = useTableSelect(ids);
  const { openBulk, bulkModal } = useBulkDelete(
    'Quotation', '/quotations/bulk-delete/impact', '/quotations/bulk-delete',
    () => { bump(); clear(); }, 'ids');

  const view = (id: number, mode?: QuoteMode) => { setOpenEdit(mode); setOpenId(id); };
  const del = async (r: Quote) => {
    if (!await askConfirm(`Delete quotation ${r.quote_no}?${NUM_NL2}It stops appearing on this screen and on the lead. A quotation already converted into an enrolment is kept.`)) return;
    try { await api.del(`/quotations/${r.id}`); toast(`${r.quote_no} deleted`); bump(); }
    catch (e) { toast((e as Error).message, true); }
  };

  return (
    <>
      {can('quotation.create') && (
        <div className="page-actions">
          <button className="btn primary" onClick={() => setModal(true)}><Ic k="plus" />New quotation</button>
        </div>
      )}
      <Kpis items={[
        { lab: 'Open (sent)', val: String(s?.sent ?? 0), ic: 'send' },
        { lab: 'Accepted', val: String(s?.accepted ?? 0), ic: 'check' },
        { lab: 'Value accepted', val: s ? fmtINR(s.accepted_minor) : '—', ic: 'rupee' },
        { lab: 'Value in play', val: s ? fmtINR(s.open_minor) : '—', ic: 'perf' },
      ]} />
      <div className="filters" style={{ marginBottom: 12 }}>
        <label className="fchip"><Ic k="search" /><input placeholder="Search quote # / lead / mobile" value={q}
          onChange={(e) => setQ(e.target.value)} data-testid="quote-search"
          style={{ background: 'none', border: 'none', outline: 'none', color: 'var(--text)', font: 'inherit' }} /></label>
        <FilterMulti label="Status" icon="shield" value={fStatus as any} onChange={setFStatus as any}
          options={[['draft', 'Draft'], ['sent', 'Sent'], ['accepted', 'Accepted'], ['rejected', 'Rejected'], ['expired', 'Expired']]
            .map(([id, name]) => ({ id, name })) as any} />
        <FilterMulti label="Branch" icon="branch" value={fBranches} options={(ref.branches ?? []) as any} onChange={setFBranches} />
        <FilterMulti label="Vertical" icon="ops" value={fVerticals} options={(ref.verticals ?? []) as any} onChange={setFVerticals} />
        <DateRange value={range} onChange={setRange} idPrefix="quote-dr" />
      </div>
      <BulkBar count={count} entityLabel="Quotation" onDelete={() => openBulk(selected)} onClear={clear}
        note="A quotation already converted into an enrolment is kept — the enrolment points at it." />
      <TableCard fill
        title="Quotations" icon="doc"
        select={can('quotation.delete') ? tableSelect : undefined}
        more={<ListActions onRefresh={bump} onExport={() => downloadObjectsCsv('quotations.csv', rows.map((r) => ({
          quote_no: r.quote_no, revision: r.version, date: dt(r.created_at), lead: r.lead_name,
          mobile: r.lead_phone ?? '', course: r.course_names || '', amount: (Number(r.total_minor) / 100).toFixed(2),
          valid_until: r.valid_until ? dt(r.valid_until) : '', status: r.status,
          branch: (r as any).branch_name ?? '', vertical: (r as any).vertical_name ?? '',
        })))} />}
        cols={['Quote #', 'Date', 'Lead', 'Course', 'Amount', 'Validity', 'Status', 'Actions']}
        // FB-2026-103 — with a filter on, "no quotations yet" would be a lie; with none on, "no
        // quotations match these filters" would be. The row says which of the two it is.
        empty={anyFilter
          ? 'No quotations match these filters — clear them to see the rest.'
          : 'No quotations yet — create one from a lead to price a course and send it.'}
        onRowClick={(i) => view(rows[i].id)}
        rows={rows.map((r): Cell[] => [
          { node: <div><b className="mono">{r.quote_no}</b>{r.version > 1 ? <div className="sub">Revision {r.version}</div> : null}</div> },
          dt(r.created_at),
          { node: <div><b>{r.lead_name}</b><div className="sub mono">{r.lead_phone}</div></div> },
          r.course_names || `${r.item_count} line${Number(r.item_count) === 1 ? '' : 's'}`,
          { mono: fmtINR(r.total_minor) },
          r.valid_until ? dt(r.valid_until) : '—',
          badge(r.status),
          { node: <RowBtns items={[
            ['eye', 'View', () => view(r.id)],
            // Edit is only legal on a draft; a SENT quote is evidence of what was offered, so the
            // way to change it is a Revise (a new version), exactly as the detail window does.
            ...(r.status === 'draft' && can('quotation.update')
              ? [['pencil', 'Edit', () => view(r.id, 'edit')] as [string, string, () => void]] : []),
            ...(r.status === 'sent' && can('quotation.create')
              ? [['refresh', 'Revise', () => view(r.id, 'revise')] as [string, string, () => void]] : []),
            ['doc', 'PDF', () => openPdf(`/quotations/${r.id}/pdf`)],
            ...(can('quotation.delete')
              ? [['trash', 'Delete', () => void del(r)] as [string, string, () => void]] : []),
          ]} /> },
        ])}
      />
      {modal && <QuotationModal onClose={() => setModal(false)} onSaved={bump} />}
      {openId && (
        <QuoteDetail id={openId} openEdit={openEdit} onClose={() => { setOpenId(null); setOpenEdit(undefined); }} onChanged={bump}
          onEnrol={(p) => { setOpenId(null); setEnrolPrefill(p); }} />
      )}
      {enrolPrefill && (
        <EnrolmentModal prefill={enrolPrefill} onClose={() => setEnrolPrefill(null)}
          onSaved={() => { setEnrolPrefill(null); bump(); }} />
      )}
      {bulkModal}
    </>
  );
}

/* ==================================================================== */
/*  SALE CLOSURE — enrolments + the approval queue                       */
/* ==================================================================== */

/**
 * THE CLOSURE FORM.
 *
 * `Net fee` is DERIVED and read-only — the client never types a net that could disagree
 * with its own fee and discount, and the API recomputes it regardless.
 */
/** client 11 Nov 2026 — Training Mode, from Administration › Masters › Training Modes. */
export function TrainingModeField({ id, value, onChange, disabled }: { id: string; value: string; onChange: (v: string) => void; disabled?: boolean }) {
  const ref = useRef_();
  const modes: any[] = (ref as any).trainings ?? [];
  const known = modes.some((m) => String(m.name) === value);
  return (
    <div className="fld">
      <label htmlFor={id}>Training Mode</label>
      <select id={id} className="ainp" value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} data-testid={`${id}`}>
        <option value="">—</option>
        {modes.map((m) => <option key={m.id} value={m.name}>{m.name}</option>)}
        {value && !known ? <option value={value}>{value}</option> : null}
      </select>
      <div className="fhint">From the Training Mode master.</div>
    </div>
  );
}

export function EnrolmentModal(props: {
  initial?: any; prefill?: any; onClose: () => void; onSaved?: () => void;
}) {
  // A NEW sale closes on the level + fee-plan form (client 3 Sep, F1); Edit keeps the money form.
  return props.initial?.id ? <EnrolmentEditModal {...props} /> : <SaleClosureModal {...props} />;
}

/**
 * SALE CLOSURE (client 3 Sep, F1 / F1.1 / F1.2). Lead → its Branch › Vertical (read-only, the
 * enrolment always sits where the lead does) → Course of that vertical → one or MORE levels
 * (fee auto-sums) → discount on the overall total (₹ / %) or per level (₹ / % each) → instalment
 * plan (Full / Installments / Custom + down payment, schedule preview). The plan is created with
 * the enrolment; when approvals are on it is held and built the moment the enrolment is approved.
 */
function SaleClosureModal({ prefill, onClose, onSaved }: { prefill?: any; onClose: () => void; onSaved?: () => void }) {
  const ref = useRef_();
  const meta = useFetch<any>('/enrolments/meta');
  const approvals = liveApprovals(meta.data?.approvals);
  const [lead, setLead] = useState<number | undefined>(prefill?.lead_id);
  const [leadLabel, setLeadLabel] = useState<string>(prefill?.lead_name ?? '');
  const [leadRow, setLeadRow] = useState<any>(null);
  const [courseId, setCourseId] = useState<string>(String(prefill?.course_id ?? ''));
  const [counsellor, setCounsellor] = useState<string>(String(prefill?.counsellor_id ?? ''));
  const [remarks, setRemarks] = useState('');
  // client 11 Nov 2026 — Training Mode (Training Mode master) on the sale
  const [trainingMode, setTrainingMode] = useState<string>(prefill?.training_mode ?? '');
  const [lvl, setLvl] = useState<LevelSelection | null>(null);
  const cfg = useFeeConfig(prefill?.fee_minor != null ? { fee: String(Number(prefill.fee_minor) / 100) } : undefined);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!lead) { setLeadRow(null); return; }
    api.get<any>(`/leads/${lead}`).then((r) => {
      const row = r?.lead ?? r;
      setLeadRow(row);
      // the lead's own Training Mode (lead form custom field) pre-fills the sale
      const lm = row?.custom?.training_mode ?? row?.training_mode;
      if (lm && !trainingMode) setTrainingMode(String(lm));
      // client 31 Oct (1): the lead's owner fills the Counsellor, still changeable
      if (row?.owner_id && !(prefill?.counsellor_id && lead === prefill?.lead_id)) setCounsellor(String(row.owner_id));
    }).catch(() => setLeadRow(null));
  }, [lead]);
  const branchName = leadRow ? (ref.branches.find((b: any) => Number(b.id) === Number(leadRow.branch_id))?.name ?? leadRow.branch_name ?? '—') : '';
  const verticalName = leadRow ? (ref.verticals.find((v: any) => Number(v.id) === Number(leadRow.vertical_id))?.name ?? leadRow.vertical_name ?? '—') : '';
  const courses = (ref.courses as any[]).filter((c: any) => !leadRow?.vertical_id || !(c.meta as any)?.vertical_id
    || String((c.meta as any).vertical_id) === String(leadRow.vertical_id)
    || ((c.meta as any)?.vertical_ids ?? []).map(String).includes(String(leadRow.vertical_id)));

  const [customCourse, setCustomCourse] = useState('');
  const pickCourse = (id: string) => {
    setCourseId(id);
    const c = (ref.courses as any[]).find((x) => String(x.id) === id);
    cfg.setFee(c ? String((c.meta as any)?.fee ?? '') : '');
    if (!trainingMode && (c?.meta as any)?.mode) setTrainingMode(String((c!.meta as any).mode));
  };
  const onLevels = (p: LevelSelection) => {
    setLvl(p);
    if (p.hasLevels) {
      cfg.setFee(String((p.scope === 'level' ? p.netMinor : p.totalMinor) / 100));
      if (p.scope === 'level') cfg.setDiscType('none');
    }
  };

  const save = async () => {
    setErr('');
    if (!lead) { setErr('Choose the lead being enrolled.'); return; }
    if (!courseId) { setErr('Choose a course.'); return; }
    if (isCustomCourse(courseId) && customCourse.trim().length < 2) { setErr('Type the custom course name.'); return; }
    if (lvl?.hasLevels && !lvl.levels.length) { setErr('Select at least one level of this course.'); return; }
    if (cfg.plan !== 'full' && !cfg.sched.balances) { setErr(cfg.sched.error || 'The instalments must total the net fee.'); return; }
    setBusy(true);
    try {
      const plan = feePlanBody(cfg, 0) as any;
      delete plan.enrolment_id;
      const levelWise = lvl?.hasLevels && lvl.scope === 'level';
      const res = await api.post<any>('/enrolments', {
        lead_id: lead,
        quotation_id: prefill?.quotation_id ?? undefined,
        ...coursePayload(courseId, customCourse),
        fee_minor: lvl?.hasLevels ? lvl.totalMinor : cfg.grossMinor,
        discount_type: levelWise ? undefined : cfg.discType, discount_value: levelWise ? undefined : cfg.dv,
        ...(lvl?.hasLevels ? { levels: lvl.levels, discount_scope: lvl.scope } : {}),
        payment_plan: cfg.planIntent, first_payment_minor: cfg.plan === 'full' ? 0 : cfg.downMinor,
        start_date: cfg.start || null,
        counsellor_id: counsellor ? Number(counsellor) : null,
        remarks: remarks || null,
        training_mode: trainingMode || null,
        plan_setup: plan,
      });
      if (res?.plan_error) toast(`${res.enrolment_no} enrolled; instalment plan not created — ${res.plan_error}`, true);
      else toast(res?.status === 'pending_approval'
        ? `${res.enrolment_no} submitted for approval — the instalment plan is created once it is approved`
        : `Enrolled — ${res?.enrolment_no ?? ''}${res?.plan_id ? ' · instalment plan created' : ''}`);
      onSaved?.(); onClose();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="add-scrim">
      <div className="add-modal" style={{ maxWidth: 860 }}>
        <div className="ah">
          <h3><Ic k="check" />Close the sale — new enrolment</h3>
          <button className="ax" onClick={onClose} aria-label="Close"><Ic k="x" /></button>
        </div>
        <div className="abody">
          {prefill?.quote_no && (
            <div className="notice" style={{ marginBottom: 12 }}>
              <Ic k="doc" /><div>Converted from quotation <b>{prefill.quote_no}</b>.</div>
            </div>
          )}
          {approvals?.enabled && (
            <div className="notice" style={{ marginBottom: 12 }} data-testid="closure-approval-note">
              <Ic k="clock" />
              <div>
                Approvals are ON. This enrolment goes to the approval queue
                ({approvals.steps.map((s: any) => s.label).join(' · ')}). The instalment plan below is
                saved with it and created automatically once it is approved.
              </div>
            </div>
          )}
          <div className="form-grid">
            <div className="fld span2">
              <label htmlFor="sc-lead">Lead <span className="star">*</span></label>
              <LeadLookup inputId="sc-lead" value={leadLabel} onPick={(id, label) => { setLead(id); setLeadLabel(label); setCourseId(''); cfg.setFee(''); }} />
            </div>
            <div className="fld">
              <label htmlFor="sc-branch">Branch</label>
              <input id="sc-branch" className="ainp" value={branchName} readOnly disabled placeholder="From the lead" data-testid="closure-branch" />
            </div>
            <div className="fld">
              <label htmlFor="sc-vertical">Vertical</label>
              <input id="sc-vertical" className="ainp" value={verticalName} readOnly disabled placeholder="From the lead" data-testid="closure-vertical" />
            </div>
            <div className="fld">
              <label htmlFor="sc-course">Course <span className="star">*</span></label>
              <select id="sc-course" className="ainp" value={courseId} onChange={(e) => pickCourse(e.target.value)} disabled={!lead} data-testid="closure-course">
                <option value="">{lead ? '— Choose course —' : '— Choose the lead first —'}</option>
                {courses.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
                {lead && <CustomCourseOption />}
              </select>
            </div>
            <CustomCourseName courseId={courseId} value={customCourse} onChange={setCustomCourse} disabled={busy} idPrefix="sc" />
            <div className="fld">
              <label htmlFor="sc-counsellor">Counsellor</label>
              <select id="sc-counsellor" className="ainp" value={counsellor} onChange={(e) => setCounsellor(e.target.value)}>
                <option value="">Lead owner</option>
                {ref.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
            </div>
            <TrainingModeField id="sc-tmode" value={trainingMode} onChange={setTrainingMode} disabled={busy} />
            <EnrolLevelPicker courseId={realCourseId(courseId)} disabled={busy} onChange={onLevels} />
            <FeeConfigFields cfg={cfg} disabled={busy || !courseId} showFee={!lvl?.hasLevels} hideDiscount={!!(lvl?.hasLevels && lvl.scope === 'level')}
              capCtx={leadRow ? { branch_id: Number(leadRow.branch_id) || null, vertical_id: Number(leadRow.vertical_id) || null, course_id: Number(realCourseId(courseId)) || null } : undefined} />
            <div className="fld span2">
              <label htmlFor="sc-remarks">Remarks</label>
              <textarea id="sc-remarks" className="ainp" rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
            </div>
          </div>
          {err ? <div className="notice err" style={{ marginTop: 10 }}><Ic k="bolt" /><div>{err}</div></div> : null}
        </div>
        <div className="af">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy} onClick={save} data-testid="closure-save">
            <Ic k="check" />{busy ? 'Saving…' : approvals?.enabled ? 'Submit for approval' : 'Enrol & create plan'}
          </button>
        </div>
      </div>
    </div>
  );
}

function EnrolmentEditModal({ initial, prefill, onClose, onSaved }: {
  initial?: any; prefill?: any; onClose: () => void; onSaved?: () => void;
}) {
  const ref = useRef_();
  const meta = useFetch<any>('/enrolments/meta');
  const [lead, setLead] = useState<number | undefined>(initial?.lead_id ?? prefill?.lead_id);
  const [leadLabel, setLeadLabel] = useState<string>(initial?.lead_name ?? prefill?.lead_name ?? '');
  const [courseId, setCourseId] = useState<string>(String(initial?.course_id ?? prefill?.course_id ?? ''));
  // 27aug Batch C item 8 — Sales Closer: Branch>Vertical (from lead) > Course > Course Level (if
  // the course has levels) > Payment plan. Picking a level sets the fee from that level's fee.
  const [courseLevels, setCourseLevels] = useState<any[]>([]);
  const [levelId, setLevelId] = useState<string>('');
  const [fee, setFee] = useState<string>(minorToInput(initial?.fee_minor ?? prefill?.fee_minor));
  const [discount, setDiscount] = useState<string>(minorToInput(initial?.discount_minor ?? prefill?.discount_minor));
  const [plan, setPlan] = useState<string>(initial?.payment_plan ?? 'full');
  const [firstPayment, setFirstPayment] = useState<string>(minorToInput(initial?.first_payment_minor));
  const [planNote, setPlanNote] = useState<string>(initial?.plan_note ?? '');
  const [startDate, setStartDate] = useState<string>(initial?.start_date ? istDay(initial.start_date) : '');
  const [counsellor, setCounsellor] = useState<string>(String(initial?.counsellor_id ?? prefill?.counsellor_id ?? ''));
  const [remarks, setRemarks] = useState<string>(initial?.remarks ?? '');
  const [trainingMode, setTrainingMode] = useState<string>(initial?.training_mode ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => { if (courseId) api.get<any[]>(`/courses/${courseId}/levels`).then((rows) => setCourseLevels(rows ?? [])).catch(() => undefined); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const feeMinor = parseRupees(fee);
  const discMinor = parseRupees(discount);
  const netMinor = feeMinor !== null && discMinor !== null ? Math.max(0, feeMinor - discMinor) : 0;
  const approvals = liveApprovals(meta.data?.approvals);

  /** Picking a course fills the fee from the Course master — the same meta.fee the lead
   *  sheet reads. Editable, because a closure is where a discount actually happens. */
  const pickCourse = (id: string) => {
    setCourseId(id); setLevelId(''); setCourseLevels([]);
    const c = ref.courses.find((x) => String(x.id) === id);
    const f = (c?.meta as any)?.fee;
    if (f !== undefined && f !== null && f !== '' && !fee) setFee(String(f));
    if (id) api.get<any[]>(`/courses/${id}/levels`).then((rows) => setCourseLevels(rows ?? [])).catch(() => setCourseLevels([]));
  };
  // Choosing a level snaps the Total fee to that level's fee (still editable).
  const pickLevel = (lid: string) => {
    setLevelId(lid);
    const lv = courseLevels.find((x) => String(x.id) === lid);
    if (lv && lv.fee_minor != null) setFee(minorToInput(Number(lv.fee_minor)));
  };

  const save = async () => {
    setErr(''); setBusy(true);
    try {
      const body = {
        lead_id: lead,
        quotation_id: prefill?.quotation_id ?? undefined,
        course_id: courseId ? Number(courseId) : null,
        fee: fee || '0',
        discount: discount || '0',
        payment_plan: plan,
        first_payment: firstPayment || '0',
        plan_note: planNote || null,
        start_date: startDate || null,
        counsellor_id: counsellor ? Number(counsellor) : null,
        remarks: remarks || null,
        training_mode: trainingMode || null,
      };
      const r = initial?.id
        ? await api.patch(`/enrolments/${initial.id}`, body)
        : await api.post('/enrolments', body);
      const res = r as any;
      toast(res?.status === 'pending_approval'
        ? `${res.enrolment_no} submitted for approval`
        : initial?.id ? 'Enrolment updated' : `Enrolled — ${res?.enrolment_no ?? ''}`);
      onSaved?.(); onClose();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="add-scrim">
      <div className="add-modal" style={{ maxWidth: 820 }}>
        <div className="ah">
          <h3><Ic k={initial?.id ? 'pencil' : 'check'} />{initial?.id ? `Edit ${initial.enrolment_no}` : 'Close the sale — new enrolment'}</h3>
          <button className="ax" onClick={onClose} aria-label="Close"><Ic k="x" /></button>
        </div>
        <div className="abody">
          {prefill?.quote_no && (
            <div className="notice" style={{ marginBottom: 12 }}>
              <Ic k="doc" /><div>Converted from quotation <b>{prefill.quote_no}</b>. Tax is not carried across — raise the GST invoice from the enrolment (Finance › Fee Invoices).</div>
            </div>
          )}
          {approvals?.enabled && !initial?.id && (
            <div className="notice" style={{ marginBottom: 12 }}>
              <Ic k="clock" />
              <div>
                Approvals are ON. This enrolment will go to the approval queue
                ({approvals.steps.map((s: any) => s.label).join(' · ')}) and will not count towards
                targets or revenue, or accept a fee, until it is approved.
              </div>
            </div>
          )}
          <div className="form-grid">
            <div className="fld span2">
              <label htmlFor="e-lead">Lead <span className="star">*</span></label>
              {initial?.id
                ? <input id="e-lead" className="ainp" value={leadLabel} readOnly disabled />
                : <LeadLookup inputId="e-lead" value={leadLabel} onPick={(id, label) => { setLead(id); setLeadLabel(label); }} />}
              <div className="fhint">Branch, vertical and campaign come from the lead. Closing the sale moves the lead to its pipeline's Won stage.</div>
            </div>
            <div className="fld">
              <label htmlFor="e-course">Course</label><MasterQuickAdd type="course" onAdded={(row) => setCourseId(String(row.id))} />
              <select id="e-course" className="ainp" value={courseId} onChange={(e) => pickCourse(e.target.value)}>
                <option value="">—</option>
                {ref.courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <div className="fhint">Fee auto-fills from the Course master.</div>
            </div>
            {courseLevels.length > 0 && (
              <div className="fld">
                <label htmlFor="e-level">Course Level</label>
                <select id="e-level" className="ainp" value={levelId} onChange={(e) => pickLevel(e.target.value)} data-testid="closure-level">
                  <option value="">— Whole course —</option>
                  {courseLevels.map((lv: any) => <option key={lv.id} value={lv.id}>{lv.label || lv.code}{lv.fee_minor != null ? ` · ${fmtINR(Number(lv.fee_minor))}` : ''}</option>)}
                </select>
                <div className="fhint">Optional — picking a level sets the fee to that level.</div>
              </div>
            )}
            <div className="fld">
              <label htmlFor="e-counsellor">Counsellor</label>
              <select id="e-counsellor" className="ainp" value={counsellor} onChange={(e) => setCounsellor(e.target.value)}>
                <option value="">Lead owner</option>
                {ref.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
              <div className="fhint">Who this admission counts for on the leaderboard and against a target.</div>
            </div>
            <TrainingModeField id="e-tmode" value={trainingMode} onChange={setTrainingMode} disabled={busy} />
            <div className="fld">
              <label htmlFor="e-fee">Total fee (₹) <span className="star">*</span></label>
              <input id="e-fee" className="ainp" value={fee} onChange={(e) => setFee(e.target.value)} placeholder="0.00" />
            </div>
            <div className="fld">
              <label htmlFor="e-discount">Discount (₹)</label>
              <input id="e-discount" className="ainp" value={discount} onChange={(e) => setDiscount(e.target.value)} placeholder="0.00" />
              <div className="fhint">A discount above the Discount Master limit is held for approval by the people that rule names.</div>
            </div>
            <div className="fld">
              <label htmlFor="e-net">Net fee</label>
              <input id="e-net" className="ainp mono" value={fmtINR(netMinor)} readOnly disabled />
              <div className="fhint">Total fee less discount. Derived — never typed, so it cannot disagree with itself.</div>
            </div>
            <div className="fld">
              <label htmlFor="e-plan">Payment plan</label>
              <select id="e-plan" className="ainp" value={plan} onChange={(e) => setPlan(e.target.value)}>
                {(meta.data?.payment_plans ?? [{ key: 'full', label: 'Full payment' }]).map((p: any) => (
                  <option key={p.key} value={p.key}>{p.label}</option>
                ))}
              </select>
              <div className="fhint">What was agreed at the desk. Re-schedule the installments from the enrolment's Fee Ledger (Re-setup plan).</div>
            </div>
            <div className="fld">
              <label htmlFor="e-first">First payment (₹)</label>
              <input id="e-first" className="ainp" value={firstPayment} onChange={(e) => setFirstPayment(e.target.value)} placeholder="0.00" />
              <div className="fhint">Intent. Record the money itself on Fee Receipts.</div>
            </div>
            <div className="fld">
              <label htmlFor="e-start">Start date</label>
              <input id="e-start" className="ainp" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            </div>
            <div className="fld">
              <label htmlFor="e-plannote">Plan note</label>
              <input id="e-plannote" className="ainp" value={planNote} onChange={(e) => setPlanNote(e.target.value)}
                placeholder="e.g. 3 x ₹15,000 on the 5th" />
            </div>
            <div className="fld span2">
              <label htmlFor="e-remarks">Remarks</label>
              <textarea id="e-remarks" className="ainp" rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
            </div>
          </div>
          {err ? <div className="notice err" style={{ marginTop: 10 }}><Ic k="bolt" /><div>{err}</div></div> : null}
        </div>
        <div className="af">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy} onClick={save}>
            <Ic k="check" />{busy ? 'Saving…' : initial?.id ? 'Save changes' : approvals?.enabled ? 'Submit for approval' : 'Enrol'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** The approve / reject table: on Sale Closure, and on the Enrolment Approvals screen. */
function ApprovalQueueCard({ rows, onChanged, decided }: { rows: any[]; onChanged: () => void; decided?: boolean }) {
  const decide = async (a: any, approve: boolean) => {
    let note: string | null = null;
    if (approve) {
      if (!await askConfirm(`Approve enrolment ${a.enrolment_no} for ${a.lead_name}?`)) return;
    } else {
      note = await askText(`Reason for rejecting ${a.enrolment_no}`);
      if (note == null) return;
    }
    try {
      await api.post(`/enrolments/approvals/${a.id}/${approve ? 'approve' : 'reject'}`, { note });
      toast(approve ? 'Enrolment approved' : 'Enrolment rejected'); onChanged();
    } catch (e) { toast((e as Error).message, true); }
  };
  return (
    <TableCard
      title={decided ? 'Enrolment approvals' : 'Awaiting your approval'} icon="clock" listKey="enrolment-approvals"
      cols={['Enrolment', 'Student', 'Course', 'Net fee', 'Why it needs approval', 'Requested by', 'Requested on', decided ? 'Decision' : 'Action']}
      empty="No enrolments here"
      rows={rows.map((a): Cell[] => [
        { mono: a.enrolment_no }, a.lead_name, a.course_name ?? '—',
        { mono: fmtINR(a.net_fee_minor) }, a.step_label, a.requested_by_name ?? '—', a.requested_at ? fmtDateTimeIST(a.requested_at) : '—',
        a.status === 'pending' ? {
          node: <span style={{ display: 'inline-flex', gap: 6 }}>
            <button className="btn primary sm" data-testid={`approve-${a.id}`} onClick={() => void decide(a, true)}><Ic k="check" />Approve</button>
            <button className="btn sm" data-testid={`reject-${a.id}`} onClick={() => void decide(a, false)}><Ic k="x" />Reject</button>
          </span>,
        } : { b: [`${a.status === 'approved' ? 'Approved' : 'Rejected'}${a.approver_name ? ` by ${a.approver_name}` : ''}`, a.status === 'approved' ? 'b-green' : 'b-rose'] },
      ])}
    />
  );
}

/** Performance & Conversion › Enrolment Approvals: every approval in one place. */
export function EnrolmentApprovals() {
  const { can } = useAuth();
  const [status, setStatus] = useState('pending');
  // FB-2026-061 (client, 9 Dec 2026) — "give the filter option here, we will filter date wise …
  // when it will be in cycles, where will we find it?" The same DateRange control every other
  // list uses, on the date approval was REQUESTED; the queue itself is newest-first (API).
  const [range, setRange] = useState<{ from?: string; to?: string }>({});
  const aq = new URLSearchParams({ status });
  if (range.from) aq.set('from', range.from);
  if (range.to) aq.set('to', range.to);
  const aqs = aq.toString();
  const q = useFetch<any[]>(can('enrolment.approve') ? `/enrolments/approvals?${aqs}` : null, [aqs]);
  const policy = useFetch<any>('/enrolments/approval-policy');
  const steps = (policy.data?.steps ?? []).filter((x: any) => x.enabled);
  return (
    <>
      <div className="filters" style={{ marginBottom: 12 }}>
        <select className="ainp" style={{ width: 'auto' }} aria-label="Approval status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="pending">Pending</option><option value="approved">Approved</option><option value="rejected">Rejected</option>
        </select>
        <DateRange value={range} onChange={setRange} idPrefix="appr-dr" />
      </div>
      {policy.data && (
        <PhaseNote>
          {policy.data.enabled && steps.length
            ? <>Approval is needed for: <b>{steps.map((x: any) => (x.discount_pct_over != null ? `${x.label} (over ${x.discount_pct_over}%)` : x.label)).join(', ')}</b>.</>
            : <>Approvals are <b>off</b>: every enrolment is confirmed straight away.</>}
          {' '}Change this in <b>Administration › Settings › Enrolment approvals</b>.
        </PhaseNote>
      )}
      <ApprovalQueueCard rows={q.data ?? []} decided={status !== 'pending'} onChanged={() => q.reload()} />
    </>
  );
}

export function SaleClosure() {
  const { can } = useAuth();
  const ref = useRef_();
  // opened from Counsellor Performance: ?counsellor_id= (+ the leaderboard's range)
  const nav0 = useMemo(() => new URLSearchParams(window.location.search), []);
  const [fCounsellor, setFCounsellor] = useState<number | null>(Number(nav0.get('counsellor_id')) || null);
  // SHARED date range on the enrolment date (created_at). Default All time so nothing is hidden.
  const [range, setRange] = useState<{ from?: string; to?: string }>({ from: nav0.get('from') || undefined, to: nav0.get('to') || undefined });
  const eq = new URLSearchParams();
  if (range.from) eq.set('from', range.from);
  if (range.to) eq.set('to', range.to);
  const rangeKey = `${range.from ?? ''}~${range.to ?? ''}`;
  const { data, reload } = useFetch<any[]>('/enrolments' + (eq.toString() ? `?${eq}` : ''), [rangeKey]);
  const summary = useFetch<any>('/enrolments/summary');
  const [tick, setTick] = useState(0);
  const [fPay, setFPay] = useState<string[]>([]);
  const [fStatus, setFStatus] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const queue = useFetch<any[]>(can('enrolment.approve') ? '/enrolments/approvals?status=pending' : null);
  const policy = useFetch<any>('/enrolments/approval-policy');
  const [modal, setModal] = useState(false);
  const [edit, setEdit] = useState<any>(null);
  const ql = q.trim().toLowerCase();
  const rows = (data ?? []).filter((e) =>
    (!fCounsellor || Number(e.counsellor_id) === fCounsellor) &&
    (!fPay.length || fPay.includes(String(e.payment_status))) &&
    (!fStatus.length || fStatus.includes(String(e.status))) &&
    (!ql || [e.enrolment_no, e.lead_name, e.lead_phone, e.student_id, e.course_name].some((v) => String(v ?? '').toLowerCase().includes(ql))));
  const s = summary.data;

  const bump = () => { reload(); summary.reload(); queue.reload(); setTick((t) => t + 1); };

  // FB-2026-065 (re-opened 11 Dec 2026) — "also do the same things in Sale Closure ...": the same
  // Phone & Actions column Admissions & Enrolment got, from the same helpers, on the same
  // /enrolments payload (which already carries lead_phone + lead_whatsapp).
  const colOpts = { showOwner: true, showPhone: true, onWaCloud: useWaCloudChat() };

  return (
    <>
      {can('enrolment.create') && (
        <div className="page-actions">
          <button className="btn primary" onClick={() => setModal(true)}><Ic k="plus" />New enrolment</button>
        </div>
      )}
      <div className="filters" style={{ marginBottom: 12 }}>
        <label className="fchip" style={{ minWidth: 180 }}><Ic k="search" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search enrolment / student / phone"
            style={{ background: 'none', border: 'none', outline: 'none', color: 'var(--text)', font: 'inherit', width: '100%' }} /></label>
        <FilterMulti label="Payment status" icon="rupee" value={fPay as any} options={PAYMENT_STATUSES.map((p) => ({ id: p, name: p })) as any} onChange={setFPay as any} />
        <FilterMulti label="Enrolment status" icon="shield" value={fStatus as any}
          options={[['active', 'Active'], ['pending_approval', 'Pending approval'], ['completed', 'Completed'], ['cancelled', 'Cancelled'], ['rejected', 'Rejected']].map(([id, name]) => ({ id, name })) as any}
          onChange={setFStatus as any} />
        <DateRange value={range} onChange={setRange} idPrefix="enrol-dr" />
        {fCounsellor ? (
          <button className="btn sm" onClick={() => setFCounsellor(null)} data-testid="closure-counsellor-chip" title="Show every counsellor">
            Counsellor: {ref.users.find((u) => Number(u.id) === fCounsellor)?.name ?? `#${fCounsellor}`} <Ic k="x" />
          </button>
        ) : null}
      </div>

      {/* client 4 Sep — the cards follow the selected date range (default: this month) */}
      <FeeCards range={range} tick={tick} onPending={() => {
        // clickable Pending approval (client 4 Sep): jump to the queue, or filter the list to it
        const q = document.getElementById('enr-approval-queue');
        if (q) q.scrollIntoView({ behavior: 'smooth' }); else setFStatus(['pending_approval']);
      }} />

      {policy.data && !policy.data.enabled ? (
        <PhaseNote>
          Approvals are <b>off</b>: a counsellor closes a sale and it is closed.
          Switch them on per step in <b>Administration › Settings › Enrolment approvals</b> — no deploy.
        </PhaseNote>
      ) : null}

      {can('enrolment.approve') && (queue.data ?? []).length > 0 && (
        <div id="enr-approval-queue"><ApprovalQueueCard rows={queue.data ?? []} onChanged={bump} /></div>
      )}

      <TableCard
        title="Enrolments" icon="students" listKey="sale-closure"
        cols={enrolmentColumns(colOpts)}
        empty="No enrolments yet — close a sale from a lead, or convert an accepted quotation."
        rows={rows.map((e): Cell[] => enrolmentCells(e, {
          ...colOpts,
          actions: <EnrolmentActions e={e} onChanged={bump}
            extra={[can('enrolment.update') && e.status !== 'cancelled' && e.status !== 'rejected' && { label: 'Edit enrolment', icon: 'pencil', onClick: () => setEdit(e) }]} />,
        }))}
      />
      {modal && <EnrolmentModal onClose={() => setModal(false)} onSaved={bump} />}
      {edit && <EnrolmentModal initial={edit} onClose={() => setEdit(null)} onSaved={bump} />}
    </>
  );
}

/* ==================================================================== */
/*  MONTHLY TARGETS                                                      */
/* ==================================================================== */

export function TargetModal({ initial, onClose, onSaved }: {
  initial?: any; onClose: () => void; onSaved?: () => void;
}) {
  const ref = useRef_();
  const now = new Date();
  const [period, setPeriod] = useState<string>(
    initial?.period ? String(initial.period).slice(0, 7) : `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`,
  );
  const [scopeType, setScopeType] = useState<string>(initial?.scope_type ?? 'user');
  const [userId, setUserId] = useState<string>(String(initial?.user_id ?? ''));
  const [branchId, setBranchId] = useState<string>(String(initial?.branch_id ?? ''));
  const [verticalId, setVerticalId] = useState<string>(String(initial?.vertical_id ?? ''));
  const [enrolTarget, setEnrolTarget] = useState<string>(String(initial?.enrolment_target ?? ''));
  const [revTarget, setRevTarget] = useState<string>(minorToInput(initial?.revenue_target_minor));
  const [note, setNote] = useState<string>(initial?.note ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const save = async () => {
    setErr(''); setBusy(true);
    try {
      await api.post('/performance/targets', {
        period,
        scope_type: scopeType,
        user_id: scopeType === 'user' ? Number(userId) || null : null,
        branch_id: scopeType === 'branch' ? Number(branchId) || null : null,
        vertical_id: scopeType === 'vertical' ? Number(verticalId) || null : null,
        enrolment_target: Number(enrolTarget || 0),
        revenue_target: revTarget || '0',
        note: note || null,
      });
      toast('Target saved'); onSaved?.(); onClose();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="add-scrim">
      <div className="add-modal" style={{ maxWidth: 640 }}>
        <div className="ah">
          <h3><Ic k="target" />{initial ? 'Edit target' : 'Set a monthly target'}</h3>
          <button className="ax" onClick={onClose} aria-label="Close"><Ic k="x" /></button>
        </div>
        <div className="abody">
          <div className="form-grid">
            <div className="fld">
              <label htmlFor="t-period">Month <span className="star">*</span></label>
              <input id="t-period" className="ainp" type="month" value={period} onChange={(e) => setPeriod(e.target.value)} />
            </div>
            <div className="fld">
              <label htmlFor="t-scope">Target for <span className="star">*</span></label>
              <select id="t-scope" className="ainp" value={scopeType} onChange={(e) => setScopeType(e.target.value)}>
                <option value="user">A counsellor</option>
                <option value="branch">A branch</option>
                <option value="vertical">A vertical</option>
              </select>
            </div>
            {scopeType === 'user' && (
              <div className="fld">
                <label htmlFor="t-user">Counsellor <span className="star">*</span></label>
                <select id="t-user" className="ainp" value={userId} onChange={(e) => setUserId(e.target.value)}>
                  <option value="">—</option>
                  {ref.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                </select>
              </div>
            )}
            {scopeType === 'branch' && (
              <div className="fld">
                <label htmlFor="t-branch">Branch <span className="star">*</span></label>
                <select id="t-branch" className="ainp" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                  <option value="">—</option>
                  {ref.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </div>
            )}
            {scopeType === 'vertical' && (
              <div className="fld">
                <label htmlFor="t-vertical">Vertical <span className="star">*</span></label>
                <select id="t-vertical" className="ainp" value={verticalId} onChange={(e) => setVerticalId(e.target.value)}>
                  <option value="">—</option>
                  {ref.verticals.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                </select>
              </div>
            )}
            <div className="fld">
              <label htmlFor="t-enrol">Admissions target</label>
              <input id="t-enrol" className="ainp" type="number" min={0} value={enrolTarget}
                onChange={(e) => setEnrolTarget(e.target.value)} placeholder="0" />
            </div>
            <div className="fld">
              <label htmlFor="t-rev">Revenue target (₹)</label>
              <input id="t-rev" className="ainp" value={revTarget} onChange={(e) => setRevTarget(e.target.value)} placeholder="0.00" />
              <div className="fhint">Measured on BOOKED revenue — the net fee of approved enrolments closed this month, not cash collected.</div>
            </div>
            <div className="fld span2">
              <label htmlFor="t-note">Note</label>
              <input id="t-note" className="ainp" value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          </div>
          {err ? <div className="notice err" style={{ marginTop: 10 }}><Ic k="bolt" /><div>{err}</div></div> : null}
        </div>
        <div className="af">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy} onClick={save}><Ic k="check" />{busy ? 'Saving…' : 'Save target'}</button>
        </div>
      </div>
    </div>
  );
}

const barColor = (p: number) => (p >= 100 ? 'var(--green)' : p >= 60 ? 'var(--indigo)' : p >= 30 ? 'var(--amber)' : 'var(--rose)');

export function MonthlyTargets() {
  const { can } = useAuth();
  const now = new Date();
  const [period, setPeriod] = useState(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`);
  const { data, reload } = useFetch<any[]>(`/performance/targets?period=${period}`, [period]);
  const [modal, setModal] = useState(false);
  const [edit, setEdit] = useState<any>(null);
  const rows = data ?? [];

  const del = async (t: any) => {
    if (!await askConfirm(`Delete the ${period} target for ${t.label}?`)) return;
    try { await api.del(`/performance/targets/${t.id}`); toast('Target deleted'); reload(); }
    catch (e) { toast((e as Error).message); }
  };

  const branchBars = rows.filter((r) => r.scope_type !== 'user').map((r) => ({
    label: `${r.label} — ${r.actual_enrolments}/${r.enrolment_target} admissions`,
    val: `${r.enrolment_pct}%`,
    pct: Math.min(100, r.enrolment_pct),
    color: barColor(r.enrolment_pct),
  }));

  return (
    <>
      <div className="page-actions">
        <div className="fchip">
          <Ic k="cal" />
          <input type="month" value={period} onChange={(e) => setPeriod(e.target.value)} aria-label="Month"
            style={{ background: 'none', border: 'none', outline: 'none', color: 'var(--text)', fontFamily: 'inherit', fontSize: 12 }} />
        </div>
        {can('target.manage') && (
          <button className="btn primary" onClick={() => setModal(true)}><Ic k="plus" />Set a target</button>
        )}
      </div>
      <HBars title="Branch & vertical targets" rows={branchBars}
        empty="Branch targets appear once monthly targets are set" />
      <TableCard
        title="Counsellor targets" icon="target"
        cols={['Counsellor', 'Admissions target', 'Achieved', 'Revenue target', 'Achieved', '%', '']}
        empty="No targets set yet"
        rows={rows.filter((r) => r.scope_type === 'user').map((r): Cell[] => [
          r.label,
          String(r.enrolment_target),
          String(r.actual_enrolments),
          { mono: fmtINR(r.revenue_target_minor) },
          { mono: fmtINR(r.actual_revenue_minor) },
          { b: [`${r.enrolment_pct}%`, r.enrolment_pct >= 100 ? 'b-green' : r.enrolment_pct >= 60 ? 'b-indigo' : 'b-amber'] },
          {
            node: can('target.manage')
              ? <RowBtns items={[['pencil', 'Edit', () => setEdit(r)], ['trash', 'Delete', () => void del(r)]]} />
              : '',
          },
        ])}
      />
      {modal && <TargetModal onClose={() => setModal(false)} onSaved={reload} />}
      {edit && <TargetModal initial={edit} onClose={() => setEdit(null)} onSaved={reload} />}
    </>
  );
}

/* ==================================================================== */
/*  COUNSELLOR PERFORMANCE                                               */
/* ==================================================================== */

export function CounsellorPerformance() {
  const ref = useRef_();
  const [range, setRange] = useState<{ from?: string; to?: string }>(presetRange('month'));
  const [flt, setFlt] = useState<{ branch?: string; vertical?: string; user?: string }>({});

  const qs = new URLSearchParams();
  if (range.from) qs.set('from', range.from);
  if (range.to) qs.set('to', range.to);
  if (flt.branch) qs.set('branch_id', flt.branch);
  if (flt.vertical) qs.set('vertical_id', flt.vertical);
  if (flt.user) qs.set('user_id', flt.user);
  const q = qs.toString();

  const { data } = useFetch<any[]>(`/performance/leaderboard?${q}`, [q]);
  const summary = useFetch<any>(`/performance/summary?${q}`, [q]);
  // 12 Nov 2026 — trend (leads / calls / enrolments per day) + each counsellor's target vs achieved
  const trend = useFetch<any>(`/performance/trend?${q}`, [q]);
  const targets = useFetch<any[]>(`/performance/target-progress?${q}`, [q]);
  const rows = data ?? [];
  const s = summary.data;
  const talk = (sec: number | null | undefined) => {
    const v = Number(sec ?? 0);
    if (!v) return '0m';
    const h = Math.floor(v / 3600); const m = Math.round((v % 3600) / 60);
    return h ? `${h}h ${m}m` : `${m}m`;
  };

  const tat = (m: number | null) => (m === null ? '—' : m < 60 ? `${m}m` : `${Math.round(m / 60)}h`);
  const pctVal = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v}%`);
  // client 31 Oct (6): the counsellor and each number open the records behind them
  const screen = useContext(ScreenCtx);
  const toLeads = (uid: number) => screen?.go('leads', 'all', { owner_id: uid, created_from: range.from, created_to: range.to });
  const toSales = (uid: number) => screen?.go('perf', 'closure', { counsellor_id: uid, from: range.from, to: range.to });
  const toCalls = (uid: number) => screen?.go('calls', 'overview', { user_id: uid, from: range.from, to: range.to });
  const link = (label: string, onClick: () => void, title: string): Cell => ({
    node: <a className="cell-link" role="link" tabIndex={0} title={title} onClick={onClick}
      onKeyDown={(ev) => { if (ev.key === 'Enter') onClick(); }}>{label}</a>,
    sort: Number(label.replace(/[^\d.-]/g, '')) || label,
  });

  return (
    <>
      <div className="page-actions" style={{ flexWrap: 'wrap', gap: 8 }}>
        <DateRange value={range} onChange={setRange} idPrefix="cp-dr" />
        <select className="ainp" style={{ maxWidth: 180 }} aria-label="Branch"
          value={flt.branch ?? ''} onChange={(e) => setFlt((f) => ({ ...f, branch: e.target.value || undefined }))}>
          <option value="">All branches</option>
          {ref.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        <select className="ainp" style={{ maxWidth: 180 }} aria-label="Vertical"
          value={flt.vertical ?? ''} onChange={(e) => setFlt((f) => ({ ...f, vertical: e.target.value || undefined }))}>
          <option value="">All verticals</option>
          {ref.verticals.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
        </select>
        <select className="ainp" style={{ maxWidth: 200 }} aria-label="Counsellor"
          value={flt.user ?? ''} onChange={(e) => setFlt((f) => ({ ...f, user: e.target.value || undefined }))}>
          <option value="">All counsellors</option>
          {selectableUsers(ref.users).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
      </div>

      {/* Row 1 — Sales */}
      <Kpis items={[
        { lab: 'Leads Assigned', val: String(s?.leads ?? 0), ic: 'leads' },
        { lab: 'Leads Contacted', val: String(s?.leads_contacted ?? 0), ic: 'wa' },
        { lab: 'Enrolments', val: String(s?.enrolments ?? 0), ic: 'check' },
        { lab: CONVERSION_LABEL_COUNSELLOR, val: s ? (s.leads > 0 ? pctVal(s.conversion_pct) : '—') : '—', ic: 'target' },
      ]} />
      {/* Row 2 — Financial & Productivity */}
      <Kpis items={[
        { lab: 'Revenue Booked', val: s ? fmtINR(s.revenue_minor) : '—', ic: 'rupee' },
        { lab: 'Revenue Collected', val: s ? fmtINR(s.collected_minor) : '—', ic: 'rupee' },
        { lab: 'Meetings Scheduled', val: String(s?.meetings ?? 0), ic: 'clock' },
        { lab: 'Follow-up Adherence', val: s ? pctVal(s.adherence_pct) : '—', ic: 'perf' },
      ]} />
      {/* Row 3 — Calls (12 Nov 2026: from the counsellor phone app's call log) */}
      <Kpis items={[
        { lab: 'Calls (made + received)', val: String(s?.calls ?? 0), ic: 'calls' },
        { lab: 'Outgoing calls', val: String(s?.calls_out ?? 0), ic: 'phone' },
        { lab: 'Connected', val: s ? `${s.calls_connected ?? 0}${s.connect_pct != null ? ` · ${s.connect_pct}%` : ''}` : '—', ic: 'check' },
        { lab: 'Talk time', val: s ? talk(s.talk_seconds) : '—', ic: 'clock' },
      ]} />

      <TableCard
        title="Leaderboard" icon="perf" listKey="counsellor-performance" serial
        cols={['Counsellor', 'Leads', 'Contacted', 'Activity', 'Calls', 'Connected', 'Talk time', 'Conv%', 'Enrol', 'Meetings', 'Revenue booked', 'Collected', 'TAT', 'Adherence']}
        empty="Leaderboard fills as leads & closures accumulate"
        rows={rows.map((r): Cell[] => [
          { node: <a className="cell-link" role="link" tabIndex={0} title={`Open ${r.user_name}'s leads`}
            onClick={() => toLeads(r.user_id)} onKeyDown={(ev) => { if (ev.key === 'Enter') toLeads(r.user_id); }}><b>{r.user_name}</b></a>, sort: String(r.user_name ?? '').toLowerCase() },
          link(String(r.leads), () => toLeads(r.user_id), `Open ${r.user_name}'s leads`),
          link(String(r.leads_contacted ?? 0), () => toLeads(r.user_id), `Open ${r.user_name}'s leads`),
          String(r.activities),
          link(String(r.calls ?? 0), () => toCalls(r.user_id), `Open ${r.user_name}'s calls`),
          link(`${r.calls_connected ?? 0}${r.connect_pct != null ? ` (${r.connect_pct}%)` : ''}`, () => toCalls(r.user_id), `Open ${r.user_name}'s calls`),
          { mono: talk(r.talk_seconds), sort: Number(r.talk_seconds ?? 0) } as Cell,
          // no leads in the range: a conversion % would be a made-up number
          r.leads > 0 ? { b: [`${r.conversion_pct}%`, r.conversion_pct >= 20 ? 'b-green' : r.conversion_pct >= 10 ? 'b-indigo' : 'b-gray'] } : '—',
          link(String(r.enrolments), () => toSales(r.user_id), `Open ${r.user_name}'s enrolments`),
          String(r.meetings ?? 0),
          link(fmtINR(r.revenue_minor), () => toSales(r.user_id), `Open ${r.user_name}'s enrolments`),
          link(fmtINR(r.collected_minor), () => toSales(r.user_id), `Open ${r.user_name}'s enrolments`),
          tat(r.tat_median_minutes),
          r.adherence_pct === null ? '—' : `${r.adherence_pct}%`,
        ])}
      />
      <PerfTargets rows={targets.data ?? []} />
      <PerfTrend data={trend.data} />
      <div className="card" style={{ marginTop: 12 }}>
        <div className="card-pad">
          <div className="sub" style={{ marginTop: 0 }}>
            <b>Calls:</b> from the counsellor phone app's call log — Connected means the call had talk time; click a number to open those calls.
            <b> Row 1 (Sales):</b> Leads Assigned · Leads Contacted (leads with a call, note or other activity logged) · Enrolments · Conversion % (enrolments / owned leads).
            <b> Row 2 (Financial &amp; Productivity):</b> Revenue Booked (net fee of approved enrolments) · Revenue Collected (cash receipted) · Meetings Scheduled (calendar meetings) · Follow-up Adherence (follow-ups completed on time). They are different numbers and are shown separately on purpose.
            All figures respect the calendar range and the Branch / Vertical / Counsellor filter above.
          </div>
        </div>
      </div>
    </>
  );
}

/* ==================================================================== */
/*  FEE COLLECTION — LITE                                                */
/* ==================================================================== */

export function CollectModal({ enrolmentId, installmentId, leadId, defaultAmount, onClose, onSaved }: {
  enrolmentId?: number; installmentId?: number; leadId?: number; defaultAmount?: string; onClose: () => void; onSaved?: () => void;
}) {
  // item #6 — search the existing enrolments/students to collect against (server-side q filter).
  const [search, setSearch] = useState('');
  // client 30-Aug (bug): when opened inside a student profile, scope enrolments to that student only.
  const enrolQuery = `/enrolments?status=active${leadId ? `&lead_id=${leadId}` : ''}${search.trim() ? `&q=${encodeURIComponent(search.trim())}` : ''}`;
  const enrolments = useFetch<any[]>(enrolQuery, [enrolQuery]);
  const meta = useFetch<any>('/fees/meta');
  const [enrolment, setEnrolment] = useState<string>(String(enrolmentId ?? ''));
  const [amount, setAmount] = useState(defaultAmount ?? '');
  // FB-2026-038 (client, re-opened 7 Dec): "there are no any option to collect exam fee, if we
  // collect exam fee 10000 it deducts partial from planed installment so make option to collect
  // seprat exam fee." An enrolment owes two different things and they are collected separately —
  // the course fee (which the payment plan splits into instalments) and the exam fee (which no
  // instalment covers). The server caps and applies each head on its own.
  const [purpose, setPurpose] = useState<'course_fee' | 'exam_fee'>('course_fee');
  const [mode, setMode] = useState('cash');
  const [reference, setReference] = useState('');
  const [receivedAt, setReceivedAt] = useState(new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const list = enrolments.data ?? [];
  const chosen = list.find((e) => String(e.id) === enrolment);
  // item #6 — Branch › Vertical › Course breadcrumb for the chosen enrolment (same path pattern as the receipt modal).
  const chosenPath = chosen ? [chosen.branch_name, chosen.vertical_name, chosen.course_name].filter(Boolean).join(' › ') : '';
  const needsRef = ['cheque', 'upi', 'online'].includes(mode);
  // What each head still owes. course_paid / exam_paid come from the enrolment list; an older
  // response that carries neither is all course fee, which is what every receipt used to be.
  const examMinor = Number(chosen?.exam_fee_minor ?? 0);
  const examPaid = Number(chosen?.exam_paid_minor ?? 0);
  const examRoom = Math.max(0, examMinor - examPaid);
  const coursePaid = Number(chosen?.course_paid_minor ?? chosen?.paid_minor ?? 0);
  const courseRoom = Math.max(0, Number(chosen?.net_fee_minor ?? 0) - coursePaid);
  const hasExamFee = examMinor > 0;
  const room = purpose === 'exam_fee' ? examRoom : courseRoom;
  /** Switching head re-fills the amount with THAT head's outstanding — the figure the clerk wants
   *  nine times out of ten, and the only one the server will accept in full. */
  const pickPurpose = (p: 'course_fee' | 'exam_fee') => {
    setPurpose(p);
    const r = p === 'exam_fee' ? examRoom : courseRoom;
    if (r > 0) setAmount((r / 100).toFixed(2));
  };
  // FB-2026-038 — the profile's "Collect payment" opens with the whole balance typed in, and on an
  // enrolment carrying an exam fee that is MORE than the course fee can take. Trim the untouched
  // default down to the head that is selected, once, so the first click is not a refusal. Anything
  // the clerk has typed is left exactly as typed.
  const [defaultTrimmed, setDefaultTrimmed] = useState(false);
  useEffect(() => {
    if (defaultTrimmed || !chosen || !hasExamFee) return;
    setDefaultTrimmed(true);
    if (amount && amount === (defaultAmount ?? '') && courseRoom > 0
        && Math.round(Number(amount) * 100) > courseRoom) {
      setAmount((courseRoom / 100).toFixed(2));
    }
  }, [defaultTrimmed, chosen, hasExamFee, courseRoom, amount, defaultAmount]);
  // dev/143 (client 28aug, item 3 REDO) — the search now FILLS the modal: picking a result sets
  // the enrolment (breadcrumb + fee lines follow) and defaults the amount to the outstanding
  // balance. Previously the search only narrowed a separate <select> the user still had to open,
  // so it felt like "search does nothing"; and phone matching missed formatted numbers (fixed
  // server-side to match on digits-only).
  const pickEnrol = (e: any) => {
    setEnrolment(String(e.id));
    const bal = Number(e.balance_minor ?? 0);
    if ((!amount || amount === (defaultAmount ?? '')) && bal > 0) setAmount((bal / 100).toFixed(2));
  };

  const save = async () => {
    setErr(''); setBusy(true);
    try {
      const r = await api.post<any>('/fees/collect', {
        enrolment_id: Number(enrolment),
        amount,
        mode,
        reference: reference || null,
        // the bare day: the server reads it as an Indian calendar day (today = now). Gluing on the
        // UTC clock made a payment taken before 05:30 IST land 'in the future' (client, 1 Nov).
        received_at: receivedAt || undefined,
        note: note || null,
        // FB-2026-038 — which of the two heads this payment pays.
        purpose,
        // dev/115 — a per-installment Collect targets THIS installment first, overflow oldest-due.
        // An exam-fee payment is never applied to an instalment, so it carries no target.
        installment_id: (purpose === 'exam_fee' ? undefined : installmentId) || undefined,
      });
      toast(`Receipt ${r.receipt_no} — ${r.fully_paid ? 'paid in full' : `${fmtINR(r.balance_minor)} outstanding`}`);
      onSaved?.(); onClose();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="add-scrim">
      <div className="add-modal" style={{ maxWidth: 620 }}>
        <div className="ah">
          <h3><Ic k="rupee" />Record a payment</h3>
          <button className="ax" onClick={onClose} aria-label="Close"><Ic k="x" /></button>
        </div>
        <div className="abody">
          <div className="form-grid">
            {!enrolmentId && !installmentId && (
              <div className="fld span2">
                <label htmlFor="c-search">Find student / enrolment</label>
                <input id="c-search" className="ainp" value={search} onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search by enrolment no / student name / phone" autoComplete="off" />
                {search.trim() ? (
                  <div className="collect-results" data-testid="collect-search-results" role="listbox">
                    {enrolments.loading && list.length === 0 ? (
                      <div className="fhint">Searching&hellip;</div>
                    ) : list.length === 0 ? (
                      <div className="fhint">No active enrolment matches '{search.trim()}'.</div>
                    ) : list.slice(0, 8).map((e) => (
                      <button type="button" key={e.id} role="option" aria-selected={String(e.id) === enrolment}
                        className={`collect-result${String(e.id) === enrolment ? ' on' : ''}`} onClick={() => pickEnrol(e)}>
                        <span className="cr-main"><b className="mono">{e.enrolment_no}</b> · {e.lead_name}{e.lead_phone ? ` · ${e.lead_phone}` : ''}{e.course_name ? ` · ${e.course_name}` : ''}</span>
                        <span className="cr-bal">{fmtINR(e.balance_minor)} due</span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            )}
            <div className="fld span2">
              <label htmlFor="c-enrolment">Enrolment <span className="star">*</span></label>
              <select id="c-enrolment" className="ainp" value={enrolment} onChange={(e) => setEnrolment(e.target.value)} disabled={!!installmentId || !!enrolmentId}>
                <option value="">—</option>
                {(enrolmentId ? list.filter((e) => String(e.id) === String(enrolmentId)) : list).map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.enrolment_no} · {e.lead_name}{e.course_name ? ` · ${e.course_name}` : ''} — {fmtINR(e.balance_minor)} due
                  </option>
                ))}
              </select>
              {chosen ? (
                <>
                  <div className="fhint"><span className="kl">Branch › Vertical › Course</span> <b>{chosenPath || '—'}</b></div>
                  <div className="fhint">
                    Net fee {fmtINR(chosen.net_fee_minor)}{hasExamFee ? ` + exam ${fmtINR(examMinor)}` : ''} ·
                    total payable {fmtINR(Number(chosen.total_payable_minor ?? (Number(chosen.net_fee_minor) + examMinor)))} · paid {fmtINR(chosen.paid_minor)} ·
                    <b> outstanding {fmtINR(chosen.balance_minor)}</b>. More than the outstanding balance is refused.
                  </div>
                  {hasExamFee ? (
                    <div className="fhint" data-testid="collect-heads">
                      Of that, course fee <b>{fmtINR(courseRoom)}</b> and exam fee <b>{fmtINR(examRoom)}</b> are still to come — collected separately.
                    </div>
                  ) : null}
                </>
              ) : <div className="fhint">Only APPROVED, active enrolments can take money.</div>}
            </div>
            {hasExamFee ? (
              <div className="fld span2" data-testid="collect-purpose">
                <label htmlFor="c-purpose">This payment is for <span className="star">*</span></label>
                <select id="c-purpose" className="ainp" value={purpose} onChange={(e) => pickPurpose(e.target.value as 'course_fee' | 'exam_fee')}>
                  <option value="course_fee">Course fee — {fmtINR(courseRoom)} outstanding</option>
                  <option value="exam_fee">Exam fee — {fmtINR(examRoom)} outstanding{examPaid > 0 ? ` (${fmtINR(examPaid)} already paid)` : ''}</option>
                </select>
                <div className="fhint" data-testid="collect-purpose-hint">
                  {purpose === 'exam_fee'
                    ? 'The exam fee is not part of the payment plan, so this payment leaves the instalments exactly as they are.'
                    : 'Course-fee money is applied to the instalments, oldest due first.'}
                </div>
              </div>
            ) : null}
            <div className="fld">
              <label htmlFor="c-amount">Amount (₹) <span className="star">*</span></label>
              <input id="c-amount" className="ainp" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" />
              <div className="fhint">
                Partial payments are fine.{hasExamFee ? ` Up to ${fmtINR(room)} under ${purpose === 'exam_fee' ? 'the exam fee' : 'the course fee'}.` : ''}
              </div>
            </div>
            <div className="fld">
              <label htmlFor="c-mode">Mode <span className="star">*</span></label>
              <select id="c-mode" className="ainp" value={mode} onChange={(e) => setMode(e.target.value)}>
                {(meta.data?.modes ?? [
                  { key: 'cash', label: 'Cash' }, { key: 'upi', label: 'UPI' }, { key: 'card', label: 'Card' },
                  { key: 'cheque', label: 'Cheque' }, { key: 'online', label: 'Online transfer' },
                ]).map((m: any) => <option key={m.key} value={m.key}>{m.label}</option>)}
              </select>
            </div>
            <div className="fld">
              <label htmlFor="c-ref">Reference{needsRef ? <span className="star">*</span> : null}</label>
              <input id="c-ref" className="ainp" value={reference} onChange={(e) => setReference(e.target.value)}
                placeholder="UTR / cheque number" />
              {needsRef ? <div className="fhint">Required for {mode} — a receipt nobody can reconcile is a rumour.</div> : null}
            </div>
            <div className="fld">
              <label htmlFor="c-date">Received on</label>
              <input id="c-date" className="ainp" type="date" value={receivedAt} onChange={(e) => setReceivedAt(e.target.value)} />
            </div>
            <div className="fld span2">
              <label htmlFor="c-note">Note</label>
              <input id="c-note" className="ainp" value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          </div>
          <div className="fhint" style={{ marginTop: 8 }}>
            Paid online? A Razorpay payment link (Finance › Online Payments) records itself on payment. A transfer made
            outside Razorpay is recorded here by hand, with its UTR as the reference.
          </div>
          {err ? <div className="notice err" style={{ marginTop: 10 }}><Ic k="bolt" /><div>{err}</div></div> : null}
        </div>
        <div className="af">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy} onClick={save}><Ic k="check" />{busy ? 'Saving…' : 'Record payment'}</button>
        </div>
      </div>
    </div>
  );
}

/**
 * FEE RECEIPT — a read-only details popup (client feedback item 5, the "View" action on the
 * Fee Receipt Records list). Shows the receipt with its Branch > Vertical > Course path; the
 * PDF is downloaded from the separate "Download receipt PDF" action (R2/streamed by the API).
 */
export function ReceiptViewModal({ r, onClose }: { r: any; onClose: () => void }) {
  const path = [r.branch_name, r.vertical_name, r.course_name].filter(Boolean).join(' › ') || '—';
  return (
    <div className="add-scrim">
      <div className="add-modal" style={{ maxWidth: 520 }}>
        <div className="ah"><h3><Ic k="rupee" />Receipt {r.receipt_no}</h3><button className="ax" onClick={onClose} aria-label="Close"><Ic k="x" /></button></div>
        <div className="abody">
          <div className="kv-grid">
            <div><span className="kl">Student</span><span className="kvv">{r.lead_name}</span></div>
            <div><span className="kl">Enrolment</span><span className="kvv">{r.enrolment_no}</span></div>
            <div><span className="kl">Amount</span><span className="kvv">{fmtINR(r.amount_minor)}</span></div>
            <div><span className="kl">Mode</span><span className="kvv">{String(r.mode).toUpperCase()}</span></div>
            {/* FB-2026-038 (re-opened) — course fee or exam fee; the two are collected separately. */}
            <div><span className="kl">Paid towards</span><span className="kvv" data-testid="receipt-view-purpose">{r.purpose === 'exam_fee' ? 'Exam fee' : 'Course fee'}</span></div>
            <div><span className="kl">Reference</span><span className="kvv">{r.reference || '—'}</span></div>
            <div><span className="kl">Received</span><span className="kvv">{fmtDateTimeIST(r.received_at)}</span></div>
            <div className="span2"><span className="kl">Branch › Vertical › Course</span><span className="kvv">{path}</span></div>
            {r.note ? <div className="span2"><span className="kl">Note</span><span className="kvv">{r.note}</span></div> : null}
          </div>
        </div>
        <div className="af">
          <button className="btn" onClick={onClose}>Close</button>
          <button className="btn primary" onClick={() => openPdf(`/fees/receipts/${r.id}/pdf`)}><Ic k="doc" />Download PDF</button>
        </div>
      </div>
    </div>
  );
}

/**
 * FB-2026-086 — the payment modes a fee receipt may carry, for the Mode of payment filter.
 * These five are what the database accepts (`fee_receipt.mode`), so there is no sixth option
 * that would silently return nothing; "bank transfer" is recorded as Online transfer.
 */
export const PAYMENT_MODES: Array<{ key: string; label: string }> = [
  { key: 'cash', label: 'Cash' }, { key: 'upi', label: 'UPI' }, { key: 'card', label: 'Card' },
  { key: 'cheque', label: 'Cheque' }, { key: 'online', label: 'Online transfer' },
];

/**
 * FB-2026-086 RE-OPENED (27 Dec 2026) — "date filter bhi ispe apply ho". The two cards above the
 * Fee Receipts list are counted over the chosen date range, so each one says in words which range
 * that is. A day arrives as yyyy-mm-dd (the input's own format) and is read in India as dd-mm-yyyy.
 */
export function periodWords(range: { from?: string; to?: string }): string {
  const day = (v?: string) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v ?? '').trim());
    return m ? `${m[3]}-${m[2]}-${m[1]}` : '';
  };
  const a = day(range.from); const b = day(range.to);
  if (a && b) return a === b ? a : `${a} to ${b}`;
  if (a) return `From ${a}`;
  if (b) return `Up to ${b}`;
  return 'All time';
}

export function FeeCollection() {
  const { can } = useAuth();
  const ref = useRef_();
  const { scope: gScope } = useScope();
  // FB-2026-065 (re-opened) — Live Chat on the student's number, the same handler as every other list
  const onWaCloud = useWaCloudChat();
  // SHARED date range on the receipt date (received_at). Default All time.
  // FB-2026-031 - opened from a Finance Dashboard card, this list starts on that card's period.
  const [range, setRange] = useState<{ from?: string; to?: string }>(navRange);
  // Global top-bar scope (Branch › Vertical) seeds these; the in-panel filters narrow further.
  const [fBranches, setFBranches] = useState<number[]>(gScope.branches ?? []);
  const [fVerticals, setFVerticals] = useState<number[]>(gScope.verticals ?? []);
  // FB-2026-085 — opened from the Fresh / Due Fee Collection card on Collection Reports, this list
  // shows exactly that card's receipts. A chip says so and clears it, so nobody is left looking at
  // a filtered list with no sign of why. No `split` in the URL → the whole list, as before.
  const [split, setSplit] = useState<string>(() => navList('split')[0] ?? '');
  /**
   * FB-2026-085 / FB-2026-086 (client, 20 Dec 2026) — "then you can put a search option here …
   * after that, you can also filter the mode of payment option … cash, UPI, card, online, bank
   * transfer." The receipts endpoint has taken `q` and `mode` all along; this is the screen for
   * them. The search is debounced so a long list is not re-queried on every keystroke, and both
   * arrive pre-set when a Collection Reports card opens this list.
   */
  const [qText, setQText] = useState<string>(() => navList('q')[0] ?? '');
  const [q, setQ] = useState<string>(() => navList('q')[0] ?? '');
  useEffect(() => { const t = setTimeout(() => setQ(qText.trim()), 300); return () => clearTimeout(t); }, [qText]);
  const [mode, setMode] = useState<string>(() => navList('mode')[0] ?? '');
  const fq = new URLSearchParams();
  if (range.from) fq.set('from', range.from);
  if (range.to) fq.set('to', range.to);
  if (split) fq.set('split', split);
  if (q) fq.set('q', q);
  if (mode) fq.set('mode', mode);
  if (fBranches.length) fq.set('branch_ids', fBranches.join(','));
  if (fVerticals.length) fq.set('vertical_ids', fVerticals.join(','));
  fq.set('include_reversed', '1');   // reversed payments stay on record, struck through (4 Sep)
  const rangeKey = `${fq.toString()}`;
  const { data, reload } = useFetch<any[]>('/fees/receipts' + (fq.toString() ? `?${fq}` : ''), [rangeKey]);
  /**
   * FB-2026-086 — the summary now carries the SCREEN's filters (date range, search, payment
   * mode as well as branch / vertical), because the Fresh / Due cards and the Collection Split
   * donut below are counted from the same receipts the table shows. The four KPIs above them
   * (MTD, Today, Outstanding, Receipts) are all-time / month-to-date by definition and the
   * server leaves them alone. `split` is deliberately NOT sent: the two cards always show both
   * halves, so clicking one never makes the other disappear.
   */
  const sQs = new URLSearchParams();
  if (fBranches.length) sQs.set('branch_ids', fBranches.join(','));
  if (fVerticals.length) sQs.set('vertical_ids', fVerticals.join(','));
  if (range.from) sQs.set('from', range.from);
  if (range.to) sQs.set('to', range.to);
  if (q) sQs.set('q', q);
  if (mode) sQs.set('mode', mode);
  const summary = useFetch<any>(`/fees/summary?${sQs.toString()}`, [sQs.toString()]);
  const [modal, setModal] = useState(false);
  const rows = data ?? [];
  const s = summary.data;
  const [viewRec, setViewRec] = useState<any | null>(null);
  const [editRec, setEditRec] = useState<any | null>(null);
  const [revRec, setRevRec] = useState<any | null>(null);
  const bump = () => { reload(); summary.reload(); };

  const total = (s?.by_mode ?? []).reduce((a: number, m: any) => a + m.total_minor, 0);
  // FB-2026-086 — the Fresh / Due figures for the period on screen, and each one's share of it
  // ("85.86% of total", as his mock-up writes it). Blank while the summary is still loading.
  const per = s?.period;
  const pctOfPeriod = (part?: number) => {
    const g = per?.gross_minor ?? 0;
    return g > 0 && part != null ? `${((part * 100) / g).toFixed(2)}% of total` : undefined;
  };

  return (
    <>
      {can('fee.collect') && (
        <div className="page-actions">
          <button className="btn primary" onClick={() => setModal(true)}><Ic k="plus" />Record payment</button>
        </div>
      )}
      {/* FB-2026-086 RE-OPENED (27 Dec 2026) — "image me today and outstanding card nhi hai ise
          remove kar do aap iski jarurat nhai hai and reciepts card ko clickable bana do and date
          filter bhi ispe apply ho ye set kar do aap."
          His mock-up has neither a Today card nor an Outstanding card, so both are gone. The two
          that stay are counted over the FILTERS ON SCREEN — the date range, the search and the
          payment mode as well as branch / vertical — not month-to-date and not all-time, which
          is what made them disagree with the list under them. `period` is the same block the
          Fresh / Due cards and the donut are drawn from, so all five figures are one set of
          receipts. The Receipts card is clickable: it clears a Fresh / Due narrowing and puts the
          whole period back on the list. */}
      <Kpis cols={2} items={[
        { lab: 'Collected', val: per ? fmtINR(per.gross_minor) : '—', ic: 'rupee', hint: periodWords(range) },
        { lab: 'Receipts', val: per ? String(per.receipts_n) : '—', ic: 'doc', hint: periodWords(range),
          onClick: () => setSplit(''), navLabel: 'Receipts — show every receipt in this period' },
      ]} />
      {/* FB-2026-086 — "this will change its card. According to the image, make it a card and
          clickable that card. After clicking on it, we can filter it." His mock-up's Fresh
          Collection / Due Fee Collection pair, with each one's share of the period's total and
          its receipt count, and the Collection Split donut beside them — the same two blocks
          Collection Reports already draws, fed from the same server rule. Clicking a card
          filters THIS list to that card's receipts (he asked to filter, not to navigate away);
          the chip in the filter row says so and clears it. */}
      <Kpis cols={2} items={[
        { lab: 'Fresh Collection', val: per ? fmtINR(per.fresh_minor) : '—', ic: 'students',
          hint: `New admission / current term fee · ${per?.fresh_n ?? 0} receipt${per?.fresh_n === 1 ? '' : 's'}`,
          tag: pctOfPeriod(per?.fresh_minor), onClick: () => setSplit(split === 'fresh' ? '' : 'fresh'),
          navLabel: 'Fresh Collection — show only these receipts' },
        { lab: 'Due Fee Collection', val: per ? fmtINR(per.due_minor) : '—', ic: 'clock',
          hint: `Collection of pending (previous due) fees · ${per?.due_n ?? 0} receipt${per?.due_n === 1 ? '' : 's'}`,
          tag: pctOfPeriod(per?.due_minor), onClick: () => setSplit(split === 'due' ? '' : 'due'),
          navLabel: 'Due Fee Collection — show only these receipts' },
      ]} />
      <div className="card" style={{ marginBottom: 12 }}>
        <div className="card-head"><h3><Ic k="rupee" />Collection Split</h3></div>
        <div className="card-pad">
          <DonutChart ariaLabel="Collection split — fresh against due fee collection" fmt={fmtINR}
            data={[{ label: 'Fresh Collection', value: per?.fresh_minor ?? 0 }, { label: 'Due Fee Collection', value: per?.due_minor ?? 0 }]} />
        </div>
      </div>
      <div className="filters" style={{ marginBottom: 12 }}>
        {/* FB-2026-086 — "then you can put a search option here." Receipt number, student name
            and the payment reference, the same four columns the endpoint already searched. */}
        <label className="fchip" style={{ minWidth: 230 }}><Ic k="search" />
          <input value={qText} onChange={(e) => setQText(e.target.value)} data-testid="fees-search"
            aria-label="Search receipts by student, receipt number, reference or mobile number"
            placeholder="Search student / receipt no / reference / mobile"
            style={{ background: 'none', border: 'none', outline: 'none', color: 'var(--text)', font: 'inherit', width: '100%' }} />
          {qText ? <button className="icon-btn sm" title="Clear the search" aria-label="Clear the search"
            onClick={() => setQText('')}><Ic k="x" /></button> : null}
        </label>
        {/* FB-2026-086 — "you can also filter the mode of payment option … cash, UPI, card,
            online, bank transfer." These five are the modes a receipt may actually carry. */}
        <label className="fchip"><Ic k="rupee" />
          <select value={mode} onChange={(e) => setMode(e.target.value)} data-testid="fees-mode"
            aria-label="Filter by mode of payment"
            style={{ background: 'none', border: 'none', outline: 'none', color: 'var(--text)', font: 'inherit' }}>
            <option value="">All payment modes</option>
            {(PAYMENT_MODES).map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
          </select>
        </label>
        <FilterMulti label="Branch" icon="branch" value={fBranches} options={(ref.branches ?? []) as any} onChange={setFBranches} />
        <FilterMulti label="Vertical" icon="ops" value={fVerticals} options={(ref.verticals ?? []) as any} onChange={setFVerticals} />
        <DateRange value={range} onChange={setRange} idPrefix="fees-dr" />
        {split === 'fresh' || split === 'due' ? (
          <button className="fchip on" onClick={() => setSplit('')} data-testid="fees-split-chip"
            title="Showing only these receipts — click to show all">
            <Ic k="check" />{split === 'fresh' ? 'Fresh Collection only' : 'Due Fee Collection only'}<Ic k="x" />
          </button>
        ) : null}
      </div>
      <HBars title="Collection by mode"
        rows={(s?.by_mode ?? []).map((m: any) => ({
          label: `${m.label} — ${m.n} receipt${m.n === 1 ? '' : 's'}`,
          val: fmtINR(m.total_minor),
          pct: total > 0 ? Math.round((m.total_minor * 100) / total) : 0,
          color: 'var(--indigo)',
        }))}
        empty="No payments recorded yet" />
      {/* FB-2026-054 (client, 8 Dec 2026) - "you have put a scroller on the SCREEN … this table
          is not scrolling … this is the heading of this whole portion, see, it goes up, so you
          don't know which column it is for. Put this scroller on the table." This was the only
          finance list WITHOUT `fill`: Fee Invoices, Refunds, Payment Plans, Fee Management,
          Revenue and the Collection Report all have it, so only here did the column header
          scroll off the top of the page with the rest of the screen. `fill` gives the rows
          their own box with the header locked to the top of it - and, like every other list,
          the Columns chooser. */}
      {/* FB-2026-059 (client, 9 Dec 2026) — "like you have given an export option here, in Fee
          Invoices — export in Fee Collection as well … there is no export option in Fee Collection."
          The same ListActions pair Fee Invoices carries, over the rows on screen (filters and date
          range included), with the money in rupees and the codes spelled out. */}
      <TableCard
        fill title="Fee Receipt Records" icon="rupee"
        more={<ListActions onExport={() => downloadObjectsCsv('fee-collection.csv', rows.map((r) => ({
          receipt_no: r.receipt_no, student: r.lead_name, phone: r.student_phone || '',
          enrolment_no: r.enrolment_no || '', paid_amount: (Number(r.amount_minor) / 100).toFixed(2),
          payment_mode: String(r.mode).toUpperCase(), reference: r.reference || '',
          received_date: dt(r.received_at),
          due_after_payment: r.balance_minor == null ? '' : (Math.max(0, Number(r.balance_minor)) / 100).toFixed(2),
          current_due: r.current_balance_minor == null ? '' : (Math.max(0, Number(r.current_balance_minor)) / 100).toFixed(2),
          status: r.reversal_status === 'reversed' ? 'Reversed' : r.reversal_status === 'requested' ? 'Reversal requested' : 'Posted',
          branch: r.branch_name || '', vertical: r.vertical_name || '', course: r.course_name || '',
        })))} onRefresh={bump} />}
        cols={['Receipt', 'Student', 'Phone & Actions', 'Enrolment', 'Paid Amount', 'Payment Mode', 'Reference', 'Received Date', 'Due After Payment', 'Current Due', 'Status', 'Branch', 'Vertical', 'Course', 'Actions']}
        empty={q || mode ? 'No receipts match this search / payment mode.' : 'No payments recorded yet'}
        rows={rows.map((r): Cell[] => {
          const reversed = r.reversal_status === 'reversed';
          const strike = reversed ? { textDecoration: 'line-through', opacity: 0.6 } : undefined;
          return [
          { node: <b className="mono" style={strike}>{r.receipt_no}</b>, sort: r.receipt_no },
          r.lead_name,
          // FB-2026-065 (re-opened 11 Dec 2026) — the number + call / copy / WhatsApp / Cloud chat
          { node: <PhoneActions phone={r.student_phone} whatsapp={r.student_whatsapp} onWaCloud={onWaCloud} />,
            sort: String(r.student_phone ?? '') },
          { mono: r.enrolment_no },
          { node: <span className="mono" style={strike}>{fmtINR(r.amount_minor)}</span>, sort: Number(r.amount_minor) },
          { b: [r.mode.toUpperCase(), 'b-indigo'] },
          r.reference ? { mono: r.reference } : '—',
          { node: <span className="mono">{dt(r.received_at)}</span>, sort: r.received_at },
          // client 5 Nov (2): what was still due right AFTER this receipt (each receipt its own
          // figure), then what the student owes on the enrolment today
          reversed || r.balance_minor == null ? '—' : { mono: fmtINR(Math.max(0, Number(r.balance_minor))) },
          r.current_balance_minor != null ? { mono: fmtINR(Math.max(0, Number(r.current_balance_minor))) } : '—',
          reversed ? { b: ['Reversed', 'b-rose'] } : r.reversal_status === 'requested' ? { b: ['Reversal requested', 'b-amber'] } : { b: ['Posted', 'b-green'] },
          r.branch_name || '—',
          r.vertical_name || '—',
          r.course_name || '—',
          {
            node: (
              <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                <button className="icon-btn sm" title="Preview receipt" onClick={(e) => { e.stopPropagation(); setViewRec(r); }}><Ic k="eye" /></button>
                <button className="icon-btn sm" title="Download PDF" onClick={(e) => { e.stopPropagation(); openPdf(`/fees/receipts/${r.id}/pdf`); }}><Ic k="doc" /></button>
                <RowMenu items={receiptActionItems(r, {
                  can,
                  onPreview: () => setViewRec(r),
                  onEditPayment: () => setEditRec(r),
                  onReverse: () => setRevRec(r),
                  onChanged: bump,
                })} />
              </span>
            ),
          },
          ];
        })}
      />
      {revRec && <ReversePaymentModal receipt={revRec} onClose={() => setRevRec(null)} onDone={bump} />}
      {modal && <CollectModal onClose={() => setModal(false)} onSaved={bump} />}
      {viewRec && <ReceiptViewModal r={viewRec} onClose={() => setViewRec(null)} />}
      {editRec && <EditPaymentModal r={editRec} onClose={() => setEditRec(null)} onSaved={bump} />}
    </>
  );
}

/**
 * EDIT PAYMENT (dev/115) — correct a recorded receipt whose amount / mode / reference / date
 * was entered wrongly. PATCH /fees/receipts/:id reverses + re-applies the installment allocation
 * (so the schedule + balance stay exact) and writes an audit_log old→new entry on the server.
 * Permission-gated (fee.collect) — the caller only reaches this when `can('fee.collect')`.
 */
export function EditPaymentModal({ r, onClose, onSaved }: { r: any; onClose: () => void; onSaved?: () => void }) {
  const meta = useFetch<any>('/fees/meta');
  const [amount, setAmount] = useState((Number(r.amount_minor) / 100).toFixed(2));
  const [mode, setMode] = useState<string>(r.mode);
  const [reference, setReference] = useState<string>(r.reference || '');
  const [receivedAt, setReceivedAt] = useState<string>(new Date(new Date(r.received_at).getTime() + 330 * 60000).toISOString().slice(0, 10));
  const [note, setNote] = useState<string>(r.note || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const needsRef = ['cheque', 'upi', 'online'].includes(mode);

  const save = async () => {
    setErr(''); setBusy(true);
    try {
      const res = await api.patch<any>(`/fees/receipts/${r.id}`, {
        amount,
        mode,
        reference: reference || null,
        // the posted date is fixed (client 4 Sep) — shown, never re-sent
        note: note || null,
      });
      toast(`Receipt ${res.receipt_no} updated — ${res.fully_paid ? 'paid in full' : `${fmtINR(res.balance_minor)} outstanding`}`);
      onSaved?.(); onClose();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="add-scrim">
      <div className="add-modal" style={{ maxWidth: 620 }}>
        <div className="ah">
          <h3><Ic k="pencil" />Edit payment — {r.receipt_no}</h3>
          <button className="ax" onClick={onClose} aria-label="Close"><Ic k="x" /></button>
        </div>
        <div className="abody">
          <div className="notice" style={{ marginBottom: 10 }}><Ic k="shield" /><div>Only the reference and note of a posted payment can be corrected (written to the audit log). To change the amount, mode or date, reverse the payment with a reason and record it again.</div></div>
          <div className="form-grid">
            <div className="fld">
              <label htmlFor="e-amount">Amount (₹) <span className="star">*</span></label>
              <input id="e-amount" className="ainp" value={amount} readOnly disabled onChange={(e) => setAmount(e.target.value)} placeholder="0.00" />
              <div className="fhint">A posted amount, mode or date cannot be changed — use <b>Reverse payment</b> and record it again.</div>
            </div>
            <div className="fld">
              <label htmlFor="e-mode">Mode <span className="star">*</span></label>
              <select id="e-mode" className="ainp" value={mode} disabled onChange={(e) => setMode(e.target.value)}>
                {(meta.data?.modes ?? [
                  { key: 'cash', label: 'Cash' }, { key: 'upi', label: 'UPI' }, { key: 'card', label: 'Card' },
                  { key: 'cheque', label: 'Cheque' }, { key: 'online', label: 'Online transfer' },
                ]).map((m: any) => <option key={m.key} value={m.key}>{m.label}</option>)}
              </select>
            </div>
            <div className="fld">
              <label htmlFor="e-ref">Reference{needsRef ? <span className="star">*</span> : null}</label>
              <input id="e-ref" className="ainp" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="UTR / cheque number" />
              {needsRef ? <div className="fhint">Required for {mode}.</div> : null}
            </div>
            <div className="fld">
              <label htmlFor="e-date">Received on</label>
              <input id="e-date" className="ainp" type="date" value={receivedAt} readOnly disabled onChange={(e) => setReceivedAt(e.target.value)} />
            </div>
            <div className="fld span2">
              <label htmlFor="e-note">Note</label>
              <input id="e-note" className="ainp" value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          </div>
          {err ? <div className="notice err" style={{ marginTop: 10 }}><Ic k="bolt" /><div>{err}</div></div> : null}
        </div>
        <div className="af">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy} onClick={save}><Ic k="check" />{busy ? 'Saving…' : 'Save changes'}</button>
        </div>
      </div>
    </div>
  );
}

/* ==================================================================== */
/*  SETTINGS › NUMBERING SERIES                                          */
/* ==================================================================== */

/**
 * Numbering used to be a raw JSON textarea backed by `app_setting.numbering_series`.
 * Sprint 5 is the first thing that ALLOCATES from it, and allocation needs atomicity and
 * a row per branch / vertical — so the truth moved to the `number_series` TABLE and this
 * card is now the one place it is edited. Migration 029 carries the old JSON across and
 * DELETES the app_setting row: two places to edit one number is how you get two
 * different numbers.
 */
export function NumberingCard() {
  const { can } = useAuth();
  const { data, reload } = useFetch<any>('/numbering');
  const [edit, setEdit] = useState<any>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  // FB-2026-037 — the three CODE-based identifiers, edited in their own small dialog.
  const [codedEdit, setCodedEdit] = useState<any>(null);
  const series = data?.series ?? [];
  const coded = data?.coded ?? [];
  const canEdit = can('settings.update');

  // FB-2026-021: the client asked for a Delete on the series he does not need. The
  // ORG-WIDE row of a kind is the fallback every branch falls back to, and deleting it
  // would have the next allocation lazily re-create it at next_number = 1 — i.e. repeat
  // numbers that are already issued. So org-wide rows are not deletable (the server
  // refuses them too); a branch / vertical override is.
  const del = async (sr: any) => {
    const scope = [sr.branch_name, sr.vertical_name].filter(Boolean).join(' · ');
    const msg = 'Delete the ' + scope + ' series for ' + sr.label + '?' + NUM_NL2
      + 'Numbers already issued do not change. From now on ' + scope
      + ' will take its numbers from the org-wide ' + sr.label + ' series instead.';
    if (!await askConfirm(msg)) return;
    setBusyId(Number(sr.id));
    try { await api.del('/numbering/' + sr.id); toast('Series deleted'); reload(); }
    catch (e) { toast((e as Error).message, true); } finally { setBusyId(null); }
  };

  return (
    <div className="card">
      <div className="card-head">
        <h3><Ic k="doc" />Numbering series</h3>
        <button className="btn ghost sm" onClick={() => setEdit({ kind: 'quotation', prefix: '', next_number: 1, padding: 4, reset_period: 'yearly' })}>
          <Ic k="plus" />Add a branch / vertical series
        </button>
      </div>
      <div className="card-pad">
        <p className="sub" style={{ marginTop: 0 }}>
          Prefix and next number for quotations, enrolments, fee receipts and invoices.
          A branch or vertical series overrides the org-wide one — <b>most specific wins</b>, the same rule
          the SLA policies and the channel credentials use.
        </p>
        {/* FB-2026-021: say plainly which rows can go, so the trash icon is never a mystery. */}
        <p className="sub" style={{ marginTop: 0 }}>
          A <b>branch / vertical</b> series can be deleted — numbers already issued never change, that
          scope simply falls back to the org-wide series. The <b>org-wide (fallback)</b> row of each document
          cannot be deleted, because the next number would restart at 1 and repeat a number you have given out.
        </p>
        <TableCard
          title="" icon="doc"
          cols={['Document', 'Scope', 'Next number looks like', 'Next #', 'Resets', '']}
          empty="No series configured"
          rows={series.map((s: any): Cell[] => [
            s.label,
            s.branch_name || s.vertical_name
              ? [s.branch_name, s.vertical_name].filter(Boolean).join(' · ')
              : { b: ['Org-wide (fallback)', 'b-gray'] },
            { mono: s.preview },
            String(s.next_number),
            // FB-2026-037 — 'fy' (invoices, refunds, vertical-wise Student IDs, royalty invoices)
            // used to fall through to "Every month", which is where he would have gone looking to
            // take the year out of those series.
            s.reset_period === 'none' ? 'Never' : s.reset_period === 'yearly' ? 'Every year'
              : s.reset_period === 'fy' ? 'Every financial year (Apr–Mar)' : 'Every month',
            { node: !canEdit ? '' : (
              <div className="rowacts">
                <button className="icon-btn sm" title="Edit" onClick={(e) => { e.stopPropagation(); setEdit(s); }}>
                  <Ic k="pencil" />
                </button>
                {/* FB-2026-021 */}
                <button className="icon-btn sm" data-testid={`num-del-${s.id}`}
                  disabled={(!s.branch_id && !s.vertical_id) || busyId === Number(s.id)}
                  title={!s.branch_id && !s.vertical_id
                    ? 'This is the org-wide fallback every branch uses — it cannot be deleted. Edit it instead.'
                    : 'Delete this branch / vertical series'}
                  onClick={(e) => { e.stopPropagation(); void del(s); }}>
                  <Ic k="trash" />
                </button>
              </div>
            ) },
          ])}
        />
        {/* FB-2026-037 (re-opened 6 Dec 2026) — "YES i want this i dont want year in any series so
            make it editable". Student ID, Roll Number and Enrolment Number are not number_series
            rows: their code comes from a master, so there is no prefix or next number to type.
            What they DO have is the year and the number of digits, and that is what this edits. */}
        <h4 style={{ margin: '18px 0 6px' }}>Code-based numbers</h4>
        <p className="sub" style={{ marginTop: 0 }}>
          These three take their code from your own masters and add a serial:
          <b> CODE – YEAR – 001</b>. The code is edited where it lives (a course's Code, a vertical's
          Code, the Student ID centre code) — here you choose whether the <b>year</b> appears and how
          many <b>digits</b> the serial has. A number already given out is never re-written — this
          applies to new ones only — and switching the year off carries the count on instead of
          restarting it, so a number cannot be repeated.
        </p>
        <TableCard
          title="" icon="doc"
          cols={['Number', 'Code comes from', 'Next number looks like', 'Year in the number', 'Digits', '']}
          empty="No code-based numbers"
          rows={coded.map((c: any): Cell[] => [
            c.label,
            { node: <span className="sub">{c.code_from}</span> },
            { mono: c.preview },
            c.include_year ? { b: ['Yes', 'b-gray'] } : { b: ['No', 'b-green'] },
            String(c.padding),
            { node: !canEdit ? '' : (
              <div className="rowacts">
                <button className="icon-btn sm" title="Edit" data-testid={`num-coded-edit-${c.scope}`}
                  onClick={(e) => { e.stopPropagation(); setCodedEdit(c); }}><Ic k="pencil" /></button>
              </div>
            ) },
          ])}
        />
      </div>
      {edit && <NumberingModal initial={edit} kinds={data?.kinds ?? []} onClose={() => setEdit(null)} onSaved={reload} />}
      {codedEdit && <CodedNumberingModal initial={codedEdit} onClose={() => setCodedEdit(null)} onSaved={reload} />}
    </div>
  );
}

/**
 * FB-2026-037 — the editor for a CODE-based number (Student ID / Roll Number / Enrolment Number).
 * Two settings only, because everything else about the format comes from the master code.
 */
export function CodedNumberingModal({ initial, onClose, onSaved }: {
  initial: any; onClose: () => void; onSaved?: () => void;
}) {
  const [withYear, setWithYear] = useState(initial?.include_year !== false);
  const [padding, setPadding] = useState(String(initial?.padding ?? 3));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const code = String(initial?.example_code || 'CODE');
  const preview = useMemo(() => {
    const body = String(1).padStart(Math.max(0, Math.min(12, Number(padding) || 0)), '0');
    return withYear ? `${code}-${new Date().getFullYear()}-${body}` : `${code}-${body}`;
  }, [withYear, padding, code]);

  const save = async () => {
    setErr(''); setBusy(true);
    try {
      await api.post('/numbering/coded', { scope: initial.scope, include_year: withYear, padding: Number(padding) });
      toast('Saved'); onSaved?.(); onClose();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="add-scrim">
      <div className="add-modal" style={{ maxWidth: 560 }}>
        <div className="ah">
          <h3><Ic k="doc" />{initial?.label ?? 'Code-based number'}</h3>
          <button className="ax" onClick={onClose} aria-label="Close"><Ic k="x" /></button>
        </div>
        <div className="abody">
          <div className="notice" style={{ marginBottom: 10 }}><Ic k="bolt" /><div>
            The code comes from {initial?.code_from}. Numbers already issued keep the number they
            were given — nothing already printed changes.
          </div></div>
          <div className="fld">
            <label className="chkline" htmlFor="n-coded-year">
              <input id="n-coded-year" type="checkbox" checked={withYear} data-testid="num-coded-year"
                onChange={(e) => setWithYear(e.target.checked)} />
              <span>Put the year in the number</span>
            </label>
            <div className="fhint">
              Off gives <b>{code}-001</b> instead of <b>{code}-{new Date().getFullYear()}-001</b>. With the
              year off the serial no longer restarts each January — it carries on from the highest one
              that code has reached, so it can never repeat a number you have given out.
            </div>
          </div>
          <div className="fld">
            <label htmlFor="n-coded-pad">Digits in the serial</label>
            <input id="n-coded-pad" className="ainp" type="number" min={0} max={12} value={padding}
              data-testid="num-coded-padding" onChange={(e) => setPadding(e.target.value)} />
          </div>
          <div className="fld">
            <label>The next one will look like</label>
            <div className="mono" data-testid="num-coded-preview"><b>{preview}</b></div>
          </div>
          {err ? <div className="notice warn"><Ic k="x" /><div>{err}</div></div> : null}
        </div>
        <div className="af">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy} onClick={() => void save()} data-testid="num-coded-save">
            <Ic k="check" />Save
          </button>
        </div>
      </div>
    </div>
  );
}

export function NumberingModal({ initial, kinds, onClose, onSaved }: {
  initial: any; kinds: Array<{ key: string; label: string }>; onClose: () => void; onSaved?: () => void;
}) {
  const ref = useRef_();
  const [kind, setKind] = useState(String(initial?.kind ?? 'quotation'));
  const [branchId, setBranchId] = useState(String(initial?.branch_id ?? ''));
  const [verticalId, setVerticalId] = useState(String(initial?.vertical_id ?? ''));
  const [prefix, setPrefix] = useState(String(initial?.prefix ?? ''));
  const [suffix, setSuffix] = useState(String(initial?.suffix ?? ''));
  const [next, setNext] = useState(String(initial?.next_number ?? 1));
  const [padding, setPadding] = useState(String(initial?.padding ?? 4));
  const [reset, setReset] = useState(String(initial?.reset_period ?? 'yearly'));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const preview = useMemo(() => {
    const tok = reset === 'yearly' ? String(new Date().getFullYear())
      : reset === 'monthly' ? `${new Date().getFullYear()}${String(new Date().getMonth() + 1).padStart(2, '0')}` : '';
    const n = String(Number(next) || 1).padStart(Math.max(0, Number(padding) || 0), '0');
    return `${prefix}${tok ? `${tok}/` : ''}${n}${suffix}`;
  }, [prefix, suffix, next, padding, reset]);

  const save = async () => {
    setErr(''); setBusy(true);
    try {
      await api.post('/numbering', {
        kind,
        branch_id: branchId ? Number(branchId) : null,
        vertical_id: verticalId ? Number(verticalId) : null,
        prefix, suffix,
        next_number: Number(next),
        padding: Number(padding),
        reset_period: reset,
      });
      toast('Numbering saved'); onSaved?.(); onClose();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="add-scrim">
      <div className="add-modal" style={{ maxWidth: 640 }}>
        <div className="ah">
          <h3><Ic k="doc" />{initial?.id ? 'Edit numbering series' : 'New numbering series'}</h3>
          <button className="ax" onClick={onClose} aria-label="Close"><Ic k="x" /></button>
        </div>
        <div className="abody">
          <div className="form-grid">
            <div className="fld">
              <label htmlFor="n-kind">Document <span className="star">*</span></label>
              <select id="n-kind" className="ainp" value={kind} onChange={(e) => setKind(e.target.value)} disabled={!!initial?.id}>
                {(kinds.length ? kinds : [{ key: 'quotation', label: 'Quotations' }]).map((k) => (
                  <option key={k.key} value={k.key}>{k.label}</option>
                ))}
              </select>
            </div>
            <div className="fld">
              <label htmlFor="n-reset">Reset the counter</label>
              <select id="n-reset" className="ainp" value={reset} onChange={(e) => setReset(e.target.value)}>
                <option value="none">Never</option>
                <option value="yearly">Every year</option>
                {/* FB-2026-037 — the FY series (INV-, REF-, SID-, ROY-) had no option of their own,
                    so this box could not show what they were set to. "Never" is how the year comes
                    OUT of a series: the period is what puts it in. */}
                <option value="fy">Every financial year (Apr–Mar)</option>
                <option value="monthly">Every month</option>
              </select>
              <div className="fhint">The period is written into the number, so numbers stay unique across a reset. Choose <b>Never</b> and no year or month appears in the number at all.</div>
            </div>
            <div className="fld">
              <label htmlFor="n-branch">Branch</label>
              <select id="n-branch" className="ainp" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                <option value="">All branches</option>
                {ref.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>
            <div className="fld">
              <label htmlFor="n-vertical">Vertical</label>
              <select id="n-vertical" className="ainp" value={verticalId} onChange={(e) => setVerticalId(e.target.value)}>
                <option value="">All verticals</option>
                {ref.verticals.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              </select>
              <div className="fhint">Leave both blank for the org-wide fallback.</div>
            </div>
            <div className="fld">
              <label htmlFor="n-prefix">Prefix</label>
              <input id="n-prefix" className="ainp" value={prefix} onChange={(e) => setPrefix(e.target.value)} placeholder="QT-" />
            </div>
            <div className="fld">
              <label htmlFor="n-suffix">Suffix</label>
              <input id="n-suffix" className="ainp" value={suffix} onChange={(e) => setSuffix(e.target.value)} placeholder="" />
            </div>
            <div className="fld">
              <label htmlFor="n-next">Next number <span className="star">*</span></label>
              <input id="n-next" className="ainp" type="number" min={1} value={next} onChange={(e) => setNext(e.target.value)} />
            </div>
            <div className="fld">
              <label htmlFor="n-padding">Zero-padding</label>
              <input id="n-padding" className="ainp" type="number" min={0} max={12} value={padding}
                onChange={(e) => setPadding(e.target.value)} />
            </div>
            <div className="fld span2">
              <label htmlFor="n-preview">The next number will be</label>
              <input id="n-preview" className="ainp mono" value={preview} readOnly disabled />
            </div>
          </div>
          {err ? <div className="notice err" style={{ marginTop: 10 }}><Ic k="bolt" /><div>{err}</div></div> : null}
        </div>
        <div className="af">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy} onClick={save}><Ic k="check" />{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </div>
  );
}

/* ==================================================================== */
/*  SETTINGS › ENROLMENT APPROVALS                                       */
/* ==================================================================== */

/** The approval policy editor — the one row that turns approvals on. Default OFF. */
export function ApprovalPolicyCard() {
  const { data, reload } = useFetch<any>('/enrolments/approval-policy');
  const [busy, setBusy] = useState(false);
  const [p, setP] = useState<any>(null);
  useEffect(() => { setP(data ? JSON.parse(JSON.stringify(data)) : null); }, [data]);
  if (!p) return null;

  const save = async () => {
    setBusy(true);
    try { await api.post('/enrolments/approval-policy', p); toast('Approval policy saved'); reload(); }
    catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  const setStep = (key: string, patch: any) =>
    setP((x: any) => ({ ...x, steps: x.steps.map((s: any) => (s.key === key ? { ...s, ...patch } : s)) }));

  return (
    <div className="card">
      <div className="card-head"><h3><Ic k="check" />Enrolment approvals</h3></div>
      <div className="card-pad">
        <p className="sub" style={{ marginTop: 0 }}>
          Optional approval per step. <b>Off by default</b> — a counsellor closes a sale and it is closed.
          Switched on, the same closure lands in the approval queue instead: it does not count towards targets
          or revenue, and cannot take a fee, until a manager approves it. Branch and Vertical Managers approve;
          a counsellor cannot, and nobody can approve their own.
        </p>
        <div className="form-grid">
          <div className="fld">
            <label htmlFor="ap-enabled">Approvals</label>
            <select id="ap-enabled" className="ainp" value={p.enabled ? 'on' : 'off'}
              onChange={(e) => setP({ ...p, enabled: e.target.value === 'on' })}>
              <option value="off">Off — no approval needed</option>
              <option value="on">On — use the steps below</option>
            </select>
          </div>
        </div>
        {(p.steps ?? []).map((s: any) => (
          <div className="form-grid" key={s.key} style={{ opacity: p.enabled ? 1 : 0.5 }}>
            <div className="fld">
              <label htmlFor={`ap-${s.key}`}>{s.label}</label>
              <select id={`ap-${s.key}`} className="ainp" value={s.enabled ? 'on' : 'off'}
                onChange={(e) => setStep(s.key, { enabled: e.target.value === 'on' })} disabled={!p.enabled}>
                <option value="off">Not required</option>
                <option value="on">Requires approval</option>
              </select>
              <div className="fhint">Approvers: {(s.roles ?? []).join(', ') || '—'}</div>
            </div>
          </div>
        ))}
        {/* 16 Dec 2026 — Gopal: "put approval in Discount Master". The "Discount above threshold" step is
            gone; a discount above its limit is approved by the people its Discount Master rule names. */}
        <p className="sub" style={{ margin: '4px 0 12px' }} data-testid="ap-discount-moved">
          <Ic k="rupee" /> Discount limits and who approves going above them are set per rule in <b>Finance › Discount Master</b>.
        </p>
        <button className="btn primary" disabled={busy} onClick={save}><Ic k="check" />{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </div>
  );
}


/**
 * The approvals policy as the enrolment forms should read it: ON only if the master switch is on
 * AND at least one step is on. 16 Dec 2026 — with the "Discount above threshold" step moved to the
 * Discount Master, a policy can be switched on with no step left, and the form must not then say
 * "Submit for approval" for an enrolment that nobody has to approve.
 */
function liveApprovals(p: any): any {
  if (!p) return p;
  return { ...p, enabled: !!p.enabled && (p.steps ?? []).some((s: any) => s?.enabled) };
}

/* ---- Counselor Performance: target vs achieved + trend (client 12 Nov 2026) ---- */

/** One counsellor's progress against their own target for the period (Performance › Targets). */
function PerfTargets({ rows }: { rows: any[] }) {
  if (!rows.length) {
    return (
      <div className="card" style={{ marginTop: 12 }}>
        <div className="card-head"><h3><Ic k="target" />Target vs achieved</h3></div>
        <div className="card-pad"><div className="empty-note">No counsellor has a target for this period yet — set one in Performance &amp; Conversion › Targets.</div></div>
      </div>
    );
  }
  const bar = (actual: number, target: number, money = false) => {
    if (!target) return <span className="sub">—</span>;
    const pct = Math.round((actual / target) * 100);
    return (
      <div title={`${pct}% of target`} style={{ minWidth: 120 }}>
        <div style={{ fontSize: 12 }}><b>{money ? fmtINR(actual) : actual}</b> <span className="sub">/ {money ? fmtINR(target) : target}</span></div>
        <div style={{ height: 6, background: 'var(--surface-3)', borderRadius: 4, marginTop: 3 }}>
          <div style={{ height: 6, width: `${Math.min(pct, 100)}%`, background: pct >= 100 ? 'var(--success)' : 'var(--primary)', borderRadius: 4 }} />
        </div>
      </div>
    );
  };
  const d = (v: string) => new Date(String(v).slice(0, 10) + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
  return (
    <TableCard title="Target vs achieved" icon="target"
      cols={['Counsellor', 'Period', 'Admissions', 'Revenue booked', 'Collection', 'Leads', 'Meetings']}
      empty="No targets"
      rows={rows.map((t): Cell[] => [
        { node: <b>{t.user_name ?? t.label}</b> },
        `${d(t.period_start)} – ${d(new Date(new Date(String(t.period_end).slice(0, 10)).getTime() - 86_400_000).toISOString())}`,
        { node: bar(t.actuals.admissions, t.targets.admissions) },
        { node: bar(t.actuals.revenue_minor, t.targets.revenue_minor, true) },
        { node: bar(t.actuals.collection_minor, t.targets.collection_minor, true) },
        { node: bar(t.actuals.leads, t.targets.leads) },
        { node: bar(t.actuals.meetings, t.targets.meetings) },
      ])}
    />
  );
}

/** Small multiples — leads, calls and enrolments per day (or month), one chart each so every
 *  series keeps its own honest axis. */
function PerfTrend({ data }: { data: any }) {
  const pts: any[] = data?.points ?? [];
  if (!pts.length) return null;
  const n = (v: number) => Number(v).toLocaleString('en-IN');
  const per = data.bucket === 'month' ? 'month' : 'day';
  const charts: Array<[string, string]> = [['leads', `New leads per ${per}`], ['calls', `Calls per ${per}`], ['enrolments', `Enrolments per ${per}`]];
  return (
    <div className="perf-trend" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 12, marginTop: 12 }}>
      {charts.map(([k, title]) => (
        <div className="card" key={k} data-testid={`perf-trend-${k}`}>
          <div className="card-head"><h3><Ic k="analytics" />{title}</h3>
            <span className="sub">{n(pts.reduce((a, p) => a + Number(p[k] ?? 0), 0))} total</span></div>
          <div className="card-pad"><LineChart data={pts.map((p) => ({ label: p.label, value: Number(p[k] ?? 0) }))} fmt={n} ariaLabel={title} height={180} /></div>
        </div>
      ))}
    </div>
  );
}
