import { SlaService } from './sla.service';
import { ScopeResolverService } from '../rbac/scope-resolver.service';
import { ResolvedScope } from '../rbac/rbac.types';
import { DatabaseService } from '../database/database.service';

/**
 * FB-2027-109 (client, 2 Jan 2027, Leads › SLA & TAT) — "then print the same number. The number
 * and the action … this is a manager view, you have to open it and go inside to get this option.
 * This option is here, after the lead, I will show you the action and mobile number."
 *
 * The screen's half of this is a cell (see web/src/fb106-…test.tsx). The SERVER's half is that
 * the breach row has to carry the lead's WhatsApp number as well as its phone: the action strip
 * offers WhatsApp beside the call, and on a lead whose WhatsApp number differs from the number it
 * is called on, `phone` alone sends the message to the wrong person — silently, because both are
 * valid numbers. `lead_phone` was already selected; `lead_whatsapp_phone` was not.
 */

type Call = { sql: string; params: unknown[] };

function build() {
  const calls: Call[] = [];
  const db = {
    query: async (sql: string, params: unknown[] = []) => { calls.push({ sql, params }); return []; },
    one: async (sql: string, params: unknown[] = []) => { calls.push({ sql, params }); return {}; },
  } as unknown as DatabaseService;
  return { svc: new SlaService(db, new ScopeResolverService()), calls };
}

const scope = (): ResolvedScope => ({
  permissionKey: 'sla.read', allowed: true, all: true, filters: [], allowedFields: null, deniedFields: [],
});

const flat = (s: string) => s.replace(/\s+/g, ' ');

describe('FB-2027-109 — the SLA breach list hands the screen a callable row', () => {
  it('selects the breach query at all (guard: a spec that matched nothing would pass every check below)', async () => {
    const { svc, calls } = build();
    await svc.breaches(scope());
    const hit = calls.filter((c) => /FROM lead_sla s/.test(flat(c.sql)));
    expect(hit.length).toBe(1);
    expect(flat(hit[0].sql)).toContain('l.full_name AS lead_name');
  });

  it('carries BOTH the phone and the WhatsApp number of the lead', async () => {
    const { svc, calls } = build();
    await svc.breaches(scope());
    const sql = flat(calls.filter((c) => /FROM lead_sla s/.test(flat(c.sql)))[0].sql);
    expect(sql).toContain('l.phone AS lead_phone');
    expect(sql).toContain('l.whatsapp_phone AS lead_whatsapp_phone');
  });

  it('still returns only unsatisfied, already-due clocks on live leads', async () => {
    const { svc, calls } = build();
    await svc.breaches(scope());
    const sql = flat(calls.filter((c) => /FROM lead_sla s/.test(flat(c.sql)))[0].sql);
    expect(sql).toContain('s.satisfied_at IS NULL');
    expect(sql).toContain('s.due_at <= now()');
    expect(sql).toContain('l.deleted_at IS NULL');
    expect(sql).toContain('l.is_active');
  });

  it('keeps the caller-scope clause and the limit (the manager view is scoped)', async () => {
    const { svc, calls } = build();
    await svc.breaches(scope(), 37);
    const hit = calls.filter((c) => /FROM lead_sla s/.test(flat(c.sql)))[0];
    expect(flat(hit.sql)).toMatch(/LIMIT \$\d+/);
    expect(hit.params[hit.params.length - 1]).toBe(37);
  });
});
