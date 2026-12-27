/**
 * ENROLMENT FEES — the one enrolment list shape + fee actions shared by Sale Closure, Direct
 * Enrolments, Master Directory, the student profile's Course Enrollment and Fee Management
 * (client feedback 3 & 4 Sep 2026).
 *
 *  · FeeCards            — Amount Collected / Outstanding / Overdue / Due Today / Collection Rate /
 *                          Avg discount, for the SELECTED date range (not always month-to-date).
 *  · enrolmentColumns /
 *    enrolmentCells      — the same columns everywhere: Enrolment ID, Student (+ Student ID),
 *                          Course, Level(s), Batch, Gross, Discount (₹ / %), Net, Paid, Balance,
 *                          Next due, Payment status (coloured), Enrolment status, Actions.
 *  · EnrolmentActions    — primary "Collect Payment" (or "View Details" once paid) + the ⋮ menu:
 *                          View Enrolment, Details, Fee Ledger, Installments, Create / View /
 *                          Download Invoice, Generate Receipt, Send Reminder, Audit History.
 *  · FeeLedgerModal      — every receipt (reversed ones struck through), REVERSE PAYMENT with a
 *                          reason (request → finance approval), and Re-setup plan.
 *  · PlanResetupModal    — keep what is paid, re-schedule only the balance (new plan version).
 *  · AuditHistoryModal   — the payment-terms history (every plan version) + the level history.
 *
 * A posted payment is never edited or deleted from here — only reversed, with a reason.
 */
import { ReactNode, useEffect, useState } from 'react';
import { api, getToken } from './api';
import { useAuth } from './auth';
import { Ic } from './icons';
import { Cell, Kpis, TableCard } from './renderer';
import { toast, useFetch } from './refdata';
import { DetailModal, RowMenu, RowMenuItem } from './rowactions';
import { fmtINR } from './money';
import { fmtDateTimeIST } from './daterange';
import { CollectModal } from './sprint5';
import { EnrolmentFeeSetupModal, FeeConfigFields, ViewEnrolmentModal, feePlanBody, useFeeConfig } from './dyn';
import { PlanDetailModal } from './paymentplans';
import { askText } from './askdialog';
import { PhoneActions } from './contactactions';

const dmy = (v?: unknown) => (v ? new Date(String(v)).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const MODE: Record<string, string> = { cash: 'Cash', upi: 'UPI', card: 'Card', cheque: 'Cheque', bank_transfer: 'Bank transfer', neft: 'NEFT', online: 'Online' };

export async function openPdf(path: string, print = false) {
  try {
    const res = await fetch(`/api${path}`, { headers: { Authorization: `Bearer ${getToken()}` } });
    if (!res.ok) throw new Error(`Could not open the PDF (${res.status}).`);
    const url = URL.createObjectURL(await res.blob());
    const w = window.open(url, '_blank', 'noopener');
    if (print && w) { try { w.addEventListener('load', () => { try { w.print(); } catch { /* blocked */ } }); } catch { /* noop */ } }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (e: any) { toast(e.message, true); }
}

/* ------------------------------------------------------------ payment status */

/** Paid green · Partial blue · Due Soon orange · Overdue red · Unpaid grey (client 4 Sep). */
export const PAYMENT_STATUS_BADGE: Record<string, string> = {
  Paid: 'b-green', Partial: 'b-blue', Unpaid: 'b-gray', Overdue: 'b-red', 'Due Soon': 'b-orange',
};
/**
 * Payment plan in words — never "3 EMI" (an EMI suggests a loan with interest), and never the
 * raw code. FB-2026-039 (client, 1 Dec 2026): "here EMI 3 is showing. This is not EMI, it has to
 * be instalment, because instalment is going on everywhere." Worded exactly like the plan_label
 * the API builds from the live plan, so one column never mixes the two spellings.
 */
export const PLAN_WORDS: Record<string, string> = { full: 'Full payment', emi_3: '3 instalments', emi_6: '6 instalments', custom: 'Custom' };

/** The enrolment's fee-plan intent in words, for a screen that has no plan_label to show. */
export const planWords = (code?: string | null): string => PLAN_WORDS[String(code ?? '')] ?? (code ? String(code) : '—');
export const PAYMENT_STATUSES = ['Paid', 'Partial', 'Unpaid', 'Overdue', 'Due Soon'];
const ENR_STATUS_BADGE: Record<string, string> = {
  active: 'b-green', pending_approval: 'b-amber', cancelled: 'b-gray', rejected: 'b-rose', completed: 'b-indigo',
};
export const enrolmentStatusCell = (st?: string): Cell => {
  const s = String(st ?? '');
  const label = s === 'pending_approval' ? 'Pending approval' : s ? s[0].toUpperCase() + s.slice(1).replace(/_/g, ' ') : '—';
  return { b: [label, ENR_STATUS_BADGE[s] ?? 'b-gray'] };
};
export const paymentStatusCell = (ps?: string): Cell => ({ b: [ps || '—', PAYMENT_STATUS_BADGE[String(ps)] ?? 'b-gray'] });

/* ------------------------------------------------------------------ fee cards */

/**
 * FB-2026-071 (client, 12 Dec 2026) — "this is all filtration, clickable, you do it … you have
 * seen the enrolment here … the amount collected, if you click here it has reached the full
 * detail. How much is the outstanding balance, how much is the over-due amount? … this is not
 * clickable. Payment due today … make this clickable, filter this data and show it to us."
 *
 * The same thing FB-2026-031 did for the Finance Dashboard, with one difference: there the list
 * behind a number lives on another screen, here it is the table directly under the cards. So a
 * card does not navigate — it FILTERS the list in place, and clicking it again clears it.
 *
 * Each key is the rule that picks exactly the enrolments the number is made of, so the rows under
 * the card always add up to it.
 */
export type FeeCardKey = 'enrolments' | 'booked' | 'collected' | 'outstanding' | 'overdue' | 'due_today' | 'rate' | 'discount';

export const FEE_CARD_RULES: Record<FeeCardKey, { label: string; match: (e: any) => boolean }> = {
  enrolments: { label: 'every enrolment in this period', match: () => true },
  booked: { label: 'active enrolments — the fee that is booked', match: (e) => String(e.status) === 'active' },
  collected: { label: 'enrolments that have received money', match: (e) => Number(e.paid_minor ?? 0) > 0 },
  outstanding: { label: 'enrolments with a balance still to collect', match: (e) => Number(e.balance_minor ?? 0) > 0 },
  overdue: { label: 'enrolments with an instalment past its due date', match: (e) => Number(e.overdue_minor ?? 0) > 0 },
  due_today: { label: 'enrolments with an instalment due today', match: (e) => !!e.next_due_date && String(e.next_due_date).slice(0, 10) === istToday() },
  rate: { label: 'enrolments carrying a fee — what the rate is worked out on', match: (e) => Number(e.total_payable_minor ?? 0) > 0 },
  discount: { label: 'enrolments given a discount', match: (e) => Number(e.discount_minor ?? 0) > 0 || Number(e.discount_value ?? 0) > 0 },
};

/** Today in IST — a due date is an Indian calendar day, never a UTC one (techlingua-ist-date-pitfalls). */
const istToday = (): string => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

export function FeeCards({ range, origin, tick, onPending, onCard, activeCard }: {
  range: { from?: string; to?: string }; origin?: string; tick?: number;
  /** show the Pending approval card, clickable (Sale Closure → the approval queue) */
  onPending?: () => void;
  /** FB-2026-071 — a card filters the list underneath. Omitted = the cards stay plain numbers. */
  onCard?: (key: FeeCardKey) => void;
  activeCard?: FeeCardKey | null;
}) {
  const p = new URLSearchParams();
  if (range.from) p.set('from', range.from);
  if (range.to) p.set('to', range.to);
  if (origin) p.set('origin', origin);
  const { data: s } = useFetch<any>(`/enrolments/fee-cards?${p.toString()}`, [p.toString(), tick ?? 0]);
  const period = range.from || range.to ? `${range.from ? dmy(range.from) : '…'} – ${range.to ? dmy(range.to) : 'today'}` : 'all time';
  const card = (key: FeeCardKey, lab: string, val: string, ic: string) => ({
    lab, val, ic,
    ...(onCard ? {
      onClick: () => onCard(key),
      navLabel: activeCard === key ? `${lab}: ${val}. Clear this filter` : `${lab}: ${val}. Show ${FEE_CARD_RULES[key].label}`,
      tag: activeCard === key ? 'Filtering' : undefined,
    } : {}),
  });
  return (
    <div data-testid="fee-cards">
      <Kpis items={[
        card('enrolments', `Enrolments (${period})`, s ? String(s.enrolments_in_range) : '—', 'check'),
        card('booked', `Fees Booked (${period})`, s ? fmtINR(s.fees_booked_minor) : '—', 'rupee'),
        card('collected', `Amount Collected (${period})`, s ? fmtINR(s.collected_minor) : '—', 'rupee'),
        card('outstanding', 'Outstanding Balance', s ? fmtINR(s.outstanding_minor) : '—', 'clock'),
        card('overdue', 'Overdue Amount', s ? fmtINR(s.overdue_minor) : '—', 'flag'),
        card('due_today', 'Payments Due Today', s ? fmtINR(s.due_today_minor) : '—', 'bell'),
        card('rate', 'Collection Rate', s ? `${s.collection_rate_pct}%` : '—', 'perf'),
        card('discount', 'Avg Discount', s ? `${fmtINR(s.avg_discount_minor)} · ${s.avg_discount_pct}%` : '—', 'tag'),
        ...(onPending ? [{ lab: 'Pending approval', val: s ? String(s.pending_approval) : '—', ic: 'clock', onClick: onPending, navLabel: 'Open the approval queue' }] : []),
      ]} />
    </div>
  );
}

/* ---------------------------------------------------------- shared columns */

export interface EnrolmentColOpts {
  showOrigin?: boolean; showOwner?: boolean; showBranch?: boolean;
  /**
   * FB-2026-065 (client, 10 Dec 2026) — "like this student management: student name, his ID and
   * phone number comes, because it is easy to search … in admission and enrolment, display the
   * phone number after the name. Only then it will give the option of call, WhatsApp, number
   * copy … if I want to see the data of Shane Ali from ERP, how will I see?"  A Phone column of
   * its own, carrying the SAME four quick actions as the lead and student rows
   * (web/src/contactactions.tsx — FB-2026-006 c / FB-2026-058), not a third copy of them.
   * Off by default: the student profile's Course Enrollment / Fee Management tabs are already
   * looking at ONE student whose number is on the page, so the column would only repeat it.
   * Re-opened 11 Dec 2026 — "also do the same things in Sale Closure and Fee Management and
   * relevant sub module of Finance and Collection" — so Sale Closure now opts IN too.
   */
  showPhone?: boolean;
  /** Opens Live Chat for this number (the CRM's Cloud API number). Omitted = no Cloud button. */
  onWaCloud?: (phone: string) => void;
}

export function enrolmentColumns(o: EnrolmentColOpts = {}): string[] {
  return ['Enrolment ID', 'Student',
    ...(o.showPhone ? ['Phone & Actions'] : []),
    'Course', 'Level(s)', 'Batch',
    ...(o.showBranch ? ['Branch', 'Vertical'] : []),
    // FB-2026-069 — 'Exam Fee' sits between Net Fee and Paid, the same place and the same name it
    // already has on the profile's Course Enrollment / Fee Management lists (FB-2026-047). The
    // Balance is net fee + exam fee − paid, so a row without it cannot be made to add up: gross
    // 20,500 / net 20,500 and a balance of 21,500, with the ₹1,000 exam fee printed nowhere.
    'Enrolment Date', 'Gross Fee', 'Discount', 'Net Fee', 'Exam Fee', 'Paid', 'Balance', 'Next Due', 'Last Payment', 'Payment Plan',
    'Payment Status', 'Enrolment Status',
    ...(o.showOwner ? ['Counsellor'] : []),
    ...(o.showOrigin ? ['Origin'] : []),
    'Actions'];
}

export function discountLabel(e: any): ReactNode {
  const d = Number(e.discount_minor ?? e.discount_amount_minor ?? 0);
  if (d <= 0) return <span className="sub">—</span>;
  const pct = e.discount_type === 'percent' && e.discount_scope !== 'level' ? ` (${Number(e.discount_value)}%)` : '';
  return <span className="mono">− {fmtINR(d)}{pct}{e.discount_scope === 'level' ? <div className="sub">per level</div> : null}</span>;
}

export function enrolmentCells(e: any, o: EnrolmentColOpts & { actions: ReactNode }): Cell[] {
  const bal = Number(e.balance_minor ?? 0);
  const exam = Number(e.exam_fee_minor ?? 0);
  return [
    { node: <b className="mono">{e.enrolment_no}</b>, sort: e.enrolment_no },
    { node: <div><b className="nm">{e.lead_name ?? e.student_name ?? '—'}</b><div className="sub mono">{e.student_id || e.lead_phone || ''}</div></div>, sort: String(e.lead_name ?? '').toLowerCase() },
    // FB-2026-065 — the number beside the name, with call / copy / WhatsApp / WhatsApp Cloud.
    ...(o.showPhone ? [{
      node: <PhoneActions phone={e.lead_phone} whatsapp={e.lead_whatsapp} onWaCloud={o.onWaCloud} />,
      sort: String(e.lead_phone ?? ''),
    }] as Cell[] : []),
    // S7 (client 4 Sep): the Course column shows the course only — no Branch › Vertical path.
    e.course_name ?? '—',
    { node: e.level_summary ? <span>{e.level_summary}</span> : <span className="sub">—</span>, sort: e.level_summary ?? '' },
    e.batch_name ?? '—',
    ...(o.showBranch ? [e.branch_name ?? '—', e.vertical_name ?? '—'] as Cell[] : []),
    { node: <span className="mono">{dmy(e.created_at)}</span>, sort: e.created_at ?? '' },
    { mono: fmtINR(Number(e.gross_fee_minor ?? e.fee_minor ?? 0)) },
    { node: discountLabel(e), sort: Number(e.discount_minor ?? 0) },
    { mono: fmtINR(Number(e.net_fee_minor ?? 0)) },
    // FB-2026-069 — the exam fee, and named again under the Balance it is part of (the same two
    // places the Course Enrollment list prints it). A dash when the course carries none.
    { node: exam > 0 ? <span className="mono">{fmtINR(exam)}</span> : <span className="sub">—</span>, sort: exam },
    { mono: fmtINR(Number(e.paid_minor ?? 0)) },
    { node: (
        <>
          <b className="mono" style={{ color: bal > 0 ? 'var(--rose, #be123c)' : 'var(--green, #15803d)' }}>{fmtINR(bal)}</b>
          {exam > 0 ? <div className="sub" style={{ fontSize: 10 }}>incl. {fmtINR(exam)} exam fee</div> : null}
        </>
      ), sort: bal },
    { node: e.next_due_date
        ? <span><span className="mono">{dmy(e.next_due_date)}</span>{e.next_due_minor != null ? <div className="sub mono">{fmtINR(Number(e.next_due_minor))}</div> : null}</span>
        : <span className="sub">—</span>, sort: e.next_due_date ?? '' },
    { node: e.last_paid_at
        ? <span><span className="mono">{dmy(e.last_paid_at)}</span><div className="sub">{MODE[String(e.last_mode)] ?? e.last_mode ?? ''}</div></span>
        : <span className="sub">—</span>, sort: e.last_paid_at ?? '' },
    // client 31 Oct (11): the current instalment plan, falling back to the intent typed at the desk
    e.plan_label ?? PLAN_WORDS[String(e.payment_plan)] ?? e.payment_plan ?? '—',
    paymentStatusCell(e.payment_status),
    enrolmentStatusCell(e.status),
    ...(o.showOwner ? [e.counsellor_name ?? '—'] as Cell[] : []),
    ...(o.showOrigin ? [{ b: e.from_admission ? ['Online application', 'b-indigo'] : ['Direct enrolment', 'b-gray'] } as Cell] : []),
    { node: o.actions },
  ];
}

export function enrolmentCsvRow(e: any) {
  return {
    enrolment_id: e.enrolment_no, student: e.lead_name, student_id: e.student_id || '', phone: e.lead_phone || '',
    course: e.course_name || '', levels: e.level_summary || '', batch: e.batch_name || '',
    branch: e.branch_name, vertical: e.vertical_name,
    gross_fee: (Number(e.gross_fee_minor ?? e.fee_minor ?? 0) / 100).toFixed(2),
    discount: (Number(e.discount_minor ?? 0) / 100).toFixed(2),
    discount_type: e.discount_scope === 'level' ? 'per level' : e.discount_type === 'percent' ? `${e.discount_value}%` : e.discount_type || '',
    net_fee: (Number(e.net_fee_minor ?? 0) / 100).toFixed(2),
    // FB-2026-069 — the export carries the exam fee too, or the exported Balance cannot be checked.
    exam_fee: (Number(e.exam_fee_minor ?? 0) / 100).toFixed(2),
    paid: (Number(e.paid_minor ?? 0) / 100).toFixed(2), balance: (Number(e.balance_minor ?? 0) / 100).toFixed(2),
    next_due: e.next_due_date ? dmy(e.next_due_date) : '', payment_plan: e.plan_label ?? PLAN_WORDS[String(e.payment_plan)] ?? e.payment_plan ?? '',
    payment_status: e.payment_status || '',
    enrolment_status: e.status, counsellor: e.counsellor_name || '', enrolled_on: dmy(e.created_at),
  };
}

/* --------------------------------------------------------------- row actions */

type Open = null | 'view' | 'ledger' | 'installments' | 'collect' | 'audit' | 'feesetup' | 'delete' | 'createinvoice';

/**
 * FB-2026-089 (b) (Md Alam, 25 Dec 2026) — THE CREATE INVOICE WINDOW.
 *
 *   "Clicking on a create invoice, without any window or pop-up opening in the backend, it
 *    automatically creates invoices in its backend … which is a bit odd. Suppose we have given
 *    an additional field in invoices. At the time of creation, we have to put something in that
 *    additional field … where will we put the custom field? We are not able to put it. If we
 *    click here, then the window will be opened properly. We will see everything up to this
 *    window. Then what will be the additional field? It will be editable here … after that,
 *    below invoices, make a place in the right bottom, where the issue or the option of the
 *    submit is. So submit it. So this invoice has been generated."
 *
 * Asked whether it should open every time or only when the template has an additional field
 * switched on, he answered on 25 Dec: **"yes everytime wheather there is nothing to type."**
 * So it always opens, and it says so plainly when there is nothing to fill in.
 *
 * Nothing is written until Submit. The preview is built by the server from the SAME enrolment
 * context and the same line builder the real create uses, so what is on screen is what will be
 * issued. The Submit button is bottom-right, where he asked for it.
 *
 * This component is used by every screen that raises an invoice from an enrolment — Admissions
 * & Enrolment, Sale Closure and Fee Management all render EnrolmentActions — which is the three
 * places he named ("it is in the admission enrollment … it is in the sales closure … from where
 * this invoice comes").
 */
export function CreateInvoiceModal({ enrolmentId, onClose, onCreated }: {
  enrolmentId: number; onClose: () => void; onCreated: () => void;
}) {
  const [prev, setPrev] = useState<any | null>(null);
  const [err, setErr] = useState<string | null>(null);
  /**
   * FB-2026-089 RE-OPENED (26 Dec 2026) — **"not able to type any details, commitment, anything
   * in this box."** The first cut only offered a box per custom field the invoice DESIGN
   * defines, and both of his live designs define none — so the window opened with nothing to
   * type into. (He had just switched the "Additional details" section on in Page Setup, which
   * turns the section on but defines no field.)
   *
   * So the details are now a LIST he owns on this one invoice: the design's own fields come
   * first with their label fixed, and he can add his own line — label and value both typed —
   * for "the commitment with that client or some services or whatever". A design with no
   * fields at all opens with one empty line waiting, so there is always somewhere to type.
   * Nothing here changes the design; it is stored on the invoice and printed on it.
   */
  const [rows, setRows] = useState<Array<{ label: string; value: string; fixed: boolean }>>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    api.post<any>('/invoices/generate/preview', { enrolment_id: enrolmentId })
      .then((p) => {
        if (!live) return;
        setPrev(p);
        const seed = (p?.custom_fields ?? []).map((f: any) => ({
          label: String(f.label ?? ''), value: String(f.value ?? ''), fixed: true,
        }));
        setRows(seed.length || p?.existing ? seed : [{ label: '', value: '', fixed: false }]);
      })
      .catch((e) => live && setErr((e as Error).message));
    return () => { live = false; };
  }, [enrolmentId]);

  const setRow = (i: number, patch: Partial<{ label: string; value: string }>) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const submit = async () => {
    setBusy(true); setErr(null);
    try {
      const res = await api.post<any>('/invoices/generate', {
        enrolment_id: enrolmentId,
        // a line with no label has nowhere to print and a line with no value prints nothing
        custom_values: rows
          .filter((r) => r.label.trim() && r.value.trim())
          .map((r) => ({ label: r.label.trim(), value: r.value })),
      });
      toast(res?.existing ? `Invoice ${res.invoice_no ?? ''} already exists.`
        : res?.issued ? `Invoice ${res.invoice_no} created.`
          : 'Draft invoice created — set the vertical GSTIN to issue it.');
      onCreated(); onClose();
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  };

  const items: any[] = prev?.items ?? [];
  const t = prev?.totals;

  return (
    <div className="add-scrim">
      <div className="add-modal" style={{ maxWidth: 680 }}>
        <div className="ah"><h3><Ic k="doc" />Create Invoice</h3>
          <button className="ax" onClick={onClose} aria-label="Close"><Ic k="x" /></button></div>
        <div className="abody">
          {err ? <div className="notice err"><Ic k="bolt" /><div>{err}</div></div> : null}
          {!prev && !err ? <div className="empty-note">Working out what this invoice will say…</div> : null}

          {prev?.existing ? (
            <div className="notice" data-testid="ci-existing"><Ic k="doc" /><div>
              This enrolment already has invoice <b>{prev.invoice_no || 'a draft'}</b> ({prev.status}).
              Submitting will open that invoice rather than raise a second one — use View Invoice
              in the same menu to see it.
            </div></div>
          ) : null}

          {prev && !prev.existing ? (
            <>
              <div className="kv-grid">
                <div><span className="kl">Billed to</span><span className="kvv" data-testid="ci-buyer">{prev.buyer_name || '—'}</span></div>
                <div><span className="kl">Raised by</span><span className="kvv">{prev.seller_legal_name || '—'}</span></div>
                <div><span className="kl">GSTIN</span><span className="kvv">{prev.seller_gstin || 'Not set — this will be a draft'}</span></div>
                <div><span className="kl">Tax</span><span className="kvv">{prev.gst_enabled ? (prev.supply_type === 'inter' ? 'IGST (inter-state)' : 'CGST + SGST') : 'This vertical does not charge GST'}</span></div>
              </div>
              <div className="fhint" style={{ marginTop: 10, marginBottom: 4 }}>What will be invoiced</div>
              <table className="mini-table" data-testid="ci-lines">
                <thead><tr><th>Description</th><th style={{ textAlign: 'right' }}>Fee</th><th style={{ textAlign: 'right' }}>Discount</th><th style={{ textAlign: 'right' }}>Amount</th></tr></thead>
                <tbody>
                  {items.map((i, n) => (
                    <tr key={n}>
                      <td>{i.description}</td>
                      <td className="mono" style={{ textAlign: 'right' }}>{fmtINR(i.rate_minor)}</td>
                      <td className="mono" style={{ textAlign: 'right' }}>{i.discount_minor ? fmtINR(i.discount_minor) : '—'}</td>
                      <td className="mono" style={{ textAlign: 'right' }}>{fmtINR(i.taxable_minor)}</td>
                    </tr>
                  ))}
                  {t ? (
                    <tr><td colSpan={3}><b>Grand total</b></td>
                      <td className="mono" style={{ textAlign: 'right' }} data-testid="ci-total"><b>{fmtINR(t.total_minor)}</b></td></tr>
                  ) : null}
                </tbody>
              </table>

              {/* "Then what will be the additional field? It will be editable here."
                  Re-opened 26 Dec: he must be able to type here whether or not the design
                  names a field, so each line's LABEL is typed too unless the design fixed it. */}
              <div className="fhint" style={{ marginTop: 14, marginBottom: 4 }}>Additional details</div>
              <div className="sub" style={{ marginBottom: 6 }} data-testid="ci-cf-hint">
                Anything you type here prints on THIS invoice only, under “Additional details”.
                The invoice design is not changed.
              </div>
              {rows.map((r, i) => (
                <div key={i} style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
                  <input className="ainp" style={{ width: 160 }} maxLength={60}
                    placeholder="Label (e.g. Commitment)" readOnly={r.fixed}
                    aria-label={r.fixed ? `${r.label} — label` : `Detail ${i + 1} label`}
                    data-testid={`ci-cf-label-${i}`}
                    value={r.label} onChange={(ev) => setRow(i, { label: ev.target.value })} />
                  <input className="ainp" style={{ flex: 1 }} maxLength={300}
                    placeholder="What should print on this invoice"
                    aria-label={r.label ? `${r.label} — value` : `Detail ${i + 1} value`}
                    data-testid={`ci-cf-value-${i}`}
                    value={r.value} onChange={(ev) => setRow(i, { value: ev.target.value })} />
                  {r.fixed ? null : (
                    <button className="icon-btn sm" type="button" title="Remove this detail"
                      aria-label={`Remove detail ${i + 1}`} data-testid={`ci-cf-del-${i}`}
                      onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}><Ic k="x" /></button>
                  )}
                </div>
              ))}
              <button className="btn sm" type="button" data-testid="ci-cf-add"
                disabled={rows.length >= 20}
                onClick={() => setRows((rs) => [...rs, { label: '', value: '', fixed: false }])}>
                <Ic k="plus" />Add a detail
              </button>
            </>
          ) : null}
        </div>
        {/* "below invoices, make a place in the right bottom, where the issue or the option of
            the submit is. So submit it." */}
        <div className="af">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" data-testid="ci-submit" disabled={busy || !prev}
            onClick={() => void submit()}><Ic k="check" />{busy ? 'Submitting…' : 'Submit & issue invoice'}</button>
        </div>
      </div>
    </div>
  );
}

/** The primary button + ⋮ menu for one enrolment row. Owns its modals. */
export function EnrolmentActions({ e, onChanged, onDetails, extra }: {
  e: any; onChanged: () => void;
  /** open the student's profile (Details); omitted where the row already IS the profile */
  onDetails?: () => void;
  extra?: Array<RowMenuItem | false>;
}) {
  const { can } = useAuth();
  const [open, setOpen] = useState<Open>(null);
  const [planId, setPlanId] = useState<number | null>(null);
  const eid = Number(e.id ?? e.enrolment_id);
  const paid = Number(e.balance_minor ?? 1) <= 0;
  const active = e.status === 'active';

  const installments = async () => {
    try {
      const plans = await api.get<any[]>(`/payment-plans?enrolment_id=${eid}`);
      const p = (plans ?? []).find((x) => x.status !== 'superseded') ?? (plans ?? [])[0];
      if (!p) { toast('No instalment plan on this enrolment yet. Use Fee setup (instalment plan) in this menu.', true); return; }
      setPlanId(Number(p.id)); setOpen('installments');
    } catch (err) { toast((err as Error).message, true); }
  };
  const invoice = async (mode: 'view' | 'download') => {
    try {
      const invs = await api.get<any[]>(`/invoices?enrolment_id=${eid}`);
      const inv = (invs ?? []).find((i) => i.status !== 'cancelled');
      if (!inv) { toast('No invoice yet — use Create Invoice first.', true); return; }
      void openPdf(`/invoices/${inv.id}/pdf`, mode === 'download');
    } catch (err) { toast((err as Error).message, true); }
  };
  const receipt = async () => {
    try {
      const recs = await api.get<any[]>(`/fees/receipts?enrolment_id=${eid}`);
      const rec = (recs ?? [])[0];
      if (!rec) { toast('No payment received yet — collect a payment first.', true); return; }
      void openPdf(`/fees/receipts/${rec.id}/pdf`);
    } catch (err) { toast((err as Error).message, true); }
  };
  const remind = async () => {
    try {
      const res = await api.post<any>('/fee-dues/remind', { enrolment_id: eid });
      if (res?.already) toast('A reminder was already sent to this student today.');
      else if (res?.skipped === 'no_outstanding') toast('Nothing outstanding — no reminder sent.');
      else if (res?.sent) toast(`Reminder sent on ${(res.channels ?? []).join(', ').toUpperCase()}.`);
      else toast('Reminder recorded — no reachable channel is configured yet.');
    } catch (err) { toast((err as Error).message, true); }
  };

  const items: Array<RowMenuItem | false> = [
    { label: 'View Enrolment', icon: 'eye', onClick: () => setOpen('view') },
    !!onDetails && { label: 'Details (student profile)', icon: 'user', onClick: () => onDetails!() },
    { label: 'Fee Ledger', icon: 'rupee', onClick: () => setOpen('ledger') },
    // FB-2026-013 (client 15 Nov, point 3) — "rename Installments to Collect Installment": it opens the
    // instalment plan, where each instalment is collected.
    { label: 'Collect Installment', icon: 'list', onClick: () => void installments() },
    // client 31 Oct (3, 4): set up or change the instalment plan right here, the same Fee setup
    // Fee Management opens (Sale Closure, Admissions & Enrolment, Master Directory)
    can('payment_plan.create') && e.status !== 'cancelled' && e.status !== 'rejected'
      && { label: 'Fee setup (instalment plan)', icon: 'cfg', onClick: () => setOpen('feesetup') },
    'divider',
    // FB-2026-089(b) — this opens the Create Invoice window EVERY time ("yes everytime whether
    // there is nothing to type"); nothing is written until Submit in that window.
    can('invoice.create') && { label: 'Create Invoice', icon: 'plus', onClick: () => setOpen('createinvoice') },
    can('invoice.read') && { label: 'View Invoice', icon: 'doc', onClick: () => void invoice('view') },
    can('invoice.read') && { label: 'Download Invoice', icon: 'download', onClick: () => void invoice('download') },
    { label: 'Generate Receipt', icon: 'print', onClick: () => void receipt() },
    'divider',
    active && !paid && { label: 'Send Reminder', icon: 'bell', onClick: () => void remind() },
    { label: 'Audit History', icon: 'clock', onClick: () => setOpen('audit') },
    ...(extra ?? []),
    // client 5 Nov (4): any enrolment can be deleted (receipts are reversed, not erased)
    can('enrolment.delete') && 'divider',
    can('enrolment.delete') && { label: 'Delete enrolment', icon: 'trash', danger: true, onClick: () => setOpen('delete') },
  ];

  return (
    <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }} onClick={(ev) => ev.stopPropagation()}>
      {!paid && active && can('fee.collect')
        ? <button className="btn sm primary" onClick={() => setOpen('collect')} data-testid={`enr-collect-${eid}`}><Ic k="rupee" />Collect Payment</button>
        : <button className="btn sm" onClick={() => setOpen('view')} data-testid={`enr-details-${eid}`}><Ic k="eye" />View Details</button>}
      <RowMenu label="Enrolment actions" items={items} />
      {open === 'view' && <ViewEnrolmentModal enrolment={e} studentId={e.student_profile_id ?? undefined} onClose={() => setOpen(null)} />}
      {open === 'collect' && <CollectModal enrolmentId={eid} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); onChanged(); }} />}
      {open === 'ledger' && <FeeLedgerModal enrolment={e} onClose={() => setOpen(null)} onChanged={onChanged} />}
      {open === 'installments' && planId != null && <PlanDetailModal id={planId} onClose={() => setOpen(null)} onChanged={onChanged} />}
      {open === 'audit' && <AuditHistoryModal enrolment={e} onClose={() => setOpen(null)} />}
      {open === 'feesetup' && <EnrolmentFeeSetupModal enrolmentId={eid} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); onChanged(); }} />}
      {open === 'delete' && <DeleteEnrolmentModal enrolment={e} onClose={() => setOpen(null)} onDone={() => { setOpen(null); onChanged(); }} />}
      {/* FB-2026-089(b) — Create Invoice opens this window instead of creating silently. */}
      {open === 'createinvoice' && <CreateInvoiceModal enrolmentId={eid} onClose={() => setOpen(null)} onCreated={onChanged} />}
    </span>
  );
}

/* --------------------------------------------------------- delete enrolment */

/** client 5 Nov (4) — delete ANY enrolment. Says up front what happens to the money: each receipt
 *  is marked Reversed (kept on record), the plan is cancelled; an issued GST invoice blocks it. */
export function DeleteEnrolmentModal({ enrolment: e, onClose, onDone }: { enrolment: any; onClose: () => void; onDone: () => void }) {
  const eid = Number(e.id ?? e.enrolment_id);
  const imp = useFetch<any>(`/enrolments/${eid}/delete-impact`, [eid]);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const d = imp.data;
  const blocked = (d?.blocked_by ?? []).length > 0;
  const go = async () => {
    if (d?.reason_required && !reason.trim()) { toast('Give a reason — the payments on it will be marked Reversed.', true); return; }
    setBusy(true);
    try {
      const r = await api.post<any>(`/enrolments/${eid}/delete`, { reason: reason.trim() || undefined });
      toast(`Enrolment ${d?.enrolment_no ?? e.enrolment_no} deleted${r?.receipts_reversed ? ` — ${r.receipts_reversed} receipt(s) reversed` : ''}.`);
      onDone();
    } catch (err) { toast((err as Error).message, true); } finally { setBusy(false); }
  };
  return (
    <DetailModal title={`Delete enrolment — ${e.enrolment_no ?? ''}`} icon="trash" onClose={onClose} width={520}
      footer={<button className="btn primary" disabled={busy || !d || blocked} onClick={go} data-testid="enr-delete-confirm"
        style={{ background: 'var(--danger)', borderColor: 'var(--danger)' }}><Ic k="trash" />Delete enrolment</button>}>
      {!d ? <div className="empty-note">{imp.loading ? 'Checking…' : 'Could not check this enrolment — it may be outside your access.'}</div> : (
        <div data-testid="enr-delete-body">
          <div className="notice warn" style={{ marginBottom: 10 }}><Ic k="shield" /><div>
            <b>{e.lead_name ?? e.student_name ?? ''}</b> · {e.course_name ?? ''} · <span className="mono">{d.enrolment_no}</span> will be removed from every list.
            {d.receipts > 0
              ? <> Its <b>{d.receipts} payment{d.receipts === 1 ? '' : 's'} ({fmtINR(d.received_minor)})</b> — {d.receipt_nos.join(', ')} — will be marked <b>Reversed</b> with your reason: kept on record, no longer counted as collected.</>
              : ' No payment has been received on it.'}
            {' '}Its payment plan is cancelled{d.draft_invoices ? ' and the draft invoice deleted' : ''}.
          </div></div>
          {blocked && (
            <div className="form-err" role="alert" data-testid="enr-delete-blocked">
              GST invoice {d.blocked_by.join(', ')} has been issued for this enrolment. Cancel it first (Invoices → Cancel), then delete.
            </div>
          )}
          {!blocked && (
            <div className="fld"><label htmlFor="enr-del-reason">Reason{d.reason_required ? <span className="star"> *</span> : ' (optional)'}</label>
              <textarea id="enr-del-reason" className="ainp" rows={3} value={reason} onChange={(ev) => setReason(ev.target.value)}
                placeholder="e.g. Duplicate enrolment / student withdrew before classes / entered against the wrong student" data-testid="enr-delete-reason" /></div>
          )}
        </div>
      )}
    </DetailModal>
  );
}

/* --------------------------------------------------------- reverse payment */

/** Reverse a posted payment — reason required. A finance approver (fee.reverse) reverses at once;
 *  anyone else's reversal is a REQUEST that waits for approval (the payment still counts till then). */
export function ReversePaymentModal({ receipt, onClose, onDone }: { receipt: any; onClose: () => void; onDone: () => void }) {
  const { can } = useAuth();
  const approver = can('fee.reverse');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (!reason.trim()) { toast('Give a reason for the reversal.', true); return; }
    setBusy(true);
    try {
      const r = await api.post<any>(`/fees/receipts/${receipt.id}/reverse`, { reason: reason.trim() });
      toast(r?.reversal_status === 'reversed' ? `Payment ${receipt.receipt_no} reversed.` : `Reversal of ${receipt.receipt_no} sent for approval.`);
      onDone(); onClose();
    } catch (e) { toast((e as Error).message, true); } finally { setBusy(false); }
  };
  return (
    <DetailModal title={`Reverse payment — ${receipt.receipt_no}`} icon="ban" onClose={onClose} width={480}
      footer={<button className="btn primary" disabled={busy} onClick={go} data-testid="reverse-submit"
        style={{ background: 'var(--danger)', borderColor: 'var(--danger)' }}><Ic k="ban" />{approver ? 'Reverse payment' : 'Request reversal'}</button>}>
      <div className="notice warn" style={{ marginBottom: 10 }}><Ic k="shield" /><div>
        A posted payment is never edited or deleted. Reversing keeps the receipt and its number on record,
        marks it <b>Reversed</b> with your reason, and returns {fmtINR(Number(receipt.amount_minor))} to the balance.
        {approver ? '' : ' Your request goes to a finance approver; the payment keeps counting until it is approved.'}
      </div></div>
      <div className="fld"><label htmlFor="rev-reason">Reason <span className="star">*</span></label>
        <textarea id="rev-reason" className="ainp" rows={3} value={reason} onChange={(e) => setReason(e.target.value)}
          placeholder="e.g. Entered against the wrong student / cheque bounced / duplicate entry" data-testid="reverse-reason" /></div>
    </DetailModal>
  );
}

/* ---------------------------------------------------------------- fee ledger */

export function FeeLedgerModal({ enrolment: e, onClose, onChanged }: { enrolment: any; onClose: () => void; onChanged: () => void }) {
  const { can } = useAuth();
  const eid = Number(e.id ?? e.enrolment_id);
  const [tick, setTick] = useState(0);
  const recs = useFetch<any[]>(`/fees/receipts?enrolment_id=${eid}&include_reversed=1`, [eid, tick]);
  const plans = useFetch<any[]>(`/payment-plans?enrolment_id=${eid}`, [eid, tick]);
  const plan = (plans.data ?? []).find((p) => p.status === 'active' || p.status === 'completed');
  const [rev, setRev] = useState<any>(null);
  const [resetup, setResetup] = useState(false);
  const refresh = () => { setTick((t) => t + 1); onChanged(); };
  const decide = async (r: any, approve: boolean) => {
    try {
      if (approve) await api.post(`/fees/receipts/${r.id}/reverse/approve`, {});
      else {
        const remarks = await askText('Why is this reversal rejected?') ?? '';
        if (!remarks.trim()) return;
        await api.post(`/fees/receipts/${r.id}/reverse/reject`, { remarks });
      }
      toast(approve ? `Payment ${r.receipt_no} reversed.` : 'Reversal request rejected — the payment stands.');
      refresh();
    } catch (err) { toast((err as Error).message, true); }
  };
  const rows = recs.data ?? [];
  const live = rows.filter((r) => r.reversal_status !== 'reversed');
  return (
    <>
      <DetailModal title={`Fee ledger — ${e.enrolment_no}`} icon="rupee" onClose={onClose} width={900}
        footer={can('payment_plan.create') && plan ? <button className="btn" onClick={() => setResetup(true)} data-testid="ledger-resetup"><Ic k="cfg" />Re-setup plan</button> : undefined}>
        <div className="kv-grid" style={{ marginBottom: 10 }}>
          <div><span className="kl">Student</span><span className="kvv">{e.lead_name ?? e.student_name ?? '—'}</span></div>
          <div><span className="kl">Net fee</span><span className="kvv">{fmtINR(Number(e.net_fee_minor ?? 0) + Number(e.exam_fee_minor ?? 0))}</span></div>
          <div><span className="kl">Received</span><span className="kvv">{fmtINR(live.reduce((s, r) => s + Number(r.amount_minor), 0))}</span></div>
          <div><span className="kl">Balance</span><span className="kvv">{fmtINR(Number(e.balance_minor ?? 0))}</span></div>
        </div>
        <TableCard title="Payments received" icon="list" serial
          cols={['Receipt', 'Received Date', 'Payment Mode', 'Reference', 'Paid Amount', 'Due After Payment', 'Status', 'Actions']}
          empty="No payments received yet."
          rows={rows.map((r): Cell[] => {
            const reversed = r.reversal_status === 'reversed';
            const strike = reversed ? { textDecoration: 'line-through', opacity: 0.6 } : undefined;
            return [
              { node: <b className="mono" style={strike}>{r.receipt_no}</b>, sort: r.receipt_no },
              { node: <span className="mono" style={strike}>{dmy(r.received_at)}</span>, sort: r.received_at },
              MODE[String(r.mode)] ?? r.mode,
              r.reference || '—',
              { node: <span className="mono" style={strike}>{fmtINR(Number(r.amount_minor))}</span>, sort: Number(r.amount_minor) },
              // client 5 Nov (2): the balance right after this payment
              reversed || r.balance_minor == null ? '—' : { mono: fmtINR(Math.max(0, Number(r.balance_minor))) },
              { node: reversed
                  ? <span><span className="bdg b-rose">Reversed</span><div className="sub" style={{ fontSize: 11 }}>{r.reversal_reason}</div></span>
                  : r.reversal_status === 'requested'
                    ? <span><span className="bdg b-amber">Reversal requested</span><div className="sub" style={{ fontSize: 11 }}>{r.reversal_reason}</div></span>
                    : <span className="bdg b-green">Posted</span> },
              { node: (
                <span style={{ display: 'inline-flex', gap: 4 }}>
                  {!reversed && <button className="icon-btn sm" title="Receipt PDF" onClick={() => void openPdf(`/fees/receipts/${r.id}/pdf`)}><Ic k="doc" /></button>}
                  {!reversed && !r.reversal_status && can('fee.collect') && (
                    <button className="btn sm" onClick={() => setRev(r)} data-testid={`reverse-${r.id}`}><Ic k="ban" />Reverse Payment</button>)}
                  {r.reversal_status === 'requested' && can('fee.reverse') && <>
                    <button className="btn sm primary" onClick={() => void decide(r, true)} data-testid={`reverse-approve-${r.id}`}><Ic k="check" />Approve</button>
                    <button className="btn sm" onClick={() => void decide(r, false)}><Ic k="x" />Reject</button>
                  </>}
                </span>) },
            ];
          })} />
        <PlanHistory enrolmentId={eid} tick={tick} />
      </DetailModal>
      {rev && <ReversePaymentModal receipt={rev} onClose={() => setRev(null)} onDone={refresh} />}
      {resetup && plan && <PlanResetupModal plan={plan} enrolment={e} onClose={() => setResetup(false)} onDone={() => { setResetup(false); refresh(); }} />}
    </>
  );
}

/* ----------------------------------------------- payment terms history */

const HIST_LABEL: Record<string, [string, string]> = {
  created: ['Plan created', 'b-indigo'], resetup: ['Plan re-setup', 'b-amber'],
  level_added: ['Level added', 'b-green'], deleted: ['Plan deleted', 'b-rose'],
};

const INST_LABEL: Record<string, string> = { paid: 'Paid', partial: 'Part paid', pending: 'Pending', overdue: 'Overdue', waived: 'Waived' };
const INST_CLS: Record<string, string> = { paid: 'b-green', partial: 'b-amber', pending: 'b-gray', overdue: 'b-rose', waived: 'b-slate' };

export function PlanHistory({ enrolmentId, tick }: { enrolmentId: number; tick?: number }) {
  const h = useFetch<any[]>(`/payment-plans/history?enrolment_id=${enrolmentId}`, [enrolmentId, tick ?? 0]);
  const rows = h.data ?? [];
  // the current plan's schedule opens by default, so what is paid is visible at a glance
  const [open, setOpen] = useState<number | null>(null);
  const liveId = rows.find((r: any) => r.live)?.id ?? null;
  const [seeded, setSeeded] = useState(false);
  useEffect(() => { if (!seeded && liveId != null) { setOpen(liveId); setSeeded(true); } }, [liveId, seeded]);
  return (
    <div style={{ marginTop: 14 }} data-testid="plan-history">
      <div className="sechead" style={{ marginBottom: 6 }}>Payment terms history</div>
      {!rows.length ? <div className="empty-note">No payment plan has been set up yet.</div> : (
        <table className="minitbl" style={{ width: '100%' }}>
          <thead><tr><th>Version</th><th>When</th><th>What</th><th>Plan</th><th style={{ textAlign: 'right' }}>Total</th><th style={{ textAlign: 'right' }}>Paid</th><th style={{ textAlign: 'right' }}>Balance</th><th>By</th><th /></tr></thead>
          <tbody>{rows.map((r: any) => {
            const lab = HIST_LABEL[String(r.action)] ?? [r.action, 'b-gray'];
            const sched: any[] = Array.isArray(r.schedule) ? r.schedule : [];
            return [
              <tr key={r.id} data-testid={`plan-history-v${r.version_no}`}>
                {/* client 5 Nov (5): the CURRENT plan shows live paid / pending; older versions
                    show what they were when they were replaced */}
                <td className="mono">v{r.version_no}{r.live ? <> <span className="bdg b-green" title="The plan in use — paid amounts as of now">Current</span></> : null}</td>
                <td>{fmtDateTimeIST(r.created_at)}</td>
                <td><span className={`bdg ${lab[1]}`}>{lab[0]}</span>{r.reason ? <div className="sub" style={{ fontSize: 11 }}>{r.reason}</div> : null}</td>
                <td>{({ full: 'Full payment', installment: 'Instalments', emi: 'Instalments', custom: 'Custom' } as Record<string, string>)[String(r.plan_type)] ?? r.plan_type ?? '—'}</td>
                <td style={{ textAlign: 'right' }}>{fmtINR(Number(r.total_minor))}</td>
                <td style={{ textAlign: 'right' }}>{fmtINR(Number(r.paid_minor))}</td>
                <td style={{ textAlign: 'right' }}>{fmtINR(Number(r.balance_minor))}</td>
                <td>{r.actor_name ?? '—'}</td>
                <td>{sched.length ? <button className="btn sm" onClick={() => setOpen(open === r.id ? null : r.id)}>{open === r.id ? 'Hide' : 'Schedule'}</button> : null}</td>
              </tr>,
              open === r.id ? (
                <tr key={`${r.id}-s`}><td colSpan={9}>
                  <table className="minitbl" style={{ width: '100%' }}>
                    <thead><tr><th>#</th><th>Label</th><th>Due</th><th style={{ textAlign: 'right' }}>Amount</th><th style={{ textAlign: 'right' }}>Paid</th><th>Status</th></tr></thead>
                    <tbody>{sched.map((s, i) => (
                      <tr key={i}><td>{s.seq_no}</td><td>{s.label ?? ''}</td><td>{dmy(s.due_date)}</td>
                        <td style={{ textAlign: 'right' }}>{fmtINR(Number(s.amount_minor))}</td><td style={{ textAlign: 'right' }}>{fmtINR(Number(s.paid_minor))}</td>
                        <td><span className={`bdg ${INST_CLS[String(s.status)] ?? 'b-gray'}`}>{INST_LABEL[String(s.status)] ?? s.status}</span></td></tr>
                    ))}</tbody>
                  </table>
                </td></tr>
              ) : null,
            ];
          })}</tbody>
        </table>
      )}
    </div>
  );
}

/* --------------------------------------------------------- plan re-setup */

/** RE-SETUP PLAN (client 3 Sep): what is paid stays exactly as it happened; only the balance is
 *  re-scheduled on the new terms. The old plan is kept as a superseded version in the history. */
export function PlanResetupModal({ plan, enrolment: e, onClose, onDone }: { plan: any; enrolment: any; onClose: () => void; onDone: () => void }) {
  const paid = Number(plan.paid_minor ?? e.paid_minor ?? 0);
  const net = Number(e.net_fee_minor ?? plan.total_minor ?? 0);
  const balance = Math.max(0, net - paid);
  const cfg = useFeeConfig({ fee: String(balance / 100), plan: 'installment' });
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (cfg.plan !== 'full' && !cfg.sched.balances) { toast(cfg.sched.error || 'The instalments must total the balance.', true); return; }
    setBusy(true);
    try {
      const body: any = feePlanBody(cfg, Number(e.id ?? e.enrolment_id));
      delete body.enrolment_id;
      await api.post(`/payment-plans/${plan.id}/resetup`, { ...body, reason: reason.trim() || undefined });
      toast('Fee plan set up again — paid instalments kept, balance re-scheduled.');
      onDone();
    } catch (err) { toast((err as Error).message, true); } finally { setBusy(false); }
  };
  return (
    <DetailModal title={`Re-setup plan — ${e.enrolment_no}`} icon="cfg" onClose={onClose} width={680}
      footer={<button className="btn primary" disabled={busy} onClick={go} data-testid="resetup-save"><Ic k="check" />Save new plan</button>}>
      <div className="notice" style={{ marginBottom: 10 }}><Ic k="rupee" /><div>
        Paid so far <b>{fmtINR(paid)}</b> stays exactly as received. Only the balance <b>{fmtINR(balance)}</b> is
        re-scheduled below. The current plan is kept as an earlier version in the payment terms history.
      </div></div>
      <div className="form-grid">
        <FeeConfigFields cfg={cfg} disabled={busy} showFee={false} hideDiscount />
        <div className="fld span2"><label htmlFor="rs-reason">Reason</label>
          <input id="rs-reason" className="ainp" value={reason} onChange={(ev) => setReason(ev.target.value)} placeholder="e.g. Student asked for 6 monthly instalments" /></div>
      </div>
    </DetailModal>
  );
}

/* ------------------------------------------------------------ audit history */

export function AuditHistoryModal({ enrolment: e, onClose }: { enrolment: any; onClose: () => void }) {
  const eid = Number(e.id ?? e.enrolment_id);
  const sid = e.student_profile_id ?? e.linked_student_id ?? e.student_id;
  const lv = useFetch<any[]>(sid ? `/students/${sid}/enrolments/${eid}/level-history` : null, [sid, eid]);
  return (
    <DetailModal title={`Audit history — ${e.enrolment_no}`} icon="clock" onClose={onClose} width={860}>
      <PlanHistory enrolmentId={eid} />
      {sid ? (
        <div style={{ marginTop: 14 }}>
          <div className="sechead" style={{ marginBottom: 6 }}>Level history</div>
          {!(lv.data ?? []).length ? <div className="empty-note">No level changes recorded.</div> : (
            <table className="minitbl" style={{ width: '100%' }}>
              <thead><tr><th>When</th><th>Level</th><th>What</th><th style={{ textAlign: 'right' }}>Fee</th><th>Discount type</th><th style={{ textAlign: 'right' }}>Discount</th><th>By</th></tr></thead>
              <tbody>{(lv.data ?? []).map((h: any) => (
                <tr key={h.id}>
                  <td>{fmtDateTimeIST(h.created_at)}</td><td><b>{h.code}</b></td><td>{h.action}{h.note ? <div className="sub" style={{ fontSize: 11 }}>{h.note}</div> : null}</td>
                  <td style={{ textAlign: 'right' }}>{fmtINR(Number(h.fee_minor))}</td>
                  <td>{Number(h.discount_minor) > 0 ? (h.discount_type === 'percent' ? `Percentage ${Number(h.discount_value)}%` : 'Amount ₹') : '—'}</td>
                  <td style={{ textAlign: 'right' }}>{Number(h.discount_minor) > 0 ? `− ${fmtINR(Number(h.discount_minor))}` : '—'}</td>
                  <td>{h.actor_name ?? '—'}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </div>
      ) : null}
    </DetailModal>
  );
}
