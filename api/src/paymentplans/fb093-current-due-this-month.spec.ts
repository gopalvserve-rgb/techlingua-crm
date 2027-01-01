import { DuesService } from './dues.service';

/**
 * FB-2026-093 (client, 26 Dec 2026, Fee Management) — "Current due and total balance, both are
 * showing equal. Current due means the upcoming amount … just the next instalment. We have kept
 * the total balance separately here." He records a 15,000 payment mid-video and shows both columns
 * still equal afterwards.
 *
 * HIS RULE, repeated four times: if an instalment falls due in the CURRENT calendar month, Current
 * Due is that amount; if nothing falls due this month it is ZERO — not the balance and not the
 * arrears. "If the payment comes in December then the currency will be there; if the payment does
 * not come in that month then it will show zero … next month when the calendar changes, in January
 * it will automatically add there." Total Balance keeps doing exactly what it does now.
 *
 * A FAKE DB NEVER PARSES SQL (the 25 Dec Monthly-report-500 lesson), so this spec pins the SHAPE
 * of what the server sends and leaves "does Postgres accept it, and does it give his numbers" to
 * the live probe. The shape matters in three places:
 *   · the figure is a NEW column (`current_due_minor`), not a redefinition of `outstanding_minor`
 *     — the ageing buckets, the six sorts and the summary tiles all total `outstanding_minor`, so
 *     moving it would quietly rewrite the whole screen;
 *   · the month comparison is against the IST `today` CTE, never `now()` / `current_date`
 *     (memory: techlingua-ist-date-pitfalls — before 05:30 IST on the 1st a UTC clock is still in
 *     last month, which would carry December's instalment into January's column);
 *   · it is emitted on BOTH union branches, or an enrolment with no plan loses the column.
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

describe('FB-2026-093 — Current Due is this month\'s instalment, not the whole balance', () => {
  it('the check itself works: list() really does send one SQL statement with the dues CTE', async () => {
    const sql = await listSql();
    expect(sql).toContain('WITH today AS');
    expect(sql).toContain('FROM due d');
  });

  it('carries a current_due_minor of its own — outstanding_minor keeps its meaning', async () => {
    const sql = await listSql();
    expect(sql).toContain('AS current_due_minor');
    // the row's own outstanding is still the row's own outstanding
    expect(sql).toContain('(i.amount_minor - i.paid_minor) AS outstanding_minor');
  });

  it('an instalment counts when its due date is in the current month OR an earlier one (FB-2026-101)', async () => {
    // FB-2026-101 (30 Dec) widened this deliberately: he confirmed the month rule was right and
    // asked for the arrears to be added in. A FUTURE instalment is still excluded, which is the
    // half of FB-2026-093 that must keep holding.
    const sql = await listSql();
    expect(sql).toMatch(/CASE WHEN date_trunc\('month', i\.due_date\) <= date_trunc\('month', \(SELECT d FROM today\)\)[\s\S]*?THEN \(i\.amount_minor - i\.paid_minor\) ELSE 0 END AS current_due_minor/);
  });

  it('"this month" is the IST month — the comparison never reads a UTC clock', async () => {
    const sql = await listSql();
    const line = sql.split('\n').find((l) => l.includes('date_trunc(\'month\', i.due_date)'))!;
    expect(line).toBeTruthy();
    expect(line).toContain('(SELECT d FROM today)');
    expect(line).not.toMatch(/now\(\)|current_date|CURRENT_DATE/);
    // and `today` itself is still the IST date the ageing buckets use
    expect(sql).toContain("(now() AT TIME ZONE 'Asia/Kolkata')::date AS d");
  });

  it('an enrolment with NO fee plan has nothing due this month — zero, not its balance', async () => {
    const sql = await listSql();
    expect(sql).toContain('0::bigint AS current_due_minor');
    // that branch's balance is untouched: Total Balance still carries the whole amount
    expect(sql).toContain('((e.net_fee_minor + COALESCE(e.exam_fee_minor, 0)) - COALESCE(pr.paid_minor, 0)) AS outstanding_minor');
  });

  it('is emitted on EVERY union branch, once each', async () => {
    const sql = await listSql();
    // FB-2026-096 (same round) added the third branch — a settled enrolment, whose current due is 0.
    expect((sql.match(/AS current_due_minor/g) || []).length).toBe(3);
  });

  it('reaches the response — the list still selects the whole CTE row', async () => {
    const sql = await listSql();
    expect(sql).toMatch(/SELECT d\.\*/);
  });

  it('the summary tiles still total the OUTSTANDING, not this month\'s instalment', async () => {
    const { svc, calls } = capture();
    await svc.summary(SCOPE, {});
    const sql = calls.map((c) => c.sql).join('\n');
    expect(sql).toContain('COALESCE(sum(d.outstanding_minor),0) AS outstanding_minor');
    expect(sql).not.toContain('sum(d.current_due_minor)');
  });

  it('the ageing buckets and every sort still read outstanding_minor', async () => {
    const sql = await listSql();
    expect(sql).toContain('d.days_overdue');
    for (const s of ['overdue', 'amount', 'amount_asc']) {
      const { svc, calls } = capture();
      // eslint-disable-next-line no-await-in-loop
      await svc.list(SCOPE, { sort: s });
      expect(calls[0].sql).toContain('d.outstanding_minor');
    }
  });
});
