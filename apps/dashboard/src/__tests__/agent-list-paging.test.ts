// @vitest-environment happy-dom
// Agent lists show 12 at a time: the paging rules, the shared pager, and
// Overview's Agents section (cards and table). Compliance checks and Data and
// Risk use the same pager; their own tests page them (compliance-status-render,
// industry-checks-render, data-risk-screen).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { pageOf as pageOfPer, pageOfIndex as pageOfIndexPer, pageRange, pageSpan as pageSpanPer } from '@whiteroom/ui/paging';
import { AGENTS_PER_PAGE } from '@/lib/agent-paging';

const pageOf = <T,>(items: readonly T[], page: number) => pageOfPer(items, page, AGENTS_PER_PAGE);
const pageSpan = (total: number, page: number) => pageSpanPer(total, page, AGENTS_PER_PAGE);
const pageOfIndex = (index: number) => pageOfIndexPer(index, AGENTS_PER_PAGE);

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('@/auth', () => ({ auth: async () => null, signIn: vi.fn(), signOut: vi.fn(), handlers: {} }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }));

const { Pager, showTop } = await import('@whiteroom/ui');
const { HomeView } = await import('@/components/home/HomeContent');
const riskView = await import('@/lib/data-risk-view');
type AgentInfo = import('@/lib/whiteroom/types').AgentInfo;
type FleetReport = import('@/lib/whiteroom/types').FleetReport;
type AgentsView = import('@/components/home/HomeContent').AgentsView;
type Readiness = import('@/lib/home-readiness').Readiness;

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
const KEYS = { First: 'first', Previous: 'previous', Next: 'next', Last: 'last' } as const;
const btn = (word: keyof typeof KEYS) => q<HTMLButtonElement>(`[data-pager-button="${KEYS[word]}"]`)!;
const click = (b: HTMLElement) => act(async () => { b.click(); });
const range = () => q('[data-pager-range]')?.textContent ?? null;
const said = () => q('[data-pager] [role="status"]')?.textContent ?? null;

describe('the paging rules', () => {
  it('a page is 12 agents, on every agent list', () => {
    expect(AGENTS_PER_PAGE).toBe(12);
    expect(pageOf(Array.from({ length: 30 }, (_, i) => i), 0).rows).toHaveLength(12);
  });

  it('the page size is the caller’s: the shared rules name no list', () => {
    expect(pageSpanPer(30, 0, 25)).toMatchObject({ pages: 2, to: 25 });
    expect(pageOfIndexPer(30, 25)).toBe(1);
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
    expect(pageOfIndex(Number.NaN)).toBe(0);
    expect(pageOfIndex(12.7)).toBe(1);
    const agents = Array.from({ length: 40 }, (_, i) => ({ agentId: `a${String(i).padStart(2, '0')}`, name: null }));
    const at = riskView.pageOfAgent(agents, 'a30');
    expect(pageOf(agents, at).rows.map((a) => a.agentId)).toContain('a30');
  });

  it('words the range with thousands separators', () => {
    expect(pageRange(pageSpan(47, 1))).toBe('13–24 of 47');
    expect(pageRange(pageSpan(1000, 83))).toBe('997–1,000 of 1,000');
  });
});

function Paged({ total, start = 0, onPage = () => {} }: { total: number; start?: number; onPage?: (p: number) => void }) {
  const [page, setPage] = useState(start);
  return h('div', null, h('h2', { id: 'list-top' }, 'Agents'), h(Pager, { label: 'Agents', one: 'agent', per: AGENTS_PER_PAGE, page, total, anchorId: 'list-top', onPage: (p: number) => { onPage(p); setPage(p); } }));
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

  it('two pages: Previous, the range and Next as real, named buttons', async () => {
    await mount(h(Paged, { total: 16 }));
    expect(q('nav[data-pager]')!.getAttribute('aria-label')).toBe('Agents pages');
    expect(all('[data-pager] button').map((b) => [b.tagName, b.getAttribute('type'), b.textContent, b.getAttribute('aria-label')])).toEqual([
      ['BUTTON', 'button', '‹ Previous', 'Previous agents'], ['BUTTON', 'button', 'Next ›', 'Next 4 agents'],
    ]);
    expect(range()).toBe('1–12 of 16');
    // The range sits between the two buttons.
    expect([...q('[data-pager]')!.children].map((c) => c.tagName)).toEqual(['BUTTON', 'SPAN', 'BUTTON', 'SPAN']);
  });

  it('a longer list adds First and Last, each one tab stop, named with the real count they bring', async () => {
    await mount(h(Paged, { total: 47 }));
    const names = () => all('[data-pager] button').map((b) => [b.textContent, b.getAttribute('aria-label'), b.getAttribute('aria-disabled')]);
    expect(names()).toEqual([
      ['«', 'First 12 agents', 'true'], ['‹ Previous', 'Previous agents', 'true'], ['Next ›', 'Next 12 agents', null], ['»', 'Last 11 agents', null],
    ]);
    // Every button is a plain button: one tab stop each, none taken out of the order.
    expect(all('[data-pager] button').every((b) => b.tabIndex === 0 && !(b as HTMLButtonElement).disabled)).toBe(true);
    await click(btn('Last'));
    expect(range()).toBe('37–47 of 47');
    expect(said()).toBe('Showing 37–47 of 47');
    expect(names()).toEqual([
      ['«', 'First 12 agents', null], ['‹ Previous', 'Previous 12 agents', null], ['Next ›', 'Next agents', 'true'], ['»', 'Last 11 agents', 'true'],
    ]);
    await click(btn('Previous'));
    // From page 3 of 4, Next brings the last 11.
    expect(btn('Next').getAttribute('aria-label')).toBe('Next 11 agents');
    await click(btn('First'));
    expect(range()).toBe('1–12 of 47');
  });

  it('keeps the range one width for the whole list, so the buttons after it never move as the digits grow', async () => {
    await mount(h(Paged, { total: 1000 }));
    const width = () => (q('[data-pager]') as HTMLElement).style.getPropertyValue('--pager-range');
    const before = width();
    expect(before).toBe(`${'1,000–1,000 of 1,000'.length}ch`);
    await click(btn('Last'));
    expect(width()).toBe(before);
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

  it('after a press, brings the list’s top into view only when it is off-screen, moving only its scrolling box', () => {
    const box = document.createElement('div');
    const top = document.createElement('h2');
    box.appendChild(top);
    document.body.appendChild(box);
    box.style.overflowY = 'auto';
    Object.defineProperties(box, { scrollHeight: { value: 2000 }, clientHeight: { value: 600 } });
    box.getBoundingClientRect = () => ({ top: 100, bottom: 700 } as DOMRect);
    const at = (y: number) => { top.getBoundingClientRect = () => ({ top: y } as DOMRect); };
    box.scrollTop = 500;
    // On screen: nothing moves.
    at(300); showTop(top);
    expect(box.scrollTop).toBe(500);
    // Above the box (scrolled past): it comes back to the box's top.
    at(-400); showTop(top);
    expect(box.scrollTop).toBe(0);
    box.remove();
  });

  it('with no scrolling box around the list, scrolls the window, and only when the top is off-screen', () => {
    const top = document.createElement('h2');
    document.body.appendChild(top);
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    top.getBoundingClientRect = () => ({ top: 200 } as DOMRect);
    showTop(top);
    expect(scrollBy).not.toHaveBeenCalled();
    top.getBoundingClientRect = () => ({ top: -350 } as DOMRect);
    showTop(top);
    expect(scrollBy).toHaveBeenCalledWith(0, -350);
    scrollBy.mockRestore();
    top.remove();
  });

  it('the jump line: there until its page is shown; pressing it then leaves focus on the range, not the page’s top', async () => {
    function Jumping() {
      const [page, setPage] = useState(0);
      return h(Pager, { label: 'Agents', one: 'agent', per: AGENTS_PER_PAGE, page, total: 47, onPage: setPage, jump: { text: '2 more need attention on later pages', page: 2 } });
    }
    await mount(h(Jumping));
    const jumpBtn = () => q<HTMLButtonElement>('[data-pager-jump]');
    expect(jumpBtn()!.textContent).toBe('2 more need attention on later pages');
    jumpBtn()!.focus();
    await click(jumpBtn()!);
    expect(range()).toBe('25–36 of 47');
    expect(jumpBtn()).toBeNull();
    expect(document.activeElement).toBe(q('[data-pager-range]'));
    expect(q('[data-pager-range]')!.getAttribute('tabindex')).toBe('-1');
    // Elsewhere, it is back.
    await click(btn('First'));
    expect(jumpBtn()).not.toBeNull();
    // The line sits outside the buttons' row, so it never sets their width.
    expect(q('[data-pager]')!.contains(jumpBtn())).toBe(false);
  });

  it('a press scrolls to the list’s top; a list that changes on its own does not', async () => {
    const seen: string[] = [];
    const spy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) { seen.push(this.id || this.tagName); return { top: 0, bottom: 0 } as DOMRect; });
    await mount(h(Paged, { total: 47 }));
    expect(seen).not.toContain('list-top');
    await click(btn('Next'));
    expect(seen).toContain('list-top');
    spy.mockRestore();
  });

  it('a list that changes on its own is not announced, and a page past the end shows the last one', async () => {
    await mount(h(Pager, { label: 'Agents', one: 'agent', per: AGENTS_PER_PAGE, page: 3, total: 47, onPage: () => {} }));
    expect(range()).toBe('37–47 of 47');
    await rerender(h(Pager, { label: 'Agents', one: 'agent', per: AGENTS_PER_PAGE, page: 3, total: 30, onPage: () => {} }));
    expect(range()).toBe('25–30 of 30');
    expect(said()).toBe('');
    await rerender(h(Pager, { label: 'Agents', one: 'agent', per: AGENTS_PER_PAGE, page: 3, total: 9, onPage: () => {} }));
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
type Week = Omit<ReturnType<typeof weekOf>, 'agents'> & { agents: Record<string, { input: number; saved: number; rules?: { blocks: number; wouldBlocks: number; paused: number; stopped: number; toldYou: number } }> };
function Home({ agents, start = 'cards', readiness, refreshSignal, fleetId, week }: { agents: AgentInfo[]; start?: AgentsView; readiness?: Readiness; refreshSignal?: number; fleetId?: string; week?: Week | null }) {
  const [view, setView] = useState<AgentsView>(start);
  return h(HomeView, { report: { ...reportOf(agents), ...(fleetId && { fleetId }) }, agents, changes: [], today: { calls: 5, costUsd: 1 }, failing: false, view, onViewChange: setView, liveFeed: null, week: week === undefined ? weekOf(agents) : week, readiness, refreshSignal });
}
const paused = (a: AgentInfo): AgentInfo => ({ ...a, hold: { state: 'paused', by: 'dashboard', reason: null, at: '2026-12-06T10:00:00Z' } });
/** The compliance mark's reads, back: these agents fail their checks, the rest pass. */
const marks = (agents: AgentInfo[], failing: string[]): Readiness => ({
  kind: 'ok', fleetId: 'acme', register: new Map(),
  checks: { packId: 'insurance', standings: new Map(agents.map((a) => [a.agentId, { status: failing.includes(a.agentId) ? 'failing' : 'passing', reason: null, rule: 1 }])) },
});
const attention = () => q('[data-pager-jump]');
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
        // One number format in the heading and the pager: "1,000" in both.
        expect(q('.wr-home-count')!.textContent).toBe(n.toLocaleString('en-US'));
        // Agents working: none of the whole fleet, not of the page.
        expect(el.textContent).toContain(`/ ${n.toLocaleString('en-US')}`);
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
    // A search finds an agent wherever the kept order had put it.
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
    // A status change: agent-0020 (on this page) is paused and agent-0003 (page 1) starts working. Sorted afresh, both
    // would jump to page 1's top; kept, each stays in its row and says its new status.
    const changed = agents.map((a) => (a.agentId === 'agent-0020' ? paused(a) : a.agentId === 'agent-0003' ? { ...a, status: 'working' as const, currentShift: { watchNumber: 1, tasksCompleted: 1, minutesWorked: 1, tokensUsed: 0 } } : a));
    await rerender(h(Home, { agents: changed }));
    expect(names()).toEqual(before);
    const card = all('.wr-agent-card').find((c) => c.textContent!.includes('agent-0020'))!;
    expect(card.textContent).toContain('Paused');
    // One more agent at the end.
    await rerender(h(Home, { agents: [...changed, idle('agent-0031')] }));
    expect(range()).toBe('13–24 of 31');
    expect(names()).toEqual(before);
    // Back to page 1: the list is put in order again, the paused and working agents first.
    await click(btn('Previous'));
    expect(names().slice(0, 2)).toEqual(['agent-0020', 'agent-0003']);
  });

  it('Refresh puts the list in order again, on the page shown', async () => {
    const agents = fleet(30);
    await mount(h(Home, { agents, refreshSignal: 0 }));
    await click(btn('Next'));
    const changed = agents.map((a) => (a.agentId === 'agent-0030' ? paused(a) : a));
    await rerender(h(Home, { agents: changed, refreshSignal: 0 }));
    expect(names()).toEqual(fleet(30).slice(12, 24).map((a) => a.agentId));
    await rerender(h(Home, { agents: changed, refreshSignal: 1 }));
    expect(range()).toBe('13–24 of 30');
    // agent-0030 went to the top of page 1, so page 2 starts one agent earlier.
    expect(names()[0]).toBe('agent-0012');
  });

  it('the week landing after the report puts the list in order once: rule activity this week moves an agent up', async () => {
    const agents = fleet(30);
    // The real page: the report first, the week a moment later.
    await mount(h(Home, { agents, week: null }));
    expect(names()[0]).toBe('agent-0001');
    const week = weekOf(agents) as Week;
    week.agents['agent-0025'] = { ...week.agents['agent-0025'], rules: { blocks: 2, wouldBlocks: 1, paused: 0, stopped: 0, toldYou: 0 } };
    await rerender(h(Home, { agents, week }));
    expect(names()[0]).toBe('agent-0025');
    // The week's later rereads move nothing.
    const later = weekOf(agents) as Week;
    later.agents['agent-0030'] = { ...later.agents['agent-0030'], rules: { blocks: 5, wouldBlocks: 0, paused: 0, stopped: 0, toldYou: 0 } };
    await rerender(h(Home, { agents, week: later }));
    expect(names()[0]).toBe('agent-0025');
  });

  // Every agent once across the pages, walking from page 1.
  const walk = async () => {
    const seen: string[] = [];
    for (;;) {
      seen.push(...names());
      if (btn('Next').getAttribute('aria-disabled') === 'true') return seen;
      await click(btn('Next'));
    }
  };
  const ruled = (agents: AgentInfo[], id: string) => {
    const week = weekOf(agents) as Week;
    week.agents[id] = { ...week.agents[id], rules: { blocks: 2, wouldBlocks: 1, paused: 0, stopped: 0, toldYou: 0 } };
    return week;
  };

  it('the week landing while page 2 is shown moves nothing there; back on page 1 it is used, and the pages hold every agent once', async () => {
    const agents = fleet(30);
    await mount(h(Home, { agents, week: null }));
    await click(btn('Next'));
    const before = names();
    await rerender(h(Home, { agents, week: ruled(agents, 'agent-0025') }));
    expect(names()).toEqual(before);
    await click(btn('Previous'));
    expect(names()[0]).toBe('agent-0025');
    const seen = await walk();
    expect(seen).toHaveLength(30);
    expect(new Set(seen)).toEqual(new Set(agents.map((a) => a.agentId)));
  });

  it('the marks landing while page 2 is shown move nothing there; back on page 1 they are used, every agent once', async () => {
    const agents = fleet(30);
    await mount(h(Home, { agents, readiness: { kind: 'loading' } }));
    await click(btn('Next'));
    const before = names();
    await rerender(h(Home, { agents, readiness: marks(agents, ['agent-0029']) }));
    expect(names()).toEqual(before);
    await click(btn('Previous'));
    expect(names()[0]).toBe('agent-0029');
    const seen = await walk();
    expect(seen).toHaveLength(30);
    expect(new Set(seen).size).toBe(30);
  });

  it('a first week read with no agents in it doesn’t count as the week arriving: the next good read is used', async () => {
    const agents = fleet(30);
    await mount(h(Home, { agents, week: null }));
    await rerender(h(Home, { agents, week: { ...weekOf(agents), agents: {} } }));
    await rerender(h(Home, { agents, week: ruled(agents, 'agent-0025') }));
    expect(names()[0]).toBe('agent-0025');
  });

  it('Refresh on page 2 takes up a week that landed there', async () => {
    const agents = fleet(30);
    await mount(h(Home, { agents, week: null, refreshSignal: 0 }));
    await click(btn('Next'));
    await rerender(h(Home, { agents, week: ruled(agents, 'agent-0025'), refreshSignal: 0 }));
    await rerender(h(Home, { agents, week: ruled(agents, 'agent-0025'), refreshSignal: 1 }));
    expect(range()).toBe('13–24 of 30');
    // agent-0025 went to the top of page 1, so page 2 starts one agent earlier.
    expect(names()[0]).toBe('agent-0012');
  });

  it('Most input before the week lands: sorted again when it does', async () => {
    const agents = fleet(30);
    await mount(h(Home, { agents, week: null }));
    await setValue(sort(), 'input');
    expect(names()[0]).toBe('agent-0001');
    await rerender(h(Home, { agents, week: weekOf(agents) }));
    expect(names()[0]).toBe('agent-0030');
  });

  it('a fleet switch goes back to page 1', async () => {
    await mount(h(Home, { agents: fleet(30), fleetId: 'acme' }));
    await click(btn('Next'));
    await rerender(h(Home, { agents: fleet(30), fleetId: 'other-fleet' }));
    expect(range()).toBe('1–12 of 30');
  });

  it('each bar is scaled to the whole fleet’s largest, on every page', async () => {
    await mount(h(Home, { agents: fleet(30), start: 'table' }));
    const maxes = () => new Set(all('[role="meter"][aria-label$=", input sent"]').map((m) => m.getAttribute('aria-valuemax')));
    // agent-0030 sends the most (30,000), and it is on page 3.
    expect(maxes()).toEqual(new Set(['30000']));
    await click(btn('Next'));
    expect(maxes()).toEqual(new Set(['30000']));
    await click(btn('Last'));
    expect(maxes()).toEqual(new Set(['30000']));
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

describe('needing attention, beyond the page shown', () => {
  it('an agent failing its checks sorts after held agents and before plain rule activity, once the marks are in', async () => {
    const agents = fleet(30);
    agents[25] = paused(agents[25]);
    const failing = ['agent-0029', 'agent-0014'];
    await mount(h(Home, { agents, readiness: { kind: 'loading' } }));
    // While the marks load: today's order.
    expect(names().slice(0, 2)).toEqual(['agent-0026', 'agent-0001']);
    await rerender(h(Home, { agents, readiness: marks(agents, failing) }));
    expect(names().slice(0, 4)).toEqual(['agent-0026', 'agent-0014', 'agent-0029', 'agent-0001']);
    // Applied once: a refresh of the marks that changes them doesn't move the rows again.
    await rerender(h(Home, { agents, readiness: marks(agents, ['agent-0007']) }));
    expect(names().slice(0, 4)).toEqual(['agent-0026', 'agent-0014', 'agent-0029', 'agent-0001']);
  });

  it('with the marks off, the order is as before', async () => {
    const agents = fleet(30);
    await mount(h(Home, { agents }));
    expect(names()).toEqual(fleet(30).slice(0, 12).map((a) => a.agentId));
  });

  it('says how many more need attention on later pages, and goes to the first one’s page', async () => {
    const agents = fleet(40);
    await mount(h(Home, { agents }));
    expect(attention()).toBeNull();
    // Three agents change after the list was put in order: kept in their rows, on pages 2 and 4.
    const changed = agents.map((a) => (['agent-0015', 'agent-0038', 'agent-0040'].includes(a.agentId) ? paused(a) : a));
    await rerender(h(Home, { agents: changed }));
    expect(attention()!.textContent).toBe('3 more need attention on later pages');
    expect(attention()!.tagName).toBe('BUTTON');
    await click(attention()!);
    expect(range()).toBe('13–24 of 40');
    expect(names()).toContain('agent-0015');
    // From page 2, two remain on page 4.
    expect(attention()!.textContent).toBe('2 more need attention on later pages');
    await click(attention()!);
    expect(range()).toBe('37–40 of 40');
    expect(attention()).toBeNull();
  });

  it('counts agents failing their checks too, and one is said as one', async () => {
    const agents = fleet(40);
    // 13 fail their checks: sorted first, they fill page 1 and one is left for page 2.
    const failing = agents.slice(0, 13).map((a) => a.agentId);
    await mount(h(Home, { agents, readiness: marks(agents, failing) }));
    expect(attention()!.textContent).toBe('1 more needs attention on a later page');
  });
});
