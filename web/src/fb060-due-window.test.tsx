import { beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DUE_PRESETS, DueDateRange, duePresetRange, matchDuePreset } from './daterange';

/**
 * FB-2026-060 (Md Alam, 9 Dec 2026, Finance & Collections › Finance Dashboard, 388 s):
 *
 *   "Total fee to be collected. Total fees to come tomorrow, next month, next month. Overdue
 *    fees to come tomorrow … HOW WILL WE FILTER THAT FEE? How will we filter that STUDENT?"
 *
 * His transcript looped on that one sentence, so this is built from the frames
 * (`feedback-ops/work/2026-12-22/frames60`): he clicks the card, lands on Fee Management, and
 * goes through every filter on it. There is a student search, an ageing bucket, branch,
 * vertical, course, trainer, status and owner — and no DATE. The range at the top of that screen
 * is the COLLECTION period behind the cash cards and never touched the list.
 *
 * So: a window on the instalment's own DUE date, looking FORWARD (a collection period looks
 * back), with the four windows he named — overdue, today, tomorrow, this month, next month.
 * The clock is an argument everywhere, so none of this can flake at midnight or in another
 * timezone: the days are IST calendar days, the same ones the server buckets on.
 */
// 15 Jan 2027 was a Friday; 05:00 UTC is 10:30 IST, safely mid-day in both zones.
const NOW = new Date('2027-01-15T05:00:00Z');

beforeEach(() => cleanup());

describe('FB-2026-060 — the due-date windows he asked for', () => {
  it('Already overdue is everything up to yesterday — no lower end', () => {
    expect(duePresetRange('overdue', NOW)).toEqual({ to: '2027-01-14' });
  });

  it('Due today and Due tomorrow are the single days', () => {
    expect(duePresetRange('today', NOW)).toEqual({ from: '2027-01-15', to: '2027-01-15' });
    expect(duePresetRange('tomorrow', NOW)).toEqual({ from: '2027-01-16', to: '2027-01-16' });
  });

  it('This month runs to the END of the month, not to today — the point is what is still to come', () => {
    expect(duePresetRange('month', NOW)).toEqual({ from: '2027-01-01', to: '2027-01-31' });
  });

  it('Next month is the whole of the next one, and it rolls over the year', () => {
    expect(duePresetRange('next_month', NOW)).toEqual({ from: '2027-02-01', to: '2027-02-28' });
    expect(duePresetRange('next_month', new Date('2026-12-22T05:00:00Z'))).toEqual({ from: '2027-01-01', to: '2027-01-31' });
    // and February of a leap year is 29 days
    expect(duePresetRange('next_month', new Date('2028-01-10T05:00:00Z'))).toEqual({ from: '2028-02-01', to: '2028-02-29' });
  });

  it('Any due date is no window at all', () => {
    expect(duePresetRange('any', NOW)).toEqual({});
  });

  it('IST, not the browser: 23:00 UTC on the 15th is already the 16th in India', () => {
    expect(duePresetRange('today', new Date('2027-01-15T23:00:00Z'))).toEqual({ from: '2027-01-16', to: '2027-01-16' });
  });

  it('every window a preset produces is recognised again as that preset', () => {
    for (const p of DUE_PRESETS) expect(matchDuePreset(duePresetRange(p.key, NOW), NOW)).toBe(p.key);
    expect(matchDuePreset({ from: '2027-03-04', to: '2027-03-09' }, NOW)).toBe('custom');
  });
});

describe('FB-2026-060 — the control on Fee Management', () => {
  it('offers exactly the windows he named, and says which is on', () => {
    render(<DueDateRange value={{}} onChange={() => {}} />);
    for (const lab of ['Any due date', 'Already overdue', 'Due today', 'Due tomorrow', 'This month', 'Next month']) {
      expect(screen.getByRole('button', { name: lab })).toBeTruthy();
    }
    expect(screen.getByRole('button', { name: 'Any due date' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('clicking a window hands the caller that window', () => {
    let got: { from?: string; to?: string } | null = null;
    render(<DueDateRange value={{}} onChange={(v) => { got = v; }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Due tomorrow' }));
    expect(got).toEqual(duePresetRange('tomorrow'));
  });

  it('it is its own control, labelled Due date — not the collection range above it', () => {
    render(<DueDateRange value={{}} onChange={() => {}} />);
    const root = screen.getByTestId('due-range');
    expect(root.getAttribute('aria-label')).toBe('Due date');
    expect(root.textContent).toContain('Due date');
    // and its custom inputs say what they are
    expect(screen.getByLabelText('Due from')).toBeTruthy();
    expect(screen.getByLabelText('Due to')).toBeTruthy();
  });

  it('typing a custom day keeps the other end', () => {
    let got: { from?: string; to?: string } | null = null;
    render(<DueDateRange value={{ from: '2027-01-01' }} onChange={(v) => { got = v; }} />);
    fireEvent.change(screen.getByLabelText('Due to'), { target: { value: '2027-01-20' } });
    expect(got).toEqual({ from: '2027-01-01', to: '2027-01-20' });
  });
});
