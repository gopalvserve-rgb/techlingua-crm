/**
 * FB-2026-031 (Md Alam, 30 Nov 2026; chased 8 Dec: "do it on priority to test finance module
 * its long time to wait") — "make Finance Dashboard according to this image and all card must
 * be clickable to navigate and filter their respective data".
 *
 * His two images are a full specification: four cards in the FIRST row (Total Collection marked
 * "Primary", Total Fee Collected, Fresh Collection, Collection Rate), then three named groups
 * (Revenue & Business, Outstanding & Receivables, Financial Transactions), a description under
 * every number, an "All Branches" chip and the period in the header — plus a red note on the
 * second image: every card opens its own filtered list.
 *
 * His figures also add up — Fee Collected 18.2L + Fresh 6.3L = Total Collection 24.5L = Total
 * Revenue — which is the split the server now computes (see finance-dashboard.service.ts).
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import { FinanceDashboard, OVERDUE_BUCKETS } from './invoices';
import { ScreenCtx } from './dyn';
import { DR_PRESETS, matchPreset, presetRange } from './daterange';

vi.mock('./auth', () => ({ useAuth: () => ({ can: () => true, me: { user: { id: 3, name: 'Asha Rao' } } }) }));
vi.mock('./scope', () => ({ useScope: () => ({ scope: {} }) }));
const REF = { branches: [], verticals: [], courses: [], users: [], statuses: [], loaded: true, reload: () => undefined };
vi.mock('./refdata', async (orig) => {
  const actual = await orig<typeof import('./refdata')>();
  return { ...actual, useRef_: () => REF, toast: vi.fn() };
});

const KPIS = {
  total_collection_minor: 245000000, fee_collected_minor: 182000000, fresh_collection_minor: 63000000,
  collection_rate_pct: 78.5, business_generated_minor: 328000000, total_revenue_minor: 245000000,
  total_unpaid_minor: 86000000, overdue_fee_minor: 24000000,
  invoices_in_range: 1250, receipts_in_range: 980, gst_collected_minor: 12000000, refunds_in_range_minor: 4500000,
};
const urls: string[] = [];
vi.mock('./api', () => ({
  api: {
    get: (p: string) => {
      urls.push(p);
      if (p.startsWith('/finance/dashboard')) {
        return Promise.resolve({ kpis: KPIS, by_mode: [], by_branch: [], by_vertical: [], by_course: [], recent_receipts: [], top_dues: [] });
      }
      if (p.startsWith('/fee-dues/summary')) return Promise.resolve({ by_bucket: [], by_branch: [], outstanding_minor: 0 });
      return Promise.resolve([]);
    },
    post: vi.fn().mockResolvedValue({}), patch: vi.fn(), del: vi.fn(), put: vi.fn(),
  },
  getToken: () => 't',
}));

const nav: Array<[string, string, unknown]> = [];
const ctx = {
  go: (m: string, s: string, f?: unknown) => { nav.push([m, s, f]); },
  openLead: () => undefined, openAdd: () => undefined, refreshTick: 0, bump: () => undefined,
} as never;
const mount = () => render(<ScreenCtx.Provider value={ctx}><FinanceDashboard /></ScreenCtx.Provider>);
/** The tile whose label is `lab` (a `.kpi` card). */
const tile = (lab: string) => screen.getByText(lab).closest('.kpi') as HTMLElement;

beforeEach(() => { cleanup(); nav.length = 0; });

describe('FB-2026-031 — the Finance Dashboard the client drew', () => {
  it('shows his twelve cards, in his order and his groups', async () => {
    mount();
    await waitFor(() => expect(screen.getByText('Total Collection')).toBeTruthy());
    const strips = [...document.querySelectorAll('.kpi-strip')];
    const labs = (i: number) => [...strips[i].querySelectorAll('.lab')].map((n) => n.textContent);
    expect(labs(0)).toEqual(['Total Collection', 'Total Fee Collected', 'Fresh Collection', 'Collection Rate']);
    expect(tile('Total Collection').querySelector('.kpi-tag')?.textContent).toBe('Primary');
    expect([...document.querySelectorAll('.fin-sec')].map((n) => n.textContent))
      .toEqual(['Revenue & Business', 'Outstanding & Receivables', 'Financial Transactions']);
    expect(labs(1)).toEqual(['Total Business Generated', 'Total Revenue']);
    expect(labs(2)).toEqual(['Total Fee to be Collected', 'Overdue Fee']);
    expect(labs(3)).toEqual(['Total Invoice', 'Total Receipts', 'GST Collected', 'Total Refund']);
  });

  it('prints the real figures, and his arithmetic holds (fee + fresh = total = revenue)', async () => {
    mount();
    await waitFor(() => expect(tile('Total Collection').querySelector('.val')?.textContent).toContain('24,50,000'));
    expect(tile('Total Fee Collected').querySelector('.val')?.textContent).toContain('18,20,000');
    expect(tile('Fresh Collection').querySelector('.val')?.textContent).toContain('6,30,000');
    expect(tile('Collection Rate').querySelector('.val')?.textContent).toBe('78.5%');
    expect(tile('Total Invoice').querySelector('.val')?.textContent).toBe('1250');
    expect(tile('Total Receipts').querySelector('.val')?.textContent).toBe('980');
    expect(KPIS.fee_collected_minor + KPIS.fresh_collection_minor).toBe(KPIS.total_collection_minor);
    expect(tile('Total Revenue').querySelector('.val')?.textContent).toContain('24,50,000');
  });

  it('writes a plain description under every number (his image does)', async () => {
    mount();
    await waitFor(() => expect(screen.getByText('Total Collection')).toBeTruthy());
    const every = ['Total Collection', 'Total Fee Collected', 'Fresh Collection', 'Collection Rate',
      'Total Business Generated', 'Total Revenue', 'Total Fee to be Collected', 'Overdue Fee',
      'Total Invoice', 'Total Receipts', 'GST Collected', 'Total Refund'];
    for (const lab of every) {
      expect(tile(lab).querySelector('.kpi-hint')?.textContent?.length ?? 0).toBeGreaterThan(20);
    }
  });

  it('EVERY card is clickable and opens its own list on the selected period', async () => {
    mount();
    await waitFor(() => expect(screen.getByText('Total Collection')).toBeTruthy());
    const month = presetRange('month');
    const click = (lab: string) => { nav.length = 0; fireEvent.click(tile(lab)); return nav[0]; };
    expect(click('Total Collection')).toEqual(['finance', 'reports', month]);
    expect(click('Total Fee Collected')).toEqual(['finance', 'collection', month]);
    expect(click('Fresh Collection')).toEqual(['perf', 'closure', month]);
    expect(click('Collection Rate')).toEqual(['finance', 'dues', undefined]);
    expect(click('Total Business Generated')).toEqual(['perf', 'closure', month]);
    expect(click('Total Revenue')).toEqual(['finance', 'revenue', month]);
    expect(click('Total Fee to be Collected')).toEqual(['finance', 'dues', undefined]);
    expect(click('Overdue Fee')).toEqual(['finance', 'dues', { bucket: OVERDUE_BUCKETS }]);
    expect(click('Total Invoice')).toEqual(['finance', 'invoices', month]);
    expect(click('Total Receipts')).toEqual(['finance', 'collection', month]);
    expect(click('GST Collected')).toEqual(['finance', 'invoices', month]);
    expect(click('Total Refund')).toEqual(['finance', 'refunds', month]);
    expect(tile('Total Collection').getAttribute('role')).toBe('button');
  });

  it('opens on a period (this month) and says so, with the All Branches chip', async () => {
    mount();
    await waitFor(() => expect(screen.getByText('Total Collection')).toBeTruthy());
    // The caption names the preset the OPENING WINDOW matches. On the 1st of a month "this
    // month" and "today" are the same single day, so `matchPreset` legitimately answers Today —
    // which is why this line read red by itself on 1 Jan 2027. Take the label from the window
    // rather than hard-coding one, and keep asserting that the window really is this month
    // (the `from=` check below is the part that would catch an opening range regression).
    const label = DR_PRESETS.find((p) => p.key === matchPreset(presetRange('month')))!.label;
    expect(screen.getByText(new RegExp(`Financial overview . ${label}`))).toBeTruthy();
    expect(['This Month', 'Today']).toContain(label);
    expect(screen.getByTestId('fin-branch-chip').textContent).toBe('All Branches');
    const m = presetRange('month');
    await waitFor(() => expect(urls.some((u) => u.startsWith('/finance/dashboard') && u.includes('from=' + m.from))).toBe(true));
  });
});
