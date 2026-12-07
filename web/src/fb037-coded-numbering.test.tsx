/**
 * FB-2026-037 (client, re-opened 6 Dec 2026) — "YES i want this i dont want year in any series so
 * make it editable".
 *
 * Administration › Settings › Numbering series held only the typed-prefix series (RC-, INV-, ADM-,
 * STU-…). The three CODE-based identifiers — Student ID, Roll Number, Enrolment Number — were built
 * from his master codes and appeared nowhere, which is exactly why he could not find them. They are
 * a second table on that card now, each with an editor for the two things the format decides: the
 * year, and the digits. Also: an 'fy' series (INV-, REF-, SID-, ROY-) used to print "Every month"
 * in the Resets column and had no option of its own in the dialog, so the one screen he would go to
 * in order to take the year OUT of those series could not even show what they were set to.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { NumberingCard, CodedNumberingModal } from './sprint5';

vi.mock('./auth', () => ({ useAuth: () => ({ can: () => true, me: { user: { id: 7, name: 'Asha Rao' } } }) }));
const REF = { branches: [], verticals: [], courses: [], users: [], statuses: [], loaded: true, reload: () => undefined };
const toast = vi.fn();
vi.mock('./refdata', async (orig) => {
  const actual = await orig<typeof import('./refdata')>();
  return { ...actual, useRef_: () => REF, toast: (...a: any[]) => (toast as any)(...a) };
});

const DATA = {
  kinds: [{ key: 'quotation', label: 'Quotations' }, { key: 'invoice', label: 'GST Tax Invoices' }],
  series: [
    { id: 1, kind: 'quotation', branch_id: null, vertical_id: null, prefix: 'QT-', suffix: '', next_number: 4, padding: 4, reset_period: 'yearly', period_token: '2026', label: 'Quotations', preview: 'QT-2026/0004' },
    { id: 2, kind: 'invoice', branch_id: null, vertical_id: null, prefix: 'INV-', suffix: '', next_number: 1, padding: 4, reset_period: 'fy', period_token: '2026-27', label: 'GST Tax Invoices', preview: 'INV-2026-27/0001' },
  ],
  coded: [
    { scope: 'student', label: 'Student IDs (code-based)', code_from: 'the Student ID centre code in Settings', include_year: true, padding: 3, configured: false, example_code: 'VKP01', preview: 'VKP01-2026-024' },
    { scope: 'roll', label: 'Roll Numbers', code_from: "the vertical's Code in Masters › Verticals", include_year: true, padding: 3, configured: false, example_code: 'BCL_VKP01', preview: 'BCL_VKP01-2026-025' },
    { scope: 'enrolment', label: 'Enrolment Numbers', code_from: "the course's Code in Masters › Courses", include_year: false, padding: 3, configured: true, example_code: 'JP05', preview: 'JP05-005' },
  ],
};

const post = vi.fn(() => Promise.resolve({ ok: true }));
vi.mock('./api', () => ({
  api: { get: () => Promise.resolve(DATA), post: (...a: any[]) => (post as any)(...a), patch: vi.fn(), del: vi.fn(() => Promise.resolve({})), put: vi.fn() },
  getToken: () => 't',
}));

const cellTexts = () => [...document.querySelectorAll('td')].map((t) => t.textContent?.trim() ?? '');
beforeEach(() => { cleanup(); post.mockClear(); toast.mockClear(); });

describe('FB-2026-037 — the code-based numbers are on the Numbering series screen', () => {
  it('lists all three with where their code comes from and what the next one looks like', async () => {
    render(<NumberingCard />);
    await waitFor(() => expect(screen.getByText('Roll Numbers')).toBeTruthy());
    expect(screen.getByText('Student IDs (code-based)')).toBeTruthy();
    expect(screen.getByText('Enrolment Numbers')).toBeTruthy();
    const txt = cellTexts();
    expect(txt.some((t) => t.includes('BCL_VKP01-2026-025'))).toBe(true);
    expect(txt.some((t) => t.includes('Masters'))).toBe(true);
  });

  it('says plainly whether the year is in the number', async () => {
    render(<NumberingCard />);
    await waitFor(() => expect(screen.getByText('Roll Numbers')).toBeTruthy());
    // the enrolment series has it switched off in this fixture
    expect(cellTexts().some((t) => t.includes('JP05-005'))).toBe(true);
    expect(screen.getAllByText('Yes').length).toBe(2);
    expect(screen.getAllByText('No').length).toBe(1);
  });

  it('every one of them has an Edit button', async () => {
    render(<NumberingCard />);
    await waitFor(() => expect(screen.getByText('Roll Numbers')).toBeTruthy());
    for (const s of ['student', 'roll', 'enrolment']) expect(screen.getByTestId(`num-coded-edit-${s}`)).toBeTruthy();
  });

  it('an fy series no longer claims it resets every month', async () => {
    render(<NumberingCard />);
    await waitFor(() => expect(screen.getByText('GST Tax Invoices')).toBeTruthy());
    expect(cellTexts().some((t) => t.includes('Every financial year'))).toBe(true);
    expect(cellTexts()).not.toContain('Every month');
  });
});

describe('FB-2026-037 — the editor', () => {
  const coded = DATA.coded[1];

  it('previews the number as you take the year out', () => {
    render(<CodedNumberingModal initial={coded} onClose={() => undefined} />);
    expect(screen.getByTestId('num-coded-preview').textContent).toBe(`BCL_VKP01-${new Date().getFullYear()}-001`);
    fireEvent.click(screen.getByTestId('num-coded-year'));
    expect(screen.getByTestId('num-coded-preview').textContent).toBe('BCL_VKP01-001');
  });

  it('previews the digits too', () => {
    render(<CodedNumberingModal initial={coded} onClose={() => undefined} />);
    fireEvent.click(screen.getByTestId('num-coded-year'));
    fireEvent.change(screen.getByTestId('num-coded-padding'), { target: { value: '5' } });
    expect(screen.getByTestId('num-coded-preview').textContent).toBe('BCL_VKP01-00001');
  });

  it('saves the scope, the year switch and the digits — and nothing else', async () => {
    render(<CodedNumberingModal initial={coded} onClose={() => undefined} />);
    fireEvent.click(screen.getByTestId('num-coded-year'));
    fireEvent.click(screen.getByTestId('num-coded-save'));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post).toHaveBeenCalledWith('/numbering/coded', { scope: 'roll', include_year: false, padding: 3 });
  });

  it('says that numbers already issued do not change', () => {
    render(<CodedNumberingModal initial={coded} onClose={() => undefined} />);
    expect(document.body.textContent).toMatch(/already issued keep the number they were given/);
    expect(document.body.textContent).toMatch(/can never repeat a number you have given out/);
  });

  it('a save that fails shows the reason instead of closing quietly', async () => {
    post.mockImplementationOnce(() => Promise.reject(new Error('Digits must be between 0 and 12')));
    const onClose = vi.fn();
    render(<CodedNumberingModal initial={coded} onClose={onClose} />);
    fireEvent.click(screen.getByTestId('num-coded-save'));
    await waitFor(() => expect(document.body.textContent).toMatch(/between 0 and 12/));
    expect(onClose).not.toHaveBeenCalled();
  });
});
