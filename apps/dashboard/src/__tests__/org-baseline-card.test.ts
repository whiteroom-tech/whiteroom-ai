// @vitest-environment happy-dom
// The Org baseline card on the org console's Controls tab (spec Rev 2, §3.1,
// §3.2, acceptance 11), rendered: its states, the confirms, the grid's Org
// tag, owners and admins only, and the tab exactly as before without it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { BaselineData, BaselineRule, BaselineStatus } from '@/lib/org-baseline-card-view';
import type { SnapshotFleet } from '@/lib/org-snapshot';
import type { OrgTabData } from '@/app/organization/shared';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: nav.refresh }), usePathname: () => '/organization', useSearchParams: () => new URLSearchParams('') }));
const acts = vi.hoisted(() => ({ save: vi.fn(), exclude: vi.fn(), retry: vi.fn() }));
vi.mock('@/lib/org-baseline-actions', () => ({ saveOrgBaseline: acts.save, setOrgBaselineExclusions: acts.exclude, retryOrgBaselineFleet: acts.retry }));
vi.mock('@/lib/organization-actions', () => ({
  acceptOrgInvitation: vi.fn(), declineOrgInvitation: vi.fn(), inviteOrgMember: vi.fn(), leaveOrg: vi.fn(), removeOrgMember: vi.fn(), setOrgMemberRole: vi.fn(),
}));
vi.mock('next-auth/react', () => ({ useSession: () => ({ data: { user: { name: 'Pat' } } }) }));
vi.mock('@/components/SidebarPreferences', () => ({ SidebarPreferences: () => null }));
vi.mock('@/components/AccountClosingBanner', () => ({ AccountClosingBanner: () => null }));
vi.mock('@/components/AppShell', () => ({ AppShell: ({ children }: { children: React.ReactNode }) => h('div', null, children) }));
vi.mock('@/app/organization/shared', async (orig) => ({ ...(await orig<typeof import('@/app/organization/shared')>()), useOpenFleet: () => null }));
// happy-dom's <dialog> has no showModal.
beforeEach(() => {
  const D = HTMLDialogElement.prototype as unknown as { showModal: () => void; close: () => void };
  D.showModal = function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
  D.close = function (this: HTMLDialogElement) { this.removeAttribute('open'); };
});

const { ControlsTab } = await import('@/app/organization/controls/ControlsTab');
const { OrgConsoleView } = await import('@/app/organization/org-console-view');

const AT = '2026-12-13T14:05:00Z';
const FLEETS = ['claims-intake', 'lead-gen', 'renewals', 'qa-bench', 'sandbox-try'];
const rule = (id: string, ruleType: BaselineRule['ruleType'], mode: BaselineRule['mode'], params: Record<string, unknown>, response: BaselineRule['response'] = null): BaselineRule =>
  ({ id, ruleType, mode, params, response, alsoNotify: false, version: 1, changedBy: 'u1', changedAt: AT });
const RULES = [
  rule('or-a', 'model_allowlist', 'watch', { allowedModels: ['model-a', 'model-b'] }),
  rule('or-c', 'spend_cap', 'enforce', { dailyCap: 60, scope: 'day', unit: 'dollars' }, 'block'),
];
const st = (fleetId: string, rules = RULES): BaselineStatus => ({ fleetId, status: 'applied', error: null, updatedAt: AT, rules: rules.map((r) => ({ orgRuleId: r.id, ruleType: r.ruleType, version: 1, ruleId: `gr-${r.id}` })) });
const FULL_ERR = 'You can have up to 50 rules for all agents.';
const LIVE: BaselineData = {
  rules: RULES, excluded: ['qa-bench'], readAt: AT,
  statuses: [st('claims-intake'), st('lead-gen'), { ...st('renewals', [RULES[0]]), status: 'partial', rules: [...st('renewals', [RULES[0]]).rules, { orgRuleId: 'or-c', ruleType: 'spend_cap', version: 1, error: FULL_ERR }] }],
  changes: [{ id: '1', actor: 'Priya Shah', createdAt: AT, changes: [{ ruleType: 'spend_cap', before: { mode: 'watch', response: null, alsoNotify: false, params: RULES[1].params }, after: { mode: 'enforce', response: 'block', alsoNotify: false, params: RULES[1].params } }] }],
};
const EMPTY: BaselineData = { rules: [], excluded: [], statuses: [], changes: [], readAt: AT, setup: { models: ['model-a', 'model-b'], busiestDayUsd: 30 } };

const snap = (fleetId: string, allow: number, cap: number): SnapshotFleet => ({
  fleetId, exists: true, truncated: false, agentKey: 'off', packs: [], agents: [],
  controls: [{ ruleType: 'model_allowlist', mode: 'watch', rules: 1, blocked: 0, flagged: allow, changed: 0 }, { ruleType: 'spend_cap', mode: 'enforce', rules: 1, blocked: cap, flagged: 0, changed: 0 }],
  orgRules: fleetId === 'qa-bench' ? [] : [{ orgRuleId: 'or-a', ruleId: 'g1', mode: 'watch', version: 1, blocked: 0, flagged: allow }, { orgRuleId: 'or-c', ruleId: 'g2', mode: 'enforce', version: 1, blocked: cap, flagged: 0 }],
});
const DATA: OrgTabData = { asOf: AT, unavailable: [], fleet: null, register: [], fleets: [snap('claims-intake', 29, 4), snap('lead-gen', 9, 0), snap('renewals', 0, 0), snap('qa-bench', 0, 0)] };
const ORG = FLEETS.map((fleetId, i) => ({ fleetId, label: null, ownerUserId: `u${i + 1}`, ownerEmail: `o${i + 1}@acme.test`, exists: true }));

let root: Root | null = null;
let el: HTMLElement;
beforeEach(() => { el = document.createElement('div'); document.body.append(el); acts.save.mockReset().mockResolvedValue({ ok: true, rules: [], fleets: 3 }); acts.exclude.mockReset().mockResolvedValue({ ok: true, fleets: 1 }); acts.retry.mockReset().mockResolvedValue({ ok: true, outcome: 'applied', error: null }); nav.refresh.mockReset(); });
afterEach(() => { act(() => root?.unmount()); root = null; el.remove(); document.body.innerHTML = ''; });

const tab = (baseline: BaselineData | null | undefined) => {
  act(() => { root = createRoot(el); root.render(h(ControlsTab, { data: DATA, orgFleets: ORG, windowDays: 7, viewerId: 'u1', consoleMode: false, activeFleet: null, ...(baseline !== undefined && { baseline }) })); });
};
const text = () => document.body.textContent ?? '';
const click = (e: Element | null | undefined) => act(() => { (e as HTMLElement).click(); });
const btn = (name: string | RegExp) => [...document.querySelectorAll('button')].find((b) => (typeof name === 'string' ? b.textContent?.trim() === name : name.test(b.textContent ?? '')));
const row = (name: string) => [...document.querySelectorAll('.wr-orgb-row')].find((b) => b.querySelector('.wr-orgb-row__name')?.textContent === name);
const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };

describe('Org baseline card', () => {
  it('empty: says so, and the setup sheet starts every rule ticked with the counts from the fleet list', async () => {
    tab(EMPTY);
    expect(text()).toContain('No org rules yet.');
    expect(text()).toContain('Set them once and every fleet gets them. They start in Watch, so nothing is blocked until you choose.');
    click(btn('Set up baseline'));
    const sheet = document.querySelector('dialog.wr-orgb-sheet')!;
    expect(sheet.hasAttribute('open')).toBe(true);
    expect(sheet.querySelectorAll('.wr-orgb-srow__top input:checked')).toHaveLength(5);
    expect(sheet.textContent).toContain('Models used in the last 7 days. Remove any you don’t approve.');
    expect(sheet.textContent).toContain('About twice your busiest agent’s day ($30). Counted at $3 per million tokens.');
    expect(sheet.textContent).toContain('+ Add a marker');
    // 4 member fleets (no Sandbox), none left out.
    expect(sheet.textContent).toContain('4 of 4 fleets. 0 left out.');
    click(btn('Change'));
    click(sheet.querySelector('.wr-orgb-fleetlist input'));
    expect(sheet.textContent).toContain('3 of 4 fleets. 1 left out.');
    const start = btn('Start watching in 3 fleets')!;
    click(start);
    await flush();
    expect(acts.exclude).toHaveBeenCalledWith(['claims-intake']);
    const saved = acts.save.mock.calls[0][0] as Array<Record<string, unknown>>;
    expect(saved.map((r) => [r.ruleType, r.mode, r.version])).toEqual([
      ['model_allowlist', 'watch', null], ['spend_cap', 'watch', null], ['keyword', 'watch', null], ['loop_breaker', 'watch', null], ['block_streak', 'watch', null],
    ]);
    expect(saved[1].params).toEqual({ dailyCap: 60, scope: 'day', unit: 'dollars' });
    expect(nav.refresh).toHaveBeenCalled();
  });

  it('the setup can’t start with an empty allowlist', () => {
    tab({ ...EMPTY, setup: { models: [], busiestDayUsd: null } });
    click(btn('Set up baseline'));
    expect(text()).toContain('Add at least one model.');
    expect((btn(/Start watching/) as HTMLButtonElement).disabled).toBe(true);
  });

  it('progress while fleets are pending', () => {
    tab({ ...LIVE, statuses: [st('claims-intake'), { ...st('lead-gen'), status: 'pending' }, { ...st('renewals'), status: 'pending' }] });
    expect(text()).toContain('Added to 1 of 3 fleets');
  });

  it('live: four tiles from the current fleet list, a row per rule, Fleets and Changes', () => {
    tab(LIVE);
    const tiles = document.querySelector('[aria-label="Org baseline totals"]')!.textContent!;
    expect(tiles).toContain('Org rules2');
    expect(tiles).toContain('1 enforce · 1 watch');
    expect(tiles).toContain('Fully applied2 of 3');
    expect(tiles).toContain('1 partly · 1 left out');
    expect(tiles).toContain('Would have acted38');
    expect(tiles).toContain('Needs attention');
    expect(row('Model allowlist')!.textContent).toContain('Would have blocked 38 in 2 fleets');
    expect(row('Spend cap')!.textContent).toContain('Blocked 4 in 1 fleet');
    expect(row('Spend cap')!.textContent).toContain('1 not applied');
    expect(row('Keywords')!.textContent).toContain('Not set');
    expect(row('Fleets')!.textContent).toContain('3 fleets · 1 left out');
    expect(row('Changes')!.textContent).toContain('Priya Shah · Spend cap Watch → Enforce · applied to 2 of 3 · Dec 13');
    // Needs attention, beside the card, in the engine's words.
    expect(text()).toContain('renewals · Spend cap');
    expect(text()).toContain(FULL_ERR);
    expect(text()).toContain('Ask its owner to remove one, then Retry.');
    // The existing tab is all still there.
    for (const s of ['24 hours', '7 days', '30 days', 'All fleets', 'Off where a regulation applies', 'Each control, in each fleet', 'What the controls caught']) expect(text()).toContain(s);
  });

  it('Retry shows progress and refreshes; the problem stays until the page says otherwise', async () => {
    tab(LIVE);
    click(btn('Retry'));
    expect(text()).toContain('Checking renewals…');
    await flush();
    expect(acts.retry).toHaveBeenCalledWith('renewals');
    expect(nav.refresh).toHaveBeenCalled();
    expect(text()).toContain(FULL_ERR);
  });

  it('Watch → Enforce asks first, naming counts by fleet; Keep watching saves nothing', async () => {
    tab(LIVE);
    click(row('Model allowlist'));
    expect(text()).toContain('Would have blocked, by fleet · last 7 days');
    click([...document.querySelectorAll('[role="radio"]')].find((r) => r.textContent === 'Enforce'));
    expect(text()).toContain('When enforced');
    expect([...document.querySelectorAll('select option')].map((o) => o.textContent)).toEqual(['Block the call', 'Pause the agent', 'Stop the agent', 'Only alert me']);
    click(btn('Save for 3 fleets'));
    const dlg = [...document.querySelectorAll('dialog[open]')].map((d) => d.textContent).join(' ');
    expect(dlg).toContain('Enforce the Model allowlist in 3 fleets?');
    expect(dlg).toContain('When it acts, it will block the call. In the last 7 days it would have acted 38 times in 2 fleets: claims-intake (29), lead-gen (9).');
    click(btn('Keep watching'));
    expect(acts.save).not.toHaveBeenCalled();
    click([...document.querySelectorAll('[role="radio"]')].find((r) => r.textContent === 'Enforce'));
    click(btn('Save for 3 fleets'));
    click([...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent === 'Enforce'));
    await flush();
    expect(acts.save).toHaveBeenCalledWith([{ ruleType: 'model_allowlist', version: 1, mode: 'enforce', response: 'block', alsoNotify: false, params: { allowedModels: ['model-a', 'model-b'] } }]);
  });

  it('weakening asks first; editing values says the bars are for the current settings', () => {
    tab(LIVE);
    click(row('Spend cap'));
    const cap = document.querySelector('input[aria-label="Dollars per agent per day"]') as HTMLInputElement;
    act(() => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!; set.call(cap, '90'); cap.dispatchEvent(new Event('input', { bubbles: true })); });
    expect(text()).toContain('These are for the current settings.');
    click(btn('Save for 3 fleets'));
    expect([...document.querySelectorAll('dialog[open]')].map((d) => d.textContent).join(' ')).toContain('Make the org’s Spend cap weaker in 3 fleets?');
  });

  it('the grid tags cells holding an org rule, and the cell panel says where to change it', () => {
    tab(LIVE);
    const cell = document.querySelector('.wr-org-cell[aria-label^="Model allowlist in claims-intake"]')!;
    expect(cell.getAttribute('aria-label')).toContain('includes an org rule');
    expect(cell.textContent).toContain('Org');
    click(cell);
    expect(text()).toContain('Set by the org. Change it in Org baseline.');
    // A fleet that holds no org rule: no tag.
    expect(document.querySelector('.wr-org-cell[aria-label^="Model allowlist in qa-bench"]')!.textContent).not.toContain('Org');
  });

  it('with the flag off (no baseline) the tab renders exactly as before', () => {
    tab(undefined);
    const before = el.innerHTML;
    act(() => root!.unmount());
    root = null;
    tab(null);
    expect(el.innerHTML).toBe(before);
    expect(text()).not.toContain('Org baseline');
    expect(text()).toContain('Read only. Each fleet');
    expect(document.querySelector('.wr-orgb-celltags')).toBeNull();
  });
});

describe('who sees it', () => {
  const mine = (role: 'owner' | 'admin' | 'member') => ({
    membership: { orgId: 'o1', orgName: 'Acme', role }, invitations: [],
    org: { id: 'o1', name: 'Acme', createdAt: AT, usageWindowDays: 7, members: [], fleets: role === 'member' ? null : ORG, audit: [] },
  });
  for (const role of ['owner', 'admin'] as const) {
    it(`an ${role} gets the card on Controls`, () => {
      act(() => { root = createRoot(el); root.render(h(OrgConsoleView, { mine: mine(role) as never, viewerId: 'u1', consoleMode: false, tab: 'controls', windowDays: 7, data: DATA, baseline: LIVE })); });
      expect(text()).toContain('Org baseline');
    });
  }
  it('a member never does, even if handed the data', () => {
    act(() => { root = createRoot(el); root.render(h(OrgConsoleView, { mine: mine('member') as never, viewerId: 'u1', consoleMode: false, tab: 'controls', windowDays: 7, data: DATA, baseline: LIVE })); });
    expect(text()).not.toContain('Org baseline');
  });
});
