import { LeadsService } from './leads.service';
import { ScopeResolverService } from '../rbac/scope-resolver.service';
import { ResolvedScope } from '../rbac/rbac.types';
import { DatabaseService } from '../database/database.service';

/**
 * FB-2026-024 (client, 30 Nov 2026), two requests in one recording:
 *
 *  (a) "If we go to master, and tags… where does this tag lie in the lead? … This tag is not
 *      going on." — lead_tag has existed since Sprint 1, but only the ingestion worker ever
 *      wrote it: a tag created in Masters › Tags could never be put on a lead by hand and was
 *      not returned anywhere. GET /leads/:id now returns the lead's tags and a PATCH carrying
 *      `tag_ids` tags / un-tags it.
 *
 *  (b) "I don't have to give the permission of the edit to the sub-counsellor… but he has to
 *      work on temperature, priority, status, next follow up, call dispositions." — those live
 *      behind PATCH /leads/:id/work-fields, which the controller gates on `lead.read`; the
 *      identity fields (name, phone, source) are NOT in the whitelist, so they cannot be saved
 *      through it at all.
 */
const ALL: ResolvedScope = {
  permissionKey: 'lead.read', allowed: true, all: true, filters: [], allowedFields: null, deniedFields: [],
};

const LEAD = { id: 7, org_id: 1, branch_id: 2, pipeline_id: 3, campaign_id: 4, source_id: 5,
               status_id: 11, stage_id: 21, owner_id: 31, priority: 'med', temperature: 'cold',
               full_name: 'ZZTEST Lead', phone: '+919000000000', next_follow_up_at: null };

function build(opts: { tagsOnLead?: number[]; knownTags?: number[] } = {}) {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const txQueries: Array<{ sql: string; params: unknown[] }> = [];
  const run = (sql: string, params: unknown[]): unknown[] => {
    if (/FROM m_tag WHERE id = ANY/.test(sql)) {
      const want = (params[0] as number[]) ?? [];
      const known = opts.knownTags ?? want;
      return want.filter((w) => known.includes(Number(w))).map((id) => ({ id }));
    }
    if (/SELECT tag_id FROM lead_tag/.test(sql)) {
      return (opts.tagsOnLead ?? []).map((tag_id) => ({ tag_id }));
    }
    if (/JOIN m_tag t ON t\.id = lt\.tag_id/.test(sql)) {
      return (opts.tagsOnLead ?? []).map((id) => ({ id, name: `Tag ${id}` }));
    }
    return [];
  };
  const db = {
    query: async (sql: string, params: unknown[] = []) => { queries.push({ sql, params }); return run(sql, params); },
    one: async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (/SELECT \* FROM lead WHERE id/.test(sql)) return { ...LEAD };
      if (/FROM m_status WHERE id/.test(sql)) return { id: params[0], name: `Status ${params[0]}` };
      if (/FROM m_call_disposition WHERE id/.test(sql)) return { id: params[0] };
      if (/FROM lead WHERE id = \$1 AND deleted_at IS NULL$/.test(sql.trim())) return { ...LEAD };
      if (/^\s*SELECT score, temperature/.test(sql)) return { score: 10, temperature: 'cold' };
      if (/FROM lead l/.test(sql)) return { ...LEAD };
      return { ...LEAD };
    },
    tx: async (fn: (c: any) => Promise<unknown>) => fn({
      query: async (sql: string, params: unknown[] = []) => {
        txQueries.push({ sql, params });
        return { rows: [{ ...LEAD }] };
      },
    }),
  } as unknown as DatabaseService;
  const enforcer = { assertRefInScope: async () => undefined } as any;
  const svc = new LeadsService(db, new ScopeResolverService(), enforcer, {} as any,
    { safeRescore: async () => undefined } as any, { safe: async () => undefined } as any);
  return { svc, queries, txQueries, tx: () => txQueries.map((q) => q.sql).join(' | ') };
}

describe('FB-2026-024 (a) — Masters › Tags finally reach the lead', () => {
  it('GET /leads/:id returns the tags on the lead', async () => {
    const b = build({ tagsOnLead: [41, 42] });
    const lead: any = await b.svc.get(7);
    expect(lead.tags).toEqual([{ id: 41, name: 'Tag 41' }, { id: 42, name: 'Tag 42' }]);
  });

  it('a PATCH with tag_ids inserts the new tags and deletes the dropped ones', async () => {
    const b = build({ tagsOnLead: [41], knownTags: [41, 42] });
    await b.svc.update(7, { tag_ids: [42] }, 3, ALL);
    expect(b.tx()).toMatch(/DELETE FROM lead_tag WHERE lead_id = \$1 AND tag_id = ANY/);
    expect(b.tx()).toMatch(/INSERT INTO lead_tag/);
    const ins = b.txQueries.find((q) => /INSERT INTO lead_tag/.test(q.sql))!;
    expect(ins.params).toEqual([7, 42]);
  });

  it('tagging a lead is logged on the timeline as a field change', async () => {
    const b = build({ tagsOnLead: [], knownTags: [41] });
    await b.svc.update(7, { tag_ids: [41] }, 3, ALL);
    const act = b.txQueries.find((q) => /INSERT INTO lead_activity/.test(q.sql))!;
    expect(act.params[4]).toBe('field_change');
    expect(String(act.params[6])).toContain('tag_ids');
  });

  it('a tag_ids-only PATCH that changes nothing is a no-op, not a 400', async () => {
    const b = build({ tagsOnLead: [41], knownTags: [41] });
    await expect(b.svc.update(7, { tag_ids: [41] }, 3, ALL)).resolves.toBeTruthy();
    expect(b.tx()).not.toMatch(/INSERT INTO lead_tag/);
  });

  // FB-2026-035 (b) — ONE TAG AT A TIME. Arman Khan asked for it on the lead sheet; Md Alam
  // settled it in writing on 3 Dec: "yes only ONE tag at a time (picking a new one replaces the
  // old) tag." The LAST id in the body is the one that sticks.
  it('a PATCH naming two tags keeps only the last one', async () => {
    const b = build({ tagsOnLead: [], knownTags: [41, 42] });
    await b.svc.update(7, { tag_ids: [41, 42] }, 3, ALL);
    const ins = b.txQueries.filter((q) => /INSERT INTO lead_tag/.test(q.sql));
    expect(ins.map((q) => q.params[1])).toEqual([42]);
  });

  it('picking a tag on a lead that already has one REPLACES it', async () => {
    const b = build({ tagsOnLead: [41], knownTags: [41, 42] });
    await b.svc.update(7, { tag_ids: [42] }, 3, ALL);
    const del = b.txQueries.find((q) => /DELETE FROM lead_tag/.test(q.sql))!;
    expect(del.params[1]).toEqual([41]);
    const ins = b.txQueries.filter((q) => /INSERT INTO lead_tag/.test(q.sql));
    expect(ins.map((q) => q.params[1])).toEqual([42]);
  });

  it('a lead that somehow carries two is down to one as soon as a tag is picked', async () => {
    const b = build({ tagsOnLead: [41, 42], knownTags: [41, 42] });
    await b.svc.update(7, { tag_ids: [42] }, 3, ALL);
    const del = b.txQueries.find((q) => /DELETE FROM lead_tag/.test(q.sql))!;
    expect(del.params[1]).toEqual([41]);
  });

  it('an empty array still clears the tag', async () => {
    const b = build({ tagsOnLead: [41], knownTags: [41] });
    await b.svc.update(7, { tag_ids: [] }, 3, ALL);
    const del = b.txQueries.find((q) => /DELETE FROM lead_tag/.test(q.sql))!;
    expect(del.params[1]).toEqual([41]);
    expect(b.txQueries.find((q) => /INSERT INTO lead_tag/.test(q.sql))).toBeUndefined();
  });

  it('only the tag that will stick is validated against the master', async () => {
    // [41, 42] where 41 is from another org: 41 never reaches the lead, so it cannot 400
    const b = build({ tagsOnLead: [], knownTags: [42] });
    await expect(b.svc.update(7, { tag_ids: [41, 42] }, 3, ALL)).resolves.toBeTruthy();
  });

  it('a tag from another organisation (or a deleted one) is rejected', async () => {
    const b = build({ tagsOnLead: [], knownTags: [41] });
    await expect(b.svc.update(7, { tag_ids: [999] }, 3, ALL)).rejects.toThrow(/unknown tag/);
  });

  it('tag_ids: [] clears every tag on the lead', async () => {
    const b = build({ tagsOnLead: [41, 42], knownTags: [41, 42] });
    await b.svc.update(7, { tag_ids: [] }, 3, ALL);
    const del = b.txQueries.find((q) => /DELETE FROM lead_tag/.test(q.sql))!;
    expect(del.params[1]).toEqual([41, 42]);
    expect(b.tx()).not.toMatch(/INSERT INTO lead_tag/);
  });
});

describe('FB-2026-024 (b) — the working fields save without lead.update', () => {
  it('saves temperature / priority / status / next follow-up through the normal update path', async () => {
    const b = build();
    await b.svc.updateWorkFields(7, {
      temperature: 'hot', priority: 'high', status_id: 12, next_follow_up_at: '2026-12-05T10:00:00Z',
    }, 3, ALL);
    const upd = b.txQueries.find((q) => /UPDATE lead SET/.test(q.sql))!;
    expect(upd.sql).toMatch(/temperature = /);
    expect(upd.sql).toMatch(/priority = /);
    expect(upd.sql).toMatch(/status_id = /);
    expect(upd.sql).toMatch(/next_follow_up_at = /);
  });

  it('IGNORES the identity fields — a name / phone / source change cannot come through here', async () => {
    const b = build();
    await b.svc.updateWorkFields(7, {
      temperature: 'hot', full_name: 'Hacked', phone: '+919111111111', source_id: 99, owner_id: 77,
    }, 3, ALL);
    const upd = b.txQueries.find((q) => /UPDATE lead SET/.test(q.sql))!;
    expect(upd.sql).toMatch(/temperature = /);
    expect(upd.sql).not.toMatch(/full_name/);
    expect(upd.sql).not.toMatch(/phone/);
    expect(upd.sql).not.toMatch(/source_id/);
    expect(upd.sql).not.toMatch(/owner_id/);
  });

  it('logs a call disposition (the counsellor\'s daily call outcome)', async () => {
    const b = build();
    await b.svc.updateWorkFields(7, { call_disposition_id: 5, note: 'Not picking up' }, 3, ALL);
    expect(b.tx()).toMatch(/UPDATE lead SET last_call_disposition_id/);
    expect(b.tx()).toMatch(/'disposition'/);
  });

  it('tags are a working field too', async () => {
    const b = build({ tagsOnLead: [], knownTags: [41] });
    await b.svc.updateWorkFields(7, { tag_ids: [41] }, 3, ALL);
    expect(b.tx()).toMatch(/INSERT INTO lead_tag/);
  });

  it('an empty body is a 400 (nothing to update)', async () => {
    const b = build();
    await expect(b.svc.updateWorkFields(7, {}, 3, ALL)).rejects.toThrow(/nothing to update/);
  });

  it('a body with only identity fields is a 400 — it saves nothing silently', async () => {
    const b = build();
    await expect(b.svc.updateWorkFields(7, { full_name: 'Hacked' }, 3, ALL)).rejects.toThrow(/nothing to update/);
  });
});
