/**
 * WHAT A PAYMENT IS FOR — FB-2026-038 (client, re-opened 7 Dec 2026):
 *   "then how to collect exam fee there are no any option to collect exam fee, if we collect
 *    exam fee 10000 it deducts partial from planed installment so make option to collect
 *    seprat exam fee."
 *
 * An enrolment owes two different things: the course fee (which the payment plan splits into
 * instalments) and the exam fee (which the exam board charges once and which no instalment covers).
 * Until now a receipt did not say which it was, with two consequences the client hit:
 *   · money taken for the exam fee was spread over the course-fee instalments, so the plan showed
 *     an instalment paid that the student had not paid;
 *   · the collect cap was the COURSE fee outstanding, while the Due on screen is net + exam − paid,
 *     so the exam fee became uncollectable the moment the course fee was settled.
 *
 * This file is the arithmetic, kept pure so it can be tested without a database: given what the
 * enrolment owes and what it has already taken under each head, what may still be collected under
 * the head the clerk chose, and the sentence to show when the answer is "nothing".
 */

export const RECEIPT_PURPOSES = ['course_fee', 'exam_fee'] as const;
export type ReceiptPurpose = (typeof RECEIPT_PURPOSES)[number];

/** The head a receipt pays. Anything absent is the course fee — which is what every receipt
 *  issued before migration 146 was, so the default carries the whole history correctly. */
export function purposeOf(raw: unknown): ReceiptPurpose {
  if (raw == null || raw === '') return 'course_fee';
  const s = String(raw).trim();
  if ((RECEIPT_PURPOSES as readonly string[]).includes(s)) return s as ReceiptPurpose;
  throw new Error(`A payment is either against the course fee or the exam fee, not '${s}'.`);
}

export const PURPOSE_LABELS: Record<ReceiptPurpose, string> = {
  course_fee: 'Course fee',
  exam_fee: 'Exam fee',
};

export interface PurposeFees {
  /** the course fee after discount, in paise (enrolment.net_fee_minor) */
  net_minor: number;
  /** the exam fee, in paise (enrolment.exam_fee_minor; 0 when the course has none) */
  exam_minor: number;
  /** already received against the course fee */
  paid_course_minor: number;
  /** already received against the exam fee */
  paid_exam_minor: number;
}

export interface PurposeRoom {
  /** what may still be collected under this head, in paise (never below zero) */
  room_minor: number;
  /** what this head owes in total */
  owed_minor: number;
  /** what this head has already taken */
  paid_minor: number;
}

/** How much room is left under ONE head. Clamped at zero: a head that has somehow taken more than
 *  it owes (a hand-edited fee, a reversal race) leaves no room rather than a negative one. */
export function roomFor(purpose: ReceiptPurpose, f: PurposeFees): PurposeRoom {
  const owed = purpose === 'exam_fee' ? Math.trunc(f.exam_minor) : Math.trunc(f.net_minor);
  const paid = purpose === 'exam_fee' ? Math.trunc(f.paid_exam_minor) : Math.trunc(f.paid_course_minor);
  return { room_minor: Math.max(0, owed - paid), owed_minor: owed, paid_minor: paid };
}

/** True when this receipt should be left out of the instalment schedule. The exam fee is not part
 *  of the plan — that is the defect the client reported. */
export function skipsInstallments(purpose: ReceiptPurpose): boolean {
  return purpose === 'exam_fee';
}
