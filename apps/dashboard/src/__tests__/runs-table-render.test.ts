// @vitest-environment happy-dom
// The Runs table's Show filter in a DOM, with the engine mocked: Rule activity
// asks the engine for runs with rule activity, keeps it in the URL, hides day
// totals, and falls back to All on an engine that doesn't count rule actions.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h, type FC } from 'react';
import { createRoot } from 'react-dom/client';
import type { RunSummary } from '@/lib/whiteroom/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Next's router follows history.replaceState (useSearchParams updates), and the
// Runs filters live in the address alone, so the mock does the same: the query
// is window.location's, and a replaceState re-renders whoever reads it.
const nav = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), listeners: new Set<() => void>() }));
vi.mock('next/navigation', async () => {
  const { useSyncExternalStore } = await import('react');
  const subscribe = (l: () => void) => { nav.listeners.add(l); return () => { nav.listeners.delete(l); }; };
  return {
    useRouter: () => ({ replace: nav.replace, push: nav.push }),
    useSearchParams: () => new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)),
  };
});
const realReplaceState = window.history.replaceState.bind(window.history);
window.history.replaceState = (data: unknown, unused: string, url?: string | URL | null) => {
  realReplaceState(data, unused, url);
  nav.listeners.forEach((l) => l());
};
/** The address as a link or Back/Forward would leave it (before or during a mount). */
function setQuery(q: string) {
  realReplaceState(null, '', q ? `/runs?${q}` : '/runs');
  nav.listeners.forEach((l) => l());
}
vi.mock('@/hooks/useFleetAuth', () => ({ useFleetAuth: () => ({ status: 'authenticated', fleetId: 'f1', authKey: 'k', resetSession: vi.fn() }) }));

const api = vi.hoisted(() => ({ list: vi.fn(), counted: true, hours: vi.fn(), days: { days: [] } as { days: { day: string; runs: number; flagged?: number }[]; flaggedUnavailable?: boolean }, daysFn: null as null | ((...a: unknown[]) => Promise<unknown>) }));
vi.mock('@/lib/whiteroom/client', async (orig) => ({
  ...(await orig<typeof import('@/lib/whiteroom/client')>()),
  listRuns: api.list,
  runDays: (...args: unknown[]) => (api.daysFn ? api.daysFn(...args) : Promise.resolve(api.days)),
  runHours: api.hours,
  fleetReport: async () => ({ error: 'no' }),
}));

const run = (shift: number, x: Partial<RunSummary> = {}): RunSummary => ({
  runId: `lead-agent~${shift}`, agentId: 'lead-agent', shift, startedAt: new Date(Date.now() - shift * 60_000).toISOString(), endedAt: new Date().toISOString(),
  lengthSeconds: 60, calls: 3, failedCalls: 0, blockedCalls: 0, spendMicros: 0, unpricedAttempts: 0, coverage: { calls: 3, checked: 3 }, flags: [], ...x,
});

vi.mock('@/components/AppShell', () => ({ AppShell: () => null }));
vi.mock('@/lib/xlsx', async (orig) => ({ ...(await orig<typeof import('@/lib/xlsx')>()), downloadWorkbook: vi.fn() }));

const { RunsTable } = await import('@/components/runs/RunsTable');
const { samplePreview } = await import('@/app/dev/runs/preview');
const flush = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });

async function mount(sample?: RunSummary[], retentionDays?: number) {
  const preview = sample && samplePreview(sample);
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  // RunsTable's props default to {}, which createElement's overloads can't infer.
  const Table = RunsTable as FC<{ preview?: ReturnType<typeof samplePreview>; retentionDays?: number }>;
  await act(async () => { root.render(h(Table, { preview, retentionDays })); });
  await flush();
  const radio = (label: string) => [...el.querySelectorAll('[role="radio"]')].find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
  const click = async (b: Element | undefined) => { await act(async () => { (b as HTMLElement).click(); }); await flush(); };
  // Jump to day: set the date input as a person would.
  const jump = async (d: string) => {
    const input = el.querySelector('#runs-day') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, d);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flush();
  };
  return { el, root, radio, click, jump, text: () => el.textContent ?? '' };
}

beforeEach(() => {
  api.hours.mockReset();
  api.hours.mockResolvedValue({ hours: [{ hour: 9, runs: 2 }, { hour: 14, runs: 1 }] });
  setQuery('');
  nav.replace.mockClear();
  api.list.mockReset();
  api.list.mockImplementation(async (_f: string, opts: { ruleActivity?: boolean }) => {
    const runs = [run(1, { wouldActCalls: 2 }), run(2, { wouldActCalls: 0 })];
    if (!api.counted) return { runs: runs.map(({ wouldActCalls: _, ...r }) => r), total: 2, cursor: null };
    return opts.ruleActivity ? { runs: [runs[0]], total: 1, cursor: null } : { runs, total: 2, cursor: null };
  });
  api.counted = true;
  api.days = { days: [] };
  api.daysFn = null;
});

describe('Runs › Show › Rule activity', () => {
  it('asks the engine for runs with rule activity and keeps the choice in the URL', async () => {
    const m = await mount();
    expect(m.text()).toContain('2 would have acted (Watch)');
    await m.click(m.radio('Rule activity'));
    expect(api.list).toHaveBeenLastCalledWith('f1', expect.objectContaining({ ruleActivity: true, flagged: false }), 'k');
    expect(window.location.search).toContain('show=rules');
    m.root.unmount();
  });

  it('explains the Spend column’s + and <$0.01 in a hint on its header', async () => {
    const m = await mount();
    const head = [...m.el.querySelectorAll('[role="columnheader"]')].find((c) => c.textContent?.trim().startsWith('Spend'));
    expect(head?.querySelector('.wr-hint')?.getAttribute('aria-label')).toBe('What is this? A + means some calls have no price on file, so the real spend is higher. <$0.01 is under one cent.');
    m.root.unmount();
  });

  it('opens on a shared ?show=rules link', async () => {
    setQuery('show=rules');
    const m = await mount();
    expect(api.list).toHaveBeenCalledWith('f1', expect.objectContaining({ ruleActivity: true }), 'k');
    expect(m.radio('Rule activity')?.getAttribute('aria-checked')).toBe('true');
    m.root.unmount();
  });

  it('falls back to All, and offers no Rule activity, on an engine that doesn’t count rule actions', async () => {
    api.counted = false;
    setQuery('show=rules');
    const m = await mount();
    expect(m.radio('Rule activity')).toBeUndefined();
    expect(api.list).toHaveBeenLastCalledWith('f1', expect.objectContaining({ ruleActivity: false }), 'k');
    m.root.unmount();
  });
});

describe('Runs › Show › Rule activity, in the preview (no engine)', () => {
  it('keeps runs where a rule blocked or would have acted, and hides the day totals', async () => {
    const m = await mount([run(1, { wouldActCalls: 2 }), run(2, { blockedCalls: 1, wouldActCalls: 0 }), run(3, { wouldActCalls: 0 })]);
    expect(m.text()).toMatch(/3 runs/);
    await m.click(m.radio('Rule activity'));
    const rows = [...m.el.querySelectorAll('.wr-runs-table a.wr-runlink')];
    expect(rows.map((r) => r.getAttribute('href'))).toEqual(['/runs/lead-agent~1', '/runs/lead-agent~2']);
    // Day totals count every run, so they're left out under a filter.
    expect([...m.el.querySelectorAll('.wr-table__group')].map((g) => g.textContent).join(' ')).not.toMatch(/runs?/);
    expect(api.list).not.toHaveBeenCalled();
    m.root.unmount();
  });
});

describe('Runs › phones', () => {
  it('lists each run as a stacked row: agent and number · time, what stood out, then length and spend', async () => {
    const m = await mount([run(1, { lengthSeconds: 1380, spendMicros: 1_920_000, wouldActCalls: 2 })]);
    const rows = [...m.el.querySelectorAll('.wr-runs-list a.wr-runs-list__row')];
    expect(rows).toHaveLength(1);
    const [top, stood, figures] = [...rows[0].children].map((c) => c.textContent ?? '');
    expect(top).toMatch(/^lead-agent#1\d{1,2}:\d{2} (am|pm)$/);
    expect(stood).toContain('2 would have acted (Watch)');
    expect(figures).toBe('23:00 · $1.92');
    expect(rows[0].getAttribute('href')).toBe('/runs/lead-agent~1');
    // The desktop table is still there for wide screens; CSS picks one. Its run is one real link.
    expect(m.el.querySelector('.wr-runs-table a.wr-runlink')?.textContent).toBe('lead-agent #1');
    m.root.unmount();
  });

  it('lists the same runs in both views, with one Show more under them that adds the next runs', async () => {
    // The engine pages by offset: the cursor is how many runs came before.
    api.list.mockImplementation(async (_f: string, o: { cursor?: string | null; pageSize: number }) => {
      const from = Number(o.cursor ?? 0);
      return { runs: Array.from({ length: o.pageSize }, (_, i) => run(from + i + 1)), total: 60, cursor: String(from + o.pageSize) };
    });
    const m = await mount();
    const phone = () => [...m.el.querySelectorAll('.wr-runs-list a.wr-runs-list__row')].map((a) => a.getAttribute('href'));
    const table = () => [...m.el.querySelectorAll('.wr-runs-table a.wr-runlink')].map((a) => a.getAttribute('href'));
    expect(phone()).toHaveLength(25);
    expect(table()).toEqual(phone());
    expect(m.text()).toContain('Showing 25 of 60 runs · last 7 days');
    const more = [...m.el.querySelectorAll('button')].filter((b) => b.textContent === 'Show more runs');
    expect(more).toHaveLength(1);
    await m.click(more[0]);
    expect(phone()).toHaveLength(50);
    expect(m.text()).toContain('Showing 50 of 60 runs');
    // Show more asked for just the next page, after the rows shown.
    expect(api.list).toHaveBeenLastCalledWith('f1', expect.objectContaining({ cursor: '25', pageSize: 25 }), 'k');
    // A new run starts; a poll re-reads the rows shown (in pages of 50), so each stays current
    // and the run pushed down moves to where Show more continues.
    api.list.mockImplementation(async (_f: string, o: { cursor?: string | null; pageSize: number }) => {
      const from = Number(o.cursor ?? 0);
      return { runs: Array.from({ length: o.pageSize }, (_, i) => run(from + i)), total: 61, cursor: String(from + o.pageSize) };
    });
    const before = api.list.mock.calls.length;
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await flush();
    expect(api.list.mock.calls.length).toBe(before + 1);
    expect(api.list).toHaveBeenLastCalledWith('f1', expect.objectContaining({ cursor: null, pageSize: 50 }), 'k');
    expect(phone()).toHaveLength(50);
    expect(phone()[0]).toBe('/runs/lead-agent~0');
    expect(m.text()).toContain('Showing 50 of 61 runs');
    await m.click([...m.el.querySelectorAll('button')].find((b) => b.textContent === 'Show more runs'));
    expect(api.list).toHaveBeenLastCalledWith('f1', expect.objectContaining({ cursor: '50', pageSize: 25 }), 'k');
    m.root.unmount();
  });

  it('keeps rows Show more added when a poll that started before it lands later', async () => {
    const page = (from: number, size: number) => ({ runs: Array.from({ length: size }, (_, i) => run(from + i + 1)), total: 60, cursor: String(from + size) });
    api.list.mockImplementation(async (_f: string, o: { cursor?: string | null; pageSize: number }) => page(Number(o.cursor ?? 0), o.pageSize));
    const m = await mount();
    let landPoll: () => void = () => {};
    api.list.mockImplementationOnce(() => new Promise((res) => { landPoll = () => res(page(0, 25)); }));
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await m.click([...m.el.querySelectorAll('button')].find((b) => b.textContent === 'Show more runs'));
    expect(m.el.querySelectorAll('.wr-runs-list a.wr-runs-list__row')).toHaveLength(50);
    await act(async () => { landPoll(); });
    await flush();
    expect(m.el.querySelectorAll('.wr-runs-list a.wr-runs-list__row')).toHaveLength(50);
    m.root.unmount();
  });

  it('keeps rows Show more added when a poll starts while it loads and lands after it', async () => {
    const page = (from: number, size: number) => ({ runs: Array.from({ length: size }, (_, i) => run(from + i + 1)), total: 60, cursor: String(from + size) });
    api.list.mockImplementation(async (_f: string, o: { cursor?: string | null; pageSize: number }) => page(Number(o.cursor ?? 0), o.pageSize));
    const m = await mount();
    let landMore: () => void = () => {};
    let landPoll: () => void = () => {};
    api.list.mockImplementationOnce(() => new Promise((res) => { landMore = () => res(page(25, 25)); }))
      .mockImplementationOnce(() => new Promise((res) => { landPoll = () => res(page(0, 25)); }));
    await act(async () => { ([...m.el.querySelectorAll('button')].find((b) => b.textContent === 'Show more runs') as HTMLElement).click(); });
    // The poll starts while Show more is still loading.
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await act(async () => { landMore(); });
    await flush();
    expect(m.el.querySelectorAll('.wr-runs-list a.wr-runs-list__row')).toHaveLength(50);
    await act(async () => { landPoll(); });
    await flush();
    expect(m.el.querySelectorAll('.wr-runs-list a.wr-runs-list__row')).toHaveLength(50);
    m.root.unmount();
  });

  it('hides Show more while a new filter loads', async () => {
    api.list.mockImplementation(async (_f: string, o: { cursor?: string | null; pageSize: number }) => ({ runs: Array.from({ length: o.pageSize }, (_, i) => run(Number(o.cursor ?? 0) + i + 1)), total: 60, cursor: String(Number(o.cursor ?? 0) + o.pageSize) }));
    const m = await mount();
    api.list.mockImplementation(() => new Promise(() => {}));
    await m.click(m.radio('Today'));
    expect([...m.el.querySelectorAll('button')].some((b) => b.textContent === 'Show more runs')).toBe(false);
    m.root.unmount();
  });

  it('frees Show more when the load it asked for fails', async () => {
    api.list.mockImplementation(async (_f: string, o: { cursor?: string | null; pageSize: number }) => {
      const from = Number(o.cursor ?? 0);
      return { runs: Array.from({ length: Math.min(o.pageSize, 25) }, (_, i) => run(from + i + 1)), total: 60, cursor: String(from + 25) };
    });
    const m = await mount();
    api.list.mockRejectedValue(new Error('503'));
    await m.click([...m.el.querySelectorAll('button')].find((b) => b.textContent === 'Show more runs'));
    const more = [...m.el.querySelectorAll('button')].find((b) => b.textContent === 'Show more runs');
    expect(more?.disabled).toBe(false);
    expect(m.text()).toContain('Couldn’t load more runs. Try again.');
    // A poll Show more set aside isn't lost: the list is asked for again straight away.
    const calls = api.list.mock.calls;
    expect(calls[calls.length - 1][1]).not.toHaveProperty('cursor', '25');
    m.root.unmount();
  });

  it('keeps the old rows, dimmed, while a new filter loads, and offers 30 days when a range is empty', async () => {
    const m = await mount();
    let release: () => void = () => {};
    api.list.mockImplementation(() => new Promise((res) => { release = () => res({ runs: [], total: 0, cursor: null }); }));
    await m.click(m.radio('Today'));
    expect(m.el.querySelector('.wr-runs-body.is-loading a.wr-runlink')).not.toBeNull();
    await act(async () => { release(); });
    await flush();
    expect(m.el.querySelector('.wr-runs-body.is-loading')).toBeNull();
    expect(m.text()).toContain('No runs today.');
    await m.click([...m.el.querySelectorAll('button')].find((b) => b.textContent === 'Show 30 days'));
    expect(m.radio('30 days')?.getAttribute('aria-checked')).toBe('true');
    m.root.unmount();
  });
});

describe('Runs › failures and engine limits', () => {
  it('un-dims the old rows when a new filter fails to load, so they can still be opened', async () => {
    const m = await mount();
    api.list.mockRejectedValue(new Error('503'));
    await m.click(m.radio('Today'));
    expect(m.el.querySelector('.wr-runs-body.is-loading')).toBeNull();
    expect(m.el.querySelector('.wr-runs-body a.wr-runlink')).not.toBeNull();
    m.root.unmount();
  });

  it('doesn’t dim the table when the picked option is picked again', async () => {
    const m = await mount();
    const calls = api.list.mock.calls.length;
    await m.click(m.radio('7 days'));
    expect(m.el.querySelector('.wr-runs-body.is-loading')).toBeNull();
    expect(api.list.mock.calls.length).toBe(calls);
    m.root.unmount();
  });

  it('pages the day chart back and forth 30 days at a time', async () => {
    const m = await mount();
    const btn = (label: string) => m.el.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement;
    // runDays answers with no days, so the chart still draws 30 empty days.
    expect(m.text()).toContain('Runs per day · last 30 days');
    expect(btn('Later 30 days').getAttribute('aria-disabled')).toBe('true');
    await m.click(btn('Earlier 30 days'));
    expect(m.text()).not.toContain('Runs per day · last 30 days');
    expect(btn('Later 30 days').getAttribute('aria-disabled')).toBe('false');
    // Paging back to today turns Later off; it stays focusable (aria-disabled), so focus isn't lost.
    btn('Later 30 days').focus();
    await m.click(btn('Later 30 days'));
    expect(m.text()).toContain('Runs per day · last 30 days');
    expect(btn('Later 30 days').getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(btn('Later 30 days'));
    // A turned-off button does nothing.
    await m.click(btn('Later 30 days'));
    expect(m.text()).toContain('Runs per day · last 30 days');
    m.root.unmount();
  });

  it('keeps the day chart and its totals when a refresh of the counts fails, and hides it only without run_days', async () => {
    const today = new Date().toLocaleDateString('en-CA');
    api.daysFn = async () => ({ days: [{ day: today, runs: 47 }] });
    api.list.mockImplementation(async () => ({ runs: [run(1)], total: 1, cursor: null }));
    const m = await mount();
    expect(m.el.querySelector('.wr-chart__ymax')?.textContent).toBe('47');
    api.daysFn = async () => { throw new Error('503'); };
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await flush();
    expect(m.el.querySelector('.wr-chart__ymax')?.textContent).toBe('47');
    expect(m.el.querySelector('.wr-runs-table .wr-table__group')?.textContent).toContain('47 runs');
    api.daysFn = async () => ({ unsupported: true });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await flush();
    expect(m.el.querySelector('#runs-per-day')).toBeNull();
    m.root.unmount();
  });

  it('never puts one agent’s day totals over another agent’s rows', async () => {
    const today = new Date().toLocaleDateString('en-CA');
    api.daysFn = async () => ({ days: [{ day: today, runs: 47 }] });
    api.list.mockImplementation(async () => ({ runs: [run(1)], total: 1, cursor: null }));
    const m = await mount();
    const group = () => m.el.querySelector('.wr-runs-table .wr-table__group')?.textContent ?? '';
    expect(group()).toContain('47 runs');
    // The new agent's day counts haven't come back yet: no total rather than the old agent's.
    api.daysFn = () => new Promise(() => {});
    const select = m.el.querySelector('select[aria-label="Agent"]') as HTMLSelectElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, 'lead-agent');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush();
    expect(group()).not.toMatch(/runs?$/);
    // The chart stays, with no bars and no counts, rather than the old agent's (and never "None" before it's known).
    expect(m.el.querySelectorAll('.wr-bars__col')).toHaveLength(30);
    expect(m.el.querySelector('.wr-bars__bar')).toBeNull();
    expect(m.el.querySelector('.wr-chart__ymax')?.textContent?.trim()).toBe('');
    expect(m.text()).not.toContain('None in this range');
    m.root.unmount();
  });

  it('says the day counts couldn’t load, rather than draw empty bars, when a new agent’s counts fail', async () => {
    const today = new Date().toLocaleDateString('en-CA');
    api.daysFn = async () => ({ days: [{ day: today, runs: 47 }] });
    api.list.mockImplementation(async () => ({ runs: [run(1)], total: 1, cursor: null }));
    const m = await mount();
    api.daysFn = async () => { throw new Error('503'); };
    const select = m.el.querySelector('select[aria-label="Agent"]') as HTMLSelectElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, 'lead-agent');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush();
    expect(m.text()).toContain('Couldn’t load the runs per day for these days');
    expect(m.el.querySelector('.wr-bars')).toBeNull();
    // The next try loads: the bars come back and the note goes.
    api.daysFn = async () => ({ days: [{ day: today, runs: 5 }] });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await flush();
    expect(m.text()).not.toContain('Couldn’t load the runs per day');
    expect(m.el.querySelector('.wr-chart__ymax')?.textContent).toBe('5');
    m.root.unmount();
  });

  it('says the day counts couldn’t load when the very first load fails', async () => {
    api.daysFn = async () => { throw new Error('503'); };
    api.list.mockImplementation(async () => ({ runs: [run(1)], total: 1, cursor: null }));
    const m = await mount();
    expect(m.el.querySelector('#runs-per-day')).not.toBeNull();
    expect(m.text()).toContain('Couldn’t load the runs per day for these days');
    m.root.unmount();
  });

  it('shows flagged segments when counted, and none when the engine says it couldn’t count them', async () => {
    const today = new Date().toLocaleDateString('en-CA');
    api.days = { days: [{ day: today, runs: 3, flagged: 1 }] };
    let m = await mount();
    expect(m.el.querySelector('.wr-bars__foot')).not.toBeNull();
    expect(m.text()).toContain('Flagged');
    m.root.unmount();
    api.days = { days: [{ day: today, runs: 3, flagged: 0 }], flaggedUnavailable: true };
    m = await mount();
    expect(m.el.querySelector('.wr-bars__foot')).toBeNull();
    expect(m.el.querySelector('.wr-legend')?.textContent).not.toContain('Flagged');
    m.root.unmount();
  });
});

describe('Runs › Export', () => {
  const openAndDownload = async (m: Awaited<ReturnType<typeof mount>>, pick?: { span?: string; agent?: string }) => {
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
    await m.click([...m.el.querySelectorAll('button')].find((b) => b.textContent === 'Export .xlsx'));
    if (pick?.span) await m.click(m.el.querySelector(`input[value="${pick.span}"]`) ?? undefined);
    if (pick?.agent) {
      const select = [...m.el.querySelectorAll('dialog select')][0] as HTMLSelectElement;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, pick.agent);
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
    }
    await m.click([...m.el.querySelectorAll('button')].find((b) => b.textContent === 'Download .xlsx'));
  };

  it('exports yesterday for one agent, asking for those days and naming the file for them', async () => {
    const { downloadWorkbook } = await import('@/lib/xlsx');
    const dl = vi.mocked(downloadWorkbook);
    dl.mockClear();
    setQuery('agent=lead-agent');
    const m = await mount();
    await openAndDownload(m, { span: 'yesterday' });
    const y = new Date(Date.now() - 86_400_000).toLocaleDateString('en-CA');
    expect(api.list).toHaveBeenLastCalledWith('f1', expect.objectContaining({ fromDay: y, toDay: y, agentId: 'lead-agent', flagged: false, hour: null }), 'k');
    expect(dl.mock.calls[0][1]).toBe(`whiteroom-runs-${y}-to-${y}-lead-agent.xlsx`);
    expect(m.text()).toContain('for yesterday · lead-agent');
    m.root.unmount();
    // With one agent picked already, a truncated export suggests a shorter range only.
    api.list.mockImplementation(async (_f: string, o: { cursor?: string | null }) => ({ runs: [run(Number(o.cursor ?? 0) + 1)], total: 9999, cursor: String(Number(o.cursor ?? 0) + 1) }));
    const t = await mount();
    await openAndDownload(t);
    expect(t.text()).toContain('Pick a shorter range for the rest.');
    t.root.unmount();
    setQuery('');
  });

  it('says when it stopped at the newest runs, when the export failed, and when the engine can’t list runs', async () => {
    api.list.mockImplementation(async (_f: string, o: { cursor?: string | null; pageSize: number }) => ({ runs: [run(Number(o.cursor ?? 0) + 1)], total: 9999, cursor: String(Number(o.cursor ?? 0) + 1) }));
    let m = await mount();
    await openAndDownload(m);
    expect(m.text()).toContain('Downloaded the newest 100 runs for the last 7 days. Pick one agent or a shorter range for the rest.');
    m.root.unmount();
    api.list.mockReset();
    api.list.mockResolvedValueOnce({ runs: [run(1)], total: 1, cursor: null }).mockRejectedValue(new Error('503'));
    m = await mount();
    await openAndDownload(m);
    expect(m.text()).toContain('Couldn’t export runs. Try again.');
    m.root.unmount();
    api.list.mockReset();
    api.list.mockResolvedValueOnce({ runs: [run(1)], total: 1, cursor: null }).mockResolvedValue({ unsupported: true });
    m = await mount();
    await openAndDownload(m);
    expect(m.text()).toContain('This WhiteRoom version can’t list runs yet, so there’s nothing to export.');
    m.root.unmount();
  });
});

// The hour chart is the page's second BarSeries: column `h` is that hour, its count sits above its bar,
// and it's pickable only when the engine can list one hour's runs.
const hourCol = (el: Element, h: number) => el.querySelectorAll('.wr-bars')[1].querySelectorAll('.wr-bars__col')[h];
const hourValue = (el: Element, h: number) => hourCol(el, h).querySelector('.wr-bars__val')?.textContent;
const hourPickable = (el: Element, h: number) => hourCol(el, h).classList.contains('is-link');

describe('Runs › a day by hour', () => {
  const day = new Date(Date.now() - 86_400_000).toLocaleDateString('en-CA');
  const at = (h: number) => { const d = new Date(`${day}T00:00:00`); d.setHours(h, 15); return d.toISOString(); };

  it('shows the picked day by hour, and an hour lists only that hour’s runs', async () => {
    setQuery(`day=${day}`);
    api.list.mockImplementation(async (_f: string, o: { hour?: number | null }) => ({ runs: o.hour === 9 ? [run(1, { startedAt: at(9) })] : [run(1, { startedAt: at(9) }), run(2, { startedAt: at(14) })], total: 2, cursor: null }));
    const m = await mount();
    expect(api.hours).toHaveBeenCalledWith('f1', { day, agentId: undefined }, 'k');
    expect(m.text()).toContain('by hour');
    expect(hourValue(m.el, 9)).toBe('2');
    // An hour with no runs has nothing to list: picking it changes nothing.
    await m.click(hourCol(m.el, 3));
    expect(window.location.search).not.toContain('hour=');
    await m.click(hourCol(m.el, 9));
    expect(api.list).toHaveBeenLastCalledWith('f1', expect.objectContaining({ hour: 9 }), 'k');
    expect(window.location.search).toContain('hour=9');
    await m.click([...m.el.querySelectorAll('button')].find((b) => b.textContent === 'All hours'));
    expect(api.list).toHaveBeenLastCalledWith('f1', expect.objectContaining({ hour: null }), 'k');
    m.root.unmount();
  });

  it('exports just the picked hour when the dialog keeps "What’s shown now"', async () => {
    setQuery(`day=${day}&hour=9`);
    api.list.mockImplementation(async () => ({ runs: [run(1, { startedAt: at(9) })], total: 1, cursor: null }));
    const m = await mount();
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
    await m.click([...m.el.querySelectorAll('button')].find((b) => b.textContent === 'Export .xlsx'));
    expect(m.text()).toContain('What’s shown now');
    await m.click([...m.el.querySelectorAll('button')].find((b) => b.textContent === 'Download .xlsx'));
    expect(api.list).toHaveBeenLastCalledWith('f1', expect.objectContaining({ pageSize: 50, hour: 9, fromDay: day, toDay: day }), 'k');
    expect(m.text()).toContain('Downloaded 1 run for');
    m.root.unmount();
  });

  it('on an engine without the hour filter, keeps the counts but not the picking, rather than mislabel the whole day', async () => {
    setQuery(`day=${day}&hour=9`);
    api.list.mockImplementation(async () => ({ runs: [run(1, { startedAt: at(9) }), run(2, { startedAt: at(14) })], total: 2, cursor: null }));
    const m = await mount();
    expect(api.list).toHaveBeenLastCalledWith('f1', expect.objectContaining({ hour: null }), 'k');
    expect(m.text()).toContain('by hour');
    expect(hourValue(m.el, 9)).toBe('2');
    expect(hourPickable(m.el, 9)).toBe(false);
    m.root.unmount();
  });

  it('asks again on another day after an ignored hour, and refreshes the hours with the list', async () => {
    setQuery(`day=${day}&hour=9`);
    let honour = false;
    api.list.mockImplementation(async (_f: string, o: { hour?: number | null }) => ({ runs: honour && o.hour === 9 ? [run(1, { startedAt: at(9) })] : [run(1, { startedAt: at(9) }), run(2, { startedAt: at(14) })], total: 2, cursor: null }));
    const m = await mount();
    expect(hourValue(m.el, 9)).toBe('2');
    expect(hourPickable(m.el, 9)).toBe(false);
    honour = true;
    const calls = api.hours.mock.calls.length;
    await m.jump(new Date(Date.now() - 2 * 86_400_000).toLocaleDateString('en-CA'));
    expect(m.text()).toContain('by hour');
    expect(hourPickable(m.el, 9)).toBe(true);
    // The hours load again for the new day (they have their own poll, keyed on day and agent).
    expect(api.hours.mock.calls.length).toBeGreaterThan(calls);
    m.root.unmount();
  });

  it('never shows one day’s hour counts under another day', async () => {
    setQuery(`day=${day}`);
    api.list.mockImplementation(async () => ({ runs: [run(1, { startedAt: at(9) })], total: 1, cursor: null }));
    const m = await mount();
    expect(m.text()).toContain('by hour');
    api.hours.mockImplementation(() => new Promise(() => {}));
    await m.jump(new Date(Date.now() - 2 * 86_400_000).toLocaleDateString('en-CA'));
    // The new day's counts haven't arrived: no chart rather than the old day's bars.
    expect(m.text()).not.toContain('by hour');
    m.root.unmount();
  });

  it('moves focus to a stable place when the control used goes away', async () => {
    setQuery(`day=${day}&hour=9`);
    api.list.mockImplementation(async () => ({ runs: [run(1, { startedAt: at(9) })], total: 1, cursor: null }));
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { cb(0); return 0; });
    const m = await mount();
    await m.click([...m.el.querySelectorAll('button')].find((b) => b.textContent === 'All hours'));
    expect(document.activeElement?.id).toBe('runs-by-hour');
    await m.click([...m.el.querySelectorAll('button')].find((b) => b.textContent === 'Back to 30 days'));
    expect(document.activeElement?.id).toBe('runs-per-day');
    // Back to 30 days means it: the range is 30 days, whatever it was before the day was picked.
    expect(m.radio('30 days')?.getAttribute('aria-checked')).toBe('true');
    await m.jump(day);
    await m.click(m.el.querySelector('.wr-runs-chip') ?? undefined);
    expect(document.activeElement?.id).toBe('runs-day');
    raf.mockRestore();
    m.root.unmount();
  });

  it('applies a link’s hour only to the day it named', async () => {
    const old = new Date(Date.now() - 40 * 86_400_000).toLocaleDateString('en-CA');
    setQuery(`day=${old}&hour=9`);
    const m = await mount(undefined, 30);
    expect(api.list).toHaveBeenCalledWith('f1', expect.objectContaining({ hour: null }), 'k');
    expect(api.list).not.toHaveBeenCalledWith('f1', expect.objectContaining({ hour: 9 }), 'k');
    m.root.unmount();
  });

  it('shows no hourly view on an engine without run_hours', async () => {
    api.hours.mockResolvedValue({ unsupported: true });
    setQuery(`day=${day}`);
    const m = await mount();
    expect(m.text()).not.toContain('by hour');
    // Nor does the day chart invite picking a day for its hours.
    expect(m.text()).not.toContain('select a day to see its hours');
    m.root.unmount();
  });

  it('stops filtering by a linked hour on an engine without run_hours', async () => {
    api.hours.mockResolvedValue({ unsupported: true });
    setQuery(`day=${day}&hour=9`);
    api.list.mockImplementation(async () => ({ runs: [run(1, { startedAt: at(9) })], total: 1, cursor: null }));
    const m = await mount();
    expect(m.text()).not.toContain('by hour');
    expect(api.list).toHaveBeenLastCalledWith('f1', expect.objectContaining({ hour: null }), 'k');
    m.root.unmount();
  });
});

// The filters live in the address alone (bug-fix spec PR D, finding 08): a
// link or Back/Forward on this page moves the filters, and paging belongs to
// a filter epoch, so it never comes back from an earlier visit to a filter.
describe('Runs › filters follow the address', () => {
  const paged = () => api.list.mockImplementation(async (_f: string, o: { cursor?: string | null; pageSize: number }) => {
    const from = Number(o.cursor ?? 0);
    return { runs: Array.from({ length: o.pageSize }, (_, i) => run(from + i + 1)), total: 60, cursor: String(from + o.pageSize) };
  });
  const moreButton = (m: Awaited<ReturnType<typeof mount>>) => [...m.el.querySelectorAll('button')].find((b) => b.textContent === 'Show more runs');
  const outside = async (q: string) => { await act(async () => setQuery(q)); await flush(); };

  it('a same-page link changes range, Show and agent, with one list request for them', async () => {
    const m = await mount();
    const before = api.list.mock.calls.length;
    await outside('range=today&show=flagged&agent=other-agent');
    expect(m.radio('Today')?.getAttribute('aria-checked')).toBe('true');
    expect(api.list.mock.calls.length).toBe(before + 1);
    expect(api.list).toHaveBeenLastCalledWith('f1', expect.objectContaining({ agentId: 'other-agent', flagged: true, pageSize: 25 }), 'k');
    m.root.unmount();
  });

  it('a pick writes the address once with history.replaceState, not the router', async () => {
    const m = await mount();
    const spy = vi.spyOn(window.history, 'replaceState');
    await m.click(m.radio('30 days'));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(window.location.search).toBe('?range=30d');
    expect(nav.replace).not.toHaveBeenCalled();
    spy.mockRestore();
    m.root.unmount();
  });

  it('two quick picks end on the second', async () => {
    const m = await mount();
    await act(async () => { m.radio('Today')!.click(); m.radio('30 days')!.click(); });
    await flush();
    expect(m.radio('30 days')?.getAttribute('aria-checked')).toBe('true');
    expect(window.location.search).toBe('?range=30d');
    m.root.unmount();
  });

  it('a superseded pick, then a link to that same address, applies the link', async () => {
    const m = await mount();
    await m.click(m.radio('Today'));
    await m.click(m.radio('30 days'));
    await outside('range=today');
    expect(m.radio('Today')?.getAttribute('aria-checked')).toBe('true');
    m.root.unmount();
  });

  it('Back to an earlier address shows its filters', async () => {
    setQuery('range=30d');
    const m = await mount();
    await m.click(m.radio('Today'));
    await outside('range=30d'); // what popstate leaves for useSearchParams
    expect(m.radio('30 days')?.getAttribute('aria-checked')).toBe('true');
    m.root.unmount();
  });

  it('custom days in the address are applied as given', async () => {
    const to = new Date(Date.now() - 86_400_000).toLocaleDateString('en-CA');
    const from = new Date(Date.now() - 5 * 86_400_000).toLocaleDateString('en-CA');
    const m = await mount();
    await outside(`range=custom&from=${from}&to=${to}`);
    expect(api.list).toHaveBeenLastCalledWith('f1', expect.objectContaining({ fromDay: from, toDay: to }), 'k');
    m.root.unmount();
  });

  it('after Show more, an outside filter change starts again from one page', async () => {
    paged();
    const m = await mount();
    await m.click(moreButton(m));
    expect(api.list).toHaveBeenLastCalledWith('f1', expect.objectContaining({ cursor: '25' }), 'k');
    await outside('range=today');
    expect(api.list).toHaveBeenLastCalledWith('f1', expect.objectContaining({ cursor: null, pageSize: 25 }), 'k');
    m.root.unmount();
  });

  it('A → B → A with a Show more from the first A still loading: its page is dropped, and A starts at one page', async () => {
    paged();
    const m = await mount();
    let lateMore!: (v: unknown) => void;
    api.list.mockImplementationOnce(() => new Promise((resolve) => { lateMore = resolve; }));
    await act(async () => { moreButton(m)!.click(); }); await flush(); // A's Show more, held
    paged();
    await outside('range=today'); // B
    await outside('');            // back to A
    const rowsBefore = m.el.querySelectorAll('.wr-runs-list a.wr-runs-list__row').length;
    await act(async () => lateMore({ runs: Array.from({ length: 25 }, (_, i) => run(100 + i)), total: 60, cursor: '50' })); await flush();
    expect(m.el.querySelectorAll('.wr-runs-list a.wr-runs-list__row').length).toBe(rowsBefore);
    expect(m.el.querySelectorAll('.wr-runs-list a.wr-runs-list__row').length).toBe(25);
    // The next poll for A reads one page, not the old expanded count.
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); }); await flush();
    expect(api.list).toHaveBeenLastCalledWith('f1', expect.objectContaining({ cursor: null, pageSize: 25 }), 'k');
    m.root.unmount();
  });

  it('A → B → A with nothing pending: A is not restored to its old expanded list', async () => {
    paged();
    const m = await mount();
    await m.click(moreButton(m));
    expect(m.el.querySelectorAll('.wr-runs-list a.wr-runs-list__row')).toHaveLength(50);
    await outside('range=today');
    await outside('');
    expect(m.el.querySelectorAll('.wr-runs-list a.wr-runs-list__row')).toHaveLength(25);
    m.root.unmount();
  });
});
