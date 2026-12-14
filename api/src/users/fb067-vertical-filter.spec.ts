import { buildUserFilters } from './users.service';

/**
 * FB-2026-067 (Arman Khan, 11 Dec 2026) — the Reassign dialogs' user picker:
 *
 *   "if you are clicking on Reassign, then the user is not showing it … suppose I have 40-50
 *    users, 40-50 users will show it here … apply such a filtration here, that the user should
 *    select branch-wise or vertical-wise … out of 50, 10 users have access to Delhi branch, rest
 *    have access to Mumbai branch … select that particular branch, then select vertical, then the
 *    user will see it … like we have done in the TRANSFER option. Just put two, branch and
 *    vertical."
 *
 * `GET /users` could already be narrowed to a branch; there was no vertical pair. It is the same
 * EXISTS over the user's ACTIVE assignments as branch, deliberately — a counsellor assigned to two
 * verticals must be findable under either, which filtering on the row's single first-assignment
 * id would not do.
 */
describe('FB-2026-067 — GET /users can be narrowed to a vertical', () => {
  it('vertical_id becomes an EXISTS over the active assignments', () => {
    const params: unknown[] = [];
    const sql = buildUserFilters({ vertical_id: 39 }, params);
    expect(sql).toContain('FROM user_assignment fv');
    expect(sql).toContain('fv.is_active');
    expect(sql).toContain('fv.vertical_id IN ($1)');
    expect(params).toEqual([39]);
  });

  /**
   * Found by the live read-only check, not by a unit test: on his own data branch Najafgarh
   * offered 4 users and vertical BCL NJF offered NONE, because those four are assigned to the
   * branch with no vertical named. Picking the vertical would have emptied the picker for exactly
   * the people who cover the whole branch — the same "the user is not showing" he filed.
   */
  it('a branch-level assignment (no vertical named) covers every vertical in that branch', () => {
    const params: unknown[] = [];
    const sql = buildUserFilters({ vertical_id: 39 }, params);
    expect(sql).toContain('fv.vertical_id IS NULL');
    expect(sql).toContain('SELECT vb.branch_id FROM vertical vb WHERE vb.id IN ($1)');
  });

  it('branch and vertical compose — Delhi ∩ that vertical', () => {
    const params: unknown[] = [];
    const sql = buildUserFilters({ branch_id: 40, vertical_id: 39 }, params);
    expect(sql).toContain('fb.branch_id IN ($1)');
    expect(sql).toContain('fv.vertical_id IN ($2)');
    expect(params).toEqual([40, 39]);
  });

  it('several verticals are an OR inside the one filter', () => {
    const params: unknown[] = [];
    const sql = buildUserFilters({ vertical_ids: [38, 39] }, params);
    expect(sql).toContain('fv.vertical_id IN ($1,$2)');
    expect(params).toEqual([38, 39]);
  });

  it('the singular and the list are merged, and a repeat is not asked twice', () => {
    const params: unknown[] = [];
    buildUserFilters({ vertical_id: 39, vertical_ids: [38, 39] }, params);
    expect(params).toEqual([38, 39]);
  });

  it('no vertical, no clause — the plain picker is untouched', () => {
    const params: unknown[] = [];
    expect(buildUserFilters({}, params)).toBe('');
    expect(buildUserFilters({ branch_id: 40 }, params)).not.toContain('vertical_id');
  });

  it('rubbish is dropped rather than injected', () => {
    const params: unknown[] = [];
    expect(buildUserFilters({ vertical_ids: [0, -3, NaN] }, params)).toBe('');
    expect(params).toEqual([]);
  });

  it('search, branch, vertical and status still compose in one query', () => {
    const params: unknown[] = [];
    const sql = buildUserFilters({ q: 'preeti', branch_id: 40, vertical_id: 39, status: 'active' }, params);
    expect(sql).toContain('u.name ILIKE $1');
    expect(sql).toContain('fb.branch_id IN ($2)');
    expect(sql).toContain('fv.vertical_id IN ($3)');
    expect(sql).toContain('u.status = $4');
    expect(params).toEqual(['%preeti%', 40, 39, 'active']);
  });
});
