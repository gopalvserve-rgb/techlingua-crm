/**
 * FB-2026-034(a) (Md Alam, 1 Dec 2026, his top priority on 6 Dec) — the receipt header's logo:
 * "it does not fit, there is no resize, a transparent logo does not come through … make this a
 * box type so that we can move it forward … adjust the logo properly".
 *
 * Two halves on the browser side:
 *  · a LOGO BOX on a scale drawing of the header band, dragged with the mouse or nudged with the
 *    arrow keys, with a width and a height;
 *  · the upload no longer paints every logo onto a white rectangle and converts it to JPEG —
 *    a PNG (or SVG/WebP) keeps its transparency all the way to the PDF.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { LogoBox } from './docbuilder';
import { toJpeg } from './invoicebuilder';

vi.mock('./auth', () => ({ useAuth: () => ({ can: () => true, me: { user: { id: 1 } } }) }));
vi.mock('./refdata', async (orig) => {
  const actual = await orig<typeof import('./refdata')>();
  return { ...actual, useRef_: () => ({ branches: [], verticals: [], loaded: true, reload: () => undefined }), toast: vi.fn() };
});

const BRANDING = { logo: '', logo_x: 36, logo_y: 12, logo_w: 50, logo_h: 50, header_bg: '#4f46e5' };
const mount = (over: Partial<typeof BRANDING> = {}) => {
  const patches: any[] = [];
  render(<LogoBox cfg={{ ...BRANDING, ...over }} onChange={(p) => patches.push(p)} />);
  return patches;
};
/** the band is drawn 330px wide for a 595pt page */
const K = 330 / 595;

beforeEach(() => cleanup());

describe('FB-2026-034(a) — the logo has a box the client can move', () => {
  it('draws the box where the config puts it, to scale', () => {
    mount({ logo_x: 100, logo_y: 20, logo_w: 80, logo_h: 40 });
    const box = screen.getByTestId('db-logo-box');
    expect(box.style.left).toBe(`${100 * K}px`);
    expect(box.style.top).toBe(`${20 * K}px`);
    expect(box.style.width).toBe(`${80 * K}px`);
    expect(box.style.height).toBe(`${40 * K}px`);
    // the band grows with the box, exactly as the PDF header does (12 + 20 + 40 → 72 → min 74)
    expect(screen.getByTestId('db-logo-band').style.height).toBe(`${74 * K}px`);
  });

  it('arrow keys nudge it, Shift nudges it further, and it cannot leave the page', () => {
    const p = mount();
    const box = screen.getByTestId('db-logo-box');
    fireEvent.keyDown(box, { key: 'ArrowRight' });
    expect(p.pop()).toEqual({ logo_x: 38, logo_y: 12 });
    fireEvent.keyDown(box, { key: 'ArrowDown', shiftKey: true });
    expect(p.pop()).toEqual({ logo_x: 36, logo_y: 22 });
    cleanup();
    const q = mount({ logo_x: 0, logo_y: 0 });
    fireEvent.keyDown(screen.getByTestId('db-logo-box'), { key: 'ArrowLeft' });
    expect(q.pop()).toEqual({ logo_x: 0, logo_y: 0 });
  });

  it('resizes by width and height, and Reset puts it back', () => {
    const p = mount();
    fireEvent.change(screen.getByTestId('db-logo-w'), { target: { value: '140' } });
    expect(p.pop()).toEqual({ logo_w: 140 });
    fireEvent.change(screen.getByTestId('db-logo-h'), { target: { value: '9999' } });
    expect(p.pop()).toEqual({ logo_h: 200 });
    fireEvent.click(screen.getByTestId('db-logo-reset'));
    expect(p.pop()).toEqual({ logo_x: 36, logo_y: 12, logo_w: 50, logo_h: 50 });
  });

  it('shows the logo inside the box, fitted — never stretched', () => {
    mount({ logo: 'data:image/png;base64,AAAA' });
    const img = screen.getByTestId('db-logo-box').querySelector('img')!;
    expect(img.style.objectFit).toBe('contain');
  });
});

describe('FB-2026-034(a) — an uploaded PNG keeps its transparency', () => {
  /** a canvas double that records which data URL type was asked for */
  const stubCanvas = () => {
    const asked: string[] = [];
    const ctx = { fillStyle: '', fillRect: vi.fn(), drawImage: vi.fn() };
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      if (tag !== 'canvas') return document.createElementNS('http://www.w3.org/1999/xhtml', tag) as HTMLElement;
      return { width: 0, height: 0, getContext: () => ctx, toDataURL: (t: string) => { asked.push(t); return `${t},short`; } } as unknown as HTMLCanvasElement;
    }) as typeof document.createElement);
    return { asked, ctx };
  };

  beforeEach(() => {
    vi.restoreAllMocks();
    (globalThis as any).URL.createObjectURL = () => 'blob:x';
    (globalThis as any).URL.revokeObjectURL = () => undefined;
    // the Image in jsdom never loads a blob: url — resolve it as soon as src is set
    Object.defineProperty(globalThis.Image.prototype, 'src', {
      configurable: true,
      set(this: HTMLImageElement) { setTimeout(() => this.onload?.(new Event('load')), 0); },
    });
  });

  it('a PNG stays a PNG, on a transparent canvas (no white rectangle painted first)', async () => {
    const { asked, ctx } = stubCanvas();
    const out = await toJpeg(new File(['x'], 'logo.png', { type: 'image/png' }));
    expect(asked[0]).toBe('image/png');
    expect(out.startsWith('image/png')).toBe(true);
    expect(ctx.fillRect).not.toHaveBeenCalled();
  });

  it('a photo is still a JPEG on white — that is much smaller for a photo', async () => {
    const { asked, ctx } = stubCanvas();
    await toJpeg(new File(['x'], 'photo.jpg', { type: 'image/jpeg' }));
    expect(asked[0]).toBe('image/jpeg');
    expect(ctx.fillRect).toHaveBeenCalled();
  });
});
