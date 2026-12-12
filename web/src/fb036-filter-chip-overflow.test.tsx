/**
 * FB-2026-036 (client, 1 Dec 2026; chased 11 Dec "still pending for long time fix it now") —
 *   "In any module, the filter that you have applied, there is a problem that it has come OUT.
 *    Whenever you select, it comes out from here, ONE SELECTED … if we are selecting, it comes
 *    out … if it comes out of this line then it will be difficult. Please fix this UI once."
 *
 * His frames (work/2026-12-02/frames036) show it on the Leads filter panel: pick one Vertical and
 * the control paints past its own box over the Pipeline filter beside it, with "1 selecte…"
 * hanging off the edge.
 *
 * Two causes, both fixed here:
 *  1. the "N selected" summary was drawn next to a single chip that already said the same thing,
 *     and it is what tipped a 158-230px filter over its width;
 *  2. nothing in the control could shrink — .upick-chips is a flex child with the default
 *     min-width:auto, so its widest chip plus the search input's 56px minimum set a floor the
 *     box could not hold. The chip name now truncates and the control is clipped to its box,
 *     the same containment the top-bar scope pickers already had.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import { UserPicker } from './userpicker';

/**
 * styles.css cannot be imported as text here — Vite hands the test runner an EMPTY module for a
 * stylesheet, with `?raw` and without, so an assertion against it would quietly pass on any CSS
 * at all. These tests run in Node, so read the file.
 */
// @ts-expect-error — node:fs is outside the browser tsconfig's types; vitest runs in Node
import { readFileSync } from 'node:fs';

// vitest runs with web/ as the working directory
const CSS: string = readFileSync('src/styles.css', 'utf8');

vi.mock('./api', () => ({ api: { get: vi.fn(async () => []) } }));

const OPTS = [
  { id: 1, name: 'BCL NJF' },
  { id: 2, name: 'BCL VKP' },
  { id: 3, name: 'A very long vertical name that would never fit a filter box' },
];
const draw = (value: number[]) =>
  render(<div className="fmulti"><UserPicker multiple value={value} onChange={vi.fn()} options={OPTS} hideBranch placeholder="All vertical" /></div>);

beforeEach(() => { /* no state to reset */ });
afterEach(cleanup);

describe('FB-2026-036 — one selected value does not push the filter out of its box', () => {
  it('shows the chip and NOT a redundant "1 selected" beside it', () => {
    draw([2]);
    expect(screen.getByText('BCL VKP')).toBeTruthy();
    expect(screen.queryByText('1 selected')).toBeNull();
  });

  it('still summarises once the chips themselves may be cut', () => {
    draw([1, 2]);
    expect(screen.getByText('2 selected')).toBeTruthy();
  });

  it('says nothing at all when nothing is picked', () => {
    draw([]);
    expect(screen.queryByText(/selected$/)).toBeNull();
    expect(screen.getByRole('combobox').getAttribute('placeholder')).toBe('All vertical');
  });

  it('the dropdown still tells you the count, including when it is one', () => {
    draw([2]);
    fireEvent.focus(screen.getByRole('combobox'));
    const foot = document.querySelector('.upick-foot') as HTMLElement;
    expect(foot).toBeTruthy();
    expect(within(foot).getByText('1 selected')).toBeTruthy();
  });

  it('a long value is cut inside the chip, with the whole name on hover', () => {
    draw([3]);
    const chip = document.querySelector('.upick-chip') as HTMLElement;
    expect(chip.getAttribute('title')).toBe(OPTS[2].name);
    const nm = chip.querySelector('.upick-chip-nm') as HTMLElement;
    expect(nm).toBeTruthy();
    expect(nm.textContent).toBe(OPTS[2].name);
  });

  it('removing the chip still works, and its button is not what shrinks', () => {
    const onChange = vi.fn();
    render(<div className="fmulti"><UserPicker multiple value={[2]} onChange={onChange} options={OPTS} hideBranch /></div>);
    fireEvent.click(screen.getByLabelText('Remove BCL VKP'));
    expect(onChange).toHaveBeenCalledWith([]);
  });
});

describe('FB-2026-036 — the stylesheet keeps the control inside the filter box', () => {
  it('a filter control may not paint outside its box', () => {
    expect(CSS).toContain('.fmulti .upick-ctl{overflow:hidden}');
  });

  it('the chip row and the search input can give up their width', () => {
    expect(CSS).toContain('.fmulti .upick-chips{min-width:0}');
    expect(CSS).toMatch(/\.fmulti \.upick-chips input\{min-width:0;flex:1 1 56px/);
  });

  it('the chip itself truncates instead of widening the control', () => {
    expect(CSS).toContain('.upick-chip-nm{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}');
    expect(CSS).toMatch(/\.upick-chip\{[^}]*max-width:100%;min-width:0\}/);
  });

  it('the top-bar scope pickers keep the containment they already had', () => {
    expect(CSS).toContain('.scope-multi .upick-ctl{overflow:hidden}');
  });
});
