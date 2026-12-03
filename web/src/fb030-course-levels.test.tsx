/**
 * FB-2026-030 (Md Alam, 30 Nov 2026) — Administration › Course Configuration:
 * "the level created in the French Language should be shown here … the level should be printed
 * here, and duration and fees, so you will know how many levels there are."
 *
 * The Level column printed `meta.level`, the legacy single descriptor from before levels existed,
 * so French Language's three real levels (rows in `course_level`) were invisible on this screen —
 * and Students › Courses is the SAME screen. The column now prints every level with its duration
 * and its fee, and still shows the old descriptor for a course that has no levels.
 */
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { courseLevelCell } from './dyn';
import { renderCell } from './renderer';

const FRENCH = {
  name: 'French Language',
  meta: { level: 'A1' },
  levels: [
    { id: 1, code: 'A1', label: 'A1', duration: '3 months', fee_minor: 1200000, exam_fee_minor: 50000 },
    { id: 2, code: 'A2', label: 'A2', duration: '3 months', fee_minor: 1400000, exam_fee_minor: 50000 },
    { id: 3, code: 'B1', label: 'B1', duration: '4 months', fee_minor: 1600000, exam_fee_minor: 0 },
  ],
};

const text = (c: any) => render(<>{renderCell(c)}</>).container.textContent ?? '';

describe('FB-2026-030 — the course list prints the levels a course really has', () => {
  it('names every level', () => {
    const t = text(courseLevelCell(FRENCH));
    expect(t).toContain('A1');
    expect(t).toContain('A2');
    expect(t).toContain('B1');
  });

  it('says how many there are — "so you will know how many levels there are"', () => {
    expect(text(courseLevelCell(FRENCH))).toContain('3 levels');
    expect(text(courseLevelCell({ levels: [FRENCH.levels[0]] }))).toContain('1 level');
  });

  it('prints each level\'s duration and fee next to it', () => {
    const t = text(courseLevelCell(FRENCH));
    expect(t).toContain('3 months');
    expect(t).toContain('4 months');
    expect(t).toContain('12,000');
    expect(t).toContain('14,000');
    expect(t).toContain('16,000');
  });

  it('a level with no duration or fee still shows, just without them', () => {
    const t = text(courseLevelCell({ levels: [{ id: 9, code: 'Foundation', label: 'Foundation', duration: null, fee_minor: 0 }] }));
    expect(t).toContain('Foundation');
    expect(t).toContain('1 level');
  });

  it('a course with NO levels keeps showing its old single descriptor — nothing disappears', () => {
    expect(courseLevelCell({ meta: { level: 'Advanced' }, levels: [] })).toBe('Advanced');
    expect(courseLevelCell({ meta: { level: 'Advanced' } })).toBe('Advanced');
  });

  it('a course with neither shows a dash, not "undefined"', () => {
    expect(courseLevelCell({ meta: {}, levels: [] })).toBe('—');
    expect(courseLevelCell({})).toBe('—');
  });

  it('sorts by how many levels the course has', () => {
    expect((courseLevelCell(FRENCH) as any).sort).toBe(3);
  });
});
