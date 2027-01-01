/**
 * FB-2026-037 (client, re-opened 6 Dec 2026) — "If you would rather these were editable from the
 * Settings screen like the others, say so and I will raise it as its own request? YES i want this
 * i dont want year in any series so make it editable".
 *
 * Student ID / Roll Number / Enrolment Number are built from his own master codes as
 * <CODE>-<YEAR>-<NNN> and had no row on Administration › Settings › Numbering series at all. They
 * have one now, with the two things the format actually decides: whether the YEAR appears, and how
 * many digits the serial carries.
 *
 * The dangerous half is the COUNTER. `coded_number_seq` is keyed (org, scope, code, YEAR); taking
 * the year out of the printed number while leaving the counter per-year would restart at 001 every
 * January and mint a number that LOOKS like one already given to a student. With the year off the
 * serial is counted in the reserved bucket 0, seeded above the highest serial that code has reached
 * in any year — these tests pin exactly that.
 */
import { CODED_DEFAULT, CODED_SCOPES, NO_YEAR_BUCKET, NumberingService, formatCoded, istYear } from './numbering.service';

function fakeDb(rows: Record<string, unknown[]>) {
  const seen: string[] = [];
  const params: unknown[][] = [];
  const pick = (sql: string, p?: unknown[]): unknown[] => {
    seen.push(sql); params.push(p ?? []);
    for (const k of Object.keys(rows)) if (sql.includes(k)) return rows[k] as unknown[];
    return [];
  };
  return {
    seen, params,
    db: {
      query: async (sql: string, p?: unknown[]) => pick(sql, p),
      one: async (sql: string, p?: unknown[]) => pick(sql, p)[0] ?? null,
      tx: async (fn: any) => fn({ query: async (sql: string, p?: unknown[]) => ({ rows: pick(sql, p) }) }),
    } as never,
  };
}
const ORG = { 'FROM organisation': [{ id: 1 }] };
const AT = new Date('2026-07-16T12:00:00Z');

describe('FB-2026-037 — formatCoded without the year', () => {
  it('leaves the year out altogether, it does not blank it', () => {
    expect(formatCoded('DCH016', 2026, 1, { include_year: false, padding: 3 })).toBe('DCH016-001');
    expect(formatCoded('BCL_VKP01', 2026, 24, { include_year: false, padding: 3 })).toBe('BCL_VKP01-024');
  });
  it('keeps the current format when nothing is configured', () => {
    expect(formatCoded('DCH016', 2026, 1)).toBe('DCH016-2026-001');
    expect(CODED_DEFAULT).toEqual({ include_year: true, padding: 3 });
  });
  it('honours the number of digits, and never truncates a serial wider than them', () => {
    expect(formatCoded('JP05', 2026, 7, { include_year: true, padding: 5 })).toBe('JP05-2026-00007');
    expect(formatCoded('JP05', 2026, 7, { include_year: false, padding: 0 })).toBe('JP05-7');
    expect(formatCoded('JP05', 2026, 123456, { include_year: false, padding: 3 })).toBe('JP05-123456');
  });
  it('a padding outside 0-12 cannot produce a silly number', () => {
    expect(formatCoded('A', 2026, 1, { include_year: false, padding: -4 })).toBe('A-1');
    expect(formatCoded('A', 2026, 1, { include_year: false, padding: 99 })).toBe('A-' + '0'.repeat(11) + '1');
  });
});

describe('FB-2026-037 — allocation reads the org setting', () => {
  it('with no config row it allocates exactly what it allocated before', async () => {
    const { db, seen } = fakeDb({ ...ORG, 'INSERT INTO coded_number_seq': [{ allocated: 1 }] });
    expect(await new NumberingService(db).allocateCoded('roll', 'BCL', undefined, AT)).toBe('BCL-2026-001');
    expect(seen.some((s) => /FROM coded_number_config/.test(s))).toBe(true);
  });

  it('with the year OFF the number carries no year and the bucket is 0, not the year', async () => {
    const { db, seen, params } = fakeDb({
      ...ORG,
      'FROM coded_number_config': [{ include_year: false, padding: 3 }],
      'INSERT INTO coded_number_seq': [{ allocated: 25 }],
    });
    expect(await new NumberingService(db).allocateCoded('roll', 'BCL_VKP01', undefined, AT)).toBe('BCL_VKP01-025');
    const i = seen.findIndex((s) => /INSERT INTO coded_number_seq/.test(s));
    expect(params[i][3]).toBe(NO_YEAR_BUCKET);
  });

  it('with the year ON the bucket is still the IST year', async () => {
    const { db, seen, params } = fakeDb({
      ...ORG,
      'FROM coded_number_config': [{ include_year: true, padding: 3 }],
      'INSERT INTO coded_number_seq': [{ allocated: 2 }],
    });
    await new NumberingService(db).allocateCoded('enrolment', 'JP05', undefined, AT);
    const i = seen.findIndex((s) => /INSERT INTO coded_number_seq/.test(s));
    expect(params[i][3]).toBe(istYear(AT));
  });

  it('the no-year bucket is SEEDED above the highest serial that code ever issued', async () => {
    // Otherwise switching the year off would hand out 001 again for a code already at 024.
    const { db, seen } = fakeDb({ ...ORG, 'FROM coded_number_config': [{ include_year: false, padding: 3 }], 'INSERT INTO coded_number_seq': [{ allocated: 25 }] });
    await new NumberingService(db).allocateCoded('roll', 'BCL_VKP01', undefined, AT);
    const ins = seen.find((s) => /INSERT INTO coded_number_seq/.test(s))!;
    expect(ins).toMatch(/GREATEST\(2, COALESCE\(\(SELECT max\(s\.next_seq\)/);
    expect(ins).toMatch(/s\.code = \$3::varchar/);
    // and it is still ONE statement, so the row lock is still the mutex
    expect(ins).toMatch(/ON CONFLICT \(org_id, scope, code, year\)/);
    expect(seen.filter((s) => /INSERT INTO coded_number_seq/.test(s))).toHaveLength(1);
  });

  it('a different digit count comes through on a real allocation', async () => {
    const { db } = fakeDb({ ...ORG, 'FROM coded_number_config': [{ include_year: true, padding: 5 }], 'INSERT INTO coded_number_seq': [{ allocated: 24 }] });
    expect(await new NumberingService(db).allocateCoded('student', 'VP001', undefined, AT)).toBe('VP001-2026-00024');
  });
});

describe('FB-2026-037 — the Settings screen list and save', () => {
  it('lists all three scopes even when nothing has been configured', async () => {
    const { db } = fakeDb({ ...ORG });
    const out = await new NumberingService(db).listCoded();
    expect(out.map((r) => r.scope)).toEqual(CODED_SCOPES);
    expect(out.every((r) => r.include_year === true && r.padding === 3 && r.configured === false)).toBe(true);
  });

  it('previews with the org own code when there is one, and says where the code comes from', async () => {
    const { db } = fakeDb({
      ...ORG,
      'FROM coded_number_config WHERE org_id': [{ scope: 'roll', include_year: false, padding: 3, updated_at: '2026-12-07' }],
      'FROM coded_number_seq': [{ scope: 'roll', code: 'BCL_VKP01', next_seq: 25 }, { scope: 'enrolment', code: 'JP05', next_seq: 5 }],
    });
    const out = await new NumberingService(db).listCoded();
    const roll = out.find((r) => r.scope === 'roll')!;
    expect(roll.preview).toBe('BCL_VKP01-025');
    expect(roll.include_year).toBe(false);
    expect(roll.code_from).toMatch(/Masters . Verticals/);
    // `listCoded()` previews with TODAY's IST year, so these two cannot carry a literal one —
    // they read 2026 until 00:00 IST on 1 Jan 2027 and went red by themselves that minute.
    const yr = istYear(new Date());
    expect(out.find((r) => r.scope === 'enrolment')!.preview).toBe(`JP05-${yr}-005`);
    // a scope with no number issued yet still previews, with a placeholder code
    expect(out.find((r) => r.scope === 'student')!.preview).toBe(`CODE-${yr}-001`);
  });

  it('saves one scope as an upsert and records who changed it', async () => {
    const { db, seen, params } = fakeDb({ ...ORG });
    await new NumberingService(db).saveCoded({ scope: 'roll', include_year: false, padding: 4 }, 7);
    const i = seen.findIndex((s) => /INSERT INTO coded_number_config/.test(s));
    expect(i).toBeGreaterThan(-1);
    expect(seen[i]).toMatch(/ON CONFLICT \(org_id, scope\)/);
    expect(params[i].slice(1)).toEqual(['roll', false, 4, 7]);
  });

  it('refuses a scope it does not know and a silly digit count — never a 500', async () => {
    const svc = new NumberingService(fakeDb({ ...ORG }).db);
    await expect(svc.saveCoded({ scope: 'quotation' }, 1)).rejects.toThrow(/Unknown coded numbering series/);
    await expect(svc.saveCoded({ scope: 'roll', padding: 99 }, 1)).rejects.toThrow(/between 0 and 12/);
    await expect(svc.saveCoded({ scope: 'roll', padding: 2.5 }, 1)).rejects.toThrow(/between 0 and 12/);
  });

  it('an omitted include_year means ON — a half-filled body cannot silently drop the year', async () => {
    const { db, seen, params } = fakeDb({ ...ORG });
    await new NumberingService(db).saveCoded({ scope: 'enrolment', padding: 3 }, 7);
    const i = seen.findIndex((s) => /INSERT INTO coded_number_config/.test(s));
    expect(params[i][2]).toBe(true);
  });
});
