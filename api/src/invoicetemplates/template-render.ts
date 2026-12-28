import { formatINR } from '../common/money.util';
import { PdfPage, Rgb, buildPdf, rgb, textWidth } from '../pdf/pdf.util';
import { InvoiceTemplateConfig, fillVars } from './template-config';
import { InvoiceTplData } from './template-data';

/**
 * RENDER a fee invoice from a template (client 5 Nov 2026). One renderer for everything: the
 * builder's live preview, its PDF preview and the real invoice PDF are the same bytes, so what the
 * Super Admin designs is exactly what prints.
 */

const money = (minor: number | null | undefined) => formatINR(Number(minor ?? 0), { symbol: false });
const hex = (h: string): Rgb => rgb(h);
const mix = (h: string, t: number): Rgb => { // tint toward white (t = 0..1 of white)
  const c = hex(h); return { r: c.r + (1 - c.r) * t, g: c.g + (1 - c.g) * t, b: c.b + (1 - c.b) * t };
};
const INK = rgb('#1f2937');
const MUTED = rgb('#6b7280');
const RULE = rgb('#d9dbe3');

/** The bytes behind an uploaded JPEG or PNG data URL (FB-2026-034(a): PNG was dropped). */
function jpegOf(dataUrl: string): Buffer | null {
  const m = dataUrl ? /^data:image\/(jpeg|png);base64,/.exec(dataUrl) : null;
  if (!m) return null;
  const b = Buffer.from(dataUrl.slice(m[0].length), 'base64');
  return PdfPage.measure(b) ? b : null;
}
/** draw a JPEG or PNG data URL fitted into (maxW × maxH); returns the drawn size */
/**
 * The size an image WILL be once it is fitted in a box - the same arithmetic drawImg uses, with
 * nothing drawn. FB-2026-081: the header band has to know how tall its contents are before it is
 * painted, and it is painted first.
 */
function measureImg(dataUrl: string, maxW: number, maxH: number): { w: number; h: number } {
  const buf = jpegOf(dataUrl);
  if (!buf) return { w: 0, h: 0 };
  const info = PdfPage.measure(buf);
  if (!info) return { w: 0, h: 0 };
  const s = Math.min(maxW / info.width, maxH / info.height);
  return { w: info.width * s, h: info.height * s };
}

function drawImg(p: PdfPage, dataUrl: string, x: number, y: number, maxW: number, maxH: number, align: 'left' | 'center' | 'right' | boolean = 'left'): { w: number; h: number } {
  const buf = jpegOf(dataUrl);
  if (!buf) return { w: 0, h: 0 };
  const info = PdfPage.measure(buf)!;
  const s = Math.min(maxW / info.width, maxH / info.height);
  const w = info.width * s; const h = info.height * s;
  const a = align === true ? 'right' : align === false ? 'left' : align;
  p.image(buf, a === 'right' ? x + maxW - w : a === 'center' ? x + (maxW - w) / 2 : x, y, w, h);
  return { w, h };
}

/**
 * FB-2026-084(a) (Md Alam, 20 Dec 2026, Administration › Fee Invoice Builder): "when this fee type
 * column has an exam fee in the table, then the exam fee should not come here again. The
 * DESCRIPTION should come here … the course fee has come here … the course fee has come here too.
 * The column has increased, so it has come out. It is coming in PRINT."
 *
 * Every invoice raised from an enrolment describes its lines as "<course> - course fee" and
 * "<course> - exam fee" (invoice.service.ts). With his Fee Type column switched on, the same two
 * words then print twice on the same row. The STORED description is not touched — nothing is
 * rewritten in the database — but when the Fee Type column is on the renderer stops repeating it:
 * the trailing fee type comes off the description, and if that leaves nothing but the course name
 * the course LEVEL is named instead, which is the description the sample invoice always showed.
 */
export function itemDescription(description: string, feeType: string, course: string, level: string): string {
  const d = String(description ?? '').trim();
  const t = String(feeType ?? '').trim();
  if (!d || !t) return d;
  const esc = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const cut = d.replace(new RegExp(`[\\s\\u2013\\u2014:,(-]*${esc}\\)?$`, 'i'), '').replace(/[\s–—:,-]+$/, '').trim();
  if (!cut) return d;
  const c = String(course ?? '').trim();
  const l = String(level ?? '').trim();
  return l && c && cut.toLowerCase() === c.toLowerCase() ? `${cut} - Level ${l}` : cut;
}

export function pageSize(cfg: InvoiceTemplateConfig): { w: number; h: number } {
  const [w, h] = cfg.page.size === 'Letter' ? [612, 792] : [PdfPage.WIDTH, PdfPage.HEIGHT];
  return cfg.page.orientation === 'landscape' ? { w: h, h: w } : { w, h };
}

export function renderInvoiceTemplate(cfg: InvoiceTemplateConfig, data: InvoiceTplData, meta: { title?: string } = {}): Buffer {
  const { w: PW, h: PH } = pageSize(cfg);
  const M = cfg.page.margin;
  const W = PW - M * 2;
  const fs = cfg.design.font_size;
  const gap = cfg.design.spacing === 'compact' ? 6 : cfg.design.spacing === 'relaxed' ? 14 : 10;
  const accent = cfg.branding.accent;
  const FOOT = 34;                               // reserved for the page footer
  const pages: PdfPage[] = [];
  let p = new PdfPage(PW, PH); pages.push(p);
  let y = M;
  const vars = { ...data.vars };
  const fill = (s: string) => fillVars(s, vars);

  /**
   * FB-2026-084(e) — "the invoice number is below this, look at this, it is not working … the
   * invoice date is below this … if it is off, no one is going from both of them."
   *
   * The header printed the invoice number and the invoice date come what may, so their switches in
   * 03 Invoice Fields did nothing, and both ALSO printed a second time in the Invoice information
   * grid underneath. Now the header obeys the switch, and whatever the header prints the grid does
   * not repeat. (Due Date was never in the header and already followed its switch.)
   */
  const fieldOn = (k: string) => cfg.invoice_fields.find((f) => f.key === k)?.visible !== false;
  const headerOn = cfg.sections.find((s) => s.key === 'header')?.visible !== false;
  const inHeader = new Set<string>(
    headerOn ? (['invoice_number', 'invoice_date'] as const).filter((k) => fieldOn(k) && (vars[k] ?? '').trim()) : [],
  );

  const newPage = () => {
    p = new PdfPage(PW, PH); pages.push(p);
    y = M;
    // a slim running header on continuation pages
    p.text(`${cfg.branding.institute_name || data.seller.name}  ·  ${cfg.branding.title}  ${vars.invoice_number}`, M, y + 8, { size: fs - 1, color: MUTED });
    y += 18;
    p.line(M, y, PW - M, y, { color: RULE }); y += 10;
  };
  const ensure = (need: number) => { if (y + need > PH - M - FOOT) newPage(); };
  const sectionTitle = (t: string) => {
    if (!t) return;
    ensure(fs + 14);
    p.text(t.toUpperCase(), M, y + fs, { size: fs - 0.5, font: 'Helvetica-Bold', color: hex(accent) });
    y += fs + 6;
  };
  /** label : value grid, `cols` columns, skipping empty values */
  /**
   * FB-2026-094 (Md Alam, 27 Dec 2026 21:45 UTC, on the Additional Details window that shipped
   * that morning) — "in additional feild whole written matter is not showing it is showing ….
   * in last i think all matter is not fit in same box its going outside. so you can wrap the
   * word in same box to print correctly."
   *
   * Every label/value pair on the invoice — the invoice fields, the student fields, the payment
   * details and his own Additional Details — was printed with `PdfPage.clip`, so a value wider
   * than its column lost its tail to an ellipsis. He may type up to 300 characters into a detail
   * (the Builder's own cap) and his first one was cut off after about a line.
   *
   * The value WRAPS now, over as many lines as the section allows, and the row grows to the
   * tallest cell on it. A value that already fits is laid out exactly as before — same baseline,
   * same row height — so nothing else on any invoice moves. It is the same fix as FB-2026-089(a)
   * one section down: that one wrapped the Fee Description, this one wraps the pairs.
   */
  const grid = (pairs: Array<[string, string]>, cols: number, maxLines = 4) => {
    const shown = pairs.filter(([, v]) => v && v.trim());
    if (!shown.length) return;
    const cw = W / cols;
    const lineH = fs * 1.2;
    for (let i = 0; i < shown.length; i += cols) {
      const cells = shown.slice(i, i + cols)
        .map(([k, v]) => ({ k, lines: PdfPage.wrap(v, cw - 10, fs, maxLines, 'Helvetica-Bold') }));
      const tallest = Math.max(1, ...cells.map((c) => c.lines.length));
      const rowH = fs * 2.4 + (tallest - 1) * lineH;
      ensure(rowH);
      cells.forEach((c, j) => {
        const x = M + j * cw;
        p.text(c.k, x, y + fs - 1, { size: fs - 1.5, color: MUTED });
        let ly = y + fs * 2.05;
        for (const ln of c.lines) { p.text(ln, x, ly, { size: fs, font: 'Helvetica-Bold', color: INK }); ly += lineH; }
      });
      y += rowH;
    }
  };
  const para = (title: string, text: string) => {
    const t = fill(text || '').trim();
    if (!t) return;
    ensure(fs * 3);
    p.text(title, M, y + fs, { size: fs - 1, font: 'Helvetica-Bold', color: MUTED });
    y += fs + 4;
    for (const line of t.split(/\r?\n/)) { ensure(fs * 1.5); y = p.paragraph(line || ' ', M, y + fs, W, { size: fs, color: INK, leading: fs * 1.4 }) - fs + 2; }
    y += gap - 2;
  };

  const SECTIONS: Record<string, () => void> = {
    header: () => {
      const b = cfg.branding;
      const band = b.header_bg.toLowerCase() !== '#ffffff';
      const top = band ? 0 : M;
      const tc = band ? hex(b.header_text) : INK;
      const sub = band ? mix(b.header_text, 0.25) : MUTED;
      const hy = top + (band ? 20 : 4);
      const tAlign = b.title_align;
      const iAlign = b.institute_align;
      /**
       * FB-2026-079 (Md Alam, 16 Dec 2026, Administration › Fee Invoice Builder): "look at how it
       * is OVERRIDING, it came up, it should come down … this British college language is cut, it
       * has gone out, give the option to set it … like [the fee receipt builder] have made their
       * own, so that people can do a big left, right, wherever they want".
       *
       * Two faults, both here:
       *  1. the title block was drawn across the WHOLE width at the institute block's own y
       *     whatever its alignment, so a CENTRED title printed straight on top of the institute
       *     name — "FEE INVOICE" over "British College of Langu...". It now shares the top row
       *     only when it is right-aligned; left and centre print BELOW the header, which is what
       *     the fee-receipt builder already does (`doctemplates/builder-render.ts`);
       *  2. the name and the contact lines were clipped at a fixed 58% of the width even when
       *     nothing shared the row — that is the institute name being cut off. The strip is now
       *     reserved only when the title really is drawn in it.
       * And the request: the institute block gets its own left / centre / right, as the title has.
       */
      // ...and the strip it takes is only as wide as the title block really needs (title, invoice
      // number, date), not a flat 42% of the page. On his own template that is the difference
      // between "British College of Langu..." and the whole name.
      const showNo = inHeader.has('invoice_number');
      const showDate = inHeader.has('invoice_date');
      const titleW = Math.max(
        textWidth(b.title, 17, 'Helvetica-Bold'),
        showNo ? textWidth(vars.invoice_number ?? '', 10.5, 'Helvetica-Bold') : 0,
        showDate ? textWidth(vars.invoice_date ?? '', fs - 1) : 0,
      ) + 12;
      const reserve = tAlign === 'right' ? Math.min(W * 0.42, Math.max(90, titleW)) : 0;
      /**
       * FB-2026-084(d) — "now let's do this in the CENTRE … it's going right". A defect on what
       * shipped on 18 Dec: CENTRE centred the institute block in whatever was LEFT of the page
       * after the right-hand title strip, which put it ~60pt off the middle of the paper. Centre
       * now means centred ON THE PAGE: the same strip the title takes on the right is kept clear
       * on the left, so the block is genuinely in the middle and still cannot run under the title.
       */
      const pad = iAlign === 'center' ? reserve : 0;
      let colX = M + pad; let colW = W - reserve - pad;
      if (colW < 180) { const s = (180 - colW) / 2; colX = Math.max(M, colX - s); colW += 2 * s; }

      /**
       * FB-2026-081 (client, 18 Dec 2026, the morning after FB-079 shipped the alignment):
       * "the institute name - if we do the institute details in the RIGHT, then see how it works,
       *  it should not be in the right ... we are doing it in the CENTRE, then see how it is
       *  running down. then you have to fix it."
       *
       * His frames show both faults, and both are here:
       *  1. RIGHT put the LOGO at the left-hand end of the institute column (drawImg was given
       *     the column's own x with a 110pt box) while the text was right-aligned in a box that
       *     still STARTED at that same x - so the address and the GSTIN ran straight underneath
       *     the logo. On "right" the logo now sits at the RIGHT-hand END of the column and the
       *     text block ends before it, which is the mirror image of "left".
       *  2. CENTRE stacked the logo, the name and up to four contact lines inside a header band
       *     fixed at 96pt, so the block "ran down" out of the band onto the white page. The band
       *     is measured now: it is at least the 96pt it always was, and taller when the block
       *     genuinely needs it.
       * Everything is worked out BEFORE a single thing is drawn, because the band has to be
       * painted first and it has to already know how tall it is.
       */
      const name = b.institute_name || data.seller.name || data.org_name;
      const gstLine = b.gstin || data.seller.gstin;
      const infoLines = [
        b.tagline,
        b.branch_name && data.seller.branch ? `${data.seller.branch} branch` : '',
        b.address || data.seller.address,
        [b.phone || data.seller.phone, b.email || data.seller.email, b.website].filter(Boolean).join('  ·  '),
        gstLine ? `GSTIN: ${gstLine}` : '',
      ].filter((l) => l && l.trim());

      // the logo's own box - FB-2026-081, his size, not a hard-coded one
      const logo = b.show_logo && b.logo
        ? measureImg(b.logo, Math.min(b.logo_w, colW), b.logo_h)
        : { w: 0, h: 0 };

      /**
       * FB-2026-094 (28 Dec 2026) — the header's own lines wrap too. The live verification of
       * the Additional Details fix found the Insta Vikaspuri design still printing
       * "A 11 2nd Floor Metro Pillar no. 631, VikasPuri New Delhi..." — the seller address is
       * longer than the institute column and was `clip`ped exactly like the detail was. It is
       * the same complaint one block higher up the page, so it is the same fix: the line wraps
       * (over at most two lines, so a long address cannot run the header away) and the band is
       * measured from the WRAPPED count, which is what FB-2026-081 made it measure for.
       */
      const twPre = logo.w && iAlign !== 'center' ? Math.max(60, colW - logo.w - 12) : colW;
      const infoWrapped = infoLines.flatMap((l) => PdfPage.wrap(l, twPre, fs - 1, 2));
      const textH = 27 + infoWrapped.length * (fs + 1.5);
      const blockH = iAlign === 'center' && logo.h
        ? logo.h + 6 + textH
        : Math.max(logo.h, textH);
      const bandH = Math.max(96, hy + blockH + 10);
      if (band) p.rect(0, 0, PW, bandH + (M > 30 ? 6 : 0), hex(b.header_bg));
      else p.rect(0, 0, PW, 4, hex(accent));

      let x = colX; let tw = colW; let ty = hy;
      if (logo.w) {
        if (iAlign === 'center') {
          drawImg(p, b.logo, colX, hy, colW, b.logo_h, 'center');
          ty = hy + logo.h + 6;
        } else if (iAlign === 'right') {
          // the logo goes to the far end of the column; the text stops short of it
          tw = Math.max(60, colW - logo.w - 12);
          drawImg(p, b.logo, colX + tw + 12, hy, logo.w, b.logo_h, 'left');
        } else {
          tw = Math.max(60, colW - logo.w - 12);
          x = colX + logo.w + 12;
          drawImg(p, b.logo, colX, hy, logo.w, b.logo_h, 'left');
        }
      }
      p.text(PdfPage.clip(name, tw, 16, 'Helvetica-Bold'), x, ty + 14, { size: 16, font: 'Helvetica-Bold', color: tc, align: iAlign, width: tw });
      let ly = ty + 27;
      for (const l of infoWrapped) { p.text(l, x, ly, { size: fs - 1, color: sub, align: iAlign, width: tw }); ly += fs + 1.5; }
      // title block - in the reserved right-hand strip, or on its own row under the header
      if (tAlign === 'right') {
        const tx = PW - M - reserve; const titleY = hy + 14;
        p.text(b.title, tx, titleY, { size: 17, font: 'Helvetica-Bold', color: band ? tc : hex(accent), align: 'right', width: reserve });
        if (showNo) p.text(vars.invoice_number, tx, titleY + 16, { size: 10.5, font: 'Helvetica-Bold', color: tc, align: 'right', width: reserve });
        if (showDate) p.text(vars.invoice_date, tx, titleY + 29, { size: fs - 1, color: sub, align: 'right', width: reserve });
        y = Math.max(band ? bandH + 14 : ly + 10, y);
      } else {
        const titleY = Math.max(band ? bandH + 14 : ly + 10, y) + 13;
        p.text(b.title, M, titleY, { size: 17, font: 'Helvetica-Bold', color: hex(accent), align: tAlign, width: W });
        if (showNo) p.text(vars.invoice_number, M, titleY + 16, { size: 10.5, font: 'Helvetica-Bold', color: INK, align: tAlign, width: W });
        if (showDate) p.text(vars.invoice_date, M, titleY + 29, { size: fs - 1, color: MUTED, align: tAlign, width: W });
        y = titleY + 40;
      }
      if (!band) { p.line(M, y - 4, PW - M, y - 4, { color: RULE }); y += 6; }
    },
    invoice_info: () => {
      const t = cfg.sections.find((s) => s.key === 'invoice_info')?.title; if (t) sectionTitle(t);
      // FB-2026-084(e) — whatever the header already printed is not printed here a second time.
      grid(cfg.invoice_fields.filter((f) => f.visible && !inHeader.has(f.key))
        .map((f) => [f.label, vars[f.key] ?? '']), cfg.page.orientation === 'landscape' ? 6 : 4);
      y += gap - 4;
    },
    student_info: () => {
      sectionTitle(cfg.sections.find((s) => s.key === 'student_info')?.title ?? '');
      const fields = cfg.student_fields.filter((f) => f.visible);
      const nameF = fields.find((f) => f.key === 'student_name');
      if (nameF && vars.student_name) { ensure(fs * 3); p.text(vars.student_name, M, y + fs + 3, { size: fs + 4, font: 'Helvetica-Bold', color: INK }); y += fs + 10; }
      grid(fields.filter((f) => f.key !== 'student_name').map((f) => [f.label, vars[f.key] ?? '']), cfg.page.orientation === 'landscape' ? 5 : 3);
      y += gap - 4;
    },
    fee_table: () => {
      sectionTitle(cfg.sections.find((s) => s.key === 'fee_table')?.title ?? '');
      const hide = new Set<string>(data.supply === 'inter' ? ['cgst', 'sgst'] : ['igst']);
      /**
       * FB-2026-082 — on an invoice that carries no tax at all (the vertical does not charge GST,
       * migration 150) the GST % and the CGST / SGST / IGST columns are four columns of "0.00"
       * and a dash. They are dropped, and the width they took goes back to the description and
       * the amount, which is what the page is actually for.
       */
      if (!data.items.some((it) => Number(it.cgst_minor ?? 0) + Number(it.sgst_minor ?? 0) + Number(it.igst_minor ?? 0) > 0)) {
        for (const k of ['tax_rate', 'cgst', 'sgst', 'igst']) hide.add(k);
      }
      const CAT: Record<string, { width: number; align: 'left' | 'right' | 'center' }> = {
        sno: { width: 6.5, align: 'center' }, description: { width: 26, align: 'left' }, course: { width: 16, align: 'left' }, fee_type: { width: 10, align: 'left' },
        hsn_sac: { width: 9, align: 'left' }, qty: { width: 5, align: 'right' }, course_fee: { width: 11, align: 'right' }, discount: { width: 10, align: 'right' },
        taxable: { width: 11, align: 'right' }, tax_rate: { width: 7.5, align: 'right' }, cgst: { width: 9, align: 'right' }, sgst: { width: 9, align: 'right' },
        igst: { width: 9, align: 'right' }, total: { width: 12, align: 'right' },
      };
      const cols = cfg.columns.filter((c) => c.visible && !hide.has(c.key));
      if (!cols.length) return;
      const totalW = cols.reduce((s, c) => s + CAT[c.key].width, 0);
      let cx = M;
      const geo = cols.map((c) => { const w = (CAT[c.key].width / totalW) * W; const g = { ...c, x: cx, w, align: CAT[c.key].align }; cx += w; return g; });
      const rowH = fs + (cfg.design.spacing === 'compact' ? 8 : 11);
      /**
       * FB-2026-084(b) — "the column has increased, so it has come out. It is coming in PRINT."
       * MEASURED, on his own eight columns and again with all fourteen switched on: no text on
       * this table crosses the page margin, in the preview or in the printed PDF — every cell is
       * clipped to its own column. What his frames show at 00:31 is (a): the Fee Type column he
       * had just added repeating what the Fee Description already said. The gutter stays at 3pt
       * on purpose — widening it to 5 starts truncating descriptions that fit today.
       */
      const PADX = 3;
      const head = () => {
        ensure(rowH * 2);
        p.rect(M, y, W, rowH, mix(accent, 0.86));
        for (const g of geo) p.text(PdfPage.clip(g.label, g.w - PADX * 2, fs - 1, 'Helvetica-Bold'), g.x + PADX, y + rowH / 2 + (fs - 1) / 2.8, { size: fs - 1, font: 'Helvetica-Bold', color: INK, align: g.align, width: g.w - PADX * 2 });
        y += rowH;
      };
      head();
      // FB-2026-084(a) — with a Fee Type column on the row, the description stops repeating it
      const feeTypeShown = cols.some((c) => c.key === 'fee_type');
      const cell = (it: any, k: string): string => {
        switch (k) {
          case 'sno': return String(it.sno ?? '');
          case 'description': return feeTypeShown ? itemDescription(it.description, it.fee_type, it.course, vars.level_name ?? '') : it.description;
          case 'course': return it.course; case 'fee_type': return it.fee_type;
          case 'hsn_sac': return it.hsn_sac || '-'; case 'qty': return String(it.qty ?? '');
          case 'course_fee': return it.rate_minor != null ? money(it.rate_minor) : ''; case 'discount': return it.discount_minor ? money(it.discount_minor) : '-';
          case 'taxable': return it.taxable_minor != null ? money(it.taxable_minor) : ''; case 'tax_rate': return it.gst_pct != null ? `${Number(it.gst_pct)}%` : '';
          case 'cgst': return it.cgst_minor != null ? money(it.cgst_minor) : ''; case 'sgst': return it.sgst_minor != null ? money(it.sgst_minor) : '';
          case 'igst': return it.igst_minor != null ? money(it.igst_minor) : ''; case 'total': return it.total_minor != null ? money(it.total_minor) : '';
          default: return '';
        }
      };
      const rows: any[] = [...data.items, ...cfg.extra_rows.map((x, i) => ({
        sno: data.items.length + i + 1, description: fill(x.description), course: '', fee_type: 'Other', hsn_sac: '', qty: '',
        rate_minor: null, discount_minor: 0, taxable_minor: null, gst_pct: null, cgst_minor: null, sgst_minor: null, igst_minor: null,
        total_minor: x.amount ? Math.round(Number(x.amount) * 100) : null,
      }))];
      /**
       * FB-2026-089(a) (client, 24 Dec 2026, with the invoice marked in yellow highlighter) —
       * "there is a fee description field in which the course name and course label comes …
       * there is a Japanese language, then Japanese, there is its label name, it is NOT BEING
       * PRINTED there because it is going out of the box. So here, you WRAP THE TEXT. In that
       * field, after wrapping, the text should be written properly. Otherwise, you don't know
       * what is written ahead."
       *
       * He is right, and it is the FB-2026-081(b) ship of 24 Dec that exposed it: that build
       * prints ONE LINE PER COURSE LEVEL, so the description went from "Japanese Language" to
       * "Japanese Language - Japanese N5". The description column is 26 units of a shared width
       * and every cell was `clip`ped, so BOTH level rows printed the identical
       * "Japanese Language - Japanese ..." and the whole point of the per-level table was lost.
       *
       * The Fee Description now wraps over up to DESC_LINES lines and the row grows to fit the
       * tallest cell on it. Only this column wraps: the money columns are single values that
       * already fit, and wrapping a number would read as two numbers.
       */
      const WRAP_LINES = 3;
      // The two free-text name columns. The money, qty, HSN and rate columns are single values
      // that already fit, and wrapping a number would read as two numbers. Course / Program is
      // in because it is the same defect one column over — it was printing "Japanese Langua...".
      const WRAP_COLS = new Set(['description', 'course']);
      const lineH = fs * 1.15;
      const linesOf = (it: any, g: { key: string; w: number }): string[] => {
        const w = g.w - PADX * 2;
        return WRAP_COLS.has(g.key) && w > 0
          ? PdfPage.wrap(cell(it, g.key), w, fs, WRAP_LINES)
          : [PdfPage.clip(cell(it, g.key), w, fs)];
      };
      let tableTop = y;
      rows.forEach((it, i) => {
        const cells = geo.map((g) => ({ g, lines: linesOf(it, g) }));
        const h = Math.max(rowH, Math.max(...cells.map((c) => c.lines.length)) * lineH + (rowH - fs));
        if (y + h > PH - M - FOOT) { newPage(); head(); tableTop = y; }   // rules restart under the new header
        if (cfg.design.striped && i % 2 === 1) p.rect(M, y, W, h, rgb('#f7f7fb'));
        for (const { g, lines } of cells) {
          // a one-line cell stays vertically centred, exactly as before; a wrapped block is
          // centred as a block so the row still reads straight across
          let ly = y + h / 2 - ((lines.length - 1) * lineH) / 2 + fs / 2.8;
          for (const ln of lines) { p.text(ln, g.x + PADX, ly, { size: fs, color: INK, align: g.align, width: g.w - PADX * 2 }); ly += lineH; }
        }
        y += h;
        if (cfg.design.borders) p.line(M, y, PW - M, y, { color: RULE, width: 0.4 });
      });
      if (cfg.design.borders) { for (const g of geo.slice(1)) p.line(g.x, tableTop, g.x, y, { color: RULE, width: 0.3 }); }
      y += gap;
    },
    summary: () => {
      const hide = new Set<string>(data.supply === 'inter' ? ['cgst', 'sgst'] : ['igst']);
      /**
       * FB-2026-082 — a tax line worth nothing is not printed. On a vertical that does not charge
       * GST (migration 150) every tax figure is zero, and an invoice reading "CGST 0.00 /
       * SGST 0.00 / IGST 0.00" above a grand total that equals the subtotal is just noise.
       * Same rule the discount and the round-off have always had.
       */
      const dropWhenZero = ['discount', 'round_off', 'coupon_discount', 'cgst', 'sgst', 'igst'];
      const rows = cfg.summary.filter((s) => s.visible && !hide.has(s.key)).map((s) => ({ ...s, v: data.sums[s.key] }))
        .filter((s) => s.v != null && !(dropWhenZero.includes(s.key) && !Number(s.v)));
      if (!rows.length) return;
      const bw = Math.min(260, W * 0.5); const bx = PW - M - bw;
      for (const s of rows) {
        const strong = s.key === 'grand_total';
        const h = strong ? fs + 12 : fs + 6;
        ensure(h + 4);
        if (strong) { p.line(bx, y + 1, PW - M, y + 1, { color: RULE }); p.rect(bx, y + 3, bw, h, mix(accent, 0.9)); }
        const val = s.key === 'discount' || s.key === 'coupon_discount' ? `- ${money(s.v)}` : s.key === 'round_off' ? `${Number(s.v) > 0 ? '+ ' : '- '}${money(Math.abs(Number(s.v)))}` : money(s.v);
        const size = strong ? fs + 2 : fs;
        p.text(s.label + (strong ? ' (INR)' : ''), bx + 6, y + h / 2 + size / 2.5 + (strong ? 3 : 0), { size, font: strong ? 'Helvetica-Bold' : 'Helvetica', color: strong ? INK : MUTED });
        p.text(val, bx, y + h / 2 + size / 2.5 + (strong ? 3 : 0), { size, font: strong ? 'Helvetica-Bold' : 'Helvetica', color: strong ? hex(accent) : INK, align: 'right', width: bw - 6 });
        y += h + (strong ? 4 : 0);
      }
      y += gap;
    },
    /**
     * FB-2026-081(a) — "I will have to print the fee plan in this area … that installment plan we
     * have to show on the invoice … this is the down payment, the first installment will come by
     * 12-1, the second installment will come by this date."
     *
     * The enrolment's own schedule, printed. Nothing is computed here — the amounts and the due
     * dates are the fee engine's (payment_plan + installment), and Balance is simply what the row
     * still owes. An enrolment with no plan prints no section at all, so switching it on cannot
     * put an empty heading on an invoice that has no instalments.
     */
    instalments: () => {
      const rows = data.instalments ?? [];
      if (!rows.length) return;
      sectionTitle(cfg.sections.find((s) => s.key === 'instalments')?.title ?? '');
      const CAT: Array<{ label: string; width: number; align: 'left' | 'right' | 'center' }> = [
        { label: '#', width: 7, align: 'center' },
        { label: 'Instalment', width: 33, align: 'left' },
        { label: 'Due Date', width: 18, align: 'left' },
        { label: 'Amount', width: 14, align: 'right' },
        { label: 'Paid', width: 14, align: 'right' },
        { label: 'Balance', width: 14, align: 'right' },
      ];
      const totalW = CAT.reduce((t, c) => t + c.width, 0);
      let cx = M;
      const geo = CAT.map((c) => { const w = (c.width / totalW) * W; const g = { ...c, x: cx, w }; cx += w; return g; });
      const rowH = fs + (cfg.design.spacing === 'compact' ? 8 : 11);
      const PADX = 3;
      const head = () => {
        ensure(rowH * 2);
        p.rect(M, y, W, rowH, mix(accent, 0.86));
        for (const g of geo) {
          p.text(PdfPage.clip(g.label, g.w - PADX * 2, fs - 1, 'Helvetica-Bold'), g.x + PADX, y + rowH / 2 + (fs - 1) / 2.8,
            { size: fs - 1, font: 'Helvetica-Bold', color: INK, align: g.align, width: g.w - PADX * 2 });
        }
        y += rowH;
      };
      head();
      const cells = (r: typeof rows[number]): string[] => {
        const bal = Math.max(0, Number(r.amount_minor) - Number(r.paid_minor));
        return [
          r.seq_no > 0 ? String(r.seq_no) : '-', r.label, r.due_date || '-',
          money(r.amount_minor), r.paid_minor ? money(r.paid_minor) : '-', bal ? money(bal) : '-',
        ];
      };
      rows.forEach((r, i) => {
        if (y + rowH > PH - M - FOOT) { newPage(); head(); }
        if (cfg.design.striped && i % 2 === 1) p.rect(M, y, W, rowH, rgb('#f7f7fb'));
        const vals = cells(r);
        geo.forEach((g, ci) => p.text(PdfPage.clip(vals[ci], g.w - PADX * 2, fs), g.x + PADX, y + rowH / 2 + fs / 2.8,
          { size: fs, color: INK, align: g.align, width: g.w - PADX * 2 }));
        y += rowH;
        if (cfg.design.borders) p.line(M, y, PW - M, y, { color: RULE, width: 0.4 });
      });
      // the plan's own total, so the schedule can be checked against the invoice at a glance
      const tot = rows.reduce((t, r) => t + Number(r.amount_minor), 0);
      const paid = rows.reduce((t, r) => t + Number(r.paid_minor), 0);
      if (y + rowH > PH - M - FOOT) { newPage(); head(); }
      const totals = ['', 'Total', '', money(tot), money(paid), money(Math.max(0, tot - paid))];
      geo.forEach((g, ci) => {
        if (!totals[ci]) return;
        p.text(PdfPage.clip(totals[ci], g.w - PADX * 2, fs, 'Helvetica-Bold'), g.x + PADX, y + rowH / 2 + fs / 2.8,
          { size: fs, font: 'Helvetica-Bold', color: INK, align: g.align, width: g.w - PADX * 2 });
      });
      y += rowH;
      if (cfg.design.borders) { for (const g of geo.slice(1)) p.line(g.x, y - rowH * (rows.length + 1), g.x, y, { color: RULE, width: 0.3 }); }
      y += gap;
    },
    amount_words: () => {
      if (!data.amount_in_words) return;
      ensure(fs * 3.5);
      p.text('Amount in words', M, y + fs, { size: fs - 1, color: MUTED });
      y = p.paragraph(data.amount_in_words, M, y + fs * 2.3, W, { size: fs + 0.5, font: 'Helvetica-Bold', color: INK, leading: fs * 1.4 }) + gap - fs;
      y += fs;
    },
    payment: () => {
      const pairs = cfg.payment_fields.filter((f) => f.visible).map((f) => [f.label, vars[f.key] ?? ''] as [string, string]);
      const hasBank = !!(cfg.footer.bank_details.trim() || cfg.footer.upi_id.trim() || cfg.footer.upi_qr);
      if (!pairs.some(([, v]) => v) && !hasBank) return;
      sectionTitle(cfg.sections.find((s) => s.key === 'payment')?.title ?? '');
      grid(pairs, cfg.page.orientation === 'landscape' ? 5 : 4);
      if (hasBank) {
        const qrSize = cfg.footer.upi_qr ? 78 : 0;
        ensure(Math.max(qrSize, fs * 5) + 6);
        const startY = y;
        if (cfg.footer.upi_qr) drawImg(p, cfg.footer.upi_qr, PW - M - qrSize, y, qrSize, qrSize);
        const tw = W - (qrSize ? qrSize + 14 : 0);
        if (cfg.footer.bank_details.trim()) {
          p.text('Bank account', M, y + fs, { size: fs - 1, font: 'Helvetica-Bold', color: MUTED }); y += fs + 3;
          for (const l of fill(cfg.footer.bank_details).split(/\r?\n/)) { y = p.paragraph(l || ' ', M, y + fs, tw, { size: fs, color: INK, leading: fs * 1.35 }) - fs + 1; }
        }
        if (cfg.footer.upi_id.trim()) { p.text(`UPI: ${cfg.footer.upi_id}`, M, y + fs + 4, { size: fs, font: 'Helvetica-Bold', color: INK }); y += fs + 6; }
        y = Math.max(y, startY + qrSize) + gap;
      }
    },
    custom: () => {
      const rows = cfg.custom_fields.filter((c) => c.visible).map((c) => [c.label, fill(c.value)] as [string, string]);
      if (!rows.some(([, v]) => v)) return;
      sectionTitle(cfg.sections.find((s) => s.key === 'custom')?.title ?? '');
      // FB-2026-094 — a detail may be 300 characters (the Builder's cap). Three to a row, and
      // enough lines under each one that the longest he can type still reaches the page whole.
      grid(rows, 3, 12); y += gap - 4;
    },
    notes_terms: () => {
      para('Notes', data.notes);
      para('Terms & conditions', data.terms || cfg.footer.terms);
      para('Refund policy', cfg.footer.refund_policy);
      para('Payment instructions', cfg.footer.payment_instructions);
    },
    footer: () => {
      const f = cfg.footer;
      const blockH = 92;
      ensure(blockH);
      const sx = PW - M - 180;
      if (f.stamp_img) drawImg(p, f.stamp_img, sx - 110, y, 90, 70);
      if (f.signature_img) drawImg(p, f.signature_img, sx, y + 2, 180, 40, true);
      p.line(sx, y + 48, PW - M, y + 48, { color: RULE });
      p.text(f.signature_label, sx, y + 60, { size: fs - 1, color: MUTED, align: 'right', width: 180 });
      p.text(cfg.branding.institute_name || data.seller.name, sx, y + 72, { size: fs, font: 'Helvetica-Bold', color: INK, align: 'right', width: 180 });
      if (f.accountant_name) p.text(`Accountant: ${f.accountant_name}`, M, y + 60, { size: fs - 1, color: MUTED });
      if (f.thank_you) p.text(fill(f.thank_you), M, y + 74, { size: fs + 0.5, font: 'Helvetica-Bold', color: hex(accent) });
      y += blockH;
    },
  };

  for (const s of cfg.sections) if (s.visible && SECTIONS[s.key]) SECTIONS[s.key]();

  // running footer + watermark on every page
  const gen = `Generated ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}`;
  pages.forEach((pg, i) => {
    const fy = PH - M + 4;
    pg.line(M, fy - 12, PW - M, fy - 12, { color: RULE });
    const left = [fill(cfg.footer.note), cfg.footer.show_generated_at ? gen : ''].filter(Boolean).join('  ·  ');
    if (left) pg.text(PdfPage.clip(left, W - 80, fs - 2), M, fy, { size: fs - 2, color: MUTED });
    if (cfg.footer.show_page_number) pg.text(`Page ${i + 1} of ${pages.length}`, M, fy, { size: fs - 2, color: MUTED, align: 'right', width: W });
    if (data.status === 'draft') pg.text('DRAFT', M, PH / 2, { size: 64, font: 'Helvetica-Bold', color: rgb('#e5e7eb'), align: 'center', width: W });
    else if (data.status === 'cancelled') pg.text('CANCELLED', M, PH / 2, { size: 60, font: 'Helvetica-Bold', color: rgb('#fca5a5'), align: 'center', width: W });
  });
  return buildPdf(pages, { title: meta.title ?? `Fee Invoice ${data.vars.invoice_number ?? ''}`, author: data.org_name || 'Tech Lingua' });
}
