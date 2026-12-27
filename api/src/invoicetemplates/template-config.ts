/**
 * FEE INVOICE TEMPLATE — the design a Super Admin builds (client 5 Nov 2026). Pure data: what
 * shows, in what order, labelled how, coloured how. Every amount comes from the invoice / fee
 * engine (template-data.ts); a template never computes money.
 *
 * `sanitizeConfig` is the ONLY way a config enters the database or the renderer: unknown keys are
 * dropped, lists are rebuilt from the catalogue (so a field can be reordered or hidden, never
 * invented), strings are length-capped, colours validated, images limited to JPEG data URLs.
 */

export type SectionKey =
  | 'header' | 'invoice_info' | 'student_info' | 'fee_table' | 'summary' | 'instalments'
  | 'amount_words' | 'payment' | 'custom' | 'notes_terms' | 'footer';

export const SECTION_CATALOG: Array<{ key: SectionKey; label: string }> = [
  { key: 'header', label: 'Branding & header' },
  { key: 'invoice_info', label: 'Invoice information' },
  { key: 'student_info', label: 'Student information' },
  { key: 'fee_table', label: 'Fee breakdown table' },
  { key: 'summary', label: 'Calculation summary' },
  /**
   * FB-2026-081(a) (client, 18 Dec 2026, Administration › Fee Invoice Builder): "I will have to
   * print the fee plan in this area … that installment plan we have to show on the invoice …
   * this is the down payment, the first installment will come by 12-1, the second installment
   * will come by this date." The schedule already exists on the enrolment (payment_plan +
   * installment); this prints it. OFF by default, so no invoice already issued changes until he
   * switches it on, and it can be dragged anywhere like every other section.
   */
  { key: 'instalments', label: 'Instalment plan' },
  { key: 'amount_words', label: 'Amount in words' },
  { key: 'payment', label: 'Payment details' },
  { key: 'custom', label: 'Additional details (custom fields)' },
  { key: 'notes_terms', label: 'Terms, refund policy & instructions' },
  { key: 'footer', label: 'Signature, stamp & footer' },
];

export interface FieldDef { key: string; label: string; visible: boolean }

/** B. Invoice information — {{variable}} names follow the client's list. */
export const INVOICE_FIELDS: FieldDef[] = [
  { key: 'invoice_number', label: 'Invoice No.', visible: true },
  { key: 'invoice_date', label: 'Invoice Date', visible: true },
  { key: 'due_date', label: 'Due Date', visible: true },
  { key: 'financial_year', label: 'Financial Year', visible: true },
  { key: 'invoice_status', label: 'Invoice Status', visible: false },
  { key: 'payment_status', label: 'Payment Status', visible: true },
  { key: 'place_of_supply', label: 'Place of Supply', visible: true },
  { key: 'supply_type', label: 'Supply', visible: false },
  { key: 'reverse_charge', label: 'Reverse Charge', visible: false },
];

/** C. Student information */
export const STUDENT_FIELDS: FieldDef[] = [
  { key: 'student_name', label: 'Student Name', visible: true },
  { key: 'student_id', label: 'Student ID', visible: true },
  { key: 'admission_number', label: 'Admission No.', visible: true },
  { key: 'father_name', label: 'Father / Guardian', visible: false },
  { key: 'student_mobile', label: 'Mobile', visible: true },
  { key: 'student_email', label: 'Email', visible: true },
  { key: 'student_address', label: 'Address', visible: false },
  { key: 'student_gstin', label: 'GSTIN', visible: true },
  { key: 'branch_name', label: 'Branch', visible: false },
  { key: 'vertical_name', label: 'Vertical', visible: false },
  { key: 'course_name', label: 'Course', visible: true },
  { key: 'level_name', label: 'Course Level', visible: false },
];

/** F. Payment details (latest payment on the enrolment) */
export const PAYMENT_FIELDS: FieldDef[] = [
  { key: 'payment_mode', label: 'Payment Mode', visible: true },
  { key: 'transaction_id', label: 'Transaction ID', visible: true },
  { key: 'payment_date', label: 'Payment Date', visible: true },
  { key: 'bank_name', label: 'Bank Name', visible: false },
  { key: 'reference_number', label: 'Reference No.', visible: false },
  { key: 'utr_number', label: 'UTR No.', visible: false },
  { key: 'payment_gateway', label: 'Payment Gateway', visible: false },
  { key: 'received_by', label: 'Received By', visible: true },
];

/** D. Fee breakdown columns. `width` is a share of the table width. CGST/SGST/IGST are
 *  conditional: shown only for the supply type that charges them. */
export type ColKey = 'sno' | 'description' | 'course' | 'fee_type' | 'hsn_sac' | 'qty' | 'course_fee'
  | 'discount' | 'taxable' | 'tax_rate' | 'cgst' | 'sgst' | 'igst' | 'total';
export const COLUMN_CATALOG: Array<FieldDef & { key: ColKey; width: number; align: 'left' | 'right' | 'center' }> = [
  { key: 'sno', label: 'S. No.', visible: true, width: 6.5, align: 'center' },
  { key: 'description', label: 'Fee Description', visible: true, width: 26, align: 'left' },
  { key: 'course', label: 'Course / Program', visible: false, width: 16, align: 'left' },
  { key: 'fee_type', label: 'Fee Type', visible: false, width: 10, align: 'left' },
  { key: 'hsn_sac', label: 'HSN/SAC', visible: true, width: 9, align: 'left' },
  { key: 'qty', label: 'Qty', visible: true, width: 5, align: 'right' },
  { key: 'course_fee', label: 'Rate', visible: true, width: 11, align: 'right' },
  { key: 'discount', label: 'Discount', visible: false, width: 10, align: 'right' },
  { key: 'taxable', label: 'Taxable', visible: true, width: 11, align: 'right' },
  { key: 'tax_rate', label: 'GST %', visible: true, width: 7.5, align: 'right' },
  { key: 'cgst', label: 'CGST', visible: true, width: 9, align: 'right' },
  { key: 'sgst', label: 'SGST', visible: true, width: 9, align: 'right' },
  { key: 'igst', label: 'IGST', visible: true, width: 9, align: 'right' },
  { key: 'total', label: 'Amount', visible: true, width: 12, align: 'right' },
];

/** E. Calculation summary — every value from the fee engine. */
export type SumKey = 'subtotal' | 'registration_fee' | 'admission_fee' | 'course_fee' | 'exam_fee' | 'additional_charges'
  | 'discount' | 'coupon_discount' | 'taxable' | 'cgst' | 'sgst' | 'igst' | 'round_off' | 'grand_total'
  | 'amount_paid' | 'previous_balance' | 'outstanding' | 'down_payment';
export const SUMMARY_CATALOG: Array<FieldDef & { key: SumKey }> = [
  { key: 'subtotal', label: 'Subtotal', visible: true },
  { key: 'registration_fee', label: 'Registration Fee', visible: false },
  { key: 'admission_fee', label: 'Admission Fee', visible: false },
  { key: 'course_fee', label: 'Course Fee', visible: false },
  /**
   * FB-2026-084(c) (Md Alam, 20 Dec 2026, Administration › Fee Invoice Builder): "this is the
   * calculation summary … the course fee has come here … the exam fee is not coming, the exam fee
   * is not working, the exam fee has already been put in … the exam fee SHOULD come."
   *
   * The exam fee is a line of its own on every invoice raised from an enrolment that carries one
   * (invoice.service.ts), but the summary had no row for it — he had renamed "Additional Charges"
   * to "Exam Fee" and switched it on, and that key is one the renderer never had a value for, so
   * his row was silently skipped. It is a row in its own right now, ON by default (and, like every
   * other summary row, not printed at all on an invoice that has no exam fee).
   */
  { key: 'exam_fee', label: 'Exam Fee', visible: true },
  { key: 'additional_charges', label: 'Additional Charges', visible: false },
  { key: 'discount', label: 'Discount', visible: true },
  { key: 'coupon_discount', label: 'Coupon Discount', visible: false },
  { key: 'taxable', label: 'Taxable Amount', visible: true },
  { key: 'cgst', label: 'CGST', visible: true },
  { key: 'sgst', label: 'SGST', visible: true },
  { key: 'igst', label: 'IGST', visible: true },
  { key: 'round_off', label: 'Round Off', visible: true },
  { key: 'grand_total', label: 'Grand Total', visible: true },
  { key: 'amount_paid', label: 'Amount Paid', visible: true },
  { key: 'previous_balance', label: 'Previous Balance', visible: false },
  { key: 'outstanding', label: 'Outstanding Balance', visible: true },
  { key: 'down_payment', label: 'Down Payment', visible: false },
];

export interface InvoiceTemplateConfig {
  v: 1;
  layout: 'professional' | 'minimal' | 'detailed';
  page: { size: 'A4' | 'Letter'; orientation: 'portrait' | 'landscape'; margin: number };
  branding: {
    institute_name: string; tagline: string; title: string; show_logo: boolean; logo: string;
    branch_name: boolean; address: string; phone: string; email: string; website: string; gstin: string;
    header_bg: string; header_text: string; accent: string; title_align: 'left' | 'right' | 'center';
    /** FB-2026-079: where the institute block (logo, name, address) sits across the header. */
    institute_align: 'left' | 'right' | 'center';
    /**
     * FB-2026-081 (client, 18 Dec 2026): "the size of the logo - you have given the option to
     * increase or decrease [on the fee receipt], you have to put that option, because the size of
     * the logo is very small". The invoice logo was fitted into a hard-coded 110 x 52 box. It now
     * has a box of its own, in points, like the receipt's (doctemplates logo_w / logo_h). The
     * image is FITTED inside it, never stretched, and the defaults ARE the old numbers, so an
     * existing template prints exactly as it printed before.
     */
    logo_w: number; logo_h: number;
  };
  sections: Array<{ key: SectionKey; visible: boolean; title: string }>;
  invoice_fields: FieldDef[];
  student_fields: FieldDef[];
  payment_fields: FieldDef[];
  columns: Array<FieldDef & { key: ColKey }>;
  extra_rows: Array<{ description: string; amount: string }>;
  summary: Array<FieldDef & { key: SumKey }>;
  custom_fields: Array<{ label: string; value: string; visible: boolean }>;
  footer: {
    terms: string; refund_policy: string; payment_instructions: string; bank_details: string;
    upi_qr: string; upi_id: string; signature_label: string; signature_img: string; stamp_img: string;
    accountant_name: string; thank_you: string; show_generated_at: boolean; show_page_number: boolean; note: string;
  };
  design: { font_size: number; spacing: 'compact' | 'normal' | 'relaxed'; borders: boolean; striped: boolean; rounded_header: boolean };
}

const fieldsCopy = (f: FieldDef[]) => f.map((x) => ({ ...x }));

export function defaultConfig(layout: InvoiceTemplateConfig['layout'] = 'professional'): InvoiceTemplateConfig {
  const minimal = layout === 'minimal';
  const detailed = layout === 'detailed';
  return {
    v: 1, layout,
    page: { size: 'A4', orientation: 'portrait', margin: 36 },
    branding: {
      institute_name: '', tagline: '', title: 'TAX INVOICE', show_logo: true, logo: '',
      branch_name: true, address: '', phone: '', email: '', website: '', gstin: '',
      header_bg: minimal ? '#ffffff' : '#4f46e5', header_text: minimal ? '#111827' : '#ffffff', accent: '#4f46e5',
      title_align: 'right', institute_align: 'left', logo_w: 110, logo_h: 52,
    },
    sections: SECTION_CATALOG.map((s) => ({
      key: s.key, title: s.key === 'fee_table' ? 'Fee Details' : s.key === 'payment' ? 'Payment Details'
        : s.key === 'student_info' ? 'Billed To' : s.key === 'custom' ? 'Additional Details'
          : s.key === 'instalments' ? 'Instalment Plan' : '',
      // FB-2026-081(a) — the instalment plan arrives OFF: an invoice already issued prints
      // exactly as it printed before until he switches it on.
      visible: s.key === 'custom' || s.key === 'instalments' ? false : s.key === 'payment' ? !minimal : true,
    })),
    invoice_fields: fieldsCopy(INVOICE_FIELDS).map((f) => (detailed ? { ...f, visible: true } : f)),
    student_fields: fieldsCopy(STUDENT_FIELDS).map((f) => (detailed ? { ...f, visible: true } : f)),
    payment_fields: fieldsCopy(PAYMENT_FIELDS),
    columns: COLUMN_CATALOG.map(({ key, label, visible }) => ({ key, label, visible: minimal ? ['sno', 'description', 'qty', 'total'].includes(key) : detailed ? true : visible })),
    extra_rows: [],
    summary: SUMMARY_CATALOG.map(({ key, label, visible }) => ({ key, label, visible })),
    custom_fields: [],
    footer: {
      terms: 'Fees once paid are non-refundable except as per the refund policy.',
      refund_policy: '', payment_instructions: '', bank_details: '', upi_qr: '', upi_id: '',
      signature_label: 'Authorised Signatory', signature_img: '', stamp_img: '', accountant_name: '',
      thank_you: 'Thank you for choosing us.', show_generated_at: true, show_page_number: true, note: '',
    },
    design: { font_size: 9, spacing: detailed ? 'compact' : 'normal', borders: !minimal, striped: !minimal, rounded_header: false },
  };
}

/* ------------------------------------------------------------------ sanitise */

const str = (v: unknown, max: number, dflt = ''): string => (typeof v === 'string' ? v.slice(0, max) : dflt);
const bool = (v: unknown, dflt: boolean): boolean => (typeof v === 'boolean' ? v : dflt);
const color = (v: unknown, dflt: string): string => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : dflt);
const oneOf = <T extends string>(v: unknown, opts: readonly T[], dflt: T): T => (opts.includes(v as T) ? (v as T) : dflt);
const num = (v: unknown, min: number, max: number, dflt: number): number => {
  const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt;
};
/**
 * A JPEG or PNG data URL, at most ~600 KB. PNG joins JPEG for FB-2026-034(a): a logo with
 * transparency was silently stored as an empty string here, so the upload looked like it had
 * worked and the document kept printing the old logo.
 */
export const MAX_IMAGE_CHARS = 820_000;
const image = (v: unknown): string => {
  if (typeof v !== 'string' || v.length > MAX_IMAGE_CHARS) return '';
  const m = /^data:image\/(jpeg|png);base64,/.exec(v);
  return m && /^[A-Za-z0-9+/=]+$/.test(v.slice(m[0].length)) ? v : '';
};

/** Rebuild an ordered list from the catalogue: keep the saved order / labels / visibility for
 *  known keys, append any catalogue entry the saved list lacks, drop unknown keys. */
function ordered<T extends FieldDef>(saved: unknown, catalog: T[]): T[] {
  const byKey = new Map(catalog.map((c) => [c.key, c]));
  const out: T[] = [];
  const seen = new Set<string>();
  for (const s of Array.isArray(saved) ? saved : []) {
    const k = String((s as any)?.key ?? '');
    const base = byKey.get(k);
    if (!base || seen.has(k)) continue;
    seen.add(k);
    out.push({ ...base, label: str((s as any).label, 60, base.label) || base.label, visible: bool((s as any).visible, base.visible) });
  }
  for (const c of catalog) if (!seen.has(c.key)) out.push({ ...c });
  return out;
}

/**
 * FB-2026-084(c) — every fee-invoice template on the system was saved before "Exam Fee" existed,
 * so `ordered` appends it, and it would print at the very bottom of a summary the Super Admin has
 * already arranged (below Down Payment). A row the catalogue has just gained goes where the
 * catalogue puts it: directly under Course Fee. Once the template is saved again its own order is
 * what counts, and this does nothing.
 */
function seatNewSummaryRow(summary: Array<FieldDef & { key: SumKey }>, saved: unknown): Array<FieldDef & { key: SumKey }> {
  const wasSaved = (Array.isArray(saved) ? saved : []).some((s: any) => s?.key === 'exam_fee');
  const from = summary.findIndex((s) => s.key === 'exam_fee');
  const after = summary.findIndex((s) => s.key === 'course_fee');
  if (wasSaved || from < 0 || after < 0 || from === after + 1) return summary;
  const row = summary[from];
  const rest = summary.filter((_, i) => i !== from);
  const at = rest.findIndex((s) => s.key === 'course_fee') + 1;
  return [...rest.slice(0, at), row, ...rest.slice(at)];
}

/**
 * FB-2026-081(a) — the same trap `seatNewSummaryRow` fixes, one level up: every template on the
 * system was saved before 'instalments' existed, so `ordered` appends the new SECTION and it
 * would print AFTER the signature and the footer. A section the catalogue has just gained goes
 * where the catalogue puts it — directly after the calculation summary. Once the Super Admin
 * saves the template (or drags the section) his own order is what counts, and this does nothing.
 */
function seatNewSection<T extends { key: SectionKey }>(sections: T[], saved: unknown): T[] {
  const wasSaved = (Array.isArray(saved) ? saved : []).some((s: any) => s?.key === 'instalments');
  const from = sections.findIndex((s) => s.key === 'instalments');
  const after = sections.findIndex((s) => s.key === 'summary');
  if (wasSaved || from < 0 || after < 0 || from === after + 1) return sections;
  const row = sections[from];
  const rest = sections.filter((_, i) => i !== from);
  const at = rest.findIndex((s) => s.key === 'summary') + 1;
  return [...rest.slice(0, at), row, ...rest.slice(at)];
}

export function sanitizeConfig(raw: unknown): InvoiceTemplateConfig {
  const r: any = raw && typeof raw === 'object' ? raw : {};
  const layout = oneOf(r.layout, ['professional', 'minimal', 'detailed'] as const, 'professional');
  const d = defaultConfig(layout);
  const b = r.branding ?? {}; const f = r.footer ?? {}; const g = r.design ?? {}; const p = r.page ?? {};
  const secCat = SECTION_CATALOG.map((s) => ({ key: s.key, label: s.key, visible: true })) as FieldDef[];
  const savedSections = Array.isArray(r.sections) ? r.sections : d.sections;
  const sections = seatNewSection(
    ordered(savedSections.map((s: any) => ({ key: s?.key, label: 'x', visible: s?.visible })), secCat)
      .map((s) => {
        const saved = (savedSections as any[]).find((x) => x?.key === s.key);
        const dflt = d.sections.find((x) => x.key === s.key)!;
        return { key: s.key as SectionKey, visible: saved ? bool(saved.visible, dflt.visible) : dflt.visible, title: str(saved?.title, 60, dflt.title) };
      }),
    Array.isArray(r.sections) ? r.sections : null);
  return {
    v: 1, layout,
    page: {
      size: oneOf(p.size, ['A4', 'Letter'] as const, 'A4'),
      orientation: oneOf(p.orientation, ['portrait', 'landscape'] as const, 'portrait'),
      margin: num(p.margin, 18, 72, d.page.margin),
    },
    branding: {
      institute_name: str(b.institute_name, 120), tagline: str(b.tagline, 160), title: str(b.title, 40, d.branding.title) || d.branding.title,
      show_logo: bool(b.show_logo, true), logo: image(b.logo), branch_name: bool(b.branch_name, true),
      address: str(b.address, 300), phone: str(b.phone, 60), email: str(b.email, 120), website: str(b.website, 120), gstin: str(b.gstin, 20),
      header_bg: color(b.header_bg, d.branding.header_bg), header_text: color(b.header_text, d.branding.header_text),
      accent: color(b.accent, d.branding.accent), title_align: oneOf(b.title_align, ['left', 'right', 'center'] as const, 'right'),
      institute_align: oneOf(b.institute_align, ['left', 'right', 'center'] as const, 'left'),
      // FB-2026-081 - clamped to something that still fits in a header band
      logo_w: num(b.logo_w, 30, 320, d.branding.logo_w), logo_h: num(b.logo_h, 18, 140, d.branding.logo_h),
    },
    sections,
    invoice_fields: ordered(r.invoice_fields, INVOICE_FIELDS),
    student_fields: ordered(r.student_fields, STUDENT_FIELDS),
    payment_fields: ordered(r.payment_fields, PAYMENT_FIELDS),
    columns: ordered(r.columns, COLUMN_CATALOG.map(({ key, label, visible }) => ({ key, label, visible }))) as InvoiceTemplateConfig['columns'],
    extra_rows: (Array.isArray(r.extra_rows) ? r.extra_rows : []).slice(0, 10)
      .map((x: any) => ({ description: str(x?.description, 120), amount: str(x?.amount, 20).replace(/[^0-9.]/g, '') }))
      .filter((x: { description: string }) => x.description.trim()),
    summary: seatNewSummaryRow(ordered(r.summary, SUMMARY_CATALOG.map(({ key, label, visible }) => ({ key, label, visible }))) as InvoiceTemplateConfig['summary'], r.summary),
    custom_fields: (Array.isArray(r.custom_fields) ? r.custom_fields : []).slice(0, 20)
      .map((x: any) => ({ label: str(x?.label, 60), value: str(x?.value, 300), visible: bool(x?.visible, true) }))
      .filter((x: { label: string }) => x.label.trim()),
    footer: {
      terms: str(f.terms, 2000, d.footer.terms), refund_policy: str(f.refund_policy, 2000), payment_instructions: str(f.payment_instructions, 1000),
      bank_details: str(f.bank_details, 600), upi_qr: image(f.upi_qr), upi_id: str(f.upi_id, 80),
      signature_label: str(f.signature_label, 60, d.footer.signature_label), signature_img: image(f.signature_img), stamp_img: image(f.stamp_img),
      accountant_name: str(f.accountant_name, 80), thank_you: str(f.thank_you, 200, d.footer.thank_you),
      show_generated_at: bool(f.show_generated_at, true), show_page_number: bool(f.show_page_number, true), note: str(f.note, 400),
    },
    design: {
      font_size: num(g.font_size, 7, 12, 9), spacing: oneOf(g.spacing, ['compact', 'normal', 'relaxed'] as const, d.design.spacing),
      borders: bool(g.borders, d.design.borders), striped: bool(g.striped, d.design.striped), rounded_header: bool(g.rounded_header, false),
    },
  };
}

/** {{variable}} substitution for custom text (custom fields, terms, notes, thank-you). */
export function fillVars(text: string, vars: Record<string, string>): string {
  return String(text ?? '').replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (m, k) => (k in vars ? vars[k] : m));
}

/* ------------------------------------------------------------------------------------------ */
/*  FB-2026-089 (b) — per-invoice values for the Additional Details custom fields              */
/* ------------------------------------------------------------------------------------------ */

/**
 * The client, 25 Dec 2026: "suppose we have given an additional field in invoices. At the time
 * of creation, we have to put something in that additional field … there is a commitment with
 * that client or some services or whatever. We need to write something in the additional field."
 *
 * A template's custom field carries a FIXED value — the same words on every invoice it prints.
 * These two helpers let ONE invoice carry its own: what is typed in the Create Invoice window is
 * stored on the invoice (`gst_invoice.custom_values`, migration 151) and printed in place of the
 * template's value for the field with that label.
 */

/** What the Create Invoice window should offer: the template's custom fields, label and default. */
export function customFieldPrompts(cfg: InvoiceTemplateConfig | null): Array<{ label: string; value: string }> {
  return (cfg?.custom_fields ?? []).map((c) => ({ label: c.label, value: c.value }));
}

/** The same caps the Invoice Builder puts on a template's own custom fields. */
export const CUSTOM_VALUE_MAX = 300;
export const CUSTOM_LABEL_MAX = 60;
export const CUSTOM_VALUES_MAX = 20;

/**
 * Clean what the window sent before it is stored: a `{ label: value }` object, values
 * length-capped the same way the template's own are, and blanks dropped. Returns null when
 * nothing usable was typed, so the column stays NULL and the template's values print.
 *
 * **FB-2026-089 re-opened, 26 Dec 2026 — "not able to type any details, commitment, anything in
 * this box."** The first cut only kept labels the template already defined, so a design with no
 * custom fields gave him nothing to type into — and both of his live designs have none. (He had
 * just switched the "Additional details" SECTION on in Page Setup, which is a different thing
 * from defining a field, and our own answer sent him to the wrong place for it.) A detail he
 * types on one invoice is now kept whether or not the design names it, which is what he asked
 * for from the start: "there is a commitment with that client or some services or whatever. We
 * need to write something in the additional field."
 *
 * The caps are the Builder's own, so nothing can be typed here that could not be configured
 * there: at most 20 details, a 60-character label, a 300-character value.
 */
export function sanitizeCustomValues(cfg: InvoiceTemplateConfig | null, raw: unknown): Record<string, string> | null {
  const pairs: Array<[string, unknown]> = Array.isArray(raw)
    ? (raw as any[]).map((x) => [String(x?.label ?? ''), x?.value])
    : (raw && typeof raw === 'object' ? Object.entries(raw as Record<string, unknown>) : []);
  const out: Record<string, string> = {};
  for (const [label, value] of pairs) {
    const l = String(label ?? '').trim().slice(0, CUSTOM_LABEL_MAX).trim();
    const v = String(value ?? '').slice(0, CUSTOM_VALUE_MAX).trim();
    // a value with no label has nowhere to print; a label with no value is nothing to print
    if (!l || !v) continue;
    if (!(l in out) && Object.keys(out).length >= CUSTOM_VALUES_MAX) continue;
    out[l] = v;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * The config an invoice PRINTS with: the template, with each custom field that the invoice
 * carries a typed value for replaced by that value — and made visible, because a value typed on
 * purpose must appear even if the field is switched off in the design. The Additional Details
 * section itself is shown when anything is going to print in it. The input config is never
 * mutated (a published template version is shared by every invoice that cites it).
 */
export function withCustomValues(
  cfg: InvoiceTemplateConfig, values: Record<string, string> | null | undefined,
): InvoiceTemplateConfig {
  const v = values && typeof values === 'object' ? values : null;
  if (!v || !Object.keys(v).length) return cfg;
  const custom_fields = cfg.custom_fields.map((c) => (
    c.label in v && String(v[c.label]).trim() ? { ...c, value: String(v[c.label]), visible: true } : { ...c }
  ));
  // FB-2026-089 (re-opened) — a detail he typed under a label the design does not define is
  // still his detail: it is appended rather than dropped, or the invoice would quietly print
  // less than the window showed him. Order: the design's own fields first, then his, as typed.
  const named = new Set(cfg.custom_fields.map((c) => c.label));
  for (const [label, value] of Object.entries(v)) {
    if (named.has(label) || !String(value ?? '').trim()) continue;
    custom_fields.push({ label, value: String(value), visible: true });
  }
  const anyVisible = custom_fields.some((c) => c.visible && c.value);
  const sections = cfg.sections.map((s) => (s.key === 'custom' && anyVisible ? { ...s, visible: true } : { ...s }));
  return { ...cfg, custom_fields, sections };
}
