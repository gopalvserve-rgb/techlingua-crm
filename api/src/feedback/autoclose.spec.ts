import { autoCloseBlockedBecause, hoursSince } from './autoclose';

/**
 * FB-2026-019 / FB-2026-007 — the daily round resolved two notes the client had just re-opened,
 * because their follow-ups were stored with is_answer = true (the reply box ticked "This is the
 * team's answer" for them by default, and they report from a team account). The rule now turns
 * on WHO wrote last.
 */
const H = (n: number) => new Date(Date.now() - n * 36e5);
const NOTE = { reference: 'FB-2026-019', status: 'ANSWERED', created_by: 1 };

describe('what the reply round may close by itself', () => {
  it('closes our own answer once it has stood long enough', () => {
    expect(autoCloseBlockedBecause(NOTE, { author_id: 42, is_answer: true, created_at: H(21) }, { minHours: 20 }))
      .toBeNull();
  });

  it('a follow-up from the REPORTER is never closed over, even flagged as an answer', () => {
    const reopened = { author_id: 1, is_answer: true, created_at: H(30) };
    expect(autoCloseBlockedBecause(NOTE, reopened, { minHours: 20 }))
      .toBe('the REPORTER wrote last — they came back, not closed');
  });

  it('ids of different types still count as the same person', () => {
    expect(autoCloseBlockedBecause({ ...NOTE, created_by: '1' }, { author_id: 1, is_answer: true, created_at: H(30) }, { minHours: 20 }))
      .toMatch(/REPORTER/);
  });

  it('keeps the rules it already had', () => {
    expect(autoCloseBlockedBecause({ ...NOTE, status: 'OPEN' }, null, { minHours: 20 })).toBe('is OPEN, not closed');
    expect(autoCloseBlockedBecause(NOTE, { author_id: 42, is_answer: true, created_at: H(30) }, { minHours: 20, isQuestion: true }))
      .toMatch(/was a question/);
    expect(autoCloseBlockedBecause(NOTE, null, { minHours: 20 })).toMatch(/nothing on the thread/);
    expect(autoCloseBlockedBecause(NOTE, { author_id: 42, is_answer: false, created_at: H(30) }, { minHours: 20 }))
      .toBe('the last word is not our answer, not closed');
    expect(autoCloseBlockedBecause(NOTE, { author_id: 42, is_answer: true, created_at: H(4) }, { minHours: 20 }))
      .toBe('answered 4h ago (< 20h), not closed yet');
  });

  it('a note with no reporter on record falls back to the old rule', () => {
    expect(autoCloseBlockedBecause({ ...NOTE, created_by: null }, { author_id: 1, is_answer: true, created_at: H(30) }, { minHours: 20 }))
      .toBeNull();
  });

  it('hoursSince rounds the way the log reads', () => {
    expect(hoursSince(H(20.4))).toBe(20);
    expect(hoursSince(H(20.6))).toBe(21);
  });
});
