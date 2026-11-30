import { autoCloseBlockedBecause, hoursSince } from './autoclose';

/**
 * FB-2026-019 / FB-2026-007 — the daily round was about to resolve two notes the client had just
 * re-opened. Their follow-ups were stored with is_answer = true (the reply box ticked "This is
 * the team's answer" by default, and the client's people are all on the feedback team), and on
 * FB-2026-019 the follow-up came from Md Alam on a note Arman Khan had filed — so neither the
 * flag nor the reporter's id was enough. Only the support account writes our answers.
 */
const H = (n: number) => new Date(Date.now() - n * 36e5);
const SUPPORT = 99;
const NOTE = { reference: 'FB-2026-019', status: 'ANSWERED', created_by: 7 };
const opts = (over: any = {}) => ({ minHours: 20, supportUserId: SUPPORT, ...over });

describe('what the reply round may close by itself', () => {
  it('closes the support account\u2019s answer once it has stood long enough', () => {
    expect(autoCloseBlockedBecause(NOTE, { author_id: SUPPORT, is_answer: true, created_at: H(21) }, opts()))
      .toBeNull();
  });

  it('a follow-up from the REPORTER is never closed over, even flagged as an answer', () => {
    expect(autoCloseBlockedBecause(NOTE, { author_id: 7, author_name: 'Arman Khan', is_answer: true, created_at: H(30) }, opts()))
      .toBe('Arman Khan wrote last — not our answer, not closed');
  });

  it('nor one from anyone else on the client\u2019s side \u2014 FB-2026-019 was re-opened by Md Alam, not by the reporter', () => {
    expect(autoCloseBlockedBecause(NOTE, { author_id: 1, author_name: 'Md Alam', is_answer: true, created_at: H(30) }, opts()))
      .toBe('Md Alam wrote last — not our answer, not closed');
  });

  it('ids of different types still count as the same account', () => {
    expect(autoCloseBlockedBecause(NOTE, { author_id: '99', is_answer: true, created_at: H(21) }, opts()))
      .toBeNull();
  });

  it('keeps the rules it already had', () => {
    expect(autoCloseBlockedBecause({ ...NOTE, status: 'OPEN' }, null, opts())).toBe('is OPEN, not closed');
    expect(autoCloseBlockedBecause(NOTE, { author_id: SUPPORT, is_answer: true, created_at: H(30) }, opts({ isQuestion: true })))
      .toMatch(/was a question/);
    expect(autoCloseBlockedBecause(NOTE, null, opts())).toMatch(/nothing on the thread/);
    expect(autoCloseBlockedBecause(NOTE, { author_id: SUPPORT, is_answer: true, created_at: H(4) }, opts()))
      .toBe('answered 4h ago (< 20h), not closed yet');
  });

  it('with no support account to compare against, the reporter and the flag still decide', () => {
    const bare = (last: any) => autoCloseBlockedBecause(NOTE, last, { minHours: 20 });
    expect(bare({ author_id: 7, is_answer: true, created_at: H(30) })).toMatch(/REPORTER/);
    expect(bare({ author_id: 1, is_answer: false, created_at: H(30) })).toBe('the last word is not our answer, not closed');
    expect(bare({ author_id: 1, is_answer: true, created_at: H(30) })).toBeNull();
  });

  it('hoursSince rounds the way the log reads', () => {
    expect(hoursSince(H(20.4))).toBe(20);
    expect(hoursSince(H(20.6))).toBe(21);
  });
});
