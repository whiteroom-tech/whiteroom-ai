// @vitest-environment happy-dom
// Settings and Fleet key in the collapsed view (collapsed-view spec Rev 1, §2):
// Plan stays open; every other Settings section is a closed row with its value
// in one line, opening on its own only for something to act on inside (no alert
// channel, an audit gap or stale check, an email change pending, a deletion
// scheduled), and a link to its #id opens it. Fleet key: only Gateway signing keys is a row.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), usePathname: () => '/settings' }));
vi.mock('@/lib/account', () => ({
  getAccountClosing: vi.fn(), cancelAccountDeletion: vi.fn(), deleteAccount: vi.fn(),
  cancelEmailChange: vi.fn(), requestEmailChange: vi.fn(), signOutEverywhere: vi.fn(), unlinkProvider: vi.fn(), updateProfile: vi.fn(),
}));
vi.mock('@/auth', () => ({ auth: async () => null, signIn: vi.fn(), signOut: vi.fn(), handlers: {} }));
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null }) }));
vi.mock('@/lib/billing', () => ({ openBillingPortal: vi.fn(), startCheckout: vi.fn() }));
vi.mock('@/lib/plan-savings', () => ({ getMonthSavings: vi.fn(async () => null) }));
vi.mock('@/hooks/useFleetAuth', () => ({ FleetAuthProvider: ({ children }: { children: React.ReactNode }) => children, useFleetAuth: () => ({ status: 'authenticated', fleetId: 'f' }) }));
vi.mock('@/hooks/useViewerZone', () => ({ useViewerZone: () => 'UTC', useSavedViewerZone: () => null }));
const client = vi.hoisted(() => ({
  auditIntegrity: vi.fn(), verifyAudit: vi.fn(), dataSettingsGet: vi.fn(), dataSettingsSet: vi.fn(), compressionPreview: vi.fn(), compressionModeSet: vi.fn(),
  alertsGet: vi.fn(), alertsTest: vi.fn(), alertsSetSlack: vi.fn(), alertsSetHealth: vi.fn(), gatewayKeysGet: vi.fn(), gatewayKeyAdd: vi.fn(), gatewayKeyRevoke: vi.fn(),
}));
vi.mock('@/lib/whiteroom/client', async (orig) => ({ ...(await orig<object>()), ...client }));
const reviewers = vi.hoisted(() => ({ reviewersView: vi.fn(), fleetsIReview: vi.fn(), dropReviewer: vi.fn(), addReviewer: vi.fn() }));
vi.mock('@/lib/reviewer-actions', () => reviewers);
vi.mock('@/components/AppShell', () => ({ AppShell: ({ children }: { children: React.ReactNode }) => children }));

const { SettingsView } = await import('@/app/settings/settings-view');
const { attentionTokens } = await import('@/hooks/useRowOpen');
const { limitsFor } = await import('@/lib/plans');
const { AlertsSection, alertsLine } = await import('@/components/settings/AlertsSection');
const { AuditIntegritySection, auditCheckStale } = await import('@/components/settings/AuditIntegritySection');
const { DataPrivacySection, dataPrivacyLine } = await import('@/components/settings/DataPrivacySection');
const { SmallerHandoversSection, smallerContextLine } = await import('@/components/settings/SmallerHandoversSection');
const { ReviewersSection, reviewersLine } = await import('@/components/settings/ReviewersSection');
const { GatewayKeysCard, gatewayKeysNote } = await import('@/app/fleet-key/gateway-keys');

type Samples = NonNullable<Parameters<typeof SettingsView>[0]['samples']>;
type Account = Parameters<typeof SettingsView>[0]['account'];
const DAY = 86_400_000;
const ACCOUNT: Account = {
  id: 'u', email: 'a@example.test', name: 'A', image: null, timezone: 'UTC', emailVerified: true,
  methods: [{ id: 'm1', provider: 'google', accountRef: '1', canUnlink: false }], pendingEmailChange: null, fleetCount: 1,
};
const audit = (over: Partial<Samples['audit'] & object> = {}): NonNullable<Samples['audit']> => ({
  fleetId: 'f', mode: 'sequenced', headSeq: 20, verifiedThroughSeq: 20, verifiedAt: new Date().toISOString(),
  prunedBeforeTracking: false, legacyEvents: 0, gaps: { count: 0, recent: [] }, anchoring: { enabled: false }, ...over,
});
const CALM: Samples = {
  data: { handover_persistence: true, content_capture: true, personal_data: 'keep', handover_max_age_hours: 72, handover_carry_forward_effective: 'same_run' },
  smaller: { compression_mode: 'dry_run', days: 14, cleared: [], items: {} },
  alerts: { slack: { ending: 'x9Qa' }, teams: null, health: { frequency: 'daily', tz: 'UTC' } },
  audit: audit(),
};

async function mount(opts: { samples?: Partial<Samples>; account?: Partial<Account>; closing?: Parameters<typeof SettingsView>[0]['closing'] } = {}) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  await act(async () => {
    root.render(h(SettingsView, {
      account: { ...ACCOUNT, ...opts.account }, closing: opts.closing ?? null, billingResult: null, purchasablePlans: ['starter', 'pro'],
      entitlement: { plan: 'starter', planName: 'Individual', limits: limitsFor('starter'), subscription: null, trialEndsAt: new Date(Date.now() + 20 * DAY).toISOString(), onTrial: true, usage: { fleets: 1, agents: 2 } },
      samples: { ...CALM, ...opts.samples },
    }));
  });
  await act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });
  /** Each row's title and whether it's open. */
  const rows = () => Object.fromEntries([...el.querySelectorAll('button.wr-disc')].map((b) => [b.querySelector('span:nth-child(2)')!.textContent, b.getAttribute('aria-expanded') === 'true']));
  const note = (title: string) => [...el.querySelectorAll('button.wr-disc')].find((b) => b.querySelector('span:nth-child(2)')!.textContent === title)?.querySelector('.wr-disc__note')?.textContent;
  return { el, root, rows, note };
}

beforeEach(() => {
  document.body.innerHTML = '';
  window.history.replaceState(null, '', '/settings');
});

describe('Settings on a calm day', () => {
  it('keeps Plan open and every other section a closed row with its value', async () => {
    const m = await mount();
    expect(m.el.querySelector('#plan .wr-scard')).not.toBeNull();
    expect(m.el.textContent).toContain('Compare plans');
    expect(m.rows()).toEqual({
      Profile: false, 'Data and privacy': false, 'Smaller context': false, Alerts: false, 'Audit trail': false,
      'Email address': false, 'Sign-in methods': false, 'Active sessions': false, 'Delete account': false,
    });
    expect(m.note('Profile')).toBe('A · UTC');
    expect(m.note('Alerts')).toBe('Slack …x9Qa · Health check alerts daily');
    expect(m.note('Email address')).toBe('a@example.test · verified');
    expect(m.note('Sign-in methods')).toBe('Google');
    expect(m.note('Delete account')).toBe('Not scheduled');
    // Nothing is lost: a closed row's body stays in the page, hidden.
    expect(m.el.textContent).toContain('Sign out everywhere');
  });

  it('keeps each section a labelled h2 section, and Delete account its red card', async () => {
    const m = await mount();
    const titles = [...m.el.querySelectorAll('h2.wr-disc__h')].map((x) => x.textContent?.replace('›', '').trim());
    expect(titles[0]).toMatch(/^Profile/);
    expect(m.el.querySelector('h3.wr-disc__h')).toBeNull();
    // Each section is named by its title alone, not by the row's button (which also says its note).
    const profile = m.el.querySelector('section[aria-labelledby="settings-profile-name"]')!;
    expect(profile.querySelector('#settings-profile')).not.toBeNull();
    expect(m.el.querySelector('#settings-profile-name')!.textContent).toBe('Profile');
    expect(m.el.querySelector('#settings-profile-name')!.closest('button')!.id).toBe('settings-profile-title');
    expect(m.el.querySelector('#settings-delete-account')!.className).toMatch(/danger/);
  });

  it('Profile says when it holds unsaved changes', async () => {
    const m = await mount();
    const input = m.el.querySelector('#name') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => { setter.call(input, 'B'); input.dispatchEvent(new Event('input', { bubbles: true })); });
    expect(m.note('Profile')).toBe('A · UTC · unsaved changes');
  });

  it('a row opens and closes by hand', async () => {
    const m = await mount();
    const btn = [...m.el.querySelectorAll('button.wr-disc')].find((b) => b.textContent?.includes('Smaller context')) as HTMLButtonElement;
    await act(async () => { btn.click(); });
    expect(m.rows()['Smaller context']).toBe(true);
    await act(async () => { btn.click(); });
    expect(m.rows()['Smaller context']).toBe(false);
  });
});

describe('Settings: open when attention', () => {
  it('Alerts opens with no channel connected, and says so', async () => {
    const m = await mount({ samples: { alerts: { slack: null, teams: null } } });
    expect(m.rows().Alerts).toBe(true);
    expect(m.note('Alerts')).toBe('No channel connected');
  });

  it('Audit trail opens on a recorded gap', async () => {
    const m = await mount({ samples: { audit: audit({ gaps: { count: 1, recent: [] } }) } });
    expect(m.rows()['Audit trail']).toBe(true);
  });

  it('Audit trail opens when the last check is over a week old', async () => {
    const m = await mount({ samples: { audit: audit({ verifiedAt: new Date(Date.now() - 8 * DAY).toISOString() }) } });
    expect(m.rows()['Audit trail']).toBe(true);
  });

  it('Email address opens while a change waits on confirmation', async () => {
    const m = await mount({ account: { pendingEmailChange: { newEmail: 'b@example.test', expiresAt: new Date(Date.now() + DAY).toISOString() } } });
    expect(m.rows()['Email address']).toBe(true);
    expect(m.note('Email address')).toBe('Change to b@example.test waiting on confirmation');
  });

  it('Delete account opens while a deletion is scheduled', async () => {
    const m = await mount({ closing: { reason: 'deleted', closesAt: new Date(Date.now() + 3 * DAY).toISOString() } });
    expect(m.rows()['Delete account']).toBe(true);
    expect(m.note('Delete account')).toBe('Deletion scheduled');
  });
});

describe('Settings: a link opens the row it targets', () => {
  it.each([
    ['#alerts', 'Alerts'], ['#audit-integrity', 'Audit trail'], ['#delete-account', 'Delete account'],
    ['#settings-profile', 'Profile'], ['#data-privacy', 'Data and privacy'], ['#smaller-context', 'Smaller context'],
    ['#settings-email-address', 'Email address'], ['#settings-email-address', 'Sign-in methods'],
  ])('arriving on %s opens %s', async (hash, title) => {
    window.history.replaceState(null, '', `/settings${hash}`);
    const m = await mount();
    expect(m.rows()[title]).toBe(true);
  });

  it('a jump link on the page opens its row, even when the address already has that #id', async () => {
    window.history.replaceState(null, '', '/settings#delete-account');
    const m = await mount();
    const toggle = [...m.el.querySelectorAll('button.wr-disc')].find((b) => b.textContent?.includes('Delete account')) as HTMLButtonElement;
    await act(async () => { toggle.click(); });
    expect(m.rows()['Delete account']).toBe(false);
    const link = [...m.el.querySelectorAll('nav a')].find((a) => a.textContent === 'Delete account') as HTMLAnchorElement;
    await act(async () => { link.click(); });
    expect(m.rows()['Delete account']).toBe(true);
    // A click meant for another tab leaves the row as it is.
    const smaller = [...m.el.querySelectorAll('nav a')].find((a) => a.textContent === 'Smaller context') as HTMLAnchorElement;
    // A browser opens a cmd-click in a new tab; jsdom would follow the #link here and fire hashchange late, so stop that after the page's own listener has seen the click.
    document.addEventListener('click', (e) => e.preventDefault(), { once: true });
    await act(async () => { smaller.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true })); });
    expect(m.rows()['Smaller context']).toBe(false);
    const audit = [...m.el.querySelectorAll('nav a')].find((a) => a.textContent === 'Audit trail') as HTMLAnchorElement;
    await act(async () => { audit.click(); });
    expect(m.rows()['Audit trail']).toBe(true);
  });
});

describe('attention causes', () => {
  it('names each cause that is not calm by its place, so a second failure is a new cause', () => {
    expect(attentionTokens(false)).toEqual([]);
    expect(attentionTokens([0, false, null])).toEqual([]);
    expect(attentionTokens([2, true])).toEqual(['0:2', '1:true']);
    expect(attentionTokens(1)).not.toEqual(attentionTokens(2));
  });
});

describe('row lines', () => {
  it('say each value in one line', () => {
    expect(alertsLine({ slack: { ending: 'aaaa' }, teams: { ending: 'bbbb' }, health: { frequency: 'live', tz: 'UTC' } })).toBe('Slack …aaaa · Teams …bbbb · Health check alerts as they happen');
    expect(dataPrivacyLine({ handover_persistence: false, content_capture: false, personal_data: 'exclude', handover_max_age_hours: null } as never)).toBe('Progress not saved · Live feed off · Personal details removed');
    expect(smallerContextLine({ compression_mode: 'on', days: 14, cleared: ['C1'], items: {} })).toBe('On · 1 change applies');
    expect(smallerContextLine({ compression_mode: 'off', days: 14, cleared: [], items: {} })).toBe('Off');
    expect(reviewersLine(2, false, 1)).toBe('2 reviewers · You review 1 fleet');
    expect(reviewersLine(0, false, 0)).toBe('No reviewers yet');
    // Never checked is a new fleet's first hour (the engine checks hourly): not stale, so a new account stays calm.
    expect(auditCheckStale(audit({ verifiedAt: null }))).toBe(false);
    expect(auditCheckStale(audit({ verifiedAt: new Date(Date.now() - 6 * DAY).toISOString() }))).toBe(false);
    expect(auditCheckStale(audit({ verifiedAt: new Date(Date.now() - 8 * DAY).toISOString() }))).toBe(true);
  });
});

describe('Fleet key: Gateway signing keys is a closed row', () => {
  const NOW = Date.parse('2026-11-25T12:00:00Z');
  it('says how many keys and when one was last used, or None', () => {
    expect(gatewayKeysNote([], false, NOW)).toBe('None');
    expect(gatewayKeysNote(null, false, NOW)).toBe('Loading…');
    expect(gatewayKeysNote([], true, NOW)).toBe('Couldn’t load');
    expect(gatewayKeysNote([
      { kid: 'a', addedAt: '2026-11-20T00:00:00Z', lastUsedAt: '2026-11-25T11:58:00Z' },
      { kid: 'b', addedAt: '2026-11-25T00:00:00Z', lastUsedAt: null },
    ], false, NOW)).toBe('2 keys · last used 2 min ago');
    expect(gatewayKeysNote([{ kid: 'b', addedAt: '2026-11-25T00:00:00Z', lastUsedAt: null }], false, NOW)).toBe('1 key · never used');
  });

  it('starts closed and opens on #gateway-keys', async () => {
    for (const [path, open] of [['/fleet-key', 'false'], ['/fleet-key#gateway-keys', 'true']] as const) {
      document.body.innerHTML = '';
      window.history.replaceState(null, '', path);
      const el = document.createElement('div');
      document.body.appendChild(el);
      const root = createRoot(el);
      await act(async () => { root.render(h(GatewayKeysCard, { fleetId: 'f', preview: [] })); });
      expect(el.querySelector('#gateway-keys button.wr-disc')?.getAttribute('aria-expanded')).toBe(open);
      expect(el.querySelector('#gateway-keys')?.textContent).toContain('None');
      await act(async () => { root.unmount(); });
    }
  });
});

describe('a failure inside a closed row opens it, each time', () => {
  const settle = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
  const buttons = (t: string) => [...document.querySelectorAll('button')].filter((b) => b.textContent?.trim() === t) as HTMLButtonElement[];
  const click = async (b: HTMLElement) => { await act(async () => { b.click(); }); };
  const type = async (field: HTMLTextAreaElement, v: string) => {
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    await act(async () => { set.call(field, v); field.dispatchEvent(new Event('input', { bubbles: true })); });
  };
  const choose = async (select: HTMLSelectElement, v: string) => {
    const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
    await act(async () => { set.call(select, v); select.dispatchEvent(new Event('change', { bubbles: true })); });
  };
  const DOWN = new Error('down');
  const KEY = { kid: '0000000000000a01', addedAt: '2026-11-20T00:00:00Z', lastUsedAt: null };
  const cases: Array<{ name: string; setup: () => void; node: () => React.ReactElement; fail: (el: HTMLElement) => Promise<void>; says: string }> = [
    {
      name: 'Data and privacy: a save',
      setup: () => { client.dataSettingsGet.mockResolvedValue({ handover_persistence: true, content_capture: false, personal_data: 'keep', handover_max_age_hours: 72 }); client.dataSettingsSet.mockRejectedValue(DOWN); },
      node: () => h(DataPrivacySection),
      fail: (el) => click(el.querySelector('[role=switch][aria-label="Live feed"]') as HTMLButtonElement),
      says: 'down',
    },
    {
      name: 'Smaller context: a save',
      setup: () => { client.compressionPreview.mockResolvedValue({ compression_mode: 'dry_run', days: 14, cleared: [], items: {} }); client.compressionModeSet.mockRejectedValue(DOWN); },
      node: () => h(SmallerHandoversSection),
      fail: (el) => click([...el.querySelectorAll('[role=radio]')].find((b) => b.textContent === 'Off') as HTMLButtonElement),
      says: 'down',
    },
    {
      name: 'Alerts: a test message',
      setup: () => { client.alertsGet.mockResolvedValue({ slack: { ending: 'x9Qa' }, teams: null }); client.alertsTest.mockRejectedValue(DOWN); },
      node: () => h(AlertsSection),
      fail: () => click(buttons('Send a test')[0]),
      says: 'down',
    },
    {
      name: 'Alerts: a health check alerts save',
      setup: () => { client.alertsGet.mockResolvedValue({ slack: { ending: 'x9Qa' }, teams: null, health: { frequency: 'daily', tz: 'UTC' } }); client.alertsSetHealth.mockRejectedValue(DOWN); },
      node: () => h(AlertsSection),
      fail: (el) => choose(el.querySelector('select') as HTMLSelectElement, 'weekly'),
      says: 'down',
    },
    {
      name: 'Reviewers: a removal',
      setup: () => {
        reviewers.reviewersView.mockResolvedValue({ ok: true, reviewers: [{ userId: 'r1', email: 'r@example.test', name: null, eligible: true }], candidates: [] });
        reviewers.fleetsIReview.mockResolvedValue({ ok: true, fleets: [], listed: 0, total: 0 });
        reviewers.dropReviewer.mockResolvedValue({ ok: false, error: 'Couldn’t remove them.' });
      },
      node: () => h(ReviewersSection),
      fail: () => click(buttons('Remove')[0]),
      says: 'Couldn’t remove them.',
    },
    {
      name: 'Gateway signing keys: an add',
      setup: () => { client.gatewayKeysGet.mockResolvedValue({ keys: [], max: 2 }); client.gatewayKeyAdd.mockRejectedValue(DOWN); },
      node: () => h(GatewayKeysCard, { fleetId: 'f' }),
      fail: async (el) => { await type(el.querySelector('#gateway-key-text') as HTMLTextAreaElement, 'PUBLIC-KEY-PLACEHOLDER'); await click(buttons('Add key')[0]); },
      says: 'The key wasn’t added',
    },
    {
      name: 'Gateway signing keys: a revoke',
      setup: () => { client.gatewayKeysGet.mockResolvedValue({ keys: [KEY], max: 2 }); client.gatewayKeyRevoke.mockRejectedValue(DOWN); },
      node: () => h(GatewayKeysCard, { fleetId: 'f' }),
      // The row's Revoke, then the dialog's (the last one on the page).
      fail: async () => { await click(buttons('Revoke')[0]); await click(buttons('Revoke').at(-1)!); },
      says: 'The key wasn’t revoked',
    },
    {
      name: 'Audit trail: a check',
      setup: () => { client.auditIntegrity.mockResolvedValue(audit()); client.verifyAudit.mockRejectedValue(DOWN); },
      node: () => h(AuditIntegritySection as (p: { row: boolean }) => React.ReactNode, { row: true }),
      fail: () => click(buttons('Run check now')[0]),
      says: 'The check didn’t run',
    },
  ];

  async function render(node: React.ReactElement) {
    const el = document.createElement('div');
    document.body.appendChild(el);
    const root = createRoot(el);
    await act(async () => { root.render(node); });
    await settle();
    const toggle = el.querySelector('button.wr-disc') as HTMLButtonElement;
    return { el, root, toggle, open: () => toggle.getAttribute('aria-expanded') === 'true' };
  }

  it.each(cases)('$name: fails, is closed, fails again', async ({ setup, node, fail, says }) => {
    setup();
    const r = await render(node());
    expect(r.open()).toBe(false);
    await fail(r.el);
    await settle();
    expect(r.el.textContent).toContain(says);
    expect(r.open()).toBe(true);
    // Closed by hand: it stays closed until the next failure, which opens it again.
    await click(r.toggle);
    await settle();
    expect(r.open()).toBe(false);
    await fail(r.el);
    await settle();
    expect(r.open()).toBe(true);
    await act(async () => { r.root.unmount(); });
  });

  it('Alerts: after a failed test, removing the last channel opens the row for "No channel connected"', async () => {
    client.alertsGet.mockResolvedValue({ slack: { ending: 'x9Qa' }, teams: null });
    client.alertsTest.mockRejectedValue(DOWN);
    client.alertsSetSlack.mockResolvedValue({ slack: null, teams: null });
    const r = await render(h(AlertsSection));
    await click(buttons('Send a test')[0]);
    await settle();
    await click(r.toggle);
    expect(r.open()).toBe(false);
    await click(buttons('Remove')[0]);
    await settle();
    expect(r.el.querySelector('.wr-disc__note')?.textContent).toBe('No channel connected');
    expect(r.open()).toBe(true);
    await act(async () => { r.root.unmount(); });
  });
});
