import { RevenueService, COLLECTION_DIMENSIONS } from './revenue.service';
import { CollectionReportService } from './collection-report.service';

/**
 * FB-2026-085 (Md Alam, 20 Dec 2026, Collection Reports) — **"here you have to put search
 * option, date wise."**
 *
 * The one thing the 25 Dec answer left open. The search runs on the SERVER, over the money rows
 * behind the report (receipts AND refunds), so the cards, the donut, the table and the Excel /
 * PDF / CSV exports all narrow to the same set — a printed report can never disagree with the
 * screen it was printed from.
 *
 * Shape matters more than values here and a fake db never parses SQL (PLAYBOOK, 25 Dec — the
 * Monthly 500 that 3,100 unit tests missed), so these assert the fragment's shape over EVERY
 * dimension, and the live probe runs the real query against Postgres.
 */

const resolver = { buildScopeWhere: () => '1=1' } as any;

function spyDb(sequences: any[][] = [[], []]) {
  const sql: string[] = [];
  const args: unknown[][] = [];
  let i = 0;
  return {
    sql, args,
    db: {
      one: async () => ({ name: 'Tech Lingua' }),
      query: async (text: string, p: unknown[]) => { sql.push(text); args.push(p ?? []); return sequences[i++] ?? []; },
    } as any,
  };
}

const collect = async (opts: any) => {
  const { sql, args, db } = spyDb();
  await new RevenueService(db, resolver).collection({} as any, { group_by: 'day', ...opts });
  return { receipts: sql[0], refunds: sql[1], receiptArgs: args[0], refundArgs: args[1] };
};

describe('FB-2026-085 — SANITY: these checks can see what they claim to check', () => {
  it('the spy really captures both queries', async () => {
    const { receipts, refunds } = await collect({});
    expect(receipts).toMatch(/FROM fee_receipt fr/);
    expect(refunds).toMatch(/FROM refund rf/);
  });

  it('and with NO search neither query carries one — so a match below means something', async () => {
    const { receipts, refunds, receiptArgs, refundArgs } = await collect({});
    expect(receipts).not.toMatch(/ILIKE/);
    expect(refunds).not.toMatch(/ILIKE/);
    expect(receiptArgs).toHaveLength(0);
    expect(refundArgs).toHaveLength(0);
  });
});

describe('FB-2026-085 — the search narrows the collection report', () => {
  it('searches the receipt number, the reference and the student, on the receipts', async () => {
    const { receipts } = await collect({ q: 'Yakshu' });
    expect(receipts).toMatch(/fr\.receipt_no ILIKE/);
    expect(receipts).toMatch(/fr\.reference ILIKE/);
    expect(receipts).toMatch(/FROM lead l WHERE l\.id = fr\.lead_id AND l\.full_name ILIKE/);
    expect(receipts).toMatch(/FROM student sp WHERE sp\.id = e\.student_profile_id AND sp\.full_name ILIKE/);
  });

  it('and the refund number, the reference and the student, on the refunds', async () => {
    const { refunds } = await collect({ q: 'Yakshu' });
    expect(refunds).toMatch(/rf\.refund_no ILIKE/);
    expect(refunds).toMatch(/rf\.reference ILIKE/);
    expect(refunds).toMatch(/FROM lead l WHERE l\.id = rf\.lead_id AND l\.full_name ILIKE/);
    expect(refunds).toMatch(/FROM student sp WHERE sp\.id = e\.student_profile_id AND sp\.full_name ILIKE/);
  });

  it('it is a bound parameter wrapped in %…%, never pasted into the SQL', async () => {
    const { receipts, receiptArgs, refundArgs } = await collect({ q: "O'Brien" });
    expect(receipts).not.toContain("O'Brien");
    expect(receiptArgs).toEqual(['%O\'Brien%']);
    expect(refundArgs).toEqual(['%O\'Brien%']);
  });

  it('a blank or whitespace-only search is no search at all', async () => {
    for (const q of ['', '   ', undefined as any]) {
      const { receipts, receiptArgs } = await collect({ q });
      expect(receipts).not.toMatch(/ILIKE/);
      expect(receiptArgs).toHaveLength(0);
    }
  });

  it('it is EXISTS, not a join — a join would multiply the rows it is summing', async () => {
    const { receipts } = await collect({ q: 'Yakshu' });
    expect(receipts).toMatch(/EXISTS \(SELECT 1 FROM lead l/);
    expect(receipts).not.toMatch(/JOIN lead l ON/);
    expect(receipts).not.toMatch(/JOIN student sp ON/);
  });

  it('it survives every dimension, and never collides with that dimension\'s own joins', async () => {
    for (const dim of COLLECTION_DIMENSIONS) {
      const { receipts } = await collect({ group_by: dim, q: 'Yakshu' });
      expect(receipts).toMatch(/fr\.receipt_no ILIKE/);
      // b / v / c / u are the dimension aliases; l and sp must stay inside their subqueries
      const joinClause = receipts.slice(0, receipts.indexOf('WHERE'));
      expect(joinClause).not.toMatch(/\bl\b\s+ON/);
      expect(joinClause).not.toMatch(/\bsp\b\s+ON/);
    }
  });

  it('the search is ANDed with the date window, not instead of it', async () => {
    const { receipts, receiptArgs } = await collect({ q: 'Yakshu', from: '2026-12-01', to: '2026-12-31' });
    expect(receipts).toMatch(/fr\.received_at >= \$1::date/);
    expect(receipts).toMatch(/fr\.received_at < \(\$2::date \+ 1\)/);
    expect(receiptArgs).toEqual(['2026-12-01', '2026-12-31', '%Yakshu%']);
  });

  it('and with the branch / vertical narrowing, with the parameter numbers still lining up', async () => {
    const { receipts, receiptArgs } = await collect({ q: 'Yakshu', branch_ids: [40], vertical_ids: [38], from: '2026-12-01' });
    expect(receiptArgs).toEqual([[40], [38], '2026-12-01', '%Yakshu%']);
    expect(receipts).toMatch(/\$4/);
    expect(receipts).not.toMatch(/\$5/);
  });
});

describe('FB-2026-085 — the search reaches the report and its exports', () => {
  const reportSvc = (spy: ReturnType<typeof spyDb>) =>
    new CollectionReportService(spy.db, resolver, new RevenueService(spy.db, resolver));

  it('GET /collection-reports passes it through to the money queries', async () => {
    const spy = spyDb();
    await reportSvc(spy).report({} as any, { dimension: 'day', q: 'Yakshu' });
    expect(spy.sql[0]).toMatch(/fr\.receipt_no ILIKE/);
    expect(spy.args[0]).toEqual(['%Yakshu%']);
  });

  it('and the Excel / CSV / PDF export runs the SAME narrowed report', async () => {
    const spy = spyDb();
    await reportSvc(spy).export({} as any, 'csv', { dimension: 'day', q: 'Yakshu' });
    expect(spy.sql[0]).toMatch(/fr\.receipt_no ILIKE/);
    expect(spy.args[0]).toEqual(['%Yakshu%']);
  });

  it('a report with no search still queries exactly as it did before', async () => {
    const spy = spyDb();
    await reportSvc(spy).report({} as any, { dimension: 'day' });
    expect(spy.sql[0]).not.toMatch(/ILIKE/);
    expect(spy.args[0]).toHaveLength(0);
  });
});
