import { InvoiceService } from './invoice.service';
import { defaultConfig } from '../invoicetemplates/template-config';
import { sampleTplData } from '../invoicetemplates/template-data';
import { renderInvoiceTemplate } from '../invoicetemplates/template-render';

/**
 * FB-2026-082 (Md Alam, 18 Dec 2026, Administration › Fee Invoice Builder):
 *
 *   "GST is our by default, whether we click it or not, it is fine … C GST is done, S GST is
 *    done, I GST is done … 50,000 is the total amount. Now look, here the grand total is 59,000,
 *    18% GST is automatically added. Whether we have turned off the GST — if it is off, then it
 *    should not be calculated. When we want, the branch in which we will do GST on; if it is off,
 *    then GST should not be calculated. Then please fix it once."
 *
 * He is right, and it was worse than he knew: `invoice.service.ts` put a HARD-CODED `gst_pct: 18`
 * on both auto-pulled enrolment lines (course fee and exam fee), and the product carried no
 * switch anywhere to turn GST off. Migration 150 puts the switch and the rate on the VERTICAL,
 * beside the GSTIN — the granularity he asked for ("the branch in which we will do GST on").
 *
 * The rules these tests hold to:
 *   · GST off  → every line is taxed at 0%, whatever the caller sends, and the grand total is
 *     the fee (his 50,000, not 59,000);
 *   · GST on   → exactly today's behaviour, at the vertical's own rate;
 *   · the switch belongs to the VERTICAL, so a stale screen cannot put tax back on;
 *   · an invoice carrying no tax prints no empty CGST / SGST / IGST lines.
 */

const svc = () => new InvoiceService(
  {} as any, {} as any, {} as any,
);

const line = (gst: number | string = 18) => ([{ description: 'Korean Language — course fee', qty: 1, unit_price: '50000', gst_pct: gst }]);

describe('FB-2026-082 — a vertical that does not charge GST raises an invoice with no GST', () => {
  it('GST ON at 18%: 50,000 becomes 59,000 — the behaviour he saw, unchanged', () => {
    const items = svc().normaliseItems(line(18), 'intra', { enabled: true, pct: 18 });
    expect(items[0].computed.taxable_minor).toBe(5_000_000);
    expect(items[0].computed.cgst_minor).toBe(450_000);
    expect(items[0].computed.sgst_minor).toBe(450_000);
    expect(items[0].computed.igst_minor).toBe(0);
    expect(items[0].computed.total_minor).toBe(5_900_000);
  });

  it('GST OFF: the same line is 50,000 and not a paisa of tax', () => {
    const items = svc().normaliseItems(line(18), 'intra', { enabled: false, pct: 18 });
    expect(items[0].gst_pct).toBe(0);
    expect(items[0].computed.taxable_minor).toBe(5_000_000);
    expect(items[0].computed.cgst_minor).toBe(0);
    expect(items[0].computed.sgst_minor).toBe(0);
    expect(items[0].computed.igst_minor).toBe(0);
    expect(items[0].computed.total_minor).toBe(5_000_000);
  });

  it('GST OFF beats whatever the caller sends — the switch is the vertical’s, not the screen’s', () => {
    for (const sent of [18, '28', 5, '0']) {
      const items = svc().normaliseItems(line(sent), 'intra', { enabled: false, pct: 18 });
      expect(items[0].gst_pct).toBe(0);
      expect(items[0].computed.total_minor).toBe(5_000_000);
    }
  });

  it('GST OFF holds for an INTER-state invoice too (no IGST either)', () => {
    const items = svc().normaliseItems(line(18), 'inter', { enabled: false, pct: 18 });
    expect(items[0].computed.igst_minor).toBe(0);
    expect(items[0].computed.total_minor).toBe(5_000_000);
  });

  it('with no policy passed at all, nothing changes — the caller’s rate still applies', () => {
    const items = svc().normaliseItems(line(18), 'intra');
    expect(items[0].computed.total_minor).toBe(5_900_000);
  });

  it('a vertical on a non-18 rate is honoured when GST is on', () => {
    const items = svc().normaliseItems(line(5), 'intra', { enabled: true, pct: 5 });
    expect(items[0].computed.cgst_minor).toBe(125_000);
    expect(items[0].computed.total_minor).toBe(5_250_000);
  });

  it('a printed invoice with no tax shows no empty CGST / SGST / IGST lines', () => {
    const cfg = defaultConfig('professional');
    const data = sampleTplData('intra');
    // what a GST-off invoice looks like: taxable == grand total, every tax figure zero,
    // on the lines as well as in the summary
    data.items = data.items.map((it) => ({ ...it, gst_pct: 0, cgst_minor: 0, sgst_minor: 0, igst_minor: 0, total_minor: it.taxable_minor }));
    data.sums = { ...data.sums, cgst: 0, sgst: 0, igst: 0, taxable: 5_000_000, grand_total: 5_000_000 };
    const text = renderInvoiceTemplate(cfg, data).toString('latin1');
    expect(text).not.toContain('CGST');
    expect(text).not.toContain('SGST');
    expect(text).not.toContain('IGST');
    expect(text).toContain('Grand Total');
  });

  it('a printed invoice that DOES carry tax still shows its CGST and SGST lines', () => {
    const text = renderInvoiceTemplate(defaultConfig('professional'), sampleTplData('intra')).toString('latin1');
    expect(text).toContain('CGST');
    expect(text).toContain('SGST');
  });
});
