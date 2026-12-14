import { institute } from './builder-data';
import { defaultDocConfig } from './builder-config';
import { DocBuilderService } from './doc-builder.service';

/**
 * FB-2026-072 (Md Alam, 13 Dec 2026) — on his "insta Fee Receipt vkp" template:
 *
 *   "this address is coming here, from where it is coming from, we have not put it anywhere. This
 *    is a second floor Vikas Puri … Institute name, no, this address is blank. It is written here,
 *    blank equal to the vertical billing address. Am I right? … Insta, no, this is a billing
 *    address, blank. There is nothing here, then it came from where it is coming from. … First you
 *    check where this address is coming from, fix it."
 *
 * Checked read-only on his own data: template 18 is scoped branch 40 Vikaspuri / vertical 39
 * INSTA VKP; vertical 39's `billing_address` is NULL; branch 40's address is
 * "A 11 2nd Floor Vikaspuri". `institute()` read `billing_address || b_address`, so an Insta
 * Infotech receipt printed the Vikaspuri BRANCH's address — a different brand's, and flatly
 * contrary to the field's own hint ("Blank = the vertical's billing address").
 *
 * The vertical is the brand that issues the document: when one is chosen, its billing address is
 * the address, blank included. The branch's address is for a document with no vertical at all.
 */
describe('FB-2026-072 — the header address is the vertical\'s, never the branch\'s', () => {
  /** His live rows. */
  const insta = {
    org_name: 'Tech Lingua', branch_name: 'Vikaspuri', b_address: 'A 11 2nd Floor Vikaspuri ',
    b_phone: null, b_email: null, b_gstin: null,
    vertical_name: 'INSTA VKP', display_name: 'Insta Infotech', billing_address: null,
    v_phone: '+918506067041', v_callback: '+918920150908', v_email: null, v_gstin: null,
  };
  const bcl = { ...insta, vertical_name: 'BCL VKP', display_name: 'British College of Language',
    billing_address: 'A 11 2nd Floor Metro Pillar no. 631, VikasPuri New Delhi 110018.' };
  const dbOf = (row: unknown) => ({ one: jest.fn(async () => row), query: jest.fn(async () => []) }) as any;

  it('a vertical with no billing address prints NO address — not the branch\'s', async () => {
    expect((await institute(dbOf(insta), 40, 39)).institute_address).toBe('');
  });

  it('a vertical that HAS one still prints its own, unchanged', async () => {
    expect((await institute(dbOf(bcl), 40, 38)).institute_address)
      .toBe('A 11 2nd Floor Metro Pillar no. 631, VikasPuri New Delhi 110018.');
  });

  it('with no vertical chosen the branch address is still used', async () => {
    expect((await institute(dbOf(insta), 40, null)).institute_address).toBe('A 11 2nd Floor Vikaspuri ');
  });

  it('the phone keeps its branch fallback — FB-2026-068(a) is untouched', async () => {
    const f = await institute(dbOf({ ...insta, v_phone: null, b_phone: '011-2222 2222' }), 40, 39);
    expect(f.institute_phone).toBe('+918920150908');                 // the callback number first
    const noneOfItsOwn = await institute(dbOf({ ...insta, v_phone: null, v_callback: null, b_phone: '011-2222 2222' }), 40, 39);
    expect(noneOfItsOwn.institute_phone).toBe('011-2222 2222');      // then the branch's
  });

  it('the previewed receipt no longer carries the branch address', async () => {
    const db: any = { one: jest.fn(async (sql: string) => (/FROM organisation/.test(sql) ? insta : null)), query: jest.fn(async () => []) };
    const pdf = (await new DocBuilderService(db).preview('fee_receipt', defaultDocConfig('fee_receipt'), null, { branch_id: 40, vertical_id: 39 })).toString('latin1');
    expect(pdf).toContain('Insta Infotech');
    expect(pdf).not.toContain('2nd Floor Vikaspuri');
  });

  it('an address typed on the template itself always wins over both', async () => {
    const db: any = { one: jest.fn(async (sql: string) => (/FROM organisation/.test(sql) ? insta : null)), query: jest.fn(async () => []) };
    const cfg: any = defaultDocConfig('fee_receipt');
    cfg.branding = { ...cfg.branding, address: 'Shop 4, Rajouri Garden, New Delhi' };
    const pdf = (await new DocBuilderService(db).preview('fee_receipt', cfg, null, { branch_id: 40, vertical_id: 39 })).toString('latin1');
    expect(pdf).toContain('Rajouri Garden');
    expect(pdf).not.toContain('2nd Floor Vikaspuri');
  });
});
