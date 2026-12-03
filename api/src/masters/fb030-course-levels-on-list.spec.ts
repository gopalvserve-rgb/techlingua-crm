import { MastersService } from './masters.service';
import { DatabaseService } from '../database/database.service';

/**
 * FB-2026-030 (Md Alam, 30 Nov 2026) — Administration › Course Configuration:
 * "the level created in the French Language should be shown here … the level should be printed
 * here, and duration and fees, so you will know how many levels there are."
 *
 * The screen printed `meta.level` — the LEGACY single descriptor — so the three levels French
 * Language really has (rows in `course_level`, migration 091) were invisible on the list. The
 * COURSE list now carries them. These tests pin that it is the course list only, that the
 * payload has what the client asked to see (the level, its duration and its fee) and that every
 * other master's query shape is untouched.
 */
function build() {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const db = {
    query: async (sql: string, params: unknown[] = []) => { calls.push({ sql, params }); return []; },
  } as unknown as DatabaseService;
  return { svc: new MastersService(db), calls };
}

const flat = (s: string) => s.replace(/\s+/g, ' ');

describe('FB-2026-030 — the course list carries each course\'s real levels', () => {
  it('selects the active course_level rows for the course, in display order', async () => {
    const { svc, calls } = build();
    await svc.list('course', false);
    const sql = flat(calls[0].sql);
    expect(sql).toContain('AS levels');
    expect(sql).toContain('FROM course_level cl WHERE cl.course_id = m.id AND cl.is_active');
    expect(sql).toContain('ORDER BY cl.ordering, cl.id');
  });

  it('each level carries what the client asked to see — the level, its duration and its fee', async () => {
    const { svc, calls } = build();
    await svc.list('course', false);
    const sql = flat(calls[0].sql);
    for (const key of ["'code'", "'label'", "'duration'", "'fee_minor'", "'exam_fee_minor'"]) {
      expect(sql).toContain(key);
    }
  });

  it('a course with no levels comes back as [] (not null), so the screen can fall back', async () => {
    const { svc, calls } = build();
    await svc.list('course', false);
    expect(flat(calls[0].sql)).toContain("'[]'::jsonb");
  });

  it('the filters still apply alongside it', async () => {
    const { svc, calls } = build();
    await svc.list('course', false, { branchIds: ['9'], q: 'french' });
    const sql = flat(calls[0].sql);
    expect(sql).toContain('AS levels');
    expect(sql).toContain("m.meta->>'branch_id' IN (");
    expect(calls[0].params).toEqual(expect.arrayContaining(['%french%', '9']));
  });

  it('NO other master gets the course_level join (every other list keeps its shape)', async () => {
    for (const type of ['state', 'city', 'tag', 'level', 'status', 'source', 'course_type']) {
      const { svc, calls } = build();
      await svc.list(type, false);
      const sql = flat(calls[0].sql);
      expect(sql).not.toContain('course_level');
      expect(sql).toContain('SELECT m.*, p.name AS parent_name FROM');
    }
  });
});
