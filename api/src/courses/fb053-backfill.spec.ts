import { backfillLeadCourseTextFromNote, courseFromMessage, rematchLeadCourses } from './course-match';

/**
 * FB-2026-053, RE-OPENED by the client on 14 Dec 2026 with one line:
 *
 *   "yes do it and fill the course as well"
 *
 * answering the offer the 13 Dec answer ended with: "the webform leads already in the system still
 * show the course in the note and the activity — if you want us to fill the Course box on those as
 * well, say the word and we will do it."
 *
 * The leads that arrived before the fix have the course only in the note on their **`create`
 * activity** — "it is in the lead's ACTIVITY — lead capture … English language" — and nothing in
 * `course_text`, so `rematchLeadCourses` (which reads `course_text`) could never reach them. There
 * is no `note` column on `lead` at all; that was found by running the backfill's dry run against the
 * live database, which is why the SELECT is pinned here. The backfill reads that activity with the
 * SAME `courseFromMessage` the live ingestion uses and fills `course_text`; the existing rematch
 * then links whatever matches a master row.
 */
const leadRow = (id: number, note: string | null, over: Record<string, unknown> = {}) =>
  ({ id: String(id), note, branch_id: '40', vertical_id: '38', ...over });

/** Fake db: one SELECT for the lead list, UPDATEs recorded. */
function fakeDb(rows: any[], courses: any[] = []) {
  const updates: Array<{ sql: string; params: unknown[] }> = [];
  return {
    updates,
    db: {
      query: async (sql: string, params: unknown[] = []) => {
        if (/^\s*UPDATE lead/.test(sql)) { updates.push({ sql, params }); return []; }
        if (/FROM m_course/.test(sql)) return courses;
        if (/FROM lead/.test(sql)) return rows;
        return [];
      },
    },
  };
}

describe('FB-2026-053 (re-open) — filling the Course box on the leads already in the system', () => {
  it('reads the course out of the note the lead already carries', async () => {
    const { db, updates } = fakeDb([
      leadRow(1, 'German Language'),
      leadRow(2, ' | Course: SAP S/4HANA FICO'),
      leadRow(3, 'Spoken English Classes'),
    ]);
    const out = await backfillLeadCourseTextFromNote(db as any);
    expect(out.filled.map((f) => f.course_text)).toEqual(['German Language', 'SAP S/4HANA FICO', 'Spoken English Classes']);
    expect(updates).toHaveLength(3);
  });

  it('a real message is left alone — it stays just a note', async () => {
    const { db, updates } = fakeDb([
      leadRow(1, 'please call me in the evening'),
      leadRow(2, 'Hi, I want to know the fees for German. Call back?'),
      leadRow(3, 'Interested'),
    ]);
    const out = await backfillLeadCourseTextFromNote(db as any);
    expect(out.examined).toBe(3);
    expect(out.filled).toEqual([]);
    expect(updates).toHaveLength(0);
  });

  it('the UPDATE can never overwrite a course a person picked, or a note', async () => {
    const { db, updates } = fakeDb([leadRow(1, 'German Language')]);
    await backfillLeadCourseTextFromNote(db as any);
    const sql = updates[0].sql.replace(/\s+/g, ' ');
    expect(sql).toContain('SET course_text = $1');
    expect(sql).toContain('course_id IS NULL');
    expect(sql).toContain("COALESCE(course_text, '') = ''");
    expect(sql).not.toMatch(/\bnote\s*=/);
    expect(sql).not.toContain('course_id =');
  });

  it('reads the CAPTURE activity only, and only unlinked, text-less, live leads', async () => {
    const seen: string[] = [];
    const db = { query: async (sql: string) => { seen.push(sql.replace(/\s+/g, ' ')); return []; } };
    await backfillLeadCourseTextFromNote(db as any);
    expect(seen[0]).toContain('FROM lead_activity a');
    expect(seen[0]).toContain("a.type = 'create'");          // the lead-capture row, not a typed note
    expect(seen[0]).toContain('l.course_id IS NULL');
    expect(seen[0]).toContain("COALESCE(l.course_text, '') = ''");
    expect(seen[0]).toContain('l.deleted_at IS NULL');
  });

  it("a note somebody typed later is never read — only the capture's own", async () => {
    // the fake db returns rows for the capture join; a 'note' activity must not reach the function
    const seen: string[] = [];
    const db = { query: async (sql: string) => { seen.push(sql.replace(/\s+/g, ' ')); return []; } };
    await backfillLeadCourseTextFromNote(db as any);
    expect(seen[0]).not.toMatch(/a\.type\s*(=|IN)\s*'note'/);
    expect(seen[0]).toMatch(/LIMIT 1/);                       // one capture note per lead, the earliest
  });

  it('dryRun reports exactly what it would fill and writes nothing', async () => {
    const { db, updates } = fakeDb([leadRow(1, 'German Language'), leadRow(2, 'call me later')]);
    const out = await backfillLeadCourseTextFromNote(db as any, { dryRun: true });
    expect(out.filled).toEqual([{ id: 1, note: 'German Language', course_text: 'German Language' }]);
    expect(updates).toHaveLength(0);
  });

  it('an empty or null note is skipped without an error', async () => {
    const { db } = fakeDb([leadRow(1, null), leadRow(2, '')]);
    await expect(backfillLeadCourseTextFromNote(db as any)).resolves.toEqual({ examined: 2, filled: [] });
  });

  it('after the backfill the EXISTING rematch links what matches a master row', async () => {
    // one pass of the real pipeline: backfill writes course_text, rematch turns it into course_id
    const courses = [{ id: '7', name: 'Spanish Language', code: 'SPN', meta: null }];
    const store: Record<number, { course_text?: string }> = {};
    const db = {
      query: async (sql: string, params: unknown[] = []) => {
        if (/^\s*UPDATE lead SET course_text/.test(sql)) { store[Number(params[1])] = { course_text: String(params[0]) }; return []; }
        if (/^\s*UPDATE lead SET course_id/.test(sql)) { (store[Number(params[1])] as any).linked = Number(params[0]); return []; }
        if (/FROM m_course/.test(sql)) return courses;
        if (/course_text IS NOT NULL/.test(sql)) {
          return Object.entries(store).map(([id, v]) => ({ id, branch_id: '40', vertical_id: '38', course_text: v.course_text }));
        }
        if (/FROM lead/.test(sql)) return [leadRow(5, 'Spanish Language'), leadRow(6, 'Klingon Language')];
        return [];
      },
    };
    const out = await backfillLeadCourseTextFromNote(db as any);
    expect(out.filled).toHaveLength(2);
    await expect(rematchLeadCourses(db as any)).resolves.toBe(1);   // Spanish links, Klingon does not
    expect((store[5] as any).linked).toBe(7);
    expect((store[6] as any).linked).toBeUndefined();               // stays "Lead said: Klingon Language"
  });
});

/**
 * Found on the live data while dry-running the backfill, before anything was written: of the 140
 * leads it would fill, one was wrong — lead 73's enquiry message is "no need any course". It ends in
 * "course", it is short and it has no full stop, so the unlabelled branch read it as a course name.
 * A sentence ABOUT a course is not the name of one.
 */
describe('FB-2026-053 — a sentence about a course is not a course', () => {
  const cases: Array<[string, string | null]> = [
    ['no need any course', null],
    ['not interested in any course', null],
    ['please call me about the course', null],
    ['what are the fees for this course', null],
    ['I want a German course', null],
    ['German Language', 'German Language'],
    ['Spoken English Classes', 'Spoken English Classes'],
    ['Diploma in French Language', 'Diploma in French Language'],
    ['Advanced Diploma', 'Advanced Diploma'],
  ];
  for (const [note, expected] of cases) {
    it(`${JSON.stringify(note)} -> ${JSON.stringify(expected)}`, () => {
      expect(courseFromMessage(note)).toBe(expected);
    });
  }

  it('a LABELLED course is still trusted even when it reads like a sentence', () => {
    // the client's own form put the label there, so it is the course whatever words follow
    expect(courseFromMessage(' | Course: Advanced Excel With GenAI')).toBe('Advanced Excel With GenAI');
    expect(courseFromMessage('Course: How to Learn German')).toBe('How to Learn German');
  });
});

/**
 * Also found in the live dry run: three of his leads post "| Course: 0" — the website form's empty
 * value. Labelled or not, a course has to be a NAME; "Lead said: 0" helps nobody.
 */
describe('FB-2026-053 — a labelled value still has to be a name', () => {
  it('"Course: 0" and other letterless values are not a course', () => {
    expect(courseFromMessage('| Course: 0')).toBeNull();
    expect(courseFromMessage('Course: -')).toBeNull();
    expect(courseFromMessage('Course: 123')).toBeNull();
  });

  it('a real labelled course with digits in it still comes through', () => {
    expect(courseFromMessage('| Course: SAP S/4HANA FICO')).toBe('SAP S/4HANA FICO');
    expect(courseFromMessage('Course: Level 2 German')).toBe('Level 2 German');
  });
});
