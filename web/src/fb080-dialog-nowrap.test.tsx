/**
 * FB-2026-080 (client, 19 Dec 2026) — "here you can see any window, like a fee setup … here you
 *   have to fix it. I think all the windows here are open … collect installment, this is also
 *   wrong. You have to fix UI."
 * FB-2026-063 (10 Dec) — "in course enrolment, if you want to delete any enrolment, look, it goes
 *   to delete, see how it is coming … you have to fix this UI."
 * FB-2026-048 (7 Dec) — "on three dots, now collect, on installment. Look at this, this UI is
 *   running, look at where it is running."
 *
 * ONE defect, three notes. Every window opened from a row's action buttons on
 * /m/students/all came out sideways: the sentences ran on in a single line past the edge of the
 * window, and the window scrolled left and right instead of wrapping. His frames show it on the
 * Fee setup window (work/2026-12-19/frames80), on View schedule / Collect Installment
 * (work/2026-12-07/frames48 — "UDENT", "T FEE", the footnote cut) and on the Delete enrolment
 * confirmation (work/2026-12-10/frames63 — the whole "what happens to the money" line unreadable).
 *
 * CAUSE: a dialog is `position:fixed`, but it is still a DOM CHILD of the table cell it was
 * opened from, and `.rowacts` / `.rowact` carry `white-space:nowrap` so the row's buttons stay on
 * one line. white-space is an INHERITED property, so every paragraph inside the dialog inherited
 * nowrap. Measured in Chrome on the Fee setup window: 1284px of content inside a 609px body.
 *
 * FIX: the two dialog roots start text layout again (`white-space:normal`), which is why the
 * tests below check BOTH that the rule is in the stylesheet AND that a dialog really is rendered
 * inside the row-actions container (if it ever moves to a portal the rule is harmless, but the
 * reason for it should stop being true loudly, not silently).
 */
import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { DetailModal, ConfirmModal } from './rowactions';

// @ts-expect-error — node:fs is outside the browser tsconfig's types; vitest runs in Node
import { readFileSync } from 'node:fs';

// vitest runs with web/ as the working directory
const CSS: string = readFileSync('src/styles.css', 'utf8');

afterEach(cleanup);

describe('FB-2026-048 / 063 / 080 — a dialog wraps its text instead of running off the side', () => {
  it('both dialog roots reset the inherited white-space', () => {
    expect(CSS).toContain('.add-scrim,.modal-scrim{white-space:normal;text-align:left}');
  });

  it('the reset comes AFTER both roots are defined, so it wins', () => {
    const add = CSS.indexOf('.add-scrim{position:fixed');
    const sheet = CSS.indexOf('.modal-scrim{position:fixed');
    const reset = CSS.indexOf('.add-scrim,.modal-scrim{white-space:normal');
    expect(add).toBeGreaterThan(-1);
    expect(sheet).toBeGreaterThan(-1);
    expect(reset).toBeGreaterThan(Math.max(add, sheet));
  });

  it('the row of action buttons KEEPS its nowrap — that part was never wrong', () => {
    expect(CSS).toMatch(/\.rowacts\{[^}]*white-space:nowrap/);
    expect(CSS).toMatch(/\.rowact\{[^}]*white-space:nowrap/);
  });

  it('a detail window opened from a row really does sit inside the row-actions cell', () => {
    render(
      <table><tbody><tr><td>
        <div className="rowacts">
          <DetailModal title="Fee setup — KOR-001" onClose={() => {}}>
            <div className="notice"><div>Korean Language · KOR-001 · Vikaspuri › BCL VKP.</div></div>
          </DetailModal>
        </div>
      </td></tr></tbody></table>,
    );
    const scrim = document.querySelector('.add-scrim');
    expect(scrim).toBeTruthy();
    expect(scrim!.closest('.rowacts')).toBeTruthy();
  });

  it('so does the delete confirmation', () => {
    render(
      <table><tbody><tr><td>
        <div className="rowacts">
          <ConfirmModal title="Delete enrolment — SPA-001" danger confirmLabel="Delete enrolment"
            body={<>Receipts already collected are reversed with a reason: kept on record, no longer counted as collected.</>}
            onConfirm={vi.fn()} onClose={vi.fn()} />
        </div>
      </td></tr></tbody></table>,
    );
    const scrim = document.querySelector('.add-scrim');
    expect(scrim).toBeTruthy();
    expect(scrim!.closest('.rowacts')).toBeTruthy();
  });
});
