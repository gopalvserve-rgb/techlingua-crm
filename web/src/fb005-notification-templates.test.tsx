/**
 * FB-2026-005 (Md Alam, 24 Nov 2026) — point (b), chased on 3 December: "2nd point still pending".
 *
 * In his words, on Engagement › Notification Events:
 *   "the notification you made, you have given your option to select here. This should be selected
 *    here too. All this should be sent here, which you have put in the template. That whatever
 *    template I have to send, that template will be shown here. So we will set this template, the
 *    same template will continue to go … that template should also be shown here."
 *
 * He is looking at a template picker that lists `message_template` rows — of which this org has
 * exactly three demo seeds, one per channel — while the 23 DLT-approved SMS templates he actually
 * had loaded live in Communication › SMS Templates. The send path already prefers those (it has
 * to: the gateway only delivers DLT-registered text), so the screen was telling him the opposite
 * of what the CRM does. Every DLT template registered for an event now shows on that event, ON or
 * OFF, and the picker beside it is named for what it is — the fallback.
 *
 * And (c) "how will you create an email template? … it is not clear": the Add template dialog's
 * channel picker always offered Email; nothing said what picking it meant. It does now.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { NotificationEvents } from './notifevents';

vi.mock('./auth', () => ({ useAuth: () => ({ can: () => true, me: { user: { id: 1, name: 'Md Alam' } } }) }));

const EVENTS = [
  {
    event_key: 'new_lead_created', name: 'New lead created', trigger_desc: 'A lead is created',
    category: 'Leads', recipient: 'Lead', trigger_status: 'wired',
    sms_enabled: true, email_enabled: true, whatsapp_enabled: true,
    sms_template_id: null, email_template_id: null, whatsapp_template_id: null,
    sms_template_name: null, email_template_name: null, whatsapp_template_name: null,
    // live data, 5 Dec 2026: BCL is on, Insta is off
    sms_dlt: [{ id: 3, name: 'BCL New Lead', active: true }, { id: 4, name: 'Insta New Lead', active: false }],
  },
  {
    event_key: 'demo_scheduled', name: 'Demo scheduled', trigger_desc: 'A demo class is booked',
    category: 'Leads', recipient: 'Lead', trigger_status: 'wired',
    sms_enabled: true, email_enabled: false, whatsapp_enabled: false,
    sms_template_id: null, email_template_id: null, whatsapp_template_id: null,
    sms_template_name: null, email_template_name: null, whatsapp_template_name: null,
    sms_dlt: [{ id: 12, name: 'BCL Demo Class Scheduled', active: false }],
  },
  {
    event_key: 'birthday', name: 'Birthday', trigger_desc: 'A lead’s birthday', category: 'Leads',
    recipient: 'Lead', trigger_status: 'wired',
    sms_enabled: false, email_enabled: true, whatsapp_enabled: true,
    sms_template_id: null, email_template_id: null, whatsapp_template_id: null,
    sms_template_name: null, email_template_name: null, whatsapp_template_name: null,
    sms_dlt: null,                                  // no DLT template registered for it
  },
];
const TEMPLATES = [
  { id: 1, channel: 'whatsapp', name: 'Welcome — new lead' },
  { id: 2, channel: 'sms', name: 'Follow-up reminder' },
  { id: 3, channel: 'email', name: 'Course brochure' },
];

vi.mock('./refdata', async (orig) => {
  const actual = await orig<typeof import('./refdata')>();
  return {
    ...actual,
    toast: vi.fn(),
    useFetch: (path: string) => ({
      data: path === '/notification-events' ? EVENTS : TEMPLATES,
      loading: false, error: null, reload: () => undefined,
    }),
  };
});
vi.mock('./api', () => ({ api: { get: vi.fn(), patch: vi.fn().mockResolvedValue({}) }, getToken: () => 't' }));

beforeEach(() => cleanup());

const open = async () => {
  render(<NotificationEvents />);
  await waitFor(() => expect(screen.getByText('New lead created')).toBeTruthy());
};

describe('FB-2026-005 (b) — "that template should also be shown here"', () => {
  it('the DLT templates registered for an event are named on that event', async () => {
    await open();
    const cell = screen.getByTestId('ne-new_lead_created-dlt');
    expect(cell.textContent).toContain('BCL New Lead');
    expect(cell.textContent).toContain('Insta New Lead');
  });

  it('one that is switched off says so, and is not dressed up as live', async () => {
    await open();
    const cell = screen.getByTestId('ne-new_lead_created-dlt');
    const on = Array.from(cell.children).find((e) => e.textContent?.startsWith('BCL New Lead'))!;
    const off = Array.from(cell.children).find((e) => e.textContent?.startsWith('Insta New Lead'))!;
    expect(on.className).toContain('b-green');
    expect(off.className).toContain('b-gray');
    expect(off.textContent).toContain('off');
  });

  it('an event whose only DLT template is OFF shows it, so he can see why nothing goes out', async () => {
    await open();
    expect(screen.getByTestId('ne-demo_scheduled-dlt').textContent).toContain('BCL Demo Class Scheduled · off');
  });

  it('an event with no DLT template at all shows no DLT line, just the picker', async () => {
    await open();
    expect(screen.queryByTestId('ne-birthday-dlt')).toBeNull();
    expect(screen.getByTestId('ne-birthday-sms-tpl')).toBeTruthy();
  });

  it('the picker is still there and is named for what it is — the fallback', async () => {
    await open();
    const live = screen.getByTestId('ne-new_lead_created-sms-tpl') as HTMLSelectElement;
    expect(live.querySelector('option')!.textContent).toBe('— fallback template —');
    // an event with no live DLT template keeps the plain wording
    const plain = screen.getByTestId('ne-demo_scheduled-sms-tpl') as HTMLSelectElement;
    expect(plain.querySelector('option')!.textContent).toBe('— template —');
  });

  it('Email and WhatsApp are unchanged: the pickers list the message templates', async () => {
    await open();
    const em = screen.getByTestId('ne-new_lead_created-email-tpl') as HTMLSelectElement;
    expect(Array.from(em.querySelectorAll('option')).map((o) => o.textContent))
      .toEqual(['— template —', 'Course brochure']);
    expect(screen.queryByTestId('ne-new_lead_created-email-dlt')).toBeNull();
  });

  it('the screen says in words where each channel takes its template from', async () => {
    await open();
    const t = screen.getByTestId('ne-where-templates').textContent!;
    expect(t).toContain('SMS Templates');
    expect(t).toContain('Message Templates');
  });
});
