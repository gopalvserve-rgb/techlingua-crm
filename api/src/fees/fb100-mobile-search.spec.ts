/**
 * FB-2026-100 (Md Alam, 28 Dec 2026 23:29 UTC, Finance & Collections › Fee Invoices, 102 s):
 *
 *   "the option that you have made, to search in Fee Invoice, search for invoice or buyer name …
 *    so in this, give the option of number. We can search from the number, because the number is
 *    very unique for anyone — the name can be the same. No one remembers the invoice number …
 *    same way Fee Receipt has been made here: student name, receipt number or reference number —
 *    so give the option of searching through the mobile number. Same way Fee Management …
 *    searching, student, enrolment. So this is not happening through the number. 86, 86 — look,
 *    the number is not working here."
 *
 * THREE search boxes, one rule. Leads has searched on the phone since FB-2026-019 (digits against
 * digits, so any formatting on either side matches); these three only ever looked at names and
 * document numbers. `buildPhoneSearch` is that rule, lifted out of the lead search so all of them
 * agree, and these tests pin the SQL each list builds — a fake db never parses SQL (25 Dec), so
 * the live probe is what proves the queries run.
 *
 * What must not change: a search that is NOT a number must not gain a phone clause (it would
 * widen a name search for nothing), and the Fee Receipts summary must build its WHERE exactly
 * the way the list builds its own, clause for clause, or the cards and the rows disagree
 * (FB-2026-086, 28 Dec).
 */
import { buildPhoneSearch } from '../common/phone.util';
import { FeeService } from './fee.service';
import { InvoiceService } from '../invoices/invoice.service';
import { DuesService } from '../paymentplans/dues.service';

/** A db that records the SQL it is asked for and answers nothing. */
function spyDb() {
  const sql: string[] = [];
  const params: unknown[][] = [];
  return {
    sql,
    params,
    query: async (s: string, p?: unknown[]) => { sql.push(s); params.push(p ?? []); return []; },
    one: async (s: string, p?: unknown[]) => { sql.push(s); params.push(p ?? []); return null; },
  };
}
const resolver = { buildScopeWhere: () => '1=1' } as any;

describe('FB-2026-100 — the three fee search boxes find a mobile number', () => {
  describe('buildPhoneSearch (the shared rule)', () => {
    it('matches digits against digits, so stored formatting cannot hide a row', () => {
      const params: unknown[] = [];
      const sql = buildPhoneSearch(['l.phone'], '9634178581', params);
      expect(sql).toContain(`regexp_replace(COALESCE(l.phone, ''), '\\D', '', 'g') LIKE $1`);
      expect(params).toEqual(['%9634178581%']);
    });

    it('a number typed with the country code finds one stored without it, and the other way round', () => {
      const params: unknown[] = [];
      buildPhoneSearch(['l.phone'], '+91 96341 78581', params);
      expect(params).toContain('%919634178581%');
      expect(params).toContain('%9634178581%');
    });

    it('a trunk zero and the 00 international prefix are both tried', () => {
      const a: unknown[] = []; buildPhoneSearch(['l.phone'], '09634178581', a);
      expect(a).toContain('%9634178581%');
      const b: unknown[] = []; buildPhoneSearch(['l.phone'], '0091 96341 78581', b);
      expect(b).toContain('%919634178581%');
    });

    it('every column it is given is searched', () => {
      const params: unknown[] = [];
      const sql = buildPhoneSearch(['gi.buyer_phone', 'l.phone', 'sp.phone'], '9634178581', params);
      expect(sql).toContain('gi.buyer_phone');
      expect(sql).toContain('l.phone');
      expect(sql).toContain('sp.phone');
    });

    it('a NAME is not a phone query — nothing is added and no parameter is burnt', () => {
      const params: unknown[] = [];
      expect(buildPhoneSearch(['l.phone'], 'abhishek kumar', params)).toBe('');
      expect(params).toEqual([]);
    });

    it('too few digits to mean anything (he typed "86") add nothing either', () => {
      const params: unknown[] = [];
      expect(buildPhoneSearch(['l.phone'], '86', params)).toBe('');
      expect(params).toEqual([]);
    });

    it('four digits is enough — the tail of a number is a real way to search', () => {
      const params: unknown[] = [];
      expect(buildPhoneSearch(['l.phone'], '8581', params)).not.toBe('');
      expect(params).toEqual(['%8581%']);
    });
  });

  describe('Fee Invoices', () => {
    const svc = () => { const db = spyDb(); return { db, s: new InvoiceService(db as any, resolver, {} as any) }; };

    it('searches the buyer phone on the invoice AND the enrolment behind it', async () => {
      const { db, s } = svc();
      await s.list({} as any, { q: '9634178581' });
      const sql = db.sql[0];
      expect(sql).toContain('gi.invoice_no ILIKE');
      expect(sql).toContain('gi.buyer_name ILIKE');
      expect(sql).toMatch(/regexp_replace\(COALESCE\(gi\.buyer_phone/);
      expect(sql).toMatch(/regexp_replace\(COALESCE\(l\.phone/);
      expect(sql).toMatch(/regexp_replace\(COALESCE\(sp\.phone/);
    });

    it('the phone clause is ORed in, never ANDed — a name search still works', async () => {
      const { db, s } = svc();
      await s.list({} as any, { q: 'abhishek' });
      expect(db.sql[0]).toContain('gi.buyer_name ILIKE');
      expect(db.sql[0]).not.toContain('regexp_replace');
    });

    it('the placeholders stay in step with the parameters that were pushed', async () => {
      const { db, s } = svc();
      await s.list({} as any, { q: '9634178581' });
      const highest = Math.max(...[...db.sql[0].matchAll(/\$(\d+)/g)].map((m) => Number(m[1])));
      expect(highest).toBe(db.params[0].length);
    });
  });

  describe('Fee Receipts', () => {
    const svc = () => { const db = spyDb(); return { db, s: new FeeService(db as any, resolver, {} as any) }; };

    it('the list searches the student mobile beside the name, receipt no and reference', async () => {
      const { db, s } = svc();
      await s.list({} as any, { q: '9634178581' });
      const sql = db.sql[0];
      expect(sql).toContain('fr.receipt_no ILIKE');
      expect(sql).toContain('fr.reference ILIKE');
      expect(sql).toMatch(/regexp_replace\(COALESCE\(l\.phone/);
      expect(sql).toMatch(/regexp_replace\(COALESCE\(sp\.phone/);
    });

    it('the cards above it search the same way, so they still count the rows on screen', async () => {
      const { db, s } = svc();
      await s.summary({} as any, { q: '9634178581' } as any);
      const period = db.sql.find((x) => /fresh_minor/.test(x));
      expect(period).toBeDefined();
      expect(period).toMatch(/regexp_replace\(COALESCE\(l\.phone/);
      expect(period).toMatch(/regexp_replace\(COALESCE\(sp\.phone/);
      // clause for clause the same as the list's, as FB-2026-086 requires
      expect(period).toMatch(/fr\.receipt_no ILIKE/);
      expect(period).toMatch(/fr\.reference ILIKE/);
    });

    it('the cards and the list place the same number of parameters for the same query', async () => {
      const a = svc(); await a.s.list({} as any, { q: '+91 96341 78581' });
      const b = svc(); await b.s.summary({} as any, { q: '+91 96341 78581' } as any);
      const listPhones = a.db.params[0].filter((p) => typeof p === 'string' && /^%\d+%$/.test(p));
      const periodIdx = b.db.sql.findIndex((x) => /fresh_minor/.test(x));
      const cardPhones = b.db.params[periodIdx].filter((p) => typeof p === 'string' && /^%\d+%$/.test(p));
      expect(cardPhones).toEqual(listPhones);
    });
  });

  describe('Fee Management', () => {
    const svc = () => { const db = spyDb(); return { db, s: new DuesService(db as any, resolver, {} as any, {} as any) }; };

    it('searches the student mobile and the WhatsApp number as well as name / enrolment no', async () => {
      const { db, s } = svc();
      await s.list({} as any, { q: '9634178581' });
      const sql = db.sql[0];
      expect(sql).toContain('d.enrolment_no ILIKE');
      expect(sql).toContain('d.student_name ILIKE');
      expect(sql).toMatch(/regexp_replace\(COALESCE\(d\.student_phone/);
      expect(sql).toMatch(/regexp_replace\(COALESCE\(d\.student_whatsapp/);
    });

    it('a name search is untouched', async () => {
      const { db, s } = svc();
      await s.list({} as any, { q: 'mahak' });
      expect(db.sql[0]).toContain('d.student_name ILIKE');
      expect(db.sql[0]).not.toContain('regexp_replace(COALESCE(d.student_phone');
    });

    it('the placeholders stay in step with the parameters that were pushed', async () => {
      const { db, s } = svc();
      await s.list({} as any, { q: '+91 96341 78581' });
      const highest = Math.max(...[...db.sql[0].matchAll(/\$(\d+)/g)].map((m) => Number(m[1])));
      expect(highest).toBe(db.params[0].length);
    });
  });
});
