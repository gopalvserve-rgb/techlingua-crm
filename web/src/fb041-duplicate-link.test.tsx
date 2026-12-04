/**
 * FB-2026-041 (Md Alam, 2 Dec 2026, /m/leads/all). He entered a duplicate of himself on
 * purpose (9911697041) and the lead told him it is a duplicate of "267":
 *
 *   "267 is not a number, it is your internal table … To merge into 267, it will be merged.
 *    If you want to see about this lead, then click on 267 lead, go there and see its status.
 *    First make it a clickable. … And here it is showing that this lead is a duplicate of 267.
 *    Make this clickable and click on this lead."
 *
 * Two things were wrong. The reference was printed as the row id with the name trailing after
 * it, and the link did nothing at all: the Duplicates panel has always taken an `onOpenLead`
 * callback, but the lead sheet never passed one, so `onOpenLead?.(id)` was a no-op — a link
 * that looks clickable and isn't.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
// @ts-ignore node is available in the vitest environment; the web tsconfig has no @types/node
import { readFileSync } from 'node:fs';
declare const __dirname: string;
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { DuplicatePanel } from './mergemodal';

vi.mock('./auth', () => ({
  useAuth: () => ({ can: (p: string) => ['lead.read', 'lead.merge'].includes(p), me: { user: { id: 1, name: 'Md Alam' } } }),
}));
vi.mock('./refdata', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./refdata')>();
  return { ...actual, toast: vi.fn() };
});

const DUP = {
  id: 267, full_name: 'Md Alam', phone: '9911697041', email: null,
  owner_name: 'Arman Khan', stage_name: 'New Enquiry', stage_type: 'open',
  campaign_name: 'InstaMeta', source_name: 'Instagram',
  created_at: new Date().toISOString(), deleted_at: null, merged_into_id: null,
};

/** the lead the client was looking at: lead 523, flagged as a duplicate of 267 */
const AS_DUPLICATE = {
  lead_id: 523, is_duplicate: true, merged_into_id: null,
  duplicate_of: DUP, duplicates: [], merged: [], merges: [], counts: { open: 0, merged: 0 },
};
/** and the other way round: lead 267, with 523 hanging off it */
const HAS_DUPLICATE = {
  lead_id: 267, is_duplicate: false, merged_into_id: null, duplicate_of: null,
  duplicates: [{ ...DUP, id: 523 }], merged: [], merges: [], counts: { open: 1, merged: 0 },
};

const get = vi.fn(async (path: string): Promise<any> => {
  if (path === '/leads/523/duplicates') return AS_DUPLICATE;
  if (path === '/leads/267/duplicates') return HAS_DUPLICATE;
  throw new Error(`unexpected GET ${path}`);
});
vi.mock('./api', () => ({
  api: { get: (p: string) => get(p), post: vi.fn(), patch: vi.fn(), del: vi.fn(), put: vi.fn() },
  getToken: () => 'test-token',
}));

describe('FB-2026-041 — the duplicate reference names the lead and opens it', () => {
  beforeEach(() => { cleanup(); get.mockClear(); });

  it('the banner leads with the NAME and the phone, not with the row id', async () => {
    render(<DuplicatePanel leadId={523} />);
    await waitFor(() => screen.getByTestId('duplicate-of'));
    const link = screen.getByTestId('duplicate-of-link');
    expect(link.textContent).toContain('Md Alam');
    expect(link.textContent).toContain('9911697041');
    expect(link.textContent).not.toContain('267');        // the id is not the label any more
  });

  it('the row number is still there, as the reference it is', async () => {
    render(<DuplicatePanel leadId={523} />);
    await waitFor(() => screen.getByTestId('duplicate-of'));
    expect(screen.getByTestId('duplicate-of').textContent).toContain('lead no. 267');
  });

  it('clicking it asks for that lead to be opened ("click on 267 lead, go there and see its status")', async () => {
    const onOpenLead = vi.fn();
    render(<DuplicatePanel leadId={523} onOpenLead={onOpenLead} />);
    await waitFor(() => screen.getByTestId('duplicate-of'));
    fireEvent.click(screen.getByTestId('duplicate-of-link'));
    expect(onOpenLead).toHaveBeenCalledWith(267);
  });

  it('the merge button names the lead too, instead of "Merge into #267"', async () => {
    render(<DuplicatePanel leadId={523} />);
    await waitFor(() => screen.getByTestId('duplicate-of'));
    expect(screen.getByText(/Merge into Md Alam/)).toBeTruthy();
    expect(screen.queryByText(/Merge into #267/)).toBeNull();
  });

  it('a lead that HAS duplicates names each of them, and each one opens', async () => {
    const onOpenLead = vi.fn();
    render(<DuplicatePanel leadId={267} onOpenLead={onOpenLead} />);
    await waitFor(() => screen.getByTestId('duplicate-row-523'));
    const link = screen.getByTestId('duplicate-link-523');
    expect(link.textContent).toBe('Md Alam');
    expect(screen.getByTestId('duplicate-row-523').textContent).toContain('lead no. 523');
    fireEvent.click(link);
    expect(onOpenLead).toHaveBeenCalledWith(523);
  });
});

/**
 * The defect was not in the panel — it was that NOTHING was passed for the link to do. Rendering
 * the whole lead sheet here would mean standing up its entire reference-data harness, so this
 * reads the one line that was missing, which is the thing that can regress.
 */
describe('FB-2026-041 — the lead sheet gives the panel somewhere to go', () => {
  it('<DuplicatePanel> on the lead sheet is handed an onOpenLead', () => {
    const src: string = String(readFileSync(`${__dirname}/leadsheet.tsx`));
    const tag = src.slice(src.indexOf('<DuplicatePanel'));
    const el = tag.slice(0, tag.indexOf('/>') + 2);
    expect(el).toContain('onOpenLead');
    expect(el).toContain('setLeadId');
  });

  it('the sheet tracks WHICH lead it shows, so it can be sent to another one', () => {
    const src: string = String(readFileSync(`${__dirname}/leadsheet.tsx`));
    expect(src).toContain('const [leadId, setLeadId] = useState(openLeadId)');
  });
});
