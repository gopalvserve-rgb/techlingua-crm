/**
 * FB-2026-078 (client, 16 Dec 2026, Administration › Fee Invoice Builder) — two things on the
 * screen that shipped on 15 Dec:
 *
 *   (a) "vertical has changed, this Insta VKP is also a vertical — look, this name is still
 *        coming, British College of Language … by default it is picking up from vertical, then
 *        call it from vertical." The preview now sends the template's own branch / vertical, so
 *        the API prints that vertical's identity (api fb078-invoice-preview-vertical.spec.ts).
 *   (b) "what is coming between this and this? what is this for? I don't know" and "the name that
 *        we gave it once, it is not being renamed … from where will it be renamed?" The name box
 *        WAS the rename, but the heading could shrink to zero beside the preview picker and the
 *        two buttons, so on his screen it was an empty 25px sliver.
 */
import { describe, it, expect } from 'vitest';

const RAW = (import.meta as unknown as { glob: (p: string, o: object) => Record<string, string> })
  .glob('./*.tsx', { query: '?raw', import: 'default', eager: true });
const SRC = RAW['./invoicebuilder.tsx']!;

describe('FB-2026-078 (a) — the preview carries the template\'s branch and vertical', () => {
  it('sends branch_id and vertical_id with the preview request', () => {
    expect(SRC).toMatch(/branch_id: branchId \? Number\(branchId\) : undefined, vertical_id: verticalId \? Number\(verticalId\) : undefined/);
  });

  it('re-renders the preview when the branch or vertical is changed', () => {
    expect(SRC).toMatch(/\}, \[cfgKey, previewWith, branchId, verticalId\]\)/);
  });
});

describe('FB-2026-078 (b) — the template name is visible and renameable', () => {
  it('keeps a real width for the name box instead of letting the heading collapse', () => {
    expect(SRC).toContain("flex: '1 1 320px', minWidth: 260");
    expect(SRC).toContain("flex: '0 1 260px', minWidth: 170");
    expect(SRC).not.toContain('<h3 style={{ flex: 1, minWidth: 0 }}><Ic k="doc" />');
  });

  it('says what the box is, and how the new name is kept', () => {
    expect(SRC).toContain('placeholder="Template name"');
    expect(SRC).toContain('title="Type a new name here, then Save draft"');
    expect(SRC).toMatch(/data-testid="ib-name"/);
  });

  it('still sends the name when the draft is saved', () => {
    expect(SRC).toMatch(/name, branch_id: branchId \? Number\(branchId\) : null/);
  });
});
