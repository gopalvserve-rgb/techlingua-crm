/**
 * FB-2026-032 (client, 30 Nov 2026) — "the campaign is set to distribute leads equally and has
 * three counsellors on it, but the leads only ever go to two of them. I don't know why."
 *
 * On the live data the cause was a counsellor who is out of the rotation for a reason the
 * campaign screen never printed. The distribution engine skips an agent who is paused on the
 * campaign, whose own Lead assignment switch is off (Administration › Users — org-wide), or
 * whose account is deactivated; only the first was ever shown. These tests pin all three.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { CampaignView, agentOutOfRotation } from './dyn';

vi.mock('./auth', () => ({ useAuth: () => ({ can: () => true, me: { user: { id: 1, name: 'Super Admin' } } }) }));

const REF = {
  branches: [], verticals: [], pipelines: [], campaigns: [], sources: [], courses: [],
  masterSources: [], statuses: [], followupTypes: [], dispositions: [], budgets: [],
  users: [
    { id: 11, name: 'ARMAN KHAN', status: 'active', lead_assignment_enabled: true },
    { id: 12, name: 'JENY GABRIEL', status: 'active', lead_assignment_enabled: true },
    { id: 13, name: 'PREETI KUMAR', status: 'active', lead_assignment_enabled: false },
    { id: 14, name: 'RUPESH RANA', status: 'disabled', lead_assignment_enabled: true },
  ],
  trainings: [], visitPurposes: [], walkinStatuses: [], states: [], cities: [],
  loaded: true, reload: () => undefined,
};
vi.mock('./refdata', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./refdata')>();
  return { ...actual, useRef_: () => REF, toast: vi.fn() };
});
vi.mock('./api', () => ({ api: {
  get: vi.fn().mockResolvedValue([]), post: vi.fn().mockResolvedValue({ id: 1 }),
  patch: vi.fn().mockResolvedValue({ ok: true }), del: vi.fn(), put: vi.fn(),
} }));

const campaign = {
  id: 73, name: 'BCL Webform', is_active: true,
  distribution_config: { mode: 'equal', batch_size: 10, agent_user_ids: [11, 12, 13, 14], round_robin_scope: 'campaign' },
  duplicacy_config: {}, utm: {},
  manager_user_ids: [],
  paused_agent_user_ids: [12],
  created_at: '2026-11-11T22:29:51Z', updated_at: '2026-11-11T22:55:02Z',
};
const secBody = (title: string) => {
  const h = [...document.querySelectorAll('.sheet-sec h5')].find((x) => x.textContent?.trim() === title);
  return h?.parentElement as HTMLElement;
};
const agentRow = (name: string) =>
  [...document.querySelectorAll('.am-agent')].find((r) => r.textContent?.includes(name)) as HTMLElement;

beforeEach(() => cleanup());

describe('agentOutOfRotation — the one rule the engine actually applies', () => {
  const live = { status: 'active', lead_assignment_enabled: true };
  it('an active, assignment-enabled, un-paused agent IS in the rotation', () => {
    expect(agentOutOfRotation(live, false)).toBeNull();
  });
  it('a paused agent is out, and Pause wins over everything else', () => {
    expect(agentOutOfRotation(live, true)?.badge).toBe('Paused');
    expect(agentOutOfRotation({ status: 'disabled' }, true)?.badge).toBe('Paused');
  });
  it('a deactivated user is out even when the campaign has not paused them', () => {
    expect(agentOutOfRotation({ status: 'disabled', lead_assignment_enabled: true }, false)?.badge)
      .toBe('User deactivated');
  });
  it('lead_assignment_enabled = false puts the agent out of EVERY campaign', () => {
    const out = agentOutOfRotation({ status: 'active', lead_assignment_enabled: false }, false);
    expect(out?.badge).toBe('Lead assignment off');
    expect(out?.why).toContain('EVERY campaign');
  });
  it('a user id that no longer exists is reported, not silently treated as active', () => {
    expect(agentOutOfRotation(undefined, false)?.badge).toBe('No such user');
    expect(agentOutOfRotation(null, false)?.badge).toBe('No such user');
  });
  it('an undefined lead_assignment_enabled (older payload) counts as enabled', () => {
    expect(agentOutOfRotation({ status: 'active' }, false)).toBeNull();
  });
});

describe('FB-2026-032 — the campaign screen says WHICH agents get leads and why not', () => {
  it('badges every agent in the Agents tab with its real state, not just Paused', () => {
    render(<CampaignView campaign={campaign} leadCount={60} onClose={() => undefined} />);
    expect(agentRow('ARMAN KHAN').textContent).toContain('Active');
    expect(agentRow('JENY GABRIEL').textContent).toContain('Paused');
    expect(agentRow('PREETI KUMAR').textContent).toContain('Lead assignment off');
    expect(agentRow('RUPESH RANA').textContent).toContain('User deactivated');
  });

  it('prints the reason under each agent who is out of the rotation', () => {
    render(<CampaignView campaign={campaign} leadCount={60} onClose={() => undefined} />);
    expect(agentRow('JENY GABRIEL').querySelector('.am-agent-why')?.textContent).toContain('Resume');
    expect(agentRow('PREETI KUMAR').querySelector('.am-agent-why')?.textContent).toContain('Administration › Users');
    expect(agentRow('RUPESH RANA').querySelector('.am-agent-why')?.textContent).toContain('deactivated');
    // an agent IN the rotation gets no reason line
    expect(agentRow('ARMAN KHAN').querySelector('.am-agent-why')).toBeNull();
  });

  it('counts only the agents that really rotate ("1 of 4"), not "4 active"', () => {
    render(<CampaignView campaign={campaign} leadCount={60} onClose={() => undefined} />);
    expect(secBody('Agents / Managed').textContent).toContain('rotates across 1 of 4 agents');
  });

  it('the Lead distribution summary flags the shortfall and points at the Agents section', () => {
    render(<CampaignView campaign={campaign} leadCount={60} onClose={() => undefined} />);
    const sec = secBody('Lead distribution (NeoDove)');
    expect(sec.textContent).toContain('Only 1 of 4 agents receive leads');
    expect(sec.textContent).toContain('Lead assignment off');
  });

  it('says nothing extra when every agent really is in the rotation', () => {
    const clean = { ...campaign, paused_agent_user_ids: [], distribution_config: { ...campaign.distribution_config, agent_user_ids: [11, 12] } };
    render(<CampaignView campaign={clean} leadCount={10} onClose={() => undefined} />);
    expect(secBody('Lead distribution (NeoDove)').textContent).not.toContain('receive leads');
    expect(secBody('Agents / Managed').textContent).toContain('rotates across 2 of 2 agents');
  });
});
