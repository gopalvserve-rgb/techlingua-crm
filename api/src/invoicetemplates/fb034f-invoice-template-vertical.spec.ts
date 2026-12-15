import { BadRequestException } from '@nestjs/common';
import { InvoiceTemplateService } from './invoice-template.service';
import { defaultConfig } from './template-config';

/**
 * FB-2026-034 (f) — the client re-opened the template note on 14 Dec 2026 with one line:
 * "what about the fee invoice? complete the fee invoice builder".
 *
 * His (e) was one "create new template" that cuts a template BRANCH-WISE AND VERTICAL-WISE, and
 * (f) is the same thing for the fee INVOICE. The invoice builder (131) only ever had a branch, so
 * two verticals in one branch — Vikaspuri runs British College of Language and Insta Infotech out
 * of the same address — could not have different invoice designs.
 *
 * These tests pin the three things that had to be true:
 *   1. the vertical's own published default beats the branch's, which beats the global one;
 *   2. a template with no vertical still covers its whole branch (nothing published before
 *      migration 147 changes what it prints);
 *   3. a vertical from a DIFFERENT branch is refused rather than silently saved.
 */

/** A fake db that answers only the queries this service asks, from a list of templates. */
type Row = { id: number; branch_id: number | null; vertical_id: number | null; title: string };
const dbWith = (rows: Row[], verticals: Record<number, number> = {}) => ({
  one: async (sql: string, p: unknown[] = []) => {
    if (/FROM vertical WHERE id/.test(sql)) {
      const vid = Number(p[0]);
      return vid in verticals ? { branch_id: verticals[vid] } : null;
    }
    if (/JOIN invoice_template_version v ON v\.id = t\.published_version_id/.test(sql)) {
      const [branchId, verticalId] = [p[0] == null ? null : Number(p[0]), p[1] == null ? null : Number(p[1])];
      const match = rows
        .filter((r) => r.branch_id === null || r.branch_id === branchId)
        .filter((r) => r.vertical_id === null || r.vertical_id === verticalId)
        // ORDER BY (vertical_id IS NOT NULL) DESC, (branch_id IS NOT NULL) DESC
        .sort((a, b) => (Number(b.vertical_id !== null) - Number(a.vertical_id !== null))
          || (Number(b.branch_id !== null) - Number(a.branch_id !== null)))[0];
      if (!match) return null;
      const cfg = defaultConfig('professional'); cfg.branding.title = match.title;
      return { id: match.id, config: cfg };
    }
    return null;
  },
  query: async () => [],
});

const svcWith = (rows: Row[], verticals: Record<number, number> = {}) =>
  new InvoiceTemplateService(dbWith(rows, verticals) as never);

describe('FB-2026-034 (f) — the fee invoice template is branch-wise AND vertical-wise', () => {
  const GLOBAL: Row = { id: 1, branch_id: null, vertical_id: null, title: 'GLOBAL' };
  const BRANCH: Row = { id: 2, branch_id: 40, vertical_id: null, title: 'VIKASPURI' };
  const VERTICAL: Row = { id: 3, branch_id: 40, vertical_id: 39, title: 'INSTA INFOTECH' };

  it('the vertical’s own design wins over the branch design and the global one', async () => {
    const svc = svcWith([GLOBAL, BRANCH, VERTICAL]);
    const r = await svc.versionForScope(40, 39);
    expect(r!.config.branding.title).toBe('INSTA INFOTECH');
    expect(r!.id).toBe(3);
  });

  it('a vertical with no design of its own falls back to its branch', async () => {
    const svc = svcWith([GLOBAL, BRANCH, VERTICAL]);
    // vertical 38 (British College of Language) has no template of its own
    expect((await svc.versionForScope(40, 38))!.config.branding.title).toBe('VIKASPURI');
  });

  it('a branch with no design of its own falls back to the global template', async () => {
    const svc = svcWith([GLOBAL, BRANCH, VERTICAL]);
    expect((await svc.versionForScope(41, 50))!.config.branding.title).toBe('GLOBAL');
  });

  it('nothing published for the scope at all leaves the built-in layout (null)', async () => {
    expect(await svcWith([BRANCH]).versionForScope(41, 50)).toBeNull();
  });

  /** the templates that existed before migration 147 all have vertical_id NULL */
  it('a branch template written before this change still covers every vertical of its branch', async () => {
    const svc = svcWith([GLOBAL, BRANCH]);
    expect((await svc.versionForScope(40, 38))!.config.branding.title).toBe('VIKASPURI');
    expect((await svc.versionForScope(40, 39))!.config.branding.title).toBe('VIKASPURI');
    expect((await svc.versionForScope(40, null))!.config.branding.title).toBe('VIKASPURI');
  });

  it('versionForBranch (the old name) still means "the branch, any vertical"', async () => {
    const svc = svcWith([GLOBAL, BRANCH, VERTICAL]);
    expect((await svc.versionForBranch(40))!.config.branding.title).toBe('VIKASPURI');
  });

  it('a DRAFT invoice previews with its own vertical’s design, not just its branch’s', async () => {
    const svc = svcWith([GLOBAL, BRANCH, VERTICAL]);
    const cfg = await svc.configForInvoice({ status: 'draft', branch_id: 40, vertical_id: 39 });
    expect(cfg!.branding.title).toBe('INSTA INFOTECH');
  });
});

describe('FB-2026-034 (f) — a vertical must belong to the branch it is scoped under', () => {
  // vertical 39 is under branch 40; vertical 77 is under branch 41
  const verticals = { 39: 40, 77: 41 };

  it('refuses a vertical that is not under the chosen branch', async () => {
    const svc = svcWith([], verticals);
    await expect(svc.create({ name: 'Insta', branch_id: 40, vertical_id: 77 }, { id: 1 }))
      .rejects.toThrow(/not under the chosen branch/);
  });

  it('refuses a vertical that does not exist', async () => {
    const svc = svcWith([], verticals);
    await expect(svc.create({ name: 'Ghost', branch_id: 40, vertical_id: 999 }, { id: 1 }))
      .rejects.toBeInstanceOf(BadRequestException);
  });
});
