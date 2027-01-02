/**
 * FB-2027-111 (client, 2 Jan 2027, Finance & Collections › Fee Invoices):
 *
 *   "Sir, there is no vertical column in this, there is no vertical column anywhere. Even in the
 *    column, there is no vertical column in this. Supply, taxable, GST, GSTIN, all these are not
 *    vertical. So you can show the vertical column in this. Only then you will know which is the
 *    invoice of the vertical. When I have to filter, whatever I have to do … you have given all
 *    branches in the filter, so where is the vertical in this? So you can also print the column."
 *
 * `vertical_name` was on every row already (the CSV export has always written it) and the
 * Vertical filter is already beside Branch — the table simply never printed the column, which is
 * also why it was absent from the Columns chooser, which is built from the headers.
 *
 * Rendered, because a header with no cell behind it lines the whole row up one column to the left
 * — the failure mode would be a Status badge sitting under "Vertical", not a missing column.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import { ScreenCtx } from './dyn';
import { InvoicesScreen } from './invoices';

vi.mock('./auth', () => ({
  useAuth: () => ({ can: () => true, me: { user: { id: 3, name: 'Asha Rao' } } }),
}));

const REF = {
  branches: [{ id: 40, name: 'Vikaspuri' }], verticals: [{ id: 38, name: 'BCL VKP', branch_id: 40 }],
  pipelines: [], campaigns: [], sources: [], courses: [], statuses: [], followupTypes: [],
  dispositions: [], budgets: [], users: [], states: [], cities: [],
  loaded: true, reload: () => undefined,
};
vi.mock('./refdata', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./refdata')>();
  return { ...actual, useRef_: () => REF, toast: vi.fn() };
});

const INVOICE = {
  id: 501, invoice_no: 'INV-2027-0007', invoice_date: '2027-01-02', status: 'issued',
  buyer_name: 'Ayushi Sharma', buyer_gstin: null, supply_type: 'intra',
  student_phone: '+919812345678', student_whatsapp: null,
  taxable_minor: 5000000, cgst_minor: 450000, sgst_minor: 450000, igst_minor: 0, total_minor: 5900000,
  branch_name: 'Vikaspuri', vertical_name: 'BCL VKP', pos_state_name: 'Delhi',
};

vi.mock('./api', () => ({
  api: {
    get: vi.fn(async (p: string) => {
      if (p.startsWith('/invoices/summary')) return { issued: 1, paid: 0, draft: 0, cancelled: 0 };
      if (p.startsWith('/invoices')) return [INVOICE];
      return [];
    }),
    post: vi.fn().mockResolvedValue({}), patch: vi.fn().mockResolvedValue({}),
    del: vi.fn().mockResolvedValue({}), put: vi.fn(),
  },
}));

const CTX = { go: vi.fn(), openLead: vi.fn(), openAdd: vi.fn(), refreshTick: 0, bump: vi.fn(), search: '' };
const draw = () => render(<ScreenCtx.Provider value={CTX}><InvoicesScreen /></ScreenCtx.Provider>);

const heads = () => [...document.querySelectorAll('th')].map((th) => th.textContent?.trim());

beforeEach(cleanup);
afterEach(cleanup);

describe('FB-2027-111 — Fee Invoices shows the Vertical', () => {
  it('has a Vertical column header, right after Branch', async () => {
    draw();
    await screen.findByText('INV-2027-0007');
    expect(heads()).toContain('Vertical');
    expect(heads().indexOf('Vertical')).toBe(heads().indexOf('Branch') + 1);
  });

  it("prints the invoice's own vertical on the row", async () => {
    draw();
    const no = await screen.findByText('INV-2027-0007');
    const row = no.closest('tr') as HTMLTableRowElement;
    expect(within(row).getByText('BCL VKP')).toBeTruthy();
  });

  /**
   * The off-by-one guard: the cells after the new column must still line up with their headers,
   * or the Status badge ends up under "Vertical". Compared by INDEX, not by "is it somewhere".
   */
  it('keeps every cell under its own header', async () => {
    draw();
    const no = await screen.findByText('INV-2027-0007');
    const row = no.closest('tr') as HTMLTableRowElement;
    const h = heads();
    const cells = [...row.querySelectorAll('td')].map((td) => td.textContent?.trim() ?? '');
    expect(cells.length).toBe(h.length);
    expect(cells[h.indexOf('Branch')]).toBe('Vikaspuri');
    expect(cells[h.indexOf('Vertical')]).toBe('BCL VKP');
    expect(cells[h.indexOf('Status')]?.toLowerCase()).toContain('issued');
  });

  it('still offers the Vertical filter he was looking for', async () => {
    draw();
    await screen.findByText('INV-2027-0007');
    const labels = [...document.querySelectorAll('.filters .fmulti-lbl')]
      .map((el) => el.textContent?.trim() ?? '');
    // it was already there, beside Branch - the answer says so rather than claiming it is new
    expect(labels).toContain('Vertical');
    expect(labels).toContain('Branch');
    expect(labels.indexOf('Vertical')).toBe(labels.indexOf('Branch') + 1);
  });
});
