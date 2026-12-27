import { PATH_METADATA, METHOD_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { InvoiceController } from './invoice.controller';
import { InvoiceService } from './invoice.service';
import { defaultConfig, sanitizeCustomValues, withCustomValues, customFieldPrompts } from '../invoicetemplates/template-config';

/**
 * FB-2026-089 (b) (Md Alam, 25 Dec 2026 — the second half of the recording):
 *
 *   "Clicking on a create invoice, without any window or pop-up opening in the backend, it
 *    automatically creates invoices in its backend … which is a bit odd. Suppose we have given
 *    an additional field in invoices. At the time of creation, we have to put something in that
 *    additional field … where will we put the custom field? We are not able to put it. If we
 *    click here, then the window will be opened properly. We will see everything up to this
 *    window. Then what will be the additional field? It will be editable here … below invoices,
 *    make a place in the right bottom, where the issue or the option of the submit is."
 *
 * Asked on 25 Dec whether the window should open every time or only when the template has an
 * additional field switched on, he answered: **"yes everytime wheather there is nothing to
 * type."** So there is no "skip it when empty" path anywhere below.
 *
 * Three things are tested:
 *   · the PREVIEW writes nothing and describes what the create would produce;
 *   · what is typed is cleaned against the template, stored on the invoice (migration 151) and
 *     printed in place of the template's fixed value;
 *   · an invoice already issued is untouched — no values, the template's own text, as before.
 */

const tplWith = (fields: Array<{ label: string; value?: string; visible?: boolean }>) => {
  const c = defaultConfig();
  c.custom_fields = fields.map((f) => ({ label: f.label, value: f.value ?? '', visible: f.visible ?? true }));
  return c;
};

/* --------------------------------------------------------------- the helpers */

describe('FB-2026-089(b) — SANITY: these checks can see what they claim to check', () => {
  it('a stock template really has no custom fields, so "empty" below is real', () => {
    expect(defaultConfig().custom_fields).toEqual([]);
    expect(customFieldPrompts(defaultConfig())).toEqual([]);
  });

  it('and a template with fields really offers them', () => {
    const cfg = tplWith([{ label: 'Commitment', value: 'As agreed' }, { label: 'Services' }]);
    expect(customFieldPrompts(cfg)).toEqual([
      { label: 'Commitment', value: 'As agreed' }, { label: 'Services', value: '' },
    ]);
  });
});

describe('FB-2026-089(b) — cleaning what the window sent', () => {
  const cfg = tplWith([{ label: 'Commitment' }, { label: 'Services' }]);

  it('keeps the labels this template defines', () => {
    expect(sanitizeCustomValues(cfg, [{ label: 'Commitment', value: '3 free demo classes' }]))
      .toEqual({ Commitment: '3 free demo classes' });
  });

  it('accepts a plain object too', () => {
    expect(sanitizeCustomValues(cfg, { Services: 'Weekend batch' })).toEqual({ Services: 'Weekend batch' });
  });

  /**
   * RE-OPENED 26 Dec 2026 — "not able to type any details, commitment, anything in this box."
   * This rule used to be the opposite: a label the template did not define was dropped. Both
   * of his live designs define NO custom field, so that rule left him with nothing to type,
   * which is the whole point of the note. A detail he types on one invoice is his detail.
   */
  it('KEEPS a label the template does not define — it is his detail, on his invoice', () => {
    expect(sanitizeCustomValues(cfg, [{ label: 'Secret', value: 'x' }])).toEqual({ Secret: 'x' });
  });

  it('drops blanks, so an untouched field does not overwrite the template value', () => {
    expect(sanitizeCustomValues(cfg, [{ label: 'Commitment', value: '   ' }, { label: 'Services', value: '' }]))
      .toBeNull();
  });

  it('caps a value at 300 characters, the same cap the template itself uses', () => {
    const out = sanitizeCustomValues(cfg, [{ label: 'Commitment', value: 'x'.repeat(500) }])!;
    expect(out.Commitment).toHaveLength(300);
  });

  it('nothing typed at all is null, never an empty object', () => {
    for (const raw of [null, undefined, [], {}, 'nonsense', 7]) {
      expect(sanitizeCustomValues(cfg, raw)).toBeNull();
    }
  });

  it('a template with no custom fields still takes what he types — his own designs have none', () => {
    expect(sanitizeCustomValues(defaultConfig(), [{ label: 'Commitment', value: 'x' }]))
      .toEqual({ Commitment: 'x' });
  });

  it('a value with no label is dropped — it would have nowhere to print', () => {
    expect(sanitizeCustomValues(defaultConfig(), [{ label: '   ', value: 'x' }])).toBeNull();
  });

  it('a label is capped at 60 characters, as the Builder caps its own', () => {
    const out = sanitizeCustomValues(defaultConfig(), [{ label: 'L'.repeat(200), value: 'x' }])!;
    expect(Object.keys(out)[0]).toHaveLength(60);
  });

  it('at most 20 details, the same limit the Invoice Builder allows', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ label: `L${i}`, value: 'x' }));
    expect(Object.keys(sanitizeCustomValues(defaultConfig(), many)!)).toHaveLength(20);
  });
});

describe('FB-2026-089(b) — what the invoice prints', () => {
  it('the typed value replaces the template’s fixed one', () => {
    const cfg = tplWith([{ label: 'Commitment', value: 'As agreed' }]);
    const out = withCustomValues(cfg, { Commitment: '3 free demo classes' });
    expect(out.custom_fields[0].value).toBe('3 free demo classes');
  });

  it('a field switched OFF in the design still prints when a value was typed on purpose', () => {
    const cfg = tplWith([{ label: 'Commitment', visible: false }]);
    const out = withCustomValues(cfg, { Commitment: 'Weekend batch' });
    expect(out.custom_fields[0].visible).toBe(true);
    expect(out.sections.find((s) => s.key === 'custom')!.visible).toBe(true);
  });

  /**
   * RE-OPENED 26 Dec 2026 — the half of the note that was wrong. A detail typed under a label
   * the design never names has to PRINT, or the window would be a form that throws away what
   * he puts in it. His two live designs name no field at all, so this is the only path that
   * ever runs on his system today.
   */
  it('a detail typed under a label the design does not name is APPENDED and prints', () => {
    const cfg = tplWith([]);
    const out = withCustomValues(cfg, { Commitment: '3 free demo classes' });
    expect(out.custom_fields).toEqual([{ label: 'Commitment', value: '3 free demo classes', visible: true }]);
    expect(out.sections.find((s) => s.key === 'custom')!.visible).toBe(true);
  });

  it('the design’s own fields come first, then his, in the order he typed them', () => {
    const cfg = tplWith([{ label: 'Commitment', value: 'As agreed' }]);
    const out = withCustomValues(cfg, { Commitment: 'New words', Services: 'Weekend batch', Note: 'Paid cash' });
    expect(out.custom_fields.map((c) => c.label)).toEqual(['Commitment', 'Services', 'Note']);
    expect(out.custom_fields.map((c) => c.value)).toEqual(['New words', 'Weekend batch', 'Paid cash']);
  });

  it('the template object handed in is never mutated — a published version is shared', () => {
    const cfg = tplWith([]);
    withCustomValues(cfg, { Commitment: 'x' });
    expect(cfg.custom_fields).toEqual([]);
  });

  it('a field with no typed value keeps the template’s value and its own switch', () => {
    const cfg = tplWith([{ label: 'Commitment', value: 'As agreed' }, { label: 'Services', value: 'Standard', visible: false }]);
    const out = withCustomValues(cfg, { Commitment: 'New words' });
    expect(out.custom_fields[1]).toEqual({ label: 'Services', value: 'Standard', visible: false });
  });

  it('no values at all → the template, untouched and identical', () => {
    const cfg = tplWith([{ label: 'Commitment', value: 'As agreed' }]);
    expect(withCustomValues(cfg, null)).toBe(cfg);
    expect(withCustomValues(cfg, {})).toBe(cfg);
  });

  it('the published template version is never mutated — it is shared by every invoice citing it', () => {
    const cfg = tplWith([{ label: 'Commitment', value: 'As agreed' }]);
    withCustomValues(cfg, { Commitment: 'Changed' });
    expect(cfg.custom_fields[0].value).toBe('As agreed');
    expect(cfg.sections.find((s) => s.key === 'custom')!.visible).toBe(false);
  });
});

/* ---------------------------------------------------------------- the server */

const ENROLMENT = {
  id: 50, enrolment_no: 'FRE-003', quotation_id: null, lead_id: 71, student_profile_id: 45,
  course_id: 7, branch_id: 40, vertical_id: 38, pipeline_id: null, campaign_id: null,
  counsellor_id: 1, team_id: null,
  fee_minor: 6650000, discount_minor: 1650000, net_fee_minor: 5000000, exam_fee_minor: 300000,
  discount_scope: 'level',
  lead_name: 'Yakshu', lead_phone: '+917503574006', lead_email: 'y@example.com', lead_state_id: 7,
  course_name: 'French Language', seller_legal_name: 'Tech Lingua LLP', seller_gstin: '07AAYFT1598E1ZI',
  seller_pan: null, seller_address: 'New Delhi', seller_state_id: 7,
  seller_gst_enabled: true, seller_gst_pct: 18,
};
const LEVELS = [
  { code: 'A1', label: 'French A1', fee_minor: 2050000, discount_minor: 550000 },
  { code: 'A2', label: 'French A2', fee_minor: 2050000, discount_minor: 550000 },
  { code: 'B1', label: 'French B1', fee_minor: 2550000, discount_minor: 550000 },
];

/** A db that answers the enrolment context and records every write it is asked to make. */
const serverOver = (opts: { existingInvoice?: boolean; tpl?: ReturnType<typeof tplWith> | null } = {}) => {
  const writes: Array<{ sql: string; params: unknown[] }> = [];
  const db: any = {
    one: async (sql: string, p: unknown[]) => {
      if (/FROM gst_invoice gi\s+WHERE gi\.enrolment_id/.test(sql)) return opts.existingInvoice ? { id: 9 } : null;
      if (/FROM enrolment e/.test(sql)) return { ...ENROLMENT };
      if (/FROM m_state/.test(sql)) return { name: 'Delhi', code: '07' };
      if (/FROM organisation/.test(sql)) return { id: 1 };
      return null;
    },
    query: async (sql: string, p: unknown[]) => {
      if (/FROM enrolment_level/.test(sql)) return LEVELS;
      writes.push({ sql, params: p ?? [] });
      return [{ id: '77' }];
    },
    tx: async (fn: any) => fn({
      query: async (sql: string, p: unknown[]) => { writes.push({ sql, params: p ?? [] }); return { rows: [{ id: '77' }] }; },
    }),
  };
  const resolver = { buildScopeWhere: () => 'TRUE' };
  const templates = {
    versionForScope: async () => (opts.tpl === null ? null : { id: 4, config: opts.tpl ?? tplWith([{ label: 'Commitment' }]) }),
  };
  const svc = new InvoiceService(db as any, resolver as any, {} as any, undefined, undefined, undefined, undefined, templates as any);
  return { svc, writes };
};

describe('FB-2026-089(b) — the preview behind the window', () => {
  it('SANITY: it really reaches the enrolment and builds real lines', async () => {
    const p: any = await serverOver().svc.generatePreview({ enrolment_id: 50 }, {} as any);
    expect(p.enrolment_id).toBe(50);
    expect(p.items.length).toBe(4); // three levels + the exam fee
  });

  it('writes NOTHING — "we will see everything up to this window" first', async () => {
    const { svc, writes } = serverOver();
    await svc.generatePreview({ enrolment_id: 50 }, {} as any);
    expect(writes.filter((w) => /INSERT|UPDATE|DELETE/i.test(w.sql))).toHaveLength(0);
  });

  it('shows who it is billed to and what it will add up to', async () => {
    const p: any = await serverOver().svc.generatePreview({ enrolment_id: 50 }, {} as any);
    expect(p.buyer_name).toBe('Yakshu');
    expect(p.seller_gstin).toBe('07AAYFT1598E1ZI');
    // 50,000 net course fee + 3,000 exam fee + 18% = 62,540
    expect(p.totals.total_minor).toBe(6254000);
    expect(p.amount_in_words).toMatch(/Rupees/i);
  });

  it('the lines are the ones the real create would make — each level at its own discount', async () => {
    const p: any = await serverOver().svc.generatePreview({ enrolment_id: 50 }, {} as any);
    expect(p.items.slice(0, 3).map((i: any) => i.discount_minor)).toEqual([550000, 550000, 550000]);
  });

  it('offers the template’s additional fields for him to type into', async () => {
    const p: any = await serverOver({ tpl: tplWith([{ label: 'Commitment' }, { label: 'Services' }]) })
      .svc.generatePreview({ enrolment_id: 50 }, {} as any);
    expect(p.custom_fields.map((f: any) => f.label)).toEqual(['Commitment', 'Services']);
  });

  it('and still answers when the template has none — the window opens every time', async () => {
    const p: any = await serverOver({ tpl: null }).svc.generatePreview({ enrolment_id: 50 }, {} as any);
    expect(p.existing).toBe(false);
    expect(p.custom_fields).toEqual([]);
    expect(p.items.length).toBeGreaterThan(0);
  });

  it('an enrolment that already has an invoice says so instead of pretending', async () => {
    const svc = serverOver({ existingInvoice: true }).svc;
    (svc as any).get = async () => ({ id: 9, invoice_no: 'INV-2026-27/0024', status: 'issued', buyer_name: 'Yakshu', enrolment_no: 'FRE-003' });
    const p: any = await svc.generatePreview({ enrolment_id: 50 }, {} as any);
    expect(p.existing).toBe(true);
    expect(p.invoice_no).toBe('INV-2026-27/0024');
  });

  it('it refuses a request that names no enrolment, rather than inventing one', async () => {
    await expect(serverOver().svc.generatePreview({}, {} as any)).rejects.toThrow(/receipt_id or enrolment_id/);
  });
});

describe('FB-2026-089(b) — Submit stores what was typed', () => {
  const insertOf = (writes: Array<{ sql: string; params: unknown[] }>) =>
    writes.find((w) => /INSERT INTO gst_invoice \(/.test(w.sql))!;

  it('the INSERT names custom_values and binds it as jsonb', async () => {
    const { svc, writes } = serverOver();
    await svc.create({ enrolment_id: 50, custom_values: [{ label: 'Commitment', value: '3 free demo classes' }] }, { id: 1 }, {} as any);
    const ins = insertOf(writes);
    expect(ins.sql).toMatch(/custom_values/);
    expect(ins.sql).toMatch(/\$39::jsonb/);
    expect(JSON.parse(String(ins.params[38]))).toEqual({ Commitment: '3 free demo classes' });
  });

  it('nothing typed → NULL, so the template’s own values print exactly as before', async () => {
    const { svc, writes } = serverOver();
    await svc.create({ enrolment_id: 50 }, { id: 1 }, {} as any);
    expect(insertOf(writes).params[38]).toBeNull();
  });

  // RE-OPENED 26 Dec — a detail under a label the design does not name is stored too, or the
  // window would show him something the invoice then silently dropped.
  it('a label the template does not define is stored as typed', async () => {
    const { svc, writes } = serverOver({ tpl: tplWith([{ label: 'Commitment' }]) });
    await svc.create({ enrolment_id: 50, custom_values: [{ label: 'Nonsense', value: 'x' }] }, { id: 1 }, {} as any);
    expect(JSON.parse(insertOf(writes).params[38] as string)).toEqual({ Nonsense: 'x' });
  });

  it('and so is one typed against a design that defines no field at all', async () => {
    const { svc, writes } = serverOver({ tpl: tplWith([]) });
    await svc.create({ enrolment_id: 50, custom_values: [{ label: 'Commitment', value: '3 demo classes' }] }, { id: 1 }, {} as any);
    expect(JSON.parse(insertOf(writes).params[38] as string)).toEqual({ Commitment: '3 demo classes' });
  });

  it('generate() carries the window’s values into the create', async () => {
    const { svc, writes } = serverOver();
    (svc as any).issue = async () => ({ id: 77, invoice_no: 'INV-1', status: 'issued' });
    await svc.generate({ enrolment_id: 50, custom_values: [{ label: 'Commitment', value: 'Weekend batch' }] }, { id: 1 }, {} as any);
    expect(JSON.parse(String(insertOf(writes).params[38]))).toEqual({ Commitment: 'Weekend batch' });
  });
});

describe('FB-2026-089(b) — the route the window calls', () => {
  const routeOf = (m: string) => ({
    path: Reflect.getMetadata(PATH_METADATA, (InvoiceController.prototype as any)[m]),
    verb: Reflect.getMetadata(METHOD_METADATA, (InvoiceController.prototype as any)[m]),
  });

  it('SANITY: route metadata is readable here (generate is still a POST on generate)', () => {
    expect(routeOf('generate')).toEqual({ path: 'generate', verb: RequestMethod.POST });
  });

  it('POST /invoices/generate/preview exists', () => {
    expect(routeOf('generatePreview')).toEqual({ path: 'generate/preview', verb: RequestMethod.POST });
  });
});
