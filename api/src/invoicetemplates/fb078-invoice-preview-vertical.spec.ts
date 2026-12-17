import { InvoiceTemplateService } from './invoice-template.service';
import { defaultConfig } from './template-config';

/**
 * FB-2026-078 (Md Alam, 16 Dec 2026, Administration › Fee Invoice Builder):
 *
 *   "BCL Invoice VKP … this name is wrong, this address is wrong, I don't know where it is …
 *    now look here, vertical has changed, this Insta VKP is also a vertical — look, this name is
 *    still coming, British College of Language … by default it is picking up from vertical, then
 *    call it from vertical."
 *
 * The same hard-coded sample institute FB-2026-068(a) fixed for the fee RECEIPT: with no invoice
 * picked, the builder previewed `sampleTplData`, whose seller is "British College of Language",
 * whatever vertical the template applied to. The preview now carries the template's own branch /
 * vertical and prints THAT vertical's identity.
 */
describe('FB-2026-078 — the invoice preview prints the template\'s own vertical', () => {
  const insta = {
    org_name: 'Tech Lingua LLP', branch_name: 'Vikaspuri', b_address: 'A-11, 2nd Floor, Vikaspuri',
    b_phone: '011-2222 2222', b_email: 'branch@example.in', b_gstin: '07AAAAA0000A1Z5',
    vertical_name: 'Insta VKP', display_name: 'Insta Infotech', billing_address: 'C-7, Vikaspuri, New Delhi 110018',
    v_phone: null, v_callback: '+91 92055 00000', v_email: 'info@instainfotech.in', v_gstin: '07BBBBB1111B1Z2',
  };
  const dbOf = (row: unknown) => ({ one: jest.fn(async () => row), query: jest.fn(async () => []) }) as never;

  it('prints the vertical\'s name and address instead of the sample institute', async () => {
    const svc = new InvoiceTemplateService(dbOf(insta));
    const pdf = (await svc.preview(defaultConfig('professional'), null, 'intra',
      { branch_id: 40, vertical_id: 38 })).toString('latin1');
    expect(pdf).toContain('Insta Infotech');
    expect(pdf).not.toContain('British College of Language');
    expect(pdf).toContain('C-7, Vikaspuri, New Delhi 110018');
  });

  it('uses the vertical\'s callback number and GSTIN when it has no number of its own', async () => {
    const svc = new InvoiceTemplateService(dbOf(insta));
    const pdf = (await svc.preview(defaultConfig('professional'), null, 'intra',
      { branch_id: 40, vertical_id: 38 })).toString('latin1');
    expect(pdf).toContain('92055 00000');
    expect(pdf).toContain('07BBBBB1111B1Z2');
  });

  it('a branch-only template prints the branch, with no vertical identity invented', async () => {
    const branchOnly = { ...insta, vertical_name: null, display_name: null, billing_address: null, v_phone: null, v_callback: null, v_email: null, v_gstin: null };
    const svc = new InvoiceTemplateService(dbOf(branchOnly));
    const pdf = (await svc.preview(defaultConfig('professional'), null, 'intra', { branch_id: 40 })).toString('latin1');
    expect(pdf).toContain('Tech Lingua LLP');
    expect(pdf).not.toContain('British College of Language');
    expect(pdf).toContain('A-11, 2nd Floor, Vikaspuri');
  });

  it('with no branch or vertical chosen it is the plain sample, exactly as before', async () => {
    const db = { one: jest.fn(async () => null), query: jest.fn(async () => []) } as never;
    const svc = new InvoiceTemplateService(db);
    const pdf = (await svc.preview(defaultConfig('professional'), null, 'intra')).toString('latin1');
    expect(pdf).toContain('British College of Language');
    expect((db as unknown as { one: jest.Mock }).one).not.toHaveBeenCalled();
  });

  it('still renders when the identity lookup fails — a preview must never 500', async () => {
    const db = { one: jest.fn(async () => { throw new Error('db down'); }), query: jest.fn(async () => []) } as never;
    const svc = new InvoiceTemplateService(db);
    const pdf = await svc.preview(defaultConfig('professional'), null, 'intra', { vertical_id: 38 });
    expect(pdf.length).toBeGreaterThan(1000);
  });
});
