/**
 * FB-2026-061 (Md Alam, 9 Dec 2026; chased 15 Dec "any update?") — the Enrolment Approvals queue:
 *
 *   "This sorting is the newest first … the sorting is not up and down … this is upside down,
 *    the oldest to the newest, the newest is coming down the most — the newest is here, the
 *    NEWEST FIRST, and then the filtration. Give the filter option here, we will filter DATE
 *    WISE, and put it according to the newest first, because it is 2, 4, 5, 10 — when it will
 *    be in cycles, where will we find it?"
 *
 * The queue was ordered `requested_at ASC`, so the newest request sank to the bottom of 200 rows
 * and there was no way to narrow it to a date. These pin the SQL the screen depends on.
 */
import { ApprovalService } from './approval.service';

const scopeWhere = 'TRUE';
const mk = () => {
  const seen: Array<{ sql: string; params: unknown[] }> = [];
  const db = { query: (sql: string, params: unknown[]) => { seen.push({ sql, params }); return Promise.resolve([]); } };
  const resolver = { buildScopeWhere: () => scopeWhere };
  const svc = new ApprovalService(db as never, {} as never, resolver as never);
  return { svc, seen };
};

describe('FB-2026-061 — the approval queue is NEWEST FIRST and filterable by date', () => {
  it('orders the newest request first, not last', async () => {
    const { svc, seen } = mk();
    await svc.queue({} as never, {});
    expect(seen).toHaveLength(1);
    expect(seen[0].sql).toContain('ORDER BY a.requested_at DESC');
    expect(seen[0].sql).not.toContain('ORDER BY a.requested_at ASC');
  });

  it('breaks a tie on the id, so two requests in the same second keep a stable newest-first order', async () => {
    const { svc, seen } = mk();
    await svc.queue({} as never, {});
    expect(seen[0].sql).toContain('ORDER BY a.requested_at DESC, a.id DESC');
  });

  it('still filters by status, and that parameter is not shifted by the date range', async () => {
    const { svc, seen } = mk();
    await svc.queue({} as never, { status: 'approved', from: '2026-12-01', to: '2026-12-09' });
    const { sql, params } = seen[0];
    const statusIdx = params.indexOf('approved') + 1;
    expect(sql).toContain(`a.status = $${statusIdx}::varchar`);
    expect(params).toEqual(['approved', '2026-12-01', '2026-12-09']);
  });

  it('narrows to a requested-on window, the to-date INCLUSIVE (the whole day)', async () => {
    const { svc, seen } = mk();
    await svc.queue({} as never, { from: '2026-12-01', to: '2026-12-09' });
    const { sql, params } = seen[0];
    expect(sql).toContain('a.requested_at >= $2::timestamptz');
    expect(sql).toContain('a.requested_at < ($3::date + 1)');
    expect(params).toEqual(['pending', '2026-12-01', '2026-12-09']);
  });

  it('one open end is allowed — a from with no to, and a to with no from', async () => {
    const a = mk();
    await a.svc.queue({} as never, { from: '2026-12-01' });
    expect(a.seen[0].sql).toContain('a.requested_at >= $2::timestamptz');
    expect(a.seen[0].sql).not.toContain('::date + 1');
    const b = mk();
    await b.svc.queue({} as never, { to: '2026-12-09' });
    expect(b.seen[0].sql).toContain('a.requested_at < ($2::date + 1)');
    expect(b.seen[0].sql).not.toContain('>= $2::timestamptz');
  });

  it('no date range at all leaves the SQL exactly as it was — no empty AND', async () => {
    const { svc, seen } = mk();
    await svc.queue({} as never, {});
    expect(seen[0].sql).not.toContain('requested_at >=');
    expect(seen[0].sql).not.toMatch(/AND\s+ORDER BY/);
    expect(seen[0].params).toEqual(['pending']);
  });

  it('a malformed or impossible date is a 400, never a 500 at the ::date cast', async () => {
    const { svc } = mk();
    await expect(svc.queue({} as never, { from: 'last-week' })).rejects.toThrow(/YYYY-MM-DD/);
    await expect(svc.queue({} as never, { to: '2026-02-30' })).rejects.toThrow(/YYYY-MM-DD/);
    await expect(svc.queue({} as never, { from: '2026-12-09', to: '2026-12-01' })).rejects.toThrow(/must not be after/);
  });
});
