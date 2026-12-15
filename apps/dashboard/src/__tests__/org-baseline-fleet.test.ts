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
  view: { on: true, orgName: 'Northwind Mutual', labels: { admin1: 'Priya Shah (org admin)' } } as { on: boolean; orgName: string | null; labels: Record<string, string>; sources?: Record<string, { kind: 'org' | 'department'; name: string; manager: string | null }>; updating?: string | null },
  viewCalls: [] as unknown[][],
  viewFails: false,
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
vi.mock('@/lib/org-baseline-view', () => ({ readOrgBaselineView: vi.fn(async (...a: unknown[]) => { m.viewCalls.push(a); if (m.viewFails) throw new Error('unreachable'); return m.view; }) }));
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
const { OrgBaselineNotice, OrgDepartmentNotice, baselineNoticeText, departmentNoticeHead, resetOrgBaselineNoticeForTest } = await import('@/components/OrgBaselineNotice');
const { OrgBaselineNoticeFor, OrgDepartmentNoticeFor } = await import('@/lib/org-notice-context');
const { setByLine } = await import('@/app/(citadel)/controls/_components/OrgRulePanel');
const { checkOrgRules } = await import('@/lib/org-baseline-heal');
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
    // B-P4 review: caps that don't both block the same way aren't compared.
    expect(orgCapNote(cap('c1', 80), [{ ...org, mode: 'watch' }])).toBeNull();
    expect(orgCapNote(cap('c1', 80, { response: 'pause' }), [org])).toBeNull();
    expect(orgCapNote(cap('c1', 40, { response: 'pause' }), [{ ...org, response: 'pause' }])).toBe('Your $40 cap is lower, so it applies.');
    expect(orgCapNote(org, [org, cap('c1', 80)])).toBeNull();
    expect(orgCapNote(cap('c1', 80), [cap('c2', 60)])).toBeNull();
  });
});

describe('which cap applies, with a department’s cap (department managers MVP §3.3, test 17)', () => {
  const org = cap('o2', 10, { orgRuleId: 'or-cap' });
  const claims = (dailyCap: number, o: Partial<GovernanceRule> = {}) => cap('d1', dailyCap, { orgRuleId: 'dr-cap', ...o });
  const src = { 'or-cap': { kind: 'org', name: 'Northwind Mutual' }, 'dr-cap': { kind: 'department', name: 'Claims' } };
  it('a lower department alert beside the org’s block says both', () => {
    const rules = [org, claims(5, { response: 'notify' })];
    expect(orgCapNote(rules[1], rules, src)).toBe('Alerts at $5 (Claims’ cap). Stops calls at $10 (the org’s cap).');
    expect(orgCapNote(rules[0], rules, src)).toBe('Alerts at $5 (Claims’ cap). Stops calls at $10 (the org’s cap).');
  });
  it('two blocks: the lower applies; an alert is never compared with a block; Watch only records', () => {
    expect(orgCapNote(org, [org, claims(5)], src)).toBe('Claims’ $5 cap is lower, so it applies.');
    expect(orgCapNote(org, [org, claims(5), cap('c1', 3)], src)).toBe('Your $3 cap is lower, so it applies.');
    expect(orgCapNote(org, [org, claims(12, { response: 'notify' })], src)).toBeNull();
    // Equal caps: neither is lower.
    expect(orgCapNote(org, [org, claims(10)], src)).toBeNull();
    expect(orgCapNote(org, [org, claims(10), cap('c1', 10)], src)).toBeNull();
    expect(orgCapNote(org, [org, claims(5, { mode: 'watch' })], src)).toBe('Claims’ $5 cap is on Watch, so it only records.');
    // A token cap, or a cap per run, isn't compared with dollars a day.
    expect(orgCapNote(org, [org, claims(5, { params: { dailyCap: 5, unit: 'tokens', scope: 'day' } })], src)).toBeNull();
  });
  it('without sources (departments off) the department’s cap reads as the org’s, as today', () => {
    expect(orgCapNote(cap('c1', 80), [org, claims(5), cap('c1', 80)])).toBe('The org’s $10 cap is lower, so it applies.');
  });
});

describe('who set a rule (department managers MVP §3.3)', () => {
  it('the org, a department with its manager, and a department with none', () => {
    expect(setByLine('Northwind Mutual')).toBe('Set by Northwind Mutual. Ask an org admin to change it.');
    expect(setByLine('Northwind Mutual', { kind: 'department', name: 'Claims', manager: 'Dana Lee' })).toBe('Set by Claims (Dana Lee). Ask them to change it.');
    expect(setByLine('Northwind Mutual', { kind: 'department', name: 'Sales', manager: null })).toBe('Set by Sales. Sales has no manager, so ask your org admin.');
    // Claims' manager on their own fleet: not told to ask themselves.
    expect(setByLine('Northwind Mutual', { kind: 'department', name: 'Claims', manager: null, you: true })).toBe('Set by Claims (you).');
    expect(setByLine('Northwind Mutual', { kind: 'department', name: 'Claims', manager: 'Sam Ortiz', you: true })).toBe('Set by Claims (you).');
  });
});

describe('suggestions work on the fleet’s own rules', () => {
  it('a cap that never triggers, and identical rules, never offer to remove an org rule', () => {
    const org = cap('o2', 60, { orgRuleId: 'or-cap' });
    // The org's $60 is the one that "never triggers" beside the fleet's $40: not offered for removal.
    expect(spendOverlap([org, cap('c1', 40)])?.never.id).toBe('o2');
    expect(spendOverlap(ownRules([org, cap('c1', 40)]))).toBeNull();
    const twin = cap('c2', 60);
    expect(duplicateRules(ownRules([org, twin]))).toEqual([]);
    // No org rules (the flag off): every rule, as before.
    expect(ownRules([cap('c1', 40), twin])).toHaveLength(2);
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
    expect(orgHistoryText({ ...add, after: { mode: 'watch', response: 'block', alsoNotify: false, appliesTo: 'all', params: { allowedModels: ['model-a'] } } }, orgChangeWho(add.by, actors, { admin1: 'Priya Shah (org admin)' })))
      .toBe('Priya Shah (org admin) added Model allowlist.');
  });
  it('a change, a removal, and the owner’s own put-right named as the org', () => {
    const snap = { response: 'block' as const, alsoNotify: false, appliesTo: 'all' as const, params: { allowedModels: ['model-a'] } };
    expect(orgHistoryText({ ...add, description: 'Watch → Enforce', before: { ...snap, mode: 'watch' }, after: { ...snap, mode: 'enforce' } }, 'Priya Shah (org admin)'))
      .toBe('Priya Shah (org admin) changed Model allowlist: Watch → Enforce.');
    expect(orgHistoryText({ ...add, description: 'Removed Model allowlist rule', before: { ...snap, mode: 'watch' }, after: null }, 'X')).toBe('X removed Model allowlist.');
  });
  it('who: the server’s label, else the person’s name, else “An org admin”; never an org name it wasn’t given', () => {
    expect(orgChangeWho('user:owner1', [], { owner1: 'Your organization' })).toBe('Your organization');
    expect(orgChangeWho('user:admin1', actors, {})).toBe('Priya Shah');
    expect(orgChangeWho('user:gone', [], {})).toBe('An org admin');
    expect(orgChangeWho('system', [], {})).toBe('An org admin');
  });
  it('knows an org change by the rule, the engine’s words or the dashboard’s sync record', () => {
    const plain = { ruleId: 'r9', time: '2026-12-13T00:00:00Z', by: 'user:u1', description: 'Settings updated' };
    expect(isOrgChange(plain, [], new Set())).toBe(false);
    expect(isOrgChange(plain, [], new Set(['r9']))).toBe(true);
    expect(isOrgChange({ ...plain, description: 'Added Spend cap rule set by the organization' }, [], new Set())).toBe(true);
    expect(isOrgChange({ ...plain, by: 'user:admin1', ruleId: 'o1' }, actors, new Set())).toBe(true);
  });
  it('a sync row with no rule marks only a removal of an org kind of rule, by that account, at that time (B-P4 review)', () => {
    const noRule = [{ ...actors[0], ruleId: null }];
    const gone = { ruleId: 'r9', ruleType: 'spend_cap', time: '2026-12-13T00:00:30Z', by: 'user:admin1', description: 'Removed Spend cap rule', after: null };
    expect(isOrgChange(gone, noRule, new Set())).toBe(true);
    // The owner's own deletion within the window, of a kind the org doesn't set, or an edit: theirs, with Undo.
    expect(isOrgChange({ ...gone, ruleType: 'tool_list' }, noRule, new Set())).toBe(false);
    expect(isOrgChange({ ...gone, description: 'Settings updated', after: { mode: 'watch' } }, noRule, new Set())).toBe(false);
    expect(isOrgChange({ ...gone, by: 'user:u1' }, noRule, new Set())).toBe(false);
    expect(isOrgChange({ ...gone, time: '2026-12-13T00:10:00Z' }, noRule, new Set())).toBe(false);
  });
});

describe('the Controls page', () => {
  let el: HTMLDivElement; let root: Root; let flagUser: string | null = 'u1';
  const flush = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
  const mount = async () => {
    el = document.createElement('div'); document.body.appendChild(el); root = createRoot(el);
    await act(async () => { root.render(h(OrgBaselineNoticeFor.Provider, { value: flagUser }, h(ControlsPage))); });
    await flush();
  };
  const row = (needle: string, org: boolean) => [...el.querySelectorAll('button.ctl-row')].find((b) => b.textContent?.includes(needle) && !!b.querySelector('.wr-tag--org') === org) as HTMLButtonElement;
  const buttons = () => [...el.querySelectorAll('button')].map((b) => b.textContent?.trim());
  beforeEach(() => {
    sessionStorage.clear();
    m.view = { on: true, orgName: 'Northwind Mutual', labels: { admin1: 'Priya Shah (org admin)' } };
    m.viewCalls = []; m.viewFails = false; flagUser = 'u1'; vi.mocked(checkOrgRules).mockClear();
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

  it('a department’s rule: its name as the tag, the same lock, “Set by Claims (Dana Lee)”; the updating note once, above the rules', async () => {
    m.rules = [...ORG_RULES, { ...base, id: 'd1', orgRuleId: 'dr-tools', ruleType: 'tool_list', mode: 'watch', params: { blockedTools: ['send_email'] } }];
    m.view = {
      on: true, orgName: 'Northwind Mutual', labels: { admin1: 'Dana Lee (Claims manager)' }, updating: 'Claims',
      sources: { 'or-allow': { kind: 'org', name: 'Northwind Mutual', manager: null }, 'dr-tools': { kind: 'department', name: 'Claims', manager: 'Dana Lee' } },
    };
    await mount();
    // Above the list, even before the new rule has a row to open.
    const note = el.querySelector('p[role="status"]')!;
    expect(note.textContent).toBe('Claims is updating a rule; this page shows what is on the fleet now.');
    expect(note.compareDocumentPosition(el.querySelector('button.ctl-row')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const tools = [...el.querySelectorAll('button.ctl-row')].find((b) => b.querySelector('.wr-tag')?.textContent === 'Claims') as HTMLButtonElement;
    expect(tools).toBeTruthy();
    expect(tools.querySelector('.ctl-row__lock')?.getAttribute('title')).toBe('Set by Claims (Dana Lee)');
    expect(row('Model allowlist', true).querySelector('.ctl-row__lock')?.getAttribute('title')).toBe('Set by Northwind Mutual');
    await act(async () => { tools.click(); }); await flush();
    const panel = el.querySelector('aside[aria-label="Rule set by your organization"]')!;
    expect(panel.textContent).toContain('Set by Claims (Dana Lee). Ask them to change it.');
    expect(panel.textContent).not.toContain('is updating a rule');
    expect(el.textContent!.split('is updating a rule')).toHaveLength(2);
  });

  it('the view is asked once, with the accounts the history names; no member ids come back', async () => {
    await mount();
    // With the org-managed rule ids on the fleet: who set them is read for those only.
    expect(m.viewCalls).toEqual([['f1', ['admin1'], ['or-allow', 'or-cap', 'or-loop']]]);
    expect(checkOrgRules).toHaveBeenCalledTimes(1);
  });

  it('with the flag off: nothing extra asked, org rules still locked (a rollback can’t make them editable), no org named, history as today', async () => {
    flagUser = null;
    m.view = { on: false, orgName: null, labels: {} };
    await mount();
    expect(m.viewCalls).toEqual([]);
    expect(checkOrgRules).not.toHaveBeenCalled();
    const allow = row('Model allowlist', true);
    expect(allow.querySelector('.ctl-row__lock')).toBeTruthy();
    expect(el.textContent).not.toContain('Northwind');
    expect(el.textContent).not.toContain('cap is lower');
    expect(el.textContent).toContain('Model allowlist · Added Model allowlist rule set by the organization · Priya Shah');
    // No suggestion offers to remove the org's cap.
    expect(buttons()).not.toContain('Remove $80 cap');
    await act(async () => { allow.click(); }); await flush();
    expect(el.querySelector('aside[aria-label="Edit rule"]')).toBeNull();
    expect(el.querySelector('aside[aria-label="Rule set by your organization"]')?.textContent).toContain('Set by your organization.');
    expect(m.update).not.toHaveBeenCalled();
  });

  it('a failed view read still locks org rules, names no org, and asks again on focus', async () => {
    m.viewFails = true;
    await mount();
    expect(m.viewCalls).toHaveLength(1);
    expect(row('Model allowlist', true).querySelector('.ctl-row__lock')).toBeTruthy();
    expect(el.textContent).toContain('3 set by your organization, marked Org.');
    m.viewFails = false;
    await act(async () => { window.dispatchEvent(new Event('focus')); }); await flush();
    expect(m.viewCalls).toHaveLength(2);
    expect(el.textContent).toContain('3 set by Northwind Mutual, marked Org.');
    // Read once it worked: a later focus asks nothing.
    await act(async () => { window.dispatchEvent(new Event('focus')); }); await flush();
    expect(m.viewCalls).toHaveLength(2);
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

  it('the department notice: who manages it, what they can do, its tag; once, and again after a move (department managers MVP §3.3)', async () => {
    const notice = { department: 'Claims', managers: ['Dana Lee'] };
    const read = vi.fn(async () => notice as typeof notice | 'none');
    const dismiss = vi.fn(async () => true);
    const show = async () => { await act(async () => { root = createRoot(el); root.render(h(OrgDepartmentNoticeFor.Provider, { value: 'u1' }, h(OrgDepartmentNotice, { read, dismiss }))); }); };
    await show();
    expect(el.textContent).toBe('Dana Lee manages Claims, your department. They can see your fleets and set rules on them. Their rules are marked Claims.Got it');
    await act(async () => { [...el.querySelectorAll('button')].find((b) => b.textContent === 'Got it')!.click(); });
    expect(el.textContent).toBe('');
    expect(dismiss).toHaveBeenCalledTimes(1);
    // The next page load: the server has nothing, so nothing shows.
    act(() => root?.unmount()); resetOrgBaselineNoticeForTest(); sessionStorage.clear();
    read.mockResolvedValueOnce('none');
    await show();
    expect(el.textContent).toBe('');
    // Moved to Sales: the server has a new notice, and the next page load shows it.
    act(() => root?.unmount()); resetOrgBaselineNoticeForTest(); sessionStorage.clear();
    read.mockResolvedValueOnce({ department: 'Sales', managers: ['Sol Reyes', 'Kai Tan'] });
    await show();
    expect(el.textContent).toContain('Sol Reyes and Kai Tan manage Sales, your department.');
  });

  it('the department notice: nothing with the flag off (no user)', async () => {
    const read = vi.fn(async () => ({ department: 'Claims', managers: ['Dana Lee'] }));
    await act(async () => { root = createRoot(el); root.render(h(OrgDepartmentNoticeFor.Provider, { value: null }, h(OrgDepartmentNotice, { read, dismiss: vi.fn() }))); });
    expect(read).not.toHaveBeenCalled();
    expect(departmentNoticeHead({ department: 'Claims', managers: ['A', 'B', 'C'] })).toBe('A, B and C manage Claims, your department.');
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
