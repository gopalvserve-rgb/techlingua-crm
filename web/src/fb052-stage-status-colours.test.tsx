/**
 * FB-2026-052 (Md Alam, 7 Dec 2026, filmed on /m/leads/all) — "the colour combination of the
 * stage and the status":
 *
 *   "This is the enrolment stage, this is green … this is already converted. This is a new
 *    enquiry — make it red, not green … stage is new, new will be red. Contacted — make it
 *    different. Counselling — different colours … as this is the breach, it is red … you have
 *    made all the colours one by one, so make it a colour combination."
 *
 * Every stage that was not Won or Lost drew in ONE colour (`b-cyan`) and every status in grey,
 * so a brand-new enquiry and a converted admission looked identical on the list.
 */
import { describe, expect, it } from 'vitest';
import { stageBadgeClass, statusBadgeClass } from './stagecolors';

describe('FB-2026-052 — lead stage and status have a real colour scheme', () => {
  it('a new enquiry is warm, a converted one green, a lost one grey', () => {
    expect(stageBadgeClass('New Enquiry')).toBe('b-orange');
    expect(stageBadgeClass('New')).toBe('b-orange');
    expect(stageBadgeClass('Converted')).toBe('b-green');
    expect(stageBadgeClass('Enrolment')).toBe('b-green');
    expect(stageBadgeClass('Lost')).toBe('b-gray');
    expect(stageBadgeClass('Not Interested')).toBe('b-gray');
  });

  it('the stages in between are each their own colour — his actual complaint', () => {
    const working = ['New Enquiry', 'Contacted', 'Counselling', 'Documentation', 'Payment'];
    const classes = working.map((s) => stageBadgeClass(s));
    expect(new Set(classes).size).toBe(working.length);
  });

  it('never paints a stage in the SLA-breach red — a breach must stay the loudest thing', () => {
    const names = ['New Enquiry', 'Contacted', 'Counselling', 'Meeting', 'Demo', 'Proposal',
      'Negotiation', 'Hot', 'Payment', 'Converted', 'Lost', 'Junk', 'Something We Never Heard Of',
      'Another Unknown Stage', 'Third Unknown'];
    for (const n of names) {
      expect(stageBadgeClass(n)).not.toBe('b-rose');
      expect(stageBadgeClass(n)).not.toBe('b-red');
    }
  });

  it("the stage master's own kind wins — a pipeline may call its won stage anything", () => {
    expect(stageBadgeClass('Admission Done', 'won')).toBe('b-green');
    expect(stageBadgeClass('Gone Quiet', 'lost')).toBe('b-gray');
    // "Closed - Won" must not be read as closed/lost just because it says Closed
    expect(stageBadgeClass('Closed - Won')).toBe('b-green');
  });

  it('a stage nobody has named before still gets a colour of its own, and the SAME one twice', () => {
    const a = stageBadgeClass('Zymurgy Review Panel');
    expect(a).toBeTruthy();
    expect(a).not.toBe('b-gray');
    expect(stageBadgeClass('Zymurgy Review Panel')).toBe(a);
  });

  it('status badges use the same scheme instead of being grey every time', () => {
    expect(statusBadgeClass('Interested')).toBe('b-indigo');
    expect(statusBadgeClass('Follow Up')).toBe('b-amber');
    expect(statusBadgeClass('Converted')).toBe('b-green');
    expect(statusBadgeClass('Not Interested')).toBe('b-gray');
    // an empty one is still quiet grey
    expect(statusBadgeClass('')).toBe('b-gray');
    expect(statusBadgeClass('—')).toBe('b-gray');
  });
});
