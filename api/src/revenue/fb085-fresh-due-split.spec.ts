/**
 * FB-2026-085 (Md Alam, 20 Dec 2026, Finance & Collections › Collection Reports, 62 s, with his
 * own mock-up attached) — "here we have to put some columns: gross collected, refunds, fresh
 * collected, fees collected, net collected … all KPI cards should be filterable — filterable
 * means CLICKABLE. Click from there and see the full list."
 *
 * The split could not be derived when the note arrived, so he was asked on 24 Dec which rule he
 * meant. His answer, 24 Dec 23:26 UTC:
 *
 *   "Yes first payment (either down payment or first installment) at admission is Fresh and
 *    everything after is 'Due Fee Collection'."
 *
 * THE RULE, therefore: the enrolment's EARLIEST surviving receipt is Fresh; every later receipt
 * on that enrolment is Due. These tests pin the two things that rule can get wrong:
 *
 *   1. the "first" must be decided over the enrolment's WHOLE history, never inside the report's
 *      date window — otherwise asking for "this month" re-christens that month's first receipt as
 *      Fresh and the split silently changes with the filter;
 *   2. a reversed receipt (which carries `deleted_at`) must be out of the "first" decision too,
 *      or reversing an admission payment would promote the next one to Fresh.
 *
 * Both live in SQL, so the SQL text is what is asserted — with the db double returning the row
 * shape the real query really returns (PLAYBOOK, 24 Dec: a fixture that omits a column tests
 * nothing).
 */
import { RevenueService } from './revenue.service';
import { CollectionReportService } from './collection-report.service';
import { FeeService } from '../fees/fee.service';

const resolver = { buildScopeWhere: () => '1=1' } as any;

/** Captures every SQL it is asked and replays a scripted sequence of result sets. */
function spyDb(sequences: any[][]) {
  const sql: string[] = [];
  let i = 0;
  return {
    sql,
    db: {
      one: async () => ({ name: 'Tech Lingua' }),
      query: async (text: string) => { sql.push(text); return sequences[i++] ?? []; },
    } as any,
  };
}

/** A receipts row exactly as the real grouped query returns it — every column, as strings. */
const receiptsRow = (o: { label: string; gross: number; n: number; fresh: number; freshN: number; due: number; dueN: number }) => ({
  label: o.label, gross_minor: String(o.gross), n: String(o.n),
  fresh_minor: String(o.fresh), fresh_n: String(o.freshN),
  due_minor: String(o.due), due_n: String(o.dueN),
});

describe('FB-2026-085 — the Fresh / Due Fee Collection split', () => {
  describe('the rule, in SQL', () => {
    it('asks the database for fresh and due, split on the enrolment\'s first receipt', async () => {
      const { sql, db } = spyDb([[], []]);
      await new RevenueService(db, resolver).collection({} as any, { group_by: 'day' });
      const receipts = sql[0];
      expect(receipts).toMatch(/AS fresh_minor/);
      expect(receipts).toMatch(/AS due_minor/);
      expect(receipts).toMatch(/AS fresh_n/);
      expect(receipts).toMatch(/AS due_n/);
      // fresh = THIS receipt is the enrolment's first; due = it is not.
      expect(receipts).toMatch(/FILTER \(WHERE fr\.id = fx\.first_id\)/);
      expect(receipts).toMatch(/FILTER \(WHERE fr\.id IS DISTINCT FROM fx\.first_id\)/);
    });

    it('finds the first receipt over the enrolment\'s WHOLE history, not inside the date window', async () => {
      const { sql, db } = spyDb([[], []]);
      await new RevenueService(db, resolver).collection({} as any, { group_by: 'day', from: '2026-12-01', to: '2026-12-31' });
      const receipts = sql[0];
      // the window IS applied to what is counted …
      expect(receipts).toMatch(/fr\.received_at >= \$\d+::date/);
      // … but the lateral that decides "first" must not carry it, or December's first receipt
      // would be called Fresh on a December report and Due on an All-time one.
      const lateral = /LEFT JOIN LATERAL \(([\s\S]*?)\) fx ON TRUE/.exec(receipts);
      expect(lateral).not.toBeNull();
      expect(lateral![1]).toMatch(/ORDER BY f2\.received_at ASC, f2\.id ASC LIMIT 1/);
      expect(lateral![1]).not.toMatch(/received_at\s*>=|received_at\s*</);
      expect(lateral![1]).not.toMatch(/\$\d+/);
    });

    /**
     * Found by the LIVE probe on 25 Dec, not here: every grouped query must build its label from
     * the expression it groups by, or Postgres refuses the query outright. Monthly was writing
     * `to_char(received_at, 'Mon YYYY')` while grouping by `date_trunc('month', received_at)` and
     * had been answering 500 on both Revenue and Collection Reports. A fake db cannot catch this
     * — it never parses the SQL — so the shape is asserted instead.
     */
    it('every dimension labels itself from the expression it GROUPS BY', async () => {
      for (const dim of ['day', 'month'] as const) {
        const { sql, db } = spyDb([[], []]);
        await new RevenueService(db, resolver).collection({} as any, { group_by: dim });
        const m = /SELECT (.*?) AS label/s.exec(sql[0])!;
        const group = /GROUP BY (.*?) ORDER BY/s.exec(sql[0])![1].trim();
        expect(m[1]).toContain(group);
      }
    });

    it('leaves a reversed receipt out of the first-receipt decision', async () => {
      const { sql, db } = spyDb([[], []]);
      await new RevenueService(db, resolver).collection({} as any, { group_by: 'branch' });
      const lateral = /LEFT JOIN LATERAL \(([\s\S]*?)\) fx ON TRUE/.exec(sql[0])!;
      expect(lateral[1]).toMatch(/f2\.deleted_at IS NULL/);
      expect(lateral[1]).toMatch(/f2\.enrolment_id = fr\.enrolment_id/);
    });
  });

  describe('what comes back', () => {
    it('carries the split on every row and in the totals, and fresh + due is gross', async () => {
      const { db } = spyDb([
        [receiptsRow({ label: '01-12-2026', gross: 4_000_000, n: 3, fresh: 3_000_000, freshN: 1, due: 1_000_000, dueN: 2 }),
         receiptsRow({ label: '02-12-2026', gross: 1_025_000, n: 1, fresh: 1_025_000, freshN: 1, due: 0, dueN: 0 })],
        [{ label: '01-12-2026', refunds_minor: '500000', n: '1' }],
      ]);
      const out: any = await new RevenueService(db, resolver).collection({} as any, { group_by: 'day' });

      expect(out.rows[0].fresh_minor).toBe(3_000_000);
      expect(out.rows[0].due_minor).toBe(1_000_000);
      expect(out.rows[0].fresh_n).toBe(1);
      expect(out.rows[0].due_n).toBe(2);
      expect(out.rows[1].fresh_minor).toBe(1_025_000);
      expect(out.rows[1].due_minor).toBe(0);

      expect(out.totals.fresh_minor).toBe(4_025_000);
      expect(out.totals.due_minor).toBe(1_000_000);
      expect(out.totals.fresh_n).toBe(2);
      expect(out.totals.due_n).toBe(2);
      // the split is a partition of gross: it must add up, to the paisa, on every row and in total
      for (const r of out.rows) expect(r.fresh_minor + r.due_minor).toBe(r.gross_minor);
      expect(out.totals.fresh_minor + out.totals.due_minor).toBe(out.totals.gross_minor);
      expect(out.totals.fresh_n + out.totals.due_n).toBe(out.totals.receipts_n);
    });

    it('a refund-only group reports a zero split rather than NaN', async () => {
      const { db } = spyDb([
        [],
        [{ label: 'Cash', refunds_minor: '50000', n: '1' }],
      ]);
      const out: any = await new RevenueService(db, resolver).collection({} as any, { group_by: 'mode' });
      expect(out.rows[0].fresh_minor).toBe(0);
      expect(out.rows[0].due_minor).toBe(0);
      expect(out.rows[0].net_minor).toBe(-50_000);
      expect(Number.isNaN(out.totals.fresh_minor)).toBe(false);
      expect(Number.isNaN(out.totals.due_minor)).toBe(false);
    });

    it('refunds are NOT split — they stay their own column, as his drawing has them', async () => {
      const { db } = spyDb([
        [receiptsRow({ label: 'Main', gross: 1_000_000, n: 2, fresh: 600_000, freshN: 1, due: 400_000, dueN: 1 })],
        [{ label: 'Main', refunds_minor: '250000', n: '1' }],
      ]);
      const out: any = await new RevenueService(db, resolver).collection({} as any, { group_by: 'branch' });
      expect(out.rows[0].refunds_minor).toBe(250_000);
      expect(out.rows[0].net_minor).toBe(750_000);
      // net is still gross - refunds; the split does not touch it
      expect(out.rows[0].fresh_minor + out.rows[0].due_minor).toBe(out.rows[0].gross_minor);
    });
  });

  describe('the exports carry it too', () => {
    const reportRows = [
      [receiptsRow({ label: '01-12-2026', gross: 4_000_000, n: 3, fresh: 3_000_000, freshN: 1, due: 1_000_000, dueN: 2 })],
      [],
    ];

    it('the Excel / CSV / PDF columns include Fresh collection and Due fee collection', async () => {
      const { db } = spyDb(reportRows);
      const svc = new CollectionReportService(db, resolver, new RevenueService(db, resolver));
      const { buffer } = await svc.export({} as any, 'csv', { dimension: 'day' });
      const csv = buffer.toString('utf8');
      const [head, row, total] = csv.split('\r\n');
      expect(head).toContain('Fresh collection');
      expect(head).toContain('Due fee collection');
      // the money lands in the right columns, in rupees
      expect(row.split(',')).toEqual(['01-12-2026', '40000.00', '30000.00', '10000.00', '0.00', '40000.00', '3']);
      expect(total.split(',')).toEqual(['TOTAL', '40000.00', '30000.00', '10000.00', '0.00', '40000.00', '3']);
    });
  });

  describe('a card opens the receipts behind it (his "click and see the full list")', () => {
    const feeSvc = (db: any) => new FeeService(db, resolver, {} as any);

    it('split=fresh lists only each enrolment\'s first receipt', async () => {
      const { sql, db } = spyDb([[]]);
      await feeSvc(db).list({} as any, { split: 'fresh' });
      expect(sql[0]).toMatch(/fr\.id = \(\s*SELECT f2\.id FROM fee_receipt f2/);
      expect(sql[0]).toMatch(/f2\.deleted_at IS NULL/);
      expect(sql[0]).toMatch(/ORDER BY f2\.received_at ASC, f2\.id ASC LIMIT 1/);
    });

    it('split=due lists every receipt that is NOT the first', async () => {
      const { sql, db } = spyDb([[]]);
      await feeSvc(db).list({} as any, { split: 'due' });
      expect(sql[0]).toMatch(/fr\.id IS DISTINCT FROM \(\s*SELECT f2\.id FROM fee_receipt f2/);
    });

    it('no split, or a junk split, lists everything exactly as before', async () => {
      for (const split of [undefined, '', 'everything', 'DROP TABLE']) {
        const { sql, db } = spyDb([[]]);
        await feeSvc(db).list({} as any, { split });
        expect(sql[0]).not.toMatch(/SELECT f2\.id FROM fee_receipt f2/);
      }
    });

    it('the split narrows the SAME list — the date window and the scope still apply', async () => {
      const { sql, db } = spyDb([[]]);
      await feeSvc(db).list({} as any, { split: 'fresh', from: '2026-12-01', to: '2026-12-31', mode: 'upi' });
      expect(sql[0]).toMatch(/fr\.received_at >= \$\d+::timestamptz/);
      expect(sql[0]).toMatch(/fr\.mode = \$\d+::varchar/);
      expect(sql[0]).toMatch(/fr\.id = \(/);
    });
  });
});
