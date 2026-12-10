import 'reflect-metadata';
import { LeadsService } from './leads.service';

/**
 * FB-2026-055 (client, 8 Dec 2026): "'Dispositions are logged' — what are the dispositions? …
 * Dispositions are not connected to connected. What has he done? Only then we will know."
 *
 * A 'disposition' activity row stored `{ call_disposition_id: 11 }` and nothing else, so the
 * timeline had an id it could not print. Two halves here:
 *   · logCallDisposition writes the NAME (and what it replaced) onto the row from now on;
 *   · the Activity query resolves the name for every row ALREADY in the table — including the
 *     bare-id stage moves the Start Calling queue writes — so the history he is looking at
 *     reads properly without rewriting a single row.
 */
function svcFor(opts: { lastId?: number | null; fromName?: string | null } = {}) {
  const queries: { sql: string; params: unknown[] }[] = [];
  const db = {
    one: async (sql: string, p: unknown[] = []) => {
      queries.push({ sql, params: p });
      if (/FROM lead l LEFT JOIN m_call_disposition/.test(sql)) {
        return {
          org_id: 1, branch_id: 40,
          last_call_disposition_id: opts.lastId ?? null,
          from_name: opts.fromName ?? null,
        };
      }
      if (/FROM m_call_disposition WHERE id/.test(sql)) return { id: 11, name: 'Connected' };
      // logCallDisposition finishes by re-reading the lead for the response
      if (/FROM lead l/.test(sql)) return { id: 148, org_id: 1, branch_id: 40, pipeline_id: 2 };
      return null;
    },
    query: async (sql: string, p: unknown[] = []) => { queries.push({ sql, params: p }); return []; },
    tx: async (fn: any) => fn({ query: async (sql: string, p: unknown[] = []) => { queries.push({ sql, params: p }); return { rows: [] }; } }),
  };
  const svc = new LeadsService(db as never, { buildScopeWhere: () => '1=1' } as never,
    {} as never, {} as never, {} as never, {} as never, {} as never);
  return { svc, queries };
}

const dispositionInsert = (queries: { sql: string; params: unknown[] }[]) =>
  queries.find((q) => /INSERT INTO lead_activity[\s\S]*'disposition'/.test(q.sql));

describe("FB-2026-055 — a disposition row carries the disposition's name", () => {
  it('writes the name beside the id, so the timeline can print it', async () => {
    const { svc, queries } = svcFor();
    await svc.logCallDisposition(148, { call_disposition_id: 11 }, 5);
    const q = dispositionInsert(queries);
    expect(q).toBeTruthy();
    const to = JSON.parse(String(q!.params[5]));
    expect(to).toEqual({ call_disposition_id: 11, id: 11, name: 'Connected' });
  });

  it('says which disposition it replaced', async () => {
    const { svc, queries } = svcFor({ lastId: 12, fromName: 'Not reachable' });
    await svc.logCallDisposition(148, { call_disposition_id: 11 }, 5);
    const q = dispositionInsert(queries)!;
    expect(JSON.parse(String(q.params[4]))).toEqual({ call_disposition_id: 12, id: 12, name: 'Not reachable' });
  });

  it('a lead with no disposition yet has no "from" to invent', async () => {
    const { svc, queries } = svcFor();
    await svc.logCallDisposition(148, { call_disposition_id: 11 }, 5);
    expect(dispositionInsert(queries)!.params[4]).toBeNull();
  });

  it("the counsellor's remark still rides on the same row", async () => {
    const { svc, queries } = svcFor();
    await svc.logCallDisposition(148, { call_disposition_id: 11, note: 'Call back after 6' }, 5);
    expect(dispositionInsert(queries)!.params[6]).toBe('Call back after 6');
  });
});

describe('FB-2026-055 — the Activity query names the rows already in the table', () => {
  it('resolves the disposition, the stage and the status behind an id-only row', async () => {
    const { svc, queries } = svcFor();
    await svc.activities(148);
    const sql = queries.find((q) => /FROM lead_activity la/.test(q.sql))!.sql;
    expect(sql).toMatch(/AS to_name/);
    expect(sql).toMatch(/AS from_name/);
    // the name the row carries wins; the master row is the fallback
    expect(sql).toMatch(/COALESCE\(a\.to_value->>'name', a\.to_value->>'stage', cdt\.name, stt\.name, mst\.name\)/);
    expect(sql).toMatch(/LEFT JOIN m_call_disposition cdt ON cdt\.id = a\.to_cd_id/);
    expect(sql).toMatch(/LEFT JOIN pipeline_stage     stt ON stt\.id = a\.to_stage_id/);
    expect(sql).toMatch(/LEFT JOIN m_status           mst ON mst\.id = a\.to_status_id/);
    // each id is taken only from its own kind of row...
    expect(sql).toMatch(/WHEN la\.type = 'disposition'/);
    expect(sql).toMatch(/WHEN la\.type = 'stage_change'/);
    expect(sql).toMatch(/WHEN la\.type = 'status_change'/);
    // the convert / enrolment paths write { stage_id, stage }, not { id, name } — both resolve
    expect(sql).toMatch(/COALESCE\(la\.to_value->>'id', la\.to_value->>'stage_id'\)/);
    expect(sql).toMatch(/a\.to_value->>'stage'/);
    // ...and only when it really is digits, so no row's JSON can reach the ::bigint cast
    const casts = sql.match(/::bigint/g) ?? [];
    expect(casts.length).toBe(6);
    for (const m of sql.match(/CASE WHEN[\s\S]*?END AS \w+/g) ?? []) {
      expect(m).toMatch(/~ '\^\[0-9\]\+\$'/);
    }
  });
});
