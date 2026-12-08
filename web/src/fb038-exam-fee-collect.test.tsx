/**
 * FB-2026-038 (re-opened by the client, 7 Dec 2026):
 *   "then how to collect exam fee there are no any option to collect exam fee, if we collect exam
 *    fee 10000 it deducts partial from planed installment so make option to collect seprat exam fee."
 *
 * 'Record a payment' now asks WHICH of the two things the enrolment owes is being paid, on the
 * enrolments that have an exam fee at all, and an exam-fee payment carries no instalment target —
 * the server leaves the plan alone for it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { CollectModal } from './sprint5';

vi.mock('./auth', () => ({ useAuth: () => ({ can: () => true, me: { user: { id: 3, name: 'Asha Rao' } } }) }));
vi.mock('./refdata', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./refdata')>();
  return { ...actual, toast: vi.fn() };
});

/** His own record: net ₹1,09,600 + exam ₹10,000, ₹37,600 taken so far, all of it course fee. */
const POOJA = {
  id: 37, enrolment_no: 'DCH016-2026-001', status: 'active', lead_id: 55,
  lead_name: 'ZZTEST Pooja', course_name: 'Chinese Language',
  branch_name: 'Vikaspuri', vertical_name: 'BCL VKP',
  net_fee_minor: 10_960_000, exam_fee_minor: 1_000_000, total_payable_minor: 11_960_000,
  paid_minor: 3_760_000, course_paid_minor: 3_760_000, exam_paid_minor: 0,
  balance_minor: 8_200_000,
};

let ENROL: any = POOJA;
const post = vi.fn().mockResolvedValue({ id: 99, receipt_no: 'RC-VP-0007', balance_minor: 7_200_000, fully_paid: false });
const get = vi.fn((...a: any[]) => {
  const url = String(a[0] ?? '');
  if (url.includes('/fees/meta')) return Promise.resolve({ modes: [{ key: 'cash', label: 'Cash' }] });
  if (url.includes('/enrolments')) return Promise.resolve([ENROL]);
  return Promise.resolve([]);
});
vi.mock('./api', () => ({
  api: { get: (...a: any[]) => (get as any)(...a), post: (...a: any[]) => (post as any)(...a), patch: vi.fn(), del: vi.fn(), put: vi.fn() },
  getToken: () => 't',
}));

const open = async (defaultAmount?: string) => {
  render(<CollectModal enrolmentId={37} leadId={55} defaultAmount={defaultAmount} onClose={() => undefined} />);
  await waitFor(() => expect(screen.getByText('Record a payment')).toBeTruthy());
  await waitFor(() => expect(document.body.textContent).toContain('DCH016-2026-001'));
};
const amountBox = () => screen.getByLabelText(/Amount/) as HTMLInputElement;

beforeEach(() => { cleanup(); get.mockClear(); post.mockClear(); ENROL = POOJA; });

describe('FB-2026-038 — the exam fee is collected on its own', () => {
  it('offers the two heads, each with what IT still owes', async () => {
    await open();
    const sel = screen.getByLabelText(/This payment is for/) as HTMLSelectElement;
    const opts = [...sel.querySelectorAll('option')].map((o) => o.textContent);
    expect(opts[0]).toContain('Course fee');
    expect(opts[0]).toContain('72,000');      // 1,09,600 − 37,600
    expect(opts[1]).toContain('Exam fee');
    expect(opts[1]).toContain('10,000');
    // and the line above spells the split out, because the Due (₹82,000) is the two added up
    expect(screen.getByTestId('collect-heads').textContent).toContain('72,000');
    expect(screen.getByTestId('collect-heads').textContent).toContain('10,000');
  });

  it('choosing Exam fee fills in the exam outstanding and says the instalments are left alone', async () => {
    await open();
    fireEvent.change(screen.getByLabelText(/This payment is for/), { target: { value: 'exam_fee' } });
    expect(amountBox().value).toBe('10000.00');
    expect(screen.getByTestId('collect-purpose-hint').textContent).toMatch(/not part of the payment plan/i);
  });

  it('and posts it as the exam fee, with no instalment to apply it to', async () => {
    await open();
    fireEvent.change(screen.getByLabelText(/This payment is for/), { target: { value: 'exam_fee' } });
    fireEvent.click(screen.getByText(/Record payment/));
    await waitFor(() => expect(post).toHaveBeenCalled());
    const body = post.mock.calls[0][1];
    expect(body.purpose).toBe('exam_fee');
    expect(body.installment_id).toBeUndefined();
    expect(body.enrolment_id).toBe(37);
  });

  it('a course-fee payment is unchanged — it is the default and it still targets the plan', async () => {
    await open();
    fireEvent.change(amountBox(), { target: { value: '9000' } });
    fireEvent.click(screen.getByText(/Record payment/));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0][1].purpose).toBe('course_fee');
  });

  it('the pre-filled balance is trimmed to the course fee, so the first click is not a refusal', async () => {
    // FB-2026-018 (a) opens this dialog with the whole Due typed in — ₹82,000 here, of which only
    // ₹72,000 may be taken as course fee.
    await open('82000.00');
    await waitFor(() => expect(amountBox().value).toBe('72000.00'));
  });

  it('an enrolment with no exam fee is not asked the question at all', async () => {
    ENROL = { ...POOJA, exam_fee_minor: 0, total_payable_minor: 10_960_000, balance_minor: 7_200_000 };
    await open();
    expect(document.querySelector('[data-testid="collect-purpose"]')).toBeNull();
    expect(document.querySelector('[data-testid="collect-heads"]')).toBeNull();
    fireEvent.change(amountBox(), { target: { value: '1000' } });
    fireEvent.click(screen.getByText(/Record payment/));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0][1].purpose).toBe('course_fee');
  });

  it('once the exam fee has been taken, the option says so instead of offering it again', async () => {
    ENROL = { ...POOJA, exam_paid_minor: 1_000_000, paid_minor: 4_760_000, balance_minor: 7_200_000 };
    await open();
    const opts = [...(screen.getByLabelText(/This payment is for/) as HTMLSelectElement).querySelectorAll('option')]
      .map((o) => o.textContent);
    expect(opts[1]).toContain('₹0');
    expect(opts[1]).toContain('already paid');
  });
});
