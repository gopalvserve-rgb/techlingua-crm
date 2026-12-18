/**
 * FB-2026-076 (client, 16 Dec 2026, Administration › Notification Settings) — the two halves of
 * that note that are ours to build:
 *
 *  (i)  "here you can put a view of the table, you can put a scroller — it is going up the entire
 *        screen." Twenty-odd events of identical checkboxes, and the column header goes up with
 *        them, so half way down the table there is no telling which tick is which.
 *  (ii) "where will we set their WhatsApp number? … whenever we create a user, then the WhatsApp
 *        number there … here there is an email, contact number for the leads — it will go in this
 *        space, you will have to make it in the same section."
 *
 * (iii) the per-event SMS text and (iv) the vertical-wise sender WhatsApp / email are NOT built —
 * they decide what leaves the system and from which number, and they are with the owner.
 */
import { describe, it, expect } from 'vitest';
import { SPEC_FORMS } from './forms';
// `./styles.css?raw` comes back EMPTY under this vitest config (CSS processing is off) — read the
// file itself, exactly as fb009-page-scroll.test.tsx does.
// @ts-ignore node is available in the vitest (node) environment; the web tsconfig has no @types/node
import { readFileSync } from 'node:fs';
declare const __dirname: string;

const RAW = (import.meta as unknown as { glob: (p: string, o: object) => Record<string, string> })
  .glob('./*.tsx', { query: '?raw', import: 'default', eager: true });
const NSET = RAW['./notifsettings.tsx']!;
const DYN = RAW['./dyn.tsx']!;

describe('FB-2026-076 (i) — the Events table keeps its column header', () => {
  it('uses the post-FB-2026-009 box, so the PAGE still scrolls and the header sticks to it', () => {
    expect(NSET).toContain('<div className="tbl-scroll">');
    // the old `scroll-x` scrollport is what stopped `thead th{position:sticky}` resolving
    expect(NSET).not.toContain('<div className="scroll-x">\n          <table className="tbl nset-tbl"');
  });

  it('the sticky-header rule it relies on is still in the stylesheet', () => {
    const css = String(readFileSync(`${__dirname}/styles.css`));
    expect(css).toContain('.tbl-scroll .tbl thead th{position:sticky;top:0');
    expect(css).toContain('.tbl-scroll{max-height:none;overflow:visible}');
  });
});

describe('FB-2026-076 (ii) — a WhatsApp number on the user record', () => {
  it('sits in the same section as the contact number on Add User', () => {
    const f = SPEC_FORMS['admin.users']!.fields as Array<{ label: string; type: string }>;
    const labels = f.map((x) => x.label);
    expect(labels).toContain('WhatsApp Number');
    expect(labels.indexOf('WhatsApp Number')).toBe(labels.indexOf('Contact Number for Leads') + 1);
    expect(f.find((x) => x.label === 'WhatsApp Number')!.type).toBe('tel');
  });

  it('is optional, and says what empty means', () => {
    const f = SPEC_FORMS['admin.users']!.fields.find((x: any) => x.label === 'WhatsApp Number') as any;
    expect(f.req).toBeFalsy();
    expect(String(f.hint)).toContain('empty = the login mobile');
  });

  it('is sent on create and on edit, and prefilled when the user is opened', () => {
    expect(RAW['./forms.tsx']!).toContain("whatsapp_phone: vals['WhatsApp Number'] || undefined");
    expect(DYN).toContain("whatsapp_phone: vals['WhatsApp Number'] || null");
    expect(DYN).toContain("'WhatsApp Number': edit.whatsapp_phone ?? ''");
  });

  it('Notification Settings now says where the WhatsApp alert actually goes', () => {
    expect(NSET).toContain('Administration › Users › Edit user');
    expect(NSET).toContain('login mobile while that is empty');
  });
});
