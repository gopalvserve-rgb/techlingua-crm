/**
 * FB-2026-086 RE-OPENED (Md Alam, 27 Dec 2026 22:36 UTC, on the Fee Receipts screen that shipped
 * that morning) —
 *
 *   "image me today and outstanding card nhi hai ise remove kar do aap iski mjarurat nhai hai
 *    and reciepts card ko clickable bana do and date filter bhi ispe apply ho ye set kar do aap"
 *
 * Three things, all about the row of cards above his list:
 *   1. his mock-up has NO "Today" card and NO "Outstanding" card — take both off;
 *   2. the Receipts card must be clickable;
 *   3. the date filter must apply to these cards too.
 *
 * (3) is the one that matters: "Collected (MTD)" was month-to-date and "Receipts" was all-time,
 * both of them server figures that ignored every filter on the screen, so the cards and the rows
 * underneath them answered two different questions. They are now counted from the same `period`
 * block the Fresh / Due cards and the donut already use — the one the server builds over the
 * screen's own filters.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import { FeeCollection, periodWords } from './sprint5';

vi.mock('./auth', () => ({ useAuth: () => ({ can: () => true, me: { user: { id: 3, name: 'Asha Rao' } } }) }));
vi.mock('./scope', () => ({ useScope: () => ({ scope: {} }) }));
const REF = { branches: [], verticals: [], courses: [], users: [], statuses: [], loaded: true, reload: () => undefined };
vi.mock('./refdata', async (orig) => {
  const actual = await orig<typeof import('./refdata')>();
  return { ...actual, useRef_: () => REF, toast: vi.fn() };
});

/**
 * The all-time figures (mtd / today / outstanding / receipts) are deliberately DIFFERENT from the
 * period ones, so a card that still reads the old field prints a number this test can name.
 */
const SUMMARY = {
  mtd_minor: 99_999_900, today_minor: 77_777_700, outstanding_minor: 88_888_800, receipts: 999,
  by_mode: [{ mode: 'cash', label: 'Cash', total_minor: 28_335_000, n: 52 }],
  period: {
    gross_minor: 28_335_000, receipts_n: 52,
    fresh_minor: 24_335_000, fresh_n: 45,
    due_minor: 4_000_000, due_n: 7,
  },
};

let receiptUrls: string[] = [];
vi.mock('./api', () => ({
  api: {
    get: (p: string) => {
      if (p.startsWith('/fees/summary')) return Promise.resolve(SUMMARY);
      if (p.startsWith('/fees/receipts')) { receiptUrls.push(p); return Promise.resolve([]); }
      return Promise.resolve([]);
    },
    post: vi.fn().mockResolvedValue({}), patch: vi.fn(), del: vi.fn(), put: vi.fn(),
  },
  getToken: () => 't',
}));

beforeEach(() => { cleanup(); receiptUrls = []; window.history.replaceState({}, '', '/'); });

const labels = () => Array.from(document.querySelectorAll('.kpi .lab')).map((n) => n.textContent);
const card = (label: string) => {
  const labs = Array.from(document.querySelectorAll('.kpi .lab')).filter((n) => n.textContent === label);
  if (labs.length !== 1) throw new Error(`expected one KPI card for "${label}", found ${labs.length}`);
  return labs[0].closest('.card') as HTMLElement;
};

describe('FB-2026-086 (re-open) — SANITY: the test can see the cards at all', () => {
  it('renders the screen and finds its KPI cards', async () => {
    render(<FeeCollection />);
    await waitFor(() => expect(labels().length).toBeGreaterThan(0));
    // the two cards that shipped on 27 Dec are still there — this test is about the row above them
    expect(labels()).toContain('Fresh Collection');
    expect(labels()).toContain('Due Fee Collection');
  });
});

describe('FB-2026-086 (re-open) — "today and outstanding card … ise remove kar do"', () => {
  it('has no Today card and no Outstanding card', async () => {
    render(<FeeCollection />);
    await waitFor(() => expect(labels().length).toBeGreaterThan(0));
    expect(labels()).not.toContain('Today');
    expect(labels()).not.toContain('Outstanding');
  });

  it('does not print the all-time Outstanding or Today figure anywhere', async () => {
    render(<FeeCollection />);
    await waitFor(() => expect(labels().length).toBeGreaterThan(0));
    const shown = document.body.textContent ?? '';
    expect(shown).not.toContain('8,88,888');   // outstanding_minor
    expect(shown).not.toContain('7,77,777');   // today_minor
  });
});

describe('FB-2026-086 (re-open) — "date filter bhi ispe apply ho"', () => {
  it('Collected counts the period on screen, not month-to-date', async () => {
    render(<FeeCollection />);
    await waitFor(() => expect(labels()).toContain('Collected'));
    const val = card('Collected').querySelector('.val')?.textContent ?? '';
    expect(val).toContain('2,83,350');         // period.gross_minor
    expect(val).not.toContain('9,99,999');     // mtd_minor, the old source
  });

  it('Receipts counts the period on screen, not every receipt ever taken', async () => {
    render(<FeeCollection />);
    await waitFor(() => expect(labels()).toContain('Receipts'));
    expect(card('Receipts').querySelector('.val')?.textContent).toBe('52');   // period.receipts_n
    expect(card('Receipts').querySelector('.val')?.textContent).not.toBe('999');
  });

  it('both cards say in words which period they are counting', async () => {
    render(<FeeCollection />);
    await waitFor(() => expect(labels()).toContain('Collected'));
    expect(card('Collected').querySelector('.kpi-hint')?.textContent).toBe('All time');
    expect(card('Receipts').querySelector('.kpi-hint')?.textContent).toBe('All time');
  });

  it('a chosen date range reaches the receipts list AND is what the cards name', async () => {
    render(<FeeCollection />);
    await waitFor(() => expect(labels()).toContain('Collected'));
    const from = document.getElementById('fees-dr-from') as HTMLInputElement;
    expect(from).toBeTruthy();
    fireEvent.change(from, { target: { value: '2026-12-01' } });
    await waitFor(() => expect(receiptUrls.join('|')).toContain('from=2026-12-01'));
    await waitFor(() => expect(card('Collected').querySelector('.kpi-hint')?.textContent).toBe('From 01-12-2026'));
  });
});

describe('FB-2026-086 (re-open) — "reciepts card ko clickable bana do"', () => {
  it('the Receipts card is a real, keyboard-reachable button', async () => {
    render(<FeeCollection />);
    await waitFor(() => expect(labels()).toContain('Receipts'));
    const c = card('Receipts');
    expect(c.getAttribute('role')).toBe('button');
    expect(c.getAttribute('tabindex')).toBe('0');
    expect(c.getAttribute('aria-label')).toMatch(/every receipt/i);
  });

  it('clicking it clears a Fresh / Due narrowing and puts the whole period back on the list', async () => {
    render(<FeeCollection />);
    await waitFor(() => expect(labels()).toContain('Fresh Collection'));
    fireEvent.click(card('Fresh Collection'));
    await waitFor(() => expect(receiptUrls[receiptUrls.length - 1]).toContain('split=fresh'));
    expect(screen.getByTestId('fees-split-chip')).toBeTruthy();

    fireEvent.click(card('Receipts'));
    await waitFor(() => expect(receiptUrls[receiptUrls.length - 1]).not.toContain('split='));
    expect(screen.queryByTestId('fees-split-chip')).toBeNull();
  });
});

describe('FB-2026-086 (re-open) — periodWords', () => {
  it('names no range at all as All time', () => {
    expect(periodWords({})).toBe('All time');
  });
  it('reads a day the Indian way round', () => {
    expect(periodWords({ from: '2026-12-01', to: '2026-12-28' })).toBe('01-12-2026 to 28-12-2026');
  });
  it('says so when only one end is set', () => {
    expect(periodWords({ from: '2026-12-01' })).toBe('From 01-12-2026');
    expect(periodWords({ to: '2026-12-28' })).toBe('Up to 28-12-2026');
  });
  it('a single day is printed once, not as a range of itself', () => {
    expect(periodWords({ from: '2026-12-28', to: '2026-12-28' })).toBe('28-12-2026');
  });
  it('ignores anything that is not a yyyy-mm-dd day', () => {
    expect(periodWords({ from: 'today' })).toBe('All time');
  });
});
