/**
 * FB-2026-027 (client, 28 Nov 2026) — re-assigning a lead to another counsellor:
 *   (a) "There should be an option of notes. You can put any notes that you want to re-assign."
 *   (b) "The lead counsellor changes, but there is no history in the activities … 'Lead
 *       counsellor changed by Md Alam' — what did he change? WHICH counsellor? The whole
 *       history should come here … the same notes that came here."
 *
 * This pins the READ side (what the Activities timeline prints) and the WRITE side (the
 * Notes box on both Reassign dialogs and the body they post).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act, waitFor } from '@testing-library/react';
import { activityTitle } from './leadsheet';
import { BulkReassignModal } from './leadtransfer';
// @ts-ignore node is available in the vitest (node) environment; the web tsconfig has no @types/node
import { readFileSync } from 'node:fs';
declare const __dirname: string;

const post = vi.fn(() => Promise.resolve({ reassigned: 2, skipped: 0, already: 0 }));
const get = vi.fn((url: string) =>
  String(url).startsWith('/users')
    ? Promise.resolve([{ id: 32, name: 'Preeti Kumar', status: 'active', branch_names: 'Vikaspuri' }])
    : Promise.resolve([]));
vi.mock('./api', () => ({ api: { get: (...a: any[]) => (get as any)(...a), post: (...a: any[]) => (post as any)(...a), patch: vi.fn(), put: vi.fn(), del: vi.fn() } }));
vi.mock('./refdata', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./refdata')>();
  return { ...actual, toast: vi.fn() };
});
vi.mock('./auth', () => ({ useAuth: () => ({ can: () => true, me: { user: { id: 3, name: 'Md Alam' } } }) }));

const act0 = (over: any = {}) => ({
  id: 1, type: 'assign', from_value: null, to_value: null, note: null,
  occurred_at: '2026-12-06T06:00:00Z', actor_name: 'Md Alam', ...over,
});

const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };
beforeEach(() => { cleanup(); post.mockClear(); get.mockClear(); });

describe('FB-2026-027 (b) — the Activities row says WHICH counsellor, from whom, and why', () => {
  it('names the counsellor the lead went TO and the one it came FROM', () => {
    const { tt, td } = activityTitle(act0({
      from_value: { owner_id: 31, name: 'Arman Khan' },
      to_value: { owner_id: 32, name: 'Preeti Kumar' },
    }) as any);
    expect(tt).toBe('Lead Counsellor → Preeti Kumar');
    expect(td).toBe('From Arman Khan');
  });

  it('appends the note typed at re-assign to that same line', () => {
    const { td } = activityTitle(act0({
      from_value: { owner_id: 31, name: 'Arman Khan' },
      to_value: { owner_id: 32, name: 'Preeti Kumar' },
      note: 'Student walked into Vikaspuri',
    }) as any);
    expect(td).toBe('From Arman Khan · Student walked into Vikaspuri');
  });

  it('a FIRST assignment (nobody owned it before) says so instead of inventing a "from"', () => {
    const { tt, td } = activityTitle(act0({
      from_value: { owner_id: null, name: null }, to_value: { owner_id: 32, name: 'Preeti Kumar' },
    }) as any);
    expect(tt).toBe('Lead Counsellor → Preeti Kumar');
    expect(td).toBe('First assignment');
  });

  it('clearing the counsellor says who it was taken from', () => {
    const { tt } = activityTitle(act0({
      from_value: { owner_id: 31, name: 'Arman Khan' }, to_value: { owner_id: null, name: null },
    }) as any);
    expect(tt).toBe('Lead Counsellor cleared — was Arman Khan');
  });

  it('an OLD row that carries only ids still renders (history written before this change)', () => {
    const { tt, td } = activityTitle(act0({ from_value: { owner_id: 31 }, to_value: { owner_id: 32 } }) as any);
    expect(tt).toBe('Lead assigned');
    expect(td).toBe('Reassigned');
  });

  it('the other activity kinds still render (FB-2026-055 gave the change rows one clear line)', () => {
    expect(activityTitle(act0({ type: 'stage_change', to_value: { name: 'Hot' }, from_value: { name: 'New Enquiry' } }) as any))
      .toEqual({ tt: 'Stage: New Enquiry → Hot', td: 'Stage changed' });
    expect(activityTitle(act0({ type: 'note', note: 'Called, no answer' }) as any))
      .toEqual({ tt: 'Called, no answer', td: 'Note added' });
  });
});

describe('FB-2026-027 (a) — the Notes box at the time of re-assigning', () => {
  const pickPreeti = async () => {
    fireEvent.focus(document.querySelector('.upick input') as HTMLInputElement);
    await flush();
    await waitFor(() => expect(screen.getByText('Preeti Kumar')).toBeTruthy());
    fireEvent.mouseDown(screen.getByText('Preeti Kumar'));
    await flush();
  };

  it('the bulk Reassign dialog offers a Notes box and posts what was typed', async () => {
    render(<BulkReassignModal ids={[7, 8]} onDone={() => undefined} onClose={() => undefined} />);
    await flush();
    const box = screen.getByTestId('bulk-reassign-note') as HTMLTextAreaElement;
    expect(box.tagName).toBe('TEXTAREA');
    fireEvent.change(box, { target: { value: '  Counsellor on leave  ' } });
    await pickPreeti();
    fireEvent.click(screen.getByText('Reassign all'));
    await flush();
    expect(post).toHaveBeenCalledWith('/leads/bulk/reassign',
      { lead_ids: [7, 8], to_user_id: 32, note: 'Counsellor on leave' });
  });

  it('an empty Notes box sends no note at all (the body keeps its old shape)', async () => {
    render(<BulkReassignModal ids={[7]} onDone={() => undefined} onClose={() => undefined} />);
    await flush();
    await pickPreeti();
    fireEvent.click(screen.getByText('Reassign all'));
    await flush();
    expect(post).toHaveBeenCalledWith('/leads/bulk/reassign',
      { lead_ids: [7], to_user_id: 32, note: undefined });
  });
});

describe('FB-2026-027 (a) — the single Reassign dialog on the lead sheet', () => {
  // ReassignModal is internal to leadsheet.tsx; what must not regress is the Notes box and
  // that the post body carries it. Read from the module source (the fb009 precedent: a
  // `?raw` import comes back EMPTY under this vitest config).
  // @ts-ignore — node builtin, available under vitest's node environment
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const src: string = String(readFileSync(`${__dirname}/leadsheet.tsx`));

  it('carries a Notes textarea', () => {
    expect(src).toMatch(/data-testid="reassign-note"/);
  });

  it('posts the typed note with the owner change', () => {
    expect(src).toMatch(/\/reassign`, \{ owner_id: ownerId, note: note\.trim\(\) \|\| undefined \}/);
  });

  it('prints the remark on each line of the Assignment history in the dialog', () => {
    expect(src).toMatch(/a\.note \? <div style=\{\{ fontStyle: 'italic' \}\}>/);
  });
});
