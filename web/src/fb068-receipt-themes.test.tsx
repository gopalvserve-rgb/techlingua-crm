/**
 * FB-2026-068 (b) (client, 12 Dec 2026; re-opened 18 Dec with "DO THIS NOW"):
 *
 *   "Make an option anywhere. The theme. In which you put 4-5 themes. Which we will select
 *    happily. Which theme we want to make a receipt on. 4-5 themes. You put an inbuilt. Or option
 *    to make a theme … Give an option of a theme. How to decide a theme. Where colors are taken.
 *    Where should be the color. How should be the color. You put 5 themes … Which theme we can
 *    select ourselves or make it ourselves."
 *
 * The five looks themselves live in the api (`doctemplates/builder-themes.ts`, tested there) and
 * travel to the browser on the catalogue the builder already fetches. Here: the document builder
 * has a Theme step, it shows them as pickable cards, picking one writes the whole look onto the
 * config in one go, and the "or make it ourselves" half still works — touching a colour or one of
 * the two design switches by hand drops back to Custom instead of lying about which theme is on.
 */
import { describe, it, expect } from 'vitest';

const RAW = (import.meta as unknown as { glob: (p: string, o: object) => Record<string, string> })
  .glob('./*.tsx', { query: '?raw', import: 'default', eager: true });
const SRC = RAW['./docbuilder.tsx']!;

describe('FB-2026-068(b) — ready-made themes in the document builder', () => {
  it('the builder has a Theme step, before Page & branding', () => {
    expect(SRC).toContain("['theme', 'Theme',");
    expect(SRC.indexOf("['theme', 'Theme',")).toBeLessThan(SRC.indexOf("['branding', 'Page & branding'"));
  });

  it('the step lists the themes as pickable cards, one per theme', () => {
    const step = SRC.slice(SRC.indexOf("{step === 'theme' &&"), SRC.indexOf("{step === 'branding' &&"));
    expect(step).toContain('data-testid="db-themes"');
    expect(step).toContain('`db-theme-${th.key}`');
    expect(step).toContain('onClick={() => pickTheme(th)}');
    // each card shows what it will do: the header colour, the accent and a plain-English hint
    expect(step).toContain('th.branding.header_bg');
    expect(step).toContain('th.branding.accent');
    expect(step).toContain('{th.hint}');
    // and which one is currently on
    expect(step).toContain("aria-pressed={cfg.theme === th.key}");
    expect(step).toContain('data-testid="db-theme-current"');
  });

  it('the themes come from the server, never from a second list in the browser', () => {
    expect(SRC).toContain("themes?: DocTheme[]");
    expect(SRC).toContain('themes={cat.data?.themes ?? []}');
    // no hard-coded palette hiding in the web bundle
    expect(SRC).not.toMatch(/const\s+DOC_THEMES\s*=/);
  });

  it('picking a theme writes its colours AND its two design switches, and names it', () => {
    const fn = SRC.slice(SRC.indexOf('const pickTheme ='), SRC.indexOf('const pickTheme =') + 400);
    expect(fn).toContain('...th.branding');
    expect(fn).toContain('...th.design');
    expect(fn).toContain('theme: th.key');
  });

  it('changing a themed colour by hand falls back to Custom', () => {
    const fn = SRC.slice(SRC.indexOf('const setB ='), SRC.indexOf('const setD ='));
    expect(fn).toContain('THEMED_BRANDING');
    expect(fn).toMatch(/theme:.*\?\s*''\s*:\s*c\.theme/);
    expect(SRC).toContain("const THEMED_BRANDING = ['header_bg', 'header_text', 'accent']");
  });

  it('so does toggling table lines or group headings', () => {
    const fn = SRC.slice(SRC.indexOf('const setD ='), SRC.indexOf('const pickTheme ='));
    expect(fn).toContain("'borders' in patch || 'group_titles' in patch");
    expect(SRC).toContain('onChange={(v) => setD({ borders: v })}');
    expect(SRC).toContain('onChange={(v) => setD({ group_titles: v })}');
  });

  it('the theme is part of the saved config, so it survives a reload', () => {
    expect(SRC).toContain('theme: string;');
  });

  it('no module-level alias of an import — the 12 Dec blank page must not come back', () => {
    // a top-level `const X = <something imported>` is what blanked the whole site on 12 Dec
    expect(SRC).not.toMatch(/^const\s+\w+\s*=\s*(DOC_THEMES|PLAN_WORDS)\s*;/m);
  });
});
