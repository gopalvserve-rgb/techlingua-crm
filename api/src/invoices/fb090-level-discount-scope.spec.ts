import { InvoiceService, enrolmentDefaultItems, type EnrolmentLevelRow } from './invoice.service';

/**
 * FB-2026-090 (Md Alam, 26 Dec 2026, marked screenshot of INV-2026-27/0024 — the Discount column
 * circled in yellow):
 *
 *   "The discount is not wrong. I will tell you, this is the same enrollment … in level history,
 *    everyone has got this discount. 5500, 5500, 5500. In 3 levels … look at the screenshot that
 *    is being printed on the invoice. The same enrollment … the discount is being printed wrong
 *    there. And the amount is also being printed wrong there."
 *
 * His enrolment 50 (FRE-003) records 5,500 of discount against EACH of its three levels, and
 * `discount_scope = 'level'`. The invoice printed 5,086.46 / 5,086.46 / 6,327.08 — the ONE
 * enrolment discount spread pro-rata by fee — and therefore the wrong Amount on every line too.
 *
 * `enrolmentDefaultItems` has always had the right rule (FB-2026-081): scope 'level' with the
 * per-level figures adding up → use each level's OWN discount. It never ran. `enrolmentContext`'s
 * SELECT listed the enrolment columns one by one and `discount_scope` was not among them, so the
 * property arrived `undefined`, was read as 'overall', and EVERY invoice pro-rated — on the live
 * database six enrolments say 'level' (14, 20, 25, 30, 50, 52).
 *
 * No unit test could see it, because the FB-081 specs hand `enrolmentDefaultItems` an enrolment
 * object they build themselves — with `discount_scope` on it. So the fake db below honours the
 * SELECT LIST: it returns only the `e.<column>` names the query actually asks for, out of a full
 * row shaped like the real one. That is what makes these tests bite (PLAYBOOK, 24 Dec: "a fake row
 * must carry what the real row carries, not what the new code asks for").
 *
 * The totals do not move: the per-level discounts add up to the enrolment's discount, so only the
 * split across the lines changes — to the split the enrolment actually records.
 */

/** enrolment 50 FRE-003, exactly as the live row reads (probe90.js, 26 Dec). */
const FRE003_ROW: Record<string, unknown> = {
  id: 50, enrolment_no: 'FRE-003', quotation_id: null, lead_id: 71, student_profile_id: 45,
  course_id: 7, branch_id: 40, vertical_id: 38, pipeline_id: null, campaign_id: null,
  counsellor_id: 1, team_id: null,
  fee_minor: 6650000, discount_minor: 1650000, net_fee_minor: 5000000, exam_fee_minor: 300000,
  discount_scope: 'level',
  lead_name: 'Yakshu', lead_phone: '+917503574006', lead_email: 'Yakshu.bhutani96@gmail.com',
  lead_state_id: 7, course_name: 'French Language',
  seller_legal_name: 'Tech Lingua LLP', seller_gstin: '07AAYFT1598E1ZI', seller_pan: null,
  seller_address: 'A 11 2nd Floor, VikasPuri New Delhi 110018', seller_state_id: 7,
  seller_gst_enabled: false, seller_gst_pct: 18,
};

/** its three levels, each carrying its own 5,500 discount */
const FRE003_LEVELS: EnrolmentLevelRow[] = [
  { code: 'A1', label: 'French A1', fee_minor: 2050000, discount_minor: 550000 },
  { code: 'A2', label: 'French A2', fee_minor: 2050000, discount_minor: 550000 },
  { code: 'B1', label: 'French B1', fee_minor: 2550000, discount_minor: 550000 },
];

/**
 * A db that behaves like Postgres in the one way that matters here: a column the SELECT does not
 * name does not come back. `e.foo` / `COALESCE(e.foo, 0) AS foo` / `x AS foo` are all recognised.
 */
const projecting = (row: Record<string, unknown>) => (sql: string) => {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(row)) {
    const named = new RegExp(`\\be\\.${key}\\b`).test(sql) || new RegExp(`\\bAS\\s+${key}\\b`, 'i').test(sql);
    if (named) out[key] = row[key];
  }
  return out;
};

const serviceOver = (row: Record<string, unknown>, levels: EnrolmentLevelRow[]) => {
  const project = projecting(row);
  const db = {
    one: async (sql: string) => project(sql),
    query: async (sql: string) => (/FROM enrolment_level/.test(sql) ? levels : []),
  };
  const resolver = { buildScopeWhere: () => 'TRUE' };
  return new InvoiceService(db as any, resolver as any, {} as any);
};

const ctxFor = (row = FRE003_ROW, levels = FRE003_LEVELS) =>
  (serviceOver(row, levels) as any).enrolmentContext(50, {} as any) as Promise<any>;

const cuts = (items: any[]) => items.map((i) => Number(i.discount_value ?? 0));

describe('FB-2026-090 — SANITY: these checks can see what they claim to check', () => {
  it('the fake db really drops a column the query does not name', async () => {
    const project = projecting(FRE003_ROW);
    expect(project('SELECT e.fee_minor FROM enrolment e').fee_minor).toBe(6650000);
    expect(project('SELECT e.fee_minor FROM enrolment e')).not.toHaveProperty('discount_scope');
    expect(project('SELECT e.discount_scope FROM enrolment e').discount_scope).toBe('level');
  });

  it('and the context really reaches the real query and builds real lines', async () => {
    const ctx = await ctxFor();
    expect(ctx.enrolment_id).toBe(50);
    expect(ctx.defaultItems.length).toBeGreaterThan(1);
    expect(ctx.defaultItems[0].description).toBe('French Language — French A1');
  });

  it('the rule itself was always right — given the scope, the own discounts are used', () => {
    const items = enrolmentDefaultItems({ ...FRE003_ROW }, FRE003_LEVELS);
    expect(cuts(items).slice(0, 3)).toEqual([5500, 5500, 5500]);
  });
});

describe('FB-2026-090 — the enrolment context carries discount_scope to the fee table', () => {
  it('his three levels print 5,500 each, not 5,086.46 / 5,086.46 / 6,327.08', async () => {
    const ctx = await ctxFor();
    expect(cuts(ctx.defaultItems).slice(0, 3)).toEqual([5500, 5500, 5500]);
  });

  it('and the Amount on each line is fee minus that discount — 15,000 / 15,000 / 20,000', async () => {
    const ctx = await ctxFor();
    const net = ctx.defaultItems.slice(0, 3).map(
      (i: any) => Number(i.unit_price_minor) - Math.round(Number(i.discount_value) * 100),
    );
    expect(net).toEqual([1500000, 1500000, 2000000]);
  });

  it('the money does not move: the lines still add up to the enrolment exactly', async () => {
    const ctx = await ctxFor();
    const levelLines = ctx.defaultItems.filter((i: any) => !/exam fee/.test(i.description));
    const gross = levelLines.reduce((s: number, i: any) => s + Number(i.unit_price_minor), 0);
    const cut = levelLines.reduce((s: number, i: any) => s + Math.round(Number(i.discount_value) * 100), 0);
    expect(gross).toBe(Number(FRE003_ROW.fee_minor));
    expect(cut).toBe(Number(FRE003_ROW.discount_minor));
    expect(gross - cut).toBe(Number(FRE003_ROW.net_fee_minor));
  });

  it('the exam fee is still its own undiscounted line', async () => {
    const ctx = await ctxFor();
    const exam = ctx.defaultItems.find((i: any) => /exam fee/.test(i.description));
    expect(exam).toBeTruthy();
    expect(Number(exam.unit_price_minor)).toBe(300000);
    expect(Number(exam.discount_value)).toBe(0);
  });

  it('the vertical GST policy still travels with the context (FB-2026-082 stays fixed)', async () => {
    const ctx = await ctxFor();
    expect(ctx.seller_gst_enabled).toBe(false);
    expect(ctx.defaultItems.every((i: any) => Number(i.gst_pct) === 0)).toBe(true);
  });
});

describe('FB-2026-090 — nothing else changes shape', () => {
  it("an 'overall' enrolment still spreads its one discount pro-rata (enr 48 SPA-002)", async () => {
    const row = { ...FRE003_ROW, id: 48, enrolment_no: 'SPA-002', discount_scope: 'overall', exam_fee_minor: 0,
      fee_minor: 6650000, discount_minor: 650000, net_fee_minor: 6000000 };
    const levels: EnrolmentLevelRow[] = FRE003_LEVELS.map((l) => ({ ...l, discount_minor: 0 }));
    const ctx = await ctxFor(row, levels);
    const c = cuts(ctx.defaultItems);
    expect(c).not.toEqual([5500, 5500, 5500]);
    expect(Math.round(c.reduce((a, b) => a + b, 0) * 100)).toBe(650000);
  });

  it("scope 'level' with the per-level figures never written still falls back (enr 30 CH04-2026-001)", async () => {
    const row = { ...FRE003_ROW, id: 30, enrolment_no: 'CH04-2026-001', discount_scope: 'level', exam_fee_minor: 0,
      fee_minor: 2550000, discount_minor: 300000, net_fee_minor: 2250000 };
    const levels: EnrolmentLevelRow[] = [{ code: 'A1', label: 'Chinese A1', fee_minor: 2550000, discount_minor: 0 }];
    const ctx = await ctxFor(row, levels);
    expect(cuts(ctx.defaultItems)).toEqual([3000]);
  });

  // Re-opened 26 Dec: the lumped line now prints the fee and the discount rather than the net
  // and an empty Discount column — his SAPFI09-003 showed ₹25,000 with no sign of its ₹6,500.
  // Still one line, still the same taxable value. See fb090b-lumped-discount.spec.ts.
  it('an enrolment with no levels is still the one lumped line, now showing its discount', async () => {
    const row = { ...FRE003_ROW, discount_scope: 'level', exam_fee_minor: 0 };
    const ctx = await ctxFor(row, []);
    expect(ctx.defaultItems).toHaveLength(1);
    expect(ctx.defaultItems[0].description).toBe('French Language — course fee');
    expect(Number(ctx.defaultItems[0].unit_price_minor)).toBe(6650000);
    expect(ctx.defaultItems[0].discount_value).toBe('16500.00');
    expect(Number(ctx.defaultItems[0].unit_price_minor)
      - Math.round(Number(ctx.defaultItems[0].discount_value) * 100)).toBe(5000000);
  });

  it('an enrolment whose levels do not add up to its fee still falls back to the lumped line', async () => {
    const row = { ...FRE003_ROW, discount_scope: 'level', exam_fee_minor: 0, fee_minor: 9999999 };
    const ctx = await ctxFor(row, FRE003_LEVELS);
    expect(ctx.defaultItems).toHaveLength(1);
    expect(ctx.defaultItems[0].description).toBe('French Language — course fee');
  });
});

describe('FB-2026-090 — the SELECT names the column (a fake db never parses SQL)', () => {
  it('the enrolment context query asks Postgres for discount_scope', async () => {
    const seen: string[] = [];
    const db = {
      one: async (sql: string) => { seen.push(sql); return { ...FRE003_ROW }; },
      query: async () => FRE003_LEVELS,
    };
    const svc = new InvoiceService(db as any, { buildScopeWhere: () => 'TRUE' } as any, {} as any);
    await (svc as any).enrolmentContext(50, {} as any);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatch(/\be\.discount_scope\b/);
  });

  it('every enrolment column enrolmentDefaultItems reads is in that SELECT', async () => {
    const seen: string[] = [];
    const db = {
      one: async (sql: string) => { seen.push(sql); return { ...FRE003_ROW }; },
      query: async () => FRE003_LEVELS,
    };
    const svc = new InvoiceService(db as any, { buildScopeWhere: () => 'TRUE' } as any, {} as any);
    await (svc as any).enrolmentContext(50, {} as any);
    for (const col of ['fee_minor', 'discount_minor', 'net_fee_minor', 'exam_fee_minor', 'discount_scope', 'course_id']) {
      expect(seen[0]).toMatch(new RegExp(`\\b(e\\.${col}|AS ${col})\\b`));
    }
  });
});
