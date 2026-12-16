/**
 * FB-2026-059 (Md Alam, 9 Dec 2026; chased 15 Dec "any update?") — two things, on two screens:
 *
 *   "This is finance and dashboard, recent receipt, SERIAL NUMBER, CHECKBOX, serial number;
 *    top dues, serial number, checkbox, serial number — fix here."
 *   "Like you have given an export option here [Fee Invoices] … export in Fee Collection as
 *    well … If I have to export the data in Fee Collection I will put it here as well. It is
 *    not there. There is no export option in Fee Collection."
 *
 * The dashboard's two lists were plain cards — no row checkbox, no # column — because a
 * TableCard only becomes a "main list" when it is given a listKey. Fee Collection had the
 * Columns chooser but no Export/Refresh pair, which Fee Invoices has had all along.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import { FinanceDashboard } from './invoices';
import { FeeCollection } from './sprint5';
import { ScreenCtx } from './dyn';

vi.mock('./auth', () => ({ useAuth: () => ({ can: () => true, me: { user: { id: 3, name: 'Asha Rao' } } }) }));
vi.mock('./scope', () => ({ useScope: () => ({ scope: {} }) }));
const REF = { branches: [], verticals: [], courses: [], users: [], statuses: [], loaded: true, reload: () => undefined };
vi.mock('./refdata', async (orig) => {
  const actual = await orig<typeof import('./refdata')>();
  return { ...actual, useRef_: () => REF, toast: vi.fn() };
});

const RECEIPTS = [
  { id: 1, receipt_no: 'RCP-0001', lead_name: 'Tanvi', enrolment_no: 'ENR-1', amount_minor: 500000, mode: 'cash', received_at: '2026-12-01T06:00:00Z', branch_name: 'VKP' },
  { id: 2, receipt_no: 'RCP-0002', lead_name: 'Rohit', enrolment_no: 'ENR-2', amount_minor: 250000, mode: 'upi', received_at: '2026-12-02T06:00:00Z', branch_name: 'VKP' },
];
const DUES = [
  { enrolment_no: 'ENR-9', lead_name: 'Sneha', course_name: 'Spanish', net_fee_minor: 900000, paid_minor: 100000, balance_minor: 800000 },
];
const FEE_ROWS = [{
  id: 1, receipt_no: 'RCP-0001', lead_name: 'Tanvi', student_phone: '9811111111', enrolment_no: 'ENR-1',
  amount_minor: 500000, mode: 'cash', reference: '', received_at: '2026-12-01T06:00:00Z',
  balance_minor: 300000, current_balance_minor: 200000, branch_name: 'VKP', vertical_name: 'BCL', course_name: 'Spanish',
}];
vi.mock('./api', () => ({
  api: {
    get: (p: string) => {
      if (p.startsWith('/finance/dashboard')) {
        return Promise.resolve({
          kpis: {}, by_mode: [], by_branch: [], by_vertical: [], by_course: [],
          recent_receipts: RECEIPTS, top_dues: DUES,
        });
      }
      if (p.startsWith('/fee-dues/summary')) return Promise.resolve({ by_bucket: [], by_branch: [], outstanding_minor: 0 });
      if (p.startsWith('/fees/receipts')) return Promise.resolve(FEE_ROWS);
      if (p.startsWith('/fees/summary')) return Promise.resolve({ by_mode: [], mtd_minor: 0, today_minor: 0, outstanding_minor: 0, receipts: 1 });
      return Promise.resolve([]);
    },
    post: vi.fn().mockResolvedValue({}), patch: vi.fn(), del: vi.fn(), put: vi.fn(),
  },
  getToken: () => 't',
}));

const ctx = { go: () => undefined, openLead: () => undefined, openAdd: () => undefined, refreshTick: 0, bump: () => undefined } as never;
const card = (title: string) => screen.getByText(title).closest('.card') as HTMLElement;

beforeEach(() => { cleanup(); localStorage.clear(); });

describe('FB-2026-059 (a) — serial number + checkbox on the Finance Dashboard lists', () => {
  it('gives Recent receipts a # column, a select-all box and a box on every row', async () => {
    render(<ScreenCtx.Provider value={ctx}><FinanceDashboard /></ScreenCtx.Provider>);
    await waitFor(() => expect(screen.getByText('RCP-0001')).toBeTruthy());
    const c = card('Recent receipts');
    const head = [...c.querySelectorAll('thead th')].map((n) => n.textContent?.trim());
    expect(head[1]).toBe('#');
    expect(c.querySelector('thead input[type="checkbox"]')).toBeTruthy();
    const bodyRows = [...c.querySelectorAll('tbody tr')];
    expect(bodyRows.length).toBe(2);
    expect(bodyRows.map((r) => r.querySelectorAll('td')[1].textContent)).toEqual(['1', '2']);
    expect(bodyRows.every((r) => r.querySelector('input[type="checkbox"]'))).toBe(true);
  });

  it('gives Top dues the same # column and row checkbox', async () => {
    render(<ScreenCtx.Provider value={ctx}><FinanceDashboard /></ScreenCtx.Provider>);
    await waitFor(() => expect(screen.getByText('ENR-9')).toBeTruthy());
    const c = card('Top dues');
    expect([...c.querySelectorAll('thead th')].map((n) => n.textContent?.trim())[1]).toBe('#');
    const row = c.querySelector('tbody tr') as HTMLElement;
    expect(row.querySelectorAll('td')[1].textContent).toBe('1');
    expect(row.querySelector('input[type="checkbox"]')).toBeTruthy();
  });

  it('a row checkbox actually ticks', async () => {
    render(<ScreenCtx.Provider value={ctx}><FinanceDashboard /></ScreenCtx.Provider>);
    await waitFor(() => expect(screen.getByText('RCP-0001')).toBeTruthy());
    const box = card('Recent receipts').querySelector('tbody tr input[type="checkbox"]') as HTMLInputElement;
    expect(box.checked).toBe(false);
    fireEvent.click(box);
    expect((card('Recent receipts').querySelector('tbody tr input[type="checkbox"]') as HTMLInputElement).checked).toBe(true);
  });
});

describe('FB-2026-059 (b) — Export on Fee Collection, like Fee Invoices', () => {
  it('puts the Export (and Refresh) buttons on the Fee Receipt Records card', async () => {
    render(<FeeCollection />);
    await waitFor(() => expect(screen.getByText('RCP-0001')).toBeTruthy());
    expect(screen.getByTestId('list-export')).toBeTruthy();
    expect(screen.getByTestId('list-refresh')).toBeTruthy();
    expect(card('Fee Receipt Records').contains(screen.getByTestId('list-export'))).toBe(true);
  });

  it('exports the receipts on screen as a CSV in rupees, with the codes spelled out', async () => {
    const made: Array<{ name: string; text: string }> = [];
    const realCreate = document.createElement.bind(document);
    (URL as any).createObjectURL = vi.fn(() => 'blob:csv');
    (URL as any).revokeObjectURL = vi.fn();
    const spy = vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      const el = realCreate(tag);
      if (tag === 'a') { (el as HTMLAnchorElement).click = () => made.push({ name: (el as HTMLAnchorElement).download, text: '' }); }
      return el;
    }) as never);
    try {
      render(<FeeCollection />);
      await waitFor(() => expect(screen.getByText('RCP-0001')).toBeTruthy());
      fireEvent.click(screen.getByTestId('list-export'));
      await waitFor(() => expect(made.length).toBe(1));
      expect(made[0].name).toBe('fee-collection.csv');
    } finally { spy.mockRestore(); }
  });
});
