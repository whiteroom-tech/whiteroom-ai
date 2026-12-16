// @vitest-environment happy-dom
// Performance's tile lines have a dashed prior period: one extra hourly read
// of the whole days before the range. It is sent after the overview is on
// screen, once per range, fleet and day (a reply still on its way is waited
// for, not asked again); never on a refresh or a
// failure retry; with no hours_back; and a refused or failed one shows no
// dashed line and no error, and isn't kept.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const nav = vi.hoisted(() => ({ params: new URLSearchParams(), replace: vi.fn(), push: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: nav.replace, push: nav.push }),
  useSearchParams: () => nav.params,
  usePathname: () => '/performance',
}));
const auth = vi.hoisted(() => ({ fleetId: 'f1' }));
vi.mock('@/hooks/useFleetAuth', () => ({ useFleetAuth: () => ({ status: 'authenticated', fleetId: auth.fleetId, authKey: 'k', resetSession: vi.fn() }) }));
const api = vi.hoisted(() => ({ index: vi.fn(), hourly: vi.fn(), audit: vi.fn(), recs: vi.fn() }));
vi.mock('@/lib/whiteroom/client', async (orig) => ({
  ...(await orig<typeof import('@/lib/whiteroom/client')>()),
  performanceIndex: api.index, performanceFleetHourly: api.hourly, auditSummary: api.audit, performanceCostForecast: async () => ({}), governanceList: async () => ({ rules: [] }),
  performanceRecommendationsList: api.recs, ruleActions: async () => ({ unsupported: true }),
}));

const { WhiteRoomApiError } = await import('@/lib/whiteroom/client');
const { PerformancePage } = await import('@/app/(citadel)/performance/_components/PerformancePage');
const { addDays, dayStart, localDay } = await import('@/lib/runs');
const { priorWindow } = await import('@/lib/performance-charts');

const HOUR = 3_600_000;
const PREV = { period: { start: '', end: '' }, totalCalls: 33, totalCost: 456_000, pricedAttempts: 33, unpricedAttempts: 0, avgLatencyMs: 3800 };
const index = (previous?: object, fleetId = 'f1') => ({
  fleetId, period: { start: '2026-10-26T00:00:00Z', end: '2026-10-27T00:00:00Z' },
  summary: { totalCalls: 99, totalCost: 912_000, avgLatencyMs: 1900, errorRate: 0, models: [] }, recommendations: [], priceInfo: { version: '1', ageDays: 1, stale: false, expired: false },
  ...(previous && { previous }),
});
/** Hourly rows for a window, a call an hour, with the period the engine would return for it. */
const hourlyFor = (w: { from: Date; to: Date | null }) => {
  const from = w.from.getTime();
  const to = w.to?.getTime() ?? Date.now();
  return {
    fleetId: 'f1', period: { start: new Date(from).toISOString(), end: new Date(to).toISOString() },
    hourly: Array.from({ length: Math.max(0, Math.floor((to - from) / HOUR)) }, (_, i) => ({ hour: new Date(from + i * HOUR).toISOString(), calls: 2, costMicros: 1000, errorCount: 0, inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 })),
  };
};
/** The prior reads among the hourly calls: the ones with a window that ends (the range's own read for a range ending today has `to: null`). */
const priorCalls = () => api.hourly.mock.calls.filter(([, , , w]) => w && w.to !== null);
const dashed = (el: HTMLElement) => el.querySelectorAll('.wr-perf-strip path[stroke-dasharray="4 3"]').length;
const radio = (el: HTMLElement, label: string) => [...el.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent === label)!;

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  // Midday: the tests step the clock six minutes at a time, and the prior read is once per day, so a
  // run started just before local midnight crossed into a new day and read again (a CI flake).
  { const d = new Date(); d.setHours(12, 0, 0, 0); vi.setSystemTime(d); }
  // The reads this test doesn't stage (health check, flagged runs) never leave the test.
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 503 })));
  for (const f of [nav.replace, nav.push, api.index, api.hourly, api.audit, api.recs]) f.mockReset();
  auth.fleetId = 'f1';
  api.recs.mockResolvedValue({ recommendations: [], cursor: null, total: 0 });
  api.audit.mockResolvedValue(null);
  api.index.mockImplementation(async (f: string) => index(PREV, f));
  api.hourly.mockImplementation(async (_f: string, _h: number | undefined, _k: string, w?: { from: Date; to: Date | null }) => (w ? hourlyFor(w) : { hourly: [] }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

async function open(query = '', fleetId = 'f1') {
  auth.fleetId = fleetId;
  nav.params = new URLSearchParams(query);
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  const render = () => act(async () => { root.render(h(PerformancePage, {})); });
  await render();
  return { el, root, render };
}
const settle = () => act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); });

describe('Performance: the prior-period read behind the dashed lines', () => {
  it('reads the whole days before the range once, with no hours_back, and draws the dashed lines', async () => {
    const { el, root } = await open('', 'prior-a');
    await vi.waitFor(() => expect(dashed(el)).toBeGreaterThan(0));
    const calls = priorCalls();
    expect(calls).toHaveLength(1);
    const span = { fromDay: addDays(localDay(), -6), toDay: localDay() };
    const w = priorWindow(span);
    // fleet, hoursBack (none), key, the window: [from − 7 days, from).
    expect(calls[0]).toEqual(['prior-a', undefined, 'k', { from: w.from, to: w.to }]);
    expect(w.to).toEqual(dayStart(span.fromDay));
    expect(w.from).toEqual(dayStart(addDays(span.fromDay, -7)));
    // Spend and Model calls have rows in both periods.
    expect(dashed(el)).toBeGreaterThanOrEqual(2);
    root.unmount();
  });

  it('is sent only after the overview has its reply, never with the first reads', async () => {
    let answer: (v: unknown) => void = () => {};
    api.index.mockReturnValue(new Promise((r) => { answer = r; }));
    const { el, root } = await open('', 'prior-b');
    await settle();
    expect(priorCalls()).toHaveLength(0);
    await act(async () => { answer(index(PREV, 'prior-b')); });
    await vi.waitFor(() => expect(priorCalls()).toHaveLength(1));
    await vi.waitFor(() => expect(dashed(el)).toBeGreaterThan(0));
    root.unmount();
  });

  it('is not sent when the index has no prior period', async () => {
    api.index.mockImplementation(async (f: string) => index(undefined, f));
    const { el, root } = await open('', 'prior-c');
    await vi.waitFor(() => expect(el.querySelector('.wr-perf-strip')).not.toBeNull());
    await settle();
    expect(priorCalls()).toHaveLength(0);
    expect(dashed(el)).toBe(0);
    root.unmount();
  });

  it('sends nothing more on the 5-minute refresh, and one more when the range changes', async () => {
    const { el, root } = await open('', 'prior-d');
    await vi.waitFor(() => expect(priorCalls()).toHaveLength(1));
    const indexReads = api.index.mock.calls.length;
    // Six minutes of minute ticks: the overview reads again, the prior days don't.
    await act(async () => { await vi.advanceTimersByTimeAsync(6 * 60_000); });
    await settle();
    expect(api.index.mock.calls.length).toBeGreaterThan(indexReads);
    expect(priorCalls()).toHaveLength(1);
    // Another range: one read for its own prior days (30 before the 30).
    await act(async () => { radio(el, '30 days').click(); });
    await vi.waitFor(() => expect(priorCalls()).toHaveLength(2));
    const from30 = addDays(localDay(), -29);
    expect(priorCalls()[1][3]).toEqual({ from: dayStart(addDays(from30, -30)), to: dayStart(from30) });
    expect(priorCalls()[1][1]).toBeUndefined();
    // Back to 7 days: its reply was kept, so nothing is sent.
    await act(async () => { radio(el, '7 days').click(); });
    await settle();
    await vi.waitFor(() => expect(dashed(el)).toBeGreaterThan(0));
    expect(priorCalls()).toHaveLength(2);
    root.unmount();
  });

  it('a refused prior window (near the history limit, or an older engine) shows no dashed line and no error, and is not retried each minute', async () => {
    api.hourly.mockImplementation(async (_f: string, _h: number | undefined, _k: string, w?: { from: Date; to: Date | null }) => {
      if (w && w.to !== null) throw new WhiteRoomApiError('HTTP 400', 400, 'from is before the history kept.');
      return w ? hourlyFor(w) : { hourly: [] };
    });
    const { el, root } = await open('', 'prior-e');
    await vi.waitFor(() => expect(priorCalls()).toHaveLength(1));
    await settle();
    expect(dashed(el)).toBe(0);
    // The current lines and the "vs prior" words are untouched, and nothing says a read failed.
    expect(el.querySelectorAll('.wr-perf-strip .wr-trend').length).toBeGreaterThan(0);
    expect(el.textContent).toContain('vs prior 7 days');
    expect(el.textContent).not.toMatch(/Failed to load|Couldn’t load performance|Retrying/);
    await act(async () => { await vi.advanceTimersByTimeAsync(6 * 60_000); });
    await settle();
    expect(priorCalls()).toHaveLength(1);
    // Not kept: it is asked again when its window is shown again (away and back), and still not each minute.
    await act(async () => { radio(el, '30 days').click(); });
    await vi.waitFor(() => expect(priorCalls()).toHaveLength(2));
    await act(async () => { radio(el, '7 days').click(); });
    await vi.waitFor(() => expect(priorCalls()).toHaveLength(3));
    await act(async () => { await vi.advanceTimersByTimeAsync(6 * 60_000); });
    await settle();
    expect(priorCalls()).toHaveLength(3);
    expect(dashed(el)).toBe(0);
    root.unmount();
  });

  it('an engine that answers for the current window instead draws no dashed line', async () => {
    api.hourly.mockImplementation(async (_f: string, _h: number | undefined, _k: string, w?: { from: Date; to: Date | null }) => (w ? hourlyFor({ from: dayStart(addDays(localDay(), -6)), to: null }) : { hourly: [] }));
    const { el, root } = await open('', 'prior-f');
    await vi.waitFor(() => expect(priorCalls()).toHaveLength(1));
    await settle();
    expect(dashed(el)).toBe(0);
    expect(el.querySelectorAll('.wr-perf-strip .wr-trend').length).toBeGreaterThan(0);
    root.unmount();
  });

  it('never rides the failure retry: while the overview is failing, the minute retries send no prior read', async () => {
    api.index.mockRejectedValue(new Error('down'));
    const { el, root } = await open('', 'prior-g');
    await vi.waitFor(() => expect(el.textContent).toContain('Try again'));
    const reads = api.index.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(3 * 60_000); });
    await settle();
    expect(api.index.mock.calls.length).toBeGreaterThan(reads);
    expect(priorCalls()).toHaveLength(0);
    root.unmount();
  });

  it('after a fleet switch, waits for the new fleet\'s overview: no prior read and no dashed line under the last fleet\'s tiles', async () => {
    const { el, root, render } = await open('', 'prior-h1');
    await vi.waitFor(() => expect(dashed(el)).toBeGreaterThan(0));
    expect(priorCalls().map((c) => c[0])).toEqual(['prior-h1']);
    // The other fleet's index is slow: the first fleet's tiles stay on screen, dimmed.
    let answer: (v: unknown) => void = () => {};
    api.index.mockImplementation((f: string) => (f === 'prior-h2' ? new Promise((r) => { answer = r; }) : Promise.resolve(index(PREV, f))));
    auth.fleetId = 'prior-h2';
    await render();
    await settle();
    expect(el.querySelector('.wr-perf-strip')).not.toBeNull();
    expect(priorCalls().map((c) => c[0])).toEqual(['prior-h1']);
    expect(dashed(el)).toBe(0);
    // Its index lands: now its own prior days are read, once.
    await act(async () => { answer(index(PREV, 'prior-h2')); });
    await vi.waitFor(() => expect(priorCalls().map((c) => c[0])).toEqual(['prior-h1', 'prior-h2']));
    await vi.waitFor(() => expect(dashed(el)).toBeGreaterThan(0));
    root.unmount();
  });

  it('7 days → 30 days → 7 days before the first reply lands: each window is asked once, and the 7-day reply is drawn when it arrives', async () => {
    const answers = new Map<number, () => void>();
    api.hourly.mockImplementation((_f: string, _h: number | undefined, _k: string, w?: { from: Date; to: Date | null }) => {
      if (!w) return Promise.resolve({ hourly: [] });
      if (w.to === null) return Promise.resolve(hourlyFor(w));
      // A prior read: held until the test answers it, keyed by its length in days.
      return new Promise((r) => { answers.set(Math.round((w.to!.getTime() - w.from.getTime()) / (24 * HOUR)), () => r(hourlyFor(w))); });
    });
    const { el, root } = await open('', 'prior-i');
    await vi.waitFor(() => expect(priorCalls()).toHaveLength(1));
    await act(async () => { radio(el, '30 days').click(); });
    await vi.waitFor(() => expect(priorCalls()).toHaveLength(2));
    await act(async () => { radio(el, '7 days').click(); });
    await settle();
    // Back on 7 days with its read still out: nothing more is sent.
    expect(priorCalls()).toHaveLength(2);
    expect(dashed(el)).toBe(0);
    // The 30-day reply lands first: kept for its own window, not drawn under 7 days.
    await act(async () => { answers.get(30)!(); });
    await settle();
    expect(dashed(el)).toBe(0);
    // The first 7-day reply lands: it is used, not thrown away.
    await act(async () => { answers.get(7)!(); });
    await vi.waitFor(() => expect(dashed(el)).toBeGreaterThan(0));
    // And the 30-day one was kept: going back to it draws its line and sends nothing.
    await act(async () => { radio(el, '30 days').click(); });
    await vi.waitFor(() => expect(dashed(el)).toBeGreaterThan(0));
    await settle();
    expect(priorCalls()).toHaveLength(2);
    root.unmount();
  });

  it('a refused window is asked again after showing a window whose reply was kept', async () => {
    let refuse = false;
    api.hourly.mockImplementation(async (_f: string, _h: number | undefined, _k: string, w?: { from: Date; to: Date | null }) => {
      if (w && w.to !== null && refuse) throw new WhiteRoomApiError('HTTP 400', 400, 'from is before the history kept.');
      return w ? hourlyFor(w) : { hourly: [] };
    });
    const { el, root } = await open('', 'prior-j');
    // 7 days is read and kept.
    await vi.waitFor(() => expect(dashed(el)).toBeGreaterThan(0));
    refuse = true;
    await act(async () => { radio(el, '30 days').click(); });
    await vi.waitFor(() => expect(priorCalls()).toHaveLength(2));
    await settle();
    expect(dashed(el)).toBe(0);
    // Away to the kept window (nothing sent), then back: the refused one is tried again, and now answers.
    await act(async () => { radio(el, '7 days').click(); });
    await vi.waitFor(() => expect(dashed(el)).toBeGreaterThan(0));
    expect(priorCalls()).toHaveLength(2);
    refuse = false;
    await act(async () => { radio(el, '30 days').click(); });
    await vi.waitFor(() => expect(priorCalls()).toHaveLength(3));
    await vi.waitFor(() => expect(dashed(el)).toBeGreaterThan(0));
    root.unmount();
  });
});
