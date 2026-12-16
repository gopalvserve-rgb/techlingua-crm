import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnApplicationBootstrap } from '@nestjs/common';
import { staffEvents } from '../notifications/staff-events.service';
import { trainingMode } from '../common/training-mode';
import { DatabaseService } from '../database/database.service';
import { ScopeResolverService } from '../rbac/scope-resolver.service';
import { ResolvedScope, ScopeColumnMap } from '../rbac/rbac.types';
import { NumberingService } from '../numbering/numbering.service';
import { rupeesToMinor } from '../common/money.util';
import { ApprovalService, requiredSteps } from './approval.service';
import { requireDateString, assertDateRange } from '../common/date.util';
import { FinanceSettingsService } from '../finance/finance-settings.service';
import { installmentCountSql } from '../paymentplans/schedule.util';
import { DiscountMasterService, approverRolesOf } from '../finance/discount-master.service';
import { RbacDataService } from '../rbac/rbac-data.service';
import { PlanService, recordPlanHistory } from '../paymentplans/plan.service';
import { resolveCustomCourse } from '../courses/custom-course';
import { StudentService } from '../students/student.service';
import { stageOrdinal } from './admission-journey.util';
import { computeEnrolmentDiscount, EnrolmentDiscountType } from './discount.util';
import { DiscountScope, MasterLevel, ResolvedLevel, resolveLevels, sumLevelDiscounts, sumLevelExamFees, sumLevelFees } from './level.util';

/**
 * OVER-CAP DISCOUNT APPROVAL (dev/103) — the applied discount vs the requested discount.
 *   status 'none'     — within cap (or no cap): the full requested discount is applied.
 *   status 'pending'  — over cap by a counsellor: only UP TO THE CAP is applied now; the
 *                       excess is held until an authorized user (discount.approve) approves.
 *   status 'approved' — the full requested discount is applied (inline by an authorized user,
 *                       or after an approval decision).
 *   status 'rejected' — the over-cap request was declined; the discount stays at the cap.
 */
export type DiscountApprovalStatus = 'none' | 'pending' | 'approved' | 'rejected';
/** The discount actually applied given the request, the cap and where the request stands. */
export function appliedDiscountMinor(status: DiscountApprovalStatus, requestedMinor: number, capMinor: number | null): number {
  if ((status === 'pending' || status === 'rejected') && capMinor != null) return Math.min(requestedMinor, capMinor);
  return requestedMinor;
}

/**
 * ENROLMENT — the SALE CLOSURE record. "Sale closure = enrolment" (§5).
 *
 * =============================================================================
 * THE SEAMS — read these before extending anything here
 * =============================================================================
 * PHASE 2 (student profile & academics): `enrolment.student_profile_id` is the seam.
 *   Phase 2 creates `student_profile` and POINTS THIS COLUMN AT IT. The enrolment is
 *   not re-created, not copied and not migrated: it already carries everything Phase 2
 *   needs about the sale (course, fee, discount, plan intent, start date, branch,
 *   vertical, counsellor, and the lead it came from). `batch_id` is the same seam for
 *   batches. NOTHING in Phase 1 writes either column and no screen shows them — an
 *   empty column is a seam; a half-populated one is a migration nobody planned.
 *
 * PHASE 3 (accounts): `payment_plan` + `first_payment_minor` are INTENT — what was
 *   agreed at the desk. Phase 3 turns them into an installment SCHEDULE with dues,
 *   ageing and reminders. We deliberately generate NO schedule now: a half-built
 *   schedule that nothing maintains is worse than none, and the client would build
 *   process around it. `quotation_id` is the link Phase 3 raises the GST invoice from.
 *
 * A LEAD ENROLS ONCE — enforced by the partial UNIQUE index `uq_enrolment_lead`, not by
 * a check-then-insert. Double-clicking "Enrol" cannot create two admissions (and two
 * revenue rows in the client's month). A cancelled/rejected enrolment frees the lead.
 *
 * WINNING THE LEAD: closing a sale moves the lead to its pipeline's WON stage — because
 * "sale closure = enrolment" means the two cannot disagree. If the pipeline has no won
 * stage the enrolment still happens (a stage taxonomy is not allowed to block revenue).
 */

export const ENROLMENT_SCOPE_COLS: ScopeColumnMap = {
  owner: 'e.counsellor_id', team: 'e.team_id', branch: 'e.branch_id',
  vertical: 'e.vertical_id', pipeline: 'e.pipeline_id', campaign: 'e.campaign_id',
};

export const PAYMENT_PLANS = ['full', 'emi_3', 'emi_6', 'custom'] as const;
// FB-2026-039 — "this is not EMI, it has to be instalment": the fee-plan intent is offered to
// the UI in the same words the live plan's plan_label uses, so no screen says EMI.
export const PLAN_LABELS: Record<string, string> = {
  full: 'Full payment', emi_3: '3 instalments', emi_6: '6 instalments', custom: 'Custom',
};

@Injectable()
export class EnrolmentService implements OnApplicationBootstrap {
  private readonly log = new Logger('EnrolmentService');
  constructor(
    private readonly db: DatabaseService,
    private readonly resolver: ScopeResolverService,
    private readonly numbering: NumberingService,
    private readonly approvals: ApprovalService,
    private readonly finance?: FinanceSettingsService,
    private readonly discountMaster?: DiscountMasterService,
    private readonly rbac?: RbacDataService,
    private readonly plans?: PlanService,
    /** client 31 Oct (14): an approved sale becomes a student in Student Management. */
    private readonly students?: StudentService,
  ) {}

  /**
   * STUDENT FROM A CLOSED SALE (client 31 Oct, point 14). Convert to Student made a student; a sale
   * closed on Sale Closure did not, so it never reached Student Management. An enrolment that is
   * ACTIVE (closed with no approval, or approved) now gets its student: the lead's existing student
   * is linked, else one is created exactly as Convert to Student does. A student held at
   * "Pending approval" (point 15) becomes Active here. Best-effort: the sale itself stands.
   */
  async ensureStudent(enrolmentId: number, actorId: number): Promise<number | null> {
    try {
      const e = await this.db.one<any>(
        `SELECT id, lead_id, student_profile_id, status, branch_id, vertical_id FROM enrolment WHERE id = $1::bigint AND deleted_at IS NULL`, [enrolmentId]);
      if (!e || e.status !== 'active') return null;
      let sid = e.student_profile_id ? Number(e.student_profile_id) : null;
      if (!sid && e.lead_id && this.students) {
        const ALL: ResolvedScope = { permissionKey: 'student.create', allowed: true, all: true, filters: [], allowedFields: null, deniedFields: [] };
        const st: any = await this.students.convert({ lead_id: Number(e.lead_id) }, { id: actorId }, ALL);
        sid = st?.id != null ? Number(st.id) : null;
        if (sid) {
          await this.db.query(
            `UPDATE enrolment SET student_profile_id = $2::bigint, updated_at = now() WHERE id = $1::bigint AND student_profile_id IS NULL`,
            [enrolmentId, sid]);
        }
      }
      if (sid) {
        await this.db.query(`UPDATE student SET status = 'active', updated_at = now() WHERE id = $1::bigint AND status = 'pending_approval'`, [sid]);
        // the Roll Number for this enrolment's vertical, as Convert to Student mints it
        if (e.vertical_id && this.students) {
          await this.students.ensureRollNumber(sid, e.branch_id != null ? Number(e.branch_id) : null, Number(e.vertical_id), actorId);
        }
      }
      return sid;
    } catch (err) {
      this.log.warn(`enrolment ${enrolmentId}: student not created - ${(err as Error).message}`);
      return null;
    }
  }

  /** Sales closed before point 14 was fixed: give each active, student-less enrolment its student. */
  async backfillStudents(): Promise<number> {
    const rows = await this.db.query<{ id: string; created_by: string | null }>(
      `SELECT e.id, e.created_by FROM enrolment e
        WHERE e.deleted_at IS NULL AND e.status = 'active'
          AND ((e.student_profile_id IS NULL AND e.lead_id IS NOT NULL)
               OR (e.student_profile_id IS NOT NULL AND NOT EXISTS (
                     SELECT 1 FROM student_vertical_id sv WHERE sv.student_id = e.student_profile_id AND sv.vertical_id = e.vertical_id)))
        ORDER BY e.id`);
    let n = 0;
    for (const r of rows) if (await this.ensureStudent(Number(r.id), Number(r.created_by ?? 1))) n++;
    if (n) this.log.log(`Student Management backfill: ${n} closed sale(s) now have their student and Roll Number`);
    return n;
  }

  onApplicationBootstrap() {
    if (!this.students || process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID) return;
    setTimeout(() => { void this.backfillStudents().catch(() => undefined); }, 20_000);
  }

  /** Does the user hold a permission that lets them apply an OVER-CAP discount outright
   *  (discount.approve — the client's approvers — or the legacy finance.override)? */
  private async canApproveDiscount(userId: number, ctx: { branch_id?: number | null; vertical_id?: number | null; course_id?: number | null; course_level_id?: number | null } = {}): Promise<boolean> {
    // 16 Dec 2026 (Gopal: "put approval in Discount Master") — the RULE that applies names who may
    // approve going above it ("Approved by", default Branch Manager / Academic Admin / Organization
    // Admin; Super Admin always). No longer the discount.approve / finance.override permissions.
    if (!this.discountMaster) return false;
    try { return await this.discountMaster.canApprove(userId, ctx); } catch { return false; }
  }

  /**
   * Resolve the applicable Discount Master cap for a (branch, vertical, course) and decide
   * how a requested discount is treated: applied in full (within cap / authorized) or held
   * at the cap with the excess pending an authorized approval.
   */
  private async decideDiscount(
    ctx: { branch_id?: number | null; vertical_id?: number | null; course_id?: number | null },
    fee_minor: number, requestedMinor: number, userId: number,
  ): Promise<{ applied: number; status: DiscountApprovalStatus; capMinor: number | null; authorized: boolean }> {
    if (!this.discountMaster || requestedMinor <= 0) {
      return { applied: requestedMinor, status: 'none', capMinor: null, authorized: true };
    }
    const { capMinor } = await this.discountMaster.resolve(ctx, fee_minor);
    if (capMinor == null || requestedMinor <= capMinor) {
      return { applied: requestedMinor, status: 'none', capMinor, authorized: true };
    }
    const authorized = await this.canApproveDiscount(userId, ctx);
    if (authorized) return { applied: requestedMinor, status: 'approved', capMinor, authorized: true };
    return { applied: capMinor, status: 'pending', capMinor, authorized: false };
  }

  private async orgId(): Promise<number> {
    const r = await this.db.one<{ id: string }>(`SELECT id FROM organisation ORDER BY id LIMIT 1`);
    if (!r) throw new NotFoundException('No organisation');
    return Number(r.id);
  }

  /* ------------------------------------------------------------------ reads */

  async list(scope: ResolvedScope, f: { status?: string; q?: string; from?: string; to?: string; limit?: number; lead_id?: number; origin?: string; trainer_ids?: number[] } = {}) {
    const params: unknown[] = [];
    const where = [`e.deleted_at IS NULL`, this.resolver.buildScopeWhere(scope, ENROLMENT_SCOPE_COLS, params)];
    if (f.status) { params.push(f.status); where.push(`e.status = $${params.length}::varchar`); }
    // client 30-Aug (bug): record-payment inside a student profile must be scoped to THAT student.
    if (f.lead_id) { params.push(f.lead_id); where.push(`e.lead_id = $${params.length}::bigint`); }
    // client Sep-1 (Admissions & Enrolment tabs): ONLINE = the enrolment's student came from an
    // approved online admission; DIRECT = converted from a lead / added in Student Management.
    const ADM_EXISTS = `EXISTS (SELECT 1 FROM admission a WHERE a.student_id = e.student_profile_id AND a.deleted_at IS NULL)`;
    if (f.origin === 'online') where.push(ADM_EXISTS);
    else if (f.origin === 'direct') where.push(`NOT ${ADM_EXISTS}`);
    // client Sep-1: ERP Trainer filter — the trainer of the enrolment's batch.
    if (f.trainer_ids?.length) { params.push(f.trainer_ids); where.push(`bt.trainer_id = ANY($${params.length}::bigint[])`); }
    // DEF-DR-02: one strict validator — malformed date -> 400, not a 500 at the ::date cast.
    const _dr = assertDateRange(f.from, f.to);
    if (_dr.from) { params.push(_dr.from); where.push(`e.created_at >= $${params.length}::timestamptz`); }
    if (_dr.to) { params.push(_dr.to); where.push(`e.created_at < ($${params.length}::date + 1)`); }
    // Search by enrolment number / student name / phone (dev/140 items 2 & 6 — Fee Invoice + Record Fee).
    // dev/143 (client 28aug, item 3 REDO) — Record-payment search MUST find by enrolment no,
    // student name OR phone. The previous phone match used a plain ILIKE on the stored value, so a
    // number stored formatted ("+91 98765 43210") never matched a plain-digit query ("9876543210").
    // Match phone on DIGITS-ONLY on BOTH sides so any formatting matches; keep ILIKE for no/name.
    if (f.q) {
      params.push(`%${f.q}%`);
      const like = params.length;
      const digits = String(f.q).replace(/\D+/g, '');
      if (digits) {
        params.push(`%${digits}%`);
        const dpos = params.length;
        where.push(`(e.enrolment_no ILIKE $${like} OR l.full_name ILIKE $${like} OR sp.full_name ILIKE $${like} OR regexp_replace(COALESCE(l.phone, sp.phone,''),'\\D','','g') ILIKE $${dpos})`);
      } else {
        where.push(`(e.enrolment_no ILIKE $${like} OR l.full_name ILIKE $${like} OR sp.full_name ILIKE $${like} OR l.phone ILIKE $${like})`);
      }
    }
    params.push(Math.min(Number(f.limit ?? 200), 500));

    return this.db.query<any>(
      `SELECT e.id, e.enrolment_no, e.status, e.start_date, e.payment_plan,
              -- FB-2026-039 — the DOWN PAYMENT is installment row #1 of the plan, so this used
              -- to read "4 instalments" on a down payment + 3 instalments. It now counts the
              -- instalments only (api/src/paymentplans/schedule.util.ts).
              (SELECT CASE WHEN cp.plan_type = 'full' THEN 'Full payment'
                         ELSE ${installmentCountSql('cp')}::text || ' instalments' END
                FROM payment_plan cp
               WHERE cp.enrolment_id = e.id AND cp.deleted_at IS NULL AND cp.status IN ('active', 'completed')
               ORDER BY cp.id DESC LIMIT 1) AS plan_label,
              e.fee_minor, e.discount_minor, e.net_fee_minor, e.first_payment_minor,
              e.created_at, e.lead_id, e.quotation_id, e.course_id, e.course_type, e.training_mode, e.student_profile_id, e.branch_id, e.vertical_id,
              EXISTS (SELECT 1 FROM admission a WHERE a.student_id = e.student_profile_id AND a.deleted_at IS NULL) AS from_admission,
              COALESCE(l.full_name, sp.full_name) AS lead_name, COALESCE(l.phone, sp.phone) AS lead_phone,
              -- FB-2026-065 — the Admissions & Enrolment row shows the number with the same four
              -- quick actions as a lead/student row, so it needs the WhatsApp number too (the
              -- student's own first, then the lead's; the actions fall back to the mobile).
              COALESCE(sp.whatsapp_phone, l.whatsapp_phone) AS lead_whatsapp,
              c.name AS course_name, b.name AS branch_name, v.name AS vertical_name,
              e.counsellor_id, u.name AS counsellor_name, q.quote_no,
              e.batch_id, bt.name AS batch_name, bt.trainer_id, tr.name AS trainer_name,
              COALESCE(p.paid_minor, 0) AS paid_minor,
              COALESCE(p.exam_paid_minor, 0) AS exam_paid_minor,
              COALESCE(p.course_paid_minor, 0) AS course_paid_minor,
              COALESCE(e.exam_fee_minor, 0) AS exam_fee_minor,
              (e.net_fee_minor + COALESCE(e.exam_fee_minor, 0)) AS total_payable_minor,
              (e.net_fee_minor + COALESCE(e.exam_fee_minor, 0)) - COALESCE(p.paid_minor, 0) AS balance_minor,
              -- client 3/4 Sep: list columns — levels, discount entry, student ID, next due, payment status
              COALESCE(e.gross_fee_minor, e.fee_minor) AS gross_fee_minor, e.discount_type, e.discount_value,
              e.discount_scope, e.course_status, e.discount_approval_status,
              COALESCE(sp.customer_no, sp.student_no) AS student_id,
              lv.level_summary, lv.level_count, nd.next_due_date, nd.next_due_minor, nd.overdue_minor,
              p.last_paid_at, p.last_mode,
              CASE WHEN (e.net_fee_minor + COALESCE(e.exam_fee_minor, 0)) - COALESCE(p.paid_minor, 0) <= 0 THEN 'Paid'
                   WHEN COALESCE(nd.overdue_minor, 0) > 0 THEN 'Overdue'
                   WHEN nd.next_due_date IS NOT NULL AND nd.next_due_date <= CURRENT_DATE + 7 THEN 'Due Soon'
                   WHEN COALESCE(p.paid_minor, 0) > 0 THEN 'Partial'
                   ELSE 'Unpaid' END AS payment_status
         FROM enrolment e
         LEFT JOIN lead l ON l.id = e.lead_id
         LEFT JOIN student sp ON sp.id = e.student_profile_id
         JOIN branch b ON b.id = e.branch_id
         JOIN vertical v ON v.id = e.vertical_id
         LEFT JOIN m_course c ON c.id = e.course_id
         LEFT JOIN "user" u ON u.id = e.counsellor_id
         LEFT JOIN quotation q ON q.id = e.quotation_id
         LEFT JOIN LATERAL (
           SELECT string_agg(COALESCE(NULLIF(el.label, ''), el.code), ', ' ORDER BY el.ordering, el.id) AS level_summary,
                  count(*) AS level_count
             FROM enrolment_level el WHERE el.enrolment_id = e.id
         ) lv ON TRUE
         LEFT JOIN LATERAL (
           SELECT min(i.due_date) FILTER (WHERE i.amount_minor > i.paid_minor) AS next_due_date,
                  (SELECT i2.amount_minor - i2.paid_minor FROM installment i2
                     JOIN payment_plan pp2 ON pp2.id = i2.plan_id AND pp2.deleted_at IS NULL AND pp2.status <> 'superseded'
                    WHERE pp2.enrolment_id = e.id AND i2.amount_minor > i2.paid_minor
                    ORDER BY i2.due_date, i2.seq_no LIMIT 1) AS next_due_minor,
                  COALESCE(sum(i.amount_minor - i.paid_minor) FILTER (WHERE i.amount_minor > i.paid_minor AND i.due_date < CURRENT_DATE), 0) AS overdue_minor
             FROM installment i
             JOIN payment_plan pp ON pp.id = i.plan_id AND pp.deleted_at IS NULL AND pp.status <> 'superseded'
            WHERE pp.enrolment_id = e.id
         ) nd ON TRUE
         LEFT JOIN batch bt ON bt.id = e.batch_id
         LEFT JOIN "user" tr ON tr.id = bt.trainer_id
         LEFT JOIN LATERAL (
           SELECT COALESCE(sum(fr.amount_minor), 0) AS paid_minor, max(fr.received_at) AS last_paid_at,
                  (array_agg(fr.mode ORDER BY fr.received_at DESC))[1] AS last_mode,
                  -- FB-2026-038 (re-opened) — split by head, so 'Record a payment' can say how much
                  -- of the exam fee is still to come and refuse the rest before the server has to.
                  COALESCE(sum(fr.amount_minor) FILTER (WHERE fr.purpose = 'exam_fee'), 0) AS exam_paid_minor,
                  COALESCE(sum(fr.amount_minor) FILTER (WHERE fr.purpose <> 'exam_fee'), 0) AS course_paid_minor
             FROM fee_receipt fr WHERE fr.enrolment_id = e.id AND fr.deleted_at IS NULL
         ) p ON TRUE
        WHERE ${where.join(' AND ')}
        ORDER BY e.created_at DESC
        LIMIT $${params.length}`,
      params,
    );
  }

  /**
   * FEE CARDS for a chosen period (client 4 Sep: "cards should follow the selected date range,
   * not always month-to-date"). Collected / receipts by received date in the range; outstanding,
   * overdue and due-today are as of now on the enrolments in scope; discount averages over the
   * enrolments created in the range. Without a range the period is all time.
   */
  async feeCards(scope: ResolvedScope, f: { from?: string; to?: string; origin?: string } = {}) {
    const params: unknown[] = [];
    const w = this.resolver.buildScopeWhere(scope, ENROLMENT_SCOPE_COLS, params);
    const _dr = assertDateRange(f.from, f.to);
    params.push(_dr.from ?? null); const pFrom = params.length;
    params.push(_dr.to ?? null); const pTo = params.length;
    const ADM = `EXISTS (SELECT 1 FROM admission a WHERE a.student_id = e.student_profile_id AND a.deleted_at IS NULL)`;
    const originW = f.origin === 'online' ? ADM : f.origin === 'direct' ? `NOT ${ADM}` : 'TRUE';
    // client 31 Oct (13): no range is the "All time" button, so it means all time (it used to be
    // this month, so "All time" showed this month's enrolments).
    const inRange = (col: string) => `${col} >= COALESCE($${pFrom}::date, '-infinity'::date)
                                      AND ${col} < COALESCE($${pTo}::date, now()::date) + 1`;
    const r = await this.db.one<any>(
      `WITH en AS (
         SELECT e.* FROM enrolment e
          WHERE e.deleted_at IS NULL AND e.status NOT IN ('cancelled', 'rejected') AND ${w} AND ${originW}
       ), paid AS (
         SELECT fr.enrolment_id, sum(fr.amount_minor) AS paid_minor,
                COALESCE(sum(fr.amount_minor) FILTER (WHERE ${inRange('fr.received_at')}), 0) AS paid_in_range
           FROM fee_receipt fr WHERE fr.deleted_at IS NULL AND fr.enrolment_id IN (SELECT id FROM en)
          GROUP BY fr.enrolment_id
       ), inst AS (
         SELECT pp.enrolment_id,
                COALESCE(sum(i.amount_minor - i.paid_minor) FILTER (WHERE i.amount_minor > i.paid_minor AND i.due_date < CURRENT_DATE), 0) AS overdue_minor,
                COALESCE(sum(i.amount_minor - i.paid_minor) FILTER (WHERE i.amount_minor > i.paid_minor AND i.due_date = CURRENT_DATE), 0) AS due_today_minor,
                COALESCE(sum(i.amount_minor) FILTER (WHERE ${inRange('i.due_date')}), 0) AS due_in_range_minor
           FROM installment i
           JOIN payment_plan pp ON pp.id = i.plan_id AND pp.deleted_at IS NULL AND pp.status <> 'superseded'
          WHERE pp.enrolment_id IN (SELECT id FROM en)
          GROUP BY pp.enrolment_id
       )
       SELECT COALESCE(sum(p.paid_in_range), 0) AS collected_minor,
              COALESCE(sum(GREATEST(en.net_fee_minor + COALESCE(en.exam_fee_minor, 0) - COALESCE(p.paid_minor, 0), 0)), 0) AS outstanding_minor,
              COALESCE(sum(dues.overdue_minor), 0) AS overdue_minor,
              COALESCE(sum(dues.due_today_minor), 0) AS due_today_minor,
              COALESCE(sum(dues.due_in_range_minor), 0) AS due_in_range_minor,
              count(*) FILTER (WHERE ${inRange('en.created_at')}) AS enrolments_in_range,
              COALESCE(sum(en.net_fee_minor) FILTER (WHERE ${inRange('en.created_at')} AND en.status = 'active'), 0) AS fees_booked_minor,
              count(*) FILTER (WHERE en.status = 'pending_approval') AS pending_approval,
              COALESCE(sum(en.discount_minor) FILTER (WHERE ${inRange('en.created_at')} AND en.discount_minor > 0), 0) AS discount_total_minor,
              count(*) FILTER (WHERE ${inRange('en.created_at')} AND en.discount_minor > 0) AS discounted_count,
              COALESCE(round(avg(CASE WHEN en.fee_minor > 0 AND en.discount_minor > 0 AND ${inRange('en.created_at')}
                                      THEN en.discount_minor::numeric * 100 / en.fee_minor END), 1), 0) AS avg_discount_pct
         FROM en LEFT JOIN paid p ON p.enrolment_id = en.id LEFT JOIN inst dues ON dues.enrolment_id = en.id`,
      params,
    );
    const collected = Number(r?.collected_minor ?? 0);
    const dueInRange = Number(r?.due_in_range_minor ?? 0);
    const discounted = Number(r?.discounted_count ?? 0);
    return {
      from: _dr.from ?? null, to: _dr.to ?? null,
      collected_minor: collected,
      outstanding_minor: Number(r?.outstanding_minor ?? 0),
      overdue_minor: Number(r?.overdue_minor ?? 0),
      due_today_minor: Number(r?.due_today_minor ?? 0),
      // collected in the period ÷ instalments falling due in the period (capped at 100%)
      collection_rate_pct: dueInRange > 0 ? Math.min(100, Math.round((collected * 1000) / dueInRange) / 10) : (collected > 0 ? 100 : 0),
      enrolments_in_range: Number(r?.enrolments_in_range ?? 0),
      fees_booked_minor: Number(r?.fees_booked_minor ?? 0),
      pending_approval: Number(r?.pending_approval ?? 0),
      avg_discount_minor: discounted ? Math.round(Number(r?.discount_total_minor ?? 0) / discounted) : 0,
      avg_discount_pct: Number(r?.avg_discount_pct ?? 0),
    };
  }

  async summary(scope: ResolvedScope) {
    const params: unknown[] = [];
    const w = this.resolver.buildScopeWhere(scope, ENROLMENT_SCOPE_COLS, params);
    // "MTD" = this calendar month, in the org's timezone. date_trunc on the DB clock is
    // the same clock the targets use, so the dashboard and this card cannot disagree.
    const r = await this.db.one<any>(
      `SELECT count(*) FILTER (WHERE e.status = 'active'
                               AND e.created_at >= date_trunc('month', now())) AS mtd_count,
              COALESCE(sum(e.net_fee_minor) FILTER (WHERE e.status = 'active'
                               AND e.created_at >= date_trunc('month', now())), 0) AS mtd_revenue_minor,
              count(*) FILTER (WHERE e.status = 'pending_approval') AS pending_approval,
              COALESCE(round(avg(CASE WHEN e.status = 'active' AND e.fee_minor > 0
                                      THEN e.discount_minor::numeric * 100 / e.fee_minor END), 1), 0) AS avg_discount_pct
         FROM enrolment e
        WHERE e.deleted_at IS NULL AND ${w}`,
      params,
    );
    return {
      mtd_count: Number(r?.mtd_count ?? 0),
      mtd_revenue_minor: Number(r?.mtd_revenue_minor ?? 0),
      pending_approval: Number(r?.pending_approval ?? 0),
      avg_discount_pct: Number(r?.avg_discount_pct ?? 0),
    };
  }

  async get(id: number, scope: ResolvedScope) {
    const params: unknown[] = [id];
    const w = this.resolver.buildScopeWhere(scope, ENROLMENT_SCOPE_COLS, params);
    const e = await this.db.one<any>(
      `SELECT e.*, COALESCE(l.full_name, sp.full_name) AS lead_name, COALESCE(l.phone, sp.phone) AS lead_phone, COALESCE(l.email, sp.email) AS lead_email,
              c.name AS course_name, b.name AS branch_name, v.name AS vertical_name,
              e.counsellor_id, u.name AS counsellor_name, q.quote_no,
              COALESCE(p.paid_minor, 0) AS paid_minor,
              COALESCE(e.exam_fee_minor, 0) AS exam_fee_minor,
              (e.net_fee_minor + COALESCE(e.exam_fee_minor, 0)) AS total_payable_minor,
              (e.net_fee_minor + COALESCE(e.exam_fee_minor, 0)) - COALESCE(p.paid_minor, 0) AS balance_minor
         FROM enrolment e
         LEFT JOIN lead l ON l.id = e.lead_id
         LEFT JOIN student sp ON sp.id = e.student_profile_id
         JOIN branch b ON b.id = e.branch_id
         JOIN vertical v ON v.id = e.vertical_id
         LEFT JOIN m_course c ON c.id = e.course_id
         LEFT JOIN "user" u ON u.id = e.counsellor_id
         LEFT JOIN quotation q ON q.id = e.quotation_id
         LEFT JOIN LATERAL (
           SELECT COALESCE(sum(fr.amount_minor), 0) AS paid_minor
             FROM fee_receipt fr WHERE fr.enrolment_id = e.id AND fr.deleted_at IS NULL
         ) p ON TRUE
        WHERE e.id = $1::bigint AND e.deleted_at IS NULL AND ${w}`,
      params,
    );
    if (!e) throw new NotFoundException('Enrolment not found');
    const receipts = await this.db.query<any>(
      `SELECT fr.id, fr.receipt_no, fr.amount_minor, fr.mode, fr.reference, fr.received_at,
              fr.purpose, u.name AS received_by_name
         FROM fee_receipt fr LEFT JOIN "user" u ON u.id = fr.received_by
        WHERE fr.enrolment_id = $1::bigint AND fr.deleted_at IS NULL
        ORDER BY fr.received_at DESC`,
      [id],
    );
    const approvals = await this.approvals.forEntity('enrolment', id);
    return { ...e, receipts, approvals };
  }

  /* ----------------------------------------------------------------- writes */

  /**
   * CLOSE THE SALE.
   *
   * Order matters and is deliberate:
   *   1. the lead must be in the caller's scope (a counsellor cannot enrol someone
   *      else's lead — 404, not a sale);
   *   2. the money is normalised to exact paise and CROSS-CHECKED (net = fee - discount,
   *      recomputed here; the client never gets to post a net that disagrees);
   *   3. the approval policy decides the STATUS before anything is written, so an
   *      enrolment is never briefly `active` and then demoted;
   *   4. number, row, approval requests and the lead's WON stage all commit TOGETHER.
   */
  async create(dto: any, me: { id: number }, scope: ResolvedScope) {
    const leadId = Number(dto?.lead_id);
    if (!leadId) throw new BadRequestException('Choose the lead being enrolled.');

    const lead = await this.leadInScope(leadId, scope);
    // client 5 Nov (3): a course typed by hand becomes a Courses-master row under the lead's
    // Branch › Vertical (or reuses the one with that name), then enrols like any other course.
    const customCourseId = await resolveCustomCourse(this.db, dto, {
      org_id: Number(lead.org_id), branch_id: lead.branch_id != null ? Number(lead.branch_id) : null,
      vertical_id: lead.vertical_id != null ? Number(lead.vertical_id) : null,
      fee_minor: dto?.fee_minor != null ? Number(dto.fee_minor) : null, actor_id: me.id,
    });
    if (customCourseId) dto = { ...dto, course_id: customCourseId };
    // SALE CLOSURE LEVELS (client 3 Sep, F1): one or more levels of the course, the total fee
    // = Σ level fees, the discount on the overall total (₹ or %) or per level (₹ or % each).
    const lv = await this.resolveSaleLevels(dto);
    const money = this.normaliseMoney(lv ? lv.moneyDto : dto);
    const courseIdForCap = dto?.course_id ? Number(dto.course_id) : null;
    // OVER-CAP APPROVAL (dev/103) — the requested discount is `money.discount_amount_minor`.
    // The Discount Master cap decides whether it applies in full or is held at the cap with
    // the excess pending an authorized approval.
    const requestedDiscountMinor = money.discount_amount_minor;
    const dd = await this.decideDiscount(
      { branch_id: Number(lead.branch_id), vertical_id: Number(lead.vertical_id), course_id: courseIdForCap },
      money.fee_minor, requestedDiscountMinor, me.id,
    );
    const appliedDiscount = dd.applied;
    const netAfterApplied = money.fee_minor - appliedDiscount;
    const plan = String(dto?.payment_plan ?? 'full');
    if (!(PAYMENT_PLANS as readonly string[]).includes(plan)) throw new BadRequestException('Choose a valid payment plan.');
    // First payment may cover the exam fee too (exam fee is collectible on top of Net) — dev/140 item 3.
    if (money.first_payment_minor > netAfterApplied + money.exam_fee_minor) {
      throw new BadRequestException('The first payment cannot be more than the total payable.');
    }
    const startDate = this.date(dto?.start_date);
    const courseId = dto?.course_id ? Number(dto.course_id) : null;
    const counsellorId = dto?.counsellor_id ? Number(dto.counsellor_id) : (lead.owner_id ? Number(lead.owner_id) : me.id);
    const quotationId = dto?.quotation_id ? Number(dto.quotation_id) : null;
    if (quotationId) await this.assertQuotationUsable(quotationId, leadId);

    const policy = await this.approvals.policy();
    const steps = requiredSteps(policy, money);
    const status = steps.length ? 'pending_approval' : 'active';
    const orgId = await this.orgId();
    // Enrolment No — <COURSE_CODE>-<YEAR>-<NNN> (client ID re-model), sequence per course+year.
    let courseCode = 'CRS';
    let courseTypeFromMaster: string | null = null;
    if (courseId) {
      const cc = await this.db.one<{ code: string; meta: any }>(`SELECT code, meta FROM m_course WHERE id = $1::bigint AND deleted_at IS NULL`, [courseId]);
      courseCode = String(cc?.code ?? '').trim() || 'CRS';
      courseTypeFromMaster = ((cc?.meta as any)?.course_type ?? null);
    }
    // dev/143 (item 6) — course type on the enrolment: form's explicit choice else the master's.
    const courseType = (dto?.course_type != null && String(dto.course_type).trim() !== '')
      ? String(dto.course_type).trim() : courseTypeFromMaster;

    const out = await this.db.tx(async (c) => {
      const enrolmentNo = await this.numbering.allocateCoded('enrolment', courseCode, c);
      let id: number;
      try {
        const r = await c.query<{ id: string }>(
          `INSERT INTO enrolment (org_id, enrolment_no, lead_id, quotation_id, branch_id, vertical_id,
                                  pipeline_id, campaign_id, counsellor_id, team_id, course_id,
                                  fee_minor, discount_minor, net_fee_minor, payment_plan,
                                  first_payment_minor, plan_note, start_date, status, remarks, created_by,
                                  gross_fee_minor, discount_type, discount_value, discount_amount_minor,
                                  discount_approval_status, discount_requested_minor, discount_cap_minor,
                                  discount_requested_by, discount_approved_by, exam_fee_minor, course_type, discount_approved_at)
           VALUES ($1::bigint, $2::varchar, $3::bigint, $4::bigint, $5::bigint, $6::bigint,
                   $7::bigint, $8::bigint, $9::bigint, $10::bigint, $11::bigint,
                   $12::bigint, $13::bigint, $14::bigint, $15::varchar,
                   $16::bigint, $17, $18::date, $19::varchar, $20, $21::bigint,
                   $22::bigint, $23::varchar, $24::numeric, $25::bigint,
                   $26::varchar, $27::bigint, $28::bigint, $29::bigint, $30::bigint, $31::bigint, $32::varchar,
                   CASE WHEN $26::varchar = 'approved' THEN now() ELSE NULL END)
           RETURNING id`,
          [orgId, enrolmentNo, leadId, quotationId, lead.branch_id, lead.vertical_id,
            lead.pipeline_id ?? null, lead.campaign_id ?? null, counsellorId, lead.team_id ?? null, courseId,
            money.fee_minor, appliedDiscount, netAfterApplied, plan,
            money.first_payment_minor, dto?.plan_note ?? null, startDate, status, dto?.remarks ?? null, me.id,
            money.gross_fee_minor, money.discount_type, money.discount_value, appliedDiscount,
            dd.status, requestedDiscountMinor, dd.capMinor,
            dd.status === 'pending' ? me.id : null,
            dd.status === 'approved' ? me.id : null, money.exam_fee_minor, courseType],
        );
        id = Number(r.rows[0].id);
        if (lv) {
          await c.query(`UPDATE enrolment SET discount_scope = $2::varchar WHERE id = $1::bigint`, [id, lv.scope]);
          for (const l of lv.levels) {
            await c.query(
              `INSERT INTO enrolment_level (org_id, enrolment_id, course_level_id, code, label, fee_minor, discount_minor, exam_fee_minor, ordering, discount_type, discount_value)
               VALUES ($1::bigint,$2::bigint,$3::bigint,$4::varchar,$5,$6::bigint,$7::bigint,$8::bigint,$9::int,$10::varchar,$11::numeric)`,
              [orgId, id, l.course_level_id, l.code, l.label, l.fee_minor, l.discount_minor, l.exam_fee_minor ?? 0, l.ordering,
                l.discount_type ?? 'amount', l.discount_value ?? null]);
            await c.query(
              `INSERT INTO enrolment_level_history (org_id, enrolment_id, action, code, label, fee_minor, discount_minor, exam_fee_minor, note, actor_id, discount_type, discount_value)
               VALUES ($1::bigint,$2::bigint,'enrolled',$3::varchar,$4,$5::bigint,$6::bigint,$7::bigint,'Enrolled at sale closure',$8::bigint,$9::varchar,$10::numeric)`,
              [orgId, id, l.code, l.label, l.fee_minor, l.discount_minor, l.exam_fee_minor ?? 0, me.id,
                l.discount_type ?? 'amount', l.discount_value ?? null]);
          }
        }
        // the fee plan set up at the desk waits on the enrolment until it is approved
        if (dto?.plan_setup && steps.length) {
          await c.query(`UPDATE enrolment SET plan_setup = $2::jsonb WHERE id = $1::bigint`, [id, JSON.stringify(dto.plan_setup)]);
        }
      } catch (e) {
        // uq_enrolment_lead — a lead enrols ONCE. This is the double-click, and it is a
        // 409 with a sentence a human understands, not a raw constraint name.
        if ((e as { code?: string })?.code === '23505' && String((e as Error).message).includes('uq_enrolment_lead')) {
          throw new ConflictException(`${lead.full_name} is already enrolled. Cancel the existing enrolment first if this is a genuine re-admission.`);
        }
        throw e;
      }

      if (steps.length) {
        await this.approvals.open(c, {
          orgId, entityType: 'enrolment', entityId: id,
          branchId: Number(lead.branch_id), verticalId: Number(lead.vertical_id), requestedBy: me.id,
        }, steps);
      } else {
        await this.winLead(c, lead, me.id, enrolmentNo);
      }
      await this.activity(c, leadId, me.id,
        steps.length
          ? `Enrolment ${enrolmentNo} submitted for approval (${steps.map((s) => s.label).join(', ')})`
          : `Enrolled — ${enrolmentNo}`);
      if (dd.status === 'pending') {
        await this.activity(c, leadId, me.id,
          `Discount above cap on ${enrolmentNo} — over-cap portion held for approval (applied up to the cap ₹${((dd.capMinor ?? 0) / 100).toFixed(2)}).`);
      }
      return { id, enrolment_no: enrolmentNo };
    });

    // outside the transaction, on purpose — see notifyApprovers()
    if (steps.length) {
      await this.approvals.notifyApprovers(out.id, out.enrolment_no, Number(lead.branch_id), leadId, steps);
    }
    // INSTALMENT PLAN AT SALE CLOSURE (client 3 Sep): an active enrolment gets its schedule now.
    let planId: number | null = null;
    let planError: string | null = null;
    if (dto?.plan_setup && !steps.length && this.plans) {
      try {
        const p: any = await this.plans.create({ ...dto.plan_setup, enrolment_id: out.id }, me, scope);
        planId = p?.id != null ? Number(p.id) : null;
      } catch (e) { planError = (e as Error).message; }
    }
    const studentId = steps.length ? null : await this.ensureStudent(out.id, me.id);
    // client 11 Nov 2026 — Training Mode (from the Training Mode master) on the sale.
    if (dto?.training_mode !== undefined) {
      await this.db.query(`UPDATE enrolment SET training_mode = $2 WHERE id = $1::bigint`, [out.id, trainingMode(dto.training_mode)]);
      if (studentId) await this.db.query(`UPDATE student SET training_mode = COALESCE($2, training_mode) WHERE id = $1::bigint`, [studentId, trainingMode(dto.training_mode)]);
    }
    // client 11 Nov 2026 — staff Notification Settings: "Course Enrolment → Enrolment completed"
    await staffEvents()?.emitEnrolment('enrolment_completed', Number(out.id), {
      actor_id: me.id, title: steps.length ? `Enrolment submitted for approval — ${out.enrolment_no}` : undefined,
    });
    return {
      ...out, status, pending_steps: steps.map((s) => s.label),
      student_id: studentId, plan_id: planId, plan_error: planError, plan_pending_approval: !!(dto?.plan_setup && steps.length),
      discount_approval_status: dd.status,
      discount_over_cap: dd.status === 'pending',
      discount_cap_minor: dd.capMinor,
    };
  }

  /**
   * SETTLE an enrolment after an approval decision. Called by the controller once
   * ApprovalService has recorded the vote.
   *   approved + nothing else pending -> active, and the lead is WON.
   *   rejected                        -> rejected (which frees the lead to enrol again).
   */
  async settleApproval(enrolmentId: number, approved: boolean, actorId: number) {
    // DEF-S5-01 (found by the LIVE smoke): this used to select `e.*` and hand the
    // ENROLMENT row to winLead(), which reads `lead.id` / `lead.stage_id`. So it ran
    //     UPDATE lead SET stage_id = <won> WHERE id = <the ENROLMENT's id>
    // — the WRONG ROW. It silently did nothing here only because no lead happened to
    // share an id with the enrolment; on the client's data it would eventually mark a
    // completely unrelated customer as Enrolled. The lead is now selected explicitly,
    // aliased, and its columns are named — see winLead()'s signature.
    const e = await this.db.one<any>(
      `SELECT e.id, e.enrolment_no, e.status, e.lead_id, e.plan_setup,
              l.id AS l_id, l.pipeline_id AS l_pipeline_id, l.stage_id AS l_stage_id, l.full_name
         FROM enrolment e
         LEFT JOIN lead l ON l.id = e.lead_id
        WHERE e.id = $1::bigint AND e.deleted_at IS NULL`,
      [enrolmentId],
    );
    if (!e) throw new NotFoundException('Enrolment not found');
    // an enrolment added from Student Management may have no lead (point 15 holds those too)
    const hasLead = e.l_id != null;
    const lead = { id: Number(e.l_id), pipeline_id: e.l_pipeline_id, stage_id: e.l_stage_id };

    if (!approved) {
      await this.db.tx(async (c) => {
        await c.query(`UPDATE enrolment SET status = 'rejected', updated_at = now() WHERE id = $1::bigint`, [enrolmentId]);
        // a student held only for this enrolment does not become a student
        await c.query(
          `UPDATE student s SET status = 'inactive', updated_at = now()
            WHERE s.id = (SELECT student_profile_id FROM enrolment WHERE id = $1::bigint) AND s.status = 'pending_approval'
              AND NOT EXISTS (SELECT 1 FROM enrolment o WHERE o.student_profile_id = s.id AND o.deleted_at IS NULL AND o.status IN ('active', 'pending_approval'))`,
          [enrolmentId]);
        if (hasLead) await this.activity(c, Number(e.lead_id), actorId, `Enrolment ${e.enrolment_no} rejected`);
      });
      return { id: enrolmentId, status: 'rejected' };
    }
    if (!await this.approvals.allCleared('enrolment', enrolmentId)) {
      // a multi-step policy: approved this step, still waiting on another
      return { id: enrolmentId, status: e.status, still_pending: true };
    }
    await this.db.tx(async (c) => {
      await c.query(
        `UPDATE enrolment SET status = 'active', updated_at = now()
          WHERE id = $1::bigint AND status = 'pending_approval'`,
        [enrolmentId],
      );
      if (hasLead) {
        await this.winLead(c, lead, actorId, e.enrolment_no);
        await this.activity(c, Number(e.lead_id), actorId, `Enrolment ${e.enrolment_no} approved — active`);
      }
    });
    // the fee plan set up at sale closure is built now that the enrolment is active
    if (e.plan_setup && this.plans) {
      const ALL: ResolvedScope = { permissionKey: 'payment_plan.create', allowed: true, all: true, filters: [], allowedFields: null, deniedFields: [] };
      try {
        await this.plans.create({ ...e.plan_setup, enrolment_id: enrolmentId }, { id: actorId }, ALL);
        await this.db.query(`UPDATE enrolment SET plan_setup = NULL WHERE id = $1::bigint`, [enrolmentId]);
      } catch { /* the plan can still be set up by hand from Fee Management */ }
    }
    await this.ensureStudent(enrolmentId, actorId);
    return { id: enrolmentId, status: 'active' };
  }

  async update(id: number, dto: any, me: { id: number }, scope: ResolvedScope) {
    const cur = await this.get(id, scope);
    if (cur.status === 'cancelled' || cur.status === 'rejected') {
      throw new BadRequestException(`${cur.enrolment_no} is ${cur.status} and cannot be edited.`);
    }
    const money = this.normaliseMoney({
      fee: dto?.fee, fee_minor: dto?.fee_minor ?? (dto?.fee === undefined ? cur.fee_minor : undefined),
      discount: dto?.discount,
      discount_minor: dto?.discount_minor ?? (dto?.discount === undefined ? cur.discount_minor : undefined),
      // carry the discount ENTRY MODE through an edit (a % discount re-saved stays a %),
      // defaulting to whatever the enrolment currently holds when the form omits it.
      discount_type: dto?.discount_type ?? (dto?.discount === undefined && dto?.discount_minor === undefined && dto?.discount_value === undefined ? cur.discount_type : undefined),
      discount_value: dto?.discount_value ?? (dto?.discount_type === undefined && dto?.discount === undefined && dto?.discount_minor === undefined ? cur.discount_value : undefined),
      first_payment: dto?.first_payment,
      first_payment_minor: dto?.first_payment_minor ?? (dto?.first_payment === undefined ? cur.first_payment_minor : undefined),
      // EXAM FEE (dev/140 item 3) — carry the enrolment's current exam fee through an edit that
      // does not touch it, so a fee/discount edit never silently wipes the exam fee.
      exam_fee_minor: dto?.exam_fee_minor ?? (dto?.exam_fee === undefined ? cur.exam_fee_minor : undefined),
      exam_fee: dto?.exam_fee,
    });
    // OVER-CAP APPROVAL (dev/103). The full requested discount is money.discount_amount_minor.
    const requestedFull = money.discount_amount_minor;
    const discountChanged = dto?.discount !== undefined || dto?.discount_minor !== undefined
      || dto?.discount_value !== undefined || dto?.discount_type !== undefined;
    const capCtx = {
      branch_id: cur.branch_id != null ? Number(cur.branch_id) : null,
      vertical_id: cur.vertical_id != null ? Number(cur.vertical_id) : null,
      course_id: (dto?.course_id === undefined ? cur.course_id : dto.course_id) != null
        ? Number(dto?.course_id === undefined ? cur.course_id : dto.course_id) : null,
    };
    let appliedDiscount: number;
    let appStatus: DiscountApprovalStatus;
    let capMinorVal: number | null;
    let requestedBy: number | null;
    let approvedBy: number | null;
    if (discountChanged) {
      // A fresh discount entry is re-checked against the cap from scratch.
      const dd = await this.decideDiscount(capCtx, money.fee_minor, requestedFull, me.id);
      appliedDiscount = dd.applied; appStatus = dd.status; capMinorVal = dd.capMinor;
      requestedBy = dd.status === 'pending' ? me.id : null;
      approvedBy = dd.status === 'approved' ? me.id : null;
    } else {
      // Discount entry unchanged (e.g. a fee/date edit): keep the standing approval state,
      // re-resolving the cap in case the fee (and hence a %-cap) moved.
      const { capMinor: cm } = this.discountMaster
        ? await this.discountMaster.resolve(capCtx, money.fee_minor)
        : { capMinor: cur.discount_cap_minor != null ? Number(cur.discount_cap_minor) : null };
      capMinorVal = cm;
      appStatus = (cur.discount_approval_status as DiscountApprovalStatus) ?? 'none';
      appliedDiscount = appliedDiscountMinor(appStatus, requestedFull, capMinorVal);
      requestedBy = cur.discount_requested_by != null ? Number(cur.discount_requested_by) : null;
      approvedBy = cur.discount_approved_by != null ? Number(cur.discount_approved_by) : null;
    }
    const netAfterApplied = money.fee_minor - appliedDiscount;
    // MONEY ALREADY COLLECTED IS A FACT. Lowering the net fee below what the customer
    // has already paid would silently create a refund liability we have no Phase-1
    // machinery for (refunds are Phase 3) — so it is refused, loudly.
    if (netAfterApplied + money.exam_fee_minor < Number(cur.paid_minor)) {
      throw new BadRequestException(
        `${cur.lead_name} has already paid ${(Number(cur.paid_minor) / 100).toFixed(2)}. `
        + 'The total payable cannot be set below what has been collected — record a refund (Finance › Refunds) first.',
      );
    }
    const plan = dto?.payment_plan ?? cur.payment_plan;
    if (!(PAYMENT_PLANS as readonly string[]).includes(String(plan))) throw new BadRequestException('Choose a valid payment plan.');

    await this.db.tx(async (c) => {
      await c.query(
        `UPDATE enrolment
            SET course_id = $2::bigint, fee_minor = $3::bigint, discount_minor = $4::bigint,
                net_fee_minor = $5::bigint, payment_plan = $6::varchar, first_payment_minor = $7::bigint,
                plan_note = $8, start_date = $9::date, counsellor_id = $10::bigint,
                remarks = $11,
                gross_fee_minor = $12::bigint, discount_type = $13::varchar,
                discount_value = $14::numeric, discount_amount_minor = $15::bigint,
                discount_approval_status = $16::varchar, discount_requested_minor = $17::bigint,
                discount_cap_minor = $18::bigint, discount_requested_by = $19::bigint,
                discount_approved_by = $20::bigint, exam_fee_minor = $21::bigint,
                discount_approved_at = CASE WHEN $16::varchar = 'approved' THEN COALESCE(discount_approved_at, now()) ELSE NULL END,
                updated_at = now()
          WHERE id = $1::bigint`,
        [id, dto?.course_id === undefined ? cur.course_id : (dto.course_id || null),
          money.fee_minor, appliedDiscount, netAfterApplied, plan, money.first_payment_minor,
          dto?.plan_note === undefined ? cur.plan_note : dto.plan_note,
          dto?.start_date === undefined ? cur.start_date : this.date(dto.start_date),
          dto?.counsellor_id === undefined ? cur.counsellor_id : (dto.counsellor_id || null),
          dto?.remarks === undefined ? cur.remarks : dto.remarks,
          money.gross_fee_minor, money.discount_type, money.discount_value, appliedDiscount,
          appStatus, requestedFull, capMinorVal, requestedBy, approvedBy, money.exam_fee_minor],
      );
      // Net moved → reconcile any unpaid payment-plan schedule to the new net (Due is
      // computed live everywhere as net − paid, so it reconciles regardless).
      if (this.plans && Number(cur.net_fee_minor) !== netAfterApplied) {
        try { await this.plans.reconcileToNet(c, id); } catch { /* plan reconcile is best-effort */ }
      }
      if (dto?.training_mode !== undefined) {
        await c.query(`UPDATE enrolment SET training_mode = $2 WHERE id = $1::bigint`, [id, trainingMode(dto.training_mode)]);
      }
      await this.activity(c, Number(cur.lead_id), me.id, `Enrolment ${cur.enrolment_no} updated`);
      if (discountChanged && appStatus === 'pending') {
        await this.activity(c, Number(cur.lead_id), me.id,
          `Discount above cap on ${cur.enrolment_no} — over-cap portion held for approval.`);
      }
    });
    return { id, ok: true, discount_approval_status: appStatus, discount_over_cap: appStatus === 'pending' };
  }

  /* ============================ OVER-CAP DISCOUNT APPROVAL (dev/103) ============================ */

  /** The pending over-cap discount queue — scoped (an approver sees their branch/vertical). */
  async pendingDiscountApprovals(scope: ResolvedScope, userId?: number) {
    const params: unknown[] = [];
    const w = this.resolver.buildScopeWhere(scope, ENROLMENT_SCOPE_COLS, params);
    const rows = await this.db.query<any>(
      `SELECT e.id, e.enrolment_no, e.branch_id, e.vertical_id, e.course_id,
              (SELECT CASE WHEN count(*) = 1 THEN max(el.course_level_id) END FROM enrolment_level el WHERE el.enrolment_id = e.id) AS course_level_id, e.fee_minor, e.discount_minor, e.net_fee_minor,
              e.discount_requested_minor, e.discount_cap_minor, e.discount_approval_status,
              e.created_at, l.full_name AS lead_name, l.phone AS lead_phone,
              c.name AS course_name, b.name AS branch_name, v.name AS vertical_name,
              ru.name AS requested_by_name
         FROM enrolment e
         LEFT JOIN lead l ON l.id = e.lead_id
         JOIN branch b ON b.id = e.branch_id
         JOIN vertical v ON v.id = e.vertical_id
         LEFT JOIN m_course c ON c.id = e.course_id
         LEFT JOIN "user" ru ON ru.id = e.discount_requested_by
        WHERE e.deleted_at IS NULL AND e.discount_approval_status = 'pending' AND ${w}
        ORDER BY e.created_at ASC
        LIMIT 200`,
      params,
    );
    // 16 Dec 2026 — each row goes to the people its Discount Master rule names ("Approved by").
    if (userId == null || !this.discountMaster) return rows;
    const out: any[] = [];
    for (const r of rows) {
      const ctx = this.discountCtxOf(r);
      if (await this.canApproveDiscount(userId, ctx)) {
        const cap = await this.discountMaster.resolveCap(ctx);
        out.push({ ...r, rule_name: cap?.name ?? null });
      }
    }
    return out;
  }

  /** The Discount Master scope of an enrolment row. */
  private discountCtxOf(r: any) {
    const n = (v: any) => (v == null ? null : Number(v));
    return { branch_id: n(r.branch_id), vertical_id: n(r.vertical_id), course_id: n(r.course_id), course_level_id: n(r.course_level_id) };
  }

  /** Throws unless the caller is named by the enrolment's Discount Master rule. */
  private async assertDiscountApprover(cur: any, userId: number) {
    // a one-level enrolment is decided against that level's rule, as when it was saved
    const lv = await this.db.one<{ course_level_id: string | null }>(
      `SELECT CASE WHEN count(*) = 1 THEN max(course_level_id) END AS course_level_id FROM enrolment_level WHERE enrolment_id = $1::bigint`,
      [Number(cur.id)]);
    const ctx = this.discountCtxOf({ ...cur, course_level_id: lv?.course_level_id ?? null });
    if (!(await this.canApproveDiscount(userId, ctx))) {
      const cap = this.discountMaster ? await this.discountMaster.resolveCap(ctx) : null;
      throw new ForbiddenException(`Only ${approverRolesOf(cap).join(', ')} (or Super Admin) can decide this discount — set under "Approved by" in the Discount Master.`);
    }
  }

  /** APPROVE the over-cap discount — discount.approve holder only (route-guarded). Applies the
   *  FULL requested discount, recomputes Net/Due and reconciles the plan. */
  async approveDiscount(id: number, dto: any, me: { id: number }, scope: ResolvedScope) {
    const cur = await this.get(id, scope);
    if (cur.discount_approval_status !== 'pending') {
      throw new BadRequestException(`${cur.enrolment_no} has no over-cap discount awaiting approval.`);
    }
    await this.assertDiscountApprover(cur, Number(me.id));
    if (cur.discount_requested_by != null && Number(cur.discount_requested_by) === Number(me.id)) {
      throw new BadRequestException('You cannot approve your own discount request. Ask another authorized user.');
    }
    const requested = Number(cur.discount_requested_minor);
    const fee = Number(cur.fee_minor);
    const applied = Math.min(requested, fee);
    const net = fee - applied;
    if (net < Number(cur.paid_minor)) {
      throw new BadRequestException('Approving would set the net below what has already been collected.');
    }
    const remarks = dto?.remarks ?? dto?.note ?? null;
    await this.db.tx(async (c) => {
      await c.query(
        `UPDATE enrolment SET discount_minor = $2::bigint, discount_amount_minor = $2::bigint,
                net_fee_minor = $3::bigint, discount_approval_status = 'approved',
                discount_approved_by = $4::bigint, discount_approved_at = now(),
                discount_approval_remarks = $5, updated_at = now()
          WHERE id = $1::bigint`, [id, applied, net, me.id, remarks]);
      if (this.plans) { try { await this.plans.reconcileToNet(c, id); } catch { /* best-effort */ } }
      await this.activity(c, Number(cur.lead_id), me.id,
        `Over-cap discount on ${cur.enrolment_no} approved — full discount ₹${(applied / 100).toFixed(2)} applied.`);
    });
    return { id, discount_approval_status: 'approved', discount_minor: applied, net_fee_minor: net };
  }

  /** REJECT the over-cap discount — discount.approve holder only. The discount stays at the cap. */
  async rejectDiscount(id: number, dto: any, me: { id: number }, scope: ResolvedScope) {
    const cur = await this.get(id, scope);
    if (cur.discount_approval_status !== 'pending') {
      throw new BadRequestException(`${cur.enrolment_no} has no over-cap discount awaiting approval.`);
    }
    await this.assertDiscountApprover(cur, Number(me.id));
    const remarks = String(dto?.remarks ?? dto?.reason ?? dto?.note ?? '').trim();
    if (!remarks) throw new BadRequestException('A reason (remarks) is required to reject a discount request.');
    await this.db.query(
      `UPDATE enrolment SET discount_approval_status = 'rejected', discount_approved_by = $2::bigint,
              discount_approved_at = now(), discount_approval_remarks = $3, updated_at = now()
        WHERE id = $1::bigint`, [id, me.id, remarks]);
    await this.db.tx(async (c) => {
      await this.activity(c, Number(cur.lead_id), me.id,
        `Over-cap discount on ${cur.enrolment_no} rejected — discount stays at the cap. ${remarks}`);
    });
    return { id, discount_approval_status: 'rejected', discount_minor: Number(cur.discount_minor) };
  }

  /** CANCEL — the reversible end state. It frees the lead to enrol again (the partial
   *  unique index), which is what a genuine re-admission needs. */
  async cancel(id: number, dto: any, me: { id: number }, scope: ResolvedScope) {
    const cur = await this.get(id, scope);
    if (Number(cur.paid_minor) > 0) {
      throw new BadRequestException(
        `${cur.enrolment_no} has ${(Number(cur.paid_minor) / 100).toFixed(2)} collected against it. `
        + 'Cancelling would leave money with no enrolment — refund it (Finance › Refunds) or reverse the payment if it was entered in error, then cancel.',
      );
    }
    await this.db.tx(async (c) => {
      await c.query(
        `UPDATE enrolment SET status = 'cancelled', remarks = COALESCE($2, remarks), updated_at = now()
          WHERE id = $1::bigint`,
        [id, dto?.reason ?? null],
      );
      await c.query(
        `UPDATE approval_request SET status = 'rejected', decided_at = now(), note = 'Enrolment cancelled'
          WHERE entity_type = 'enrolment' AND entity_id = $1::bigint AND status = 'pending'`,
        [id],
      );
      await this.activity(c, Number(cur.lead_id), me.id, `Enrolment ${cur.enrolment_no} cancelled`);
    });
    return { id, status: 'cancelled' };
  }

  /**
   * DELETE AN ENROLMENT (client 5 Nov, point 4: "Delete for any enrolment, admission"). Any
   * enrolment can go, including one with money against it. Nothing is erased from the books:
   *   · each live receipt is REVERSED (kept, numbered, marked "Reversed — enrolment deleted:
   *     <reason>"), so it drops out of every collection total exactly like Reverse Payment;
   *   · the payment plan is cancelled (its versions stay in the payment terms history);
   *   · a DRAFT invoice is deleted; pending approvals on it are cancelled.
   * Refused only while an ISSUED / PAID GST invoice exists: a tax invoice is cancelled through
   * Invoices first (a legal document cannot silently disappear). With money involved a reason
   * is required. The enrolment itself is soft-deleted (deleted_at), as everywhere else.
   */
  async impactOfRemove(id: number, scope: ResolvedScope) {
    const cur = await this.get(id, scope);
    const receipts = await this.db.query<any>(
      `SELECT id, receipt_no, amount_minor FROM fee_receipt WHERE enrolment_id = $1::bigint AND deleted_at IS NULL ORDER BY received_at, id`, [id]);
    const invoices = await this.db.query<any>(
      `SELECT id, invoice_no, status FROM gst_invoice WHERE enrolment_id = $1::bigint AND deleted_at IS NULL AND status <> 'cancelled'`, [id]);
    const issued = invoices.filter((i) => i.status === 'issued' || i.status === 'paid');
    return {
      id, enrolment_no: cur.enrolment_no,
      receipts: receipts.length, received_minor: receipts.reduce((a, r) => a + Number(r.amount_minor), 0),
      receipt_nos: receipts.map((r) => r.receipt_no),
      draft_invoices: invoices.length - issued.length,
      blocked_by: issued.map((i) => i.invoice_no || `Invoice #${i.id}`),
      reason_required: receipts.length > 0,
    };
  }

  async remove(id: number, me: { id: number }, scope: ResolvedScope, dto: any = {}) {
    const cur = await this.get(id, scope);
    const imp = await this.impactOfRemove(id, scope);
    if (imp.blocked_by.length) {
      throw new BadRequestException(
        `${cur.enrolment_no} has GST invoice ${imp.blocked_by.join(', ')} issued. Cancel the invoice first (Invoices → Cancel), then delete the enrolment.`);
    }
    const reason = String(dto?.reason ?? '').trim();
    if (imp.reason_required && !reason) {
      throw new BadRequestException(
        `${cur.enrolment_no} has ${imp.receipts} payment(s) of ₹${(imp.received_minor / 100).toFixed(2)} — give a reason; the receipts will be marked Reversed.`);
    }
    const why = `Enrolment ${cur.enrolment_no} deleted${reason ? ` — ${reason}` : ''}`.slice(0, 1000);
    const orgId = Number(cur.org_id ?? (await this.db.one<{ id: string }>(`SELECT id FROM organisation ORDER BY id LIMIT 1`))?.id);
    await this.db.tx(async (c) => {
      // 1) receipts: reversed, never erased (same columns as Reverse Payment)
      const recs = await c.query<{ id: string; amount_minor: string; mode: string }>(
        `UPDATE fee_receipt SET deleted_at = now(), deleted_by = $2::bigint, reversal_status = 'reversed',
                reversal_reason = $3, reversed_by = $2::bigint, reversed_at = now(),
                reversal_requested_by = COALESCE(reversal_requested_by, $2::bigint),
                reversal_requested_at = COALESCE(reversal_requested_at, now())
          WHERE enrolment_id = $1::bigint AND deleted_at IS NULL
        RETURNING id, amount_minor, mode`, [id, me.id, why]);
      for (const r of recs.rows) {
        await c.query(`DELETE FROM installment_payment WHERE fee_receipt_id = $1::bigint`, [Number(r.id)]);
        await c.query(
          `INSERT INTO audit_log (org_id, actor_id, entity_type, entity_id, action, before, after)
           VALUES ($1, $2, 'fee_receipt', $3::bigint, 'update', $4, $5)`,
          [orgId, me.id, Number(r.id), JSON.stringify({ amount_minor: Number(r.amount_minor), mode: r.mode }),
            JSON.stringify({ reversal_status: 'reversed', reason: why })]);
      }
      // 2) payment plan(s): cancelled; the history keeps every version
      const plans = await c.query<{ id: string }>(
        `UPDATE payment_plan SET status = 'cancelled', deleted_at = now(), deleted_by = $2::bigint, updated_at = now()
          WHERE enrolment_id = $1::bigint AND deleted_at IS NULL RETURNING id`, [id, me.id]);
      if (plans.rows.length) await recordPlanHistory(c, id, null, 'deleted', me.id, why);
      // 3) draft invoices go; pending approvals are withdrawn
      await c.query(`UPDATE gst_invoice SET deleted_at = now(), deleted_by = $2::bigint
                      WHERE enrolment_id = $1::bigint AND deleted_at IS NULL AND status = 'draft'`, [id, me.id]);
      await c.query(`UPDATE approval_request SET status = 'rejected', decided_at = now(), note = 'Enrolment deleted'
                      WHERE entity_type = 'enrolment' AND entity_id = $1::bigint AND status = 'pending'`, [id]);
      // 4) the enrolment
      await c.query(`UPDATE enrolment SET deleted_at = now(), deleted_by = $2::bigint, updated_at = now() WHERE id = $1::bigint`, [id, me.id]);
      await c.query(
        `INSERT INTO audit_log (org_id, actor_id, entity_type, entity_id, action, before, after)
         VALUES ($1, $2, 'enrolment', $3::bigint, 'delete', $4, $5)`,
        [orgId, me.id, id, JSON.stringify({ enrolment_no: cur.enrolment_no, status: cur.status, net_fee_minor: Number(cur.net_fee_minor) }),
          JSON.stringify({ reason: reason || null, receipts_reversed: recs.rows.length })]);
      if (cur.lead_id) await this.activity(c, Number(cur.lead_id), me.id, why + (recs.rows.length ? ` · ${recs.rows.length} receipt(s) reversed` : ''));
    });
    return { id, ok: true, receipts_reversed: imp.receipts };
  }

  /* ---------------------------------------------------------------- helpers */

  /**
   * Money in, exactly. `net = fee - discount` is RECOMPUTED here — the client may send a
   * net, and we ignore it. A net that disagrees with its own fee and discount is the
   * kind of thing that is only discovered by an accountant, in April.
   */
  normaliseMoney(dto: any): { fee_minor: number; discount_minor: number; net_fee_minor: number; first_payment_minor: number;
      discount_type: EnrolmentDiscountType; discount_value: number; gross_fee_minor: number; discount_amount_minor: number;
      exam_fee_minor: number } {
    const m = (rup: unknown, minor: unknown, label: string): number => {
      try {
        const v = minor !== undefined && minor !== null ? Math.trunc(Number(minor)) : rupeesToMinor(rup);
        if (!Number.isFinite(v) || v < 0) throw new Error(`${label} cannot be negative`);
        return v;
      } catch (e) { throw new BadRequestException(`${label}: ${(e as Error).message}`); }
    };
    const fee_minor = m(dto?.fee, dto?.fee_minor, 'Total fee');

    // ITEM 4 — a discount is EITHER an amount (₹) OR a percentage (%), on the gross fee. The
    // discount AMOUNT + NET are recomputed here (the client never dictates the net). Legacy
    // callers that send only `discount`/`discount_minor` are read as an amount discount.
    const rawType = String(dto?.discount_type ?? '').trim().toLowerCase();
    let discount: ReturnType<typeof computeEnrolmentDiscount>;
    if (rawType === 'percent') {
      const pct = Number(dto?.discount_value ?? dto?.discount_pct ?? 0);
      try { discount = computeEnrolmentDiscount(fee_minor, 'percent', pct); }
      catch (e) { throw new BadRequestException((e as Error).message); }
    } else if (rawType === 'amount') {
      const amt = dto?.discount_value != null && String(dto.discount_value).trim() !== ''
        ? m(undefined, dto.discount_value, 'Discount') : m(dto?.discount, dto?.discount_minor, 'Discount');
      if (amt > fee_minor) throw new BadRequestException('The discount cannot be more than the total fee.');
      discount = computeEnrolmentDiscount(fee_minor, 'amount', amt);
    } else if (rawType === 'none') {
      discount = computeEnrolmentDiscount(fee_minor, 'none', 0);
    } else {
      // no explicit type — infer from the legacy amount field.
      const amt = m(dto?.discount, dto?.discount_minor, 'Discount');
      if (amt > fee_minor) throw new BadRequestException('The discount cannot be more than the total fee.');
      discount = computeEnrolmentDiscount(fee_minor, amt > 0 ? 'amount' : 'none', amt);
    }
    const first_payment_minor = m(dto?.first_payment, dto?.first_payment_minor, 'First payment');
    // EXAM FEE (dev/140 item 3) — an add-on collected ON TOP of Net. It is NEVER discounted and
    // NEVER part of the instalment plan; it only raises Total payable and the collectible Balance.
    const exam_fee_minor = dto?.exam_fee_minor != null && String(dto.exam_fee_minor).trim() !== ''
      ? Math.max(0, Math.trunc(Number(dto.exam_fee_minor)))
      : (dto?.exam_fee != null && String(dto.exam_fee).trim() !== '' ? Math.max(0, m(dto.exam_fee, undefined, 'Exam fee')) : 0);
    return {
      fee_minor, discount_minor: discount.discount_amount_minor, net_fee_minor: discount.net_fee_minor,
      first_payment_minor,
      discount_type: discount.discount_type, discount_value: discount.discount_value,
      gross_fee_minor: discount.gross_fee_minor, discount_amount_minor: discount.discount_amount_minor,
      exam_fee_minor,
    };
  }

  /** DEF-S16-02's sibling: identical shape, one call away from the identical bug. */
  /**
   * SALE CLOSURE LEVELS (client 3 Sep, F1). Resolves `dto.levels` against the course's level
   * master into line-items and rewrites the money the rest of create() normalises: Total fee =
   * Σ level fees, exam fee = Σ level exam fees, discount = the overall discount on the total, or
   * the Σ of the per-level discounts when `discount_scope` = 'level'. Null when no levels were sent.
   */
  private async resolveSaleLevels(dto: any): Promise<null | { levels: ResolvedLevel[]; scope: DiscountScope; moneyDto: any }> {
    if (!Array.isArray(dto?.levels) || !dto.levels.length || !dto?.course_id) return null;
    const courseId = Number(dto.course_id);
    const rows = await this.db.query<any>(
      `SELECT id, code, label, fee_minor, exam_fee_minor FROM course_level
        WHERE course_id = $1::bigint AND is_active ORDER BY ordering, id`, [courseId]);
    if (!rows.length) throw new BadRequestException('This course has no levels configured — enrol it on its Standard Fee instead.');
    const master: MasterLevel[] = rows.map((r) => ({ id: Number(r.id), code: String(r.code), label: r.label ?? null,
      fee_minor: Number(r.fee_minor ?? 0), exam_fee_minor: Number(r.exam_fee_minor ?? 0) }));
    const std = await this.db.one<any>(`SELECT meta->>'fee' AS fee FROM m_course WHERE id = $1::bigint`, [courseId]);
    const stdMinor = Number(std?.fee ?? 0) > 0 ? Math.round(Number(std.fee) * 100) : 0;
    const scope: DiscountScope = String(dto?.discount_scope ?? '').trim().toLowerCase() === 'level' ? 'level' : 'overall';
    let levels: ResolvedLevel[];
    try { levels = resolveLevels(master, dto.levels, scope, stdMinor); }
    catch (e) { throw new BadRequestException((e as Error).message); }
    const total = sumLevelFees(levels);
    const moneyDto = { ...dto, fee: undefined, fee_minor: total, exam_fee: undefined, exam_fee_minor: sumLevelExamFees(levels) };
    if (scope === 'level') {
      const disc = sumLevelDiscounts(levels);
      if (disc > total) throw new BadRequestException('The level discounts cannot exceed the total fee.');
      Object.assign(moneyDto, { discount_type: disc > 0 ? 'amount' : 'none', discount_value: undefined, discount: undefined, discount_minor: disc });
    }
    return { levels, scope, moneyDto };
  }

  private date(v: unknown): string | null {
    return requireDateString(v, () => {
      throw new BadRequestException('The start date must be a date.');
    });
  }

  private async assertQuotationUsable(quotationId: number, leadId: number) {
    const q = await this.db.one<any>(
      `SELECT id, lead_id, status, quote_no FROM quotation WHERE id = $1::bigint AND deleted_at IS NULL`,
      [quotationId],
    );
    if (!q) throw new NotFoundException('Quotation not found');
    if (Number(q.lead_id) !== leadId) throw new BadRequestException(`${q.quote_no} belongs to a different lead.`);
    if (q.status !== 'accepted') throw new BadRequestException(`${q.quote_no} is ${q.status} — only an accepted quotation converts to an enrolment.`);
  }

  private async leadInScope(leadId: number, scope: ResolvedScope) {
    const params: unknown[] = [leadId];
    const lw = this.resolver.buildScopeWhere(scope, {
      owner: 'l.owner_id', team: 'l.team_id', branch: 'l.branch_id',
      vertical: 'l.vertical_id', pipeline: 'l.pipeline_id', campaign: 'l.campaign_id',
    }, params);
    const lead = await this.db.one<any>(
      `SELECT l.id, l.org_id, l.branch_id, l.vertical_id, l.pipeline_id, l.campaign_id,
              l.owner_id, l.team_id, l.full_name, l.stage_id
         FROM lead l
        WHERE l.id = $1::bigint AND l.deleted_at IS NULL AND ${lw}`,
      params,
    );
    if (!lead) throw new NotFoundException('Lead not found (or outside your access)');
    return lead;
  }

  /**
   * "Sale closure = enrolment" means the LEAD must show as won. The won stage is found
   * from the pipeline's OWN stage set by its `stage_type` tag (migration 011) — not by a
   * hard-coded name, because the client edits his stages in the Stage Configurator.
   * If the pipeline has no won stage we do NOT invent one and we do NOT fail: a stage
   * taxonomy must never block revenue.
   */
  private async winLead(
    c: any,
    /** THE LEAD — explicitly typed, because the alternative was DEF-S5-01: an `any` let
     *  settleApproval() hand this the ENROLMENT row and update the wrong lead. */
    lead: { id: number; pipeline_id: number | string | null; stage_id: number | string | null },
    actorId: number,
    enrolmentNo: string,
  ) {
    if (!lead.id) throw new Error('winLead: no lead id — refusing to update an unknown row');
    if (!lead.pipeline_id) return;
    const st = await c.query(
      `SELECT id, name FROM pipeline_stage
        WHERE pipeline_id = $1::bigint AND stage_type = 'won' AND is_active
        ORDER BY sort_order LIMIT 1`,
      [lead.pipeline_id],
    );
    const stage = st.rows[0];
    if (!stage) return;
    // dev/95 item 2 — winning a lead auto-sets its Lead Status to WON, keyed on the status
    // master CODE (not a configurable name), idempotent. Runs even when the lead is already on
    // the won stage but its status had drifted, so a converted lead always ends up status Won.
    await c.query(
      `UPDATE lead SET status_id = ms.id, updated_at = now()
         FROM m_status ms
        WHERE lead.id = $1::bigint AND ms.org_id = lead.org_id AND ms.code = 'WON'
          AND lead.status_id IS DISTINCT FROM ms.id`,
      [lead.id],
    );
    if (Number(lead.stage_id) === Number(stage.id)) return;
    await c.query(`UPDATE lead SET stage_id = $2::bigint, updated_at = now() WHERE id = $1::bigint`, [lead.id, stage.id]);
    await c.query(
      `INSERT INTO lead_activity (lead_id, org_id, branch_id, type, note, actor_id, to_value)
       SELECT l.id, l.org_id, l.branch_id, 'stage_change', $2, $3::bigint, $4::jsonb
         FROM lead l WHERE l.id = $1::bigint`,
      [lead.id, `Won — enrolled (${enrolmentNo})`, actorId, JSON.stringify({ stage_id: Number(stage.id), stage: stage.name })],
    );
  }

  /** See QuotationService.activity — org_id/branch_id are NOT NULL and come from the lead. */
  private async activity(c: any, leadId: number, actorId: number, note: string) {
    await c.query(
      `INSERT INTO lead_activity (lead_id, org_id, branch_id, type, note, actor_id)
       SELECT l.id, l.org_id, l.branch_id, 'note', $2, $3::bigint
         FROM lead l WHERE l.id = $1::bigint`,
      [leadId, note, actorId],
    );
  }

  /* ======================================================================= */
  /* ADMISSION JOURNEY (migration 075) — the intake funnel + approval gates.  */
  /* The stage timeline is assembled by the shared admission-journey.util; the */
  /* transition endpoints below persist the workflow stages (approved onward)  */
  /* and write an admission_event each. Scope is enforced on load.             */
  /* ======================================================================= */

  /** A scoped, lightweight load of the columns the admission workflow needs (404 if out of scope). */
  private async admissionRow(id: number, scope: ResolvedScope) {
    const params: unknown[] = [id];
    const w = this.resolver.buildScopeWhere(scope, ENROLMENT_SCOPE_COLS, params);
    const e = await this.db.one<any>(
      `SELECT e.id, e.enrolment_no, e.org_id, e.branch_id, e.vertical_id, e.lead_id,
              e.student_profile_id AS student_id, e.admission_stage, e.status
         FROM enrolment e
        WHERE e.id = $1::bigint AND e.deleted_at IS NULL AND ${w}`,
      params,
    );
    if (!e) throw new NotFoundException('Enrolment not found (or outside your access)');
    return e;
  }

  private async hasPaymentAndInvoice(id: number): Promise<{ payment: boolean; invoice: boolean }> {
    const p = await this.db.one<any>(
      `SELECT count(*)::int AS n FROM fee_receipt WHERE enrolment_id = $1::bigint AND deleted_at IS NULL`, [id]);
    const i = await this.db.one<any>(
      `SELECT count(*)::int AS n FROM gst_invoice
        WHERE enrolment_id = $1::bigint AND deleted_at IS NULL AND status IN ('issued','paid') AND invoice_no IS NOT NULL`, [id]);
    return { payment: Number(p?.n ?? 0) > 0, invoice: Number(i?.n ?? 0) > 0 };
  }

  private async logAdmissionEvent(c: any, e: any, stage: string, note: string | null, actorId: number) {
    await c.query(
      `INSERT INTO admission_event (org_id, branch_id, vertical_id, enrolment_id, student_id, stage, note, changed_by)
       VALUES ($1::bigint, $2::bigint, $3::bigint, $4::bigint, $5::bigint, $6::varchar, $7, $8::bigint)`,
      [e.org_id, e.branch_id ?? null, e.vertical_id ?? null, e.id, e.student_id ?? null, stage, note, actorId],
    );
  }

  /** APPROVE — only an admission.approve holder (route-guarded). Requires payment + invoice. */
  async approveAdmission(id: number, dto: any, me: { id: number }, scope: ResolvedScope) {
    const e = await this.admissionRow(id, scope);
    if (e.admission_stage === 'rejected') throw new BadRequestException(`${e.enrolment_no} was rejected and cannot be approved.`);
    if (stageOrdinal(e.admission_stage) >= stageOrdinal('approved')) {
      throw new BadRequestException(`${e.enrolment_no} is already past approval (${e.admission_stage}).`);
    }
    const { payment, invoice } = await this.hasPaymentAndInvoice(id);
    if (!payment || !invoice) {
      throw new BadRequestException('A payment and an invoice/receipt are required before approval.');
    }
    const remarks = dto?.remarks ?? dto?.note ?? null;
    await this.db.tx(async (c) => {
      await c.query(
        `UPDATE enrolment SET admission_stage = 'approved', admission_approved_by = $2::bigint,
                admission_approved_at = now(), admission_approval_remarks = $3, updated_at = now()
          WHERE id = $1::bigint`, [id, me.id, remarks]);
      await this.logAdmissionEvent(c, e, 'approved', remarks ? `Approved — ${remarks}` : 'Admission & payment approved', me.id);
    });
    return { id, admission_stage: 'approved' };
  }

  /** CONFIRM — capture the student's confirmation. Only from `approved`. */
  async confirmAdmission(id: number, dto: any, me: { id: number }, scope: ResolvedScope) {
    const e = await this.admissionRow(id, scope);
    if (e.admission_stage !== 'approved') {
      throw new BadRequestException(`Student confirmation is only recorded after approval. ${e.enrolment_no} is ${e.admission_stage}.`);
    }
    const via = String(dto?.student_confirmed_via ?? dto?.via ?? '').trim();
    if (!via) throw new BadRequestException('The confirmation method (student_confirmed_via) is required.');
    const note = dto?.note ?? dto?.student_confirmation_note ?? null;
    await this.db.tx(async (c) => {
      await c.query(
        `UPDATE enrolment SET admission_stage = 'student_confirmed', student_confirmed_at = now(),
                student_confirmed_via = $2::varchar, student_confirmation_note = $3,
                confirmation_captured_by = $4::bigint, updated_at = now()
          WHERE id = $1::bigint`, [id, via, note, me.id]);
      await this.logAdmissionEvent(c, e, 'student_confirmed', `Student confirmed via ${via}${note ? ` — ${note}` : ''}`, me.id);
    });
    return { id, admission_stage: 'student_confirmed' };
  }

  /** ADMIT — convert to admission. Only from `student_confirmed`. */
  async admitAdmission(id: number, dto: any, me: { id: number }, scope: ResolvedScope) {
    const e = await this.admissionRow(id, scope);
    if (e.admission_stage !== 'student_confirmed') {
      throw new BadRequestException(`Convert-to-admission is only allowed after student confirmation. ${e.enrolment_no} is ${e.admission_stage}.`);
    }
    await this.db.tx(async (c) => {
      await c.query(
        `UPDATE enrolment SET admission_stage = 'admitted', admitted_at = now(), admitted_by = $2::bigint, updated_at = now()
          WHERE id = $1::bigint`, [id, me.id]);
      await this.logAdmissionEvent(c, e, 'admitted', dto?.note ?? 'Converted to admission', me.id);
    });
    return { id, admission_stage: 'admitted' };
  }

  /** REJECT — an admission.approve holder rejects with remarks (required). */
  async rejectAdmission(id: number, dto: any, me: { id: number }, scope: ResolvedScope) {
    const e = await this.admissionRow(id, scope);
    if (e.admission_stage === 'admitted') throw new BadRequestException(`${e.enrolment_no} is already admitted and cannot be rejected.`);
    if (e.admission_stage === 'rejected') throw new BadRequestException(`${e.enrolment_no} is already rejected.`);
    const remarks = String(dto?.remarks ?? dto?.reason ?? dto?.note ?? '').trim();
    if (!remarks) throw new BadRequestException('A reason (remarks) is required to reject an admission.');
    await this.db.tx(async (c) => {
      await c.query(
        `UPDATE enrolment SET admission_stage = 'rejected', admission_rejected_reason = $2,
                admission_rejected_by = $3::bigint, admission_rejected_at = now(), updated_at = now()
          WHERE id = $1::bigint`, [id, remarks, me.id]);
      await this.logAdmissionEvent(c, e, 'rejected', `Rejected — ${remarks}`, me.id);
    });
    return { id, admission_stage: 'rejected' };
  }

}
