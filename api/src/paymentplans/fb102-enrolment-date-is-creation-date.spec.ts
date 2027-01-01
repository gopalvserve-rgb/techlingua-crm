import { DuesService, DUES_SORTS } from './dues.service';

/**
 * FB-2026-102 (client, 31 Dec 2026 00:03 UTC, Fee Management) — "Any enrollment date or next due
 * date is the same … the enrollment date is December 31st, 2026 … Sir, let me make it two January.
 * You see. So the enrollment date will be two January." He then opens Admissions & Enrolment:
 * "this is the table of the enrollment and this is the table of the enrollment [Fee Management],
 * both should be the same … this is a very big problem. Fix this shape." And finally the profile:
 * "this is also wrong in the profile … this must have been made on different tables."
 *
 * THE CAUSE, read off the live database on 31 Dec: the column was
 * `COALESCE(e.start_date, e.created_at::date)`. `start_date` is the enrolment's COURSE START date,
 * and the Fee setup form writes it from the plan's start date — so the first instalment's due date
 * became the "Enrolment Date". 3 of the 13 live active enrolments carry a `start_date` (GER-001,
 * JPN-001, KOR-001) and on EVERY one of them it is exactly the first instalment's due date, which
 * is why the two columns read identically and why moving the instalment moved the enrolment date.
 * On the other 10 `start_date` is NULL, the COALESCE fell through to `created_at`, and the column
 * was right — which is why this survived so long and why a fixture must cover BOTH shapes.
 *
 * Admissions & Enrolment (enrolmentfees.tsx) and the profile's Course Enrollment list have always
 * printed `created_at`, so that is the one source all three now read.
 *
 * A FAKE DB NEVER PARSES SQL (the 25 Dec Monthly-report-500 lesson), so this spec pins the SHAPE;
 * the live probe checks Postgres accepts it and that his own enrolments read 31 Dec.
 */
function capture() {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const db = {
    async query(sql: string, params: unknown[]) { calls.push({ sql, params }); return []; },
    async one(sql: string, params: unknown[]) { calls.push({ sql, params }); return {}; },
  };
  const resolver = { buildScopeWhere: () => 'TRUE' };
  const svc = new DuesService(db as never, resolver as never, {} as never, {} as never);
  return { svc, calls };
}
const SCOPE = {} as never;

const listSql = async () => {
  const { svc, calls } = capture();
  await svc.list(SCOPE, {});
  return calls[0].sql;
};

describe('FB-2026-102 — Fee Management\'s Enrolment Date is the day the enrolment was made', () => {
  it('SELF-CHECK: list() really does send the dues CTE and really does carry the column', async () => {
    const sql = await listSql();
    expect(sql).toContain('WITH today AS');
    expect(sql).toContain('AS enrolment_date');
  });

  it('the column is created_at — NOT the course/plan start date', async () => {
    const sql = await listSql();
    expect(sql).toContain('e.created_at::date AS enrolment_date');
    // the exact expression that made the instalment due date leak into it
    expect(sql).not.toContain('COALESCE(e.start_date, e.created_at::date) AS enrolment_date');
  });

  it('e.start_date is never what any enrolment_date is derived from', async () => {
    const sql = await listSql();
    for (const line of sql.split('\n').filter((l) => l.includes('AS enrolment_date'))) {
      expect(line).toContain('created_at');
      expect(line).not.toContain('start_date');
    }
  });

  it('all three union branches are fixed, not just the instalment one', async () => {
    const sql = await listSql();
    expect((sql.match(/AS enrolment_date/g) || []).length).toBe(3);
    expect((sql.match(/e\.created_at::date AS enrolment_date/g) || []).length).toBe(3);
  });

  it('the NEXT DUE DATE column is untouched — it is still the instalment\'s own due date', async () => {
    const sql = await listSql();
    // the instalment branch publishes the real due date; the two plan-less branches date themselves
    expect(sql).toContain('i.due_date, i.amount_minor, i.paid_minor');
    expect(sql).toContain('COALESCE(e.start_date, e.created_at::date) AS due_date');
  });

  it('the ageing still ages on the DUE date, never on the enrolment date', async () => {
    const sql = await listSql();
    expect(sql).toContain('((SELECT d FROM today) - i.due_date) AS days_overdue');
    expect(sql).not.toMatch(/- *d\.enrolment_date\) AS days_overdue/);
  });

  it('"recent" and "oldest" now order by the real creation date, and still resolve', async () => {
    expect(DUES_SORTS.recent).toContain('d.enrolment_date');
    expect(DUES_SORTS.oldest).toContain('d.enrolment_date');
    for (const sort of Object.keys(DUES_SORTS)) {
      const { svc, calls } = capture();
      await svc.list(SCOPE, { sort });
      expect(calls[0].sql).toContain('e.created_at::date AS enrolment_date');
      expect(calls[0].sql).toContain(DUES_SORTS[sort]);
    }
  });

  it('nothing is WRITTEN — no stored date is moved by the fix', async () => {
    const { svc, calls } = capture();
    await svc.list(SCOPE, {});
    const sql = calls.map((c) => c.sql).join('\n');
    expect(sql).not.toMatch(/UPDATE\s+enrolment/i);
    expect(sql).not.toMatch(/SET\s+start_date/i);
  });

  it('the summary is unaffected and still totals the outstanding', async () => {
    const { svc, calls } = capture();
    await svc.summary(SCOPE, {});
    const sql = calls.map((c) => c.sql).join('\n');
    expect(sql).toContain('COALESCE(sum(d.outstanding_minor),0) AS outstanding_minor');
  });
});
