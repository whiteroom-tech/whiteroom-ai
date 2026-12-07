// @vitest-environment happy-dom
// Compliance checks: an agent's count of settings that didn't pass opens the
// list of those settings under its row, each with its fix and where to make
// it. All agents, rows and ids are made up.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@/lib/agent-register-actions', () => ({ loadAgentRegister: async () => ({ ok: false, kind: 'hidden', error: 'test' }), saveAgentRegister: async () => ({ ok: false, error: 'test' }) }));
vi.mock('@/lib/review-actions', () => ({ reviewSignerNames: async () => ({}) }));
vi.mock('@/hooks/useFleetAuth', () => ({ useFleetAuth: () => ({ status: 'authenticated', fleetId: 'f1' }) }));
vi.mock('@/lib/pack-actions', () => ({ loadPackStatus: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/compliance', useSearchParams: () => new URLSearchParams('') }));

const { IndustryStatus } = await import('@/components/audit/IndustryChecks');
const { agentGapLink, agentGaps } = await import('@/lib/packs');
const { SAMPLE_NOW, sampleView } = await import('@/app/dev/industry/sample');
type Check = import('@/lib/whiteroom/types').PackCheckResult;

let root: Root | null = null;
let el: HTMLElement;
async function mount(node: React.ReactElement) {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => { root!.render(node); });
}
const click = (b: Element | undefined | null) => act(async () => { (b as HTMLElement).click(); });
afterEach(() => { act(() => root?.unmount()); root = null; el?.remove(); });

const check = (id: string, x: Partial<Check>): Check => ({
  id, check: id, evidence: 'configuration', scope: 'agent', evaluatedBy: 'engine', status: 'not_passed', label: `Row ${id}`, fix: `Fix ${id}.`,
  question: null, refs: [], reason: null, rules: [], agents: null, coverage: null, limits: [], ...x,
});
const CHECKS = [
  check('r.key', { check: 'own_key_enforced', scope: 'fleet', status: 'not_set_up' }),
  check('r.named', { check: 'agent_named' }),
  check('r.allow', { check: 'model_allowlist_enforced', rules: [{ id: 'gr_1', version: 1 }] }),
  check('r.ok', { status: 'passed' }),
];
/** The sample view with its first agent failing r.named and r.allow, and r.key not set up. */
function view(extra: object = {}) {
  const v = sampleView({ checks: CHECKS });
  const [first, ...rest] = v.status.agents.items;
  const agent = { ...first, notPassed: ['r.allow', 'r.named'], notSetUp: ['r.key'], rows: { ...first.rows, notPassed: 2, notSetUp: 1 } };
  return { agent, view: { ...v, status: { ...v.status, agents: { ...v.status.agents, items: [agent, ...rest] } }, ...extra } };
}
const toggle = (id: string) => el.querySelector(`[data-agent-gaps-toggle="${id}"]`);
const list = (id: string) => el.querySelector(`[data-agent-gaps="${id}"]`);

describe('agentGaps', () => {
  it('lists the agent\'s rows in the reply\'s order with each one\'s own status, and skips an id the reply lacks', () => {
    const got = agentGaps({ notPassed: ['r.allow', 'r.named', 'r.gone'], notSetUp: ['r.key'] }, CHECKS);
    expect(got.map((g) => [g.check.id, g.status])).toEqual([['r.key', 'not_set_up'], ['r.named', 'not_passed'], ['r.allow', 'not_passed']]);
  });
  it('links a row fixed on the agent\'s page to this agent, and any other row to its own place', () => {
    expect(agentGapLink(CHECKS[1], 'a b')).toEqual({ href: '/agents/a%20b', label: 'Open the agent' });
    expect(agentGapLink(CHECKS[2], 'a')).toEqual({ href: '/controls?rule=gr_1', label: 'Open the rule' });
    expect(agentGapLink(CHECKS[0], 'a')).toEqual({ href: '/controls', label: 'Open Controls' });
  });
});

describe('the row\'s drill-down', () => {
  it('is closed until the count is pressed, then lists each setting with its fix, status and link', async () => {
    const { agent, view: v } = view();
    await mount(h(IndustryStatus, { view: v, now: SAMPLE_NOW }));
    const t = toggle(agent.agentId)!;
    expect(t.textContent).toContain('2 didn’t pass · 1 not set up');
    expect(t.getAttribute('aria-expanded')).toBe('false');
    expect(list(agent.agentId)).toBeNull();
    await click(t);
    expect(toggle(agent.agentId)!.getAttribute('aria-expanded')).toBe('true');
    const lines = [...list(agent.agentId)!.querySelectorAll('li')].map((li) => li.textContent);
    expect(lines).toEqual([
      'Row r.key Fix r.key. Applies to every agent.Not set upOpen Controls',
      'Row r.named Fix r.named.Didn’t passOpen the agent',
      'Row r.allow Fix r.allow.Didn’t passOpen the rule',
    ]);
    expect(list(agent.agentId)!.querySelector('a[href^="/agents/"]')!.getAttribute('href')).toBe(`/agents/${encodeURIComponent(agent.agentId)}`);
    // The link to the full review stays.
    expect(el.querySelector('[data-review-details]')).not.toBeNull();
    await click(toggle(agent.agentId));
    expect(list(agent.agentId)).toBeNull();
  });
  it('names the open list on its button, and opening another agent closes the first', async () => {
    const { agent, view: v } = view();
    const other = { ...v.status.agents.items[1], notPassed: ['r.named'], notSetUp: [], rows: { ...v.status.agents.items[1].rows, notPassed: 1, notSetUp: 0 } };
    const two = { ...v, status: { ...v.status, agents: { ...v.status.agents, items: [agent, other, ...v.status.agents.items.slice(2)] } } };
    await mount(h(IndustryStatus, { view: two, now: SAMPLE_NOW }));
    expect(toggle(agent.agentId)!.hasAttribute('aria-controls')).toBe(false);
    await click(toggle(agent.agentId));
    expect(toggle(agent.agentId)!.getAttribute('aria-controls')).toBe(list(agent.agentId)!.id);
    await click(toggle(other.agentId));
    expect(list(agent.agentId)).toBeNull();
    expect(toggle(agent.agentId)!.getAttribute('aria-expanded')).toBe('false');
    expect([...list(other.agentId)!.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['Row r.named Fix r.named.Didn’t passOpen the agent']);
  });
  it('gives no link to the tools row on a page without that row', async () => {
    const v = sampleView({ checks: [check('r.tools', { check: 'tools_tagged', scope: 'fleet', status: 'not_set_up' })] });
    const [first, ...rest] = v.status.agents.items;
    const agent = { ...first, notPassed: [], notSetUp: ['r.tools'], rows: { ...first.rows, notPassed: 0, notSetUp: 1 } };
    await mount(h(IndustryStatus, { view: { ...v, status: { ...v.status, agents: { ...v.status.agents, items: [agent, ...rest] } } }, now: SAMPLE_NOW }));
    await click(toggle(agent.agentId));
    expect(list(agent.agentId)!.querySelectorAll('li')).toHaveLength(1);
    expect(list(agent.agentId)!.querySelectorAll('a')).toHaveLength(0);
  });
  it('gives a reviewer the list without links', async () => {
    const { agent, view: v } = view({ reviewer: true });
    await mount(h(IndustryStatus, { view: v, now: SAMPLE_NOW }));
    await click(toggle(agent.agentId));
    expect(list(agent.agentId)!.querySelectorAll('li')).toHaveLength(3);
    expect(list(agent.agentId)!.querySelectorAll('a')).toHaveLength(0);
  });
  it('keeps the plain count when the reply names no rows for the agent', async () => {
    const { agent, view: v } = view();
    const bare = { ...v, status: { ...v.status, agents: { ...v.status.agents, items: v.status.agents.items.map((a) => (a.agentId === agent.agentId ? { ...a, notPassed: [], notSetUp: [] } : a)) } } };
    await mount(h(IndustryStatus, { view: bare, now: SAMPLE_NOW }));
    expect(toggle(agent.agentId)).toBeNull();
    expect(el.textContent).toContain('2 didn’t pass · 1 not set up');
  });
});
