/**
 * FB-2026-055 (Md Alam, 8 Dec 2026, filmed on /m/leads/pipeline):
 *   "In any lead, there is no clarity in this activity … 'Dispositions are logged' — what are the
 *    dispositions? … In 148, a disposition was logged … Dispositions are not connected to
 *    connected. What has he done? Only then we will know, otherwise any user will keep changing
 *    anything and nobody knows what is going on here. From new, status in progress from new —
 *    this is where it should come … The meeting mission has changed from new enquiry. All the
 *    activities that are being logged should be clear: it should be mentioned WHAT activities
 *    have happened."
 *
 * Every row that is a change now names the field and both ends of it, and the "Lead details
 * updated" row lists what it touched instead of printing column names.
 */
import { describe, it, expect } from 'vitest';
import { activityTitle, fieldChangeLines, fieldValueText } from './leadsheet';

const act = (over: any) => ({
  id: 1, type: 'status_change', from_value: null, to_value: null, note: null,
  occurred_at: '2026-12-08T10:00:00Z', actor_name: 'Arman Khan', ...over,
});

describe('FB-2026-055 — an activity row says WHAT changed, from what to what', () => {
  it('a status change reads "Status: New → In Progress" — his own words', () => {
    expect(activityTitle(act({ type: 'status_change', from_value: { id: 3, name: 'New' }, to_value: { id: 4, name: 'In Progress' } }) as any).tt)
      .toBe('Status: New → In Progress');
  });

  it('a stage move names both stages', () => {
    expect(activityTitle(act({ type: 'stage_change', from_value: { id: 7, name: 'New Enquiry' }, to_value: { id: 9, name: 'Meeting' } }) as any).tt)
      .toBe('Stage: New Enquiry → Meeting');
  });

  it('a disposition names the disposition instead of "Dispositions are logged"', () => {
    const a = act({ type: 'disposition', from_value: null, to_value: { call_disposition_id: 11, id: 11, name: 'Connected' } });
    expect(activityTitle(a as any).tt).toBe('Call disposition: — → Connected');
  });

  it('a disposition that replaced another one says which', () => {
    const a = act({
      type: 'disposition',
      from_value: { call_disposition_id: 12, name: 'Not reachable' },
      to_value: { call_disposition_id: 11, name: 'Connected' },
    });
    expect(activityTitle(a as any).tt).toBe('Call disposition: Not reachable → Connected');
  });

  it('a row the server had to resolve from an id alone reads the same', () => {
    // old rows (and the Start Calling queue's stage moves) carry ids only; the server sends
    // from_name / to_name alongside them
    expect(activityTitle(act({ type: 'disposition', to_value: { call_disposition_id: 11 }, to_name: 'Connected' }) as any).tt)
      .toBe('Call disposition: — → Connected');
    expect(activityTitle(act({ type: 'stage_change', from_value: { id: 7 }, to_value: { id: 9 }, from_name: 'New Enquiry', to_name: 'Meeting' }) as any).tt)
      .toBe('Stage: New Enquiry → Meeting');
  });

  it('the convert path writes a stage row as { stage_id, stage } — it reads properly too', () => {
    // found on the live rows: "Won — converted to student (TL-VP093)" carried {stage:"Enrolled"}
    const a = act({ type: 'stage_change', note: 'Won — converted to student (TL-VP093)', to_value: { stage_id: 195, stage: 'Enrolled' } });
    const { tt, td } = activityTitle(a as any);
    expect(tt).toBe('Stage: — → Enrolled');
    expect(td).toContain('converted to student');
  });

  it("the counsellor's own remark on a disposition is kept under it", () => {
    const a = act({ type: 'disposition', note: 'Will call back after 6', to_value: { call_disposition_id: 11, name: 'Connected' } });
    const { tt, td } = activityTitle(a as any);
    expect(tt).toBe('Call disposition: — → Connected');
    expect(td).toContain('Will call back after 6');
  });

  it('a Start Calling outcome still says which batch it came from', () => {
    const a = act({ type: 'disposition', to_value: { call_disposition_id: 11, name: 'Connected', handout_id: 5, position: 3 } });
    expect(activityTitle(a as any).td).toContain('Start Calling batch #5');
  });

  it('a disposition with no name at all falls back to the old wording rather than "— → —"', () => {
    expect(activityTitle(act({ type: 'disposition', to_value: { call_disposition_id: null } }) as any).tt)
      .toBe('Call outcome logged');
  });

  it('"Lead details updated" lists each field with its before and after, not column names', () => {
    const a = act({
      type: 'field_change',
      to_value: {
        next_follow_up_at: { from: null, to: '2026-12-15T06:00:00.000Z' },
        priority: { from: 'med', to: 'high' },
      },
    });
    const { tt } = activityTitle(a as any);
    expect(tt).toContain('Next follow-up: —');
    expect(tt).toContain('Priority: med → high');
    expect(tt).not.toContain('next_follow_up_at');
  });

  it('a field nobody has labelled is still readable, never a raw column name', () => {
    expect(fieldChangeLines({ some_new_column: { from: 'a', to: 'b' } })[0]).toBe('some new column: a → b');
  });

  it('a blank value prints a dash, a list prints how many, a flag prints Yes/No', () => {
    expect(fieldValueText(null)).toBe('—');
    expect(fieldValueText('')).toBe('—');
    expect(fieldValueText([41])).toBe('1 selected');
    expect(fieldValueText([])).toBe('none');
    expect(fieldValueText(true)).toBe('Yes');
    expect(fieldValueText('Mumbai')).toBe('Mumbai');
  });

  it('the kinds that are not a change are left alone', () => {
    expect(activityTitle(act({ type: 'note', note: 'Called, no answer' }) as any))
      .toEqual({ tt: 'Called, no answer', td: 'Note added' });
    expect(activityTitle(act({ type: 'create' }) as any, 'Webform').tt).toBe('Lead captured from Webform');
  });
});
