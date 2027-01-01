/**
 * FB-2026-103 (client, 30 Dec 2026, /m/perf/quotes, 54 s) — "in quotation, give serial number and
 * check box option and give action option in which you can delete, view, edit, etc. … here you can
 * filter date, date wise, search, number and check box option."
 *
 * The server half: the list takes the filters the new bar sends, and the tick boxes have a
 * bulk delete that cannot remove a quotation an enrolment was built from.
 *
 * The fake db below RECORDS the SQL and the parameters, because the defect class this guards
 * against is a filter the screen sends and the server silently drops — the rows would come back
 * looking plausible and nobody would notice the date window did nothing.
 */
import { QuotationService, QUOTATION_SCOPE_COLS } from './quotation.service';

interface Seen { sql: string; params: unknown[] }

function harness(rows: Record<string, any[]> = {}) {
  const seen: Seen[] = [];
  const match = (sql: string): any[] => {
    for (const [frag, out] of Object.entries(rows)) if (sql.includes(frag)) return out;
    return [];
  };
  const db = {
    query: async (sql: string, params: unknown[] = []) => { seen.push({ sql, params }); return match(sql); },
    one: async (sql: string, params: unknown[] = []) => { seen.push({ sql, params }); return match(sql)[0] ?? null; },
  } as never;
  // The real resolver writes a scope clause; a constant is enough to prove the filters are
  // ANDed WITH it rather than instead of it.
  const resolver = { buildScopeWhere: () => 'SCOPE_OK' } as never;
  const svc = new QuotationService(db, resolver, {} as never);
  return { svc, seen, listSql: () => seen.find((s) => /FROM quotation q/.test(s.sql) && /ORDER BY/.test(s.sql))! };
}

describe('FB-2026-103 — the Quotations list takes the filter bar\'s filters', () => {
  it('scopes by branch and vertical, as arrays, alongside the scope clause', async () => {
    const h = harness();
    await h.svc.list({} as never, { branch_ids: [40, 41], vertical_ids: [38] });
    const { sql, params } = h.listSql();
    expect(sql).toContain('q.branch_id = ANY($');
    expect(sql).toContain('q.vertical_id = ANY($');
    expect(sql).toContain('SCOPE_OK');
    expect(params).toContainEqual([40, 41]);
    expect(params).toContainEqual([38]);
  });

  it('takes SEVERAL statuses at once — the old list took exactly one', async () => {
    const h = harness();
    await h.svc.list({} as never, { statuses: ['draft', 'sent'] });
    const { sql, params } = h.listSql();
    expect(sql).toContain('q.status = ANY($');
    expect(params).toContainEqual(['draft', 'sent']);
  });

  it('still honours a single `status` (the lead sheet and the worker pass one)', async () => {
    const h = harness();
    await h.svc.list({} as never, { status: 'accepted' });
    expect(h.listSql().params).toContainEqual(['accepted']);
  });

  it('filters on the IST DAY the quotation was made, never a UTC timestamp', async () => {
    const h = harness();
    await h.svc.list({} as never, { from: '2026-12-01', to: '2026-12-31' });
    const { sql, params } = h.listSql();
    expect(sql).toContain(`(q.created_at AT TIME ZONE 'Asia/Kolkata')::date >= $`);
    expect(sql).toContain(`(q.created_at AT TIME ZONE 'Asia/Kolkata')::date <= $`);
    expect(sql).not.toMatch(/q\.created_at\s*>=\s*\$/);       // not the raw timestamptz
    expect(params).toContain('2026-12-01');
    expect(params).toContain('2026-12-31');
  });

  it('refuses a backwards or impossible window with a 400, not a 500 at the ::date cast', async () => {
    const h = harness();
    await expect(h.svc.list({} as never, { from: '2026-12-31', to: '2026-12-01' })).rejects.toThrow(/must not be after/);
    await expect(h.svc.list({} as never, { from: '2026-02-30' })).rejects.toThrow(/YYYY-MM-DD/);
  });

  it('the search box finds a quote number, a lead name AND a mobile number', async () => {
    const h = harness();
    await h.svc.list({} as never, { q: '9634178581' });
    const { sql, params } = h.listSql();
    expect(sql).toContain('q.quote_no ILIKE $');
    expect(sql).toContain('l.full_name ILIKE $');
    // digits against digits, the FB-2026-019 / FB-2026-100 rule
    expect(sql).toContain(`regexp_replace(COALESCE(l.phone, ''), '\\D', '', 'g') LIKE $`);
    expect(params.some((p) => String(p).includes('9634178581'))).toBe(true);
  });

  it('a NAME search is not widened into a phone search', async () => {
    const h = harness();
    await h.svc.list({} as never, { q: 'Mahak' });
    expect(h.listSql().sql).not.toContain('regexp_replace(');
  });

  // `q.is_current` is also a SELECTED column, so these two read the WHERE clause, not the
  // whole statement — the earlier version of this test passed on either behaviour.
  const whereOf = (sql: string) => sql.slice(sql.indexOf('WHERE'), sql.indexOf('ORDER BY'));

  it('asks for the current revision only, and still orders newest first', async () => {
    const h = harness();
    await h.svc.list({} as never, {});
    const { sql } = h.listSql();
    expect(whereOf(sql)).toContain('q.is_current');
    expect(sql).toContain('ORDER BY q.created_at DESC');
  });

  it('a lead\'s own sheet still sees every revision (lead_id drops is_current)', async () => {
    const h = harness();
    await h.svc.list({} as never, { lead_id: 7 });
    expect(whereOf(h.listSql().sql)).not.toContain('q.is_current');
  });

  it('the scope columns are the quotation\'s own, so a filter cannot widen access', () => {
    expect(QUOTATION_SCOPE_COLS.branch).toBe('q.branch_id');
    expect(QUOTATION_SCOPE_COLS.vertical).toBe('q.vertical_id');
    expect(QUOTATION_SCOPE_COLS.owner).toBe('q.owner_id');
  });
});

describe('FB-2026-103 — Delete, and the one thing it must refuse', () => {
  it('a quotation already converted into an enrolment is NOT deletable', async () => {
    const h = harness({
      'FROM quotation q': [{ id: 5, quote_no: 'QT-2026/0005', status: 'accepted' }],
      'FROM enrolment WHERE quotation_id': [{ enrolment_no: 'SPA-003' }],
    });
    await expect(h.svc.remove(5, { id: 1 }, {} as never)).rejects.toThrow(/SPA-003/);
    expect(h.seen.some((s) => /UPDATE quotation SET deleted_at/.test(s.sql))).toBe(false);
  });

  it('an ordinary quotation IS deleted — and soft-deleted, never destroyed', async () => {
    const h = harness({ 'FROM quotation q': [{ id: 6, quote_no: 'QT-2026/0006', status: 'draft' }] });
    await expect(h.svc.remove(6, { id: 1 }, {} as never)).resolves.toEqual({ id: 6, ok: true });
    const del = h.seen.find((s) => /UPDATE quotation SET/.test(s.sql))!;
    expect(del.sql).toContain('deleted_at = now()');
    expect(del.sql).toContain('deleted_by');
    expect(del.sql).not.toMatch(/DELETE\s+FROM/i);
  });

  it('the impact window counts by the SAME rule the delete enforces', async () => {
    const h = harness({ 'count(*) AS total': [{ total: '3', deletable: '2', blocked: '1' }] });
    const out = await h.svc.bulkDeleteImpact([1, 2, 3], {} as never);
    expect(out).toMatchObject({ total: 3, deletable: 2, blocked: 1 });
    const { sql } = h.seen.find((s) => /count\(\*\) AS total/.test(s.sql))!;
    expect(sql).toContain('LEFT JOIN enrolment e ON e.quotation_id = q.id');
    expect(sql).toContain('e.deleted_at IS NULL');
    expect(sql).toContain('SCOPE_OK');
  });

  it('the bulk delete skips the converted ones instead of failing the whole batch', async () => {
    const h = harness({ 'UPDATE quotation q SET': [{ id: '1' }, { id: '2' }] });
    const out = await h.svc.bulkDelete([1, 2, 3], { id: 9 }, {} as never);
    expect(out).toEqual({ deleted: 2 });
    const { sql, params } = h.seen.find((s) => /UPDATE quotation q SET/.test(s.sql))!;
    expect(sql).toContain('NOT EXISTS (SELECT 1 FROM enrolment e WHERE e.quotation_id = q.id');
    expect(sql).toContain('q.deleted_at IS NULL');
    expect(sql).toContain('SCOPE_OK');
    expect(params[0]).toEqual([1, 2, 3]);
    expect(params[1]).toBe(9);          // deleted_by is the user, not a literal
  });

  it('junk ids are dropped before any SQL runs — no empty ANY() and no string ids', async () => {
    const h = harness();
    expect(await h.svc.bulkDelete(['x', 0, -4] as never, { id: 1 }, {} as never)).toEqual({ deleted: 0 });
    expect(await h.svc.bulkDeleteImpact([] as never, {} as never)).toEqual({ total: 0, deletable: 0, blocked: 0 });
    expect(h.seen).toHaveLength(0);
  });

  it('the same id twice is one row, not two', async () => {
    const h = harness({ 'UPDATE quotation q SET': [{ id: '4' }] });
    await h.svc.bulkDelete([4, 4, 4], { id: 1 }, {} as never);
    expect(h.seen.find((s) => /UPDATE quotation q SET/.test(s.sql))!.params[0]).toEqual([4]);
  });
});
