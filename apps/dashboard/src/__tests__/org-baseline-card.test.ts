// @vitest-environment happy-dom
// The Org baseline card on the org console's Controls tab (spec Rev 2, §3.1,
// §3.2, acceptance 11), rendered: its states, the confirms, the grid's Org
// tag, owners and admins only, and the tab exactly as before without it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { BaselineData, BaselineStatus } from '@/lib/org-baseline-card-view';
import type { OrgRule } from '@/lib/org-rules-model';
import type { SnapshotFleet } from '@/lib/org-snapshot';
import type { OrgTabData } from '@/app/organization/shared';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: nav.refresh }), usePathname: () => '/organization', useSearchParams: () => new URLSearchParams('') }));
const acts = vi.hoisted(() => ({ save: vi.fn(), exclude: vi.fn(), retry: vi.fn(), status: vi.fn(), dept: vi.fn() }));
vi.mock('@/lib/org-baseline-actions', () => ({ saveOrgBaseline: acts.save, setOrgBaselineExclusions: acts.exclude, retryOrgBaselineFleet: acts.retry, readOrgBaselineStatus: acts.status, saveDepartmentBaseline: acts.dept, readDepartmentBaselineStatus: acts.status, retryDepartmentBaselineFleet: acts.retry }));
vi.mock('@/lib/organization-actions', () => ({
  acceptOrgInvitation: vi.fn(), declineOrgInvitation: vi.fn(), inviteOrgMember: vi.fn(), leaveOrg: vi.fn(), removeOrgMember: vi.fn(), setOrgMemberRole: vi.fn(),
  createOrgDepartment: vi.fn(), renameOrgDepartment: vi.fn(), deleteOrgDepartment: vi.fn(), setOrgMemberDepartment: vi.fn(), setOrgDepartmentManager: vi.fn(),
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
const { DepartmentRules } = await import('@/app/organization/controls/DepartmentRules');

const AT = '2026-12-13T14:05:00Z';
const FLEETS = ['claims-intake', 'lead-gen', 'renewals', 'qa-bench', 'sandbox-try'];
const rule = (id: string, ruleType: OrgRule['ruleType'], mode: OrgRule['mode'], params: Record<string, unknown>, response: OrgRule['response'] = null): OrgRule =>
  ({ id, ruleType, mode, params, response, alsoNotify: false, version: 1, changedBy: 'u1', changedAt: AT });
const RULES = [
  rule('or-a', 'model_allowlist', 'watch', { allowedModels: ['model-a', 'model-b'] }),
  rule('or-c', 'spend_cap', 'enforce', { dailyCap: 60, scope: 'day', unit: 'dollars' }, 'block'),
];
const st = (fleetId: string, rules = RULES): BaselineStatus => ({ fleetId, status: 'applied', error: null, updatedAt: AT, on: rules.map((r) => r.id), rules: rules.map((r) => ({ orgRuleId: r.id, ruleType: r.ruleType, version: 1, ruleId: `gr-${r.id}` })) });
const FULL_ERR = 'You can have up to 50 rules for all agents.';
const LIVE: BaselineData = {
  rules: RULES, excluded: ['qa-bench'], readAt: AT,
  statuses: [st('claims-intake'), st('lead-gen'), { ...st('renewals', [RULES[0]]), status: 'partial', rules: [...st('renewals', [RULES[0]]).rules, { orgRuleId: 'or-c', ruleType: 'spend_cap', version: 1, error: FULL_ERR }] }],
  changes: [{ id: '1', kind: 'save', actor: 'Priya Shah', createdAt: AT, changes: [{ ruleType: 'spend_cap', before: { mode: 'watch', response: null, alsoNotify: false, params: RULES[1].params }, after: { mode: 'enforce', response: 'block', alsoNotify: false, params: RULES[1].params } }] }],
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
beforeEach(() => { el = document.createElement('div'); document.body.append(el); acts.save.mockReset().mockResolvedValue({ ok: true, rules: [], fleets: 3 }); acts.exclude.mockReset().mockResolvedValue({ ok: true, fleets: 1 }); acts.retry.mockReset().mockResolvedValue({ ok: true, outcome: 'applied', error: null }); acts.status.mockReset().mockResolvedValue({ ok: false, error: 'x' }); acts.dept.mockReset().mockResolvedValue({ ok: true, rules: [], fleets: 1 }); nav.refresh.mockReset(); });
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
    expect(sheet.textContent).toContain('About twice your busiest agent’s average day ($30). Counted at $3 per million tokens.');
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
    // Rules first, then the fleets left out.
    expect(acts.save.mock.invocationCallOrder[0]).toBeLessThan(acts.exclude.mock.invocationCallOrder[0]);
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
    expect(text()).toContain('Approved models: add at least one.');
    expect((btn(/Start watching/) as HTMLButtonElement).disabled).toBe(true);
  });

  const SETUP_ONLY: BaselineData['changes'] = [{ id: '1', kind: 'save', actor: 'Priya Shah', createdAt: AT, changes: RULES.map((r) => ({ ruleType: r.ruleType, before: null, after: { mode: r.mode, response: r.response, alsoNotify: false, params: r.params } })) }];
  const PENDING2: BaselineStatus[] = [st('claims-intake'), { ...st('lead-gen'), status: 'pending' }, { ...st('renewals'), status: 'pending' }];

  it('progress while fleets are pending, on first setup only', () => {
    tab({ ...LIVE, changes: SETUP_ONLY, statuses: PENDING2 });
    expect(text()).toContain('Added to 1 of 3 fleets');
    expect(document.querySelector('[aria-label="Org baseline totals"]')).toBeNull();
  });

  it('after a later save: the live card, with a line saying it’s adding', () => {
    tab({ ...LIVE, statuses: PENDING2 });
    expect(document.querySelector('[aria-label="Org baseline totals"]')).not.toBeNull();
    expect(document.querySelector('.wr-orgb-adding')!.textContent).toBe('Adding to 2 fleets…');
    expect(text()).not.toContain('Added to 1 of 3 fleets');
  });

  it('polls only the status action, backing off 2, 4, 8, 15 s; never while the tab is hidden; never refreshes the page', async () => {
    vi.useFakeTimers();
    try {
      tab({ ...LIVE, statuses: PENDING2 });
      const after = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
      await after(1999); expect(acts.status).toHaveBeenCalledTimes(0);
      await after(1); expect(acts.status).toHaveBeenCalledTimes(1);
      await after(3999); expect(acts.status).toHaveBeenCalledTimes(1);
      await after(1); expect(acts.status).toHaveBeenCalledTimes(2);
      await after(8000); expect(acts.status).toHaveBeenCalledTimes(3);
      await after(15000); expect(acts.status).toHaveBeenCalledTimes(4);
      await after(15000); expect(acts.status).toHaveBeenCalledTimes(5);
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      await after(60000); expect(acts.status).toHaveBeenCalledTimes(5);
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await vi.advanceTimersByTimeAsync(0); });
      expect(acts.status).toHaveBeenCalledTimes(6);
      // The poll's answer replaces the statuses: all done, the line goes and the poll stops.
      acts.status.mockResolvedValue({ ok: true, statuses: [st('claims-intake'), st('lead-gen'), st('renewals')], readAt: AT });
      await after(15000);
      expect(document.querySelector('.wr-orgb-adding')).toBeNull();
      const n = acts.status.mock.calls.length;
      await after(60000); expect(acts.status).toHaveBeenCalledTimes(n);
      expect(nav.refresh).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      vi.useRealTimers();
    }
  });

  it('a failed read says so under the Org baseline header, and the grid shows no Org tags', () => {
    tab({ rules: [], excluded: [], statuses: [], changes: [], readAt: AT, failed: true });
    expect(text()).toContain('Org baseline');
    expect(document.querySelector('[role="alert"]')!.textContent).toBe('Couldn’t load org rules. Reload.');
    expect(text()).not.toContain('Set up baseline');
    expect(document.querySelector('.wr-orgb-celltags')).toBeNull();
  });

  it('setup: when leaving fleets out fails after the save, it says so and Start only retries that step', async () => {
    acts.exclude.mockResolvedValueOnce({ ok: false, error: 'Something went wrong. Please try again.' });
    tab(EMPTY);
    click(btn('Set up baseline'));
    click(btn('Change'));
    click(document.querySelector('.wr-orgb-fleetlist input'));
    click(btn('Start watching in 3 fleets'));
    await flush();
    expect(text()).toContain('Rules saved, but the fleets you chose aren’t left out yet: Something went wrong. Please try again.');
    expect(document.querySelector('dialog.wr-orgb-sheet')!.hasAttribute('open')).toBe(true);
    click(btn('Leave out 1 fleet'));
    await flush();
    expect(acts.save).toHaveBeenCalledTimes(1);
    expect(acts.exclude).toHaveBeenCalledTimes(2);
    expect(nav.refresh).toHaveBeenCalled();
  });

  it('a rule not set yet starts from the setup’s values', () => {
    tab({ ...LIVE, rules: [RULES[0]], setup: { models: ['model-a'], busiestDayUsd: 30 } });
    click(row('Spend cap'));
    expect((document.querySelector('input[aria-label="Dollars per agent per day"]') as HTMLInputElement).value).toBe('60');
    expect(text()).toContain('About twice your busiest agent’s average day ($30).');
  });

  it('a left-out fleet whose rules couldn’t come off is under Needs attention with Retry, and counted', async () => {
    const REACH = 'Couldn’t reach this fleet. Try again in a minute.';
    tab({ ...LIVE, statuses: [st('claims-intake'), st('lead-gen'), st('renewals'), { fleetId: 'qa-bench', status: 'failed', error: REACH, rules: [], on: null, updatedAt: AT }] });
    expect(document.querySelector('[aria-label="Org baseline totals"]')!.textContent).toContain('qa-bench · Couldn’t take org rules off');
    expect(text()).toContain(REACH);
    click(btn('Retry'));
    await flush();
    expect(acts.retry).toHaveBeenCalledWith('qa-bench');
    // No bare "Retry." line above the button.
    expect(text()).not.toContain('Retry.');
  });

  it('a rejected Retry says so and leaves Retry usable', async () => {
    acts.retry.mockRejectedValue(new Error('network'));
    tab({ ...LIVE, statuses: [st('claims-intake'), st('lead-gen'), st('renewals'), { fleetId: 'qa-bench', status: 'failed', error: 'Couldn’t reach this fleet. Try again in a minute.', rules: [], on: null, updatedAt: AT }] });
    click(btn('Retry'));
    await flush();
    expect(text()).toContain('Couldn’t reach WhiteRoom. Try again.');
    expect(btn('Retry')).toBeDefined();
    expect((btn('Retry') as HTMLButtonElement).disabled).toBe(false);
  });

  it('a token spend cap is edited as tokens, not dollars', () => {
    tab({ ...LIVE, rules: LIVE.rules.map((r) => (r.ruleType === 'spend_cap' ? { ...r, params: { dailyCap: 200000, scope: 'day', unit: 'tokens' } } : r)) });
    click(row('Spend cap'));
    expect((document.querySelector('input[aria-label="Tokens per agent per day"]') as HTMLInputElement).value).toBe('200000');
    expect(document.querySelector('input[aria-label="Dollars per agent per day"]')).toBeNull();
  });

  it('a fleet that no longer exists has no Retry', () => {
    tab({ ...LIVE, statuses: [st('claims-intake'), st('lead-gen'), { ...st('renewals', []), status: 'failed', error: 'This fleet no longer exists.' }] });
    expect(text()).toContain('It drops off this list when the fleet is unlinked from its owner.');
    expect(btn('Retry')).toBeUndefined();
  });

  it('Changes lists fleets left out and put back', () => {
    tab({ ...LIVE, changes: [{ id: '2', kind: 'exclusions', actor: 'Bo', createdAt: AT, leftOut: ['qa-bench'], putBack: [] }, ...LIVE.changes] });
    expect(row('Changes')!.textContent).toContain('Bo · Left out qa-bench · Dec 13');
    click(row('Changes'));
    expect(document.querySelector('#org-baseline-side')!.textContent).toContain('Left out qa-bench');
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

  it('nothing to do: no panel beside the card, no "0 left out"; picking a row brings the panel back', () => {
    tab({ ...LIVE, excluded: [], statuses: [st('claims-intake'), st('lead-gen'), st('renewals'), st('qa-bench')] });
    expect(document.querySelector('[aria-label="Org baseline totals"]')!.textContent).toContain('Every fleet is up to date');
    expect(document.querySelector('#org-baseline-side')).toBeNull();
    expect(row('Fleets')!.textContent).toBe('Fleets4 fleets · Sandbox fleets never included›');
    click(row('Spend cap'));
    expect(document.querySelector('#org-baseline-side')).not.toBeNull();
    click(row('Spend cap'));
    expect(document.querySelector('#org-baseline-side')).toBeNull();
  });

  it('the controls grid starts closed with how many controls are on; its key and side panel show once it is open', () => {
    tab(LIVE);
    const head = document.querySelector('#org-controls-grid-button') as HTMLButtonElement;
    expect(head.getAttribute('aria-expanded')).toBe('false');
    expect(head.textContent).toBe('›Each control, in each fleet2 of 6 controls on');
    expect(document.querySelector('#org-controls-grid-panel')!.hasAttribute('hidden')).toBe(true);
    expect(document.querySelector('.wr-org-modekey')).toBeNull();
    click(head);
    expect(head.getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelector('#org-controls-grid-panel')!.hasAttribute('hidden')).toBe(false);
    expect(document.querySelector('.wr-org-modekey')!.textContent).toContain('Enforce stops');
    expect(document.querySelector('#org-ctl-side')!.textContent).toContain('Pick a cell to see it');
    // Tile captions don't repeat the window the switch above already names.
    const totals = document.querySelector('section[aria-label="Totals"]')!.textContent!;
    expect(totals).toContain('blocked, paused or stopped');
    expect(totals).not.toContain('blocked, paused or stopped,');
    expect(totals).toContain('Calls flagged38by any control');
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

  const setValue = (sel: string, v: string) => act(() => {
    const i = document.querySelector(sel) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(i, v);
    i.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const radio = (name: string) => click([...document.querySelectorAll('[role="radio"]')].find((r) => r.textContent === name));
  const dialogs = () => [...document.querySelectorAll('dialog[open]')].map((d) => d.textContent).join(' ');

  it('Watch → Enforce with looser values: one dialog says both', () => {
    tab(LIVE);
    click(row('Model allowlist'));
    setValue('input[aria-label="Add a model"]', 'model-z');
    click(btn('Add'));
    radio('Enforce');
    click(btn('Save for 3 fleets'));
    expect(dialogs()).toContain('Enforce the Model allowlist in 3 fleets?');
    expect(dialogs()).toContain('These are for the current settings.');
    expect(dialogs()).toContain('This change also loosens its settings');
  });

  it('Enforce on a rule that was Off: nothing to go by', () => {
    tab({ ...LIVE, rules: [{ ...RULES[0], mode: 'off' }, RULES[1]] });
    click(row('Model allowlist'));
    radio('Enforce');
    click(btn('Save for 3 fleets'));
    expect(dialogs()).toContain('It was off, so there’s nothing to go by.');
  });

  it('turning Also alert off while blocking asks first', () => {
    tab({ ...LIVE, rules: [RULES[0], { ...RULES[1], alsoNotify: true }] });
    click(row('Spend cap'));
    click(document.querySelector('.wr-orgb-check input'));
    click(btn('Save for 3 fleets'));
    expect(dialogs()).toContain('Make the org’s Spend cap weaker in 3 fleets?');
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

describe('departments on the card (department managers MVP §3.1, §3.2)', () => {
  const CLAIMS_CAP: OrgRule = { ...RULES[1], id: 'dr-cap', mode: 'watch', response: null, params: { dailyCap: 5, scope: 'day', unit: 'dollars' } };
  const WITH_DEPTS: BaselineData = {
    ...LIVE,
    statuses: [{ ...st('claims-intake', [...RULES, CLAIMS_CAP]) }, st('lead-gen'), st('renewals')],
    departments: [{ id: 'd-claims', name: 'Claims', people: 2, rules: [CLAIMS_CAP] }, { id: 'd-sales', name: 'Sales', people: 1, rules: [] }],
    fleetDepartment: { 'claims-intake': 'd-claims', 'lead-gen': 'd-sales' },
    departmentsOn: true,
  };

  it('a fleet still holding a rule it shouldn’t: Removal failed, not Fully applied', () => {
    tab({ ...LIVE, statuses: [{ ...st('claims-intake'), on: ['or-a', 'or-c', 'dr-old'] }, st('lead-gen'), st('renewals')] });
    expect(document.querySelector('[aria-label="Org baseline totals"]')!.textContent).toContain('claims-intake · Removal failed');
  });

  it('a Claims fleet holding the org’s rules and Claims’ is fully applied; the Departments row opens each department with Manage rules', () => {
    tab({ ...WITH_DEPTS, statuses: [WITH_DEPTS.statuses[0], st('lead-gen'), { ...st('renewals'), rules: st('renewals').rules }] });
    expect(document.querySelector('[aria-label="Org baseline totals"]')!.textContent).toContain('3 of 3');
    expect(row('Departments')!.textContent).toContain('2 departments · 1 has rules');
    click(row('Departments'));
    expect(text()).toContain('Spend cap $5 (Watch)');
    expect(text()).toContain('No rules of its own');
    const manage = document.querySelector('a[aria-label="Manage Claims rules"]') as HTMLAnchorElement;
    expect(manage.getAttribute('href')).toBe('/organization?tab=controls&dept=d-claims');
  });

  it('a Claims fleet missing Claims’ rule needs attention; with the flag off there is no Departments row, the counts the same', () => {
    tab({ ...WITH_DEPTS, statuses: [st('claims-intake'), st('lead-gen'), st('renewals')], departmentsOn: undefined });
    expect(document.querySelector('[aria-label="Org baseline totals"]')!.textContent).toContain('claims-intake · Spend cap');
    expect(row('Departments')).toBeUndefined();
  });

  const page = (data: BaselineData = WITH_DEPTS) => {
    act(() => { root = createRoot(el); root.render(h(DepartmentRules, { data, departmentId: 'd-claims', viewer: 'admin', fleets: DATA.fleets, fleetIds: FLEETS, windowDays: 7, actions: { save: acts.dept, status: acts.status, retry: acts.retry } })); });
  };

  it('the Department rules page: marked for the admin, org and department side by side, Back to org Controls', () => {
    page();
    expect(text()).toContain('Claims · You are an org admin · 2 people · 1 fleet');
    expect((document.querySelector('a.wr-btn') as HTMLAnchorElement).getAttribute('href')).toBe('/organization?tab=controls');
    expect(row('Spend cap')!.textContent).toBe('Spend capOrgEnforce$60ClaimsWatch$5›');
    expect(row('Keywords')!.textContent).toBe('KeywordsOrgNot setClaimsNot set›');
  });

  it('an unset kind opens on Off; Watch shows its fields, checked stricter-only, and saves for the department', async () => {
    page();
    click(row('Model allowlist'));
    expect(text()).toContain('No Claims rule. The org rule still applies.');
    expect((btn('Save for 1 fleet') as HTMLButtonElement).disabled).toBe(true);
    click(btn('Watch'));
    // Picked from the org's models, all of them to start.
    const boxes = [...document.querySelectorAll('fieldset input[type="checkbox"]')] as HTMLInputElement[];
    expect(boxes.map((b) => b.checked)).toEqual([true, true]);
    click(boxes[0]); click(boxes[1]);
    expect(text()).toContain('Pick at least one model.');
    click(boxes[1]);
    click(btn('Save for 1 fleet'));
    await flush();
    expect(acts.dept).toHaveBeenCalledWith('d-claims', [{ ruleType: 'model_allowlist', version: null, mode: 'watch', response: null, alsoNotify: false, params: { allowedModels: ['model-b'] } }]);
    expect(nav.refresh).toHaveBeenCalled();
  });

  it('a cap at or over the org’s is refused before saving', () => {
    page();
    click(row('Spend cap'));
    const cap = document.querySelector('input[aria-label="Dollars per agent per day"]') as HTMLInputElement;
    act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(cap, '60'); cap.dispatchEvent(new Event('input', { bubbles: true })); });
    expect(text()).toContain('Only stricter than the org’s $60.');
    expect((btn('Save for 1 fleet') as HTMLButtonElement).disabled).toBe(true);
  });

  // Claims' fleets: claims-intake and renewals.
  const MINE: BaselineData = { ...WITH_DEPTS, fleetDepartment: { 'claims-intake': 'd-claims', renewals: 'd-claims', 'lead-gen': 'd-sales' } };
  const asManager = (data: BaselineData = MINE) => {
    act(() => { root = createRoot(el); root.render(h(DepartmentRules, { data, departmentId: 'd-claims', viewer: 'manager', fleets: DATA.fleets, fleetIds: FLEETS, windowDays: 7, actions: { save: acts.dept, status: acts.status, retry: acts.retry } })); });
  };
  const full = (f: string) => st(f, [...RULES, CLAIMS_CAP]);

  it('as Claims’ manager: no way back to the org’s Controls, the Fleets in Claims tiles, Retry only for Claims’ fleet (department managers MVP §3.3)', async () => {
    asManager({ ...MINE, statuses: [full('claims-intake'), { ...st('renewals'), status: 'failed', error: 'Engine unreachable.' }] });
    expect(text()).toContain('Claims · Department manager · 2 people · 2 fleets');
    expect(text()).not.toContain('Back to org Controls');
    const tiles = document.querySelector('section[aria-label="Fleets in Claims"]')!.textContent!;
    expect(tiles).toContain('Fully applied');
    expect(tiles).toContain('Needs attention');
    expect(text()).toContain('renewals');
    click(btn('Retry'));
    await flush();
    expect(acts.retry).toHaveBeenCalledWith('d-claims', 'renewals');
  });

  it('a save’s progress: Adding to 1 of 2 fleets…, then Added to all 2 fleets. as the poll reads them', async () => {
    vi.useFakeTimers();
    try {
      const pending = { ...full('renewals'), status: 'pending' as const, updatedAt: AT };
      asManager({ ...MINE, statuses: [full('claims-intake'), pending] });
      expect(text()).toContain('Updating 1 of 2 fleets…');
      click(row('Spend cap'));
      const cap = document.querySelector('input[aria-label="Dollars per agent per day"]') as HTMLInputElement;
      act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(cap, '4'); cap.dispatchEvent(new Event('input', { bubbles: true })); });
      click(btn('Save for 2 fleets'));
      await flush();
      expect(text()).toContain('Adding to 1 of 2 fleets…');
      acts.status.mockResolvedValue({ ok: true, statuses: [full('claims-intake'), full('renewals')], readAt: AT });
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(acts.status).toHaveBeenCalledWith('d-claims');
      expect(text()).toContain('Added to all 2 fleets.');
    } finally { vi.useRealTimers(); }
  });

  it('a manager whose mark is removed: the poll is refused, says so, and stops', async () => {
    vi.useFakeTimers();
    try {
      acts.status.mockResolvedValue({ ok: false, error: 'You no longer manage Claims. Reload.', denied: true });
      asManager({ ...MINE, statuses: [full('claims-intake'), { ...full('renewals'), status: 'pending', updatedAt: AT }] });
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(document.querySelector('[role="alert"]')!.textContent).toBe('You no longer manage Claims. Reload.');
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      expect(acts.status).toHaveBeenCalledTimes(1);
      // A fresh page read (the mark given back) clears it, and the poll runs again.
      acts.status.mockResolvedValue({ ok: true, statuses: [full('claims-intake'), full('renewals')], readAt: AT });
      act(() => { root!.render(h(DepartmentRules, { data: { ...MINE, readAt: '2026-12-13T14:06:00Z', statuses: [full('claims-intake'), { ...full('renewals'), status: 'pending', updatedAt: '2026-12-13T14:06:00Z' }] }, departmentId: 'd-claims', viewer: 'manager', fleets: DATA.fleets, fleetIds: FLEETS, windowDays: 7, actions: { save: acts.dept, status: acts.status, retry: acts.retry } })); });
      expect(document.querySelector('[role="alert"]')).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(acts.status).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
  });

  it('a removed Claims rule still on a fleet: Not set · still on renewals, and Removal failed with why', () => {
    const removedAt = { id: '9', kind: 'save' as const, actor: 'Dana Lee', createdAt: AT, department: 'Claims', departmentId: 'd-claims', changes: [{ ruleType: 'spend_cap', ruleId: 'dr-cap', before: { mode: 'watch' as const, response: null, alsoNotify: false, params: CLAIMS_CAP.params }, after: null }] };
    const data: BaselineData = { ...MINE, departments: [{ ...MINE.departments![0], rules: [] }, MINE.departments![1]], changes: [removedAt], statuses: [st('claims-intake'), { ...st('renewals'), on: ['or-a', 'or-c', 'dr-cap'] }] };
    asManager(data);
    expect(row('Spend cap')!.textContent).toContain('Not set · still on renewals');
    expect(text()).toContain('Removal failed');
    expect(text()).toContain('The old Claims rule is still on this fleet.');
    // Renamed since: the save still counts (matched on the id); another department's save with the old name doesn't.
    act(() => root?.unmount()); root = null;
    asManager({ ...data, departments: [{ ...data.departments![0], name: 'Claims Ops' }, data.departments![1]] });
    expect(row('Spend cap')!.textContent).toContain('Not set · still on renewals');
    act(() => root?.unmount()); root = null;
    asManager({ ...data, changes: [{ ...removedAt, departmentId: 'd-sales' }] });
    expect(row('Spend cap')!.textContent).not.toContain('still on');
  });

  it('turning a department rule Off asks first, then takes it away', async () => {
    page();
    click(row('Spend cap'));
    click(btn('Off'));
    expect(text()).toContain('Claims’ rule comes off. The org rule still applies.');
    click(btn('Save for 1 fleet'));
    expect(text()).toContain('Make it weaker?');
    expect(text()).toContain('Claims’ Spend cap rule comes off 1 fleet. The org’s rule stays.');
    click(btn('Turn it off'));
    await flush();
    expect(acts.dept).toHaveBeenCalledWith('d-claims', [{ ruleType: 'spend_cap', version: 1, remove: true }]);
  });
});
