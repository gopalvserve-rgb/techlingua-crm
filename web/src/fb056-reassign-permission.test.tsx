/**
 * FB-2026-056 (client, 8 Dec 2026) — "if any counsellor wants to reassign the lead to another
 * user, he is not able to do it … until he gives permission [lead.update] … if he updates, then
 * he will edit the ENTIRE lead … so that we can give permission to that counsellor for whether
 * he can reassign any lead or not."
 *
 * The permission he is asking for ALREADY EXISTED and he had already ticked it: on the live
 * system the Counsellor role holds `lead.assign` + `lead.transfer` and NOT `lead.update`, and
 * POST /leads/:id/reassign is gated on `lead.assign` (never on lead.update). The defect was
 * purely in the lead sheet's header: both buttons were rendered only when `editing` was true,
 * and the ONLY way into edit mode is the Edit button, which is gated on `lead.update`. So the
 * two actions were unreachable for exactly the role they are meant for.
 *
 * What must not regress: Reassign and Transfer hang off their OWN permission and nothing else,
 * while Edit stays behind lead.update (a counsellor still must not be able to edit the whole
 * lead — that is the half of the note that must NOT change).
 *
 * ReassignModal / the header are internal to leadsheet.tsx, so this reads the module source —
 * the fb027 / fb009 precedent in this repo (a `?raw` import comes back EMPTY under this config).
 */
import { describe, it, expect } from 'vitest';
// @ts-ignore node is available in the vitest (node) environment; the web tsconfig has no @types/node
import { readFileSync } from 'node:fs';
declare const __dirname: string;

const src: string = String(readFileSync(`${__dirname}/leadsheet.tsx`));

/** The one header line that renders the named quick-action button. */
const headerLineFor = (label: string): string => {
  const line = src.split('\n').find((l) => l.includes(`/>${label}</button>`) && l.includes('className="qa"'));
  expect(line, `no "${label}" quick-action button found in the lead sheet header`).toBeTruthy();
  return String(line);
};

describe('FB-2026-056 — Reassign stands on lead.assign alone, not on lead.update', () => {
  it('the Reassign button is gated on lead.assign', () => {
    expect(headerLineFor('Reassign')).toContain("can('lead.assign')");
  });

  it('the Reassign button is NOT hidden outside edit mode (the whole bug)', () => {
    // `editing &&` in front of it is what made it need lead.update, because only the
    // lead.update-gated Edit button can turn edit mode on.
    expect(headerLineFor('Reassign')).not.toMatch(/editing\s*&&/);
  });

  it('Transfer is the same shape — its own permission, no edit-mode requirement', () => {
    const line = headerLineFor('Transfer');
    expect(line).toContain("can('lead.transfer')");
    expect(line).not.toMatch(/editing\s*&&/);
  });

  it('it still posts to the reassign endpoint, which is gated on lead.assign server-side', () => {
    expect(src).toMatch(/api\.post\(`\/leads\/\$\{lead\.id\}\/reassign`/);
  });
});

describe('FB-2026-056 — a counsellor still must NOT be able to edit the whole lead', () => {
  it('Edit stays behind lead.update', () => {
    expect(src).toMatch(/const canEditLead = can\('lead\.update'\)/);
    expect(headerLineFor('Edit')).toMatch(/!editing && canEditLead/);
  });

  it('edit mode is the only thing that opens the editable fields', () => {
    expect(src).toMatch(/const editing = mode === 'edit'/);
  });
});
