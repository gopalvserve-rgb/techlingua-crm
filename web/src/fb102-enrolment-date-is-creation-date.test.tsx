/**
 * FB-2026-102 (client, 31 Dec 2026, Fee Management + the student profile) — "any enrollment date or
 * next due date is the same … the enrollment date is December 31st, 2026 … let me make it two
 * January. You see. So the enrollment date will be two January." Then, on Admissions & Enrolment
 * versus Fee Management: "both should be the same … this is a very big problem." Then the profile:
 * "this is also wrong in the profile … this must have been made on different tables."
 *
 * The server half is in the api spec: the Fee Management column was
 * COALESCE(e.start_date, e.created_at) and `start_date` is the course/plan start date, so the first
 * instalment's due date became the "Enrolment Date".
 *
 * THE PROFILE HAD THE SAME FALLBACK WRITTEN OUT IN JSX, in the two places he filmed — the Course
 * Enrollment list's "Enrolled" column and the View-enrolment sheet's "Start / Created" row. These
 * are source-text assertions because both are deep inside the profile render; they are what the
 * 12 Dec blank-page rule makes safe to pin, and the live run checks the real page.
 */
import { describe, it, expect } from 'vitest';

const RAW = (import.meta as unknown as { glob: (p: string, o: object) => Record<string, string> })
  .glob('./*.tsx', { query: '?raw', import: 'default', eager: true });
const SRC = RAW['./dyn.tsx']!;
const FEES = RAW['./enrolmentfees.tsx']!;

describe('FB-2026-102 — one enrolment date, from one source, on every screen', () => {
  it('SELF-CHECK: the profile source really is loaded and really renders enrolment rows', () => {
    expect(SRC.length).toBeGreaterThan(1000);
    expect(SRC).toContain('data-testid={`enrol-row-${e.id}`}');
  });

  it('the Course Enrollment list\'s "Enrolled" column no longer prefers start_date', () => {
    expect(SRC).not.toContain('e.start_date ? dt(e.start_date) : dt(e.created_at)');
  });

  it('the View-enrolment sheet shows the two dates SEPARATELY, each named for what it is', () => {
    expect(SRC).toContain("['Enrolment Date', dt(e.created_at)]");
    expect(SRC).toContain("['Course start date', e.start_date ? dt(e.start_date) : '—']");
    // the one ambiguous row that caused it is gone
    expect(SRC).not.toContain("'Start / Created'");
  });

  it('Admissions & Enrolment — the screen he compared against — is unchanged', () => {
    // it has always printed created_at, and that is now the shared source
    expect(FEES).toContain('{dmy(e.created_at)}');
    expect(FEES).toContain("enrolled_on: dmy(e.created_at)");
  });

  it('the enrolment EDIT form still edits the real start date — the field keeps working', () => {
    // only the read-only displays changed; `start_date` is still a date the user can set
    expect(SRC).toContain("initial?.start_date ? istDay(initial.start_date) : ''");
  });

  it('Fee Management\'s own column is fed by the server field, not recomputed on the screen', () => {
    const PP = RAW['./paymentplans.tsx']!;
    expect(PP).toContain('{dt(r.enrolment_date)}');
    expect(PP).toContain('enrolment_date: dt(r.enrolment_date),');
    expect(PP).not.toContain('r.start_date');
  });
});
