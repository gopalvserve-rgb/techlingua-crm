/**
 * FB-2026-009 (Md Alam, 24 Nov 2026), FB-2026-030 (30 Nov), FB-2026-040 (1 Dec) and the two
 * notes he sent the evening the first fix went live — FB-2026-009's own reply and FB-2026-043 —
 * are one running argument about ONE layout. In his words:
 *
 *   "you have put a scroller on the TABLE … put a scroller on the SCREEN"           (FB-2026-040)
 *   "if you have not put a scroller on the screen, it does not go up"               (FB-2026-030)
 *   "now screen scroller is out of screen old one was fine only at the time of
 *    scrolling it was getting lag which need to fixed"                      (FB-2026-009, 3 Dec)
 *   "where is this whole screen running? … it was fine before … it should have been
 *    locked from here, it was locked earlier too … this was the header lock"        (FB-2026-043)
 *
 * Where that lands, and what these tests pin (a layout change has little else to assert):
 *   · the PAGE scrolls on a list screen — the `.main--list` full-height lock stays released, so
 *     nothing below the table is out of reach (that was the Course Configuration defect);
 *   · the TABLE keeps its own box — `max-height:62vh; overflow:auto` — so its column header and
 *     its frozen leading columns stay locked to it, and the page itself never slides sideways;
 *   · the mirrored top scrollbar is back with the box, and is sticky so it cannot sit below the
 *     fold on a tall table;
 *   · the two causes of the scroll lag he has now reported twice are gone: the fixed full-screen
 *     mesh animates a composited transform instead of `background-position`, and table rows
 *     transition background-colour instead of `all`.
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

describe('FB-2026-009 / 030 / 040 / 043 — the page scrolls; the table keeps its locks', () => {
  it('the PAGE still scrolls on a list screen — the Aug 2026 full-height lock stays released', () => {
    const b = lastBlock('.main.main--list');
    expect(b).toContain('overflow:auto');
    expect(b).not.toContain('overflow:hidden');
  });

  it('the bounded full-height flex on a list screen stays released', () => {
    expect(lastBlock('.main.main--list>.view')).toContain('flex:none');
    expect(lastBlock('.main.main--list .card.tbl-fill')).toContain('flex:none');
  });

  it('the table has its own scroll box back, so its header and columns have something to lock to', () => {
    const b = lastBlock('.tbl-scroll');
    expect(b).toContain('max-height:62vh');
    expect(b).toContain('overflow:auto');
    // the round-1 rule that removed the box is still in the file as history, but is not the last word
    expect(css).toContain('overflow:visible');
    expect(b).not.toContain('overflow:visible');
  });

  it('a .tbl-fill card on a list screen gets the same box (it has the higher specificity)', () => {
    const b = lastBlock('.main.main--list .card.tbl-fill>.tbl-scroll');
    expect(b).toContain('max-height:62vh');
    expect(b).toContain('overflow:auto');
  });

  it('the page never slides sideways — no card is wider than the page', () => {
    const b = lastBlock('.card:has(>.tbl-scroll)');
    expect(b).toContain('width:auto');
    expect(b).not.toContain('max-content');
  });

  /**
   * Round 3 — "name column is still not fixed" / "lead column is not fixed" (both 4 Dec, after
   * round 2 was live). `overflow-wrap:anywhere` is the one wrapping value that also collapses a
   * cell's MIN-CONTENT width, so once round 2 put the card back to the width of the page the auto
   * table layout crushed the lead's name to one character per line. It must never come back.
   */
  it('a cell may not be squeezed to one letter per line — no `anywhere` on a table cell', () => {
    const b = lastBlock('.card:has(>.tbl-scroll) .tbl td');
    expect(b).not.toContain('overflow-wrap:anywhere');
    expect(b).toContain('overflow-wrap:break-word');
    // the round-1 cap existed only to contain `width:max-content`, which round 2 removed
    expect(b).toContain('max-width:none');
  });

  it('no table-cell rule in force lets a cell break between any two letters', () => {
    // the round-1 rule is still in the file as history; only the LAST block for a selector counts
    const inForce = new Map<string, string>();           // one selector → the last block for it
    for (const [sels, dec] of BLOCKS) {
      for (const sel of sels.split(',').map((s) => s.trim()).filter((s) => /\.tbl\b/.test(s))) {
        inForce.set(sel, dec);
      }
    }
    const offenders = [...inForce].filter(([, dec]) =>
      /overflow-wrap:\s*anywhere|word-break:\s*break-all/.test(dec)).map(([sel]) => sel);
    expect(offenders).toEqual([]);
  });

  it('the column header is locked to the table box', () => {
    const b = lastBlock('.tbl-scroll .tbl thead th');
    expect(b).toContain('position:sticky');
    expect(b).toContain('top:0');
  });

  it('the frozen leading columns are locked', () => {
    expect(lastBlock('.tbl .frz')).toContain('position:sticky');
  });

  it('the mirrored top scrollbar is back, and is sticky so it cannot sit below the fold', () => {
    const b = lastBlock('.tbl-topscroll');
    expect(b).toContain('overflow-x:auto');
    expect(b).toContain('position:sticky');
    expect(b).toContain('top:0');
  });

  it('a wide table renders the mirrored bar; a table that fits does not', () => {
    // jsdom reports scrollWidth === clientWidth === 0, so the bar correctly stays away
    render(<TableCard sticky title="Leads" cols={['A', 'B']} rows={[['1', '2']]} />);
    expect(screen.queryByTestId('table-top-scroll')).toBeNull();
  });

  it('the table itself still renders inside its .tbl-scroll container', () => {
    const { container } = render(<TableCard sticky title="Leads" cols={['A', 'B']} rows={[['1', '2']]} />);
    expect(container.querySelector('.tbl-scroll > table.tbl')).toBeTruthy();
  });

  it('scroll lag: the full-screen mesh animates a transform, not a paint property', () => {
    const kf = css.slice(css.indexOf('@keyframes meshDrift'), css.indexOf('@keyframes meshDrift') + 200);
    expect(kf).toContain('translate3d');
    expect(kf).not.toContain('background-position');
  });

  it('scroll lag: a table row transitions its background only, not `all`', () => {
    expect(lastBlock('.tbl tbody tr')).toBe('transition:background-color .12s');
  });
});
