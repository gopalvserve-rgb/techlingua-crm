import { FinanceDashboardService } from './finance-dashboard.service';

/**
 * FB-2026-031 (Md Alam, 30 Nov 2026) — "make Finance Dashboard according to this image and all
 * card must be clickable to navigate and filter their respective data".
 *
 * The client's image names twelve cards and, crucially, his own sample figures ADD UP:
 * Fee Collected 18.2L + Fresh Collection 6.3L = Total Collection 24.5L = Total Revenue
 * ("combined value of fresh collection and fee collection … excluding duplicate counting").
 *
 * So the period's collection is split in two, with nothing counted twice:
 *   · FRESH = the enrolment's FIRST receipt — the money that arrives with a new admission;
 *   · FEE   = everything else — fee received against an enrolment that was already running.
 *
 * A pg-shaped DB double returns one canned row per aggregate, matched by a distinctive column
 * in its SELECT (same approach as finance-dashboard-kpi.spec.ts).
 */
function svcWith(canned: Record<string, any>) {
  const seen: string[] = [];
  const one = async (sql: string) => {
    seen.push(sql);
    if (/today_minor/.test(sql)) return canned.coll;
    if (/fresh_minor/.test(sql)) return canned.rangeColl;
    if (/business_minor/.test(sql)) return canned.business;
    if (/collectible_minor/.test(sql)) return canned.coll2;
    if (/current_month_minor/.test(sql)) return canned.inst;
    if (/overdue_collected_minor/.test(sql)) return canned.overdueColl;
    if (/with_dues/.test(sql)) return canned.dues;
    if (/invoiced_minor/.test(sql)) return canned.inv;
    if (/AS n\b/.test(sql) && /refund/.test(sql)) return canned.refAll;
    if (/range_minor/.test(sql) && /refund/.test(sql)) return canned.refRange;
    return null;
  };
  const db: any = { one, query: async () => [] };
  const resolver: any = { buildScopeWhere: () => '1=1' };
  return { svc: new FinanceDashboardService(db, resolver), seen };
}

const canned = {
  coll: { all_time_minor: '5000000', mtd_minor: '2450000', today_minor: '15000', receipts: '1400' },
  // the selected period: 24.5L collected over 980 receipts, 6.3L of it on first receipts
  rangeColl: { range_minor: '2450000', range_receipts: '980', fresh_minor: '630000', fresh_n: '120' },
  business: { business_minor: '3280000', n: '120' },
  dues: { outstanding_minor: '860000', with_dues: '31' },
  refAll: { all_time_minor: '90000', n: '4' },
  refRange: { range_minor: '45000' },
  inv: { invoiced_minor: '300000', taxable_minor: '254237', cgst_minor: '60000', sgst_minor: '60000',
    igst_minor: '0', issued: '900', paid: '340', draft: '10', total_n: '1250' },
  coll2: { collectible_minor: '400000', net_revenue_range_minor: '120000' },
  inst: { current_month_minor: '50000', overdue_minor: '240000' },
  overdueColl: { overdue_collected_minor: '12000' },
};

describe('FB-2026-031 — the Finance Dashboard cards the client specified', () => {
  it('fills every card on his image, for the selected period', async () => {
    const { svc } = svcWith(canned);
    const { kpis } = await svc.dashboard({ all: true, filters: [] } as any, { from: '2026-12-01', to: '2026-12-09' });
    // row 1
    expect(kpis.total_collection_minor).toBe(2450000);
    expect(kpis.fee_collected_minor).toBe(1820000);
    expect(kpis.fresh_collection_minor).toBe(630000);
    expect(kpis.collection_rate_pct).toBe(1250); // 5000000 / 400000 — the existing all-time ratio
    // Revenue & Business
    expect(kpis.business_generated_minor).toBe(3280000);
    expect(kpis.business_enrolments).toBe(120);
    expect(kpis.total_revenue_minor).toBe(2450000);
    // Outstanding & Receivable
    expect(kpis.total_unpaid_minor).toBe(860000);
    expect(kpis.overdue_fee_minor).toBe(240000);
    // Financial Transactions
    expect(kpis.invoices_in_range).toBe(1250);
    expect(kpis.receipts_in_range).toBe(980);
    expect(kpis.gst_collected_minor).toBe(120000);
    expect(kpis.refunds_in_range_minor).toBe(45000);
  });

  it("his arithmetic holds: fee + fresh = total collection = total revenue", async () => {
    const { svc } = svcWith(canned);
    const { kpis } = await svc.dashboard({ all: true, filters: [] } as any, {});
    expect(kpis.fee_collected_minor + kpis.fresh_collection_minor).toBe(kpis.total_collection_minor);
    expect(kpis.total_revenue_minor).toBe(kpis.total_collection_minor);
  });

  it('counts a period with no fresh admission entirely as fee collection (never negative)', async () => {
    const { svc } = svcWith({ ...canned, rangeColl: { range_minor: '2450000', range_receipts: '980', fresh_minor: '0', fresh_n: '0' } });
    const { kpis } = await svc.dashboard({ all: true, filters: [] } as any, {});
    expect(kpis.fresh_collection_minor).toBe(0);
    expect(kpis.fee_collected_minor).toBe(2450000);
  });

  it('a cancelled invoice is not a generated invoice, and business is approved admissions only', async () => {
    const { svc, seen } = svcWith(canned);
    await svc.dashboard({ all: true, filters: [] } as any, { from: '2026-12-01', to: '2026-12-09' });
    const invSql = seen.find((s) => /total_n/.test(s)) ?? '';
    expect(invSql).toContain("gi.status <> 'cancelled'");
    const bizSql = seen.find((s) => /business_minor/.test(s)) ?? '';
    expect(bizSql).toContain("e.status = 'active'");
    expect(bizSql).toContain('e.created_at >=');
  });

  /**
   * Found by running the DEPLOYED code against the live database on 9 Dec: as an admin (whose
   * RBAC scope is a bare `1=1` with no parameters of its own), picking ANY date range on the
   * Finance Dashboard made the whole screen fail with
   *   "bind message supplies 2 parameters, but prepared statement requires 0"
   * - the all-time queries were being handed the DateRange parameters that only the in-range
   * queries reference, and Postgres refuses a bind with more parameters than placeholders. It
   * matters more now the screen opens on a period by default.
   */
  it('hands every query exactly the parameters it uses (a date range must not break the screen)', async () => {
    const bad: string[] = [];
    const check = (sql: string, params: unknown[] = []) => {
      const highest = [...sql.matchAll(/\$(\d+)/g)].reduce((a, m) => Math.max(a, Number(m[1])), 0);
      if (highest !== params.length) bad.push(`needs $1..$${highest} but got ${params.length}: ${sql.slice(0, 70)}`);
    };
    const one = async (sql: string, params?: unknown[]) => {
      check(sql, params);
      if (/today_minor/.test(sql)) return canned.coll;
      if (/fresh_minor/.test(sql)) return canned.rangeColl;
      if (/business_minor/.test(sql)) return canned.business;
      if (/collectible_minor/.test(sql)) return canned.coll2;
      if (/current_month_minor/.test(sql)) return canned.inst;
      if (/overdue_collected_minor/.test(sql)) return canned.overdueColl;
      if (/with_dues/.test(sql)) return canned.dues;
      if (/invoiced_minor/.test(sql)) return canned.inv;
      if (/AS n/.test(sql) && /refund/.test(sql)) return canned.refAll;
      if (/range_minor/.test(sql) && /refund/.test(sql)) return canned.refRange;
      return null;
    };
    const db: any = { one, query: async (sql: string, params?: unknown[]) => { check(sql, params); return []; } };
    // an admin: `1=1`, no parameters of its own - the case that was broken
    const svc = new FinanceDashboardService(db, { buildScopeWhere: () => '1=1' } as any);
    await svc.dashboard({ all: true, filters: [] } as any, { from: '2026-12-01', to: '2026-12-09' });
    expect(bad).toEqual([]);
  });

  it('splits the period on the enrolment FIRST receipt, so All time still reports both halves', async () => {
    const { svc, seen } = svcWith(canned);
    await svc.dashboard({ all: true, filters: [] } as any, {});
    const sql = seen.find((s) => /fresh_minor/.test(s)) ?? '';
    expect(sql).toContain('f2.enrolment_id = fr.enrolment_id');
    expect(sql).toContain('ORDER BY f2.received_at, f2.id LIMIT 1');
  });
});
