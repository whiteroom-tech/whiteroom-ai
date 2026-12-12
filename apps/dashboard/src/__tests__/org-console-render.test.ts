// @vitest-environment happy-dom
// The org console's shell and People and fleets tab, rendered (spec §3.1,
// §3.5, acceptance 8 and 9): everything on today's page is there on both
// hosts, every link stays on /organization, and a member sees only members
// and Leave.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => '/organization', useSearchParams: () => new URLSearchParams('') }));
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: { name: 'Pat' } } }) }));
vi.mock('@/lib/organization-actions', () => ({
  acceptOrgInvitation: vi.fn(), declineOrgInvitation: vi.fn(), inviteOrgMember: vi.fn(), leaveOrg: vi.fn(), removeOrgMember: vi.fn(), setOrgMemberRole: vi.fn(),
}));
vi.mock('@/components/AppShell', () => ({ AppShell: ({ children }: { children: React.ReactNode }) => h('div', { 'data-shell': 'app' }, children) }));
vi.mock('@/components/SidebarPreferences', () => ({ SidebarPreferences: () => h('div', { 'data-prefs': 'theme and text size' }) }));
vi.mock('@/components/AccountClosingBanner', () => ({ AccountClosingBanner: () => null }));

const { OrgConsoleView } = await import('@/app/organization/org-console-view');
type Mine = import('@/lib/organizations').MyOrganization;

const now = '2026-12-12T10:00:00Z';
const mineFor = (role: 'owner' | 'admin' | 'member'): Mine => ({
  membership: { orgId: 'o1', orgName: 'Acme', role },
  invitations: [],
  org: {
    id: 'o1', name: 'Acme', createdAt: now, usageWindowDays: role === 'member' ? null : 7,
    members: [
      { userId: 'u1', email: 'owner@acme.test', name: null, role: 'owner', status: 'active', invitedAt: now, acceptedAt: now, fleetCount: role === 'member' ? null : 1 },
      { userId: 'u2', email: 'ana@acme.test', name: null, role: 'member', status: 'active', invitedAt: now, acceptedAt: now, fleetCount: role === 'member' ? null : 1 },
    ],
    fleets: role === 'member' ? null : [
      { fleetId: 'fleet-claims', label: null, ownerUserId: 'u2', ownerEmail: 'ana@acme.test', exists: true, agentCount: 3, spend: { calls: 40, inputTokens: 1, outputTokens: 1, costMicros: 2_000_000 } },
    ],
    audit: role === 'member' ? null : [
      { id: '1', actorEmail: 'owner@acme.test', action: 'member.role', targetEmail: 'ana@acme.test', details: { to: 'admin' }, createdAt: now },
      { id: '2', actorEmail: 'owner@acme.test', action: 'member.invite', targetEmail: 'bo@acme.test', details: null, createdAt: now },
      { id: '3', actorEmail: 'ana@acme.test', action: 'invite.accept', targetEmail: null, details: null, createdAt: now },
    ],
  },
});

let root: Root | null = null;
let el: HTMLElement;
beforeEach(() => { el = document.createElement('div'); document.body.append(el); });
afterEach(() => { act(() => root?.unmount()); root = null; el.remove(); });

function render(props: Partial<Parameters<typeof OrgConsoleView>[0]> & { mine: Mine }) {
  act(() => {
    root = createRoot(el);
    root.render(h(OrgConsoleView, { viewerId: 'u1', consoleMode: false, tab: 'people', windowDays: 7, ...props }));
  });
}
const text = () => el.textContent ?? '';
const hrefs = () => [...el.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')!);

describe('org console, People and fleets', () => {
  for (const consoleMode of [false, true]) {
    it(`keeps today's page on the ${consoleMode ? 'console' : 'app'} host (§3.5)`, () => {
      render({ mine: mineFor('owner'), consoleMode });
      for (const s of ['Acme', 'Owner', 'Members', 'Fleets', 'Agent fleets', 'fleet-claims', 'ana@acme.test', 'Membership activity', 'Leave organization', 'Invite']) {
        expect(text()).toContain(s);
      }
      // The four tabs, as the console nav or a tab bar.
      for (const t of ['Overview', 'Controls', 'Risk and compliance', 'People and fleets']) expect(text()).toContain(t);
      if (consoleMode) expect(el.querySelector('nav[aria-label="Console"]')!.textContent).toContain('Risk and compliance');
      else expect(el.querySelector('nav[aria-label="Organization"]')!.querySelector('[aria-current="page"]')!.textContent).toBe('People and fleets');
      // Every link stays on this page or mail (acceptance 9): nothing to /api/fleet or a fleet page.
      expect(hrefs().every((u) => u.startsWith('/organization?') || u.startsWith('mailto:'))).toBe(true);
      expect(hrefs()).toContain('/organization?tab=overview&fleet=fleet-claims');
    });
  }

  it('says Membership activity covers membership only, and filters it', () => {
    render({ mine: mineFor('admin') });
    expect(text()).toContain('What agents did stays in each fleet’s own audit log');
    const chip = (label: string) => [...el.querySelectorAll('button')].find((b) => b.textContent === label)!;
    const activity = () => [...el.querySelectorAll('section')].find((x) => x.textContent?.includes('Membership activity'))!.textContent!;
    expect(activity()).toContain('bo@acme.test');
    act(() => chip('Role changes').click());
    expect(activity()).toContain('changed the role of');
    expect(activity()).not.toContain('bo@acme.test');
    act(() => chip('Joined and left').click());
    expect(activity()).toContain('accepted the invitation');
    expect(activity()).not.toContain('changed the role of');
  });

  it('shows a member the members list and Leave only, and no other tab', () => {
    render({ mine: mineFor('member') });
    expect(text()).toContain('Members');
    expect(text()).toContain('Leave organization');
    for (const s of ['Agent fleets', 'Membership activity', 'Overview', 'Controls', 'Invite']) expect(text()).not.toContain(s);
  });

  it('shows a pending invitation on People and fleets, not on the other tabs', () => {
    const mine = { ...mineFor('owner'), invitations: [{ orgId: 'o2', orgName: 'Globex', role: 'member' as const, invitedBy: 'x@globex.test', invitedAt: now }] };
    render({ mine });
    expect(text()).toContain("You're invited to join Globex");
    expect(text()).toContain('leave your current organization first');
    act(() => root?.unmount()); root = null;
    render({ mine, tab: 'risk' });
    expect(text()).not.toContain('Globex');
  });

  it('says usage is unavailable when the engine could not be reached', () => {
    const mine = mineFor('admin');
    mine.org = { ...mine.org!, usageWindowDays: null, fleets: [{ fleetId: 'fleet-claims', label: null, ownerUserId: 'u2', ownerEmail: 'ana@acme.test', exists: false }] };
    render({ mine });
    expect(text()).toContain('the engine could not be reached');
    expect(text()).toContain('Usage unavailable');
  });

  it('shows the other tabs as coming next', () => {
    render({ mine: mineFor('owner'), tab: 'controls' });
    expect(text()).toContain('Coming next');
    expect(text()).not.toContain('Agent fleets');
  });

  it('shows the not-in-an-organization panel instead of the tabs', () => {
    render({ mine: { membership: null, org: null, invitations: [] } });
    expect(text()).toContain("You're not part of an organization");
    expect(el.querySelector('nav[aria-label="Organization"]')).toBeNull();
  });
});

describe('org console, Overview', () => {
  const model = (provider: string, model: string, calls: number) => ({ provider, model, calls, costMicros: calls * 1000, maker: provider === 'openai' ? 'OpenAI' : 'Anthropic', servedFrom: provider === 'openai' ? 'OpenAI API' : 'Anthropic API', servedTag: 'fleet_setting' as const });
  const overview = (unavailable: string[] = [], extra: { truncated?: boolean; free?: boolean } = {}) => ({
    asOf: now, unavailable, fleet: null,
    register: [{ fleetId: 'fleet-claims', agentId: 'triage', status: 'in_use', riskRating: 'high' as const, decisionRole: null, lastTestedOn: null, evidenceCount: 0 }],
    fleets: unavailable.length ? [] : [{
      fleetId: 'fleet-claims', exists: true as const, truncated: !!extra.truncated, controls: [], agentKey: 'off' as const, packs: [],
      agents: [
        { agentId: 'triage', lastCallHour: '2026-12-12T09:00:00Z', models: [model('anthropic', 'claude-haiku-5-5', 30), model('openai', 'gpt-5.4', 10)] },
        { agentId: 'idle-bot', lastCallHour: null, models: [] },
        ...(extra.free ? [
          { agentId: 'local-llm', lastCallHour: '2026-12-12T08:00:00Z', models: [{ ...model('bedrock', 'llama-4', 20), maker: 'Open source', costMicros: 0 }] },
          { agentId: 'cached', lastCallHour: '2026-12-12T08:00:00Z', models: [{ ...model('anthropic', 'claude-haiku-5-5', 20), costMicros: 0 }] },
        ] : []),
      ],
    }],
  });

  it('shows totals, the map, every agent including idle ones, and the register risk (acceptance 2, 7)', () => {
    render({ mine: mineFor('owner'), tab: 'overview', overview: overview() });
    for (const s of ['Agents', 'Model providers', 'Where it runs', '2 not told', 'high-risk agent', 'Where they run, and which models they call', 'All agents', 'triage', 'idle-bot', 'No calls', 'Recent membership activity']) {
      expect(text()).toContain(s);
    }
    expect(text()).not.toContain('Coming next');
  });

  it('links an agent to its fleet only for the fleet\'s owner (acceptance 9)', () => {
    render({ mine: mineFor('owner'), tab: 'overview', overview: overview() });
    const row = [...el.querySelectorAll('[role="row"]')].find((r) => r.textContent?.includes('triage'))! as HTMLElement;
    act(() => row.click());
    // u1 doesn't own fleet-claims (u2 does): the panel names the owner instead of a link.
    expect(text()).toContain('Its owner, ana@acme.test, changes it in their fleet.');
    expect(hrefs().some((u) => u.includes('/agents/'))).toBe(false);
    act(() => root?.unmount()); root = null;
    // u2 owns it, but another fleet is open in this browser: /agents/triage would show that one.
    const openTriage = () => act(() => ([...el.querySelectorAll('[role="row"]')].find((r) => r.textContent?.includes('triage')) as HTMLElement).click());
    localStorage.setItem('wr_fleet', 'fleet-other');
    render({ mine: mineFor('owner'), tab: 'overview', overview: overview(), viewerId: 'u2' });
    openTriage();
    expect(text()).toContain("It's in your fleet fleet-claims. Switch to that fleet to open it.");
    expect(hrefs().some((u) => u.includes('/agents/'))).toBe(false);
    act(() => root?.unmount()); root = null;
    localStorage.setItem('wr_fleet', 'fleet-claims');
    render({ mine: mineFor('owner'), tab: 'overview', overview: overview(), viewerId: 'u2' });
    openTriage();
    expect(hrefs()).toContain('/agents/triage');
    // On the console host this browser's open fleet isn't visible (another site's storage): no link, say where.
    act(() => root?.unmount()); root = null;
    render({ mine: mineFor('owner'), tab: 'overview', overview: overview(), viewerId: 'u2', consoleMode: true });
    openTriage();
    expect(text()).toContain("It's in your fleet fleet-claims. Open it in the WhiteRoom app with that fleet selected.");
    expect(hrefs().some((u) => u.includes('/agents/'))).toBe(false);
    localStorage.removeItem('wr_fleet');
  });

  const btn = (match: (b: HTMLButtonElement) => boolean) => [...el.querySelectorAll('button')].find(match)!;
  const radio = (group: string, label: string) => [...el.querySelectorAll(`[role="radiogroup"][aria-label="${group}"] [role="radio"]`)].find((b) => b.textContent === label) as HTMLElement;

  it('traces a picked provider in the side panel, and the table follows', () => {
    render({ mine: mineFor('owner'), tab: 'overview', overview: overview() });
    act(() => btn((b) => (b.getAttribute('aria-label') ?? '').startsWith('OpenAI,')).click());
    const panel = el.querySelector('.wr-org-detail')!.textContent!;
    for (const s of ['Model provider', 'OpenAI', 'Seen on calls through WhiteRoom', '1agent', 'By model', 'gpt-5.4']) expect(panel).toContain(s);
    expect(text()).toContain('Agents: OpenAI');
    // Changing what sizes the map drops the pick: it may have no weight under the new metric.
    act(() => radio('Size the map by', 'Spend').click());
    expect(text()).not.toContain('Agents: OpenAI');
    act(() => btn((b) => (b.getAttribute('aria-label') ?? '').startsWith('OpenAI,')).click());
    act(() => btn((b) => b.textContent === 'Clear selection').click());
    expect(el.querySelector('.wr-org-detail')!.textContent).toContain('Pick something to trace');
  });

  it('splits by fleet and by provider, each agent weighing 1 across its models', () => {
    render({ mine: mineFor('owner'), tab: 'overview', overview: overview() });
    act(() => radio('View', 'Providers').click());
    const rows = () => [...el.querySelectorAll('.wr-org-row')].map((r) => r.textContent!);
    // triage: 30 of 40 calls on Anthropic, 10 on OpenAI.
    expect(rows().find((r) => r.startsWith('Anthropic'))).toContain('75%');
    expect(rows().find((r) => r.startsWith('OpenAI'))).toContain('25%');
    act(() => radio('Size the map by', 'Spend').click());
    expect(rows().find((r) => r.startsWith('Anthropic'))).toContain('75%');
    act(() => radio('View', 'Fleets').click());
    expect(rows()[0]).toContain('fleet-claims');
    expect(rows()[0]).toContain('$0.04');
    act(() => btn((b) => b.classList.contains('wr-org-row')).click());
    // A fleet row opens the map for that fleet.
    expect(radio('View', 'Map').getAttribute('aria-checked')).toBe('true');
    expect(btn((b) => b.classList.contains('wr-org-chip') && b.textContent!.startsWith('fleet-claims')).getAttribute('aria-pressed')).toBe('true');
  });

  it('says when a fleet is capped, and filters to inferred agents', () => {
    render({ mine: mineFor('owner'), tab: 'overview', overview: overview([], { truncated: true, free: true }) });
    expect(text()).toContain('has more agents than this page lists');
    act(() => btn((b) => b.classList.contains('wr-org-chip') && b.textContent === 'Inferred').click());
    const names = [...el.querySelectorAll('#org-agents [role="row"]')].map((r) => r.textContent!).filter((t) => !t.startsWith('Agent'));
    expect(names).toHaveLength(1);
    expect(names[0]).toContain('local-llm');
  });

  it('keeps a pick\'s facts whatever sizes the map', () => {
    render({ mine: mineFor('owner'), tab: 'overview', overview: overview([], { free: true }) });
    act(() => radio('Size the map by', 'Spend').click());
    act(() => btn((b) => (b.getAttribute('aria-label') ?? '').startsWith('Anthropic,')).click());
    // cached's calls cost nothing, so the Spend map leaves it out; the pick still counts it.
    const panel = el.querySelector('.wr-org-detail')!.textContent!;
    expect(panel).toContain('2agents');
    expect(panel).toContain('50calls');
  });

  it('keeps recent membership activity as one closed row that points to People', () => {
    render({ mine: mineFor('owner'), tab: 'overview', overview: overview() });
    const row = el.querySelector('details')!;
    expect(row.open).toBe(false);
    expect(row.querySelector('summary')!.textContent).toContain('owner@acme.test');
    expect([...row.querySelectorAll('a')].map((x) => x.getAttribute('href'))).toEqual(['/organization?tab=people']);
  });

  it('says when a fleet is not available right now (acceptance 5)', () => {
    render({ mine: mineFor('admin'), tab: 'overview', overview: overview(['fleet-claims']) });
    expect(text()).toContain('1 fleet is not available right now');
    // Not counted, not drawn as an empty fleet.
    expect(text()).toContain('0 agents in 0 fleets');
    expect(btn((b) => b.classList.contains('wr-org-chip') && b.textContent!.startsWith('fleet-claims')).textContent).toContain('not available');
    act(() => radio('View', 'Fleets').click());
    expect(el.querySelector('.wr-org-row')!.textContent).toContain('Not available right now');
  });
});

