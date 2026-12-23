/**
 * FB-2026-050 — Notes and Activity are the wrong way round on a lead.
 *
 * "In the enrolment, the fee receipts, the fee setup, anything that is changed or accepted —
 * these are coming into the NOTES. These should come into ACTIVITY. The notes is only comment
 * and remarks … any activity that has been done on the lead should be seen here."
 *
 * The rows below are the real sentences our services compose (fee.service.ts,
 * enrolment.service.ts, refund.service.ts, quotation.service.ts, student.service.ts,
 * journey.service.ts, bots.service.ts), so the split is tested against the live vocabulary.
 */
import { describe, it, expect } from 'vitest';
import { leadNotes, leadEvents, isSystemRecord, type HistoryRow } from './leadhistory';

const row = (type: string, note: string | null, to_value: any = null): HistoryRow =>
  ({ type, note, to_value });

/** The machine records he found sitting in Notes, one per writing service. */
const RECORDS: HistoryRow[] = [
  row('note', 'Course fee received ₹4,000.00 (Cash) — receipt FR-0012'),
  row('note', 'Exam fee received ₹1,200.00 (UPI) — receipt FR-0013'),
  row('note', 'Receipt FR-0012 corrected: ₹4,000.00 → ₹4,500.00 (Cash)'),
  row('note', 'Receipt FR-0012 sent for approval'),
  row('note', 'Receipt FR-0012 approved'),
  row('note', 'Receipt FR-0012 approval sent back: wrong mode'),
  row('note', 'Payment reversed: receipt FR-0012 (₹4,000.00) — duplicate'),
  row('note', 'Enrolled — EN-0007'),
  row('note', 'Enrolment EN-0007 approved — active'),
  row('note', 'Enrolment EN-0007 submitted for approval (Branch head, Finance)'),
  row('note', 'Enrolment EN-0007 cancelled'),
  row('note', 'Discount above cap on EN-0007 — over-cap portion held for approval.'),
  row('note', 'Over-cap discount on EN-0007 approved — full discount ₹2,000.00 applied.'),
  row('note', 'Refund requested ₹500.00 (Cash) — course dropped'),
  row('note', 'Refund of ₹500.00 REJECTED — no receipt'),
  row('note', 'Refund RF-0001 APPROVED — ₹500.00 (Cash)'),
  row('note', 'Quotation QT-0001 created (draft)'),
  row('note', 'Converted to student ST-0031'),
  row('note', 'Journey "Welcome" ran: whatsapp, sms'),
  row('note', 'WhatsApp: the student asked for a counsellor ("call me") — bot switched off, please reply from Live Chat.'),
];

/** What a person actually typed. */
const TYPED = row('note', 'Spoke to the father, he will visit on Saturday');
const REASSIGN = row('assign', 'moving to Priya, she handles Korean',
  { owner_id: 9, name: 'Priya' });
const EVENTS = [
  row('create', 'Lead created'),
  row('stage_change', null),
  row('status_change', null),
  row('field_change', null),
  row('disposition', 'picked up'),
];

describe('FB-2026-050 — Notes is comments and remarks, Activity is what happened', () => {
  it('keeps every machine record OUT of Notes', () => {
    const notes = leadNotes(RECORDS);
    expect(notes).toEqual([]);
  });

  it('keeps every machine record IN Activity', () => {
    expect(leadEvents(RECORDS)).toHaveLength(RECORDS.length);
  });

  it('every machine record is recognised as one', () => {
    for (const r of RECORDS) expect(isSystemRecord(r), String(r.note)).toBe(true);
  });

  it('a note a person typed is in Notes and not in Activity', () => {
    const all = [...RECORDS, TYPED];
    expect(leadNotes(all)).toEqual([TYPED]);
    expect(leadEvents(all)).not.toContain(TYPED);
    expect(isSystemRecord(TYPED)).toBe(false);
  });

  it('the remark typed in the Reassign box shows in Notes', () => {
    expect(leadNotes([REASSIGN])).toEqual([REASSIGN]);
  });

  it('but the assign EVENT still shows on Activity, so the history is unbroken (FB-2026-027)', () => {
    expect(leadEvents([REASSIGN])).toEqual([REASSIGN]);
  });

  it('an assign row with no typed remark is not a note', () => {
    const bare = row('assign', null, { owner_id: 9, name: 'Priya' });
    expect(leadNotes([bare])).toEqual([]);
    expect(leadEvents([bare])).toEqual([bare]);
  });

  it('ordinary events stay on Activity only', () => {
    expect(leadEvents(EVENTS)).toHaveLength(EVENTS.length);
    expect(leadNotes(EVENTS)).toEqual([]);
  });

  it('no row is lost — every row lands in exactly one tab', () => {
    const all = [...RECORDS, TYPED, REASSIGN, ...EVENTS];
    const notes = leadNotes(all), events = leadEvents(all);
    // the reassign remark deliberately appears in both: the remark in Notes, the move in Activity
    const both = notes.filter((n) => events.includes(n));
    expect(both).toEqual([REASSIGN]);
    expect(notes.length + events.length - both.length).toBe(all.length);
    for (const a of all) expect(notes.includes(a) || events.includes(a), String(a.note)).toBe(true);
  });

  it('keeps the order the server sent', () => {
    const all = [RECORDS[0], TYPED, RECORDS[1], EVENTS[0]];
    expect(leadEvents(all)).toEqual([RECORDS[0], RECORDS[1], EVENTS[0]]);
  });

  it('a typed note that merely mentions a receipt is still a note', () => {
    const t = row('note', 'the father says the receipt has not reached him');
    expect(isSystemRecord(t)).toBe(false);
    expect(leadNotes([t])).toEqual([t]);
  });

  it('an empty note row is not mistaken for a record', () => {
    expect(isSystemRecord(row('note', null))).toBe(false);
    expect(isSystemRecord(row('note', '   '))).toBe(false);
  });
});
