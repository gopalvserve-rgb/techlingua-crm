import { FeeService } from './fee.service';

/**
 * FB-2026-086 (Md Alam, 20 Dec 2026, Finance & Collections › Fee Collection, 115 s, with his
 * own mock-up attached) — **"this will change its card. According to the image, make it a card
 * and clickable that card. After clicking on it, we can filter it."**
 *
 * His mock-up ("Fee Receipt Dashboard") puts the **Fresh Collection / Due Fee Collection** pair
 * — each with its share of the total and its receipt count — and the **Collection Split** donut
 * on this screen, the way Collection Reports already draws them. The split itself is the
 * client's own rule (24 Dec): the enrolment's FIRST surviving receipt is Fresh, every later one
 * is Due, decided over the enrolment's whole history and never inside the date window.
 *
 * The cards sit directly above the rows they are counted from, so unlike the four KPIs above
 * them the `period` block honours EVERY filter on the screen. A card that disagreed with the
 * list underneath it would be worse than no card at all, so what these tests really pin is
 * that the period WHERE is built clause-for-clause the same way `list()` builds its own.
 *
 * A fake db never parses SQL (PLAYBOOK, 25 Dec — the Monthly report that answered 500 while
 * 3,100 unit tests passed), so these assert the SHAPE and the bound parameters; the live probe
 * runs the real query against Postgres on the deployed code.
 */

const resolver = { buildScopeWhere: () => '1=1' } as any;

/**
 * `summary()` fires four reads in order: the MTD/today/count `one`, the by-mode `query`, the
 * outstanding `one`, then the FB-086 period `one`. The spy records every one of them with its
 * parameters so a test can name the query it means.
 */
function spyDb(rows: any[] = []) {
  const sql: string[] = [];
  const args: unknown[][] = [];
  const ones: any[] = [
    { mtd_minor: '100', today_minor: '10', receipts: '3' },   // the KPI row
    { outstanding_minor: '5000' },                            // outstanding
    {                                                         // FB-086 — the period block
      gross_minor: '283350', receipts_n: '52',
      fresh_minor: '243350', fresh_n: '45', due_minor: '40000', due_n: '7',
    },
  ];
  let oi = 0;
  return {
    sql, args,
    db: {
      one: async (text: string, p: unknown[]) => { sql.push(text); args.push(p ?? []); return ones[oi++]; },
      query: async (text: string, p: unknown[]) => { sql.push(text); args.push(p ?? []); return rows; },
    } as any,
  };
}

const summarise = async (f: any = {}) => {
  const { sql, args, db } = spyDb();
  const out = await new FeeService(db, resolver, {} as any).summary({} as any, f);
  // the period query is the LAST read, and the only one that mentions the first-receipt lateral
  const i = sql.findIndex((s) => /first_id/.test(s));
  return { out, period: sql[i], periodArgs: args[i], all: sql };
};

describe('FB-2026-086 — SANITY: these checks can see what they claim to check', () => {
  it('the spy really captures the period query, and it is a real query', async () => {
    const { period, all } = await summarise();
    expect(all.length).toBe(4);                      // KPIs, by-mode, outstanding, period
    expect(period).toBeDefined();
    expect(period).toMatch(/FROM fee_receipt fr/);
    expect(period).toMatch(/JOIN enrolment e ON e\.id = fr\.enrolment_id/);
  });

  it('and with NO filters it carries none — so a match below means something', async () => {
    const { period, periodArgs } = await summarise();
    expect(period).not.toMatch(/ILIKE/);
    expect(period).not.toMatch(/received_at >=/);
    expect(period).not.toMatch(/fr\.mode = /);
    expect(periodArgs).toHaveLength(0);
  });
});

describe('FB-2026-086 — the Fresh / Due split reaches the screen', () => {
  it('the summary carries a period block with both halves, their counts and the total', async () => {
    const { out } = await summarise();
    expect(out.period).toEqual({
      gross_minor: 283350, receipts_n: 52,
      fresh_minor: 243350, fresh_n: 45, due_minor: 40000, due_n: 7,
    });
  });

  it('every figure is a number, never the string Postgres returns for a bigint', async () => {
    const { out } = await summarise();
    for (const [k, v] of Object.entries(out.period)) expect(typeof v).toBe('number');
  });

  it('the four KPIs above it are untouched — this note added, it did not rearrange', async () => {
    const { out } = await summarise();
    expect(out.mtd_minor).toBe(100);
    expect(out.today_minor).toBe(10);
    expect(out.receipts).toBe(3);
    expect(out.outstanding_minor).toBe(5000);
    expect(out.by_mode).toEqual([]);
  });

  it('a period with no receipts at all is zeros, not undefined — the cards still render', async () => {
    const { sql, args, db } = spyDb();
    (db as any).one = async (text: string, p: unknown[]) => { sql.push(text); args.push(p ?? []); return undefined; };
    const out = await new FeeService(db, resolver, {} as any).summary({} as any, {});
    expect(out.period).toEqual({
      gross_minor: 0, receipts_n: 0, fresh_minor: 0, fresh_n: 0, due_minor: 0, due_n: 0,
    });
  });
});

describe('FB-2026-086 — Fresh is the enrolment\'s FIRST receipt, over its whole history', () => {
  it('the first receipt is found by a lateral that is not date-bounded', async () => {
    const { period } = await summarise({ from: '2026-12-01', to: '2026-12-27' });
    const lateral = /LEFT JOIN LATERAL \(([\s\S]*?)\) fx ON TRUE/.exec(period);
    expect(lateral).not.toBeNull();
    const body = lateral![1];
    expect(body).toMatch(/f2\.enrolment_id = fr\.enrolment_id/);
    expect(body).toMatch(/f2\.deleted_at IS NULL/);
    expect(body).toMatch(/ORDER BY f2\.received_at ASC, f2\.id ASC LIMIT 1/);
    // the date window narrows the OUTER query only — the "first" must not move with it
    expect(body).not.toMatch(/received_at >=/);
    expect(body).not.toMatch(/\$\d/);
  });

  it('fresh is the first receipt and due is every other one — nothing is counted twice', async () => {
    const { period } = await summarise();
    expect(period).toMatch(/sum\(fr\.amount_minor\) FILTER \(WHERE fr\.id = fx\.first_id\), 0\) AS fresh_minor/);
    expect(period).toMatch(/count\(\*\) FILTER \(WHERE fr\.id = fx\.first_id\) AS fresh_n/);
    expect(period).toMatch(/sum\(fr\.amount_minor\) FILTER \(WHERE fr\.id IS DISTINCT FROM fx\.first_id\), 0\) AS due_minor/);
    expect(period).toMatch(/count\(\*\) FILTER \(WHERE fr\.id IS DISTINCT FROM fx\.first_id\) AS due_n/);
  });

  it('it is the SAME rule the receipt list and the collection report use', async () => {
    const { sql, args, db } = spyDb();
    const svc = new FeeService(db, resolver, {} as any);
    await svc.list({} as any, { split: 'fresh' });
    const listSql = sql[sql.length - 1];
    const { period } = await summarise();
    for (const frag of [/f2\.enrolment_id = fr\.enrolment_id/, /f2\.deleted_at IS NULL/,
      /ORDER BY f2\.received_at ASC, f2\.id ASC LIMIT 1/]) {
      expect(listSql).toMatch(frag);
      expect(period).toMatch(frag);
    }
    expect(args).toBeDefined();
  });

  it('a reversed / deleted receipt is out of both halves', async () => {
    const { period } = await summarise();
    expect(period).toMatch(/fr\.deleted_at IS NULL/);
  });
});

describe('FB-2026-086 — the cards count exactly the receipts the list below shows', () => {
  it('the date range narrows them, with the same half-open upper bound the list uses', async () => {
    const { period, periodArgs } = await summarise({ from: '2026-12-01', to: '2026-12-27' });
    expect(period).toMatch(/fr\.received_at >= \$1::timestamptz/);
    expect(period).toMatch(/fr\.received_at < \(\$2::date \+ 1\)/);
    expect(periodArgs).toEqual(['2026-12-01', '2026-12-27']);
  });

  it('the search narrows them, over the same four columns the list searches', async () => {
    const { period, periodArgs } = await summarise({ q: 'Yakshu' });
    expect(period).toMatch(/fr\.receipt_no ILIKE \$1/);
    expect(period).toMatch(/l\.full_name ILIKE \$1/);
    expect(period).toMatch(/sp\.full_name ILIKE \$1/);
    expect(period).toMatch(/fr\.reference ILIKE \$1/);
    expect(periodArgs).toEqual(['%Yakshu%']);
  });

  it('the search is a bound parameter, never pasted into the SQL', async () => {
    const { period, periodArgs } = await summarise({ q: "O'Brien" });
    expect(period).not.toContain("O'Brien");
    expect(periodArgs).toEqual(["%O'Brien%"]);
  });

  it('the mode of payment filter narrows them', async () => {
    const { period, periodArgs } = await summarise({ mode: 'upi' });
    expect(period).toMatch(/fr\.mode = \$1::varchar/);
    expect(periodArgs).toEqual(['upi']);
  });

  it('branch and vertical narrow them', async () => {
    const { period, periodArgs } = await summarise({ branch_ids: [2], vertical_ids: [3, 4] });
    expect(period).toMatch(/fr\.branch_id = ANY\(\$1::bigint\[\]\)/);
    expect(period).toMatch(/fr\.vertical_id = ANY\(\$2::bigint\[\]\)/);
    expect(periodArgs).toEqual([[2], [3, 4]]);
  });

  it('all of them together, each one bound once', async () => {
    const { period, periodArgs } = await summarise({
      branch_ids: [2], mode: 'cash', from: '2026-12-01', to: '2026-12-27', q: 'INV',
    });
    expect(periodArgs).toEqual([[2], 'cash', '2026-12-01', '2026-12-27', '%INV%']);
    expect(period).toMatch(/fr\.branch_id = ANY\(\$1::bigint\[\]\)/);
    expect(period).toMatch(/fr\.mode = \$2::varchar/);
    expect(period).toMatch(/fr\.received_at >= \$3::timestamptz/);
    expect(period).toMatch(/fr\.received_at < \(\$4::date \+ 1\)/);
    expect(period).toMatch(/ILIKE \$5/);
  });

  it('a malformed date is rejected, not passed to Postgres', async () => {
    await expect(summarise({ from: 'last tuesday' })).rejects.toThrow();
  });

  it('the four KPIs above the cards are NOT date-filtered — MTD stays MTD', async () => {
    const { all } = await summarise({ from: '2026-12-01', to: '2026-12-27' });
    const kpi = all[0];
    expect(kpi).toMatch(/mtd_minor/);
    expect(kpi).not.toMatch(/\$\d+::timestamptz/);
  });
});
