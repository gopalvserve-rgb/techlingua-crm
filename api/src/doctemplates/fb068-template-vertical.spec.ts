import { institute } from './builder-data';
import { defaultDocConfig } from './builder-config';
import { DocBuilderService } from './doc-builder.service';

/**
 * FB-2026-068(a) (Md Alam, 11 Dec 2026) — a receipt template scoped to Vikaspuri / Insta VKP
 * printed "British College of Language":
 *
 *   "this is wrong, this is British College of Language … we have selected Insta VKP … THIS IS
 *    NOT CALLING THE VERTICAL … where did the British language come from? Check from where it
 *    came from."
 *
 * It came from `sampleDocData`, the preview's stand-in record, whose institute is hard-coded
 * "British College of Language" at Vikaspuri — so every template previewed on sample data showed
 * BCL whatever vertical it was built for. The preview now takes the template's OWN branch and
 * vertical and reads that vertical's identity (display name, address, phone, email, GSTIN, logo).
 *
 * Also his "its CALLBACK NUMBER is used in automation — this is the phone number that should be
 * printed there": a vertical set up for SMS has `callback_phone` and often nothing in `phone`.
 */
describe('FB-2026-068(a) — a template prints its OWN vertical', () => {
  const vertical = {
    org_name: 'Tech Lingua', branch_name: 'Vikaspuri', b_address: 'Branch address', b_phone: '011-2222 2222', b_email: 'branch@example.in',
    vertical_name: 'Insta VKP', display_name: 'Insta Infotech', billing_address: 'A-11, Vikaspuri, New Delhi',
    v_phone: null, v_callback: '+91 92055 00000', v_email: 'info@instainfotech.in', v_gstin: '07BBBBB1111B1Z2', b_gstin: '07AAAAA0000A1Z5',
  };

  it('reads the vertical\'s display name, address and GSTIN — not the organisation\'s', async () => {
    const db: any = { one: jest.fn(async () => vertical), query: jest.fn(async () => []) };
    const f = await institute(db, 40, 39);
    expect(f.institute_name).toBe('Insta Infotech');
    expect(f.vertical_name).toBe('Insta VKP');
    expect(f.institute_address).toBe('A-11, Vikaspuri, New Delhi');
    expect(f.institute_gstin).toBe('07BBBBB1111B1Z2');
  });

  it('falls back to the vertical\'s CALLBACK number before the branch\'s number', async () => {
    const db: any = { one: jest.fn(async () => vertical), query: jest.fn(async () => []) };
    expect((await institute(db, 40, 39)).institute_phone).toBe('+91 92055 00000');
    // its own number still wins when it has one
    const withPhone: any = { one: jest.fn(async () => ({ ...vertical, v_phone: '+91 98100 11111' })), query: jest.fn(async () => []) };
    expect((await institute(withPhone, 40, 39)).institute_phone).toBe('+91 98100 11111');
  });

  it('the sample-data preview prints the selected vertical, not "British College of Language"', async () => {
    const db: any = {
      one: jest.fn(async (sql: string) => (/FROM organisation/.test(sql) ? vertical : null)),
      query: jest.fn(async () => []),
    };
    const svc = new DocBuilderService(db);
    const pdf = (await svc.preview('fee_receipt', defaultDocConfig('fee_receipt'), null, { branch_id: 40, vertical_id: 39 })).toString('latin1');
    expect(pdf).toContain('Insta Infotech');
    expect(pdf).not.toContain('British College of Language');
    // the vertical's own address and callback number travel with it
    expect(pdf).toContain('A-11, Vikaspuri, New Delhi');
    expect(pdf).toContain('92055 00000');
  });

  it('with no branch or vertical chosen the preview is the plain sample, as before', async () => {
    const db: any = { one: jest.fn(async () => null), query: jest.fn(async () => []) };
    const pdf = (await new DocBuilderService(db).preview('fee_receipt', defaultDocConfig('fee_receipt'), null)).toString('latin1');
    expect(pdf).toContain('British College of Language');
    expect(db.one).not.toHaveBeenCalled();
  });

  it('a vertical that has no address prints none — the preview never fills the gap with the sample', async () => {
    const bare = { ...vertical, billing_address: null, b_address: null, display_name: null };
    const db: any = { one: jest.fn(async (sql: string) => (/FROM organisation/.test(sql) ? bare : null)), query: jest.fn(async () => []) };
    const pdf = (await new DocBuilderService(db).preview('fee_receipt', defaultDocConfig('fee_receipt'), null, { vertical_id: 39 })).toString('latin1');
    expect(pdf).toContain('Insta VKP');                                  // the name falls back to the vertical's own
    expect(pdf).not.toContain('A-11, 2nd Floor, Vikaspuri, New Delhi');  // the SAMPLE address is gone
  });
});
