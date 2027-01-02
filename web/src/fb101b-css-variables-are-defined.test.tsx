/**
 * FB-2026-101, re-opened (client, 1 Jan 2027, Finance & Collections › Fee Management):
 *
 *   'aapne ye "When arrears are in it, a red line underneath reads incl. ₹X overdue"
 *    but ye red line nahi dikh raha hai'
 *
 * The arrears answer shipped on 1 Jan and the line he is quoting WAS on the page — with no
 * colour. The cell asks for `var(--bad)` and `styles.css` has never defined `--bad`; an
 * undefined custom property makes the whole declaration invalid, so the text fell back to the
 * muted grey of `.sub` and read as one more caption. Nine more names were being used and
 * dropped in exactly the same way, and where one of those is a BAR or a BORDER the result is
 * not a wrong colour but nothing at all — `background: var(--green)` paints no bar, and the
 * "Dues by branch" bars on his own screen are `var(--cyan)`.
 *
 * tsc cannot see this (it is a string), vitest cannot see it (jsdom does not resolve custom
 * properties), and the blank-page check cannot see it (the page renders fine). The only thing
 * that catches it is asking the stylesheet whether it defines what the screens ask for, which
 * is what this spec does — for every screen, not just this one cell.
 */
import { describe, it, expect } from 'vitest';
// The stylesheet, as text. `./styles.css?raw` AND `?inline` both come back EMPTY under this
// vitest config (CSS processing is off), which would make every expectation below vacuously
// true - the self-check at the top of this spec is what caught that. So the file itself is read,
// with the same pattern fb009-page-scroll.test.tsx already uses: the web tsconfig carries no node
// types, and `tsc --noEmit` runs over the test files during the deploy's build, so the import is
// ts-ignored rather than left to fail the build (the `.at(-1)` lesson of 13 Dec).
// @ts-ignore node is available in the vitest (node) environment; the web tsconfig has no @types/node
import { readFileSync } from 'node:fs';
declare const __dirname: string;

const RAW = (import.meta as unknown as { glob: (p: string, o: object) => Record<string, string> })
  .glob('./**/*.{tsx,ts}', { query: '?raw', import: 'default', eager: true });

const CSS: string = String(readFileSync(`${__dirname}/styles.css`));

/** Names `styles.css` actually defines (`--x:` on the left of a declaration). */
const defined = new Set<string>((CSS.match(/--[a-z0-9-]+\s*:/g) ?? []).map((m) => m.replace(/\s*:$/, '')));

/**
 * Every `var(--x)` a component asks for WITH NO FALLBACK, and the files that ask for it.
 * `var(--card, #fff)` is not this bug: the fallback is what renders when the token is absent,
 * which is a deliberate default, not a dropped declaration. `var(--bad)` had nothing after the
 * comma because there was no comma. A name built at runtime (`var(--viz-${n})`) is matched on
 * its literal prefix, so the prefix counts as asked-for if any name starting with it exists.
 */
const asked = new Map<string, string[]>();
for (const [file, src] of Object.entries(RAW)) {
  if (/\.test\.tsx?$/.test(file)) continue;
  for (const m of src.match(/var\(\s*--[a-z0-9-]+\s*[,)]/g) ?? []) {
    if (m.endsWith(',')) continue; // has a fallback
    const name = (m.match(/--[a-z0-9-]+/) ?? [])[0]!;
    const who = asked.get(name) ?? [];
    if (!who.includes(file)) who.push(file);
    asked.set(name, who);
  }
}

/** `--viz-` is the prefix of a generated name; the palette behind it is what must exist. */
const definedOrPrefix = (name: string) =>
  defined.has(name) || [...defined].some((d) => d.startsWith(name));

describe('the spec can see the stylesheet and the screens at all', () => {
  // The 23 Dec lesson: a check that matches nothing passes every assertion. If either side of
  // the comparison came back empty, every expectation below would be vacuously true.
  it('read styles.css and found its tokens', () => {
    expect(CSS.length).toBeGreaterThan(1000);
    for (const token of ['--danger', '--success', '--accent', '--primary', '--text-muted', '--border']) {
      expect(defined.has(token)).toBe(true);
    }
  });

  it('found the var() uses in the screens', () => {
    expect(asked.size).toBeGreaterThan(20);
    expect(Object.keys(RAW).length).toBeGreaterThan(20);
  });
});

describe('every CSS variable a screen asks for is defined', () => {
  it('has no undefined custom property anywhere in web/src', () => {
    const missing = [...asked.entries()]
      .filter(([name]) => !definedOrPrefix(name))
      .map(([name, files]) => `${name} (used in ${files.join(', ')})`);
    expect(missing).toEqual([]);
  });

  // The cell he filmed, named so the failure says which screen broke.
  it('Fee Management can colour the arrears line and the discount line', () => {
    const fees = RAW['./paymentplans.tsx']!;
    expect(fees).toContain('incl. {fmtINR(past)} overdue');
    for (const name of ['--bad', '--good', '--cyan']) {
      expect(fees).toContain(`var(${name})`);
      expect(defined.has(name)).toBe(true);
    }
  });

  // An alias is only worth having if it lands on a real token; `--bad: var(--nope)` would be
  // just as invisible as no alias at all.
  it('resolves every alias to a token that exists', () => {
    const aliases = CSS.match(/--[a-z0-9-]+\s*:\s*var\(\s*--[a-z0-9-]+\s*\)/g) ?? [];
    expect(aliases.length).toBeGreaterThan(0);
    for (const a of aliases) {
      const target = (a.match(/var\(\s*(--[a-z0-9-]+)/) ?? [])[1]!;
      expect(defined.has(target)).toBe(true);
      expect(target).not.toBe(a.split(':')[0]!.trim());
    }
  });
});
