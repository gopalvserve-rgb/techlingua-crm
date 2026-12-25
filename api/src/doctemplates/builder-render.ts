import { PdfPage, buildPdf, rgb, textWidth } from '../pdf/pdf.util';
import { DocType, docTypeDef } from './builder-catalog';
import { DocConfig, fillDocVars } from './builder-config';
import { code39Bars, qrMatrix } from './qr';

/**
 * THE SHARED DOCUMENT RENDERER (client 12 Nov 2026) — one renderer for every builder document,
 * driven entirely by a DocConfig + the record's DocData. Three shapes:
 *   · A4 / Letter documents (receipt, quotation, admission form, marksheet, report card, letters)
 *   · a landscape certificate (centred title, name, wording, signatories, QR)
 *   · a CR80 ID card (85.6 × 54 mm), portrait or landscape (photo, fields, QR / barcode)
 * A template only lays data out; every value comes from the record.
 */

export interface DocData {
  fields: Record<string, string>;
  tables: Record<string, Array<Record<string, string>>>;
  photo?: Buffer | null;
  logo?: Buffer | null;          // the vertical's logo when the template has none
  verify_url?: string | null;    // the QR target
  barcode?: string | null;
  doc_no: string;
  holder: string;
  revoked?: boolean;
}

/**
 * The bytes behind an uploaded image. FB-2026-034(a) (client, 1 Dec 2026) — this used to accept
 * `data:image/jpeg;base64,` ONLY, so his transparent PNG logo was dropped without a word and the
 * vertical's own logo was printed instead. PNG is read too now (the PDF writer decodes it and
 * keeps its transparency); anything else still returns null and the caller falls back.
 */
const imgBytes = (dataUrl: string): Buffer | null => {
  if (!dataUrl) return null;
  const m = /^data:image\/(jpeg|png);base64,/.exec(dataUrl);
  return m ? Buffer.from(dataUrl.slice(m[0].length), 'base64') : null;
};
/**
 * Draw an image FITTED inside a box: its own aspect ratio, centred in the space, never stretched.
 *
 * FB-2026-034(d) (client, 1 Dec 2026) - "here I will put the signature image ... here I will put
 * the signature seal". The signature was drawn into a fixed 110x36 and the seal into a fixed
 * 60x60 SQUARE, both stretched, which is the same thing that made the logo "getting spoiled"
 * in (a). Everything with a box now goes through here.
 */
function fitted(p: PdfPage, bytes: Buffer, x: number, y: number, w: number, h: number, align: 'left' | 'center' | 'right' = 'center'): boolean {
  const nat = PdfPage.measure(bytes);
  const sc = nat ? Math.min(w / nat.width, h / nat.height) : 1;
  const dw = nat ? nat.width * sc : w; const dh = nat ? nat.height * sc : h;
  const dx = align === 'left' ? x : align === 'right' ? x + (w - dw) : x + (w - dw) / 2;
  return p.image(bytes, dx, y + (h - dh) / 2, dw, dh);
}

const MUTED = rgb('#6b7280'); const INK = rgb('#111827'); const RULE = rgb('#d9dbe3'); const SOFT = rgb('#f4f5fb');
const CARD_W = 153.07; const CARD_H = 242.65;   // CR80 in points

function drawQr(p: PdfPage, text: string, x: number, y: number, size: number) {
  let m: boolean[][];
  try { m = qrMatrix(text); } catch { return; }
  const n = m.length + 8;          // + 4-module quiet zone each side
  const cell = size / n;
  p.rect(x, y, size, size, rgb('#ffffff'));
  for (let r = 0; r < m.length; r++) for (let c = 0; c < m.length; c++) {
    if (m[r][c]) p.rect(x + (c + 4) * cell, y + (r + 4) * cell, cell + 0.05, cell + 0.05, INK);
  }
}

function drawBarcode(p: PdfPage, text: string, x: number, y: number, w: number, h: number) {
  const b = code39Bars(text);
  const unit = w / (b.width + 20);
  const x0 = x + unit * 10;
  for (const [bx, bw] of b.bars) p.rect(x0 + bx * unit, y, bw * unit, h, INK);
  p.text(String(text).toUpperCase(), x, y + h + 7, { size: 6, color: MUTED, align: 'center', width: w });
}

/** Visible fields of a group as [label, value] pairs (photo handled separately). */
const pairs = (g: DocConfig['groups'][number], data: DocData): Array<[string, string]> =>
  g.fields.filter((x) => x.visible && x.key !== 'photo').map((x) => [x.label, data.fields[x.key] ?? ''] as [string, string]).filter(([, v]) => String(v).trim() !== '');

export function renderDoc(type: DocType, cfg: DocConfig, data: DocData): Buffer {
  const def = docTypeDef(type)!;
  const pages = cfg.page.size === 'CARD' ? renderCard(cfg, data) : def.module === 'Certificates' && type === 'certificate' ? renderCertificate(cfg, data) : renderSheet(cfg, data);
  return buildPdf(pages, { title: `${cfg.branding.title} ${data.doc_no}`.trim() });
}

/* -------------------------------------------------------------------- A4 */

/**
 * THE HEADER BAND — FB-2026-034(a) (client, 1 Dec 2026): "the logo is getting spoiled … make
 * this a box type so that we can move it forward … adjust the logo properly", and "first fix
 * the header / logo, then I will see it".
 *
 * Three things were wrong and all three are fixed here:
 *  1. the logo was drawn at a HARD-CODED `p.image(logo, M, 12, 50, 50)` — one place, one size,
 *     and STRETCHED into a square, which is what "getting spoiled" looks like on a wide logo.
 *     It now has a BOX (branding.logo_x/y/w/h, dragged and resized in the builder) and is FITTED
 *     inside it with its own aspect ratio, centred, never stretched;
 *  2. the band's height was fixed at 74pt, so a taller logo spilled out of the colour. The band
 *     grows to hold the box;
 *  3. the name / tagline / contact lines were clipped at `PW - x - M - 160` ALWAYS — 160pt
 *     reserved for a title that is only drawn in the band when it is right-aligned. That is the
 *     website being cut off. The strip is reserved only when there is something in it.
 */
function header(p: PdfPage, cfg: DocConfig, data: DocData, M: number, PW: number): number {
  const b = cfg.branding; const bg = rgb(b.header_bg); const fg = rgb(b.header_text);
  const tAlign = b.title_align;
  const logo = (b.show_logo && (imgBytes(b.logo) ?? data.logo)) || null;
  const box = { x: b.logo_x ?? M, y: b.logo_y ?? 12, w: b.logo_w ?? 50, h: b.logo_h ?? 50 };
  const H = Math.max(74, logo ? box.y + box.h + 12 : 0);
  p.rect(0, 0, PW, H, bg);
  let x = M;
  if (logo) {
    const drawn = fitted(p, logo, box.x, box.y, box.w, box.h);
    // the text column starts after the logo only while the logo is on the left of the page
    if (drawn && box.x < PW / 2) x = Math.max(M, box.x + box.w + 10);
  }
  const name = b.institute_name || data.fields.institute_name || '';
  const reserve = tAlign === 'right' ? 160 : 0;       // the title block's strip, when it is used
  const textW = Math.max(60, PW - x - M - reserve);
  p.text(PdfPage.clip(name, textW, 15, 'Helvetica-Bold'), x, 30, { size: 15, font: 'Helvetica-Bold', color: fg });
  if (b.tagline) p.text(PdfPage.clip(b.tagline, textW, 8.5), x, 43, { size: 8.5, color: fg });
  const contact = [b.address || data.fields.institute_address, [b.phone || data.fields.institute_phone, b.email || data.fields.institute_email, b.website].filter(Boolean).join('  ·  ')].filter(Boolean);
  contact.forEach((c, i) => p.text(PdfPage.clip(String(c), textW, 7.5), x, 54 + i * 10, { size: 7.5, color: fg }));
  // title block
  if (tAlign === 'right') p.text(b.title, PW - M - 200, 34, { size: 14, font: 'Helvetica-Bold', color: fg, align: 'right', width: 200 });
  let y = H + 18;
  if (tAlign !== 'right') {
    p.text(b.title, M, y, { size: 15, font: 'Helvetica-Bold', color: rgb(b.accent), align: tAlign === 'center' ? 'center' : 'left', width: PW - M * 2 });
    y += 18;
  }
  if (data.revoked) { p.text('REVOKED — this document is no longer valid', M, y, { size: 10, font: 'Helvetica-Bold', color: rgb('#dc2626') }); y += 16; }
  return y;
}

function renderSheet(cfg: DocConfig, data: DocData): PdfPage[] {
  const land = cfg.page.orientation === 'landscape';
  const [w0, h0] = cfg.page.size === 'Letter' ? [612, 792] : [PdfPage.WIDTH, PdfPage.HEIGHT];
  const PW = land ? h0 : w0; const PH = land ? w0 : h0;
  const M = cfg.page.margin; const W = PW - M * 2; const fs = cfg.design.font_size; const lead = fs * 1.55;
  const accent = rgb(cfg.branding.accent);
  const pages: PdfPage[] = [];
  let p = new PdfPage(PW, PH); pages.push(p);
  let y = header(p, cfg, data, M, PW);
  const ensure = (h: number) => { if (y + h > PH - M - 30) { p = new PdfPage(PW, PH); pages.push(p); y = M; } };
  const groupTitle = (t: string) => {
    if (!cfg.design.group_titles || !t) return;
    ensure(lead * 2); p.text(t.toUpperCase(), M, y, { size: fs - 0.5, font: 'Helvetica-Bold', color: accent }); y += 4;
    p.line(M, y, M + W, y, { color: RULE }); y += lead;
  };
  // photo (top right) when an identity / student group shows it
  const photoOn = cfg.groups.some((g) => g.visible && g.fields.some((x) => x.key === 'photo' && x.visible));
  let photoBottom = 0;
  if (photoOn && data.photo) { if (p.image(data.photo, PW - M - 70, y, 70, 86)) photoBottom = y + 92; }
  const cols = cfg.design.columns;
  for (const g of cfg.groups) {
    if (!g.visible) continue;
    const kv = pairs(g, data);
    if (!kv.length) continue;
    groupTitle(g.title);
    const usable = photoBottom > y ? W - 82 : W;
    const colW = usable / cols;
    for (let i = 0; i < kv.length; i += cols) {
      ensure(lead + 2);
      let rowH = lead;
      for (let c = 0; c < cols && i + c < kv.length; c++) {
        const [k, v] = kv[i + c]; const x = M + c * colW;
        p.text(PdfPage.clip(k, colW * 0.42, fs - 0.5), x, y, { size: fs - 0.5, color: MUTED });
        const endY = p.paragraph(String(v), x + colW * 0.42, y, colW * 0.56, { size: fs, font: 'Helvetica-Bold', color: INK, leading: lead });
        rowH = Math.max(rowH, endY - y);
      }
      y += rowH;
    }
    y += lead * 0.4;
  }
  if (photoBottom > y) y = photoBottom;
  // tables
  for (const t of cfg.tables) {
    const rows = data.tables[t.key] ?? [];
    const cs = t.columns.filter((c) => c.visible);
    if (!t.visible || !rows.length || !cs.length) continue;
    groupTitle(t.title);
    // the first (description) column gets a double share when there are several columns
    const shares = cs.map((_, i) => (i === 0 && cs.length > 2 ? 2 : 1));
    const unit = W / shares.reduce((a, b) => a + b, 0);
    const xs = shares.map((_, i) => M + shares.slice(0, i).reduce((a, b) => a + b, 0) * unit);
    const ws = shares.map((sh) => sh * unit);
    ensure(lead * 2);
    p.rect(M, y - fs, W, lead + 2, SOFT);
    cs.forEach((c, i) => p.text(PdfPage.clip(c.label, ws[i] - 6, fs - 0.5, 'Helvetica-Bold'), xs[i] + 3, y, { size: fs - 0.5, font: 'Helvetica-Bold' }));
    y += lead + 2;
    for (const r of rows) {
      ensure(lead + 2);
      cs.forEach((c, i) => p.text(PdfPage.clip(String(r[c.key] ?? ''), ws[i] - 6, fs), xs[i] + 3, y, { size: fs }));
      if (cfg.design.borders) p.line(M, y + 4, M + W, y + 4, { color: RULE });
      y += lead + 2;
    }
    y += lead * 0.5;
  }
  // body wording
  if (cfg.body.trim()) {
    for (const para of fillDocVars(cfg.body, data.fields).split(/\n{1,}/)) {
      ensure(lead * 2);
      y = p.paragraph(para, M, y, W, { size: fs + 0.5, leading: lead * 1.1 }) + lead * 0.5;
    }
  }
  // custom fields
  const cf = cfg.custom_fields.filter((x) => x.visible);
  if (cf.length) {
    groupTitle('Additional details');
    for (const x of cf) {
      ensure(lead);
      p.text(x.label, M, y, { size: fs - 0.5, color: MUTED });
      y = p.paragraph(fillDocVars(x.value, data.fields), M + W * 0.3, y, W * 0.7, { size: fs, leading: lead });
    }
  }
  if (cfg.partner.show && (cfg.partner.name || cfg.partner.text)) {
    ensure(lead * 3); groupTitle('In association with');
    if (cfg.partner.name) { p.text(cfg.partner.name, M, y, { size: fs, font: 'Helvetica-Bold' }); y += lead; }
    if (cfg.partner.text) y = p.paragraph(cfg.partner.text, M, y, W, { size: fs - 0.5, color: MUTED });
  }
  if (cfg.footer.terms.trim()) {
    ensure(lead * 3); groupTitle('Terms & conditions');
    for (const para of fillDocVars(cfg.footer.terms, data.fields).split(/\n+/)) { ensure(lead); y = p.paragraph(para, M, y, W, { size: fs - 1, color: MUTED, leading: lead * 0.95 }); }
  }
  /* SIGNATURES, SEAL + QR / barcode — FB-2026-034(d). The signature image sits in a box of its
     own height whose BOTTOM edge rests on the signing rule (so a tall signature pushes the band
     down instead of printing over the line), and the seal has a size and a side of its own. Both
     are fitted, never stretched. The defaults (36pt signature, a 60pt seal on the right) print
     exactly where they always have. */
  const sigH = cfg.footer.sig_h;
  const stampW = cfg.footer.stamp_w; const stampH = cfg.footer.stamp_h;
  const stamp = imgBytes(cfg.footer.stamp_img);
  ensure(Math.max(74 + sigH, stamp ? stampH + 40 : 0)); y += 14;
  const sigs = cfg.footer.signatories.filter((s) => s.label || s.name || s.image);
  const qrSize = cfg.footer.show_qr && data.verify_url ? 74 : 0;
  const band = W - (qrSize ? qrSize + 16 : 0);
  const sigW = band / Math.max(1, sigs.length);
  const ruleY = y + sigH + 8;
  sigs.forEach((s, i) => {
    const x = M + i * sigW;
    const img = imgBytes(s.image); if (img) fitted(p, img, x, y, Math.min(140, sigW - 10), sigH, 'left');
    p.line(x, ruleY, x + Math.min(150, sigW - 14), ruleY, { color: INK, width: 0.6 });
    if (s.name) p.text(PdfPage.clip(s.name, sigW - 10, fs), x, ruleY + 12, { size: fs, font: 'Helvetica-Bold' });
    p.text(PdfPage.clip(s.label, sigW - 10, fs - 1), x, ruleY + (s.name ? 23 : 12), { size: fs - 1, color: MUTED });
  });
  let stampBottom = 0;
  if (stamp) {
    const al = cfg.footer.stamp_align;
    const sx = al === 'left' ? M : al === 'center' ? M + (band - stampW) / 2 : M + band - stampW;
    fitted(p, stamp, sx, y - 6, stampW, stampH, al);
    stampBottom = y - 6 + stampH;
  }
  /**
   * FB-2026-088(c) (client, 24 Dec 2026, Template Setup) — "there is a QR code and a bar code …
   * If someone clicks on it, THIS URL SHOULD BE GENERATED. THIS URL SHOULD BE SEEN THERE. Only
   * then it will be able to verify the originality. How to verify this QR code? … the bar code
   * means that the DOCUMENT ID NUMBER WILL BE SHOWN if it is done. So you fix these two."
   *
   * TWO HALVES, AND ONLY ONE WAS MISSING.
   *  · The BARCODE already prints its number: `drawBarcode` captions the bars with the document
   *    id (code 39, uppercased) and always has. Nothing to build — it is answered, not fixed.
   *  · The QR did NOT. It was drawn with the caption "Scan to verify" over an address nobody
   *    could see, so there was no way to check where it points or to verify a receipt without a
   *    phone. The verification address now prints in words under the band.
   * Nothing about either code itself changes.
   */
  if (qrSize) {
    drawQr(p, data.verify_url as string, M + W - qrSize, y - 4, qrSize);
    p.text('Scan to verify', M + W - qrSize, y + qrSize + 4, { size: 6.5, color: MUTED, align: 'center', width: qrSize });
  }
  y = Math.max(ruleY + 40, stampBottom + 8);
  if (qrSize) {
    // the address the QR carries, in words, under the whole band — a QR is not a receipt a
    // person can check, and he cannot verify originality against something he cannot read
    ensure(lead);
    p.text(PdfPage.clip(`Verify this document at: ${data.verify_url}`, W, fs - 1.5), M, y, { size: fs - 1.5, color: MUTED });
    y += lead;
  }
  // drawBarcode already prints the document id under the bars — see the note above
  if (cfg.footer.show_barcode && data.barcode) { ensure(40); drawBarcode(p, data.barcode, M, y, 180, 26); y += 40; }
  if (cfg.footer.disclaimer) { ensure(lead); y = p.paragraph(cfg.footer.disclaimer, M, y, W, { size: fs - 1.5, color: MUTED }); }
  // footer line on every page
  const stamp2 = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  pages.forEach((pg, i) => {
    pg.line(M, PH - M + 4, PW - M, PH - M + 4, { color: RULE });
    const left = [cfg.footer.note, cfg.footer.show_generated_at ? `Generated ${stamp2}` : ''].filter(Boolean).join('  ·  ');
    if (left) pg.text(PdfPage.clip(left, W - 80, 7), M, PH - M + 14, { size: 7, color: MUTED });
    pg.text(`Page ${i + 1} of ${pages.length}`, PW - M - 80, PH - M + 14, { size: 7, color: MUTED, align: 'right', width: 80 });
  });
  return pages;
}

/* ------------------------------------------------------------- certificate */

function renderCertificate(cfg: DocConfig, data: DocData): PdfPage[] {
  const land = cfg.page.orientation === 'landscape';
  const PW = land ? PdfPage.HEIGHT : PdfPage.WIDTH; const PH = land ? PdfPage.WIDTH : PdfPage.HEIGHT;
  const p = new PdfPage(PW, PH);
  const accent = rgb(cfg.branding.accent); const M = cfg.page.margin;
  // double border
  const frame = (o: number, c: string, w: number) => {
    p.line(o, o, PW - o, o, { color: rgb(c), width: w }); p.line(PW - o, o, PW - o, PH - o, { color: rgb(c), width: w });
    p.line(PW - o, PH - o, o, PH - o, { color: rgb(c), width: w }); p.line(o, PH - o, o, o, { color: rgb(c), width: w });
  };
  frame(M * 0.5, cfg.branding.accent, 2.5); frame(M * 0.5 + 6, cfg.branding.accent, 0.6);
  let y = M + 30;
  const logo = (cfg.branding.show_logo && (imgBytes(cfg.branding.logo) ?? data.logo)) || null;
  if (logo) { p.image(logo, PW / 2 - 28, y - 10, 56, 56); y += 56; }
  const name = cfg.branding.institute_name || data.fields.institute_name || '';
  p.text(name, 0, y + 8, { size: 16, font: 'Helvetica-Bold', align: 'center', width: PW, color: INK }); y += 24;
  const contact = [cfg.branding.address || data.fields.institute_address, [cfg.branding.phone || data.fields.institute_phone, cfg.branding.email].filter(Boolean).join('  ·  ')].filter(Boolean).join('  ·  ');
  if (contact) { p.text(PdfPage.clip(contact, PW - M * 3, 8), 0, y, { size: 8, color: MUTED, align: 'center', width: PW }); y += 16; }
  p.text(data.fields.certificate_title || cfg.branding.title, 0, y + 22, { size: 24, font: 'Helvetica-Bold', align: 'center', width: PW, color: accent }); y += 48;
  if (data.revoked) { p.text('REVOKED', 0, y, { size: 14, font: 'Helvetica-Bold', color: rgb('#dc2626'), align: 'center', width: PW }); y += 18; }
  p.text('This is to certify that', 0, y, { size: 11, color: MUTED, align: 'center', width: PW }); y += 30;
  p.text(data.fields.student_name || data.holder, 0, y, { size: 26, font: 'Helvetica-Bold', align: 'center', width: PW, color: INK });
  const nw = Math.min(PW - M * 4, textWidth(data.fields.student_name || data.holder, 26, 'Helvetica-Bold') + 60);
  p.line((PW - nw) / 2, y + 8, (PW + nw) / 2, y + 8, { color: accent, width: 0.8 }); y += 30;
  const body = fillDocVars(cfg.body, data.fields).replace(/^This is to certify that \S.*? has /i, 'has ');
  for (const para of body.split(/\n+/)) {
    const tw = PW - M * 5;
    const lines = wrap(para, tw, 12);
    for (const ln of lines) { p.text(ln, 0, y, { size: 12, align: 'center', width: PW }); y += 17; }
  }
  // detail line (visible fields of the certificate / course groups)
  const det = cfg.groups.filter((g) => g.visible && g.key !== 'student').flatMap((g) => pairs(g, data)).map(([k, v]) => `${k}: ${v}`);
  if (det.length) { y += 6; for (const ln of wrap(det.join('  ·  '), PW - M * 4, 9)) { p.text(ln, 0, y, { size: 9, color: MUTED, align: 'center', width: PW }); y += 13; } }
  if (cfg.partner.show && (cfg.partner.name || cfg.partner.text)) {
    y += 4; p.text(`In association with ${cfg.partner.name}`.trim(), 0, y, { size: 9, font: 'Helvetica-Bold', align: 'center', width: PW }); y += 12;
    if (cfg.partner.text) for (const ln of wrap(cfg.partner.text, PW - M * 5, 8)) { p.text(ln, 0, y, { size: 8, color: MUTED, align: 'center', width: PW }); y += 11; }
  }
  // signatories along the bottom, QR bottom-right
  const sigs = cfg.footer.signatories.filter((s) => s.label || s.name || s.image);
  const by = PH - M - 70;
  const qr = cfg.footer.show_qr && data.verify_url ? 70 : 0;
  const span = PW - M * 3 - (qr ? qr + 20 : 0);
  sigs.forEach((s, i) => {
    const cx = M * 1.5 + (span / sigs.length) * (i + 0.5);
    const img = imgBytes(s.image); if (img) fitted(p, img, cx - 50, by - 2 - cfg.footer.sig_h, 100, cfg.footer.sig_h);
    p.line(cx - 70, by, cx + 70, by, { color: INK, width: 0.6 });
    if (s.name) p.text(s.name, cx - 90, by + 12, { size: 9, font: 'Helvetica-Bold', align: 'center', width: 180 });
    p.text(s.label, cx - 90, by + (s.name ? 23 : 12), { size: 8, color: MUTED, align: 'center', width: 180 });
  });
  const stamp = imgBytes(cfg.footer.stamp_img);
  if (stamp) fitted(p, stamp, PW / 2 - cfg.footer.stamp_w / 2, by - 50, cfg.footer.stamp_w, cfg.footer.stamp_h);
  if (qr) { drawQr(p, data.verify_url as string, PW - M * 1.5 - qr, by - 40, qr); p.text('Scan to verify', PW - M * 1.5 - qr, by + 34, { size: 6.5, color: MUTED, align: 'center', width: qr }); }
  if (cfg.footer.disclaimer) p.text(PdfPage.clip(cfg.footer.disclaimer, PW - M * 4, 7), 0, PH - M * 0.5 - 14, { size: 7, color: MUTED, align: 'center', width: PW });
  return [p];
}

function wrap(s: string, width: number, size: number): string[] {
  const words = String(s).split(/\s+/).filter(Boolean); const out: string[] = []; let line = '';
  for (const w of words) {
    const nx = line ? `${line} ${w}` : w;
    if (textWidth(nx, size) > width && line) { out.push(line); line = w; } else line = nx;
  }
  if (line) out.push(line);
  return out;
}

/* -------------------------------------------------------------------- card */

function renderCard(cfg: DocConfig, data: DocData): PdfPage[] {
  const land = cfg.page.orientation === 'landscape';
  const PW = land ? CARD_H : CARD_W; const PH = land ? CARD_W : CARD_H;
  const p = new PdfPage(PW, PH);
  const M = cfg.page.margin; const fs = cfg.design.font_size; const fg = rgb(cfg.branding.header_text);
  const H = land ? 30 : 38;
  p.rect(0, 0, PW, H, rgb(cfg.branding.header_bg));
  const logo = (cfg.branding.show_logo && (imgBytes(cfg.branding.logo) ?? data.logo)) || null;
  let tx = M;
  if (logo && p.image(logo, M, 5, H - 10, H - 10)) tx = M + H - 4;
  const name = cfg.branding.institute_name || data.fields.institute_name || '';
  p.text(PdfPage.clip(name, PW - tx - M, 8, 'Helvetica-Bold'), tx, 15, { size: 8, font: 'Helvetica-Bold', color: fg });
  p.text(PdfPage.clip(cfg.branding.title, PW - tx - M, 5.5), tx, 24, { size: 5.5, color: fg });
  let y = H + 8;
  const photoOn = cfg.groups.some((g) => g.visible && g.fields.some((x) => x.key === 'photo' && x.visible));
  const pw = land ? 50 : 50; const ph = land ? 62 : 60;
  const px = land ? M : (PW - pw) / 2;
  if (photoOn) {
    if (!(data.photo && p.image(data.photo, px, y, pw, ph))) {
      p.rect(px, y, pw, ph, SOFT);
      const ini = String(data.holder || '?').split(/\s+/).map((s) => s[0] ?? '').join('').slice(0, 2).toUpperCase();
      p.text(ini, px, y + ph / 2 + 5, { size: 16, font: 'Helvetica-Bold', color: MUTED, align: 'center', width: pw });
    }
  }
  let fx = M; let fw = PW - M * 2;
  if (land && photoOn) { fx = M + pw + 8; fw = PW - fx - M; } else if (photoOn) y += ph + fs + 8;
  const all = cfg.groups.filter((g) => g.visible).flatMap((g) => pairs(g, data));
  const nameIdx = all.findIndex(([k]) => /name/i.test(k));
  if (nameIdx >= 0) {
    p.text(PdfPage.clip(all[nameIdx][1], fw, fs + 2.5, 'Helvetica-Bold'), fx, y, { size: fs + 2.5, font: 'Helvetica-Bold', color: INK, align: land ? 'left' : 'center', width: fw });
    y += fs + 6; all.splice(nameIdx, 1);
  }
  const qr = cfg.footer.show_qr && data.verify_url ? (land ? 40 : 42) : 0;
  const barH = cfg.footer.show_barcode && data.barcode ? 18 : 0;
  const qrTop = PH - M - barH - qr;
  const sigY = PH - M - (barH ? barH + 8 : 8);
  // fields run down the card; beside the QR they narrow instead of stopping, and they end above the signature
  for (const [k, v] of all) {
    if (y > sigY - 18) break;
    const w = qr && y + 2 > qrTop ? fw - qr - 6 : fw;
    p.text(PdfPage.clip(k, fw * 0.38, fs - 1), fx, y, { size: fs - 1, color: MUTED });
    p.text(PdfPage.clip(v, w - fw * 0.4 - 2, fs, 'Helvetica-Bold'), fx + fw * 0.4, y, { size: fs, font: 'Helvetica-Bold', color: INK });
    y += fs + 3;
  }
  const sig = cfg.footer.signatories[0];
  if (qr) drawQr(p, data.verify_url as string, PW - M - qr, qrTop, qr);
  if (sig) {
    const sy = sigY;
    const img = imgBytes(sig.image); if (img) fitted(p, img, M, sy - 20, 54, 16, 'left');
    p.line(M, sy, M + 60, sy, { color: INK, width: 0.4 });
    p.text(PdfPage.clip(sig.label, 70, 5), M, sy + 6, { size: 5, color: MUTED });
  }
  if (cfg.footer.show_barcode && data.barcode) drawBarcode(p, data.barcode, M, PH - M - 16, PW - M * 2, 10);
  if (data.revoked) p.text('REVOKED', 0, PH / 2, { size: 18, font: 'Helvetica-Bold', color: rgb('#dc2626'), align: 'center', width: PW });
  return [p];
}
