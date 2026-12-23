/**
 * FB-2026-050 (client, 6 Dec 2026) — Notes and Activity are the wrong way round on a lead.
 *
 * His words: "I have reassigned this lead to the other counsellor, so the notes have come into
 * ACTIVITY … the notes should come HERE, they should not come here. The second problem: in the
 * enrolment, the fee receipts, the fee setup, anything that is changed or accepted — these are
 * coming into the NOTES. These should come into ACTIVITY. The notes is only comment and remarks
 * … any activity that has been done on the lead should be seen here."
 *
 * Why it happened: every module that records something against a lead writes its sentence onto
 * `lead_activity` as `type='note'` — a fee receipt (fee.service.ts), an enrolment, a quotation, a
 * refund, a journey run, the WhatsApp bot handing over, the convert-to-student step. The Notes
 * tab showed every `type='note'` row, so all of those machine records landed in Notes; and the
 * Activity tab showed everything, so the remarks people type landed there too.
 *
 * The split, as he describes it:
 *   Notes    = what a PERSON wrote — a typed note, and the remark typed in the Reassign box.
 *   Activity = what HAPPENED — every event, including the machine records above.
 * No row is hidden: everything still appears in exactly one of the two tabs.
 *
 * The machine records are told apart by the sentence each writer composes (the vocabulary below
 * is taken from those writers, not guessed). Rows are classified on READ, so the leads he is
 * looking at today are right straight away and nothing in the database is rewritten.
 */

export interface HistoryRow {
  type: string;
  note: string | null;
  to_value?: any;
}

/**
 * The sentences our own services write onto a lead as `type='note'`. Anchored at the start of
 * the note, because every one of them is composed by us and begins with its own noun.
 *   enrolment.service.ts  Enrolled — E-0001 · Enrolment E-0001 approved — active · Enrolment
 *                         E-0001 submitted for approval (…) · Discount above cap on … ·
 *                         Over-cap discount on … approved/rejected …
 *   fee.service.ts        Course fee received ₹4,000.00 (Cash) — receipt FR-0012 · Exam fee
 *                         received … · Receipt FR-0012 corrected: … · Receipt … sent for
 *                         approval · Receipt … approved · Receipt … approval sent back: … ·
 *                         Payment reversed: receipt …
 *   refund.service.ts     Refund requested ₹500.00 (Cash) — … · Refund of ₹500.00 REJECTED · …
 *                         Refund RF-1 APPROVED — …
 *   quotation.service.ts  Quotation Q-1 created (draft) · Quotation revised → … · Quotation … sent
 *   student.service.ts    Converted to student S-0001
 *   journey.service.ts    Journey "Welcome" ran: whatsapp, sms
 *   bots.service.ts       WhatsApp: the student asked for a counsellor ("…") — bot switched off…
 */
const SYSTEM_RECORD_RE = new RegExp(
  '^(?:'
  + 'Enrolled\\b|Enrolment\\b'
  + '|Discount above cap\\b|Over-cap discount\\b'
  + '|(?:Course|Exam) fee received\\b'
  + '|Receipt\\b|Payment reversed\\b'
  + '|Refund\\b'
  + '|Quotation\\b'
  + '|Converted to student\\b'
  + '|Journey "'
  + '|WhatsApp: the student asked for a counsellor\\b'
  + ')',
);

/** A `type='note'` row that one of our services wrote, not a person. */
export function isSystemRecord(a: HistoryRow): boolean {
  return a.type === 'note' && SYSTEM_RECORD_RE.test((a.note ?? '').trim());
}

/** A row that carries a remark a person typed into the Reassign / bulk-transfer box. */
function isReassignRemark(a: HistoryRow): boolean {
  return (a.type === 'assign' || a.type === 'transfer') && !!(a.note ?? '').trim();
}

/** A row whose whole content is something a person wrote — the Notes tab. */
export function isHumanNote(a: HistoryRow): boolean {
  return (a.type === 'note' && !isSystemRecord(a)) || isReassignRemark(a);
}

/**
 * The Notes tab: typed notes and typed reassign remarks, nothing a machine composed.
 * FB-2026-027 put the reassign remark on the assign row and he asked for it here as well; the
 * assign EVENT keeps its own row on Activity, so the history of who moved the lead is unbroken.
 */
export function leadNotes<T extends HistoryRow>(activities: readonly T[]): T[] {
  return activities.filter(isHumanNote);
}

/**
 * The Activity tab: everything that happened, which is every row except a plain typed note.
 * The machine records stay here — that is where he asked for them.
 */
export function leadEvents<T extends HistoryRow>(activities: readonly T[]): T[] {
  return activities.filter((a) => !(a.type === 'note' && !isSystemRecord(a)));
}
