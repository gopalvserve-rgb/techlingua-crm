import { PATH_METADATA, METHOD_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { StudentController } from './student.controller';
import { StudentService } from './student.service';

/**
 * FB-2026-091 (Md Alam, 26 Dec 2026, Students › Student Management):
 *
 *   "We have already deleted this enrollment from here … student management is showing here,
 *    Suhana Kumari. If we delete it from here, delete — this is not being deleted. Look, this is
 *    not being highlighted. There is some error. Cannot GET /api/students/45/impact … finally,
 *    how do we delete this enrollment from the student management module?"
 *
 * He read the error off the screen and it is exactly right. Every list in the CRM deletes a row
 * through the shared Delete modal (`deletemodal.tsx`), which fetches `GET /<entity>/:id/impact`
 * first and keeps its Delete button DISABLED until that report arrives. Students had
 * `DELETE /students/:id` and `POST /students/bulk-delete/impact`, but no single-row `/impact` —
 * so the fetch 404'd, the button never lit up ("not being highlighted"), and no student could be
 * deleted from that screen at all.
 *
 * Two things are tested, because they fail in different ways:
 *   · the ROUTE exists, GET, at ':id/impact' — a fake db never routes anything, so this is read
 *     off the controller's own Nest metadata, the same way academics.spec.ts does it;
 *   · the PAYLOAD is the ImpactReport the modal renders (entity/label/id/name/deleted/
 *     total_associations/impact[]), with real counts and sample names.
 */

/* ----------------------------------------------------------------- the route */

const routeOf = (method: string) => ({
  path: Reflect.getMetadata(PATH_METADATA, (StudentController.prototype as any)[method]),
  verb: Reflect.getMetadata(METHOD_METADATA, (StudentController.prototype as any)[method]),
});

describe('FB-2026-091 — SANITY: this spec can see the controller it claims to check', () => {
  it('the controller is mounted on /students', () => {
    expect(Reflect.getMetadata(PATH_METADATA, StudentController)).toBe('students');
  });

  it('and reading route metadata really works (the delete route is there, and is a DELETE)', () => {
    expect(routeOf('remove')).toEqual({ path: ':id', verb: RequestMethod.DELETE });
  });
});

describe('FB-2026-091 — GET /students/:id/impact exists', () => {
  it('the controller declares it', () => {
    expect(typeof (StudentController.prototype as any).deleteImpact).toBe('function');
    expect(routeOf('deleteImpact')).toEqual({ path: ':id/impact', verb: RequestMethod.GET });
  });

  it('it is the path the shared Delete modal builds — `${base}/${id}/impact` with base /students', () => {
    const { path } = routeOf('deleteImpact');
    expect(`/students/${String(path).replace(':id', '45')}`).toBe('/students/45/impact');
  });

  it('it is read-only — the bulk impact route stays a POST, this one is not a delete', () => {
    expect(routeOf('deleteImpact').verb).not.toBe(RequestMethod.DELETE);
    expect(routeOf('bulkImpact').verb).toBe(RequestMethod.POST);
  });
});

/* --------------------------------------------------------------- the payload */

/** Suhana Kumari, student 45 — one enrolment (already deleted), one issued invoice, 2 receipts. */
const COUNTS: Record<string, number> = { enrolment: 0, gst_invoice: 1, fee_receipt: 2, student_document: 3, attendance: 0 };
const NAMES: Record<string, string[]> = {
  gst_invoice: ['INV-2026-27/0024'],
  fee_receipt: ['RCP-0009', 'RCP-0008'],
  student_document: ['aadhaar', 'photo', 'marksheet'],
};

const tableIn = (sql: string) => Object.keys(COUNTS).find((t) => new RegExp(`FROM ${t}\\b`).test(sql));

const service = (opts: { missing?: string[]; student?: Record<string, unknown> } = {}) => {
  const seen: string[] = [];
  const db = {
    one: async (sql: string) => {
      seen.push(sql);
      if (/FROM student s\b/.test(sql)) return opts.student ?? { id: 45, full_name: 'Suhana Kumari', deleted_at: null };
      const t = tableIn(sql);
      if (t && opts.missing?.includes(t)) throw new Error(`relation "${t}" does not exist`);
      return { n: t ? COUNTS[t] : 0 };
    },
    query: async (sql: string) => {
      seen.push(sql);
      const t = tableIn(sql);
      if (t && opts.missing?.includes(t)) throw new Error(`relation "${t}" does not exist`);
      return (t ? NAMES[t] ?? [] : []).map((name) => ({ name }));
    },
  };
  const resolver = { buildScopeWhere: () => 'TRUE' };
  const svc = new (StudentService as any)(db, resolver) as StudentService;
  return { svc, seen };
};

describe('FB-2026-091 — SANITY: the fake db is really being asked', () => {
  it('the report is built from queries, not from a constant', async () => {
    const { svc, seen } = service();
    await svc.deleteImpact(45, {} as any);
    expect(seen.length).toBeGreaterThan(1);
    expect(seen.some((s) => /FROM enrolment d/.test(s))).toBe(true);
  });
});

describe('FB-2026-091 — the impact report the Delete modal renders', () => {
  it('carries every field the modal reads', async () => {
    const r: any = await service().svc.deleteImpact(45, {} as any);
    expect(r.entity).toBe('student');
    expect(r.label).toBe('Student');
    expect(r.id).toBe(45);
    expect(r.name).toBe('Suhana Kumari');
    expect(r.deleted).toBe(false);
    expect(Array.isArray(r.impact)).toBe(true);
    for (const e of r.impact) {
      expect(typeof e.key).toBe('string');
      expect(typeof e.label).toBe('string');
      expect(typeof e.count).toBe('number');
      expect(Array.isArray(e.sample)).toBe(true);
    }
  });

  it('counts what is really attached to the student', async () => {
    const r: any = await service().svc.deleteImpact(45, {} as any);
    const by = Object.fromEntries(r.impact.map((e: any) => [e.key, e.count]));
    expect(by.enrolments).toBe(0);
    expect(by.invoices).toBe(1);
    expect(by.receipts).toBe(2);
    expect(by.documents).toBe(3);
    expect(r.total_associations).toBe(6);
  });

  it('names a few of them, so the dialog is not a wall of numbers', async () => {
    const r: any = await service().svc.deleteImpact(45, {} as any);
    const inv = r.impact.find((e: any) => e.key === 'invoices');
    expect(inv.sample).toEqual(['INV-2026-27/0024']);
    const docs = r.impact.find((e: any) => e.key === 'documents');
    expect(docs.sample).toHaveLength(3);
  });

  it('asks for no samples where the count is zero', async () => {
    const { svc, seen } = service();
    await svc.deleteImpact(45, {} as any);
    expect(seen.some((s) => /FROM enrolment d.*LIMIT/s.test(s))).toBe(false);
  });

  it('a dependent table this deployment does not carry never blocks the dialog', async () => {
    const r: any = await service({ missing: ['attendance', 'student_document'] }).svc.deleteImpact(45, {} as any);
    const by = Object.fromEntries(r.impact.map((e: any) => [e.key, e.count]));
    expect(by.attendance).toBe(0);
    expect(by.documents).toBe(0);
    expect(by.invoices).toBe(1);
    expect(r.total_associations).toBe(3);
  });

  it('an already-deleted student reports itself as deleted', async () => {
    const r: any = await service({ student: { id: 45, full_name: 'Suhana Kumari', deleted_at: new Date() } })
      .svc.deleteImpact(45, {} as any);
    expect(r.deleted).toBe(true);
  });

  it('a student with no name still gets one, so the dialog title is never blank', async () => {
    const r: any = await service({ student: { id: 45, full_name: null, deleted_at: null } })
      .svc.deleteImpact(45, {} as any);
    expect(r.name).toBe('Student #45');
  });

  it('it is scope-checked — an out-of-scope student is a 404, not a data oracle', async () => {
    const db = {
      one: async (sql: string) => (/FROM student s\b/.test(sql) ? null : { n: 0 }),
      query: async () => [],
    };
    const svc = new (StudentService as any)(db, { buildScopeWhere: () => 'TRUE' }) as StudentService;
    await expect(svc.deleteImpact(45, {} as any)).rejects.toThrow();
  });
});
