/**
 * FB-2026-065 (re-opened 11 Dec 2026) — the client, after Admissions & Enrolment got the number:
 *   "also do the same things in Sale Closure and Fee Management and ralevant sub module of
 *    'finance and collection' | Fee Invoices | Fee Collection | Online Payments | Payment Plans |
 *    Fee Management"
 *
 * Six screens, one control. These tests pin (a) that the shared PhoneActions body draws the number
 * and the four quick actions and resolves the Cloud-API number the way the lead row does, and
 * (b) that each of the six lists carries a "Phone & Actions" column in the agreed place — right
 * after the row's Student / Buyer column, never at the end — so a column and its cell can never
 * drift apart again (the bug behind FB-2026-065 in the first place was a cell that did not line
 * up with what the user was looking for).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { PhoneActions } from './contactactions';
import { enrolmentColumns } from './enrolmentfees';

// the screens' own source, the way listaudit.test.tsx reads it
const RAW = (import.meta as unknown as { glob: (p: string, o: object) => Record<string, string> }).glob('./*.tsx', { query: '?raw', import: 'default', eager: true });

describe('FB-2026-065 (re-opened) — PhoneActions, the one control the money screens share', () => {
  afterEach(() => cleanup());

  it('prints the number and the call / copy / WhatsApp actions', () => {
    render(<PhoneActions phone="9876543210" whatsapp="9876543210" />);
    expect(screen.getByText('9876543210')).toBeTruthy();
    expect(screen.getByTestId('contact-quick-actions')).toBeTruthy();
    expect(screen.getByLabelText('Call').getAttribute('href')).toBe('tel:+9876543210');
    expect(screen.getByLabelText('WhatsApp').getAttribute('href')).toBe('https://wa.me/9876543210');
    expect(screen.getByLabelText('Copy number')).toBeTruthy();
  });

  it('shows an em dash, and no call/WhatsApp link, when the row has no number', () => {
    render(<PhoneActions phone={null} whatsapp={null} onWaCloud={vi.fn()} />);
    expect(screen.getByTestId('phone-actions').textContent).toContain('—');
    expect(screen.queryByLabelText('Call')).toBeNull();
    expect(screen.queryByLabelText('WhatsApp')).toBeNull();
    expect(screen.queryByTestId('cqa-wa-cloud')).toBeNull();
  });

  it('hands the WhatsApp number to the Cloud API chat when there is one', () => {
    const onWaCloud = vi.fn();
    render(<PhoneActions phone="9000000001" whatsapp="9000000002" onWaCloud={onWaCloud} />);
    screen.getByTestId('cqa-wa-cloud').click();
    expect(onWaCloud).toHaveBeenCalledWith('9000000002');
  });

  it('falls back to the mobile for the Cloud API chat when no WhatsApp number is saved', () => {
    const onWaCloud = vi.fn();
    render(<PhoneActions phone="9000000001" whatsapp={null} onWaCloud={onWaCloud} />);
    screen.getByTestId('cqa-wa-cloud').click();
    expect(onWaCloud).toHaveBeenCalledWith('9000000001');
  });

  it('leaves the Cloud button out when the screen cannot open Live Chat', () => {
    // useWaCloudChat() returns undefined with no Shell around the list, or without message.read
    render(<PhoneActions phone="9000000001" whatsapp="9000000002" />);
    expect(screen.queryByTestId('cqa-wa-cloud')).toBeNull();
  });
});

/**
 * The six lists declare their headers as literal arrays in their own files. Rather than copy
 * those arrays here (where they would quietly rot), read the source and assert on what the
 * screens actually say: "Phone & Actions" must exist exactly once per list and must sit directly
 * after that list's own student/buyer column, never at the end beside Actions.
 */
const SCREENS: Array<{ label: string; file: string; marker: string; after: string }> = [
  { label: 'Fee Collection (Fee Receipt Records)', file: 'sprint5.tsx', marker: "'Receipt', 'Student'", after: 'Student' },
  { label: 'Fee Invoices', file: 'invoices.tsx', marker: "'Invoice #', 'Date', 'Buyer'", after: 'Buyer' },
  { label: 'Online Payments', file: 'payments.tsx', marker: "'Enrolment', 'Student', 'Phone & Actions', 'Amount'", after: 'Student' },
  { label: 'Payment Plans', file: 'paymentplans.tsx', marker: "'Enrolment', 'Student', 'Phone & Actions', 'Type'", after: 'Student' },
  { label: 'Fee Management', file: 'paymentplans.tsx', marker: "'Student', 'Phone & Actions', 'Roll Number'", after: 'Student' },
];

/** The `cols={[ ... ]}` array that begins with `marker`, as a list of header strings. */
function colsOf(file: string, marker: string): string[] {
  const src = RAW[`./${file}`];
  expect(src, `${file} not in the source glob`).toBeTruthy();
  const at = src.indexOf(marker);
  expect(at, `${marker} not found in ${file}`).toBeGreaterThan(-1);
  const open = src.lastIndexOf('[', at);
  const close = src.indexOf(']', at);
  return src.slice(open + 1, close).split(',').map((x: string) => x.trim().replace(/^'|'$/g, ''));
}

describe('FB-2026-065 (re-opened) — the column sits right after the student on every screen', () => {
  for (const s of SCREENS) {
    it(`${s.label} carries Phone & Actions straight after ${s.after}`, () => {
      const cols = colsOf(s.file, s.marker);
      expect(cols.filter((c) => c === 'Phone & Actions')).toHaveLength(1);
      const i = cols.indexOf('Phone & Actions');
      expect(cols[i - 1]).toBe(s.after);
      expect(cols[cols.length - 1]).toBe('Actions');
    });
  }

  it('Sale Closure opts in through the shared enrolment columns', () => {
    const cols = enrolmentColumns({ showOwner: true, showPhone: true });
    expect(cols[cols.indexOf('Phone & Actions') - 1]).toBe('Student');
    expect(cols).toContain('Counsellor');
  });

  it('a list that did not ask for it is still untouched', () => {
    expect(enrolmentColumns({ showOwner: true })).not.toContain('Phone & Actions');
  });
});
