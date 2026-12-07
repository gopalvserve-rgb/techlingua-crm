/**
 * FB-2026-049 / FB-2026-047 / FB-2026-018 (b) (Md Alam, 6 Dec 2026) — "once this receipt has been
 * made, against this receipt, if there is such an 8,500 balance, then there is such an 8,500
 * balance, this will be LOCKED. When I make the next receipt … I have changed the old receipt's
 * outstanding … this is a glitch. This is causing problems in accounting."
 *
 * The student profile's Fee Receipt Records list printed ONE figure — the enrolment's balance TODAY
 * — on every row, so every older receipt's "due" moved the moment the next payment was taken. The
 * printed receipt and the standalone Fee Collection screen have both shown the as-at figure since
 * 5 Nov; `attachBalanceAfter` is what brings the profile list in line with them, with no new column
 * and no rewriting of receipts already given to students.
 */
import { attachBalanceAfter, paidAsAtMinor } from './as-at';

const R = (id: number, amount: number, received_at: string, enrolment_id = 37, total_payable_minor = 11960000) =>
  ({ id, amount_minor: amount, received_at, enrolment_id, total_payable_minor });

describe('FB-2026-049 — the balance on a receipt row is the balance AS AT that receipt', () => {
  // Pooja / DCH016-2026-001 on the live data: net 1,09,600 + exam 10,000 = 1,19,600 payable,
  // three receipts of 19,600 / 9,000 / 9,000.
  const live = [R(43, 1960000, '2026-12-04T13:34:12.749+05:30'), R(44, 900000, '2026-12-04T13:42:00.259+05:30'), R(45, 900000, '2026-12-07T02:31:58.529+05:30')];

  it('each receipt keeps its own balance — they are not all the latest one', () => {
    const out = attachBalanceAfter(live);
    expect(out.map((r) => r.balance_after_minor)).toEqual([10000000, 9100000, 8200000]);
    expect(out.map((r) => r.paid_as_at_minor)).toEqual([1960000, 2860000, 3760000]);
  });

  it('a NEW receipt does not move the balance already printed on the older ones', () => {
    const before = attachBalanceAfter(live).map((r) => r.balance_after_minor);
    const after = attachBalanceAfter([...live, R(46, 425000, '2026-12-08T10:00:00+05:30')]);
    expect(after.slice(0, 3).map((r) => r.balance_after_minor)).toEqual(before);
    expect(after[3].balance_after_minor).toBe(8200000 - 425000);
  });

  it('the order the rows arrive in does not matter — issue order decides (received_at, id)', () => {
    const desc = attachBalanceAfter([...live].reverse());
    expect(desc.map((r) => r.balance_after_minor)).toEqual([8200000, 9100000, 10000000]);
  });

  it('two same-day receipts are separated by id, not left on the same balance', () => {
    // The collect form posts a DATE, so same-day receipts share a timestamp — the bug as-at.ts
    // was written for. Both rows must NOT show the final balance.
    const sameDay = [R(50, 400000, '2026-11-10T00:00:00+05:30'), R(51, 400000, '2026-11-10T00:00:00+05:30')];
    expect(attachBalanceAfter(sameDay).map((r) => r.balance_after_minor)).toEqual([11960000 - 400000, 11960000 - 800000]);
  });

  it('a payment on another enrolment never reduces this enrolment’s receipt balance', () => {
    const mixed = [R(60, 400000, '2026-11-01T00:00:00+05:30', 37, 11960000), R(61, 5000000, '2026-11-02T00:00:00+05:30', 99, 2000000), R(62, 400000, '2026-11-03T00:00:00+05:30', 37, 11960000)];
    const out = attachBalanceAfter(mixed);
    expect(out[0].balance_after_minor).toBe(11960000 - 400000);
    expect(out[1].balance_after_minor).toBe(2000000 - 5000000);   // raw, unclamped — the screen clamps
    expect(out[2].balance_after_minor).toBe(11960000 - 800000);
  });

  it('rows carrying no enrolment and no payable still get numbers, never NaN', () => {
    const out = attachBalanceAfter([{ id: 1, amount_minor: 100, received_at: '2026-01-01' }]);
    expect(out[0].paid_as_at_minor).toBe(100);
    expect(out[0].balance_after_minor).toBe(-100);
  });

  it('it is the SAME arithmetic the printed receipt uses, not a second copy of it', () => {
    const out = attachBalanceAfter(live);
    for (const r of out) expect(r.paid_as_at_minor).toBe(paidAsAtMinor(live, r));
  });

  it('leaves every original field on the row', () => {
    const out = attachBalanceAfter(live);
    expect(out[0]).toMatchObject({ id: 43, amount_minor: 1960000, enrolment_id: 37 });
  });
});
