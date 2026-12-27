import { enrolmentDefaultItems, InvoiceService, type EnrolmentLevelRow } from './invoice.service';
import { computeGstTotals } from './gst.util';

/**
 * FB-2026-081 (b)+(c) (Md Alam, 18 Dec 2026 — "yes you can start", 23 Dec 2026):
 * one line per course LEVEL in the fee table, each carrying its own discount, instead of the one
 * lumped "course fee" line.
 *
 * The money is the thing here. The enrolment totals are the source of truth and the itemisation
 * must reconcile to them EXACTLY — the grand total of a new invoice must come out the same as it
 * would have come out yesterday, to the paise. Every enrolment shape below is a real one, taken
 * off the live database on 24 Dec (probe81.js).
 */

const svc = Object.create(InvoiceService.prototype) as InvoiceService;
const norm = (items: unknown[]) => svc.normaliseItems(items, 'intra', { enabled: true, pct: 18 });
const totals = (items: unknown[]) => computeGstTotals(norm(items).map((i) => i.computed));

/** the lumped build, as it was before this change — the baseline every test compares against */
const lumpedItems = (e: any) => enrolmentDefaultItems(e, []);

const lv = (code: string, fee: number, discount = 0, label: string | null = null): EnrolmentLevelRow =>
  ({ code, label, fee_minor: fee, discount_minor: discount });

const enrolment = (o: Partial<any> = {}) => ({
  course_id: 7, course_name: 'French Language', seller_gst_enabled: true, seller_gst_pct: 18,
  discount_scope: 'overall', fee_minor: 0, discount_minor: 0, net_fee_minor: 0, exam_fee_minor: 0, ...o,
});

/* --- the real enrolments, exactly as the live rows read -------------------------------- */
// enr 48 SPA-002 — 3 Spanish levels, 66,500 gross, 6,500 overall discount, 60,000 net, ISSUED
const SPA002 = enrolment({ course_name: 'Spanish Language', fee_minor: 6650000, discount_minor: 650000, net_fee_minor: 6000000 });
const SPA002_LEVELS = [lv('A1', 2050000, 0, 'Spanish A1'), lv('A2', 2050000, 0, 'Spanish A2'), lv('B1', 2550000, 0, 'Spanish B1')];
// enr 14 FR001-2026-014 — scope 'level', the per-level discounts ARE written and add up
const LEVELSCOPE = enrolment({ discount_scope: 'level', fee_minor: 5100000, discount_minor: 1500000, net_fee_minor: 3600000 });
const LEVELSCOPE_LEVELS = [lv('A1', 2550000, 750000), lv('A2', 2550000, 750000)];
// enr 30 CH04-2026-001 — scope 'level' but the per-level figure was never written
const LEVELSCOPE_UNWRITTEN = enrolment({ course_name: 'Chinese Language', discount_scope: 'level', fee_minor: 2550000, discount_minor: 300000, net_fee_minor: 2250000 });
const LEVELSCOPE_UNWRITTEN_LEVELS = [lv('A1', 2550000, 0)];
// enr 47 FRE-002 — two levels AND an exam fee
const WITH_EXAM = enrolment({ fee_minor: 5100000, discount_minor: 1100000, net_fee_minor: 4000000, exam_fee_minor: 200000 });
const WITH_EXAM_LEVELS = [lv('A1', 2550000), lv('A2', 2550000)];
// enr 24 FR001-2026-021 — one level only
const ONE_LEVEL = enrolment({ fee_minor: 2050000, discount_minor: 400000, net_fee_minor: 1650000 });
const ONE_LEVEL_LEVELS = [lv('A1', 2050000)];
// an enrolment with no levels at all (11 of the 39 live ones)
const NO_LEVELS = enrolment({ fee_minor: 3000000, discount_minor: 500000, net_fee_minor: 2500000 });

describe('FB-2026-081 (b) — SANITY: these checks can see what they claim to check', () => {
  it('the builder really produces one line per level', () => {
    const items = enrolmentDefaultItems(SPA002, SPA002_LEVELS);
    expect(items).toHaveLength(3);
    expect(items.map((i) => i.description)).toEqual([
      'French Language — Spanish A1', 'French Language — Spanish A2', 'French Language — Spanish B1',
    ].map((s) => s.replace('French', 'Spanish')));
  });

  it('and the totals helper really computes a non-zero invoice', () => {
    const t = totals(enrolmentDefaultItems(SPA002, SPA002_LEVELS));
    expect(t.taxable_minor).toBeGreaterThan(0);
    expect(t.total_minor).toBeGreaterThan(t.taxable_minor);
  });
});

describe('FB-2026-081 (b)+(c) — NOTHING ALREADY PRICED CHANGES', () => {
  /** the check that matters most: the invoice a new bill comes to is the invoice it came to before */
  for (const [name, e, levels] of [
    ['SPA-002 (3 levels, overall discount)', SPA002, SPA002_LEVELS],
    ['scope=level, written', LEVELSCOPE, LEVELSCOPE_LEVELS],
    ['scope=level, not written', LEVELSCOPE_UNWRITTEN, LEVELSCOPE_UNWRITTEN_LEVELS],
    ['two levels + exam fee', WITH_EXAM, WITH_EXAM_LEVELS],
    ['a single level', ONE_LEVEL, ONE_LEVEL_LEVELS],
  ] as Array<[string, any, EnrolmentLevelRow[]]>) {
    it(`${name}: the grand total is exactly what the lumped line billed`, () => {
      const before = totals(lumpedItems(e));
      const after = totals(enrolmentDefaultItems(e, levels));
      expect(after.total_minor).toBe(before.total_minor);
      expect(after.taxable_minor).toBe(before.taxable_minor);
      expect(after.cgst_minor + after.sgst_minor + after.igst_minor)
        .toBe(before.cgst_minor + before.sgst_minor + before.igst_minor);
    });

    it(`${name}: the taxable value is the enrolment's Net + Exam fee`, () => {
      const t = totals(enrolmentDefaultItems(e, levels));
      expect(t.taxable_minor).toBe(Number(e.net_fee_minor) + Number(e.exam_fee_minor));
    });

    it(`${name}: Total = Net + Exam + Tax (+ round-off)`, () => {
      const t = totals(enrolmentDefaultItems(e, levels));
      expect(t.total_minor).toBe(
        Number(e.net_fee_minor) + Number(e.exam_fee_minor)
        + t.cgst_minor + t.sgst_minor + t.igst_minor + t.round_off_minor,
      );
    });
  }

  /**
   * FB-2026-090 re-open (26 Dec 2026) changed ONE thing here: the single line now shows the fee
   * and the discount instead of the net with an empty Discount column. The taxable value is
   * the same ₹25,000 either way, so no total moves — see fb090b-lumped-discount.spec.ts.
   */
  it('an enrolment with NO levels is still one line — now showing its discount', () => {
    expect(enrolmentDefaultItems(NO_LEVELS, [])).toEqual([{
      course_id: 7, description: 'French Language — course fee', qty: 1,
      unit_price_minor: 3000000, discount_type: 'amount', discount_value: '5000.00', gst_pct: 18,
    }]);
  });
});

describe('FB-2026-081 (b) — one line per level', () => {
  it('each line carries that level’s own fee', () => {
    const items = enrolmentDefaultItems(SPA002, SPA002_LEVELS);
    expect(items.map((i) => i.unit_price_minor)).toEqual([2050000, 2050000, 2550000]);
    expect(items.reduce((s, i) => s + i.unit_price_minor, 0)).toBe(Number(SPA002.fee_minor));
  });

  it('the level is named on the line — he can tell A1 from B1', () => {
    const items = enrolmentDefaultItems(SPA002, SPA002_LEVELS);
    expect(items[0].description).toBe('Spanish Language — Spanish A1');
    expect(items[2].description).toBe('Spanish Language — Spanish B1');
  });

  it('a level with no label falls back to its code', () => {
    const items = enrolmentDefaultItems(ONE_LEVEL, ONE_LEVEL_LEVELS);
    expect(items[0].description).toBe('French Language — A1');
  });

  it('the lines keep the order he arranged the levels in', () => {
    const items = enrolmentDefaultItems(SPA002, SPA002_LEVELS);
    expect(items.map((i) => i.description.split('— ')[1])).toEqual(['Spanish A1', 'Spanish A2', 'Spanish B1']);
  });
});

describe('FB-2026-081 (c) — the discount, level-wise', () => {
  it('scope=level with the figures written: each level shows its OWN discount', () => {
    const items = enrolmentDefaultItems(LEVELSCOPE, LEVELSCOPE_LEVELS);
    expect(items.map((i) => i.discount_value)).toEqual(['7500.00', '7500.00']);
  });

  it('an uneven level-wise discount is shown as entered, not averaged', () => {
    const e = enrolment({ discount_scope: 'level', fee_minor: 5100000, discount_minor: 1000000, net_fee_minor: 4100000 });
    const items = enrolmentDefaultItems(e, [lv('A1', 2550000, 900000), lv('A2', 2550000, 100000)]);
    expect(items.map((i) => i.discount_value)).toEqual(['9000.00', '1000.00']);
    expect(totals(items).taxable_minor).toBe(4100000);
  });

  it('scope=overall: the one discount is spread across the levels, pro-rata by fee', () => {
    const items = enrolmentDefaultItems(SPA002, SPA002_LEVELS);
    // 6,500 over 20,500 / 20,500 / 25,500 of a 66,500 gross
    expect(items.map((i) => i.discount_value)).toEqual(['2003.75', '2003.75', '2492.50']);
    expect(norm(items).reduce((s, i) => s + i.computed.discount_minor, 0)).toBe(650000);
  });

  it('scope=level with the figures NOT written falls back to the enrolment’s own discount', () => {
    const items = enrolmentDefaultItems(LEVELSCOPE_UNWRITTEN, LEVELSCOPE_UNWRITTEN_LEVELS);
    expect(items.map((i) => i.discount_value)).toEqual(['3000.00']);
    expect(totals(items).taxable_minor).toBe(2250000);
  });

  it('a discount that will not divide evenly still sums to the paise — the remainder rides the last line', () => {
    const e = enrolment({ fee_minor: 300000, discount_minor: 10000, net_fee_minor: 290000 });
    const items = enrolmentDefaultItems(e, [lv('A1', 100000), lv('A2', 100000), lv('B1', 100000)]);
    expect(norm(items).reduce((s, i) => s + i.computed.discount_minor, 0)).toBe(10000);
    expect(totals(items).taxable_minor).toBe(290000);
  });

  it('no discount at all prints no discount on any line', () => {
    const e = enrolment({ course_name: 'Russian Language', fee_minor: 4100000, discount_minor: 0, net_fee_minor: 4100000 });
    const items = enrolmentDefaultItems(e, [lv('A1', 2050000), lv('A2', 2050000)]);
    expect(items.map((i) => i.discount_value)).toEqual(['0.00', '0.00']);
    expect(totals(items).taxable_minor).toBe(4100000);
  });
});

describe('FB-2026-081 (b) — the exam fee is untouched', () => {
  it('it stays one separate line, after the levels, and is never discounted', () => {
    const items = enrolmentDefaultItems(WITH_EXAM, WITH_EXAM_LEVELS);
    expect(items).toHaveLength(3);
    expect(items[2]).toMatchObject({ description: 'French Language — exam fee', unit_price_minor: 200000, discount_value: 0 });
  });

  it('an enrolment with no exam fee gets no exam line', () => {
    expect(enrolmentDefaultItems(SPA002, SPA002_LEVELS).some((i) => /exam/i.test(i.description))).toBe(false);
  });
});

describe('FB-2026-081 (b) — a drifted enrolment is never itemised into wrong numbers', () => {
  it('levels that do not add up to the enrolment fee fall back to the lumped line', () => {
    const e = enrolment({ fee_minor: 5000000, discount_minor: 0, net_fee_minor: 5000000 });
    const items = enrolmentDefaultItems(e, [lv('A1', 2000000), lv('A2', 2000000)]); // 40,000 ≠ 50,000
    expect(items).toEqual(lumpedItems(e));
  });

  it('an enrolment whose fee − discount ≠ net falls back to the lumped line', () => {
    const e = enrolment({ fee_minor: 4000000, discount_minor: 500000, net_fee_minor: 3000000 });
    const items = enrolmentDefaultItems(e, [lv('A1', 2000000), lv('A2', 2000000)]);
    expect(items).toEqual(lumpedItems(e));
  });

  it('levels that sum to nothing fall back to the lumped line', () => {
    const e = enrolment({ fee_minor: 0, discount_minor: 0, net_fee_minor: 0 });
    expect(enrolmentDefaultItems(e, [lv('A1', 0)])).toEqual(lumpedItems(e));
  });
});

describe('FB-2026-081 (b) — the vertical’s GST policy still rules every line', () => {
  it('GST off on the vertical means 0% on every level line (FB-2026-082)', () => {
    const e = { ...SPA002, seller_gst_enabled: false };
    const items = enrolmentDefaultItems(e, SPA002_LEVELS);
    expect(items.every((i) => i.gst_pct === 0)).toBe(true);
    const t = totals(items);
    expect(t.cgst_minor + t.sgst_minor + t.igst_minor).toBe(0);
    expect(t.total_minor).toBe(6000000);
  });

  it('a non-18% vertical rate reaches every level line', () => {
    const items = enrolmentDefaultItems({ ...SPA002, seller_gst_pct: 5 }, SPA002_LEVELS);
    expect(items.every((i) => i.gst_pct === 5)).toBe(true);
  });
});

describe('FB-2026-081 (b) — the lines survive the invoice validator', () => {
  it('every generated line passes normaliseItems unchanged', () => {
    const items = enrolmentDefaultItems(SPA002, SPA002_LEVELS);
    const n = norm(items);
    expect(n).toHaveLength(3);
    expect(n.map((i) => i.computed.gross_minor)).toEqual([2050000, 2050000, 2550000]);
    expect(n.reduce((s, i) => s + i.computed.taxable_minor, 0)).toBe(6000000);
  });

  it('a 14-level enrolment is still inside the 50-line limit', () => {
    const levels = Array.from({ length: 14 }, (_, i) => lv(`L${i + 1}`, 100000));
    const e = enrolment({ fee_minor: 1400000, discount_minor: 0, net_fee_minor: 1400000 });
    expect(() => norm(enrolmentDefaultItems(e, levels))).not.toThrow();
  });
});
