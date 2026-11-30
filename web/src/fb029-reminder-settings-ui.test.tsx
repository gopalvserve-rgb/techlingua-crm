/**
 * FB-2026-029 (Md Alam, 30 Nov 2026) — Fee Management › Reminder settings: "This UI is not good.
 * Look at the other one, it is overlapped. This is all overlapped. It is not working. ... If you
 * fix this UI, you will know how to set the reminder setting."
 *
 * Every checkbox in the dialog carried className="chk", which is the bare 18x18 TICK BOX of a
 * follow-up row (fixed size, `color:transparent`). On a <label> it squeezed the box and its words
 * into 18px and painted the words invisible — the three channel labels landed on top of each
 * other and "Enable automatic fee reminders" / "Also remind ON the due date" had no words at all.
 * A checkbox with a label is `.chkline`. These tests pin that: the words are there, each label is
 * its own line/chip, and ticking one still saves what it says.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { ReminderConfigModal } from './paymentplans';

vi.mock('./auth', () => ({ useAuth: () => ({ can: () => true, me: { user: { id: 3, name: 'Asha Rao' } } }) }));
vi.mock('./scope', () => ({ useScope: () => ({ scope: {} }) }));
vi.mock('./refdata', async (orig) => {
  const actual = await orig<typeof import('./refdata')>();
  return { ...actual, useRef_: () => ({ branches: [], verticals: [], courses: [], users: [], loaded: true, reload: () => undefined }), toast: vi.fn() };
});

const put = vi.fn().mockResolvedValue({});
vi.mock('./api', () => ({
  api: {
    get: () => Promise.resolve({ enabled: true, channels: ['whatsapp', 'sms', 'email'], due_soon_days: [3], remind_on_due: true, overdue_days: [3, 7] }),
    post: vi.fn().mockResolvedValue({}), patch: vi.fn().mockResolvedValue({}), del: vi.fn(),
    put: (...a: unknown[]) => put(...a),
  },
  getToken: () => 't',
}));

/** the <label> that wraps a given checkbox */
const labelOf = (text: string) => screen.getByText(text, { selector: 'label' });

beforeEach(() => { cleanup(); put.mockClear(); });

describe('Auto fee-reminder settings — the dialog can be read and used', () => {
  it('every checkbox shows its words, and none of them wears the 18px tick-box class', async () => {
    render(<ReminderConfigModal onClose={() => undefined} />);
    for (const t of ['Enable automatic fee reminders', 'WHATSAPP', 'SMS', 'EMAIL', 'Also remind ON the due date']) {
      const lab = await screen.findByText(t, { selector: 'label' });
      expect(lab.className.split(/\s+/)).toContain('chkline');
      // `.chk` is the fixed 18px, transparent-text tick box — it hid every one of these words
      expect(lab.className.split(/\s+/)).not.toContain('chk');
      expect(lab.querySelector('input[type=checkbox]')).toBeTruthy();
    }
  });

  it('the three channels are three separate labels, not one overlapped row', async () => {
    render(<ReminderConfigModal onClose={() => undefined} />);
    await screen.findByText('WHATSAPP', { selector: 'label' });
    const chans = ['WHATSAPP', 'SMS', 'EMAIL'].map((t) => labelOf(t));
    expect(new Set(chans.map((c) => c.textContent?.trim())).size).toBe(3);
    expect(chans.every((c) => c.parentElement === chans[0].parentElement)).toBe(true);
  });

  it('un-ticking a channel and saving sends exactly what the dialog shows', async () => {
    const onClose = vi.fn();
    render(<ReminderConfigModal onClose={onClose} />);
    const sms = await screen.findByText('SMS', { selector: 'label' });
    fireEvent.click(sms.querySelector('input[type=checkbox]') as HTMLInputElement);
    fireEvent.click(labelOf('Also remind ON the due date').querySelector('input[type=checkbox]') as HTMLInputElement);
    fireEvent.click(screen.getByRole('button', { name: /Save/ }));
    await waitFor(() => expect(put).toHaveBeenCalled());
    expect(put.mock.calls[0][0]).toBe('/fee-reminders/config');
    expect(put.mock.calls[0][1]).toMatchObject({
      enabled: true, channels: ['whatsapp', 'email'], due_soon_days: [3], remind_on_due: false, overdue_days: [3, 7],
    });
  });
});
