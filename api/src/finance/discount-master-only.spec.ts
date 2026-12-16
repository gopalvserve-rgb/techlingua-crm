/**
 * 16 Dec 2026 — Gopal: "only Discount Master would apply everywhere … put approval in Discount
 * Master, everything should be linked with Discount Master". These pin:
 *   · who may approve above a rule ("Approved by", default list, Super Admin always);
 *   · the one enforcer (quotation / invoice / Add level) reads the Discount Master, not the old
 *     Finance Settings 20%, and lets through only the people the rule names;
 *   · migration 148 moves the Finance Settings limit and drops the old approval step.
 */
import * as fs from 'fs';
import * as path from 'path';
import { approverRolesOf, rolesMayApprove, DEFAULT_APPROVER_ROLES } from './discount-master.service';
import { FinanceSettingsService } from './finance-settings.service';

describe('Discount Master — "Approved by"', () => {
  it('a rule that names nobody uses the default list', () => {
    expect(approverRolesOf(null)).toEqual(DEFAULT_APPROVER_ROLES);
    expect(approverRolesOf({ approver_roles: null })).toEqual(DEFAULT_APPROVER_ROLES);
    expect(approverRolesOf({ approver_roles: [] })).toEqual(DEFAULT_APPROVER_ROLES);
    expect(DEFAULT_APPROVER_ROLES).toEqual(['Branch Manager', 'Academic Admin', 'Organization Admin']);
  });
  it('a rule with its own list: only those roles (case-insensitive) — and Super Admin always', () => {
    const rule = { approver_roles: ['Vertical Manager'] };
    expect(rolesMayApprove(['vertical manager'], rule)).toBe(true);
    expect(rolesMayApprove(['Branch Manager'], rule)).toBe(false);
    expect(rolesMayApprove(['Counsellor'], rule)).toBe(false);
    expect(rolesMayApprove(['Super Admin'], rule)).toBe(true);
  });
  it('a counsellor is never a default approver', () => {
    expect(rolesMayApprove(['Counsellor', 'Telecaller'], null)).toBe(false);
  });
});

describe('the one enforcer reads the Discount Master', () => {
  const rule = { id: 4, name: 'Vikaspuri 10%', branch_id: 3, vertical_id: 38, course_id: null, max_percent: 10, max_amount_minor: null, approver_roles: ['Branch Manager'] };
  const make = (cap: any, approver: boolean) => {
    const seen: any[] = [];
    const dm = { resolveCap: async (ctx: any) => { seen.push(ctx); return cap; }, canApprove: async () => approver };
    // no db / rbac: a guard built on the Discount Master must not touch finance_setting at all
    return { svc: new FinanceSettingsService({} as never, {} as never, dm as never), seen };
  };

  it('over the rule → refused, naming the limit and who can give more', async () => {
    const { svc, seen } = make(rule, false);
    const g = await svc.guardFor(38, 7, { branchId: 3 });
    expect(seen[0]).toEqual({ branch_id: 3, vertical_id: 38, course_id: null, course_level_id: null });
    expect(() => g.enforce('discount', 1_000_000, 100_000, 'Line 1')).not.toThrow();       // exactly 10%
    expect(() => g.enforce('discount', 1_000_000, 100_100, 'Line 1')).toThrow(/Line 1: .*Discount Master limit of 10%.*Branch Manager/);
  });
  it('a user the rule names passes above the limit', async () => {
    const g = await make(rule, true).svc.guardFor(38, 7, { branchId: 3 });
    expect(() => g.enforce('discount', 1_000_000, 900_000)).not.toThrow();
  });
  it('no rule for the scope → no limit (the old Finance Settings 20% is not read)', async () => {
    const g = await make(null, false).svc.guardFor(38, 7);
    expect(() => g.enforce('discount', 1_000_000, 900_000)).not.toThrow();
  });
});

describe('migration 148', () => {
  const sql = fs.readFileSync(path.join(__dirname, '../../db/migrations/148_discount_master_only.sql'), 'utf8');
  it('adds "Approved by" to the rule, nullable', () => {
    expect(sql).toMatch(/ALTER TABLE discount_master ADD COLUMN IF NOT EXISTS approver_roles TEXT\[\] NULL/);
  });
  it('moves the Finance Settings limits into the Discount Master only where no rule exists', () => {
    expect(sql).toMatch(/INSERT INTO discount_master[\s\S]*FROM finance_setting fs[\s\S]*NOT EXISTS/);
  });
  it('takes the "Discount above threshold" step out of the saved approvals policy, keeping the rest', () => {
    expect(sql).toMatch(/UPDATE app_setting[\s\S]*s->>'key' <> 'discount'[\s\S]*WHERE key = 'enrolment_approvals'/);
  });
  it('deletes nothing', () => {
    expect(sql).not.toMatch(/\bDELETE\b|\bDROP TABLE\b|\bTRUNCATE\b/i);
  });
});
