// @vitest-environment happy-dom
// Controls asks the engine for a fixed set of reads on first load, each once,
// and none after that until the person does something (the page has no poll).
// The page's layout can change; this list must not grow (polish spec 3.2, "No
// added requests"). One key per agent's three reads feed both its setting row
// and its closed row.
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
// No key in the browser: every read goes through the same-origin route, where it can be counted.
vi.mock('@/hooks/useFleetAuth', () => ({ useFleetAuth: () => ({ status: 'authenticated', fleetId: 'fleet-made-up', authKey: undefined, resetSession: vi.fn() }) }));
// The org baseline self-heal is a server action: the page calls it once per fleet, and it changes nothing here.
vi.mock('@/lib/org-baseline-heal', () => ({ checkOrgRules: vi.fn(async () => false) }));
// Org baseline rules' reads are server actions; with WR_ORG_BASELINE unset they answer "off" before asking who's signed in.
vi.mock('@/auth', () => ({ auth: async () => null }));

const base = { fleetId: 'fleet-made-up', version: 1, changedBy: 'test', changedAt: '2026-10-20T00:00:00Z' };
const RULES = [
  { ...base, id: 'r1', ruleType: 'loop_breaker', mode: 'enforce', response: 'block', appliesTo: 'all', params: { threshold: 100, scope: 'run', ignoreTools: [] } },
  { ...base, id: 'r2', ruleType: 'spend_cap', mode: 'watch', response: 'block', appliesTo: ['night-batch'], params: { dailyCap: 40, scope: 'day', unit: 'dollars' } },
  { ...base, id: 'r3', ruleType: 'call_rate', mode: 'off', response: 'block', appliesTo: 'all', params: { maxCalls: 60 } },
];
const zero = { blocked: 0, paused: 0, stopped: 0, toldYou: 0, wouldAct: 0 };
const PLAN = { pairs: [{ requested: 'big-model', target: 'small-model', agents: ['night-batch'] }], noCheaper: [], paired: [], idle: ['day-desk'] };

function engine(body: Record<string, unknown>): unknown {
  switch (body.action) {
    case 'governance_list': return { fleetId: base.fleetId, rules: RULES, history: [], agents: ['day-desk', 'night-batch'], govV1: true, ruleTypes: ['spend_cap', 'loop_breaker', 'call_rate', 'model_route'], routePlan: PLAN };
    case 'rule_would_act': return { fleetId: base.fleetId, results: (body.rules as Array<{ rule_id: string; rule_version: number }> | undefined ?? []).map((r) => ({ ruleId: r.rule_id, ruleVersion: r.rule_version, byAgent: {}, unversioned: false, since: null })) };
    case 'rule_actions': return { fleetId: base.fleetId, totals: { ...zero, blocked: 2, toldYou: 3 }, byAgent: {}, byRule: {} };
    case 'alerts_get': return { fleetId: base.fleetId, slack: null, teams: null };
    case 'performance_index': return { summary: { models: [] } };
    case 'performance_fleet_hourly': return { hourly: [] };
    case 'agent_key_rule_get': return {
      applies: true, mode: 'watch', since: '2026-11-20T10:00:00.000Z',
      summary: { from: '2026-11-20T10:00:00.000Z', to: '2026-11-24T10:00:00.000Z', recorded: true, unboundCalls: 4, byCredential: { fleet_key: 4, none: 0, session: 0, not_recorded: 0 },
        agents: [{ agentId: 'night-batch', boundCalls: 0, unboundCalls: 4, unboundCredentials: ['fleet_key'], lastUnboundAt: null }], truncated: false },
    };
    case 'agent_names_get': return { names: {} };
    case 'agent_key_readiness': return { ready: false, mode: 'watch', from: null, to: '2026-11-24T10:00:00.000Z', observationDays: 7, agents: [], retired: [], truncated: false, token: 't', blockers: [{ kind: 'agents_not_seen', agentIds: ['day-desk'] }] };
    default: return {};
  }
}

let asked: string[] = [];
const realFetch = globalThis.fetch;
beforeEach(() => {
  asked = [];
  sessionStorage.clear();
  document.body.innerHTML = '';
  nav.params = new URLSearchParams();
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (url.includes('/api/fleet/engine')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      asked.push(String(body.action));
      return json(engine(body));
    }
    asked.push(url.replace(/\?.*$/, ''));
    return json({ actions: [] });
  }) as typeof fetch;
});
afterEach(() => { globalThis.fetch = realFetch; vi.useRealTimers(); });

const { default: ControlsPage } = await import('@/app/(citadel)/controls/page');

const settle = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
async function mount() {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  await act(async () => { root.render(h(ControlsPage)); });
  await settle();
  return { el, root };
}

/** What the page asked for on first load before the polish pass (main at f8cefccc), each once. */
const FIRST_LOAD = [
  '/api/fleet/control-actions', 'agent_key_readiness', 'agent_key_rule_get', 'agent_names_get', 'alerts_get',
  'governance_list', 'performance_fleet_hourly', 'performance_index', 'rule_actions', 'rule_would_act',
];

describe('Controls: reads on first load and after', () => {
  it('asks for each read once on first load, the same ten as before the new layout', async () => {
    const m = await mount();
    expect(m.el.textContent).toContain('Rules for all agents');
    expect([...asked].sort()).toEqual(FIRST_LOAD);
    m.root.unmount();
  });

  it('asks for the same reads with one agent picked', async () => {
    nav.params = new URLSearchParams('agent=night-batch');
    const m = await mount();
    expect(m.el.textContent).toContain('Only for night-batch');
    expect([...asked].sort()).toEqual(FIRST_LOAD);
    m.root.unmount();
  });

  it('has no poll: nothing more is asked while the page sits open, or when a closed row is opened', async () => {
    const m = await mount();
    const first = asked.length;
    vi.useFakeTimers();
    await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60_000); });
    vi.useRealTimers();
    for (const b of m.el.querySelectorAll<HTMLButtonElement>('button[aria-expanded="false"]')) await act(async () => { b.click(); });
    await settle();
    expect(asked.length).toBe(first);
    m.root.unmount();
  });
});
