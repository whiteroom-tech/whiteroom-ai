// @vitest-environment happy-dom
// Org baseline rules, the fleet owner's side (spec Rev 2, §3.3, §3.5; B-P4):
// org rules locked on Controls with an Org tag and a lock, opened read only;
// the "which cap applies" note; suggestions acting on the fleet's own rules;
// history naming the org admin; the one-time notice; the invite wording; and
// with WR_ORG_BASELINE off, the page as before.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { GovernanceHistoryEntry, GovernanceRule } from '@/lib/whiteroom/types';
import type { ControlActor } from '@/lib/control-actors';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import './support/dialog';

const m = vi.hoisted(() => ({
  view: { on: true, orgName: 'Northwind Mutual', admins: ['admin1'] } as { on: boolean; orgName: string | null; admins: string[] },
  rules: [] as GovernanceRule[],
  history: [] as GovernanceHistoryEntry[],
  actors: [] as ControlActor[],
  update: vi.fn(),
  remove: vi.fn(),
  create: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/controls',
}));
vi.mock('next/link', () => ({ default: ({ href, children, ...p }: { href: string; children: React.ReactNode }) => h('a', { href, ...p }, children) }));
vi.mock('@/auth', () => ({ auth: async () => null }));
vi.mock('@/lib/organization-actions', () => ({ acceptOrgInvitation: vi.fn(), declineOrgInvitation: vi.fn() }));
vi.mock('@/hooks/useFleetAuth', () => ({ useFleetAuth: () => ({ status: 'authenticated', fleetId: 'f1', authKey: 'k', resetSession: vi.fn() }) }));
vi.mock('@/lib/org-baseline-heal', () => ({ checkOrgRules: vi.fn(async () => false) }));
vi.mock('@/lib/org-baseline-view', () => ({ readOrgBaselineView: vi.fn(async () => m.view) }));
vi.mock('@/lib/control-actors', async (orig) => ({ ...(await orig<typeof import('@/lib/control-actors')>()), fetchControlActors: async () => m.actors }));
vi.mock('@/lib/whiteroom/client', async (orig) => ({
  ...(await orig<typeof import('@/lib/whiteroom/client')>()),
  governanceList: async () => ({ fleetId: 'f1', rules: m.rules, history: m.history, agents: ['lead-agent'], govV1: true }),
  alertsGet: async () => null,
  ruleWouldActBatch: async (_f: string, rules: Array<{ ruleId: string; ruleVersion: number }>) => ({ fleetId: 'f1', results: rules.map(({ ruleId, ruleVersion }) => ({ ruleId, ruleVersion, byAgent: {}, unversioned: false, since: null })) }),
  ruleActions: async () => { throw new Error('none'); },
  performanceIndex: async () => { throw new Error('none'); },
  performanceFleetHourly: async () => { throw new Error('none'); },
  toolsSeen: async () => [],
  governanceUpdateRule: m.update,
  governanceDeleteRule: m.remove,
  governanceCreateRule: m.create,
}));

const { default: ControlsPage } = await import('@/app/(citadel)/controls/page');
const { duplicateRules, keywordGaps, orgCapNote, ownRules, spendOverlap } = await import('@/lib/controls-view');
const { isOrgChange, orgChangeWho } = await import('@/lib/control-actors');
const { orgHistoryText } = await import('@/lib/rule-history');
const { OrgBaselineNotice, baselineNoticeText, resetOrgBaselineNoticeForTest } = await import('@/components/OrgBaselineNotice');
const { OrgBaselineNoticeFor } = await import('@/lib/org-notice-context');
const { InvitationCard, joiningApplies } = await import('@/app/organization/organization-view');

const base = { fleetId: 'f1', version: 1, changedBy: 'user:admin1', changedAt: '2026-12-13T00:00:00Z', appliesTo: 'all' as const, response: 'block' as const };
const cap = (id: string, dailyCap: number, o: Partial<GovernanceRule> & { unit?: 'dollars' | 'tokens'; scope?: 'day' | 'run' } = {}): GovernanceRule => {
  const { unit = 'dollars', scope = 'day', ...rest } = o;
  return { ...base, id, ruleType: 'spend_cap', mode: 'enforce', params: { dailyCap, unit, scope }, ...rest };
};
const ORG_RULES: GovernanceRule[] = [
  { ...base, id: 'o1', orgRuleId: 'or-allow', ruleType: 'model_allowlist', mode: 'watch', params: { allowedModels: ['model-a', 'model-b'] } },
  cap('o2', 60, { orgRuleId: 'or-cap' }),
  { ...base, id: 'o4', orgRuleId: 'or-loop', ruleType: 'loop_breaker', mode: 'watch', params: { threshold: 5, scope: 'run', ignoreTools: [] } },
];

describe('which cap applies', () => {
  const org = cap('o2', 60, { orgRuleId: 'or-cap' });
  it('says the org’s lower cap applies, or the fleet’s own', () => {
    expect(orgCapNote(cap('c1', 80), [org])).toBe('The org’s $60 cap is lower, so it applies.');
    expect(orgCapNote(cap('c1', 40), [org])).toBe('Your $40 cap is lower, so it applies.');
  });
  it('says nothing across units, periods or modes, for equal caps, for an off cap, or on the org’s own row', () => {
    expect(orgCapNote(cap('c1', 80, { unit: 'tokens' }), [org])).toBeNull();
    expect(orgCapNote(cap('c1', 80, { scope: 'run' }), [org])).toBeNull();
    expect(orgCapNote(cap('c1', 80, { mode: 'watch' }), [org])).toBeNull();
    expect(orgCapNote(cap('c1', 60), [org])).toBeNull();
    expect(orgCapNote(cap('c1', 80, { mode: 'off' }), [org])).toBeNull();
    expect(orgCapNote(org, [org, cap('c1', 80)])).toBeNull();
    expect(orgCapNote(cap('c1', 80), [cap('c2', 60)])).toBeNull();
  });
});

describe('suggestions work on the fleet’s own rules', () => {
  it('a cap that never triggers, and identical rules, never offer to remove an org rule', () => {
    const org = cap('o2', 60, { orgRuleId: 'or-cap' });
    // The org's $60 is the one that "never triggers" beside the fleet's $40: not offered for removal.
    expect(spendOverlap([org, cap('c1', 40)])?.never.id).toBe('o2');
    expect(spendOverlap(ownRules([org, cap('c1', 40)], true))).toBeNull();
    const twin = cap('c2', 60);
    expect(duplicateRules(ownRules([org, twin], true))).toEqual([]);
    // Off: every rule, as before.
    expect(ownRules([org, twin], false)).toHaveLength(2);
  });
  it('an org Keywords rule for all agents still counts as covering the fleet’s own', () => {
    const kw = (id: string, appliesTo: GovernanceRule['appliesTo'], orgRuleId?: string): GovernanceRule => ({ ...base, id, ruleType: 'keyword', mode: 'watch', appliesTo, params: { keywords: ['falcon'], where: 'incoming', wholeWord: true }, ...(orgRuleId && { orgRuleId }) });
    expect(keywordGaps([kw('k1', ['lead-agent']), kw('k2', 'all', 'or-kw')], ['lead-agent', 'other'])).toEqual([]);
  });
});

describe('history names the org admin', () => {
  const actors: ControlActor[] = [{ action: 'org_rules_sync', agentId: null, ruleId: 'o1', userId: 'admin1', by: 'Priya Shah', at: '2026-12-13T00:00:00Z' }];
  const add = { id: 'h1', ruleId: 'o1', ruleType: 'model_allowlist' as const, description: 'Added Model allowlist rule set by the organization', by: 'user:admin1', time: '2026-12-13T00:00:00Z', before: null, after: null };
  it('“Priya Shah (org admin) added Model allowlist.”', () => {
    expect(orgHistoryText({ ...add, after: { mode: 'watch', response: 'block', alsoNotify: false, appliesTo: 'all', params: { allowedModels: ['model-a'] } } }, orgChangeWho(add.by, actors, { orgName: 'Northwind Mutual', admins: ['admin1'] })))
      .toBe('Priya Shah (org admin) added Model allowlist.');
  });
  it('a change, a removal, and the owner’s own put-right named as the org', () => {
    const snap = { response: 'block' as const, alsoNotify: false, appliesTo: 'all' as const, params: { allowedModels: ['model-a'] } };
    expect(orgHistoryText({ ...add, description: 'Watch → Enforce', before: { ...snap, mode: 'watch' }, after: { ...snap, mode: 'enforce' } }, 'Priya Shah (org admin)'))
      .toBe('Priya Shah (org admin) changed Model allowlist: Watch → Enforce.');
    expect(orgHistoryText({ ...add, description: 'Removed Model allowlist rule', before: { ...snap, mode: 'watch' }, after: null }, 'X')).toBe('X removed Model allowlist.');
    expect(orgChangeWho('user:owner1', [], { orgName: 'Northwind Mutual', admins: ['admin1'] })).toBe('Northwind Mutual');
  });
  it('knows an org change by the rule, the engine’s words or the dashboard’s sync record', () => {
    const plain = { ruleId: 'r9', time: '2026-12-13T00:00:00Z', by: 'user:u1', description: 'Settings updated' };
    expect(isOrgChange(plain, [], new Set())).toBe(false);
    expect(isOrgChange(plain, [], new Set(['r9']))).toBe(true);
    expect(isOrgChange({ ...plain, description: 'Added Spend cap rule set by the organization' }, [], new Set())).toBe(true);
    expect(isOrgChange({ ...plain, by: 'user:admin1' }, [{ ...actors[0], ruleId: null }], new Set())).toBe(true);
  });
});

describe('the Controls page', () => {
  let el: HTMLDivElement; let root: Root;
  const flush = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
  const mount = async () => {
    el = document.createElement('div'); document.body.appendChild(el); root = createRoot(el);
    await act(async () => { root.render(h(ControlsPage)); });
    await flush();
  };
  const row = (needle: string, org: boolean) => [...el.querySelectorAll('button.ctl-row')].find((b) => b.textContent?.includes(needle) && !!b.querySelector('.wr-tag--org') === org) as HTMLButtonElement;
  const buttons = () => [...el.querySelectorAll('button')].map((b) => b.textContent?.trim());
  beforeEach(() => {
    sessionStorage.clear();
    m.view = { on: true, orgName: 'Northwind Mutual', admins: ['admin1'] };
    m.rules = [...ORG_RULES, cap('c1', 80, { changedBy: 'user:u1' })];
    m.history = [{ id: 'h1', ruleId: 'o1', ruleType: 'model_allowlist', description: 'Added Model allowlist rule set by the organization', by: 'user:admin1', time: '2026-12-13T00:00:00Z', before: null, after: { mode: 'watch', response: 'block', alsoNotify: false, appliesTo: 'all', params: { allowedModels: ['model-a'] } } }];
    m.actors = [{ action: 'org_rules_sync', agentId: null, ruleId: 'o1', userId: 'admin1', by: 'Priya Shah', at: '2026-12-13T00:00:00Z' }];
    m.update.mockReset(); m.remove.mockReset(); m.create.mockReset();
    document.body.innerHTML = '';
  });
  afterEach(() => act(() => root.unmount()));

  it('an org rule sits in the list with Org and a lock; opened, it is read only and says who sets it', async () => {
    await mount();
    const allow = row('Model allowlist', true);
    expect(allow).toBeTruthy();
    expect(allow.querySelector('.ctl-row__lock')).toBeTruthy();
    expect(allow.querySelector('.ctl-row__chev')).toBeNull();
    expect(el.textContent).toContain('3 set by Northwind Mutual, marked Org.');
    await act(async () => { allow.click(); }); await flush();
    const panel = el.querySelector('aside[aria-label="Rule set by your organization"]')!;
    expect(panel.textContent).toContain('Set by Northwind Mutual. Ask an org admin to change it.');
    expect(panel.textContent).toContain('model-b');
    expect(panel.textContent).toContain('Priya Shah (org admin) added Model allowlist.');
    for (const b of ['Save', 'Remove rule', 'Discard changes', 'Change']) expect([...panel.querySelectorAll('button')].map((x) => x.textContent?.trim())).not.toContain(b);
    expect(panel.querySelector('[role="radiogroup"]')).toBeNull();
    expect(m.update).not.toHaveBeenCalled();
  });

  it('the fleet’s own cap says which applies, on its row and in its editor', async () => {
    await mount();
    const own = row('Spend cap', false);
    expect(own.textContent).toContain('The org’s $60 cap is lower, so it applies.');
    // No "Remove $80 cap" suggestion beside the org's cap: the note says it instead, and the row doesn't say it never triggers.
    expect(el.textContent).not.toContain('never triggers');
    expect(buttons()).not.toContain('Remove $80 cap');
    await act(async () => { own.click(); }); await flush();
    expect(el.querySelector('aside[aria-label="Edit rule"]')?.textContent).toContain('The org’s $60 cap is lower, so it applies.');
    expect(buttons()).toContain('Save');
  });

  it('Recent changes names the admin and offers no Undo for the org’s change', async () => {
    m.history = [{ ...m.history[0], description: 'Watch → Enforce', ruleId: 'o2', ruleType: 'spend_cap', before: { mode: 'watch', response: 'block', alsoNotify: false, appliesTo: 'all', params: { dailyCap: 60, unit: 'dollars', scope: 'day' } }, after: { mode: 'enforce', response: 'block', alsoNotify: false, appliesTo: 'all', params: { dailyCap: 60, unit: 'dollars', scope: 'day' } } }];
    m.actors = [{ ...m.actors[0], ruleId: 'o2' }];
    await mount();
    const recent = el.querySelector('aside[aria-label="Rule details"]')!;
    expect(recent.textContent).toContain('Priya Shah (org admin) changed Spend cap: Watch → Enforce.');
    expect(recent.textContent).not.toContain('Undo this change');
  });

  it('with the flag off, the same rules show as today: no Org tag, no lock, no note, the editor opens', async () => {
    m.view = { on: false, orgName: null, admins: [] };
    await mount();
    expect(el.querySelector('.wr-tag--org')).toBeNull();
    expect(el.querySelector('.ctl-row__lock')).toBeNull();
    expect(el.textContent).not.toContain('cap is lower');
    expect(el.textContent).not.toContain('Northwind');
    expect(el.textContent).toContain('Model allowlist · Added Model allowlist rule set by the organization · Priya Shah');
    // Today's suggestion, org rule or not.
    expect(el.textContent).toContain('$80 cap never triggers. The $60 cap catches it first.');
    await act(async () => { row('Model allowlist', false).click(); }); await flush();
    expect(el.querySelector('aside[aria-label="Edit rule"]')).toBeTruthy();
  });
});

describe('the one-time notice', () => {
  let root: Root | null = null; let el: HTMLDivElement;
  beforeEach(() => { sessionStorage.clear(); resetOrgBaselineNoticeForTest(); el = document.createElement('div'); document.body.appendChild(el); });
  afterEach(() => { act(() => root?.unmount()); root = null; el.remove(); });
  const mount = async (node: React.ReactElement, user: string | null = 'u1') => { await act(async () => { root = createRoot(el); root.render(h(OrgBaselineNoticeFor.Provider, { value: user }, node)); }); };

  it('says what the org sets, with Got it and a quiet Leave organization link; Got it hides it and tells the server', async () => {
    const read = vi.fn(async () => ({ orgName: 'Northwind Mutual', rules: 5 }));
    const dismiss = vi.fn(async () => true);
    await mount(h(OrgBaselineNotice, { read, dismiss }));
    expect(el.textContent).toContain('Northwind Mutual now sets 5 rules on your fleets. They\'re marked Org. You can still add stricter rules of your own.');
    expect(el.querySelector('a')?.textContent).toBe('Leave organization');
    await act(async () => { [...el.querySelectorAll('button')].find((b) => b.textContent === 'Got it')!.click(); });
    expect(el.textContent).toBe('');
    expect(dismiss).toHaveBeenCalledTimes(1);
  });

  it('asks nothing with the flag off (no user), and shows nothing when there is no notice', async () => {
    const read = vi.fn(async () => 'none' as const);
    await mount(h(OrgBaselineNotice, { read, dismiss: vi.fn() }), null);
    expect(read).not.toHaveBeenCalled();
    act(() => root?.unmount());
    await act(async () => { root = createRoot(el); root.render(h(OrgBaselineNoticeFor.Provider, { value: 'u1' }, h(OrgBaselineNotice, { read, dismiss: vi.fn() }))); });
    expect(read).toHaveBeenCalledTimes(1);
    expect(el.textContent).toBe('');
  });

  it('one rule reads as one rule', () => {
    expect(baselineNoticeText({ orgName: 'Acme', rules: 1 })).toContain('Acme now sets 1 rule on your fleets.');
  });
});

describe('the invite', () => {
  it('says what joining applies when the org sets rules; as today when it doesn’t', async () => {
    expect(joiningApplies(5)).toBe('Joining applies 5 rules to your fleets.');
    const el = document.createElement('div'); document.body.appendChild(el);
    const root = createRoot(el);
    const inv = { orgId: 'o', orgName: 'Northwind Mutual', role: 'member' as const, invitedBy: null, invitedAt: '2026-12-13' };
    await act(async () => { root.render(h(InvitationCard, { invitation: { ...inv, orgRules: 5 }, alreadyMember: false })); });
    expect(el.textContent).toContain('Joining applies 5 rules to your fleets.');
    await act(async () => { root.render(h(InvitationCard, { invitation: inv, alreadyMember: false })); });
    expect(el.textContent).not.toContain('Joining applies');
    act(() => root.unmount());
  });
});
