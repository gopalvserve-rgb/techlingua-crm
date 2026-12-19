/**
 * FB-2026-081 and FB-2026-082 (client, 18 Dec 2026) — the two screen-side halves.
 *
 * FB-081: "the size of the logo — you have given the option to increase or decrease [on the fee
 *          receipt], you have to put that option, because the size of the logo is very small, we
 *          have to increase the size of the logo."
 *          (The right / centre overlap he reports in the same recording is in the renderer:
 *           api `fb081-invoice-institute-align.spec.ts`.)
 *
 * FB-082: "GST is our by default, whether we click it or not … if it is off, then it should not
 *          be calculated … the branch in which we will do GST on."
 *          (The arithmetic is in the api: `fb082-vertical-gst-toggle.spec.ts`. Here: the switch
 *           exists on the vertical, beside its GST Number, and the edit form sends it.)
 */
import { describe, it, expect } from 'vitest';

const RAW = (import.meta as unknown as { glob: (p: string, o: object) => Record<string, string> })
  .glob('./*.tsx', { query: '?raw', import: 'default', eager: true });
const BUILDER = RAW['./invoicebuilder.tsx']!;
const DOCS = RAW['./documents.tsx']!;
const DYN = RAW['./dyn.tsx']!;

describe('FB-2026-081 — the invoice logo has a size of its own', () => {
  it('Branding & Header offers a logo width and a logo height', () => {
    expect(BUILDER).toContain('data-testid="ib-logo-w"');
    expect(BUILDER).toContain('data-testid="ib-logo-h"');
    expect(BUILDER).toMatch(/setB\(\{ logo_w: Number\(e\.target\.value\) \}\)/);
    expect(BUILDER).toMatch(/setB\(\{ logo_h: Number\(e\.target\.value\) \}\)/);
  });

  it('they are on the config, so they are saved with the template', () => {
    expect(BUILDER).toContain('logo_w: number; logo_h: number');
  });

  it('they only show when there is a logo to size', () => {
    expect(BUILDER).toContain('{cfg.branding.show_logo ? (');
  });

  it('it says the logo is fitted, not stretched — the FB-034(a) lesson', () => {
    expect(BUILDER).toContain('The logo is fitted inside this box');
  });
});

describe('FB-2026-082 — GST is the vertical’s own switch', () => {
  it('there is a Charge GST switch and a rate, on the vertical', () => {
    expect(DOCS).toContain('export function VerticalGstEditor');
    expect(DOCS).toContain('data-testid="vert-gst-enabled"');
    expect(DOCS).toContain('data-testid="vert-gst-pct"');
    expect(DOCS).toContain('GST on this vertical');
  });

  it('it says in plain words what OFF means, and that issued invoices are untouched', () => {
    expect(DOCS).toContain('No CGST, SGST or IGST is added');
    expect(DOCS).toContain('Invoices already issued are not changed');
  });

  it('the rate is disabled while GST is off, so a stale number cannot look live', () => {
    const ed = DOCS.slice(DOCS.indexOf('export function VerticalGstEditor'), DOCS.indexOf('export function VerticalBanksEditor'));
    expect(ed).toContain('disabled={!enabled}');
  });

  it('the Edit Vertical form shows it and sends it', () => {
    expect(DYN).toContain('<VerticalGstEditor');
    expect(DYN).toContain('gst_enabled: gstRef.current.enabled');
    expect(DYN).toContain('gst_pct: Number(gstRef.current.pct) || 0');
  });

  it('it defaults to ON at 18% — exactly what every vertical does today', () => {
    expect(DYN).toContain("gstRef = useRef<{ enabled: boolean; pct: string }>({ enabled: true, pct: '18' })");
    expect(DYN).toContain('edit.gst_enabled !== false');
  });
});
