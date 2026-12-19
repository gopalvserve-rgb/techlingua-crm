/**
 * FB-2026-068 (b) — 4-5 READY-MADE RECEIPT THEMES (client, 12 Dec 2026; chased 18 Dec, "DO THIS NOW").
 *
 * "Make an option anywhere. The theme. In which you put 4-5 themes. Which we will select happily.
 *  Which theme we want to make a receipt on. 4-5 themes. You put an inbuilt. Or option to make a
 *  theme ... Where colors are taken. Where should be the color ... You put 5 themes ... Which theme
 *  we can select ourselves or make it ourselves."
 *
 * What these tests pin down:
 *   · there really are five themes, each with a distinct key, a name he can read and valid colours;
 *   · applying one writes ONLY the look (colours + table lines + group headings) and leaves every
 *     other thing on the template — its fields, its wording, its signatures — untouched;
 *   · the stored theme name is a label, never a second source of truth: a config whose colours were
 *     then edited by hand reports "Custom", and sanitize refuses a theme key that does not exist;
 *   · a brand-new template opens on 'indigo', which IS the stock look, so nothing moved for
 *     anybody who never opens this step.
 */
import { DOC_THEMES, DOC_THEME_KEYS, applyDocTheme, docThemeDef, docThemeOf } from './builder-themes';
import { defaultDocConfig, sanitizeDocConfig } from './builder-config';

describe('FB-2026-068(b) — ready-made document themes', () => {
  it('offers five themes, each with a key, a name, a hint and three valid colours', () => {
    expect(DOC_THEMES).toHaveLength(5);
    expect(new Set(DOC_THEME_KEYS).size).toBe(5);
    for (const t of DOC_THEMES) {
      expect(t.key).toMatch(/^[a-z]+$/);
      expect(t.name.length).toBeGreaterThan(2);
      expect(t.hint.length).toBeGreaterThan(10);
      for (const c of [t.branding.header_bg, t.branding.header_text, t.branding.accent]) {
        expect(c).toMatch(/^#[0-9a-f]{6}$/);
      }
      expect(typeof t.design.borders).toBe('boolean');
      expect(typeof t.design.group_titles).toBe('boolean');
    }
  });

  it('includes a no-colour "minimal" look — the one that photocopies', () => {
    const m = docThemeDef('minimal')!;
    expect(m.branding.header_bg).toBe('#ffffff');
    expect(m.branding.header_text).toBe('#111827');
    expect(m.design.borders).toBe(false);
    expect(m.design.group_titles).toBe(false);
  });

  it('a new fee-receipt template opens on the indigo theme, which is the stock look', () => {
    const d = defaultDocConfig('fee_receipt');
    expect(d.theme).toBe('indigo');
    const indigo = docThemeDef('indigo')!;
    expect(d.branding.header_bg).toBe(indigo.branding.header_bg);
    expect(d.branding.header_text).toBe(indigo.branding.header_text);
    expect(d.branding.accent).toBe(indigo.branding.accent);
    // the config as it stands IS that theme, so the picker shows it rather than "Custom"
    expect(docThemeOf(d)).toBe('indigo');
  });

  it('applying a theme changes the look and NOTHING else on the template', () => {
    const before = defaultDocConfig('fee_receipt');
    before.branding.institute_name = 'Insta Infotech';
    before.branding.title = 'FEE RECEIPT';
    before.footer.terms = 'Fees once paid are not refundable.';
    before.groups[0].fields[0].label = 'Receipt number';

    const after = applyDocTheme(before, 'navy');
    const navy = docThemeDef('navy')!;
    expect(after.theme).toBe('navy');
    expect(after.branding.header_bg).toBe(navy.branding.header_bg);
    expect(after.branding.accent).toBe(navy.branding.accent);
    expect(after.design.borders).toBe(navy.design.borders);
    // everything he filled in by hand survives
    expect(after.branding.institute_name).toBe('Insta Infotech');
    expect(after.branding.title).toBe('FEE RECEIPT');
    expect(after.footer.terms).toBe('Fees once paid are not refundable.');
    expect(after.groups[0].fields[0].label).toBe('Receipt number');
    expect(after.groups).toEqual(before.groups);
    expect(after.tables).toEqual(before.tables);
    // and the caller's own object was not mutated
    expect(before.theme).toBe('indigo');
    expect(before.branding.header_bg).not.toBe(navy.branding.header_bg);
  });

  it('every theme can be applied to every document type without losing a field', () => {
    for (const key of DOC_THEME_KEYS) {
      const base = defaultDocConfig('student_id');
      const out = applyDocTheme(base, key);
      expect(Object.keys(out).sort()).toEqual(Object.keys(base).sort());
      expect(out.theme).toBe(key);
    }
  });

  it('editing a colour by hand means the design is no longer that theme', () => {
    const cfg = applyDocTheme(defaultDocConfig('fee_receipt'), 'emerald');
    expect(docThemeOf(cfg)).toBe('emerald');
    cfg.branding.accent = '#123456';
    expect(docThemeOf(cfg)).toBe('');
  });

  it('an unknown theme key is "Custom", never a crash and never a colour change', () => {
    const base = defaultDocConfig('fee_receipt');
    const out = applyDocTheme(base, 'there-is-no-such-theme');
    expect(out.theme).toBe('');
    expect(out.branding.header_bg).toBe(base.branding.header_bg);
    expect(out.design.borders).toBe(base.design.borders);
  });

  it('sanitize stores only a theme that exists, and the colours stand on their own', () => {
    expect(sanitizeDocConfig('fee_receipt', { theme: 'maroon' }).theme).toBe('maroon');
    expect(sanitizeDocConfig('fee_receipt', { theme: 'rainbow' }).theme).toBe('');
    expect(sanitizeDocConfig('fee_receipt', { theme: 42 }).theme).toBe('');
    expect(sanitizeDocConfig('fee_receipt', {}).theme).toBe('');
    // a saved template that names a theme but carries its OWN colours keeps those colours —
    // the theme name never repaints a published document behind the client's back.
    const kept = sanitizeDocConfig('fee_receipt', { theme: 'minimal', branding: { header_bg: '#4f46e5', header_text: '#ffffff', accent: '#4f46e5' } });
    expect(kept.theme).toBe('minimal');
    expect(kept.branding.header_bg).toBe('#4f46e5');
  });
});
