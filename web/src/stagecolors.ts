/**
 * LEAD STAGE + STATUS COLOURS — FB-2026-052 (Md Alam, 7 Dec 2026).
 *
 *   "This is the enrolment stage, this is green … this is already converted. This is a new
 *    enquiry — make it red, not green. Keep the background red … stage is new, new will be red.
 *    Contacted — make it different. Counselling — different colours … you have made all the
 *    colours one by one, so make it a colour combination."
 *
 * Every lead stage that was not Won or Lost was drawn in ONE colour, and every lead status in
 * grey, so a brand-new enquiry and a converted admission looked the same on the list — nothing
 * stood out and a colour meant nothing.
 *
 * The scheme reads along the pipeline: an untouched enquiry is warm (orange — "new will be
 * red"), working stages step through amber → indigo → cyan → blue as the lead progresses, a won
 * / converted / enrolled stage is green, and a lost or dead one is grey, which is what a closed
 * row should look like.
 *
 * TWO REDS, ON PURPOSE. The SLA-breach pill and the red flag keep `b-rose` / `b-red` — he says
 * himself "as this is the breach, it is red … it looks like a red mark", so a breach must stay
 * the loudest thing on the row. A new enquiry is ORANGE (`b-orange`), next to red without being
 * it, and it sits in a different column.
 *
 * Stages are configurable per pipeline, so this cannot be a fixed list of names: it reads the
 * words the stage is NAMED with, and anything it has never heard of still gets a stable colour
 * of its own (the same name always lands on the same colour) rather than everything sharing one.
 */

/** Badge classes used for the "working" stages nobody has named in a way we recognise. */
const ROTATION = ['b-indigo', 'b-cyan', 'b-amber', 'b-blue', 'b-warm', 'b-hot'] as const;

/** word → badge class, tried in order; the first whose pattern appears in the name wins. */
const BY_WORD: Array<[RegExp, string]> = [
  // closed, either way — these must beat the "new/contact" words in a name like "Closed - Won"
  [/\b(won|convert|enrol|enroll|admitted|admission|joined|paid|success)/i, 'b-green'],
  [/\b(lost|drop|reject|junk|dead|not\s*interested|unqualified|invalid|duplicate|closed)/i, 'b-gray'],
  // the start of the pipeline — the client's "new will be red"
  [/\b(new|fresh|enquiry|inquiry|unassigned|untouched|open|raw)/i, 'b-orange'],
  // working it
  [/\b(contact|connect|call|attempt|reach|response|follow)/i, 'b-amber'],
  [/\b(counsel|qualif|interest|nurtur|demo|meeting|visit|walk|trial|discussion)/i, 'b-indigo'],
  [/\b(document|proposal|quot|negoti|offer|review|verification)/i, 'b-cyan'],
  [/\b(hot|ready|payment|fee|registration|register|final)/i, 'b-blue'],
];

/** A stable colour for a name we do not recognise — the same name always gets the same one. */
function stable(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return ROTATION[h % ROTATION.length];
}

/**
 * The badge class for a lead STAGE. `type` is the stage master's own kind ('open' | 'won' |
 * 'lost'), which is authoritative when it is set — a pipeline may call its won stage anything.
 */
export function stageBadgeClass(name?: string | null, type?: string | null): string {
  if (type === 'won') return 'b-green';
  if (type === 'lost') return 'b-gray';
  const n = String(name ?? '').trim();
  if (!n || n === '—') return 'b-gray';
  for (const [re, cls] of BY_WORD) if (re.test(n)) return cls;
  return stable(n);
}

/** The badge class for a lead STATUS (the status master). Same scheme, so the row reads as one. */
export function statusBadgeClass(name?: string | null): string {
  const n = String(name ?? '').trim();
  if (!n || n === '—') return 'b-gray';
  for (const [re, cls] of BY_WORD) if (re.test(n)) return cls;
  return stable(n);
}
