/**
 * FB-2026-079 (client, 16 Dec 2026, Administration › Fee Invoice Builder), and the FB-2026-078
 * re-open the next night ("DO IT NOW"):
 *
 *   "this British college language is cut, it has gone out, give the option to set it … like
 *    [the fee receipt builder] have made their own, so that people can do a big left, right,
 *    wherever they want … this portion and this portion alignment, make it an option to adjust."
 *
 * The overlap and the clipping are fixed in the renderer (api fb079-invoice-header-align.spec.ts).
 * Here: the Branding & Header panel offers the institute block its own left / centre / right,
 * beside the Title position he already knows.
 */
import { describe, it, expect } from 'vitest';

const RAW = (import.meta as unknown as { glob: (p: string, o: object) => Record<string, string> })
  .glob('./*.tsx', { query: '?raw', import: 'default', eager: true });
const SRC = RAW['./invoicebuilder.tsx']!;

describe('FB-2026-079 — Institute details position', () => {
  it('is a left / centre / right picker on the Branding & Header panel', () => {
    expect(SRC).toContain('label="Institute details position"');
    expect(SRC).toMatch(/data-testid="ib-inst-align"/);
    const row = SRC.slice(SRC.indexOf('label="Institute details position"'));
    for (const v of ['"left"', '"center"', '"right"']) expect(row.slice(0, 700)).toContain(`<option value=${v}>`);
  });

  it('is written back onto the config as institute_align', () => {
    expect(SRC).toContain('value={cfg.branding.institute_align}');
    expect(SRC).toMatch(/setB\(\{ institute_align: e\.target\.value as any \}\)/);
    expect(SRC).toContain("institute_align: 'left' | 'right' | 'center'");
  });

  it('says what Title position actually does now, so Centre is not a surprise', () => {
    expect(SRC).toContain('Right = beside the institute details; Left / Centre = on its own line under them');
  });
});
