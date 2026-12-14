/**
 * Course matching for inbound leads (client 10 Nov 2026, point 2).
 *
 * A Facebook form or an import sends the course as free text ("french_language", "French",
 * "FR001"). It links to a Course master row when, after normalising both sides, it equals the
 * course NAME, its CODE, or one of its CUSTOM NAMES (m_course.meta.aliases, edited in Course
 * Management). Normalising lower-cases and turns _ - . / into spaces, so "french_language"
 * matches "French Language" without any custom name at all.
 *
 * Scope follows the Add-Lead course dropdown (UAT #27): a course pinned to another Branch /
 * Vertical is not eligible; where the same key exists in several places the course pinned to
 * the lead's own Branch + Vertical wins over an unpinned one.
 */

export interface CourseRow {
  id: string | number;
  name: string;
  code?: string | null;
  meta?: Record<string, unknown> | null;
  /** optional pre-extracted meta.branch_id / meta.vertical_id */
  branch_id?: string | number | null;
  vertical_id?: string | number | null;
}

/** "French_Language?" -> "french language" */
export function normCourseKey(raw: unknown): string {
  return String(raw ?? '')
    .toLowerCase()
    .replace(/[_\-./\\|,:;?!()[\]{}"']+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * FB-2026-005 (client, 23 Nov) — "the course is not fetched from the form": a Facebook form answers
 * "french" and the course is called "French Language" — 50 leads stayed unlinked. The SHORT key is the
 * name without a trailing generic word (language, course, classes, training, program), "" when there
 * is none. Used only when exactly one eligible course has that short key, and always weakest (an
 * exact name, code or custom name wins).
 */
export function shortCourseKey(name: unknown): string {
  const k = normCourseKey(name);
  const s = k.replace(/\s+(languages?|courses?|class(?:es)?|training|programs?|programmes?)$/, '').trim();
  return s && s !== k ? s : '';
}

/**
 * THE COURSE INSIDE THE MESSAGE — FB-2026-053 (client, 7 Dec 2026) and FB-2026-066 (11 Dec, him
 * chasing it): "this is the campaign BCL webform, Insta webform … it fills up the form from
 * [my website], then it is integrated through webhook. Details are coming today, but THIS COURSE
 * IS NOT COMING … why is this course not coming? Then display the course here as well." On 11 Dec
 * he found where it does arrive: "it is in the lead's ACTIVITY — lead capture … English language".
 *
 * His two live webforms (capture_channel 41 "BCL Webform" and 43 "Insta Webform") post an
 * IndiaMART-shaped payload with NO course field at all:
 *     {"MOBILE":"…","SENDER_NAME":"Kanak","SENDER_EMAIL":"…","QUERY_MESSAGE":"German Language"}
 *     {"MOBILE":"…","SENDER_NAME":"Rajeev Giri","SENDER_EMAIL":"…","QUERY_MESSAGE":" | Course: SAP FICO"}
 * QUERY_MESSAGE is the enquiry MESSAGE, so the course he typed landed in the lead's note and its
 * activity row — never in `course`. This reads it back out of the message:
 *
 *   · a segment that LABELS it — "Course: SAP FICO", "Program - German" — always counts;
 *   · otherwise a short segment that ends in a course word ("German Language", "Spoken English
 *     Classes") counts as the course the enquiry is about.
 *
 * Anything else (a real sentence, "please call me") is left alone — it stays the note, as now.
 * What comes back is still only TEXT: it goes through the same master lookup / custom-name
 * matching as a course any other channel sends, so an unmatched one shows as "Lead said: …" and
 * links itself the moment the course (or a custom name for it) exists.
 */
const COURSE_WORD = /\b(languages?|courses?|class(?:es)?|training|programs?|programmes?|diplomas?)\s*$/i;
/**
 * Words that mean the segment is a SENTENCE about a course, not the name of one. Found on the live
 * data while dry-running the FB-2026-053 backfill, before anything was written: lead 73's enquiry
 * message is "no need any course" — it ends in "course", it is short and it has no full stop, so the
 * unlabelled branch below read it as the course the enquiry was about. A course is never called
 * "no need any course". Only the UNLABELLED branch is guarded: a segment the form labels
 * ("Course: …") is always trusted, because the client's own form put that label there.
 */
const NOT_A_COURSE = /\b(no|not|dont|don't|none|any|need|needed|want|wanted|please|kindly|call|callback|enquiry|enquire|inquiry|fees?|price|cost|when|how|why|interested)\b/i;
export function courseFromMessage(message: unknown): string | null {
  const segments = String(message ?? '').split(/[|\r\n]+/).map((x) => x.trim()).filter(Boolean);
  for (const seg of segments) {
    const m = /^(?:course|programme|program|interested\s*in)\s*[:\-–]\s*(.+)$/i.exec(seg);
    // A labelled value is trusted — but it has to be a NAME. Three of his live leads post
    // "| Course: 0" (the form's empty value), which would have shown as "Lead said: 0" on the
    // lead and in the Course column. A course name always has at least one letter in it.
    if (m && m[1].trim() && /\p{L}/u.test(m[1])) return m[1].trim().slice(0, 200);
  }
  for (const seg of segments) {
    if (seg.length <= 60 && COURSE_WORD.test(seg) && !/[.?!]/.test(seg) && !NOT_A_COURSE.test(seg)) return seg.slice(0, 200);
  }
  return null;
}

/** meta.aliases may be an array or a comma / newline separated string. */
export function courseAliases(meta: Record<string, unknown> | null | undefined): string[] {
  const a = meta?.aliases;
  const list = Array.isArray(a) ? a : typeof a === 'string' ? a.split(/[,\n]/) : [];
  return [...new Set(list.map((x) => String(x ?? '').trim()).filter(Boolean))];
}

function pinned(r: CourseRow, k: 'branch_id' | 'vertical_id'): number | null {
  const v = r[k] ?? r.meta?.[k];
  return v == null || v === '' ? null : Number(v);
}

/**
 * key -> course id for one Branch › Vertical. Keys: the literal lower-cased name / code (what the
 * importer always accepted) plus the normalised name, code and every custom name.
 */
export function buildCourseKeyMap(rows: CourseRow[], branchId: number, verticalId: number): Map<string, number> {
  const rank = (r: CourseRow): number => {
    const b = pinned(r, 'branch_id');
    const v = pinned(r, 'vertical_id');
    if ((b != null && b !== branchId) || (v != null && v !== verticalId)) return -1;
    return (b != null ? 1 : 0) + (v != null ? 1 : 0);
  };
  const eligible = rows.map((r) => ({ r, rk: rank(r) })).filter((x) => x.rk >= 0).sort((a, b) => a.rk - b.rk);
  const map = new Map<string, number>();
  const put = (k: string, id: number) => { if (k) map.set(k, id); };
  // FB-2026-005 — short keys first (weakest), and only the unambiguous ones
  const shortIds = new Map<string, Set<number>>();
  for (const { r } of eligible) {
    const sk = shortCourseKey(r.name);
    if (sk) shortIds.set(sk, (shortIds.get(sk) ?? new Set()).add(Number(r.id)));
  }
  for (const [sk, ids] of shortIds) if (ids.size === 1) put(sk, [...ids][0]);
  // weakest first: custom names, then codes, then names — so a better-scoped course overwrites an
  // unscoped one, and a literal name always resolves to its own course.
  for (const { r } of eligible) for (const a of courseAliases(r.meta)) put(normCourseKey(a), Number(r.id));
  for (const { r } of eligible) {
    const code = String(r.code ?? '').trim();
    put(code.toLowerCase(), Number(r.id));
    put(normCourseKey(code), Number(r.id));
  }
  for (const { r } of eligible) {
    put(String(r.name).trim().toLowerCase(), Number(r.id));
    put(normCourseKey(r.name), Number(r.id));
  }
  return map;
}

/** Look a raw course value up in a key map (literal first, then normalised). */
export function lookupCourse(map: Map<string, number>, raw: unknown): number | null {
  const v = String(raw ?? '').trim();
  if (!v) return null;
  return map.get(v.toLowerCase()) ?? map.get(normCourseKey(v)) ?? null;
}

type Db = { query: (sql: string, params?: unknown[]) => Promise<any[]> };

/**
 * FB-2026-053, RE-OPENED 14 Dec 2026 — "yes do it and fill the course as well", answering the offer
 * at the end of the 13 Dec answer ("the webform leads already in the system still show the course in
 * the note and the activity — if you want us to fill the Course box on those as well, say the word").
 *
 * The leads that arrived BEFORE the fix never got `course_text` either: the course is sitting only
 * in the enquiry message, which the capture writes as the note on the lead's **`create` activity** —
 * "it is in the lead's ACTIVITY — lead capture … English language", which is exactly where he found
 * it. (There is no `note` column on `lead`; the message has always lived on that activity row.)
 * This reads it back out with the very same `courseFromMessage` the live ingestion now uses and
 * writes it to `course_text` — `rematchLeadCourses` below then links the ones that match a master
 * row, exactly as it does for a lead arriving today. It is additive and narrow:
 *   · only leads with NO course picked and NO course text — a course a person chose is never touched;
 *   · only the `create` activity is read, never a later note somebody typed;
 *   · the activity row itself is never modified, and no row is deleted or created;
 *   · a note that is a real sentence yields nothing and the lead is left exactly as it is.
 * `dryRun` returns what it WOULD fill and writes nothing.
 */
export async function backfillLeadCourseTextFromNote(
  db: Db, opts: { dryRun?: boolean } = {},
): Promise<{ examined: number; filled: Array<{ id: number; note: string; course_text: string }> }> {
  const leads = await db.query(
    `SELECT l.id, la.note
       FROM lead l
       JOIN LATERAL (SELECT a.note FROM lead_activity a
                      WHERE a.lead_id = l.id AND a.type = 'create' AND COALESCE(a.note, '') <> ''
                      ORDER BY a.occurred_at, a.id LIMIT 1) la ON true
      WHERE l.course_id IS NULL AND COALESCE(l.course_text, '') = '' AND l.deleted_at IS NULL
      ORDER BY l.id`,
  ) as Array<{ id: string; note: string }>;
  const filled: Array<{ id: number; note: string; course_text: string }> = [];
  for (const l of leads) {
    const text = courseFromMessage(l.note);
    if (!text) continue;
    filled.push({ id: Number(l.id), note: String(l.note), course_text: text });
    if (opts.dryRun) continue;
    await db.query(
      `UPDATE lead SET course_text = $1, updated_at = now()
        WHERE id = $2 AND course_id IS NULL AND COALESCE(course_text, '') = ''`,
      [text, Number(l.id)],
    );
  }
  return { examined: leads.length, filled };
}

/**
 * Link every lead that still has no course but kept the source's course text to the Course master
 * row it now matches (after a course or one of its custom names was added). Returns how many leads
 * were linked. Never overwrites a course a user already picked.
 */
export async function rematchLeadCourses(db: Db): Promise<number> {
  const courses = await db.query(
    `SELECT id, name, code, meta FROM m_course WHERE deleted_at IS NULL AND is_active`,
  ) as CourseRow[];
  if (!courses.length) return 0;
  const leads = await db.query(
    `SELECT id, branch_id, vertical_id, course_text FROM lead
      WHERE course_id IS NULL AND course_text IS NOT NULL AND deleted_at IS NULL`,
  ) as Array<{ id: string; branch_id: string; vertical_id: string; course_text: string }>;
  const maps = new Map<string, Map<string, number>>();
  let linked = 0;
  for (const l of leads) {
    const k = `${l.branch_id}:${l.vertical_id}`;
    if (!maps.has(k)) maps.set(k, buildCourseKeyMap(courses, Number(l.branch_id), Number(l.vertical_id)));
    const id = lookupCourse(maps.get(k)!, l.course_text);
    if (id == null) continue;
    await db.query(
      `UPDATE lead SET course_id = $1, updated_at = now() WHERE id = $2 AND course_id IS NULL`,
      [id, Number(l.id)],
    );
    linked++;
  }
  return linked;
}
