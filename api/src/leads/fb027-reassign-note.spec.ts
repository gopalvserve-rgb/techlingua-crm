import { LeadsService } from './leads.service';
import { ScopeResolverService } from '../rbac/scope-resolver.service';
import { ResolvedScope } from '../rbac/rbac.types';
import { DatabaseService } from '../database/database.service';

/**
 * FB-2026-027 (client, 28 Nov 2026) — re-assigning a lead to another counsellor:
 *
 *  (a) "There should be an option of notes. You can put any notes that you want to re-assign."
 *  (b) "When it is re-assigned the lead counsellor changes, but there is no history in the
 *      activities … 'Lead counsellor changed by Md Alam' — what did Md Alam change? WHICH
 *      counsellor? The whole history should come here … and the same notes that came here."
 *
 * The 'assign' timeline row used to hold `{ owner_id: 31 }` → `{ owner_id: 32 }` — ids the
 * timeline never printed — and left `note` NULL. It now denormalises both counsellors' NAMES
 * onto the row (the same shape stage_change / status_change have always used) and carries the
 * remark typed in the Reassign box on that SAME row.
 */
const ALL: ResolvedScope = {
  permissionKey: 'lead.assign', allowed: true, all: true, filters: [], allowedFields: null, deniedFields: [],
};

const LEAD = { id: 7, org_id: 1, branch_id: 2, pipeline_id: 3, campaign_id: 4, source_id: 5,
               status_id: 11, stage_id: 21, owner_id: 31,
               full_name: 'ZZTEST Lead', phone: '+919000000000' };

const USERS: Record<number, string> = { 31: 'Arman Khan', 32: 'Preeti Kumar' };

function build() {
  const txQueries: Array<{ sql: string; params: unknown[] }> = [];
  const db = {
    query: async () => [],
    one: async (sql: string, params: unknown[] = []) => {
      if (/FROM "user" WHERE id/.test(sql)) {
        const name = USERS[Number(params[0])];
        return name ? { id: params[0], name } : null;
      }
      // the active-user guard (assertActiveUser) reads the user row too
      if (/FROM "user"/.test(sql)) return { id: params[0], status: 'active', deleted_at: null, name: USERS[Number(params[0])] };
      if (/^\s*SELECT score, temperature/.test(sql)) return { score: 10, temperature: 'cold' };
      return { ...LEAD };
    },
    tx: async (fn: (c: any) => Promise<unknown>) => fn({
      query: async (sql: string, params: unknown[] = []) => {
        txQueries.push({ sql, params });
        return { rows: [{ ...LEAD, owner_id: 32 }] };
      },
    }),
  } as unknown as DatabaseService;
  const enforcer = { assertRefInScope: async () => undefined } as any;
  const svc = new LeadsService(db, new ScopeResolverService(), enforcer, {} as any,
    { safeRescore: async () => undefined } as any, { safe: async () => undefined } as any);
  (svc as any).notifEvents = { safeFire: async () => undefined };
  const assignRow = () => txQueries.find((q) => /INSERT INTO lead_activity/.test(q.sql) && q.params[4] === 'assign');
  return { svc, txQueries, assignRow };
}

describe('FB-2026-027 — the lead counsellor change tells the whole story', () => {
  it('(b) the assign activity names BOTH counsellors, not just their ids', async () => {
    const b = build();
    await b.svc.update(7, { owner_id: 32 }, 9, ALL);
    const row = b.assignRow()!;
    expect(row).toBeTruthy();
    expect(JSON.parse(String(row.params[5]))).toEqual({ owner_id: 31, name: 'Arman Khan' });
    expect(JSON.parse(String(row.params[6]))).toEqual({ owner_id: 32, name: 'Preeti Kumar' });
  });

  it('(a) the note typed at re-assign lands on that SAME assign row', async () => {
    const b = build();
    await b.svc.reassign(7, 32, 9, ALL, '  Student walked into Vikaspuri  ');
    const row = b.assignRow()!;
    expect(row.params[7]).toBe('Student walked into Vikaspuri');
    // and NOT as a separate Notes-tab row — the client asked for it on the history line
    const noteRows = b.txQueries.filter((q) => /INSERT INTO lead_activity/.test(q.sql) && q.params[4] === 'note');
    expect(noteRows).toHaveLength(0);
  });

  it('no note typed → the assign row is written exactly as before, with note NULL', async () => {
    const b = build();
    await b.svc.reassign(7, 32, 9, ALL);
    expect(b.assignRow()!.params[7]).toBeNull();
  });

  it('a blank / whitespace-only note is not stored', async () => {
    const b = build();
    await b.svc.reassign(7, 32, 9, ALL, '   ');
    expect(b.assignRow()!.params[7]).toBeNull();
  });

  it('an over-long note is capped rather than rejected (the counsellor keeps their save)', async () => {
    const b = build();
    await b.svc.reassign(7, 32, 9, ALL, 'x'.repeat(5000));
    expect(String(b.assignRow()!.params[7])).toHaveLength(1000);
  });

  it('the bulk Reassign carries the same remark onto every lead it moves', async () => {
    const b = build();
    const spy = jest.spyOn(b.svc, 'update').mockResolvedValue({} as any);
    jest.spyOn(b.svc as any, 'scopedLeadRows').mockResolvedValue([
      { id: 7, org_id: 1, owner_id: 31 }, { id: 8, org_id: 1, owner_id: 31 },
    ] as any);
    await b.svc.bulkReassign([7, 8], 32, 9, ALL, 'Counsellor on leave');
    expect(spy).toHaveBeenCalledWith(7, { owner_id: 32, assign_note: 'Counsellor on leave' }, 9, ALL);
    expect(spy).toHaveBeenCalledWith(8, { owner_id: 32, assign_note: 'Counsellor on leave' }, 9, ALL);
  });

  it('clearing the counsellor still records who it was taken from', async () => {
    const b = build();
    await b.svc.update(7, { owner_id: null }, 9, ALL);
    const row = b.assignRow()!;
    expect(JSON.parse(String(row.params[5]))).toEqual({ owner_id: 31, name: 'Arman Khan' });
    expect(JSON.parse(String(row.params[6]))).toEqual({ owner_id: null, name: null });
  });

  it('a non-assign activity (stage move) is unaffected and writes no note', async () => {
    const b = build();
    const svc: any = b.svc;
    svc.db.one = async (sql: string, params: unknown[] = []) => {
      if (/FROM pipeline_stage WHERE id/.test(sql)) return { id: params[0], name: `Stage ${params[0]}`, pipeline_id: 3, stage_type: 'open' };
      if (/^\s*SELECT score, temperature/.test(sql)) return { score: 10, temperature: 'cold' };
      return { ...LEAD };
    };
    await b.svc.update(7, { stage_id: 22 }, 9, ALL);
    const stage = b.txQueries.find((q) => /INSERT INTO lead_activity/.test(q.sql) && q.params[4] === 'stage_change')!;
    expect(stage.params[7]).toBeNull();
  });
});
