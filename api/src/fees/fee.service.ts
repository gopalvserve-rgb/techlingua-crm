import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { staffEvents } from '../notifications/staff-events.service';
import { DatabaseService } from '../database/database.service';
import { ScopeResolverService } from '../rbac/scope-resolver.service';
import { ResolvedScope, ScopeColumnMap } from '../rbac/rbac.types';
import { NumberingService } from '../numbering/numbering.service';
import { formatINR, rupeesToMinor } from '../common/money.util';
import { Letterhead, receiptPdf } from '../pdf/documents';
import { DocTemplateService } from '../doctemplates/doc-template.service';
import { paidAsAtMinor } from './as-at';
import { PURPOSE_LABELS, purposeOf, roomFor, skipsInstallments, type ReceiptPurpose } from './purpose';
import { assertDateRange, toDateString } from '../common/date.util';
import { buildPhoneSearch } from '../common/phone.util';
import { PlanService } from '../paymentplans/plan.service';
import { NotificationEventService } from '../notificationevents/notification-event.service';
import { PdfAssetService } from '../storage/pdf-asset.service';
import { MessagingService } from '../messaging/messaging.service';
import { ContentApprovalWorkflowService } from '../governance/content-approval.service';

/**
 * The date a payment was received. The form sends a bare day ("2026-11-01"), which JavaScript reads
 * as UTC midnight = 05:30 IST: a payment recorded early in the morning (client, 1 Nov, 05:14) was
 * refused as "in the future". A bare day is an Indian calendar day: today means now, an earlier day
 * means noon IST that day, a later day is refused.
 */
export function receivedAtOf(raw: unknown, fallback: Date): Date {
  if (raw == null || raw === '') return fallback;
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const todayIST = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
    if (s > todayIST) throw new BadRequestException('A payment cannot be received in the future.');
    const d = s === todayIST ? new Date() : new Date(`${s}T12:00:00+05:30`);
    if (Number.isNaN(d.getTime())) throw new BadRequestException('The received date is not a date.');
    return d;
  }
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) throw new BadRequestException('The received date is not a date.');
  if (d.getTime() > Date.now() + 60_000) throw new BadRequestException('A payment cannot be received in the future.');
  return d;
}

/**
 * LITE FEE — a collection entry and a receipt. That is the WHOLE Phase-1 scope
 * ("Lite finance (enabling enrolment): basic fee receipt + collection entry (full
 * accounting deferred to Phase 3)" — PROJECT_DOCUMENTATION §5).
 *
 * =============================================================================
 * WHAT IS DELIBERATELY *NOT* HERE — ALL OF IT IS PHASE 3
 * =============================================================================
 *   · RAZORPAY / any live online collection. The credentials are ALREADY stored per
 *     vertical in `channel_config` and the Settings screen already verifies them
 *     read-only — so Phase 3 is not waiting on the client. But NO code here charges a
 *     card, creates an order, or handles a payment webhook. `mode: 'online'` means "the
 *     client reconciled a bank transfer by hand and typed it in", and the `gateway_*`
 *     columns on fee_receipt are the seam Phase 3 fills. Taking money is not something
 *     to half-build.
 *   · GST tax invoices · dues & ageing buckets · installment schedules · REFUNDS ·
 *     scholarships · accrual revenue · Tally export.
 *
 * OVER-COLLECTION IS REFUSED, inside the same transaction that inserts, behind a
 * `SELECT ... FOR UPDATE` on the enrolment. Two clerks collecting the last ₹5,000 at the
 * same instant cannot jointly collect ₹10,000 — the second one waits on the row lock and
 * then loses. A check-then-insert would let both through, and the client would find out
 * from a customer.
 *
 * PARTIAL PAYMENTS ARE THE NORM: every receipt is an independent row; `paid` is always
 * `sum(receipts)` and is never a running column that could drift from its own history.
 */

/** FB-2026-100 — the student's number on a receipt row: the lead's, else the profile's. */
const RECEIPT_PHONE_COLS = ['l.phone', 'sp.phone'];

export const RECEIPT_SCOPE_COLS: ScopeColumnMap = {
  owner: 'e.counsellor_id', team: 'e.team_id', branch: 'fr.branch_id',
  vertical: 'fr.vertical_id', pipeline: 'e.pipeline_id', campaign: 'e.campaign_id',
};

export const PAYMENT_MODES = ['cash', 'upi', 'card', 'cheque', 'online'] as const;
export const MODE_LABELS: Record<string, string> = {
  cash: 'Cash', upi: 'UPI', card: 'Card', cheque: 'Cheque', online: 'Online transfer',
};
/** Modes where a reference (UTR / cheque number) is the difference between a receipt
 *  and a rumour. Cash and card-at-desk legitimately have none. */
const REFERENCE_REQUIRED = ['cheque', 'upi', 'online'];

/**
 * COLLECT OPTIONS — the seam the Razorpay webhook uses to reach the ONE collect path.
 * `allowGateway` lets the (verified) webhook stamp the gateway refs a human may not;
 * `system` skips the HTTP record-scope check (the webhook resolved the enrolment from
 * the payment row it created, so it is trusted). Neither is reachable from the controller.
 */
export interface CollectOptions { allowGateway?: boolean; system?: boolean }

@Injectable()
export class FeeService {
  constructor(
    private readonly db: DatabaseService,
    private readonly resolver: ScopeResolverService,
    private readonly numbering: NumberingService,
    // Phase 3 Batch 2: apply/reverse a receipt against the installment schedule inside the
    // SAME transaction as the receipt. Optional so the unit tests can build FeeService
    // without the plans graph (they never touch a plan).
    private readonly plans?: PlanService,
    /** Notification Events — fires receipt_generated / payment_successful / fee_fully_paid. Optional. */
    private readonly notifEvents?: NotificationEventService,
    private readonly pdfAssets?: PdfAssetService,
    /** Outbound notifier — Email / WhatsApp the receipt. Degrades cleanly when a channel
     *  has no credentials (a failed/not_configured send-log row, never a throw). Optional so
     *  the unit tests can build FeeService without the messaging graph. */
    private readonly messaging?: MessagingService,
    /** Reusable approval workflow (docs/dev/67) — 'Send for approval' on a receipt. Optional. */
    private readonly approvals?: ContentApprovalWorkflowService,
    /** dev/143 item 5 — Template Setup overrides for the Fee Receipt PDF. Optional (unit tests). */
    private readonly docTemplates?: DocTemplateService,
  ) {}

  private async orgId(): Promise<number> {
    const r = await this.db.one<{ id: string }>(`SELECT id FROM organisation ORDER BY id LIMIT 1`);
    if (!r) throw new NotFoundException('No organisation');
    return Number(r.id);
  }

  /* ------------------------------------------------------------------ reads */

  async list(scope: ResolvedScope, f: { mode?: string; enrolment_id?: number; q?: string; from?: string; to?: string; limit?: number; branch_ids?: number[]; vertical_ids?: number[]; include_reversed?: boolean; split?: string } = {}) {
    const params: unknown[] = [];
    // client 4 Sep — reversed receipts stay on record; listed (marked) only when asked for.
    const where = [f.include_reversed ? `(fr.deleted_at IS NULL OR fr.reversal_status = 'reversed')` : `fr.deleted_at IS NULL`,
      this.resolver.buildScopeWhere(scope, RECEIPT_SCOPE_COLS, params)];
    if (f.branch_ids?.length) { params.push(f.branch_ids); where.push(`fr.branch_id = ANY($${params.length}::bigint[])`); }
    if (f.vertical_ids?.length) { params.push(f.vertical_ids); where.push(`fr.vertical_id = ANY($${params.length}::bigint[])`); }
    if (f.mode) { params.push(f.mode); where.push(`fr.mode = $${params.length}::varchar`); }
    if (f.enrolment_id) { params.push(Number(f.enrolment_id)); where.push(`fr.enrolment_id = $${params.length}::bigint`); }
    // DEF-DR-02: strict validation — malformed date -> 400, never a 500.
    const _dr = assertDateRange(f.from, f.to);
    if (_dr.from) { params.push(_dr.from); where.push(`fr.received_at >= $${params.length}::timestamptz`); }
    if (_dr.to) { params.push(_dr.to); where.push(`fr.received_at < ($${params.length}::date + 1)`); }
    if (f.q) {
      params.push(`%${f.q}%`);
      const like = params.length;
      // FB-2026-100 — the student's mobile searches the receipt list too.
      const phone = buildPhoneSearch(RECEIPT_PHONE_COLS, f.q, params);
      where.push(`(fr.receipt_no ILIKE $${like} OR l.full_name ILIKE $${like} OR sp.full_name ILIKE $${like}`
        + ` OR fr.reference ILIKE $${like}${phone ? ` OR ${phone}` : ''})`);
    }
    // FB-2026-085 — a Fresh / Due Fee Collection card on Collection Reports opens THIS list showing
    // exactly the receipts behind the number. Fresh = the enrolment's earliest surviving receipt
    // (his rule: the first payment at admission), Due = every later one. The "first" is decided
    // over the enrolment's whole history, never inside the date window — see FIRST_RECEIPT_SQL.
    if (f.split === 'fresh' || f.split === 'due') {
      where.push(`fr.id ${f.split === 'fresh' ? '=' : 'IS DISTINCT FROM'} (
        SELECT f2.id FROM fee_receipt f2 WHERE f2.enrolment_id = fr.enrolment_id AND f2.deleted_at IS NULL
         ORDER BY f2.received_at ASC, f2.id ASC LIMIT 1)`);
    }
    params.push(Math.min(Number(f.limit ?? 200), 500));

    return this.db.query<any>(
      `SELECT fr.id, fr.receipt_no, fr.amount_minor, fr.mode, fr.reference, fr.received_at, fr.note,
              -- FB-2026-038 (re-opened) — which of the two heads this receipt paid: the course fee
              -- (the instalment plan's money) or the exam fee, which no instalment covers.
              fr.purpose,
              fr.reversal_status, fr.reversal_reason, fr.reversed_at, fr.reversal_requested_at,
              fr.enrolment_id, e.enrolment_no, e.net_fee_minor,
              -- client 5 Nov (2): what was STILL DUE right after THIS receipt (receipts in issue
              -- order, (received_at, id), the same order as.at.ts uses for the receipt PDF), not the
              -- enrolment's balance today repeated on every row. current_balance_minor = today's.
              (e.net_fee_minor + COALESCE(e.exam_fee_minor, 0)
                 - COALESCE((SELECT sum(x.amount_minor) FROM fee_receipt x
                              WHERE x.enrolment_id = e.id AND x.deleted_at IS NULL
                                AND (x.received_at, x.id) <= (fr.received_at, fr.id)), 0)) AS balance_minor,
              (e.net_fee_minor + COALESCE(e.exam_fee_minor, 0)
                 - COALESCE((SELECT sum(x.amount_minor) FROM fee_receipt x WHERE x.enrolment_id = e.id AND x.deleted_at IS NULL), 0)) AS current_balance_minor,
              COALESCE(l.full_name, sp.full_name) AS lead_name, c.name AS course_name,
              -- FB-2026-065 (re-opened 11 Dec 2026) — "also do the same things in ... Fee
              -- Collection": the student's number and WhatsApp number on the receipt row, so it
              -- carries the same call / copy / WhatsApp actions as a lead row.
              COALESCE(l.phone, sp.phone) AS student_phone,
              COALESCE(sp.whatsapp_phone, l.whatsapp_phone) AS student_whatsapp,
              b.name AS branch_name, v.name AS vertical_name, u.name AS received_by_name,
              ca.workflow_status AS approval_status,
              inv.id AS invoice_id, inv.invoice_no, inv.status AS invoice_status
         FROM fee_receipt fr
         JOIN enrolment e ON e.id = fr.enrolment_id
         LEFT JOIN lead l ON l.id = e.lead_id
         LEFT JOIN student sp ON sp.id = e.student_profile_id
         JOIN branch b ON b.id = fr.branch_id
         JOIN vertical v ON v.id = fr.vertical_id
         LEFT JOIN m_course c ON c.id = e.course_id
         LEFT JOIN "user" u ON u.id = fr.received_by
         LEFT JOIN content_approval ca ON ca.entity_type = 'fee_receipt' AND ca.entity_id = fr.id
         LEFT JOIN LATERAL (
           SELECT gi.id, gi.invoice_no, gi.status FROM gst_invoice gi
            WHERE gi.enrolment_id = fr.enrolment_id AND gi.deleted_at IS NULL
            ORDER BY (gi.status <> 'cancelled') DESC, gi.id DESC LIMIT 1
         ) inv ON TRUE
        WHERE ${where.join(' AND ')}
        ORDER BY fr.received_at DESC
        LIMIT $${params.length}`,
      params,
    );
  }

  /**
   * The Fee Receipts screen's KPIs + the by-mode donut.
   *
   * FB-2026-086 (Md Alam, 20 Dec 2026, with his own mock-up) — "this will change its card.
   * According to the image, make it a card and clickable that card." His mock-up puts the
   * **Fresh Collection / Due Fee Collection** pair and the **Collection Split** donut on this
   * screen, the way Collection Reports already draws them. That pair is the `period` block
   * below, and unlike the four KPIs above it (which are MTD / today / all-time by their own
   * definition) it honours **every filter on the screen** — date range, search, payment mode,
   * branch and vertical — because the cards sit directly above the rows they are counted from
   * and a card that disagreed with the list underneath it would be worse than no card.
   *
   * Fresh / Due is the client's own rule (24 Dec): the enrolment's FIRST surviving receipt is
   * Fresh, every later one is Due Fee Collection. The "first" is decided over the enrolment's
   * whole history, never inside the date window — the same lateral `list()` uses for `split`,
   * and the same one `revenue.service.ts` uses, so the two screens can never disagree.
   */
  async summary(scope: ResolvedScope, f: {
    branch_ids?: number[]; vertical_ids?: number[];
    from?: string; to?: string; q?: string; mode?: string;
  } = {}) {
    const params: unknown[] = [];
    const scopeW = [this.resolver.buildScopeWhere(scope, RECEIPT_SCOPE_COLS, params)];
    if (f.branch_ids?.length) { params.push(f.branch_ids); scopeW.push(`fr.branch_id = ANY($${params.length}::bigint[])`); }
    if (f.vertical_ids?.length) { params.push(f.vertical_ids); scopeW.push(`fr.vertical_id = ANY($${params.length}::bigint[])`); }
    const w = scopeW.join(' AND ');
    const base = `FROM fee_receipt fr JOIN enrolment e ON e.id = fr.enrolment_id
                  WHERE fr.deleted_at IS NULL AND ${w}`;
    const r = await this.db.one<any>(
      `SELECT COALESCE(sum(fr.amount_minor) FILTER (WHERE fr.received_at >= date_trunc('month', now())), 0) AS mtd_minor,
              COALESCE(sum(fr.amount_minor) FILTER (WHERE fr.received_at >= date_trunc('day', now())), 0) AS today_minor,
              count(*) AS receipts
       ${base}`,
      params,
    );
    const byMode = await this.db.query<any>(
      `SELECT fr.mode, COALESCE(sum(fr.amount_minor), 0) AS total_minor, count(*) AS n
       ${base}
        GROUP BY fr.mode ORDER BY 2 DESC`,
      params,
    );
    // OUTSTANDING = what is agreed minus what is in. Phase-3's dues/ageing is a much
    // bigger thing (installment-wise, bucketed, with reminders); this is the one honest
    // number Phase 1 can stand behind, and the screen labels it as such.
    const pOut: unknown[] = [];
    const wOutParts = [this.resolver.buildScopeWhere(scope, {
      owner: 'e.counsellor_id', team: 'e.team_id', branch: 'e.branch_id',
      vertical: 'e.vertical_id', pipeline: 'e.pipeline_id', campaign: 'e.campaign_id',
    }, pOut)];
    if (f.branch_ids?.length) { pOut.push(f.branch_ids); wOutParts.push(`e.branch_id = ANY($${pOut.length}::bigint[])`); }
    if (f.vertical_ids?.length) { pOut.push(f.vertical_ids); wOutParts.push(`e.vertical_id = ANY($${pOut.length}::bigint[])`); }
    const wOut = wOutParts.join(' AND ');
    const out = await this.db.one<any>(
      `SELECT COALESCE(sum(e.net_fee_minor - COALESCE(p.paid_minor, 0)), 0) AS outstanding_minor
         FROM enrolment e
         LEFT JOIN LATERAL (
           SELECT COALESCE(sum(fr.amount_minor), 0) AS paid_minor
             FROM fee_receipt fr WHERE fr.enrolment_id = e.id AND fr.deleted_at IS NULL
         ) p ON TRUE
        WHERE e.deleted_at IS NULL AND e.status = 'active' AND ${wOut}`,
      pOut,
    );
    // FB-2026-086 — the Fresh / Due pair and the donut, over EXACTLY the receipts the list below
    // is showing. The WHERE is built the same way `list()` builds its own, clause for clause, so
    // the cards and the rows are always counted from the same set.
    const pp: unknown[] = [];
    const pw = [`fr.deleted_at IS NULL`, this.resolver.buildScopeWhere(scope, RECEIPT_SCOPE_COLS, pp)];
    if (f.branch_ids?.length) { pp.push(f.branch_ids); pw.push(`fr.branch_id = ANY($${pp.length}::bigint[])`); }
    if (f.vertical_ids?.length) { pp.push(f.vertical_ids); pw.push(`fr.vertical_id = ANY($${pp.length}::bigint[])`); }
    if (f.mode) { pp.push(f.mode); pw.push(`fr.mode = $${pp.length}::varchar`); }
    // DEF-DR-02: a malformed date is a 400, never a 500 — the same guard `list()` uses.
    const pdr = assertDateRange(f.from, f.to);
    if (pdr.from) { pp.push(pdr.from); pw.push(`fr.received_at >= $${pp.length}::timestamptz`); }
    if (pdr.to) { pp.push(pdr.to); pw.push(`fr.received_at < ($${pp.length}::date + 1)`); }
    if (f.q) {
      pp.push(`%${f.q}%`);
      const plike = pp.length;
      // FB-2026-100 — the same mobile clause `list()` uses, so the cards still count exactly
      // the rows the list shows when he searches by number.
      const pphone = buildPhoneSearch(RECEIPT_PHONE_COLS, f.q, pp);
      pw.push(`(fr.receipt_no ILIKE $${plike} OR l.full_name ILIKE $${plike}`
        + ` OR sp.full_name ILIKE $${plike} OR fr.reference ILIKE $${plike}${pphone ? ` OR ${pphone}` : ''})`);
    }
    const period = await this.db.one<any>(
      `SELECT COALESCE(sum(fr.amount_minor), 0) AS gross_minor, count(*) AS receipts_n,
              COALESCE(sum(fr.amount_minor) FILTER (WHERE fr.id = fx.first_id), 0) AS fresh_minor,
              count(*) FILTER (WHERE fr.id = fx.first_id) AS fresh_n,
              COALESCE(sum(fr.amount_minor) FILTER (WHERE fr.id IS DISTINCT FROM fx.first_id), 0) AS due_minor,
              count(*) FILTER (WHERE fr.id IS DISTINCT FROM fx.first_id) AS due_n
         FROM fee_receipt fr
         JOIN enrolment e ON e.id = fr.enrolment_id
         LEFT JOIN lead l ON l.id = e.lead_id
         LEFT JOIN student sp ON sp.id = e.student_profile_id
         LEFT JOIN LATERAL (
           SELECT f2.id AS first_id FROM fee_receipt f2
            WHERE f2.enrolment_id = fr.enrolment_id AND f2.deleted_at IS NULL
            ORDER BY f2.received_at ASC, f2.id ASC LIMIT 1) fx ON TRUE
        WHERE ${pw.join(' AND ')}`,
      pp,
    );

    return {
      mtd_minor: Number(r?.mtd_minor ?? 0),
      today_minor: Number(r?.today_minor ?? 0),
      receipts: Number(r?.receipts ?? 0),
      outstanding_minor: Number(out?.outstanding_minor ?? 0),
      by_mode: byMode.map((m) => ({ mode: m.mode, label: MODE_LABELS[m.mode] ?? m.mode, total_minor: Number(m.total_minor), n: Number(m.n) })),
      period: {
        gross_minor: Number(period?.gross_minor ?? 0),
        receipts_n: Number(period?.receipts_n ?? 0),
        fresh_minor: Number(period?.fresh_minor ?? 0),
        fresh_n: Number(period?.fresh_n ?? 0),
        due_minor: Number(period?.due_minor ?? 0),
        due_n: Number(period?.due_n ?? 0),
      },
    };
  }

  /**
   * One receipt, with `paid_minor` = **paid AS AT THIS RECEIPT** — not as at today.
   *
   * DEF-S5-02: this used to be a `LEFT JOIN LATERAL` keyed on `x.received_at <=
   * fr.received_at` with no tiebreak. The collect form posts a DATE, so same-day receipts
   * all sit at midnight, `<=` swept in the LATER ones too, and every same-day partial
   * printed the FINAL balance — a false financial document handed to a customer.
   *
   * The arithmetic now lives in `paidAsAtMinor()`, a pure function over the enrolment's
   * receipts, because **no unit test could reach it while it was SQL**: every fee spec
   * drives a db double that returns whatever `paid_minor` it likes and never parses a
   * predicate. Same-day partials are now pinned by fixtures in `as-at.spec.ts`, with no
   * database. The receipt list is tiny (one enrolment's receipts), so the second query is
   * cheap and this path is a receipt view / a PDF print, not a hot loop.
   */
  async get(id: number, scope: ResolvedScope) {
    const params: unknown[] = [id];
    const w = this.resolver.buildScopeWhere(scope, RECEIPT_SCOPE_COLS, params);
    const r = await this.db.one<any>(
      `SELECT fr.*, e.enrolment_no, e.net_fee_minor, e.lead_id,
              COALESCE(l.full_name, sp.full_name) AS student_name, COALESCE(l.phone, sp.phone) AS student_phone, COALESCE(l.email, sp.email) AS student_email,
              c.name AS course_name, u.name AS received_by_name,
              b.name AS branch_name, b.address AS branch_address, b.contact_number AS branch_phone,
              b.email AS branch_email, v.name AS vertical_name,
              o.name AS org_name, o.gst_no AS org_gst
         FROM fee_receipt fr
         JOIN enrolment e ON e.id = fr.enrolment_id
         LEFT JOIN lead l ON l.id = e.lead_id
         LEFT JOIN student sp ON sp.id = e.student_profile_id
         JOIN branch b ON b.id = fr.branch_id
         JOIN vertical v ON v.id = fr.vertical_id
         JOIN organisation o ON o.id = fr.org_id
         LEFT JOIN m_course c ON c.id = e.course_id
         LEFT JOIN "user" u ON u.id = fr.received_by
        WHERE fr.id = $1::bigint AND fr.deleted_at IS NULL AND ${w}`,
      params,
    );
    if (!r) throw new NotFoundException('Receipt not found');

    // Every LIVE receipt against the same enrolment. A soft-deleted receipt is not money,
    // so it is excluded here rather than filtered later.
    const siblings = await this.db.query<any>(
      `SELECT id, amount_minor, received_at FROM fee_receipt
        WHERE enrolment_id = $1::bigint AND deleted_at IS NULL`,
      [r.enrolment_id],
    );
    r.paid_minor = paidAsAtMinor(siblings ?? [], r);
    return r;
  }

  /**
   * The receipt PDF. `paid_minor` is deliberately "paid AS AT THIS RECEIPT", not "paid
   * today" — a receipt printed six months later must still show the balance it showed
   * on the day, or it is not a receipt, it is a report.
   */
  async pdf(id: number, scope: ResolvedScope): Promise<{ buffer: Buffer; filename: string }> {
    const r = await this.get(id, scope);
    // 12 Nov 2026 — a published Fee Receipt builder template for this branch / vertical / course wins
    const built = await this.docTemplates?.builderPdf?.('fee_receipt', id);
    if (built) return { buffer: built, filename: `${String(r.receipt_no).replace(/[^A-Za-z0-9._-]/g, '_')}.pdf` };
    const lh: Letterhead = {
      org_name: r.org_name, org_gst: r.org_gst, vertical_name: r.vertical_name,
      branch_name: r.branch_name, branch_address: r.branch_address,
      branch_phone: r.branch_phone, branch_email: r.branch_email,
    };
    lh.tpl = this.docTemplates ? await this.docTemplates.overridesFor('fee_receipt') : null;
    const out = {
      buffer: receiptPdf({
        receipt_no: r.receipt_no, received_at: r.received_at,
        amount_minor: Number(r.amount_minor), mode: r.mode, reference: r.reference, note: r.note,
        student_name: r.student_name, student_phone: r.student_phone,
        enrolment_no: r.enrolment_no, course_name: r.course_name,
        net_fee_minor: Number(r.net_fee_minor),
        paid_minor: Number(r.paid_minor),
        balance_minor: Number(r.net_fee_minor) - Number(r.paid_minor),
        received_by_name: r.received_by_name,
      }, lh),
      filename: `${String(r.receipt_no).replace(/[^A-Za-z0-9._-]/g, '_')}.pdf`,
    };
    await this.pdfAssets?.persist('receipt', id, r.receipt_no ? String(r.receipt_no) : null, out.buffer);
    return out;
  }

  /* ----------------------------------------------------------------- writes */

  /**
   * COLLECT. The whole thing is one transaction with the enrolment row LOCKED, so the
   * over-collection check cannot be raced. Everything else here is refusing bad input
   * with a sentence a front-desk clerk can act on.
   */
  async collect(dto: any, me: { id: number }, scope: ResolvedScope, opts: CollectOptions = {}) {
    const enrolmentId = Number(dto?.enrolment_id);
    if (!enrolmentId) throw new BadRequestException('Choose the enrolment this payment is against.');

    let amount_minor: number;
    try {
      amount_minor = dto?.amount_minor !== undefined && dto?.amount_minor !== null
        ? Math.trunc(Number(dto.amount_minor))
        : rupeesToMinor(dto?.amount);
    } catch (e) { throw new BadRequestException(`Amount: ${(e as Error).message}`); }
    if (!Number.isFinite(amount_minor) || amount_minor <= 0) throw new BadRequestException('The amount must be more than zero.');

    const mode = String(dto?.mode ?? '');
    if (!(PAYMENT_MODES as readonly string[]).includes(mode)) {
      throw new BadRequestException(`Choose a payment mode: ${PAYMENT_MODES.map((m) => MODE_LABELS[m]).join(', ')}.`);
    }
    const reference = dto?.reference ? String(dto.reference).trim().slice(0, 64) : null;
    if (REFERENCE_REQUIRED.includes(mode) && !reference) {
      throw new BadRequestException(`A ${MODE_LABELS[mode]} payment needs a reference (UTR / cheque number) — without it the receipt cannot be reconciled.`);
    }
    // ONLINE gateway capture (Razorpay) is Phase-3 Batch-3. A HUMAN posting to /fees/collect
    // may NOT stamp gateway refs by hand — those are set ONLY by the verified webhook path
    // (opts.allowGateway), so a receipt that claims "Razorpay" really came from Razorpay.
    if (!opts.allowGateway && (dto?.gateway || dto?.gateway_payment_id)) {
      throw new BadRequestException('Online payment capture (Razorpay) is recorded automatically by the payment webhook — it cannot be entered by hand here. Record a manual online transfer with its UTR reference instead.');
    }
    // FB-2026-038 (re-opened) — WHICH of the two things this enrolment owes is being paid. Absent
    // means the course fee, which is what every receipt before migration 146 was.
    let purpose: ReceiptPurpose;
    try { purpose = purposeOf(dto?.purpose); }
    catch (e) { throw new BadRequestException((e as Error).message); }
    const receivedAt = receivedAtOf(dto?.received_at, new Date());

    // scope-check the enrolment BEFORE we lock anything. The webhook capture path
    // (opts.system) is TRUSTED — it already resolved the enrolment from the payment row it
    // created — so it is not bound by an HTTP caller's record scope.
    const eParams: unknown[] = [enrolmentId];
    const ew = opts.system ? '1=1' : this.resolver.buildScopeWhere(scope, {
      owner: 'e.counsellor_id', team: 'e.team_id', branch: 'e.branch_id',
      vertical: 'e.vertical_id', pipeline: 'e.pipeline_id', campaign: 'e.campaign_id',
    }, eParams);
    const pre = await this.db.one<any>(
      `SELECT e.id, e.status, e.enrolment_no FROM enrolment e
        WHERE e.id = $1::bigint AND e.deleted_at IS NULL AND ${ew}`,
      eParams,
    );
    if (!pre) throw new NotFoundException('Enrolment not found (or outside your access)');
    if (pre.status !== 'active') {
      throw new BadRequestException(
        pre.status === 'pending_approval'
          ? `${pre.enrolment_no} is still waiting for approval — money cannot be collected against an unapproved enrolment.`
          : `${pre.enrolment_no} is ${pre.status}; money cannot be collected against it.`,
      );
    }
    const orgId = await this.orgId();

    const out = await this.db.tx(async (c) => {
      // THE LOCK. Everything after this is serialised per enrolment.
      const lk = await c.query<any>(
        `SELECT e.id, e.enrolment_no, e.net_fee_minor, COALESCE(e.exam_fee_minor, 0) AS exam_fee_minor,
                e.branch_id, e.vertical_id, e.lead_id, e.status,
                COALESCE((SELECT sum(fr.amount_minor) FROM fee_receipt fr
                           WHERE fr.enrolment_id = e.id AND fr.deleted_at IS NULL), 0) AS paid_minor,
                -- FB-2026-038 (re-opened) — the two heads are capped separately, so each one's
                -- receipts are summed separately, inside the same lock.
                COALESCE((SELECT sum(fr.amount_minor) FROM fee_receipt fr
                           WHERE fr.enrolment_id = e.id AND fr.deleted_at IS NULL
                             AND fr.purpose = 'course_fee'), 0) AS paid_course_minor,
                COALESCE((SELECT sum(fr.amount_minor) FROM fee_receipt fr
                           WHERE fr.enrolment_id = e.id AND fr.deleted_at IS NULL
                             AND fr.purpose = 'exam_fee'), 0) AS paid_exam_minor
           FROM enrolment e WHERE e.id = $1::bigint FOR UPDATE`,
        [enrolmentId],
      );
      const e = lk.rows[0];
      if (!e) throw new NotFoundException('Enrolment not found');

      const paid = Number(e.paid_minor);
      const net = Number(e.net_fee_minor);
      const exam = Number(e.exam_fee_minor ?? 0);
      const fees = {
        net_minor: net,
        exam_minor: exam,
        // a row that predates the split (and the unit tests' scripted enrolment) reports one
        // total: all of it was the course fee, because that is all there was.
        paid_course_minor: Number(e.paid_course_minor ?? paid),
        paid_exam_minor: Number(e.paid_exam_minor ?? 0),
      };
      const room = roomFor(purpose, fees);
      const examRoom = Math.max(0, exam - fees.paid_exam_minor);
      // OVER-COLLECTION — refused. Taking more than is owed creates a refund liability
      // and Phase 1 has no refund machinery (Phase 3 does). Better to refuse at the desk.
      // FB-2026-038 (re-opened): refused PER HEAD — the course fee cannot swallow exam money, and
      // the exam fee stays collectable after the course fee is settled (it could not be, before).
      if (amount_minor > room.room_minor) {
        if (purpose === 'exam_fee') {
          throw new BadRequestException(
            room.owed_minor <= 0
              ? `${e.enrolment_no} has no exam fee, so there is nothing to collect under Exam fee.`
              : room.room_minor <= 0
                ? `The exam fee on ${e.enrolment_no} is already paid in full (${formatINR(room.owed_minor)}).`
                : `That is more than the exam fee outstanding. Exam fee ${formatINR(room.owed_minor)}, already paid ${formatINR(room.paid_minor)}, outstanding ${formatINR(room.room_minor)}. Collect ${formatINR(room.room_minor)} or less.`,
          );
        }
        throw new BadRequestException(
          room.room_minor <= 0
            ? examRoom > 0
              ? `The course fee on ${e.enrolment_no} is already paid in full (${formatINR(net)}). What is still outstanding is the exam fee, ${formatINR(examRoom)} — choose 'Exam fee' to collect that.`
              : `${e.enrolment_no} is already paid in full (${formatINR(net)}). Nothing is outstanding.`
            : `That is more than the outstanding balance. Net fee ${formatINR(net)}, already paid ${formatINR(room.paid_minor)}, outstanding ${formatINR(room.room_minor)}. Collect ${formatINR(room.room_minor)} or less.`,
        );
      }
      // the whole enrolment's balance — net + exam - everything received - this payment. The same
      // arithmetic every screen's Due uses, so the toast cannot disagree with the list behind it.
      const balance = net + exam - paid;

      const receiptNo = await this.numbering.allocate(
        'receipt', { branch_id: Number(e.branch_id), vertical_id: Number(e.vertical_id) }, c,
      );
      const r = await c.query<{ id: string }>(
        `INSERT INTO fee_receipt (org_id, receipt_no, enrolment_id, lead_id, branch_id, vertical_id,
                                  amount_minor, mode, reference, received_at, received_by, note,
                                  gateway, gateway_order_id, gateway_payment_id, purpose)
         VALUES ($1::bigint, $2::varchar, $3::bigint, $4::bigint, $5::bigint, $6::bigint,
                 $7::bigint, $8::varchar, $9, $10::timestamptz, $11::bigint, $12,
                 $13, $14, $15, $16::varchar)
         RETURNING id`,
        [orgId, receiptNo, enrolmentId, e.lead_id, e.branch_id, e.vertical_id,
          amount_minor, mode, reference, receivedAt.toISOString(), me.id, dto?.note ?? null,
          opts.allowGateway ? (dto?.gateway ?? null) : null,
          opts.allowGateway ? (dto?.gateway_order_id ?? null) : null,
          opts.allowGateway ? (dto?.gateway_payment_id ?? null) : null,
          purpose],
      );
      await c.query(
        `INSERT INTO lead_activity (lead_id, org_id, branch_id, type, note, actor_id)
         SELECT l.id, l.org_id, l.branch_id, 'note', $2, $3::bigint
           FROM lead l WHERE l.id = $1::bigint`,
        [e.lead_id, `${PURPOSE_LABELS[purpose]} received ${formatINR(amount_minor)} (${MODE_LABELS[mode]}) — receipt ${receiptNo}`, me.id],
      );
      // Phase 3: apply this receipt to the enrolment's installment schedule (oldest-due
      // first, or a chosen installment). A no-op when there is no active plan.
      // FB-2026-038 (re-opened) — an EXAM-fee receipt is never applied: the plan splits the COURSE
      // fee, so crediting it with exam money marked an instalment paid that nobody had paid.
      if (this.plans && !skipsInstallments(purpose)) {
        await this.plans.applyReceipt(c, Number(r.rows[0].id), enrolmentId, amount_minor, dto?.installment_id ? Number(dto.installment_id) : null);
      }
      return {
        id: Number(r.rows[0].id), receipt_no: receiptNo,
        purpose,
        lead_id: Number(e.lead_id),
        vertical_id: Number(e.vertical_id),
        enrolment_no: e.enrolment_no,
        amount_minor,
        paid_minor: paid + amount_minor,
        balance_minor: balance - amount_minor,
        fully_paid: balance - amount_minor === 0,
      };
    });
    // Notification Events (best-effort, post-commit, never throws into the money path).
    // A fee collection = a receipt AND a successful payment; a receipt whose balance hits
    // zero also completes the fee. Each mapped+enabled template renders with ₹ merge fields.
    if (this.notifEvents) {
      const evVars = {
        amount: formatINR(out.amount_minor),
        balance: formatINR(out.balance_minor),
        receipt_no: out.receipt_no,
        enrolment_no: out.enrolment_no,
      };
      await this.notifEvents.safeFire('receipt_generated', {
        lead_id: out.lead_id, vertical_id: out.vertical_id, dedupe: `receipt:${out.id}`, vars: evVars,
      });
      await this.notifEvents.safeFire('payment_successful', {
        lead_id: out.lead_id, vertical_id: out.vertical_id, dedupe: `receipt:${out.id}`, vars: evVars,
      });
      if (out.fully_paid) {
        await this.notifEvents.safeFire('fee_fully_paid', {
          lead_id: out.lead_id, vertical_id: out.vertical_id, dedupe: `fullpaid:${enrolmentId}`, vars: evVars,
        });
      }
    }
    // client 11 Nov 2026 — staff Notification Settings: "Fee Receipt → Payment received"
    await staffEvents()?.emitEnrolment('payment_received', enrolmentId, {
      actor_id: me.id, title: `Payment received — ${formatINR(out.amount_minor)}`,
      what: `${out.receipt_no} · balance ${formatINR(out.balance_minor)}`,
    });
    return out;
  }

  /**
   * UPDATE (correct) a recorded payment — the clerk typed the wrong AMOUNT / MODE / REFERENCE
   * / DATE. This is NOT a refund (no money moves); it RE-STATES one receipt and re-computes the
   * installment allocation it backs, so the schedule + enrolment balance stay exact. Every
   * change is written to audit_log (before → after), so a corrected receipt is never a silent edit.
   *
   * The over-collection guard still holds: THIS receipt is first reversed out of the enrolment's
   * paid total, so the new amount is checked against the balance WITHOUT it — a ₹1,000 receipt
   * can be raised to the full outstanding, but never beyond it. Permission-gated at the
   * controller (`fee.collect`) and scope-enforced (the initial `get` 404s outside your access).
   */
  async update(id: number, dto: any, me: { id: number }, scope: ResolvedScope) {
    const existing = await this.get(id, scope); // scope-enforced; 404 outside access
    if (existing.gateway || existing.gateway_payment_id) {
      throw new BadRequestException('A gateway-captured (Razorpay) payment cannot be edited by hand.');
    }
    // client 4 Sep — "After any payment is posted, staff should not directly edit or delete it.
    // Use Reverse Payment with a reason and approval." The MONEY facts (amount, mode, date) are
    // fixed once posted; only the reference and note can still be corrected here.
    {
      const wantAmt = dto?.amount_minor != null ? Math.trunc(Number(dto.amount_minor))
        : (dto?.amount != null && String(dto.amount).trim() !== '' ? Math.round(Number(dto.amount) * 100) : Number(existing.amount_minor));
      const wantMode = dto?.mode != null ? String(dto.mode) : existing.mode;
      const wantDay = dto?.received_at ? (toDateString(dto.received_at) ?? null) : null;
      const haveDay = new Date(existing.received_at).toISOString().slice(0, 10);
      if (wantAmt !== Number(existing.amount_minor) || wantMode !== existing.mode || (wantDay && wantDay !== haveDay)) {
        throw new BadRequestException('A posted payment\'s amount, mode or date cannot be edited. Use "Reverse payment" with a reason, then record the correct payment.');
      }
    }

    let amount_minor: number;
    try {
      amount_minor = dto?.amount_minor !== undefined && dto?.amount_minor !== null
        ? Math.trunc(Number(dto.amount_minor))
        : rupeesToMinor(dto?.amount);
    } catch (e) { throw new BadRequestException(`Amount: ${(e as Error).message}`); }
    if (!Number.isFinite(amount_minor) || amount_minor <= 0) throw new BadRequestException('The amount must be more than zero.');

    const mode = String(dto?.mode ?? existing.mode);
    if (!(PAYMENT_MODES as readonly string[]).includes(mode)) {
      throw new BadRequestException(`Choose a payment mode: ${PAYMENT_MODES.map((m) => MODE_LABELS[m]).join(', ')}.`);
    }
    const reference = dto?.reference !== undefined
      ? (dto.reference ? String(dto.reference).trim().slice(0, 64) : null)
      : (existing.reference ?? null);
    if (REFERENCE_REQUIRED.includes(mode) && !reference) {
      throw new BadRequestException(`A ${MODE_LABELS[mode]} payment needs a reference (UTR / cheque number) — without it the receipt cannot be reconciled.`);
    }
    if (dto?.gateway || dto?.gateway_payment_id) {
      throw new BadRequestException('Online payment capture (Razorpay) is recorded automatically by the payment webhook — it cannot be entered by hand here.');
    }
    const receivedAt = receivedAtOf(dto?.received_at, new Date(existing.received_at));
    const note = dto?.note !== undefined ? (dto.note ?? null) : (existing.note ?? null);

    const orgId = await this.orgId();
    const enrolmentId = Number(existing.enrolment_id);
    const before = {
      amount_minor: Number(existing.amount_minor), mode: existing.mode,
      reference: existing.reference ?? null, received_at: existing.received_at, note: existing.note ?? null,
    };

    const out = await this.db.tx(async (c) => {
      // LOCK the enrolment — the balance check must serialise with concurrent collects.
      const lk = await c.query<any>(
        `SELECT e.id, e.enrolment_no, e.net_fee_minor, e.lead_id,
                COALESCE((SELECT sum(fr.amount_minor) FROM fee_receipt fr
                           WHERE fr.enrolment_id = e.id AND fr.deleted_at IS NULL), 0) AS paid_minor
           FROM enrolment e WHERE e.id = $1::bigint FOR UPDATE`,
        [enrolmentId],
      );
      const e = lk.rows[0];
      if (!e) throw new NotFoundException('Enrolment not found');
      const net = Number(e.net_fee_minor);
      const paidWithout = Number(e.paid_minor) - Number(existing.amount_minor); // exclude THIS receipt
      const availBalance = net - paidWithout;
      if (amount_minor > availBalance) {
        throw new BadRequestException(
          `That is more than the outstanding balance. Net fee ${formatINR(net)}, paid excluding this receipt ${formatINR(paidWithout)}, room ${formatINR(availBalance)}. Enter ${formatINR(availBalance)} or less.`,
        );
      }
      // reverse this receipt's installment allocations, RE-STATE the receipt, then re-apply.
      if (this.plans) await this.plans.reverseReceipt(c, id);
      await c.query(
        `UPDATE fee_receipt SET amount_minor = $2::bigint, mode = $3::varchar, reference = $4,
                received_at = $5::timestamptz, note = $6 WHERE id = $1::bigint`,
        [id, amount_minor, mode, reference, receivedAt.toISOString(), note],
      );
      if (this.plans) await this.plans.applyReceipt(c, id, enrolmentId, amount_minor, dto?.installment_id ? Number(dto.installment_id) : null);
      // AUDIT — old → new (append-only, inside the same tx so it commits with the correction).
      const after = { amount_minor, mode, reference, received_at: receivedAt.toISOString(), note };
      await c.query(
        `INSERT INTO audit_log (org_id, actor_id, entity_type, entity_id, action, before, after)
         VALUES ($1, $2, 'fee_receipt', $3::bigint, 'update', $4, $5)`,
        [orgId, me.id, id, JSON.stringify(before), JSON.stringify(after)],
      );
      await c.query(
        `INSERT INTO lead_activity (lead_id, org_id, branch_id, type, note, actor_id)
         SELECT l.id, l.org_id, l.branch_id, 'note', $2, $3::bigint FROM lead l WHERE l.id = $1::bigint`,
        [Number(e.lead_id), `Receipt ${existing.receipt_no} corrected: ${formatINR(before.amount_minor)} → ${formatINR(amount_minor)} (${MODE_LABELS[mode]})`, me.id],
      );
      const newPaid = paidWithout + amount_minor;
      return {
        id, receipt_no: existing.receipt_no, enrolment_id: enrolmentId,
        amount_minor, paid_minor: newPaid, balance_minor: net - newPaid, fully_paid: net - newPaid === 0,
      };
    });
    return out;
  }

  /**
   * DELETE a receipt. Soft-deleted like everything else, so it lands in Deleted Items and
   * the money is recoverable. NOT a refund — a refund moves money and is Phase 3; this is
   * "the clerk typed the wrong figure".
   */
  async remove(id: number, me: { id: number }, scope: ResolvedScope) {
    // client 4 Sep — a POSTED payment is never deleted; it is REVERSED with a reason (and an
    // approval when the requester is not a finance approver), so the audit trail stays whole.
    void me; void scope;
    throw new BadRequestException('A posted payment cannot be deleted. Use "Reverse payment" with a reason — the receipt stays on record, marked reversed.');
  }

  /** Does the user hold `key` through any active role assignment? (finance approver check) */
  async userCan(userId: number, key: string): Promise<boolean> {
    const r = await this.db.one(
      `SELECT 1 AS ok FROM user_assignment ua
         JOIN role_permission rp ON rp.role_id = ua.role_id
         JOIN permission p ON p.id = rp.permission_id
        WHERE ua.user_id = $1::bigint AND ua.is_active AND p.key = $2 LIMIT 1`, [userId, key]);
    return !!r;
  }

  /**
   * REVERSE PAYMENT (client 4 Sep). Step 1 — anyone who collects fees can REQUEST a reversal with
   * a reason; the receipt keeps counting as money until a finance approver acts. A caller who
   * holds `fee.reverse` reverses it outright (controller passes `canApprove`).
   */
  async requestReversal(id: number, dto: any, me: { id: number }, scope: ResolvedScope, canApprove: boolean) {
    const r = await this.get(id, scope);                 // scope-enforced 404
    const reason = String(dto?.reason ?? '').trim();
    if (reason.length < 3) throw new BadRequestException('Give a reason for reversing this payment.');
    if (r.gateway || r.gateway_payment_id) throw new BadRequestException('An online (Razorpay) payment is reversed by a refund, not by hand.');
    if (r.reversal_status === 'requested' && !canApprove) throw new BadRequestException('A reversal is already waiting for approval on this receipt.');
    if (canApprove) return this.reverseNow(id, r, reason, me);
    await this.db.query(
      `UPDATE fee_receipt SET reversal_status = 'requested', reversal_reason = $2, reversal_requested_by = $3::bigint,
              reversal_requested_at = now() WHERE id = $1::bigint`, [id, reason.slice(0, 1000), me.id]);
    await this.db.query(
      `INSERT INTO audit_log (org_id, actor_id, entity_type, entity_id, action, before, after)
       VALUES ($1, $2, 'fee_receipt', $3::bigint, 'update', $4, $5)`,
      [await this.orgId(), me.id, id, JSON.stringify({ reversal_status: r.reversal_status ?? null }), JSON.stringify({ reversal_status: 'requested', reason })]);
    return { id, receipt_no: r.receipt_no, reversal_status: 'requested', message: 'Reversal requested — a finance approver will review it.' };
  }

  /** Step 2 — a finance approver (`fee.reverse`) approves a requested reversal. */
  async approveReversal(id: number, me: { id: number }, scope: ResolvedScope) {
    const r = await this.get(id, scope);
    if (r.reversal_status !== 'requested') throw new BadRequestException('There is no reversal request on this receipt.');
    return this.reverseNow(id, r, r.reversal_reason ?? 'Approved reversal', me);
  }

  /** A finance approver declines a requested reversal; the payment stands. */
  async rejectReversal(id: number, dto: any, me: { id: number }, scope: ResolvedScope) {
    const r = await this.get(id, scope);
    if (r.reversal_status !== 'requested') throw new BadRequestException('There is no reversal request on this receipt.');
    await this.db.query(`UPDATE fee_receipt SET reversal_status = 'rejected' WHERE id = $1::bigint`, [id]);
    await this.db.query(
      `INSERT INTO audit_log (org_id, actor_id, entity_type, entity_id, action, before, after)
       VALUES ($1, $2, 'fee_receipt', $3::bigint, 'update', $4, $5)`,
      [await this.orgId(), me.id, id, JSON.stringify({ reversal_status: 'requested' }), JSON.stringify({ reversal_status: 'rejected', remarks: dto?.remarks ?? null })]);
    return { id, reversal_status: 'rejected' };
  }

  /** The reversal itself: the receipt stops counting as money (deleted_at, so every paid total
   *  and the installment allocations unwind exactly as before), but keeps its row and number,
   *  marked reversed with who / when / why. Audited and noted on the lead. */
  private async reverseNow(id: number, r: any, reason: string, me: { id: number }) {
    await this.db.tx(async (c) => {
      await c.query(
        `UPDATE fee_receipt SET deleted_at = now(), deleted_by = $2::bigint, reversal_status = 'reversed',
                reversal_reason = $3, reversed_by = $2::bigint, reversed_at = now(),
                reversal_requested_by = COALESCE(reversal_requested_by, $2::bigint),
                reversal_requested_at = COALESCE(reversal_requested_at, now())
          WHERE id = $1::bigint`, [id, me.id, reason.slice(0, 1000)]);
      if (this.plans) await this.plans.reverseReceipt(c, id);
      await c.query(
        `INSERT INTO audit_log (org_id, actor_id, entity_type, entity_id, action, before, after)
         VALUES ($1, $2, 'fee_receipt', $3::bigint, 'update', $4, $5)`,
        [Number(r.org_id), me.id, id, JSON.stringify({ amount_minor: Number(r.amount_minor), mode: r.mode, reversal_status: r.reversal_status ?? null }),
          JSON.stringify({ reversal_status: 'reversed', reason })]);
      if (r.lead_id) {
        await c.query(
          `INSERT INTO lead_activity (lead_id, org_id, branch_id, type, note, actor_id)
           SELECT l.id, l.org_id, l.branch_id, 'note', $2, $3::bigint FROM lead l WHERE l.id = $1::bigint`,
          [r.lead_id, `Payment reversed: receipt ${r.receipt_no} (${formatINR(Number(r.amount_minor))}) — ${reason}`, me.id]);
      }
    });
    return { id, receipt_no: r.receipt_no, reversal_status: 'reversed' };
  }

  /* ------------------------------------------------------ receipt actions (dev/116) */

  /**
   * EMAIL the receipt PDF to the student (per-vertical SMTP). DEGRADES CLEANLY: with no SMTP
   * configured the send lands as a not_configured/failed row in the send log and this returns
   * `{ configured:false }` — it NEVER throws. Permission-gated (fee.read) + scope-enforced (get()).
   */
  async emailReceipt(id: number, me: { id: number }, scope: ResolvedScope) {
    const r = await this.get(id, scope); // scope-enforced 404
    if (!this.messaging) return { ok: false, skipped: 'messaging_unavailable', message: 'Messaging is not available.' };
    const to = r.student_email ? String(r.student_email).trim() : '';
    if (!to) return { ok: false, skipped: 'no_email', message: 'The student has no email address on file.' };
    let pdf: { buffer: Buffer; filename: string } | null = null;
    try { pdf = await this.pdf(id, scope); } catch { pdf = null; }
    const amount = formatINR(Number(r.amount_minor));
    const subject = `Fee receipt ${r.receipt_no} — ${r.enrolment_no}`;
    const body = `<p>Dear ${r.student_name},</p><p>Please find attached your fee receipt <b>${r.receipt_no}</b> for ${amount}`
      + `${r.course_name ? ` (${r.course_name})` : ''}. Thank you.</p>`;
    const res = await this.messaging.sendNow({
      channel: 'email', to, subject, body,
      lead_id: r.lead_id ? Number(r.lead_id) : null,
      vertical_id: Number(r.vertical_id), branch_id: Number(r.branch_id), actor_id: me.id,
      attachments: pdf ? [{ filename: pdf.filename, content: pdf.buffer, contentType: 'application/pdf' }] : [],
    });
    const configured = res.status === 'sent';
    return { ok: true, status: res.status, configured, not_configured: !configured, message: res.reason ?? null, message_log_id: res.id };
  }

  /** WhatsApp the receipt summary to the student. DEGRADES CLEANLY (see emailReceipt). */
  async whatsappReceipt(id: number, me: { id: number }, scope: ResolvedScope) {
    const r = await this.get(id, scope);
    if (!this.messaging) return { ok: false, skipped: 'messaging_unavailable', message: 'Messaging is not available.' };
    const to = r.student_phone ? String(r.student_phone).trim() : '';
    if (!to) return { ok: false, skipped: 'no_phone', message: 'The student has no phone number on file.' };
    const amount = formatINR(Number(r.amount_minor));
    const body = `Dear ${r.student_name}, we have received your fee payment of ${amount} — receipt ${r.receipt_no} (${r.enrolment_no}). Thank you.`;
    const res = await this.messaging.sendNow({
      channel: 'whatsapp', to, body,
      lead_id: r.lead_id ? Number(r.lead_id) : null,
      vertical_id: Number(r.vertical_id), branch_id: Number(r.branch_id), actor_id: me.id,
    });
    const configured = res.status === 'sent';
    return { ok: true, status: res.status, configured, not_configured: !configured, message: res.reason ?? null, message_log_id: res.id };
  }

  /**
   * SEND FOR APPROVAL — route the receipt into the reusable content-approval workflow
   * (docs/dev/67), setting it `pending_approval`. An authorized approver (enrolment.approve —
   * Academic Admin / Finance / Org / Super) then approves or rejects. Scope-enforced (get()).
   */
  async submitApproval(id: number, me: { id: number }, scope: ResolvedScope) {
    const r = await this.get(id, scope);
    if (!this.approvals) throw new BadRequestException('The approval workflow is not available.');
    const row = await this.approvals.submit('fee_receipt', id, { id: me.id });
    await this.db.query(
      `INSERT INTO lead_activity (lead_id, org_id, branch_id, type, note, actor_id)
       SELECT l.id, l.org_id, l.branch_id, 'note', $2, $3::bigint FROM lead l WHERE l.id = $1::bigint`,
      [r.lead_id, `Receipt ${r.receipt_no} sent for approval`, me.id],
    );
    return { id, workflow_status: row.workflow_status };
  }

  /** APPROVE a receipt pending approval (authorized approver). Scope-enforced. */
  async approveReceipt(id: number, me: { id: number }, scope: ResolvedScope) {
    const r = await this.get(id, scope);
    if (!this.approvals) throw new BadRequestException('The approval workflow is not available.');
    const row = await this.approvals.approve('fee_receipt', id, { id: me.id });
    await this.db.query(
      `INSERT INTO lead_activity (lead_id, org_id, branch_id, type, note, actor_id)
       SELECT l.id, l.org_id, l.branch_id, 'note', $2, $3::bigint FROM lead l WHERE l.id = $1::bigint`,
      [r.lead_id, `Receipt ${r.receipt_no} approved`, me.id],
    );
    return { id, workflow_status: row.workflow_status };
  }

  /** REJECT (send back) a receipt pending approval, with remarks. Scope-enforced. */
  async rejectReceipt(id: number, dto: any, me: { id: number }, scope: ResolvedScope) {
    const r = await this.get(id, scope);
    if (!this.approvals) throw new BadRequestException('The approval workflow is not available.');
    const row = await this.approvals.reject('fee_receipt', id, { id: me.id }, dto?.remarks);
    await this.db.query(
      `INSERT INTO lead_activity (lead_id, org_id, branch_id, type, note, actor_id)
       SELECT l.id, l.org_id, l.branch_id, 'note', $2, $3::bigint FROM lead l WHERE l.id = $1::bigint`,
      [r.lead_id, `Receipt ${r.receipt_no} approval sent back: ${String(dto?.remarks ?? '').slice(0, 200)}`, me.id],
    );
    return { id, workflow_status: row.workflow_status };
  }
}
