/**
 * When the daily reply round (api/scripts/feedback-ops.js, 15:00 + 19:00 IST) may close a note
 * by itself.
 *
 * FB-2026-019 / FB-2026-007, 30 Nov 2026 — it was closing notes the CLIENT had just re-opened.
 * The client files every note from an account that is on the feedback team, and the reply box
 * offered "This is the team's answer" already ticked, so "still not able to search, recheck and
 * fix it" was stored as OUR answer: the note went to Answered and, twenty hours later, the round
 * resolved the complaint nobody had answered. Who wrote last is what decides it — a message from
 * the person who REPORTED the note is the reporter coming back, whatever flag it carries, and a
 * note is never closed over their words.
 */
export interface AutoCloseNote { reference: string; status: string; created_by: number | string | null }
export interface AutoCloseLast { author_id: number | string | null; is_answer?: boolean | null; created_at: Date | string }

/** Hours since `d`, rounded — the same arithmetic the script reports with. */
export const hoursSince = (d: Date | string, now = Date.now()) =>
  Math.round((now - new Date(d).getTime()) / 36e5);

/**
 * `null` = it may be resolved. Anything else is the reason it must not be, in the words the
 * round prints to its log.
 */
export function autoCloseBlockedBecause(
  note: AutoCloseNote,
  last: AutoCloseLast | null | undefined,
  opts: { minHours: number; isQuestion?: boolean; now?: number },
): string | null {
  if (note.status !== 'ANSWERED') return `is ${note.status}, not closed`;
  if (opts.isQuestion) return 'our answer was a question — waiting for the client';
  if (!last) return 'nothing on the thread yet, not closed';
  const reporter = note.created_by == null ? null : String(note.created_by);
  if (reporter !== null && last.author_id != null && String(last.author_id) === reporter) {
    return 'the REPORTER wrote last — they came back, not closed';
  }
  if (!last.is_answer) return 'the last word is not our answer, not closed';
  const h = hoursSince(last.created_at, opts.now ?? Date.now());
  if (h < opts.minHours) return `answered ${h}h ago (< ${opts.minHours}h), not closed yet`;
  return null;
}
