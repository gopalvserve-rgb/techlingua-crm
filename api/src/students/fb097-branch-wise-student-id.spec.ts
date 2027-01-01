/**
 * FB-2026-097 (client, 27 Dec 2026) — the Student ID must follow the BRANCH.
 *
 * "This branch is called Vikaspuri, so whatever prefix we have set, the number is set … whether we
 *  are in Vikaspuri or Janakpuri or Najafgarh, this sequence will not continue [separately]. This
 *  is very confusing." … "look, it was 46, now it will be 47."
 *
 * The fixtures below are HIS OWN LIVE ROWS, read off the server on 31 Dec (read-only probe), not
 * invented ones — `number_series` kind `student`: org-wide `STU-` next 85 (id 17), branch 40
 * Vikaspuri `VP-` next 116 (id 34), branch 41 Najafgarh `NJF-` next 1 (id 58, the row he creates on
 * camera). The old coded series sits at VP001 / bucket 0 / next 49, padding 4, year off — which is
 * where `VP001-0048` came from. A fixture that used `defaultConfig()`-ish round numbers could not
 * reproduce either the "46 → 47" he filmed or the fact that Vikaspuri's series is AHEAD of it
 * (25 / 28 Dec stock-config lesson).
 */
import { NumberingService } from '../numbering/numbering.service';
import { StudentService } from './student.service';

/** His live `number_series` rows for kind 'student', with every column the real row carries. */
const LIVE_SERIES = () => [
  { id: 17, kind: 'student', branch_id: null, vertical_id: null, prefix: 'STU-', suffix: '', next_number: 85, padding: 4, reset_period: 'none', period_token: '' },
  { id: 34, kind: 'student', branch_id: 40, vertical_id: null, prefix: 'VP-', suffix: '', next_number: 116, padding: 4, reset_period: 'none', period_token: '' },
  { id: 58, kind: 'student', branch_id: 41, vertical_id: null, prefix: 'NJF-', suffix: '', next_number: 1, padding: 4, reset_period: 'none', period_token: '' },
];

/**
 * A fake db that really BEHAVES like number_series: it resolves most-specific-wins and it
 * increments the row the UPDATE names, so a second student out of the same branch gets the next
 * number instead of the same one. A fixture that just replayed one scripted row would pass on the
 * old code too (24 Dec lesson).
 */
function fakeDb(series: any[] = LIVE_SERIES(), opts: { centreCode?: string } = {}) {
  const seen: string[] = [];
  const rows = series.map((r) => ({ ...r }));
  const run = (sql: string, p: any[] = []): any[] => {
    seen.push(sql);
    // `ensure()` — the real table gains an org-wide row for a kind that has none. This is checked
    // FIRST because that statement is an `INSERT … SELECT … FROM organisation`, so a `FROM
    // organisation` test would swallow it and the row would never appear.
    if (/INSERT INTO number_series/.test(sql)) {
      const [kind, prefix, reset] = p;
      if (!rows.some((r) => r.kind === kind && r.branch_id === null && r.vertical_id === null)) {
        rows.push({ id: 999, kind, branch_id: null, vertical_id: null, prefix, suffix: '', next_number: 1, padding: 4, reset_period: reset, period_token: '' });
      }
      return [];
    }
    if (/FROM organisation/.test(sql)) return [{ id: 1 }];

    if (/FROM number_series/.test(sql)) {
      const [, kind, branchId, verticalId] = p;
      const match = rows.filter((r) => r.kind === kind
        && (r.branch_id === null || Number(r.branch_id) === Number(branchId))
        && (r.vertical_id === null || Number(r.vertical_id) === Number(verticalId)));
      // The real ORDER BY: branch+vertical, then vertical, then id.
      match.sort((a, b) => {
        const spec = (r: any) => (r.branch_id !== null ? 1 : 0) + (r.vertical_id !== null ? 1 : 0);
        return (spec(b) - spec(a))
          || ((b.vertical_id !== null ? 1 : 0) - (a.vertical_id !== null ? 1 : 0))
          || (a.id - b.id);
      });
      return match.slice(0, 1);
    }

    if (/UPDATE number_series/.test(sql)) {
      const row = rows.find((r) => Number(r.id) === Number(p[0]));
      if (!row) return [];
      const allocated = Number(row.next_number);
      row.next_number = allocated + 1;
      return [{ allocated, prefix: row.prefix, suffix: row.suffix, padding: row.padding, period_token: row.period_token }];
    }

    if (/student_centre_code/.test(sql)) return [{ value: { code: opts.centreCode ?? 'VP001' } }];
    if (/FROM coded_number_config/.test(sql)) return [{ include_year: false, padding: 4 }];
    if (/INSERT INTO coded_number_seq/.test(sql)) return [{ allocated: 49 }];
    return [];
  };
  const db = {
    query: async (sql: string, p?: any[]) => run(sql, p),
    one: async (sql: string, p?: any[]) => run(sql, p)[0] ?? null,
  } as any;
  const client = { query: async (sql: string, p?: any[]) => ({ rows: run(sql, p) }) } as any;
  return { db, client, seen, rows };
}

const mint = (series?: any[], opts?: { centreCode?: string }) => {
  const f = fakeDb(series, opts);
  const svc = new StudentService(f.db, {} as any, new NumberingService(f.db));
  return { ...f, call: (branch: number | null, vertical: number | null) => (svc as any).mintStudentIds(f.client, branch, vertical) };
};

describe('FB-2026-097 — a new Student ID comes from the branch\'s own numbering series', () => {
  it('SELF-CHECK: the fake series really increments, so a passing test is not vacuous', async () => {
    const m = mint();
    expect((await m.call(40, 38)).customerNo).toBe('VP-0116');
    expect((await m.call(40, 38)).customerNo).toBe('VP-0117');
    expect((await m.call(40, 38)).customerNo).toBe('VP-0118');
  });

  it('Vikaspuri takes its OWN prefix and its own next number, not the global VP001-00NN', async () => {
    const { customerNo } = await mint().call(40, 38);
    expect(customerNo).toBe('VP-0116');
    // the thing he filmed — "it was 46, now it will be 47" — must NOT be what he gets any more
    expect(customerNo).not.toMatch(/^VP001-/);
    expect(customerNo).not.toBe('VP001-0049');
  });

  it('Najafgarh — the branch he creates on camera — starts at ITS first number, 1', async () => {
    const { customerNo } = await mint().call(41, 41);
    expect(customerNo).toBe('NJF-0001');
  });

  it('two branches run INDEPENDENT counts — Vikaspuri advancing does not move Najafgarh', async () => {
    const m = mint();
    expect((await m.call(40, 38)).customerNo).toBe('VP-0116');
    expect((await m.call(40, 38)).customerNo).toBe('VP-0117');
    expect((await m.call(41, 41)).customerNo).toBe('NJF-0001');
    expect((await m.call(40, 38)).customerNo).toBe('VP-0118');
    expect((await m.call(41, 41)).customerNo).toBe('NJF-0002');
  });

  it('a branch with no row of its own falls back to the ORG-WIDE series, not to another branch\'s', async () => {
    // Janakpuri (42) has no student series row on his system today.
    const { customerNo } = await mint().call(42, null);
    expect(customerNo).toBe('STU-0085');
    expect(customerNo).not.toMatch(/^VP-|^NJF-/);
  });

  it('MOST SPECIFIC WINS — a (branch, vertical) row beats the branch row', async () => {
    const series = [...LIVE_SERIES(), {
      id: 60, kind: 'student', branch_id: 40, vertical_id: 39, prefix: 'IVKP-', suffix: '',
      next_number: 7, padding: 4, reset_period: 'none', period_token: '',
    }];
    const m = mint(series);
    expect((await m.call(40, 39)).customerNo).toBe('IVKP-0007'); // INSTA VKP has its own row
    expect((await m.call(40, 38)).customerNo).toBe('VP-0116');   // BCL VKP still on the branch row
  });

  it('the Student ID and the internal record number are now ONE allocation, not two counters', async () => {
    // FB-2026-073: "VP0105" in the activity against "VP001-0038" on the profile.
    const m = mint();
    const a = await m.call(40, 38);
    expect(a.customerNo).toBe(a.studentNo);
    const b = await m.call(40, 38);
    // ONE number burned per student — 116 then 117, not 116/117 then 118/119.
    expect(b.customerNo).toBe('VP-0117');
    const updates = m.seen.filter((s) => /UPDATE number_series/.test(s));
    expect(updates).toHaveLength(2);
  });

  it('NOTHING ALREADY ISSUED IS TOUCHED — minting writes to no student row at all', async () => {
    const m = mint();
    await m.call(40, 38);
    expect(m.seen.some((s) => /UPDATE\s+student\b/i.test(s))).toBe(false);
    expect(m.seen.some((s) => /customer_no\s*=/i.test(s))).toBe(false);
    expect(m.seen.some((s) => /INSERT INTO student\b/i.test(s))).toBe(false);
  });

  it('the series is resolved on the STUDENT\'s own branch and vertical', async () => {
    const m = mint();
    await m.call(41, 41);
    const q = m.seen.find((s) => /FROM number_series/.test(s))!;
    expect(q).toMatch(/kind = \$2::varchar/);
    expect(q).toMatch(/branch_id IS NULL OR branch_id = \$3::bigint/);
    expect(q).toMatch(/vertical_id IS NULL OR vertical_id = \$4::bigint/);
  });

  it('an organisation with NO student series at all keeps the old centre-code ID (fallback)', async () => {
    const { customerNo, studentNo } = await mint([]).call(40, 38);
    expect(customerNo).toBe('VP001-0049'); // his coded bucket sat at next_seq 49
    // the internal record number still comes from the org-wide series `allocate()` creates on the way
    expect(studentNo).toBe('STU-0001');
    expect(studentNo).not.toBe(customerNo);
  });

  it('the fallback honours whatever centre code the org has set', async () => {
    const { customerNo } = await mint([], { centreCode: 'VKP01' }).call(40, 38);
    expect(customerNo).toBe('VKP01-0049');
  });
});
