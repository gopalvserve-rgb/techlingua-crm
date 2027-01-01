import 'reflect-metadata';
import { StudentService } from './student.service';
import { ResolvedScope } from '../rbac/rbac.types';

/**
 * FB-2026-051 (client, 7 Dec 2026, on a student he had just converted):
 *   "Look at the course, it is Spanish language … what is shown in the overview? … the admission
 *    date should be shown. When the student has been converted, that is the admission date …
 *    See, here it is shown in the course, Spanish language … but it is not showing there …
 *    Neither is the course shown nor is its level shown … At the time of convert to a student we
 *    have selected this certificate, but it did not come here."
 *
 * Both were blank on the STUDENT row:
 *   · `convert()` reads the course id BEFORE the convert dialog's enrolments exist, so a lead
 *     carrying no course of its own left `student.course_id` NULL — which is why the course
 *     appeared only after somebody re-saved Edit profile;
 *   · nothing ever wrote an admission date.
 * It is written at conversion now, and the profile reads course / level / type / training mode
 * from the student's live enrolment when the student row itself has none.
 */
const scopeAll: ResolvedScope = { permissionKey: 'x', allowed: true, all: true, filters: [], allowedFields: null, deniedFields: [] };
const resolver = { buildScopeWhere: () => '1=1' };

function svcFor() {
  const queries: { sql: string; params: unknown[] }[] = [];
  const numbering = {
    allocate: async () => 'STU-0007',
    resolve: async () => null, allocateCoded: async () => 'VKP01-2026-024',
  };
  const db = {
    one: async (sql: string, _p?: unknown[]) => {
      queries.push({ sql, params: _p ?? [] });
      if (/FROM organisation/.test(sql)) return { id: 1 };
      if (/FROM lead l/.test(sql)) {
        return { id: 31, org_id: 1, branch_id: 40, vertical_id: 38, pipeline_id: 2, campaign_id: null,
          owner_id: 5, team_id: null, full_name: 'ZZTEST Sachi', phone: '+919810000011', email: null,
          alt_phone: null, whatsapp_phone: null, course_id: null, stage_id: 7 };
      }
      if (/FROM student WHERE lead_id/.test(sql)) return null;      // not converted yet
      if (/FROM enrolment\b[\s\S]*WHERE lead_id/.test(sql)) return null;  // no pre-existing enrolment
      if (/FROM m_course WHERE id/.test(sql)) return { id: 100, name: 'Spanish Language', code: 'SP', meta: { fee: 30000, course_type: 'Certificate' } };
      if (/FROM organisation_setting|org_setting/.test(sql)) return null;
      return null;
    },
    query: async (sql: string, p: unknown[] = []) => { queries.push({ sql, params: p }); return []; },
    tx: async (fn: any) => fn({
      query: async (sql: string, params: unknown[] = []) => {
        queries.push({ sql, params });
        if (/INSERT INTO student \(/.test(sql)) return { rows: [{ id: 33 }] };
        if (/INSERT INTO enrolment \(/.test(sql)) return { rows: [{ id: 900 }] };
        if (/student_vertical_id/.test(sql)) return { rows: [{ id: 950, student_vertical_no: 'BCL_VKP01-2026-024' }] };
        if (/RETURNING id/.test(sql)) return { rows: [{ id: 1 }] };
        return { rows: [] };
      },
    }),
  };
  return { svc: new StudentService(db as never, resolver as never, numbering as never), queries };
}

const backfill = (queries: { sql: string; params: unknown[] }[]) =>
  queries.find((q) => /UPDATE student[\s\S]*admission_date = COALESCE/.test(q.sql));

describe('FB-2026-051 — a converted student carries its admission date and its course', () => {
  it('conversion records the admission date (IST today) and the course picked in the dialog', async () => {
    const { svc, queries } = svcFor();
    await svc.convert({ lead_id: 31, courses: [{ course_id: 100, course_type: 'Certificate' }] }, { id: 5 }, scopeAll);
    const q = backfill(queries);
    expect(q).toBeTruthy();
    const istToday = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
    expect(q!.params).toEqual([33, istToday, 100, 31]);
  });

  it('it never overwrites a date or a course already on the record — COALESCE both ways', async () => {
    const { svc, queries } = svcFor();
    await svc.convert({ lead_id: 31, courses: [{ course_id: 100 }] }, { id: 5 }, scopeAll);
    const sql = backfill(queries)!.sql;
    expect(sql).toMatch(/admission_date = COALESCE\(admission_date,/);
    expect(sql).toMatch(/course_id = COALESCE\(course_id,/);
  });

  it('a convert with no course rows still gets its admission date, with no course to guess', async () => {
    const { svc, queries } = svcFor();
    await svc.convert({ lead_id: 31 }, { id: 5 }, scopeAll);
    const q = backfill(queries);
    expect(q).toBeTruthy();
    expect(q!.params[2]).toBeNull();
  });
});

describe('FB-2026-051 — the profile reads what the enrolment knows', () => {
  it('course, level, course type and training mode fall back to the live enrolment', async () => {
    const seen: string[] = [];
    const db = {
      one: async (sql: string) => { seen.push(sql); return { id: 33, full_name: 'ZZTEST Sachi' }; },
      query: async () => [],
      tx: async (fn: any) => fn({ query: async () => ({ rows: [] }) }),
    };
    const svc = new StudentService(db as never, resolver as never, {} as never);
    await svc.get(33, scopeAll);
    const sql = seen.find((q) => /FROM student s/.test(q))!;
    // the course name is the student's own, else the enrolment's
    expect(sql).toMatch(/COALESCE\(c\.name, enr\.course_name\) AS course_name/);
    // the levels chosen on that enrolment, in their own order
    expect(sql).toMatch(/level_summary/);
    expect(sql).toMatch(/FROM enrolment_level el WHERE el\.enrolment_id = en\.id/);
    // the course type and the training mode, same fallback
    expect(sql).toMatch(/AS course_type/);
    expect(sql).toMatch(/AS training_mode_effective/);
    // a cancelled or rejected enrolment is not what the profile should print
    expect(sql).toMatch(/en\.status NOT IN \('cancelled', 'rejected'\)/);
    // and the admission date: recorded if typed, else derived from the conversion, saying which
    expect(sql).toMatch(/COALESCE\(s\.admission_date, date\(s\.created_at \+ interval '330 minutes'\)\) AS admission_date/);
    expect(sql).toMatch(/AS admission_date_source/);
  });
});

/**
 * FB-2026-051 RE-OPENED (client, 9 Dec 2026): "rename Registration Date to Lead Date and fill
 * the enquiry date". The row had always been an empty box nobody typed in; it is the day the
 * ENQUIRY arrived, so it is written from the lead at conversion and derived from the lead on the
 * students converted before that.
 */
describe('FB-2026-051 re-opened — Lead Date is the enquiry date', () => {
  it('conversion writes the lead date from the lead, without overwriting one already typed', async () => {
    const { svc, queries } = svcFor();
    await svc.convert({ lead_id: 31, courses: [{ course_id: 100 }] }, { id: 5 }, scopeAll);
    const q = backfill(queries)!;
    expect(q.sql).toMatch(/registration_date = COALESCE\(registration_date,/);
    // read from the lead itself, as an Indian calendar day
    expect(q.sql).toMatch(/SELECT date\(created_at \+ interval '330 minutes'\) FROM lead WHERE id = \$4::bigint/);
    expect(q.params[3]).toBe(31);
  });

  it("the profile falls back to the lead's own creation date and says where it came from", async () => {
    const seen: string[] = [];
    const db = {
      one: async (sql: string) => { seen.push(sql); return { id: 33, full_name: 'ZZTEST Sachi' }; },
      query: async () => [],
      tx: async (fn: any) => fn({ query: async () => ({ rows: [] }) }),
    };
    const svc = new StudentService(db as never, resolver as never, {} as never);
    await svc.get(33, scopeAll);
    const sql = seen.find((q) => /FROM student s/.test(q))!;
    expect(sql).toMatch(/COALESCE\(s\.registration_date, date\(l\.created_at \+ interval '330 minutes'\)\) AS registration_date/);
    expect(sql).toMatch(/AS registration_date_source/);
  });

  it('the Edit profile date is validated under its new name', async () => {
    const svc = new StudentService({} as never, resolver as never, {} as never);
    expect(() => (svc as any).profilePairs({ registration_date: 'not-a-date' }))
      .toThrow(/Lead Date is not a valid date/);
  });
});
