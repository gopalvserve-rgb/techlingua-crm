import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { ScopeResolverService } from '../rbac/scope-resolver.service';
import { ResolvedScope } from '../rbac/rbac.types';
import { PLAN_SCOPE_COLS } from './plan.service';
import { MessagingService } from '../messaging/messaging.service';
import { SettingsService } from '../common/settings.service';
import { formatINR } from '../common/money.util';
import { buildPhoneSearch } from '../common/phone.util';
import { DEFAULT_FEE_REMINDER, FeeReminderConfig } from './reminder.worker';
import { installmentCountSql } from './schedule.util';

interface Me { id: number; name: string }

/**
 * FEE DUES & AGEING (Phase 3 Batch 2). Outstanding fee per student / enrolment /
 * installment, bucketed by how overdue it is — computed in IST from each due's date.
 *
 * TWO SOURCES OF A DUE, one honest view:
 *   1) INSTALLMENT dues  — a scheduled installment with outstanding > 0 (its own due date);
 *   2) UNPLANNED dues    — an active enrolment with an outstanding balance but no payment
 *                          plan yet (dated by its start date). Without this, an enrolment
 *                          the counsellor never put on a plan would silently owe nothing.
 *
 * AGEING IS IST. Buckets are computed against `(now() AT TIME ZONE 'Asia/Kolkata')::date`
 * so a due that flips overdue at IST midnight flips here too, not at UTC midnight (which
 * for India is 05:30 the previous evening — a whole day early on every ageing report).
 *
 * BUCKETS: not_due (due in the future) · 0–30 · 31–60 · 61–90 · 90+ days overdue.
 */

export const BUCKETS = ['not_due', 'b_0_30', 'b_31_60', 'b_61_90', 'b_90_plus'] as const;
export type Bucket = (typeof BUCKETS)[number];
export const BUCKET_LABEL: Record<Bucket, string> = {
  not_due: 'Not due', b_0_30: '0–30 days', b_31_60: '31–60 days', b_61_90: '61–90 days', b_90_plus: '90+ days',
};

/** FB-2026-060 - a yyyy-mm-dd day, or nothing. Never interpolated: it is still a bound param. */
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.trim());

/** The overdue-days -> bucket CASE, shared by list + summary so they cannot disagree. */
const BUCKET_CASE = `CASE
    WHEN d.days_overdue < 0 THEN 'not_due'
    WHEN d.days_overdue <= 30 THEN 'b_0_30'
    WHEN d.days_overdue <= 60 THEN 'b_31_60'
    WHEN d.days_overdue <= 90 THEN 'b_61_90'
    ELSE 'b_90_plus' END`;

/**
 * FB-2026-025 (client, 27 Nov 2026) - "put the sorting option here too, like the Leads list;
 * it will be the newest-first system". Fee Management had no sort control at all and came back
 * ordered by how overdue each instalment was, which on screen reads as no order at all.
 * A WHITELIST (never a passthrough) - the key is interpolated into the ORDER BY.
 * The DEFAULT is `recent`, the newest enrolment first, as the client asked for.
 */
export const DUES_SORTS: Record<string, string> = {
  recent: 'd.enrolment_date DESC NULLS LAST, d.enrolment_id DESC',
  oldest: 'd.enrolment_date ASC NULLS LAST, d.enrolment_id ASC',
  overdue: 'd.days_overdue DESC, d.outstanding_minor DESC',
  due_date: 'd.due_date ASC NULLS LAST, d.enrolment_id DESC',
  amount: 'd.outstanding_minor DESC, d.enrolment_id DESC',
  amount_asc: 'd.outstanding_minor ASC, d.enrolment_id DESC',
  student: 'lower(d.student_name) ASC, d.enrolment_id DESC',
  enrolment: 'd.enrolment_no ASC',
};
export const DUES_SORT_DEFAULT = 'recent';

@Injectable()
export class DuesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly resolver: ScopeResolverService,
    private readonly messaging: MessagingService,
    private readonly settings: SettingsService,
  ) {}

  /**
   * The CTE of every outstanding due (installment + unplanned), scoped, in IST.
   *
   * FB-2026-096 — plus, when `includeSettled` is on, a third branch of enrolments that owe
   * NOTHING, so the Fee Management LIST is every active enrolment and not only the ones with a
   * balance. `summary()` leaves it off: the outstanding tiles, the ageing bars and the
   * due/enrolment counts are about money owed, and they must keep meaning exactly what they
   * mean today.
   */
  private duesCte(scope: ResolvedScope, params: unknown[], opts: { includeSettled?: boolean } = {}): string {
    const w1 = this.resolver.buildScopeWhere(scope, PLAN_SCOPE_COLS, params);
    const w2 = this.resolver.buildScopeWhere(scope, PLAN_SCOPE_COLS, params);
    const settledSql = opts.includeSettled ? this.settledBranch(scope, params) : '';
    return `WITH today AS (SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS d),
    due AS (
      -- 1) installment dues
      SELECT 'inst:' || i.id::text AS due_id, 'installment'::text AS source,
             e.id AS enrolment_id, e.enrolment_no, i.plan_id, i.seq_no,
             COALESCE(l.full_name, sp.full_name) AS student_name,
             COALESCE(l.phone, sp.phone) AS student_phone,
             -- FB-2026-065 (re-opened 11 Dec 2026): Fee Management rows carry the WhatsApp number too
             COALESCE(sp.whatsapp_phone, l.whatsapp_phone) AS student_whatsapp,
             COALESCE(l.email, sp.email) AS student_email,
             e.course_id, c.name AS course_name,
             e.branch_id, b.name AS branch_name, e.vertical_id, v.name AS vertical_name,
             e.counsellor_id AS owner_id, u.name AS owner_name,
             e.batch_id, bt.name AS batch_name, bt.trainer_id, tr.name AS trainer_name,
             e.course_status, ssd.label AS course_status_label,
             svi.student_vertical_no AS roll_no,
             (SELECT string_agg(el.code, ', ' ORDER BY el.ordering, el.id)
                FROM enrolment_level el WHERE el.enrolment_id = e.id) AS level_summary,
             COALESCE(NULLIF(e.gross_fee_minor, 0), e.fee_minor) AS total_fee_minor,
             e.net_fee_minor AS net_fee_minor, COALESCE(e.exam_fee_minor, 0) AS exam_fee_minor, e.payment_plan AS fee_plan,
             -- client 31 Oct (11): the CURRENT plan (after any re-setup), not the intent typed at the desk
             -- FB-2026-039: the down payment is NOT one of the instalments it counts
             (SELECT CASE WHEN cp.plan_type = 'full' THEN 'Full payment'
                         ELSE ${installmentCountSql('cp')}::text || ' instalments' END
                FROM payment_plan cp
               WHERE cp.enrolment_id = e.id AND cp.deleted_at IS NULL AND cp.status IN ('active', 'completed')
               ORDER BY cp.id DESC LIMIT 1) AS plan_label,
             -- FB-2026-102 (client, 31 Dec 2026): "any enrollment date or next due date is the
             -- same ... the enrollment date is December 31st, 2026 ... this is the table of the
             -- enrollment [Admissions & Enrolment] and this is the table of the enrollment [Fee
             -- Management], both should be the same. This is a very big problem."
             -- It was COALESCE(e.start_date, e.created_at::date). start_date is the enrolment's
             -- COURSE START date, which the Fee setup form writes from the plan's start date --
             -- so the moment he set the first instalment to 2 January, the column headed
             -- "Enrolment Date" read 2 January too. 3 of the 13 live active enrolments have a
             -- start_date, and on every one of them it equals the first instalment's due date.
             -- Admissions & Enrolment has always printed created_at (the day the enrolment was
             -- made) and so has the Course Enrollment list, so this column now reads the same
             -- source as they do. No stored date moves; start_date keeps its own meaning and
             -- is still what the Fee setup form edits.
             -- (No backticks in this comment: the whole statement is a template literal.)
             e.created_at::date AS enrolment_date,
             i.due_date, i.amount_minor, i.paid_minor,
             (i.amount_minor - i.paid_minor) AS outstanding_minor,
             -- FB-2026-093 (client, 26 Dec 2026): "current due and total balance, both are showing
             -- equal. Current due means the upcoming amount … just the next instalment." His rule,
             -- repeated four times: if an instalment falls due in the CURRENT calendar month that
             -- is the Current Due; if nothing falls due this month it is ZERO — not the balance and
             -- not the arrears ("if the payment does not come in that month then it will show zero
             -- … next month when the calendar changes, in January it will automatically add there").
             -- The month is the IST month (the today CTE), never the UTC one: before 05:30 IST on
             -- the 1st a UTC now() is still last month, which would carry December's instalment into
             -- January's column. Total Balance (balance_minor) is untouched and still the whole
             -- outstanding; outstanding_minor stays the row's own figure, because the ageing
             -- buckets, the sorts and the summary tiles all total it.
             --
             -- FB-2026-101 (client, 30 Dec 2026) — he confirmed the above is right ("this is
             -- absolutely correct") and then asked for the ARREARS to be added in: "in the current
             -- due, current month and in the past month if there is a due, then they both should be
             -- added … suppose someone could not give instalments in November for any reason, that
             -- amount will disappear in December … past instalments, all the balance which is
             -- crossed, that and current month, both should be added and shown here." His reason is
             -- the collection sheet: "how much amount we have to collect in the current month".
             -- So the test is "less than or equal to" this month, not "equal to": everything due in
             -- this IST month or any month before it that is still open. A FUTURE instalment is
             -- still excluded — that is next month's money, and it is what the column was wrong
             -- about in the first place. Only OPEN instalments reach here at all (the WHERE below
             -- keeps amount_minor - paid_minor > 0 and drops waived ones), so a past instalment
             -- that was paid late contributes nothing.
             -- (No backticks in this comment: the whole statement is a template literal.)
             CASE WHEN date_trunc('month', i.due_date) <= date_trunc('month', (SELECT d FROM today))
                  THEN (i.amount_minor - i.paid_minor) ELSE 0 END AS current_due_minor,
             -- FB-2026-101 — the ARREARS part of the figure above, so the column can say how much
             -- of it is already overdue ("you have to write the line according to that") instead of
             -- the screen quietly growing a bigger number than the month's instalment.
             CASE WHEN date_trunc('month', i.due_date) < date_trunc('month', (SELECT d FROM today))
                  THEN (i.amount_minor - i.paid_minor) ELSE 0 END AS past_due_minor,
             -- enrolment-level Balance (Total payable − everything receipted on the enrolment), so the
             -- Fee Management "Balance" column is the true outstanding. Total payable = Net + Exam fee
             -- (dev/140 item 3): the exam fee is collectible, so it counts in the Balance.
             COALESCE((SELECT sum(fr.amount_minor) FROM fee_receipt fr
                        WHERE fr.enrolment_id = e.id AND fr.deleted_at IS NULL), 0) AS enrolment_paid_minor,
             ((e.net_fee_minor + COALESCE(e.exam_fee_minor, 0)) - COALESCE((SELECT sum(fr.amount_minor) FROM fee_receipt fr
                        WHERE fr.enrolment_id = e.id AND fr.deleted_at IS NULL), 0)) AS balance_minor,
             ((SELECT d FROM today) - i.due_date) AS days_overdue
        FROM installment i
        JOIN payment_plan pp ON pp.id = i.plan_id AND pp.status = 'active' AND pp.deleted_at IS NULL
        JOIN enrolment e ON e.id = i.enrolment_id
        LEFT JOIN lead l ON l.id = e.lead_id
        LEFT JOIN student sp ON sp.id = e.student_profile_id AND sp.deleted_at IS NULL
        JOIN branch b ON b.id = e.branch_id
        JOIN vertical v ON v.id = e.vertical_id
        LEFT JOIN m_course c ON c.id = e.course_id
        LEFT JOIN "user" u ON u.id = e.counsellor_id
        LEFT JOIN batch bt ON bt.id = e.batch_id
        LEFT JOIN "user" tr ON tr.id = bt.trainer_id
        LEFT JOIN student_status_def ssd ON ssd.code = e.course_status
        LEFT JOIN student_vertical_id svi ON svi.student_id = e.student_profile_id AND svi.vertical_id = e.vertical_id
       WHERE e.deleted_at IS NULL AND e.status = 'active'
         AND i.status <> 'waived' AND (i.amount_minor - i.paid_minor) > 0 AND ${w1}
      UNION ALL
      -- 2) unplanned enrolment balances (no active plan)
      SELECT 'enr:' || e.id::text AS due_id, 'unplanned'::text AS source,
             e.id AS enrolment_id, e.enrolment_no, NULL::bigint AS plan_id, 1 AS seq_no,
             COALESCE(l.full_name, sp.full_name) AS student_name,
             COALESCE(l.phone, sp.phone) AS student_phone,
             -- FB-2026-065 (re-opened 11 Dec 2026): Fee Management rows carry the WhatsApp number too
             COALESCE(sp.whatsapp_phone, l.whatsapp_phone) AS student_whatsapp,
             COALESCE(l.email, sp.email) AS student_email,
             e.course_id, c.name AS course_name,
             e.branch_id, b.name AS branch_name, e.vertical_id, v.name AS vertical_name,
             e.counsellor_id AS owner_id, u.name AS owner_name,
             e.batch_id, bt.name AS batch_name, bt.trainer_id, tr.name AS trainer_name,
             e.course_status, ssd.label AS course_status_label,
             svi.student_vertical_no AS roll_no,
             (SELECT string_agg(el.code, ', ' ORDER BY el.ordering, el.id)
                FROM enrolment_level el WHERE el.enrolment_id = e.id) AS level_summary,
             COALESCE(NULLIF(e.gross_fee_minor, 0), e.fee_minor) AS total_fee_minor,
             e.net_fee_minor AS net_fee_minor, COALESCE(e.exam_fee_minor, 0) AS exam_fee_minor, e.payment_plan AS fee_plan,
             -- client 31 Oct (11): the CURRENT plan (after any re-setup), not the intent typed at the desk
             -- FB-2026-039: the down payment is NOT one of the instalments it counts
             (SELECT CASE WHEN cp.plan_type = 'full' THEN 'Full payment'
                         ELSE ${installmentCountSql('cp')}::text || ' instalments' END
                FROM payment_plan cp
               WHERE cp.enrolment_id = e.id AND cp.deleted_at IS NULL AND cp.status IN ('active', 'completed')
               ORDER BY cp.id DESC LIMIT 1) AS plan_label,
             -- FB-2026-102 (client, 31 Dec 2026): "any enrollment date or next due date is the
             -- same ... the enrollment date is December 31st, 2026 ... this is the table of the
             -- enrollment [Admissions & Enrolment] and this is the table of the enrollment [Fee
             -- Management], both should be the same. This is a very big problem."
             -- It was COALESCE(e.start_date, e.created_at::date). start_date is the enrolment's
             -- COURSE START date, which the Fee setup form writes from the plan's start date --
             -- so the moment he set the first instalment to 2 January, the column headed
             -- "Enrolment Date" read 2 January too. 3 of the 13 live active enrolments have a
             -- start_date, and on every one of them it equals the first instalment's due date.
             -- Admissions & Enrolment has always printed created_at (the day the enrolment was
             -- made) and so has the Course Enrollment list, so this column now reads the same
             -- source as they do. No stored date moves; start_date keeps its own meaning and
             -- is still what the Fee setup form edits.
             -- (No backticks in this comment: the whole statement is a template literal.)
             e.created_at::date AS enrolment_date,
             COALESCE(e.start_date, e.created_at::date) AS due_date,
             (e.net_fee_minor + COALESCE(e.exam_fee_minor, 0)) AS amount_minor,
             COALESCE(pr.paid_minor, 0) AS paid_minor,
             ((e.net_fee_minor + COALESCE(e.exam_fee_minor, 0)) - COALESCE(pr.paid_minor, 0)) AS outstanding_minor,
             -- FB-2026-093 — an enrolment with NO fee plan has no instalment falling due in any
             -- month, so nothing is due THIS month either: Current Due is zero and Total Balance
             -- carries the whole amount. This is the half he filmed: on these rows Current Due was
             -- literally a second copy of the balance (both read 30,000, and both read 15,000 after
             -- he receipted 15,000 on camera). The row still appears, still ages and still totals —
             -- only the "what is to be paid this month" column stops guessing. Set the fee plan up
             -- with the Fee setup action on the row and the instalments start filling it in.
             -- FB-2026-101 — with no plan there are no past instalments either, so no arrears.
             0::bigint AS current_due_minor,
             0::bigint AS past_due_minor,
             COALESCE(pr.paid_minor, 0) AS enrolment_paid_minor,
             ((e.net_fee_minor + COALESCE(e.exam_fee_minor, 0)) - COALESCE(pr.paid_minor, 0)) AS balance_minor,
             ((SELECT d FROM today) - COALESCE(e.start_date, e.created_at::date)) AS days_overdue
        FROM enrolment e
        LEFT JOIN lead l ON l.id = e.lead_id
        LEFT JOIN student sp ON sp.id = e.student_profile_id AND sp.deleted_at IS NULL
        JOIN branch b ON b.id = e.branch_id
        JOIN vertical v ON v.id = e.vertical_id
        LEFT JOIN m_course c ON c.id = e.course_id
        LEFT JOIN "user" u ON u.id = e.counsellor_id
        LEFT JOIN batch bt ON bt.id = e.batch_id
        LEFT JOIN "user" tr ON tr.id = bt.trainer_id
        LEFT JOIN student_status_def ssd ON ssd.code = e.course_status
        LEFT JOIN student_vertical_id svi ON svi.student_id = e.student_profile_id AND svi.vertical_id = e.vertical_id
        LEFT JOIN LATERAL (SELECT COALESCE(sum(fr.amount_minor),0) AS paid_minor
                             FROM fee_receipt fr WHERE fr.enrolment_id = e.id AND fr.deleted_at IS NULL) pr ON TRUE
       WHERE e.deleted_at IS NULL AND e.status = 'active'
         AND NOT EXISTS (SELECT 1 FROM payment_plan pp
                          WHERE pp.enrolment_id = e.id AND pp.status = 'active' AND pp.deleted_at IS NULL)
         AND ((e.net_fee_minor + COALESCE(e.exam_fee_minor, 0)) - COALESCE(pr.paid_minor, 0)) > 0 AND ${w2}${settledSql}
    )`;
  }

  /**
   * FB-2026-096 (client, 26 Dec 2026) — "A student converted for two different verticals … both
   * the courses are here [in Admissions & Enrolment] … but in the fees management there is only
   * one enrolment fee … I think this is missing, that all the enrolments created should be seen
   * here. Only then we will be able to find out its current scenario, how much payment we have
   * done."
   *
   * It was never about two verticals. Fee Management is built on OUTSTANDING money: an enrolment
   * appears while it owes something and disappears the moment it is paid up. His live example,
   * Abhishek Kumar, has exactly that shape — SAPFI09-003 (25,000, full payment) was settled and
   * SPE-003 was not, so the screen showed one of his two enrolments. Everything he listed as lost
   * with it — fee setup, reminders, audit history, generating and downloading a receipt, email /
   * WhatsApp, cancel, approval — are the row actions, and a row that is not there has none.
   *
   * So the LIST gets a third branch: an active enrolment that owes nothing, carried with a zero
   * Current Due and a zero balance (Payment Status already reads "Paid" off that). It cannot
   * double-count a row from the other two branches: it requires the balance to be settled AND no
   * open instalment left on an active plan. Ageing is forced to "not due" rather than computed —
   * on an enrolment with nothing to pay, "90+ days overdue" would be a lie.
   */
  private settledBranch(scope: ResolvedScope, params: unknown[]): string {
    const w3 = this.resolver.buildScopeWhere(scope, PLAN_SCOPE_COLS, params);
    return `
      UNION ALL
      -- 3) FB-2026-096: settled enrolments — nothing owed, still on the list
      SELECT 'set:' || e.id::text AS due_id, 'settled'::text AS source,
             e.id AS enrolment_id, e.enrolment_no,
             (SELECT cp.id FROM payment_plan cp
               WHERE cp.enrolment_id = e.id AND cp.deleted_at IS NULL AND cp.status IN ('active', 'completed')
               ORDER BY cp.id DESC LIMIT 1) AS plan_id,
             1 AS seq_no,
             COALESCE(l.full_name, sp.full_name) AS student_name,
             COALESCE(l.phone, sp.phone) AS student_phone,
             COALESCE(sp.whatsapp_phone, l.whatsapp_phone) AS student_whatsapp,
             COALESCE(l.email, sp.email) AS student_email,
             e.course_id, c.name AS course_name,
             e.branch_id, b.name AS branch_name, e.vertical_id, v.name AS vertical_name,
             e.counsellor_id AS owner_id, u.name AS owner_name,
             e.batch_id, bt.name AS batch_name, bt.trainer_id, tr.name AS trainer_name,
             e.course_status, ssd.label AS course_status_label,
             svi.student_vertical_no AS roll_no,
             (SELECT string_agg(el.code, ', ' ORDER BY el.ordering, el.id)
                FROM enrolment_level el WHERE el.enrolment_id = e.id) AS level_summary,
             COALESCE(NULLIF(e.gross_fee_minor, 0), e.fee_minor) AS total_fee_minor,
             e.net_fee_minor AS net_fee_minor, COALESCE(e.exam_fee_minor, 0) AS exam_fee_minor, e.payment_plan AS fee_plan,
             (SELECT CASE WHEN cp.plan_type = 'full' THEN 'Full payment'
                         ELSE ${installmentCountSql('cp')}::text || ' instalments' END
                FROM payment_plan cp
               WHERE cp.enrolment_id = e.id AND cp.deleted_at IS NULL AND cp.status IN ('active', 'completed')
               ORDER BY cp.id DESC LIMIT 1) AS plan_label,
             -- FB-2026-102 (client, 31 Dec 2026): "any enrollment date or next due date is the
             -- same ... the enrollment date is December 31st, 2026 ... this is the table of the
             -- enrollment [Admissions & Enrolment] and this is the table of the enrollment [Fee
             -- Management], both should be the same. This is a very big problem."
             -- It was COALESCE(e.start_date, e.created_at::date). start_date is the enrolment's
             -- COURSE START date, which the Fee setup form writes from the plan's start date --
             -- so the moment he set the first instalment to 2 January, the column headed
             -- "Enrolment Date" read 2 January too. 3 of the 13 live active enrolments have a
             -- start_date, and on every one of them it equals the first instalment's due date.
             -- Admissions & Enrolment has always printed created_at (the day the enrolment was
             -- made) and so has the Course Enrollment list, so this column now reads the same
             -- source as they do. No stored date moves; start_date keeps its own meaning and
             -- is still what the Fee setup form edits.
             -- (No backticks in this comment: the whole statement is a template literal.)
             e.created_at::date AS enrolment_date,
             -- the last date money was scheduled for, so "Next Due Date" is not blank on a
             -- settled row; an enrolment that never had a plan falls back to its own date.
             COALESCE((SELECT max(i.due_date) FROM installment i
                        JOIN payment_plan pp ON pp.id = i.plan_id AND pp.deleted_at IS NULL
                       WHERE i.enrolment_id = e.id),
                      e.start_date, e.created_at::date) AS due_date,
             (e.net_fee_minor + COALESCE(e.exam_fee_minor, 0)) AS amount_minor,
             COALESCE(pr.paid_minor, 0) AS paid_minor,
             0::bigint AS outstanding_minor,
             0::bigint AS current_due_minor,
             -- FB-2026-101 — a fully paid enrolment is in arrears on nothing.
             0::bigint AS past_due_minor,
             COALESCE(pr.paid_minor, 0) AS enrolment_paid_minor,
             ((e.net_fee_minor + COALESCE(e.exam_fee_minor, 0)) - COALESCE(pr.paid_minor, 0)) AS balance_minor,
             -1 AS days_overdue
        FROM enrolment e
        LEFT JOIN lead l ON l.id = e.lead_id
        LEFT JOIN student sp ON sp.id = e.student_profile_id AND sp.deleted_at IS NULL
        JOIN branch b ON b.id = e.branch_id
        JOIN vertical v ON v.id = e.vertical_id
        LEFT JOIN m_course c ON c.id = e.course_id
        LEFT JOIN "user" u ON u.id = e.counsellor_id
        LEFT JOIN batch bt ON bt.id = e.batch_id
        LEFT JOIN "user" tr ON tr.id = bt.trainer_id
        LEFT JOIN student_status_def ssd ON ssd.code = e.course_status
        LEFT JOIN student_vertical_id svi ON svi.student_id = e.student_profile_id AND svi.vertical_id = e.vertical_id
        LEFT JOIN LATERAL (SELECT COALESCE(sum(fr.amount_minor),0) AS paid_minor
                             FROM fee_receipt fr WHERE fr.enrolment_id = e.id AND fr.deleted_at IS NULL) pr ON TRUE
       WHERE e.deleted_at IS NULL AND e.status = 'active'
         AND ((e.net_fee_minor + COALESCE(e.exam_fee_minor, 0)) - COALESCE(pr.paid_minor, 0)) <= 0
         AND NOT EXISTS (SELECT 1 FROM installment i
                           JOIN payment_plan pp ON pp.id = i.plan_id AND pp.status = 'active' AND pp.deleted_at IS NULL
                          WHERE i.enrolment_id = e.id AND i.status <> 'waived'
                            AND (i.amount_minor - i.paid_minor) > 0)
         AND ${w3}`;
  }

  /**
   * FB-2026-060 (Md Alam, 9 Dec 2026) - "Total fees to come tomorrow, next month, next month.
   * Overdue fees to come tomorrow ... how will we filter that fee?" Fee Management could be
   * narrowed by student, branch, vertical, course, trainer, status, owner and ageing bucket, but
   * by no DATE: `due_from` / `due_to` are the window on the instalment's own DUE DATE, so "what
   * is to be collected this month" and "what is already overdue" are one question each.
   */
  async list(scope: ResolvedScope, f: { bucket?: string[]; branch_ids?: number[]; vertical_ids?: number[]; course_ids?: number[]; owner_ids?: number[]; trainer_ids?: number[]; course_status?: string[]; source?: string[]; q?: string; due_from?: string; due_to?: string; limit?: number; sort?: string } = {}) {
    const params: unknown[] = [];
    // FB-2026-096 — every active enrolment is on the LIST, settled ones included, so a student's
    // second course does not vanish from Fee Management the day it is paid up. The `source` filter
    // ('installment' / 'unplanned' / 'settled') is how to narrow back to money actually owed.
    const cte = this.duesCte(scope, params, { includeSettled: true });
    const conds: string[] = [];
    if (f.bucket?.length) { params.push(f.bucket); conds.push(`(${BUCKET_CASE}) = ANY($${params.length}::varchar[])`); }
    if (f.branch_ids?.length) { params.push(f.branch_ids); conds.push(`d.branch_id = ANY($${params.length}::bigint[])`); }
    if (f.vertical_ids?.length) { params.push(f.vertical_ids); conds.push(`d.vertical_id = ANY($${params.length}::bigint[])`); }
    if (f.course_ids?.length) { params.push(f.course_ids); conds.push(`d.course_id = ANY($${params.length}::bigint[])`); }
    if (f.owner_ids?.length) { params.push(f.owner_ids); conds.push(`d.owner_id = ANY($${params.length}::bigint[])`); }
    // TRAINER = the trainer of the student's batch (dev/81 Trainer-role user) on this due's enrolment.
    if (f.trainer_ids?.length) { params.push(f.trainer_ids); conds.push(`d.trainer_id = ANY($${params.length}::bigint[])`); }
    // STATUS = the per-course enrolment status (dev/72 course_status: active/completed/on-hold/…).
    if (f.course_status?.length) { params.push(f.course_status); conds.push(`d.course_status = ANY($${params.length}::varchar[])`); }
    if (f.source?.length) { params.push(f.source); conds.push(`d.source = ANY($${params.length}::varchar[])`); }
    if (f.q) {
      params.push(`%${f.q}%`);
      const like = params.length;
      // FB-2026-100 — Fee Management searches the student's mobile as well as name / enrolment no.
      const phone = buildPhoneSearch(['d.student_phone', 'd.student_whatsapp'], f.q, params);
      conds.push(`(d.enrolment_no ILIKE $${like} OR d.student_name ILIKE $${like}${phone ? ` OR ${phone}` : ''})`);
    }
    // FB-2026-060 - the DUE-date window. A due with no date at all is outside any window.
    if (isDay(f.due_from)) { params.push(f.due_from); conds.push(`d.due_date >= $${params.length}::date`); }
    if (isDay(f.due_to)) { params.push(f.due_to); conds.push(`d.due_date <= $${params.length}::date`); }
    const where = conds.length ? ` WHERE ${conds.join(' AND ')}` : '';
    params.push(Math.min(Number(f.limit ?? 300), 1000));
    // FB-2026-025 - the chosen order decides WHICH rows the cap keeps, so it belongs on the server.
    const orderBy = DUES_SORTS[String(f.sort ?? DUES_SORT_DEFAULT)] ?? DUES_SORTS[DUES_SORT_DEFAULT];
    return this.db.query<any>(
      `${cte}
       SELECT d.*, ${BUCKET_CASE} AS bucket, GREATEST(d.days_overdue, 0) AS overdue_days
         FROM due d${where}
        ORDER BY ${orderBy}
        LIMIT $${params.length}`,
      params,
    );
  }

  /** Totals: overall outstanding, by ageing bucket, by branch, by vertical. */
  async summary(scope: ResolvedScope, f: { branch_ids?: number[]; vertical_ids?: number[]; due_from?: string; due_to?: string } = {}) {
    const params: unknown[] = [];
    const cte = this.duesCte(scope, params);
    const conds: string[] = [];
    if (f.branch_ids?.length) { params.push(f.branch_ids); conds.push(`d.branch_id = ANY($${params.length}::bigint[])`); }
    if (f.vertical_ids?.length) { params.push(f.vertical_ids); conds.push(`d.vertical_id = ANY($${params.length}::bigint[])`); }
    // FB-2026-060 - the ageing bars and the outstanding tiles answer the SAME question as the
    // list below them, so the due-date window applies to both or the page contradicts itself.
    if (isDay(f.due_from)) { params.push(f.due_from); conds.push(`d.due_date >= $${params.length}::date`); }
    if (isDay(f.due_to)) { params.push(f.due_to); conds.push(`d.due_date <= $${params.length}::date`); }
    const where = conds.length ? ` WHERE ${conds.join(' AND ')}` : '';

    const totals = await this.db.one<any>(
      `${cte}
       SELECT COALESCE(sum(d.outstanding_minor),0) AS outstanding_minor,
              count(*) AS due_count,
              count(DISTINCT d.enrolment_id) AS enrolments_with_dues,
              count(*) FILTER (WHERE d.days_overdue > 0) AS overdue_count,
              count(DISTINCT d.enrolment_id) FILTER (WHERE d.days_overdue > 30) AS defaulters,
              COALESCE(sum(d.outstanding_minor) FILTER (WHERE d.days_overdue > 30),0) AS overdue_30_minor
         FROM due d${where}`, params);

    const byBucket = await this.db.query<any>(
      `${cte}
       SELECT ${BUCKET_CASE} AS bucket, COALESCE(sum(d.outstanding_minor),0) AS total_minor, count(*) AS n
         FROM due d${where} GROUP BY 1`, params);
    const bMap = new Map(byBucket.map((r) => [r.bucket, r]));

    const byBranch = await this.db.query<any>(
      `${cte}
       SELECT d.branch_name AS label, COALESCE(sum(d.outstanding_minor),0) AS total_minor
         FROM due d${where} GROUP BY d.branch_name ORDER BY 2 DESC LIMIT 12`, params);
    const byVertical = await this.db.query<any>(
      `${cte}
       SELECT d.vertical_name AS label, COALESCE(sum(d.outstanding_minor),0) AS total_minor
         FROM due d${where} GROUP BY d.vertical_name ORDER BY 2 DESC LIMIT 12`, params);

    return {
      outstanding_minor: Number(totals?.outstanding_minor ?? 0),
      due_count: Number(totals?.due_count ?? 0),
      enrolments_with_dues: Number(totals?.enrolments_with_dues ?? 0),
      overdue_count: Number(totals?.overdue_count ?? 0),
      defaulters: Number(totals?.defaulters ?? 0),
      overdue_30_minor: Number(totals?.overdue_30_minor ?? 0),
      by_bucket: BUCKETS.map((b) => ({
        bucket: b, label: BUCKET_LABEL[b],
        total_minor: Number(bMap.get(b)?.total_minor ?? 0), n: Number(bMap.get(b)?.n ?? 0),
      })),
      by_branch: byBranch.map((r) => ({ label: r.label, total_minor: Number(r.total_minor) })),
      by_vertical: byVertical.map((r) => ({ label: r.label, total_minor: Number(r.total_minor) })),
    };
  }
  /**
   * MANUAL FEE REMINDER (client feedback item 5) — the "Reminder" action icon on the Fee
   * Management (dues) list. Fires the SAME channel-agnostic reminder the automatic sweep
   * uses (WhatsApp / SMS / Email via MessagingService.queue, guarded → honours opt-out &
   * business hours, degrades cleanly to a failed/not_configured log row when a channel has
   * no credentials — never throws). Scope-enforced (the enrolment must be in the caller's
   * scope) and IDEMPOTENT: at most one manual reminder per enrolment per IST day
   * (fee_manual_reminder, migration 077) so repeated clicks never spam the student.
   */
  async remind(scope: ResolvedScope, enrolmentId: number, me: Me): Promise<{ sent: number; already: boolean; skipped?: string; channels: string[] }> {
    if (!Number.isInteger(enrolmentId) || enrolmentId <= 0) throw new BadRequestException('enrolment_id is required');
    const params: unknown[] = [enrolmentId];
    const scopeWhere = this.resolver.buildScopeWhere(scope, PLAN_SCOPE_COLS, params);
    const rows = await this.db.query<any>(
      `SELECT e.id, e.enrolment_no, e.net_fee_minor, e.branch_id, e.vertical_id, e.lead_id,
              COALESCE(l.full_name, sp.full_name) AS student_name,
             COALESCE(l.phone, sp.phone) AS student_phone,
             COALESCE(l.email, sp.email) AS student_email,
              c.name AS course_name,
              COALESCE((SELECT sum(fr.amount_minor) FROM fee_receipt fr
                         WHERE fr.enrolment_id = e.id AND fr.deleted_at IS NULL), 0) AS paid_minor
         FROM enrolment e
         JOIN lead l ON l.id = e.lead_id
         LEFT JOIN student sp ON sp.id = e.student_profile_id AND sp.deleted_at IS NULL
         LEFT JOIN m_course c ON c.id = e.course_id
        WHERE e.id = $1 AND e.deleted_at IS NULL AND ${scopeWhere}
        LIMIT 1`,
      params,
    );
    const e = rows[0];
    if (!e) throw new NotFoundException('Enrolment not found');
    const outstanding = Number(e.net_fee_minor) - Number(e.paid_minor);
    if (outstanding <= 0) return { sent: 0, already: false, skipped: 'no_outstanding', channels: [] };

    const cfg = await this.settings.get('fee_reminder_config', DEFAULT_FEE_REMINDER as unknown as Record<string, unknown>) as unknown as FeeReminderConfig;
    const channels = (Array.isArray(cfg?.channels) ? cfg.channels : DEFAULT_FEE_REMINDER.channels)
      .filter((x) => ['whatsapp', 'sms', 'email'].includes(x));

    return this.db.tx(async (client) => {
      // THE CLAIM — exactly one manual reminder per (enrolment, IST day).
      const claim = await client.query(
        `INSERT INTO fee_manual_reminder (enrolment_id, ymd, created_by)
         VALUES ($1, (now() AT TIME ZONE 'Asia/Kolkata')::date, $2)
         ON CONFLICT (enrolment_id, ymd) DO NOTHING RETURNING id`,
        [enrolmentId, me?.id ?? null],
      );
      if (!claim.rowCount) return { sent: 0, already: true, channels: [] };
      const rid = Number(claim.rows[0].id);

      const amount = formatINR(outstanding);
      const course = e.course_name ? ` for ${e.course_name}` : '';
      const body = `Dear ${e.student_name}, this is a reminder that a fee amount of ${amount}${course} (${e.enrolment_no}) is outstanding on your account. Kindly arrange the payment at the earliest. Thank you.`;

      let firstLogId: number | null = null;
      const used: string[] = [];
      for (const ch of channels) {
        const to = ch === 'email' ? e.student_email : e.student_phone;
        if (!to) continue; // not reachable on this channel — skip, not an error
        const res = await this.messaging.queue({
          channel: ch as 'whatsapp' | 'sms' | 'email',
          to: String(to),
          subject: ch === 'email' ? `Fee reminder — ${e.enrolment_no}` : null,
          body: ch === 'email' ? `<p>${body}</p>` : body,
          lead_id: Number(e.lead_id), vertical_id: Number(e.vertical_id), branch_id: Number(e.branch_id),
          guarded: true,
        });
        used.push(ch);
        if (firstLogId == null && res?.id) firstLogId = Number(res.id);
      }
      await client.query(`UPDATE fee_manual_reminder SET channels = $2, message_log_id = $3 WHERE id = $1`, [rid, used, firstLogId]);
      return { sent: used.length, already: false, channels: used };
    });
  }
}
