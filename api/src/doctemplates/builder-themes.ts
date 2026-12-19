/**
 * READY-MADE DOCUMENT THEMES — FB-2026-068 (b) (client, 12 Dec 2026, chased 18 Dec "DO THIS NOW").
 *
 * His words: "Make an option anywhere. The theme. In which you put 4-5 themes. Which we will
 * select happily. Which theme we want to make a receipt on. 4-5 themes. You put an inbuilt. Or
 * option to make a theme ... Give an option of a theme. How to decide a theme. Where colors are
 * taken. Where should be the color. How should be the color. You put 5 themes ... Which theme we
 * can select ourselves or make it ourselves."
 *
 * A theme is NOT a new kind of template and it is not a second renderer. Everything that makes a
 * document look the way it looks already lives in the DocConfig the builder saves — the header
 * band colour, the header text colour, the accent the title and the group headings print in, the
 * table lines and the group headings. A theme is simply a NAMED SET of those values, applied in
 * one click, and every one of them stays editable afterwards (that is his "or make it ourselves").
 *
 * So this file is pure data: five looks, each carrying the literal values it writes. The builder
 * applies a theme by spreading `branding` and `design` over the config and remembering `key` in
 * `cfg.theme`; touching any of those controls by hand sets `cfg.theme` back to '' (Custom). The
 * renderer never reads a theme — it reads the colours, exactly as it always has, so NOTHING about
 * an already-published template changes until somebody picks a theme.
 */

export interface DocTheme {
  key: string;
  name: string;
  hint: string;
  branding: { header_bg: string; header_text: string; accent: string };
  design: { borders: boolean; group_titles: boolean };
}

export const DOC_THEMES: DocTheme[] = [
  {
    key: 'indigo',
    name: 'Indigo',
    hint: 'The standard look — an indigo header band with white text. Good on screen and in colour print.',
    branding: { header_bg: '#4f46e5', header_text: '#ffffff', accent: '#4f46e5' },
    design: { borders: true, group_titles: true },
  },
  {
    key: 'navy',
    name: 'Classic Navy & Gold',
    hint: 'A formal deep-navy header with a gold accent on the title and the headings.',
    branding: { header_bg: '#1e3a5f', header_text: '#ffffff', accent: '#b8860b' },
    design: { borders: true, group_titles: true },
  },
  {
    key: 'emerald',
    name: 'Emerald',
    hint: 'A dark green header with a teal accent.',
    branding: { header_bg: '#065f46', header_text: '#ffffff', accent: '#0f766e' },
    design: { borders: true, group_titles: true },
  },
  {
    key: 'maroon',
    name: 'Maroon',
    hint: 'A deep maroon header with an amber accent — the usual institute colours.',
    branding: { header_bg: '#7f1d1d', header_text: '#ffffff', accent: '#b45309' },
    design: { borders: true, group_titles: true },
  },
  {
    key: 'minimal',
    name: 'Minimal (ink on white)',
    hint: 'No colour band at all: black on white, no table lines, no group headings. The cheapest to print and the clearest to photocopy.',
    branding: { header_bg: '#ffffff', header_text: '#111827', accent: '#374151' },
    design: { borders: false, group_titles: false },
  },
];

export const DOC_THEME_KEYS: string[] = DOC_THEMES.map((t) => t.key);

export const docThemeDef = (key: string): DocTheme | undefined => DOC_THEMES.find((t) => t.key === key);

/**
 * Apply a theme to a config. Returns a NEW config — the caller's is untouched. An unknown key is
 * a no-op apart from clearing the remembered theme, so a stale bundle can never blank a document.
 */
export function applyDocTheme<T extends { branding: Record<string, unknown>; design: Record<string, unknown>; theme: string }>(cfg: T, key: string): T {
  const th = docThemeDef(key);
  if (!th) return { ...cfg, theme: '' };
  return {
    ...cfg,
    branding: { ...cfg.branding, ...th.branding },
    design: { ...cfg.design, ...th.design },
    theme: th.key,
  };
}

/** The theme whose colours and design the config currently matches, or '' when it matches none. */
export function docThemeOf(cfg: { branding: { header_bg: string; header_text: string; accent: string }; design: { borders: boolean; group_titles: boolean } }): string {
  const m = DOC_THEMES.find((t) =>
    t.branding.header_bg === cfg.branding.header_bg
    && t.branding.header_text === cfg.branding.header_text
    && t.branding.accent === cfg.branding.accent
    && t.design.borders === cfg.design.borders
    && t.design.group_titles === cfg.design.group_titles);
  return m ? m.key : '';
}
