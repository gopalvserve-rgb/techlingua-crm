/**
 * FB-2026-086 (Md Alam, 20 Dec 2026, Finance & Collections › Fee Collection, 115 s, with his own
 * mock-up) — **"first of all, it is a fee collection, rename it, fee receipts"** and **"this
 * will change its card. According to the image, make it a card and clickable that card. After
 * clicking on it, we can filter it."**
 *
 * The search box and the mode-of-payment filter went live on 26 Dec with FB-2026-085. What is
 * left of the note is his mock-up's "Fee Receipt Dashboard": the **Fresh Collection / Due Fee
 * Collection** pair with each one's share of the total and its receipt count, the **Collection
 * Split** donut, and the two cards being clickable — and the menu entry saying Fee Receipts.
 *
 * "Clickable" is read as he said it — *"after clicking on it, we can filter it"* — so a card
 * filters THIS list in place (it does not navigate away, as the Collection Reports cards do;
 * there, the rows are totals with nothing to hide, here they are the receipts themselves).
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import { FeeCollection } from './sprint5';
import { APP } from './specs';

vi.mock('./auth', () => ({ useAuth: () => ({ can: () => true, me: { user: { id: 3, name: 'Asha Rao' } } }) }));
vi.mock('./scope', () => ({ useScope: () => ({ scope: {} }) }));
const REF = { branches: [], verticals: [], courses: [], users: [], statuses: [], loaded: true, reload: () => undefined };
vi.mock('./refdata', async (orig) => {
  const actual = await orig<typeof import('./refdata')>();
  return { ...actual, useRef_: () => REF, toast: vi.fn() };
});

/** The figures off his own mock-up, in paise: ₹2,43,350 of ₹2,83,350 fresh, ₹40,000 due. */
const SUMMARY = {
  mtd_minor: 28_335_000, today_minor: 0, outstanding_minor: 12_000_000, receipts: 52,
  by_mode: [{ mode: 'cash', label: 'Cash', total_minor: 28_335_000, n: 52 }],
  period: {
    gross_minor: 28_335_000, receipts_n: 52,
    fresh_minor: 24_335_000, fresh_n: 45,
    due_minor: 4_000_000, due_n: 7,
  },
};

let summaryUrls: string[] = [];
let receiptUrls: string[] = [];
vi.mock('./api', () => ({
  api: {
    get: (p: string) => {
      if (p.startsWith('/fees/summary')) { summaryUrls.push(p); return Promise.resolve(SUMMARY); }
      if (p.startsWith('/fees/receipts')) { receiptUrls.push(p); return Promise.resolve([]); }
      return Promise.resolve([]);
    },
    post: vi.fn().mockResolvedValue({}), patch: vi.fn(), del: vi.fn(), put: vi.fn(),
  },
  getToken: () => 't',
}));

beforeEach(() => { cleanup(); summaryUrls = []; receiptUrls = []; window.history.replaceState({}, '', '/'); });

const last = (urls: string[]) => urls[urls.length - 1] ?? '';
const param = (url: string, k: string) => new URLSearchParams(url.split('?')[1] ?? '').get(k);
/**
 * The KPI tile with this label. Scoped to the tile's own `.lab` so it cannot pick up the
 * donut's legend, which names both halves too — the card and the legend sit on the same screen
 * by design, and a helper that matched either would be testing whichever came first.
 */
/**
 * "The split cards have rendered." It used to be written as "more than the four KPI tiles at the
 * top", which stopped being true on 28 Dec: FB-2026-086 was re-opened with "today and outstanding
 * card … ise remove kar do", so the row above these two is now TWO tiles, not four, and the wait
 * counted 4 and gave up. It waits on the card it is actually waiting for.
 */
const freshIsDrawn = () => Array.from(document.querySelectorAll('.kpi .lab')).some((n) => n.textContent === 'Fresh Collection');
const card = (label: string) => {
  const labs = Array.from(document.querySelectorAll('.kpi .lab'))
    .filter((n) => n.textContent === label);
  if (labs.length !== 1) throw new Error(`expected one KPI card for "${label}", found ${labs.length}`);
  return labs[0].closest('.card') as HTMLElement;
};

describe('FB-2026-086 — SANITY: these checks can see what they claim to check', () => {
  it('the screen really calls both endpoints, and the urls are readable', async () => {
    render(<FeeCollection />);
    await waitFor(() => expect(summaryUrls.length).toBeGreaterThan(0));
    await waitFor(() => expect(receiptUrls.length).toBeGreaterThan(0));
    expect(last(summaryUrls)).toContain('/fees/summary');
    expect(param(last(summaryUrls), 'split')).toBeNull();
  });

  it('a card this spec cannot find would fail, not pass silently', async () => {
    render(<FeeCollection />);
    await waitFor(() => expect(freshIsDrawn()).toBe(true));
    expect(() => card('Collection by rainfall')).toThrow();
  });
});

describe('FB-2026-086 — the menu entry is Fee Receipts, not Fee Collection', () => {
  it('Finance & Collections lists it as Fee Receipts', () => {
    const finance = APP.find((m: any) => m.id === 'finance');
    const entry = finance?.subs.find((s: any) => s.id === 'collection');
    expect(entry?.label).toBe('Fee Receipts');
  });

  it('and no entry anywhere is still called Fee Collection', () => {
    const labels = APP.flatMap((m: any) => (m.subs ?? []).map((s: any) => s.label));
    expect(labels).not.toContain('Fee Collection');
  });

  it('but the route id is unchanged, so every saved link still lands here', () => {
    const finance = APP.find((m: any) => m.id === 'finance');
    expect(finance?.subs.some((s: any) => s.id === 'collection')).toBe(true);
  });
});

describe('FB-2026-086 — the Fresh / Due cards from his mock-up', () => {
  it('both cards are on the screen, with the amounts', async () => {
    render(<FeeCollection />);
    await waitFor(() => expect(freshIsDrawn()).toBe(true));
    expect(card('Fresh Collection').textContent).toContain('2,43,350');
    expect(card('Due Fee Collection').textContent).toContain('40,000');
  });

  it('each one carries its share of the total, as his mock-up writes it', async () => {
    render(<FeeCollection />);
    await waitFor(() => expect(freshIsDrawn()).toBe(true));
    // 2,43,350 / 2,83,350 and 40,000 / 2,83,350, to his mock-up's two decimal places
    expect(card('Fresh Collection').textContent).toContain('85.88% of total');
    expect(card('Due Fee Collection').textContent).toContain('14.12% of total');
  });

  it('and its receipt count — 45 and 7, the two numbers under his cards', async () => {
    render(<FeeCollection />);
    await waitFor(() => expect(freshIsDrawn()).toBe(true));
    expect(card('Fresh Collection').textContent).toMatch(/45 receipts/);
    expect(card('Due Fee Collection').textContent).toMatch(/7 receipts/);
  });

  it('they say in plain words what each half is', async () => {
    render(<FeeCollection />);
    await waitFor(() => expect(freshIsDrawn()).toBe(true));
    expect(card('Fresh Collection').textContent).toMatch(/new admission/i);
    expect(card('Due Fee Collection').textContent).toMatch(/pending \(previous due\) fees/i);
  });

  it('the Collection Split donut is there, with both halves named', async () => {
    render(<FeeCollection />);
    await waitFor(() => expect(freshIsDrawn()).toBe(true));
    const donut = screen.getByLabelText(/Collection split/i);
    expect(donut.textContent).toContain('Fresh Collection');
    expect(donut.textContent).toContain('Due Fee Collection');
  });

  it('an empty period renders the cards at zero rather than blowing up', async () => {
    (SUMMARY as any).period = { gross_minor: 0, receipts_n: 0, fresh_minor: 0, fresh_n: 0, due_minor: 0, due_n: 0 };
    render(<FeeCollection />);
    await waitFor(() => expect(freshIsDrawn()).toBe(true));
    expect(card('Fresh Collection').textContent).toMatch(/0 receipts/);
    expect(card('Fresh Collection').textContent).not.toContain('% of total');  // no 0/0
    (SUMMARY as any).period = { gross_minor: 28_335_000, receipts_n: 52, fresh_minor: 24_335_000, fresh_n: 45, due_minor: 4_000_000, due_n: 7 };
  });
});

describe('FB-2026-086 — "make it clickable … after clicking on it, we can filter it"', () => {
  it('both cards are real buttons, reachable from the keyboard', async () => {
    render(<FeeCollection />);
    await waitFor(() => expect(freshIsDrawn()).toBe(true));
    for (const lab of ['Fresh Collection', 'Due Fee Collection']) {
      expect(card(lab).getAttribute('role')).toBe('button');
      expect(card(lab).getAttribute('tabindex')).toBe('0');
    }
  });

  it('clicking Fresh Collection narrows the list to its receipts', async () => {
    render(<FeeCollection />);
    await waitFor(() => expect(receiptUrls.length).toBeGreaterThan(0));
    expect(param(last(receiptUrls), 'split')).toBeNull();
    fireEvent.click(card('Fresh Collection'));
    await waitFor(() => expect(param(last(receiptUrls), 'split')).toBe('fresh'));
  });

  it('clicking Due Fee Collection narrows it to the other half', async () => {
    render(<FeeCollection />);
    await waitFor(() => expect(receiptUrls.length).toBeGreaterThan(0));
    fireEvent.click(card('Due Fee Collection'));
    await waitFor(() => expect(param(last(receiptUrls), 'split')).toBe('due'));
  });

  it('a chip then says which half is showing, and clicking the card again clears it', async () => {
    render(<FeeCollection />);
    await waitFor(() => expect(receiptUrls.length).toBeGreaterThan(0));
    fireEvent.click(card('Fresh Collection'));
    await waitFor(() => expect(screen.queryByTestId('fees-split-chip')).not.toBeNull());
    expect(screen.getByTestId('fees-split-chip').textContent).toMatch(/Fresh Collection only/);
    fireEvent.click(card('Fresh Collection'));
    await waitFor(() => expect(param(last(receiptUrls), 'split')).toBeNull());
  });

  it('the cards THEMSELVES never narrow — both halves stay visible after a click', async () => {
    render(<FeeCollection />);
    await waitFor(() => expect(summaryUrls.length).toBeGreaterThan(0));
    fireEvent.click(card('Fresh Collection'));
    await waitFor(() => expect(param(last(receiptUrls), 'split')).toBe('fresh'));
    expect(param(last(summaryUrls), 'split')).toBeNull();
    expect(card('Due Fee Collection').textContent).toContain('40,000');
  });
});

describe('FB-2026-086 — the cards are counted from the receipts on screen', () => {
  it('the search travels to the summary, so the cards and the rows agree', async () => {
    render(<FeeCollection />);
    await waitFor(() => expect(summaryUrls.length).toBeGreaterThan(0));
    fireEvent.change(screen.getByTestId('fees-search'), { target: { value: 'Yakshu' } });
    await waitFor(() => expect(param(last(summaryUrls), 'q')).toBe('Yakshu'), { timeout: 3000 });
    expect(param(last(receiptUrls), 'q')).toBe('Yakshu');
  });

  it('so does the mode of payment', async () => {
    render(<FeeCollection />);
    await waitFor(() => expect(summaryUrls.length).toBeGreaterThan(0));
    fireEvent.change(screen.getByTestId('fees-mode'), { target: { value: 'upi' } });
    await waitFor(() => expect(param(last(summaryUrls), 'mode')).toBe('upi'));
    expect(param(last(receiptUrls), 'mode')).toBe('upi');
  });

  it('so does the date range', async () => {
    render(<FeeCollection />);
    await waitFor(() => expect(summaryUrls.length).toBeGreaterThan(0));
    fireEvent.click(screen.getByText('This Month'));
    await waitFor(() => expect(param(last(summaryUrls), 'from')).toBeTruthy());
    expect(param(last(summaryUrls), 'from')).toBe(param(last(receiptUrls), 'from'));
    expect(param(last(summaryUrls), 'to')).toBe(param(last(receiptUrls), 'to'));
  });
});
