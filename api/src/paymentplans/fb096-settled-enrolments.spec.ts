import { DuesService } from './dues.service';

/**
 * FB-2026-096 (client, 26 Dec 2026, Fee Management) — "A student converted for two different
 * verticals … both the courses are here [in Admissions & Enrolment] … but in the fees management
 * there is only one enrolment fee … I think this is missing, that all the enrolments created
 * should be seen here. Only then we will be able to find out its current scenario, how much
 * payment we have done." He lists what he loses on the hidden one: fee setup, reminders, audit
 * history, receipt generation and download, email / WhatsApp, cancel, approval — all of them row
 * actions, and a row that is not there has none of them.
 *
 * It was never about two verticals. Fee Management was built on OUTSTANDING money only: the two
 * union branches are "an instalment with something open" and "an enrolment with a balance and no
 * plan", so an enrolment disappears the moment it is paid up. His live example proves it —
 * Abhishek Kumar's SAPFI09-003 (25,000, full payment) was settled and SPE-003 was not.
 *
 * A third branch now carries the settled enrolments on the LIST. The rules that matter:
 *   · it can never double-count a row the other two branches already return;
 *   · the SUMMARY (outstanding tiles, ageing bars, due counts) does NOT get it — those are about
 *     money owed and must keep meaning what they mean today;
 *   · its ageing is forced to "not due", because "90+ days overdue" on an enrolment with nothing
 *     left to pay is a lie.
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

const listSql = async (f: Record<string, unknown> = {}) => {
  const { svc, calls } = capture();
  await svc.list(SCOPE, f);
  return calls[0].sql;
};
const summarySql = async () => {
  const { svc, calls } = capture();
  await svc.summary(SCOPE, {});
  return calls.map((c) => c.sql).join('\n/*next*/\n');
};

describe('FB-2026-096 — a paid-up enrolment stays on Fee Management', () => {
  it('the check itself works: list() sends the dues CTE with its union branches', async () => {
    const sql = await listSql();
    expect(sql).toContain('WITH today AS');
    expect((sql.match(/UNION ALL/g) || []).length).toBe(2);
  });

  it('the list carries a third, settled branch', async () => {
    const sql = await listSql();
    expect(sql).toContain("'set:' || e.id::text AS due_id");
    expect(sql).toContain("'settled'::text AS source");
  });

  it('that branch is the enrolments that owe NOTHING', async () => {
    const sql = await listSql();
    expect(sql).toContain('((e.net_fee_minor + COALESCE(e.exam_fee_minor, 0)) - COALESCE(pr.paid_minor, 0)) <= 0');
  });

  it('and it can never duplicate a row the instalment branch already returns', async () => {
    const sql = await listSql();
    const branch = sql.slice(sql.lastIndexOf("'settled'::text AS source"));
    expect(branch).toMatch(/NOT EXISTS \(SELECT 1 FROM installment i[\s\S]*?\(i\.amount_minor - i\.paid_minor\) > 0\)/);
  });

  it('a settled row owes zero and this month owes zero', async () => {
    const sql = await listSql();
    const branch = sql.slice(sql.lastIndexOf("'settled'::text AS source"));
    expect(branch).toContain('0::bigint AS outstanding_minor');
    expect(branch).toContain('0::bigint AS current_due_minor');
  });

  it('its ageing is "not due", never computed from an old due date', async () => {
    const sql = await listSql();
    const branch = sql.slice(sql.lastIndexOf("'settled'::text AS source"));
    expect(branch).toContain('-1 AS days_overdue');
    expect(branch).not.toContain('(SELECT d FROM today) - ');
  });

  it('it still carries the plan and the levels, so the row actions have what they need', async () => {
    const sql = await listSql();
    const branch = sql.slice(sql.lastIndexOf("'settled'::text AS source"));
    expect(branch).toContain('AS plan_id');
    expect(branch).toContain('AS level_summary');
    expect(branch).toContain('AS plan_label');
    expect(branch).toContain('AS roll_no');
    expect(branch).toContain('AS student_whatsapp');
    expect(branch).toContain('AS student_email');
  });

  it('it names every column the unplanned branch does — both are enrolment-level rows', async () => {
    const sql = await listSql();
    // Column ORDER across a UNION is Postgres's own business and the live probe is what proves it
    // (a fake db never parses SQL — the 25 Dec lesson). What this can check is that the new branch
    // names the same things as the branch it mirrors, so no row reaches the screen a column short.
    // `bucket` / `overdue_days` are the OUTER select's own two columns, which trail the last branch.
    const names = (block: string) => new Set((block.match(/ AS ([a-z_]+)/g) || [])
      .map((m) => m.slice(4)).filter((n) => n !== 'bucket' && n !== 'overdue_days'));
    const parts = sql.split('UNION ALL');
    expect(parts).toHaveLength(3);
    const unplanned = names(parts[1]), settled = names(parts[2]);
    expect(unplanned.size).toBeGreaterThan(25);
    expect([...unplanned].filter((n) => !settled.has(n))).toEqual([]);
    expect([...settled].filter((n) => !unplanned.has(n))).toEqual([]);
  });

  it('the SUMMARY does NOT include settled rows — the tiles stay about money owed', async () => {
    const sql = await summarySql();
    expect(sql).not.toContain("'settled'::text AS source");
    expect(sql).toContain('COALESCE(sum(d.outstanding_minor),0) AS outstanding_minor');
  });

  it('the scope is applied to the settled branch too, as a bound parameter', async () => {
    const { svc, calls } = capture();
    await svc.list(SCOPE, {});
    const sql = calls[0].sql;
    // one scope predicate per branch — three, now
    expect((sql.match(/AND TRUE/g) || []).length).toBe(3);
  });

  it('the Fee state filter narrows back to what is owed', async () => {
    const { svc, calls } = capture();
    await svc.list(SCOPE, { source: ['installment', 'unplanned'] });
    expect(calls[0].sql).toContain('d.source = ANY($');
    expect(calls[0].params).toContainEqual(['installment', 'unplanned']);
  });
});
