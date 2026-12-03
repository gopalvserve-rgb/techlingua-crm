import { LeadsService } from './leads.service';
import { ScopeResolverService } from '../rbac/scope-resolver.service';
import { ResolvedScope } from '../rbac/rbac.types';
import { DatabaseService } from '../database/database.service';

/**
 * FB-2026-035 (Arman Khan — the client's COUNSELLOR — 1 Dec 2026, /m/leads/all):
 * "temperature has become priority, status has become, disposition has become fall off, but
 * this new enquiry is not happening — the stage of the new enquiry is not changing … it is not
 * dropping down here."
 *
 * `stage_id` was missing from LEAD_WORK_FIELDS, so the one field of his daily five that moves a
 * lead along its pipeline could not be saved without `lead.update`. It is a working field now.
 * These tests pin that it saves, that it still goes through the SAME update() path (the
 * pipeline check, the stage_change activity), and that widening the whitelist did NOT let any
 * identity field in behind it.
 */
const ALL: ResolvedScope = {
  permissionKey: 'lead.read', allowed: true, all: true, filters: [], allowedFields: null, deniedFields: [],
};

const LEAD = { id: 7, org_id: 1, branch_id: 2, pipeline_id: 3, campaign_id: 4, source_id: 5,
               status_id: 11, stage_id: 21, owner_id: 31, priority: 'med', temperature: 'cold',
               full_name: 'ZZTEST Lead', phone: '+919000000000', next_follow_up_at: null };

/** `stage` is the pipeline_stage row the DB will return for the id being moved to. */
function build(stage: { id: number; name: string; pipeline_id: number; stage_type: string } | null =
  { id: 22, name: 'Contacted', pipeline_id: 3, stage_type: 'open' }) {
  const txQueries: Array<{ sql: string; params: unknown[] }> = [];
  const db = {
    query: async () => [],
    one: async (sql: string, params: unknown[] = []) => {
      if (/FROM pipeline_stage WHERE id/.test(sql)) {
        if (Number(params[0]) === Number(LEAD.stage_id)) return { id: LEAD.stage_id, name: 'New Enquiry', pipeline_id: 3, stage_type: 'open' };
        return stage;
      }
      if (/FROM m_status WHERE id/.test(sql)) return { id: params[0], name: `Status ${params[0]}` };
      if (/^\s*SELECT score, temperature/.test(sql)) return { score: 10, temperature: 'cold' };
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
  return { svc, txQueries, tx: () => txQueries.map((q) => q.sql).join(' | ') };
}

describe('FB-2026-035 — Stage is a working field', () => {
  it('a stage move saves without lead.update ("the stage is not changing")', async () => {
    const b = build();
    await b.svc.updateWorkFields(7, { stage_id: 22 }, 3, ALL);
    const upd = b.txQueries.find((q) => /UPDATE lead SET/.test(q.sql));
    expect(upd).toBeTruthy();
    expect(upd!.sql).toMatch(/stage_id = /);
  });

  it('it is still logged on the timeline as a stage change, with where it came from', async () => {
    const b = build();
    await b.svc.updateWorkFields(7, { stage_id: 22 }, 3, ALL);
    const act = b.txQueries.find((q) => /INSERT INTO lead_activity/.test(q.sql))!;
    expect(act.params[4]).toBe('stage_change');
    expect(String(act.params[5])).toContain('New Enquiry');
    expect(String(act.params[6])).toContain('Contacted');
  });

  it('a stage from ANOTHER pipeline is still refused — the whitelist did not skip the check', async () => {
    const b = build({ id: 99, name: 'Someone else pipeline', pipeline_id: 777, stage_type: 'open' });
    await expect(b.svc.updateWorkFields(7, { stage_id: 99 }, 3, ALL))
      .rejects.toThrow(/stage does not belong to the lead pipeline/);
  });

  it('moving to the stage it is already on writes nothing', async () => {
    const b = build();
    await expect(b.svc.updateWorkFields(7, { stage_id: 21 }, 3, ALL)).resolves.toBeTruthy();
    expect(b.tx()).not.toMatch(/stage_id = /);
  });

  it('Stage alongside the other working fields saves them all in one go', async () => {
    const b = build();
    await b.svc.updateWorkFields(7, { stage_id: 22, temperature: 'hot', priority: 'high' }, 3, ALL);
    const upd = b.txQueries.find((q) => /UPDATE lead SET/.test(q.sql))!;
    expect(upd.sql).toMatch(/stage_id = /);
    expect(upd.sql).toMatch(/temperature = /);
    expect(upd.sql).toMatch(/priority = /);
  });

  it('adding Stage did NOT open an identity field — name / phone / source / owner still cannot come through', async () => {
    const b = build();
    await b.svc.updateWorkFields(7, {
      stage_id: 22, full_name: 'Hacked', phone: '+919111111111', source_id: 99, owner_id: 77, branch_id: 88,
    }, 3, ALL);
    const upd = b.txQueries.find((q) => /UPDATE lead SET/.test(q.sql))!;
    expect(upd.sql).toMatch(/stage_id = /);
    expect(upd.sql).not.toMatch(/full_name/);
    expect(upd.sql).not.toMatch(/phone/);
    expect(upd.sql).not.toMatch(/source_id/);
    expect(upd.sql).not.toMatch(/owner_id/);
    expect(upd.sql).not.toMatch(/branch_id/);
  });
});
