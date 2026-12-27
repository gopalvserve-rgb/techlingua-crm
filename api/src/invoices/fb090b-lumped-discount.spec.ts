import { enrolmentDefaultItems } from './invoice.service';

/**
 * FB-2026-090 RE-OPENED (Md Alam, 26 Dec 2026, 22:35 UTC) — **"still problem is same in other
 * new enrollment please check and fix it. i created new enrollment abhishek kumar the problem
 * is same for this."**
 *
 * He made two enrolments for Abhishek Kumar at 21:36 and raised both invoices at 22:31, four
 * minutes before writing. **SAPFI09-003** is the one this fixes: a ₹31,500 course fee with a
 * ₹6,500 discount and no course levels. The invoice printed
 *
 *     SAP S/4HANA FICO — course fee     ₹25,000      —        ₹25,000
 *
 * The fee was understated by the discount and the discount itself never appeared: the single
 * line carried the NET fee with a zero discount, so the Discount column could only ever be
 * empty. 25 of his 39 live enrolments have no levels and every discounted one printed this way.
 *
 * The totals were never wrong, and still are not: the taxable value is net either way, so the
 * tax and the grand total do not move by a paisa. Only what the invoice SHOWS changes.
 *
 * (The other half of the re-open — a single enrolment-wide discount on an enrolment that DOES
 * have levels, where the discount is spread pro-rata and lands on odd paise — is a question for
 * him, not a guess by us. It is asked on the note.)
 *
 * These drive the real exported `enrolmentDefaultItems`, with rows shaped like the real ones.
 */

/** An enrolment row as `enrolmentContext` SELECTs it, with his own figures by default. */
const enr = (over: Record<string, unknown> = {}) => ({
  course_id: 86, course_name: 'SAP S/4HANA FICO',
  fee_minor: 3150000, discount_minor: 650000, net_fee_minor: 2500000, exam_fee_minor: 0,
  discount_scope: 'overall', seller_gst_enabled: false, seller_gst_pct: 18,
  ...over,
});

describe('FB-2026-090 re-open — SANITY: these checks can see what they claim to check', () => {
  it('the builder really returns the single course-fee line for an enrolment with no levels', () => {
    const items = enrolmentDefaultItems(enr(), []);
    expect(items).toHaveLength(1);
    expect(items[0].description).toBe('SAP S/4HANA FICO — course fee');
  });

  it('and an undiscounted enrolment carries no discount — so a match below means something', () => {
    const items = enrolmentDefaultItems(enr({ discount_minor: 0, net_fee_minor: 3150000 }), []);
    expect(items[0].discount_value).toBe(0);
    expect(items[0].unit_price_minor).toBe(3150000);
  });
});

describe('FB-2026-090 re-open — the discount on an enrolment with no levels is PRINTED', () => {
  it('his SAPFI09-003: the fee, the discount and the net, as the enrolment records them', () => {
    const items = enrolmentDefaultItems(enr(), []);
    expect(items[0].unit_price_minor).toBe(3150000);      // ₹31,500 fee, not the net
    expect(items[0].discount_value).toBe('6500.00');      // ₹6,500, in rupees as the column reads
    expect(items[0].discount_type).toBe('amount');
  });

  it('the taxable value is still the net — no total anywhere moves', () => {
    const items = enrolmentDefaultItems(enr(), []);
    const taxable = items[0].unit_price_minor - Math.round(Number(items[0].discount_value) * 100);
    expect(taxable).toBe(2500000);
  });

  it('the exam fee stays a separate, undiscounted line', () => {
    const items = enrolmentDefaultItems(enr({ exam_fee_minor: 300000 }), []);
    expect(items).toHaveLength(2);
    expect(items[1].description).toBe('SAP S/4HANA FICO — exam fee');
    expect(items[1].unit_price_minor).toBe(300000);
    expect(items[1].discount_value).toBe(0);
  });

  it('a course with no name still prints, and still shows the discount', () => {
    const items = enrolmentDefaultItems(enr({ course_name: '' }), []);
    expect(items[0].description).toBe('Course fee');
    expect(items[0].discount_value).toBe('6500.00');
  });

  it('the vertical\'s GST rate is untouched by this', () => {
    expect(enrolmentDefaultItems(enr(), [])[0].gst_pct).toBe(0);
    expect(enrolmentDefaultItems(enr({ seller_gst_enabled: true, seller_gst_pct: 18 }), [])[0].gst_pct).toBe(18);
  });
});

describe('FB-2026-090 re-open — it never prints a discount that would misstate the enrolment', () => {
  it('fee − discount ≠ net (a drifted enrolment) keeps the old single net line', () => {
    const items = enrolmentDefaultItems(enr({ net_fee_minor: 2400000 }), []);
    expect(items[0].unit_price_minor).toBe(2400000);
    expect(items[0].discount_value).toBe(0);
  });

  it('no discount at all is still one plain line at the fee', () => {
    const items = enrolmentDefaultItems(enr({ fee_minor: 2500000, discount_minor: 0, net_fee_minor: 2500000 }), []);
    expect(items[0].unit_price_minor).toBe(2500000);
    expect(items[0].discount_value).toBe(0);
  });

  it('a missing fee_minor (nothing to compare against) keeps the old line', () => {
    const items = enrolmentDefaultItems(enr({ fee_minor: 0 }), []);
    expect(items[0].unit_price_minor).toBe(2500000);
    expect(items[0].discount_value).toBe(0);
  });

  it('a 100% discount — net zero — still prints the fee and the discount', () => {
    const items = enrolmentDefaultItems(enr({ fee_minor: 3150000, discount_minor: 3150000, net_fee_minor: 0 }), []);
    expect(items[0].unit_price_minor).toBe(3150000);
    expect(items[0].discount_value).toBe('31500.00');
  });
});

describe('FB-2026-090 re-open — the level-wise invoices from 26 Dec are unchanged', () => {
  const levels = [
    { code: 'A1', label: 'French A1', fee_minor: 2050000, discount_minor: 550000 },
    { code: 'A2', label: 'French A2', fee_minor: 2050000, discount_minor: 550000 },
    { code: 'B1', label: 'French B1', fee_minor: 2550000, discount_minor: 550000 },
  ];
  const fre = enr({
    course_name: 'French Language', fee_minor: 6650000, discount_minor: 1650000,
    net_fee_minor: 5000000, exam_fee_minor: 300000, discount_scope: 'level',
  });

  it('his FRE-003 still prints 5,500 against each of the three levels', () => {
    const items = enrolmentDefaultItems(fre, levels);
    expect(items.map((i) => i.discount_value)).toEqual(['5500.00', '5500.00', '5500.00', 0]);
    expect(items.map((i) => i.unit_price_minor)).toEqual([2050000, 2050000, 2550000, 300000]);
  });

  it('and an overall discount over levels is still spread, as it was before today', () => {
    const items = enrolmentDefaultItems(
      enr({ course_name: 'English Language', fee_minor: 2300000, discount_minor: 500000, net_fee_minor: 1800000 }),
      [{ code: 'A2', label: 'English A2', fee_minor: 1050000, discount_minor: 0 },
        { code: 'B1', label: 'English B1', fee_minor: 1250000, discount_minor: 0 }],
    );
    expect(items.map((i) => i.discount_value)).toEqual(['2282.60', '2717.40']);
  });
});
