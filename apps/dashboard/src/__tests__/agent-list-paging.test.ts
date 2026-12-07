// @vitest-environment happy-dom
// Agent lists show 12 at a time: the paging rules, the shared pager, and
// Overview's Agents section (cards and table). Compliance checks and Data and
// Risk use the same pager; their own tests page them (compliance-status-render,
// industry-checks-render, data-risk-screen).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { AGENTS_PER_PAGE, pageOf, pageOfIndex, pageRange, pageSpan } from '@whiteroom/ui/paging';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('@/auth', () => ({ auth: async () => null, signIn: vi.fn(), signOut: vi.fn(), handlers: {} }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }));

const { Pager } = await import('@whiteroom/ui');
const { HomeView } = await import('@/components/home/HomeContent');
const packs = await import('@/lib/packs');
const riskView = await import('@/lib/data-risk-view');
type AgentInfo = import('@/lib/whiteroom/types').AgentInfo;
type FleetReport = import('@/lib/whiteroom/types').FleetReport;
type AgentsView = import('@/components/home/HomeContent').AgentsView;

let root: Root | null = null;
let el: HTMLElement;
async function mount(node: React.ReactElement) {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
  await act(async () => { root!.render(node); });
}
const rerender = (node: React.ReactElement) => act(async () => { root!.render(node); });
afterEach(() => { act(() => root?.unmount()); root = null; el?.remove(); });
const q = <T extends HTMLElement = HTMLElement>(sel: string) => el.querySelector<T>(sel);
const all = (sel: string) => [...el.querySelectorAll<HTMLElement>(sel)];
const btn = (word: 'Previous' | 'Next') => all('[data-pager] button').find((b) => b.textContent!.includes(word)) as HTMLButtonElement;
const click = (b: HTMLElement) => act(async () => { b.click(); });
const range = () => q('[data-pager-range]')?.textContent ?? null;
const said = () => q('[data-pager] [role="status"]')?.textContent ?? null;

describe('the paging rules', () => {
  it('a page is 12 agents, on every agent list', () => {
    expect(AGENTS_PER_PAGE).toBe(12);
    expect(packs.AGENTS_PER_PAGE).toBe(12);
    expect(packs.agentPage(Array.from({ length: 30 }, (_, i) => i), 0).rows).toHaveLength(12);
    expect(riskView.riskPage(Array.from({ length: 30 }, (_, i) => i), 0).rows).toHaveLength(12);
  });

  it('cuts a list into pages and says where the page sits', () => {
    const items = Array.from({ length: 47 }, (_, i) => i);
    expect(pageOf(items, 0)).toMatchObject({ page: 0, pages: 4, from: 1, to: 12, total: 47 });
    expect(pageOf(items, 1).rows).toEqual(items.slice(12, 24));
    expect(pageOf(items, 3)).toMatchObject({ from: 37, to: 47 });
    expect(pageOf(items, 3).rows).toHaveLength(11);
  });

  it('7 and 12 agents are one page; 13 is two', () => {
    expect(pageSpan(7, 0).pages).toBe(1);
    expect(pageSpan(12, 0).pages).toBe(1);
    expect(pageSpan(13, 0).pages).toBe(2);
    expect(pageSpan(13, 1)).toMatchObject({ from: 13, to: 13 });
    expect(pageSpan(1000, 0).pages).toBe(84);
  });

  it('holds a page inside the pages there are: past the end, below zero, not a number, an empty list', () => {
    expect(pageSpan(25, 99).page).toBe(2);
    expect(pageSpan(25, -3).page).toBe(0);
    expect(pageSpan(25, Number.NaN).page).toBe(0);
    expect(pageSpan(25, 1.9).page).toBe(1);
    expect(pageOf([], 4)).toMatchObject({ page: 0, pages: 1, from: 0, to: 0, total: 0, rows: [] });
  });

  it('finds the page that holds a row, so a link to an agent can open it', () => {
    expect(pageOfIndex(0)).toBe(0);
    expect(pageOfIndex(11)).toBe(0);
    expect(pageOfIndex(12)).toBe(1);
    expect(pageOfIndex(999)).toBe(83);
    expect(pageOfIndex(-1)).toBe(0);
    const agents = Array.from({ length: 40 }, (_, i) => ({ agentId: `a${String(i).padStart(2, '0')}`, name: null }));
    const at = riskView.pageOfAgent(agents, 'a30');
    expect(riskView.riskPage(agents, at).rows.map((a) => a.agentId)).toContain('a30');
  });

  it('words the range with thousands separators', () => {
    expect(pageRange(pageSpan(47, 1))).toBe('13–24 of 47');
    expect(pageRange(pageSpan(1000, 83))).toBe('997–1,000 of 1,000');
  });
});

function Paged({ total, start = 0, onPage = () => {} }: { total: number; start?: number; onPage?: (p: number) => void }) {
  const [page, setPage] = useState(start);
  return h('div', null, h('h2', { id: 'list-top' }, 'Agents'), h(Pager, { label: 'Agents', page, total, anchorId: 'list-top', onPage: (p: number) => { onPage(p); setPage(p); } }));
}

describe('the pager', () => {
  it('is not there at all while the list fits on one page', async () => {
    for (const total of [0, 7, 12]) {
      await mount(h(Paged, { total }));
      expect(q('[data-pager]')).toBeNull();
      expect(all('button')).toHaveLength(0);
      act(() => root?.unmount()); root = null; el.remove();
    }
  });

  it('shows Previous, the range and Next as real, named buttons', async () => {
    await mount(h(Paged, { total: 47 }));
    expect(q('nav[data-pager]')!.getAttribute('aria-label')).toBe('Agents pages');
    expect(all('[data-pager] button').map((b) => [b.tagName, b.getAttribute('type'), b.textContent, b.getAttribute('aria-label')])).toEqual([
      ['BUTTON', 'button', '‹ Previous', 'Previous 12 agents'], ['BUTTON', 'button', 'Next ›', 'Next 12 agents'],
    ]);
    expect(range()).toBe('1–12 of 47');
    // The range sits between the two buttons.
    expect([...q('[data-pager]')!.children].map((c) => c.tagName)).toEqual(['BUTTON', 'SPAN', 'BUTTON', 'SPAN']);
  });

  it('is off at each end without leaving the tab order, and an off button does nothing', async () => {
    const onPage = vi.fn();
    await mount(h(Paged, { total: 25, onPage }));
    expect(btn('Previous').getAttribute('aria-disabled')).toBe('true');
    expect(btn('Next').getAttribute('aria-disabled')).toBeNull();
    expect(btn('Previous').disabled).toBe(false);
    await click(btn('Previous'));
    expect(onPage).not.toHaveBeenCalled();
    await click(btn('Next'));
    await click(btn('Next'));
    expect(range()).toBe('25–25 of 25');
    expect(btn('Next').getAttribute('aria-disabled')).toBe('true');
    expect(btn('Previous').getAttribute('aria-disabled')).toBeNull();
    await click(btn('Next'));
    expect(onPage.mock.calls.map((c) => c[0])).toEqual([1, 2]);
  });

  it('says the new range after a press, and nothing before one', async () => {
    await mount(h(Paged, { total: 47 }));
    expect(q('[data-pager] [role="status"]')!.getAttribute('aria-live')).toBe('polite');
    expect(said()).toBe('');
    await click(btn('Next'));
    expect(said()).toBe('Showing 13–24 of 47');
    await click(btn('Previous'));
    expect(said()).toBe('Showing 1–12 of 47');
  });

  it('keeps focus on the button pressed, also when that press reaches the end', async () => {
    await mount(h(Paged, { total: 13 }));
    btn('Next').focus();
    await click(btn('Next'));
    expect(btn('Next').getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(btn('Next'));
  });

  it('a list that changes on its own is not announced, and a page past the end shows the last one', async () => {
    await mount(h(Pager, { label: 'Agents', page: 3, total: 47, onPage: () => {} }));
    expect(range()).toBe('37–47 of 47');
    await rerender(h(Pager, { label: 'Agents', page: 3, total: 30, onPage: () => {} }));
    expect(range()).toBe('25–30 of 30');
    expect(said()).toBe('');
    await rerender(h(Pager, { label: 'Agents', page: 3, total: 9, onPage: () => {} }));
    expect(q('[data-pager]')).toBeNull();
  });
});

// ── Overview ─────────────────────────────────────────────────────────────
const idle = (agentId: string): AgentInfo => ({ agentId, status: 'idle', currentShift: null, lastShift: { watchNumber: 2, tasksCompleted: 3, tokensUsed: 0, minutesWorked: 0 } });
const fleet = (n: number): AgentInfo[] => Array.from({ length: n }, (_, i) => idle(`agent-${String(i + 1).padStart(4, '0')}`));
const reportOf = (agents: AgentInfo[]): FleetReport => ({
  fleetId: 'acme', agentCount: agents.length, holds: {},
  status: { working: [], resting: [], idle: agents.map((a) => a.agentId), handover_out: [] },
  totals: { workMinutes: 0, tokens: 0, tasks: 0, handovers: 0 },
  energySavings: { compressionRatio: 0, estimatedTokensSaved: 0, estimatedCostSaved: '$0', totalCostSaved: '$0', estimatedEnergySaved: '0 kWh', formula: '' },
  compliance: { allAgentsWithinLimits: true, restingAgentsCount: 0, laborScore: '100%' },
});
const weekOf = (agents: AgentInfo[]) => ({
  calls: 10, costUsd: 1, partial: false, rules: null,
  // The later the agent, the more input: "Most input" turns the list round.
  agents: Object.fromEntries(agents.map((a, i) => [a.agentId, { input: 1000 * (i + 1), saved: 10 }])),
});
function Home({ agents, start = 'cards' }: { agents: AgentInfo[]; start?: AgentsView }) {
  const [view, setView] = useState<AgentsView>(start);
  return h(HomeView, { report: reportOf(agents), agents, changes: [], today: { calls: 5, costUsd: 1 }, failing: false, view, onViewChange: setView, liveFeed: null, week: weekOf(agents) });
}
const names = () => all('.wr-agent-card__name, .wr-home-table__name').map((a) => a.textContent);
const setValue = async (input: HTMLInputElement | HTMLSelectElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(input instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
});
const find = () => q<HTMLInputElement>('input[aria-label="Find an agent"]')!;
const sort = () => q<HTMLSelectElement>('select')!;
const viewRadio = (label: string) => all('[role="radio"]').find((r) => r.textContent === label)!;

describe('Overview’s agent list', () => {
  for (const view of ['cards', 'table'] as const) {
    it(`${view}: 7 and 12 agents show whole, with no pager`, async () => {
      for (const n of [7, 12]) {
        await mount(h(Home, { agents: fleet(n), start: view }));
        expect(names()).toHaveLength(n);
        expect(q('[data-pager]')).toBeNull();
        act(() => root?.unmount()); root = null; el.remove();
      }
    });

    it(`${view}: 13, 25 and 1,000 agents show 12, and the heading still counts the fleet`, async () => {
      for (const n of [13, 25, 1000]) {
        await mount(h(Home, { agents: fleet(n), start: view }));
        expect(names()).toHaveLength(12);
        expect(range()).toBe(`1–12 of ${n.toLocaleString('en-US')}`);
        expect(q('.wr-home-count')!.textContent).toBe(String(n));
        // Agents working: none of the whole fleet, not of the page.
        expect(el.textContent).toContain(`/ ${n}`);
        act(() => root?.unmount()); root = null; el.remove();
      }
    });

    it(`${view}: Next and Previous move through the fleet, 12 at a time`, async () => {
      await mount(h(Home, { agents: fleet(25), start: view }));
      await click(btn('Next'));
      expect(names()).toEqual(fleet(25).slice(12, 24).map((a) => a.agentId));
      expect(said()).toBe('Showing 13–24 of 25');
      await click(btn('Next'));
      expect(names()).toEqual(['agent-0025']);
      await click(btn('Previous'));
      expect(range()).toBe('13–24 of 25');
    });
  }

  it('the pager comes after the list, inside the Agents section', async () => {
    await mount(h(Home, { agents: fleet(25) }));
    const section = q('section[aria-labelledby="home-agents"]')!;
    const pager = section.querySelector('[data-pager]')!;
    expect(pager).not.toBeNull();
    expect(section.querySelector('.wr-home-agents')!.compareDocumentPosition(pager) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('sorts the whole fleet before paging: an agent needing attention is on page 1 wherever the fleet lists it', async () => {
    const agents = fleet(40);
    agents[39] = { ...agents[39], hold: { state: 'paused', by: 'dashboard', reason: null, at: '2026-12-06T10:00:00Z' } };
    agents[30] = { ...agents[30], status: 'working', currentShift: { watchNumber: 1, tasksCompleted: 1, minutesWorked: 1, tokensUsed: 0 } };
    await mount(h(Home, { agents }));
    expect(names().slice(0, 2).sort()).toEqual(['agent-0031', 'agent-0040']);
  });

  it('a new sort applies to the whole fleet and returns to page 1', async () => {
    await mount(h(Home, { agents: fleet(30) }));
    await click(btn('Next'));
    expect(range()).toBe('13–24 of 30');
    await setValue(sort(), 'input');
    expect(range()).toBe('1–12 of 30');
    // Most input first: the fleet's last agents, which page 1 did not hold before.
    expect(names()[0]).toBe('agent-0030');
    await click(btn('Next'));
    expect(names()[0]).toBe('agent-0018');
  });

  it('search covers the whole fleet, then pages what matches, and returns to page 1', async () => {
    await mount(h(Home, { agents: fleet(47) }));
    await click(btn('Next'));
    await click(btn('Next'));
    // An agent on page 4 is found from page 3.
    await setValue(find(), 'agent-0047');
    expect(names()).toEqual(['agent-0047']);
    expect(q('[data-pager]')).toBeNull();
    expect(q('.wr-home-count')!.textContent).toBe('47');
    // "1": 0001, 0010 to 0019, 0021, 0031, 0041.
    await setValue(find(), '1');
    expect(range()).toBe('1–12 of 14');
    await click(btn('Next'));
    expect(names()).toEqual(['agent-0031', 'agent-0041']);
    await setValue(find(), '');
    expect(range()).toBe('1–12 of 47');
    await setValue(find(), 'nothing-like-this');
    expect(el.textContent).toContain('No agent matches');
    expect(q('[data-pager]')).toBeNull();
  });

  it('switching Cards and Table returns to page 1', async () => {
    await mount(h(Home, { agents: fleet(30) }));
    await click(btn('Next'));
    await click(viewRadio('Table'));
    expect(all('.wr-home-table tbody tr')).toHaveLength(12);
    expect(range()).toBe('1–12 of 30');
    await click(btn('Next'));
    await click(viewRadio('Cards'));
    expect(range()).toBe('1–12 of 30');
  });

  it('a refresh keeps the page: new figures, a status change and a new agent don’t move the viewer', async () => {
    const agents = fleet(30);
    await mount(h(Home, { agents }));
    await click(btn('Next'));
    const before = names();
    // The same fleet read again.
    await rerender(h(Home, { agents: agents.map((a) => ({ ...a })) }));
    expect(range()).toBe('13–24 of 30');
    expect(names()).toEqual(before);
    expect(said()).toBe('Showing 13–24 of 30');
    // One more agent at the end.
    await rerender(h(Home, { agents: [...agents, idle('agent-0031')] }));
    expect(range()).toBe('13–24 of 31');
    expect(names()).toEqual(before);
  });

  it('a fleet that shrinks under the viewer shows its last page, then no pager', async () => {
    await mount(h(Home, { agents: fleet(30) }));
    await click(btn('Next'));
    await click(btn('Next'));
    expect(range()).toBe('25–30 of 30');
    await rerender(h(Home, { agents: fleet(20) }));
    expect(range()).toBe('13–20 of 20');
    await rerender(h(Home, { agents: fleet(9) }));
    expect(names()).toHaveLength(9);
    expect(q('[data-pager]')).toBeNull();
  });
});
