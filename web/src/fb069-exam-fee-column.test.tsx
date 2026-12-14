/**
 * FB-2026-069 (Md Alam, 12 Dec 2026) — "gross fee is Rs. 20,500, net fee is Rs. 20,500, free
 * balance fee is Rs. 21,500 … he is adding extra Rs. 1000 … for the exam, so display here …
 * in course enrollment, you have to show the exam fees here … keep this column of the exam fees
 * dynamic the same, every place where the display is coming … this is a new glitch, please fix it."
 *
 * The Admissions & Enrolment, Enrolments and Sale Closure lists all share one set of columns
 * (enrolmentColumns / enrolmentCells) and that set went Gross → Discount → Net → Paid → Balance,
 * with no exam fee anywhere, while the Balance it printed is net + exam − paid. On his row that
 * read 20,500 / 20,500 / 0 / 21,500 and the extra ₹1,000 was unaccountable. 'Exam Fee' now sits
 * between Net Fee and Paid — the same position and name it already has on the profile's Course
 * Enrollment and Fee Management lists (FB-2026-047) — and is named under the Balance as well.
 */
import { describe, it, expect } from 'vitest';
import { enrolmentCells, enrolmentColumns, enrolmentCsvRow, EnrolmentColOpts } from './enrolmentfees';
import { renderToStaticMarkup } from 'react-dom/server';
import { Cell } from './renderer';

/** His own figures, in paise: net ₹20,500 + exam ₹1,000, nothing collected → balance ₹21,500. */
const ENR = (o: Record<string, unknown> = {}) => ({
  id: 37, enrolment_no: 'IVKP01-2026-003', lead_name: 'ZZTEST Rajiv Giri', student_id: 'VKP01-2026-039',
  course_name: 'Spoken English', level_summary: null, batch_name: null,
  branch_name: 'Vikaspuri', vertical_name: 'Insta VKP', created_at: '2026-12-12T10:00:00.000Z',
  gross_fee_minor: 2_050_000, discount_minor: 0, net_fee_minor: 2_050_000, exam_fee_minor: 100_000,
  paid_minor: 0, balance_minor: 2_150_000, payment_plan: 'installments',
  payment_status: 'Unpaid', status: 'active', ...o,
});

const text = (c: Cell): string => {
  if (c == null) return '';
  if (typeof c === 'string' || typeof c === 'number') return String(c);
  const any = c as any;
  if (any.mono != null) return String(any.mono);
  if (any.b) return String(any.b[0]);
  if (any.node != null) return renderToStaticMarkup(any.node as any).replace(/<[^>]*>/g, '');
  return '';
};
const cellAt = (label: string, e: any, o: EnrolmentColOpts = {}) =>
  text(enrolmentCells(e, { ...o, actions: null })[enrolmentColumns(o).indexOf(label)]);

describe('FB-2026-069 — Exam Fee is a column on every enrolment list', () => {
  it('sits between Net Fee and Paid, so the money columns read in order', () => {
    const cols = enrolmentColumns();
    const i = cols.indexOf('Exam Fee');
    expect(i).toBeGreaterThan(-1);
    expect(cols[i - 1]).toBe('Net Fee');
    expect(cols[i + 1]).toBe('Paid');
  });

  it('prints the exam fee on the row — the ₹1,000 that had nowhere to go', () => {
    expect(cellAt('Exam Fee', ENR())).toContain('1,000');
  });

  it('a course with no exam fee shows a dash, not ₹0', () => {
    expect(cellAt('Exam Fee', ENR({ exam_fee_minor: 0 }))).toBe('—');
    expect(cellAt('Exam Fee', ENR({ exam_fee_minor: undefined }))).toBe('—');
  });

  it('the Balance names the exam fee it includes, so 20,500 → 21,500 adds up', () => {
    const bal = cellAt('Balance', ENR());
    expect(bal).toContain('21,500');
    expect(bal).toContain('incl.');
    expect(bal).toContain('1,000');
    expect(bal).toContain('exam fee');
  });

  it('no exam fee → the Balance carries no sub-line', () => {
    expect(cellAt('Balance', ENR({ exam_fee_minor: 0, balance_minor: 2_050_000 }))).not.toContain('incl.');
  });

  it('the Net Fee column is untouched (the exam fee is never discounted into it)', () => {
    expect(cellAt('Net Fee', ENR())).toContain('20,500');
  });

  it('the export carries exam_fee between net_fee and paid', () => {
    const row = enrolmentCsvRow(ENR());
    expect(row.exam_fee).toBe('1000.00');
    const keys = Object.keys(row);
    expect(keys.indexOf('exam_fee')).toBeGreaterThan(keys.indexOf('net_fee'));
    expect(keys.indexOf('exam_fee')).toBeLessThan(keys.indexOf('paid'));
    expect(enrolmentCsvRow(ENR({ exam_fee_minor: 0 })).exam_fee).toBe('0.00');
  });

  it('every row still has exactly as many cells as the header has columns', () => {
    for (const o of [{}, { showBranch: true }, { showOwner: true, showOrigin: true },
      { showPhone: true, showBranch: true, showOwner: true, showOrigin: true }] as EnrolmentColOpts[]) {
      expect(enrolmentCells(ENR(), { ...o, actions: null }).length).toBe(enrolmentColumns(o).length);
    }
  });
});
