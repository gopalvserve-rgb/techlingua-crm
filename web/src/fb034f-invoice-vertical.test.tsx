/**
 * FB-2026-034 (f) — the client re-opened the template note on 14 Dec 2026:
 *   "what about the fee invoice? complete the fee invoice builder"
 *
 * His (e) asked for one "create new template" that is BRANCH-WISE AND VERTICAL-WISE and (f) is
 * the same for the fee INVOICE. The invoice builder's "Applies to" only ever offered a branch.
 *
 * The screen itself is a 600-line builder with five fetches behind it, so these tests pin the two
 * things that can actually break without anyone noticing: the scope WORDING (what he reads on the
 * badge and in the toasts) and the fact that the vertical really is on the form and really is
 * sent when the draft is saved — the way listaudit.test.tsx reads a screen's own source.
 */
import { describe, it, expect } from 'vitest';
import { scopeLabel } from './invoicebuilder';

const RAW = (import.meta as unknown as { glob: (p: string, o: object) => Record<string, string> })
  .glob('./*.tsx', { query: '?raw', import: 'default', eager: true });
const SRC = RAW['./invoicebuilder.tsx'];

describe('FB-2026-034 (f) — where a fee invoice template applies', () => {
  it('reads branch › vertical, and says "all branches" when it is global', () => {
    expect(scopeLabel({ branch_name: 'Vikaspuri', vertical_name: 'Insta Infotech' })).toBe('Vikaspuri › Insta Infotech');
    expect(scopeLabel({ branch_name: 'Vikaspuri', vertical_name: null })).toBe('Vikaspuri');
    expect(scopeLabel({ branch_name: null, vertical_name: 'Insta Infotech' })).toBe('Insta Infotech');
    expect(scopeLabel({})).toBe('all branches');
    expect(scopeLabel(null)).toBe('all branches');
  });
});

describe('FB-2026-034 (f) — the builder form carries the vertical', () => {
  it('has a Vertical picker next to the Branch picker on Preview & Publish', () => {
    expect(SRC).toContain('data-testid="ib-vertical"');
    expect(SRC).toContain('Applies to — vertical');
    expect(SRC).toContain('All verticals');
  });

  it('offers only the verticals of the chosen branch, and clears it when the branch changes', () => {
    expect(SRC).toMatch(/!branchId \|\| String\(v\.branch_id\) === branchId/);
    // picking a branch must not leave a vertical from the previous branch behind — the API
    // refuses that pair, so the user would get an error instead of a saved template
    expect(SRC).toMatch(/setBranchId\(e\.target\.value\); setVerticalId\(''\)/);
  });

  it('sends vertical_id when the draft is saved', () => {
    expect(SRC).toMatch(/vertical_id: verticalId \? Number\(verticalId\) : null/);
  });

  it('loads the saved vertical back into the form when a template is opened', () => {
    expect(SRC).toMatch(/setVerticalId\(t\.vertical_id \? String\(t\.vertical_id\) : ''\)/);
  });
});
