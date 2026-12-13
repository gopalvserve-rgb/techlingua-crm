/**
 * FB-2026-070 (Md Alam, 12 Dec 2026, Sale Closure) — a filter whose values are WORDS could not
 * be unticked:
 *
 *   "there is a problem here … the payment status is on sale closure, we have clicked this, ALL
 *    of them are selected, and from here there is NO UNCHECK … nothing is unchecked, then we have
 *    to CLEAR ALL. The same problem is also there [on the other screen] … fix it, where is the
 *    problem?"
 *
 * FilterMulti coerced every option id with `Number(o.id)`. Payment status offers 'Paid',
 * 'Partial', 'Unpaid', 'Overdue', 'Due Soon', so each id became NaN — and a `Set` reports
 * `has(NaN)` TRUE (SameValueZero), which ticked all five rows off one click, while
 * `NaN !== NaN` meant removing one never matched anything. The list also went empty, because
 * the screen filters on `fPay.includes(String(status))` and what it got was [NaN].
 *
 * It is one control behind every list filter, so this is both screens he showed.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FilterMulti } from './dyn';

vi.mock('./api', () => ({ api: { get: vi.fn(async () => []) }, getToken: () => 't' }));

const PAYMENT_STATUSES = ['Paid', 'Partial', 'Unpaid', 'Overdue', 'Due Soon'];

function Harness({ onValue }: { onValue: (v: string[]) => void }) {
  const [v, setV] = useState<string[]>([]);
  return (
    <FilterMulti label="Payment status" icon="rupee" value={v as any} testid="fm-pay"
      options={PAYMENT_STATUSES.map((p) => ({ id: p, name: p })) as any}
      onChange={((next: string[]) => { setV(next); onValue(next); }) as any} />
  );
}

/** Open a filter's dropdown and wait for its rows (the option list arrives on a timer). */
async function open(testid = 'fm-pay') {
  fireEvent.click(screen.getByTestId(testid).querySelector('.upick-ctl')!);
  await screen.findAllByRole('option');
}
const row = (name: string) => screen.getAllByRole('option').find((r) => within(r).queryByText(name))!;

afterEach(cleanup);

describe('FB-2026-070 — a word-valued filter can be unticked', () => {
  it('ticks only the value that was clicked, not all of them', async () => {
    const seen: string[][] = [];
    const last = () => seen[seen.length - 1];
    render(<Harness onValue={(v) => seen.push(v)} />);
    await open();
    fireEvent.mouseDown(row('Partial'));
    expect(last()).toEqual(['Partial']);                       // the WORD, not NaN
    const ticked = screen.getAllByRole('option').filter((r) => r.getAttribute('aria-selected') === 'true');
    expect(ticked).toHaveLength(1);
    expect(within(ticked[0]).getByText('Partial')).toBeTruthy();
  });

  it('a second click UNTICKS it — "from here there is no uncheck"', async () => {
    const seen: string[][] = [];
    const last = () => seen[seen.length - 1];
    render(<Harness onValue={(v) => seen.push(v)} />);
    await open();
    fireEvent.mouseDown(row('Overdue'));
    fireEvent.mouseDown(row('Overdue'));
    expect(last()).toEqual([]);
    expect(screen.getAllByRole('option').every((r) => r.getAttribute('aria-selected') === 'false')).toBe(true);
  });

  it('several words can be held at once and removed one at a time', async () => {
    const seen: string[][] = [];
    const last = () => seen[seen.length - 1];
    render(<Harness onValue={(v) => seen.push(v)} />);
    await open();
    fireEvent.mouseDown(row('Paid'));
    fireEvent.mouseDown(row('Unpaid'));
    expect(last()).toEqual(['Paid', 'Unpaid']);
    fireEvent.mouseDown(row('Paid'));
    expect(last()).toEqual(['Unpaid']);
  });

  it('the chip shows the word itself and its × removes just that one', async () => {
    const seen: string[][] = [];
    const last = () => seen[seen.length - 1];
    render(<Harness onValue={(v) => seen.push(v)} />);
    await open();
    fireEvent.mouseDown(row('Due Soon'));
    fireEvent.mouseDown(row('Paid'));
    const chips = screen.getByTestId('fm-pay').querySelectorAll('.upick-chip');
    expect(Array.from(chips).map((c) => c.querySelector('.upick-chip-nm')!.textContent)).toEqual(['Due Soon', 'Paid']);
    fireEvent.click(screen.getByLabelText('Remove Due Soon'));
    expect(last()).toEqual(['Paid']);
  });

  it('a numeric filter (branch, owner, course) still behaves exactly as it did', async () => {
    const seen: number[][] = [];
    const last = () => seen[seen.length - 1];
    function Numeric() {
      const [v, setV] = useState<number[]>([]);
      return <FilterMulti label="Branch" icon="branch" value={v} testid="fm-branch"
        options={[{ id: 40, name: 'Vikaspuri' }, { id: 41, name: 'Najafgarh' }]}
        onChange={(next) => { setV(next); seen.push(next); }} />;
    }
    render(<Numeric />);
    await open('fm-branch');
    fireEvent.mouseDown(row('Vikaspuri'));
    expect(last()).toEqual([40]);
    fireEvent.mouseDown(row('Vikaspuri'));
    expect(last()).toEqual([]);
  });
});
