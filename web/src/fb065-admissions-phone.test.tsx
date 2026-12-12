/**
 * FB-2026-065 (client, 10 Dec 2026) — Admissions & Enrolment has no phone number.
 *   "like this student management: student name, his ID and phone number comes, because it is
 *    easy to search … in this kind of admission and enrollment, display the phone number after
 *    the name. Only then it will give the option of call, WhatsApp, number copy … if I want to
 *    see the data of Shane Ali from ERP, then how will I see?"
 *
 * The number was already fetched (`lead_phone`) but only ever printed as a FALLBACK under the
 * name, when the row had no Student ID — so for an actual student, the one case he cares about,
 * it was never visible. It now has a column of its own carrying the same four quick actions as
 * the lead and student rows (ContactQuickActions — FB-2026-006 c / FB-2026-058), not a third copy.
 *
 * Sale Closure / Fee Management opt OUT (showPhone defaults to false), so their columns and the
 * CSV they export are unchanged.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import { enrolmentCells, enrolmentColumns } from './enrolmentfees';

vi.mock('./refdata', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./refdata')>();
  return { ...actual, toast: vi.fn() };
});

const enr = (over: any = {}) => ({
  id: 9, enrolment_no: 'ENR-0009', lead_name: 'Shane Ali', student_id: 'VKP01-023',
  lead_phone: '+918630599246', lead_whatsapp: '+919136666699',
  course_name: 'French Language', status: 'active', payment_status: 'Partial',
  net_fee_minor: 5000000, paid_minor: 2000000, balance_minor: 3000000, ...over,
});

/** Render one cell's node so the quick actions can be queried. */
const cellAt = (cells: any[], idx: number) => {
  const { container } = render(<table><tbody><tr><td>{cells[idx].node}</td></tr></tbody></table>);
  return container;
};

beforeEach(() => cleanup());

describe('FB-2026-065 — the number is a column of its own on Admissions & Enrolment', () => {
  it('adds a Phone column right after Student when showPhone is on', () => {
    const cols = enrolmentColumns({ showBranch: true, showOwner: true, showPhone: true });
    expect(cols[1]).toBe('Student');
    expect(cols[2]).toBe('Phone & Actions');
  });

  it('prints the number itself, not only as a fallback under the name', () => {
    const cells = enrolmentCells(enr(), { showPhone: true, actions: null });
    const c = cellAt(cells as any[], 2);
    expect(c.textContent).toContain('+918630599246');
  });

  it('a student WITH an ID still shows the phone (the exact case that was broken)', () => {
    // the Student cell keeps the ID; the phone is no longer squeezed out by it
    const cells = enrolmentCells(enr({ student_id: 'VKP01-023' }), { showPhone: true, actions: null });
    expect(cellAt(cells as any[], 1).textContent).toContain('VKP01-023');
    cleanup();
    expect(cellAt(cells as any[], 2).textContent).toContain('+918630599246');
  });

  it('carries the four quick actions — call, copy, WhatsApp and WhatsApp Cloud', () => {
    const cells = enrolmentCells(enr(), { showPhone: true, onWaCloud: vi.fn(), actions: null });
    cellAt(cells as any[], 2);
    const box = screen.getByTestId('contact-quick-actions');
    expect(within(box).getByLabelText('Call').getAttribute('href')).toBe('tel:+918630599246');
    expect(within(box).getByLabelText('Copy number')).toBeTruthy();
    // WhatsApp uses the student's OWN WhatsApp number, not the mobile
    expect(within(box).getByLabelText('WhatsApp').getAttribute('href')).toBe('https://wa.me/919136666699');
    expect(within(box).getByTestId('cqa-wa-cloud')).toBeTruthy();
  });

  it('opens Live Chat on the WhatsApp number when the Cloud action is used', () => {
    const onWaCloud = vi.fn();
    const cells = enrolmentCells(enr(), { showPhone: true, onWaCloud, actions: null });
    cellAt(cells as any[], 2);
    screen.getByTestId('cqa-wa-cloud').click();
    expect(onWaCloud).toHaveBeenCalledWith('+919136666699');
  });

  it('falls back to the mobile when there is no separate WhatsApp number', () => {
    const onWaCloud = vi.fn();
    const cells = enrolmentCells(enr({ lead_whatsapp: null }), { showPhone: true, onWaCloud, actions: null });
    cellAt(cells as any[], 2);
    expect(screen.getByLabelText('WhatsApp').getAttribute('href')).toBe('https://wa.me/918630599246');
    screen.getByTestId('cqa-wa-cloud').click();
    expect(onWaCloud).toHaveBeenCalledWith('+918630599246');
  });

  it('a row with no number at all still renders (no crash, no Call/WhatsApp link)', () => {
    const cells = enrolmentCells(enr({ lead_phone: null, lead_whatsapp: null }), { showPhone: true, onWaCloud: vi.fn(), actions: null });
    const c = cellAt(cells as any[], 2);
    expect(c.textContent).toContain('—');
    expect(screen.queryByLabelText('Call')).toBeNull();
    expect(screen.queryByLabelText('WhatsApp')).toBeNull();
  });
});

describe('FB-2026-065 — the screens that did NOT ask for it are unchanged', () => {
  it('a list without showPhone keeps its columns (Sale Closure opted in on 12 Dec)', () => {
    const cols = enrolmentColumns({ showBranch: true, showOwner: true });
    expect(cols).not.toContain('Phone & Actions');
    expect(cols[1]).toBe('Student');
    expect(cols[2]).toBe('Course');
  });

  it('and their cells line up with those columns', () => {
    const cols = enrolmentColumns({ showBranch: true, showOwner: true });
    const cells = enrolmentCells(enr(), { showBranch: true, showOwner: true, actions: null });
    expect(cells.length).toBe(cols.length);
  });

  it('the Admissions cells line up with the Admissions columns', () => {
    const o = { showBranch: true, showOwner: true, showOrigin: true, showPhone: true };
    expect(enrolmentCells(enr(), { ...o, actions: null }).length).toBe(enrolmentColumns(o).length);
  });
});
