// @vitest-environment happy-dom
// Controls after the polish pass (Dashboard polish spec 5.1), on a made-up
// fleet answered at the network edge: the page's order top to bottom, the
// Fleet settings card with its two rows, One key per agent read once for its
// row and its closed row, Recent changes grouped by rule, and a long rule
// condition counted on its row with the full text kept for screen readers.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import './support/dialog';

const nav = vi.hoisted(() => ({ params: new URLSearchParams() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => nav.params,
  usePathname: () => '/controls',
}));
vi.mock('@/hooks/useFleetAuth', () => ({ useFleetAuth: () => ({ status: 'authenticated', fleetId: 'fleet-made-up', authKey: undefined, resetSession: vi.fn() }) }));
// The org baseline self-heal is a server action: the page calls it once per fleet, and it changes nothing here.
vi.mock('@/lib/org-baseline-heal', () => ({ checkOrgRules: vi.fn(async () => false) }));
// Org baseline rules' reads are server actions; with WR_ORG_BASELINE unset they answer "off" before asking who's signed in.
vi.mock('@/auth', () => ({ auth: async () => null }));

const base = { fleetId: 'fleet-made-up', version: 1, changedBy: 'test', changedAt: '2026-10-20T00:00:00Z' };
const MODELS = ['model-a-large', 'model-b-large', 'model-c-medium', 'model-d-medium', 'model-e-small', 'model-f-small', 'model-g-tiny'];
const rule = (id: string, ruleType: string, over: Record<string, unknown>) => ({ ...base, id, ruleType, mode: 'watch', response: 'block', appliesTo: 'all', ...over });
const RULES = [
  rule('r1', 'loop_breaker', { mode: 'enforce', params: { threshold: 100, scope: 'run', ignoreTools: [] } }),
  rule('r2', 'model_allowlist', { params: { allowedModels: MODELS } }),
  rule('r3', 'tool_list', { params: { blockedTools: ['delete_every_record_in_the_archive_store_without_asking_first'] } }),
  rule('r4', 'spend_cap', { appliesTo: ['night-batch'], params: { dailyCap: 40, scope: 'day', unit: 'dollars' } }),
  rule('r5', 'call_rate', { mode: 'off', params: { maxCalls: 60 } }),
];
const zero = { blocked: 0, paused: 0, stopped: 0, toldYou: 0, wouldAct: 0 };
const snap = (cap: number, mode = 'watch') => ({ mode, response: 'block', alsoNotify: false, appliesTo: ['night-batch'], params: { dailyCap: cap, scope: 'day', unit: 'dollars' } });
const at = (minutesAgo: number) => new Date(Date.parse('2026-12-01T12:00:00Z') - minutesAgo * 60_000).toISOString();

type Fleet = {
  rules: unknown[]; history: unknown[]; ruleTypes: string[]; routePlan?: unknown;
  key: unknown; readiness: unknown; retireFails: boolean;
};
const KEY = {
  applies: true, mode: 'watch', since: '2026-11-20T10:00:00.000Z',
  summary: { from: '2026-11-20T10:00:00.000Z', to: '2026-11-24T10:00:00.000Z', recorded: true, unboundCalls: 4, byCredential: { fleet_key: 4, none: 0, session: 0, not_recorded: 0 },
    agents: [{ agentId: 'night-batch', boundCalls: 0, unboundCalls: 4, unboundCredentials: ['fleet_key'], lastUnboundAt: null }], truncated: false },
};
const READINESS = { ready: false, mode: 'watch', from: null, to: '2026-11-24T10:00:00.000Z', observationDays: 7, agents: [], retired: [{ agentId: 'old-importer', retiredAt: '2026-11-01T00:00:00Z', retiredBy: 'dashboard' }], truncated: false, token: 't',
  blockers: [{ kind: 'unbound_calls', calls: 4 }, { kind: 'agents_not_seen', agentIds: ['day-desk'] }] };
const PLAN = { pairs: [{ requested: 'model-a-large', target: 'model-e-small', agents: ['night-batch'] }], noCheaper: [], paired: [], idle: ['day-desk'] };
let fleet: Fleet;
let asked: Array<Record<string, unknown>> = [];

function engine(body: Record<string, unknown>): unknown {
  switch (body.action) {
    case 'governance_list': return { fleetId: base.fleetId, rules: fleet.rules, history: fleet.history, agents: ['day-desk', 'night-batch'], govV1: true, ruleTypes: fleet.ruleTypes, ...(fleet.routePlan ? { routePlan: fleet.routePlan } : {}) };
    case 'rule_would_act': return { fleetId: base.fleetId, results: (body.rules as Array<{ rule_id: string; rule_version: number }> | undefined ?? []).map((r) => ({ ruleId: r.rule_id, ruleVersion: r.rule_version, byAgent: {}, unversioned: false, since: null })) };
    case 'rule_actions': return { fleetId: base.fleetId, totals: { ...zero, blocked: 2, toldYou: 3, wouldAct: 4 }, byAgent: {}, byRule: {} };
    case 'alerts_get': return { fleetId: base.fleetId, slack: null, teams: null };
    case 'performance_index': return { summary: { models: [] } };
    case 'performance_fleet_hourly': return { hourly: [] };
    case 'agent_key_rule_get': if (!fleet.key) throw new Error('no rule'); return fleet.key;
    case 'agent_names_get': return { names: { 'night-batch': 'Night batch' } };
    case 'agent_key_readiness': if (!fleet.readiness) throw new Error('older engine'); return fleet.readiness;
    case 'agent_retire': if (fleet.retireFails) return null; return { success: true };
    default: return {};
  }
}

const realFetch = globalThis.fetch;
beforeEach(() => {
  asked = [];
  fleet = { rules: RULES, history: [], ruleTypes: ['spend_cap', 'loop_breaker', 'call_rate', 'model_allowlist', 'tool_list', 'model_route'], routePlan: PLAN, key: KEY, readiness: READINESS, retireFails: false };
  sessionStorage.clear();
  document.body.innerHTML = '';
  nav.params = new URLSearchParams();
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
    if (!url.includes('/api/fleet/engine')) return json({ actions: [] });
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    asked.push(body);
    try {
      const reply = engine(body);
      return reply === null ? json({ error: 'This fleet is closed.' }, 409) : json(reply);
    } catch { return json({ error: 'Unknown action' }, 400); }
  }) as typeof fetch;
});
afterEach(() => { globalThis.fetch = realFetch; });

const { default: ControlsPage } = await import('@/app/(citadel)/controls/page');

const settle = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
/** Mounts the page; unless `collapsed`, opens the Fleet settings rows (closed on arrival in the collapsed view) so their insides can be read. */
async function mount({ collapsed = false }: { collapsed?: boolean } = {}) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  await act(async () => { root.render(h(ControlsPage)); });
  await settle();
  if (!collapsed) {
    for (const b of el.querySelectorAll<HTMLButtonElement>('#ctl-set-route, #ctl-set-key')) {
      if (b.getAttribute('aria-expanded') === 'false') { await act(async () => { b.click(); }); await settle(); }
    }
  }
  const click = async (b: Element | null | undefined) => { expect(b, 'button').toBeTruthy(); await act(async () => { (b as HTMLElement).click(); }); await settle(); };
  const disc = (title: string) => [...el.querySelectorAll('button[aria-controls$="-panel"]')].find((b) => b.children[1]?.textContent === title) as HTMLButtonElement | undefined;
  const summary = (title: string) => disc(title)?.children[2]?.textContent ?? null;
  const panel = (title: string) => el.querySelector(`#${disc(title)!.getAttribute('aria-controls')}`) as HTMLElement;
  const settings = () => el.querySelector('section[aria-labelledby="ctl-fleet-settings"]');
  const keyRow = () => el.querySelector('[role="group"][aria-label="One key per agent"]');
  const button = (label: string, within: Element = el) => [...within.querySelectorAll('button')].find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
  const row = (needle: string) => [...el.querySelectorAll('button.ctl-row')].find((b) => b.textContent?.includes(needle)) as HTMLButtonElement;
  return { el, root, click, disc, summary, panel, settings, keyRow, button, row };
}
const actions = () => asked.map((b) => String(b.action));

describe('Controls, top to bottom', () => {
  it('tiles first, then Fleet settings, the rules for all agents, the closed rows in order, and the footer', async () => {
    const m = await mount({ collapsed: true });
    const main = m.el.querySelector('.ctl-main')!;
    const order = [...main.querySelectorAll('h2, :scope > p:last-child')].map((x) => x.textContent!.replace(/^›/, ''));
    expect(order).toEqual([
      'Rules by mode, now', 'Rule matches, last 7 days',
      'Fleet settings',
      'Rules for all agents',
      'Rules for specific agentsOnly night-batch has extra rules', 'Off and not set up1 · 1 off',
      'Model routing, by agent1 agent has a cheaper model · 1 has no recent calls',
      'One key per agent, by agent1 agent without its own key · 1 not seen yet · Mark retired · 1 retired · Undo',
      'Not covered: Claude Code signed in with OAuth.',
    ]);
    // On a calm day only Rules for all agents is open; every other list and setting is a closed row.
    expect([...m.el.querySelectorAll('button[aria-controls$="-panel"]')].map((b) => b.getAttribute('aria-expanded'))).toEqual(['false', 'false', 'false', 'false']);
    expect([...m.settings()!.querySelectorAll('button.wr-disc')].map((b) => [b.textContent, b.getAttribute('aria-expanded')])).toEqual([
      ['›Model routingnow Off', 'false'],
      ['›One key per agentnow Watch · 4 calls without own key', 'false'],
    ]);
    m.root.unmount();
  });

  it('with one agent picked: its own rules, the rules for all agents folded, no Model routing, and the tiles count its rules', async () => {
    nav.params = new URLSearchParams('agent=night-batch');
    const m = await mount();
    expect(m.el.querySelector('.ctl-card__title')!.textContent).toBe('Only for night-batch');
    expect(m.summary('Also covered by 3 rules for all agents')).toBe('1 Enforce · 2 Watch');
    // With an agent picked, its rules lead: Fleet settings comes after them and the folded rules for all agents, not above.
    const titles = [...m.el.querySelectorAll('.ctl-main .ctl-card__title')].map((x) => x.textContent);
    expect(titles.indexOf('Fleet settings')).toBeGreaterThan(titles.indexOf('Only for night-batch'));
    expect(m.disc('Also covered by 3 rules for all agents')!.compareDocumentPosition(m.settings()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(m.disc('Rules for specific agents')).toBeUndefined();
    // Model routing sets every agent, so it and its row are absent; One key per agent stays.
    expect(m.settings()!.querySelector('[aria-label="Model routing"]')).toBeNull();
    expect(m.disc('Model routing, by agent')).toBeUndefined();
    expect(m.keyRow()).toBeTruthy();
    expect(m.disc('One key per agent, by agent')).toBeTruthy();
    expect([...m.el.querySelectorAll('section')].find((x) => x.querySelector('h2')?.textContent === 'Rules by mode, now')!.textContent).toContain('1 Enforce · 3 Watch · 1 Off');
    m.root.unmount();
  });

  it('with no rules: the no-rules state and no tiles; the fleet’s settings still show', async () => {
    fleet.rules = [];
    const m = await mount();
    expect(m.el.textContent).toContain('No rules yet');
    expect(m.el.textContent).not.toContain('Rules by mode');
    expect(m.disc('Off and not set up')).toBeUndefined();
    expect(m.settings()!.querySelectorAll('h3.wr-disc__h')).toHaveLength(2);
    m.root.unmount();
  });

  it('"No rule blocks yet." ends there when the only rules that are on aren’t set up, and names the modes otherwise', async () => {
    fleet.rules = [rule('n1', 'tool_list', { params: { blockedTools: [] } }), rule('n2', 'call_rate', { mode: 'off', params: { maxCalls: 60 } })];
    const m = await mount();
    expect(m.el.querySelector('.ctl-amber')!.textContent).toBe('No rule blocks yet.');
    m.root.unmount();
    fleet.rules = [rule('n3', 'spend_cap', { params: { dailyCap: 40, scope: 'day', unit: 'dollars' } })];
    const w = await mount();
    expect(w.el.querySelector('.ctl-amber')!.textContent).toBe('No rule blocks yet. 1 Watch');
    w.root.unmount();
  });

  it('no Fleet settings card where neither setting applies', async () => {
    fleet.ruleTypes = ['spend_cap']; fleet.key = { applies: false, mode: 'off', since: null, summary: null };
    const m = await mount();
    expect(m.settings()).toBeNull();
    expect(m.disc('One key per agent, by agent')).toBeUndefined();
    expect(m.disc('Model routing, by agent')).toBeUndefined();
    m.root.unmount();
  });
});

describe('Controls: One key per agent, in Fleet settings and its closed row', () => {
  it('a link to a Fleet settings row (/controls#ctl-set-key, #ctl-set-route) opens it and lands on it once it has loaded', async () => {
    // Every observer on the page (charts too): a resize calls them all.
    const observers = new Set<() => void>();
    const onResize = () => { for (const cb of observers) cb(); };
    const RO = globalThis.ResizeObserver;
    vi.stubGlobal('ResizeObserver', class { cb: () => void; constructor(cb: () => void) { this.cb = cb; } observe() { observers.add(this.cb); } unobserve() {} disconnect() { observers.delete(this.cb); } });
    const scrolled: string[] = [];
    const spy = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) { scrolled.push(this.id); });
    try {
      for (const id of ['ctl-set-key', 'ctl-set-route']) {
        window.location.hash = `#${id}`;
        scrolled.length = 0;
        const m = await mount({ collapsed: true });
        expect(m.el.querySelector(`#${id}`)!.getAttribute('aria-expanded')).toBe('true');
        // The row is drawn only after the rules (and the setting) load: the page's growth brings it into view.
        await act(async () => { onResize(); });
        expect(scrolled).toContain(id);
        m.root.unmount();
      }
    } finally {
      spy.mockRestore();
      vi.stubGlobal('ResizeObserver', RO);
      window.location.hash = '';
    }
  });

  it('opens on arrival when Enforce is ready (a pending step), and its line says so; not otherwise', async () => {
    fleet.readiness = { ...READINESS, ready: true, blockers: [] };
    const m = await mount({ collapsed: true });
    const key = m.el.querySelector('#ctl-set-key')!;
    expect(key.getAttribute('aria-expanded')).toBe('true');
    expect(key.textContent).toBe('›One key per agentnow Watch · 4 calls without own key · Enforce ready');
    expect(m.keyRow()!.textContent).toContain('Ready. Calls without the agent’s own key will be refused.');
    // Model routing has no step waiting: it stays closed.
    expect(m.el.querySelector('#ctl-set-route')!.getAttribute('aria-expanded')).toBe('false');
    // Closed by hand, it stays closed.
    await m.click(key);
    expect(key.getAttribute('aria-expanded')).toBe('false');
    expect(m.keyRow()).toBeNull();
    m.root.unmount();
    fleet.readiness = READINESS;
    const calm = await mount({ collapsed: true });
    expect(calm.el.querySelector('#ctl-set-key')!.getAttribute('aria-expanded')).toBe('false');
    calm.root.unmount();
  });

  it('the row holds the switch, the count, the links and why Enforce isn’t open; the closed row holds the agents', async () => {
    const m = await mount();
    const row = m.keyRow()!;
    // The row's own line names it and its mode; the body doesn't repeat them.
    expect(row.querySelector('h3')).toBeNull();
    expect(m.el.querySelector('#ctl-set-key')!.textContent).toContain('now Watch');
    expect(row.textContent).toContain('Each agent needs its own WhiteRoom key. In Watch, calls without one are counted, not blocked.');
    expect(row.textContent).toContain('Since Nov 20, 4 calls came in without the agent’s own key.');
    expect(row.querySelector('a[href="/fleet-key#provider-keys"]')!.textContent).toContain('Create agent keys on Fleet key');
    expect(row.querySelector('a[href="/fleet-key#gateway-keys"]')).toBeTruthy();
    expect(row.textContent).toContain('You can use the same provider key for each.');
    expect(row.textContent).toContain('Not ready yet. Enforce opens after 7 days in Watch with every agent on its own key.');
    expect(row.textContent).toContain('4 calls in the last 7 days came in without the agent’s own key.');
    expect([...row.querySelectorAll('[role="radio"], .wr-seg__item')].map((b) => b.textContent)).toEqual(['Off', 'Watch', 'Enforce']);
    // The per-agent lists and their actions are in the closed row only, and its one line names each action.
    expect(row.textContent).not.toContain('Mark retired');
    expect(row.textContent).not.toContain('Night batch');
    expect(m.summary('One key per agent, by agent')).toBe('1 agent without its own key · 1 not seen yet · Mark retired · 1 retired · Undo');
    expect(m.panel('One key per agent, by agent').hidden).toBe(true);
    expect(m.panel('One key per agent, by agent').textContent).toBe('');
    await m.click(m.disc('One key per agent, by agent'));
    const body = m.panel('One key per agent, by agent');
    expect(body.querySelector('a[href="/agents/night-batch"]')!.textContent).toBe('Night batch');
    expect(body.textContent).toContain('Shared key');
    expect(body.querySelector('a[href="/agents/day-desk"]')).toBeTruthy();
    expect([...body.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Mark retired', 'Undo']);
    // One setting on the page, never two copies of it.
    expect(m.el.querySelectorAll('[role="group"][aria-label="One key per agent"]')).toHaveLength(1);
    m.root.unmount();
  });

  it('Mark retired acts from the closed row as it did from the card, then reads the three once more', async () => {
    const m = await mount();
    await m.click(m.disc('One key per agent, by agent'));
    const before = asked.length;
    await m.click(m.button('Mark retired', m.panel('One key per agent, by agent')));
    expect(asked[before]).toMatchObject({ action: 'agent_retire', agent_id: 'day-desk', retired: true });
    expect(actions().slice(before + 1).sort()).toEqual(['agent_key_readiness', 'agent_key_rule_get', 'agent_names_get']);
    // A refusal is said beside the button that was pressed, as an alert, and nowhere else; the closed row stays as the person left it.
    fleet.retireFails = true;
    await m.click(m.button('Undo', m.panel('One key per agent, by agent')));
    expect(m.panel('One key per agent, by agent').querySelector('[role="alert"]')!.textContent).toBe('This fleet is closed.');
    expect(m.keyRow()!.querySelector('[role="alert"]')).toBeNull();
    expect(m.disc('One key per agent, by agent')!.getAttribute('aria-expanded')).toBe('true');
    m.root.unmount();
  });

  it('says what it knows: counts not available, not recorded yet, every call on its own key, and "or more" when the list is cut short', async () => {
    const withSummary = (over: Record<string, unknown> | null) => ({ ...KEY, summary: over === null ? null : { ...KEY.summary, ...over } });
    fleet.readiness = null;
    for (const [key, line, sum] of [
      [withSummary(null), 'The counts aren’t available right now.', 'Counts aren’t available right now'],
      [withSummary({ recorded: false }), 'Calls aren’t recorded with their key yet. Counts start after the next update.', 'Calls aren’t recorded with their key yet'],
      [withSummary({ unboundCalls: 0, agents: [] }), 'Since Nov 20, every call came in on the agent’s own key.', 'Every call came in on the agent’s own key'],
      [withSummary({ truncated: true }), 'Since Nov 20, 4 calls came in without the agent’s own key.', '1 or more agents without their own key'],
    ] as const) {
      fleet.key = key;
      const m = await mount();
      expect(m.keyRow()!.textContent, sum).toContain(line);
      expect(m.summary('One key per agent, by agent')).toBe(sum);
      // An engine without readiness offers no Enforce.
      expect(m.keyRow()!.textContent).not.toContain('Enforce');
      m.root.unmount();
    }
    // Off counts the last 7 days, in today's words.
    fleet.key = { ...KEY, mode: 'off', since: null };
    const off = await mount();
    expect(off.el.querySelector('#ctl-set-key')!.textContent).toContain('now Off');
    expect(off.keyRow()!.textContent).toContain('In the last 7 days, 4 calls came in without the agent’s own key.');
    off.root.unmount();
  });
});

describe('Controls: Recent changes, grouped by rule', () => {
  const entry = (id: string, ruleId: string, ruleType: string, description: string, minutesAgo: number, more: Record<string, unknown> = {}) => ({ id, ruleId, ruleType, description, by: 'user:u1', time: at(minutesAgo), ...more });

  it('changes next to each other to the same rule show the newest, then "N earlier changes", each with its own Undo', async () => {
    fleet.rules = RULES.map((r) => (r.id === 'r4' ? { ...r, version: 4 } : r));
    fleet.history = [
      entry('h6', 'r4', 'spend_cap', 'Settings updated', 1, { before: snap(30), after: snap(40) }),
      entry('h5', 'r4', 'spend_cap', 'Settings updated', 2, { before: snap(20), after: snap(30) }),
      entry('h4', 'r4', 'spend_cap', 'Off → Watch', 3, { before: snap(20, 'off'), after: snap(20) }),
      entry('h3', 'r1', 'loop_breaker', 'Watch → Enforce', 4),
      entry('h2', 'r4', 'spend_cap', 'Added new Spend cap rule', 5),
      entry('h1', 'r9', 'spend_cap', 'Removed Spend cap rule', 6),
      entry('h0', 'r1', 'loop_breaker', 'Added new Loop breaker rule', 7),
    ];
    const m = await mount();
    const aside = m.el.querySelector('aside[aria-label="Rule details"]')!;
    const lines = () => [...aside.querySelectorAll('time')].map((t) => t.parentElement!.firstElementChild!.textContent);
    // Six entries still count; the seventh isn't shown. r4's three in a row fold to one line; its older Added, after another rule's change, is its own line.
    expect(lines()).toEqual(['Spend cap · Settings updated · a teammate', 'Loop breaker · Watch → Enforce · a teammate', 'Spend cap added · a teammate', 'Spend cap removed · a teammate']);
    const more = m.button('2 earlier changes to Spend cap', aside)!;
    expect(more.getAttribute('aria-expanded')).toBe('false');
    // Only the newest change to the rule can be undone, and its Undo is that entry's own. No Undo for a group.
    expect([...aside.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Undo this change', '2 earlier changes to Spend cap']);
    await m.click(more);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    expect(lines()).toEqual(['Spend cap · Settings updated · a teammate', 'Spend cap · Settings updated · a teammate', 'Spend cap · Off → Watch · a teammate', 'Loop breaker · Watch → Enforce · a teammate', 'Spend cap added · a teammate', 'Spend cap removed · a teammate']);
    expect(aside.querySelectorAll('time')).toHaveLength(6);
    // Undo acts on its own entry: the settings from before the newest change, $30.
    await m.click(m.button('Undo this change', aside));
    expect(m.el.textContent).toContain('The settings from before that change are filled in. Check them, then Save.');
    await m.click(m.button('Change'));
    expect((m.el.querySelector('input[aria-label="Spend limit"]') as HTMLInputElement).value).toBe('30');
    m.root.unmount();
  });

  it('two rules of the same kind are never folded together', async () => {
    fleet.history = [entry('h2', 'r4', 'spend_cap', 'Added new Spend cap rule', 1), entry('h1', 'r9', 'spend_cap', 'Removed Spend cap rule', 2)];
    const m = await mount();
    const aside = m.el.querySelector('aside[aria-label="Rule details"]')!;
    expect(aside.querySelectorAll('time')).toHaveLength(2);
    expect(aside.textContent).not.toContain('earlier change');
    m.root.unmount();
  });
});

describe('Controls: a long condition on a rule row', () => {
  it('is counted by its type, with the full text for screen readers and in the editor; a short one is unchanged', async () => {
    const m = await mount();
    const models = m.row('Model allowlist');
    expect(models.querySelector('[aria-hidden="true"]')!.textContent).toBe('7 models allowed');
    expect(models.querySelector('.ctl-row__main .wr-sr-only')!.textContent).toBe(`Only ${MODELS.join(', ')}`);
    const tools = m.row('Tool list');
    // One long name stays in view, whole: the row still says which tool.
    expect(tools.querySelector('.ctl-row__main .wr-sr-only')).toBeNull();
    expect(tools.textContent).toContain('delete_every_record_in_the_archive_store_without_asking_first');
    // Scope, count and mode stay on the row, and the bar for a rule in Enforce.
    expect(models.querySelector('.ctl-mtag')!.textContent).toBe('Watch');
    expect(m.row('Loop breaker').className).toContain('is-block');
    expect(m.row('Loop breaker').querySelector('.ctl-row__main .wr-sr-only')).toBeNull();
    expect(m.row('Loop breaker').textContent).toContain('Same call 100× in a run');
    await m.click(models);
    expect(m.el.querySelector('aside[aria-label="Edit rule"]')!.textContent).toContain(MODELS.join(', '));
    m.root.unmount();
  });
});
