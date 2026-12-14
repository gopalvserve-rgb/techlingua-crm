import 'reflect-metadata';
import { StudentService } from './student.service';
import { ResolvedScope } from '../rbac/rbac.types';

/**
 * FB-2026-069 (Md Alam, 12 Dec 2026) — "gross fee is Rs. 20,500, net fee is Rs. 20,500, free
 * balance fee is Rs. 21,500 … he is adding extra Rs. 1000, I think he is adding money for the exam,
 * so display here … here the exam fees are showing here, 1000 rupees not collected yet … of course,
 * in enrollment, the exam fees are showing zero … keep this column of the exam fees dynamic the
 * same, every place where the display is coming … this is a new glitch, please fix it."
 *
 * The Exam Fee column has been on the profile's Course Enrollment list since FB-2026-047, but
 * `listEnrolments` — the endpoint that feeds exactly that list — never SELECTed `exam_fee_minor`,
 * so the column printed a dash on every row while the Fee Management list beside it showed the
 * same ₹1,000 uncollected. Worse, its Due Fee was net − paid while every other screen in the app
 * (Fee Management, Admissions & Enrolment, the dues list, the printed receipt) computes
 * net + exam − paid, so the one list that could not show the exam fee also disagreed about the
 * balance it is part of.
 */
const scopeAll: ResolvedScope = { permissionKey: 'x', allowed: true, all: true, filters: [], allowedFields: null, deniedFields: [] };
const resolver = { buildScopeWhere: () => '1=1' };

/** His own figures, in paise: net ₹20,500, exam ₹1,000, ₹0 collected → balance ₹21,500. */
const ROW = {
  id: 37, enrolment_no: 'IVKP01-2026-003', status: 'active', course_status: 'active',
  course_id: 100, batch_id: null, net_fee_minor: 2_050_000, fee_minor: 2_050_000,
  gross_fee_minor: 2_050_000, discount_minor: 0, discount_amount_minor: 0,
  payment_plan: 'installments', created_at: '2026-12-12T10:00:00.000Z',
  branch_id: 40, vertical_id: 39, course_name: 'Spoken English', branch_name: 'Vikaspuri',
  vertical_name: 'Insta VKP', student_vertical_no: 'VKP01-2026-039',
  exam_fee_minor: 100_000, total_payable_minor: 2_150_000, exam_paid_minor: 0, paid_minor: 0,
};

function svcFor(row: Record<string, unknown> = {}) {
  const queries: { sql: string; params: unknown[] }[] = [];
  const db = {
    one: async (sql: string, p: unknown[] = []) => {
      queries.push({ sql, params: p });
      return { id: 33, enrolment_id: null, status: 'active', status_label: 'Active', full_name: 'ZZTEST Rajiv' };
    },
    query: async (sql: string, p: unknown[] = []) => {
      queries.push({ sql, params: p });
      if (/FROM enrolment e\b/.test(sql)) return [{ ...ROW, ...row }];
      return [];                                  // enrolment_level: no levels on this course
    },
  };
  return { svc: new StudentService(db as never, resolver as never, {} as never), queries };
}

const enrolSql = (queries: { sql: string }[]) => queries.map((q) => q.sql).find((s) => /FROM enrolment e\b/.test(s)) ?? '';

describe('FB-2026-069 — the exam fee reaches the Course Enrollment list', () => {
  it('the query SELECTs the exam fee (it was simply not there)', async () => {
    const { svc, queries } = svcFor();
    await svc.listEnrolments(33, scopeAll);
    expect(enrolSql(queries)).toMatch(/exam_fee_minor/);
  });

  it('the row carries exam_fee_minor, so the column stops printing a dash', async () => {
    const { svc } = svcFor();
    const out = await svc.listEnrolments(33, scopeAll);
    expect(out.enrolments[0].exam_fee_minor).toBe(100_000);
  });

  it('the Due Fee is net + exam − paid — ₹21,500, the figure every other screen shows', async () => {
    const { svc } = svcFor();
    const out = await svc.listEnrolments(33, scopeAll);
    expect(out.enrolments[0].outstanding_minor).toBe(2_150_000);
    expect(out.enrolments[0].total_payable_minor).toBe(2_150_000);
  });

  it('a payment comes off the total payable, not off the net fee alone', async () => {
    const { svc } = svcFor({ paid_minor: 500_000 });
    const out = await svc.listEnrolments(33, scopeAll);
    expect(out.enrolments[0].outstanding_minor).toBe(1_650_000);   // 21,500 − 5,000
  });

  it('paying everything (fee AND exam) clears the balance, never a negative', async () => {
    const { svc } = svcFor({ paid_minor: 2_150_000 });
    const out = await svc.listEnrolments(33, scopeAll);
    expect(out.enrolments[0].outstanding_minor).toBe(0);
    const over = await svcFor({ paid_minor: 3_000_000 }).svc.listEnrolments(33, scopeAll);
    expect(over.enrolments[0].outstanding_minor).toBe(0);
  });

  it('a course with no exam fee is unchanged: exam 0, Due = net − paid', async () => {
    const { svc } = svcFor({ exam_fee_minor: 0, paid_minor: 500_000 });
    const out = await svc.listEnrolments(33, scopeAll);
    expect(out.enrolments[0].exam_fee_minor).toBe(0);
    expect(out.enrolments[0].outstanding_minor).toBe(1_550_000);
  });

  it('how much of the exam fee is already collected comes through as well', async () => {
    const { svc, queries } = svcFor({ exam_paid_minor: 100_000 });
    const out = await svc.listEnrolments(33, scopeAll);
    expect(enrolSql(queries)).toMatch(/purpose = 'exam_fee'/);
    expect(out.enrolments[0].exam_paid_minor).toBe(100_000);
  });
});
