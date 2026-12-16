// @vitest-environment happy-dom
// Overview's polish pass: the live feed as a closed row that holds nothing while closed, and
// Latest changes beside This week on a wide pane (below the agents on a narrow one).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@/auth', () => ({ auth: async () => null, signIn: vi.fn(), signOut: vi.fn(), handlers: {} }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }));
const feed = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock('@/lib/whiteroom/client', async (orig) => ({ ...(await orig<typeof import('@/lib/whiteroom/client')>()), performanceLiveFeed: feed.fn }));

const { LiveFeedPanel } = await import('@/components/home/LiveFeedPanel');
const { HomeView, WIDE_PANE_PX } = await import('@/components/home/HomeContent');
import type { AgentInfo, FleetReport } from '@/lib/whiteroom/types';

const flush = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
const mounted: { root: ReturnType<typeof createRoot>; el: HTMLElement }[] = [];
afterEach(async () => {
  for (const { root, el } of mounted.splice(0)) { await act(async () => { root.unmount(); }); el.remove(); }
  feed.fn.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function mount(node: React.ReactElement) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  mounted.push({ root, el });
  await act(async () => { root.render(node); });
  await flush();
  return { el, render: (n: React.ReactElement) => act(async () => { root.render(n); }) };
}
const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ');
const row = (id: string, agentId: string) => ({ id, type: 'task_complete', timestamp: '2026-11-03T16:00:00Z', agentId, taskName: `reply: made-up line ${id}` });
const rows = (n: number) => Array.from({ length: n }, (_, i) => row(`r${i}`, 'sample-agent'));

describe('Live feed, a closed row', () => {
  const panel = (refreshSignal = 0) => h(LiveFeedPanel, { fleetId: 'f1', authKey: 'k', refreshSignal });
  const toggle = (el: HTMLElement) => el.querySelector<HTMLButtonElement>('#home-live-feed-button')!;

  it('closed: says what it holds, keeps its tooltip and ⓘ, draws no body and reads nothing', async () => {
    const { el, render } = await mount(panel());
    const button = toggle(el);
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(button.getAttribute('aria-controls')).toBe('home-live-feed-panel');
    expect(text(button)).toBe('›Live feedWhat agents said and did. Kept 72 hours, not part of the audit record.');
    expect(button.getAttribute('title')).toBe('Opens the private detail, with credentials removed. Nothing is loaded until you click.');
    // The ⓘ is beside the heading's button, never inside it.
    expect(button.querySelector('button')).toBeNull();
    expect(el.querySelector('[aria-label^="What is this?"]')).not.toBeNull();
    expect(el.querySelector('#home-live-feed-panel')!.children).toHaveLength(0);
    // A Refresh while closed reads nothing either.
    await render(panel(1)); await flush();
    expect(feed.fn).not.toHaveBeenCalled();
  });

  it('opening reads once; closing drops the rows and the paging; opening again reads again from page 1', async () => {
    feed.fn.mockResolvedValue({ entries: rows(25), total: 25, ttlHours: 48 });
    const { el } = await mount(panel());
    await act(async () => toggle(el).click()); await flush();
    expect(feed.fn).toHaveBeenCalledTimes(1);
    expect(toggle(el).getAttribute('aria-expanded')).toBe('true');
    expect(text(el)).toContain('1–20 of 25 in the last 48 h');
    expect(text(el)).toContain('Kept 48 h, then deleted');
    expect(text(toggle(el))).toContain('Kept 48 hours, not part of the audit record.');
    await act(async () => [...el.querySelectorAll('button')].find((b) => text(b).startsWith('Older'))!.click());
    expect(text(el)).toContain('21–25 of 25');
    // Close: what Hide did.
    await act(async () => toggle(el).click());
    expect(el.querySelector('#home-live-feed-panel')!.children).toHaveLength(0);
    expect(text(el)).not.toContain('made-up line');
    await act(async () => toggle(el).click()); await flush();
    expect(feed.fn).toHaveBeenCalledTimes(2);
    expect(text(el)).toContain('1–20 of 25');
  });

  it('closing cancels a read that is out: its late answer never shows', async () => {
    let late!: (v: unknown) => void;
    feed.fn.mockReturnValue(new Promise((resolve) => { late = resolve; }));
    const { el } = await mount(panel());
    await act(async () => toggle(el).click()); await flush();
    // Loading is said once, inside the row; the row's own line doesn't change.
    expect(text(el.querySelector('#home-live-feed-panel [aria-busy=true]'))).toBe('Loading…');
    expect(text(toggle(el))).not.toContain('Loading');
    await act(async () => toggle(el).click());
    await act(async () => late({ entries: rows(2), total: 2 })); await flush();
    expect(text(el)).not.toContain('made-up line');
    feed.fn.mockResolvedValue({ entries: [], total: 0 });
    await act(async () => toggle(el).click()); await flush();
    expect(text(el)).toContain('Nothing in the last 72 hours.');
  });

  it('a failed read turns the row red and says so once, inside, as an alert; a Refresh while open reads again', async () => {
    feed.fn.mockResolvedValue({ error: 'nope' });
    const { el, render } = await mount(panel());
    await act(async () => toggle(el).click()); await flush();
    expect(text(toggle(el))).not.toContain('unavailable');
    expect(text(el).match(/Live feed unavailable/g)).toHaveLength(1);
    expect(el.querySelector('section')!.getAttribute('data-tone')).toBe('bad');
    expect(text(el.querySelector('[role=alert]'))).toBe('Live feed unavailable. Try Refresh.');
    feed.fn.mockResolvedValue({ entries: rows(1), total: 1 });
    await render(panel(1)); await flush();
    expect(feed.fn).toHaveBeenCalledTimes(2);
    expect(el.querySelector('section')!.hasAttribute('data-tone')).toBe(false);
    expect(text(el)).toContain('made-up line r0');
  });

  it('says when the feed is off for the fleet', async () => {
    feed.fn.mockResolvedValue({ entries: [], total: 0, capture: 'off' });
    const { el } = await mount(panel());
    await act(async () => toggle(el).click()); await flush();
    expect(text(el)).toContain('The live feed is off for this fleet.');
  });
});

describe('This week, Latest changes and the agents', () => {
  const REPORT: FleetReport = {
    fleetId: 'acme', agentCount: 1, holds: {},
    status: { working: [], resting: [], idle: ['sample-agent'], handover_out: [] },
    totals: { workMinutes: 0, tokens: 0, tasks: 0, handovers: 0 },
    energySavings: { compressionRatio: 0, estimatedTokensSaved: 0, estimatedCostSaved: '$0', totalCostSaved: '$12.3100', estimatedEnergySaved: '0 kWh', formula: '' },
    compliance: { allAgentsWithinLimits: true, restingAgentsCount: 0, laborScore: '100%' },
  };
  const AGENT: AgentInfo = { agentId: 'sample-agent', status: 'idle', currentShift: null, lastShift: { watchNumber: 4, tasksCompleted: 6, tokensUsed: 0, minutesWorked: 0 } };
  const view = () => h(HomeView, {
    report: REPORT, agents: [AGENT], changes: [{ key: '1', time: '10:30 am', text: 'Loop breaker rule added by a teammate', href: '/controls?rule=gr_1' }],
    today: { calls: 3, costUsd: 0.1 }, failing: false, view: 'table', onViewChange: () => {}, liveFeed: null, week: { calls: 3, costUsd: 0.1, partial: false, rules: null, agents: {}, days: {} },
  });
  // A closed row's h2 holds its button: its title is the button's second span (the first is the chevron, the third the line).
  const order = (el: HTMLElement) => [...el.querySelector('.wr-home-mid')!.children].map((c) => { const h2 = c.querySelector('h2')!; return (h2.querySelector('button > span:nth-child(2)') ?? h2).textContent!.replace(/\d+$/, '').trim(); });
  const paneIs = (px: number) => vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(px);

  it('a wide pane: This week, Latest changes beside it, then the agents', async () => {
    paneIs(WIDE_PANE_PX);
    const { el } = await mount(view());
    expect(el.querySelector('.wr-home-mid')!.hasAttribute('data-wide')).toBe(true);
    expect(order(el)).toEqual(['This week', 'Latest changes', 'Agents']);
  });

  it('This week’s closed line is amber when it says flagged runs, and plain without them', async () => {
    paneIs(WIDE_PANE_PX);
    const week = (flaggedToday: number) => h(HomeView, { ...(view().props as object), flaggedToday } as never);
    const row = (el: HTMLElement) => el.querySelector('#home-week-button')!.closest('section')!;
    const flagged = await mount(week(2));
    expect(row(flagged.el).querySelector('h2')!.textContent).toContain('2 flagged runs');
    expect(row(flagged.el).getAttribute('data-tone')).toBe('warn');
    const calm = await mount(week(0));
    expect(row(calm.el).querySelector('h2')!.textContent).not.toContain('flagged');
    expect(row(calm.el).hasAttribute('data-tone')).toBe(false);
  });

  it('under 1180 px of pane: Latest changes drops below the agents, and the document order follows', async () => {
    paneIs(WIDE_PANE_PX - 1);
    const { el } = await mount(view());
    expect(el.querySelector('.wr-home-mid')!.hasAttribute('data-wide')).toBe(false);
    expect(order(el)).toEqual(['This week', 'Agents', 'Latest changes']);
  });

  it('follows the pane as it is resized, both ways, and stops watching when the page goes', async () => {
    const watchers: { cb: () => void; observe: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }[] = [];
    vi.stubGlobal('ResizeObserver', class { observe = vi.fn(); disconnect = vi.fn(); constructor(cb: () => void) { watchers.push({ cb, observe: this.observe, disconnect: this.disconnect }); } });
    const width = paneIs(WIDE_PANE_PX - 1);
    const { el } = await mount(view());
    expect(order(el)).toEqual(['This week', 'Agents', 'Latest changes']);
    // The page's own watcher: the one on the scrolling pane.
    const pane = watchers.find((w) => w.observe.mock.calls.some(([node]) => (node as HTMLElement).classList?.contains('wr-page-body')))!;
    width.mockReturnValue(WIDE_PANE_PX + 200);
    await act(async () => pane.cb());
    expect(order(el)).toEqual(['This week', 'Latest changes', 'Agents']);
    width.mockReturnValue(WIDE_PANE_PX - 300);
    await act(async () => pane.cb());
    expect(order(el)).toEqual(['This week', 'Agents', 'Latest changes']);
    expect(pane.disconnect).not.toHaveBeenCalled();
    const m = mounted.pop()!;
    await act(async () => { m.root.unmount(); });
    m.el.remove();
    expect(pane.disconnect).toHaveBeenCalledTimes(1);
  });

  it('each closed line says its state: loading, a failed read, and nothing yet', async () => {
    paneIs(WIDE_PANE_PX);
    const base = view().props as React.ComponentProps<typeof HomeView>;
    const lines = async (over: Partial<React.ComponentProps<typeof HomeView>>) => {
      const { el } = await mount(h(HomeView, { ...base, ...over }));
      const line = (id: string) => el.querySelector(`#${id}-button`)!.children[2].textContent;
      const tone = (id: string) => el.querySelector(`#${id}-button`)!.closest('section')!.getAttribute('data-tone');
      return { week: line('home-week'), changes: line('home-changes'), changesTone: tone('home-changes') };
    };
    // Still loading: neither read is in.
    expect(await lines({ week: null, changes: null })).toEqual({ week: 'Loading…', changes: 'Loading…', changesTone: null });
    // The first read failed: the week says so; changes say they are retrying, with nothing older to show (so no amber).
    expect(await lines({ week: { ...base.week!, days: undefined }, changes: null, changesFailing: true }))
      .toEqual({ week: 'Couldn’t load this week', changes: 'Couldn’t load changes. Retrying…', changesTone: null });
    // Read, and nothing there yet.
    expect(await lines({ week: { ...base.week!, days: {} }, today: { calls: 0, costUsd: 0 }, changes: [] }))
      .toEqual({ week: '0 model calls · $0.10 spent', changes: 'No rule or agent changes yet', changesTone: null });
    // Nothing yet, and the latest refresh failed: still said, in amber.
    expect((await lines({ changes: [], changesFailing: true })).changes).toBe('No rule or agent changes yet · couldn’t refresh');
  });

  it('Latest changes says on its closed line, in amber, when the last refresh failed', async () => {
    paneIs(WIDE_PANE_PX);
    const { el } = await mount(h(HomeView, { ...(view().props as React.ComponentProps<typeof HomeView>), changesFailing: true }));
    const changes = el.querySelector<HTMLButtonElement>('#home-changes-button')!;
    expect(changes.children[2].textContent).toBe('10:30 am: Loop breaker rule added by a teammate · couldn’t refresh');
    expect(changes.closest('section')!.getAttribute('data-tone')).toBe('warn');
  });

  it('This week and Latest changes are closed rows: each line says its value, and opening shows the chart, the caption and the links', async () => {
    paneIs(WIDE_PANE_PX);
    const { el } = await mount(view());
    const week = el.querySelector<HTMLButtonElement>('#home-week-button')!;
    const changes = el.querySelector<HTMLButtonElement>('#home-changes-button')!;
    // Closed on arrival (the page can't tell who is viewing, so a teammate's change doesn't open it).
    expect([week.getAttribute('aria-expanded'), changes.getAttribute('aria-expanded')]).toEqual(['false', 'false']);
    expect(week.children[2].textContent).toBe('3 model calls · $0.10 spent');
    expect(changes.children[2].textContent).toBe('10:30 am: Loop breaker rule added by a teammate');
    const panel = el.querySelector<HTMLElement>('#home-changes-panel')!;
    expect(panel.hidden).toBe(true);
    await act(async () => { changes.click(); });
    expect(panel.hidden).toBe(false);
    expect(text(panel)).toContain('Rule and agent changes, newest first.');
    expect(panel.querySelector('a[href="/controls?rule=gr_1"]')).not.toBeNull();
    await act(async () => { week.click(); });
    expect(el.querySelector<HTMLElement>('#home-week-panel')!.hidden).toBe(false);
    // The chart inside says what it draws, one heading level down: no second "This week".
    expect(el.querySelector('#home-week-panel h3')!.textContent).toBe('Model calls per day');
    expect(el.querySelector('#home-week-panel h2')).toBeNull();
  });
});
