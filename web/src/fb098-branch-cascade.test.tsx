/**
 * FB-2026-098 (Md Alam, 28 Dec 2026 22:26 UTC, Student & Academic Administration › Courses, 160 s):
 *
 *   "Sir, in any module, this filter is not working — branch, Vikaspuri … now it is nothing, it is
 *    not filtering … now I will delete this, then everyone will start coming … by the way, look at
 *    the batches, I will show everyone one by one, see, it is not working … this is not working
 *    anywhere. The section of this filter is branch and vertical … look at the pipeline campaign,
 *    as soon as you select the branch, the pipeline is not showing this vertical. The vertical is
 *    not working in your filter. You have to check this filter in the entire module once."
 *
 * The frames show it exactly: on Courses, with BRANCH = Vikaspuri picked, the VERTICAL dropdown
 * says "No matches" — and the row underneath is a Vikaspuri course in the BCL VKP vertical.
 *
 * WHY, and why it is one fix and not twenty. Every cascade in the app reads
 * `fBranches.includes(Number(v.branch_id))`. `ref.branches` holds the ids as Postgres sends a
 * `bigint`: the STRING "40". FB-2026-070 (13 Dec) correctly stopped `FilterMulti` coercing the
 * ids it hands back, because the Payment status and Ageing filters pick WORDS and Number('Paid')
 * is NaN — but from then on the branch filter reported `["40"]`, and `["40"].includes(40)` is
 * false. Every dependent dropdown emptied, on every screen, at the same moment.
 *
 * The live ids are what these tests use: branch "40" Vikaspuri, verticals "38"/"39"/"40" on
 * branch_id "40" and "41" BCL NJF on branch_id "41" — read off the server, as strings, because
 * a fixture with number ids is a fixture that cannot reproduce the bug (25 / 28 Dec).
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { FilterMulti, numericIds } from './dyn';

vi.mock('./auth', () => ({ useAuth: () => ({ can: () => true, me: { user: { id: 3, name: 'Md Alam' } } }) }));
vi.mock('./scope', () => ({ useScope: () => ({ scope: {} }) }));

/** The live hierarchy, with the ids in the shape the API really returns them. */
const BRANCHES = [
  { id: '40', name: 'Vikaspuri' }, { id: '41', name: 'Najafgarh' }, { id: '42', name: 'Janakpuri' },
];
const VERTICALS = [
  { id: '38', name: 'BCL VKP', branch_id: '40' }, { id: '39', name: 'INSTA VKP', branch_id: '40' },
  { id: '40', name: 'TcnoPaat vkp', branch_id: '40' }, { id: '41', name: 'BCL NJF', branch_id: '41' },
];

const REF = { branches: BRANCHES, verticals: VERTICALS, courses: [], users: [], loaded: true, reload: () => undefined };
vi.mock('./refdata', async (orig) => {
  const actual = await orig<typeof import('./refdata')>();
  return { ...actual, useRef_: () => REF, toast: vi.fn() };
});
vi.mock('./api', () => ({
  api: { get: () => Promise.resolve([]), post: vi.fn(), patch: vi.fn(), del: vi.fn(), put: vi.fn() },
  getToken: () => 't',
}));

beforeEach(() => cleanup());

/** Open a FilterMulti and tick the option with this label. */
async function pick(testid: string, optionLabel: string) {
  const box = screen.getByTestId(testid);
  fireEvent.mouseDown(box.querySelector('input') ?? box);
  fireEvent.focus(box.querySelector('input') ?? box);
  // an already-picked option also appears as a chip, so take the row in the open list
  const hits = await screen.findAllByText(optionLabel);
  fireEvent.mouseDown(hits[hits.length - 1]);
}

describe('FB-2026-098 — picking a branch must not empty the vertical dropdown', () => {
  describe('numericIds (the one rule)', () => {
    it('a bigint id that arrived as text goes back as a number', () => {
      expect(numericIds(['40'])).toEqual([40]);
      expect(numericIds(['40', '41'])).toEqual([40, 41]);
    });

    it('a number is left alone', () => {
      expect(numericIds([40, 41])).toEqual([40, 41]);
    });

    it('a WORD id is left exactly as it came — the FB-2026-070 filters still work', () => {
      expect(numericIds(['Paid', 'Partial'])).toEqual(['Paid', 'Partial']);
      expect(numericIds(['not_due', 'b_0_30'])).toEqual(['not_due', 'b_0_30']);
      expect(numericIds(['MSU Diploma'])).toEqual(['MSU Diploma']);
    });

    it('something that only starts with digits is a word, not an id', () => {
      expect(numericIds(['30d', '0-30 days'])).toEqual(['30d', '0-30 days']);
    });
  });

  describe('the Branch filter itself', () => {
    it('hands back the branch id as a NUMBER, so a cascade can match on it', async () => {
      const seen: unknown[][] = [];
      render(<FilterMulti label="Branch" icon="branch" value={[]} options={BRANCHES as any}
        onChange={(v) => seen.push(v)} />);
      await pick('fm-branch', 'Vikaspuri');
      await waitFor(() => expect(seen.length).toBe(1));
      expect(seen[0]).toEqual([40]);
      // and it is a real number, not the string that looks like one in a diff
      expect(typeof (seen[0] as unknown[])[0]).toBe('number');
    });

    it('the ticked id matches the live vertical rows, which is the whole bug', async () => {
      const seen: number[][] = [];
      render(<FilterMulti label="Branch" icon="branch" value={[]} options={BRANCHES as any}
        onChange={(v) => seen.push(v)} />);
      await pick('fm-branch', 'Vikaspuri');
      await waitFor(() => expect(seen.length).toBe(1));
      // this is the expression every cascade in the app uses
      const vOpts = VERTICALS.filter((v) => seen[0].includes(Number(v.branch_id)));
      expect(vOpts.map((v) => v.name)).toEqual(['BCL VKP', 'INSTA VKP', 'TcnoPaat vkp']);
    });

    it('a second branch narrows to that branch\'s verticals, not to nothing', async () => {
      const seen: number[][] = [];
      render(<FilterMulti label="Branch" icon="branch" value={[]} options={BRANCHES as any}
        onChange={(v) => seen.push(v)} />);
      await pick('fm-branch', 'Najafgarh');
      await waitFor(() => expect(seen.length).toBe(1));
      expect(VERTICALS.filter((v) => seen[0].includes(Number(v.branch_id))).map((v) => v.name))
        .toEqual(['BCL NJF']);
    });

    it('an existing selection is kept when another branch is added', async () => {
      const seen: number[][] = [];
      render(<FilterMulti label="Branch" icon="branch" value={[40]} options={BRANCHES as any}
        onChange={(v) => seen.push(v)} />);
      await pick('fm-branch', 'Najafgarh');
      await waitFor(() => expect(seen.length).toBe(1));
      expect(seen[0]).toEqual([40, 41]);
    });
  });

  describe('a word-id filter is untouched (FB-2026-070 must not come back)', () => {
    const AGEING = [{ id: 'not_due', name: 'Not due' }, { id: 'b_0_30', name: '0–30 days' }];

    it('hands the word back as a word, so the chip can be unticked again', async () => {
      const seen: unknown[][] = [];
      render(<FilterMulti label="Ageing" icon="clock" value={[]} options={AGEING as any}
        onChange={(v) => seen.push(v)} />);
      await pick('fm-ageing', '0–30 days');
      await waitFor(() => expect(seen.length).toBe(1));
      expect(seen[0]).toEqual(['b_0_30']);
    });

    it('and unticking it clears the filter rather than ticking everything', async () => {
      const seen: unknown[][] = [];
      render(<FilterMulti label="Ageing" icon="clock" value={['b_0_30'] as any} options={AGEING as any}
        onChange={(v) => seen.push(v)} />);
      await pick('fm-ageing', '0–30 days');
      await waitFor(() => expect(seen.length).toBe(1));
      expect(seen[0]).toEqual([]);
    });
  });
});
