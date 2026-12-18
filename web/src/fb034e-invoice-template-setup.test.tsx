/**
 * FB-2026-034(e) (client, 1 Dec 2026) — the LAST item on his oldest note, after (a) the header /
 * logo box, (d) the signature + seal and (f) the branch/vertical-wise invoice template:
 *
 *   "you will give option in template setup — delete it, the LOWER one, delete it, and give
 *    option HERE … here you have given option here of your new template, then create new
 *    template, create new template BRANCH WISE, do one, two, four, ten, whatever you want to do,
 *    we will create here."
 *
 * The Fee Invoice was the only document on Administration › Template Setup with no templates
 * listed and no "New template" button — just a link into its builder, where the only way to
 * start one was an unscoped "+ New" that made a whole-organisation template to be re-scoped by
 * hand afterwards. It now reads like every other document on that screen, and the scope is asked
 * for before the template exists.
 */
import { describe, it, expect } from 'vitest';

const RAW = (import.meta as unknown as { glob: (p: string, o: object) => Record<string, string> })
  .glob('./*.tsx', { query: '?raw', import: 'default', eager: true });
const DOC = RAW['./docbuilder.tsx']!;
const IB = RAW['./invoicebuilder.tsx']!;

describe('FB-2026-034(e) — one branch/vertical-wise "New template", on Template Setup', () => {
  it('the Fee Invoice row has a New template button, like every other document', () => {
    expect(DOC).toMatch(/data-testid="tm-new-fee_invoice"/);
    expect(DOC).toContain('data-testid="tm-doc-fee_invoice"');
    // and it is still reachable without creating anything
    expect(DOC).toMatch(/data-testid="tpl-open-builder"/);
  });

  it('asks for the branch and the vertical BEFORE the template is made', () => {
    expect(DOC).toMatch(/data-testid="tm-inv-branch"/);
    expect(DOC).toMatch(/data-testid="tm-inv-vertical"/);
    expect(DOC).toMatch(/data-testid="tm-inv-name"/);
    // the POST carries the scope, it is not patched on afterwards
    expect(DOC).toContain("branch_id: branchId ? Number(branchId) : null, vertical_id: verticalId ? Number(verticalId) : null,");
    // the vertical list is the chosen branch's
    expect(DOC).toContain("!branchId || String(v.branch_id) === branchId");
  });

  it('lists the invoice templates and where each one applies', () => {
    expect(DOC).toContain("useFetch<any[]>('/invoice-templates'");
    expect(DOC).toContain('<thead><tr><th>Template</th><th>Applies to</th><th>Status</th><th>Version</th><th>Updated</th><th /></tr></thead>');
    expect(DOC).toMatch(/data-testid=\{`tm-inv-open-\$\{x\.id\}`\}/);
  });

  it('opens the builder ON the new template', () => {
    expect(DOC).toContain('`${location.pathname.replace(/\\/[^/]+$/, \'\')}/invoicebuilder${tplId ? `?tpl=${tplId}` : \'\'}`');
    expect(IB).toContain("new URLSearchParams(location.search).get('tpl')");
  });
});

describe('FB-2026-034(e) — "delete it, the lower one"', () => {
  it('the builder no longer starts an UNSCOPED template of its own', () => {
    expect(IB).not.toMatch(/data-testid="ib-new"/);
    expect(IB).not.toContain("api.post<any>('/invoice-templates', { name: nm.trim(), layout })");
    expect(IB).not.toContain('Start from which layout? Type professional, minimal or detailed');
  });

  it('both former entry points now send you to Template Setup', () => {
    expect(IB).toMatch(/data-testid="ib-new-at-setup"/);
    expect(IB).toMatch(/href=\{setupHref\(\)\} data-testid="ib-start"/);
    expect(IB).toContain("const setupHref = () => `${location.pathname.replace(/\\/[^/]+$/, '')}/templates`;");
  });

  it('Duplicate stays — it copies a template WITH its branch and vertical', () => {
    expect(IB).toMatch(/data-testid="ib-duplicate"/);
    expect(IB).toContain('await api.post<any>(`/invoice-templates/${from}/duplicate`, {})');
  });
});
