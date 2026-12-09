/**
 * FB-2026-054 (Md Alam, 8 Dec 2026, filmed on /m/finance/collection) —
 *
 *   "This is a module of fee and collection … you have put a scroller on the SCREEN. You have
 *    put a vertical on the table, not horizontal. See, the whole screen is scrolling, this
 *    table is not scrolling … this is the heading of this whole portion — see, it goes up, so
 *    you don't know which column it is for. So you have to put this scroller on the table."
 *
 * Fee Collection's receipts list was the ONLY finance list rendered without `fill`, so it had
 * no box of its own: the page scrolled and the column header went up with it. Every other
 * finance list — Fee Invoices, Refunds, Payment Plans, Fee Management, Revenue, the Collection
 * Report — already has it (`.tbl-scroll`, max-height 62vh, `thead th{position:sticky;top:0}`).
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { FeeCollection } from './sprint5';

vi.mock('./auth', () => ({ useAuth: () => ({ can: () => true, me: { user: { id: 3, name: 'Asha Rao' } } }) }));
vi.mock('./scope', () => ({ useScope: () => ({ scope: {} }) }));
const REF = { branches: [], verticals: [], courses: [], users: [], statuses: [], loaded: true, reload: () => undefined };
vi.mock('./refdata', async (orig) => {
  const actual = await orig<typeof import('./refdata')>();
  return { ...actual, useRef_: () => REF, toast: vi.fn() };
});
const RECEIPTS = [{
  id: 1, receipt_no: 'RCP-0001', lead_name: 'Tanvi', enrolment_no: 'ENR-1', amount_minor: 500000,
  mode: 'cash', reference: '', received_at: '2026-12-01', status: 'paid', branch_name: 'VKP',
  vertical_name: 'BCL', course_name: 'Spanish', balance_minor: 0, current_due_minor: 0,
}];
vi.mock('./api', () => ({
  api: {
    get: (p: string) => {
      if (p.startsWith('/fees/receipts')) return Promise.resolve(RECEIPTS);
      if (p.startsWith('/fees/summary')) return Promise.resolve({ by_mode: [], mtd_minor: 0, today_minor: 0, outstanding_minor: 0, receipts: 1 });
      return Promise.resolve([]);
    },
    post: vi.fn().mockResolvedValue({}), patch: vi.fn(), del: vi.fn(), put: vi.fn(),
  },
  getToken: () => 't',
}));

beforeEach(() => cleanup());

describe('FB-2026-054 — the Fee Collection list scrolls in the TABLE, not the screen', () => {
  it('gives the receipts list its own scroll box with the column header locked to it', async () => {
    render(<FeeCollection />);
    await waitFor(() => expect(screen.getByText('RCP-0001')).toBeTruthy());
    const card = screen.getByText('Fee Receipt Records').closest('.card') as HTMLElement;
    // `.tbl-fill` + `.tbl-scroll` is the box: max-height 62vh, overflow auto, sticky thead
    expect(card.classList.contains('tbl-fill')).toBe(true);
    expect(card.querySelector(':scope > .tbl-scroll')).toBeTruthy();
    expect(card.querySelector(':scope > .scroll-x')).toBeNull();
  });

  it('comes with the Columns chooser every other finance list already had', async () => {
    render(<FeeCollection />);
    await waitFor(() => expect(screen.getByText('RCP-0001')).toBeTruthy());
    expect(screen.getByText('Fee Receipt Records').closest('.card')!.textContent).toContain('Columns');
  });
});
