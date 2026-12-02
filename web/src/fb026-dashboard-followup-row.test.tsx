/**
 * FB-2026-026 (Md Alam, 28 Nov 2026) — Dashboard › Overview › Today's Follow-ups.
 *   (a) "the lead is hiding, it's a glitch, fix it" — the card's row showed the tick box, the
 *       contact icons, the "Cold 5" badge and the date, and NO lead name and NO number. The row
 *       is about the lead, so the lead's name leads the line and its phone sits under it.
 *   (b) "it should be everywhere" — the WhatsApp Cloud API chat button added to lead rows for
 *       FB-2026-006 (c) belongs on the dashboard rows too: Today's Follow-ups AND Recent leads.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { DYN, ScreenCtx } from './dyn';

vi.mock('./auth', () => ({ useAuth: () => ({ can: () => true, me: { user: { id: 3, name: 'Asha Rao' } } }) }));
const REF = {
  branches: [], verticals: [], pipelines: [], campaigns: [], sources: [], courses: [],
  statuses: [], followupTypes: [], dispositions: [], budgets: [], users: [], states: [], cities: [],
  loaded: true, reload: () => undefined,
};
vi.mock('./refdata', async (orig) => {
  const actual = await orig<typeof import('./refdata')>();
  return { ...actual, useRef_: () => REF, toast: vi.fn() };
});

let ROUTES: Record<string, unknown> = {};
const get = vi.fn(async (p: string) => {
  const key = Object.keys(ROUTES).find((k) => p.startsWith(k));
  return key === undefined ? [] : ROUTES[key];
});
vi.mock('./api', () => ({ api: {
  get: (p: string) => get(p), post: vi.fn().mockResolvedValue({}), patch: vi.fn().mockResolvedValue({}),
  del: vi.fn(), put: vi.fn(),
} }));

const CTX = { go: vi.fn(), openLead: vi.fn(), openAdd: vi.fn(), refreshTick: 0, bump: vi.fn() };
const draw = () => render(<ScreenCtx.Provider value={CTX}>{(() => { const C = DYN['dashOverview']; return <C />; })()}</ScreenCtx.Provider>);

const DASH = {
  view: 'admin', widgets: ['kpis', 'today_followups', 'funnel', 'series'],
  range: {}, kpis: { total: 1, today: 0, won: 0, lost: 0, hot: 0, warm: 0, cold: 1, flagged: 0, unassigned: 0 },
  follow_ups: { pending: 1, due_today: 1, overdue: 1, done_today: 0, escalated: 0, my_open: 0 },
  by_stage: [], series: [], leaderboard: [], sla: null,
  walkins: { total: 0, today: 0, converted: 0 }, referrals: { total: 0, mtd: 0, converted: 0, rewardable: 0 },
};
// the row from the client's recording: a Cold lead with a follow-up and no type name
const FOLLOWUP = [{
  id: 77, lead_id: 404, scheduled_at: '2026-11-22T02:38:00Z', status: 'pending',
  type_name: null, lead_name: 'Ajit Singh', lead_phone: '+919812345678',
  lead_whatsapp_phone: '+919899998888', is_red_flagged: false,
  course_name: null, temperature: 'cold', score: 5,
}];
const LEADS = { total: 1, rows: [{ id: 404, full_name: 'Ajit Singh', phone: '+919812345678', whatsapp_phone: '+919899998888' }] };

beforeEach(() => { cleanup(); ROUTES = { '/dashboard': DASH, '/follow-ups': FOLLOWUP, '/leads': LEADS }; get.mockClear(); CTX.go.mockClear(); });
afterEach(cleanup);

const fuRow = async () => {
  draw();
  const gr = await screen.findByTestId('followup-lead');
  return gr.closest('.lrow') as HTMLElement;
};

describe("FB-2026-026 (a) — the follow-up row shows the lead, not just icons and a date", () => {
  it("carries the lead's NAME", async () => {
    expect((await fuRow()).textContent).toContain('Ajit Singh');
  });

  it("carries the lead's NUMBER, which was never on the row at all", async () => {
    expect((await fuRow()).textContent).toContain('+919812345678');
  });

  it('still shows the follow-up type, the temperature and the overdue warning', async () => {
    const row = await fuRow();
    expect(row.textContent).toContain('Follow-up');      // no type name on this one
    expect(row.textContent).toContain('Cold');
    expect(row.textContent).toContain('overdue');
  });

  it('says "No number" rather than going blank when the lead has no phone', async () => {
    ROUTES = { ...ROUTES, '/follow-ups': [{ ...FOLLOWUP[0], lead_phone: null, lead_whatsapp_phone: null }] };
    expect((await fuRow()).textContent).toContain('No number');
  });
});

describe('FB-2026-026 (b) — the WhatsApp Cloud API chat button reaches the dashboard rows', () => {
  it('is offered on a Today\'s Follow-ups row and opens WhatsApp Live Chat on that number', async () => {
    const row = await fuRow();
    const btn = row.querySelector('[data-testid="cqa-wa-cloud"]') as HTMLButtonElement;
    expect(btn).toBeTruthy();
    fireEvent.click(btn);
    expect(CTX.go).toHaveBeenCalledWith('engage', 'inbox', { phone: '+919899998888' });
  });

  it('is offered on a Recent leads row too', async () => {
    draw();
    await screen.findByTestId('followup-lead');
    const recent = [...document.querySelectorAll('tbody tr')]
      .find((tr) => tr.textContent?.includes('+919812345678')) as HTMLElement;
    expect(recent).toBeTruthy();
    const btn = recent.querySelector('[data-testid="cqa-wa-cloud"]') as HTMLButtonElement;
    expect(btn).toBeTruthy();
    fireEvent.click(btn);
    expect(CTX.go).toHaveBeenCalledWith('engage', 'inbox', { phone: '+919899998888' });
  });
});
