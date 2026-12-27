/**
 * FB-2026-089 RE-OPENED (Md Alam, 26 Dec 2026, 23:34 UTC) —
 * **"not able to type any details, commitment, anything in this box."**
 *
 * The Create Invoice window shipped that morning. It offered one box per custom field the
 * invoice DESIGN defines — and both of his live designs ("BCL Invoice VKP", "Insta Invoice
 * VKP") define none, so the window opened with a note pointing at the Invoice Builder and
 * nothing at all to type into. He had in fact gone to the Builder first: at 21:28 that evening
 * he switched the "Additional details" SECTION on in Page Setup on both designs. Switching the
 * section on is not the same as defining a field, and our own answer sent him to the wrong
 * place for it.
 *
 * So the window now owns the details itself: the design's fields first (label fixed, value
 * his), then any line he adds — label and value both typed — and with no design fields at all
 * it opens with one empty line waiting. What he types is stored on THAT invoice and printed on
 * it; the design is never changed. Which is what he asked for on 25 Dec: "there is a commitment
 * with that client or some services or whatever. We need to write something in the additional
 * field."
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import { CreateInvoiceModal } from './enrolmentfees';

vi.mock('./auth', () => ({ useAuth: () => ({ can: () => true, me: { user: { id: 3, name: 'Asha Rao' } } }) }));
vi.mock('./scope', () => ({ useScope: () => ({ scope: {} }) }));
const REF = { branches: [], verticals: [], courses: [], users: [], statuses: [], loaded: true, reload: () => undefined };
vi.mock('./refdata', async (orig) => {
  const actual = await orig<typeof import('./refdata')>();
  return { ...actual, useRef_: () => REF, toast: vi.fn() };
});

/** His own case: a live design with NO custom fields configured. */
const PREVIEW = {
  existing: false, id: null, invoice_no: null, status: 'new', enrolment_id: 50,
  buyer_name: 'Abhishek Kumar', seller_legal_name: 'Tech Lingua LLP', seller_gstin: '07AAYFT1598E1ZI',
  supply_type: 'intra', gst_enabled: true,
  items: [{ description: 'French Language — French A1', qty: 1, rate_minor: 2050000, discount_minor: 550000, taxable_minor: 1500000, gst_pct: 18, total_minor: 1770000 }],
  totals: { total_minor: 1770000, taxable_minor: 1500000, discount_minor: 550000 },
  amount_in_words: 'Rupees Seventeen Thousand Seven Hundred Only',
  custom_fields: [],
};

let posts: Array<{ path: string; body: any }> = [];
let previewBody: any = PREVIEW;
vi.mock('./api', () => ({
  api: {
    get: () => Promise.resolve([]),
    post: (path: string, body?: any) => {
      posts.push({ path, body });
      if (path === '/invoices/generate/preview') return Promise.resolve(previewBody);
      if (path === '/invoices/generate') return Promise.resolve({ id: 77, invoice_no: 'INV-2026-27/0026', issued: true });
      return Promise.resolve({});
    },
    patch: vi.fn(), del: vi.fn(), put: vi.fn(),
  },
  getToken: () => 't',
}));

beforeEach(() => { cleanup(); posts = []; previewBody = PREVIEW; });

const generates = () => posts.filter((p) => p.path === '/invoices/generate');
const open_ = () => render(<CreateInvoiceModal enrolmentId={50} onClose={() => undefined} onCreated={() => undefined} />);
const ready = () => waitFor(() => expect(screen.queryByTestId('ci-submit')).not.toBeNull());
const val = (id: string) => (screen.getByTestId(id) as HTMLInputElement).value;

describe('FB-2026-089 re-open — SANITY: these checks can see what they claim to check', () => {
  it('the window really opens on a design with no custom fields', async () => {
    open_(); await ready();
    expect(posts[0].path).toBe('/invoices/generate/preview');
    expect(previewBody.custom_fields).toEqual([]);
  });

  it('and a box this spec cannot find would fail, not pass silently', async () => {
    open_(); await ready();
    expect(screen.queryByTestId('ci-cf-value-99')).toBeNull();
  });
});

describe('FB-2026-089 re-open — "not able to type any details … in this box"', () => {
  it('there IS a box, on a design that defines no field at all', async () => {
    open_(); await ready();
    expect(screen.queryByTestId('ci-cf-label-0')).not.toBeNull();
    expect(screen.queryByTestId('ci-cf-value-0')).not.toBeNull();
  });

  it('and it can actually be typed in — both the label and the detail', async () => {
    open_(); await ready();
    fireEvent.change(screen.getByTestId('ci-cf-label-0'), { target: { value: 'Commitment' } });
    fireEvent.change(screen.getByTestId('ci-cf-value-0'), { target: { value: '3 free demo classes' } });
    expect(val('ci-cf-label-0')).toBe('Commitment');
    expect(val('ci-cf-value-0')).toBe('3 free demo classes');
  });

  it('what he typed is what Submit sends, and nothing is created before it', async () => {
    open_(); await ready();
    fireEvent.change(screen.getByTestId('ci-cf-label-0'), { target: { value: 'Commitment' } });
    fireEvent.change(screen.getByTestId('ci-cf-value-0'), { target: { value: '3 free demo classes' } });
    expect(generates()).toHaveLength(0);
    fireEvent.click(screen.getByTestId('ci-submit'));
    await waitFor(() => expect(generates()).toHaveLength(1));
    expect(generates()[0].body.custom_values).toEqual([{ label: 'Commitment', value: '3 free demo classes' }]);
  });

  it('he can add more than one detail', async () => {
    open_(); await ready();
    fireEvent.change(screen.getByTestId('ci-cf-label-0'), { target: { value: 'Commitment' } });
    fireEvent.change(screen.getByTestId('ci-cf-value-0'), { target: { value: '3 free demo classes' } });
    fireEvent.click(screen.getByTestId('ci-cf-add'));
    await waitFor(() => expect(screen.queryByTestId('ci-cf-label-1')).not.toBeNull());
    fireEvent.change(screen.getByTestId('ci-cf-label-1'), { target: { value: 'Services' } });
    fireEvent.change(screen.getByTestId('ci-cf-value-1'), { target: { value: 'Weekend batch' } });
    fireEvent.click(screen.getByTestId('ci-submit'));
    await waitFor(() => expect(generates()).toHaveLength(1));
    expect(generates()[0].body.custom_values).toEqual([
      { label: 'Commitment', value: '3 free demo classes' },
      { label: 'Services', value: 'Weekend batch' },
    ]);
  });

  it('and remove one he changed his mind about', async () => {
    open_(); await ready();
    fireEvent.change(screen.getByTestId('ci-cf-label-0'), { target: { value: 'Commitment' } });
    fireEvent.change(screen.getByTestId('ci-cf-value-0'), { target: { value: 'keep me' } });
    fireEvent.click(screen.getByTestId('ci-cf-add'));
    await waitFor(() => expect(screen.queryByTestId('ci-cf-del-1')).not.toBeNull());
    fireEvent.click(screen.getByTestId('ci-cf-del-1'));
    await waitFor(() => expect(screen.queryByTestId('ci-cf-label-1')).toBeNull());
    expect(val('ci-cf-value-0')).toBe('keep me');
  });

  it('a line with nothing typed in it is not sent — an empty invoice stays empty', async () => {
    open_(); await ready();
    fireEvent.click(screen.getByTestId('ci-submit'));
    await waitFor(() => expect(generates()).toHaveLength(1));
    expect(generates()[0].body.custom_values).toEqual([]);
  });

  it('a label with no value, or a value with no label, is not sent either', async () => {
    open_(); await ready();
    fireEvent.change(screen.getByTestId('ci-cf-label-0'), { target: { value: 'Commitment' } });
    fireEvent.click(screen.getByTestId('ci-cf-add'));
    await waitFor(() => expect(screen.queryByTestId('ci-cf-value-1')).not.toBeNull());
    fireEvent.change(screen.getByTestId('ci-cf-value-1'), { target: { value: 'orphan' } });
    fireEvent.click(screen.getByTestId('ci-submit'));
    await waitFor(() => expect(generates()).toHaveLength(1));
    expect(generates()[0].body.custom_values).toEqual([]);
  });

  it('the window says plainly that this prints on this invoice only', async () => {
    open_(); await ready();
    expect(screen.getByTestId('ci-cf-hint').textContent).toMatch(/this invoice/i);
    expect(screen.getByTestId('ci-cf-hint').textContent).toMatch(/design is not changed/i);
  });

  it('the caps match the Invoice Builder — 60 for a label, 300 for a detail', async () => {
    open_(); await ready();
    expect(screen.getByTestId('ci-cf-label-0').getAttribute('maxlength')).toBe('60');
    expect(screen.getByTestId('ci-cf-value-0').getAttribute('maxlength')).toBe('300');
  });
});

describe('FB-2026-089 re-open — a design that DOES define fields is unchanged', () => {
  beforeEach(() => {
    previewBody = { ...PREVIEW, custom_fields: [{ label: 'Commitment', value: 'As agreed' }] };
  });

  it('its field comes first, with the label fixed and the value his to change', async () => {
    open_(); await ready();
    expect(val('ci-cf-label-0')).toBe('Commitment');
    expect(screen.getByTestId('ci-cf-label-0').hasAttribute('readonly')).toBe(true);
    expect(val('ci-cf-value-0')).toBe('As agreed');
    expect(screen.getByTestId('ci-cf-value-0').hasAttribute('readonly')).toBe(false);
  });

  it('a design field cannot be removed from here — that belongs in the Builder', async () => {
    open_(); await ready();
    expect(screen.queryByTestId('ci-cf-del-0')).toBeNull();
  });

  it('and he can still add his own line beside it', async () => {
    open_(); await ready();
    fireEvent.click(screen.getByTestId('ci-cf-add'));
    await waitFor(() => expect(screen.queryByTestId('ci-cf-label-1')).not.toBeNull());
    expect(screen.getByTestId('ci-cf-label-1').hasAttribute('readonly')).toBe(false);
    fireEvent.change(screen.getByTestId('ci-cf-label-1'), { target: { value: 'Services' } });
    fireEvent.change(screen.getByTestId('ci-cf-value-1'), { target: { value: 'Weekend batch' } });
    fireEvent.click(screen.getByTestId('ci-submit'));
    await waitFor(() => expect(generates()).toHaveLength(1));
    expect(generates()[0].body.custom_values).toEqual([
      { label: 'Commitment', value: 'As agreed' },
      { label: 'Services', value: 'Weekend batch' },
    ]);
  });
});
