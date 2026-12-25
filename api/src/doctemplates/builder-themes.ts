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
  /**
   * FB-2026-088(a) (client, 24 Dec 2026, Template Setup) — "you have made this theme a COLOR, I
   * too could have changed it from here to here [the colour pickers]. This is not a color, this
   * is a THEME, this is a DESIGN. Make these four or five DESIGNS. Don't look at this format and
   * show it in different FORMATS."
   *
   * He is right: the five themes shipped for FB-2026-068(b) only ever wrote three colours and two
   * switches, so picking one did nothing he could not do himself with the colour pickers. A theme
   * now also carries the LAYOUT it is a design for — where the title sits, how many columns the
   * field block runs in, the body size and the page margin. Every value stays editable
   * afterwards, exactly as before; touching one by hand still puts the design on "Custom".
   *
   * `layout` is left off the standard look on purpose — picking Indigo must leave a document
   * exactly where it is. It is also skipped on a CR80 ID CARD, whose margin, size and single
   * column are the card, not a preference.
   */
  layout?: { title_align?: 'left' | 'center' | 'right'; columns?: 1 | 2 | 3; font_size?: number; margin?: number };
}

export const DOC_THEMES: DocTheme[] = [
  {
    key: 'indigo',
    name: 'Indigo',
    hint: 'The standard layout, in indigo — the title beside the header band, fields in two columns, ruled. Nothing moves when you pick it.',
    branding: { header_bg: '#4f46e5', header_text: '#ffffff', accent: '#4f46e5' },
    design: { borders: true, group_titles: true },
  },
  {
    key: 'navy',
    name: 'Classic Navy & Gold — centred',
    hint: 'A formal certificate-style page: the title CENTRED under a deep-navy band, gold headings, a wider margin and roomier type. Two columns, ruled.',
    branding: { header_bg: '#1e3a5f', header_text: '#ffffff', accent: '#b8860b' },
    design: { borders: true, group_titles: true },
    layout: { title_align: 'center', columns: 2, font_size: 10, margin: 48 },
  },
  {
    key: 'emerald',
    name: 'Emerald Compact — three columns',
    hint: 'Everything on one page: the fields run in THREE columns at a smaller size with a tight margin, no group headings. A dark green band with a teal accent.',
    branding: { header_bg: '#065f46', header_text: '#ffffff', accent: '#0f766e' },
    design: { borders: true, group_titles: false },
    layout: { title_align: 'left', columns: 3, font_size: 8, margin: 26 },
  },
  {
    key: 'maroon',
    name: 'Maroon Statement — one column',
    hint: 'A letter-like statement: ONE column down the page, large type, no table rules, headings kept. A deep maroon band with an amber accent.',
    branding: { header_bg: '#7f1d1d', header_text: '#ffffff', accent: '#b45309' },
    design: { borders: false, group_titles: true },
    layout: { title_align: 'center', columns: 1, font_size: 10.5, margin: 44 },
  },
  {
    key: 'minimal',
    name: 'Minimal (ink on white)',
    hint: 'No colour band at all: black on white, no table lines, no group headings, the title left at the top. The cheapest to print and the clearest to photocopy.',
    branding: { header_bg: '#ffffff', header_text: '#111827', accent: '#374151' },
    design: { borders: false, group_titles: false },
    layout: { title_align: 'left', columns: 2, font_size: 9, margin: 36 },
  },
];

export const DOC_THEME_KEYS: string[] = DOC_THEMES.map((t) => t.key);

export const docThemeDef = (key: string): DocTheme | undefined => DOC_THEMES.find((t) => t.key === key);

/**
 * Apply a theme to a config. Returns a NEW config — the caller's is untouched. An unknown key is
 * a no-op apart from clearing the remembered theme, so a stale bundle can never blank a document.
 */
export function applyDocTheme<T extends { branding: Record<string, unknown>; design: Record<string, unknown>; page?: Record<string, unknown>; theme: string }>(cfg: T, key: string): T {
  const th = docThemeDef(key);
  if (!th) return { ...cfg, theme: '' };
  // FB-2026-088(a) — a theme is a DESIGN, so it moves the layout too. Not on a CR80 ID card:
  // its margin, its single column and its type size are the card, not a matter of taste.
  const isCard = String((cfg.page as { size?: unknown } | undefined)?.size ?? '') === 'CARD';
  const lay = !isCard && th.layout ? th.layout : {};
  const { title_align, ...designLay } = lay;
  const margin = (lay as { margin?: number }).margin;
  return {
    ...cfg,
    branding: { ...cfg.branding, ...th.branding, ...(title_align ? { title_align } : {}) },
    design: { ...cfg.design, ...th.design, ...(designLay.columns ? { columns: designLay.columns } : {}), ...(designLay.font_size ? { font_size: designLay.font_size } : {}) },
    ...(cfg.page && margin != null ? { page: { ...cfg.page, margin } } : {}),
    theme: th.key,
  } as T;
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
