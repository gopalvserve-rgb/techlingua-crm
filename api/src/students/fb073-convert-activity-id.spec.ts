import * as fs from 'fs';
import * as path from 'path';

/**
 * FB-2026-073 (a) (client, 13 Dec 2026) — "VP001-0039 … this is VP0105 … VP001-0038 … where is
 * this one coming from? … this one is very confusing."
 *
 * Three numbers for one student, and only one of them was wrong to be there. On his live data:
 *   · `student.customer_no`  = VP001-0038 — the Student ID (coded series, centre code VP001,
 *     year off, 4 digits). The Settings preview's VP001-0039 is the NEXT one in the same series,
 *     so that pair is right.
 *   · `student.student_no`   = VP0105 — the INTERNAL record number, a different counter whose
 *     Vikaspuri prefix happens to be "VP". The lead's activity printed this one
 *     ("Converted to student VP0105"), which is where his third number came from.
 *
 * The lead thread now names the Student ID he is given everywhere else. Nothing about the
 * allocators changed; no number already issued moved.
 *
 * This is a source-level test on purpose: `convert()` is a 200-line transaction over a dozen
 * tables, and what has to stay true is one line of it — which identifier reaches the activity.
 */
const SRC = fs.readFileSync(path.join(__dirname, 'student.service.ts'), 'utf8');

describe('FB-2026-073 (a) — a converted lead’s activity names the Student ID', () => {
  it('the activity note uses customer_no, falling back to the record number', () => {
    expect(SRC).toContain('`Converted to student ${customerNo || studentNo}`');
  });

  it('the Won stage change uses the same identifier', () => {
    expect(SRC).toContain('this.winLead(c, lead, me.id, customerNo || studentNo)');
  });

  it('nothing still writes the bare internal record number into the lead thread', () => {
    expect(SRC).not.toContain('`Converted to student ${studentNo}`');
    expect(SRC).not.toContain('this.winLead(c, lead, me.id, studentNo)');
  });

  it('convert returns the Student ID too, so the dialog can show it', () => {
    expect(SRC).toContain('return { id, student_no: studentNo, customer_no: customerNo, enrollment_no: enrollmentNo };');
    // and the "this lead is already a student" fallback reads it as well
    expect(SRC).toContain('SELECT id, student_no, customer_no, full_name, status FROM student WHERE lead_id');
  });

  /** the record number is NOT deleted — it is still minted and still stored */
  it('the internal record number is still allocated and still written to the row', () => {
    expect(SRC).toContain("const studentNo = await this.numbering.allocate('student'");
    expect(SRC).toContain('student_no, enrollment_no, customer_no, full_name');
  });
});
