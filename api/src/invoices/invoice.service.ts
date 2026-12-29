import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { staffEvents } from '../notifications/staff-events.service';
import { PoolClient } from 'pg';
import { DatabaseService } from '../database/database.service';
import { ScopeResolverService } from '../rbac/scope-resolver.service';
import { ResolvedScope, ScopeColumnMap } from '../rbac/rbac.types';
import { NumberingService } from '../numbering/numbering.service';
import { FinanceSettingsService } from '../finance/finance-settings.service';
import { rupeesToMinor, amountInWordsINR, formatINR } from '../common/money.util';
import { buildPhoneSearch } from '../common/phone.util';
import { computeGstLine, computeGstTotals, supplyTypeFor, GstLineComputed } from './gst.util';
import { Letterhead, invoicePdf } from '../pdf/documents';
import { InvoiceTemplateService } from '../invoicetemplates/invoice-template.service';
import { DocTemplateService } from '../doctemplates/doc-template.service';
import { assertDateRange } from '../common/date.util';
import { NotificationEventService } from '../notificationevents/notification-event.service';
import { PdfAssetService } from '../storage/pdf-asset.service';
import { customFieldPrompts, sanitizeCustomValues, withCustomValues } from '../invoicetemplates/template-config';

/**
 * GST TAX INVOICES — Finance & Collections › Invoices (Phase 3 Batch 1).
 *
 * A proper India tax invoice raised against an enrolment/fee (or ad-hoc): seller GSTIN
 * + state, buyer GSTIN + place of supply, HSN/SAC lines, CGST+SGST (intra-state) or IGST
 * (inter-state), round-off, grand total, amount in words, branded PDF. Money is integer
 * paise via common/money.util; the CGST/SGST/IGST split is invoices/gst.util (pure,
 * unit-tested). The CLIENT NEVER POSTS A TOTAL — totals are always re-derived here.
 *
 * NUMBERING is allocated on ISSUE, not on create, so a deleted DRAFT never burns a GST
 * serial (auditors ask about gaps). The 'invoice' number_series resets per Indian FY.
 *
 * A snapshot (seller + buyer identity, state codes) is frozen on the row: a tax invoice
 * is a legal document and must not change if the branch later edits its GSTIN.
 */

export const INVOICE_SCOPE_COLS: ScopeColumnMap = {
  owner: 'gi.counsellor_id', team: 'gi.team_id', branch: 'gi.branch_id',
  vertical: 'gi.vertical_id', pipeline: 'gi.pipeline_id', campaign: 'gi.campaign_id',
};

export type InvoiceStatus = 'draft' | 'issued' | 'paid' | 'cancelled';

interface NormItem {
  course_id: number | null; description: string; hsn_sac: string | null;
  qty: number; unit_price_minor: number; discount_type: 'amount' | 'percent';
  discount_value: number; gst_pct: number; computed: GstLineComputed;
}

/** FB-2026-081 (b)+(c) — one selected level of an enrolment, as `enrolment_level` stores it. */
export interface EnrolmentLevelRow {
  code: string; label: string | null; fee_minor: string | number; discount_minor: string | number;
}

/** `discount_value` for an 'amount' discount is read in RUPEES (rupeesToMinor), so write it as one. */
const minorToRupees = (minor: number): string => (minor / 100).toFixed(2);

/**
 * FB-2026-081 (b)+(c) (Md Alam, 18 Dec 2026; "yes you can start", 23 Dec) — the fee table prints
 * ONE LINE PER COURSE LEVEL, each with its own discount, instead of one lumped course-fee line.
 *
 * Only the DEFAULT lines of a NEW invoice are built here. An invoice that already exists keeps
 * the `gst_invoice_item` rows it was created with, so nothing already issued can change.
 *
 * The enrolment totals stay the source of truth — the itemisation must reconcile to them
 * exactly, or it is not used at all:
 *   * no levels (11 of 39 live enrolments) → the single lumped line, byte-identical to before;
 *   * Σ level fee ≠ enrolment fee, or fee − discount ≠ net → fall back to the lumped line, so a
 *     drifted enrolment is never itemised into numbers that misstate it;
 *   * otherwise one line per level at its own fee, and the discount spread over those lines.
 *
 * Where the discount comes from (`enrolment.discount_scope`):
 *   * 'level' AND the level rows add up to the enrolment's discount → each level's OWN discount,
 *     which is what he asked to see;
 *   * anything else ('overall', or 'level' with the per-level figures not written — live enrolment
 *     30 is exactly that) → the enrolment's one discount spread pro-rata by fee, the rounding
 *     remainder going on the LAST line so the lines always sum to the discount exactly.
 *
 * The exam fee is unchanged: one separate, non-discounted line, so the total still reconciles to
 * Net + Exam fee + Tax.
 */
export function enrolmentDefaultItems(e: any, levels: EnrolmentLevelRow[] = []) {
  const gstPct = e.seller_gst_enabled === false ? 0 : Number(e.seller_gst_pct ?? 18);
  const courseName = String(e.course_name ?? '').trim();
  const examFee = Number(e.exam_fee_minor ?? 0);
  const courseId = e.course_id ?? null;

  const examLine = examFee > 0 ? [{
    course_id: courseId,
    description: courseName ? `${courseName} — exam fee` : 'Exam fee',
    qty: 1,
    unit_price_minor: examFee,
    discount_type: 'amount' as const, discount_value: 0,
    gst_pct: gstPct,
  }] : [];

  /**
   * The one lumped line, for an enrolment with no levels.
   *
   * FB-2026-090 RE-OPENED (26 Dec 2026) — "still problem is same in other new enrollment …
   * i created new enrollment abhishek kumar the problem is same for this." His SAPFI09-003
   * has a ₹6,500 discount on a ₹31,500 course fee, and the invoice printed Fee ₹25,000,
   * Discount —, Amount ₹25,000: the fee was understated and **the discount did not appear at
   * all**. The line carried the NET fee with a zero discount, so the only place the discount
   * could have shown was a column that was always empty.
   *
   * It now prints what the enrolment records: the fee, the discount, and the net beside it.
   * The taxable value, the tax and the grand total are unchanged to the paise — net is still
   * fee − discount — so no total anywhere moves. Where the enrolment's own three figures do
   * not reconcile, the old single net line is kept rather than printing a discount that would
   * misstate it.
   */
  const lumped = () => {
    const gross = Number(e.fee_minor ?? 0);
    const cut = Number(e.discount_minor ?? 0);
    const netFee = Number(e.net_fee_minor ?? 0);
    const showCut = cut > 0 && gross > 0 && gross - cut === netFee;
    return [{
      course_id: courseId,
      description: courseName ? `${courseName} — course fee` : 'Course fee',
      qty: 1,
      // the taxable value is still NET (fee − discount); GST is added ON TOP of it.
      unit_price_minor: showCut ? gross : netFee,
      discount_type: 'amount' as const, discount_value: showCut ? minorToRupees(cut) : 0,
      // FB-2026-082 — the VERTICAL's rate, and 0 when that vertical does not charge GST.
      // This was a hard-coded 18, which is exactly the "whether we click it or not" he saw.
      gst_pct: gstPct,
    }, ...examLine];
  };

  const fees = levels.map((l) => Math.trunc(Number(l.fee_minor ?? 0)));
  const grossSum = fees.reduce((a, b) => a + b, 0);
  const fee = Number(e.fee_minor ?? 0);
  const discount = Number(e.discount_minor ?? 0);
  const net = Number(e.net_fee_minor ?? 0);
  if (!levels.length || grossSum <= 0 || grossSum !== fee || fee - discount !== net) return lumped();

  // the per-level discounts, as written
  const own = levels.map((l) => Math.trunc(Number(l.discount_minor ?? 0)));
  const useOwn = String(e.discount_scope ?? 'overall') === 'level'
    && own.reduce((a, b) => a + b, 0) === discount;

  let cuts: number[];
  if (useOwn) {
    cuts = own;
  } else {
    // pro-rata by fee, the remainder on the last line so Σ cuts === discount to the paise
    cuts = fees.map((f) => Math.floor((discount * f) / grossSum));
    cuts[cuts.length - 1] += discount - cuts.reduce((a, b) => a + b, 0);
  }

  return [
    ...levels.map((l, i) => ({
      course_id: courseId,
      description: (() => {
        const lvl = String(l.label ?? '').trim() || String(l.code ?? '').trim();
        if (!lvl) return courseName ? `${courseName} — course fee` : 'Course fee';
        return courseName ? `${courseName} — ${lvl}` : lvl;
      })(),
      qty: 1,
      unit_price_minor: fees[i],
      discount_type: 'amount' as const, discount_value: minorToRupees(cuts[i]),
      gst_pct: gstPct,
    })),
    ...examLine,
  ];
}

@Injectable()
export class InvoiceService {
  private readonly log = new Logger('Invoices');

  constructor(
    private readonly db: DatabaseService,
    private readonly resolver: ScopeResolverService,
    private readonly numbering: NumberingService,
    private readonly finance?: FinanceSettingsService,
    /** Notification Events — fires fee_invoice_generated when a GST invoice is issued. Optional. */
    private readonly notifEvents?: NotificationEventService,
    private readonly pdfAssets?: PdfAssetService,
    /** dev/143 item 5 — Template Setup overrides for the Fee Invoice PDF. Optional (unit tests). */
    private readonly docTemplates?: DocTemplateService,
    /** client 5 Nov 2026 — Fee Invoice Template Builder (published designs, per-invoice version). Optional. */
    private readonly invoiceTemplates?: InvoiceTemplateService,
  ) {}

  private async orgId(): Promise<number> {
    const r = await this.db.one<{ id: string }>(`SELECT id FROM organisation ORDER BY id LIMIT 1`);
    if (!r) throw new NotFoundException('No organisation');
    return Number(r.id);
  }

  /* --------------------------------------------------------------- normalise */

  /**
   * Turn UI/machine items into exact integer GST lines for a given supply type.
   *
   * FB-2026-082 (client, 18 Dec 2026): "GST is our by default, whether we click it or not …
   * 50,000 is the total amount … now look, here the grand total is 59,000, 18% GST is
   * automatically added … if it is off, then GST should not be calculated." `gst` is the SELLING
   * VERTICAL's policy (migration 150). When it is off, every line is taxed at 0% whatever the
   * caller sent — the switch is the vertical's, not the caller's, so a stale screen, an import or
   * a hand-made API call cannot put tax back on an invoice the institute does not charge it on.
   */
  normaliseItems(raw: unknown, supply: 'intra' | 'inter', gst?: { enabled: boolean; pct: number }): NormItem[] {
    const list = Array.isArray(raw) ? raw : [];
    if (!list.length) throw new BadRequestException('An invoice needs at least one line item.');
    if (list.length > 50) throw new BadRequestException('An invoice is limited to 50 line items.');
    return list.map((r: any, i) => {
      const n = i + 1;
      const description = String(r?.description ?? '').trim();
      if (!description) throw new BadRequestException(`Line ${n}: a description is required.`);
      const qty = Number(r?.qty ?? 1);
      if (!Number.isInteger(qty) || qty < 1) throw new BadRequestException(`Line ${n}: quantity must be a whole number of 1 or more.`);

      let unit_price_minor: number;
      try {
        unit_price_minor = r?.unit_price_minor !== undefined && r?.unit_price_minor !== null
          ? Math.trunc(Number(r.unit_price_minor)) : rupeesToMinor(r?.unit_price);
      } catch (e) { throw new BadRequestException(`Line ${n}: ${(e as Error).message}`); }
      if (!Number.isFinite(unit_price_minor) || unit_price_minor < 0) throw new BadRequestException(`Line ${n}: the rate cannot be negative.`);

      const discount_type = String(r?.discount_type ?? 'amount') as 'amount' | 'percent';
      if (!['amount', 'percent'].includes(discount_type)) throw new BadRequestException(`Line ${n}: a discount is an amount or a percent.`);
      let discount_value: number;
      try {
        discount_value = discount_type === 'percent'
          ? Number(String(r?.discount_value ?? 0).trim() || 0) : rupeesToMinor(r?.discount_value);
      } catch (e) { throw new BadRequestException(`Line ${n}: ${(e as Error).message}`); }
      if (!Number.isFinite(discount_value) || discount_value < 0) throw new BadRequestException(`Line ${n}: a discount cannot be negative.`);
      if (discount_type === 'percent' && discount_value > 100) throw new BadRequestException(`Line ${n}: a percentage discount cannot exceed 100%.`);

      const sent = Number(String(r?.gst_pct ?? 0).trim() || 0);
      if (!Number.isFinite(sent) || sent < 0 || sent > 100) throw new BadRequestException(`Line ${n}: GST must be between 0 and 100%.`);
      // FB-2026-082 — GST off on this vertical means 0% on every line, full stop.
      const gst_pct = gst && !gst.enabled ? 0 : sent;

      const computed = computeGstLine({ qty, unit_price_minor, discount_type, discount_value, gst_pct }, supply);
      return {
        course_id: r?.course_id ? Number(r.course_id) : null,
        description: description.slice(0, 240),
        hsn_sac: r?.hsn_sac ? String(r.hsn_sac).trim().slice(0, 8) : null,
        qty, unit_price_minor, discount_type, discount_value, gst_pct, computed,
      };
    });
  }

  /* -------------------------------------------------------------------- reads */

  async list(scope: ResolvedScope, f: {
    status?: string; statuses?: string[]; supply_type?: string;
    branch_ids?: number[]; vertical_ids?: number[];
    enrolment_id?: number; q?: string; from?: string; to?: string; limit?: number;
  } = {}) {
    const params: unknown[] = [];
    const where = [`gi.deleted_at IS NULL`, this.resolver.buildScopeWhere(scope, INVOICE_SCOPE_COLS, params)];
    const statuses = [...(f.statuses ?? []), ...(f.status ? [f.status] : [])].filter(Boolean);
    if (statuses.length) { params.push(statuses); where.push(`gi.status = ANY($${params.length}::varchar[])`); }
    if (f.supply_type) { params.push(f.supply_type); where.push(`gi.supply_type = $${params.length}::varchar`); }
    if (f.branch_ids?.length) { params.push(f.branch_ids); where.push(`gi.branch_id = ANY($${params.length}::bigint[])`); }
    if (f.vertical_ids?.length) { params.push(f.vertical_ids); where.push(`gi.vertical_id = ANY($${params.length}::bigint[])`); }
    if (f.enrolment_id) { params.push(Number(f.enrolment_id)); where.push(`gi.enrolment_id = $${params.length}::bigint`); }
    const _dr = assertDateRange(f.from, f.to);
    if (_dr.from) { params.push(_dr.from); where.push(`gi.invoice_date >= $${params.length}::date`); }
    if (_dr.to) { params.push(_dr.to); where.push(`gi.invoice_date <= $${params.length}::date`); }
    if (f.q) {
      params.push(`%${f.q}%`);
      const like = params.length;
      // FB-2026-100 — "no one remembers the invoice number": the buyer's mobile searches too.
      const phone = buildPhoneSearch(['gi.buyer_phone', 'l.phone', 'sp.phone'], f.q, params);
      where.push(`(gi.invoice_no ILIKE $${like} OR gi.buyer_name ILIKE $${like}${phone ? ` OR ${phone}` : ''})`);
    }
    params.push(Math.min(Number(f.limit ?? 200), 500));

    return this.db.query<any>(
      `SELECT gi.id, gi.invoice_no, gi.invoice_date, gi.status, gi.supply_type,
              gi.buyer_name, gi.buyer_gstin, gi.enrolment_id, e.enrolment_no,
              gi.taxable_minor, gi.cgst_minor, gi.sgst_minor, gi.igst_minor, gi.total_minor,
              gi.pos_state_name, gi.created_at,
              b.name AS branch_name, v.name AS vertical_name, c.name AS course_name,
              u.name AS counsellor_name,
              -- FB-2026-065 (re-opened 11 Dec 2026) — "also do the same things in ... Fee
              -- Invoices": the buyer's number for the row's call / copy / WhatsApp actions. The
              -- number typed on the invoice itself wins; otherwise the enrolment's student / lead.
              COALESCE(gi.buyer_phone, l.phone, sp.phone) AS student_phone,
              COALESCE(sp.whatsapp_phone, l.whatsapp_phone) AS student_whatsapp,
              (SELECT count(*) FROM gst_invoice_item ii WHERE ii.invoice_id = gi.id) AS item_count
         FROM gst_invoice gi
         JOIN branch b ON b.id = gi.branch_id
         JOIN vertical v ON v.id = gi.vertical_id
         LEFT JOIN enrolment e ON e.id = gi.enrolment_id
         LEFT JOIN lead l ON l.id = e.lead_id
         LEFT JOIN student sp ON sp.id = e.student_profile_id AND sp.deleted_at IS NULL
         LEFT JOIN m_course c ON c.id = (SELECT ii.course_id FROM gst_invoice_item ii WHERE ii.invoice_id = gi.id AND ii.course_id IS NOT NULL LIMIT 1)
         LEFT JOIN "user" u ON u.id = gi.counsellor_id
        WHERE ${where.join(' AND ')}
        ORDER BY gi.created_at DESC
        LIMIT $${params.length}`,
      params,
    );
  }

  async summary(scope: ResolvedScope, f: { branch_ids?: number[]; vertical_ids?: number[] } = {}) {
    const params: unknown[] = [];
    const scopeW = [this.resolver.buildScopeWhere(scope, INVOICE_SCOPE_COLS, params)];
    if (f.branch_ids?.length) { params.push(f.branch_ids); scopeW.push(`gi.branch_id = ANY($${params.length}::bigint[])`); }
    if (f.vertical_ids?.length) { params.push(f.vertical_ids); scopeW.push(`gi.vertical_id = ANY($${params.length}::bigint[])`); }
    const w = scopeW.join(' AND ');
    const r = await this.db.one<any>(
      `SELECT count(*) FILTER (WHERE gi.status = 'draft')     AS draft,
              count(*) FILTER (WHERE gi.status = 'issued')    AS issued,
              count(*) FILTER (WHERE gi.status = 'paid')      AS paid,
              count(*) FILTER (WHERE gi.status = 'cancelled') AS cancelled,
              count(*) FILTER (WHERE gi.status IN ('draft','issued','paid','cancelled')) AS total,
              COALESCE(sum(gi.total_minor) FILTER (WHERE gi.status IN ('issued','paid')), 0) AS invoiced_minor,
              -- Fee Invoice dashboard (dev/140 item 5): Paid = grand total of paid invoices;
              -- Outstanding = grand total of issued-but-unpaid invoices. Reconciles with the list.
              COALESCE(sum(gi.total_minor) FILTER (WHERE gi.status = 'paid'), 0) AS paid_minor,
              COALESCE(sum(gi.total_minor) FILTER (WHERE gi.status = 'issued'), 0) AS outstanding_minor,
              COALESCE(sum(gi.cgst_minor + gi.sgst_minor + gi.igst_minor) FILTER (WHERE gi.status IN ('issued','paid')), 0) AS gst_minor
         FROM gst_invoice gi
        WHERE gi.deleted_at IS NULL AND ${w}`,
      params,
    );
    const num = (v: unknown) => Number(v ?? 0);
    return {
      draft: num(r?.draft), issued: num(r?.issued), paid: num(r?.paid), cancelled: num(r?.cancelled),
      total: num(r?.total),
      invoiced_minor: num(r?.invoiced_minor), gst_minor: num(r?.gst_minor),
      paid_minor: num(r?.paid_minor), outstanding_minor: num(r?.outstanding_minor),
    };
  }

  async get(id: number, scope: ResolvedScope) {
    const params: unknown[] = [id];
    const w = this.resolver.buildScopeWhere(scope, INVOICE_SCOPE_COLS, params);
    const gi = await this.db.one<any>(
      `SELECT gi.*, e.enrolment_no,
              b.name AS branch_name, b.address AS branch_address, b.contact_number AS branch_phone,
              b.email AS branch_email,
              v.name AS vertical_name, o.name AS org_name
         FROM gst_invoice gi
         JOIN branch b ON b.id = gi.branch_id
         JOIN vertical v ON v.id = gi.vertical_id
         JOIN organisation o ON o.id = gi.org_id
         LEFT JOIN enrolment e ON e.id = gi.enrolment_id
        WHERE gi.id = $1::bigint AND gi.deleted_at IS NULL AND ${w}`,
      params,
    );
    if (!gi) throw new NotFoundException('Invoice not found');
    const items = await this.db.query<any>(
      `SELECT ii.*, c.name AS course_name FROM gst_invoice_item ii
         LEFT JOIN m_course c ON c.id = ii.course_id
        WHERE ii.invoice_id = $1::bigint ORDER BY ii.line_no`,
      [id],
    );
    return { ...gi, items };
  }

  letterheadOf(gi: any): Letterhead {
    return {
      org_name: gi.org_name, org_gst: gi.seller_gstin,
      vertical_name: gi.vertical_name, branch_name: gi.branch_name,
      branch_address: gi.seller_address ?? gi.branch_address,
      branch_phone: gi.branch_phone, branch_email: gi.branch_email,
    };
  }

  async pdf(id: number, scope: ResolvedScope): Promise<{ buffer: Buffer; filename: string }> {
    const gi = await this.get(id, scope);
    const lh = this.letterheadOf(gi);
    lh.tpl = this.docTemplates ? await this.docTemplates.overridesFor('fee_invoice') : null;
    // client 5 Nov 2026: an invoice renders with the template VERSION it was issued with (a draft
    // previews the current default); one issued before templates existed keeps the built-in layout.
    const base = this.invoiceTemplates ? await this.invoiceTemplates.configForInvoice(gi) : null;
    // FB-2026-089(b) — whatever was typed into the Create Invoice window for THIS invoice prints
    // in place of the template's fixed Additional Details values. No values → the template's own.
    const tpl = base ? withCustomValues(base, gi.custom_values ?? null) : null;
    const out = {
      buffer: tpl ? this.invoiceTemplates!.render(tpl, await this.invoiceTemplates!.invoiceData(gi)) : invoicePdf(gi as any, lh),
      filename: `${String(gi.invoice_no || 'invoice-draft').replace(/[^A-Za-z0-9._-]/g, '_')}.pdf`,
    };
    // Persist ISSUED invoices only — a draft has no final number and gets re-serialised on issue.
    if (gi.status && gi.status !== 'draft' && gi.invoice_no) {
      await this.pdfAssets?.persist('invoice', id, String(gi.invoice_no), out.buffer);
    }
    return out;
  }

  /* ------------------------------------------------------------------- writes */

  /** CREATE a DRAFT — from an enrolment (path/seller/buyer derived server-side) or ad-hoc. */
  async create(dto: any, me: { id: number }, scope: ResolvedScope) {
    const orgId = await this.orgId();
    let ctx: any;

    if (dto?.enrolment_id) {
      ctx = await this.enrolmentContext(Number(dto.enrolment_id), scope);
    } else {
      // ad-hoc: caller supplies branch + vertical (must be in scope) + buyer
      const branchId = Number(dto?.branch_id);
      const verticalId = Number(dto?.vertical_id);
      if (!branchId || !verticalId) throw new BadRequestException('Choose the enrolment, or a branch & vertical for an ad-hoc invoice.');
      ctx = await this.branchContext(branchId, verticalId, scope);
    }

    // buyer (dto overrides derived)
    const buyer = {
      name: String(dto?.buyer_name ?? ctx.buyer_name ?? '').trim(),
      gstin: dto?.buyer_gstin ? String(dto.buyer_gstin).trim().toUpperCase().slice(0, 15) : null,
      address: dto?.buyer_address ? String(dto.buyer_address).trim() : (ctx.buyer_address ?? null),
      email: dto?.buyer_email ? String(dto.buyer_email).trim() : (ctx.buyer_email ?? null),
      phone: dto?.buyer_phone ? String(dto.buyer_phone).trim() : (ctx.buyer_phone ?? null),
    };
    if (!buyer.name) throw new BadRequestException('The buyer name is required.');

    // place of supply: dto override, else buyer/enrolment state, else the seller state (intra)
    const posStateId = dto?.pos_state_id ? Number(dto.pos_state_id)
      : (ctx.buyer_state_id ?? ctx.seller_state_id ?? null);
    const pos = await this.stateOf(posStateId);
    const seller = { state_id: ctx.seller_state_id, ...(await this.stateOf(ctx.seller_state_id, 'seller')) };
    const supply = supplyTypeFor(ctx.seller_state_id, posStateId);

    // items: dto.items, else a single line from the enrolment's net fee
    const rawItems = Array.isArray(dto?.items) && dto.items.length
      ? dto.items
      : ctx.defaultItems;
    if (!rawItems || !rawItems.length) throw new BadRequestException('An invoice needs at least one line item.');
    // FB-2026-082 — the selling vertical decides whether this invoice carries GST at all.
    const gstPolicy = { enabled: ctx.seller_gst_enabled !== false, pct: Number(ctx.seller_gst_pct ?? 18) };
    const items = this.normaliseItems(rawItems, supply, gstPolicy);

    // 16 Dec 2026 — the Discount Master rule for this branch + vertical. An invoice raised from an
    // enrolment with its own default line carries the enrolment's discount, which already went
    // through the Discount Master (and its approval) when the enrolment was saved — not re-checked.
    const fromEnrolmentDefaults = !!dto?.enrolment_id && !(Array.isArray(dto?.items) && dto.items.length);
    if (this.finance && !fromEnrolmentDefaults) {
      const guard = await this.finance.guardFor(Number(ctx.vertical_id), me.id, { branchId: ctx.branch_id != null ? Number(ctx.branch_id) : null });
      items.forEach((it, i) => guard.enforce('discount', it.computed.gross_minor, it.computed.discount_minor, `Line ${i + 1}`));
    }
    const totals = computeGstTotals(items.map((i) => i.computed));
    const words = amountInWordsINR(totals.total_minor);

    /**
     * FB-2026-089(b) — the Additional Details values typed in the Create Invoice window. Cleaned
     * against the template this invoice will resolve to, so only labels that template actually
     * defines are stored; nothing usable typed → NULL, and the template's own values print.
     */
    let customValues: Record<string, string> | null = null;
    if (dto?.custom_values && this.invoiceTemplates) {
      const tplNow = await this.invoiceTemplates.versionForScope(
        ctx.branch_id != null ? Number(ctx.branch_id) : null, ctx.vertical_id != null ? Number(ctx.vertical_id) : null);
      customValues = sanitizeCustomValues(tplNow?.config ?? null, dto.custom_values);
    }

    return this.db.tx(async (c) => {
      const r = await c.query<{ id: string }>(
        `INSERT INTO gst_invoice (
            org_id, status, enrolment_id, quotation_id, lead_id, student_id,
            branch_id, vertical_id, pipeline_id, campaign_id, counsellor_id, team_id,
            seller_legal_name, seller_gstin, seller_pan, seller_address, seller_state_id, seller_state_name, seller_state_code,
            buyer_name, buyer_gstin, buyer_address, buyer_email, buyer_phone, pos_state_id, pos_state_name, pos_state_code,
            supply_type, taxable_minor, discount_minor, cgst_minor, sgst_minor, igst_minor,
            round_off_minor, total_minor, amount_in_words, notes, terms, created_by,
            custom_values)
         VALUES ($1,'draft',$2,$3,$4,$5, $6,$7,$8,$9,$10,$11,
                 $12,$13,$14,$15,$16,$17,$18,
                 $19,$20,$21,$22,$23,$24,$25,$26,
                 $27,$28,$29,$30,$31,$32,$33,$34,$35,$36,$37,$38,
                 $39::jsonb)
         RETURNING id`,
        [orgId, ctx.enrolment_id ?? null, ctx.quotation_id ?? null, ctx.lead_id ?? null, ctx.student_id ?? null,
          ctx.branch_id, ctx.vertical_id, ctx.pipeline_id ?? null, ctx.campaign_id ?? null, ctx.counsellor_id ?? me.id, ctx.team_id ?? null,
          ctx.seller_legal_name ?? '', ctx.seller_gstin ?? null, ctx.seller_pan ?? null,
          ctx.seller_address ?? null, ctx.seller_state_id ?? null, seller.name ?? null, seller.code ?? null,
          buyer.name, buyer.gstin, buyer.address, buyer.email, buyer.phone, posStateId, pos.name ?? null, pos.code ?? null,
          supply, totals.taxable_minor, totals.discount_minor, totals.cgst_minor, totals.sgst_minor, totals.igst_minor,
          totals.round_off_minor, totals.total_minor, words, dto?.notes ?? null, dto?.terms ?? null, me.id,
          customValues ? JSON.stringify(customValues) : null],
      );
      const invId = Number(r.rows[0].id);
      await this.insertItems(c, invId, items);
      return { id: invId, status: 'draft', supply_type: supply };
    });
  }

  /** ISSUE — allocate the FY-aware invoice number and freeze the document. */
  async issue(id: number, me: { id: number }, scope: ResolvedScope) {
    const gi = await this.get(id, scope);
    if (gi.status !== 'draft') throw new BadRequestException(`${gi.invoice_no || 'This invoice'} is already ${gi.status}.`);
    /**
     * FB-2026-082 - a GSTIN is what makes a document a TAX invoice, so it is still required for
     * one. An invoice that carries no tax at all (the vertical does not charge GST, migration
     * 150) is not a tax invoice and must not be held up for a GSTIN the institute does not have.
     */
    const carriesTax = Number(gi.cgst_minor ?? 0) + Number(gi.sgst_minor ?? 0) + Number(gi.igst_minor ?? 0) > 0;
    if (!gi.seller_gstin && carriesTax) throw new BadRequestException('Set the GSTIN on this invoice\u2019s Vertical (Administration \u203a Verticals \u203a Edit) or its Branch before issuing a tax invoice.');
    // the published invoice design this invoice is issued with — stamped, so republishing a
    // template later never changes an issued invoice (client 5 Nov 2026). FB-2026-034 (f): the
    // vertical's own design wins over the branch's, the same way the document builder resolves.
    const tplVersion = this.invoiceTemplates
      ? await this.invoiceTemplates.versionForScope(gi.branch_id ? Number(gi.branch_id) : null, gi.vertical_id ? Number(gi.vertical_id) : null)
      : null;
    const out = await this.db.tx(async (c) => {
      const invoiceNo = await this.numbering.allocate('invoice', { branch_id: Number(gi.branch_id), vertical_id: Number(gi.vertical_id) }, c);
      await c.query(
        `UPDATE gst_invoice SET invoice_no = $2::varchar, status = 'issued', invoice_date = CURRENT_DATE,
                                issued_at = now(), issued_by = $3::bigint, updated_at = now(),
                                template_version_id = $4::bigint
          WHERE id = $1::bigint`,
        [id, invoiceNo, me.id, tplVersion?.id ?? null],
      );
      return { id, invoice_no: invoiceNo, status: 'issued' };
    });
    // Notification Events — a GST tax invoice was issued to the buyer (student/lead). Best-effort.
    await this.notifEvents?.safeFire('fee_invoice_generated', {
      student_id: gi.student_id ? Number(gi.student_id) : null,
      lead_id: gi.lead_id ? Number(gi.lead_id) : null,
      vertical_id: Number(gi.vertical_id),
      dedupe: `inv:${id}`,
      vars: { invoice_no: out.invoice_no, amount: formatINR(Number(gi.total_minor)), enrolment_no: gi.enrolment_no ?? null },
    });
    // client 11 Nov 2026 — staff Notification Settings: "Fee Invoice → Invoice generated"
    if (gi.enrolment_id) await staffEvents()?.emitEnrolment('invoice_generated', Number(gi.enrolment_id), { actor_id: me.id, what: `${out.invoice_no} · ${formatINR(Number(gi.total_minor))}` });
    return out;
  }

  /**
   * GENERATE an invoice from a receipt or an enrolment (dev/116 "Generate Invoice" action).
   * If a non-cancelled invoice already exists for the enrolment it is returned (open it);
   * otherwise a draft is created from the enrolment's net fee and ISSUED. Issue can fail
   * cleanly (e.g. the vertical has no GSTIN yet on UAT) — the draft is kept and the reason
   * returned, so the caller degrades to "draft created, set GSTIN to issue" rather than 500.
   */
  /**
   * FB-2026-089 (b) — WHAT "Create Invoice" IS ABOUT TO DO, without doing any of it.
   *
   *   "Clicking on a create invoice, without any window or pop-up opening in the backend, it
   *    automatically creates invoices in its backend … which is a bit odd … if we click here,
   *    then the window will be opened properly. We will see everything up to this window. Then
   *    what will be the additional field? It will be editable here."
   *
   * Read-only: the same enrolment context and the same line builder a real create would use, so
   * what the window shows is what will be issued — plus the Additional Details fields of the
   * template this enrolment's branch + vertical resolves to, for him to type into. An enrolment
   * that already has an invoice says so, and the window offers to open it instead.
   */
  async generatePreview(dto: any, scope: ResolvedScope) {
    const enrolmentId = await this.enrolmentIdFor(dto);
    const existing = await this.db.one<any>(
      `SELECT gi.id FROM gst_invoice gi
        WHERE gi.enrolment_id = $1::bigint AND gi.deleted_at IS NULL AND gi.status <> 'cancelled'
        ORDER BY gi.id DESC LIMIT 1`,
      [enrolmentId],
    );
    if (existing) {
      const gi = await this.get(Number(existing.id), scope);
      return {
        existing: true, id: gi.id, invoice_no: gi.invoice_no ?? null, status: gi.status,
        enrolment_id: enrolmentId, enrolment_no: gi.enrolment_no ?? null,
        buyer_name: gi.buyer_name, items: [], totals: null, custom_fields: [],
      };
    }
    const ctx = await this.enrolmentContext(enrolmentId, scope);
    const gstPolicy = { enabled: ctx.seller_gst_enabled !== false, pct: Number(ctx.seller_gst_pct ?? 18) };
    const supply = supplyTypeFor(ctx.seller_state_id, ctx.buyer_state_id ?? ctx.seller_state_id ?? null);
    const items = this.normaliseItems(ctx.defaultItems, supply, gstPolicy);
    const totals = computeGstTotals(items.map((i) => i.computed));
    const tpl = this.invoiceTemplates
      ? await this.invoiceTemplates.versionForScope(
        ctx.branch_id != null ? Number(ctx.branch_id) : null, ctx.vertical_id != null ? Number(ctx.vertical_id) : null)
      : null;
    return {
      existing: false, id: null, invoice_no: null, status: 'new',
      enrolment_id: enrolmentId,
      buyer_name: ctx.buyer_name ?? null, buyer_email: ctx.buyer_email ?? null, buyer_phone: ctx.buyer_phone ?? null,
      seller_legal_name: ctx.seller_legal_name ?? null, seller_gstin: ctx.seller_gstin ?? null,
      supply_type: supply, gst_enabled: gstPolicy.enabled,
      items: items.map((i) => ({
        description: i.description, qty: i.qty,
        rate_minor: i.computed.gross_minor, discount_minor: i.computed.discount_minor,
        taxable_minor: i.computed.taxable_minor, gst_pct: i.gst_pct, total_minor: i.computed.total_minor,
      })),
      totals,
      amount_in_words: amountInWordsINR(totals.total_minor),
      /** FB-2026-089(b) — the fields the window makes editable. Empty is normal and still opens. */
      custom_fields: customFieldPrompts(tpl?.config ?? null),
    };
  }

  /** The enrolment a generate / preview request is about (receipt_id is accepted either way). */
  private async enrolmentIdFor(dto: any): Promise<number> {
    let enrolmentId = dto?.enrolment_id ? Number(dto.enrolment_id) : null;
    if (!enrolmentId && dto?.receipt_id) {
      const rc = await this.db.one<any>(
        `SELECT enrolment_id FROM fee_receipt WHERE id = $1::bigint AND deleted_at IS NULL`,
        [Number(dto.receipt_id)],
      );
      if (!rc) throw new NotFoundException('Receipt not found');
      enrolmentId = Number(rc.enrolment_id);
    }
    if (!enrolmentId || !Number.isInteger(enrolmentId)) {
      throw new BadRequestException('Provide a receipt_id or enrolment_id to generate an invoice.');
    }
    return enrolmentId;
  }

  async generate(dto: any, me: { id: number }, scope: ResolvedScope) {
    let enrolmentId = dto?.enrolment_id ? Number(dto.enrolment_id) : null;
    if (!enrolmentId && dto?.receipt_id) {
      const rc = await this.db.one<any>(
        `SELECT enrolment_id FROM fee_receipt WHERE id = $1::bigint AND deleted_at IS NULL`,
        [Number(dto.receipt_id)],
      );
      if (!rc) throw new NotFoundException('Receipt not found');
      enrolmentId = Number(rc.enrolment_id);
    }
    if (!enrolmentId || !Number.isInteger(enrolmentId)) {
      throw new BadRequestException('Provide a receipt_id or enrolment_id to generate an invoice.');
    }
    // an existing non-cancelled invoice for this enrolment -> return it (scope-checked via get()).
    const existing = await this.db.one<any>(
      `SELECT gi.id FROM gst_invoice gi
        WHERE gi.enrolment_id = $1::bigint AND gi.deleted_at IS NULL AND gi.status <> 'cancelled'
        ORDER BY gi.id DESC LIMIT 1`,
      [enrolmentId],
    );
    if (existing) {
      const gi = await this.get(Number(existing.id), scope);
      return { id: gi.id, invoice_no: gi.invoice_no ?? null, status: gi.status, existing: true, issued: gi.status !== 'draft' };
    }
    // FB-2026-089(b) — whatever he typed in the Create Invoice window travels with the create.
    const created = await this.create({ enrolment_id: enrolmentId, custom_values: dto?.custom_values }, me, scope); // draft (scope-enforced)
    try {
      const iss = await this.issue(created.id, me, scope);
      return { id: created.id, invoice_no: iss.invoice_no, status: iss.status, existing: false, issued: true };
    } catch (e) {
      return { id: created.id, invoice_no: null, status: 'draft', existing: false, issued: false, issue_error: (e as Error).message };
    }
  }

  async markPaid(id: number, me: { id: number }, scope: ResolvedScope) {
    const gi = await this.get(id, scope);
    if (gi.status !== 'issued') throw new BadRequestException(`Only an issued invoice can be marked paid. ${gi.invoice_no || 'This invoice'} is ${gi.status}.`);
    await this.db.query(`UPDATE gst_invoice SET status = 'paid', paid_at = now(), updated_at = now() WHERE id = $1::bigint`, [id]);
    return { id, status: 'paid' };
  }

  async cancel(id: number, dto: any, me: { id: number }, scope: ResolvedScope) {
    const gi = await this.get(id, scope);
    if (!['issued', 'paid'].includes(gi.status)) throw new BadRequestException(`Only an issued or paid invoice is cancelled. ${gi.invoice_no || 'This invoice'} is ${gi.status} — delete the draft instead.`);
    await this.db.query(
      `UPDATE gst_invoice SET status = 'cancelled', cancelled_at = now(), cancelled_by = $2::bigint,
                              cancel_reason = $3, updated_at = now() WHERE id = $1::bigint`,
      [id, me.id, dto?.reason ? String(dto.reason).slice(0, 500) : null],
    );
    return { id, status: 'cancelled' };
  }

  async remove(id: number, me: { id: number }, scope: ResolvedScope) {
    const gi = await this.get(id, scope);
    if (['issued', 'paid'].includes(gi.status)) {
      throw new BadRequestException(`${gi.invoice_no} has been issued — a GST tax invoice cannot be deleted. Cancel it instead.`);
    }
    await this.db.query(`UPDATE gst_invoice SET deleted_at = now(), deleted_by = $2::bigint WHERE id = $1::bigint`, [id, me.id]);
    return { id, ok: true };
  }

  /* ---- bulk delete (drafts / cancelled only; issued & paid refuse) ---- */

  async bulkDeleteImpact(ids: number[], scope: ResolvedScope) {
    const clean = [...new Set(ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
    if (!clean.length) return { total: 0, deletable: 0, blocked: 0 };
    const params: unknown[] = [clean];
    const w = this.resolver.buildScopeWhere(scope, INVOICE_SCOPE_COLS, params);
    const r = await this.db.one<any>(
      `SELECT count(*) AS total,
              count(*) FILTER (WHERE gi.status IN ('draft','cancelled')) AS deletable,
              count(*) FILTER (WHERE gi.status IN ('issued','paid')) AS blocked
         FROM gst_invoice gi
        WHERE gi.id = ANY($1::bigint[]) AND gi.deleted_at IS NULL AND ${w}`,
      params,
    );
    return { total: Number(r?.total ?? 0), deletable: Number(r?.deletable ?? 0), blocked: Number(r?.blocked ?? 0),
      note: 'Issued or paid tax invoices cannot be deleted — cancel them instead.' };
  }

  async bulkDelete(ids: number[], me: { id: number }, scope: ResolvedScope) {
    const clean = [...new Set(ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
    if (!clean.length) return { deleted: 0 };
    const params: unknown[] = [clean, me.id];
    const w = this.resolver.buildScopeWhere(scope, INVOICE_SCOPE_COLS, params);
    const rows = await this.db.query<{ id: string }>(
      `UPDATE gst_invoice gi SET deleted_at = now(), deleted_by = $2::bigint
        WHERE gi.id = ANY($1::bigint[]) AND gi.deleted_at IS NULL
          AND gi.status IN ('draft','cancelled') AND ${w}
        RETURNING gi.id`,
      params,
    );
    return { deleted: rows.length };
  }

  /* --------------------------------------------------------------- contexts */

  private async enrolmentContext(enrolmentId: number, scope: ResolvedScope) {
    const params: unknown[] = [enrolmentId];
    const ew = this.resolver.buildScopeWhere(scope, {
      owner: 'e.counsellor_id', team: 'e.team_id', branch: 'e.branch_id',
      vertical: 'e.vertical_id', pipeline: 'e.pipeline_id', campaign: 'e.campaign_id',
    }, params);
    const e = await this.db.one<any>(
      `SELECT e.id, e.enrolment_no, e.quotation_id, e.lead_id, e.student_profile_id, e.course_id,
              e.branch_id, e.vertical_id, e.pipeline_id, e.campaign_id, e.counsellor_id, e.team_id,
              e.fee_minor, e.discount_minor, e.net_fee_minor, COALESCE(e.exam_fee_minor, 0) AS exam_fee_minor,
              -- FB-2026-090 (client, 26 Dec 2026): "in level history, everyone has got this
              -- discount. 5500, 5500, 5500 … it is being printed wrong there." enrolmentDefaultItems
              -- reads discount_scope to decide between each level's OWN discount and a pro-rata
              -- spread, and this SELECT never fetched the column — so it was undefined, read as
              -- 'overall', and EVERY invoice pro-rated. Six live enrolments say 'level'.
              e.discount_scope,
              l.full_name AS lead_name, l.phone AS lead_phone, l.email AS lead_email, l.state_id AS lead_state_id,
              c.name AS course_name,
              -- dev/88: prefer the VERTICAL's billing identity (GST at vertical granularity),
              -- falling back to the branch (055) per field. seller_state_id stays on the branch
              -- (the GST intra/inter split needs a state MASTER id; billing_address is free text).
              COALESCE(NULLIF(vv.display_name, ''), b.legal_name) AS seller_legal_name,
              COALESCE(NULLIF(vv.gstin, ''), b.gstin) AS seller_gstin,
              b.pan AS seller_pan,
              b.name AS branch_name,
              COALESCE(NULLIF(vv.billing_address, ''), b.address) AS seller_address,
              b.state_id AS seller_state_id,
              -- FB-2026-082 (migration 150) — does this vertical charge GST, and at what rate?
              COALESCE(vv.gst_enabled, TRUE) AS seller_gst_enabled,
              COALESCE(vv.gst_pct, 18) AS seller_gst_pct
         FROM enrolment e
         JOIN lead l ON l.id = e.lead_id
         JOIN branch b ON b.id = e.branch_id
         LEFT JOIN vertical vv ON vv.id = e.vertical_id
         LEFT JOIN m_course c ON c.id = e.course_id
        WHERE e.id = $1::bigint AND e.deleted_at IS NULL AND ${ew}`,
      params,
    );
    if (!e) throw new NotFoundException('Enrolment not found (or outside your access)');
    // FB-2026-081 (b)+(c) — the levels this enrolment covers, in the order he arranged them.
    const levels = await this.db.query<EnrolmentLevelRow>(
      `SELECT el.code, el.label, el.fee_minor, el.discount_minor
         FROM enrolment_level el
        WHERE el.enrolment_id = $1::bigint
        ORDER BY el.ordering, el.id`,
      [enrolmentId],
    );
    return {
      enrolment_id: Number(e.id), quotation_id: e.quotation_id, lead_id: e.lead_id, student_id: e.student_profile_id,
      branch_id: Number(e.branch_id), vertical_id: Number(e.vertical_id), pipeline_id: e.pipeline_id,
      campaign_id: e.campaign_id, counsellor_id: e.counsellor_id, team_id: e.team_id,
      seller_legal_name: e.seller_legal_name, seller_gstin: e.seller_gstin, seller_pan: e.seller_pan,
      seller_address: e.seller_address, seller_state_id: e.seller_state_id != null ? Number(e.seller_state_id) : null,
      // FB-2026-082 — the vertical's own GST policy travels with the context
      seller_gst_enabled: e.seller_gst_enabled !== false, seller_gst_pct: Number(e.seller_gst_pct ?? 18),
      buyer_name: e.lead_name, buyer_email: e.lead_email, buyer_phone: e.lead_phone,
      buyer_address: null, buyer_state_id: e.lead_state_id != null ? Number(e.lead_state_id) : null,
      defaultItems: enrolmentDefaultItems(e, levels),
    };
  }

  private async branchContext(branchId: number, verticalId: number, scope: ResolvedScope) {
    const params: unknown[] = [branchId, verticalId];
    const bw = this.resolver.buildScopeWhere(scope, { branch: 'b.id', vertical: 'v.id' }, params);
    const b = await this.db.one<any>(
      `SELECT b.id AS branch_id, v.id AS vertical_id,
              -- dev/88: prefer the VERTICAL's billing identity, per field, else branch (055).
              COALESCE(NULLIF(v.display_name, ''), b.legal_name) AS seller_legal_name,
              COALESCE(NULLIF(v.gstin, ''), b.gstin) AS seller_gstin,
              b.pan AS seller_pan,
              COALESCE(NULLIF(v.billing_address, ''), b.address) AS seller_address,
              b.state_id AS seller_state_id,
              -- FB-2026-082 (migration 150) — does this vertical charge GST, and at what rate?
              COALESCE(v.gst_enabled, TRUE) AS seller_gst_enabled,
              COALESCE(v.gst_pct, 18) AS seller_gst_pct
         FROM branch b JOIN vertical v ON v.branch_id = b.id
        WHERE b.id = $1::bigint AND v.id = $2::bigint AND b.deleted_at IS NULL AND ${bw}`,
      params,
    );
    if (!b) throw new NotFoundException('Branch / vertical not found (or outside your access)');
    return {
      enrolment_id: null, quotation_id: null, lead_id: null, student_id: null,
      branch_id: Number(b.branch_id), vertical_id: Number(b.vertical_id),
      pipeline_id: null, campaign_id: null, counsellor_id: null, team_id: null,
      seller_legal_name: b.seller_legal_name, seller_gstin: b.seller_gstin, seller_pan: b.seller_pan,
      seller_address: b.seller_address, seller_state_id: b.seller_state_id != null ? Number(b.seller_state_id) : null,
      seller_gst_enabled: b.seller_gst_enabled !== false, seller_gst_pct: Number(b.seller_gst_pct ?? 18),
      buyer_name: null, buyer_email: null, buyer_phone: null, buyer_address: null, buyer_state_id: null,
      defaultItems: [],
    };
  }

  private async stateOf(stateId: number | null, _who = 'pos'): Promise<{ name: string | null; code: string | null }> {
    if (!stateId) return { name: null, code: null };
    const r = await this.db.one<any>(`SELECT name, code FROM state WHERE id = $1::bigint`, [stateId]);
    return { name: r?.name ?? null, code: r?.code ?? null };
  }

  private async insertItems(c: PoolClient, invoiceId: number, items: NormItem[]) {
    let n = 0;
    for (const i of items) {
      n += 1;
      await c.query(
        `INSERT INTO gst_invoice_item (invoice_id, line_no, course_id, description, hsn_sac, qty,
                                       unit_price_minor, discount_type, discount_value, gst_pct,
                                       gross_minor, discount_minor, taxable_minor, cgst_minor, sgst_minor, igst_minor, total_minor)
         VALUES ($1::bigint,$2::int,$3::bigint,$4::varchar,$5,$6::int,$7::bigint,$8::varchar,$9::numeric,$10::numeric,
                 $11::bigint,$12::bigint,$13::bigint,$14::bigint,$15::bigint,$16::bigint,$17::bigint)`,
        [invoiceId, n, i.course_id, i.description, i.hsn_sac, i.qty, i.unit_price_minor,
          i.discount_type, i.discount_value, i.gst_pct,
          i.computed.gross_minor, i.computed.discount_minor, i.computed.taxable_minor,
          i.computed.cgst_minor, i.computed.sgst_minor, i.computed.igst_minor, i.computed.total_minor],
      );
    }
  }
}
