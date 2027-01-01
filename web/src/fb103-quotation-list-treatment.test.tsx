/**
 * FB-2026-103 (client, 30 Dec 2026, Performance & Conversion › Quotations, 54 s) —
 * "in quotation, give serial number and check box option and give action option in which you can
 *  delete, view, edit, etc. … here you can filter date, date wise, search, number and check box
 *  option."
 *
 * The screen half. These read the Quotations component's SOURCE, the way listaudit.test.tsx does,
 * because what went wrong here is wiring that is absent, not behaviour that is wrong — and the
 * screen cannot be rendered in a unit test without the Shell's providers, ref data and five
 * endpoints. `listaudit.test.tsx` now carries a `Quotations` row of its own, which is the test
 * that makes a REGRESSION (someone dropping the tick boxes again) a build failure; this file
 * pins the detail of what he asked for.
 */
import { describe, it, expect } from 'vitest';

const RAW = (import.meta as unknown as { glob: (p: string, o: object) => Record<string, string> })
  .glob('./*.tsx', { query: '?raw', import: 'default', eager: true });

/** Brace-match `export function Name(...) { … }` so nested arrows do not truncate the slice. */
function sliceComponent(src: string, name: string): string {
  const m = new RegExp(`(?:export\\s+)?function\\s+${name}\\s*\\(`).exec(src);
  if (!m) throw new Error(`${name} not found`);
  const open = src.indexOf('{', m.index + m[0].length);
  let depth = 0;
  for (let j = open; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}') { if (--depth === 0) return src.slice(m.index, j + 1); }
  }
  return src.slice(m.index);
}

const SPRINT5 = RAW['./sprint5.tsx'];
const SRC = sliceComponent(SPRINT5, 'Quotations');
const AUTOFILTER = RAW['./autofilter.tsx'];

describe('FB-2026-103 — the serial number and the tick boxes', () => {
  it('passes `select` to TableCard, which is what draws the # column and the checkboxes', () => {
    expect(SRC).toMatch(/select=\{can\('quotation\.delete'\) \? tableSelect : undefined\}/);
    expect(SRC).toContain('useTableSelect(ids)');
  });

  it('the ids it can select are the rows actually on the page', () => {
    expect(SRC).toMatch(/const ids = rows\.map\(\(r\) => Number\(r\.id\)\)/);
  });

  it('a selection opens the bulk bar and the impact window, not an immediate delete', () => {
    expect(SRC).toContain('<BulkBar count={count}');
    expect(SRC).toMatch(/useBulkDelete\(\s*'Quotation', '\/quotations\/bulk-delete\/impact', '\/quotations\/bulk-delete'/);
    expect(SRC).toContain('{bulkModal}');
  });

  it('the bulk bar SAYS which rows will be kept back, before anything is ticked away', () => {
    expect(SRC).toMatch(/note="A quotation already converted into an enrolment is kept/);
  });

  it('the tick boxes are only offered to someone who may delete', () => {
    expect(SRC).toContain("can('quotation.delete') ? tableSelect : undefined");
  });
});

describe('FB-2026-103 — the action options', () => {
  it('every row carries View, PDF and Delete', () => {
    expect(SRC).toMatch(/\['eye', 'View'/);
    expect(SRC).toMatch(/\['doc', 'PDF'/);
    expect(SRC).toMatch(/\['trash', 'Delete'/);
    expect(SRC).toContain("cols={['Quote #', 'Date', 'Lead', 'Course', 'Amount', 'Validity', 'Status', 'Actions']}");
  });

  it('Edit is offered on a DRAFT only — a sent quotation is revised, never edited in place', () => {
    expect(SRC).toMatch(/r\.status === 'draft' && can\('quotation\.update'\)[\s\S]*?\['pencil', 'Edit'/);
    expect(SRC).toMatch(/r\.status === 'sent' && can\('quotation\.create'\)[\s\S]*?\['refresh', 'Revise'/);
  });

  it('Edit / Revise open the detail window ON the form, so the form gets the real line items', () => {
    expect(SRC).toMatch(/view\(r\.id, 'edit'\)/);
    expect(SRC).toMatch(/view\(r\.id, 'revise'\)/);
    expect(SRC).toContain('openEdit={openEdit}');
    // QuoteDetail seeds its own edit state from the prop (asserted against the whole file: a
    // brace-matched slice of a function whose parameters are destructured stops at the `}` of
    // the parameter list, not at the end of the body).
    expect(SPRINT5).toMatch(/function QuoteDetail\(\{ id, openEdit,/);
    expect(SPRINT5).toMatch(/useState<QuoteMode \| null>\(openEdit \?\? null\)/);
  });

  it('Delete asks first, and says what it does', () => {
    expect(SRC).toMatch(/askConfirm\(`Delete quotation \$\{r\.quote_no\}\?/);
    expect(SRC).toContain("api.del(`/quotations/${r.id}`)");
  });

  it('deleting refreshes the list and the cards, so the figures cannot go stale', () => {
    expect(SRC).toMatch(/const bump = \(\) => \{ setTick\(\(t\) => t \+ 1\); summary\.reload\(\); \}/);
  });
});

describe('FB-2026-103 — the filter bar, applied by the SERVER', () => {
  it('search, status, branch, vertical and a date range are all on the querystring', () => {
    expect(SRC).toContain("qs.set('q', q)");
    expect(SRC).toContain("qs.set('statuses', fStatus.join(','))");
    expect(SRC).toContain("qs.set('branch_ids', fBranches.join(','))");
    expect(SRC).toContain("qs.set('vertical_ids', fVerticals.join(','))");
    expect(SRC).toContain("qs.set('from', range.from)");
    expect(SRC).toContain("qs.set('to', range.to)");
    expect(SRC).toMatch(/useFetch<Quote\[\]>\(`\/quotations\?\$\{qs\.toString\(\)\}`/);
  });

  it('the search box says a mobile number works in it', () => {
    expect(SRC).toContain('Search quote # / lead / mobile');
  });

  it('it is a real DateRange control, the same one every other list uses', () => {
    expect(SRC).toMatch(/<DateRange value=\{range\} onChange=\{setRange\} idPrefix="quote-dr"/);
  });

  it('the list re-fetches when a filter changes (the key carries the querystring)', () => {
    expect(SRC).toMatch(/const key = `\$\{qs\.toString\(\)\}~\$\{tick\}`/);
  });

  it('`perf/quotes` is OUT of AUTO_FILTER_SCREENS, so the screen has ONE filter bar', () => {
    expect(AUTOFILTER).toContain('AUTO_FILTER_SCREENS');
    expect(AUTOFILTER).not.toMatch(/^\s*'perf\/quotes',\s*$/m);
    // and the reason is written down where the next person will look
    expect(AUTOFILTER).toContain('FB-2026-103');
  });

  it('the empty row says WHICH kind of empty it is — filtered out, or none at all', () => {
    expect(SRC).toContain('No quotations match these filters');
    expect(SRC).toContain('No quotations yet');
    expect(SRC).toMatch(/const anyFilter = Boolean\(q \|\| fStatus\.length/);
  });

  it('Export and Refresh are wired, and the export carries the filtered rows', () => {
    expect(SRC).toContain('onRefresh={bump}');
    expect(SRC).toMatch(/downloadObjectsCsv\('quotations\.csv', rows\.map/);
    expect(SRC).toContain('mobile: r.lead_phone');
  });
});
