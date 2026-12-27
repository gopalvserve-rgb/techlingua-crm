/**
 * FB-2026-089 (b) (Md Alam, 25 Dec 2026) — THE CREATE INVOICE WINDOW.
 *
 *   "Clicking on a create invoice, without any window or pop-up opening in the backend, it
 *    automatically creates invoices in its backend … which is a bit odd … if we click here, then
 *    the window will be opened properly. We will see everything up to this window. Then what
 *    will be the additional field? It will be editable here … below invoices, make a place in
 *    the right bottom, where the issue or the option of the submit is. So submit it."
 *
 * And, asked whether it should open every time: **"yes everytime wheather there is nothing to
 * type."** The test that matters most is therefore the one with NO custom fields at all — the
 * window still opens, and nothing is written until Submit.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import { CreateInvoiceModal, EnrolmentActions } from './enrolmentfees';

vi.mock('./auth', () => ({ useAuth: () => ({ can: () => true, me: { user: { id: 3, name: 'Asha Rao' } } }) }));
vi.mock('./scope', () => ({ useScope: () => ({ scope: {} }) }));
const REF = { branches: [], verticals: [], courses: [], users: [], statuses: [], loaded: true, reload: () => undefined };
vi.mock('./refdata', async (orig) => {
  const actual = await orig<typeof import('./refdata')>();
  return { ...actual, useRef_: () => REF, toast: vi.fn() };
});

const PREVIEW = {
  existing: false, id: null, invoice_no: null, status: 'new', enrolment_id: 50,
  buyer_name: 'Yakshu', seller_legal_name: 'Tech Lingua LLP', seller_gstin: '07AAYFT1598E1ZI',
  supply_type: 'intra', gst_enabled: true,
  items: [
    { description: 'French Language — French A1', qty: 1, rate_minor: 2050000, discount_minor: 550000, taxable_minor: 1500000, gst_pct: 18, total_minor: 1770000 },
    { description: 'French Language — exam fee', qty: 1, rate_minor: 300000, discount_minor: 0, taxable_minor: 300000, gst_pct: 18, total_minor: 354000 },
  ],
  totals: { total_minor: 2124000, taxable_minor: 1800000, discount_minor: 550000 },
  amount_in_words: 'Rupees Twenty One Thousand Two Hundred Forty Only',
  custom_fields: [{ label: 'Commitment', value: 'As agreed' }, { label: 'Services', value: '' }],
};

let posts: Array<{ path: string; body: any }> = [];
let previewBody: any = PREVIEW;
vi.mock('./api', () => ({
  api: {
    get: () => Promise.resolve([]),
    post: (path: string, body?: any) => {
      posts.push({ path, body });
      if (path === '/invoices/generate/preview') return Promise.resolve(previewBody);
      if (path === '/invoices/generate') return Promise.resolve({ id: 77, invoice_no: 'INV-2026-27/0025', issued: true });
      return Promise.resolve({});
    },
    patch: vi.fn(), del: vi.fn(), put: vi.fn(),
  },
  getToken: () => 't',
}));

beforeEach(() => { cleanup(); posts = []; previewBody = PREVIEW; });

const generates = () => posts.filter((p) => p.path === '/invoices/generate');

describe('FB-2026-089(b) — SANITY: these checks can see what they claim to check', () => {
  it('the window really fetches its preview, and the spy really records posts', async () => {
    render(<CreateInvoiceModal enrolmentId={50} onClose={() => undefined} onCreated={() => undefined} />);
    await waitFor(() => expect(posts.some((p) => p.path === '/invoices/generate/preview')).toBe(true));
    expect(posts[0].body).toEqual({ enrolment_id: 50 });
  });
});

describe('FB-2026-089(b) — Create Invoice opens a window instead of creating silently', () => {
  it('clicking Create Invoice on the enrolment row writes nothing and opens the window', async () => {
    const { container } = render(<EnrolmentActions e={{ id: 50, status: 'active', balance_minor: 100 }} onChanged={() => undefined} />);
    fireEvent.click(container.querySelector('button.ract') as HTMLElement); // the ⋮ row menu
    fireEvent.click(screen.getByText('Create Invoice'));
    await waitFor(() => expect(screen.queryByTestId('ci-submit')).not.toBeNull());
    expect(generates()).toHaveLength(0);
  });

  it('the window shows what will be invoiced — who, the lines and the grand total', async () => {
    render(<CreateInvoiceModal enrolmentId={50} onClose={() => undefined} onCreated={() => undefined} />);
    await waitFor(() => expect(screen.queryByTestId('ci-buyer')).not.toBeNull());
    expect(screen.getByTestId('ci-buyer').textContent).toBe('Yakshu');
    expect(screen.getByTestId('ci-lines').textContent).toContain('French Language — French A1');
    expect(screen.getByTestId('ci-total').textContent).toContain('21,240');
  });

  it('the additional fields are editable, seeded with the template’s own value', async () => {
    render(<CreateInvoiceModal enrolmentId={50} onClose={() => undefined} onCreated={() => undefined} />);
    await waitFor(() => expect(screen.queryByTestId('ci-cf-value-0')).not.toBeNull());
    expect((screen.getByTestId('ci-cf-label-0') as HTMLInputElement).value).toBe('Commitment');
    expect((screen.getByTestId('ci-cf-value-0') as HTMLInputElement).value).toBe('As agreed');
    expect((screen.getByTestId('ci-cf-label-1') as HTMLInputElement).value).toBe('Services');
    expect((screen.getByTestId('ci-cf-value-1') as HTMLInputElement).value).toBe('');
  });

  it('Submit sends what was typed, and only then is the invoice created', async () => {
    render(<CreateInvoiceModal enrolmentId={50} onClose={() => undefined} onCreated={() => undefined} />);
    await waitFor(() => expect(screen.queryByTestId('ci-cf-value-0')).not.toBeNull());
    fireEvent.change(screen.getByTestId('ci-cf-value-0'), { target: { value: '3 free demo classes' } });
    expect(generates()).toHaveLength(0);
    fireEvent.click(screen.getByTestId('ci-submit'));
    await waitFor(() => expect(generates()).toHaveLength(1));
    expect(generates()[0].body.enrolment_id).toBe(50);
    expect(generates()[0].body.custom_values).toEqual(expect.arrayContaining([
      { label: 'Commitment', value: '3 free demo classes' },
    ]));
  });

  it('the Submit button is in the footer, bottom-right, as he asked', async () => {
    render(<CreateInvoiceModal enrolmentId={50} onClose={() => undefined} onCreated={() => undefined} />);
    await waitFor(() => expect(screen.queryByTestId('ci-submit')).not.toBeNull());
    const btn = screen.getByTestId('ci-submit');
    expect(btn.closest('.af')).not.toBeNull();
    expect(btn.textContent).toMatch(/Submit/);
    // it is the LAST button in the footer, so it sits on the right of Cancel
    const footer = btn.closest('.af') as HTMLElement;
    const btns = [...footer.querySelectorAll('button')];
    expect(btns[btns.length - 1]).toBe(btn); // no .at(-1): the web tsconfig lib is ES2021
  });

  it('Cancel writes nothing at all', async () => {
    const onClose = vi.fn();
    render(<CreateInvoiceModal enrolmentId={50} onClose={onClose} onCreated={() => undefined} />);
    await waitFor(() => expect(screen.queryByTestId('ci-submit')).not.toBeNull());
    fireEvent.click(screen.getByText('Cancel'));
    expect(onClose).toHaveBeenCalled();
    expect(generates()).toHaveLength(0);
  });
});

describe('FB-2026-089(b) — "yes everytime wheather there is nothing to type"', () => {
  /**
   * RE-OPENED 26 Dec 2026 — "not able to type any details, commitment, anything in this box."
   * This test used to assert the OPPOSITE: with no fields the window showed a note pointing at
   * the Invoice Builder and offered nothing to type. Both of his live designs define no field,
   * so that note was all he ever saw. Now the window opens with an empty line waiting.
   */
  it('with NO additional fields the window still opens, with an empty line to type in', async () => {
    previewBody = { ...PREVIEW, custom_fields: [] };
    render(<CreateInvoiceModal enrolmentId={50} onClose={() => undefined} onCreated={() => undefined} />);
    await waitFor(() => expect(screen.queryByTestId('ci-cf-value-0')).not.toBeNull());
    expect((screen.getByTestId('ci-cf-label-0') as HTMLInputElement).value).toBe('');
    expect((screen.getByTestId('ci-cf-value-0') as HTMLInputElement).value).toBe('');
    expect(screen.queryByTestId('ci-submit')).not.toBeNull();
    expect(generates()).toHaveLength(0);
  });

  it('and Submit still raises the invoice from there', async () => {
    previewBody = { ...PREVIEW, custom_fields: [] };
    render(<CreateInvoiceModal enrolmentId={50} onClose={() => undefined} onCreated={() => undefined} />);
    await waitFor(() => expect(screen.queryByTestId('ci-submit')).not.toBeNull());
    fireEvent.click(screen.getByTestId('ci-submit'));
    await waitFor(() => expect(generates()).toHaveLength(1));
    expect(generates()[0].body.custom_values).toEqual([]);
  });
});

describe('FB-2026-089(b) — an enrolment that already has an invoice', () => {
  it('is told so, rather than quietly making a second one', async () => {
    previewBody = { existing: true, id: 9, invoice_no: 'INV-2026-27/0024', status: 'issued', enrolment_id: 50, items: [], totals: null, custom_fields: [] };
    render(<CreateInvoiceModal enrolmentId={50} onClose={() => undefined} onCreated={() => undefined} />);
    await waitFor(() => expect(screen.queryByTestId('ci-existing')).not.toBeNull());
    expect(screen.getByTestId('ci-existing').textContent).toContain('INV-2026-27/0024');
  });
});
