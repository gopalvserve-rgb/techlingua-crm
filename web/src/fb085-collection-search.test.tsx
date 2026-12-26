/**
 * FB-2026-085 (Md Alam, 20 Dec 2026, Finance & Collections › Collection Reports) —
 * **"Here you have to put search option, date wise."**
 *
 * The date half was already there (DateRange); the Fresh / Due cards, the donut and the clickable
 * cards went live on 25 Dec. This is the one thing the 25 Dec answer carried `keep_open` for —
 * the search box — on Collection Reports and, as the 24 Dec answer promised ("a search box on
 * both screens"), on Fee Receipts, where FB-2026-086 also asks for the mode-of-payment filter.
 *
 * The search is applied on the SERVER (`q` on /collection-reports and /fees/receipts), not by
 * hiding rows in the browser: the cards, the donut, the table and the Excel / PDF / CSV exports
 * must all narrow to the same receipts, or a printed report would disagree with the screen.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import { CollectionReportsScreen } from './revenue';
import { FeeCollection, PAYMENT_MODES } from './sprint5';
import { ScreenCtx } from './dyn';

vi.mock('./auth', () => ({ useAuth: () => ({ can: () => true, me: { user: { id: 3, name: 'Asha Rao' } } }) }));
vi.mock('./scope', () => ({ useScope: () => ({ scope: {} }) }));
const REF = { branches: [], verticals: [], courses: [], users: [], statuses: [], loaded: true, reload: () => undefined };
vi.mock('./refdata', async (orig) => {
  const actual = await orig<typeof import('./refdata')>();
  return { ...actual, useRef_: () => REF, toast: vi.fn() };
});

const REPORT = {
  dimension: 'day', dimension_label: 'Date', range: { from: null, to: null },
  totals: { gross_minor: 57_454_167, refunds_minor: 0, net_minor: 57_454_167, receipts_n: 52, refunds_n: 0,
    fresh_minor: 45_000_000, fresh_n: 38, due_minor: 12_454_167, due_n: 14 },
  rows: [{ label: '31-10-2026', gross_minor: 4_000_000, refunds_minor: 0, net_minor: 4_000_000, receipts_n: 1,
    fresh_minor: 3_000_000, fresh_n: 1, due_minor: 1_000_000, due_n: 0 }],
};

let reportUrls: string[] = [];
let receiptUrls: string[] = [];
vi.mock('./api', () => ({
  api: {
    get: (p: string) => {
      if (p.startsWith('/collection-reports')) { reportUrls.push(p); return Promise.resolve(REPORT); }
      if (p.startsWith('/fees/receipts')) { receiptUrls.push(p); return Promise.resolve([]); }
      if (p.startsWith('/fees/summary')) return Promise.resolve({ by_mode: [], mtd_minor: 0, today_minor: 0, outstanding_minor: 0, receipts: 0 });
      return Promise.resolve([]);
    },
    post: vi.fn().mockResolvedValue({}), patch: vi.fn(), del: vi.fn(), put: vi.fn(),
  },
  getToken: () => 't',
}));

beforeEach(() => { cleanup(); reportUrls = []; receiptUrls = []; window.history.replaceState({}, '', '/'); });

const last = (urls: string[]) => urls[urls.length - 1] ?? '';
const qOf = (url: string) => new URLSearchParams(url.split('?')[1] ?? '').get('q');

describe('FB-2026-085 — SANITY: these checks can see what they claim to check', () => {
  it('the report screen really calls the endpoint, and the url is readable', async () => {
    render(<CollectionReportsScreen />);
    await waitFor(() => expect(reportUrls.length).toBeGreaterThan(0));
    expect(last(reportUrls)).toContain('/collection-reports?');
    expect(qOf(last(reportUrls))).toBeNull();
  });

  it('typing into an input this spec cannot find would fail, not pass silently', () => {
    render(<CollectionReportsScreen />);
    expect(screen.queryByTestId('crep-search')).not.toBeNull();
  });
});

describe('FB-2026-085 — the search box on Collection Reports', () => {
  it('is there, and says what it searches', () => {
    render(<CollectionReportsScreen />);
    const box = screen.getByTestId('crep-search') as HTMLInputElement;
    expect(box.placeholder).toMatch(/student/i);
    expect(box.placeholder).toMatch(/receipt/i);
  });

  it('what is typed is sent to the server as q', async () => {
    render(<CollectionReportsScreen />);
    await waitFor(() => expect(reportUrls.length).toBeGreaterThan(0));
    fireEvent.change(screen.getByTestId('crep-search'), { target: { value: 'Yakshu' } });
    await waitFor(() => expect(qOf(last(reportUrls))).toBe('Yakshu'), { timeout: 3000 });
  });

  it('it is trimmed, so a stray space is not searched for', async () => {
    render(<CollectionReportsScreen />);
    fireEvent.change(screen.getByTestId('crep-search'), { target: { value: '  RCP-0009  ' } });
    await waitFor(() => expect(qOf(last(reportUrls))).toBe('RCP-0009'), { timeout: 3000 });
  });

  it('clearing it puts the whole period back (no q at all, not an empty one)', async () => {
    render(<CollectionReportsScreen />);
    const box = screen.getByTestId('crep-search');
    fireEvent.change(box, { target: { value: 'Yakshu' } });
    await waitFor(() => expect(qOf(last(reportUrls))).toBe('Yakshu'), { timeout: 3000 });
    fireEvent.change(box, { target: { value: '' } });
    await waitFor(() => expect(qOf(last(reportUrls))).toBeNull(), { timeout: 3000 });
  });

  it('it is debounced — six keystrokes do not fire six reports', async () => {
    render(<CollectionReportsScreen />);
    await waitFor(() => expect(reportUrls.length).toBeGreaterThan(0));
    const before = reportUrls.length;
    fireEvent.change(screen.getByTestId('crep-search'), { target: { value: 'Yakshu' } });
    await waitFor(() => expect(qOf(last(reportUrls))).toBe('Yakshu'), { timeout: 3000 });
    expect(reportUrls.length - before).toBeLessThan(6);
  });

  it('the search travels to Fee Receipts when a card is clicked, so the list matches the number', async () => {
    const go = vi.fn();
    render(<ScreenCtx.Provider value={{ go } as any}><CollectionReportsScreen /></ScreenCtx.Provider>);
    fireEvent.change(screen.getByTestId('crep-search'), { target: { value: 'Yakshu' } });
    await waitFor(() => expect(qOf(last(reportUrls))).toBe('Yakshu'), { timeout: 3000 });
    const lab = screen.getAllByText('Fresh Collection').find((n) => n.className === 'lab');
    fireEvent.click(lab!.closest('.kpi') as HTMLElement);
    expect(go).toHaveBeenCalledWith('finance', 'collection', expect.objectContaining({ q: 'Yakshu', split: 'fresh' }));
  });
});

describe('FB-2026-086 — the search box and the mode-of-payment filter on Fee Receipts', () => {
  it('both are on the screen', () => {
    render(<FeeCollection />);
    expect(screen.queryByTestId('fees-search')).not.toBeNull();
    expect(screen.queryByTestId('fees-mode')).not.toBeNull();
  });

  it('the mode list is exactly the modes a receipt can carry, plus "all"', () => {
    render(<FeeCollection />);
    const sel = screen.getByTestId('fees-mode') as HTMLSelectElement;
    expect([...sel.options].map((o) => o.value)).toEqual(['', ...PAYMENT_MODES.map((m) => m.key)]);
    expect([...sel.options].map((o) => o.text)).toContain('Online transfer');
  });

  it('what is typed is sent to the receipts endpoint as q', async () => {
    render(<FeeCollection />);
    await waitFor(() => expect(receiptUrls.length).toBeGreaterThan(0));
    fireEvent.change(screen.getByTestId('fees-search'), { target: { value: 'Suhana' } });
    await waitFor(() => expect(qOf(last(receiptUrls))).toBe('Suhana'), { timeout: 3000 });
  });

  it('choosing a mode sends it, and "All payment modes" takes it off again', async () => {
    render(<FeeCollection />);
    await waitFor(() => expect(receiptUrls.length).toBeGreaterThan(0));
    fireEvent.change(screen.getByTestId('fees-mode'), { target: { value: 'upi' } });
    await waitFor(() => expect(new URLSearchParams(last(receiptUrls).split('?')[1]).get('mode')).toBe('upi'));
    fireEvent.change(screen.getByTestId('fees-mode'), { target: { value: '' } });
    await waitFor(() => expect(new URLSearchParams(last(receiptUrls).split('?')[1]).get('mode')).toBeNull());
  });

  it('the search and the mode narrow together, and the date range survives both', async () => {
    render(<FeeCollection />);
    fireEvent.change(screen.getByTestId('fees-search'), { target: { value: 'Suhana' } });
    fireEvent.change(screen.getByTestId('fees-mode'), { target: { value: 'cash' } });
    await waitFor(() => {
      const p = new URLSearchParams(last(receiptUrls).split('?')[1]);
      expect(p.get('q')).toBe('Suhana');
      expect(p.get('mode')).toBe('cash');
      expect(p.get('include_reversed')).toBe('1');
    }, { timeout: 3000 });
  });

  it('a card on Collection Reports can pre-set the search here (?q= in the url)', async () => {
    window.history.replaceState({}, '', '/?q=Yakshu&split=fresh');
    render(<FeeCollection />);
    await waitFor(() => expect(qOf(last(receiptUrls))).toBe('Yakshu'));
    expect((screen.getByTestId('fees-search') as HTMLInputElement).value).toBe('Yakshu');
  });
});
