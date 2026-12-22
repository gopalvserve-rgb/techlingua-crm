import { DuesController } from './dues.controller';
import { DuesService } from './dues.service';

/**
 * FB-2026-060 (Md Alam, 9 Dec 2026, Finance & Collections › Finance Dashboard, 388 s). He opens
 * "Total Fee to be Collected" and "Overdue Fee", lands on Fee Management, and asks the same
 * question for six minutes:
 *
 *   "Total fee to be collected. Total fees to come tomorrow, next month, next month. Overdue
 *    fees to come tomorrow … HOW WILL WE FILTER THAT FEE? How will we filter that STUDENT?"
 *
 * (His transcript LOOPED on that sentence — the queue says to plan this note off the frames, and
 * the frames are what this is built from: `work/2026-12-22/frames60`.)
 *
 * Fee Management could be narrowed by student, branch, vertical, course, trainer, status, owner
 * and ageing bucket — and by no DATE at all. The range at the top of that screen is the
 * COLLECTION period behind the cash cards; it never touched the dues list. So `due_from` /
 * `due_to`: a window on the instalment's own due date, on the list and on the summary that sits
 * above it, because the ageing bars and the outstanding tiles answer the same question.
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

describe('FB-2026-060 — a DUE-DATE window on Fee Management', () => {
  it('due_from / due_to narrow the list on the due date, as bound parameters', async () => {
    const { svc, calls } = capture();
    await svc.list(SCOPE, { due_from: '2027-01-01', due_to: '2027-01-31' });
    const { sql, params } = calls[0];
    expect(sql).toMatch(/d\.due_date >= \$\d+::date/);
    expect(sql).toMatch(/d\.due_date <= \$\d+::date/);
    expect(params).toContain('2027-01-01');
    expect(params).toContain('2027-01-31');
  });

  it('one end alone works — "already overdue" is a `to` with no `from`', async () => {
    const { svc, calls } = capture();
    await svc.list(SCOPE, { due_to: '2026-12-21' });
    const { sql, params } = calls[0];
    expect(sql).toMatch(/d\.due_date <= \$\d+::date/);
    expect(sql).not.toMatch(/d\.due_date >= /);
    expect(params).toContain('2026-12-21');
  });

  it('no window = the list he has today, with neither predicate', async () => {
    const { svc, calls } = capture();
    await svc.list(SCOPE, {});
    expect(calls[0].sql).not.toMatch(/d\.due_date >= |d\.due_date <= /);
  });

  it('anything that is not a yyyy-mm-dd day is ignored, never interpolated', async () => {
    const { svc, calls } = capture();
    await svc.list(SCOPE, { due_from: "2027-01-01'; DROP TABLE enrolment; --", due_to: 'next month' } as never);
    const { sql, params } = calls[0];
    expect(sql).not.toMatch(/d\.due_date/);
    expect(sql).not.toMatch(/DROP TABLE/);
    expect(params.some((p) => String(p).includes('DROP TABLE'))).toBe(false);
  });

  it('the window reaches the SUMMARY too, so the bars and the tiles cannot contradict the list', async () => {
    const { svc, calls } = capture();
    await svc.summary(SCOPE, { due_from: '2027-01-01', due_to: '2027-01-31' });
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) {
      expect(c.sql).toMatch(/d\.due_date >= \$\d+::date/);
      expect(c.sql).toMatch(/d\.due_date <= \$\d+::date/);
    }
  });

  it('it still combines with the filters already there (ageing bucket, student search)', async () => {
    const { svc, calls } = capture();
    await svc.list(SCOPE, { bucket: ['b_0_30'], q: 'Shivani', due_from: '2027-01-01' });
    const { sql, params } = calls[0];
    expect(sql).toMatch(/\(CASE[\s\S]*?\) = ANY\(\$\d+::varchar\[\]\)/);
    expect(params).toContainEqual(['b_0_30']);
    expect(params).toContain('%Shivani%');
    expect(params).toContain('2027-01-01');
    expect((sql.match(/ AND /g) ?? []).length).toBeGreaterThanOrEqual(2);
  });
});

describe('FB-2026-060 — the controller passes a day through and nothing else', () => {
  const stub = () => {
    const seen: any[] = [];
    const svc = { list: (_s: unknown, f: unknown) => { seen.push(f); return []; }, summary: (_s: unknown, f: unknown) => { seen.push(f); return {}; } };
    return { c: new DuesController(svc as never), seen };
  };

  it('a real day reaches the service on both endpoints', () => {
    const { c, seen } = stub();
    c.list(SCOPE, { due_from: '2027-01-01', due_to: '2027-01-31' });
    c.summary(SCOPE, { due_from: '2027-01-01', due_to: '2027-01-31' });
    expect(seen[0]).toMatchObject({ due_from: '2027-01-01', due_to: '2027-01-31' });
    expect(seen[1]).toMatchObject({ due_from: '2027-01-01', due_to: '2027-01-31' });
  });

  it('junk, an empty string and a missing value all come through as undefined', () => {
    const { c, seen } = stub();
    c.list(SCOPE, { due_from: 'tomorrow', due_to: '' });
    c.list(SCOPE, {});
    expect(seen[0].due_from).toBeUndefined();
    expect(seen[0].due_to).toBeUndefined();
    expect(seen[1].due_from).toBeUndefined();
  });
});
