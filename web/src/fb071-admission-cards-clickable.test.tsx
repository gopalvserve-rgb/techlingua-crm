/**
 * FB-2026-071 (client, 12 Dec 2026, Admissions & Enrolment) —
 *   "this is all filtration, clickable, you do it … you have seen the enrolment here … the
 *    amount collected, if you click here it has reached the full detail. How much is the
 *    outstanding balance or how much is the over-due amount? … this is not clickable. Payment
 *    due today … so you have to make this clickable, filter this data and show it to us."
 *
 * The same thing FB-2026-031 did for the Finance Dashboard, reusing its clickable-tile pattern
 * (KpiItem.onClick → an accessible button). The one difference: on the Finance Dashboard the list
 * behind a number is another screen, here it is the table directly under the cards, so a card
 * FILTERS in place instead of navigating.
 *
 * What has to hold is that the rows a card shows are exactly the enrolments its number is made
 * of — otherwise he clicks "Overdue Amount" and counts rows that do not owe anything.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { Kpis } from './renderer';
import { FEE_CARD_RULES, type FeeCardKey } from './enrolmentfees';

const RAW = (import.meta as unknown as { glob: (p: string, o: object) => Record<string, string> })
  .glob('./*.tsx', { query: '?raw', import: 'default', eager: true });
const ADMISSIONS = RAW['./admissions.tsx'];
const FEES = RAW['./enrolmentfees.tsx'];

const IST_TODAY = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const enr = (o: Partial<Record<string, unknown>> = {}) => ({
  status: 'active', paid_minor: 0, balance_minor: 0, overdue_minor: 0,
  next_due_date: null, total_payable_minor: 0, discount_minor: 0, discount_value: 0, ...o,
});

describe('FB-2026-071 — every fee card has a rule, and the rule is the number it shows', () => {
  const keys: FeeCardKey[] = ['enrolments', 'booked', 'collected', 'outstanding', 'overdue', 'due_today', 'rate', 'discount'];

  it('all eight cards the client pointed at can filter', () => {
    expect(Object.keys(FEE_CARD_RULES).sort()).toEqual([...keys].sort());
    for (const k of keys) expect(FEE_CARD_RULES[k].label).toBeTruthy();
  });

  it('Amount Collected takes only enrolments that received money', () => {
    expect(FEE_CARD_RULES.collected.match(enr({ paid_minor: 50000 }))).toBe(true);
    expect(FEE_CARD_RULES.collected.match(enr({ paid_minor: 0 }))).toBe(false);
  });

  it('Outstanding Balance takes only enrolments that still owe', () => {
    expect(FEE_CARD_RULES.outstanding.match(enr({ balance_minor: 1 }))).toBe(true);
    expect(FEE_CARD_RULES.outstanding.match(enr({ balance_minor: 0 }))).toBe(false);
    // a fully paid enrolment can carry a negative balance after a refund — still not outstanding
    expect(FEE_CARD_RULES.outstanding.match(enr({ balance_minor: -500 }))).toBe(false);
  });

  it('Overdue Amount takes only enrolments past a due date, not merely unpaid ones', () => {
    expect(FEE_CARD_RULES.overdue.match(enr({ overdue_minor: 2500, balance_minor: 2500 }))).toBe(true);
    expect(FEE_CARD_RULES.overdue.match(enr({ overdue_minor: 0, balance_minor: 9999 }))).toBe(false);
  });

  it('Payments Due Today uses the IST day, so a UTC evening is not yesterday', () => {
    expect(FEE_CARD_RULES.due_today.match(enr({ next_due_date: IST_TODAY }))).toBe(true);
    expect(FEE_CARD_RULES.due_today.match(enr({ next_due_date: `${IST_TODAY}T00:00:00.000Z` }))).toBe(true);
    expect(FEE_CARD_RULES.due_today.match(enr({ next_due_date: '2020-01-01' }))).toBe(false);
    expect(FEE_CARD_RULES.due_today.match(enr({ next_due_date: null }))).toBe(false);
  });

  it('Fees Booked takes the active enrolments the number is summed over', () => {
    expect(FEE_CARD_RULES.booked.match(enr({ status: 'active' }))).toBe(true);
    expect(FEE_CARD_RULES.booked.match(enr({ status: 'pending_approval' }))).toBe(false);
  });

  it('Avg Discount takes the discounted ones; Collection Rate takes the ones carrying a fee', () => {
    expect(FEE_CARD_RULES.discount.match(enr({ discount_minor: 100 }))).toBe(true);
    expect(FEE_CARD_RULES.discount.match(enr({ discount_value: 10 }))).toBe(true);
    expect(FEE_CARD_RULES.discount.match(enr())).toBe(false);
    expect(FEE_CARD_RULES.rate.match(enr({ total_payable_minor: 1 }))).toBe(true);
    expect(FEE_CARD_RULES.rate.match(enr())).toBe(false);
  });

  it('Enrolments shows the whole period — it is the "clear" card', () => {
    expect(FEE_CARD_RULES.enrolments.match(enr())).toBe(true);
  });
});

describe('FB-2026-071 — a card is a real button, the FB-2026-031 way', () => {
  afterEach(() => cleanup());

  it('a tile with onClick is keyboard-activatable and announces what it will show', () => {
    let hits = 0;
    render(<Kpis items={[{ lab: 'Overdue Amount', val: '₹12,000', ic: 'flag', onClick: () => { hits += 1; }, navLabel: 'Overdue Amount: ₹12,000. Show enrolments with an instalment past its due date' }]} />);
    const tile = screen.getByRole('button', { name: /Overdue Amount/ });
    fireEvent.click(tile);
    fireEvent.keyDown(tile, { key: 'Enter' });
    fireEvent.keyDown(tile, { key: ' ' });
    expect(hits).toBe(3);
  });
});

describe('FB-2026-071 — the Admissions & Enrolment list is wired to the cards', () => {
  it('the list narrows to the pressed card and says so, with a way out', () => {
    expect(ADMISSIONS).toContain('FEE_CARD_RULES[card].match(e)');
    expect(ADMISSIONS).toContain('data-testid="adm-card-filter"');
    expect(ADMISSIONS).toContain('data-testid="adm-card-filter-clear"');
  });

  it('pressing the same card again clears the filter', () => {
    expect(ADMISSIONS).toMatch(/setCard\(\(cur\) => \(cur === k \? null : k\)\)/);
  });

  it('the pressed card is marked so he can see which number he is looking at', () => {
    expect(FEES).toContain("activeCard === key ? 'Filtering' : undefined");
  });

  it('a screen that passes no onCard keeps plain, unclickable numbers', () => {
    expect(FEES).toMatch(/\.\.\.\(onCard \? \{/);
  });
});
