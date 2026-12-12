/**
 * FB-2026-039 (b) (client, 1 Dec 2026; chased again 11 Dec) —
 *   "look here, if I go to its profile … here EMI 3 is showing. This is NOT EMI, it has to be
 *    instalment, because instalment is going on everywhere. Three instalments."
 *
 * The student profile printed `enrolment.payment_plan` raw, so the intent code `emi_3` showed up
 * on screen. It now goes through planWords(), which words it exactly like the plan_label the API
 * builds from the live plan — so the Fee Plan column cannot mix "emi_3", "3 Installments" and
 * "3 instalments" depending on which screen you are on.
 */
import { describe, it, expect } from 'vitest';
import { PLAN_WORDS, planWords } from './enrolmentfees';

// the profile screens that used to print the raw code (dyn.tsx)
const RAW = (import.meta as unknown as { glob: (p: string, o: object) => Record<string, string> }).glob('./*.tsx', { query: '?raw', import: 'default', eager: true });

describe('FB-2026-039 (b) — the fee plan reads as instalments, never EMI or a code', () => {
  it('words every intent the API offers', () => {
    expect(planWords('emi_3')).toBe('3 instalments');
    expect(planWords('emi_6')).toBe('6 instalments');
    expect(planWords('full')).toBe('Full payment');
    expect(planWords('custom')).toBe('Custom');
  });

  it('never says EMI and never shows the code', () => {
    for (const [code, label] of Object.entries(PLAN_WORDS)) {
      expect(label.toLowerCase()).not.toContain('emi');
      expect(label).not.toBe(code);
    }
  });

  it('falls back to an em dash when the enrolment has no plan intent', () => {
    expect(planWords(null)).toBe('—');
    expect(planWords(undefined)).toBe('—');
    expect(planWords('')).toBe('—');
  });

  it('passes an unknown code through rather than hiding the enrolment', () => {
    expect(planWords('emi_9')).toBe('emi_9');
  });

  it('the profile no longer prints payment_plan raw anywhere', () => {
    const src = RAW['./dyn.tsx'];
    expect(src).toBeTruthy();
    expect(src).not.toContain("e.payment_plan ?? '—'");
    expect(src).not.toContain("r.payment_plan ?? '—'");
    expect(src).not.toContain('{e.payment_plan ?? ');
    // Course Enrollment, the Fees tab, Fee Receipt Records and the enrolment view modal
    expect(src.split('planWords(').length - 1).toBeGreaterThanOrEqual(4);
  });

  it('Fee Management words the intent the same way (one shared map)', () => {
    const src = RAW['./paymentplans.tsx'];
    expect(src).toContain('PLAN_WORDS[r.fee_plan]');
    // a module-level alias of an import from enrolmentfees.tsx (a circular import) blanked the app on 12 Dec
    expect(src).not.toMatch(/^const \w+ = PLAN_WORDS;/m);
  });
});
