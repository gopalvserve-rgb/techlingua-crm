import { DuesService, DUES_SORTS } from './dues.service';

/**
 * FB-2026-101 (client, 30 Dec 2026 22:26 UTC, Fee Management) — the follow-up to FB-2026-093,
 * filmed the day after that fix went live. He opens by confirming it: "the fees management was
 * absolutely correct, current due, if you have taken your current month in December … nothing due
 * in December month, this is absolutely correct, this is not the current due, total balance will
 * be shown here."
 *
 * THEN THE REQUEST: the arrears have to be added in.
 *   "I want that in the current due, current month and in the past month if there is a due, then
 *    they both should be added … suppose someone could not give instalments in November for any
 *    reason, that amount will disappear in December, because December will be shown here, November
 *    will not be shown here, so it should also be added here … past instalments, all the balance
 *    which is crossed, that and current month, both should be added and shown here … if the past is
 *    its full pay, then the current month should be shown."
 * His reason is the collection sheet: "if I export this data, that how much amount we have to
 * collect in the current month … so it will be known that from this student, I have to take so
 * much money in this month, by adding the past."
 *
 * So the rule becomes: everything due in this IST month OR any month before it that is still open.
 * A FUTURE instalment stays out — that is the half of FB-2026-093 that must keep holding, and it
 * is what the column was wrong about in the first place.
 *
 * A FAKE DB NEVER PARSES SQL (the 25 Dec Monthly-report-500 lesson), so this spec pins the SHAPE
 * and leaves "does Postgres accept it, and does it give his numbers" to the live probe.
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

describe('FB-2026-101 — Current Due = the arrears + this month', () => {
  it('SELF-CHECK: list() really does send one SQL statement carrying the dues CTE', async () => {
    const sql = await listSql();
    expect(sql).toContain('WITH today AS');
    expect(sql).toContain('FROM due d');
    expect(sql).toContain('AS current_due_minor');
  });

  it('an instalment counts when it is due this month OR ANY EARLIER month', async () => {
    const sql = await listSql();
    expect(sql).toMatch(/CASE WHEN date_trunc\('month', i\.due_date\) <= date_trunc\('month', \(SELECT d FROM today\)\)[\s\S]*?THEN \(i\.amount_minor - i\.paid_minor\) ELSE 0 END AS current_due_minor/);
    // the OLD rule — this month only — must be gone, or November never joins December
    expect(sql).not.toMatch(/date_trunc\('month', i\.due_date\) = date_trunc\('month', \(SELECT d FROM today\)\)/);
  });

  it('a FUTURE instalment is still excluded — FB-2026-093 must keep holding', async () => {
    const sql = await listSql();
    // strictly "<=", never ">=" and never an unconditional outstanding
    expect(sql).not.toMatch(/date_trunc\('month', i\.due_date\) >=? date_trunc\('month', \(SELECT d FROM today\)\)/);
    const line = sql.split('\n').find((l) => /ELSE 0 END AS current_due_minor/.test(l))!;
    expect(line).toBeTruthy();
    expect(line).toContain('ELSE 0 END');
  });

  it('the ARREARS part is published on its own, so the column can name it', async () => {
    const sql = await listSql();
    expect(sql).toContain('AS past_due_minor');
    expect(sql).toMatch(/CASE WHEN date_trunc\('month', i\.due_date\) < date_trunc\('month', \(SELECT d FROM today\)\)[\s\S]*?THEN \(i\.amount_minor - i\.paid_minor\) ELSE 0 END AS past_due_minor/);
  });

  it('past_due is a STRICT subset of current_due — "<" for the arrears, "<=" for the total', async () => {
    // The CASE wraps over two lines, so take the whole expression, not the line `AS <col>` sits on.
    // `(?!CASE WHEN)` keeps each slice to its OWN expression: without it the arrears slice started
    // at current_due's `CASE WHEN`, carried its "<=" along, and the strict-subset check below was
    // asserting on the wrong half of the query.
    const sql = await listSql();
    const expr = (col: string) => sql.match(new RegExp(`CASE WHEN date_trunc\\('month', i\\.due_date\\)(?:(?!CASE WHEN)[\\s\\S])*?AS ${col}`))?.[0];
    const cur = expr('current_due_minor');
    const past = expr('past_due_minor');
    expect(cur).toBeTruthy();
    expect(past).toBeTruthy();
    expect(cur).toContain("date_trunc('month', i.due_date) <= date_trunc");
    expect(past).toContain("date_trunc('month', i.due_date) < date_trunc");
    expect(past).not.toContain("date_trunc('month', i.due_date) <= date_trunc");
  });

  it('BOTH figures read the IST month, never a UTC clock', async () => {
    const sql = await listSql();
    for (const col of ['current_due_minor', 'past_due_minor']) {
      const line = sql.split('\n').find((l) => l.includes(`AS ${col}`) && l.includes('date_trunc'));
      if (!line) continue; // the zero branches carry no comparison at all
      expect(line).toContain('(SELECT d FROM today)');
      expect(line).not.toMatch(/now\(\)|current_date|CURRENT_DATE/);
    }
    expect(sql).toContain("(now() AT TIME ZONE 'Asia/Kolkata')::date AS d");
  });

  it('only OPEN instalments reach the figure — a late-but-paid November one adds nothing', async () => {
    const sql = await listSql();
    // the instalment branch's own WHERE is what guarantees it
    expect(sql).toContain("i.status <> 'waived' AND (i.amount_minor - i.paid_minor) > 0");
  });

  it('every union branch carries both columns, once each', async () => {
    const sql = await listSql();
    expect((sql.match(/AS current_due_minor/g) || []).length).toBe(3);
    expect((sql.match(/AS past_due_minor/g) || []).length).toBe(3);
    // the two plan-less branches are flat zeros, not a copy of the balance (the FB-2026-093 bug)
    expect((sql.match(/0::bigint AS past_due_minor/g) || []).length).toBe(2);
  });

  it('Total Balance and the ageing machinery are UNTOUCHED', async () => {
    const sql = await listSql();
    expect(sql).toContain('(i.amount_minor - i.paid_minor) AS outstanding_minor');
    expect(sql).toMatch(/SELECT d\.\*/);
  });

  it('the summary tiles still total the OUTSTANDING — not this month, not the arrears', async () => {
    const { svc, calls } = capture();
    await svc.summary(SCOPE, {});
    const sql = calls.map((c) => c.sql).join('\n');
    expect(sql).toContain('COALESCE(sum(d.outstanding_minor),0) AS outstanding_minor');
    expect(sql).not.toContain('sum(d.current_due_minor)');
    expect(sql).not.toContain('sum(d.past_due_minor)');
  });

  it('the new column is emitted on EVERY sort and every ageing bucket (the 25 Dec lesson)', async () => {
    for (const sort of Object.keys(DUES_SORTS)) {
      const { svc, calls } = capture();
      await svc.list(SCOPE, { sort });
      expect(calls[0].sql).toContain('AS past_due_minor');
      expect(calls[0].sql).toContain(DUES_SORTS[sort]);
    }
    for (const bucket of ['not_due', 'd0_30', 'd31_60', 'd61_90', 'd90_plus']) {
      const { svc, calls } = capture();
      await svc.list(SCOPE, { bucket: [bucket] });
      expect(calls[0].sql).toContain('AS past_due_minor');
    }
  });
});
