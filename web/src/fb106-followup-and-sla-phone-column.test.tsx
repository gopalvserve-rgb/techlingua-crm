/**
 * FB-2027-106 (client, 2 Jan 2027, Leads › Follow-ups) and FB-2027-109 (Leads › SLA & TAT) —
 * the same request filmed on two screens, which is why one spec covers both.
 *
 *   106: "in this follow-up module … its phone and action column is also given there. Call from
 *        there, copy, WhatsApp, message … the number should be here. Now see how this number will
 *        be known … this name has come in the follow-up, now I have to do the follow-up … I will
 *        have to do more from here, more from the inside. So here, after the lead, print it here
 *        … the name of the column, make it a column."
 *   109: "it only displays here. It opens here after doing it. Then print the same number. The
 *        number and the action … this is a manager view, you have to open it and go inside to get
 *        this option. This option is here, after the lead, I will show you the action and mobile
 *        number."
 *
 * Both lists exist to say WHO to ring next and neither showed the number, so every follow-up and
 * every breach cost an extra click into the lead. The cell is the PhoneActions strip the money
 * screens have carried since FB-2026-065.
 *
 * Rendered, not asserted on the source: a column header added without a matching cell (or a cell
 * fed the wrong field) still "contains PhoneActions" but shows the user an empty box.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, within } from '@testing-library/react';
import { DYN, ScreenCtx } from './dyn';
import { Sla } from './sprint3';

vi.mock('./auth', () => ({
  useAuth: () => ({ can: () => true, me: { user: { id: 3, name: 'Asha Rao' } } }),
}));

const REF = {
  branches: [], verticals: [], pipelines: [], campaigns: [], sources: [], courses: [],
  statuses: [], followupTypes: [], dispositions: [], budgets: [], users: [], states: [], cities: [],
  loaded: true, reload: () => undefined,
};
vi.mock('./refdata', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./refdata')>();
  return { ...actual, useRef_: () => REF, toast: vi.fn() };
});

/** One follow-up on a lead whose WhatsApp number differs from the phone it is called on. */
const FOLLOWUP = {
  id: 9001, lead_id: 700, lead_name: 'Ajit Singh', lead_deleted: false,
  lead_phone: '+919812345678', lead_whatsapp_phone: '+919898989898',
  type_name: 'Call', priority: 'high', owner_name: 'Asha Rao',
  scheduled_at: '2027-01-02T09:00:00.000Z', status: 'pending', disposition_name: null,
};

const BREACH = {
  id: 5001, lead_id: 700, lead_name: 'Ajit Singh',
  lead_phone: '+919812345678', lead_whatsapp_phone: '+919898989898',
  metric: 'first_response', policy_name: 'First response within 60 minutes', threshold_minutes: 60,
  stage_name: 'New Enquiry', overdue_seconds: 5400, owner_name: 'Asha Rao',
  temperature: 'cold', score: 12,
};

let ROUTES: Record<string, unknown> = {};
vi.mock('./api', () => ({
  api: {
    get: vi.fn(async (p: string) => {
      const k = Object.keys(ROUTES).find((key) => p.startsWith(key));
      return k === undefined ? [] : ROUTES[k];
    }),
    post: vi.fn().mockResolvedValue({}), patch: vi.fn().mockResolvedValue({}),
    del: vi.fn().mockResolvedValue({}), put: vi.fn(),
  },
}));

const CTX = { go: vi.fn(), openLead: vi.fn(), openAdd: vi.fn(), refreshTick: 0, bump: vi.fn(), search: '' };
const draw = (node: JSX.Element) => render(<ScreenCtx.Provider value={CTX}>{node}</ScreenCtx.Provider>);

/** The row that names the lead, whichever table it is in. */
const leadRow = async () => {
  const cell = await screen.findByText('Ajit Singh');
  const tr = cell.closest('tr');
  if (!tr) throw new Error('the lead is not rendered in a table row at all');
  return tr as HTMLTableRowElement;
};

beforeEach(() => { cleanup(); ROUTES = {}; });
afterEach(cleanup);

describe('FB-2027-106 — the Follow-ups list carries the number and the actions', () => {
  beforeEach(() => { ROUTES = { '/follow-ups/summary': {}, '/follow-ups': [FOLLOWUP] }; });

  it('has a Phone column header', async () => {
    draw(<DYN.followups />);
    await leadRow();
    const heads = [...document.querySelectorAll('th')].map((th) => th.textContent?.trim());
    expect(heads).toContain('Phone');
    // it belongs next to the lead, which is where he asked for it ("after the lead")
    expect(heads.indexOf('Phone')).toBe(heads.indexOf('Lead') + 1);
  });

  it('prints the number on the row and offers call / copy / WhatsApp without opening the lead', async () => {
    draw(<DYN.followups />);
    const row = await leadRow();
    expect(within(row).getByText('+919812345678')).toBeTruthy();
    const acts = within(row).getByTestId('contact-quick-actions');
    expect(within(acts).getByTitle('Call').getAttribute('href')).toBe('tel:+919812345678');
    // WhatsApp goes to the lead's OWN WhatsApp number, not the phone it is called on
    expect(within(acts).getByTitle('WhatsApp').getAttribute('href')).toContain('919898989898');
  });

  it('clicking the actions does NOT open the lead (the row click still does)', async () => {
    draw(<DYN.followups />);
    const row = await leadRow();
    CTX.openLead.mockClear();
    within(row).getByTestId('contact-quick-actions').click();
    expect(CTX.openLead).not.toHaveBeenCalled();
  });
});

describe('FB-2027-109 — the SLA breach manager view carries the same cell', () => {
  beforeEach(() => {
    ROUTES = {
      '/sla/summary': { kpis: { open_breaches: 1 }, tat: [] },
      '/sla/breaches': [BREACH],
      '/sla/policies': [],
      '/pipelines/': [],
    };
  });

  it('has a Phone column with the number and the actions on the breached row', async () => {
    draw(<Sla />);
    const row = await leadRow();
    const heads = [...document.querySelectorAll('th')].map((th) => th.textContent?.trim());
    expect(heads).toContain('Phone');
    expect(within(row).getByText('+919812345678')).toBeTruthy();
    expect(within(row).getByTestId('contact-quick-actions')).toBeTruthy();
  });

  it('still opens the lead when the row itself is clicked', async () => {
    draw(<Sla />);
    const row = await leadRow();
    CTX.openLead.mockClear();
    within(row).getByText('Ajit Singh').click();
    await waitFor(() => expect(CTX.openLead).toHaveBeenCalledWith(700));
  });
});
