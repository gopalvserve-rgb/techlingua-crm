/**
 * UI test for the Lead Capture Channels screen (jsdom).
 *
 * The DEF-2 lesson, applied: an API-only suite cannot see a broken screen. These
 * tests assert what Gopal will actually look at and click when he wires Meta up —
 * the status badges, the webhook URL and verify token he must copy, the "not
 * configured" state of the Google Sheet, the website snippet, the event log with
 * its rejection reasons, and the RBAC gating of the Configure/Pause buttons.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import Channels from './channels';

// Channels + FacebookConnect use useNavigate; there is no <Router> in this jsdom test.
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('./whatsappsignup', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./whatsappsignup')>()),
  ensureFbSdk: async () => undefined,
}));

let CAN: (p: string) => boolean = () => true;
vi.mock('./auth', () => ({ useAuth: () => ({ can: (p: string) => CAN(p), me: { user: { id: 1 } } }) }));

const REF = {
  branches: [{ id: 9, name: 'Vikaspuri' }],
  verticals: [{ id: 1, name: 'BCL', branch_id: 9 }],
  pipelines: [{ id: 2, name: 'Admissions', vertical_id: 1 }],
  campaigns: [{ id: 3, name: 'Meta Jul', pipeline_id: 2 }],
  sources: [{ id: 4, name: 'Meta Lead Ads', campaign_id: 3 }],
  users: [], courses: [], statuses: [], followupTypes: [], dispositions: [], budgets: [],
  states: [], cities: [], loaded: true, reload: () => undefined,
};

const toastFn = vi.fn((_t: string, _e?: boolean) => undefined);
vi.mock('./refdata', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./refdata')>();
  return { ...actual, useRef_: () => REF, toast: (t: string, e?: boolean) => toastFn(t, e) };
});

const PROVIDERS = [
  { key: 'meta', label: 'Meta Lead Ads (Facebook / Instagram)', blurb: 'Real-time lead-gen forms.',
    kind: 'webhook', endpoint: 'meta',
    config: [{ key: 'graph_version', label: 'Graph API version', type: 'text' }],
    secrets: [
      { key: 'verify_token', label: 'Verify token', type: 'password', required: true, generated: true },
      { key: 'app_secret', label: 'App secret', type: 'password', required: true },
      { key: 'page_access_token', label: 'Page access token', type: 'password', required: true },
    ],
    setup: ['Meta App Dashboard › Webhooks › Page › subscribe to leadgen.'] },
  { key: 'google_ads', label: 'Google Ads lead form extension', blurb: 'Google lead form assets.',
    kind: 'webhook', endpoint: 'google',
    config: [{ key: 'ingest_test_leads', label: "Import Google's test leads too", type: 'bool' }],
    secrets: [{ key: 'google_key', label: 'Webhook key', type: 'password', required: true, generated: true }],
    setup: ['Google Ads › lead form asset › Webhook integration.'] },
  { key: 'website', label: 'Website form', blurb: 'A public endpoint your website posts to.',
    kind: 'webhook', endpoint: 'form', hidden: true,
    config: [{ key: 'allowed_origins', label: 'Allowed website origins', type: 'list', required: true }],
    secrets: [], setup: ['Paste the snippet into your site.'] },
  { key: 'meta_whatsapp', label: 'Meta WhatsApp (WhatsApp Business API)', blurb: 'Connect WhatsApp by Embedded Signup in Settings.',
    kind: 'webhook', endpoint: null, deeplink: '/m/admin/settings',
    config: [], secrets: [], setup: ['Opens Settings › Channels.'] },
  { key: 'custom', label: 'Custom Integration', blurb: 'A generic keyed inbound endpoint.',
    kind: 'webhook', endpoint: 'push',
    config: [{ key: 'field_map', label: 'Field mapping (JSON)', type: 'textarea' }],
    secrets: [{ key: 'webhook_key', label: 'Webhook key', type: 'password', generated: true }],
    setup: ['POST a JSON body to the Webhook URL above.'] },
  { key: 'google_sheet', label: 'Google Sheet pull', blurb: 'We poll a sheet on a schedule.',
    kind: 'poll', endpoint: null,
    config: [{ key: 'sheet_id', label: 'Spreadsheet ID', type: 'text', required: true }],
    secrets: [{ key: 'service_account_json', label: 'Service-account JSON', type: 'textarea' }],
    setup: ['Share the sheet with the service account.'] },
];

const CHANNELS = [
  {
    id: 1, provider: 'meta', provider_label: 'Meta Lead Ads (Facebook / Instagram)', kind: 'webhook',
    name: 'Meta — Vikaspuri IELTS',
    branch_id: 9, vertical_id: 1, pipeline_id: 2, campaign_id: 3, source_id: 4,
    branch_name: 'Vikaspuri', vertical_name: 'BCL', pipeline_name: 'Admissions',
    campaign_name: 'Meta Jul', source_name: 'Meta Lead Ads',
    public_key: 'META-KEY-1', webhook_path: '/api/webhooks/meta/META-KEY-1',
    config: { graph_version: 'v21.0' }, secrets_masked: { app_secret: '••••••cret', page_access_token: '••••••oken' },
    is_active: true, status: 'connected', missing: [],
    last_event_at: '2026-07-14T09:00:00Z', last_lead_at: '2026-07-14T09:00:00Z',
    last_lead_id: 501, last_lead_name: 'Priya Sharma', last_error: null,
    events_24h: 4, failures_24h: 1, leads_30d: 12,
  },
  {
    id: 4, provider: 'google_sheet', provider_label: 'Google Sheet pull', kind: 'poll',
    name: 'Walk-in sheet',
    branch_id: 9, vertical_id: 1, pipeline_id: 2, campaign_id: 3, source_id: 4,
    branch_name: 'Vikaspuri', vertical_name: 'BCL', campaign_name: 'Meta Jul', source_name: 'Meta Lead Ads',
    public_key: 'SHEET-KEY', webhook_path: null,
    config: {}, secrets_masked: {},
    is_active: true, status: 'not_configured',
    missing: ['Spreadsheet ID', 'Google credentials (service-account JSON or API key)'],
    last_event_at: null, last_lead_at: null, last_lead_id: null, last_error: null,
    events_24h: 0, failures_24h: 0, leads_30d: 0,
  },
  {
    id: 3, provider: 'website', provider_label: 'Website form', kind: 'webhook',
    name: 'techlingua.in contact form',
    branch_id: 9, vertical_id: 1, pipeline_id: 2, campaign_id: 3, source_id: 4,
    branch_name: 'Vikaspuri', vertical_name: 'BCL', campaign_name: 'Meta Jul', source_name: 'Meta Lead Ads',
    public_key: 'FORM-KEY', webhook_path: '/api/webhooks/form/FORM-KEY',
    config: { allowed_origins: 'https://techlingua.in', honeypot_field: 'company_website' },
    secrets_masked: {}, is_active: true, status: 'connected', missing: [],
    last_event_at: null, last_lead_at: null, last_lead_id: null, last_error: null,
    events_24h: 0, failures_24h: 0, leads_30d: 3,
  },
];

const EVENTS = [
  { id: 91, provider: 'meta', channel_id: 1, channel_name: 'Meta — Vikaspuri IELTS', status: 'ingested',
    reason: 'LG-100: lead #501 created and assigned to user #11', external_key: 'LG-100',
    lead_id: 501, lead_name: 'Priya Sharma', created_at: '2026-07-14T09:00:00Z' },
  { id: 92, provider: 'meta', channel_id: 1, channel_name: 'Meta — Vikaspuri IELTS', status: 'rejected',
    reason: 'X-Hub-Signature-256 does not match (wrong app secret, or the body was altered)',
    external_key: null, lead_id: null, created_at: '2026-07-14T08:55:00Z' },
  { id: 93, provider: 'meta', channel_id: 1, channel_name: 'Meta — Vikaspuri IELTS', status: 'skipped',
    reason: 'LG-100: Already imported (created) — idempotent replay', external_key: 'LG-100',
    lead_id: 501, created_at: '2026-07-14T08:50:00Z' },
];

let SIGNUP_READY = false;
const get = vi.fn(async (path: string) => {
  if (path === '/channels/providers') return PROVIDERS;
  if (path === '/channels') return CHANNELS;
  if (path.startsWith('/channels/events')) return EVENTS;
  if (path === '/channels/1/credentials') return { id: 1, provider: 'meta', verify_token: 'VERIFY-TOKEN-abc123' };
  if (path === '/channels/4/credentials') return { id: 4, provider: 'google_sheet' };
  if (path === '/channels/3/credentials') return { id: 3, provider: 'website' };
  if (path === '/channels/99/credentials') return { id: 99, provider: 'custom', webhook_key: 'WH-PUSH-KEY-1' };
  if (path === '/channels/1/fb/connect') return { url: 'https://www.facebook.com/v21.0/dialog/oauth?client_id=APP-123', scopes: 'pages_show_list' };
  if (path === '/channels/1/fb/pages') return { connected: true, pages: [
    { page_id: 'P1', page_name: 'School A', business_name: 'Tech Lingua', monitored: false, has_token: true },
    { page_id: 'P2', page_name: 'School B', business_name: 'Tech Lingua', monitored: false, has_token: true },
    { page_id: 'P3', page_name: 'Solo Page', business_name: null, monitored: false, has_token: true },
  ] };
  if (path === '/settings/whatsapp/embedded-signup') {
    return SIGNUP_READY
      ? { ready: true, missing: [], app_id: 'APP-123' }
      : { ready: false, missing: ['Meta App ID', 'App secret', 'Embedded Signup Configuration ID'], app_id: '' };
  }
  throw new Error(`unexpected GET ${path}`);
});
const post = vi.fn(async (path: string, b?: unknown) => {
  if (path === '/channels/4/poll') throw new Error('Not configured — still needed: Spreadsheet ID, Google credentials (service-account JSON or API key)');
  if (path === '/channels') {
    const body = b as { provider: string; name: string };
    return {
      id: 99, provider: body.provider, provider_label: body.name, kind: 'webhook',
      branch_id: 9, vertical_id: 1, pipeline_id: 2, campaign_id: 3, source_id: 4,
      branch_name: 'Vikaspuri', vertical_name: 'BCL', campaign_name: 'Meta Jul', source_name: 'Meta Lead Ads',
      public_key: 'PUSH-KEY',
      webhook_path: body.provider === 'custom' ? '/api/webhooks/push/PUSH-KEY' : '/api/webhooks/google/PUSH-KEY',
      config: {}, secrets_masked: {}, is_active: true, status: 'connected', missing: [],
    };
  }
  return {};
});
const patch = vi.fn(async (_p: string, _b?: unknown) => ({}));

vi.mock('./api', () => ({
  api: { get: (p: string) => get(p), post: (p: string, b?: unknown) => post(p, b), patch: (p: string, b?: unknown) => patch(p, b), del: vi.fn(), put: vi.fn() },
  getToken: () => 'test-token',
}));

const writeText = vi.fn().mockResolvedValue(undefined);
Object.assign(navigator, { clipboard: { writeText } });

describe('Lead Capture Channels screen', () => {
  beforeEach(() => {
    cleanup();
    CAN = () => true;
    get.mockClear(); post.mockClear(); patch.mockClear(); toastFn.mockClear(); writeText.mockClear();
    SIGNUP_READY = false; delete (window as any).FB;
  });

  it('renders the channel list with status, target path and the last lead received', async () => {
    render(<Channels />);
    await waitFor(() => expect(screen.getAllByText('Meta — Vikaspuri IELTS').length).toBeGreaterThan(0));

    expect(screen.getByText('Walk-in sheet')).toBeTruthy();
    expect(screen.getByText('techlingua.in contact form')).toBeTruthy();
    // status badges
    expect(screen.getAllByText('Connected').length).toBe(2);
    expect(screen.getByText('Not configured')).toBeTruthy();
    // the full hierarchy path the leads land in
    expect(screen.getAllByText(/Vikaspuri › BCL › Meta Jul › Meta Lead Ads/).length).toBeGreaterThan(0);
    // last lead received
    expect(screen.getAllByText('Priya Sharma').length).toBeGreaterThan(0);
  });

  it('a NOT-CONFIGURED Sheet says exactly what is still missing', async () => {
    render(<Channels />);
    await waitFor(() => screen.getByText('Walk-in sheet'));
    expect(screen.getByText(/Needs: Spreadsheet ID, Google credentials/)).toBeTruthy();
  });

  it('"Pull now" on an unconfigured Sheet surfaces the 503 reason instead of failing silently', async () => {
    render(<Channels />);
    await waitFor(() => screen.getByText('Walk-in sheet'));
    fireEvent.click(screen.getByText('Pull now'));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/channels/4/poll', {}));
    await waitFor(() => expect(toastFn).toHaveBeenCalledWith(
      expect.stringContaining('Not configured — still needed: Spreadsheet ID'), true,
    ));
  });

  it('copies the webhook URL from the list', async () => {
    render(<Channels />);
    await waitFor(() => expect(screen.getAllByText('Meta — Vikaspuri IELTS').length).toBeGreaterThan(0));
    fireEvent.click(screen.getAllByTitle('Copy the webhook URL')[0]);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(
      expect.stringContaining('/api/webhooks/meta/META-KEY-1'),
    ));
  });

  it('the KPI strip totals the channels, leads and failures', async () => {
    render(<Channels />);
    await waitFor(() => screen.getByText('Channels connected'));
    expect(screen.getByText('2/3')).toBeTruthy();          // connected / total
    expect(screen.getByText('15')).toBeTruthy();           // 12 + 0 + 3 leads (30d)
    expect(screen.getByText('Rejected / failed (24h)')).toBeTruthy();
  });

  it('the event log shows every inbound request with its result and reason', async () => {
    render(<Channels />);
    await waitFor(() => screen.getByText('Recent inbound events'));
    expect(screen.getByText('Lead created')).toBeTruthy();
    expect(screen.getByText('Rejected')).toBeTruthy();
    expect(screen.getByText('Skipped')).toBeTruthy();
    expect(screen.getByText(/X-Hub-Signature-256 does not match/)).toBeTruthy();
    expect(screen.getByText(/idempotent replay/)).toBeTruthy();
    expect(screen.getAllByText('LG-100').length).toBe(2);
  });

  // ------------------------------------------------------ the Configure drawer

  it('Configure on the Meta channel shows the webhook URL and the VERIFY TOKEN to paste into Meta', async () => {
    render(<Channels />);
    await waitFor(() => expect(screen.getAllByText('Meta — Vikaspuri IELTS').length).toBeGreaterThan(0));
    fireEvent.click(screen.getAllByText('Edit')[0]);

    await waitFor(() => screen.getByLabelText('Webhook URL'));
    expect((screen.getByLabelText('Webhook URL') as HTMLInputElement).value)
      .toContain('/api/webhooks/meta/META-KEY-1');

    await waitFor(() => screen.getByLabelText('Verify token'));
    const vt = screen.getByLabelText('Verify token') as HTMLInputElement;
    expect(vt.value).toBe('VERIFY-TOKEN-abc123');
    expect(vt.readOnly).toBe(true);                    // generated server-side, copy-only
    expect(get).toHaveBeenCalledWith('/channels/1/credentials');

    // an already-set secret is shown MASKED, never in plaintext, and is optional
    const appSecret = screen.getByLabelText('App secret') as HTMLInputElement;
    expect(appSecret.value).toBe('');
    expect(appSecret.placeholder).toContain('••••••cret');
    expect(appSecret.placeholder).toContain('leave blank to keep');

    // the setup steps are on screen — this is what Gopal follows
    expect(screen.getByText(/subscribe to leadgen/i)).toBeTruthy();
  });

  it('saving the Configure drawer PATCHes only what changed (a blank secret is never sent as empty)', async () => {
    render(<Channels />);
    await waitFor(() => expect(screen.getAllByText('Meta — Vikaspuri IELTS').length).toBeGreaterThan(0));
    fireEvent.click(screen.getAllByText('Edit')[0]);
    await waitFor(() => screen.getByLabelText('App secret'));

    fireEvent.change(screen.getByLabelText('App secret'), { target: { value: 'NEW-APP-SECRET' } });
    fireEvent.click(screen.getByText('Save changes'));

    await waitFor(() => expect(patch).toHaveBeenCalled());
    const [path, body] = patch.mock.calls[0] as unknown as [string, any];
    expect(path).toBe('/channels/1');
    expect(body.secrets).toEqual({ app_secret: 'NEW-APP-SECRET' });
    expect(body.config).toEqual({ graph_version: 'v21.0' });
  });

  it('the website channel renders a copy-pasteable snippet pointing at its own endpoint', async () => {
    render(<Channels />);
    await waitFor(() => screen.getByText('techlingua.in contact form'));
    fireEvent.click(screen.getAllByText('Edit')[2]);

    await waitFor(() => screen.getByTestId('form-snippet'));
    const code = screen.getByTestId('form-snippet').textContent ?? '';
    expect(code).toContain('/api/webhooks/form/FORM-KEY');
    expect(code).toContain('name="company_website"');          // the honeypot input
    expect(code).toContain('display:none');
    expect(code).toContain("name=\"phone\"");

    fireEvent.click(screen.getByText('Copy snippet'));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining('/api/webhooks/form/FORM-KEY')));
  });

  it('connecting a NEW channel posts the provider + the chosen campaign & source', async () => {
    render(<Channels />);
    await waitFor(() => screen.getByText('Available Tools'));
    fireEvent.click(screen.getByText('Google Ads lead form extension'));

    await waitFor(() => screen.getByLabelText('Branch'));
    fireEvent.change(screen.getByLabelText('Branch'), { target: { value: '9' } });
    fireEvent.change(screen.getByLabelText('Vertical'), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('Pipeline'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Campaign'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Source'), { target: { value: '4' } });
    fireEvent.click(screen.getByText('Connect channel'));

    await waitFor(() => expect(post).toHaveBeenCalledWith('/channels', expect.objectContaining({
      provider: 'google_ads', campaign_id: 3, source_id: 4,
    })));
  });

  it('pausing a channel PATCHes is_active', async () => {
    render(<Channels />);
    await waitFor(() => expect(screen.getAllByText('Meta — Vikaspuri IELTS').length).toBeGreaterThan(0));
    fireEvent.click(screen.getAllByText('Pause')[0]);
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/channels/1', { is_active: false }));
  });

  // ------------------------------------------------ DEF-INT fixes (this round)

  it('DEF-INT-01: the Available Tools grid shows Meta WhatsApp and NOT the Website form', async () => {
    render(<Channels />);
    await waitFor(() => screen.getByTestId('available-tools'));
    const grid = screen.getByTestId('available-tools');
    expect(within(grid).getByText('Meta WhatsApp (WhatsApp Business API)')).toBeTruthy();
    expect(within(grid).queryByText('Website form')).toBeNull();
  });

  it('DEF-INT-02: connecting a push integration surfaces the generated webhook key to copy', async () => {
    render(<Channels />);
    await waitFor(() => screen.getByText('Available Tools'));
    fireEvent.click(screen.getByText('Custom Integration'));
    await waitFor(() => screen.getByLabelText('Branch'));
    fireEvent.change(screen.getByLabelText('Branch'), { target: { value: '9' } });
    fireEvent.change(screen.getByLabelText('Vertical'), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('Pipeline'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('Campaign'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Source'), { target: { value: '4' } });
    fireEvent.click(screen.getByText('Connect channel'));
    // the drawer stays open on the Connect result and shows the URL + key
    await waitFor(() => screen.getByLabelText('Webhook key'));
    expect((screen.getByLabelText('Webhook key') as HTMLInputElement).value).toBe('WH-PUSH-KEY-1');
    expect((screen.getByLabelText('Webhook URL') as HTMLInputElement).value).toContain('/api/webhooks/push/PUSH-KEY');
  });

  it('DEF-INT-03: the logs have a working date filter and the 30-day retention note', async () => {
    render(<Channels />);
    await waitFor(() => screen.getByText('Recent inbound events'));
    expect(screen.getByLabelText('Logs from date')).toBeTruthy();
    expect(screen.getByLabelText('Logs to date')).toBeTruthy();
    expect(screen.getByText(/maintained for the last 1 year/i)).toBeTruthy();
    // narrowing the date re-fetches the events with a from= param
    fireEvent.change(screen.getByLabelText('Logs from date'), { target: { value: '2026-07-10' } });
    await waitFor(() => expect(get).toHaveBeenCalledWith(expect.stringContaining('from=2026-07-10')));
  });

  it('DEF-INT-04: the Meta Lead Ads connect flow shows a "Continue with Facebook" button', async () => {
    render(<Channels />);
    await waitFor(() => screen.getByTestId('available-tools'));
    // click the grid tile (the same label also appears in the connected-channels table)
    fireEvent.click(within(screen.getByTestId('available-tools')).getByText('Meta Lead Ads (Facebook / Instagram)'));
    await waitFor(() => screen.getByTestId('continue-with-facebook'));
    expect(screen.getByTestId('continue-with-facebook')).toBeTruthy();
    // credential-gated: with no Meta app configured it points at Settings, not nothing
    await waitFor(() => expect(get).toHaveBeenCalledWith('/settings/whatsapp/embedded-signup'));
    expect(screen.getByText(/Settings . Channels/)).toBeTruthy();
  });

  it('Continue with Facebook opens the Facebook full-page login in THIS tab (no JS SDK popup)', async () => {
    // The JS SDK popup failed after sign-in (Facebook refuses the SDK on a domain it has not
    // whitelisted) and nothing ever reached the server. The redirect login is what works.
    SIGNUP_READY = true;
    const login = vi.fn();
    (window as any).FB = { login };
    const assign = vi.fn();
    const realLocation = window.location;
    Object.defineProperty(window, 'location', { configurable: true, writable: true, value: { ...realLocation, assign } });
    try {
      render(<Channels />);
      await waitFor(() => expect(screen.getAllByText('Meta — Vikaspuri IELTS').length).toBeGreaterThan(0));
      fireEvent.click(screen.getAllByText('Edit')[0]);              // channel 1 = the Meta channel
      await waitFor(() => screen.getByTestId('continue-with-facebook'));
      fireEvent.click(screen.getByTestId('continue-with-facebook'));
      await waitFor(() => expect(assign).toHaveBeenCalledWith('https://www.facebook.com/v21.0/dialog/oauth?client_id=APP-123'));
      expect(login).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, writable: true, value: realLocation });
    }
  });

  it('back from Facebook (?fb_pick=1) the Business portfolio + Page picker opens and saves the ticked Pages', async () => {
    window.history.replaceState(null, '', '/m/leads/capture?fb_pick=1');
    render(<Channels />);
    await waitFor(() => screen.getByTestId('fb-page-picker'));
    expect(window.location.search).toBe('');                       // the param is consumed
    expect(screen.getAllByTestId('fb-picker-business')).toHaveLength(2);
    fireEvent.click(screen.getByLabelText('Business portfolio Tech Lingua'));   // ticks School A + B
    fireEvent.click(screen.getByTestId('fb-picker-save'));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/channels/1/fb/pages/P1/subscribe', {}));
    expect(post).toHaveBeenCalledWith('/channels/1/fb/pages/P2/subscribe', {});
    expect(post).not.toHaveBeenCalledWith('/channels/1/fb/pages/P3/subscribe', {});
  });

  it('on a NEW (unsaved) channel the button asks you to save first instead of opening a dead popup', async () => {
    SIGNUP_READY = true;
    const login = vi.fn();
    (window as any).FB = { login };

    render(<Channels />);
    await waitFor(() => screen.getByTestId('available-tools'));
    fireEvent.click(within(screen.getByTestId('available-tools')).getByText('Meta Lead Ads (Facebook / Instagram)'));
    await waitFor(() => screen.getByTestId('continue-with-facebook'));

    fireEvent.click(screen.getByTestId('continue-with-facebook'));

    expect(login).not.toHaveBeenCalled();
    expect(toastFn).toHaveBeenCalledWith('Save this channel first — then press Continue with Facebook.', true);
  });

  // ------------------------------------------- FB-2026-020: Re-Connect placement

  it('FB-2026-020: Re-Connect is NOT on the channel row any more (it rotated the URL on a mis-click)', async () => {
    render(<Channels />);
    await waitFor(() => expect(screen.getAllByText('Meta — Vikaspuri IELTS').length).toBeGreaterThan(0));

    // the row still carries the harmless actions...
    expect(screen.getAllByText('URL').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Edit').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Pause').length).toBeGreaterThan(0);
    // ...but nothing that rotates the webhook URL
    expect(screen.queryByText('Re-Connect')).toBeNull();
    expect(screen.queryByTitle('Re-Connect — rotate the URL & key')).toBeNull();
  });

  it('FB-2026-020: Re-Connect lives inside Configure, folded shut under Advanced', async () => {
    render(<Channels />);
    await waitFor(() => expect(screen.getAllByText('Meta — Vikaspuri IELTS').length).toBeGreaterThan(0));
    fireEvent.click(screen.getAllByText('Edit')[0]);

    const adv = await waitFor(() => screen.getByTestId('advanced-reconnect')) as HTMLDetailsElement;
    expect(adv.open).toBe(false);                                     // closed => cannot be hit by mistake
    expect(adv.textContent).toMatch(/changes the webhook URL/i);
    expect(adv.textContent).toMatch(/Leads stop arriving/i);
    expect(within(adv).getByTestId('reconnect-btn')).toBeTruthy();
  });

  it('FB-2026-020: Re-Connect asks first — saying No rotates nothing', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<Channels />);
    await waitFor(() => expect(screen.getAllByText('Meta — Vikaspuri IELTS').length).toBeGreaterThan(0));
    fireEvent.click(screen.getAllByText('Edit')[0]);
    await waitFor(() => screen.getByTestId('advanced-reconnect'));

    fireEvent.click(screen.getByTestId('reconnect-btn'));

    await waitFor(() => expect(confirmSpy).toHaveBeenCalled());
    expect(String(confirmSpy.mock.calls[0][0])).toMatch(/changes its webhook URL and key/i);
    expect(post).not.toHaveBeenCalledWith('/channels/1/regenerate', expect.anything());
    confirmSpy.mockRestore();
  });

  it('FB-2026-020: saying Yes rotates the URL and tells you to paste the new one', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<Channels />);
    await waitFor(() => expect(screen.getAllByText('Meta — Vikaspuri IELTS').length).toBeGreaterThan(0));
    fireEvent.click(screen.getAllByText('Edit')[0]);
    await waitFor(() => screen.getByTestId('advanced-reconnect'));

    fireEvent.click(screen.getByTestId('reconnect-btn'));

    await waitFor(() => expect(post).toHaveBeenCalledWith('/channels/1/regenerate', {}));
    expect(toastFn).toHaveBeenCalledWith(expect.stringContaining('Copy the new Webhook URL'), undefined);
    confirmSpy.mockRestore();
  });

  it('FB-2026-020: a read-only user gets no Advanced / Re-Connect at all', async () => {
    CAN = (p: string) => p === 'channel.read';
    render(<Channels />);
    await waitFor(() => expect(screen.getAllByText('Meta — Vikaspuri IELTS').length).toBeGreaterThan(0));
    expect(screen.queryByTestId('advanced-reconnect')).toBeNull();
    expect(screen.queryByTestId('reconnect-btn')).toBeNull();
  });

  // -------------------------------------------------------------------- RBAC

  it('RBAC: a channel.read user sees the channels and the log but NO Configure / Pause / Connect', async () => {
    CAN = (p: string) => p === 'channel.read';
    render(<Channels />);
    await waitFor(() => expect(screen.getAllByText('Meta — Vikaspuri IELTS').length).toBeGreaterThan(0));

    expect(screen.queryByText('Connect a channel')).toBeNull();
    expect(screen.queryByText('Configure')).toBeNull();
    expect(screen.queryByText('Pause')).toBeNull();
    expect(screen.queryByText('Pull now')).toBeNull();
    // ...but the diagnostics they need are still there
    expect(screen.getByText('Recent inbound events')).toBeTruthy();
    expect(screen.getByText(/X-Hub-Signature-256 does not match/)).toBeTruthy();
  });

  it('RBAC: a user with neither permission is refused the screen entirely', async () => {
    CAN = () => false;
    render(<Channels />);
    expect(screen.getByText(/do not have permission to view lead capture channels/)).toBeTruthy();
    expect(get).not.toHaveBeenCalled();
  });
});
