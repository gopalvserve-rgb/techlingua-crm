/**
 * FB-2026-067 (Arman Khan, 11 Dec 2026) — the first note filed by anyone other than Md Alam:
 *
 *   "Sir, you have fixed the function of Reassign … Reassign and transfer option has come. But the
 *    problem is that if you are clicking on Reassign, then the user is not showing it … suppose I
 *    have different users in every branch and in every vertical. So if I have 40-50 users, 40-50
 *    users will show it here. So apply such a filtration here, that the user should select
 *    branch-wise or vertical-wise … 10 users have access to Delhi branch, rest have access to
 *    Mumbai branch … find any user, select that particular branch, then select vertical, then the
 *    user will see it … like we have done in this, look, in the transfer option … just put two,
 *    branch and vertical."
 *
 * Both Reassign dialogs — the one on the lead sheet (FB-2026-056 made it reachable without
 * lead.update) and the bulk one on the leads list — now carry the Transfer dialog's own Branch +
 * Vertical pair, and the narrowing is asked of the SERVER so a user assigned to two branches is
 * found under both.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act, waitFor } from '@testing-library/react';
import { BulkReassignModal, ReassignScopeFilters } from './leadtransfer';
import { RefData } from './refdata';
// @ts-ignore node is available in the vitest (node) environment; the web tsconfig has no @types/node
import { readFileSync } from 'node:fs';
declare const __dirname: string;

const USERS: Record<string, any[]> = {
  '/users': [
    { id: 32, name: 'Preeti Kumar', status: 'active', branch_names: 'Vikaspuri' },
    { id: 33, name: 'Rahul Mehta', status: 'active', branch_names: 'Najafgarh' },
  ],
  '/users?branch_id=40': [{ id: 32, name: 'Preeti Kumar', status: 'active', branch_names: 'Vikaspuri' }],
  '/users?branch_id=40&vertical_id=39': [{ id: 32, name: 'Preeti Kumar', status: 'active', branch_names: 'Vikaspuri' }],
  '/users?branch_id=41': [{ id: 33, name: 'Rahul Mehta', status: 'active', branch_names: 'Najafgarh' }],
};
const get = vi.fn((url: string) => Promise.resolve(USERS[String(url)] ?? []));
const post = vi.fn(() => Promise.resolve({ reassigned: 2, skipped: 0, already: 0 }));
vi.mock('./api', () => ({ api: { get: (...a: any[]) => (get as any)(...a), post: (...a: any[]) => (post as any)(...a), patch: vi.fn(), put: vi.fn(), del: vi.fn() } }));

const REF = {
  branches: [{ id: 40, name: 'Vikaspuri' }, { id: 41, name: 'Najafgarh' }],
  verticals: [{ id: 38, name: 'BCL VKP', branch_id: 40 }, { id: 39, name: 'INSTA VKP', branch_id: 40 },
    { id: 41, name: 'BCL NJF', branch_id: 41 }],
};
vi.mock('./refdata', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./refdata')>();
  return { ...actual, toast: vi.fn(), useRef_: () => ({ ...actual.useRef_(), ...REF } as RefData) };
});
vi.mock('./auth', () => ({ useAuth: () => ({ can: () => true, me: { user: { id: 3, name: 'Arman Khan' } } }) }));

const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };
const branchSel = () => screen.getByTestId('reassign-branch') as HTMLSelectElement;
const verticalSel = () => screen.getByTestId('reassign-vertical') as HTMLSelectElement;
const urls = () => get.mock.calls.map((c) => String(c[0]));

beforeEach(() => { cleanup(); get.mockClear(); post.mockClear(); });

describe('FB-2026-067 — the Branch + Vertical pair', () => {
  it('offers both selects, Vertical waiting for its Branch (as on Transfer)', () => {
    render(<ReassignScopeFilters value={{}} onChange={() => undefined} />);
    expect(branchSel()).toBeTruthy();
    expect(verticalSel().disabled).toBe(true);
    expect([...branchSel().options].map((o) => o.textContent)).toEqual(['All branches', 'Vikaspuri', 'Najafgarh']);
  });

  it('a chosen branch opens the Vertical select and offers only ITS verticals', () => {
    render(<ReassignScopeFilters value={{ branch: 40 }} onChange={() => undefined} />);
    expect(verticalSel().disabled).toBe(false);
    expect([...verticalSel().options].map((o) => o.textContent))
      .toEqual(['All verticals in this branch', 'BCL VKP', 'INSTA VKP']);
    cleanup();
    render(<ReassignScopeFilters value={{ branch: 41 }} onChange={() => undefined} />);
    expect([...verticalSel().options].map((o) => o.textContent))
      .toEqual(['All verticals in this branch', 'BCL NJF']);
  });

  it('picking a branch again drops the vertical that belonged to the old one', () => {
    const onChange = vi.fn();
    render(<ReassignScopeFilters value={{ branch: 40, vertical: 39 }} onChange={onChange} />);
    fireEvent.change(branchSel(), { target: { value: '41' } });
    expect(onChange).toHaveBeenCalledWith({ branch: 41 });
  });

  it('clearing the branch clears everything', () => {
    const onChange = vi.fn();
    render(<ReassignScopeFilters value={{ branch: 40, vertical: 39 }} onChange={onChange} />);
    fireEvent.change(branchSel(), { target: { value: '' } });
    expect(onChange).toHaveBeenCalledWith({ branch: undefined });
  });
});

describe('FB-2026-067 — the bulk Reassign dialog narrows its user list', () => {
  const open = async () => {
    render(<BulkReassignModal ids={[7, 8]} onDone={() => undefined} onClose={() => undefined} />);
    await flush();
  };

  it('shows the pair above the user box', async () => {
    await open();
    expect(branchSel()).toBeTruthy();
    expect(verticalSel()).toBeTruthy();
    expect(screen.getByText('Reassign to')).toBeTruthy();
  });

  it('asks the SERVER for the users of that branch, then of that vertical', async () => {
    await open();
    fireEvent.change(branchSel(), { target: { value: '40' } });
    fireEvent.click(document.querySelector('.upick-ctl')!);
    await waitFor(() => expect(urls().some((u) => u.includes('branch_id=40'))).toBe(true));
    fireEvent.change(verticalSel(), { target: { value: '39' } });
    await waitFor(() => expect(urls().some((u) => u.includes('vertical_id=39'))).toBe(true));
    expect(urls().some((u) => u.includes('branch_id=40&vertical_id=39'))).toBe(true);
  });

  it('only the users of the chosen branch are listed', async () => {
    await open();
    fireEvent.change(branchSel(), { target: { value: '40' } });
    fireEvent.click(document.querySelector('.upick-ctl')!);
    await waitFor(() => expect(document.querySelector('.upick-row')).toBeTruthy());
    const names = [...document.querySelectorAll('.upick-name')].map((n) => n.textContent);
    expect(names).toContain('Preeti Kumar');
    expect(names).not.toContain('Rahul Mehta');
  });

  it('with no branch chosen it still offers everyone in scope, as before', async () => {
    await open();
    fireEvent.click(document.querySelector('.upick-ctl')!);
    await waitFor(() => expect(document.querySelectorAll('.upick-row').length).toBe(2));
    expect(urls().every((u) => !u.includes('branch_id'))).toBe(true);
  });

  it('changing the branch clears a user already picked (he may not be in the new one)', async () => {
    await open();
    fireEvent.click(document.querySelector('.upick-ctl')!);
    await waitFor(() => expect(document.querySelector('.upick-row')).toBeTruthy());
    fireEvent.mouseDown(document.querySelectorAll('.upick-row')[0]);
    await flush();
    expect(document.querySelector('.upick-chip-nm')?.textContent).toBe('Preeti Kumar');
    fireEvent.change(branchSel(), { target: { value: '41' } });
    await flush();
    expect(document.querySelector('.upick-chip-nm')).toBeNull();
    expect((screen.getByText('Reassign all').closest('button') as HTMLButtonElement).disabled).toBe(true);
  });

  it('the reassign itself is unchanged — same endpoint, same body (FB-2026-027)', async () => {
    await open();
    fireEvent.change(branchSel(), { target: { value: '40' } });
    fireEvent.click(document.querySelector('.upick-ctl')!);
    await waitFor(() => expect(document.querySelector('.upick-row')).toBeTruthy());
    fireEvent.mouseDown(document.querySelectorAll('.upick-row')[0]);
    await flush();
    fireEvent.change(screen.getByTestId('bulk-reassign-note'), { target: { value: 'Walked in at Vikaspuri' } });
    fireEvent.click(screen.getByText('Reassign all'));
    await flush();
    expect(post).toHaveBeenCalledWith('/leads/bulk/reassign',
      { lead_ids: [7, 8], to_user_id: 32, note: 'Walked in at Vikaspuri' });
  });
});

describe('FB-2026-067 — the lead sheet\'s Reassign dialog', () => {
  // ReassignModal is internal to leadsheet.tsx; what must hold is that it uses the SHARED pair
  // and asks the server for the narrowed list instead of filtering the cached reference rows.
  const src: string = String(readFileSync(`${__dirname}/leadsheet.tsx`));

  it('renders the shared ReassignScopeFilters, not a second copy of it', () => {
    expect(src).toMatch(/import \{ LeadTransferModal, ReassignScopeFilters, UserScope \} from '\.\/leadtransfer'/);
    expect(src).toMatch(/<ReassignScopeFilters value=\{uscope\}/);
  });

  it('asks the server for branch_id / vertical_id rather than filtering ref.users', () => {
    expect(src).toMatch(/branch_id: String\(uscope\.branch\)/);
    expect(src).toMatch(/p\.set\('vertical_id', String\(uscope\.vertical\)\)/);
    expect(src).toMatch(/selectableUsers\(scoped \?\? users, lead\.owner_id\)/);
  });

  it('a new branch clears the counsellor already chosen', () => {
    expect(src).toMatch(/setUscope\(v\); setOwnerId\(undefined\);/);
  });

  it('still posts the same reassign body (FB-2026-027 must not regress)', () => {
    expect(src).toMatch(/\/reassign`, \{ owner_id: ownerId, note: note\.trim\(\) \|\| undefined \}/);
  });
});
