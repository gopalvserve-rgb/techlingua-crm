/**
 * FB-2026-088 (Md Alam, 24 Dec 2026 22:33 UTC, Administration › Template Setup, 164 s) — three
 * things, in his order:
 *
 *  (a) "You have made this theme a COLOR, I too could have changed it from here to here. This is
 *      not a color, this is a THEME, this is a DESIGN. Make these four or five DESIGNS. Don't
 *      look at this format and show it in different FORMATS."
 *  (b) "In the field … up to here the student is fine. I will also put the EMAIL ID in this. This
 *      is not an email id option, this is a mobile, so the email id is shown here — only then did
 *      I come to know which email id I am sending it to." · "What is in the course option? The
 *      course badge is vertical, so I will also give the COURSE LEVEL here. We also need the
 *      level in the receipt."
 *  (c) "There is a QR code and a bar code. Scan to verify this document online … If someone
 *      clicks on it, THIS URL SHOULD BE GENERATED. THIS URL SHOULD BE SEEN THERE. Only then it
 *      will be able to verify the originality. How to verify this QR code? … the bar code means
 *      that the DOCUMENT ID NUMBER WILL BE SHOWN if it is done. So you fix these two."
 */
import { DOC_THEMES, DOC_THEME_KEYS, applyDocTheme, docThemeDef } from './builder-themes';
import { defaultDocConfig, sanitizeDocConfig } from './builder-config';
import { docTypeDef } from './builder-catalog';
import { sampleDocData } from './builder-data';
import { renderDoc } from './builder-render';

/** The strings a rendered PDF actually shows. */
const shown = (pdf: Buffer) => [...pdf.toString('latin1').matchAll(/\((.*?)\)\s*Tj/g)].map((m) => m[1]);

describe('FB-2026-088(a) — a theme is a DESIGN, not a colour', () => {
  it('four of the five themes move the LAYOUT, not just the colours', () => {
    const withLayout = DOC_THEMES.filter((t) => t.layout && Object.keys(t.layout).length > 0);
    expect(withLayout.length).toBeGreaterThanOrEqual(4);
  });

  it('the standard look carries no layout at all — picking Indigo moves nothing', () => {
    const indigo = docThemeDef('indigo')!;
    expect(indigo.layout).toBeUndefined();
    const before = defaultDocConfig('fee_receipt');
    const after = applyDocTheme(before, 'indigo');
    expect(after.page).toEqual(before.page);
    expect(after.design.columns).toBe(before.design.columns);
    expect(after.design.font_size).toBe(before.design.font_size);
    expect(after.branding.title_align).toBe(before.branding.title_align);
  });

  it('the five are really five different FORMATS, not one format in five colours', () => {
    // the shape each theme gives a fee receipt: where the title sits, how many columns, the
    // type size, the margin, the rules and the headings
    const shapes = DOC_THEME_KEYS.map((k) => {
      const c = applyDocTheme(defaultDocConfig('fee_receipt'), k);
      return [c.branding.title_align, c.design.columns, c.design.font_size, c.page.margin, c.design.borders, c.design.group_titles].join('|');
    });
    expect(new Set(shapes).size).toBe(5);
  });

  it('each layout it does carry is a value the renderer actually reads', () => {
    for (const t of DOC_THEMES) {
      if (!t.layout) continue;
      if (t.layout.title_align) expect(['left', 'center', 'right']).toContain(t.layout.title_align);
      if (t.layout.columns) expect([1, 2, 3]).toContain(t.layout.columns);
      if (t.layout.font_size) { expect(t.layout.font_size).toBeGreaterThan(5); expect(t.layout.font_size).toBeLessThan(16); }
      if (t.layout.margin) { expect(t.layout.margin).toBeGreaterThan(9); expect(t.layout.margin).toBeLessThan(80); }
    }
  });

  it('a theme survives sanitising — the layout it set is kept, not reset to the default', () => {
    const emerald = applyDocTheme(defaultDocConfig('fee_receipt'), 'emerald');
    const clean = sanitizeDocConfig('fee_receipt', emerald);
    expect(clean.design.columns).toBe(3);
    expect(clean.design.font_size).toBe(8);
    expect(clean.page.margin).toBe(26);
    expect(clean.theme).toBe('emerald');
  });

  it('an ID CARD keeps its own card geometry — a theme only recolours it', () => {
    for (const key of DOC_THEME_KEYS) {
      const base = defaultDocConfig('student_id');
      const out = applyDocTheme(base, key);
      expect(out.page).toEqual(base.page);                      // 10pt margin, CR80
      expect(out.design.columns).toBe(base.design.columns);     // one column
      expect(out.design.font_size).toBe(base.design.font_size);
      expect(out.branding.header_bg).toBe(docThemeDef(key)!.branding.header_bg);  // but recoloured
    }
  });

  it('everything a theme sets is still editable afterwards — it is a starting point', () => {
    const c: any = applyDocTheme(defaultDocConfig('fee_receipt'), 'maroon');
    c.design.columns = 2;
    const clean = sanitizeDocConfig('fee_receipt', c);
    expect(clean.design.columns).toBe(2);
  });

  it('nothing a person typed is lost when a design is applied', () => {
    const before = defaultDocConfig('fee_receipt');
    before.branding.institute_name = 'Insta Infotech';
    before.footer.terms = 'Fees once paid are not refundable.';
    const after = applyDocTheme(before, 'navy');
    expect(after.branding.institute_name).toBe('Insta Infotech');
    expect(after.footer.terms).toBe('Fees once paid are not refundable.');
    expect(after.groups).toEqual(before.groups);
    expect(after.tables).toEqual(before.tables);
    expect(before.page.margin).toBe(36);                        // the caller's object is untouched
  });
});

describe('FB-2026-088(b) — Email and Course Level on the fee receipt', () => {
  const receipt = docTypeDef('fee_receipt')!;
  const fieldsOf = (group: string) => receipt.groups.find((g) => g.key === group)!.fields.map((f) => f.key);

  it('the Student block offers an Email beside the Mobile', () => {
    expect(fieldsOf('student')).toContain('student_email');
    const labels = receipt.groups.find((g) => g.key === 'student')!.fields;
    expect(labels.find((f) => f.key === 'student_email')!.label).toBe('Email');
  });

  it('the Course block offers the Course Level, right after the Course', () => {
    const course = fieldsOf('course');
    expect(course).toContain('course_level');
    expect(course.indexOf('course_level')).toBe(course.indexOf('course_name') + 1);
    expect(receipt.groups.find((g) => g.key === 'course')!.fields.find((f) => f.key === 'course_level')!.label).toBe('Course Level');
  });

  it('both are ON by default — he asked for them, he should not have to find them', () => {
    const cfg = defaultDocConfig('fee_receipt');
    const all = [...cfg.groups.flatMap((g) => g.fields)];
    expect(all.find((f) => f.key === 'student_email')!.visible).toBe(true);
    expect(all.find((f) => f.key === 'course_level')!.visible).toBe(true);
  });

  it('they survive sanitising, so a saved template really keeps them', () => {
    const clean = sanitizeDocConfig('fee_receipt', defaultDocConfig('fee_receipt'));
    const keys = clean.groups.flatMap((g) => g.fields.map((f) => f.key));
    expect(keys).toContain('student_email');
    expect(keys).toContain('course_level');
  });

  it('the builder preview fills them, so the sample shows what will print', () => {
    const d = sampleDocData('fee_receipt');
    expect(d.fields.student_email).toMatch(/@/);
    expect(d.fields.course_level).toBeTruthy();
  });

  it('and both reach the printed page', () => {
    const cfg = defaultDocConfig('fee_receipt');
    const txt = shown(renderDoc('fee_receipt', cfg, sampleDocData('fee_receipt'))).join('\n');
    // the labels he will look for
    expect(txt).toContain('Email');
    expect(txt).toContain('Course Level');
    // and the values behind them
    expect(txt).toMatch(/riya@example\.com/);
    expect(txt).toContain('A1, A2');
  });
});

describe('FB-2026-088(c) — the QR address and the barcode number are readable', () => {
  const withCodes = () => {
    const cfg = defaultDocConfig('fee_receipt');
    cfg.footer.show_qr = true;
    cfg.footer.show_barcode = true;
    return cfg;
  };
  const data = () => ({ ...sampleDocData('fee_receipt'), verify_url: 'https://connect.techlingua.net/verify/AB12CD34', barcode: 'DOCID-77219' });

  it('prints the verification address in words, not only inside the QR', () => {
    const txt = shown(renderDoc('fee_receipt', withCodes(), data() as never)).join('\n');
    expect(txt).toContain('https://connect.techlingua.net/verify/AB12CD34');
    expect(txt).toContain('Scan to verify');   // the old caption stays
  });

  /**
   * The barcode half of (c) needed NO change — `drawBarcode` has always captioned the bars with
   * the document id (code 39, so uppercased). These two pin that it really does, because the
   * answer to him says so: if this ever stops being true the answer becomes a lie.
   * The id used here is deliberately NOT the receipt number, which prints as a field anyway.
   */
  it('prints the document id number under the bars', () => {
    const txt = shown(renderDoc('fee_receipt', withCodes(), data() as never));
    expect(txt).toContain('DOCID-77219');
  });

  it('with the barcode switched off, that number is nowhere on the page', () => {
    const cfg = withCodes();
    cfg.footer.show_barcode = false;
    const txt = shown(renderDoc('fee_receipt', cfg, data() as never));
    expect(txt).not.toContain('DOCID-77219');
  });

  it('a template with both codes OFF prints neither the address nor the number', () => {
    const cfg = defaultDocConfig('fee_receipt');
    cfg.footer.show_qr = false; cfg.footer.show_barcode = false;
    const txt = shown(renderDoc('fee_receipt', cfg, data() as never)).join('\n');
    expect(txt).not.toContain('https://connect.techlingua.net/verify/AB12CD34');
    expect(txt).not.toContain('Scan to verify');
  });

  it('a document with no verification code behind it prints no address', () => {
    const cfg = withCodes();
    const d: any = { ...sampleDocData('fee_receipt'), verify_url: null, barcode: null };
    const txt = shown(renderDoc('fee_receipt', cfg, d)).join('\n');
    expect(txt).not.toMatch(/Verify this document at/);
  });

  it('the receipt is still one valid PDF', () => {
    const pdf = renderDoc('fee_receipt', withCodes(), data() as never);
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(pdf.toString('latin1')).toContain('%%EOF');
  });
});
