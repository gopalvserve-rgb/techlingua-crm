/**
 * FB-2026-085 (Md Alam, 20 Dec 2026, Finance & Collections › Collection Reports, 62 s, with his
 * own mock-up of a "Collection Report Dashboard" attached) —
 *
 *   "here we have to put some columns: gross collected, refunds, fresh collected, fees
 *    collected, net collected. Here you have to put a SEARCH option, date wise. And we have made
 *    a KPI card … all KPI cards should be filterable — filterable means CLICKABLE. Click from
 *    there and see the full list."
 *
 * Fresh vs Due is his own rule, given on 24 Dec: the first payment at admission is Fresh,
 * everything after it on that enrolment is Due. The server decides it per receipt; this screen
 * draws it as his mock-up draws it — two cards carrying the amount, its share of gross and its
 * receipt count, a Collection Split donut, and the two amounts as columns on the report.
 *
 * "Clickable" is taken at his word — **see the full list** — so a card opens Fee Receipts for the
 * same period narrowed to that card's receipts, and the receipts screen says so with a chip that
 * clears it.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, within } from '@testing-library/react';
import { CollectionReportsScreen } from './revenue';
import { FeeCollection } from './sprint5';
import { ScreenCtx } from './dyn';

vi.mock('./auth', () => ({ useAuth: () => ({ can: () => true, me: { user: { id: 3, name: 'Asha Rao' } } }) }));
vi.mock('./scope', () => ({ useScope: () => ({ scope: {} }) }));
const REF = { branches: [], verticals: [], courses: [], users: [], statuses: [], loaded: true, reload: () => undefined };
vi.mock('./refdata', async (orig) => {
  const actual = await orig<typeof import('./refdata')>();
  return { ...actual, useRef_: () => REF, toast: vi.fn() };
});

/** His own numbers, from the mock-up: ₹4,50,000 fresh / ₹1,24,541.67 due of ₹5,74,541.67. */
const REPORT = {
  dimension: 'day', dimension_label: 'Date', range: { from: null, to: null },
  totals: {
    gross_minor: 57_454_167, refunds_minor: 0, net_minor: 57_454_167, receipts_n: 52, refunds_n: 0,
    fresh_minor: 45_000_000, fresh_n: 38, due_minor: 12_454_167, due_n: 14,
  },
  rows: [
    { label: '31-10-2026', gross_minor: 4_000_000, refunds_minor: 0, net_minor: 4_000_000, receipts_n: 1,
      fresh_minor: 3_000_000, fresh_n: 1, due_minor: 1_000_000, due_n: 0 },
    { label: '01-11-2026', gross_minor: 1_025_000, refunds_minor: 0, net_minor: 1_025_000, receipts_n: 1,
      fresh_minor: 1_025_000, fresh_n: 1, due_minor: 0, due_n: 0 },
  ],
};

let lastReceiptsUrl = '';
vi.mock('./api', () => ({
  api: {
    get: (p: string) => {
      if (p.startsWith('/collection-reports')) return Promise.resolve(REPORT);
      if (p.startsWith('/fees/receipts')) { lastReceiptsUrl = p; return Promise.resolve([]); }
      if (p.startsWith('/fees/summary')) return Promise.resolve({ by_mode: [], mtd_minor: 0, today_minor: 0, outstanding_minor: 0, receipts: 0 });
      return Promise.resolve([]);
    },
    post: vi.fn().mockResolvedValue({}), patch: vi.fn(), del: vi.fn(), put: vi.fn(),
  },
  getToken: () => 't',
}));

beforeEach(() => { cleanup(); lastReceiptsUrl = ''; window.history.replaceState({}, '', '/'); });

const tile = (label: string) => {
  const lab = screen.getAllByText(label).find((n) => n.className === 'lab');
  return lab?.closest('.kpi') as HTMLElement;
};

describe('FB-2026-085 — Fresh and Due Fee Collection on Collection Reports', () => {
  it('shows both cards with the amount, the receipt count and the share of gross', async () => {
    render(<CollectionReportsScreen />);
    await waitFor(() => expect(tile('Fresh Collection')).toBeTruthy());

    const fresh = tile('Fresh Collection');
    expect(within(fresh).getByText('₹4,50,000.00')).toBeTruthy();
    expect(within(fresh).getByText(/38 receipts/)).toBeTruthy();
    expect(within(fresh).getByText(/Current term \/ new fee collection/)).toBeTruthy();
    // his mock-up prints 78.31% / 21.69% — two decimals, of GROSS
    expect(within(fresh).getByText('78.32%')).toBeTruthy();

    const due = tile('Due Fee Collection');
    expect(within(due).getByText('₹1,24,541.67')).toBeTruthy();
    expect(within(due).getByText(/14 receipts/)).toBeTruthy();
    expect(within(due).getByText(/pending \(previous due\) fees/)).toBeTruthy();
    expect(within(due).getByText('21.68%')).toBeTruthy();
  });

  it('puts Fresh collection and Due fee collection in the report table, between gross and refunds', async () => {
    const { container } = render(<CollectionReportsScreen />);
    await waitFor(() => expect(container.querySelector('tbody tr')).toBeTruthy());
    // a sortable column header carries a sort glyph; the label is what matters here
    const heads = [...container.querySelectorAll('th')]
      .map((h) => (h.textContent ?? '').replace(/[↑↓↕]/g, '').trim()).filter(Boolean);
    const g = heads.indexOf('Gross collected');
    expect(g).toBeGreaterThan(-1);
    expect(heads[g + 1]).toBe('Fresh collection');
    expect(heads[g + 2]).toBe('Due fee collection');
    expect(heads[g + 3]).toBe('Refunds');
    // and the row carries the two amounts
    const cells = [...container.querySelectorAll('tbody tr')[0].querySelectorAll('td')].map((c) => c.textContent?.trim());
    expect(cells).toContain('₹30,000.00');
    expect(cells).toContain('₹10,000.00');
  });

  it('draws the Collection Split donut over the two amounts', async () => {
    render(<CollectionReportsScreen />);
    await waitFor(() => expect(screen.getByText('Collection Split')).toBeTruthy());
    const donut = document.querySelector('.viz-donut') as HTMLElement;
    expect(donut).toBeTruthy();
    expect(within(donut).getByText('Fresh Collection')).toBeTruthy();
    expect(within(donut).getByText('Due Fee Collection')).toBeTruthy();
    // two slices, not one and not six
    expect(donut.querySelectorAll('path.viz-slice').length).toBe(2);
  });

  describe('the cards are clickable — "click from there and see the full list"', () => {
    const renderWithNav = (go: (m: string, s: string, p?: Record<string, string | number | undefined>) => void) =>
      render(
        <ScreenCtx.Provider value={{ go, openLead: () => undefined, openAdd: () => undefined, refreshTick: 0, bump: () => undefined } as never}>
          <CollectionReportsScreen />
        </ScreenCtx.Provider>,
      );

    it('the Fresh card opens Fee Receipts narrowed to the fresh receipts', async () => {
      const go = vi.fn();
      renderWithNav(go);
      await waitFor(() => expect(tile('Fresh Collection')).toBeTruthy());
      tile('Fresh Collection').click();
      expect(go).toHaveBeenCalledWith('finance', 'collection', expect.objectContaining({ split: 'fresh' }));
    });

    it('the Due card opens the same list narrowed to the due receipts', async () => {
      const go = vi.fn();
      renderWithNav(go);
      await waitFor(() => expect(tile('Due Fee Collection')).toBeTruthy());
      tile('Due Fee Collection').click();
      expect(go).toHaveBeenCalledWith('finance', 'collection', expect.objectContaining({ split: 'due' }));
    });

    it('Gross collected and Receipts open the whole list, with no split', async () => {
      const go = vi.fn();
      renderWithNav(go);
      await waitFor(() => expect(tile('Gross collected')).toBeTruthy());
      tile('Gross collected').click();
      expect(go).toHaveBeenCalledWith('finance', 'collection', expect.objectContaining({ split: undefined }));
    });

    it('a card is a real button — keyboard reachable, with its own label', async () => {
      renderWithNav(vi.fn());
      await waitFor(() => expect(tile('Fresh Collection')).toBeTruthy());
      const card = tile('Fresh Collection');
      expect(card.getAttribute('role')).toBe('button');
      expect(card.getAttribute('tabindex')).toBe('0');
      expect(card.getAttribute('aria-label')).toMatch(/Fresh Collection/);
    });

    it('with no Shell around it the card simply does nothing — it never throws', async () => {
      render(<CollectionReportsScreen />);
      await waitFor(() => expect(tile('Fresh Collection')).toBeTruthy());
      expect(() => tile('Fresh Collection').click()).not.toThrow();
    });
  });
});

describe('FB-2026-085 — Fee Receipts honours the split it was handed', () => {
  it('asks the server for only that split and says so with a chip that clears it', async () => {
    window.history.replaceState({}, '', '/m/finance/collection?split=fresh');
    render(<FeeCollection />);
    await waitFor(() => expect(lastReceiptsUrl).toMatch(/split=fresh/));
    const chip = screen.getByTestId('fees-split-chip');
    expect(chip.textContent).toMatch(/Fresh Collection only/);

    chip.click();
    await waitFor(() => expect(lastReceiptsUrl).not.toMatch(/split=/));
    expect(screen.queryByTestId('fees-split-chip')).toBeNull();
  });

  it('due reads as Due Fee Collection only', async () => {
    window.history.replaceState({}, '', '/m/finance/collection?split=due');
    render(<FeeCollection />);
    await waitFor(() => expect(lastReceiptsUrl).toMatch(/split=due/));
    expect(screen.getByTestId('fees-split-chip').textContent).toMatch(/Due Fee Collection only/);
  });

  it('opened from the menu, with no split in the URL, the list is unfiltered and shows no chip', async () => {
    window.history.replaceState({}, '', '/m/finance/collection');
    render(<FeeCollection />);
    await waitFor(() => expect(lastReceiptsUrl).toMatch(/\/fees\/receipts/));
    expect(lastReceiptsUrl).not.toMatch(/split=/);
    expect(screen.queryByTestId('fees-split-chip')).toBeNull();
  });
});
