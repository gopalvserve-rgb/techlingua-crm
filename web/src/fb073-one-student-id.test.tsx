/**
 * FB-2026-073 (client, 13 Dec 2026) — "THREE student IDs, keep ONE."
 *
 *   "VP001-0039 … I don't know where this is coming from … this is VP0105 … now look at what the
 *    student ID is taking, VP001-0038 … where is this one coming from? … this one is very
 *    confusing … this is the student ID, this is the internal record number … we don't need this
 *    one … delete it from our bags. Keep ONE student ID. Keep it very easy."
 *
 * What the live data actually says (read-only, 15 Dec):
 *   · VP001-0038 is his Student ID — the coded series <CENTRE>-<NNN>, centre code VP001, with
 *     the year switched off and 4 digits. The NEXT one is 0039, which is the number the
 *     Settings screen previews. Those two are the same series and are correct.
 *   · VP0105 is a DIFFERENT counter: `student.student_no`, the internal record number, whose
 *     Vikaspuri prefix had been set to "VP". It is only a coincidence of prefixes that it reads
 *     like a Student ID — and the lead's activity printed it, which is where his third number
 *     came from.
 *
 * So nothing is off by one. The cure is his own (b): one student ID on the screens. These tests
 * pin that the internal record number is gone from the student sheet — nothing is deleted, the
 * column is still stored and still searched.
 */
import { describe, it, expect } from 'vitest';

const RAW = (import.meta as unknown as { glob: (p: string, o: object) => Record<string, string> })
  .glob('./*.tsx', { query: '?raw', import: 'default', eager: true });
const DYN = RAW['./dyn.tsx'];
const CONVERT = RAW['./convertstudent.tsx'];

describe('FB-2026-073 (b) — one student ID on the student sheet', () => {
  it('the "Internal record no." row is gone from the profile Identity list', () => {
    expect(DYN).not.toContain("'Internal record no.'");
    expect(DYN).not.toContain('title="Internal record no."');
  });

  it('the header still shows the Student ID, and only the Student ID', () => {
    expect(DYN).toContain('data-testid="stu-customer-no"');
    // the second, smaller "· {full.student_no}" chip next to it is what he asked us to drop
    expect(DYN).not.toMatch(/full\.customer_no && full\.student_no \?/);
  });

  it('Identity still names the Student ID and the vertical-wise Roll Number(s)', () => {
    expect(DYN).toContain("['Student ID'");
    expect(DYN).toContain("['Roll Number(s)'");
  });

  /** display only — the number is still stored, still returned, still searchable */
  it('the students list still falls back to the record number when a student has no Student ID', () => {
    expect(DYN).toMatch(/customer_no \?\? (st|s)\.student_no \?\? '—'/);
  });
});

describe('FB-2026-073 (a) — the convert messages name the Student ID, not the record number', () => {
  it('every "Converted to student …" message prefers customer_no', () => {
    expect(CONVERT).toMatch(/Converted to student \$\{r\?\.customer_no \?\? r\?\.student_no/);
    expect(CONVERT).toMatch(/Already a student \(\$\{r\.customer_no \?\? r\.student_no/);
    expect(CONVERT).toContain('{result.customer_no ?? result.student_no}');
    expect(CONVERT).toContain('{existing.customer_no ?? existing.student_no}');
  });
});
