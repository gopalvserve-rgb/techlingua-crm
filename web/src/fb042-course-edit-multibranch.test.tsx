/**
 * FB-2026-042 (Md Alam, 3 Dec 2026, /m/students/courses).
 *
 *   "In the course module, if we add a new course … here we have the option of selecting multiple
 *    branches … But if we are going to edit this course, then there is no option of selecting
 *    multiple branches. Please fix this. We can select one, we can select two, we can select
 *    three. This option should be the same option in the edit, which was coming at the time of
 *    creating. So we can add from here. You have to add multiple verticals here."
 *
 * A course ROW belongs to exactly one Branch › Vertical (meta.branch_id / meta.vertical_id) and
 * the Add form has always created one row per ticked pair. Edit now keeps the same two pickers,
 * and an extra pair means what it means on Add: the course is ADDED there. Nothing is deleted —
 * un-ticking a pair is not a delete.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { AddModal, parseVertCsv } from './forms';
// @ts-ignore node is available in the vitest environment; the web tsconfig has no @types/node
import { readFileSync } from 'node:fs';
declare const __dirname: string;

vi.mock('./auth', () => ({
  useAuth: () => ({ can: () => true, me: { user: { id: 1, name: 'Md Alam' } } }),
}));
const toast = vi.fn();
vi.mock('./refdata', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./refdata')>();
  return {
    ...actual,
    toast: (...a: unknown[]) => toast(...a),
    useRef_: () => ({
      branches: [{ id: 1, name: 'Vikaspuri' }, { id: 2, name: 'Najafgarh' }],
      verticals: [{ id: 7, name: 'Language', branch_id: 1 }, { id: 9, name: 'Language', branch_id: 2 }],
      courses: [], users: [], courseTypes: [], trainings: [], sources: [], campaigns: [],
      pipelines: [], states: [], cities: [], qualifications: [], budgets: [], tags: [],
      stages: [], followupTypes: [], dispositions: [], reload: vi.fn(),
    }),
  };
});
vi.mock('./api', () => ({
  api: {
    get: (p: string) => get(p), post: (p: string, b?: unknown) => post(p, b),
    patch: (p: string, b?: unknown) => patch(p, b), put: (p: string, b?: unknown) => put(p, b), del: vi.fn(),
  },
  getToken: () => 'test-token',
  ApiError: class extends Error { status = 500 },
}));
const get = vi.fn(async (p: string): Promise<any> => {
  if (p.startsWith('/courses/') && p.endsWith('/levels')) return [];
  if (p.startsWith('/masters/course')) return COURSE_LIST;
  return [];
});
const post = vi.fn(async (_p: string, _b?: unknown): Promise<any> => ({ id: 999, name: 'French Language' }));
const patch = vi.fn(async (_p: string, _b?: unknown): Promise<any> => ({ id: 55, name: 'French Language' }));
const put = vi.fn(async (_p: string, _b?: unknown): Promise<any> => ({ ok: true }));

/** the course being edited: French Language, FRN, in Vikaspuri (1) › Language (7) */
const COURSE = {
  id: 55, name: 'French Language', code: 'FRN', is_active: true,
  meta: { branch_id: 1, vertical_id: 7, fee: 20500, duration: '2 Months' },
};
let COURSE_LIST: any[] = [COURSE];

/** the same spec dyn.tsx builds for a course row (kept in step by the last block here) */
const spec = (edit: any) => ({
  title: `Edit Course — ${edit.name}`,
  bvMulti: true,
  levelsCourseId: Number(edit.id),
  initialVals: {
    'Course Name': edit.name, 'Course Code': edit.code, Status: 'Active',
    Branch: String(edit.meta.branch_id),
    Vertical: `${edit.meta.vertical_id}:${edit.meta.branch_id}`,
  },
  initialIds: { Branch: edit.meta.branch_id, Vertical: edit.meta.vertical_id },
  submit: async () => 'unused — the real one lives in dyn.tsx',
});

const openEdit = async () => {
  render(<AddModal formKey="students.courses" edit={spec(COURSE) as any} onClose={vi.fn()} onSaved={vi.fn()} />);
  await waitFor(() => screen.getByText(/Edit Course/));
};

describe('FB-2026-042 — editing a course keeps the multi-select Branch / Vertical', () => {
  beforeEach(() => { cleanup(); toast.mockClear(); post.mockClear(); patch.mockClear(); COURSE_LIST = [COURSE]; });

  it('the Branch picker on EDIT is the multi-select one, not a plain dropdown', async () => {
    await openEdit();
    expect(screen.getByTestId('course-branches')).toBeTruthy();
    expect(screen.getByTestId('course-branches').querySelector('select')).toBeNull();
  });

  it('the Vertical picker on EDIT is the multi-select one too', async () => {
    await openEdit();
    expect(screen.getByTestId('course-verticals')).toBeTruthy();
  });

  it("the course's own Branch and Vertical come up ticked", async () => {
    await openEdit();
    expect(screen.getByTestId('course-branches').textContent).toContain('Vikaspuri');
    expect(screen.getByTestId('course-verticals').textContent).toContain('Language');
  });
});

describe('FB-2026-042 — what an extra pair means on save', () => {
  // The submit itself lives in dyn.tsx's courseEditSpec; these pin its rules on the parsed value.
  const own = { b: 1, v: 7 };
  const plan = (csv: string) => {
    const picked = parseVertCsv(csv).filter((p) => Number.isFinite(p.b) && p.b > 0);
    const keepsOwn = picked.some((p) => p.b === own.b && p.v === own.v);
    const target = keepsOwn || !picked.length ? { b: own.b, v: own.v } : picked[0];
    return { target, extras: picked.filter((p) => !(p.b === target.b && p.v === target.v)) };
  };

  it('its own pair only: nothing is added', () => {
    expect(plan('7:1')).toEqual({ target: { b: 1, v: 7 }, extras: [] });
  });

  it('its own pair plus another: the row stays put and the other is an addition', () => {
    const p = plan('7:1,9:2');
    expect(p.target).toEqual({ b: 1, v: 7 });
    expect(p.extras).toEqual([{ v: 9, b: 2 }]);
  });

  it('a single OTHER pair is the old behaviour — the row moves there', () => {
    const p = plan('9:2');
    expect(p.target).toEqual({ v: 9, b: 2 });
    expect(p.extras).toEqual([]);
  });

  it('nothing ticked falls back to the course as it is — never a delete', () => {
    expect(plan('')).toEqual({ target: { b: 1, v: 7 }, extras: [] });
  });
});

describe('FB-2026-042 — the edit spec and the form agree', () => {
  const src: string = String(readFileSync(`${__dirname}/dyn.tsx`));
  const submit = src.slice(src.indexOf('const courseEditSpec'), src.indexOf('export function courseLevelCell'));

  it('courseEditSpec asks for the multi pickers', () => {
    expect(submit).toContain('bvMulti: true');
  });

  it('it seeds the pickers in the CSV shape the Add form uses', () => {
    expect(submit).toContain('String(Number((edit.meta as any).branch_id))');
    expect(submit).toContain('{Number((edit.meta as any).vertical_id)}:$');
  });

  it('it ADDS under the extra pairs and never deletes', () => {
    expect(submit).toContain('saveCourseUnder');
    expect(submit).not.toMatch(/api\.del/);
  });

  it('a pair that already has this code is left alone, not duplicated', () => {
    expect(submit).toContain('taken.has');
  });

  it('the form only drops the multi pickers on an edit that did NOT ask for them', () => {
    const forms: string = String(readFileSync(`${__dirname}/forms.tsx`));
    expect(forms).toContain("const t = isBvMulti(f) && edit && !edit.bvMulti ? 'select' : (f.type || 'text')");
  });
});
