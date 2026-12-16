/**
 * FB-2026-062 (Md Alam, 9 Dec 2026; chased 15 Dec "any update? its long time) —
 * "in student management, there are ID and documents … here, sir, download and delete — give
 * the option of VIEW here. View here and see the documents. Give the option of view and print
 * option … so that you don't have to download it again and again."
 *
 * So every uploaded document row now carries View and Print beside Download / Delete. Both read
 * the SAME authenticated, scoped bytes Download already used, so nothing sensitive is made
 * public: View renders them in the app, Print sends them to the printer, neither writes a file.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

vi.mock('./auth', () => ({ useAuth: () => ({ can: () => true, me: { user: { id: 1, name: 'Admin' } } }) }));
const DOCS = [
  { id: 77, doc_type: 'aadhaar', file_name: 'aadhaar.jpg', mime: 'image/jpeg', size_bytes: 2048, in_r2: true },
  { id: 78, doc_type: 'qualification', file_name: 'marksheet.pdf', mime: 'application/pdf', size_bytes: 40960, in_r2: true },
];
vi.mock('./api', () => ({
  api: { get: () => Promise.resolve(DOCS), post: vi.fn(), patch: vi.fn(), del: vi.fn(), put: vi.fn() },
  getToken: () => 'tok',
  putToStorage: vi.fn(),
}));
vi.mock('./refdata', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./refdata')>();
  return { ...actual, toast: vi.fn() };
});

import { StudentDocuments } from './documents';

const made: string[] = [];
let fetched: string[] = [];
beforeEach(() => {
  cleanup(); made.length = 0; fetched = [];
  (URL as any).createObjectURL = vi.fn((_b: Blob) => { const u = `blob:doc-${made.length}`; made.push(u); return u; });
  (URL as any).revokeObjectURL = vi.fn();
  globalThis.fetch = vi.fn(async (url: any) => {
    fetched.push(String(url));
    return { ok: true, blob: async () => new Blob(['bytes'], { type: 'application/pdf' }), headers: { get: () => '' }, json: async () => ({}) } as any;
  }) as any;
});
afterEach(() => { cleanup(); });

const mount = () => render(<StudentDocuments studentId={5} canManage />);

describe('FB-2026-062 — View + Print on a student document', () => {
  it('shows View and Print beside Download and Delete on every row', async () => {
    mount();
    await waitFor(() => expect(screen.getByTestId('doc-view-77')).toBeTruthy());
    for (const id of [77, 78]) {
      expect(screen.getByTestId(`doc-view-${id}`).textContent).toContain('View');
      expect(screen.getByTestId(`doc-print-${id}`).textContent).toContain('Print');
      expect(screen.getByTestId(`doc-dl-${id}`)).toBeTruthy();
      expect(screen.getByTestId(`doc-del-${id}`)).toBeTruthy();
    }
  });

  it('View opens the document itself in the app, not a download', async () => {
    mount();
    await waitFor(() => expect(screen.getByTestId('doc-view-78')).toBeTruthy());
    fireEvent.click(screen.getByTestId('doc-view-78'));
    await waitFor(() => expect(document.querySelector('[data-testid="doc-viewer"] iframe')).toBeTruthy());
    // the bytes come from the SAME authenticated, scoped endpoint Download uses
    expect(fetched.some((u) => u === '/api/students/5/documents/78/download')).toBe(true);
    const frame = document.querySelector('[data-testid="doc-viewer"] iframe') as HTMLIFrameElement;
    expect(frame.getAttribute('src')).toBe(made[0]);
    expect(screen.getByTestId('doc-viewer-print')).toBeTruthy();
    // nothing was written to disk: no download anchor was clicked
    expect(document.querySelector('a[download]')).toBeNull();
  });

  it('an image document is shown as a picture, not an iframe', async () => {
    mount();
    await waitFor(() => expect(screen.getByTestId('doc-view-77')).toBeTruthy());
    fireEvent.click(screen.getByTestId('doc-view-77'));
    await waitFor(() => expect(document.querySelector('[data-testid="doc-viewer"] img')).toBeTruthy());
    expect(document.querySelector('[data-testid="doc-viewer"] iframe')).toBeNull();
    expect((document.querySelector('[data-testid="doc-viewer"] img') as HTMLImageElement).alt).toBe('aadhaar.jpg');
  });

  it('Print sends the bytes to the printer through a hidden frame — no download', async () => {
    mount();
    await waitFor(() => expect(screen.getByTestId('doc-print-78')).toBeTruthy());
    fireEvent.click(screen.getByTestId('doc-print-78'));
    await waitFor(() => expect(fetched.length).toBeGreaterThan(0));
    await waitFor(() => expect(document.querySelector('iframe[aria-hidden="true"]')).toBeTruthy());
    const f = document.querySelector('iframe[aria-hidden="true"]') as HTMLIFrameElement;
    expect(f.getAttribute('src')).toBe(made[0]);
    expect(f.style.width).toBe('0px');
    expect(document.querySelector('a[download]')).toBeNull();
  });
});
