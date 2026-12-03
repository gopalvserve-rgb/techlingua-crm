/**
 * FB-2026-009 (Md Alam, 24 Nov 2026 — chased 2 Dec: "this is still pending pls fix now"),
 * FB-2026-030 (30 Nov) and FB-2026-040 (1 Dec) are the SAME request, made on three screens:
 *
 *   "you have put a scroller on the TABLE … put a scroller on the SCREEN"           (FB-2026-040)
 *   "if you have not put a scroller on the screen, it does not go up"               (FB-2026-030)
 *
 * and in the FB-2026-009 recording he drags that inner scrollbar back and forth on Leads,
 * Student Management and the enrolment Master Directory.
 *
 * The Aug 2026 layout boxed every results table at `max-height:62vh; overflow:auto` and locked
 * the page with a full-height `.main--list` flex, so the page header / KPI cards / filter rows
 * could never scroll away. The PAGE is the one scroller now. These tests pin the stylesheet
 * invariants (a layout change has nothing else to assert) and that the table no longer renders
 * the mirrored top scrollbar, which could not scroll anything once the box was gone.
 */
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { TableCard } from './renderer';
// The stylesheet, as text. `./styles.css?raw` comes back EMPTY under this vitest config (CSS
// processing is off), so read the file itself. The web tsconfig carries no node types, hence the
// ts-ignore on the import — the call is plain `readFileSync`.
// @ts-ignore node is available in the vitest (node) environment; the web tsconfig has no @types/node
import { readFileSync } from 'node:fs';
declare const __dirname: string;

const css: string = String(readFileSync(`${__dirname}/styles.css`));

/**
 * Every declaration block in the stylesheet, as [selector list, declarations]. Comments are
 * stripped first so a `{` inside prose can't be read as a rule.
 */
const BLOCKS: Array<[string, string]> = (() => {
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const out: Array<[string, string]> = [];
  for (const chunk of bare.split('}')) {
    const i = chunk.indexOf('{');
    if (i < 0) continue;
    out.push([chunk.slice(0, i).trim(), chunk.slice(i + 1).trim()]);
  }
  return out;
})();

/** the LAST declaration block for a selector wins in CSS — that is the one in force */
const lastBlock = (selector: string): string => {
  const hits = BLOCKS.filter(([sel]) => sel.split(',').map((s) => s.trim()).includes(selector));
  expect(hits.length, `no rule found for ${selector}`).toBeGreaterThan(0);
  return hits[hits.length - 1][1];
};

describe('FB-2026-009 / 030 / 040 — the page scrolls, not the table', () => {
  it('the results table has no scrollbox of its own any more', () => {
    const b = lastBlock('.tbl-scroll');
    expect(b).toContain('max-height:none');
    expect(b).toContain('overflow:visible');
  });

  it('the Aug 2026 62vh box is overridden, not merely still present', () => {
    // the old rule stays in the file so the history of this layout reads in one place,
    // but it must not be the last word on `.tbl-scroll`
    expect(css).toContain('max-height:62vh');
    expect(lastBlock('.tbl-scroll')).not.toContain('62vh');
  });

  it('a list screen no longer locks the page', () => {
    const b = lastBlock('.main.main--list');
    expect(b).toContain('overflow:auto');
    expect(b).not.toContain('overflow:hidden');
    expect(b).not.toContain('overflow-x:hidden');
  });

  it('the bounded full-height flex on a list screen is released', () => {
    expect(lastBlock('.main.main--list>.view')).toContain('flex:none');
    expect(lastBlock('.main.main--list .card.tbl-fill')).toContain('flex:none');
    expect(lastBlock('.main.main--list .card.tbl-fill>.tbl-scroll')).toContain('overflow:visible');
  });

  it('the card grows with the table so its surface stays under the rows when the page scrolls sideways', () => {
    const b = lastBlock('.card:has(>.tbl-scroll)');
    expect(b).toContain('width:max-content');
    expect(b).toContain('min-width:100%');
  });

  it('one long value cannot stretch a column across the screen', () => {
    expect(lastBlock('.card:has(>.tbl-scroll) .tbl td')).toContain('max-width');
  });

  it('the table still sticks its column header — now to the page, not to a box inside it', () => {
    expect(lastBlock('.tbl-scroll .tbl thead th')).toContain('position:sticky');
    expect(lastBlock('.tbl-scroll .tbl thead th')).toContain('top:0');
  });

  it('the frozen leading columns still stick', () => {
    expect(lastBlock('.tbl .frz')).toContain('position:sticky');
  });

  it('the mirrored top scrollbar is gone — it could not scroll anything once the box went', () => {
    render(<TableCard sticky title="Leads" cols={['A', 'B']} rows={[['1', '2']]} />);
    expect(screen.queryByTestId('table-top-scroll')).toBeNull();
    expect(BLOCKS.some(([sel]) => sel.includes('tbl-topscroll'))).toBe(false);
  });

  it('the table itself still renders inside its .tbl-scroll container', () => {
    const { container } = render(<TableCard sticky title="Leads" cols={['A', 'B']} rows={[['1', '2']]} />);
    expect(container.querySelector('.tbl-scroll > table.tbl')).toBeTruthy();
  });
});
